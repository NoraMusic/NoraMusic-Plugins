import { createHash, createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import { readFile, realpath, stat } from 'node:fs/promises';
import { isAbsolute, join, relative } from 'node:path';
import { crc32 } from 'node:zlib';

const id = /^[a-z0-9]+(?:[._-][a-z0-9]+)*$/;
const stableVersion = /^(?:0|[1-9]\d{0,8})(?:\.(?:0|[1-9]\d{0,8})){2}$/;
const reserved = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;
const methods = ['search', 'home', 'discover', 'getPlaylist', 'getLyrics', 'resolvePlaylistRef'];
const sections = ['recommend', 'ranks', 'playlists'];
const qualities = ['flac24bit', 'flac', '320k', '128k'];
const lxPlatforms = ['kw', 'kg', 'tx', 'wy', 'mg', 'qs'];
const kinds = ['catalog', 'source'];
const iconMimes = {
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
};
const dataIconPattern = /^data:image\/(svg\+xml|png|webp|jpeg);base64,[A-Za-z0-9+/=]+$/;
const unsafeSvgPattern = /<\s*script\b|javascript:|on[a-z]+\s*=/i;
const MAX_ICON_BYTES = 128 * 1024;
const MAX_INLINE_ICON = 24 * 1024;
const MAX_UI_HTML_BYTES = 2 * 1024 * 1024;
const fingerprint = /^[0-9a-f]{64}$/;
export const MAX_REGISTRY_BYTES = 512 * 1024;
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
export const json = (value) => `${JSON.stringify(value, null, 2)}\n`;
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const name = (text, max) => typeof text === 'string' && text.length > 0 && text.length <= max && text === text.trim();
const packageId = (text) => name(text, 128) && id.test(text);
const unique = (values) => new Set(values).size === values.length;
const list = (items, max, check) => Array.isArray(items) && items.length > 0 && items.length <= max && items.every(check);
const stable = (value) => typeof value === 'string' && stableVersion.test(value);

export async function readSource(folder, { defaultMinAppVersion } = {}) {
  const root = await realpath(folder);
  const manifestFile = await readInput(root, 'manifest.json', 64 * 1024);
  const manifest = JSON.parse(utf8.decode(manifestFile));
  if (manifest && typeof manifest === 'object' && manifest.minAppVersion === undefined && defaultMinAppVersion !== undefined) {
    manifest.minAppVersion = defaultMinAppVersion;
  }
  validateManifest(manifest);
  const entry = utf8.decode(await readInput(root, manifest.entry, 4 * 1024 * 1024));
  const markers = manifest.kind === 'catalog' ? entry.split(/\r?\n/, 6) : [];
  const helpers = await Promise.all(['home', 'lyrics', 'playlistRef', 'musicPages', 'artistInitial'].filter((name) => markers.includes(`// @nora-sdk-${name}`))
    .map((name) => readFile(new URL(`../sdk/${name}.js`, import.meta.url), 'utf8')));
  const source = [...helpers, entry].join('\n');
  let iconBytes;
  if (manifest.icon && iconMimeForPath(manifest.icon)) {
    iconBytes = await readInput(root, manifest.icon, MAX_ICON_BYTES);
    validateIconBytes(manifest.icon, iconBytes);
  }
  let uiHtmlBytes;
  if (manifest.ui?.home && !manifest.ui.home.startsWith('https://')) {
    uiHtmlBytes = await readInput(root, manifest.ui.home, MAX_UI_HTML_BYTES);
    utf8.decode(uiHtmlBytes);
  }
  return { manifest, source, ...(iconBytes ? { iconBytes } : {}), ...(uiHtmlBytes ? { uiHtmlBytes } : {}) };
}

export function pack({ manifest, source, iconBytes, uiHtmlBytes }, privateKey) {
  validateManifest(manifest);
  const script = Buffer.from(source, 'utf8');
  const metadata = Buffer.from(json(manifest));
  if (script.length < 1 || script.length > 4 * 1024 * 1024 || metadata.length > 64 * 1024) {
    throw new Error('Script or manifest exceeds the .nmp limits');
  }
  const files = [
    [manifest.entry, script],
    ['manifest.json', metadata],
  ];
  let iconUrl;
  if (manifest.icon) {
    const mime = iconMimeForPath(manifest.icon);
    if (mime) {
      if (!iconBytes?.length) throw new Error(`Missing icon file: ${manifest.icon}`);
      validateIconBytes(manifest.icon, iconBytes);
      files.push([manifest.icon, Buffer.from(iconBytes)]);
      const encoded = `data:${mime};base64,${Buffer.from(iconBytes).toString('base64')}`;
      if (encoded.length <= MAX_INLINE_ICON) iconUrl = encoded;
    } else {
      iconUrl = manifest.icon;
    }
  }
  if (manifest.ui?.home && !manifest.ui.home.startsWith('https://')) {
    if (!uiHtmlBytes?.length) throw new Error(`Missing UI HTML file: ${manifest.ui.home}`);
    files.push([manifest.ui.home, Buffer.from(uiHtmlBytes)]);
  }
  files.sort(byPath);
  let keyId;
  if (privateKey) {
    ({ keyId } = publicIdentity(privateKey));
    files.push(['signature.json', Buffer.from(json({
      alg: 'Ed25519', keyId, signature: sign(null, signaturePayload(files), privateKey).toString('base64'),
    }))]);
    if (manifest.ui?.home && !manifest.ui.home.startsWith('https://')) {
    if (!uiHtmlBytes?.length) throw new Error(`Missing UI HTML file: ${manifest.ui.home}`);
    files.push([manifest.ui.home, Buffer.from(uiHtmlBytes)]);
  }
  files.sort(byPath);
  }
  const bytes = zip(files);
  return {
    bytes,
    fileName: `${manifest.id}-${manifest.version}.nmp`,
    sha256: sha256(bytes),
    sizeBytes: bytes.length,
    keyId,
    manifest,
    ...(iconUrl ? { icon: iconUrl } : {}),
  };
}

export async function loadSigningKey(path) {
  const key = createPrivateKey(await readFile(path));
  publicIdentity(key);
  return key;
}

export function publisherRecord(publisherId, displayName, privateKey) {
  if (!packageId(publisherId) || !name(displayName, 120)) throw new Error('Invalid publisher ID or name');
  const { der } = publicIdentity(privateKey);
  return { publisherId, name: displayName, spki: der.toString('base64') };
}

export function parsePublisherRecords(records) {
  if (!Array.isArray(records) || records.length < 1 || records.length > 128) {
    throw new Error('Expected between 1 and 128 desktop publisher records');
  }
  const publishers = new Map();
  for (const record of records) {
    if (!packageId(record?.publisherId) || typeof record.name !== 'string' || !record.name.trim()
      || record.name.length > 120 || typeof record.spki !== 'string' || record.spki.length > 128) {
      throw new Error('Invalid desktop publisher record');
    }
    const { publisherId, spki } = record;
    const der = Buffer.from(spki, 'base64');
    const publicKey = createPublicKey({ key: der, type: 'spki', format: 'der' });
    const keyId = sha256(der);
    if (spki !== der.toString('base64') || publicKey.asymmetricKeyType !== 'ed25519'
      || !publicKey.export({ type: 'spki', format: 'der' }).equals(der) || publishers.has(keyId)) {
      throw new Error('Expected a unique canonical Ed25519 SPKI public key');
    }
    publishers.set(keyId, { publisherId, publicKey });
  }
  return publishers;
}

export function verifyReleaseArtifact(bytes, entry, publishers) {
  const label = `${entry.id} ${entry.version}`;
  if (bytes.length !== entry.sizeBytes || sha256(bytes) !== entry.sha256) {
    throw new Error(`Package size or SHA-256 does not match the registry: ${label}`);
  }
  const publisher = publishers.get(entry.keyId);
  if (publisher?.publisherId !== entry.publisherId) {
    throw new Error(`Package publisher is not in the desktop public records: ${label}`);
  }
  const files = readPackedFiles(bytes, 3, 4);
  const manifestBytes = files.get('manifest.json');
  const signatureBytes = files.get('signature.json');
  if (!manifestBytes || manifestBytes.length > 64 * 1024 || !signatureBytes || signatureBytes.length > 4096) {
    throw new Error(`Expected a signed .nmp manifest: ${label}`);
  }
  const manifest = JSON.parse(utf8.decode(manifestBytes));
  validateManifest(manifest);
  const source = files.get(manifest.entry);
  if (!source?.length || source.length > 4 * 1024 * 1024) throw new Error(`Invalid package entry script: ${label}`);
  utf8.decode(source);
  const iconMime = manifest.icon ? iconMimeForPath(manifest.icon) : undefined;
  const expectedFiles = iconMime ? 4 : 3;
  if (files.size !== expectedFiles) throw new Error(`Unexpected file count in release archive: ${label}`);
  if (iconMime) {
    const iconBytes = files.get(manifest.icon);
    if (!iconBytes?.length) throw new Error(`Missing package icon file: ${label}`);
    validateIconBytes(manifest.icon, iconBytes);
  }
  for (const field of ['id', 'publisherId', 'version', 'minAppVersion', 'apiVersion', 'kind', 'name', 'description']) {
    if ((manifest[field] ?? '') !== (entry[field] ?? '')) throw new Error(`Package ${field} does not match the registry: ${label}`);
  }
  const signature = JSON.parse(utf8.decode(signatureBytes));
  const signed = Buffer.from(typeof signature?.signature === 'string' ? signature.signature : '', 'base64');
  files.delete('signature.json');
  if (signature?.alg !== 'Ed25519' || signature.keyId !== entry.keyId || signed.length !== 64
    || signed.toString('base64') !== signature.signature
    || !verify(null, signaturePayload([...files]), publisher.publicKey, signed)) {
    throw new Error(`Invalid .nmp signature: ${label}`);
  }
}

export function readPackageManifest(bytes) {
  const files = readPackedFiles(bytes, 2, 5);
  const metadata = files.get('manifest.json');
  if (!metadata?.length || metadata.length > 64 * 1024) throw new Error('Missing or oversized .nmp manifest');
  const manifest = JSON.parse(utf8.decode(metadata));
  if (!files.get(manifest?.entry)?.length) throw new Error('Missing .nmp entry script');
  return manifest;
}

export function registryEntry(artifact, baseUrl) {
  if (!artifact.keyId) throw new Error('Registry artifacts must be signed');
  const base = new URL(baseUrl);
  if (!publicHttps(base) || base.hash || base.search || !base.pathname.endsWith('/')) {
    throw new Error('The artifact base URL must be HTTPS and end with /');
  }
  const { id, publisherId, name, kind, version, minAppVersion, apiVersion, description } = artifact.manifest;
  return {
    id, publisherId, keyId: artifact.keyId, version, minAppVersion, apiVersion,
    url: new URL(artifact.fileName, base).href, sha256: artifact.sha256, sizeBytes: artifact.sizeBytes,
    name, ...(artifact.icon ? { icon: artifact.icon } : {}), description: description ?? '', kind,
  };
}

export function mergeRegistry(registry, entries) {
  if (registry?.schemaVersion !== 1 || !Array.isArray(registry.entries)) throw new Error('Unsupported registry');
  const versions = new Map();
  const publishers = new Map();
  for (const entry of [...registry.entries, ...entries]) {
    if (!entry || typeof entry !== 'object') throw new Error('Invalid v1 registry entry');
    const { id, version, publisherId, keyId, sha256, sizeBytes } = entry;
    if (!packageId(id) || !packageId(publisherId) || !stable(version) || !stable(entry.minAppVersion) || !kinds.includes(entry.kind)
      || entry.apiVersion !== 1 || typeof keyId !== 'string' || !fingerprint.test(keyId)
      || typeof sha256 !== 'string' || !fingerprint.test(sha256)
      || !Number.isInteger(sizeBytes) || sizeBytes < 1 || sizeBytes > 10 * 1024 * 1024
      || !name(entry.url, 4096) || !publicHttps(new URL(entry.url))) {
      throw new Error(`Invalid v1 registry entry: ${id} ${version}`);
    }
    const publisher = `${publisherId}:${keyId}`;
    if (publishers.has(id) && publishers.get(id) !== publisher) throw new Error(`Publisher changed for ${id}`);
    publishers.set(id, publisher);
    const key = `${id}:${version}`;
    const old = versions.get(key);
    if (old && (old.sha256 !== sha256 || old.url !== entry.url || old.sizeBytes !== sizeBytes)) {
      throw new Error(`Published entry is immutable: ${key}`);
    }
    if (!old) versions.set(key, entry);
  }
  const next = { ...registry, entries: [...versions].sort(byPath).map(([, entry]) => entry) };
  if (next.entries.length > 1000 || Buffer.byteLength(json(next)) > MAX_REGISTRY_BYTES) {
    throw new Error('Registry exceeds the desktop host limits');
  }
  return next;
}

function publicHttps(url) {
  return url.protocol === 'https:' && !url.username && !url.password && !url.port && !url.hash
    && !url.hostname.endsWith('.') && !url.hostname.includes('*') && !isIpLiteral(url.hostname);
}

function isIpLiteral(host) {
  return /^[\d.]+$/.test(host) || host.startsWith('[');
}

function validateManifest(value) {
  if (value?.formatVersion !== 1 || value.apiVersion !== 1 || !kinds.includes(value.kind)
    || !packageId(value.id) || !packageId(value.publisherId) || !name(value.name, 120)
    || value.description !== undefined && (typeof value.description !== 'string' || value.description.length > 1000)
    || !stable(value.version) || !stable(value.minAppVersion)
    || !Number.isSafeInteger(value.storageSchemaVersion) || value.storageSchemaVersion < 0
    || !isPluginEntry(value.entry)
    || value.icon !== undefined && !isSafeIconRef(value.icon)
    || value.ui !== undefined && !isSafeUiDeclaration(value.ui)) {
    throw new Error('Invalid .nmp v1 manifest');
  }
  if (value.kind === 'catalog' && (!list(value.providers, 16, (provider) => provider && packageId(provider.key)
    && list(provider.platforms, 32, packageId) && unique(provider.platforms)
    && list(provider.methods, methods.length, (method) => methods.includes(method)) && unique(provider.methods)
    && (provider.discoverSections === undefined || provider.methods.includes('discover')
      && list(provider.discoverSections, sections.length, (section) => sections.includes(section)) && unique(provider.discoverSections)))
    || !unique(value.providers.map(({ key }) => key)))) {
    throw new Error('Invalid or duplicate Provider declaration');
  }
  if (value.permissions !== undefined && !isPluginPermissionList(value.permissions)) {
    throw new Error('Invalid or duplicate HTTPS permission');
  }
  if (value.kind === 'source') validateSourceManifest(value);
  else if (value.source !== undefined) throw new Error('Only source packages declare a resolver');
}

export function isPluginPermissionList(permissions) {
  return list(permissions, 32, (permission) => permission
    && packageId(permission.key) && permission.name === 'net.https' && name(permission.reason, 240)
    && (permission.required === undefined || typeof permission.required === 'boolean')
    && list(permission.origins, 32, (origin) => {
      try {
        const url = new URL(origin);
        return typeof origin === 'string' && origin === url.origin && publicHttps(url);
      } catch { return false; }
    }) && unique(permission.origins)) && unique(permissions.map(({ key }) => key));
}

function isSafeUiDeclaration(value) {
  if (!value || typeof value !== 'object' || typeof value.home !== 'string') return false;
  const home = value.home.trim();
  if (!home || home.length > 2048 || home !== value.home) return false;
  if (home.startsWith('https://')) {
    try {
      const url = new URL(home);
      return url.protocol === 'https:' && !url.username && !url.password;
    } catch { return false; }
  }
  return validPath(home) && home.endsWith('.html');
}

function validateSourceManifest({ id, source, permissions = [], providers, storageSchemaVersion }) {
  if (providers !== undefined || storageSchemaVersion !== 0 || !source || typeof source !== 'object') {
    throw new Error('Invalid source declaration');
  }
  if (source.mode === 'import') {
    if (id !== 'com.noramusic.source.luoxue' || source.protocol !== 'lx' || permissions.length
      || ['platforms', 'mediaPermission', 'requestPermission', 'providerId'].some((key) => Object.hasOwn(source, key))) {
      throw new Error('The LX importer cannot declare playback capabilities or permissions');
    }
    return;
  }
  if (source.mode !== undefined || !['lx', 'ceru-v3'].includes(source.protocol)
    || !source.platforms || typeof source.platforms !== 'object' || Array.isArray(source.platforms)) {
    throw new Error('Invalid source declaration');
  }
  const platforms = Object.entries(source.platforms);
  if (!list(platforms, 32, ([platform, values]) => packageId(platform)
    && (source.protocol !== 'lx' || lxPlatforms.includes(platform))
    && list(values, qualities.length, (quality) => qualities.includes(quality)) && unique(values))) {
    throw new Error('Invalid source platform or quality');
  }
  if (source.protocol === 'ceru-v3' ? !packageId(source.providerId) : source.providerId !== undefined) {
    throw new Error('Only a Ceru v3 source requires a provider ID');
  }
  if (!permissions.some(({ key, required }) => key === source.mediaPermission && required === true)) {
    throw new Error('A source needs a required HTTPS permission for its media');
  }
  if (source.requestPermission !== undefined && (source.protocol !== 'lx'
    || !permissions.some(({ key }) => key === source.requestPermission))) {
    throw new Error('LX requestPermission must reference a declared HTTPS permission');
  }
}

function validPath(path) {
  return name(path, 240) && path.split('/').every((part) => /^[A-Za-z0-9_.-]{1,128}$/.test(part)
    && !part.endsWith('.') && !reserved.test(part))
    && !/^(?:manifest|signature)\.json(?:\/|$)/i.test(path);
}

export function isPluginEntry(path) {
  return validPath(path) && path.endsWith('.js');
}

async function readInput(root, relativePath, max) {
  const path = await realpath(join(root, relativePath));
  const resolved = relative(root, path);
  const info = await stat(path);
  if (!resolved || resolved.split(/[\\/]/)[0] === '..' || isAbsolute(resolved) || !info.isFile() || info.size > max) {
    throw new Error(`Invalid authoring input: ${relativePath}`);
  }
  return await readFile(path);
}

function publicIdentity(key) {
  if (key.type !== 'private' || key.asymmetricKeyType !== 'ed25519') throw new Error('Expected an Ed25519 private key');
  const der = createPublicKey(key).export({ format: 'der', type: 'spki' });
  return { der, keyId: sha256(der) };
}

const byPath = ([a], [b]) => a < b ? -1 : a > b ? 1 : 0;

function signaturePayload(files) {
  return Buffer.from(JSON.stringify({
    files: files.map(([path, bytes]) => ({ path, sha256: sha256(bytes), sizeBytes: bytes.length })),
    purpose: 'noramusic-nmp-v1',
  }));
}

// Read our packer's exact ZIP format without extracting or executing any content.
function readPackedFiles(bytes, minFiles, maxFiles) {
  const files = new Map();
  let offset = 0;
  while (offset + 30 <= bytes.length && bytes.readUInt32LE(offset) === 0x04034b50) {
    const nameLength = bytes.readUInt16LE(offset + 26);
    const start = offset + 30 + nameLength + bytes.readUInt16LE(offset + 28);
    const end = start + bytes.readUInt32LE(offset + 18);
    const path = bytes.toString('ascii', offset + 30, offset + 30 + nameLength);
    if (files.size === maxFiles || end > bytes.length || files.has(path)) throw new Error('Invalid .nmp archive');
    files.set(path, bytes.subarray(start, end));
    offset = end;
  }
  const sorted = [...files].sort(byPath);
  if (files.size < minFiles || !zip(sorted).equals(bytes)) throw new Error('Expected an archive from the NoraMusic pack tool');
  return new Map(sorted);
}

function iconMimeForPath(path) {
  if (!validPath(path)) return undefined;
  const lower = path.toLowerCase();
  for (const [ext, mime] of Object.entries(iconMimes)) {
    if (lower.endsWith(ext)) return mime;
  }
  return undefined;
}

function isSafeSvg(svg) {
  return svg.includes('<svg') && !unsafeSvgPattern.test(svg);
}

function isSafeIconRef(value) {
  if (typeof value !== 'string' || !value || value !== value.trim()) return false;
  if (iconMimeForPath(value)) return true;
  if (value.startsWith('data:image/')) {
    if (value.length > MAX_INLINE_ICON || !dataIconPattern.test(value)) return false;
    if (value.startsWith('data:image/svg+xml;base64,')) {
      const decoded = Buffer.from(value.slice('data:image/svg+xml;base64,'.length), 'base64').toString('utf8');
      return isSafeSvg(decoded);
    }
    return true;
  }
  if (value.length <= 1024 && value.startsWith('https://')) {
    try { return publicHttps(new URL(value)); } catch { return false; }
  }
  return false;
}

function validateIconBytes(path, bytes) {
  const mime = iconMimeForPath(path);
  if (!mime || !bytes?.length || bytes.length > MAX_ICON_BYTES) {
    throw new Error(`Invalid plugin icon file: ${path}`);
  }
  if (mime === 'image/svg+xml' && !isSafeSvg(utf8.decode(bytes))) {
    throw new Error(`Unsafe SVG plugin icon: ${path}`);
  }
}

// Small ZIP writer for the fixed set of known files. STORE and a fixed date keep bytes stable.
function zip(files) {
  const data = [];
  const index = [];
  let offset = 0;
  for (const [path, bytes] of files) {
    const filename = Buffer.from(path, 'ascii');
    const checksum = crc32(bytes);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x21, 12); // 1980-01-01, 00:00:00
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(bytes.length, 18);
    local.writeUInt32LE(bytes.length, 22);
    local.writeUInt16LE(filename.length, 26);
    data.push(local, filename, bytes);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(0x0314, 4); // regular Unix file, ZIP version 2.0
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x21, 14);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(bytes.length, 20);
    central.writeUInt32LE(bytes.length, 24);
    central.writeUInt16LE(filename.length, 28);
    central.writeUInt32LE(0x81a40000, 38); // regular file, mode 0644
    central.writeUInt32LE(offset, 42);
    index.push(central, filename);
    offset += local.length + filename.length + bytes.length;
  }
  const directory = Buffer.concat(index);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...data, directory, end]);
}
