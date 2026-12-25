import {createHomeMemory,exportHomeMemory} from './HomeMemory.js';
import {ownerSnapshotFile} from './OwnerSnapshotFile.mjs';

function memoryFile(directory,{worldId,actorId}) {
  return ownerSnapshotFile(directory,{kind:'home-memory',worldId,actorId,maxBytes:128*1024});
}
function translateError(error) {
  if (error.message === 'OWNER_SNAPSHOT_TOO_LARGE') throw new TypeError('HOME_MEMORY_TOO_LARGE');
  throw error;
}

// The host owns the directory and scope. One writer per actor/world.
export async function loadHomeMemory(directory, config) {
  const empty = createHomeMemory(config);
  const snapshot = await memoryFile(directory,empty.snapshot()).read().catch(translateError);
  return snapshot === undefined ? empty : createHomeMemory(config,snapshot);
}
export async function saveHomeMemory(directory, memory) {
  const snapshot = exportHomeMemory(memory);
  await memoryFile(directory,snapshot).write(snapshot).catch(translateError);
}
