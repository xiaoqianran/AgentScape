import {expect,it,vi} from 'vitest';
import {randomBytes} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Client,StreamableHTTPClientTransport} from '@modelcontextprotocol/client';
import {startServer} from '../../apps/mcp-server/main.mjs';
import {createParallelDepot,A} from '../../examples/parallel-depot/world.js';
import {HeadlessWorldHost} from '../../apps/mcp-server/HeadlessWorldHost.js';

function reference(host,offset,limit){
  const {world}=host,full=host.scene.observe(),ids=full.objects.slice(offset,offset+limit).map(o=>o.id);
  return {environmentId:world.environment.id,tick:world.simulation.tick,objects:ids.map(id=>world.queries.getObjectInfo(id)),
    agent:world.observation.actor(host.actorId),relations:full.relations.filter(e=>ids.includes(e.subject)||ids.includes(e.object)).slice(0,100),
    total:full.objects.length,nextOffset:offset+limit<full.objects.length?offset+limit:null};
}

it.each(['a','b'])('keeps legacy object pages, live relations and restore order in layout %s',async layout=>{
  const host=await HeadlessWorldHost.create({layout,codeExecution:{mode:'disabled'}});
  try{
    const {world}=host;
    const check=()=>{for(const [offset,limit] of [[0,1],[1,2],[3,1],[0,50],[world.store.size-1,2],[world.store.size,25],[64,1]])
      expect(host.observe(offset,limit)).toStrictEqual(reference(host,offset,limit));};
    check();
    await world.spawn('cup',{id:'tide-gauge',position:[1,1,2]});
    await world.spawn('cup',{id:'inactive-gauge',position:[0,0,0],active:false});
    const saved=world.snapshot();
    world.remove('tide-gauge');await world.spawn('cup',{id:'tide-gauge',position:[-2,2,4]});
    world.simulation.step();
    check();
    expect(host.observe(5,1).objects[0].id).toBe('tide-gauge');
    await world.restore(saved);check();
    expect(host.observe(4,1).objects[0].id).toBe('tide-gauge');
    // Match the former full observation's refresh even if no IDs are in the page.
    world.sceneGraph.invalidate();
    expect(host.observe(64,1).objects).toEqual([]);expect(world.sceneGraph.dirty).toBe(false);
  }finally{host.close();}
  expect(()=>host.observe()).toThrow('HOST_CLOSED');
});

it('does not run unrelated readers or clone the whole store; full scene observations still do',async()=>{
  const root=await mkdtemp(join(tmpdir(),'headless-page-')),token=randomBytes(32).toString('hex');
  const app=await startServer({tokens:[{identity:'tester',token}],port:0,root,dataRoot:join(root,'assets'),codeExecution:{mode:'disabled'}});
  const client=new Client({name:'page-contract',version:'1'});
  try{
    await client.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:'+app.port+'/mcp'),{requestInit:{headers:{Authorization:'Bearer '+token}}}));
    const raw=(name,args={})=>client.callTool({name,arguments:args});
    const {worldSessionId}=JSON.parse((await raw('session_create')).content[0].text);
    const host=app.manager.get('tester',worldSessionId).host;
    let broken=false;
    const read=vi.fn(()=>{if(broken)throw Error('READOUT_UNAVAILABLE');return {temperature:19};});
    host.scene.registerEntity({id:'weather-station',read});host.scene.observe();read.mockClear();
    const storeList=vi.spyOn(host.world.store,'list'),head=host.world.store.entries().next().value[0];
    // A clean relation graph must not require a world-wide snapshot.
    broken=true;
    expect(host.observe(0,1).objects.map(o=>o.id)).toEqual([head]);
    expect(read).not.toHaveBeenCalled();
    expect(storeList).not.toHaveBeenCalled();
    const ok=await raw('world_observe',{worldSessionId,limit:1});
    expect(ok.isError).toBeFalsy();expect(JSON.parse(ok.content[0].text).objects).toHaveLength(1);
    expect(read).not.toHaveBeenCalled();
    expect((await raw('scene_observe',{worldSessionId})).isError).toBe(true);expect(read).toHaveBeenCalled();
    expect(()=>host.scene.observe()).toThrow('READOUT_UNAVAILABLE');
    host.world.quarantine('TEST_QUARANTINE');
    expect(()=>host.observe()).toThrow('PROJECT_RUNTIME_QUARANTINED');
  }finally{await client.close();await app.close();await rm(root,{recursive:true,force:true});}
});

it('retains the first 100 touching edges, including reverse endpoints, and detaches nested evidence',async()=>{
  const host=await HeadlessWorldHost.create({codeExecution:{mode:'disabled'}});
  try{
    const {sceneGraph:graph}=host.world,id=host.actorId;graph.update();
    for(let i=0;i<130;i++){
      graph.set('unrelated-'+i,'LINKED','off-page',{i});
      if(i%2)graph.set('marker-'+i,'LINKED',id,{nested:{i}});
      else graph.set(id,'LINKED','marker-'+i,{nested:{i}});
    }
    const expected=reference(host,0,1),page=host.observe(0,1);
    expect(page).toStrictEqual(expected);expect(page.relations).toHaveLength(100);
    const edge=page.relations.find(e=>e.meta.nested);edge.meta.nested.i=-20;
    expect(host.observe(0,1)).toStrictEqual(expected);
  }finally{host.close();}
});

it('preserves the managed-only page in an independent scene containing real native parcels and two actors',async()=>{
  const depot=await createParallelDepot();
  try{
    const host=new HeadlessWorldHost(depot.host.world,{session:{scene:depot.host.scene}});
    host.actorId=A;
    expect(host.world.entities.get('west-parcel').source).toBe('native');
    for(const [offset,limit] of [[0,1],[1,1],[0,50],[64,1]])
      expect(host.observe(offset,limit)).toStrictEqual(reference(host,offset,limit));
    expect(host.observe(0,50).objects.map(o=>o.id)).not.toContain('west-parcel');
  }finally{depot.close();}
});
