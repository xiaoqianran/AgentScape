// Optional content-addressed geometry transport, not a new mesh decoder.
const fail=code=>Object.assign(new Error(code),{code});
const HEX=/^[a-f0-9]{64}$/;
const positive=n=>Number.isSafeInteger(n)&&n>0;
export function validatePackedVisualRange(range,size,sha256){
  if(!range||range.version!==1||typeof range.sha256!=='string'||!HEX.test(range.sha256)||typeof sha256!=='string'||!HEX.test(sha256)||
     !positive(range.byteLength)||range.byteLength>2**40||!positive(size)||!Number.isSafeInteger(range.offset)||range.offset<0||
     size>range.byteLength-range.offset||typeof range.etag!=='string'||!/^"[!#-~]+"$/.test(range.etag)||range.etag.length>256)
    throw fail('VISUAL_PACK_INVALID');
  let url;try{if(typeof range.url!=='string')throw fail('VISUAL_PACK_INVALID');url=new URL(range.url);}catch{throw fail('VISUAL_PACK_INVALID');}
  if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.hash||url.search||
     !url.pathname.endsWith('/'+range.sha256+'.pack'))
    throw fail('VISUAL_PACK_INVALID');
}
const pending=[];
let scheduled=false;
const MAX_BATCH=8*1024*1024,MAX_PAGES=8;
function samePack(a,b){
  return a.range.url===b.range.url&&a.range.sha256===b.range.sha256&&
    a.range.etag===b.range.etag&&a.range.byteLength===b.range.byteLength;
}
async function fetchPages(pages){
  const controller=new AbortController();
  const onAbort=()=>{if(pages.every(p=>p.signal.aborted))controller.abort();};
  for(const p of pages)p.signal.addEventListener('abort',onAbort,{once:true});
  const {range}=pages[0],start=range.offset,last=pages.at(-1),end=last.range.offset+last.size-1,length=end-start+1;
  let response,reader;
  const buffers=[];
  try{
    onAbort();controller.signal.throwIfAborted();
    response=await fetch(range.url,{headers:{Range:'bytes='+start+'-'+end},signal:controller.signal,
      redirect:'error',credentials:'omit'});
    const encoding=response.headers.get('content-encoding'),declared=response.headers.get('content-length');
    if(response.status!==206||response.headers.get('content-range')!=='bytes '+start+'-'+end+'/'+range.byteLength||
       response.headers.get('etag')!==range.etag||(encoding&&encoding.toLowerCase()!=='identity')||
       (declared!==null&&declared!==String(length))||!response.body?.getReader)
      throw fail('VISUAL_PACK_RESPONSE_INVALID');
    reader=response.body.getReader();
    // Allocate individual pages, never an additional full span. Their byte
    // reservations already belong to the callers' existing download pipelines.
    for(const p of pages)buffers.push(new Uint8Array(p.size));
    let total=0,index=0,offset=0,count=0;
    for(;;){
      controller.signal.throwIfAborted();
      const {done,value}=await reader.read();
      if(done)break;
      if(!(value instanceof Uint8Array)||++count>65536||value.byteLength>length-total)throw fail('VISUAL_PACK_LENGTH_MISMATCH');
      let cursor=0;total+=value.byteLength;
      while(cursor<value.byteLength){
        const buffer=buffers[index],bytes=Math.min(buffer.length-offset,value.byteLength-cursor);
        buffer.set(value.subarray(cursor,cursor+bytes),offset);cursor+=bytes;offset+=bytes;
        if(offset===buffer.length){index++;offset=0;}
      }
    }
    if(total!==length)throw fail('VISUAL_PACK_LENGTH_MISMATCH');
    for(let i=0;i<pages.length;i++){
      const p=pages[i];
      if(p.signal.aborted)p.reject(p.signal.reason);else p.resolve(buffers[i]);
    }
  }catch(error){for(const p of pages)p.reject(error);}
  finally{
    for(const p of pages)p.signal.removeEventListener('abort',onAbort);
    try{void Promise.resolve(reader?reader.cancel():response?.body?.cancel()).catch(()=>{});}catch{}
    reader?.releaseLock();
  }
}
function flush(){
  scheduled=false;
  const waiting=pending.splice(0).filter(p=>{
    if(p.signal.aborted){p.reject(p.signal.reason);return false;}return true;
  });
  waiting.sort((a,b)=>a.range.url.localeCompare(b.range.url)||a.range.offset-b.range.offset);
  while(waiting.length){
    const first=waiting.shift(),pages=[first];let end=first.range.offset+first.size;
    for(let i=0;i<waiting.length&&pages.length<MAX_PAGES;){
      const next=waiting[i];
      if(samePack(first,next)&&next.range.offset===end&&end+next.size-first.range.offset<=MAX_BATCH){
        pages.push(next);waiting.splice(i,1);end+=next.size;
      }else i++;
    }
    void fetchPages(pages);
  }
}
// Only merge already-admitted reads from the current microtask. No speculative
// requests, uncharged gaps or lasting queue, and each subscriber keeps its own
// reservation until the shared underlying fetch has actually settled.
export function readPackedVisualRange(range,size,signal){
  return new Promise((resolve,reject)=>{
    const page={range,size,signal,resolve,reject};
    if(pending.length>=128){void fetchPages([page]);return;}
    pending.push(page);
    if(!scheduled){scheduled=true;queueMicrotask(flush);}
  });
}
