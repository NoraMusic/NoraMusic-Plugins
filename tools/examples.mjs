import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, promisify } from 'node:util';
import { pack, readSource } from './nmp.mjs';

export const examples = fileURLToPath(new URL('../examples/', import.meta.url));
export const sourcePlugins = ['luoxue', 'ceru'].map((name) => fileURLToPath(new URL(`../sources/${name}/`, import.meta.url)));
export const pluginFolders = ['catalog-studio', 'catalog-sessions'];
const run = promisify(execFile);
const require = createRequire(import.meta.url);

export async function buildTypeScriptExample(output) {
  const source = join(examples, 'catalog-typescript');
  await run(process.execPath, [
    require.resolve('typescript/bin/tsc'), '--project', join(source, 'tsconfig.json'), '--outDir', output,
  ], { windowsHide: true }).catch((error) => {
    const details = [error.stdout, error.stderr].filter(Boolean).join('\n').trim();
    throw new Error(details || error.message, { cause: error });
  });
  await copyFile(join(source, 'manifest.json'), join(output, 'manifest.json'));
  return readSource(output);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: {
    out: { type: 'string', default: 'dist/examples' },
    typescript: { type: 'boolean' },
  } });
  const destination = resolve(values.out);
  const folders = [...pluginFolders.map((folder) => join(examples, folder)), ...sourcePlugins];
  const artifacts = await Promise.all(folders.map(async (folder) => pack(await readSource(folder))));
  if (values.typescript) artifacts.push(pack(await buildTypeScriptExample(join(destination, 'catalog-typescript-build'))));
  await mkdir(destination, { recursive: true });
  await Promise.all([
    ...artifacts.map(({ bytes, fileName }) => writeFile(join(destination, fileName), bytes)),
    copyFile(join(examples, 'lx', 'nora-sample.js'), join(destination, 'nora-sample.js')),
  ]);
  console.log(`Wrote ${artifacts.length} .nmp samples and one LX script to ${destination}`);
}
