import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { test } from 'node:test';
import { exportShipHub, verifyShipHub } from '../tools/export-shiphub.mjs';
import { json, pack, parsePublisherRecords, publisherRecord, registryEntry, verifyReleaseArtifact } from '../tools/nmp.mjs';

const catalog = {
  formatVersion: 1,
  apiVersion: 1,
  id: 'com.noramusic.catalog.fixture',
  publisherId: 'com.noramusic',
  name: '测试曲库',
  author: '测试作者',
  description: 'ShipHub 导出测试',
  version: '1.10.0',
  minAppVersion: '0.1.0',
  kind: 'catalog',
  entry: 'fixture.js',
  storageSchemaVersion: 0,
  providers: [{ key: 'fixture', platforms: ['kw'], methods: ['search'] }],
  permissions: [{ key: 'search', name: 'net.https', origins: ['https://example.com'], reason: '读取示例元数据' }],
};
const luoxue = {
  formatVersion: 1,
  apiVersion: 1,
  id: 'com.noramusic.source.luoxue',
  publisherId: 'com.noramusic.examples',
  name: '洛雪音源',
  version: '0.0.1',
  minAppVersion: '0.0.1',
  kind: 'source',
  entry: 'index.js',
  storageSchemaVersion: 0,
  source: { protocol: 'lx', mode: 'import' },
};
const script = 'module.exports = definePlugin({ setup() {} });\n';
const icon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciLz4=';
const appId = 'noramusic-desktop';

async function testRepository(t, entries = []) {
  const scratch = await realpath(tmpdir());
  const root = await mkdtemp(join(scratch, 'nora-export-shiphub-'));
  t.after(async () => {
    const resolved = await realpath(root);
    if (resolved === root && dirname(resolved) === scratch && basename(resolved).startsWith('nora-export-shiphub-')) {
      await rm(resolved, { recursive: true, force: true });
    }
  });
  await writeFile(join(root, 'registry.json'), json({ schemaVersion: 1, entries }));
  return root;
}

async function source(root, folder, manifest) {
  const path = join(root, folder);
  await mkdir(path, { recursive: true });
  await writeFile(join(path, 'manifest.json'), json(manifest));
  await writeFile(join(path, manifest.entry), script);
}

async function cache(root, manifest) {
  const artifact = pack({ manifest, source: `${script}// Cached build.\n` });
  await mkdir(join(root, 'packages'), { recursive: true });
  await writeFile(join(root, 'packages', artifact.fileName), artifact.bytes);
  return artifact;
}

test('ShipHub exports the newest source versions, reuses existing bytes, and packs missing archives unsigned', async (t) => {
  const root = await testRepository(t, [{ id: catalog.id, version: '1.9.0', icon }]);
  const cached = await cache(root, catalog);
  await source(root, 'catalogs/fixture', catalog);
  const sourceManifest = { ...luoxue };
  delete sourceManifest.minAppVersion;
  await source(root, 'sources/luoxue', sourceManifest);

  const out = join(root, 'shiphub');
  const appId = 'fixture-desktop';
  const catalogDir = join(out, appId, 'plugin', catalog.id);
  await mkdir(catalogDir, { recursive: true });
  await writeFile(join(catalogDir, `${catalog.id}-1.9.0.nmp`), 'old export');
  await writeFile(join(catalogDir, 'keep.txt'), 'additional notes');

  const exported = await exportShipHub({ root, out, appId });
  assert.deepEqual(exported.map(({ manifest, reused }) => [manifest.id, reused]), [[catalog.id, true], [luoxue.id, false]]);
  const [catalogAsset, sourceAsset] = await verifyShipHub({ out, appId });
  assert.deepEqual(await readFile(join(catalogDir, cached.fileName)), cached.bytes);
  assert.deepEqual((await readdir(catalogDir)).sort(), [cached.fileName, 'keep.txt', 'manifest.json'].sort());
  assert.deepEqual(catalogAsset.manifest, {
    schema_version: 1,
    id: catalog.id,
    app_id: appId,
    scope: 'app_exclusive',
    category: 'plugin',
    name: catalog.name,
    version: catalog.version,
    author: catalog.author,
    description: catalog.description,
    platforms: ['windows', 'macos', 'linux'],
    tags: ['catalog'],
    compatibility: { min_app_version: '0.1.0', max_app_version: null },
    preview: { icon: 'disc-3' },
    artifact: {
      file: cached.fileName,
      size_bytes: cached.bytes.length,
      sha256: createHash('sha256').update(cached.bytes).digest('hex'),
    },
    payload: {
      runtime: 'js-sandbox',
      entry: catalog.entry,
      hooks: ['music_catalog'],
      permissions: catalog.permissions,
      kind: 'catalog',
      publisher: catalog.publisherId,
      icon_svg: icon,
    },
    updated_at: new Date(catalogAsset.manifest.updated_at).toISOString(),
  });
  const unsigned = pack({ manifest: { ...sourceManifest, minAppVersion: '0.0.1' }, source: script });
  assert.deepEqual(await readFile(join(sourceAsset.directory, unsigned.fileName)), unsigned.bytes);
  assert.equal(sourceAsset.manifest.author, 'NoraMusic');
  assert.deepEqual(sourceAsset.manifest.compatibility, { min_app_version: '0.0.1', max_app_version: null });
  assert.deepEqual(sourceAsset.manifest.tags, ['source', 'lx']);
  assert.deepEqual(sourceAsset.manifest.preview, { icon: 'radio' });
  assert.deepEqual(sourceAsset.manifest.payload, {
    runtime: 'js-sandbox',
    entry: luoxue.entry,
    hooks: ['music_source'],
    permissions: [],
    kind: 'source',
    publisher: luoxue.publisherId,
  });
});

test('ShipHub can export a registry-only plugin using the newest cached version', async (t) => {
  const older = { ...catalog, version: '1.9.0', name: '旧版曲库' };
  const root = await testRepository(t, [catalog, older].map(({ id, version }) => ({ id, version })));
  await cache(root, older);
  const newest = await cache(root, catalog);
  const [{ manifest, directory, reused }] = await exportShipHub({ root });
  assert.equal(reused, true);
  assert.equal(manifest.version, catalog.version);
  assert.equal(manifest.name, catalog.name);
  assert.equal(manifest.payload.entry, catalog.entry);
  assert.deepEqual(await readFile(join(directory, newest.fileName)), newest.bytes);
});

test('ShipHub signs from source when a private key is supplied, even with a reusable archive', async (t) => {
  const root = await testRepository(t);
  await source(root, 'catalogs/fixture', catalog);
  const cached = await cache(root, catalog);
  const { privateKey } = generateKeyPairSync('ed25519');
  const key = join(root, 'shiphub-test.pem');
  await writeFile(key, privateKey.export({ type: 'pkcs8', format: 'pem' }));
  const [{ manifest, directory, reused }] = await exportShipHub({ root, key });
  const bytes = await readFile(join(directory, manifest.artifact.file));
  assert.equal(reused, false);
  assert.notDeepEqual(bytes, cached.bytes);
  const expected = pack({ manifest: catalog, source: script }, privateKey);
  const entry = registryEntry(expected, 'https://example.com/packages/');
  const publishers = parsePublisherRecords([publisherRecord(catalog.publisherId, 'Test Publisher', privateKey)]);
  verifyReleaseArtifact(bytes, entry, publishers);
  assert.equal((await verifyShipHub({ out: root })).length, 1);
});

test('ShipHub verification rejects malformed manifests and inconsistent files', async (t) => {
  const root = await testRepository(t);
  await source(root, 'catalogs/fixture', catalog);
  const [{ manifest, directory }] = await exportShipHub({ root });
  const manifestPath = join(directory, 'manifest.json');
  const packagePath = join(directory, manifest.artifact.file);
  const stable = await readFile(packagePath);
  const verify = () => verifyShipHub({ out: root, appId });
  assert.equal((await verify()).length, 1);

  const invalidManifests = [
    [{ ...manifest, icon: 'disc-3' }, /Unknown manifest field: icon/],
    [{ ...manifest, payload: undefined }, /Missing manifest field: payload/],
    [{ ...manifest, app_id: 'another-app' }, /app_id/],
    [{ ...manifest, name: '音'.repeat(67) }, /name/],
    [{ ...manifest, version: '1.2.3-rc.01' }, /expected SemVer/],
    [{ ...manifest, updated_at: '2026-02-30T00:00:00Z' }, /updated_at/],
    [{ ...manifest, preview: { icon: 'Disc3' } }, /preview\.icon/],
    [{ ...manifest, payload: { ...manifest.payload, hooks: ['music_source'] } }, /payload\.hooks/],
    [{ ...manifest, artifact: { ...manifest.artifact, file: `../${manifest.artifact.file}` } }, /artifact\.file/],
    [{ ...manifest, artifact: { ...manifest.artifact, sha256: 'A'.repeat(64) } }, /artifact\.sha256/],
  ];
  for (const [invalid, message] of invalidManifests) {
    await writeFile(manifestPath, json(invalid));
    await assert.rejects(verify, message);
  }
  await writeFile(manifestPath, json(manifest));

  await writeFile(packagePath, stable.subarray(1));
  await assert.rejects(verify, /artifact\.size_bytes/);
  const modified = Buffer.from(stable);
  modified[0] ^= 1;
  await writeFile(packagePath, modified);
  await assert.rejects(verify, /artifact\.sha256/);
  await writeFile(packagePath, stable);

  const stale = join(directory, `${catalog.id}-0.0.1.nmp`);
  await writeFile(stale, stable);
  await assert.rejects(verify, /package files/);
  await rm(stale);
  await rename(directory, join(dirname(directory), 'wrong-plugin-id'));
  await assert.rejects(verify, /id \(must match the plugin directory\)/);
  await assert.rejects(verifyShipHub({ out: root, appId: '../elsewhere' }), /Invalid app ID/);
});
