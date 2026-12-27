import {makeEngine,prepareSeek} from './Performance.js';
let engine;
self.onmessage=({data})=>{
  try{
    if(data.kind==='init'){engine=makeEngine(data.module,data.parameters,data.rate);return;}
    const state=prepareSeek(engine,data.events,data.start,data.value);
    self.postMessage({id:data.id,state},[state.luneMemory]);
  }catch(err){self.postMessage({id:data.id,error:String(err)});}
};
