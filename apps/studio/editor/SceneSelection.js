import * as THREE from 'three';

// Compare projected object centres in CSS pixels, independent of render scale.
export function objectsInRect(editor,start,end) {
  const rect=editor.element.getBoundingClientRect();
  const camera=editor.camera;
  camera.updateMatrixWorld();
  const ids=[];
  const bounds=new THREE.Box3(),point=new THREE.Vector3();
  for(const [id,{object}] of editor.runtime.store.list()){
    if(!object.visible || bounds.setFromObject(object).isEmpty())continue;
    bounds.getCenter(point).project(camera);
    if(Math.abs(point.z)>1 || Math.abs(point.x)>1 || Math.abs(point.y)>1)continue;
    const x=rect.left+(1+point.x)*rect.width/2;
    const y=rect.top+(1-point.y)*rect.height/2;
    if(x>=Math.min(start.x,end.x) && x<=Math.max(start.x,end.x)
      && y>=Math.min(start.y,end.y) && y<=Math.max(start.y,end.y))ids.push(id);
  }
  return ids;
}

export function bindMarquee(editor) {
  const element=editor.element;
  let start=null;
  const cancel=()=>{
    if(!start)return;
    const {id,overlay}=start;
    start=null;
    overlay?.remove();
    if(element.hasPointerCapture?.(id))element.releasePointerCapture(id);
  };
  const down=event=>{
    if(start || event.button!==0 || !event.shiftKey || editor.interactionMode!=='edit'
      || editor.runtime.rendering.creativeView || editor.transform.dragging)return;
    event.stopImmediatePropagation();
    event.preventDefault();
    element.setPointerCapture(event.pointerId);
    start={id:event.pointerId,x:event.clientX,y:event.clientY,add:event.ctrlKey||event.metaKey};
  };
  const move=event=>{
    if(!start || event.pointerId!==start.id)return;
    event.stopImmediatePropagation();
    const dx=event.clientX-start.x,dy=event.clientY-start.y;
    if(!start.overlay){
      if(Math.hypot(dx,dy)<6)return;
      start.overlay=element.ownerDocument.createElement('div');
      start.overlay.className='scene-marquee';
      element.ownerDocument.body.append(start.overlay);
    }
    Object.assign(start.overlay.style,{left:Math.min(start.x,event.clientX)+'px',top:Math.min(start.y,event.clientY)+'px',
      width:Math.abs(dx)+'px',height:Math.abs(dy)+'px'});
  };
  const up=event=>{
    if(!start || event.pointerId!==start.id)return;
    event.stopImmediatePropagation();
    const origin=start;
    cancel();
    if(editor.interactionMode!=='edit'||editor.runtime.rendering.creativeView)return;
    if(!origin.overlay){editor.pick(event,true);return;}
    const ids=objectsInRect(editor,origin,{x:event.clientX,y:event.clientY});
    editor.selectMany(origin.add?[...editor.selectedIds,...ids]:ids);
  };
  const key=event=>{if(start && event.key==='Escape'){event.stopImmediatePropagation();cancel();}};
  const handlers={pointerdown:down,pointermove:move,pointerup:up,pointercancel:cancel,lostpointercapture:cancel};
  for(const [name,fn] of Object.entries(handlers))element.addEventListener(name,fn,true);
  element.ownerDocument?.addEventListener('keydown',key,true);
  return ()=>{
    cancel();
    for(const [name,fn] of Object.entries(handlers))element.removeEventListener(name,fn,true);
    element.ownerDocument?.removeEventListener('keydown',key,true);
  };
}

export function focusObjects(editor) {
  const {camera,controls,runtime}=editor;
  if(editor.interactionMode!=='edit'||runtime.rendering.creativeView)return;
  const box=new THREE.Box3();
  for(const id of editor.selectedIds)if(runtime.store.has(id))box.expandByObject(runtime.store.get(id).object);
  if(box.isEmpty())return;
  const {center,radius}=box.getBoundingSphere(new THREE.Sphere());
  const half=camera.getEffectiveFOV()*Math.PI/360;
  const angle=Math.min(half,Math.atan(Math.tan(half)*camera.aspect));
  const direction=camera.getWorldDirection(new THREE.Vector3());
  camera.position.copy(center).addScaledVector(direction,-Math.max(0.5,1.2*radius/Math.sin(angle)));
  controls.target.copy(center);
  controls.update();
}

export async function batchEdit(editor,action,axis){
  const {runtime,selectedIds:ids}=editor;
  if(editor.organization?.blocked(ids)||ids.length<2 || editor.interactionMode!=='edit' || runtime.rendering.creativeView)return;
  if(!['align','duplicate','delete'].includes(action) || (action==='align' && !['x','y','z'].includes(axis)))throw new Error('无效批量操作');
  const copies=[];
  const operation=async()=>{
    const anchor=action==='align'?runtime.store.get(ids.at(-1)).object.position[axis]:null;
    // Detach once before removing any rows to avoid rebuilding every remaining outline.
    if(action==='delete')editor.select(null);
    for(const id of ids){
      if(action==='align'){
        if(id===ids.at(-1))continue;
        const position=runtime.store.get(id).object.position.clone();
        position[axis]=anchor;
        runtime.commands.transform(id,{position:position.toArray()},{source:'editor'});
      }else if(action==='duplicate'){
        const result=await runtime.commands.duplicate(id);
        const copy=typeof result==='string'?result:result?.id;
        if(!copy)throw new Error('无法复制 '+id);
        copies.push(copy);
      }else if(await runtime.commands.remove(id)===false)throw new Error('无法删除 '+id);
    }
  };
  try {
    await runtime.mutate('editor:batch-'+action,operation,{source:'editor',ids,axis});
  }catch(error){
    if(editor.runtime && !editor.selection && action==='delete')editor.selectMany(ids);
    throw error;
  }
  if(!editor.runtime || editor.selectedIds!==ids)return;
  if(action==='align')editor.rebindSelection();
  if(action==='duplicate')editor.selectMany(copies);
}
