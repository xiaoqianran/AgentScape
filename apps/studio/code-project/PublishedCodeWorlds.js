import {createExampleCatalog} from '../../../application/native-scene/ExampleWorldCatalog.js';
const manifests=import.meta.glob('../../../examples/**/world.example.json',{eager:true,import:'default'});
export const PUBLISHED_CODE_WORLDS=createExampleCatalog(Object.entries(manifests).map(([path,meta])=>[path.replace(/^\.\.\/\.\.\/\.\.\//,''),meta]));
export const findPublishedCodeWorld=slug=>PUBLISHED_CODE_WORLDS.find(world=>world.slug===slug)||null;

const catalogueUrl='/code-projects/catalog.json';

/** Static deployments keep the bundled catalogue as an offline fallback.
 * The runtime host is authoritative when it returns a valid catalogue, including
 * an empty list. A removed world must not reappear from the bundled snapshot.
 */
export async function loadPublishedCodeWorlds({fetchCatalog=globalThis.fetch,signal}={}){
  if(typeof fetchCatalog!=='function')return PUBLISHED_CODE_WORLDS;
  let response;
  try { response=await fetchCatalog(catalogueUrl,{cache:'no-cache',signal}); }
  catch(error){if(signal?.aborted)throw error;return PUBLISHED_CODE_WORLDS;}
  if(response.status===404)return PUBLISHED_CODE_WORLDS;
  if(!response.ok)throw new Error('WORLD_CATALOG_UNAVAILABLE');
  // Older static SPA hosts can answer a missing JSON route with index.html.
  if(response.headers?.get('content-type')?.includes('text/html'))return PUBLISHED_CODE_WORLDS;
  const rows=await response.json();
  if(!Array.isArray(rows))throw new Error('WORLD_CATALOG_INVALID');
  const slugs=new Set(),ids=new Set();
  return rows.map(world=>{
    if(!world||typeof world.slug!=='string'||!/^([a-z0-9]+-)*[a-z0-9]+$/.test(world.slug)||
      typeof world.id!=='string'||!/^world_[a-f0-9]{32}$/.test(world.id)||
      typeof world.name!=='string'||typeof world.description!=='string'||
      world.projectUrl!=='/code-projects/catalog/'+world.slug+'.json'||
      world.studioUrl!=='/studio/?page=world&codeWorld='+world.slug||
      world.thumbnailUrl!=='/previews/code-worlds/'+world.slug+'.webp'||
      (world.previewUrl!=null&&!/^\/examples\/(?:[A-Za-z0-9_.-]+\/)*(?:[A-Za-z0-9_.-]+\.html)?$/.test(world.previewUrl))||
      world.previewUrl?.split('/').some(part=>part==='.'||part==='..')||
      !['source','portable'].includes(world.kind)||slugs.has(world.slug)||ids.has(world.id))
      throw new Error('WORLD_CATALOG_INVALID');
    slugs.add(world.slug);ids.add(world.id);
    return {...world,local:world.local===true};
  });
}

export async function resolvePublishedCodeWorld(slug,options){
  return (await loadPublishedCodeWorlds(options)).find(world=>world.slug===slug)||null;
}
