const WHITE_WIDTH=.024;
const BLACK=new Set([1,3,6,8,10]);
// The engine bundle and a separately loaded AssetModule may use distinct
// module instances. Bind the view to the exact Object3D, not a module singleton.
const pianoGeometry=Symbol.for('agentscape.grand-piano.geometry');
function decorate(THREE, object, id) {
  const materials = [], geometries = [];
  const material = options => {
    const next = new THREE.MeshStandardMaterial(options);
    materials.push(next);
    return next;
  };
  const lacquer = material({color:0x211d22, metalness:.23, roughness:.2});
  const edge = material({color:0x362a29, metalness:.15, roughness:.42});
  const wood = material({color:0x7c4e30, roughness:.5});
  const brass = material({color:0xbd9455, metalness:.66, roughness:.33});
  const fabric = material({color:0x453247, roughness:.95});
  const ivory = material({color:0xf5eada, roughness:.39});
  const ebony = material({color:0x161619, roughness:.36});
  const mesh = (geometry, finish, x, y, z, parent=object, addGeometry=true) => {
    if (addGeometry) geometries.push(geometry);
    const instance = new THREE.Mesh(geometry, finish);
    instance.castShadow = instance.receiveShadow = true;
    instance.position.set(x,y,z);
    parent.add(instance);
    return instance;
  };
  const box = (w,h,d,finish,x,y,z,parent=object) =>
    mesh(new THREE.BoxGeometry(w,h,d),finish,x,y,z,parent);
  // Rounded bentside case. The units are metres; the open player side is local +Z.
  const outline = new THREE.Shape();
  outline.moveTo(-.72,-.26);
  outline.lineTo(.72,-.26);
  outline.lineTo(.72,.52);
  outline.bezierCurveTo(.72,1.05,.46,1.10,.39,1.43);
  outline.bezierCurveTo(.36,1.59,.25,1.66,.07,1.66);
  outline.lineTo(-.53,1.66);
  outline.quadraticCurveTo(-.72,1.66,-.72,1.46);
  outline.closePath();
  const caseGeometry = new THREE.ExtrudeGeometry(outline,{
    depth:.25, bevelEnabled:true, bevelSize:.02, bevelThickness:.015, bevelSegments:2, curveSegments:20
  });
  mesh(caseGeometry,lacquer,0,.70,0).rotation.x=-Math.PI/2;
  const lid = new THREE.ExtrudeGeometry(outline,{
    depth:.035, bevelEnabled:false, curveSegments:20
  });
  mesh(lid,edge,0,.97,0).rotation.x=-Math.PI/2;
  box(1.46,.12,.31,edge,0,.66,.31);
  for (const x of [-.68,.68]) box(.10,.12,.28,lacquer,x,.73,.35);
  const stand=box(.61,.23,.028,lacquer,0,1.08,.12);
  stand.rotation.x=-.2;
  for (const [x,z] of [[-.61,.24],[.61,.24],[-.34,-1.44]]) {
    mesh(new THREE.CylinderGeometry(.052,.034,.61,12),lacquer,x,.36,z);
    mesh(new THREE.CylinderGeometry(.045,.045,.04,12),brass,x,.04,z);
  }
  const proxyBody=[...object.children];
  const pedals=new Map([[67,-.095],[66,0],[64,.095]].map(([cc,x])=>{
    const pedal=box(.037,.028,.125,brass,x,.071,.36);
    pedal.name=id+':pedal:'+cc;
    return [cc,pedal];
  }));
  // Instance the 88 hammer heads: one draw call, no separate physics bodies.
  const headShape=new THREE.BoxGeometry(.009,.016,.043);
  geometries.push(headShape);
  const hammers=new THREE.InstancedMesh(headShape,fabric,88),pose=new THREE.Object3D();
  hammers.name=id+':hammers';object.add(hammers);
  const setHammer=(midi,x,depth)=>{
    pose.position.set(x,.812+depth*.019,.212);
    pose.rotation.x=-depth*.27;pose.updateMatrix();hammers.setMatrixAt(midi-21,pose.matrix);
    hammers.instanceMatrix.needsUpdate=true;
  };
  const benchTop=box(.68,.07,.30,fabric,0,.255,.91);
  benchTop.name='piano_bench_top';
  for (const x of [-.29,.29]) for (const z of [.793,1.027]) box(.045,.22,.045,wood,x,.11,z);
  const seatAnchor = new THREE.Object3D();
  seatAnchor.name='piano_bench_anchor';
  seatAnchor.position.set(0,.29,.91);
  object.add(seatAnchor);

  const keys = new Map();
  const whiteKey = new THREE.BoxGeometry(.0225,.015,.178);
  const blackKey = new THREE.BoxGeometry(.014,.025,.112);
  geometries.push(whiteKey,blackKey);
  let whites=0;
  for (let midi=21; midi<=108; midi++) {
    const black=BLACK.has(midi%12);
    const x=(whites-26+(black?0:.5))*WHITE_WIDTH;
    if (!black) whites++;
    const pivot=new THREE.Group();
    pivot.name=id+':key:'+midi;
    pivot.position.set(x,black?.779:.763,.265);
    object.add(pivot);
    const length=black?.112:.178;
    mesh(black?blackKey:whiteKey,black?ebony:ivory,0,0,length/2,pivot,false);
    setHammer(midi,x,0);
    const tip=new THREE.Object3D();
    tip.position.set(0,0,length*.94);
    pivot.add(tip);
    keys.set(midi,{id:pivot.name,pivot,tip,black,rest:pivot.position.y});
  }
  let detail=null,detailLoading=null,disposed=false;
  const proxyKeys=[...keys.values()].flatMap(k=>k.pivot.children.filter(o=>o.isMesh));
  async function setDetail(active){
    if(!active||disposed){
      detailLoading?.controller.abort();detailLoading=null;
      if(detail){detail.dispose();detail=null;}
      for(const o of [...proxyBody,...proxyKeys])o.visible=true;
      return;
    }
    if(detail||detailLoading)return detailLoading?.promise;
    const controller=new AbortController();
    const promise=(async()=>{
      const {makeGrandDetail}=await import('./open-grand/GrandDetail.js');
      controller.signal.throwIfAborted();
      const result=await makeGrandDetail(keys,controller.signal);
      if(controller.signal.aborted||disposed){result.dispose();return;}
      detail=result;
      object.add(detail.group);
      for(const [pivot,o] of detail.keyMeshes)pivot.add(o);
      for(const o of [...proxyBody,...proxyKeys])o.visible=false;
    })();
    detailLoading={controller,promise};
    try{await promise;}catch(error){if(!controller.signal.aborted)throw error;}
    finally{if(detailLoading?.controller===controller)detailLoading=null;}
  }
  object.updateMatrixWorld(true);
  return {keys,benchTop,seatAnchor,pedals,setHammer,setDetail,disposeGeometry() {
    disposed=true;detailLoading?.controller.abort();detailLoading=null;detail?.dispose();detail=null;
    hammers.dispose();
    for (const geometry of geometries) geometry.dispose();
    for (const finish of materials) finish.dispose();
  }};
}


/** A fresh real mesh for each managed asset; no audio or world dependency. */
export function createGrandPianoGeometry(THREE,{id='grand_piano',position=[0,0,0],yaw=0}={}) {
  const object=new THREE.Group();
  object.name=id; object.position.fromArray(position); object.rotation.y=yaw;
  const parts=decorate(THREE,object,id);
  const view={object,...parts};
  Object.defineProperty(object,pianoGeometry,{value:view});
  return view;
}
export const getGrandPianoGeometry=object=>object?.[pianoGeometry];
