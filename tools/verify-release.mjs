import { readdir, readFile, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { MAX_REGISTRY_BYTES, mergeRegistry, parsePublisherRecords, verifyReleaseArtifact } from './nmp.mjs';

export async function verifyRelease({ index, previous, publisherRecords }) {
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
  return checked.sort((a, b) => a.file.localeCompare(b.file));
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
