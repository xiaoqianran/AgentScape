import { it,expect,vi } from 'vitest';
import { Group,Scene } from 'three';
import { attach } from '../../sdk/typescript/src/core.js';
import {getEventListeners} from 'node:events';
it('contains rejected async listeners without stopping sibling listeners',async()=>{
 const w=attach(new Scene()), seen=vi.fn();
 w.subscribe(async()=>{throw Error('observer')});w.subscribe(seen);
 w.register(new Group());await new Promise(r=>setImmediate(r));expect(seen).toHaveBeenCalledOnce();w.dispose();await new Promise(r=>setImmediate(r));
});
it('does not report an old registration to later listeners after ID reuse',()=>{
 const w=attach(new Scene()),a=new Group(),b=new Group(), seen=[];let replaced=false;
 w.subscribe(e=>{if(e.type==='entity.registered'&&!replaced){replaced=true;w.unregister('x');w.register(b,{id:'x'});}});
 w.subscribe(e=>seen.push([e.type,w.getObject('x')]));
 w.register(a,{id:'x'});expect(seen).toEqual([['entity.unregistered',null],['entity.registered',b]]);w.dispose();
});
it('does not return superseded rows from discovery callbacks',()=>{
 const w=attach(new Scene()),a=new Group(),b=new Group();
 w.register(a,{id:'x',read:()=>{w.unregister('x');w.register(b,{id:'x'});return 'old';}});
 expect(w.list()).toEqual([]);expect(w.getObject('x')).toBe(b);w.dispose();
});
it('preserves independent subscription leases for duplicate callbacks',()=>{
 const w=attach(new Scene()), handler=vi.fn(), a=w.subscribe(handler),b=w.subscribe(handler);
 w.register(new Group());expect(handler).toHaveBeenCalledTimes(1);
 expect(a()).toBe(true);expect(a()).toBe(false);
 w.register(new Group());expect(handler).toHaveBeenCalledTimes(2);
 expect(b()).toBe(true);w.register(new Group());expect(handler).toHaveBeenCalledTimes(2);w.dispose();
});
it('does not accumulate completed invocations on a shared abort signal',async()=>{
 const w=attach(new Scene()),signals=[],cancel=vi.fn();let release;
 w.register(new Group(),{id:'x',actions:{go:(_,ctx)=>{signals.push(ctx.signal);ctx.signal.addEventListener('abort',cancel,{once:true});},pending:(_,ctx)=>{ctx.signal.addEventListener('abort',cancel,{once:true});return new Promise(r=>release=r);}}});
 for(let i=0;i<100;i++)await w.invoke('x','go');
 expect(new Set(signals).size).toBe(100);
 const pending=w.invoke('x','pending');w.unregister('x');release();await expect(pending).rejects.toThrow('STALE');
 expect(cancel).toHaveBeenCalledTimes(1);expect(signals.every(s=>!s.aborted)).toBe(true);w.dispose();
});
it('reports malformed parent cycles without hanging and preserves other objects',()=>{
 const scene=new Scene(),w=attach(scene),a=new Group(),b=new Group(),c=new Group();a.add(b);b.add(a);scene.add(c);
 w.register(a,{id:'cycle'});w.register(c,{id:'ok'});
 expect(w.inspect('cycle')).toMatchObject({attached:false,diagnostics:[{code:'SEMANTIC_PARENT_CYCLE'}]});
 expect(w.list({attachedOnly:true}).map(x=>x.id)).toEqual(['ok']);w.dispose();
});

it('does not invoke stale reader or availability handlers removed by an earlier discovery callback',()=>{
 const w=attach(new Scene()),first=new Group(),second=new Group(),read=vi.fn(),available=vi.fn(()=>true);
 w.register(first,{id:'first',read:()=>{w.unregister('second');w.unregister('first');return 1;},actions:{go:{available,execute:()=>{}}}});
 w.register(second,{id:'second',read});
 expect(w.list()).toEqual([]);expect(read).not.toHaveBeenCalled();expect(available).not.toHaveBeenCalled();w.dispose();
});

it('omits a described action removed by a later availability callback without rerunning callbacks',()=>{
 const w=attach(new Scene());w.register(new Group(),{id:'door'});
 const first=vi.fn(()=>true);
 const remove=w.registerAction('door','obsolete',{available:first,execute:()=>{}});
 const second=vi.fn(()=>{remove();return true;});
 w.registerAction('door','current',{available:second,execute:()=>{}});
 expect(w.inspect('door').actions).toEqual([{name:'current',description:'',available:true}]);
 expect(first).toHaveBeenCalledOnce();expect(second).toHaveBeenCalledOnce();w.dispose();
});

it('does not list an action replaced under the same name by a later entity reader',()=>{
 const w=attach(new Scene());w.register(new Group(),{id:'door'});
 const original=vi.fn(()=>true),replacement=vi.fn(()=>false);
 const remove=w.registerAction('door','open',{available:original,execute:()=>{}});
 w.register(new Group(),{id:'controller',read:()=>{
  remove();w.registerAction('door','open',{available:replacement,execute:()=>{}});return {};
 }});
 const rows=w.list();expect(rows.map(row=>row.id)).toEqual(['door','controller']);
 expect(rows[0].actions).toEqual([]);
 expect(original).toHaveBeenCalledOnce();expect(replacement).not.toHaveBeenCalled();
 expect(w.inspect('door').actions).toEqual([{name:'open',description:'',available:false}]);
 expect(replacement).toHaveBeenCalledOnce();w.dispose();
});
