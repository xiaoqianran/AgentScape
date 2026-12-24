import { it, expect, vi } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { startServer } from '../../apps/mcp-server/main.mjs';

it('rolls back a failing second pose and replays outcomes through authenticated HTTP',async()=>{
  const root=await mkdtemp(path.join(tmpdir(),'agentscape-pose-tx-'));
  const tokens=['alice','bob'].map(identity=>({identity,token:randomBytes(32).toString('hex')}));
  const app=await startServer({tokens,port:0,root});
  const clients=tokens.map(({identity})=>new Client({name:identity,version:'1'}));
  const call=async(client,name,args={})=>JSON.parse((await client.callTool({name,arguments:args})).content[0].text);
  try {
    await Promise.all(clients.map((client,i)=>client.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:'+app.port+'/mcp'),{
      requestInit:{headers:{Authorization:'Bearer '+tokens[i].token}}
    }))));
    const [alice,bob]=clients;
    const {worldSessionId}=await call(alice,'session_create');
    const scope={worldSessionId};
    const observed=()=>call(alice,'scene_observe',scope);
    const history=()=>call(alice,'scene_history',{...scope,operation:'status'});
    const before=await observed(), beforeHistory=await history();
    const world=app.manager.sessions.get(worldSessionId).host.world;
    const checkpoint=world.physics.captureState();
    const records=world.store.list();
    const bodies=new Map([...world.physics.entries].map(([id,entry])=>[id,entry.body]));
    const resources=new Map(records.map(([id,record])=>[id,{object:record.object,manifest:record.manifest}]));
    const transformed=vi.spyOn(world.commands,'transform');
    const nav=world.navigation;
    const navigationState=()=>({revision:nav.revision,dirty:nav.dirty,lastInvalidation:nav.lastInvalidation,
      buildVersion:nav.buildVersion,rebuildTimer:nav.rebuildTimer});
    const beforeNavigation=navigationState();
    expect(nav.isStaticRecord(world.store.get('table_01'))).toBe(true);
    const navInvalidation=vi.spyOn(nav,'invalidate');
    const events=[];
    world.events.on('object.transformed',event=>events.push({id:event.id,revision:world.revision,
      cup: world.store.get('cup_01').object.position.toArray(), table: world.store.get('table_01').object.position.toArray()}));
    const expectedRevision=before.revision;
    const pose=(id,x)=>({id,transform:{position:[x,2,7]}});
    const request={version:1,operation:'scene.transformTransaction',...scope,expectedRevision,requestId:randomUUID(),
      params:{transforms:[pose('table_01',3),pose('absent',5)]}};
    const execute=(args=request,client=alice)=>call(client,'world_operation_execute',args);
    expect(await execute(request,bob)).toMatchObject({ok:false,error:{code:'SESSION_NOT_FOUND'}});
    const {expectedRevision:_,...withoutRevision}=request;
    expect(await execute(withoutRevision)).toMatchObject({ok:false,error:{code:'REVISION_REQUIRED'}});
    expect(await execute({...request,params:{transforms:[pose('cup_01',3),{id:'table_01',transform:{position:[2,3,4],scale:2}}]}}))
      .toMatchObject({ok:false,error:{code:'INVALID_ARGUMENTS'}});
    const failed=await execute();
    expect(failed).toMatchObject({ok:false,error:{code:'OBJECT_NOT_FOUND'},revision:expectedRevision,mutation:'none',
      data:{appliedCount:0,value:{rolledBack:true,failedIndex:1}}});
    expect(transformed.mock.results).toHaveLength(1);
    expect(transformed.mock.results[0]).toMatchObject({type:'return',value:{id:'table_01',position:[3,2,7]}});
    expect(navigationState()).toEqual(beforeNavigation);
    expect(navInvalidation).not.toHaveBeenCalled();
    expect(world.physics.captureState()).toEqual(checkpoint);
    for (const [id,resource] of resources) {
      expect(world.store.get(id).object).toBe(resource.object);
      expect(world.store.get(id).manifest).toBe(resource.manifest);
    }
    for (const [id,body] of bodies) expect(world.physics.entries.get(id).body).toBe(body);
    expect(events).toEqual([]);
    expect(await observed()).toEqual(before);
    expect(await history()).toEqual(beforeHistory);
    const success={...request,requestId:randomUUID(),params:{transforms:[pose('cup_01',3),pose('table_01',5)]}};
    expect(await execute({...success,requestId:randomUUID(),expectedRevision:expectedRevision+1}))
      .toMatchObject({ok:false,error:{code:'REVISION_CONFLICT'}});
    const committed=await execute(success);
    expect(committed).toMatchObject({ok:true,revision:expectedRevision+1,mutation:'committed',data:{appliedCount:2}});
    expect(await execute(success)).toEqual(committed);
    expect(await execute()).toEqual(failed);
    expect(await execute({...success,params:request.params})).toMatchObject({ok:false,error:{code:'IDEMPOTENCY_CONFLICT'}});
    expect(transformed.mock.results).toHaveLength(3);
    expect(navInvalidation).toHaveBeenCalledTimes(1);
    expect(nav.revision).toBe(beforeNavigation.revision+1);
    expect(events).toEqual(['cup_01','table_01'].map(id=>({id,revision:expectedRevision+1,cup:[3,2,7],table:[5,2,7]})));
    expect(await observed()).toMatchObject({revision:expectedRevision+1});
    expect(await call(alice,'scene_history',{...scope,operation:'undo',requestId:randomUUID(),expectedRevision:expectedRevision+1}))
      .toMatchObject({status:'succeeded'});
    expect((await observed()).objects).toEqual(before.objects);
  } finally {
    await Promise.allSettled(clients.map(client=>client.close())); await app.close(); await rm(root,{recursive:true,force:true});
  }
},60000);
