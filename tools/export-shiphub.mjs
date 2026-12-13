import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { isPluginEntry, isPluginPermissionList, json, readPackageManifest } from './nmp.mjs';
import { packPlugin } from './plugin.mjs';

const repository = fileURLToPath(new URL('../', import.meta.url));
const defaultAppId = 'noramusic-desktop';
const defaultMinAppVersion = '0.0.1';
const platforms = ['windows', 'macos', 'linux'];
const pluginKinds = {
  catalog: { icon: 'disc-3', hook: 'music_catalog' },
  source: { icon: 'radio', hook: 'music_source' },
};
const manifestFields = [
  'schema_version', 'id', 'app_id', 'scope', 'category', 'name', 'version', 'author', 'description',
  'platforms', 'tags', 'compatibility', 'preview', 'artifact', 'payload', 'updated_at',
];
const payloadFields = ['runtime', 'entry', 'hooks', 'permissions', 'kind', 'publisher'];
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const nmpFile = (name) => /\.nmp$/i.test(name);
const fileName = (id, version) => `${id}-${version}.nmp`;
const nonEmpty = (value) => typeof value === 'string' && value.trim().length > 0;
const pluginKind = (value) => typeof value === 'string' && Object.hasOwn(pluginKinds, value);
const pathId = (value) => typeof value === 'string' && /^[a-z0-9._-]+$/.test(value) && !value.endsWith('.')
  && !/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/.test(value);
const svgDataUrl = (value) => typeof value === 'string'
  && /^data:image\/svg\+xml(?:;charset=[\w-]+)?(?:;base64,[A-Za-z0-9+/]+={0,2}|,.+)$/.test(value);

function semver(value) {
  if (typeof value !== 'string') return;
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([\da-zA-Z-]+(?:\.[\da-zA-Z-]+)*))?(?:\+[\da-zA-Z-]+(?:\.[\da-zA-Z-]+)*)?$/.exec(value);
  if (!match) return;
  const prerelease = match[4]?.split('.') ?? [];
  if (prerelease.some((part) => /^0\d+$/.test(part))) return;
  return { core: match.slice(1, 4).map(BigInt), prerelease };
}

function compareVersions(a, b) {
  for (const [i, part] of a.core.entries()) {
    if (part !== b.core[i]) return part < b.core[i] ? -1 : 1;
  }
  if (!a.prerelease.length || !b.prerelease.length) return b.prerelease.length - a.prerelease.length;
  for (const [i, part] of a.prerelease.entries()) {
    const other = b.prerelease[i];
    if (other === undefined) return 1;
    if (part === other) continue;
    const numeric = /^\d+$/.test(part);
    const otherNumeric = /^\d+$/.test(other);
    if (numeric !== otherNumeric) return numeric ? -1 : 1;
    if (numeric) return BigInt(part) < BigInt(other) ? -1 : 1;
    return part < other ? -1 : 1;
  }
  return a.prerelease.length - b.prerelease.length;
}

function expect(ok, field) {
  if (!ok) throw new Error(`Invalid ${field}`);
}

function fields(value, label, required, optional = []) {
  expect(value && typeof value === 'object' && !Array.isArray(value), label);
  for (const key of Object.keys(value)) {
    if (!required.includes(key) && !optional.includes(key)) throw new Error(`Unknown ${label} field: ${key}`);
  }
  for (const key of required) {
    if (!Object.hasOwn(value, key)) throw new Error(`Missing ${label} field: ${key}`);
  }
}

function utcTimestamp(value) {
  return typeof value === 'string'
    && /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|\+00:00)$/.test(value)
    && Number.isFinite(Date.parse(value))
    && new Date(value).toISOString().slice(0, 10) === value.slice(0, 10);
}

function validateManifest(manifest, appId, id) {
  fields(manifest, 'manifest', manifestFields);
  expect(manifest.schema_version === 1, 'schema_version');
  expect(pathId(manifest.id) && manifest.id === id, 'id (must match the plugin directory)');
  expect(manifest.app_id === appId, 'app_id (must match the app directory)');
  expect(manifest.scope === 'app_exclusive', 'scope');
  expect(manifest.category === 'plugin', 'category');
  expect(nonEmpty(manifest.name) && Buffer.byteLength(manifest.name, 'utf8') <= 200, 'name (1-200 UTF-8 bytes)');
  expect(semver(manifest.version), 'version (expected SemVer)');
  expect(nonEmpty(manifest.author), 'author');
  expect(typeof manifest.description === 'string', 'description');
  expect(Array.isArray(manifest.platforms) && manifest.platforms.length === platforms.length
    && platforms.every((platform) => manifest.platforms.includes(platform)), 'platforms');
  expect(Array.isArray(manifest.tags) && manifest.tags.every(nonEmpty), 'tags');
  expect(utcTimestamp(manifest.updated_at), 'updated_at (expected RFC3339 UTC)');

  const { compatibility, preview, artifact, payload } = manifest;
  fields(compatibility, 'compatibility', ['min_app_version', 'max_app_version']);
  expect(semver(compatibility.min_app_version), 'compatibility.min_app_version');
  expect(compatibility.max_app_version === null, 'compatibility.max_app_version');

  fields(artifact, 'artifact', ['file', 'size_bytes', 'sha256']);
  expect(artifact.file === fileName(id, manifest.version), 'artifact.file');
  expect(Number.isSafeInteger(artifact.size_bytes) && artifact.size_bytes > 0, 'artifact.size_bytes');
  expect(typeof artifact.sha256 === 'string' && /^[0-9a-f]{64}$/.test(artifact.sha256), 'artifact.sha256');

  fields(payload, 'payload', payloadFields, ['icon_svg']);
  expect(pluginKind(payload.kind), 'payload.kind');
  const { hook, icon } = pluginKinds[payload.kind];
  expect(payload.runtime === 'js-sandbox', 'payload.runtime');
  expect(isPluginEntry(payload.entry), 'payload.entry');
  expect(Array.isArray(payload.hooks) && payload.hooks.length === 1 && payload.hooks[0] === hook, 'payload.hooks');
  expect(Array.isArray(payload.permissions)
    && (payload.permissions.length === 0 || isPluginPermissionList(payload.permissions)), 'payload.permissions');
  expect(pathId(payload.publisher), 'payload.publisher');
  if (Object.hasOwn(payload, 'icon_svg')) expect(svgDataUrl(payload.icon_svg), 'payload.icon_svg');
  fields(preview, 'preview', ['icon']);
  expect(preview.icon === icon, 'preview.icon');
}

async function ifPresent(promise, fallback) {
  try {
    return await promise;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return fallback;
  }
}

const readJson = async (path) => JSON.parse(await readFile(path, 'utf8'));

async function discoverPlugins(root) {
  const registry = await readJson(join(root, 'registry.json'));
  expect(registry?.schemaVersion === 1 && Array.isArray(registry.entries), 'NoraMusic registry');
  const latest = new Map();
  const icons = new Map();

  function remember(value, source) {
    const { id, version, icon } = value ?? {};
    const precedence = semver(version);
    expect(pathId(id) && precedence, `plugin ID or version in ${source ?? 'registry.json'}: ${id} ${version}`);
    const current = latest.get(id);
    if (current?.source && source && current.version === version) throw new Error(`Duplicate plugin sources: ${id} ${version}`);
    const order = current ? compareVersions(precedence, current.precedence) : 1;
    if (order > 0 || (order === 0 && source)) latest.set(id, { id, version, source, precedence });
    const previousIcon = icons.get(id);
    if (!source && svgDataUrl(icon) && (!previousIcon || compareVersions(precedence, previousIcon.precedence) > 0)) {
      icons.set(id, { icon, precedence });
    }
  }

  for (const entry of registry.entries) remember(entry);
  const catalogs = await ifPresent(readdir(join(root, 'catalogs'), { withFileTypes: true }), []);
  const folders = [
    ...catalogs.filter((entry) => entry.isDirectory()).map(({ name }) => join(root, 'catalogs', name)),
    join(root, 'sources', 'luoxue'),
    join(root, 'sources', 'ceru'),
  ];
  for (const folder of folders) {
    const source = await ifPresent(readJson(join(folder, 'manifest.json')), undefined);
    if (source !== undefined) remember(source, folder);
  }
  return [...latest.keys()].sort().map((id) => ({ ...latest.get(id), icon: icons.get(id)?.icon }));
}

async function prepareAsset(root, plugin, appId, key, updatedAt) {
  const { id, version, source, icon } = plugin;
  const file = fileName(id, version);
  const cached = key ? undefined : await ifPresent(readFile(join(root, 'packages', file)), undefined);
  if (!cached && !source) throw new Error(`Missing source or reusable package for ${id} ${version}`);
  const bytes = cached ?? (await packPlugin({ plugin: source, key, defaultMinAppVersion })).bytes;
  const metadata = readPackageManifest(bytes);
  expect(metadata.id === id && metadata.version === version, 'package ID or version');
  expect(pluginKind(metadata.kind), 'package kind');
  const kind = pluginKinds[metadata.kind];
  const protocol = metadata.kind === 'source' ? metadata.source?.protocol : undefined;
  const manifest = {
    schema_version: 1,
    id,
    app_id: appId,
    scope: 'app_exclusive',
    category: 'plugin',
    name: metadata.name,
    version,
    author: metadata.author ?? 'NoraMusic',
    description: metadata.description ?? '',
    platforms,
    tags: protocol ? [metadata.kind, protocol] : [metadata.kind],
    compatibility: { min_app_version: metadata.minAppVersion ?? defaultMinAppVersion, max_app_version: null },
    preview: { icon: kind.icon },
    artifact: { file, size_bytes: bytes.length, sha256: sha256(bytes) },
    payload: {
      runtime: 'js-sandbox',
      entry: metadata.entry,
      hooks: [kind.hook],
      permissions: metadata.permissions ?? [],
      kind: metadata.kind,
      publisher: metadata.publisherId,
      ...(icon ? { icon_svg: icon } : {}),
    },
    updated_at: updatedAt,
  };
  validateManifest(manifest, appId, id);
  return { manifest, bytes, reused: Boolean(cached) };
}

async function managedDirectory(parent, name, create = false) {
  const path = join(parent, name);
  if (create) {
    try {
      await mkdir(path);
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  }
  expect((await lstat(path)).isDirectory() && basename(await realpath(path)) === name, `directory: ${path}`);
  return path;
}

async function writeAsset(directory, { manifest, bytes }) {
  const names = await readdir(directory, { withFileTypes: true });
  const oldPackages = names.filter(({ name }) => nmpFile(name) && name !== manifest.artifact.file);
  for (const entry of names.filter(({ name }) => nmpFile(name) || name.toLowerCase() === 'manifest.json')) {
    expect(entry.isFile(), `file: ${join(directory, entry.name)}`);
  }
  const suffix = randomUUID();
  const artifactTemp = join(directory, `.${suffix}.artifact.tmp`);
  const manifestTemp = join(directory, `.${suffix}.manifest.tmp`);
  try {
    await writeFile(artifactTemp, bytes, { flag: 'wx' });
    await writeFile(manifestTemp, json(manifest), { flag: 'wx' });
    // Remove a case-only alias first so Windows creates the new name with the correct casing.
    for (const { name } of names) {
      if ((name.toLowerCase() === manifest.artifact.file.toLowerCase() && name !== manifest.artifact.file)
        || (name.toLowerCase() === 'manifest.json' && name !== 'manifest.json')) await rm(join(directory, name));
    }
    await rename(artifactTemp, join(directory, manifest.artifact.file));
    await rename(manifestTemp, join(directory, 'manifest.json'));
    for (const { name } of oldPackages) await rm(join(directory, name), { force: true });
  } finally {
    await rm(artifactTemp, { force: true });
    await rm(manifestTemp, { force: true });
  }
}

export async function exportShipHub({ root = repository, out = root, appId = defaultAppId, key } = {}) {
  expect(pathId(appId), 'app ID');
  const sourceRoot = resolve(root);
  const destination = resolve(out);
  const plugins = await discoverPlugins(sourceRoot);
  expect(plugins.length > 0, 'plugin inventory (no plugins found)');
  const updatedAt = new Date().toISOString();
  const assets = [];
  for (const plugin of plugins) {
    try {
      assets.push(await prepareAsset(sourceRoot, plugin, appId, key, updatedAt));
    } catch (error) {
      throw new Error(`${plugin.id} ${plugin.version}: ${error.message}`, { cause: error });
    }
  }

  await mkdir(destination, { recursive: true });
  const app = await managedDirectory(destination, appId, true);
  const pluginRoot = await managedDirectory(app, 'plugin', true);
  const lock = join(app, '.shiphub-export.lock');
  await writeFile(lock, '', { flag: 'wx' }).catch((error) => {
    if (error.code === 'EEXIST') throw new Error(`Another export is using ${pluginRoot}`);
    throw error;
  });
  try {
    const exported = [];
    for (const asset of assets) {
      const directory = await managedDirectory(pluginRoot, asset.manifest.id, true);
      await writeAsset(directory, asset);
      exported.push({ directory, manifest: asset.manifest, reused: asset.reused });
    }
    return exported;
  } finally {
    await rm(lock, { force: true });
  }
}

export async function verifyShipHub({ out = repository, appId = defaultAppId } = {}) {
  expect(pathId(appId), 'app ID');
  const app = await managedDirectory(resolve(out), appId);
  const pluginRoot = await managedDirectory(app, 'plugin');
  const entries = await readdir(pluginRoot, { withFileTypes: true });
  expect(entries.length > 0, `plugin directory (no plugins found): ${pluginRoot}`);
  const verified = [];
  for (const entry of entries) {
    const directory = join(pluginRoot, entry.name);
    try {
      expect(entry.isDirectory() && pathId(entry.name), 'plugin directory');
      const files = await readdir(directory, { withFileTypes: true });
      expect(files.some((file) => file.name === 'manifest.json' && file.isFile()), 'manifest.json file');
      const manifest = await readJson(join(directory, 'manifest.json'));
      validateManifest(manifest, appId, entry.name);
      const packages = files.filter(({ name }) => nmpFile(name));
      expect(packages.length === 1 && packages[0].name === manifest.artifact.file && packages[0].isFile(),
        `package files (expected only ${manifest.artifact.file})`);
      const bytes = await readFile(join(directory, manifest.artifact.file));
      expect(bytes.length === manifest.artifact.size_bytes, 'artifact.size_bytes (file size differs)');
      expect(sha256(bytes) === manifest.artifact.sha256, 'artifact.sha256 (file digest differs)');
      verified.push({ directory, manifest });
    } catch (error) {
      throw new Error(`${directory}: ${error.message}`, { cause: error });
    }
  }
  return verified;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { values } = parseArgs({
      options: {
        'app-id': { type: 'string' },
        key: { type: 'string' },
        out: { type: 'string' },
        verify: { type: 'boolean' },
      },
    });
    const options = { appId: values['app-id'], out: values.out };
    if (values.verify) {
      const assets = await verifyShipHub(options);
      console.log(`Verified ${assets.length} ShipHub plugin(s)`);
    } else {
      if (values.key === '') throw new Error('--key needs a private key path');
      const assets = await exportShipHub({ ...options, key: values.key ?? process.env.NORA_PLUGIN_SIGNING_KEY });
      for (const { directory, manifest, reused } of assets) {
        console.log(`${reused ? 'Reused' : 'Packed'} ${join(directory, manifest.artifact.file)}`);
      }
      console.log(`Exported ${assets.length} ShipHub plugin(s)`);
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
