import { it, expect, vi } from 'vitest';
import { Scene, Group } from 'three';
import { attach } from '../../sdk/typescript/src/core.js';

it('binds teardown to the exact registration before reentrant public observers',()=>{
  const world=attach(new Scene()),object=new Group(),seen=[];
  let next;
  world.subscribe(event=>{
    if(event.type==='entity.unregistered'&&!next){
      expect(first.isCurrent()).toBe(false);
      expect(seen).toEqual(['retired']);
      next=world.register(object,{id:'same',onUnregister:()=>seen.push('new')});
    }
  });
  const first=world.register(object,{id:'same',onUnregister:()=>{seen.push('retired');throw Error('cleanup failed');}});
  expect(first.isCurrent()).toBe(true);
  expect(first()).toBe(true);expect(first()).toBe(false);
  expect(next.isCurrent()).toBe(true);expect(world.getObject('same')).toBe(object);
  expect(seen).toEqual(['retired']);
  world.dispose();expect(seen).toEqual(['retired','new']);expect(next.isCurrent()).toBe(false);
});

it('rejects stale action completion and never emits it for a replacement ID', async () => {
  const world=attach(new Scene()), old=new Group(), replacement=new Group(), events=[];
  let release, signal;
  const gate=new Promise(resolve=>{release=resolve;});
  world.register(old,{id:'x',actions:{go:async (_,context)=>{signal=context.signal;await gate;old.position.x++;return 'done';}}});
  world.subscribe(event=>events.push(event.type));
  const job=world.invoke('x','go');
  world.unregister('x');
  world.register(replacement,{id:'x'});
  release();
  await expect(job).rejects.toThrow('SEMANTIC_ACTION_STALE');
  expect(signal.aborted).toBe(true);
  expect(events).toEqual(['entity.unregistered','entity.registered']);
  expect(old.position.x).toBe(1); // host side effects cannot be rolled back
  expect(replacement.position.x).toBe(0);
  world.dispose();
});

it('rejects action replacement and disposal during availability or execution', async () => {
  const world=attach(new Scene()), object=new Group(), execute=vi.fn();
  world.register(object,{id:'x'});
  let off=world.registerAction('x','go',{available:()=>{off();world.registerAction('x','go',()=>{});return true;},execute});
  await expect(world.invoke('x','go')).rejects.toThrow('SEMANTIC_ACTION_STALE');
  expect(execute).not.toHaveBeenCalled();
  let release, signal;
  const gate=new Promise(resolve=>{release=resolve;});
  world.registerAction('x','pending',async (_,context)=>{signal=context.signal;await gate;return 7;});
  const job=world.invoke('x','pending');
  world.dispose();
  release();
  await expect(job).rejects.toThrow('SEMANTIC_ACTION_STALE');
  expect(signal.aborted).toBe(true);
});

it('isolates reader and availability errors without making failed actions callable', async () => {
  const world=attach(new Scene()), execute=vi.fn();
  world.register(new Group(),{id:'bad',read:()=>{throw Error('reader failed');},actions:{
    blocked:{available:()=>{throw Error('availability failed');},execute},
    works:()=>42
  }});
  world.register(new Group(),{id:'good',read:()=>({x:1})});
  const rows=world.list();
  expect(rows[0]).toMatchObject({id:'bad',state:null,diagnostics:[{code:'SEMANTIC_READ_FAILED',message:'reader failed'},{code:'SEMANTIC_AVAILABILITY_FAILED',action:'blocked',message:'availability failed'}],actions:[{name:'blocked',available:false},{name:'works',available:true}]});
  expect(rows[1]).toMatchObject({id:'good',state:{x:1}});
  await expect(world.invoke('bad','blocked')).rejects.toThrow('availability failed');
  expect(execute).not.toHaveBeenCalled();
  expect(await world.invoke('bad','works')).toBe(42);
  world.dispose();
});

it('rejects recognizable async installers before invocation and closes late scope use', async () => {
  const world=attach(new Scene()), setup=vi.fn(), item=new Group();
  expect(()=>world.use(async w=>{setup();await Promise.resolve();w.register(item);})).toThrow('must be synchronous');
  expect(()=>world.use({async install(){setup();}})).toThrow('must be synchronous');
  let late;
  expect(()=>world.use((_w,_,scope)=>{late=Promise.resolve().then(()=>scope.defer(()=>{}));return late;})).toThrow('must be synchronous');
  await expect(late).rejects.toThrow('during installation');
  expect(setup).not.toHaveBeenCalled();
  expect(world.list()).toEqual([]);
  world.dispose();
});

it('returns disposal diagnostics on request and emits them without throwing or skipping siblings', () => {
  const world=attach(new Scene()), seen=[], error=Error('cleanup failed');
  world.subscribe(event=>seen.push(event));
  const calls=[];
  world.use(()=>()=>calls.push('earlier'));
  world.use(()=>()=>{throw error;});
  const report=world.dispose({report:true});
  expect(report.errors).toEqual([error]);
  expect(calls).toEqual(['earlier']);
  expect(seen.at(-1)).toMatchObject({type:'disposed',errors:[error]});
  expect(world.dispose()).toBeUndefined();
});

it('does not emit success after external cancellation or a reentrant listener replaces the target', async () => {
  const world=attach(new Scene()), object=new Group(), controller=new AbortController(), events=[];
  let release, signal;
  const gate=new Promise(resolve=>{release=resolve;});
  world.register(object,{id:'x',actions:{go:async (_,ctx)=>{signal=ctx.signal;await gate;return 1;}}});
  world.subscribe(event=>events.push(event.type));
  const pending=world.invoke('x','go',{}, {signal:controller.signal});
  controller.abort(new Error('cancelled'));
  release();
  await expect(pending).rejects.toThrow('cancelled');
  expect(signal.aborted).toBe(true);
  expect(events).toEqual([]);
  world.subscribe(event=>{
    if(event.type==='action.invoked'){world.unregister('x');world.register(new Group(),{id:'x'});}
  });
  const lateListener=vi.fn();
  world.subscribe(lateListener);
  expect(await world.invoke('x','go')).toBe(1);
  expect(lateListener.mock.calls.map(([event])=>event.type)).toEqual(['entity.unregistered','entity.registered']);
  world.dispose();
});

it('reports invalid promise-valued snapshot callbacks without leaking rejections', async () => {
  const world=attach(new Scene());
  world.register(new Group(),{id:'bad',read:()=>Promise.reject(Error('read rejected')),actions:{
    bad:{available:()=>Promise.reject(Error('available rejected')),execute:()=>{}}
  }});
  expect(world.inspect('bad')).toMatchObject({state:null,diagnostics:[
    {code:'SEMANTIC_READ_FAILED',message:'Semantic reader must be synchronous'},
    {code:'SEMANTIC_AVAILABILITY_FAILED',message:'Action availability must be synchronous'}
  ],actions:[{name:'bad',available:false}]});
  await expect(world.invoke('bad','bad')).rejects.toThrow('Action availability must be synchronous');
  await new Promise(resolve=>setTimeout(resolve,0));
  world.dispose();
});
