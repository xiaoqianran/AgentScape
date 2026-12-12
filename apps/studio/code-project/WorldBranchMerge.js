import { parseCodeProject } from '../../../application/native-scene/CodeProject.js';
import { projectFileEntries, compileCodeProjectModules } from '../../../application/native-scene/CodeProjectModules.js';
import { canonicalAssetJson } from '../../../modules/asset/model/AssetInputContracts.js';

const fail=code=>Object.assign(new Error(code),{code});
const absent=Symbol('absent');
const equal=(a,b)=>a===b||(a!==absent&&b!==absent&&canonicalAssetJson(a)===canonicalAssetJson(b));
const read=(object,key)=>Object.hasOwn(object,key)?object[key]:absent;
const change=(base,value)=>equal(base,value)?'unchanged':base===absent?'added':value===absent?'deleted':'modified';

function choose(base,local,remote,scope,key,conflicts){
  if(equal(local,remote))return local;
  if(equal(local,base))return remote;
  if(equal(remote,base))return local;
  conflicts.push({scope,key,local:change(base,local),remote:change(base,remote)});
  return absent;
}
function mergeMap(base,local,remote,scope,conflicts){
  const merged=[];
  for(const key of [...new Set([...Object.keys(base),...Object.keys(local),...Object.keys(remote)])].sort()){
    const value=choose(read(base,key),read(local,key),read(remote,key),scope,key,conflicts);
    if(value!==absent)merged.push([key,value]);
  }
  return Object.fromEntries(merged);
}

/** Merge authored content only. Runtime snapshots, native overrides and machine
 * state are not composable with arbitrary new source. Originals remain intact.
 * Conflicts never yield a partially merged executable project. */
export async function mergeCodeProjectBranches({base,local,remote}){
  const [a,b,c]=await Promise.all([base,local,remote].map(value=>parseCodeProject(value)));
  if(a.id!==b.id||a.id!==c.id)throw fail('WORLD_MERGE_ID_MISMATCH');
  const conflicts=[];
  const name=choose(a.name,b.name,c.name,'project','name',conflicts);
  const entry=choose(a.entry||'main.js',b.entry||'main.js',c.entry||'main.js','project','entry',conflicts);
  const files=mergeMap(projectFileEntries(a),projectFileEntries(b),projectFileEntries(c),'file',conflicts);
  const resources=mergeMap(a.resources,b.resources,c.resources,'resource',conflicts);
  const omittedState=['state','runtime','edits','machines','semanticReviews'].filter(key=>[a,b,c].some(value=>Object.hasOwn(value,key)));
  if(entry!==absent&&!Object.hasOwn(files,entry))
    conflicts.push({scope:'project',key:'entry',local:'entry-file-missing',remote:'entry-file-missing'});
  if(conflicts.length)return {status:'conflict',conflicts,omittedState,project:null};
  const { [entry]:source,...otherFiles }=files;
  // Preserve the legacy single-file execution mode when no branch uses modules.
  const modular=Boolean(a.entry||b.entry||c.entry||Object.keys(otherFiles).length||entry!=='main.js');
  const project=await parseCodeProject({schema:a.schema,schemaVersion:a.schemaVersion,id:a.id,name,source,resources,
    ...(modular?{entry,files:otherFiles}:{})});
  // Resolve dependency graph before offering a result. This never imports/runs it.
  await compileCodeProjectModules(project);
  return {status:'mergeable',conflicts:[],omittedState,project};
}

function checkedRecord(record,id,version){
  if(record?.kind!=='code-project'||record.id!==id||!Number.isSafeInteger(record.version)||
     record.version<1||(version!==undefined&&record.version!==version))
    throw fail('WORLD_MERGE_VERSION_INVALID');
  return record;
}

/** The ancestor is explicitly selected; repository.versionOf is only a UI hint. */
export async function previewLocalCodeMerge({id,baseVersion,repository,store}){
  if(!Number.isSafeInteger(baseVersion)||baseVersion<1)throw fail('WORLD_MERGE_BASE_REQUIRED');
  const [local,base,remote]=await Promise.all([store.load(id),repository.version(id,baseVersion),repository.get(id)]);
  if(!local?.document?.project)throw fail('WORLD_MERGE_LOCAL_DRAFT_REQUIRED');
  checkedRecord(base,id,baseVersion);checkedRecord(remote,id);
  if(remote.version<=baseVersion)throw fail('WORLD_MERGE_HEAD_NOT_NEWER');
  if(base.content?.id!==id||local.document.project?.id!==id||remote.content?.id!==id)
    throw fail('WORLD_MERGE_ID_MISMATCH');
  const result=await mergeCodeProjectBranches({base:base.content,local:local.document.project,remote:remote.content});
  return {...result,id,baseVersion,headVersion:remote.version,localVersion:local.version};
}

export async function saveLocalCodeMerge({preview,repository,store}){
  if(preview?.status!=='mergeable'||!preview.project)throw fail('WORLD_MERGE_NOT_READY');
  // Recompute from authoritative inputs; never accept a modified preview payload.
  const current=await previewLocalCodeMerge({id:preview.id,baseVersion:preview.baseVersion,repository,store});
  if(current.status!=='mergeable'||current.headVersion!==preview.headVersion||current.localVersion!==preview.localVersion||
     !equal(current.project,preview.project))throw fail('WORLD_MERGE_PREVIEW_STALE');
  const id='world_'+crypto.randomUUID().replaceAll('-','');
  const project=await parseCodeProject({...current.project,id,name:current.project.name+' (合并草稿)'});
  await store.save({id,name:project.name,expectedVersion:0,document:{project,revision:1,requiresExplicitRun:true}});
  return {id,name:project.name};
}
