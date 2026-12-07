import {it,expect} from 'vitest';
import {randomBytes,randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {Client,StreamableHTTPClientTransport} from '@modelcontextprotocol/client';
import {startServer} from '../../apps/mcp-server/main.mjs';
it('configures, advances and isolates NPC policies through real HTTP MCP',async()=>{
 const root=await mkdtemp(path.join(tmpdir(),'agentscape-npc-'));
 const tokens=['alice','bob'].map(identity=>({identity,token:randomBytes(32).toString('hex')}));
 const app=await startServer({tokens,port:0,root});
 const clients=tokens.map(({identity})=>new Client({name:identity,version:'1'}));
 const call=async(client,name,args={})=>{
   const response=await client.callTool({name,arguments:args});
   return {error:Boolean(response.isError),...JSON.parse(response.content[0].text)};
 };
 try{
   await Promise.all(clients.map((client,i)=>client.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:'+app.port+'/mcp'),{requestInit:{headers:{Authorization:'Bearer '+tokens[i].token}}}))));
   const [alice,bob]=clients,session=await call(alice,'session_create'),base={worldSessionId:session.worldSessionId};
   const status=await call(alice,'scene_npc',{...base,request:{operation:'status'}});
   expect(status).toMatchObject({error:false,value:{actors:[]}});
   expect((await call(bob,'scene_npc',{...base,request:{operation:'status'}})).code).toBe('SESSION_NOT_FOUND');
   const request={operation:'set',actorId:'agent_01',config:{goal:{kind:'patrol',waypoints:[[0,0,0]]}}};
   expect((await call(alice,'scene_npc',{...base,request})).code).toBe('REQUEST_ID_REQUIRED');
   const args={...base,request,requestId:randomUUID(),expectedRevision:status.revision};
   const result=await call(alice,'scene_npc',args);
   expect(result).toMatchObject({error:false,mutation:'committed',value:{actors:[{actorId:'agent_01',cursor:0}]}});
   expect(await call(alice,'scene_npc',args)).toEqual(result);
   const advance={...base,requestId:randomUUID(),request:{operation:'step',steps:60}};
   const advanced=await call(alice,'scene_npc',advance);
   expect(advanced).toMatchObject({error:false,value:{advanced:60}});
   expect(await call(alice,'scene_npc',advance)).toEqual(advanced);
   expect((await call(bob,'scene_npc',advance)).code).toBe('SESSION_NOT_FOUND');
   const survey=await call(alice,'scene_npc',{...base,requestId:randomUUID(),request:{operation:'set',actorId:'agent_01',
     config:{goal:{kind:'survey',targetIds:['cup_01','cabinet_01']},scheduling:{kind:'priority',tier:'foreground'},memoryTicks:216000,intervalTicks:6}}});
   expect(survey).toMatchObject({error:false,mutation:'committed',value:{actors:[{config:{goal:{kind:'survey'},memoryTicks:216000},memories:[],effectiveTier:'foreground'}]}});
   const surveyed=await call(alice,'scene_npc',{...base,requestId:randomUUID(),request:{operation:'step',steps:7}});
   expect(surveyed).toMatchObject({error:false,value:{advanced:7,actors:[{cursor:0,memories:expect.any(Array)}]}});
   const mission=await call(alice,'scene_npc',{...base,requestId:randomUUID(),request:{operation:'set',actorId:'agent_01',
     config:{goal:{kind:'mission',goals:[{id:'arrival',kind:'visit',destinations:[[1,0,0],[2,0,0]]},
       {id:'observe',kind:'observe',targetId:'cabinet_01',dependsOn:['arrival']},{id:'articulate',kind:'actuate',targetId:'cabinet_01',action:'open',partName:'door',dependsOn:['observe']}]}}}});
   expect(mission).toMatchObject({error:false,mutation:'committed',value:{actors:[{mission:{status:'running',goals:[{id:'arrival',status:'ready'},{id:'observe',status:'waiting'},{id:'articulate',status:'waiting'}]}}]}});
   const logistics=await call(alice,'scene_npc',{...base,requestId:randomUUID(),request:{operation:'set',actorId:'agent_01',
     config:{goal:{kind:'mission',goals:[
       {id:'collect',kind:'pickup',targetId:'cup_01'},
       {id:'transport',kind:'visit',carrying:'cup_01',destinations:[[1,0,0]],dependsOn:['collect']},
       {id:'deliver',kind:'place',targetId:'table_01',objectId:'cup_01',surfaceId:'top',dependsOn:['transport']}
     ]}}}});
   expect(logistics).toMatchObject({error:false,mutation:'committed',value:{actors:[{mission:{status:'running',goals:[{id:'collect',status:'ready'},{id:'transport',status:'waiting'},{id:'deliver',status:'waiting'}]}}]}});
   const worker=await call(alice,'scene_add_model',{...base,requestId:randomUUID(),model:{id:'team_worker',asset:'builtin://agent',position:[0,0,4]}});
   expect(worker.error,JSON.stringify(worker)).toBe(false);
   const relayWorker=await call(alice,'scene_add_model',{...base,requestId:randomUUID(),model:{id:'relay_worker',asset:'builtin://agent',position:[4,0,4]}});
   expect(relayWorker.error,JSON.stringify(relayWorker)).toBe(false);
   const handoff={goal:{kind:'team',tasks:[
     {id:'send',candidates:['team_worker'],mission:{kind:'mission',goals:[{id:'collect',kind:'pickup',targetId:'cup_01'},{id:'deposit',kind:'place',targetId:'table_01',objectId:'cup_01',surfaceId:'top',dependsOn:['collect']}]}},
     {id:'receive',candidates:['relay_worker'],handoffFrom:'send',dependsOn:['send'],mission:{kind:'mission',goals:[{id:'relay_pickup',kind:'pickup',targetId:'cup_01',fromSupport:{targetId:'table_01',surfaceId:'top'}}]}}
   ]}};
   const relayPreview=await call(alice,'scene_npc',{...base,request:{operation:'preview',actorId:'agent_01',config:handoff}});
   expect(relayPreview).toMatchObject({error:false,value:{valid:true,config:{goal:{kind:'team',tasks:[{id:'send'},{id:'receive',handoffFrom:'send',mission:{goals:[{fromSupport:{targetId:'table_01',surfaceId:'top'}}]}}]}}}});
   const invalidRelay=structuredClone(handoff);invalidRelay.goal.tasks[1].mission.goals[0].fromSupport.surfaceId='other';
   const invalidResult=await alice.callTool({name:'scene_npc',arguments:{...base,request:{operation:'preview',actorId:'agent_01',config:invalidRelay}}});
   expect(invalidResult.isError).toBe(true);
   expect(invalidResult.content[0].text).toContain('Handoff requires distinct workers');
   const readReplay=action=>call(alice,'scene_npc',{...base,request:{operation:'replay',action}});
   expect((await readReplay('read')).value).toBeNull();
   const replayStart=await readReplay('start');
   expect(replayStart).toMatchObject({error:false,mutation:'none',value:{status:'recording',events:[],lastSeq:0}});
   expect((await call(bob,'scene_npc',{...base,request:{operation:'replay',action:'read'}})).code).toBe('SESSION_NOT_FOUND');
   const catalog=await call(alice,'scene_npc',{...base,request:{operation:'catalog',actorId:'agent_01'}});
   expect(catalog).toMatchObject({error:false,value:{actorId:'agent_01',entities:expect.arrayContaining([expect.objectContaining({id:'team_worker',navigate:true})])}});
   expect((await call(bob,'scene_npc',{...base,request:{operation:'catalog',actorId:'agent_01'}})).code).toBe('SESSION_NOT_FOUND');
   const config={goal:{kind:'team',tasks:[{id:'arrival',candidates:['team_worker'],mission:{kind:'mission',goals:[{id:'visit',kind:'visit',destinations:[[0,0,4]]}]}}]},intervalTicks:6};
   const preview=await call(alice,'scene_npc',{...base,expectedRevision:catalog.revision,request:{operation:'preview',actorId:'agent_01',config}});
   expect(preview).toMatchObject({error:false,revision:catalog.revision,value:{valid:true,replacesPolicy:true}});
   const missingRevision=await call(alice,'scene_npc',{...base,requestId:randomUUID(),request:{operation:'apply-plan',actorId:'agent_01',config,allowReplace:true}});
   expect(missingRevision.error).toBe(true);
   const team=await call(alice,'scene_npc',{...base,requestId:randomUUID(),expectedRevision:catalog.revision,request:{operation:'apply-plan',actorId:'agent_01',config:preview.value.config,allowReplace:true}});
   expect(team).toMatchObject({error:false,mutation:'committed',value:{actors:[{actorId:'agent_01',team:{status:'running',tasks:[{status:'ready'}]}}]}});
   const worked=await call(alice,'scene_npc',{...base,requestId:randomUUID(),request:{operation:'step',steps:60}});
   expect(worked).toMatchObject({error:false,value:{actors:[{actorId:'agent_01',team:{status:'completed',tasks:[{assignment:{actorId:'team_worker',progress:[{evidence:{kind:'visit'}}]}}]}}]}});
   const failedConfig={goal:{kind:'mission',goals:[{id:'inspect',kind:'observe',targetId:'cup_01',maxAttempts:1}]},radius:12,horizontalFov:1,verticalFov:1,intervalTicks:6};
   const failing=await call(alice,'scene_npc',{...base,requestId:randomUUID(),request:{operation:'set',actorId:'agent_01',config:failedConfig}});
   expect(failing.error).toBe(false);
   const failed=await call(alice,'scene_npc',{...base,requestId:randomUUID(),request:{operation:'step',steps:60}});
   expect(failed).toMatchObject({error:false,value:{actors:[{mission:{status:'failed',goals:[{lastFailure:'not-visible'}]}}]}});
   const toggle={operation:'set-auto-repair',actorId:'agent_01',enabled:true};
   expect((await call(alice,'scene_npc',{...base,requestId:randomUUID(),request:toggle})).error).toBe(true);
   const opted=await call(alice,'scene_npc',{...base,requestId:randomUUID(),expectedRevision:failed.revision,request:toggle});
   expect(opted).toMatchObject({error:false,value:{actors:[{config:{autoRepair:'local'},mission:{status:'failed'}}]}});
   expect(opted.value.actors[0].missionProgress).toEqual(failed.value.actors[0].missionProgress);
   const disabled=await call(alice,'scene_npc',{...base,requestId:randomUUID(),expectedRevision:opted.revision,request:{...toggle,enabled:false}});
   expect(disabled.error).toBe(false);expect(disabled.value.actors[0].config.autoRepair).toBeUndefined();
   expect(disabled.value.actors[0].missionProgress).toEqual(failed.value.actors[0].missionProgress);
   const repairContext=await call(alice,'scene_npc',{...base,request:{operation:'repair-context',actorId:'agent_01'}});
   expect(repairContext).toMatchObject({error:false,value:{goalId:'inspect',repairCount:0}});
   expect((await call(bob,'scene_npc',{...base,request:{operation:'repair-context',actorId:'agent_01'}})).code).toBe('SESSION_NOT_FOUND');
   expect(repairContext.value.candidates.length).toBeGreaterThan(0);
   const chosen=repairContext.value.candidates[0];
   const proposal={workerId:'agent_01',goalId:'inspect',repairCount:0,candidateId:chosen.id,position:chosen.position,reason:'Approach the original target'};
   const repairPreview=await call(alice,'scene_npc',{...base,expectedRevision:repairContext.revision,request:{operation:'preview-repair',actorId:'agent_01',proposal}});
   expect(repairPreview).toMatchObject({error:false,revision:repairContext.revision,value:{valid:true,scope:'repair-admission-only'}});
   const repairRequest={operation:'apply-repair',actorId:'agent_01',proposal};
   expect((await call(alice,'scene_npc',{...base,request:repairRequest})).code).toBe('REQUEST_ID_REQUIRED');
   const repaired=await call(alice,'scene_npc',{...base,requestId:randomUUID(),expectedRevision:repairContext.revision,request:repairRequest});
   expect(repaired).toMatchObject({error:false,mutation:'committed',value:{actors:[{repairHistory:[{goalId:'inspect',previous:{lastFailure:'not-visible'}}]}]}});
   const replayStop=await readReplay('stop');
   expect(replayStop).toMatchObject({error:false,mutation:'none',value:{status:'stopped'}});
   expect(replayStop.value.events.length).toBeGreaterThan(0);
   expect((await readReplay('read')).value).toEqual(replayStop.value);
   const removed=await call(alice,'scene_npc',{...base,requestId:randomUUID(),request:{operation:'remove',actorId:'agent_01'}});
   expect(removed).toMatchObject({error:false,value:{actors:[]}});
 }finally{await Promise.allSettled(clients.map(c=>c.close()));await app.close();await rm(root,{recursive:true,force:true});}
},60000);
