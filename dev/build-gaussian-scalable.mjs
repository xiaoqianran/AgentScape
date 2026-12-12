import {mkdir,readFile,writeFile,rm,stat} from 'node:fs/promises';
import {publishGaussianDirectory} from './gaussian-publish-directory.mjs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {SpzReader,SpzWriter} from '@sparkjsdev/spark';
import {decodeGaussianSpz} from '../modules/rendering/GaussianSpzData.js';
import {parseGaussianHierarchy} from '../modules/rendering/GaussianHierarchyCut.js';
import {writeMomentPage} from './gaussian-moment-aggregation.mjs';

const MiB=1024*1024,fail=code=>{throw Error(code);};
const integer=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');

// Balanced spatial tree. Unlike the uniform-grid builder, sparse outliers
// do not generate thousands of nearly empty pages. Each leaf owns an
// exact disjoint source range. Parent levels merge decoded child pages;
// this is a progressive approximation, not direct fitting to all leaves.
export function buildBalancedGaussianTree(positions,{leafSize=8192,fanout=8}={}){
 const count=positions.length/3;
 if(!integer(count,1,4194304)||!integer(leafSize,1,262144)||!integer(fanout,2,8))fail('GS_BALANCED_OPTIONS');
 const order=Uint32Array.from({length:count},(_,i)=>i),leaves=[],nodes=[];
 function bounds(start,end){
  const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
  for(let j=start;j<end;j++)for(let a=0;a<3;a++){const x=positions[order[j]*3+a];if(!Number.isFinite(x)||Math.abs(x)>1e7)fail('GS_BALANCED_POSITION');min[a]=Math.min(min[a],x);max[a]=Math.max(max[a],x);}
  return {min,max};
 }
 function split(start,end,budget,out){
  if(budget===1){out.push([start,end]);return;}
  const b=bounds(start,end),spans=b.max.map((v,a)=>v-b.min[a]);
  const axis=spans.indexOf(Math.max(...spans));
  order.subarray(start,end).sort((a,b)=>positions[a*3+axis]-positions[b*3+axis]||a-b);
  const left=budget>>1,right=budget-left,mid=start+Math.max(left,Math.min(end-start-right,Math.round((end-start)*left/budget)));
  split(start,mid,left,out);split(mid,end,right,out);
 }
 function walk(start,end,depth){
  if(depth>8||nodes.length>=16384)fail('GS_BALANCED_TREE_LIMIT');
  const n={id:'node-'+String(nodes.length).padStart(5,'0'),depth,start,end,count:end-start,bounds:bounds(start,end),children:[]};nodes.push(n);
  if(n.count<=leafSize){n.leafIndex=leaves.length;leaves.push(n);return n;}
  const ranges=[];split(start,end,Math.min(fanout,Math.ceil(n.count/leafSize)),ranges);
  n.children=ranges.map(([a,b])=>walk(a,b,depth+1));return n;
 }
 const root=walk(0,count,0);
 return {root,nodes,leaves,order};
}

export async function buildScalableGaussianHierarchy(bytes,{output,leafSize=8192,fanout=8,stride=4,leafBatchRows=131072,maxMergeRows=262144,aggregation='moments',maxSplats=4194304,onProgress=()=>{}}={}){
 if(typeof output!=='string'||!output||!integer(leafSize,32,262144)||!integer(fanout,2,8)||!integer(stride,2,8)||
   !integer(leafBatchRows,leafSize,524288)||!integer(maxMergeRows,leafSize,524288)||!integer(maxSplats,1,4194304)||
   !['sample','moments','pairwise'].includes(aggregation)||bytes.byteLength>256*MiB)fail('GS_SCALABLE_OPTIONS');
 const dest=path.resolve(output),temp=dest+'.tmp-'+randomUUID();
 try{await stat(dest);fail('GS_SCALABLE_DEST_EXISTS');}catch(e){if(e.code!=='ENOENT')throw e;}
 const first=new SpzReader({fileBytes:bytes});let positions,count,shDegree,options,quantization;
 try{
  await first.parseHeader();count=first.numSplats;shDegree=first.shDegree;
  if(!integer(count,1,maxSplats)||!integer(shDegree,0,3)||first.flagLod)fail('GS_SCALABLE_SOURCE_UNSUPPORTED');
  options={shDegree,fractionalBits:first.fractionalBits,flagAntiAlias:first.flagAntiAlias};quantization=2**(-first.fractionalBits);
  positions=new Float32Array(count*3);
  await first.parseSplats((i,x,y,z)=>{positions[i*3]=x;positions[i*3+1]=y;positions[i*3+2]=z;});
 }finally{await first.reader.reader.cancel().catch(()=>{});}
 const {root,nodes,leaves,order}=buildBalancedGaussianTree(positions,{leafSize,fanout});
 const leafOf=new Uint32Array(count),rowOf=new Uint32Array(count);
 // Keep original source order within each leaf (including depth-sort ties).
 for(const leaf of leaves)for(let j=leaf.start;j<leaf.end;j++)leafOf[order[j]]=leaf.leafIndex;
 const counters=new Uint32Array(leaves.length);
 for(let i=0;i<count;i++)rowOf[i]=counters[leafOf[i]]++;
 const indexBytes=positions.byteLength+order.byteLength+leafOf.byteLength+rowOf.byteLength+counters.byteLength;
 positions=null;
 const maxDepth=Math.max(...nodes.map(n=>n.depth)),shSizes=[9,15,21].slice(0,shDegree);
 const decodedRow=64+[0,8,24,40][shDegree]+4*shSizes.reduce((s,n)=>s+n,0);
 let batches=0,peakBatchRows=0,peakMergeRows=0,totalEncodedBytes=0,leafRows=0;
 async function emit(n,writer){
  const encoded=await writer.finalize();
  if(writer.clippedCount||encoded.byteLength>64*MiB)fail('GS_SCALABLE_PAGE_ENCODE');
  const url=n.id+'.spz';await writeFile(path.join(temp,url),encoded,{flag:'wx'});
  const page={url,splatCount:writer.numSplats,encodedBytes:encoded.byteLength,sha256:sha(encoded)};
  totalEncodedBytes+=encoded.byteLength;n.page=page;return page;
 }
 try{
  await mkdir(temp,{recursive:true});
  for(let start=0;start<leaves.length;){
   let end=start,n=0;
   while(end<leaves.length&&n+leaves[end].count<=leafBatchRows){n+=leaves[end].count;end++;}
   if(end===start)fail('GS_SCALABLE_LEAF_BATCH');
   const writers=leaves.slice(start,end).map(leaf=>new SpzWriter({...options,numSplats:leaf.count}));
   const write=method=>(i,...values)=>{const id=leafOf[i];if(id>=start&&id<end)writers[id-start][method](rowOf[i],...values);};
   const reader=new SpzReader({fileBytes:bytes});
   try{await reader.parseHeader();await reader.parseSplats(write('setCenter'),write('setAlpha'),write('setRgb'),write('setScale'),write('setQuat'),shDegree?write('setSh'):undefined);}
   finally{await reader.reader.reader.cancel().catch(()=>{});}
   for(let j=start;j<end;j++){await emit(leaves[j],writers[j-start]);leafRows+=leaves[j].count;}
   batches++;peakBatchRows=Math.max(peakBatchRows,n);start=end;onProgress({stage:'leaves',done:leafRows,total:count,batches});
  }
  async function merge(node){
   if(!node.children.length)return;
   for(const child of node.children)await merge(child);
   const n=node.children.reduce((s,c)=>s+c.page.splatCount,0);
   if(n>maxMergeRows)fail('GS_SCALABLE_MERGE_LIMIT');
   peakMergeRows=Math.max(peakMergeRows,n);
   const data={position:new Float32Array(n*4),color:new Float32Array(n*4),covariance:new Float32Array(n*8),harmonics:shSizes.map(s=>new Float32Array(n*s))};
   let cursor=0;
   for(const child of node.children){
    const bytes=await readFile(path.join(temp,child.page.url));
    if(sha(bytes)!==child.page.sha256)fail('GS_SCALABLE_PAGE_HASH');
    const result=await decodeGaussianSpz(bytes,{includeRawHarmonics:true,maxDecodedBytes:child.page.splatCount*decodedRow});
    if(result.splatCount!==child.page.splatCount)fail('GS_SCALABLE_PAGE_COUNT');
    for(const [key,s] of [['position',4],['color',4],['covariance',8]])data[key].set(result.data[key],cursor*s);
    for(let b=0;b<shSizes.length;b++)data.harmonics[b].set(result.data.harmonics[b],cursor*shSizes[b]);
    cursor+=result.splatCount;
   }
   const outputCount=Math.ceil(n/stride),writer=new SpzWriter({...options,numSplats:outputCount});
   // Use existing SH-aware moment and pairwise paths. The sample mode
   // deliberately keeps singleton moments of deterministic child rows.
   if(aggregation==='sample'){
    const indices=Uint32Array.from({length:outputCount},(_,i)=>i*stride);
    writeMomentPage(writer,data,indices,{...node.bounds,stride:1},'moments');
   }else writeMomentPage(writer,data,Uint32Array.from({length:n},(_,i)=>i),{...node.bounds,stride},aggregation);
   await emit(node,writer);onProgress({stage:'merge',id:node.id,depth:node.depth,input:n,output:outputCount});
  }
  await merge(root);
  function serialize(n){
   // Each re-encoding can move centers by one position quantization unit.
   const pad=quantization*(maxDepth-n.depth+2),bounds={min:n.bounds.min.map(v=>v-pad),max:n.bounds.max.map(v=>v+pad)};
   return {id:n.id,bounds,geometricError:n.children.length?Math.hypot(...bounds.max.map((v,i)=>v-bounds.min[i])):0,page:n.page,children:n.children.map(serialize)};
  }
  const manifest={schema:'agentscape.gaussian-pages',schemaVersion:2,shDegree,roots:[serialize(root)]};
  const validated=parseGaussianHierarchy(manifest,'https://example.invalid/');
  if(validated.sourceCount!==count||leafRows!==count)fail('GS_SCALABLE_SOURCE_COUNT');
  const serialized=JSON.stringify(manifest)+'\n';if(Buffer.byteLength(serialized)>4*MiB)fail('GS_SCALABLE_MANIFEST_LIMIT');
  const report={sourceCount:count,sourceHash:sha(bytes),shDegree,aggregation,leafSize,fanout,stride,nodes:nodes.length,leaves:leaves.length,maxDepth,batches,indexBytes,peakBatchRows,peakMergeRows,totalEncodedBytes,rootSplats:root.page.splatCount,
   nominalLeafWriterBytes:peakBatchRows*(20+shSizes.reduce((s,n)=>s+n,0)),nominalMergeDecodedBytes:peakMergeRows*decodedRow,scope:'balanced-progressive-child-page-merge'};
  await writeFile(path.join(temp,'manifest.json'),serialized,{flag:'wx'});
  await writeFile(path.join(temp,'build-report.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'});
  const publication=await publishGaussianDirectory(temp,dest);console.log('GS_PUBLICATION_MODE',publication);return report;
 }finally{await rm(temp,{recursive:true,force:true});}
}
async function main(){
 const [input,output,leafSize='8192',stride='4',aggregation='moments']=process.argv.slice(2);
 if(!input||!output)fail('Usage: node dev/build-gaussian-scalable.mjs input.spz new-directory [leafSize] [stride] [sample|moments|pairwise]');
 if((await stat(input)).size>256*MiB)fail('GS_SCALABLE_SOURCE_LIMIT');
 const start=performance.now(),report=await buildScalableGaussianHierarchy(new Uint8Array(await readFile(input)),{output,leafSize:Number(leafSize),stride:Number(stride),aggregation,
  onProgress:p=>{if(p.stage==='leaves'||p.depth===0)console.log('GS_BUILD_PROGRESS',JSON.stringify(p));}});
 console.log('GS_SCALABLE_RESULT',JSON.stringify({...report,elapsedMs:performance.now()-start,output:path.resolve(output),memory:process.memoryUsage()}));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)await main();
