// Keep the existing small-world generator. This inexpensive bounds check
// is only a routing hint: the worker performs the exact indexed bounds check.
const MAX_INPUT_ELEMENTS=9_000_000;
export function shouldUseStaticWorker(geometry,settings,minTiles){
  if(typeof globalThis.Worker!=='function'||minTiles===Infinity)return false;
  const span=settings.cs*settings.tileSize;
  if(!Number.isFinite(span)||span<=0)return false;
  let minX=Infinity,minZ=Infinity,maxX=-Infinity,maxZ=-Infinity,vertices=0,indices=0;
  for(const input of geometry){
    const p=input.positions;
    vertices+=p.length;indices+=input.indices.length;
    if(vertices>MAX_INPUT_ELEMENTS||indices>MAX_INPUT_ELEMENTS)return false;
    for(let i=0;i<p.length;i+=3){
      minX=Math.min(minX,p[i]);maxX=Math.max(maxX,p[i]);
      minZ=Math.min(minZ,p[i+2]);maxZ=Math.max(maxZ,p[i+2]);
    }
  }
  const nx=Math.max(1,Math.ceil(maxX/span)-Math.floor(minX/span)),nz=Math.max(1,Math.ceil(maxZ/span)-Math.floor(minZ/span));
  return Number.isSafeInteger(nx*nz)&&nx*nz>=minTiles&&nx*nz<=1024;
}

const error=code=>Object.assign(new Error(code),{code});
export class StaticTileWorkerClient {
  constructor({createWorker=()=>new Worker(new URL('./StaticTileWorker.js',import.meta.url),{type:'module'}),timeoutMs=30000}={}){
    this.createWorker=createWorker;this.timeoutMs=timeoutMs;
    this.worker=null;this.pending=null;this.sequence=0;
  }
  prepare(geometry,settings,minTiles,previous){
    if(this.pending)this.cancel();
    return new Promise((resolve,reject)=>{
      const id=++this.sequence,base=previous?.workerId??null;
      let worker;
      try{
        worker=this.worker??=this.createWorker();
        // Never transfer caller-owned or live Three.js backing buffers.
        let elements=0;
        const copy=geometry.map(input=>{
          elements+=input.positions.length+input.indices.length;
          if(elements>MAX_INPUT_ELEMENTS*2)throw error('NAVIGATION_WORKER_INPUT_LIMIT');
          return {positions:Float32Array.from(input.positions),indices:Uint32Array.from(input.indices)};
        });
        const started=performance.now();
        const finish=(failure,value,terminate=false)=>{
          if(this.pending?.id!==id)return;
          clearTimeout(this.pending.timer);this.pending=null;
          worker.onmessage=null;worker.onerror=null;worker.onmessageerror=null;
          if(terminate){worker.terminate();if(this.worker===worker)this.worker=null;}
          failure?reject(failure):resolve(value);
        };
        const timer=setTimeout(()=>finish(error('NAVIGATION_WORKER_TIMEOUT'),null,true),this.timeoutMs);
        this.pending={id,timer,cancel:()=>finish(error('NAVMESH_CHANGED_DURING_BUILD'),null,true)};
        worker.onerror=()=>finish(error('NAVIGATION_WORKER_FAILED'),null,true);
        worker.onmessageerror=()=>finish(error('NAVIGATION_WORKER_MESSAGE_FAILED'),null,true);
        worker.onmessage=({data})=>{
          if(data?.id!==id)return;
          try{
            if(data.error)throw new Error(data.error);
            if(data.fallback){finish(null,null);return;}
            const {plan,patches,planMs,rasterMs}=data;
            const count=plan?.nx*plan?.nz;
            if(!Number.isSafeInteger(count)||count<1||count>1024||!Array.isArray(patches)||!Array.isArray(plan.dirty)||
              patches.length!==plan.dirty.length||typeof plan.signature!=='string'||
              !Number.isFinite(planMs)||planMs<0||!Number.isFinite(rasterMs)||rasterMs<0)
              throw error('NAVIGATION_WORKER_RESULT_INVALID');
            const compatible=plan.compatible===true&&previous?.workerId===base&&base!=null&&previous.signature===plan.signature&&previous.layers.length===count;
            if(plan.compatible&&!compatible)throw error('NAVIGATION_WORKER_BASE_MISMATCH');
            const layers=compatible?previous.layers.slice():Array(count).fill(null);
            const dirty=new Set(plan.dirty);
            if(dirty.size!==patches.length)throw error('NAVIGATION_WORKER_RESULT_INVALID');
            for(const patch of patches){
              if(!Number.isInteger(patch.index)||patch.index<0||patch.index>=count||!dirty.delete(patch.index)||
                !Array.isArray(patch.layers)||patch.layers.length>32||patch.layers.some(bytes=>!(bytes instanceof Uint8Array)||!bytes.byteLength))
                throw error('NAVIGATION_WORKER_RESULT_INVALID');
              layers[patch.index]=patch.layers;
            }
            if(dirty.size||layers.some(layer=>!Array.isArray(layer)))throw error('NAVIGATION_WORKER_RESULT_INVALID');
            let compressedBytes=0;
            for(const layer of layers)for(const bytes of layer){compressedBytes+=bytes.byteLength;if(compressedBytes>64*1024*1024)throw error('NAVIGATION_LAYER_BUDGET');}
            finish(null,{plan:{...plan,compatible,layers,workerId:id},rasterMs,planMs,workerRoundTripMs:performance.now()-started,compressedBytes});
          }catch(e){finish(e,null,true);}
        };
        worker.postMessage({id,base,geometry:copy,settings,minTiles},copy.flatMap(input=>[input.positions.buffer,input.indices.buffer]));
      }catch(e){
        if(this.pending?.id===id){clearTimeout(this.pending.timer);this.pending=null;}
        worker?.terminate();if(this.worker===worker)this.worker=null;
        reject(e);
      }
    });
  }
  cancel(){this.pending?.cancel();}
  dispose(){this.cancel();this.worker?.terminate();this.worker=null;}
}
