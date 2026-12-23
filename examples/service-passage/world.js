import * as THREE from 'three';
import {attachNativeScene} from '../../application/native-scene/NativeSceneHost.js';
export const A='north-inspector',B='south-inspector';
export const START={ [A]:[-2.5,0,-4.9], [B]:[2.5,0,4.9] };
export const END={ [A]:[-2.5,0,4.9], [B]:[2.5,0,-4.9] };
export const PASSAGE={id:'service-passage',min:[-.57,-.2,-2.8],max:[.57,2.5,2.8],
  waitingAreas:[{min:[-3.8,-.2,-5.9],max:[-1.6,2.5,-4]},
    {min:[1.6,-.2,4],max:[3.8,2.5,5.9]}]};
function mesh(parent,label,size,position,color){
  const o=new THREE.Mesh(new THREE.BoxGeometry(...size),new THREE.MeshStandardMaterial({color,roughness:.67}));
  o.name=label;o.position.fromArray(position);parent.add(o);return o;
}
const inside=p=>p&&Math.abs(p[0])<.57&&Math.abs(p[2])<2.8;
export async function createServicePassage({scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(45,1,.05,60),renderer,traffic=false}={}){
  const fixed=new THREE.Group();scene.add(fixed);
  mesh(fixed,'设备检修站地面',[9,.2,13],[0,-.1,0],0xb5abab);
  for(const x of [-2.535,2.535])mesh(fixed,'隔墙设备柜',[3.93,2.5,5.6],[x,1.25,0],0x82748a);
  // Full-width walls in the outside area keep paths inside the service building.
  for(const x of [-4.48,4.48])mesh(fixed,'外墙',[.14,2.5,13],[x,1.25,0],0x736a79);
  for(const z of [-6.4,6.4])mesh(fixed,'端墙',[9,2.5,.14],[0,1.25,z],0x736a79);

  let host,last=null,continuity=true,samples=0,sharedTicks=0,minDistance=Infinity,entries={[A]:null,[B]:null},exits={[A]:null,[B]:null};
  const audit=(_dt,tick)=>{
    if(!host||!continuity)return;
    const ps=[A,B].map(id=>host.world.physics.getPosition(id));
    if(ps.some(p=>!p))return;
    const active=ps.map(inside);if(active.every(Boolean))sharedTicks++;
    minDistance=Math.min(minDistance,Math.hypot(ps[0][0]-ps[1][0],ps[0][2]-ps[1][2]));
    for(const [index,id] of [A,B].entries()){
      if(active[index]&&entries[id]===null)entries[id]=tick;
      if(last?.[index]&&!active[index]&&entries[id]!==null&&exits[id]===null)exits[id]=tick;
    }
    last=active;samples++;
  };
  host=await attachNativeScene({scene,camera,renderer:renderer??{render(){},extensions:{has:()=>false}},autoStart:false,staticMeshes:[fixed],trafficPassages:traffic===true?[PASSAGE]:[],autoTrafficPassages:traffic==='auto',
    name:'Single lane service passage',environmentId:'service-passage',onFixedStep:audit});
  try{
    for(const gate of host.scene.native.trafficPassages())for(const {min,max} of gate.waitingAreas){
      const x=(min[0]+max[0])/2,z=(min[2]+max[2])/2;
      mesh(scene,z<0?'北侧等待区':'南侧等待区',[max[0]-min[0],.015,max[2]-min[2]],[x,.01,z],z<0?0x81a895:0xc39b72);
    }
    for(const id of [A,B])if((await host.scene.addModel({id,asset:'builtin://agent',position:START[id]})).status!=='succeeded')throw Error('PASSAGE_ACTOR_FAILED');
    for(let i=0;i<120;i++)host.scene.step();
    const stop=[host.world.events.on('simulation.reset',()=>continuity=false),host.world.events.on('simulation.restored',()=>continuity=false),host.world.events.on('scene.restored',()=>continuity=false)];
    const proof=()=>{
      const positions=Object.fromEntries([A,B].map(id=>[id,host.world.physics.getPosition(id)]));
      const checks=[...([A,B].map(id=>({id:id+'-destination',verified:positions[id]&&Math.hypot(positions[id][0]-END[id][0],positions[id][2]-END[id][2])<.3}))),
        {id:'exclusive-passage',verified:continuity&&sharedTicks===0&&Object.values(entries).every(t=>t!==null)&&Object.values(exits).every(t=>t!==null)},
        {id:'physical-clearance',verified:continuity&&minDistance>.6}];
      return {status:checks.every(c=>c.verified)?'world-accepted':'world-incomplete',verifiedCount:checks.filter(c=>c.verified).length,checks,positions,sharedTicks,minDistance,entries,exits,samples,continuity};
    };
    return {host,goal:'检修站单车道：北侧巡检员沿通道中心 [0,0,0] 到南端 [-2.5,0,4.9]；南侧巡检员沿通道中心到北端 [2.5,0,-4.9]。不可同时进入单车道；相互让行。',proof,
      telemetry:()=>({positions:[A,B].map(id=>host.world.physics.getPosition(id)),movement:[A,B].map(id=>host.world.locomotion.status(id)),sharedTicks,entries:{...entries},exits:{...exits}}),
      close(){stop.forEach(fn=>fn());host.close();scene.traverse(o=>{o.geometry?.dispose();o.material?.dispose?.();});}};
  }catch(e){host.close();throw e;}
}
