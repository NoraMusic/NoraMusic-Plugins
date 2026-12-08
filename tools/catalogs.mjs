import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { pack, readSource } from './nmp.mjs';

export const catalogIds = ['wy', 'mg', 'kg', 'kw', 'tx', 'qs'];
export const catalogFolders = catalogIds.map((id) =>
  fileURLToPath(new URL(`../catalogs/${id}/`, import.meta.url))
);

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({
    options: {
      out: { type: 'string', default: 'dist/catalogs' },
    },
  });
  const destination = resolve(values.out);
  const artifacts = await Promise.all(
    catalogFolders.map(async (folder) => pack(await readSource(folder)))
  );
  await mkdir(destination, { recursive: true });
  await Promise.all(
    artifacts.map(({ bytes, fileName }) => writeFile(join(destination, fileName), bytes))
  );
  for (const artifact of artifacts) {
    console.log(`${artifact.sha256}  ${join(destination, artifact.fileName)}`);
  }
  console.log(`Built ${artifacts.length} production catalog .nmp packages in ${destination}`);
}
