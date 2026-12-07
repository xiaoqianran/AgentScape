import {describe,it,expect,vi,afterEach} from 'vitest';
import {compileNpcPlan} from '../../apps/agent-host/NpcPlanCompiler.js';
import {createAgentHost} from '../../apps/agent-host/AgentHost.mjs';
import {reviewNpcPlan,npcPlanCatalogSchema} from '../../modules/world/runtime/NpcPlanCatalog.js';

const e=(id,extra={})=>({id,assetId:id,position:[0,0,0],navigate:false,holdAnchor:false,configured:false,busy:false,heldObject:null,carryable:false,surfaces:[],actions:[],...extra});
const actor=id=>e(id,{navigate:true,holdAnchor:true});
const catalog=npcPlanCatalogSchema.parse({actorId:'leader',truncated:false,entities:[actor('leader'),actor('scout'),actor('porter'),e('signal'),e('load',{carryable:true}),e('dock',{surfaces:['top']}),e('gate',{actions:[{action:'deploy',partName:'panel'}]})]});
const prompt='Observe the signal, then go to the waypoint.';
const mission=goals=>({kind:'mission',goals});
const task=(id,worker,goals,dependsOn=[])=>({id,candidates:[worker],dependsOn,mission:mission(goals)});
const observe={id:'see',kind:'observe',targetId:'signal'};
const visit={id:'visit',kind:'visit',destinations:[[3,0,2]]};
const goal={kind:'team',tasks:[task('scout_job','scout',[observe]),task('move_job','porter',[visit],['scout_job'])]};
const good={goal,complete:true,requirements:[{quote:'Observe the signal',taskId:'scout_job',goalId:'see'},{quote:'go to the waypoint',taskId:'move_job',goalId:'visit'}],unresolved:[]};
const configuration={baseUrl:'https://example.invalid/v1',apiKey:'fake-key',modelId:'fixture-model'};
const input={runId:'npc-plan-test-123',prompt,catalog};
const response=(value,finish_reason='stop')=>new Response(JSON.stringify({choices:[{finish_reason,message:{content:JSON.stringify(value)}}]}));
const active=[];
afterEach(async()=>{while(active.length)await active.pop().close();});
describe('read-only LLM NPC planner',()=>{
 it('makes one structured model call, no tool execution, and links every goal to actual user text',async()=>{
   const request=vi.fn(async (url,options)=>{
     expect(url).toBe('https://example.invalid/v1/chat/completions');
     const body=JSON.parse(options.body);
     expect(body.tools).toBeUndefined();expect(body.messages).toHaveLength(2);
     expect(JSON.parse(body.messages[1].content)).toEqual({request:prompt,catalog});
     expect(body.messages[0].content).toContain('NOT a worker');
     return response(good);
   });
   const result=await compileNpcPlan(input,{configuration,request});
   expect(request).toHaveBeenCalledTimes(1);
   expect(result).toMatchObject({status:'draft',coverage:'source-linked-not-semantic-proof',goal});
 });
 it('rejects invented IDs, unsupported actions, invalid surfaces, ungrounded quotes and cyclic plans',()=>{
   const bad=[
     {...good,goal:{...goal,tasks:[{...goal.tasks[0],candidates:['ghost']},goal.tasks[1]]}},
     {...good,goal:{...goal,tasks:[{...goal.tasks[0],mission:mission([{...observe,targetId:'ghost'}])},goal.tasks[1]]}},
     {...good,goal:{...goal,tasks:[{...goal.tasks[0],mission:mission([{id:'see',kind:'actuate',targetId:'gate',action:'destroy'}])},goal.tasks[1]]}},
     {...good,goal:{...goal,tasks:[{...goal.tasks[0],mission:mission([{id:'see',kind:'place',targetId:'dock',objectId:'load',surfaceId:'fake'}])},goal.tasks[1]]}},
     {...good,requirements:[{quote:'not in prompt',taskId:'scout_job',goalId:'see'}]},
     {...good,goal:{...goal,tasks:[{...goal.tasks[0],dependsOn:['move_job']},goal.tasks[1]]}},
     {...good,goal:{...goal,tasks:[{...goal.tasks[0],candidates:['leader']},goal.tasks[1]]}}
   ];
   for(const raw of bad)expect(()=>reviewNpcPlan(prompt,raw,catalog)).toThrow();
 });
 it('requires review when any goal lacks a source or a requirement is unresolved; cannot report completion',()=>{
   expect(reviewNpcPlan(prompt,{...good,requirements:good.requirements.slice(0,1)},catalog).status).toBe('review-required');
   expect(reviewNpcPlan(prompt,{...good,complete:false,unresolved:[{quote:'go to the waypoint',reason:'No grounded coordinate'}]},catalog).status).toBe('review-required');
   expect(reviewNpcPlan(prompt,{goal:null,complete:false,requirements:[],unresolved:[]},catalog).status).toBe('review-required');
   expect(()=>reviewNpcPlan(prompt,{...good,status:'completed'},catalog)).toThrow();
 });
 it('rejects truncated, malformed and tool-bearing model output instead of manufacturing a plan',async()=>{
   await expect(compileNpcPlan(input,{configuration,request:async()=>response(good,'length')})).rejects.toThrow();
   await expect(compileNpcPlan(input,{configuration,request:async()=>response({...good,toolCalls:[{name:'addModel'}]})})).rejects.toThrow();
   await expect(compileNpcPlan(input,{configuration,request:async()=>new Response('bad json')})).rejects.toThrow();
   await expect(compileNpcPlan(input,{configuration:{}})).rejects.toThrow('NPC_PLANNER_UNCONFIGURED');
 });
 it('exposes origin-limited HTTP planning with no MCP connection and shared run cancellation',async()=>{
   let calls=0,started,release;
   const entered=new Promise(r=>started=r);
   const host=createAgentHost({config:configuration,port:0,
     backends:{pi:()=>{throw Error('unexpected agent execution');}},
     attachSession:()=>{throw Error('unexpected world attachment');},
     planNpc:async(args,{signal})=>{
       calls++;started();
       await new Promise(resolve=>{release=resolve;signal.addEventListener('abort',resolve,{once:true});});
       return reviewNpcPlan(args.prompt,good,args.catalog);
     }});
   active.push(host);const address=await host.listen(),url='http://127.0.0.1:'+address.port;
   const post=(path,body,origin='http://localhost:5173')=>fetch(url+path,{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify(body)});
   expect((await post('/plan-npc',input,'https://foreign.invalid')).status).toBe(403);
   expect((await post('/plan-npc',{...input,catalog:{...catalog,actorId:'ghost'}})).status).toBe(400);
   const pending=post('/plan-npc',input);await entered;
   expect((await post('/plan-npc',{...input,runId:'npc-plan-test-456'})).status).toBe(409);
   expect((await post('/cancel',{runId:input.runId})).status).toBe(200);
   expect((await pending).status).toBe(409);
   expect(calls).toBe(1);release();
 });
});
