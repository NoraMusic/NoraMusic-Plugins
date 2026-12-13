import { generateKeyPairSync } from 'node:crypto';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { buildTypeScriptExample, examples, pluginFolders, sourcePlugins } from './examples.mjs';
import { json, mergeRegistry, pack, publisherRecord, readSource, registryEntry } from './nmp.mjs';
import { verifyRelease } from './verify-release.mjs';

const { values: { out, typescript } } = parseArgs({ options: {
  out: { type: 'string' },
  typescript: { type: 'boolean' },
} });
if (!out) throw new Error('Pass --out with a temporary fixture directory');
const destination = resolve(out);
const [studioExample, sessionsExample] = await Promise.all(pluginFolders.map((folder) => readSource(join(examples, folder))));
const sourcePackages = await Promise.all(sourcePlugins.map(readSource));
const studio = {
  manifest: {
    ...studioExample.manifest,
    providers: studioExample.manifest.providers.map((provider) => ({ ...provider, platforms: ['kw', 'tx'] })),
  },
  source: `${studioExample.source}
const setupStudio = module.exports.setup;
module.exports.setup = (ctx) => setupStudio({
  ...ctx,
  catalog: {
    register(key, provider) {
      ctx.catalog.register(key, {
        ...provider,
        async search(input) {
          if (input.query !== '试听一') return await provider.search(input);
          return {
            items: [{
              platform: 'tx', trackId: 'nora-session-1', title: 'Nora 试听一',
              artists: ['NoraMusic 示例'], qualities: ['320k'],
            }],
            nextCursor: null,
          };
        },
      });
    },
  },
});
`,
};
const sessions = {
  ...sessionsExample,
  source: sessionsExample.source
    .replace('async function getCatalog() {', 'async function getCatalog(continuation = false) {')
    .replace('url: `${base}catalog-sessions/catalog.json`,', 'url: `${base}catalog-sessions/catalog.json${continuation ? "?continuation=1" : ""}`,')
    .replace(/(async getPlaylist\(input\) \{\s+const \{ tracks, playlist \} = )await getCatalog\(\);/, '$1await getCatalog(input.cursor !== null);')
    .replace("        const { tracks } = await getCatalog();", `        if (query === 'Nora unauthorized origin') {
          await net.request('catalog.read', { url: 'https://unapproved-catalog.noramusic.example/catalog.json' });
        }
        if (query === 'Nora oversized response') {
          await net.request('catalog.read', { url: \`\${base}catalog-sessions/oversized.json\` });
        }
        const { tracks } = await getCatalog();`),
};
const { privateKey } = generateKeyPairSync('ed25519');
const wrongKey = generateKeyPairSync('ed25519').privateKey;
const record = publisherRecord(studio.manifest.publisherId, 'NoraMusic integration tests', privateKey);
const otherPublisherId = 'com.noramusic.integration.other-publisher';
const otherPublisher = publisherRecord(otherPublisherId, 'Other NoraMusic integration publisher', wrongKey);
const signedStudio = pack(studio, privateKey);
const signedSessions = pack(sessions, privateKey);
const upgraded = {
  manifest: { ...studio.manifest, version: '1.1.0', storageSchemaVersion: 2 },
  source: `${studio.source}\nmodule.exports.migrate = async ({ fromSchemaVersion, toSchemaVersion, kv }) => {
    if (fromSchemaVersion !== 1 || toSchemaVersion !== 2) throw Error('Unexpected schema version');
    if (await kv.get('album-label') !== '合成音频 · 初版') throw Error('Missing persisted v1 data');
    await kv.set('album-label', '合成音频 · 已迁移');
  };\n`,
};
const broken = {
  manifest: upgraded.manifest,
  source: `${studio.source}\nmodule.exports.migrate = async ({ kv }) => {
    await kv.set('album-label', '失败的写入');
    throw Error('Intentional fixture migration failure');
  };\n`,
};
const upgradeWithPermission = {
  ...upgraded,
  manifest: { ...upgraded.manifest, permissions: sessions.manifest.permissions },
};
const neverReady = {
  manifest: { ...studio.manifest, version: '1.1.0' },
  source: `${studio.source}\nmodule.exports.setup = () => new Promise(() => {});\n`,
};
const lxExample = await readFile(join(examples, 'lx/nora-sample.js'), 'utf8');
const [importer, ceru] = sourcePackages;
const legacyLx = {
  ...importer,
  manifest: {
    ...importer.manifest, version: '1.0.0', minAppVersion: '0.1.0',
    source: { protocol: 'lx', platforms: { kw: ['128k'], tx: ['128k'] }, mediaPermission: 'media.read' },
    permissions: ceru.manifest.permissions,
  },
  source: lxExample,
};
await mkdir(destination, { recursive: true });
await Promise.all([
  stage('seed', [signedStudio, signedSessions]),
  stage('bad-signature', [pack(upgraded, wrongKey), signedSessions], true),
  stage('other-publisher', [pack({ ...upgraded, manifest: { ...upgraded.manifest, publisherId: otherPublisherId } }, wrongKey), signedSessions]),
  stage('broken', [pack(broken, privateKey), signedSessions]),
  stage('timeout', [pack(neverReady, privateKey), signedSessions]),
  stage('upgrade', [pack(upgradeWithPermission, privateKey), signedSessions]),
  stageOfficialReleases([studioExample, sessionsExample, legacyLx, ceru]),
  ...[legacyLx, ...sourcePackages].map(async (source) => {
    const { manifest } = source;
    const fixture = manifest.source.protocol === 'ceru-v3' ? withSampleLookup(source) : source;
    const { fileName, bytes } = pack(fixture, manifest.source.mode === 'import' ? undefined : privateKey);
    await writeFile(join(destination, fileName), bytes);
  }),
  ...(typescript ? [stageTypeScriptExample(privateKey)] : []),
  writeFile(join(destination, 'trusted-publishers.json'), json([record, otherPublisher])),
  copyExample('lx/nora-sample.js', 'nora-sample.js'),
  writeFile(join(destination, 'test-lx-source.js'), lxExample.replace('@name Nora LX 示例音源', '@name 测试导入的洛雪音源')),
  writeFile(join(destination, 'nora-sample-alternate.js'), lxExample
    .replace('@version 1.0.0', '@version 1.1.0')
    .replace('tone.wav', 'tone-alternate.wav')),
  writeFile(join(destination, 'nora-sample-refresh.js'), lxExample
    .replace('@version 1.0.0', '@version 1.2.0')
    .replace('const capability', 'let firstResolution = true;\nconst capability')
    .replace('  return { url: tone', `  const url = firstResolution ? tone.replace('tone.wav', 'tone-expired.wav') : tone;
  firstResolution = false;
  return { url`)),
  writeFile(join(destination, 'nora-sample-lookup.js'), lxExample
    .replace('@version 1.0.0', '@version 1.3.0')
    .replace("  return { url: tone, headers: { accept: 'audio/wav' } };", `  return new Promise((resolve, reject) => {
    lx.request(tone.replace('tone.wav', 'lx-lookup.json'), {
      method: 'GET',
      headers: { 'X-API-Key': 'fixture-key', 'X-Request-ID': 'fixture-request' },
    }, (error, response, body) => {
      if (error) return reject(error);
      if (response.statusCode !== 200 || typeof body?.url !== 'string') {
        return reject(Error('Sample media lookup did not return a URL'));
      }
      resolve({ url: body.url, headers: { accept: 'audio/wav' } });
    });
  });`)),
  copyExample('catalog-sessions/catalog.json', 'catalog.json'),
  copyExample('demo-media/cover.png', 'cover.png'),
  copyExample('demo-media/tone.wav', 'tone.wav'),
]);

function withSampleLookup(source) {
  const permission = {
    key: 'sample.lookup', name: 'net.https', required: true,
    origins: ['https://raw.githubusercontent.com'], reason: '测试受权限约束的解址请求。',
  };
  return {
    ...source,
    manifest: { ...source.manifest, permissions: [...source.manifest.permissions, permission] },
    source: source.source.replace('resolve(ref, quality)', 'async resolve(ref, quality)')
      .replace('return { ok: true, url: media,', `const response = await ctx.http.request({
          url: media.replace('tone.wav', 'lookup.json'), permissionKey: '${permission.key}', responseType: 'json',
        });
        if (response.status !== 200 || typeof response.body?.url !== 'string') {
          return ctx.playback.failure({ code: 'UNAVAILABLE', message: 'No sample lookup result' });
        }
        return { ok: true, url: response.body.url,`),
  };
}

async function stageTypeScriptExample(key) {
  const source = await buildTypeScriptExample(join(destination, 'catalog-typescript-build'));
  const { bytes, fileName } = pack(source, key);
  await writeFile(join(destination, fileName), bytes);
}

async function stage(name, artifacts, lieAboutKey = false) {
  const base = `https://packages.noramusic.example/${name}/`;
  const entries = artifacts.map((artifact) => {
    const entry = registryEntry(artifact, base);
    return lieAboutKey && entry.id === studio.manifest.id ? { ...entry, keyId: signedStudio.keyId } : entry;
  });
  await writeStage(name, artifacts, { schemaVersion: 1, entries });
}

async function stageOfficialReleases(sources) {
  const { privateKey: officialKey } = generateKeyPairSync('ed25519');
  const empty = { schemaVersion: 1, entries: [] };
  const releases = 'https://github.com/NoraMusic/NoraMusic-Plugins/releases/download/';
  const first = sources.map((source) => pack(source, officialKey));
  const rejected = sources.filter(({ manifest }) => manifest.kind === 'source').map((source) => {
    const [major, minor, patch] = source.manifest.version.split('.').map(Number);
    return pack({
      ...source,
      manifest: { ...source.manifest, version: `${major}.${minor}.${patch + 1}` },
      source: source.manifest.source.protocol === 'lx'
        ? "lx.on(lx.EVENT_NAMES.request, () => { throw Error('Missing LX initialization'); });"
        : `${source.source}\nexports.manifest.provides.providers[0].qualities = ['320k'];\n`,
    }, officialKey);
  });
  const next = sources.map((source) => {
    const [major, minor, patch] = source.manifest.version.split('.').map(Number);
    const isSource = source.manifest.kind === 'source';
    const increment = isSource ? 2 : 1;
    return pack({
      ...source,
      manifest: { ...source.manifest, version: `${major}.${minor}.${patch + increment}` },
      source: isSource ? source.source.replace('/demo-media/tone.wav', '/demo-media/tone-alternate.wav') : source.source,
    }, officialKey);
  });
  const initial = mergeRegistry(empty, first.map((artifact) => registryEntry(artifact, `${releases}official-preview/`)));
  const incompatible = mergeRegistry(initial,
    rejected.map((artifact) => registryEntry(artifact, `${releases}official-preview-rejected/`)));
  const updated = mergeRegistry(incompatible,
    next.map((artifact) => registryEntry(artifact, `${releases}official-preview-update/`)));
  const importRelease = pack({ ...importer, manifest: { ...importer.manifest, version: '1.1.0' } }, officialKey);
  const importerIndex = mergeRegistry(updated, [registryEntry(importRelease, `${releases}official-preview-importer/`)]);
  const publisher = publisherRecord(studio.manifest.publisherId, 'NoraMusic official store preview', officialKey);
  const emptyIndex = join(destination, 'official-preview-baseline.json');
  const publisherRecords = join(destination, 'official-publishers.json');
  const [firstIndex, rejectedIndex, nextIndex, lxIndex] = await Promise.all([
    writeStage('official-preview', first, initial),
    writeStage('official-preview-rejected', rejected, incompatible),
    writeStage('official-preview-update', next, updated),
    writeStage('official-preview-importer', [importRelease], importerIndex),
    writeFile(emptyIndex, json(empty)),
    writeFile(publisherRecords, json([publisher])),
  ]);
  await Promise.all([
    verifyRelease({ index: firstIndex, previous: emptyIndex, publisherRecords }),
    verifyRelease({ index: rejectedIndex, previous: firstIndex, publisherRecords }),
    verifyRelease({ index: nextIndex, previous: rejectedIndex, publisherRecords }),
    verifyRelease({ index: lxIndex, previous: nextIndex, publisherRecords }),
  ]);
}

async function writeStage(name, artifacts, index) {
  const folder = join(destination, name);
  const indexFile = join(folder, 'registry.json');
  await mkdir(folder, { recursive: true });
  await Promise.all([
    ...artifacts.map(({ bytes, fileName }) => writeFile(join(folder, fileName), bytes)),
    writeFile(indexFile, json(index)),
  ]);
  return indexFile;
}

async function copyExample(path, output = basename(path)) {
  const file = join(destination, output);
  await mkdir(dirname(file), { recursive: true });
  await copyFile(join(examples, path), file);
}
