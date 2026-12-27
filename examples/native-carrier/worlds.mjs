import * as THREE from 'three';

export const layouts={
  ferry:{platformId:'river_ferry',cargoIds:['water_crate'],actorId:'river_keeper',from:[-1.6,.4,0],to:[1.6,.4,0],durationSeconds:6,exits:{to:[1.2,.53,2.1]}},
  pallet:{platformId:'warehouse_pallet',cargoIds:['ore_box'],actorId:'warehouse_keeper',from:[0,.4,-1.6],to:[0,1.3,1.6],durationSeconds:6}
};
const pos=(a,b)=>a.map((v,i)=>v+b[i]);
export async function createCarrierWorld(api,layout,{dock='from',blocked=false,exitBlocked=false,noCargo=false,spawnActor=true,install=true}={}){
  const scene=new THREE.Scene(),geometry=[],materials=[];
  function box(size,position,color){
    const g=new THREE.BoxGeometry(...size),m=new THREE.MeshStandardMaterial({color});geometry.push(g);materials.push(m);
    const mesh=new THREE.Mesh(g,m);mesh.position.fromArray(position);scene.add(mesh);return mesh;
  }
  const base=layout[dock],ground=box([15,.2,15],[0,-.5,0],0x587b72),staticMeshes=[ground];
  if(layout.exits?.to){
    // The edge gap is 2 cm. The egress is an actual level dock, not a waypoint teleport.
    staticMeshes.push(box([2.05,.4,1.9],[layout.to[0],layout.to[1]+.1-.2,2.07],0x7e6a55));
  }
  // Two authored surroundings. Decorative walls and river water do not enter
  // the swept collision registry; actual loading/receiving structures do.
  if(layout.platformId==='river_ferry'){
    box([15,.05,5],[0,-.36,0],0x427b91);
    box([15,.04,2],[0,-.33,-3.5],0x7b997a);
  }else{
    for(const side of [-1,1])box([.18,3.5,6],[side*2.6,1.35,0],0x756c59);
  }
  const deck=box([2,.2,2.2],base,0x3c7586),cargo=box([.48,.4,.48],noCargo?[4,-.2,4]:pos(base,[.45,.3,.35]),0xb68a42);
  let carrier=null,host;
  const makePart=(object,id,body,size,properties={})=>host.scene.native.bindComponent({id,object,
    physics:{body,friction:.8,colliders:[{shape:'box',halfExtents:size.map(v=>v/2)}],...properties}});
  try{
    host=await api.attach({scene,camera:new THREE.PerspectiveCamera(),renderer:{render(){},extensions:{has:()=>false}},
      staticMeshes,autoStart:false,hostProjectId:'carrier-'+layout.platformId,hostRevision:'v1',
      extensionCodecs:[api.codec],onFixedStep:(dt,tick)=>carrier?.update(dt,tick)});
    const platform=makePart(deck,layout.platformId,'kinematic',[2,.2,2.2]);
    const cargoBinding=makePart(cargo,layout.cargoIds[0],'dynamic',[.48,.4,.48],{mass:3});
    if(blocked)makePart(box([.22,1,.8],[0,.65,0],0xa22d31),'route_obstacle','fixed',[.22,1,.8]);
    if(exitBlocked)makePart(box([1.9,.9,.12],[layout.to[0],layout.to[1]+.55,1.7],0xa22d31),'exit_barrier','fixed',[1.9,.9,.12]);
    if(spawnActor)await host.scene.addModel({id:layout.actorId,asset:'builtin://agent',position:pos(base,[-.4,.13,-.35])});
    const mount=snapshot=>carrier=api.mount(host,layout,{snapshot});
    if(install)mount();
    const step=(n=1)=>{for(let i=0;i<n;i++)host.scene.step();};
    function read(){return {deck:host.world.physics.getPosition(layout.platformId),cargo:host.world.physics.getPosition(layout.cargoIds[0]),
      actor:host.world.physics.getPosition(layout.actorId)};}
    return {host,scene,deck,cargo,platform,mount,step,read,get carrier(){return carrier;},
      makeReplacement(){platform.remove();return makePart(box([2,.2,2.2],[3,2,3],0x9a5e3e),layout.platformId,'kinematic',[2,.2,2.2]);},
      makeCargoReplacement(){cargoBinding.remove();return makePart(box([.48,.4,.48],[4,-.2,4],0x9a5e3e),layout.cargoIds[0],'dynamic',[.48,.4,.48],{mass:3});},
      close(){carrier?.dispose();host.close();for(const g of geometry)g.dispose();for(const m of materials)m.dispose();}};
  }catch(error){carrier?.dispose();host?.close();for(const g of geometry)g.dispose();for(const m of materials)m.dispose();throw error;}
}

export function registerRide(f,layout){
  return f.host.scene.registerAction({target:layout.platformId,name:'ride',
    available:({actor})=>actor===layout.actorId&&f.carrier.read().state==='from',
    execute:(_,{actor,signal})=>{if(actor!==layout.actorId)throw Error('CARRIER_FORBIDDEN');return f.carrier.begin('to',{signal});},
    verify:()=>f.carrier.verifyArrival('to')});
}
