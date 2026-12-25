import {createHash, randomUUID} from 'node:crypto';
import {mkdir, open, rename, rm, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createHomeMemory,exportHomeMemory} from './HomeMemory.js';

// Trusted host directory, not an agent or browser filesystem. One writer per actor/world.
const maxBytes = 128 * 1024;
function filename(directory, {worldId,actorId}) {
  const id = createHash('sha256').update(JSON.stringify([worldId,actorId])).digest('hex');
  return join(directory,'home-memory-'+id+'.json');
}
export async function loadHomeMemory(directory, config) {
  const empty = createHomeMemory(config);
  let file;
  try { file = await open(filename(directory,empty.snapshot()),'r'); }
  catch (err) { if (err.code === 'ENOENT') return empty; throw err; }
  try {
    const bytes = Buffer.alloc(maxBytes + 1);
    let used = 0;
    while (used <= maxBytes) {
      const {bytesRead} = await file.read(bytes,used,bytes.length-used);
      if (!bytesRead) break;
      used += bytesRead;
    }
    if (used > maxBytes) throw new TypeError('HOME_MEMORY_TOO_LARGE');
    return createHomeMemory(config,JSON.parse(bytes.toString('utf8',0,used)));
  } finally { await file.close(); }
}
export async function saveHomeMemory(directory, memory) {
  const snapshot = exportHomeMemory(memory);
  const target = filename(directory,snapshot), temp = target + '.' + randomUUID() + '.tmp';
  const body = JSON.stringify(snapshot);
  if (Buffer.byteLength(body) > maxBytes) throw new TypeError('HOME_MEMORY_TOO_LARGE');
  await mkdir(directory,{recursive:true,mode:0o700});
  try {
    await writeFile(temp,body,{flag:'wx',mode:0o600});
    await rename(temp,target);
  } finally { await rm(temp,{force:true}); }
}
