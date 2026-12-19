import {test, expect} from '@playwright/test';
import {readFile} from 'node:fs/promises';

test('two tabs recover a blocked schema upgrade and reject stale writes', async ({context}) => {
  const modules = new Map([
    ['/store.js', await readFile(new URL('../../apps/studio/persistence/AuthoringWorldStore.js',import.meta.url),'utf8')],
    ['/bootstrap/startupRead.js', await readFile(new URL('../../apps/studio/bootstrap/startupRead.js',import.meta.url),'utf8')]
  ]);
  await context.route('http://storage.test/**', route => {
    const source = modules.get(new URL(route.request().url()).pathname);
    return source
      ? route.fulfill({contentType:'application/javascript',body:source})
      : route.fulfill({contentType:'text/html',body:'<title>storage</title>'});
  });
  const first=await context.newPage(), second=await context.newPage();
  for(const page of [first,second]) {
    await page.goto('http://storage.test/');
    await page.evaluate(async()=>{
      const {AuthoringWorldStore}=await import('/store.js');
      window.store=new AuthoringWorldStore({databaseName:'upgrade-test'});
    });
  }
  await first.evaluate(()=>new Promise((resolve,reject)=>{
    const request=indexedDB.open('upgrade-test',1);
    request.onupgradeneeded=()=>request.result.createObjectStore('worlds',{keyPath:'id'});
    request.onsuccess=()=>{window.legacy=request.result;resolve();};
    request.onerror=()=>reject(request.error);
  }));
  expect(await second.evaluate(()=>store.open().catch(e=>e.code))).toBe('PROJECT_STORAGE_BLOCKED');
  await first.evaluate(()=>legacy.close());
  await second.evaluate(()=>store.save({id:'w',document:{value:1},expectedVersion:0}));
  const writes=await Promise.all([first,second].map((page,value)=>page.evaluate(value=>
    store.save({id:'w',document:{value},expectedVersion:1}).then(r=>r.version,e=>e.code),value)));
  expect(writes).toEqual(expect.arrayContaining([2,'PROJECT_STORAGE_CONFLICT']));
  expect(await first.evaluate(()=>store.remove('w',1).catch(error=>error.code))).toBe('PROJECT_STORAGE_CONFLICT');
  const before=await second.evaluate(()=>store.load('w'));
  await first.evaluate(()=>store.remove('w',2));
  expect(await second.evaluate(()=>store.load('w'))).toBeNull();
  const [deleted]=await second.evaluate(()=>store.list({deleted:true}));
  await second.evaluate(version=>store.restoreDeleted('w',version),deleted.version);
  expect((await first.evaluate(()=>store.load('w'))).document).toEqual(before.document);
  await first.evaluate(()=>new Promise((resolve,reject)=>{
    const request=indexedDB.open('upgrade-test',4);
    request.onsuccess=()=>{request.result.close();resolve();};
    request.onerror=()=>reject(request.error);
  }));
  expect(await second.evaluate(()=>store.dbPromise===null)).toBe(true);
});
