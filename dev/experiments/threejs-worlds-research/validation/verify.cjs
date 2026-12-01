const {chromium}=require('playwright');
const http=require('node:http'),fs=require('node:fs'),path=require('node:path');
const root=path.join(__dirname,'pages'),out='/tmp/world-results';
fs.mkdirSync(out,{recursive:true});
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.png':'image/png','.jpg':'image/jpeg','.glb':'model/gltf-binary','.wasm':'application/wasm','.webp':'image/webp','.svg':'image/svg+xml'};
const server=http.createServer((req,res)=>{try{let p=path.resolve(root,'.'+decodeURIComponent(new URL(req.url,'http://localhost').pathname));if(!p.startsWith(root+'/')){res.writeHead(403).end();return;}if(fs.statSync(p).isDirectory())p=path.join(p,'index.html');res.setHeader('Content-Type',mime[path.extname(p)]||'application/octet-stream');fs.createReadStream(p).pipe(res)}catch(e){res.writeHead(404).end()}});
(async()=>{
await new Promise(r=>server.listen(8080,'127.0.0.1',r));
const browser=await chromium.launch({headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const results=[];
for(const name of (process.env.WORLD_QA_SCENES||'astra-city,astra-forest,astra-sakura-town,sandbox-world,sketchbook').split(',')){
 const context=await browser.newContext({viewport:{width:1280,height:720},deviceScaleFactor:1});
 if(process.env.WORLD_QA_NETWORK==='none') await context.route('**/*',r=>r.request().url().startsWith('http://127.0.0.1:8080/')||r.request().url().startsWith('data:')||r.request().url().startsWith('blob:')?r.continue():r.abort());
 const page=await context.newPage(),errors=[],failed=[],bad=[];
 page.on('pageerror',e=>errors.push(String(e)));page.on('console',m=>{if(m.type()==='error')errors.push(m.text())});page.on('requestfailed',r=>failed.push({url:r.url(),error:r.failure()?.errorText}));page.on('response',r=>{if(r.status()>=400)bad.push({url:r.url(),status:r.status()})});
 const record={name};
 try{
 await page.goto('http://127.0.0.1:8080/'+name+'/',{waitUntil:'domcontentloaded',timeout:30000});
 await page.waitForTimeout(6000);
 record.title=await page.title();
 record.canvas=await page.locator('canvas').evaluateAll(a=>a.map(c=>({width:c.width,height:c.height,visible:c.getBoundingClientRect().width>0})));
 record.bodyText=(await page.locator('body').innerText()).slice(0,500);
 await page.screenshot({path:out+'/'+name+'.png',timeout:30000});
 record.screenshot=name+'.png';
 }catch(e){record.failure=String(e)}
 record.errors=errors;record.failed=failed;record.badResponses=bad;
 record.status=record.failure||!record.canvas?.some(c=>c.visible&&c.width>0)||errors.length||bad.length?'needs_review':'rendered_candidate';
 results.push(record);fs.writeFileSync(out+'/results.json',JSON.stringify(results,null,2));console.log(JSON.stringify(record));
 await context.close();
}
await browser.close();server.close();
})().catch(e=>{console.error(e);server.close();process.exitCode=1});
