import assert from 'node:assert/strict';
import { createHash, createPublicKey, generateKeyPairSync, verify } from 'node:crypto';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { catalogFolders, catalogIds } from '../tools/catalogs.mjs';
import { examples, sourcePlugins } from '../tools/examples.mjs';
import { mergeRegistry, pack, publisherRecord, readSource, registryEntry } from '../tools/nmp.mjs';
import { verifyRelease } from '../tools/verify-release.mjs';

test('the six packed catalogs register a plugin home layout without contacting providers', async () => {
  const sources = await Promise.all(catalogFolders.map((folder) => readSource(folder)));
  for (const [index, source] of sources.entries()) {
    const artifact = pack(source);
    const entry = zipStoredFiles(artifact.bytes).get(artifact.manifest.entry).toString();
    const module = { exports: null };
    runInNewContext(entry, { module, definePlugin: (value) => value });
    const { providers, minAppVersion } = artifact.manifest;
    assert.equal(minAppVersion, '0.1.5');
    assert.deepEqual(providers[0].methods, ['search', 'home', 'getPlaylist', 'getLyrics', 'resolvePlaylistRef']);
    let registered;
    module.exports.setup({
      catalog: { register(key, provider) {
        assert.equal(key, catalogIds[index]);
        registered = provider;
      } },
      net: { request() { assert.fail('The initial layout must not wait for a network request'); } },
    });
    assert.equal(typeof registered.getLyrics, 'function');
    const home = await registered.home({ pageId: 'home', cursor: null, limit: 30 });
    assert(home.nodes.some((item) => item.children?.some((child) => child.type === 'feed')));
    const tabs = home.nodes.find((item) => item.id === 'home-tabs');
    for (const [kind, label] of [['album', '专辑'], ['artist', '歌手']]) {
      const tab = tabs?.options.slice(0, tabs.shortcuts).find((option) => option.label === label);
      assert.equal(tab?.action.pageId, `${kind}s`);
      const page = await registered.home({ pageId: tab.action.pageId, cursor: null, limit: 30 });
      assert(page.nodes.some((item) => item.children?.some((child) =>
        child.type === 'feed' && child.pageId === `${kind}-list`)));
    }
  }
});

test('the same source and key reproduce a ZIP verifiable using the .nmp signing contract', async () => {
  const source = await readSource(join(examples, 'catalog-studio'));
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const artifact = pack(source, privateKey);
  assert.deepEqual(artifact.bytes, pack(source, privateKey).bytes);
  const files = zipStoredFiles(artifact.bytes);
  assert.equal(files.get('index.js').toString(), source.source);
  const { alg, signature, keyId } = JSON.parse(files.get('signature.json'));
  const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
  assert.equal(alg, 'Ed25519');
  assert.equal(keyId, hash(createPublicKey(privateKey).export({ type: 'spki', format: 'der' })));
  files.delete('signature.json');
  const canonical = JSON.stringify({
    files: [...files].map(([path, bytes]) => ({ path, sha256: hash(bytes), sizeBytes: bytes.length })),
    purpose: 'noramusic-nmp-v1',
  });
  assert.equal(verify(null, Buffer.from(canonical), publicKey, Buffer.from(signature, 'base64')), true);
});

test('a release keeps prior versions and rejects changed bytes under an existing version', async () => {
  const source = await readSource(join(examples, 'catalog-studio'));
  const { privateKey } = generateKeyPairSync('ed25519');
  const base = 'https://example.org/releases/';
  const initial = registryEntry(pack(source, privateKey), base);
  const current = mergeRegistry({ schemaVersion: 1, entries: [] }, [initial]);
  const next = registryEntry(pack({ ...source, manifest: { ...source.manifest, version: '1.1.0' } }, privateKey), base);
  assert.deepEqual(mergeRegistry(current, [initial, next]).entries, [initial, next]);
  const changed = registryEntry(pack({ ...source, source: source.source + '\n' }, privateKey), base);
  assert.throws(() => mergeRegistry(current, [changed]), /immutable/);
});

test('the LX importer and a playback resolver sign as source entries with distinct capabilities', async () => {
  const packages = await Promise.all(sourcePlugins.map(readSource));
  const { privateKey } = generateKeyPairSync('ed25519');
  const entries = packages.map((source) => registryEntry(pack(source, privateKey), 'https://example.org/v1/'));
  const index = mergeRegistry({ schemaVersion: 1, entries: [] }, entries);
  assert.deepEqual(index.entries.map(({ id, kind }) => [id, kind]), [
    ['com.noramusic.source.ceru', 'source'],
    ['com.noramusic.source.luoxue', 'source'],
  ]);
  const [importer, resolver] = packages;
  assert.deepEqual(importer.manifest.source, { protocol: 'lx', mode: 'import' });
  assert.equal(importer.manifest.permissions, undefined);
  assert.throws(() => pack({ ...importer, manifest: {
    ...importer.manifest, permissions: resolver.manifest.permissions,
  } }, privateKey), /cannot declare playback capabilities or permissions/);
  assert.throws(() => pack({ ...importer, manifest: {
    ...importer.manifest, source: { ...importer.manifest.source, platforms: { tx: ['128k'] } },
  } }, privateKey), /cannot declare playback capabilities or permissions/);
  const permissions = resolver.manifest.permissions.map((permission) => ({ ...permission, required: false }));
  assert.throws(() => pack({ ...resolver, manifest: { ...resolver.manifest, permissions } }, privateKey), /required HTTPS permission/);
});

test('release verification requires every new asset, its desktop signature, and unchanged history', async (t) => {
  const root = await releaseTestDirectory(t);
  const stage = join(root, 'stage');
  const index = join(stage, 'registry.json');
  const previous = join(root, 'registry.json');
  const publisherRecords = join(root, 'publishers.json');
  const verifyStage = () => verifyRelease({ index, previous, publisherRecords });
  const writeIndex = (entries) => writeFile(index, JSON.stringify({ schemaVersion: 1, entries }));

  const studio = await readSource(join(examples, 'catalog-studio'));
  const { privateKey } = generateKeyPairSync('ed25519');
  const oldEntry = registryEntry(pack(studio, privateKey), 'https://example.org/v1/');
  const candidate = { ...studio, manifest: { ...studio.manifest, version: '1.1.0' } };
  const signed = pack(candidate, privateKey);
  const entry = registryEntry(signed, 'https://example.org/v2/');
  const sessions = await readSource(join(examples, 'catalog-sessions'));
  const missing = registryEntry(pack(sessions, privateKey), 'https://example.org/v2/');
  const asset = join(stage, signed.fileName);
  await mkdir(stage);
  await writeFile(previous, JSON.stringify({ schemaVersion: 1, entries: [oldEntry] }));
  await writeFile(publisherRecords, JSON.stringify([publisherRecord(studio.manifest.publisherId, 'Local test', privateKey)]));
  await writeFile(asset, signed.bytes);

  await writeIndex([oldEntry, entry]);
  assert.deepEqual(await verifyStage(), [{ file: signed.fileName, sha256: entry.sha256, keyId: entry.keyId }]);

  await writeIndex([entry]);
  await assert.rejects(verifyStage(), /Published entry was removed or changed/);

  await writeIndex([oldEntry, entry, missing]);
  await assert.rejects(verifyStage(), /Missing staged \.nmp/);

  await writeIndex([oldEntry, { ...entry, name: 'Different name' }]);
  await assert.rejects(verifyStage(), /name.*registry/);

  const { privateKey: otherKey } = generateKeyPairSync('ed25519');
  const changed = pack({ ...candidate, source: `${candidate.source}\n// changed release source` }, otherKey);
  await writeFile(asset, changed.bytes);
  const tamperedEntry = { ...entry, sizeBytes: changed.sizeBytes, sha256: changed.sha256 };
  await writeIndex([oldEntry, tamperedEntry]);
  await assert.rejects(verifyStage(), /Invalid \.nmp signature/);
  await writeIndex([oldEntry, registryEntry(changed, 'https://example.org/v2/')]);
  await assert.rejects(verifyStage(), /Publisher changed/);
});

test('public download checks use the official release redirect and reject unavailable or changed bytes', async (t) => {
  const root = await releaseTestDirectory(t);
  const stage = join(root, 'stage');
  const index = join(stage, 'registry.json');
  const previous = join(root, 'registry.json');
  const publisherRecords = join(root, 'publishers.json');
  const source = await readSource(join(examples, 'catalog-studio'));
  const { privateKey } = generateKeyPairSync('ed25519');
  const signed = pack(source, privateKey);
  const entry = registryEntry(signed, 'https://github.com/NoraMusic/NoraMusic-Plugins/releases/download/v1.0.0/');
  const asset = 'https://release-assets.githubusercontent.com/demo/signed-file?token=fixture';
  await mkdir(stage);
  await Promise.all([
    writeFile(index, JSON.stringify({ schemaVersion: 1, entries: [entry] })),
    writeFile(previous, JSON.stringify({ schemaVersion: 1, entries: [] })),
    writeFile(publisherRecords, JSON.stringify([publisherRecord(source.manifest.publisherId, 'Local test', privateKey)])),
    writeFile(join(stage, signed.fileName), signed.bytes),
  ]);

  const requests = [];
  const verifyDownload = (respond, redirect = asset) => verifyRelease({
    index, previous, publisherRecords, checkDownloads: true,
    fetchPackage: async (url, options) => {
      assert.equal(options.redirect, 'manual');
      assert.equal(options.headers.authorization, undefined);
      requests.push(url.href);
      if (url.href === entry.url) return Response.redirect(redirect, 302);
      assert.equal(url.href, asset);
      return respond();
    },
  });
  await verifyDownload(() => new Response(signed.bytes));
  assert.deepEqual(requests.splice(0), [entry.url, asset]);

  const changed = Buffer.from(signed.bytes);
  changed[0] ^= 1;
  await assert.rejects(verifyDownload(() => new Response(changed)), /size or SHA-256 does not match/);
  await assert.rejects(verifyDownload(() => new Response(null, { status: 404 })), /HTTP 404/);
  requests.length = 0;
  await assert.rejects(verifyDownload(() => new Response(signed.bytes), 'https://unrelated.example/file'), /Unexpected GitHub Release redirect/);
  assert.deepEqual(requests, [entry.url]);
});

test('public download checks accept packages at a fixed commit in the official repository', async (t) => {
  const root = await releaseTestDirectory(t);
  const stage = join(root, 'stage');
  const index = join(stage, 'registry.json');
  const previous = join(root, 'registry.json');
  const publisherRecords = join(root, 'publishers.json');
  const source = await readSource(join(examples, 'catalog-studio'));
  const { privateKey } = generateKeyPairSync('ed25519');
  const signed = pack(source, privateKey);
  const rawBase = 'https://raw.githubusercontent.com/NoraMusic/NoraMusic-Plugins/';
  const commit = 'a'.repeat(40);
  const entry = registryEntry(signed, `${rawBase}${commit}/packages/`);
  await mkdir(stage);
  await Promise.all([
    writeFile(previous, JSON.stringify({ schemaVersion: 1, entries: [] })),
    writeFile(publisherRecords, JSON.stringify([publisherRecord(source.manifest.publisherId, 'Local test', privateKey)])),
    writeFile(join(stage, signed.fileName), signed.bytes),
  ]);

  const requests = [];
  const verifyRaw = async (candidate, respond) => {
    await writeFile(index, JSON.stringify({ schemaVersion: 1, entries: [candidate] }));
    return verifyRelease({
      index, previous, publisherRecords, checkDownloads: true,
      fetchPackage: async (url, options) => {
        assert.equal(options.redirect, 'manual');
        requests.push(url.href);
        return respond();
      },
    });
  };
  assert.deepEqual(await verifyRaw(entry, () => new Response(signed.bytes)), [
    { file: signed.fileName, sha256: entry.sha256, keyId: entry.keyId },
  ]);
  assert.deepEqual(requests.splice(0), [entry.url]);
  await assert.rejects(verifyRaw(entry, () => new Response(Buffer.alloc(signed.sizeBytes))), /size or SHA-256 does not match/);
  assert.deepEqual(requests.splice(0), [entry.url]);
  await assert.rejects(verifyRaw(entry, () => Response.redirect(entry.url, 302)), /Unexpected GitHub Raw redirect/);
  assert.deepEqual(requests.splice(0), [entry.url]);

  for (const url of [entry.url.replace(commit, 'main'), entry.url.replace('/NoraMusic-Plugins/', '/other-repository/')]) {
    await assert.rejects(verifyRaw({ ...entry, url }, () => new Response(signed.bytes)), /commit-pinned GitHub Raw package URL/);
  }
  assert.deepEqual(requests, []);
});

async function releaseTestDirectory(t) {
  const scratch = await realpath(tmpdir());
  const root = await mkdtemp(join(scratch, 'nora-verify-release-'));
  t.after(async () => {
    const resolved = await realpath(root);
    if (resolved === root && dirname(resolved) === scratch && basename(resolved).startsWith('nora-verify-release-')) {
      await rm(resolved, { recursive: true, force: true });
    }
  });
  return root;
}

function zipStoredFiles(bytes) {
  const entries = new Map();
  for (let offset = 0; bytes.readUInt32LE(offset) === 0x04034b50;) {
    assert.equal(bytes.readUInt16LE(offset + 8), 0);
    const size = bytes.readUInt32LE(offset + 18);
    const nameLength = bytes.readUInt16LE(offset + 26);
    const payload = offset + 30 + nameLength + bytes.readUInt16LE(offset + 28);
    const path = bytes.toString('ascii', offset + 30, offset + 30 + nameLength);
    entries.set(path, bytes.subarray(payload, payload + size));
    offset = payload + size;
  }
  return entries;
}
