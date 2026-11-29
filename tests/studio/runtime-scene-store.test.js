import {expect,it} from 'vitest';
import {AuthoringWorldStore} from '../../apps/studio/persistence/AuthoringWorldStore.js';
import {RuntimeSceneStore} from '../../apps/studio/persistence/RuntimeSceneStore.js';

it('preserves both edits from tabs that opened the same version',async()=>{
  const records=new AuthoringWorldStore({indexedDBImpl:null});
  const legacy={setKey(){},has(){return false;}};
  const tab=()=>new RuntimeSceneStore({records,legacy}).setKey('world');
  const a=tab(), b=tab();
  await Promise.all([a.load(),b.load()]);
  await a.save({name:'house'});
  const copy=await b.save({name:'car'});
  expect(copy.status).toBe('conflict-copy-saved');
  await b.renameCopy(copy.id,'Garage',1);
  expect((await b.save({name:'car edited'})).status).toBe('saved');
  expect((await b.copies())[0].name).toBe('Garage');
  expect((await records.load('world')).document.name).toBe('house');
  expect((await records.load(copy.id)).document.name).toBe('car edited');
});
