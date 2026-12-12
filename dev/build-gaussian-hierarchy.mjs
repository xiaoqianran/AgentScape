import {mkdir,readFile,writeFile,rm,stat} from 'node:fs/promises';
import {publishGaussianDirectory} from './gaussian-publish-directory.mjs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {SpzReader,SpzWriter} from '@sparkjsdev/spark';
import {parseGaussianHierarchy} from '../modules/rendering/GaussianHierarchyCut.js';
import {decodeGaussianSpz} from '../modules/rendering/GaussianSpzData.js';
import {writeMomentPage} from './gaussian-moment-aggregation.mjs';
const MiB=1024*1024;
const fail=code=>new Error(code);
const integer=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max;

// A sparse, globally aligned three-level octree forest. Leaves contain
// every source splat, internal levels are representative subsets.
// The AABB diagonal bounds center displacement to a retained center,
// not appearance, covariance, opacity or projected radiance error.
export async function buildGaussianHierarchy(bytes,{cellSize=4,levels=3,stride=4,maxSplats=2000000,maxNodes=16384,maxPageSplats=262144,aggregation='sample'}={}){
 if(!['sample','moments','adaptive','radiance','pairwise','radiance-mid'].includes(aggregation)||!Number.isFinite(cellSize)||cellSize<=0||!integer(levels,2,5)||!integer(stride,2,8)||
    !integer(maxSplats,1,4194304)||!integer(maxNodes,1,16384)||!integer(maxPageSplats,1,4194304)||bytes.byteLength>256*MiB)
    throw fail('GAUSSIAN_HIERARCHY_BUILD_OPTIONS');
 const reader=new SpzReader({fileBytes:bytes});
 await reader.parseHeader();
 const count=reader.numSplats,shDegree=reader.shDegree;
 if(!integer(count,1,maxSplats)||!integer(shDegree,0,3)||reader.flagLod)throw fail('GAUSSIAN_HIERARCHY_BUILD_SOURCE_UNSUPPORTED');
 if(aggregation!=='sample'&&count>250000)throw fail('GAUSSIAN_MOMENT_SOURCE_UNSUPPORTED');
 if(aggregation.startsWith('radiance')&&count>32768)throw fail('GAUSSIAN_RADIANCE_SOURCE_LIMIT');
 const groups=Array.from({length:levels},()=>new Map()),nodes=[],roots=[];
 const membership=Array.from({length:levels},()=>new Uint32Array(count)),rows=Array.from({length:levels},()=>new Uint32Array(count));
 const quantization=2**(-reader.fractionalBits);
 try{
  await reader.parseSplats((i,x,y,z)=>{
   let parent=null;
   for(let level=0;level<levels;level++){
    const size=cellSize*2**(levels-level-1),coords=[x,y,z].map(v=>Math.floor(v/size));
    if(!coords.every(Number.isSafeInteger))throw fail('GAUSSIAN_HIERARCHY_BUILD_POSITION');
    const key=coords.join(',');let node=groups[level].get(key);
    if(!node){
     if(nodes.length>=maxNodes)throw fail('GAUSSIAN_HIERARCHY_BUILD_NODE_LIMIT');
     node={id:'node-'+String(nodes.length).padStart(5,'0'),index:nodes.length,level,count:0,children:[],
       min:[x,y,z],max:[x,y,z],stride:stride**(levels-level-1)};
     groups[level].set(key,node);nodes.push(node);if(parent)parent.children.push(node);else roots.push(node);
    }
    membership[level][i]=node.index;rows[level][i]=node.count++;
    if(Math.ceil(node.count/node.stride)>maxPageSplats)throw fail('GAUSSIAN_HIERARCHY_BUILD_PAGE_SIZE');
    [x,y,z].forEach((v,a)=>{node.min[a]=Math.min(node.min[a],v);node.max[a]=Math.max(node.max[a],v);});
    parent=node;
   }
  });
 }finally{await reader.reader.reader.cancel().catch(()=>{});}
 const options={shDegree,fractionalBits:reader.fractionalBits,flagAntiAlias:reader.flagAntiAlias};
 // Keep aggregate writer memory bounded even at maximum allowed levels.
 const writerRows=nodes.reduce((n,node)=>n+Math.ceil(node.count/node.stride),0);
 if(writerRows*(64+[0,8,24,40][shDegree])>512*MiB)throw fail('GAUSSIAN_HIERARCHY_BUILD_MEMORY');
 for(const node of nodes)node.writer=new SpzWriter({...options,numSplats:Math.ceil(node.count/node.stride)});
 const write=method=>(i,...values)=>{for(let level=0;level<levels;level++){
   const node=nodes[membership[level][i]],row=rows[level][i];
   if((aggregation==='sample'||!node.children.length)&&row%node.stride===0)node.writer[method](row/node.stride,...values);
 }};
 // Capture original float SH coefficients during the existing leaf encoding
 // pass. Do not reconstruct from packed GPU buffers or rotate SH with the
 // covariance basis: these coefficients are in the source world basis.
 const harmonics=aggregation!=='sample'?([9,15,21].slice(0,shDegree).map(n=>new Float32Array(count*n))):[];
 const writeSh=write('setSh');
 const second=new SpzReader({fileBytes:bytes});
 try{await second.parseHeader();await second.parseSplats(write('setCenter'),write('setAlpha'),write('setRgb'),write('setScale'),write('setQuat'),shDegree?(i,...coefficients)=>{
   writeSh(i,...coefficients);
   for(let band=0;band<harmonics.length;band++){
     const stride=[9,15,21][band],values=coefficients[band];
     if(values?.length!==stride||!values.every(Number.isFinite))throw fail('GAUSSIAN_MOMENT_SH_INVALID');
     harmonics[band].set(values,i*stride);
   }
 }:undefined);}
 finally{await second.reader.reader.cancel().catch(()=>{});}
 if(aggregation!=='sample'){
  const {data}=await decodeGaussianSpz(bytes,{maxDecodedBytes:250000*104});
  data.harmonics=harmonics;
  for(const node of nodes)if(node.children.length)node.indices=new Uint32Array(node.count);
  for(let level=0;level<levels-1;level++)for(let i=0;i<count;i++)nodes[membership[level][i]].indices[rows[level][i]]=i;
  for(const node of nodes)if(node.children.length){writeMomentPage(node.writer,data,node.indices,node,aggregation==='radiance-mid'?(node.level===0?'moments':'radiance'):aggregation);node.indices=null;}
 }
 const files=new Map();
 async function serialize(node){
  const bytes=await node.writer.finalize();
  if(node.writer.clippedCount)throw fail('GAUSSIAN_HIERARCHY_BUILD_CLIPPED');
  const url=node.id+'.spz',bounds={min:node.min.map(v=>v-quantization),max:node.max.map(v=>v+quantization)};
  const result={id:node.id,bounds,geometricError:node.children.length?Math.hypot(...bounds.max.map((v,i)=>v-bounds.min[i])):0,
    page:{url,splatCount:node.writer.numSplats,encodedBytes:bytes.byteLength,sha256:createHash('sha256').update(bytes).digest('hex')},children:[]};
  files.set(url,bytes);node.writer=null;
  for(const child of node.children)result.children.push(await serialize(child));
  return result;
 }
 const manifest={schema:'agentscape.gaussian-pages',schemaVersion:2,shDegree,roots:[]};
 for(const root of roots)manifest.roots.push(await serialize(root));
 parseGaussianHierarchy(manifest,'https://example.invalid/');
 return {manifest,files,sourceCount:count};
}

async function main(){
 const [input,output,size='4',levels='3',stride='4',aggregation='sample']=process.argv.slice(2);
 if(!input||!output)throw Error('Usage: node dev/build-gaussian-hierarchy.mjs input.spz new-output-directory [cellSize] [levels] [stride] [sample|moments|adaptive|radiance|pairwise|radiance-mid]');
 if((await stat(input)).size>256*MiB)throw fail('GAUSSIAN_HIERARCHY_BUILD_INPUT_LIMIT');
 const dest=path.resolve(output);
 try{await stat(dest);throw fail('GAUSSIAN_HIERARCHY_BUILD_DEST_EXISTS');}catch(e){if(e.code!=='ENOENT')throw e;}
 const temp=dest+'.tmp-'+randomUUID();
 try{
  const result=await buildGaussianHierarchy(await readFile(input),{cellSize:Number(size),levels:Number(levels),stride:Number(stride),aggregation});
  const manifest=JSON.stringify(result.manifest)+'\n';
  if(Buffer.byteLength(manifest)>4*MiB)throw fail('GAUSSIAN_PAGE_BUILD_MANIFEST_LIMIT');
  await mkdir(temp);for(const [name,bytes] of result.files)await writeFile(path.join(temp,name),bytes,{flag:'wx'});
  await writeFile(path.join(temp,'manifest.json'),manifest,{flag:'wx'});const publication=await publishGaussianDirectory(temp,dest);console.log('GS_PUBLICATION_MODE',publication);
  console.log(JSON.stringify({sourceCount:result.sourceCount,roots:result.manifest.roots.length,pages:result.files.size,output:dest}));
 }finally{await rm(temp,{recursive:true,force:true});}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)await main();
