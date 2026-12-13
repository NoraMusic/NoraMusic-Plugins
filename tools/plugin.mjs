import { generateKeyPairSync } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { json, loadSigningKey, mergeRegistry, pack, publisherRecord, readSource, registryEntry } from './nmp.mjs';
import { verifyRelease } from './verify-release.mjs';

export async function packPlugin({ plugin, key, defaultMinAppVersion }) {
  return pack(await readSource(plugin, { defaultMinAppVersion }), key && await loadSigningKey(key));
}

const commands = {
  validate: ['plugin'],
  pack: ['plugin', 'out'],
  keygen: ['key', 'out', 'publisher', 'name'],
  release: ['plugin', 'key', 'base-url', 'out'],
  'verify-release': ['index', 'against', 'publishers'],
};
async function main([command, ...args]) {
  if (!Object.hasOwn(commands, command)) throw new Error('Use validate, pack, keygen, release or verify-release');
  const flags = [...new Set([...commands[command], ...(command === 'pack' ? ['key'] : []), ...(command === 'release' ? ['index'] : [])])];
  const options = Object.fromEntries(flags.map((flag) =>
    [flag, { type: 'string', multiple: command === 'release' && flag === 'plugin' }]));
  if (command === 'verify-release') options['check-downloads'] = { type: 'boolean' };
  const { values } = parseArgs({ args, options });
  for (const flag of commands[command]) if (!values[flag]) throw new Error(`Missing --${flag}`);

  if (command === 'validate') {
    const artifact = await packPlugin(values);
    console.log(`${artifact.manifest.id} ${artifact.manifest.version} is valid`);
  } else if (command === 'pack') {
    const artifact = await packPlugin(values);
    await mkdir(dirname(resolve(values.out)), { recursive: true });
    await writeFile(values.out, artifact.bytes);
    console.log(`${artifact.sha256}  ${values.out}`);
  } else if (command === 'keygen') {
    if (resolve(values.key) === resolve(values.out)) throw new Error('Private key and public record need distinct paths');
    const { privateKey } = generateKeyPairSync('ed25519');
    const record = publisherRecord(values.publisher, values.name, privateKey);
    await mkdir(dirname(resolve(values.key)), { recursive: true });
    await mkdir(dirname(resolve(values.out)), { recursive: true });
    await writeFile(values.key, privateKey.export({ type: 'pkcs8', format: 'pem' }), { flag: 'wx', mode: 0o600 });
    await writeFile(values.out, json([record]), { flag: 'wx' });
    console.log(`Wrote the public publisher record to ${values.out}`);
  } else if (command === 'verify-release') {
    const checked = await verifyRelease({
      index: values.index, previous: values.against, publisherRecords: values.publishers, checkDownloads: values['check-downloads'],
    });
    for (const { file, sha256, keyId } of checked) console.log(`${sha256}  ${file}  Ed25519 ${keyId}`);
    console.log(`Verified ${checked.length} signed package(s) and registry history`);
    if (values['check-downloads']) console.log(`Verified ${checked.length} public download(s)`);
  } else {
    const key = await loadSigningKey(values.key);
    const sources = await Promise.all(values.plugin.map(readSource));
    if (new Set(sources.map(({ manifest }) => manifest.publisherId)).size !== 1) {
      throw new Error('One signing key represents one publisher ID');
    }
    const artifacts = sources.map((source) => pack(source, key));
    if (new Set(artifacts.map(({ fileName }) => fileName)).size !== artifacts.length) throw new Error('Duplicate release files');
    const indexPath = resolve(values.index ?? 'registry.json');
    const destination = resolve(values.out);
    if (resolve(destination, 'registry.json') === indexPath) throw new Error('Use a separate directory to stage the registry');
    const current = JSON.parse(await readFile(indexPath, 'utf8'));
    const registry = mergeRegistry(current, artifacts.map((artifact) => registryEntry(artifact, values['base-url'])));
    await mkdir(destination, { recursive: true });
    await Promise.all(artifacts.map((artifact) => writeFile(join(destination, artifact.fileName), artifact.bytes)));
    await writeFile(join(destination, 'registry.json'), json(registry));
    console.log(`Staged ${artifacts.length} signed package(s) in ${destination}`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
