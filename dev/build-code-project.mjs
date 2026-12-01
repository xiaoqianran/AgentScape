import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildCodeProject } from '../apps/shared/node/WorldCompiler.js';

export { buildCodeProject };

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [entry, destination, id = 'my-project', resourcesFile] = process.argv.slice(2);
  if (!entry || !destination)
    throw new Error('Usage: node dev/build-code-project.mjs entry.js project.json [project-id] [resources.json]');
  const resources = resourcesFile ? JSON.parse(await readFile(resourcesFile, 'utf8')) : {};
  await mkdir(dirname(resolve(destination)), { recursive: true });
  await writeFile(destination, JSON.stringify(await buildCodeProject({ entry, id, resources }), null, 2) + '\n');
  console.log('Editable Code Project written: ' + destination);
}
