import { describe, it, expect } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { startServer } from '../../apps/mcp-server/main.mjs';

const sceneOperations=['commerce.mutate','commerce.status','history.redo','history.status','history.undo','object.create','object.inspect',
 'object.remove','object.patchTransform','object.setTransform','physics.inspect','navigation.preview','navigation.diagnose','navigation.move','query.objects','scene.batch','scene.interact','scene.save','scene.transformTransaction','scene.verify','simulation.step',
 'task.cancel','task.status','world.close','world.create','world.list','world.revisions','world.status'].sort();
const ownerOperations=[...sceneOperations,'asset.inspect','asset.list','world.restore','world.save'].sort();

describe('Remote MCP real HTTP and physics',()=>{
 it('opens and observes a world through the scene-only catalog',async()=>{
  const root=await mkdtemp(path.join(tmpdir(),'agentscape-scene-profile-'));
  const token=randomBytes(32).toString('hex');
  const app=await startServer({tokens:[{identity:'scene',token}],port:0,root,dataRoot:path.join(root,'assets'),toolProfile:'scene'});
  const client=new Client({name:'scene-profile',version:'1'});
  try {
   const headers={Authorization:'Bearer '+token};
   const url=new URL(`http://127.0.0.1:${app.port}/mcp`);
   await client.connect(new StreamableHTTPClientTransport(url,{requestInit:{headers}}));
   const catalog=(await client.listTools()).tools;
   const names=catalog.map(tool=>tool.name);
   const fields=name=>catalog.find(tool=>tool.name===name).inputSchema.properties;
   expect(fields('scene_interact').interaction.anyOf.some(s=>s.properties.action.const==='place')).toBe(true);
   expect(fields('scene_apply').operations.items.anyOf.some(s=>s.properties.type.const==='add')).toBe(true);
   expect(names.filter(name=>!name.startsWith('scene_')).sort()).toEqual([
    'session_close','session_create','session_status','world_operation_execute','world_operation_list'
   ]);
   expect(names).toEqual(expect.arrayContaining(['scene_import','scene_save','scene_revision_read','scene_physics_inspect','scene_navigation_preview']));
   const canonical=await client.callTool({name:'world_operation_list',arguments:{}});
   expect(JSON.parse(canonical.content[0].text).operations.map(op=>op.name).sort()).toEqual(sceneOperations);
   const session=await client.callTool({name:'session_create',arguments:{}});
   const {worldSessionId}=JSON.parse(session.content[0].text);
   const status=await client.callTool({name:'session_status',arguments:{worldSessionId}});
   expect(JSON.parse(status.content[0].text).actionBudget).toMatchObject({limit:null,used:0,remaining:null,mode:'unlimited'});
   const observed=await client.callTool({name:'scene_observe',arguments:{worldSessionId,limit:1}});
   expect(JSON.parse(observed.content[0].text)).toMatchObject({total:4});
   const execute=async(operation,params={},scope={})=>JSON.parse((await client.callTool({
    name:'world_operation_execute',arguments:{version:1,operation,params,...scope}
   })).content[0].text);
   expect(await execute('query.objects',{limit:1},{worldSessionId})).toMatchObject({ok:true,data:{total:4}});
   expect(await execute('world.save',{},{worldSessionId})).toMatchObject({ok:false,error:{code:'OPERATION_UNAVAILABLE'}});
   expect(await execute('asset.list')).toMatchObject({ok:false,error:{code:'OPERATION_UNAVAILABLE'}});
   const closed=await client.callTool({name:'session_close',arguments:{worldSessionId}});
   expect(closed.isError).toBeFalsy();
   const agent=await fetch(new URL('/agent-mcp',url),{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/list'})});
   const agentNames=(await agent.json()).result.tools.map(tool=>tool.name);
   expect(agentNames).toContain('studio_files');
   expect(agentNames).not.toContain('scene_revision_read');
   expect(agentNames).not.toContain('scene_physics_inspect');
   expect(agentNames).not.toContain('scene_navigation_preview');
   expect(agentNames).not.toContain('session_create');
   expect(agentNames).not.toContain('world_operation_list');
   expect(agentNames).not.toContain('world_operation_execute');
  } finally {await client.close();await app.close();await rm(root,{recursive:true,force:true});}
 });
 it('rejects a misspelled profile before starting',async()=>{
  await expect(startServer({toolProfile:'scenes'})).rejects.toThrow('INVALID_MCP_TOOL_PROFILE');
 });
 it('isolates owners, validates inputs, executes real cabinet/cup task and exports',async()=>{
  const root=await mkdtemp(path.join(tmpdir(),'agentscape-mcp-'));
  const token=randomBytes(32).toString('hex'),other=randomBytes(32).toString('hex');
  const app=await startServer({tokens:[{identity:'alice',token},{identity:'bob',token:other}],port:0,root});
  const url=new URL(`http://127.0.0.1:${app.port}/mcp`);
  const client=new Client({name:'acceptance',version:'1'}),bob=new Client({name:'isolation',version:'1'});
  const call=async(c,name,args={})=>{const r=await c.callTool({name,arguments:args});return {error:r.isError,...JSON.parse(r.content[0].text)};};
  try {
   expect((await fetch(url,{method:'POST',body:'{}'})).status).toBe(401);
   expect((await fetch(url,{method:'POST',headers:{Authorization:`Bearer ${token}`,Origin:'https://evil.example'},body:'{}'})).status).toBe(403);
   expect((await fetch(url,{method:'POST',headers:{Authorization:`Bearer ${token}`},body:'x'.repeat(10*1024*1024+1)})).status).toBe(413);
   await client.connect(new StreamableHTTPClientTransport(url,{requestInit:{headers:{Authorization:`Bearer ${token}`}}}));
   await bob.connect(new StreamableHTTPClientTransport(url,{requestInit:{headers:{Authorization:`Bearer ${other}`}}}));
   const discovered = (await client.listTools()).tools;
   expect(discovered).toHaveLength(66);
   const creative=await call(client,'creative_catalog',{kind:'generator',limit:1});
   expect(creative.resources).toEqual([expect.objectContaining({kind:'generator',id:expect.any(String)})]);
   expect(discovered.find(tool=>tool.name==='scene_commerce')?.inputSchema.required).toContain('request');
   expect(discovered.find(tool=>tool.name==='scene_keyframes')?.inputSchema.required).toContain('request');
   expect(discovered.find(tool=>tool.name==='scene_prefab')?.inputSchema.required).toContain('request');
   expect(discovered.find(tool=>tool.name==='scene_perception')?.inputSchema.required).toContain('actorIds');
   expect(discovered.filter(tool => !tool.name.startsWith('scene_'))).toHaveLength(38);
   expect(discovered.find(tool=>tool.name==='world_operation_execute')?.inputSchema.required).toEqual(expect.arrayContaining(['version','operation','params']));
   expect(discovered.map(tool=>tool.name)).toEqual(expect.arrayContaining(['session_create','action_execute','world_observe','world_save','world_restore','scene_apply','scene_history','scene_import','scene_interact','scene_job','scene_thermal','studio_project','studio_files','scene_query','scene_capture','scene_timeline','scene_navigation','scene_export_glb']));
   expect(new Set(discovered.map(tool=>tool.name)).size).toBe(discovered.length);
   expect((await call(client,'world_operation_list')).operations.map(op=>op.name).sort()).toEqual(ownerOperations);
   const a=await call(client,'session_create'),b=await call(bob,'session_create');
   const args={worldSessionId:a.worldSessionId};
   expect(a.worldSessionId).toBeTruthy();
   expect(a.expiresAt).toBeNull();
   expect((await call(client,'session_status')).sessions.map(s=>s.worldSessionId)).toEqual([a.worldSessionId]);
   expect((await call(bob,'session_status')).sessions.map(s=>s.worldSessionId)).toEqual([b.worldSessionId]);
   expect((await call(bob,'world_observe',args)).code).toBe('SESSION_NOT_FOUND');
   expect(await call(bob,'world_operation_execute',{version:1,operation:'query.objects',params:{},...args})).toMatchObject({ok:false,error:{code:'SESSION_NOT_FOUND'}});
   expect((await call(client,'world_observe',{worldSessionId:randomUUID()})).code).toBe('SESSION_NOT_FOUND');
   expect((await call(client,'agent_hear',args)).sounds).toEqual([]);
   const observed=await call(client,'world_observe',args); expect(observed.objects).toHaveLength(4);
   expect((await call(client,'skills_list',args)).error).toBeFalsy();
   expect((await call(client,'object_inspect',{...args,id:'cup_01'})).object).toBeTruthy();
   expect((await call(client,'action_execute',{...args,requestId:randomUUID(),skill:'moveObject',args:{id:'cup_01',position:[1,2,3],profile:'admin'}})).code).toBe('INVALID_ARGUMENTS');
   const evidence=[];
   for(const [skill,input] of [['approachAndInteract',{actorId:'agent_01',targetId:'cabinet_01',action:'open'}],['approachAndPickup',{actorId:'agent_01',targetId:'cup_01'}],['approachAndPlace',{actorId:'agent_01',supportId:'table_01',surfaceId:'top'}]]) {
    const request={...args,skill,args:input,requestId:randomUUID()};
    const result=await call(client,'action_execute',request); expect(result.state).toBe('verified');
    expect(result.actionBudget.totalUsed).toBe(1+evidence.length);
    expect(await call(client,'action_execute',request)).toEqual(result); evidence.push(result);
   }
   // Invalid arguments and idempotent replay must not consume additional actions.
   expect((await call(client,'session_status',args)).actionBudget).toMatchObject({limit:null,totalUsed:3});
   const verification=await call(client,'world_verify',args); expect(verification.state).toBe('verified');
   expect(verification.carry.status).toBe('empty');
   const exported=await call(client,'world_export',args); expect(exported.snapshot.objects).toHaveLength(4);
   expect((await readdir(path.join(root,a.worldSessionId))).some(n=>n.endsWith('.tmp'))).toBe(false);
   if(process.env.AGENTSCAPE_MCP_RECORD_EVIDENCE==='1') await writeFile(new URL('../../apps/mcp-server/acceptance-evidence.json',import.meta.url),JSON.stringify({schema:'agentscape.remote-mcp.acceptance',actions:evidence.map(e=>({state:e.state,status:e.result.status,steps:e.steps})),verification,export:{bytes:exported.bytes,scope:exported.scope}},null,2));
   await call(client,'session_close',args);
   expect((await call(bob,'world_observe',{worldSessionId:b.worldSessionId})).objects).toHaveLength(4);
   await call(bob,'session_close',{worldSessionId:b.worldSessionId});
  } finally {await client.close();await bob.close();await app.close();await rm(root,{recursive:true,force:true});}
 },60000);
});
