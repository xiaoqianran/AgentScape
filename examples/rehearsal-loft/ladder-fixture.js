// The stair gallery remains unchanged. This separate scenery balcony has no walk link.
const FLOOR = 1.92;
const FACING = Object.freeze([0,0,1]);
const P = Object.freeze({
  park:Object.freeze([-1.55,0,2.22]),dock:Object.freeze([.55,0,2.22]),
  approach:Object.freeze([.55,0,1.02]),bottom:Object.freeze([.55,0,1.75]),
  top:Object.freeze([.55,FLOOR,2.72]),exit:Object.freeze([.55,FLOOR,3.35]),
});
const failure=(code,message,detail)=>Object.assign(new Error(message),{code,detail});

export function createLadderFixture({THREE,scene}) {
  const root=new THREE.Group(), architecture=new THREE.Group();
  root.name='Scenery balcony and service ladder';
  architecture.name='Scenery balcony colliders';
  root.add(architecture);
  scene.add(root);
  const finish=(color,roughness=.72,metalness=0)=>new THREE.MeshStandardMaterial({color,roughness,metalness});
  const oak=finish(0xa36943), trim=finish(0x583842), rod=finish(0x554553,.5,.4);
  const brass=finish(0xbc8151,.5,.52), rubber=finish(0x222027), crate=finish(0x82665a);
  const paint=finish(0x9067a5,.8);
  const box=(parent,name,size,at,material)=>{
    const mesh=new THREE.Mesh(new THREE.BoxGeometry(...size),material);
    mesh.name=name;mesh.position.set(...at);mesh.castShadow=mesh.receiveShadow=true;
    parent.add(mesh);return mesh;
  };
  box(architecture,'Independent balcony deck',[2.80,.20,1.8],[.55,1.82,3.30],oak);
  for (const x of [-.76,1.86])
    box(architecture,'Balcony load post',[.19,1.72,.19],[x,.86,3.92],rod);
  for (const x of [-.84,1.94])
    box(architecture,'Side balcony guard',[.08,.86,1.73],[x,2.35,3.32],trim);
  box(architecture,'Rear balcony guard',[2.72,.86,.08],[.55,2.35,4.18],trim);
  for (const x of [-.45,1.55])
    box(architecture,'Dock safety return',[.70,.86,.075],[x,2.35,2.43],trim);
  for (const x of [-.245,1.345])
    box(root,'Dock edge brass cap',[.22,.04,.075],[x,1.941,2.39],brass);
  for (const y of [2.80,2.89]) box(root,'Balcony rear handrail',[2.72,.06,.095],[.55,y,4.18],oak);
  box(root,'Balcony beam detail',[2.79,.13,.14],[.55,1.69,4.05],rod);
  for (const [label,x,color] of [['Parking bay',P.park[0],rod],['Locking bay',P.dock[0],paint]]) {
    for(const side of [-1,1])
      box(root,label+' stripe',[.04,.006,.98],[x+side*.62,.006,1.95],color);
  }

  const id='mobile_ladder', object=new THREE.Group(), colliders=[], rungs=[];
  const q=new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,1,0),Math.PI);
  object.name='Mobile oak access ladder';
  object.position.fromArray(P.park);object.quaternion.copy(q);root.add(object);
  const solid=(name,size,pos,material,rotation)=>{
    const mesh=box(object,name,size,pos,material);
    if(rotation) mesh.quaternion.copy(rotation);
    const colliderIndex=colliders.length;
    const spec={shape:'box',halfExtents:size.map(n=>n/2),translation:[...pos]};
    if(rotation) spec.rotation=rotation.toArray();
    colliders.push(spec);
    return {mesh,colliderIndex};
  };
  const beam=(name,a,b,width,depth,material)=>{
    const start=new THREE.Vector3(...a),end=new THREE.Vector3(...b), span=end.clone().sub(start);
    const turn=new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,1,0),span.clone().normalize());
    return solid(name,[width,span.length(),depth],start.lerp(end,.5).toArray(),material,turn);
  };
  const zAt=y=>.75+(-.085-.75)*(y-.065)/(2.26-.065);
  for (const x of [-.45,.45]) {
    beam('Front oak stile',[x,.065,.75],[x,2.26,-.085],.058,.055,oak);
    beam('Rear self-support strut',[x,.066,-.165],[x,1.88,zAt(1.88)],.055,.055,rod);
    for (const z of [.75,-.165]) {
      solid('Non-slip foot',[.15,.045,.16],[x,.039,z],rubber);
      // Only the thin decorative lip reaches the floor; leave a small solver/query clearance.
      box(object,'Rubber floor lip',[.155,.016,.175],[x,.008,z],rubber);
    }
    beam('Locking cross-brace',[x,.82,-.13],[x,.86,zAt(.86)],.042,.042,brass);
  }
  for (const [index,y] of [.28,.56,.84,1.12,1.40,1.68,1.90].entries()) {
    const centerY=y-.0225, z=zAt(centerY), rungId='rung-'+(index+1);
    const {mesh,colliderIndex}=solid(rungId,[.88,.045,.12],[0,centerY,z],index===6?brass:oak);
    rungs.push({id:rungId,mesh,localPoint:[0,y,z],colliderIndex});
  }
  const lamp=box(object,'Dock latch state',[.10,.075,.025],[.47,.98,zAt(.98)+.041],paint.clone());
  const ladder={id,object,physics:{body:'kinematic',colliders},rungs,face:FACING,...P};

  function blocker(blockerId,size,off,on) {
    return {
      id:blockerId,object:box(root,blockerId,size,off,crate),off,on,
      physics:{body:'kinematic',colliders:[{shape:'box',halfExtents:size.map(n=>n/2)}]},
    };
  }
  const blockers={
    exit:blocker('ladder_exit_crate',[.80,1.08,.65],[1.47,2.47,3.61],[.55,2.47,2.97]),
    dock:blocker('ladder_dock_crate',[.65,.86,.72],[2.32,.44,.71],[-.48,.44,1.91]),
  };
  let physics, motion=null, claim=null, revision=0, frame=0, lastMove=null;
  let destination='park', blocked={exit:false,dock:false};
  const distance=(a,b)=>Array.isArray(a)?Math.hypot(...a.map((x,i)=>x-b[i])):Infinity;
  const aligned=()=>{
    const rotation=physics?.getRotation(id);
    return Array.isArray(rotation) && Math.abs(q.dot(new THREE.Quaternion(...rotation)))>.999;
  };
  const pose=()=>physics?.getPosition(id)??null;
  const isLocked=()=>!motion && destination==='dock' && aligned() && distance(pose(),P.dock)<.012;
  function bind(next) {
    if(!next?.checkBodyMotion||!next?.getPosition||!next?.getRotation)
      throw failure('LADDER_PHYSICS_UNAVAILABLE','移动梯需要实际物理解算器。');
    physics=next;
  }
  function settle(error) {
    const task=motion;
    if (!task) return;
    if(error){
      const current=pose();
      if(current) object.position.fromArray(current);
      destination='unlocked';
      task.reject(error);
    }else{
      destination=task.place;
      lastMove={position:[...pose()],revision:++revision,steps:task.steps,
        kind:'kinematic-collision-sweep',physicsVerified:true,locked:task.place==='dock'};
      task.resolve({...lastMove,position:[...lastMove.position]});
    }
    motion=null;
    task.signal?.removeEventListener('abort',task.cancel);
  }
  async function move(place,{signal}={}) {
    if (!physics) throw failure('LADDER_PHYSICS_UNAVAILABLE','梯子未绑定物理解算器。');
    if (place!=='dock'&&place!=='park') throw failure('LADDER_TARGET_INVALID','只能移动到停车位或梯口锁定位。');
    if (motion||claim) throw failure('LADDER_BUSY','梯子正在移动或有人在使用。');
    if (signal?.aborted) throw failure('LADDER_MOVE_CANCELLED','放置梯子已取消。');
    return new Promise((resolve,reject)=>{
      const cancel=()=>settle(failure('LADDER_MOVE_CANCELLED','放置梯子已取消。'));
      motion={place,target:P[place],signal,resolve,reject,cancel,stable:0,steps:0};
      signal?.addEventListener('abort',cancel,{once:true});
    });
  }
  function update(dt) {
    if (!Number.isFinite(dt)||dt<=0) return;
    frame++;
    lamp.material.color.setHex(isLocked()?0x8ab675:0xab7854);
    if (!motion) return;
    const current=pose();
    if (!aligned()||!current) {settle(failure('LADDER_POSE_UNAVAILABLE','无法读回梯子刚体姿态。'));return;}
    const remaining=distance(current,motion.target);
    if(remaining<.0015 && distance(object.position.toArray(),motion.target)<.0015) {
      if(++motion.stable>=2) settle(null);
      return;
    }
    motion.stable=0;
    const travel=Math.min(.42*Math.min(dt,.05),remaining);
    const next=current.map((x,i)=>x+(motion.target[i]-x)*(travel/remaining));
    const check=physics.checkBodyMotion(id,next,q.toArray());
    if(!check?.clear) {settle(failure('LADDER_DOCK_BLOCKED','梯子移动路径有真实碰撞。',check));return;}
    object.position.fromArray(next);
    motion.steps++;
  }
  function read() {
    const locked=isLocked();
    return {position:pose(),destination,moving:Boolean(motion),occupied:Boolean(claim),locked,docked:locked,revision,frame,
      lastMove:lastMove?{...lastMove,position:[...lastMove.position]}:null,
      blockers:{...blocked}};
  }
  function feetSupported(){
    const [x,y,z]=pose();
    return [-.45,.45].every(dx=>[-.75,.165].every(dz=>{
      const hit=physics.raycast([x+dx,y+.08,z+dz],[x+dx,y-.08,z+dz],{excludeId:id});
      return hit?.environment===true&&Math.abs(hit.point[1]-y)<.035;
    }));
  }
  function readPlacement() {
    if (!isLocked()||(claim&&!feetSupported())) return null;
    const rotation=new THREE.Quaternion(...physics.getRotation(id));
    const offset=new THREE.Vector3(...pose());
    return {revision,approach:[...P.approach],bottom:[...P.bottom],top:[...P.top],exit:[...P.exit],facing:[...FACING],
      rungs:rungs.map(rung=>({id:rung.id,halfWidth:.44,
        center:new THREE.Vector3(...rung.localPoint).applyQuaternion(rotation).add(offset).toArray()}))};
  }
  function lockForClimb(expectedRevision) {
    if(expectedRevision!=null && (expectedRevision!==revision || !isLocked()))
      throw failure('LADDER_ROUTE_STALE','梯子的泊位已变化，请重新规划路线。');
    if(claim)throw failure('LADDER_BUSY','已有角色在使用这把梯子。');
    if(!isLocked())throw failure('LADDER_NOT_DOCKED','梯子需要先到位锁定。');
    if(!feetSupported())throw failure('LADDER_SUPPORT_LOST','梯脚缺少地面支撑。');
    const token=Symbol('ladder-claim');
    claim=token;
    return ()=>{if(claim===token)claim=null;};
  }
  function setBlocked(kind,enabled) {
    const fixture=blockers[kind];
    if(!fixture||typeof enabled!=='boolean'||claim||motion)
      throw failure('LADDER_FIXTURE_BUSY','不能切换当前梯子验收夹具。');
    blocked={...blocked,[kind]:enabled};
    fixture.object.position.fromArray(enabled?fixture.on:fixture.off);
    return read();
  }
  root.updateMatrixWorld(true);
  return {root,staticMeshes:[architecture],ladder,blockers,bind,move,update,read,
    readPlacement,lockForClimb,setBlocked,dispose(){
      claim=null;
      if(motion)settle(failure('LADDER_MOVE_CANCELLED','放置梯子已取消。'));
    }};
}
