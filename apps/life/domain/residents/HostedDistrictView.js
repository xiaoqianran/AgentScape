import {standRecipe} from '../economy/StandDesign.js';
import {displayAssets,stands} from '../economy/WorkshopGoods.js';
// A presentation-only projection of committed server poses. No Runtime, solver,
// navigation, job admission, generated assets or local world save.
import * as THREE from 'three';
import {createGrandPianoGeometry} from '../../../../modules/rendering/geometry/GrandPiano.js';
import {keyAngle} from '../../../../modules/world/content/PianoInstrument.js';
import {Scene,Mesh,CapsuleGeometry,MeshBasicMaterial} from 'three';
import {createLifeDistrict} from '../../../../modules/world/content/lifeDistrict.js';
import {RenderingSystem} from '../../../../modules/world/runtime/systems/RenderingSystem.js';
import {disposeObject3D} from '../../../../modules/rendering/disposeObject3D.js';
import {actorId,residentIds,newFixtures} from '../../district.js';
import {createRuntimeAssets} from '../../../../modules/asset/RuntimeAssets.js';
import {assetManifests} from '../../../../modules/asset/registry/manifests/index.js';
const props=Object.freeze({...displayAssets,cafe_table_a:'table',cafe_table_b:'table',home_desk:'table',shop_counter:'table',shop_lamp:'desk_lamp'});

const ids=[actorId,...residentIds];
const colors=[0x274fff,0xa52eb5,0xdf6a25];
function checked(positions){
  if(!positions||typeof positions!=='object'||Array.isArray(positions))throw Error('HOSTED_DISTRICT_BAD_POSITIONS');
  const entries=Object.entries(positions);
  if(entries.length>ids.length||entries.some(([id,p])=>!ids.includes(id)||!Array.isArray(p)||p.length!==3||
    ![...p].every(n=>Number.isFinite(n)&&Math.abs(n)<=100)))throw Error('HOSTED_DISTRICT_BAD_POSITIONS');
  return new Map(entries);
}

function checkedObjects(objects){
  if(!objects||typeof objects!=='object'||Array.isArray(objects))throw Error('HOSTED_DISTRICT_BAD_OBJECTS');
  const entries=Object.entries(objects),vec=(v,n)=>Array.isArray(v)&&v.length===n&&[...v].every(x=>Number.isFinite(x)&&Math.abs(x)<=100);
  if(entries.length>Object.keys(props).length||entries.some(([id,p])=>!Object.hasOwn(props,id)||!p||!vec(p.position,3)||!vec(p.quaternion,4)||
    Math.abs(Math.hypot(...p.quaternion)-1)>.001))throw Error('HOSTED_DISTRICT_BAD_OBJECTS');
  return new Map(entries);
}

/** Owns a single display surface. The caller supplies a complete committed
 * public pose projection; omitted actors are hidden, never locally simulated.
 * A failed update cannot partially change the previously drawn projection. */
export async function mountHostedDistrictView(container){
  const scene=new Scene(),district=createLifeDistrict();
  scene.add(district.root);
  const fixture=newFixtures().find(o=>o.id==='music_hall_piano');
  const piano=createGrandPianoGeometry(THREE,{id:fixture.id,position:fixture.transform.position});
  scene.add(piano.object);
  const geometry=new CapsuleGeometry(.38,.94,4,12);
  const markers=new Map(ids.map((id,i)=>{
    const marker=new Mesh(geometry,new MeshBasicMaterial({color:colors[i],toneMapped:false,fog:false}));
    marker.name=id;marker.visible=false;scene.add(marker);return [id,marker];
  }));
  const objects=new Map();
  // Projection never accepts geometry or scripts from the snapshot.
  const assets=createRuntimeAssets({manifests:Object.fromEntries([...new Set(Object.values(props).filter(asset=>asset!=='stand'))].map(id=>[id,assetManifests[id]]))});
  try{
    for(const [id,asset] of Object.entries(props)){
      if(asset==='stand')continue;
      const {object}=await assets.instantiate(asset);object.name=id;object.visible=false;scene.add(object);objects.set(id,object);
    }
  }catch(error){disposeObject3D(scene);district.dispose();throw error;}
  finally{assets.loader.gltfLoader.dispose?.();}
  let disposed=false,frame=null;
  const invalidate=()=>{
    if(disposed||frame!==null)return;
    frame=requestAnimationFrame(timestamp=>{frame=null;if(!disposed)rendering.render(timestamp);});
  };
  // RenderingSystem already owns the one observer and renderer. Invalidate its
  // presentation after a resize rather than starting any per-frame loop.
  const ResizeObserverClass=class extends ResizeObserver{
    constructor(callback){super((...args)=>{callback(...args);invalidate();});}
  };
  const rendering=new RenderingSystem({container,scene,rendererMode:'webgl2',authoringStage:false,ResizeObserverClass});
  const dispose=()=>{
    if(disposed)return rendering.disposal;
    disposed=true;
    if(frame!==null){cancelAnimationFrame(frame);frame=null;}
    rendering.controls?.removeEventListener('change',invalidate);
    try{rendering.dispose();}finally{disposeObject3D(scene);district.dispose();}
    return rendering.disposal;
  };
  try{
    await rendering.init();
    rendering.controls.enableDamping=false;
    rendering.applyEnvironment(district);
    rendering.controls.addEventListener('change',invalidate);
    invalidate();
  }catch(error){await dispose();throw error;}
  return Object.freeze({
    playKeys(notes,time){
      if(disposed)return;
      for(const key of piano.keys.values())key.pivot.rotation.x=0;
      for(const n of notes){
        const key=piano.keys.get(n.midi),t=time-n.atMs/1000+.05;
        if(key&&t>=0&&t<.26)key.pivot.rotation.x=keyAngle(key.black,n.velocity,t);
      }
      invalidate();
    },
    update(positions,transforms={}){
      if(disposed)return;
      const next=checked(positions),nextObjects=checkedObjects(transforms);
      let changed=false;
      for(const [id,marker] of markers){
        const p=next.get(id);
        if(marker.visible!==Boolean(p)){marker.visible=Boolean(p);changed=true;}
        if(p&&(marker.position.x!==p[0]||marker.position.y!==p[1]+.85||marker.position.z!==p[2])){
          marker.position.set(p[0],p[1]+.85,p[2]);changed=true;
        }
      }
      for(const id of nextObjects.keys()){
        if(!Object.hasOwn(stands,id)||objects.has(id))continue;
        const {form,turn,legacy,edges}=stands[id],stand=new THREE.Group();
        for(const p of standRecipe(form,turn,legacy,edges).parts){
          const mesh=new Mesh(new THREE.BoxGeometry(...p.geometry.size),new THREE.MeshStandardMaterial(p.material));
          mesh.position.fromArray(p.position);stand.add(mesh);
        }
        stand.name=id;stand.visible=false;objects.set(id,stand);scene.add(stand);
      }
      for(const [id,object] of objects){
        const p=nextObjects.get(id);
        if(object.visible!==Boolean(p)){object.visible=Boolean(p);changed=true;}
        if(p&&(!object.position.toArray().every((n,i)=>n===p.position[i])||!object.quaternion.toArray().every((n,i)=>n===p.quaternion[i]))){
          object.position.fromArray(p.position);object.quaternion.fromArray(p.quaternion);changed=true;
        }
      }
      if(changed)invalidate();
    },
    dispose
  });
}
