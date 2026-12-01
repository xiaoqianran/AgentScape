/** Shared pure metadata contract for Vite discovery and Studio. No runtime import. */
const fail=message=>{throw new Error('EXAMPLE_WORLD_CATALOG: '+message);};
const relativeFile=value=>typeof value==='string'&&value.length<=240&&
  value.split('/').every(part=>part&&part!=='.'&&part!=='..'&&/^[a-zA-Z0-9_.-]+$/.test(part));
/** @param {Array<[string,any]>} entries */
export function createExampleCatalog(entries){
  const slugs=new Set(),ids=new Set(),previews=new Set();
  return Object.freeze(entries.map(([path,meta])=>{
    if(typeof path!=='string'||!/^examples\/(?:[a-zA-Z0-9_.-]+\/)+world\.example\.json$/.test(path)||
       !relativeFile(path))fail('invalid manifest path '+path);
    if(!meta||!/^([a-z0-9]+-)*[a-z0-9]+$/.test(meta.slug||'')||
       !/^world_[a-f0-9]{32}$/.test(meta.id||'')||typeof meta.name!=='string'||!meta.name.trim()||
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
    const studioUrl='/studio/?page=world&codeWorld='+encodeURIComponent(meta.slug);
    return Object.freeze({
      slug:meta.slug,id:meta.id,name:meta.name,description:meta.description,
      manifest:path,entry:meta.entry?directory+meta.entry:null,
      projectFile:meta.project?directory+meta.project:null,
      resourcesFile:meta.resources?directory+meta.resources:null,
      thumbnailUrl:'/previews/code-worlds/'+meta.slug+'.webp',
      previewFile,previewUrl:previewFile?'/'+previewFile.replace(/index\.html$/,''):null,
      projectUrl:'/code-projects/catalog/'+meta.slug+'.json',studioUrl,
      kind:meta.entry?'source':'portable'
    });
  }).sort((a,b)=>a.slug.localeCompare(b.slug)));
}
