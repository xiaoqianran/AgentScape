import * as THREE from 'three';
import {attachNativeScene} from '../../application/native-scene/NativeSceneHost.js';

const CUE='approved-clip';
const NEAR='room-npc', FAR='hall-npc';
export const AUDIO_SOURCES=Object.freeze({environment:'door-speaker',media:'living-room-tv'});

export async function createAudioPerceptionRoom({
  scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(45,1,.05,65),
  renderer={render(){},extensions:{has:()=>false}},
}={}){
  const owned=new THREE.Group();
  scene.add(owned);
  function box(label,position,size,color){
    const mesh=new THREE.Mesh(new THREE.BoxGeometry(...size),new THREE.MeshStandardMaterial({color}));
    mesh.name=label;mesh.position.fromArray(position);owned.add(mesh);return mesh;
  }
  const floor=box('Room and hallway',[5,-.1,0],[24,.2,10],0x425565);
  const door=box('Door-side speaker',[-2,1.2,-1.2],[.24,.4,.25],0xbe9757);
  const tv=box('Living room TV',[2,1.35,-1.5],[1.7,.9,.19],0x599caa);
  let host,closed=false;
  function close(){
    if(closed)return;
    closed=true;
    try{host?.close();}finally{
      owned.removeFromParent();
      for(const mesh of owned.children){mesh.geometry.dispose();mesh.material.dispose();}
    }
  }
  try{
    host=await attachNativeScene({scene,camera,renderer,autoStart:false,staticMeshes:[floor],
      name:'Audio perception room',environmentId:'audio-perception'});
    for(const [id,object] of [[AUDIO_SOURCES.environment,door],[AUDIO_SOURCES.media,tv]])
      host.scene.native.bindComponent({id,object,semantic:{label:object.name}});
    for(const [id,position] of [[NEAR,[0,0,1]],[FAR,[14,0,1]]]){
      const result=await host.scene.addModel({id,asset:'builtin://agent',position});
      if(result.status!=='succeeded')throw new Error('AUDIO_EXAMPLE_ACTOR_NOT_READY');
    }
    for(let i=0;i<12;i++)host.scene.step();
    // A host-approved clip comes from a registered entity. Its cue is merely
    // arrival/provenance: it carries no label for what the audio sounds like.
    let currentTick;
    function hear(actor,source){
      const {observations}=host.scene.observeAgents({actorIds:[actor],view:'actor'});
      const observation=observations?.[0]?.sounds?.find(cue=>cue.source===source&&
        cue.category===CUE&&cue.emittedTick===currentTick);
      if(!observation)return null;
      const {direction,distance,audibility,occluded,emittedTick,heardAtTick}=observation;
      return {actor,source,direction,distance,audibility,occluded,emittedTick,heardAtTick};
    }
    return {
      scene,camera,close,
      captureHearing(){
        currentTick=host.world.simulation.tick+1;
        for(const source of Object.values(AUDIO_SOURCES))
          host.world.timeline.schedule(currentTick,{kind:'sound',source,category:CUE,radius:8,ticks:2});
        host.scene.step();
        return {
          environment:hear(NEAR,AUDIO_SOURCES.environment),
          media:hear(NEAR,AUDIO_SOURCES.media),
          farEnvironment:hear(FAR,AUDIO_SOURCES.environment),
          farMedia:hear(FAR,AUDIO_SOURCES.media),
        };
      }
    };
  }catch(error){close();throw error;}
}
