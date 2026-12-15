import { startupRead } from '../bootstrap/startupRead.js';
import {createExampleCatalog,parsePublishedWorldCatalog,WORLD_CATALOG_URL} from '../../../application/native-scene/ExampleWorldCatalog.js';
const manifests=import.meta.glob('../../../examples/**/world.example.json',{eager:true,import:'default'});
export const PUBLISHED_CODE_WORLDS=createExampleCatalog(Object.entries(manifests).map(([path,meta])=>[path.replace(/^\.\.\/\.\.\/\.\.\//,''),meta]));

/** Static deployments keep the bundled catalogue as an offline fallback.
 * The runtime host is authoritative when it returns a valid catalogue, including
 * an empty list. A removed world must not reappear from the bundled snapshot.
 * @param {{fetchCatalog?: typeof fetch, signal?: AbortSignal}} [options]
 */
export async function loadPublishedCodeWorlds({fetchCatalog=globalThis.fetch,signal}={}){
  if(typeof fetchCatalog!=='function')return PUBLISHED_CODE_WORLDS;
  return startupRead(requestSignal => readCatalog(fetchCatalog, requestSignal), 8000, 'WORLD_CATALOG_TIMEOUT', signal);
}

async function readCatalog(fetchCatalog, signal) {
  let response;
  try { response=await fetchCatalog(WORLD_CATALOG_URL,{cache:'no-cache',signal}); }
  catch(error){if(signal?.aborted)throw error;return PUBLISHED_CODE_WORLDS;}
  if(response.status===404)return PUBLISHED_CODE_WORLDS;
  if(!response.ok)throw new Error('WORLD_CATALOG_UNAVAILABLE');
  // Older static SPA hosts can answer a missing JSON route with index.html.
  if(response.headers?.get('content-type')?.includes('text/html'))return PUBLISHED_CODE_WORLDS;
  return parsePublishedWorldCatalog(await response.json());
}

export async function resolvePublishedCodeWorld(slug,options){
  return (await loadPublishedCodeWorlds(options)).find(world=>world.slug===slug)||null;
}
