// A presentation-only projection of committed server poses. No Runtime, solver,
// navigation, job admission, generated assets or local world save.
import {Scene,Mesh,CapsuleGeometry,MeshBasicMaterial} from 'three';
import {createLifeDistrict} from '../../../../modules/world/content/lifeDistrict.js';
import {RenderingSystem} from '../../../../modules/world/runtime/systems/RenderingSystem.js';
import {disposeObject3D} from '../../../../modules/rendering/disposeObject3D.js';
import {actorId,residentIds} from '../../district.js';

const ids=[actorId,...residentIds];
const colors=[0x274fff,0xa52eb5,0xdf6a25];
function checked(positions){
  if(!positions||typeof positions!=='object'||Array.isArray(positions))throw Error('HOSTED_DISTRICT_BAD_POSITIONS');
  const entries=Object.entries(positions);
  if(entries.length>ids.length||entries.some(([id,p])=>!ids.includes(id)||!Array.isArray(p)||p.length!==3||
    ![...p].every(n=>Number.isFinite(n)&&Math.abs(n)<=100)))throw Error('HOSTED_DISTRICT_BAD_POSITIONS');
  return new Map(entries);
}

/** Owns a single display surface. The caller supplies a complete committed
 * public pose projection; omitted actors are hidden, never locally simulated.
 * A failed update cannot partially change the previously drawn projection. */
export async function mountHostedDistrictView(container){
  const scene=new Scene(),district=createLifeDistrict();
  scene.add(district.root);
  const geometry=new CapsuleGeometry(.38,.94,4,12);
  const markers=new Map(ids.map((id,i)=>{
    const marker=new Mesh(geometry,new MeshBasicMaterial({color:colors[i],toneMapped:false,fog:false}));
    marker.name=id;marker.visible=false;scene.add(marker);return [id,marker];
  }));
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
    update(positions){
      if(disposed)return;
      const next=checked(positions);
      let changed=false;
      for(const [id,marker] of markers){
        const p=next.get(id);
        if(marker.visible!==Boolean(p)){marker.visible=Boolean(p);changed=true;}
        if(p&&(marker.position.x!==p[0]||marker.position.y!==p[1]+.85||marker.position.z!==p[2])){
          marker.position.set(p[0],p[1]+.85,p[2]);changed=true;
        }
      }
      if(changed)invalidate();
    },
    dispose
  });
}
