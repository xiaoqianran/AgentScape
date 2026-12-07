import {mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import path from 'node:path';
import {createServer} from 'node:http';
import {createHash} from 'node:crypto';
import {chromium} from 'playwright';
import {build} from 'vite';

// Distinct, deterministic indexed terrain pages, with embedded colors.
function pageGLB(region,j){
 const n=96,side=n+1,count=side*side,positions=new Float32Array(count*3),colors=new Float32Array(count*3),indices=new Uint16Array(n*n*6);
 const x0=region*100+(j-1)*8-3,z0=-3;
 let k=0;
 for(let z=0;z<side;z++)for(let x=0;x<side;x++){
  const i=(z*side+x)*3,h=.4*Math.sin(x*.10+region*.5)*Math.cos(z*.11+j*.4);
  positions[i]=x0+6*x/n;positions[i+1]=h;positions[i+2]=z0+6*z/n;
  colors[i]=.18+.4*x/n;colors[i+1]=.24+.5*z/n;colors[i+2]=.25+.03*region+.08*j;
 }
 for(let z=0;z<n;z++)for(let x=0;x<n;x++){const a=z*side+x,b=a+1,c=a+side,d=c+1;indices.set([a,c,b,b,c,d],k);k+=6;}
 const arrays=[positions,colors,indices],bufferViews=[];let offset=0;
 for(const a of arrays){bufferViews.push({buffer:0,byteOffset:offset,byteLength:a.byteLength});offset+=a.byteLength;}
 const json={asset:{version:'2.0'},scene:0,scenes:[{nodes:[0]}],nodes:[{mesh:0}],meshes:[{primitives:[{attributes:{POSITION:0,COLOR_0:1},indices:2}]}],
  buffers:[{byteLength:offset}],bufferViews,accessors:[
   {bufferView:0,componentType:5126,count,type:'VEC3',min:[x0,-.4,z0],max:[x0+6,.4,z0+6]},
   {bufferView:1,componentType:5126,count,type:'VEC3'},
   {bufferView:2,componentType:5123,count:indices.length,type:'SCALAR'}]};
 const text=Buffer.from(JSON.stringify(json)),jsonLength=Math.ceil(text.length/4)*4,binLength=Math.ceil(offset/4)*4;
 const out=Buffer.alloc(12+8+jsonLength+8+binLength);
 out.writeUInt32LE(0x46546c67,0);out.writeUInt32LE(2,4);out.writeUInt32LE(out.length,8);
 out.writeUInt32LE(jsonLength,12);out.writeUInt32LE(0x4e4f534a,16);out.fill(0x20,20,20+jsonLength);text.copy(out,20);
 const start=20+jsonLength;out.writeUInt32LE(binLength,start);out.writeUInt32LE(0x004e4942,start+4);
 for(let i=0;i<arrays.length;i++)Buffer.from(arrays[i].buffer).copy(out,start+8+bufferViews[i].byteOffset);
 return {bytes:out,bounds:{min:[x0,-.41,z0],max:[x0+6,.41,z0+6]}};
}
const pages=new Map(),tiles=[];
for(let region=0;region<8;region++)for(let j=0;j<3;j++){
 const id='page-'+region+'-'+j,{bytes,bounds}=pageGLB(region,j),url='/pages/'+id+'.glb';
 pages.set(url,bytes);tiles.push({id,bounds,source:{url,bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')}});
}
const root=process.cwd(),fixture=path.join(root,'.tmp','gpu-paging-'+process.pid),dist=path.join(fixture,'dist');
let server,browser,requests=0,aborted=0;
try{
 await mkdir(fixture,{recursive:true});
 await writeFile(path.join(fixture,'index.html'),'<!doctype html><meta charset="UTF-8"><link rel="icon" href="data:,"><body style="margin:0"><main style="width:1280px;height:720px"></main><script type="module" src="/dev/experiments/world/gpu-paging-browser.mjs"></script>');
 console.log('PAGING_BUILD_START');await build({configFile:false,root,logLevel:'error',build:{outDir:dist,emptyOutDir:true,rollupOptions:{input:path.join(fixture,'index.html')}}});console.log('PAGING_BUILD_DONE');
 server=createServer(async(req,res)=>{
  const url=new URL(req.url,'http://localhost').pathname;
  if(url==='/pages/index.json'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify(tiles));return;}
  if(pages.has(url)){requests++;const data=pages.get(url);res.writeHead(200,{'Content-Type':'model/gltf-binary','Content-Length':data.length});res.write(data.subarray(0,16));
   const timer=setTimeout(()=>res.end(data.subarray(16)),80);res.on('close',()=>{clearTimeout(timer);if(!res.writableFinished)aborted++;});return;}
  try{const file=path.resolve(dist,'.'+decodeURIComponent(url));if(!file.startsWith(dist+path.sep))throw Error('BAD_PATH');const data=await readFile(file);
   res.setHeader('Content-Type',file.endsWith('.js')?'application/javascript':file.endsWith('.html')?'text/html':file.endsWith('.wasm')?'application/wasm':'application/octet-stream');res.end(data);}
  catch{res.statusCode=404;res.end('not found');}
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 browser=await chromium.launch({executablePath:chromium.executablePath(),headless:true,timeout:15000,args:['--enable-unsafe-webgpu','--enable-gpu',...(process.platform==='win32'?['--use-angle=d3d11']:[]),'--disable-software-rasterizer','--disable-renderer-backgrounding','--disable-background-timer-throttling']});
 const page=await browser.newPage({viewport:{width:1280,height:720},deviceScaleFactor:1}),errors=[];
 page.on('pageerror',e=>{errors.push(e.message);console.log('PAGE_ERROR',e.message);});
 page.on('response',r=>{if(r.status()>=400)errors.push('HTTP '+r.status()+' '+r.url());});
 page.on('console',m=>{if(['warning','error'].includes(m.type()))console.log('GPU_CONSOLE',m.text().slice(0,1000));});
 await page.exposeFunction('pagingSample',r=>console.log('PAGING_SAMPLE',JSON.stringify(r)));
 await page.goto('http://127.0.0.1:'+server.address().port+'/'+path.relative(root,fixture).split(path.sep).join('/')+'/index.html',{timeout:15000,waitUntil:'domcontentloaded'});
 await page.waitForFunction(()=>window.runPaging,{},{timeout:20000});
 const result=await page.evaluate(()=>window.runPaging());
 if(errors.length)throw Error('BROWSER_ERRORS '+errors.join('; '));
 console.log('PAGING_RESULT',JSON.stringify({...result,requests,aborted,encodedTotal:tiles.reduce((sum,t)=>sum+t.source.bytes,0),uniqueHashes:new Set(tiles.map(t=>t.source.sha256)).size}));console.log('PAGING_COMPLETE');
}finally{try{await browser?.close();}finally{if(server){server.closeAllConnections?.();await new Promise(resolve=>server.close(resolve));}await rm(fixture,{recursive:true,force:true});}}
