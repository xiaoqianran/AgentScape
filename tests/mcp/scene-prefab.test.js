import {it,expect} from 'vitest';
import {randomBytes,randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {Client,StreamableHTTPClientTransport} from '@modelcontextprotocol/client';
import {startServer} from '../../apps/mcp-server/main.mjs';

it('captures and instantiates a portable observation station through authenticated HTTP MCP with idempotency and history',async()=>{
  const root=await mkdtemp(path.join(tmpdir(),'agentscape-prefab-'));
  const tokens=['alice','bob'].map(identity=>({identity,token:randomBytes(32).toString('hex')}));
  const app=await startServer({tokens,port:0,root});
  const clients=tokens.map(({identity})=>new Client({name:identity,version:'1'}));
  const call=async(client,name,args={})=>{
    const response=await client.callTool({name,arguments:args});
    return {error:Boolean(response.isError),...JSON.parse(response.content[0].text)};
  };
  try{
    await Promise.all(clients.map((client,i)=>client.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:'+app.port+'/mcp'),{requestInit:{headers:{Authorization:'Bearer '+tokens[i].token}}}))));
    const [alice,bob]=clients,source=await call(alice,'session_create'),target=await call(alice,'session_create');
    const base={worldSessionId:source.worldSessionId},other={worldSessionId:target.worldSessionId};
    const purposes=[{need:'curiosity',recipe:'inspect_station',version:'1.2.3'}];
    expect((await call(alice,'scene_add_model',{...base,requestId:randomUUID(),model:{id:'station_platform',asset:'builtin://table',position:[3,0,8],purposes}})).error).toBe(false);
    const capture={operation:'capture',name:'Observation station',ids:['agent_01','station_platform']};
    const result=await call(alice,'scene_prefab',{...base,request:capture});
    expect(result).toMatchObject({error:false,status:'succeeded',value:{schema:'agentscape.prefab',schemaVersion:2,members:[{id:'agent_01'},{id:'station_platform',purposes}]}});
    expect((await call(bob,'scene_prefab',{...base,request:capture})).code).toBe('SESSION_NOT_FOUND');
    const revision=(await call(alice,'scene_observe',other)).revision;
    const request={operation:'instantiate',prefab:result.value,instanceId:'expedition',expectedRevision:revision,transform:{position:[-5,0,1]}};
    expect((await call(alice,'scene_prefab',{...other,request})).code).toBe('REQUEST_ID_REQUIRED');
    const preview={...request,operation:'preflight'};
    expect(await call(alice,'scene_prefab',{...other,request:preview})).toMatchObject({
      status:'succeeded',revision,mutation:'none',value:{canInstantiate:true,
        members:[{assetStatus:'present'},{assetStatus:'present',purposes:[{...purposes[0],status:'unchecked'}]}],
        authorization:'unchecked',sceneConditions:'unchecked',diagnostics:[]}});
    expect((await call(bob,'scene_prefab',{...other,request:preview})).code).toBe('SESSION_NOT_FOUND');
    expect((await call(alice,'scene_prefab',{...other,requestId:randomUUID(),request:preview})).code).toBe('PREFAB_PREFLIGHT_IS_READ_ONLY');
    const missing={...preview,prefab:{...preview.prefab,members:[preview.prefab.members[0],{...preview.prefab.members[1],asset:'asset://sha256/'+'a'.repeat(64)}]}};
    expect(await call(alice,'scene_prefab',{...other,request:missing})).toMatchObject({mutation:'none',revision,
      value:{canInstantiate:false,diagnostics:[{memberId:'station_platform',code:'ASSET_UNAVAILABLE'}]}});
    expect((await call(alice,'scene_observe',other)).revision).toBe(revision);
    const args={...other,requestId:randomUUID(),request};
    const created=await call(alice,'scene_prefab',args);
    expect(created).toMatchObject({error:false,status:'succeeded',mutation:'committed',revision:revision+1,appliedCount:2});
    expect(await call(alice,'scene_prefab',args)).toEqual(created);
    const ids=created.value.instances.map(instance=>instance.id);
    expect(ids).toEqual(['expedition_agent_01','expedition_station_platform']);
    expect(await call(alice,'scene_observe',{...other,target:ids[1]})).toMatchObject({purposes});
    expect((await call(alice,'scene_observe',other)).objects.map(o=>o.id)).toEqual(expect.arrayContaining(ids));
    expect((await call(alice,'scene_history',{...other,operation:'undo',requestId:randomUUID(),expectedRevision:revision+1})).error).toBe(false);
    expect((await call(alice,'scene_observe',other)).objects.map(o=>o.id)).not.toEqual(expect.arrayContaining(ids));
    const afterUndo=(await call(alice,'scene_observe',other)).revision;
    expect((await call(alice,'scene_history',{...other,operation:'redo',requestId:randomUUID(),expectedRevision:afterUndo})).error).toBe(false);
    expect((await call(alice,'scene_observe',other)).objects.map(o=>o.id)).toEqual(expect.arrayContaining(ids));
    const point={id:'operator',position:[0,0,1.2],forward:[0,0,-1]};
    const anchored={schema:'agentscape.prefab',schemaVersion:3,name:'Anchored table',members:[{id:'table',asset:'builtin://table',level:'physical',transform:{},interactionPoints:[point]}]};
    const placed=await call(alice,'scene_prefab',{...other,requestId:randomUUID(),request:{operation:'instantiate',prefab:anchored,instanceId:'anchors',transform:{position:[4,0,9]}}});
    expect(placed).toMatchObject({status:'succeeded',mutation:'committed'});
    expect(await call(alice,'scene_observe',{...other,target:'anchors_table'})).toMatchObject({interactionPoints:[{...point,world:{position:[4,0,10.2],forward:point.forward}}]});
    expect(await call(alice,'scene_prefab',{...other,request:{operation:'capture',name:'Captured anchored',ids:['anchors_table']}})).toMatchObject({value:{schemaVersion:3,members:[{interactionPoints:[point]}]}});
  }finally{
    await Promise.allSettled(clients.map(client=>client.close()));await app.close();await rm(root,{recursive:true,force:true});
  }
},60000);
