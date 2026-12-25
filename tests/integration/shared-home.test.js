import {expect,it} from 'vitest';
import {createHeadlessWorld,getWorldScheduler} from '../../sdk/runtime/src/index.js';
import {runWorldTurn} from '../../sdk/runtime/src/world-scheduler.js';
import {createSharedHome} from '../../examples/interactive-home/shared-home.js';
import {createSharedHomeCase} from '../../dev/benchmarks/shared-home-case.js';
it('external scheduler reads and steps wait for the same host turn',async()=>{
  const world=createHeadlessWorld(),gate=Promise.withResolvers(),entered=Promise.withResolvers();
  try{
    await world.init();
    const pending=runWorldTurn(world,async()=>{entered.resolve();await gate.promise;});
    await entered.promise;
    const lane=getWorldScheduler(world),read=lane.observe(),tick=lane.step();
    await Promise.resolve();expect(world.simulation.tick).toBe(0);
    gate.resolve();await pending;expect((await read).tick).toBe(0);expect((await tick).tick).toBe(1);
  }finally{gate.resolve();world.dispose();}
});
it('trusted host binds each actor and principal exactly once',()=>{
  const world={agents:{isAgent:id=>['a','b'].includes(id)}},api={};
  const owners=[{actorId:'a',principal:{}},{actorId:'b',principal:{}}];
  const home=createSharedHome({world,api,owners});
  try{
    expect(()=>home.bind({})).toThrow('HOME_FORBIDDEN');
    expect(()=>createSharedHome({world,api,owners:[owners[0],{...owners[1],principal:owners[0].principal}]})).toThrow('HOME_SHARED_BAD_CONFIG');
    expect(()=>createSharedHome({world,api,owners:[owners[0],{...owners[1],actorId:'a'}]})).toThrow('HOME_SHARED_BAD_CONFIG');
  }finally{home.close();}
});
const find=(v,verb,label)=>v.actions.find(a=>a.verb===verb&&a.targetLabel===label);
const act=(p,v,a)=>p.act({action:{id:a.id},expectedRevision:v.revision});

it('two independent actors compete, then exchange the same object through real desk contact',async()=>{
  const f=await createSharedHomeCase();
  try{
    const [a,b]=f.agents,[av,bv]=await Promise.all([a.observe(),b.observe()]);
    expect(find(av,'navigate','West study entry')).toBeDefined();
    expect(find(av,'navigate','East study entry')).toBeUndefined();
    expect(find(bv,'navigate','East study entry')).toBeDefined();
    expect(find(bv,'navigate','West study entry')).toBeUndefined();
    const takeA=find(av,'pickup','Blue parcel'),takeB=find(bv,'pickup','Blue parcel');
    expect(takeA,JSON.stringify(av)).toBeTruthy();expect(takeB,JSON.stringify(bv)).toBeTruthy();
    expect(()=>a.observe({actorId:'B'})).toThrow('HOME_BAD_COMMAND');
    expect(()=>a.act({actorId:'B',action:{id:takeB.id},expectedRevision:av.revision})).toThrow('HOME_BAD_COMMAND');
    expect(await act(b,bv,takeA)).toMatchObject({status:'rejected'});
    const [winner,loser]=await Promise.all([act(a,av,takeA),act(b,bv,takeB)]);
    expect(winner).toMatchObject({status:'applied'});expect(loser).toMatchObject({status:'stale'});
    expect(await a.observe()).toMatchObject({holding:true});expect(await b.observe()).toMatchObject({holding:false});
    async function perform(port,verb,label){
      for(let pass=0;pass<4;pass++){
        const view=await port.observe(),action=find(view,verb,label);
        if(action){expect(await act(port,view,action)).toMatchObject({status:'applied'});return;}
        const nav=find(view,'navigate',pass%2?'Desk aisle':'Public room entry');
        expect(nav,JSON.stringify(view)).toBeTruthy();expect(await act(port,view,nav)).toMatchObject({status:'applied'});
      }
      throw Error('NOT_LOCATED '+verb+' '+label+': '+JSON.stringify(await port.observe()));
    }
    await perform(a,'place','Shared desk');
    expect(f.verify()).toMatchObject({passed:false,donorHeld:true,deskContact:true,recipientHolding:false});
    await perform(b,'pickup','Blue parcel');
    expect(f.verify()).toEqual({passed:true,donorHeld:true,deskContact:true,recipientHolding:true});
    expect(await a.observe()).toMatchObject({holding:false});expect(await b.observe()).toMatchObject({holding:true});
  }finally{f.close();}
},60000);
