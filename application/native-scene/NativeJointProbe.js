import {Box3, Group, Matrix4, Quaternion, Vector3} from 'three';
import {segmentNativeMesh} from './NativePartAnalysis.js';
import {resolveNode} from './NativeSceneInspection.js';
import {extractNativeStaticColliders} from './NativeEnvironmentGeometry.js';
import {IncrementalSha256} from '../../modules/artifact/IncrementalSha256.js';

const fail=code=>Object.assign(new Error(code),{code});
const fingerprint=value=>new IncrementalSha256().update(new TextEncoder().encode(JSON.stringify(value))).digestHex();

// For a rigid door, try the authored pivot when it lies on a vertical edge.
// Otherwise test both edges. Drawer travel is parallel to the local depth axis.
function hypotheses(colliders,category){
  const box=new Box3();
  for(const collider of colliders){
    const ext=new Vector3(...collider.halfExtents);
    const local=new Box3(ext.clone().negate(),ext);
    local.applyMatrix4(new Matrix4().makeRotationFromQuaternion(new Quaternion(...collider.rotation)));
    box.union(local.translate(new Vector3(...collider.translation)));
  }
  const size=box.getSize(new Vector3()),center=box.getCenter(new Vector3());
  const specs=[];
  function add(type,axis,anchor,distance,origin){
    for(const sign of [1,-1]){
      const target=distance*sign;
      specs.push({type,axis,childAnchor:anchor,limits:[Math.min(0,target),Math.max(0,target)],target,origin});
    }
  }
  if(category==='drawer'){
    const depth=Math.abs(center.x)>Math.abs(center.z)&&size.x<size.z?'x':'z';
    const travel=Math.min(.5,size[depth]*.7);
    // Stay outside ArticulationVerifier's default 3 cm prismatic tolerance.
    if(travel<=.03)throw fail('JOINT_TRAVEL_TOO_SMALL');
    add('prismatic',depth==='x'?[1,0,0]:[0,0,1],[0,0,0],travel,'depth-estimate');
  }else if(category==='door'){
    const wide=size.x>size.z?'x':'z',thin=wide==='x'?'z':'x';
    if(size[thin]>.32*Math.min(size[wide],size.y))throw fail('JOINT_NOT_PANEL_SHAPED');
    const authored=Math.min(Math.abs(box.min[wide]),Math.abs(box.max[wide]))<size[wide]*.08&&
      Math.abs(center[thin])<=size[thin];
    if(authored)add('revolute',[0,1,0],[0,0,0],Math.PI/3,'authored-edge');
    else for(const edge of [box.min,box.max]){
      const anchor=center.clone();anchor[wide]=edge[wide];
      add('revolute',[0,1,0],anchor.toArray(),Math.PI/3,'estimated-edge');
    }
  }else throw fail('JOINT_CATEGORY_UNSUPPORTED');
  return specs;
}

// One envelope per connected island avoids filling the empty space between a handle and a door.
function islandBoxes(node,fallback,exclude=null){
  const inverse=node.matrixWorld.clone().invert(),boxes=[];
  const skip=new Set();
  exclude?.traverse(o=>skip.add(o));
  let vertices=0;
  node.traverseVisible(mesh=>{
    if(exclude){
      if(skip.has(mesh))return;
      if(mesh.userData?.agentscapeDynamic||mesh.isCamera||mesh.isLight)throw fail('JOINT_FIXED_BASE_REQUIRED');
    }
    if(!mesh.isMesh)return;
    vertices+=mesh.geometry.attributes.position.count;
    if(vertices>200000)throw fail('JOINT_SCENE_BUDGET');
    const transform=inverse.clone().multiply(mesh.matrixWorld);
    for(const part of segmentNativeMesh(mesh)){
      const box=part.bounds.clone().applyMatrix4(transform);
      if(boxes.some(other=>other.containsBox(box)))continue;
      for(let i=boxes.length-1;i>=0;i--)if(box.containsBox(boxes[i]))boxes.splice(i,1);
      boxes.push(box);
      if(boxes.length>64)throw fail('JOINT_COLLIDER_LIMIT');
    }
  });
  if(!exclude&&boxes.length<=fallback.length)return fallback;
  return boxes.map(box=>({shape:'box',halfExtents:box.getSize(new Vector3()).multiplyScalar(.5)
    .toArray().map(s=>Math.max(.0005,s)),translation:box.getCenter(new Vector3()).toArray(),rotation:[0,0,0,1]}));
}

function capture(native,target){
  const {node,visible}=resolveNode(native.scene,target.nodePath,target.objectUuid);
  if(!visible)throw fail('JOINT_TARGET_HIDDEN');
  const item=native.semantics.scan(target).items[0];
  if(!item||item.binding?.physicsRegistered||item.code?.actions.length)throw fail('JOINT_TARGET_UNAVAILABLE');
  const colliders=islandBoxes(node,native.analyzePhysics(node).colliders);
  const position=node.getWorldPosition(new Vector3()).toArray();
  const rotation=node.getWorldQuaternion(node.quaternion.clone());
  if(1-Math.abs(rotation.w)>1e-6)throw fail('JOINT_REST_ROTATION_UNSUPPORTED');
  const others=[],obstacles=[];
  let visited=0;
  function walk(obj,depth,path){
    if(++visited>8192||depth>128)throw fail('JOINT_SCENE_BUDGET');
    if(obj===node||obj===native.root||!obj.visible||obj.userData?.agentscapeInternal||obj.userData?.editorOverlay||
       ['AgentScapeCodeWorldGizmo','AgentScapeCodeWorldEditOutline'].includes(obj.name))return;
    if(obj.isMesh){
      if(obj.children.length)throw fail('JOINT_OBSTACLE_HIERARCHY_UNSUPPORTED');
      others.push(obj);
      obstacles.push({name:String(obj.name||obj.parent?.name||obj.type).slice(0,100),nodePath:path,objectUuid:obj.uuid});
    }
    for(let i=0;i<obj.children.length;i++)walk(obj.children[i],depth+1,path?path+'/'+i:String(i));
  }
  walk(native.scene,0,'');
  const environment=extractNativeStaticColliders(native.scene,{staticMeshes:others});
  return {node,position,colliders,environment,obstacles,category:item.category};
}

const signature=frame=>fingerprint([frame.category,frame.position,frame.colliders,frame.environment,frame.obstacles]);

/** Evaluate disposable rigs. Never register the proposal in the live scene. */
export async function probeNativeJoint(native,verify,{nodePath,objectUuid,proposedMass}={},remember){
  if(!nodePath||!objectUuid)throw fail('SEMANTIC_TARGET_REQUIRED');
  if(!Number.isFinite(proposedMass)||proposedMass<=0||proposedMass>100)throw fail('NATIVE_MASS_INVALID');
  const target={nodePath,objectUuid},frame=capture(native,target),stamp=signature(frame);
  const trials=[];
  for(const spec of hypotheses(frame.colliders,frame.category)){
    const {origin,target:travel,...joint}=spec;
    joint.parentAnchor=new Vector3(...frame.position).add(new Vector3(...joint.childAnchor)).toArray();
    joint.motor={stiffness:120,damping:16};
    const part={node:'panel',joint,physics:{body:'dynamic',mass:proposedMass,colliders:frame.colliders},
      targets:{probe:travel,return:0}};
    const manifest={physics:{body:'fixed',colliders:[]},parts:{panel:part}};
    const report=await verify('native_panel',{manifest,requireRegistration:true,requireSettled:true,
      environment:frame.environment,instantiate:()=>{
        const object=new Group(),panel=new Group();
        panel.name='panel';panel.position.fromArray(frame.position);object.add(panel);
        return {object};
      }});
    const result=report.parts[0];
    const contacts=hits=>hits.slice(0,8).map(hit=>({movingCollider:hit.sourceCollider,depth:hit.depth,
      obstacle:frame.obstacles[hit.targetCollider],step:hit.step}));
    const actions=result?.actions.map(a=>({action:a.action,target:a.target,coordinate:a.finalCoordinate,
      reached:a.targetReached,moved:a.moved,settled:a.settled,steps:a.stepsRun,collisions:contacts(a.collisionRegressions),failures:a.failures.map(f=>f.code)}))||[];
    trials.push({origin,joint,travel,actions,reversible:result?.reversibility.ok??false,
      baselinePenetrations:result?.baselinePenetrations.length??0,initialContacts:contacts(result?.baselinePenetrations||[]),
      baselineDepth:(result?.baselinePenetrations||[]).reduce((max,p)=>Math.max(max,p.depth),0),
      passed:Boolean(report.ok&&report.physicsRegistered&&result?.reversibility.ok&&actions.length===2&&
        !result.baselinePenetrations.length&&actions.every(a=>a.reached&&a.settled&&a.moved))});
  }
  const current=capture(native,target);
  if(frame.node!==current.node||signature(current)!==stamp)throw fail('JOINT_SCENE_CHANGED');
  const report={status:'joint-probed',...target,category:frame.category,proposedMass,obstacleMeshes:frame.environment.length,
    movingColliders:frame.colliders.length,trials,successful:trials.filter(t=>t.passed).length,executable:false,physicsVerified:false,
    scope:'temporary-box-rig-with-static-host-meshes'};
  // Keep trusted trial data separate from editable JSON returned to the caller.
  remember?.(report,{stamp,target,node:frame.node,parent:frame.node.parent,proposedMass,trials:structuredClone(trials)});
  return report;
}

export function bindJointTrial(native,record,{id,partName='panel',trialIndex,fixedSiblingUuids}){
  if(!record||!Number.isSafeInteger(trialIndex)||!record.trials[trialIndex]?.passed)
    throw fail('JOINT_TRIAL_NOT_APPROVED');
  const {node,parent,target,stamp,proposedMass}=record;
  const current=capture(native,target);
  if(current.node!==node||node.parent!==parent||signature(current)!==stamp)throw fail('JOINT_SCENE_CHANGED');
  if(!(parent?.isGroup||(fixedSiblingUuids&&parent?.type==='Object3D'))||!node.name||parent.children.length<2||!node.matrixAutoUpdate||
     !/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(partName))throw fail('JOINT_FIXED_BASE_REQUIRED');
  // A single rigid assembly is required. Bind the stationary sibling meshes,
  // excluding the trialled link so its old pose never becomes a fixed obstacle.
  const all=native.analyzePhysics(parent).colliders;
  let colliders=[];
  if(fixedSiblingUuids!==undefined){
    // Multi-mesh furniture often has other hinged siblings. Require the host
    // to explicitly identify *all* siblings that will be frozen in this rig.
    const siblings=parent.children.filter(o=>o!==node);
    if(!Array.isArray(fixedSiblingUuids)||fixedSiblingUuids.length!==siblings.length||
       !siblings.every(o=>o.visible&&fixedSiblingUuids.includes(o.uuid)))throw fail('JOINT_FIXED_BASE_REQUIRED');
    colliders=islandBoxes(parent,[],node);
  }else{
    let index=0;
    for(const child of parent.children){
      if(child!==node&&(child.userData?.agentscapeDynamic||!child.isMesh||child.children.length))
        throw fail('JOINT_FIXED_BASE_REQUIRED');
      child.traverseVisible(o=>{
        if(o.isMesh){
          if(child!==node)colliders.push(all[index]);
          index++;
        }
      });
    }
    if(index!==all.length)throw fail('JOINT_FIXED_BASE_REQUIRED');
  }
  if(!colliders.length)throw fail('JOINT_FIXED_BASE_REQUIRED');
  const joint=structuredClone(record.trials[trialIndex].joint);
  // Recompute in the actual parent frame using parseNativeArticulation.
  delete joint.parentAnchor;
  return native.bindComponent({id,object:parent,physics:{body:'fixed',colliders},
    parts:{[partName]:{node:node.name,joint,physics:{body:'dynamic',mass:proposedMass,colliders:current.colliders}}}});
}
