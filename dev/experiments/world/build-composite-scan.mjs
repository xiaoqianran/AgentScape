import {readFile,writeFile,stat} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {SpzReader,SpzWriter} from '@sparkjsdev/spark';
const [a,b,output]=process.argv.slice(2);
if(!a||!b||!output)throw Error('Usage: node dev/experiments/world/build-composite-scan.mjs first.spz second.spz output.spz');
const sources=[];
for(const [file,x] of [[a,0],[b,512]]){
 if((await stat(file)).size>256*1024*1024)throw Error('SOURCE_TOO_LARGE');
 const bytes=new Uint8Array(await readFile(file)),r=new SpzReader({fileBytes:bytes});
 try{await r.parseHeader();if(r.flagLod||r.shDegree!==3||r.fractionalBits!==12)throw Error('COMPOSITE_FIXTURE_FORMAT');sources.push({bytes,x,count:r.numSplats,hash:createHash('sha256').update(bytes).digest('hex')});}finally{await r.reader.reader.cancel().catch(()=>{});}
}
const count=sources.reduce((n,s)=>n+s.count,0);if(count>4194304)throw Error('COMPOSITE_FIXTURE_LIMIT');
const writer=new SpzWriter({numSplats:count,shDegree:3,fractionalBits:12});let base=0;
for(const source of sources){
 const r=new SpzReader({fileBytes:source.bytes}),write=method=>(i,...v)=>writer[method](base+i,...v);
 try{await r.parseHeader();await r.parseSplats((i,x,y,z)=>writer.setCenter(base+i,x+source.x,y,z),write('setAlpha'),write('setRgb'),write('setScale'),write('setQuat'),write('setSh'));}finally{await r.reader.reader.cancel().catch(()=>{});}
 base+=source.count;
}
const bytes=await writer.finalize();if(writer.clippedCount)throw Error('COMPOSITE_FIXTURE_CLIPPED');
await writeFile(output,bytes,{flag:'wx'});
console.log(JSON.stringify({count,sha256:createHash('sha256').update(bytes).digest('hex'),sources:sources.map(({count,hash,x})=>({count,hash,x})),scope:'two real scans translated into one composite test scene, not a single capture'}));
