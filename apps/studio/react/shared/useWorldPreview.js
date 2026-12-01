import {useEffect,useState} from 'react';
import {worldPreviewStore} from '../../persistence/WorldPreviewStore.js';

/** @param {string|null} worldId @param {string|null} fallback */
export function useWorldPreview(worldId,fallback=null){
  const [value,setValue]=useState(/** @type {{id:string,url:string}|null} */(null));
  useEffect(()=>{
    setValue(null);
    if(!worldId)return;
    let disposed=false,sequence=0,url=null,version=null;
    const refresh=async()=>{
      const request=++sequence;
      try{
        const record=await worldPreviewStore.get(worldId);
        if(disposed||request!==sequence||!record?.blob)return;
        const key=record.version+':'+record.capturedAt;
        if(key===version)return;
        const next=URL.createObjectURL(record.blob);
        if(url)URL.revokeObjectURL(url);
        url=next;version=key;setValue({id:worldId,url:next});
      }catch{/* A preview cache failure must not break a world list. */}
    };
    const unsubscribe=worldPreviewStore.subscribe(id=>{if(id===worldId)void refresh();});
    window.addEventListener('focus',refresh);void refresh();
    return ()=>{
      disposed=true;unsubscribe();window.removeEventListener('focus',refresh);
      if(url)URL.revokeObjectURL(url);
    };
  },[worldId]);
  return value?.id===worldId?value.url:fallback;
}
