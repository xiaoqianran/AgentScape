import * as THREE from 'three';
import {openHome} from './home.js';
import {captureHome,checkReopened,publishHome,readSaved} from './checkpoint.js';
import {runMission} from './mission.js';

const canvas=document.querySelector('canvas'),output=document.querySelector('output'),run=document.querySelector('#run'),reopen=document.querySelector('#reopen');
let renderer,home;
function showError(error){output.dataset.error=String(error);output.textContent=String(error);}
try {
  renderer=new THREE.WebGLRenderer({canvas,antialias:true});
  const query=new URLSearchParams(location.search),layout=query.get('cup')??'living';
  const options={renderer,cupRoom:layout,baseURL:import.meta.env.BASE_URL};
  const saved=query.has('saved')?await readSaved(layout):null;
  home=await openHome({...options,saved});
  const resize=()=>{renderer.setSize(innerWidth,innerHeight,false);home.camera.aspect=innerWidth/innerHeight;home.camera.updateProjectionMatrix();};
  resize();addEventListener('resize',resize);
  renderer.setAnimationLoop(t=>{home.api.frame(t);renderer.render(home.host,home.camera);});
  const restored=after=>{output.dataset.reopened=JSON.stringify(after);output.textContent='Reopened: cup on study desk, kitchen light off, cupboard open. The seat reservation was released.';};
  if(saved)restored(checkReopened(home));else {output.textContent='Ready';run.disabled=false;}
  reopen.onclick=async()=>{
    reopen.disabled=true;let next;
    try {
      const checkpoint=await captureHome(home);
      next=await openHome({...options,saved:checkpoint});
      const after=checkReopened(next);publishHome(layout,checkpoint);
      home.close();home=next;next=null;resize();restored(after);
      query.set('saved','1');history.replaceState(null,'','?'+query.toString());
    } catch(error){next?.close();showError(error);reopen.disabled=false;}
  };
  run.onclick=async()=>{
    run.disabled=true;output.textContent='';
    const lines=[],log=message=>{lines.push(message);output.textContent=lines.join('\n');};
    try {const result=await runMission(home,log);output.dataset.result=JSON.stringify(result);log(result.status);reopen.disabled=result.status!=='verified';}
    catch(error){showError(error);}
  };
  addEventListener('pagehide',e=>{if(!e.persisted){removeEventListener('resize',resize);renderer.setAnimationLoop(null);home.close();renderer.dispose();}},{once:true});
} catch(error){showError(error);home?.close();renderer?.dispose();}
