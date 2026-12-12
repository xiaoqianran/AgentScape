import {mkdir,writeFile,readFile,rm,stat} from 'node:fs/promises';
import {publishGaussianDirectory} from './gaussian-publish-directory.mjs';
import path from 'node:path';
import {createServer} from 'node:http';
import {createHash,randomUUID} from 'node:crypto';
import {chromium} from 'playwright';
import {SpzReader} from '@sparkjsdev/spark';
import {build} from 'vite';
import {buildGaussianHierarchy} from './build-gaussian-hierarchy.mjs';
import {buildGaussianResearchFixture,defaultResearchViews} from './gaussian-research-fixtures.mjs';
import {compareResearchCandidates} from './gaussian-research-metrics.mjs';
import {makeGaussianOpticalProfile} from './gaussian-optical-profile.mjs';
import {parseGaussianHierarchy} from '../modules/rendering/GaussianHierarchyCut.js';

const fail=m=>{throw Error(m);},hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const arg=(name,fallback)=>process.argv.find(v=>v.startsWith('--'+name+'='))?.slice(name.length+3)??fallback;
const point=p=>Array.isArray(p)&&p.length===3&&p.every(Number.isFinite);
const modes=arg('modes','sample,moments,adaptive,pairwise,radiance,radiance-mid').split(',');
if(modes.length>6||new Set(modes).size!==modes.length||!modes.includes('moments')||!modes.every(m=>['sample','moments','adaptive','pairwise','radiance','radiance-mid'].includes(m)))fail('GS_RESEARCH_MODES');
const input=arg('input'),viewPath=arg('views');
if(Boolean(input)!==Boolean(viewPath))fail('GS_RESEARCH_INPUT_REQUIRES_VIEWS');
const dest=path.resolve(arg('output','.tmp/gs-research-'+Date.now()));
try{await stat(dest);fail('GS_RESEARCH_OUTPUT_EXISTS');}catch(e){if(e.code!=='ENOENT')throw e;}
const root=process.cwd(),work=path.join(root,'.tmp','gs-research-build-'+randomUUID()),temp=dest+'.tmp-'+randomUUID(),dist=path.join(work,'dist');
const assets=new Map();
let browser,server;
const flatten=n=>[{id:n.id,count:n.page.splatCount,bounds:n.bounds,error:n.geometricError,children:n.children.map(c=>c.id),...(!n.children.length?{leaf:n.page.sha256}:{})},...n.children.flatMap(flatten)];
try{
 await mkdir(work,{recursive:true});await mkdir(temp,{recursive:true});
 await writeFile(path.join(work,'index.html'),'<html><meta charset="UTF-8"><link rel="icon" href="data:,"><body><script type="module">import {evaluateGaussianResearch} from "/dev/experiments/world/gaussian-research-browser.mjs";window.evaluateGaussianResearch=evaluateGaussianResearch;</script>');
 await build({configFile:false,root,logLevel:'error',build:{outDir:dist,emptyOutDir:true,rollupOptions:{input:path.join(work,'index.html')}}});
 server=createServer(async(req,res)=>{try{
   const pathname=new URL(req.url,'http://localhost').pathname,asset=assets.get(pathname);
   if(asset){res.setHeader('Content-Length',asset.byteLength);res.setHeader('Cache-Control','no-store');res.end(asset);return;}
   const file=path.resolve(dist,'.'+decodeURIComponent(pathname));if(!file.startsWith(dist+path.sep))fail('BAD_PATH');
   const bytes=await readFile(file);res.setHeader('Content-Type',file.endsWith('.js')?'application/javascript':file.endsWith('.html')?'text/html':'application/octet-stream');res.end(bytes);
 }catch{res.statusCode=404;res.end('not found');}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const origin='http://127.0.0.1:'+server.address().port;
 browser=await chromium.launch({headless:true,channel:process.env.AGENTSCAPE_GPU_BROWSER||'chrome',args:['--enable-unsafe-webgpu','--enable-gpu','--use-angle=d3d11','--disable-software-rasterizer']});
 const cdp=await browser.newBrowserCDPSession(),gpu=await cdp.send('SystemInfo.getInfo');
 const fixtures=input?['asset']:arg('fixtures','sphere,layered').split(',');
 if(fixtures.length>2||!fixtures.every(f=>['sphere','layered','asset'].includes(f)))fail('GS_RESEARCH_FIXTURES');
 const summary=[];
 for(const fixture of fixtures){
   const width=Number(arg('width',640)),height=Number(arg('height',360));
   if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<64||height<64||width*height>1920*1080)fail('GS_RESEARCH_RESOLUTION');
   if(input&&(await stat(input)).size>256*1024*1024)fail('GS_RESEARCH_INPUT_SIZE');
   const bytes=input?new Uint8Array(await readFile(input)):await buildGaussianResearchFixture({layered:fixture==='layered',shDegree:3});
   const reader=new SpzReader({fileBytes:bytes});
   try{await reader.parseHeader();if(reader.numSplats>250000||modes.some(m=>m.startsWith('radiance'))&&reader.numSplats>32768)fail('GS_RESEARCH_SOURCE_LIMIT');}
   finally{await reader.reader.reader.cancel().catch(()=>{});}
   const views=input?JSON.parse(await readFile(viewPath,'utf8')):defaultResearchViews();
   if(!Array.isArray(views)||views.length<2||views.length>16||new Set(views.map(v=>v.id)).size!==views.length||
      !views.every(v=>typeof v.id==='string'&&/^[a-zA-Z0-9_-]{1,64}$/.test(v.id)&&['fit','holdout'].includes(v.split)&&point(v.position)&&point(v.target)&&Math.hypot(...v.position.map((x,i)=>x-v.target[i]))>1e-4&&(!v.up||point(v.up))&&
        Number.isFinite(v.fov??55)&&(v.fov??55)>1&&(v.fov??55)<170&&(v.near??.1)>0&&(v.far??1000)>(v.near??.1)&&Number.isFinite(v.far??1000))||
      !views.some(v=>v.split==='holdout')||!views.some(v=>v.split==='fit'))fail('GS_RESEARCH_VIEW_OPTIONS');
   const variants=[],built=new Map();
   for(const mode of modes){
     const start=performance.now(),result=await buildGaussianHierarchy(bytes,{aggregation:mode,cellSize:Number(arg('cell-size',4)),levels:Number(arg('levels',3)),stride:Number(arg('stride',4))});
     if(result.sourceCount>250000)fail('GS_RESEARCH_SOURCE_LIMIT');
     const topo=result.manifest.roots.flatMap(flatten),base='/pages/'+fixture+'/'+mode+'/';
     const variant={mode,manifest:result.manifest,url:origin+base+'manifest.json',leafHash:hash(JSON.stringify(topo.filter(n=>n.leaf).map(n=>[n.id,n.leaf]))),cutHash:hash(JSON.stringify(topo)),buildMs:performance.now()-start};
     variants.push(variant);built.set(mode,result);
     for(const [name,data] of result.files)assets.set(base+name,data);
     console.log('BUILT',fixture,mode,Math.round(variant.buildMs)+'ms',result.sourceCount);
   }
   const page=await browser.newPage(),errors=[];
   page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')console.log('GPU',m.text().slice(0,300));});
   let measured;
   try{
     await page.goto(origin+'/'+path.relative(root,work).split(path.sep).join('/')+'/index.html');await page.waitForFunction(()=>window.evaluateGaussianResearch);
     measured=await page.evaluate(options=>window.evaluateGaussianResearch(options),{variants,views,width,height});
     if(errors.length)fail('GS_RESEARCH_PAGE_ERROR '+errors.join(';'));
   }finally{await page.close();}
   const report={schema:'agentscape.gs-research.v1',requireBudgeted:true,fixture,sourceHash:hash(bytes),sourceCount:built.get('moments').sourceCount,camera:{width,height},views,gpu:gpu.gpu.devices,...measured};
   const selection=compareResearchCandidates(report,{maxMAE:Number(arg('max-mae',12)),minSSIM:Number(arg('min-ssim',.92))});
   await writeFile(path.join(temp,fixture+'.json'),JSON.stringify({...report,selection},null,2)+'\n');
   if(process.argv.includes('--emit-selected')){
     const selected=built.get(selection.selected),folder=path.join(temp,fixture+'-selected');await mkdir(folder);
     for(const [name,data] of selected.files)await writeFile(path.join(folder,name),data,{flag:'wx'});
     const manifest={...selected.manifest,opticalProfile:makeGaussianOpticalProfile(report,selection,selected.manifest)};
     parseGaussianHierarchy(manifest,'https://example.invalid/');
     const serialized=JSON.stringify(manifest)+'\n';if(Buffer.byteLength(serialized)>4*1024*1024)fail('GS_RESEARCH_PROFILE_SIZE');
     await writeFile(path.join(folder,'manifest.json'),serialized,{flag:'wx'});
   }
   summary.push({fixture,sourceCount:built.get('moments').sourceCount,selected:selection.selected,decisions:selection.decisions,policy:selection.policy,
     buildMs:Object.fromEntries(variants.map(v=>[v.mode,Math.round(v.buildMs)]))});
   assets.clear();console.log('RESEARCH_FIXTURE_RESULT',JSON.stringify(summary.at(-1)));
 }
 await writeFile(path.join(temp,'summary.json'),JSON.stringify(summary,null,2)+'\n');await browser.close();browser=null;
 await new Promise(r=>server.close(r));server=null;
 const publication=await publishGaussianDirectory(temp,dest);console.log('GS_PUBLICATION_MODE',publication);
 console.log('RESEARCH_COMPLETE',JSON.stringify({output:dest,summary}));
}finally{
 try{await browser?.close();}finally{if(server)await new Promise(r=>server.close(r));await rm(work,{recursive:true,force:true});await rm(temp,{recursive:true,force:true});}
}
