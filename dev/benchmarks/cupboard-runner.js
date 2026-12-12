import {openCodeProject} from '../../application/native-scene/CodeProject.js';
import {importSourceZip,exportSourceFolder} from '../../apps/studio/code-project/SourceFolder.js';

const ensure=(ok,code)=>{if(!ok)throw new Error(code);};
const encode=bytes=>{
  let text='';
  for(let i=0;i<bytes.length;i+=8192)text+=String.fromCharCode(...bytes.subarray(i,i+8192));
  return btoa(text);
};
const receipt=api=>api.verify([{kind:'interaction-verified',id:'proof',targetId:'cabinet',partName:'panel',
  capability:'ROTATEJOINT',source:'native-physics'}]).verification.status;

async function exercise(host,sending){
  const api=host.scene,native=api.native;
  const door=native.scene.getObjectByName('door_L');
  const target=native.semantics.scan({query:'door_L'}).items.find(row=>row.objectUuid===door.uuid);
  ensure(target,'MISSING_LEFT_DOOR');
  if(sending)native.semantics.review({...target,label:'展示柜活动门',category:'door'});
  else{
    ensure(host.semanticRestore?.restored===1&&target.label==='展示柜活动门'&&target.source==='review','REVIEW_NOT_RESTORED');
    ensure(host.nativeRestore?.restored===1,'PHYSICS_NOT_RESTORED');
  }
  const before=door.rotation.y;
  ensure(Math.abs(before-(sending?0:.9))<.04,'WRONG_START_POSE '+before);
  const action=api.inspect('cabinet',{actor:'worker'}).capabilities.find(c=>
    c.name==='rotateJoint'&&c.partName==='panel'&&c.source==='native-physics');
  ensure(action,'ACTION_NOT_DISCOVERABLE');
  const previous=receipt(api);
  ensure(previous==='unverified','REUSED_RECEIPT');
  for(let i=0;i<90;i++)api.step();
  const angle=sending ? .9 : 0;
  const job=api.interact({action:'invoke',actor:'worker',target:'cabinet',partName:action.partName,
    name:action.name,source:action.source,args:{target:angle}});
  for(let i=0;i<1800&&api.getJob(job.id).status==='running';i++){
    api.step();
    if(i%60===0)await new Promise(resolve=>setTimeout(resolve,0));
    else await Promise.resolve();
  }
  ensure(api.getJob(job.id).status!=='running','MOTION_TIMEOUT');
  const result=await api.waitJob(job.id);
  ensure(result.status==='succeeded'&&result.result?.value?.physicsVerified,'MOTION_FAILED '+JSON.stringify(result).slice(0,480));
  for(let i=0;i<120;i++)api.step();
  const after=door.rotation.y;
  const measured=host.world.physics.getArticulationState('cabinet','panel').coordinate;
  ensure(Math.abs(after-angle)<.04&&Math.abs(measured-angle)<.04,'WRONG_END_POSE '+after);
  ensure(receipt(api)==='verified','NO_CURRENT_RECEIPT');
  host.renderCurrent();
  const {value}=await host.save();
  const trial=value.state.trial;
  ensure(trial.rawPassed===0&&trial.initialDepth>0&&trial.directions.filter(t=>t.passed).length===1,'UNEXPECTED_PROBE');
  return {report:{taskVersion:value.state.taskVersion,asset:value.state.digest,trial,before,after,measured,
    objectUuid:door.uuid,jobId:job.id,action:action.name,previous,current:receipt(api),
    label:native.semantics.scan(target).items[0].label},
    archive:sending?encode(await exportSourceFolder(value)):null};
}

window.runCupboard=async(base64,sending)=>{
  const project=await importSourceZip(Uint8Array.from(atob(base64),c=>c.charCodeAt(0)));
  const open=input=>openCodeProject({project:input,container:document.body,authorized:true,autoStart:false});
  const host=await open(project);
  let outcome;
  try{outcome=await exercise(host,sending);}
  catch(error){try{host.close();}catch{}throw error;}
  host.close();
  if(sending)return outcome;
  const rejected=[];
  for(const [code,change] of [
    ['CUPBOARD_RESOURCE_MISSING',p=>delete p.resources['cupboard.glb']],
    ['CUPBOARD_ACTION_CHANGED',p=>p.files['assembly.js']=p.files['assembly.js'].replace("partName:'panel'","partName:'other'")],
    ['CUPBOARD_TARGET_CHANGED',p=>p.files['assembly.js']=p.files['assembly.js'].replace("node:'door_L'","node:'door_R'")]
  ]){
    const changed=structuredClone(project);
    change(changed);
    try{(await open(changed)).close();throw new Error('UNEXPECTED_SUCCESS '+code);}
    catch(error){
      ensure(error.code===code,'UNEXPECTED_FAILURE '+error.message);
      rejected.push({code,entity:'cabinet',part:'door_L'});
    }
  }
  return {...outcome,rejected};
};
