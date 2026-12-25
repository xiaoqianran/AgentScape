// Independent trusted monitor fixture. Only repository modules are served, entirely via
// Playwright route fulfillment. Unlike the document's isolated context, this may run JS.
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
export async function openArtifactMonitor(browser,capture) {
  const context=await browser.newContext();
  try {
    const assets={
      '/display.js':new URL('../../sdk/extras/display.js',import.meta.url),
      '/three.js':new URL('three.module.js',pathToFileURL(require.resolve('three'))),
      '/three.core.js':new URL('three.core.js',pathToFileURL(require.resolve('three'))),
    };
    const page=await context.newPage();
    await page.exposeFunction('pullPixels',async()=>Array.from(new Uint8Array(await (await capture()).arrayBuffer())));
    await page.route('**/*',async route=>{
      const u=new URL(route.request().url());
      if(u.origin!=='https://monitor.test')return route.abort();
      if(u.pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><script type="importmap">{"imports":{"three":"/three.js"}}</script>'});
      if(!Object.hasOwn(assets,u.pathname))return route.abort();
      return route.fulfill({contentType:'application/javascript',body:await readFile(assets[u.pathname])});
    });
    await page.goto('https://monitor.test/');
    await page.evaluate(async()=>{
      const THREE=await import('three'),{createDisplay,browserSource}=await import('/display.js');
      const renderer=new THREE.WebGLRenderer({preserveDrawingBuffer:true});
      renderer.setSize(192,100);document.body.append(renderer.domElement);
      const scene=new THREE.Scene(),camera=new THREE.OrthographicCamera(-1,1,1,-1,.01,10);
      camera.position.z=1;
      const screen=new THREE.Mesh(new THREE.PlaneGeometry(2,2),new THREE.MeshBasicMaterial());
      scene.add(screen);const display=createDisplay(screen);
      await display.connect(browserSource({width:480,height:250,capture:async()=>new Blob([Uint8Array.from(await window.pullPixels())],{type:'image/png'})}));
      window.readMonitor=async()=>{
        await display.refresh();renderer.render(scene,camera);
        const gl=renderer.getContext(),pixel=new Uint8Array(4);
        gl.readPixels(180,8,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);return [...pixel];
      };
    });
    return {sample:()=>page.evaluate(()=>window.readMonitor()),close:()=>context.close()};
  }catch(error){await context.close();throw error;}
}
