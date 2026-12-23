import * as THREE from 'three';
import {attachNativeScene} from '../../application/native-scene/NativeSceneHost.js';

function mesh(parent,label,size,pos,color){
  const object=new THREE.Mesh(new THREE.BoxGeometry(...size),new THREE.MeshStandardMaterial({color,roughness:.72}));
  object.position.fromArray(pos);object.name=label;parent.add(object);return object;
}
const collider=size=>({shape:'box',halfExtents:size.map(x=>x/2)});
export function archiveScenario(seed){
  if(!Number.isInteger(seed)||seed<0||seed>0xffffffff)throw Error('ARCHIVE_SEED_INVALID');
  let state=seed>>>0;
  const next=()=>{state=(Math.imul(state,1664525)+1013904223)>>>0;return state;};
  const id=()=> 'piece-'+next().toString(16).padStart(8,'0');
  const side=next()&1?1:-1;
  const pieces=[{id:id(),rack:id(),label:'紫晶标本',color:0xa676cf,x:side*1.9},
    {id:id(),rack:id(),label:'琥珀标本',color:0xe4b45f,x:-side*1.9}];
  // High bit, rather than the LCG low bit, independently chooses the goal.
  const chosen=pieces[next()>>>31],other=pieces.find(p=>p!==chosen),destination=id();
  return {seed,pieces,destination,chosen,goal:'请找到'+chosen.label+'，搬到大厅交接台。另一个标本留在原架。只使用角色局部感知、导航与拾取放置；不要查询全局场景。',
    criteria:[
      {id:'delivered',kind:'relation-exists',subject:chosen.id,predicate:'ON',object:destination,surfaceId:'top'},
      {id:'other-untouched',kind:'relation-exists',subject:other.id,predicate:'ON',object:other.rack,surfaceId:'top'},
      {id:'released',kind:'state-equals',targetId:chosen.id,source:'native-physics',stateKey:'held',value:false}
    ]};
}
export async function createArchiveSearch({seed,scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(44,1,.05,60),renderer}={}){
  const scenario=archiveScenario(seed),fixed=new THREE.Group();scene.add(fixed);
  mesh(fixed,'Archive floor',[13,.2,13],[0,-.1,0],0x9c8c85);
  mesh(fixed,'Opaque stone partition',[7.4,2.6,.35],[0,1.3,0],0x695970);
  mesh(fixed,'North wall',[13,2.4,.16],[0,1.2,-6.35],0x8c798f);
  const host=await attachNativeScene({scene,camera,renderer:renderer??{render(){},extensions:{has:()=>false}},autoStart:false,
    staticMeshes:[fixed],name:'Archive search',environmentId:'archive-search'});
  const actor='archive-visitor';
  function bind(id,label,size,pos,color,{carry=false,support=false}={}){
    const object=mesh(scene,label,size,pos,color);
    host.scene.native.bindComponent({id,object,semantic:{label},
      physics:{body:carry?'dynamic':'fixed',...(carry?{mass:.55,carryable:true,manipulable:true}:{}),colliders:[collider(size)]},
      ...(support?{surfaces:[{id:'top',localPosition:[0,size[1]/2,0],size:[size[0],size[2]]}]}:{})});
    return object;
  }
  try{
    bind('west-waymark','西侧通道标记',[.23,1.45,.23],[-4.5,.725,.65],0xd8bc85);
    bind('east-waymark','东侧通道标记',[.23,1.45,.23],[4.5,.725,.65],0xd8bc85);
    bind(scenario.destination,'大厅交接台',[1.28,.8,1.28],[0,.4,2.7],0xb6a0bf,{support:true});
    for(const piece of scenario.pieces){
      bind(piece.rack,'标本架',[1.25,.8,1.25],[piece.x,.4,-3.8],0x796b83,{support:true});
      bind(piece.id,piece.label,[.26,.24,.24],[piece.x,.932,-3.42],piece.color,{carry:true});
    }
    const added=await host.scene.addModel({id:actor,asset:'builtin://agent',position:[0,0,5]});
    if(added.status!=='succeeded')throw Error('ARCHIVE_ACTOR_FAILED');
    for(let i=0;i<120;i++)host.scene.step();
    for(const piece of scenario.pieces)if(host.world.semantic.relation({subject:piece.id,predicate:'ON',object:piece.rack,surfaceId:'top'}).truth!=='true')throw Error('ARCHIVE_INITIAL_SUPPORT_UNVERIFIED');
    return {host,scene,camera,actor,goal:scenario.goal,seed,criteria:structuredClone(scenario.criteria),
      verify:()=>host.scene.verify(scenario.criteria),close(){host.close();scene.traverse(o=>{o.geometry?.dispose();o.material?.dispose?.();});}};
  }catch(error){host.close();throw error;}
}
