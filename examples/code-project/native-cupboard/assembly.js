// Author-reviewed setup for Tevy Painted Cabin Cupboard v2, measured in metres.
export const assembly={partName:'panel',node:'door_L',mass:1,scaleX:.985,offsetX:-.0025};

export function check(condition,code){
  if(!condition)throw Object.assign(new Error(code+' · cabinet / door_L'),{code});
}

export async function register(api,door){
  const native=api.native;
  const target=native.semantics.scan({query:assembly.node}).items.find(row=>row.objectUuid===door.uuid);
  check(target,'CUPBOARD_TARGET_CHANGED');
  const probe=()=>native.probeJoint({...target,proposedMass:assembly.mass});
  const raw=await probe();
  const leaf=door.getObjectByName('door_L_mesh');
  check(leaf?.isMesh,'CUPBOARD_TARGET_CHANGED');
  // Correct only this runtime copy. Keep the author pivot and original GLB.
  leaf.scale.x*=assembly.scaleX;
  leaf.position.x+=assembly.offsetX;
  const report=await probe();
  const trialIndex=report.trials.findIndex(t=>t.passed&&t.travel>0);
  check(trialIndex>=0,'CUPBOARD_OPENING_NOT_VERIFIED');
  const fixed=door.parent.children.filter(child=>child!==door);
  check(fixed.length===2&&fixed.some(o=>o.name==='door_R')&&fixed.some(o=>o.isMesh),'CUPBOARD_BASE_CHANGED');
  native.bindProbedJoint({id:'cabinet',partName:assembly.partName,trialIndex,report,
    fixedSiblingUuids:fixed.map(o=>o.uuid)});
  return {rawPassed:raw.successful,initialDepth:Math.max(...raw.trials.map(t=>t.baselineDepth)),
    directions:report.trials.map(t=>({angle:t.travel,passed:t.passed}))};
}
