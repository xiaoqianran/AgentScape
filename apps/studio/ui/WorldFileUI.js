import { WorldStorage, blobChunks } from '../../../application/scene/WorldStorage.js';
import { WorldDirectory } from '../../../application/scene/WorldDirectory.js';
import { exportWorld, prepareWorld } from '../../../application/scene/WorldIO.js';
import { importWorldArchive } from '../../../application/scene/WorldArchive.js';

/** Browser adapter: persistent hash blocks plus a streaming user-selected file. */
async function browserStorage() {
  if (!globalThis.navigator?.storage?.getDirectory) throw new Error('WORLD_STORAGE_UNAVAILABLE');
  const origin = await navigator.storage.getDirectory();
  const blocks = await origin.getDirectoryHandle('agentscape-world-blocks', { create:true });
  return new WorldStorage(new WorldDirectory(blocks));
}

// OPFS-backed download: do not concatenate a complete archive into JS memory.
async function temporaryDownload(filename) {
  if(!globalThis.document)throw new Error('WORLD_STREAM_SAVE_UNAVAILABLE');
  const root=await navigator.storage?.getDirectory?.();
  if(!root)throw new Error('WORLD_STREAM_SAVE_UNAVAILABLE');
  const tempName='agentscape-export-'+crypto.randomUUID()+filename.slice(filename.lastIndexOf('.'));
  const handle=await root.getFileHandle(tempName,{create:true});
  let writer;
  try {writer=await handle.createWritable();}
  catch(error){await root.removeEntry(tempName).catch(()=>{});throw error;}
  const remove=()=>root.removeEntry(tempName).catch(()=>{});
  return {writer,remove,async publish(){
    const file=await handle.getFile(),url=URL.createObjectURL(file);
    const anchor=document.createElement('a');
    anchor.href=url;anchor.download=filename;anchor.click();
    setTimeout(()=>{URL.revokeObjectURL(url);void remove();},30000);
  }};
}

/** Portable ZIP download, streamed to OPFS when the browser supports it.
 * A caller can explicitly use the in-memory SDK method on older browsers.
 */
export async function exportSceneArchiveFile(scene,environmentId,options={}) {
  if(!globalThis.navigator?.storage?.getDirectory)return null;
  const target=await temporaryDownload('agentscape-'+environmentId+'.scape');
  try {
    const receipt=await scene.saveArchiveTo(target.writer,options);
    if(receipt.status!=='succeeded')throw new Error(receipt.diagnostics?.[0]?.code||'PROJECT_EXPORT_FAILED');
    await target.writer.close();
    await target.publish();
    return receipt.value;
  } catch(error) {
    await target.writer.abort?.().catch(()=>{});
    await target.remove();
    throw error;
  }
}

export async function exportWorldFile(world, environmentId) {
  const filename = 'agentscape-'+environmentId+'.asworld';
  let writer,target;
  if (typeof globalThis.showSaveFilePicker === 'function') {
    // Request user permission before any await other than the picker itself.
    const handle = await globalThis.showSaveFilePicker({
      suggestedName:filename,
      types:[{ description:'AgentScape World', accept:{'application/octet-stream':['.asworld']} }]
    });
    writer = await handle.createWritable();
  } else {
    target=await temporaryDownload(filename);
    writer=target.writer;
  }
  try {
    const storage = await browserStorage();
    const root = await exportWorld(world, storage, writer);
    await writer.close();
    await target?.publish();
    return root;
  } catch (error) {
    await writer.abort?.().catch(() => {});
    await target?.remove();
    throw error;
  }
}

export async function importWorldFile(world, file, { maxActiveEntities = 256 } = {}) {
  const storage = await browserStorage();
  // Immutable blocks may be staged before validation, but the current Runtime
  // must remain unchanged until all dependencies and entities pass inspection.
  const { root } = await importWorldArchive(storage, blobChunks(file));
  const prepared = await prepareWorld(storage, root, { maxActiveEntities, active:'bounded' });
  try {
    if (prepared.summary.environment !== world.environment?.id) throw new Error('WORLD_ENVIRONMENT_MISMATCH');
    await prepared.commit(world);
    return prepared.summary;
  } finally { prepared.dispose(); }
}
