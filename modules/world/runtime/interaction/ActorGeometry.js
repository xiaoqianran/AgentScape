// Use the same physical eye position for perception and interaction. Visual meshes may contain animated or oversized bounds.
export function actorEyeHeight(record,bounds){
  const scale=record.physicsScale??record.transform?.scale[0]??record.object?.scale?.x??1;
  const configured=record.manifest?.embodiment?.perception?.eyeHeight;
  if(Number.isFinite(configured)&&configured>=.5&&configured<=4)return configured*scale;
  const capsule=record.manifest?.physics?.colliders?.find(c=>c.shape==='capsule');
  if(capsule)return Math.max(.9,Math.min(3,(capsule.translation?.[1]||0)+capsule.halfHeight+capsule.radius*.8))*scale;
  return Math.max(.9*scale,Math.min(3*scale,(bounds?.size?.[1]||1.7*scale)*.82));
}
