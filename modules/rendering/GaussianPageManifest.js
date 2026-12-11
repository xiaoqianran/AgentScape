import {IncrementalSha256} from '../artifact/IncrementalSha256.js';
import {decodeGaussianSpz} from './GaussianSpzData.js';
const MiB=1024*1024;
const integer=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
const point=v=>Array.isArray(v)&&v.length===3&&v.every(x=>Number.isFinite(x)&&Math.abs(x)<=1e7);
const fail=code=>Object.assign(new Error(code),{code});
export const gaussianRowBytes=degree=>64+[0,8,24,40][degree];

export function parseGaussianPageManifest(manifest,baseUrl){
  if(manifest?.schema!=='agentscape.gaussian-pages'||manifest.schemaVersion!==1||
     !integer(manifest.shDegree,0,3)||!Array.isArray(manifest.cells)||!integer(manifest.cells.length,1,16384))
    throw fail('GAUSSIAN_PAGE_MANIFEST_INVALID');
  const ids=new Set(),pages=new Map(),rowBytes=gaussianRowBytes(manifest.shDegree);
  const cells=manifest.cells.map(cell=>{
    if(typeof cell?.id!=='string'||!cell.id||cell.id.length>96||ids.has(cell.id)||
      !point(cell.bounds?.min)||!point(cell.bounds?.max)||cell.bounds.min.some((x,i)=>x>cell.bounds.max[i]))
      throw fail('GAUSSIAN_PAGE_CELL_INVALID');
    ids.add(cell.id);
    const bounds={min:[...cell.bounds.min],max:[...cell.bounds.max]};
    const page=(source,level)=>{
      if(!integer(source?.splatCount,1,4194304)||!integer(source.encodedBytes,1,64*MiB)||
         !/^[a-f0-9]{64}$/.test(source.sha256||'')||typeof source.url!=='string')
        throw fail('GAUSSIAN_PAGE_SOURCE_INVALID');
      const url=new URL(source.url,baseUrl);
      if(!['https:','http:'].includes(url.protocol)||url.username||url.password)throw fail('GAUSSIAN_PAGE_URL_INVALID');
      const value={id:cell.id+':'+level,url:url.href,splatCount:source.splatCount,
        encodedBytes:source.encodedBytes,decodedBytes:source.splatCount*rowBytes,sha256:source.sha256,bounds,shDegree:manifest.shDegree};
      pages.set(value.id,value);return value;
    };
    const coarse=page(cell.coarse,'coarse'),fine=page(cell.fine,'fine');
    if(coarse.splatCount>fine.splatCount)throw fail('GAUSSIAN_PAGE_LOD_INVALID');
    return {id:cell.id,bounds,coarse,fine};
  });
  return {cells,pages,shDegree:manifest.shDegree,sourceCount:cells.reduce((sum,c)=>sum+c.fine.splatCount,0)};
}

export async function readGaussianHttpBytes(url,{signal,maxBytes,exactBytes=null,sha256=null,fetcher=fetch}){
  signal?.throwIfAborted();
  const response=await fetcher(url,{signal});
  if(!response.ok||!response.body){try{await response.body?.cancel();}catch{}throw fail('GAUSSIAN_PAGE_HTTP_FAILED');}
  const header=response.headers.get('content-length');
  if(header!==null&&Number(header)>maxBytes){await response.body.cancel();throw fail('GAUSSIAN_PAGE_ENCODED_LIMIT');}
  const reader=response.body.getReader(),hash=sha256?new IncrementalSha256():null;
  const fixed=exactBytes===null?null:new Uint8Array(exactBytes),chunks=[];
  let size=0;
  try{
    while(true){
      signal?.throwIfAborted();
      const {done,value}=await reader.read();if(done)break;
      if(size+value.byteLength>maxBytes)throw fail('GAUSSIAN_PAGE_ENCODED_LIMIT');
      if(fixed)fixed.set(value,size);else chunks.push(value);
      size+=value.byteLength;hash?.update(value);
    }
    if(exactBytes!==null&&size!==exactBytes)throw fail('GAUSSIAN_PAGE_LENGTH_MISMATCH');
    if(hash&&hash.digestHex()!==sha256)throw fail('GAUSSIAN_PAGE_INTEGRITY');
    signal?.throwIfAborted();
    if(fixed)return fixed;
    const output=new Uint8Array(size);let offset=0;
    for(const chunk of chunks){output.set(chunk,offset);offset+=chunk.byteLength;}
    return output;
  }finally{try{await reader.cancel();}catch{}reader.releaseLock();}
}

export async function downloadGaussianPage(page,signal,fetcher=fetch){
  const data=await readGaussianHttpBytes(page.url,{signal,maxBytes:page.encodedBytes,exactBytes:page.encodedBytes,sha256:page.sha256,fetcher});
  return {data,page};
}
export async function decodeGaussianPage({data,page},signal){
  const decoded=await decodeGaussianSpz(data,{signal,maxDecodedBytes:page.decodedBytes});
  if(decoded.splatCount!==page.splatCount||decoded.payloadBytes!==page.decodedBytes||
    Boolean(decoded.data.extra.sh1)!==(page.shDegree>=1)||Boolean(decoded.data.extra.sh2)!==(page.shDegree>=2)||
    Boolean(decoded.data.extra.sh3)!==(page.shDegree>=3))throw fail('GAUSSIAN_PAGE_DECODE_MISMATCH');
  const position=decoded.data.position,{min,max}=page.bounds;
  for(let i=0;i<position.length;i+=4)for(let a=0;a<3;a++){
    const tolerance=Math.max(1,Math.abs(min[a]),Math.abs(max[a]))*1e-6;
    if(!Number.isFinite(position[i+a])||position[i+a]<min[a]-tolerance||position[i+a]>max[a]+tolerance)
      throw fail('GAUSSIAN_PAGE_BOUNDS_MISMATCH');
  }
  return decoded.data;
}
