import * as THREE from 'three';
import {attach} from 'agentscape3d';
import {browserSource,displayPlugin,displayStateCodec,elementSource} from 'agentscape3d-extras/display';
import {mountHomeTVs} from './televisions.js';
import {openHome} from './home.js';
import {runMission} from './mission.js';
import {captureHome,publishHome,readSaved} from './checkpoint.js';

const $=id=>document.getElementById(id),canvas=document.querySelector('canvas'),note=$('note');
const renderer=new THREE.WebGLRenderer({canvas,antialias:true}),params=new URLSearchParams(location.search);
const layout=params.get('cup')||'kitchen',saveKey='desk-'+layout,bridge=window.homeDeskGrant,artifactFrame=window.homeArtifactFrame;
let home,core;
try {
  const saved=params.has('saved')?await readSaved(saveKey):null;
  home=await openHome({renderer,cupRoom:layout,saved,baseURL:import.meta.env.BASE_URL});
  const monitor=new THREE.Mesh(new THREE.PlaneGeometry(2.1,1.18),new THREE.MeshBasicMaterial());
  monitor.position.set(3,1.55,-2.75);monitor.lookAt(home.camera.position);home.host.add(monitor);
  core=attach(home.host);core.register(monitor,{id:'study-monitor',type:'screen'});
  let display, mountScreen;core.use(displayPlugin,mount=>{display=mount(monitor);mountScreen=mount;});
  const releaseTVs=typeof window.homeTVFrame==='function' ? await mountHomeTVs({home,core,mount:mountScreen,canvas,nav:document.querySelector('nav'),capture:window.homeTVFrame}):null;
  const card=document.createElement('canvas');card.width=320;card.height=180;
  const ctx=card.getContext('2d');ctx.fillStyle='#344e58';ctx.fillRect(0,0,320,180);
  ctx.fillStyle='white';ctx.font='22px system-ui';ctx.fillText('Local study monitor',50,96);
  const local=elementSource('canvas',card), labels={local:'Local card',connected:'Desk browser: click screen',artifact:'Private page (read only)',reconnect:'Local card: reconnect explicitly',unavailable:'Desk unavailable: local card'};
  let reason=saved?'reconnect':'local',visible=saved?.host.display?displayStateCodec.parse(saved.host.display).visible:true;
  let busy=false;
  function refreshUI(){
    $('screen').value=labels[reason];$('screen').dataset.reason=reason;
    $('visibility').textContent=visible?'Hide screen':'Show screen';
    for(const id of ['visibility','save','mission']) $(id).disabled=busy;
    $('authorize').disabled=busy||typeof bridge!=='function';
    $('artifact').hidden=typeof artifactFrame!=='function';
    $('artifact').disabled=busy||typeof artifactFrame!=='function';
    $('artifact').textContent=reason==='artifact'?'Refresh private page':'Show private page';
  }
  const run=async fn=>{
    if(busy)return;busy=true;refreshUI();
    try{await fn();}catch(error){note.dataset.error=String(error);note.value=String(error);}
    finally{busy=false;refreshUI();}
  };
  await display.connect(local);display.setVisible(visible);
  function resize(){const w=canvas.clientWidth,h=Math.max(1,canvas.clientHeight);renderer.setSize(w,h,false);home.camera.aspect=w/h;home.camera.updateProjectionMatrix();}
  resize();addEventListener('resize',resize);
  renderer.setAnimationLoop(t=>{home.api.frame(t);renderer.render(home.host,home.camera);});
  $('visibility').onclick=()=>run(()=>{visible=!visible;display.setVisible(visible);});
  async function fallback(){
    await display.connect(local);reason='unavailable';
  }
  $('authorize').onclick=()=>run(async()=>{
    try {
      // The trusted host holds credentials and creates a fresh lease only on explicit connect.
      await bridge();
      await display.connect(browserSource({width:320,height:180,
        capture:async()=>new Blob([Uint8Array.from(await window.homeDeskFrame())],{type:'image/png'}),
        click:pixel=>window.homeDeskClick(pixel)}));
      reason='connected';
    }catch{await fallback();}
  });
  $('artifact').onclick=()=>run(async()=>{
    try {
      if(reason==='connected')await window.homeDeskRelease();
      if(reason==='artifact')await display.refresh();
      else await display.connect(browserSource({width:480,height:250,
        capture:async()=>new Blob([Uint8Array.from(await artifactFrame())],{type:'image/png'})}));
      reason='artifact';
    }catch{await fallback();}
  });
  const ray=new THREE.Raycaster();
  canvas.onclick=e=>run(async()=>{
    const rect=canvas.getBoundingClientRect();
    ray.setFromCamera({x:(e.clientX-rect.left)*2/rect.width-1,y:1-(e.clientY-rect.top)*2/rect.height},home.camera);
    const uv=ray.intersectObject(monitor)[0]?.uv;
    if(!uv||reason!=='connected')return;
    try {if(await display.click(uv))await display.refresh();}
    catch{await fallback();} // An ambiguous click is never replayed.
  });
  $('mission').onclick=()=>run(async()=>{
    const result=await runMission(home,msg=>{note.value=msg;});note.dataset.mission=result.status;note.value=result.status;
  });
  $('save').onclick=()=>run(async()=>{
    const checkpoint=await captureHome(home);
    checkpoint.host.display=displayStateCodec.parse({visible});
    publishHome(saveKey,checkpoint);
    if(typeof bridge==='function')await window.homeDeskRelease();
    params.set('saved','1');location.replace(location.pathname+'?'+params);
  });
  // A detached read-only view. No world handles, input methods, credentials or action receipts.
  window.observeHomeDesk=()=>{
    const check=home.api.verify([{id:'desk-support',kind:'relation-exists',subject:'blue-cup',predicate:'ON',object:'study-desk',surfaceId:'top'}]).value.checks[0];
    const {subject,predicate,object,surfaceId,verified,truth,evidenceKind,evidence}=check;
    const door=home.api.inspect('cupboard').actions.find(a=>a.partName==='door'&&a.state)?.state;
    return {revision:home.api.getRevision(),tick:home.api.native.timeline.tick,
      cupId:home.host.getObjectByName('Blue cup')?'blue-cup':null,
      support:{subject,predicate,object,surfaceId,verified,truth,evidenceKind:evidenceKind??null,
        contactCount:evidence?.contacts?.length??0,geometrySupported:evidence?.geometry?.supported===true},
      cabinetAngle:door?.coordinate??null,lightOn:home.bulb.visible,
      display:{visible:monitor.material.visible,source:monitor.material.map?.image===card?'local':'remote',reason}};
  };
  window.studyMonitorPoint=()=>{
    const p=monitor.getWorldPosition(new THREE.Vector3()).project(home.camera),r=canvas.getBoundingClientRect();
    return {x:r.left+(1+p.x)*r.width/2,y:r.top+(1-p.y)*r.height/2};
  };
  note.value=saved?'Reopened room':'Room ready';refreshUI();
  addEventListener('pagehide',e=>{if(e.persisted)return;removeEventListener('resize',resize);renderer.setAnimationLoop(null);releaseTVs?.();core.dispose();home.close();renderer.dispose();});
}catch(error){note.dataset.error=String(error);note.value=String(error);core?.dispose();home?.close();renderer.dispose();}
