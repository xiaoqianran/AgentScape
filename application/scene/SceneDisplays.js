// Local trusted presentation, not a world operation or arbitrary object handle.
import {createDisplay,browserSource,elementSource} from '../../sdk/extras/display.js';

const fail=code=>{throw Object.assign(new Error(code),{code});};
export function createSceneDisplays(world,assertOpen){
  const handles=new Map();
  function attach({id,width,height,capture}={}){
    assertOpen();
    const surfaces=world.environment?.displaySurfaces;
    if(typeof id!=='string'||!surfaces||!Object.hasOwn(surfaces,id)||!world.rendering||
      !Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<1||height<1||
      width>2048||height>2048||typeof capture!=='function')fail('SCENE_DISPLAY_UNAVAILABLE');
    if(handles.has(id))fail('SCENE_DISPLAY_ALREADY_ATTACHED');
    const mesh=surfaces[id];
    // Only authored environment surfaces, never actor/model-provided geometry.
    let root=mesh;while(root&&root!==world.environment.root)root=root.parent;
    if(!root)fail('SCENE_DISPLAY_UNAVAILABLE');
    const card=document.createElement('canvas');card.width=width;card.height=height;
    const ctx=card.getContext('2d');if(!ctx)fail('SCENE_DISPLAY_UNAVAILABLE');
    ctx.fillStyle='#293c36';ctx.fillRect(0,0,width,height);ctx.fillStyle='#e8eee6';
    ctx.font='22px system-ui';ctx.textAlign='center';ctx.fillText('工作室 · 暂无作品',width/2,height/2);
    const display=createDisplay(mesh),fallback=elementSource('canvas',card);
    let generation=0,closed=false,state='no-signal';
    const live=()=>{assertOpen();if(closed)fail('SCENE_DISPLAY_CLOSED');};
    const handle=Object.freeze({
      async clear(){
        live();const epoch=++generation;state='no-signal';
        try{await display.connect(fallback);}catch(e){if(epoch===generation)throw e;}
        return state;
      },
      async refresh(){
        live();const epoch=++generation;
        try{
          await display.connect(browserSource({width,height,capture:async signal=>{
            const frame=await capture(signal);signal.throwIfAborted();
            if(!(frame instanceof Blob)||frame.type!=='image/png'||frame.size>1048576)fail('SCENE_DISPLAY_BAD_FRAME');
            return frame;
          }}));
          if(epoch===generation)state='published';
        }catch(e){if(epoch===generation&&!closed)await handle.clear();}
        return state;
      },
      status(){live();return state;},
      dispose(){if(closed)return;closed=true;generation++;handles.delete(id);display.dispose();},
    });
    handles.set(id,handle);return handle;
  }
  return Object.freeze({attach,dispose(){for(const h of handles.values())h.dispose();}});
}
