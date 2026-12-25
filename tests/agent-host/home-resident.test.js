import {afterEach,beforeEach,expect,it} from 'vitest';
import {mkdtemp,readdir,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {bindHomeResident} from '../../apps/agent-host/HomeResident.mjs';

const defaults={roomId:'room-1',workspaceId:'desk-1',adapterId:'pi',modelId:'example/alpha'};
let directory,principal,group;
const bind=(actorId='resident-a',worldId='home',other=principal,signal=group.signal)=>
  bindHomeResident({directory,worldId,actorId,principal:other,signal});
beforeEach(async()=>{directory=await mkdtemp(join(tmpdir(),'resident-'));principal={};group=new AbortController();});
afterEach(()=>rm(directory,{recursive:true,force:true}));

it('pins identity and references; only an explicit selection changes opaque adapter/model IDs',async()=>{
  const home=bind();
  await expect(home.read(principal)).rejects.toMatchObject({code:'HOME_RESIDENT_MISSING'});
  const original=await home.open(principal,defaults);
  const next={adapterId:'dsh',modelId:'provider/beta:42'};
  const changed=await home.select(principal,next);
  expect(changed).toEqual({...original,...next});
  expect(changed.residentId).toBe(changed.actorId);
  const newBinding=bind();
  expect(await newBinding.open(principal,defaults)).toEqual(changed);
  await expect(newBinding.open(principal,{...defaults,roomId:'other'})).rejects.toMatchObject({code:'HOME_RESIDENT_BINDING_CHANGED'});
  await expect(newBinding.select(principal,{...next,apiKey:'not-stored'})).rejects.toMatchObject({code:'HOME_RESIDENT_BAD_SELECTION'});
  await expect(newBinding.select(principal,{...next,modelId:'http://example.test/?key=secret'})).rejects.toMatchObject({code:'HOME_RESIDENT_BAD_SELECTION'});
  expect(await newBinding.read(principal)).toEqual(changed);
});

it('names, known IDs, framework handoff, wrong worlds and revoked registrations are not authority',async()=>{
  const home=bind();
  await home.open(principal,defaults);
  const guest={};
  await expect(home.read(guest)).rejects.toMatchObject({code:'HOME_RESIDENT_FORBIDDEN'});
  await expect(home.select({actorId:'resident-a'},defaults)).rejects.toMatchObject({code:'HOME_RESIDENT_FORBIDDEN'});
  await expect(bind('guest','home',guest).read(guest)).rejects.toMatchObject({code:'HOME_RESIDENT_MISSING'});
  await expect(bind('resident-a','elsewhere').read(principal)).rejects.toMatchObject({code:'HOME_RESIDENT_MISSING'});
  group.abort();
  await expect(home.read(principal)).rejects.toMatchObject({code:'HOME_RESIDENT_FORBIDDEN'});
  await expect(home.open(principal,defaults)).rejects.toMatchObject({code:'HOME_RESIDENT_FORBIDDEN'});
  const renewed=bind('resident-a','home',guest,new AbortController().signal);
  await expect(renewed.read(principal)).rejects.toMatchObject({code:'HOME_RESIDENT_FORBIDDEN'});
  expect((await renewed.read(guest)).roomId).toBe('room-1');
});

it('refuses malformed, oversized, wrong-scope and over-specified snapshots without repairing over evidence',async()=>{
  const home=bind(), state=await home.open(principal,defaults);
  const [name]=await readdir(directory), path=join(directory,name);
  for (const bad of ['{', 'x'.repeat(2049), ...[
    {...state,version:2},{...state,worldId:'other'},{...state,residentId:'guest'},
    {...state,workspaceId:null},{...state,lease:'stale'},{...state,apiKey:'private'},
  ].map(s=>JSON.stringify(s))]){
    await writeFile(path,bad);
    await expect(home.open(principal,defaults)).rejects.toThrow();
    await expect(home.select(principal,{adapterId:'pi',modelId:'b'})).rejects.toThrow();
    expect(await readFile(path,'utf8')).toBe(bad);
  }
});

it('rejects overlapping mutations on the same single-writer binding',async()=>{
  const home=bind();
  const first=home.open(principal,defaults);
  await expect(home.open(principal,defaults)).rejects.toMatchObject({code:'HOME_RESIDENT_BUSY'});
  await first;
});
