import {cp, mkdir, readFile, realpath, symlink, writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
import {build,preview,createServer} from 'vite';
import {chromium} from '@playwright/test';

const root=resolve('.tmp/fiber-host'),sdk=resolve('.tmp-sdk-fiber');
const link=resolve(root,'node_modules/agentscape3d-engine');
await mkdir(resolve(root,'src'),{recursive:true});
await cp('examples/native-fiber',root,{recursive:true});
await cp('sdk/engine/package.json',resolve(sdk,'package.json'));
try{await symlink(sdk,link,'junction');}catch(error){if(error.code!=='EEXIST')throw error;}
assert.equal(await realpath(link),await realpath(sdk));
// A test-only subscriber holds the old observer to check invalidation after unmount.
const main=resolve(root,'src/main.jsx');
await writeFile(main,(await readFile(main,'utf8'))+`
  import {attachNativeScene} from 'agentscape3d-engine';
  window.attachNative=attachNativeScene;
  window.discover=listNativeScenes;
  window.observe=createSceneObserver;
`);
process.chdir(root);
const development=process.argv.includes('--dev');
const listen={host:'127.0.0.1',port:4186,strictPort:true};
const config={root,logLevel:'error',server:listen,preview:listen};
if(!development)await build(config);
const server=development?await createServer(config):await preview(config);
let browser;
try{
  if(development)await server.listen();
  browser=await chromium.launch({args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  const page=await browser.newPage();
  const errors=[];
  page.on('pageerror',error=>{errors.push(error.message);console.error(error.message);});
  page.on('console',msg=>{if(msg.type()==='error')console.error(msg.text().slice(0,300));});
  await page.goto('http://127.0.0.1:4186/');
  await page.waitForFunction(()=>window.discover?.().length===2);
  async function scan(){
    await page.getByText('扫描场景').click();
    return JSON.parse(await page.locator('pre').textContent());
  }
  const first=await scan();
  const cup=rows=>rows.flatMap(row=>row.items).find(item=>item.label==='CoffeeCup');
  assert.equal(cup(first).name,'');
  assert.equal(cup(first).source,'source');
  assert.equal(cup(first).code.entry,'World.jsx');
  assert.equal(cup(first).code.line,5);
  assert.equal(cup(first).category,'cup');
  assert.ok(cup(first).relations.includes('possiblySupportedBy'));
  assert.equal(cup(first).position[0],0);
  const book=first.find(row=>row.items.some(item=>item.category==='book'));
  assert.ok(book);
  await page.evaluate(()=>{
    window.candidate=window.discover().find(c=>window.observe(c).semantics({query:'CoffeeCup'}).totalMatches===1);
    window.old=window.observe(window.candidate);
  });
  await page.getByText('移动杯子').click();
  await page.waitForFunction(()=>window.old.semantics({query:'CoffeeCup'}).items[0].worldPosition[0]===1);
  assert.equal(cup(await scan()).position[0],1);
  const physical=await page.evaluate(async()=>{
    const candidate=window.candidate;
    const {scene,renderer}=candidate,render=renderer.render,desk=scene.getObjectByName('Desk');
    const uuid=window.old.semantics({query:'CoffeeCup'}).items[0].objectUuid;
    const originalChildren=scene.children.slice(),originalCup=scene.getObjectByProperty('uuid',uuid);
    const session=await window.attachNative({...candidate,autoStart:false,staticMeshes:[desk]});
    let height,visible;
    try{
      await session.scene.addModel({id:'sample',asset:'builtin://cup',position:[0,1.9,0]});
      const sample=session.world.store.get('sample').object;
      visible=scene.getObjectByProperty('uuid',sample.uuid)===sample;
      for(let i=0;i<180;i++)session.scene.frame(i*1000/60);
      height=session.world.physics.getPosition('sample')[1];
    }finally{session.close();}
    return {height,visible,unchanged:scene.children.length===originalChildren.length&&
      originalChildren.every((child,i)=>scene.children[i]===child)&&renderer.render===render&&
      originalCup!=null&&scene.getObjectByProperty('uuid',uuid)===originalCup&&scene.getObjectByName('Desk')===desk};
  });
  assert.ok(physical.visible&&physical.unchanged&&Math.abs(physical.height-.8)<.01,JSON.stringify(physical));
  await page.getByText('切换画布').click();
  await page.waitForFunction(()=>window.discover().length===1);
  assert.equal((await scan())[0].id,book.id);
  assert.equal(await page.evaluate(()=>{try{window.old.semantics();}catch(error){return error.code;}}),'SCENE_CLOSED');
  await page.getByText('切换画布').click();
  await page.waitForFunction(()=>window.discover().length===2);
  assert.ok((await scan()).some(row=>!first.some(old=>old.id===row.id)));
  assert.deepEqual(errors,[]);
  console.log('Fiber OK',development?'development':'production','two roots, demand updates, support, detach, remount',physical);
}finally{
  await browser?.close();
  await server.close();
}
