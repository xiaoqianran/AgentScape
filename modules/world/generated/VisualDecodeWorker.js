import {decodeVisualPacket,validateVisualPacket} from './VisualDecodePacket.js';

self.onmessage=async({data})=>{
  const {id,source,coordinateSystem,metersPerUnit,maxGeometryBytes}=data;
  try{
    const start=performance.now();
    const packet=await decodeVisualPacket(source,coordinateSystem,metersPerUnit,maxGeometryBytes);
    const transfer=validateVisualPacket(packet,maxGeometryBytes);
    self.postMessage({id,packet,decodeMs:performance.now()-start},transfer);
  }catch(error){
    self.postMessage({id,error:{code:error?.code||'VISUAL_DECODE_FAILED',message:String(error?.message||error)}});
  }
};
