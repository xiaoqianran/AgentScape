import * as THREE from 'three';
import {createAudioDecisionClient} from '../../sdk/extras/audio-decision.js';
import {createAudioPerceptionRoom} from './world.js';
import {createFixtureProvider,fixtureClips} from './fixture.js';
import {runAudioPerception} from './scenarios.js';

const el=id=>document.getElementById(id);
const status=(state,message)=>{el('status').dataset.state=state;el('status').textContent=message;};
let room,renderer;
try{
  const scene=new THREE.Scene();
  scene.background=new THREE.Color(0x26394a);
  scene.add(new THREE.HemisphereLight(0xffffff,0x30404e,2.5));
  const camera=new THREE.PerspectiveCamera(44,900/420,.1,70);
  camera.position.set(8,10,18);camera.lookAt(4,0,0);
  renderer=new THREE.WebGLRenderer({antialias:true});
  renderer.setSize(900,420,false);el('stage').append(renderer.domElement);
  room=await createAudioPerceptionRoom({scene,camera,renderer});
  renderer.render(scene,camera);
  status('ready','场景就绪');
  el('run').disabled=false;
  el('run').onclick=async()=>{
    el('run').disabled=true;status('running','集中验证中');
    const fixture=createFixtureProvider(),clips=fixtureClips();
    const client=createAudioDecisionClient({provider:fixture.provider,batchWindowMs:10});
    try{
      // The same owned TV WAV goes through the browser decoder and the decision
      // contract. It is not media captured from a web page or a microphone.
      const audioContext=new OfflineAudioContext(1,1600,16000);
      const decoded=await audioContext.decodeAudioData(clips.media.buffer.slice(0));
      const mediaAsset={sampleRate:decoded.sampleRate,samples:decoded.length,source:'owned synthetic WAV'};
      const hearing=room.captureHearing();
      renderer.render(scene,camera);
      const report=await runAudioPerception({client,clips,hearing});
      const result={mode:'scripted-fixture-not-jev',mediaAsset,hearing,batches:fixture.stats(),...report};
      el('result').textContent=JSON.stringify(result,null,2);el('result').hidden=false;
      status('done','验证完成（仅夹具）');
    }catch(error){
      status('error',error.code||error.message);
    }finally{client.close();el('run').disabled=false;}
  };
}catch(error){status('error',error.code||error.message);}
window.addEventListener('pagehide',event=>{
  if(!event.persisted){room?.close();renderer?.dispose();}
});
