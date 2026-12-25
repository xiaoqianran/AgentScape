import {AgentScape} from 'agentscape3d-engine';

const resident='guest_resident';
const destinations={home:[-7,0,.7],cafe:[0,0,.7]};
const status=document.querySelector('[role=status]');
const position=document.querySelector('#position');
const buttons=[...document.querySelectorAll('button')];
let scene,key,closed=false,busy=false;

function controls(enabled){for(const button of buttons)button.disabled=!enabled;}
function closeScene(){
  if(!scene||busy)return;
  const current=scene;scene=null;
  current.close();
}
addEventListener('pagehide',()=>{closed=true;controls(false);closeScene();},{once:true});
addEventListener('pageshow',event=>{if(event.persisted)location.reload();});
function showPosition(){
  const pose=scene.inspectPhysics({id:resident}).position;
  position.textContent=JSON.stringify(pose);
  return pose;
}
async function run(task){
  if(closed||busy||buttons[0].disabled)return;
  busy=true;
  controls(false);
  try{await task();}
  catch(error){if(!closed)status.textContent='Not completed: '+error.message;}
  finally{busy=false;if(closed)closeScene();else controls(true);}
}
try{
  const response=await fetch(new URL('life-district.bundle.json',new URL(import.meta.env.BASE_URL,location.href)));
  if(!response.ok)throw Error('Authored bundle is unavailable');
  const authored=await response.json();
  if(!/^[a-f0-9]{64}$/.test(authored.lock?.content))throw Error('Authored bundle has no valid content identity');
  // Different authored content or deployment paths cannot silently reuse an old save.
  key='life-sdk:'+location.pathname+':'+authored.lock.content;
  if(closed)throw Error('Page closed');
  const saved=localStorage.getItem(key);
  scene=await AgentScape.open({canvas:'#viewport',rendererMode:'webgl2',autoStart:true,
    assetBaseUrl:import.meta.env.BASE_URL,bundle:saved?JSON.parse(saved):authored});
  if(closed)throw Error('Page closed');
  if(!scene.observe().objects.some(item=>item.id==='guest_desk'&&item.physicsRegistered))
    throw Error('Expected physical guest desk is missing');
  showPosition();
  status.textContent=saved?'Saved district reopened':'Authored district ready';
  for(const button of document.querySelectorAll('[data-destination]')){
    button.onclick=()=>run(async()=>{
      status.textContent='Walking…';
      const target=destinations[button.dataset.destination];
      const job=await scene.waitJob(scene.interact({action:'navigate',actor:resident,position:target}).id);
      if(job.result?.verification?.status!=='verified')throw Error('Navigation did not verify');
      if(!closed){showPosition();status.textContent='Arrived: '+button.dataset.destination;}
    });
  }
  document.querySelector('#save').onclick=()=>run(async()=>{
    const bundle=(await scene.save()).value;
    if(closed)return;
    localStorage.setItem(key,JSON.stringify(bundle));
    status.textContent='District saved';
  });
  controls(true);
}catch(error){
  closeScene();if(!closed)status.textContent='District could not open: '+error.message;
}
