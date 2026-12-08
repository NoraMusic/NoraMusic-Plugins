import { createHash } from 'node:crypto';
import { readdir, readFile, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { MAX_REGISTRY_BYTES, mergeRegistry, parsePublisherRecords, verifyReleaseArtifact } from './nmp.mjs';

const officialReleasePath = /^\/NoraMusic\/NoraMusic-Plugins\/releases\/download\/[^/]+\/[^/]+$/;
const officialRawPackagePath = /^\/NoraMusic\/NoraMusic-Plugins\/[a-f0-9]{40}\/packages\/[^/]+$/;

export async function verifyRelease({ index, previous, publisherRecords, checkDownloads = false, fetchPackage = fetch }) {
  const folder = dirname(index);
  const [draft, baseline, publishers, files] = await Promise.all([
    readRegistry(index),
    readRegistry(previous),
    readFile(publisherRecords, 'utf8').then((text) => parsePublisherRecords(JSON.parse(text))),
    readdir(folder, { withFileTypes: true }),
  ]);
  mergeRegistry(baseline, draft.entries);

  const draftEntries = new Map(draft.entries.map((entry) => [fileName(entry), entry]));
  const historical = new Set();
  for (const entry of baseline.entries) {
    const name = fileName(entry);
    if (!isDeepStrictEqual(draftEntries.get(name), entry)) {
      throw new Error(`Published entry was removed or changed: ${entry.id} ${entry.version}`);
    }
    historical.add(name);
  }
  const staged = files.filter(({ name }) => name.toLowerCase().endsWith('.nmp'));
  if (!staged.length) throw new Error('Expected staged .nmp files beside the release registry');
  const stagedNames = new Set(staged.map(({ name }) => name));
  for (const name of draftEntries.keys()) {
    if (!historical.has(name) && !stagedNames.has(name)) throw new Error(`Missing staged .nmp: ${name}`);
  }

  const checked = [];
  for (const file of staged) {
    const entry = draftEntries.get(file.name);
    if (!file.isFile() || !entry) throw new Error(`Unexpected staged .nmp: ${file.name}`);
    if (!new URL(entry.url).pathname.endsWith(`/${file.name}`)) {
      throw new Error(`The registry URL does not end with the staged filename: ${file.name}`);
    }
    const path = join(folder, file.name);
    if ((await stat(path)).size !== entry.sizeBytes) throw new Error(`Package size does not match the registry: ${file.name}`);
    verifyReleaseArtifact(await readFile(path), entry, publishers);
    checked.push({ file: file.name, sha256: entry.sha256, keyId: entry.keyId });
  }
  if (checkDownloads) {
    for (const { file } of checked) await verifyDownload(draftEntries.get(file), fetchPackage);
  }
  return checked.sort((a, b) => a.file.localeCompare(b.file));
}

async function verifyDownload(entry, fetchPackage) {
  const file = fileName(entry);
  const url = new URL(entry.url);
  const releaseAsset = url.origin === 'https://github.com' && officialReleasePath.test(url.pathname);
  const rawPackage = url.origin === 'https://raw.githubusercontent.com' && officialRawPackagePath.test(url.pathname);
  if (url.search || (!releaseAsset && !rawPackage)) {
    throw new Error(`Expected an official GitHub Release URL or a commit-pinned GitHub Raw package URL for ${file}`);
  }
  const signal = AbortSignal.timeout(20_000);
  const request = (address) => fetchPackage(address, {
    signal, redirect: 'manual', headers: { accept: 'application/octet-stream', 'accept-encoding': 'identity' },
  });
  let response = await request(url);
  if ([301, 302, 303, 307, 308].includes(response.status)) {
    const location = response.headers.get('location');
    await response.body?.cancel().catch(() => {});
    if (rawPackage) throw new Error(`Unexpected GitHub Raw redirect for ${file}`);
    const asset = location && URL.parse(location, url);
    if (!asset || asset.protocol !== 'https:' || asset.origin !== 'https://release-assets.githubusercontent.com'
      || asset.username || asset.password || asset.hash) {
      throw new Error(`Unexpected GitHub Release redirect for ${file}`);
    }
    response = await request(asset);
  }
  if (response.status !== 200 || !response.body) {
    await response.body?.cancel().catch(() => {});
    throw new Error(`Public download failed for ${file}: HTTP ${response.status}`);
  }
  const hash = createHash('sha256');
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > entry.sizeBytes) throw new Error(`Public download exceeds the expected size: ${file}`);
    hash.update(chunk);
  }
  if (size !== entry.sizeBytes || hash.digest('hex') !== entry.sha256) {
    throw new Error(`Public download size or SHA-256 does not match: ${file}`);
  }
}

async function readRegistry(path) {
  const bytes = await readFile(path);
  if (bytes.length > MAX_REGISTRY_BYTES) throw new Error(`Registry exceeds the desktop host limits: ${path}`);
  const input = JSON.parse(bytes.toString('utf8'));
  const parsed = mergeRegistry(input, []);
  if (parsed.entries.length !== input.entries.length) throw new Error(`Duplicate registry entries: ${path}`);
  return parsed;
}

function fileName({ id, version }) {
  return `${id}-${version}.nmp`;
}
