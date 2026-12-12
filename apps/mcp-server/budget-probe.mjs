import {randomUUID,randomBytes} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {Client,StreamableHTTPClientTransport} from '@modelcontextprotocol/client';
import {startServer} from './main.mjs';

const root=await mkdtemp(path.join(tmpdir(),'agentscape-budget-'));
const token=randomBytes(32).toString('hex');
const app=await startServer({port:0,root,dataRoot:path.join(root,'assets'),tokens:[{identity:'test',token}]});
const client=new Client({name:'budget-probe',version:'1'});
try{
  await client.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:'+app.port+'/mcp'),{requestInit:{headers:{Authorization:'Bearer '+token}}}));
  let worldSessionId;
  const call=async(name,args={})=>{
    const response=await client.callTool({name,arguments:worldSessionId?{worldSessionId,...args}:args});
    const value=JSON.parse(response.content[0].text);
    assert(!response.isError,JSON.stringify(value));
    return value;
  };
  worldSessionId=(await call('session_create')).worldSessionId;
  const members=[['staff','agent',2.5,.01],['bar','table',1,.01],['cup','cup',1,1.05],['desk','table',4,.01]]
    .map(([id,type,z,y])=>({id,asset:'builtin://'+type,transform:{position:[-2,y,z],scale:1}}));
  await call('scene_prefab',{requestId:randomUUID(),request:{operation:'instantiate',instanceId:'shop',prefab:{schema:'agentscape.prefab',schemaVersion:1,name:'Cafe',members}}});
  await call('scene_npc',{requestId:randomUUID(),request:{operation:'step',steps:60}});
  let count=0;
  for(let order=1;order<=150;order++){
    for(const supportId of ['shop_desk','shop_bar']){
      for(const [skill,args] of [['approachAndPickup',{targetId:'shop_cup'}],['approachAndPlace',{supportId}]]){
        const request={requestId:randomUUID(),skill,args:{actorId:'shop_staff',...args}};
        const result=await call('action_execute',request);
        assert.equal(result.state,'verified',JSON.stringify(result));
        assert.equal(result.actionBudget.totalUsed,++count);
        if(skill==='approachAndPlace'){
          assert.equal(result.result.supportVerified,true);
          assert.equal(result.result.support.targetId,supportId);
        }
        if(count===257)assert.deepEqual(await call('action_execute',request),result);
      }
    }
    const {relations}=await call('world_observe');
    assert(relations.some(r=>r.subject==='shop_cup'&&r.predicate==='ON'&&r.object==='shop_bar'));
    if(order%10===0||order===64)console.log(JSON.stringify({order,budget:(await call('session_status')).actionBudget}));
  }
}finally{
  await client.close();
  await app.close();
  await rm(root,{recursive:true,force:true});
}
