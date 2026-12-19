import {test,expect} from '@playwright/test';
import {readFile} from 'node:fs/promises';

test('conflicting Runtime saves from two tabs retain both documents',async({context})=>{
  const modules=new Map();
  for(const name of ['RuntimeSceneStore','LocalSceneStore','AuthoringWorldStore']){
    modules.set('/'+name+'.js',await readFile(new URL('../../apps/studio/persistence/'+name+'.js',import.meta.url),'utf8'));
  }
  modules.set('/foundation/browserStorage.js',await readFile(new URL('../../foundation/browserStorage.js',import.meta.url),'utf8'));
  modules.set('/bootstrap/startupRead.js',await readFile(new URL('../../apps/studio/bootstrap/startupRead.js',import.meta.url),'utf8'));
  await context.route('http://storage.test/**',route=>{
    const source=modules.get(new URL(route.request().url()).pathname);
    return route.fulfill({contentType:source?'application/javascript':'text/html',body:source || '<title>Runtime storage</title>'});
  });
  const pages=await Promise.all([context.newPage(),context.newPage()]);
  for(const page of pages){
    await page.goto('http://storage.test/');
    await page.evaluate(async()=>{
      const {RuntimeSceneStore}=await import('/RuntimeSceneStore.js');
      window.store=new RuntimeSceneStore().setKey('world-a');
      await store.load();
    });
  }
  const results=await Promise.all(pages.map((page,i)=>page.evaluate(async i=>{
    return {...await store.save({i}),i};
  },i)));
  expect(results.filter(r=>r.status==='conflict-copy-saved')).toHaveLength(1);
  const fork=results.find(r=>r.status==='conflict-copy-saved');
  await pages[fork.i].evaluate(async id=>{
    await store.renameCopy(id,'Garage',1);
    store.setKey('another-world');
    await store.load();
    store.setKey('world-a');
    await store.load();
    await store.save({i:'reset'},{reset:true});
    store.selectCopy(id);
  },fork.id);
  expect(await pages[fork.i].evaluate(()=>store.load())).toEqual({i:fork.i});
  expect((await pages[fork.i].evaluate(()=>store.copies())).map(r=>r.name)).toContain('Garage');
  for(const {id,i} of results)
    expect(await pages[0].evaluate(async id=>(await store.records.load(id)).document,id)).toEqual({i});
});
