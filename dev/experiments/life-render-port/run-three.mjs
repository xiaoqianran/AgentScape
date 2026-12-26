import {createServer} from 'vite';
import {chromium} from '@playwright/test';
import {writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
const resultPath=resolve(process.argv[2]??'.tmp/life-render-port/three-result.json');
let server,browser;
try{
 server=await createServer({configFile:false,logLevel:'error',optimizeDeps:{noDiscovery:true,include:[]},server:{host:'127.0.0.1',port:0}});
 await server.listen();
 browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--use-angle=d3d11','--disable-frame-rate-limit','--disable-gpu-vsync']});
 const page=await browser.newPage({viewport:{width:1280,height:720},deviceScaleFactor:1});
 page.on('pageerror',e=>console.error(e.message));
 await page.goto('http://127.0.0.1:'+server.httpServer.address().port+'/dev/experiments/life-render-port/index.html?scale='+(process.argv[3]??'1')+'&batching='+(process.argv[4]??'individual'));
 await page.waitForFunction(()=>window.ready===true,{},{timeout:30000});
 const result=await page.evaluate(()=>window.benchmark());
 if(!/RTX 4060/i.test(result.gpu)||/SwiftShader/i.test(result.gpu))throw Error('Unexpected GPU '+result.gpu);
 const png=result.firstPng,closePng=result.closePng;delete result.firstPng;delete result.closePng;
 await writeFile(resultPath.replace(/\.json$/i,'.png'),Buffer.from(png.split(',')[1],'base64'));
 await writeFile(resultPath.replace(/\.json$/i,'-close.png'),Buffer.from(closePng.split(',')[1],'base64'));
 await writeFile(resultPath,JSON.stringify(result,null,2));
 console.log(JSON.stringify(result));
}finally{await browser?.close();await server?.close();}
