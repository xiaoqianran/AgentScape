import {mkdir,readFile,writeFile,rename,rm,stat} from 'node:fs/promises';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {SpzReader,SpzWriter} from '@sparkjsdev/spark';
const MiB=1024*1024;
const fail=code=>new Error(code);
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');

// Offline producer. Runtime never needs the original monolithic SPZ.
export async function buildGaussianPages(bytes,{cellSize=8,farStride=4,maxSplats=2000000,maxCells=16384,maxCellSplats=262144}={}){
  if(!Number.isFinite(cellSize)||cellSize<=0||!Number.isSafeInteger(farStride)||farStride<1||farStride>1024||
    !Number.isSafeInteger(maxSplats)||maxSplats<1||maxSplats>4194304||!Number.isSafeInteger(maxCells)||maxCells<1||maxCells>16384||
    !Number.isSafeInteger(maxCellSplats)||maxCellSplats<1||maxCellSplats>4194304||bytes.byteLength>256*MiB)
    throw fail('GAUSSIAN_PAGE_BUILD_OPTIONS');
  const reader=new SpzReader({fileBytes:bytes});
  await reader.parseHeader();
  const count=reader.numSplats,shDegree=reader.shDegree;
  if(!Number.isSafeInteger(count)||count<1||count>maxSplats||shDegree<0||shDegree>3||reader.flagLod)
    throw fail('GAUSSIAN_PAGE_BUILD_SOURCE_UNSUPPORTED');
  // First pass counts each occupied cell, recording the point's cell and
  // local row index. No complete decoded position/SH arrays are needed.
  const map=new Map(),cells=[],membership=new Uint32Array(count),row=new Uint32Array(count);
  await reader.parseSplats((i,x,y,z)=>{
    const grid=[x,y,z].map(v=>Math.floor(v/cellSize));
    if(!grid.every(Number.isSafeInteger))throw fail('GAUSSIAN_PAGE_BUILD_POSITION');
    const key=grid.join(',');
    let cell=map.get(key);
    if(!cell){
      if(cells.length>=maxCells)throw fail('GAUSSIAN_PAGE_BUILD_CELL_LIMIT');
      cell={id:'cell-'+String(cells.length).padStart(5,'0'),index:cells.length,
        bounds:{min:[x,y,z],max:[x,y,z]},count:0};cells.push(cell);map.set(key,cell);
    }
    membership[i]=cell.index;row[i]=cell.count++;
    if(cell.count>maxCellSplats)throw fail('GAUSSIAN_PAGE_BUILD_CELL_SIZE');
    [x,y,z].forEach((v,a)=>{cell.bounds.min[a]=Math.min(cell.bounds.min[a],v);cell.bounds.max[a]=Math.max(cell.bounds.max[a],v);});
  });
  for(const cell of cells){
    const options={shDegree,fractionalBits:reader.fractionalBits,flagAntiAlias:reader.flagAntiAlias};
    cell.fineWriter=new SpzWriter({...options,numSplats:cell.count});
    cell.coarseWriter=new SpzWriter({...options,numSplats:Math.ceil(cell.count/farStride)});
  }
  const writerFor=method=>(i,...values)=>{
    const cell=cells[membership[i]],j=row[i];
    cell.fineWriter[method](j,...values);
    if(j%farStride===0)cell.coarseWriter[method](j/farStride,...values);
  };
  const second=new SpzReader({fileBytes:bytes});await second.parseHeader();
  await second.parseSplats(writerFor('setCenter'),writerFor('setAlpha'),writerFor('setRgb'),writerFor('setScale'),writerFor('setQuat'),shDegree?writerFor('setSh'):undefined);
  const files=new Map(),manifest={schema:'agentscape.gaussian-pages',schemaVersion:1,shDegree,cells:[]};
  for(const cell of cells){
    // Re-encoding through Spark may quantize input; validate clipping and
    // add one source quantization unit to center bounds.
    const margin=2**(-reader.fractionalBits);
    const entry={id:cell.id,bounds:{min:cell.bounds.min.map(x=>x-margin),max:cell.bounds.max.map(x=>x+margin)}};
    for(const level of ['coarse','fine']){
      const writer=cell[level+'Writer'],data=await writer.finalize();
      if(writer.clippedCount)throw fail('GAUSSIAN_PAGE_BUILD_CLIPPED');
      const url=cell.id+'-'+level+'.spz';
      files.set(url,data);entry[level]={url,splatCount:writer.numSplats,encodedBytes:data.byteLength,sha256:sha(data)};
      cell[level+'Writer']=null;
    }
    manifest.cells.push(entry);
  }
  return {manifest,files,sourceCount:count};
}

async function main(){
  const [input,output,cellSize='8',farStride='4']=process.argv.slice(2);
  if(!input||!output)throw Error('Usage: node dev/build-gaussian-pages.mjs input.spz new-output-directory [cellSize] [farStride]');
  if((await stat(input)).size>256*MiB)throw fail('GAUSSIAN_PAGE_BUILD_INPUT_LIMIT');
  const dest=path.resolve(output);try{await stat(dest);throw fail('GAUSSIAN_PAGE_BUILD_DEST_EXISTS');}catch(error){if(error.code!=='ENOENT')throw error;}
  const temporary=dest+'.tmp-'+randomUUID();
  try{
    const result=await buildGaussianPages(await readFile(input),{cellSize:Number(cellSize),farStride:Number(farStride)});
    await mkdir(temporary,{recursive:false});
    for(const [name,data] of result.files)await writeFile(path.join(temporary,name),data,{flag:'wx'});
    const manifest=JSON.stringify(result.manifest)+'\n';
    if(Buffer.byteLength(manifest)>4*MiB)throw fail('GAUSSIAN_PAGE_BUILD_MANIFEST_LIMIT');
    await writeFile(path.join(temporary,'manifest.json'),manifest,{flag:'wx'});
    await rename(temporary,dest);
    console.log(JSON.stringify({output:dest,sourceCount:result.sourceCount,cells:result.manifest.cells.length,
      coarseCount:result.manifest.cells.reduce((n,c)=>n+c.coarse.splatCount,0),encodedBytes:[...result.files.values()].reduce((n,b)=>n+b.byteLength,0)}));
  }finally{await rm(temporary,{recursive:true,force:true});}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)await main();
