import * as T from 'three';
import {disposeObject3D} from '../../../rendering/disposeObject3D.js';
import {model, jade, red, gold} from './model.js';
import {details} from './details.js';
import {lagoon,palm} from './lagoon.js';
import {cottage,lighthouse,mill} from './buildings.js';
import {docks,boat,bazaar} from './harbor.js';

export function createTideHarbor() {
  const root=new T.Group();
  root.name='潮汐港';
  const navigationRoot=new T.Group();
  navigationRoot.name='港区步行面';
  root.add(navigationRoot);
  const colliders=[], interactions=[], affordances=[], animate=[];
  const state={};
  const m=model(root);
  const transparent=new T.MeshBasicMaterial({visible:false});
  let floor;
  function solid(x,y,z,w,h,d,round=false) {
    const geometry=round ? new T.CylinderGeometry(w/2,w/2,h,24) : new T.BoxGeometry(w,h,d);
    const proxy=new T.Mesh(geometry,transparent);
    proxy.position.set(x,y,z);
    proxy.raycast=()=>{};
    navigationRoot.add(proxy);
    floor ??= proxy;
    const shape=round ? {shape:'cylinder',radius:w/2,halfHeight:h/2} : {shape:'box',halfExtents:[w/2,h/2,d/2]};
    colliders.push({...shape,translation:[x,y,z]});
  }
  function device(key,label,object,initial,change=()=>{},position) {
    const id='harbor:'+key;
    function set(on){state[key]=on;change(on);}
    set(initial);
    interactions.push({id,label,object,contractId:id,activate:()=>set(!state[key])});
    affordances.push({id,label,object,position,kind:'switch',actions:['turn_on','turn_off'],evidenceKind:'device-state',
      read:()=>({on:state[key]}),request:action=>set(action==='turn_on'),verify:action=>state[key]===(action==='turn_on'),
      capture:()=>({on:state[key]}),restore:value=>set(value.on)});
  }
  lagoon(m,animate);
  docks(m,solid);
  const village=m.group(root,'海风街');
  cottage(m,village,-8,-2.46,red,0xffbd65,3.41);
  cottage(m,village,8,-2.46,jade,0xffdd96,3.03);
  for(const x of [-8,8])solid(x,1.65,-2.46,4,3.3,3.6);
  lighthouse(m,village,device,animate);
  mill(m,device,animate);
  bazaar(m,solid,device,animate);
  details(m,solid,device,animate);
  solid(0,3.45,-6.45,3.44,6.9,3.44,true);
  for(const [x,z,h,s] of [[-11.9,-2,5,-1.1],[-10.7,-5.7,6,.7],[11.7,-1,5.7,1],[12,-4,4.4,-1],[-3.9,-8,5,-1.32],[3.9,-8,4.5,.9],[-12.4,5,4.1,-.8],[13,6,4.8,1.1]]) {
    for(let i=0;i<8;i++){
      const dx=m.random()*2-1,dz=m.random()*2-1;
      m.rock(village,i%2?0x526078:0x736054,x+dx,-.69,z+dz,1.13,.76+m.random()*.6,1.1);
      m.rock(village,i%2?0x50913e:0x8db831,x+dx,.01,z+dz,.84,.51,.78);
    }
    palm(m,village,x,.3,z,h,s);
  }
  boat(m,-5,7.4,-.32,.98,red,animate);
  boat(m,6.9,7.74,.34,.76,jade,animate);
  boat(m,16,-6,-1,1.13,gold,animate);
  boat(m,-18,-8,.6,.88,jade,animate);
  m.finish();
  const sun=new T.DirectionalLight(0xffebc8,2.15);
  sun.position.set(-13,23,12);
  sun.castShadow=true;
  Object.assign(sun.shadow.camera,{left:-19,right:19,top:19,bottom:-19,near:1,far:64});
  sun.shadow.mapSize.set(2048,2048);
  sun.shadow.normalBias=.035;
  root.add(sun,new T.HemisphereLight(0xfff9f0,0x89c5ef,1.68));
  root.traverse(node=>{if(node.isMesh && node.parent!==navigationRoot)node.userData.navigationIgnore=true;});
  root.updateMatrixWorld(true);
  const camera={position:[12,12,24],target:[0,2,0]};
  let time=0;
  const step=dt=>{time+=dt;for(const update of animate)update(time,dt,state);};
  step(0);
  return {
    id:'tide-harbor',root,floor,colliders,navigationRoot,interactions,affordances,
    layout:{bounds:{min:[-11,-9],max:[11,11]},groundY:0,margin:.15},
    navigation:{agentRadius:.3,agentHeight:1.7,maxClimb:.3},
    camera,humanSpawn:{position:[0,0,9.8],target:[0,4.2,-6]},
    rendering:{background:0x8cddff,fog:{color:0xb8ecff,near:19,far:61},exposure:1},
    views:[
      {label:'全港',...camera},
      {label:'船坞',position:[-10,3.2,14],target:[-4,2.6,4]},
      {label:'水轮',position:[-5,1.85,5],target:[-8.5,1.48,0]},
      {label:'果市',position:[5.9,1.83,3.9],target:[8,1.4,.6]},
      {label:'灯塔',position:[8,4,7.6],target:[0,5,-6.45]},
      {label:'潜礁',position:[-3.6,-2.12,12.2],target:[-2,-2,8.4]}
    ],
    step,
    snapshot:()=>({schemaVersion:1,switches:{...state}}),
    restore(saved){
      if(saved?.schemaVersion!==1 || !Object.keys(state).every(k=>typeof saved.switches?.[k]==='boolean'))return false;
      for(const key of Object.keys(state))affordances.find(entry=>entry.id==='harbor:'+key).restore({on:saved.switches[key]});
      return true;
    },
    dispose(){
      sun.shadow.dispose();
      root.traverse(obj=>{if(obj.isInstancedMesh)obj.dispose();});
      disposeObject3D(root);
    }
  };
}
