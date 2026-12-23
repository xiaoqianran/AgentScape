import * as THREE from 'three';
import {attachNativeScene} from '../../application/native-scene/NativeSceneHost.js';
export const A='west-loader',B='east-loader';
const box=size=>({shape:'box',halfExtents:size.map(n=>n/2)});
function mesh(parent,label,size,position,color){
  const object=new THREE.Mesh(new THREE.BoxGeometry(...size),new THREE.MeshStandardMaterial({color,roughness:.65}));
  object.name=label;object.position.fromArray(position);parent.add(object);return object;
}
export async function createParallelDepot({scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(45,1,.05,60),renderer,hostProjectId,hostRevision,environmentId='parallel-depot'}={}){
  const fixed=new THREE.Group();scene.add(fixed);
  mesh(fixed,'配送站混凝土地面',[14,.2,13],[0,-.1,0],0xb4a9a1);
  mesh(fixed,'后墙',[14,2.4,.2],[0,1.2,-6.4],0x82778a);
  let host,previous=null,overlapTicks=0,minDistance=Infinity,sampleCount=0,sharedStart=null,sharedMoved=false,continuous=true;
  const sample=()=>{
    if(!host||!continuous)return;
    const positions=[A,B].map(id=>host.world.physics.getPosition(id));
    if(positions.some(p=>!p))return;
    const dist=(a,b)=>Math.hypot(a[0]-b[0],a[2]-b[2]);
    if(previous&&positions.every((p,i)=>dist(p,previous[i])>.004))overlapTicks++;
    minDistance=Math.min(minDistance,dist(...positions));previous=positions.map(p=>[...p]);sampleCount++;
    if(sharedStart){const p=host.world.physics.getPosition('shared-parcel');
      if(!p||Math.hypot(...p.map((v,i)=>v-sharedStart[i]))>.05||[A,B].some(id=>host.world.interactions.heldByAgent(id)==='shared-parcel'))sharedMoved=true;
    }
  };
  host=await attachNativeScene({scene,camera,renderer:renderer??{render(){},extensions:{has:()=>false}},autoStart:false,
    staticMeshes:[fixed],hostProjectId,hostRevision,name:'Parallel parcel depot',environmentId,onFixedStep:sample});
  function bind(id,label,size,pos,color,{carry=false,support=false}={}){
    const object=mesh(scene,label,size,pos,color);
    host.scene.native.bindComponent({id,object,semantic:{label},physics:{body:carry?'dynamic':'fixed',
      ...(carry?{mass:.65,carryable:true,manipulable:true}:{}),colliders:[box(size)]},
      ...(support?{surfaces:[{id:'top',localPosition:[0,size[1]/2,0],size:[size[0],size[2]]}]}:{})});
  }
  try{
    for(const [side,x,inner,color,label] of [['west',-4,-1.25,0xb9728c,'粉色'],['east',4,1.25,0x6ca69e,'绿色']]){
      bind(side+'-rack',label+'包裹货架',[1.3,.8,1.3],[x,.4,-3.6],0x7d7285,{support:true});
      bind(side+'-parcel',label+'包裹',[.27,.24,.27],[x,.932,-3.18],color,{carry:true});
      bind(side+'-station',label+'收货工作台',[1.3,.8,1.3],[inner,.4,-3.3],0xa9a2b6,{support:true});
    }
    bind('shared-rack','共享备件架',[1.35,.8,1.3],[0,.4,-.8],0xc4a585,{support:true});
    bind('shared-parcel','共享备件',[.25,.24,.25],[0,.932,-.45],0xd2ad65,{carry:true});
    for(const [id,pos] of [[A,[-4,0,3.2]],[B,[4,0,3.2]]]){
      if((await host.scene.addModel({id,asset:'builtin://agent',position:pos})).status!=='succeeded')throw Error('DEPOT_ACTOR_FAILED');
    }
    for(let i=0;i<120;i++)host.scene.step();
    sharedStart=host.world.physics.getPosition('shared-parcel');if(!sharedStart)throw Error('DEPOT_SHARED_MISSING');
    const stop=[host.world.events.on('simulation.reset',()=>{continuous=false;}),host.world.events.on('simulation.restored',()=>{continuous=false;}),host.world.events.on('scene.restored',()=>{continuous=false;})];
    const criteria=['west','east'].flatMap(side=>[
      {id:side+'-delivery',kind:'relation-exists',subject:side+'-parcel',predicate:'ON',object:side+'-station',surfaceId:'top'},
      {id:side+'-released',kind:'state-equals',targetId:side+'-parcel',stateKey:'held',source:'native-physics',value:false}
    ]);
    criteria.push({id:'shared-unchanged',kind:'relation-exists',subject:'shared-parcel',predicate:'ON',object:'shared-rack',surfaceId:'top'});
    const proof=()=>{
      const physical=host.scene.verify(criteria).value;
      const checks=[...physical.checks,{id:'simultaneous-physical-motion',verified:continuous&&overlapTicks>=15,overlapTicks},
        {id:'actor-separation',verified:continuous&&minDistance>.6,minDistance},{id:'shared-never-moved',verified:continuous&&!sharedMoved}];
      return {status:checks.every(c=>c.verified)?'world-accepted':'world-incomplete',
        checks,verifiedCount:checks.filter(c=>c.verified).length,overlapTicks,minDistance,sampleCount};
    };
    return {host,goal:'两名装卸员：west-loader 搬粉色包裹到粉色收货工作台，east-loader 搬绿色包裹到绿色收货工作台。尽量同时行动，勿搬共享备件。',proof,
      telemetry:()=>({overlapTicks,minDistance,sampleCount,positions:[A,B].map(id=>host.world.physics.getPosition(id))}),
      close(){stop.forEach(fn=>fn());host.close();scene.traverse(o=>{o.geometry?.dispose();o.material?.dispose?.();});}};
  }catch(error){host.close();throw error;}
}
