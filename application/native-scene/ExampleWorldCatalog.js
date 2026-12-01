/** Shared pure metadata contract for Vite discovery and Studio. No runtime import. */
const fail=message=>{throw new Error('EXAMPLE_WORLD_CATALOG: '+message);};
export const WORLD_CATALOG_URL='/code-projects/catalog.json';
export const isWorldSlug=value=>typeof value==='string'&&/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
const isWorldId=value=>typeof value==='string'&&/^world_[a-f0-9]{32}$/.test(value);
const worldRoutes=slug=>({
  thumbnailUrl:'/previews/code-worlds/'+slug+'.webp',
  projectUrl:'/code-projects/catalog/'+slug+'.json',
  studioUrl:'/studio/?page=world&codeWorld='+slug
});
const relativeFile=value=>typeof value==='string'&&value.length<=240&&
  value.split('/').every(part=>part&&part!=='.'&&part!=='..'&&/^[a-zA-Z0-9_.-]+$/.test(part));
/** @param {Array<[string,any]>} entries */
export function createExampleCatalog(entries){
  const slugs=new Set(),ids=new Set(),previews=new Set();
  return Object.freeze(entries.map(([path,meta])=>{
    if(typeof path!=='string'||!/^examples\/(?:[a-zA-Z0-9_.-]+\/)+world\.example\.json$/.test(path)||
       !relativeFile(path))fail('invalid manifest path '+path);
    if(!meta||!isWorldSlug(meta.slug)||
       !isWorldId(meta.id)||typeof meta.name!=='string'||!meta.name.trim()||
       typeof meta.description!=='string'||!meta.description.trim())fail('invalid metadata '+path);
    if(slugs.has(meta.slug)||ids.has(meta.id))fail('duplicate world slug or id '+path);
    if(Number(Boolean(meta.entry))+Number(Boolean(meta.project))!==1||
       (meta.entry&&!relativeFile(meta.entry))||(meta.project&&!relativeFile(meta.project))||
       (meta.resources&&(!meta.entry||!relativeFile(meta.resources)))||
       (meta.preview&&(!relativeFile(meta.preview)||!meta.preview.endsWith('.html'))))fail('invalid project entry '+path);
    if(meta.project&&!meta.project.endsWith('.json'))fail('project must be JSON '+path);
    const directory=path.slice(0,path.lastIndexOf('/')+1);
    const previewFile=meta.preview?directory+meta.preview:null;
    if(previewFile&&previews.has(previewFile))fail('duplicate preview '+path);
    slugs.add(meta.slug);ids.add(meta.id);if(previewFile)previews.add(previewFile);
    return Object.freeze({
      slug:meta.slug,id:meta.id,name:meta.name,description:meta.description,
      manifest:path,entry:meta.entry?directory+meta.entry:null,
      projectFile:meta.project?directory+meta.project:null,
      resourcesFile:meta.resources?directory+meta.resources:null,
      ...worldRoutes(meta.slug),
      previewFile,previewUrl:previewFile?'/'+previewFile.replace(/index\.html$/,''):null,
      kind:meta.entry?'source':'portable'
    });
  }).sort((a,b)=>a.slug.localeCompare(b.slug)));
}

/** Validate catalogue responses shared by Studio and the runtime CLI. @param {unknown} rows */
export function parsePublishedWorldCatalog(rows){
  if(!Array.isArray(rows))throw new Error('WORLD_CATALOG_INVALID');
  const slugs=new Set(),ids=new Set();
  return rows.map(world=>{
    if(!world||!isWorldSlug(world.slug)||
      !isWorldId(world.id)||
      typeof world.name!=='string'||typeof world.description!=='string'||
      Object.entries(worldRoutes(world.slug)).some(([key,value])=>world[key]!==value)||
      (world.previewUrl!=null&&(typeof world.previewUrl!=='string'||!/^\/examples\/(?:[A-Za-z0-9_.-]+\/)*(?:[A-Za-z0-9_.-]+\.html)?$/.test(world.previewUrl)||
      world.previewUrl.split('/').some(part=>part==='.'||part==='..')))||
      !['source','portable'].includes(world.kind)||slugs.has(world.slug)||ids.has(world.id))
      throw new Error('WORLD_CATALOG_INVALID');
    slugs.add(world.slug);ids.add(world.id);
    return {...world,local:world.local===true};
  });
}
