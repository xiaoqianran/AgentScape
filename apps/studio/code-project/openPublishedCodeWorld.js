import { startupRead } from '../bootstrap/startupRead.js';
import {parseCodeProject} from '../../../application/native-scene/CodeProject.js';
const fail=code=>Object.assign(new Error(code),{code});
/** Repository examples are trusted, same-origin. Never silently replace a local edit. */
export async function openPublishedCodeWorld(controller,published,{fetchProject=globalThis.fetch,parse=parseCodeProject}={}){
  if(!published)throw fail('CODE_WORLD_NOT_FOUND');
  if(await controller.store.load(published.id)){
    await controller.load(published.id);
    return {source:'local'};
  }
  const data = await startupRead(async signal => {
    const response = await fetchProject(published.projectUrl,{cache:'no-cache',signal});
    if (!response.ok) throw fail('CODE_WORLD_DOWNLOAD_FAILED');
    return response.json();
  }, 60000, 'CODE_WORLD_DOWNLOAD_TIMEOUT');
  const project = await parse(data);
  if(project.id!==published.id)throw fail('CODE_WORLD_ID_MISMATCH');
  // An independently imported copy may appear while downloading.
  if(await controller.store.load(published.id)){
    await controller.load(published.id);return {source:'local'};
  }
  // The existing storage version check rejects a concurrent writer atomically.
  await controller.write({create:true,project,...(published.local?{requiresExplicitRun:true}:{})});
  return {source:'example'};
}
