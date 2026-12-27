// Local trusted presentation, not a world operation or arbitrary object handle.
import {createDisplayDevice,browserSource,elementSource} from '../../sdk/extras/display.js';

const fail=code=>{throw Object.assign(new Error(code),{code});};
function belongsTo(root,mesh){
  const seen=new Set();
  for(let object=mesh;object&&!seen.has(object);object=object.parent){if(object===root)return true;seen.add(object);}
  return false;
}
export function createSceneDisplays(world,assertOpen){
  const handles=new Map();
  const retire=handle=>{try{handle.dispose();}catch{console.warn('SCENE_DISPLAY_CLEANUP_FAILED');}};
  function releaseStale(){
    for(const {handle,current} of handles.values())if(!current())retire(handle);
  }
  const removeListener=world.events?.on?.('environment.replaced',releaseStale);
  function attach({id,width,height,capture}={}){
    assertOpen();releaseStale();
    const environment=world.environment,renderer=world.rendering,surfaces=environment?.displaySurfaces;
    if(typeof id!=='string'||!surfaces||!Object.hasOwn(surfaces,id)||!renderer||
      !Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<1||height<1||
      width>2048||height>2048||typeof capture!=='function')fail('SCENE_DISPLAY_UNAVAILABLE');
    if(handles.has(id))fail('SCENE_DISPLAY_ALREADY_ATTACHED');
    const mesh=surfaces[id];
    // Exact environment and mesh incarnation, never actor/model-provided geometry.
    const current=()=>world.environment===environment&&world.rendering===renderer&&
      environment.displaySurfaces?.[id]===mesh&&belongsTo(environment.root,mesh);
    if(!current())fail('SCENE_DISPLAY_UNAVAILABLE');
    const card=document.createElement('canvas');card.width=width;card.height=height;
    const ctx=card.getContext('2d');if(!ctx)fail('SCENE_DISPLAY_UNAVAILABLE');
    ctx.fillStyle='#293c36';ctx.fillRect(0,0,width,height);ctx.fillStyle='#e8eee6';
    ctx.font='22px system-ui';ctx.textAlign='center';ctx.fillText('工作室 · 暂无作品',width/2,height/2);
    const sources=new Map([
      ['fallback',elementSource('canvas',card)],
      ['publication',browserSource({width,height,capture:async signal=>{
        const frame=await capture(signal);signal.throwIfAborted();
        if(!(frame instanceof Blob)||frame.type!=='image/png'||frame.size>1048576)fail('SCENE_DISPLAY_BAD_FRAME');
        return frame;
      }})]
    ]);
    // The existing trusted capture binding checks the actual publication grant.
    // Device sources carry pixels only; the private workspace is never mounted.
    const device=createDisplayDevice(mesh,{sources,authorize:id=>sources.has(id),isCurrent:current,initial:{visible:true}});
    let generation=0,closed=false,state='no-signal';
    const live=()=>{assertOpen();if(closed)fail('SCENE_DISPLAY_CLOSED');if(!current()){handle.dispose();fail('SCENE_DISPLAY_STALE');}};
    const handle=Object.freeze({
      async clear(){
        live();const epoch=++generation;state='no-signal';
        // Revoke the old frame immediately, before loading the inert fallback.
        device.clear();
        try{await device.switchSource('fallback');}catch(e){if(epoch===generation&&!current())handle.dispose();else if(epoch===generation)throw e;}
        return state;
      },
      async refresh(){
        live();const epoch=++generation;
        try{
          const result=await device.switchSource('publication');
          if(epoch===generation&&result.textureReady&&result.sourceId==='publication')state='published';
        }catch(e){if(epoch===generation&&!closed){if(current())await handle.clear();else handle.dispose();}}
        return state;
      },
      status(){live();const actual=device.read();return actual.textureReady&&actual.sourceId==='publication'?'published':'no-signal';},
      dispose(){if(closed)return;closed=true;generation++;state='no-signal';if(handles.get(id)?.handle===handle)handles.delete(id);device.dispose();},
    });
    handles.set(id,{handle,current});return handle;
  }
  return Object.freeze({attach,dispose(){
    try{removeListener?.();}catch{console.warn('SCENE_DISPLAY_CLEANUP_FAILED');}
    for(const {handle} of handles.values())retire(handle);
  }});
}
