import {readFile,writeFile,stat} from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {SpzWriter} from '@sparkjsdev/spark';

const MiB=1024*1024,SH_C0=.28209479177387814,fail=code=>{throw Error(code);};
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
function inspectPly(bytes){
 const probe=Buffer.from(bytes.buffer,bytes.byteOffset,Math.min(bytes.byteLength,65536));
 const text=probe.toString('ascii'),end=/^end_header\r?\n/m.exec(text);
 if(!end)fail('GS_PLY_HEADER_LIMIT');
 const offset=end.index+end[0].length,lines=text.slice(0,end.index).split(/\r?\n/);
 if(lines.shift()!=='ply')fail('GS_PLY_MAGIC');
 const properties=[],seen=new Set();let count=null,little=null;
 for(const line of lines){
  const [tag,a,b,c,...extra]=line.trim().split(/\s+/);
  if(!tag||tag==='comment'||tag==='obj_info')continue;
  if(tag==='format'&&['binary_little_endian','binary_big_endian'].includes(a)&&b==='1.0'&&c==null&&little===null){little=a==='binary_little_endian';continue;}
  if(tag==='element'&&a==='vertex'&&count===null&&/^\d+$/.test(b)&&c==null){count=Number(b);continue;}
  if(tag==='property'&&count!==null&&['float','float32'].includes(a)&&/^[a-zA-Z0-9_]+$/.test(b||'')&&c==null&&!seen.has(b)){seen.add(b);properties.push(b);continue;}
  fail('GS_PLY_UNSUPPORTED_LAYOUT');
 }
 if(little===null||!Number.isSafeInteger(count)||count<1||count>4194304||properties.length>128)fail('GS_PLY_COUNT');
 const required=['x','y','z','f_dc_0','f_dc_1','f_dc_2','opacity','scale_0','scale_1','scale_2','rot_0','rot_1','rot_2','rot_3'];
 if(!required.every(k=>seen.has(k)))fail('GS_PLY_GAUSSIAN_PROPERTIES');
 const rest=properties.filter(p=>p.startsWith('f_rest_')).length,degree=[0,9,24,45].indexOf(rest);
 if(degree<0||!Array.from({length:rest},(_,i)=>'f_rest_'+i).every(k=>seen.has(k)))fail('GS_PLY_SH_UNSUPPORTED');
 const stride=properties.length*4;
 if(offset+count*stride!==bytes.byteLength)fail('GS_PLY_LENGTH_MISMATCH');
 const data=new DataView(bytes.buffer,bytes.byteOffset+offset,count*stride),map=new Map(properties.map((k,i)=>[k,i*4]));
 const get=(i,k)=>data.getFloat32(i*stride+map.get(k),little);
 return {count,degree,position:i=>[get(i,'x'),get(i,'y'),get(i,'z')],read(i){
  const center=[get(i,'x'),get(i,'y'),get(i,'z')],logs=[0,1,2].map(k=>get(i,'scale_'+k)),q=[1,2,3,0].map(k=>get(i,'rot_'+k)),logit=get(i,'opacity');
  const color=[0,1,2].map(k=>.5+SH_C0*get(i,'f_dc_'+k)),harmonics=[],coeff=rest/3;
  let start=0;for(const n of [3,5,7].slice(0,degree)){harmonics.push(Float32Array.from({length:n*3},(_,k)=>get(i,'f_rest_'+(start+Math.floor(k/3)+(k%3)*coeff))));start+=n;}
  if(!Number.isFinite(logit))fail('GS_PLY_NONFINITE');
  return {center,logs,q,color,alpha:logit>=0?1/(1+Math.exp(-logit)):Math.exp(logit)/(1+Math.exp(logit)),harmonics};
 }};
}
function inspectSplat(bytes){
 const count=bytes.byteLength/32;if(!Number.isSafeInteger(count)||count<1||count>4194304)fail('GS_SPLAT_LENGTH');
 const d=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
 const position=i=>[0,4,8].map(k=>d.getFloat32(i*32+k,true));
 return {count,degree:0,position,read(i){
  const at=i*32,scales=[12,16,20].map(k=>d.getFloat32(at+k,true));
  if(!scales.every(v=>Number.isFinite(v)&&v>0))fail('GS_SPLAT_SCALE');
  return {center:position(i),logs:scales.map(Math.log),color:[24,25,26].map(k=>d.getUint8(at+k)/255),alpha:d.getUint8(at+27)/255,
   q:[29,30,31,28].map(k=>(d.getUint8(at+k)-128)/128),harmonics:[]};
 }};
}
export async function convertGaussianAssetToSpz(bytes,{format,allowClipping=false,maxBytes=512*MiB}={}){
 if(!(bytes instanceof Uint8Array)||!Number.isSafeInteger(maxBytes)||maxBytes<1||maxBytes>512*MiB||bytes.byteLength>maxBytes)fail('GS_IMPORT_SIZE_LIMIT');
 const src=format==='ply'?inspectPly(bytes):format==='splat'?inspectSplat(bytes):fail('GS_IMPORT_FORMAT_UNSUPPORTED');
 let max=0;
 for(let i=0;i<src.count;i++){const p=src.position(i);if(!p.every(Number.isFinite))fail('GS_IMPORT_NONFINITE');max=Math.max(max,...p.map(Math.abs));}
 let fractionalBits=12;while(fractionalBits>0&&max*2**fractionalBits>8388606)fractionalBits--;
 if(max*2**fractionalBits>8388606)fail('GS_IMPORT_POSITION_RANGE');
 const writer=new SpzWriter({numSplats:src.count,shDegree:src.degree,fractionalBits}),clipping={scale:0,color:0,sh:0};
 const rgbLimit=SH_C0/.3,check=(v,a,b,key)=>{
  if(!Number.isFinite(v))fail('GS_IMPORT_NONFINITE');
  if(v<a||v>b){clipping[key]++;if(!allowClipping)fail('GS_IMPORT_CLIPPING_'+key);}
  return clamp(v,a,b);
 };
 for(let i=0;i<src.count;i++){
  const r=src.read(i),norm=Math.hypot(...r.q);
  if(!(norm>1e-8)||!Number.isFinite(norm)||!Number.isFinite(r.alpha)||r.alpha<0||r.alpha>1)fail('GS_IMPORT_INVALID_PRIMITIVE');
  writer.setCenter(i,...r.center);writer.setAlpha(i,r.alpha);
  writer.setRgb(i,...r.color.map(v=>check(v,.5-rgbLimit,.5+rgbLimit,'color')));
  writer.setScale(i,...r.logs.map(v=>Math.exp(check(v,-10,255/16-10,'scale'))));
  writer.setQuat(i,...r.q.map(v=>v/norm));
  if(src.degree){const sh=r.harmonics.map(b=>Float32Array.from(b,v=>check(v,-1,127/128,'sh')));writer.setSh(i,...sh);}
 }
 const encoded=await writer.finalize();if(writer.clippedCount)fail('GS_IMPORT_POSITION_CLIPPED');
 return {bytes:encoded,report:{format,sourceCount:src.count,shDegree:src.degree,fractionalBits,sourceBytes:bytes.byteLength,encodedBytes:encoded.byteLength,
  clipping,sourceHash:createHash('sha256').update(bytes).digest('hex'),sha256:createHash('sha256').update(encoded).digest('hex'),quantized:true}};
}
async function main(){
 const [input,output]=process.argv.slice(2);
 if(!input||!output)fail('Usage: node dev/convert-gaussian-asset.mjs input.ply|input.splat output.spz [--allow-clipping]');
 if((await stat(input)).size>512*MiB)fail('GS_IMPORT_SIZE_LIMIT');
 const result=await convertGaussianAssetToSpz(new Uint8Array(await readFile(input)),{format:path.extname(input).slice(1).toLowerCase(),allowClipping:process.argv.includes('--allow-clipping')});
 await writeFile(output,result.bytes,{flag:'wx'});console.log(JSON.stringify(result.report));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)await main();
