import {openCodeProject,parseCodeProject} from '../../application/native-scene/CodeProject.js';
import source from './project.js?raw';
import liftCode from './lift.js?raw';

const $=id=>document.getElementById(id);
const ASSET='/assets/freight/cheesebox-01-1k.glb';
const HASH='0f6f780dc125c6fbe39991da49f7a435a5a91fc5e656a3808a204ea3258dea53';
const ID='freight-handoff', FILE='cheesebox.glb', LIMIT=3*1024*1024;
const fail=code=>Object.assign(new Error(code),{code});
const blueprint={schema:'agentscape.code-project',schemaVersion:1,id:ID,name:'夜班货运 · 资产交接',entry:'main.js',source,files:{'lift.js':liftCode}};
let host=null,last=null,openedCargo=null,busy=false,closed=false;
const round=n=>Math.round(n*1000)/1000;

function status(text,state){$('status').textContent=text;$('status').dataset.state=state;}
const observe=()=>host?.world.projectCapabilities.inspect('freight_platform')?.state;
const controls=()=>{
  const state=observe();
  $('replace').disabled=busy||!host||state?.cargoVisual.kind!=='procedural';
  $('deliver').disabled=busy||state?.state!=='lower';
  $('save').disabled=busy||!host;
  $('open').disabled=busy;
};
async function checkResource(bytes) {
  const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
  if(Array.from(digest,v=>v.toString(16).padStart(2,'0')).join('')!==HASH)throw fail('FREIGHT_ASSET_BYTES_MISMATCH');
}
const to64=bytes=>{
  let binary='';
  for(let i=0;i<bytes.length;i+=16384)binary+=String.fromCharCode(...bytes.subarray(i,i+16384));
  return btoa(binary);
};
async function draft(){
  const asset=await fetch(ASSET);
  if(!asset.ok)throw fail('FREIGHT_TEMPLATE_UNAVAILABLE');
  const bytes=new Uint8Array(await asset.arrayBuffer());
  await checkResource(bytes);
  return {...blueprint,resources:{[FILE]:{mime:'model/gltf-binary',base64:to64(bytes)}}};
}
async function archive(file) {
  if(!file||file.size>LIMIT)throw fail('FREIGHT_FILE_TOO_LARGE');
  const parsed=await parseCodeProject(await file.text(),{maxBytes:LIMIT});
  if(parsed.id!==ID||parsed.entry!==blueprint.entry||parsed.source!==source||parsed.files?.['lift.js']!==liftCode||!parsed.integrity||!parsed.runtime)
    throw fail('FREIGHT_ARCHIVE_NOT_OURS');
  const resource=parsed.resources[FILE];
  if(!resource||resource.mime!=='model/gltf-binary')throw fail('FREIGHT_ASSET_MISSING');
  const bytes=Uint8Array.from(atob(resource.base64),c=>c.charCodeAt(0));
  await checkResource(bytes);
  // Run the repository's declaration and pinned loader, never executable text from the selected file.
  return {...blueprint,resources:{[FILE]:resource},state:parsed.state,runtime:parsed.runtime};
}
async function replaceHost(project){
  const slot=document.createElement('div');slot.className='freight-slot';
  const candidate=await openCodeProject({project,container:slot,authorized:true,autoStart:false,maxBytes:LIMIT});
  if(closed){candidate.close();return;}
  try{host?.close();}
  catch(error){candidate.close();throw error;}
  openedCargo=candidate.world.physics.getPosition('freight_crate')?.map(round);
  host=candidate;
  last=null;
  $('stage').replaceChildren(slot);
}
async function perform(fn,message){
  if(busy||closed)return;
  busy=true;controls();status("正在处理…","busy");
  try{await fn();if(message)status(message,'done');}
  catch(error){status(error.code||error.message,'error');}
  finally{busy=false;controls();}
}
const act=(target,name,message)=>perform(async()=>{
  const job=host.scene.interact({action:'invoke',actor:'porter',target,name});
  last=await host.scene.waitJob(job.id);
  if(last.status!=='succeeded'||last.result.verification.status!=='verified')
    throw fail(last.result.diagnostics?.[0]?.code||'FREIGHT_ACTION_UNVERIFIED');
},message);
$('replace').onclick=()=>act('freight_crate','replace-visual','外观已替换，货箱的碰撞体和身份保留。');
$('deliver').onclick=()=>act('freight_platform','deliver','货箱已停稳并通过二层卸货验收。');
$('save').onclick=()=>perform(async()=>{
  const result=await host.save(),url=URL.createObjectURL(new Blob([JSON.stringify(result.value)],{type:'application/json'}));
  const link=document.createElement('a');
  link.href=url;link.download='freight-handoff.agentscape.json';link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
},'已导出包含 GLB 的作品文件。');
$('open').onchange=event=>{
  const file=event.target.files?.[0];
  event.target.value='';
  if(file)perform(async()=>replaceHost(await archive(file)),'已在新会话重开作品。');
};
window.freightHandoff=Object.freeze({read:()=>host?structuredClone({
  world:observe(),last,openedCargo,nativeRestore:host.nativeRestore,
  receipt:host.scene.verify([{id:'delivery',kind:'interaction-verified',targetId:'freight_platform',capability:'deliver',source:'project'}]).verification.status,
  entities:Object.fromEntries(['porter','assistant','freight_platform','freight_crate'].map(id=>{
    const entity=host.world.entities.get(id);
    const body=host.world.physics.manipulationBody(id),bounds=host.world.physics.manipulationBounds(id);
    return [id,{uuid:entity.object.uuid,position:host.world.physics.getPosition(id)?.map(round),
      physics:{body:body?.body,mass:body?.mass,colliderCount:body?.colliderCount,
        dimensions:bounds&&['x','y','z'].map(k=>round(bounds.max[k]-bounds.min[k]))}}];
  }))
}):null});
function frame(t){
  if(closed)return;
  try{host?.frame(t);}
  catch(error){status(error.code||error.message,'error');return;}
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
busy=true;controls();
try{
  await replaceHost(await draft());
  status('模板已就绪。先替换货箱，再保存接力文件。','ready');
}catch(error){
  status('未加载在线模板。可以直接打开已有的接力文件。','offline');
}finally{busy=false;controls();}
window.addEventListener('pagehide',event=>{if(!event.persisted){closed=true;try{host?.close();}catch{/* browser teardown */}}});
