// Browser-side Life integration. No role, model, file or shell handle crosses this boundary.
export const workshopDisplayId='creation_studio_display';
export async function mountLifeWorkshopDisplay({scene,capture=globalThis.lifeWorkshopFrame,onStatus=()=>{}}){
  if(typeof capture!=='function'||typeof onStatus!=='function')throw new TypeError('LIFE_WORKSHOP_DISPLAY_UNAVAILABLE');
  const handle=scene.attachDisplay({id:workshopDisplayId,width:480,height:250,capture:async signal=>{
    const bytes=await capture();signal.throwIfAborted();
    if(!Array.isArray(bytes)&&!(bytes instanceof Uint8Array))throw Error('LIFE_WORKSHOP_BAD_FRAME');
    if(bytes.length>1048576)throw Error('LIFE_WORKSHOP_BAD_FRAME');
    return new Blob([Uint8Array.from(bytes)],{type:'image/png'});
  }});
  let closed=false,generation=0;
  async function update(operation){
    const epoch=++generation;const state=await operation();
    if(!closed&&epoch===generation)onStatus(state);
    return state;
  }
  const refresh=()=>update(handle.refresh),clear=()=>update(handle.clear);
  const change=e=>{void (e.detail===true?refresh():clear()).catch(()=>{});};
  addEventListener('life-workshop-display',change);
  try{await refresh();}
  catch(e){removeEventListener('life-workshop-display',change);handle.dispose();throw e;}
  return Object.freeze({status:handle.status,refresh,dispose(){if(closed)return;closed=true;generation++;removeEventListener('life-workshop-display',change);handle.dispose();}});
}
