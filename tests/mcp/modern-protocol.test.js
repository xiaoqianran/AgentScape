import { it, expect } from 'vitest';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { startServer } from '../../apps/mcp-server/main.mjs';

it('serves modern per-request discovery and tools without a legacy handshake', async () => {
 const token=randomBytes(32).toString('hex');
 const app=await startServer({tokens:[{identity:'modern',token}],port:0,root:tmpdir()});
 try {
  for(const method of ['server/discover','tools/list']) {
   const response=await fetch(`http://127.0.0.1:${app.port}/mcp`,{
    method:'POST',headers:{'Mcp-Method':method,Authorization:`Bearer ${token}`,'Content-Type':'application/json',Accept:'application/json, text/event-stream','MCP-Protocol-Version':'2026-07-28'},
    body:JSON.stringify({jsonrpc:'2.0',id:1,method,params:{_meta:{'io.modelcontextprotocol/protocolVersion':'2026-07-28','io.modelcontextprotocol/clientInfo':{name:'modern-test',version:'1'},'io.modelcontextprotocol/clientCapabilities':{}}}})
   });
   const body=await response.text();
   expect(response.status,body).toBe(200);
   const result=JSON.parse(body.startsWith('event:')||body.startsWith('data:')?body.split('\n').find(line=>line.startsWith('data:')).slice(5):body);
   expect(result.error).toBeUndefined();
   if(method==='tools/list'){
     expect(result.result.tools).toHaveLength(66);
     const catalog = new Map(result.result.tools.map(tool => [tool.name, tool]));
     expect(catalog.get('creative_catalog').inputSchema.properties.kind.enum).toEqual(['asset','generator','effect','recipe']);
     expect(catalog.has('scene_revision_read')).toBe(true);
     expect(catalog.get('scene_physics_inspect').inputSchema.required).toEqual(['worldSessionId','id']);
     expect(catalog.get('scene_navigation_preview').inputSchema.required).toEqual(['worldSessionId','actor','position']);
     expect(catalog.has('scene_commerce')).toBe(true);
     expect(catalog.has('world_operation_list')).toBe(true);
     expect(catalog.get('world_operation_execute').inputSchema.required).toEqual(expect.arrayContaining(['version','operation','params']));

     const operationItems = catalog.get('scene_apply').inputSchema.properties.operations.items;
     expect(operationItems.anyOf).toHaveLength(6);
     expect(operationItems.anyOf.map(branch => branch.properties.type.const)).toEqual([
       'add', 'setTransform', 'remove', 'replaceAsset', 'setPresentation', 'editNative'
     ]);
     for (const branch of operationItems.anyOf) {
       expect(branch.required).toContain('type');
       expect(branch.additionalProperties).toBe(false);
     }

     const interactions = catalog.get('scene_interact').inputSchema.properties.interaction.anyOf;
     expect(interactions).toHaveLength(14);
     expect(interactions.flatMap(branch => {
       const action = branch.properties.action;
       return action.const ? [action.const] : action.enum;
     })).toEqual([
       'portal', 'invoke', 'custom', 'navigate', 'activate', 'pickup', 'drop', 'place',
       'open', 'close', 'turn_on', 'turn_off', 'pull_out', 'return', 'write',
       'push', 'drag', 'rotate', 'slide', 'rotateJoint'
     ]);
     for (const branch of interactions) {
       expect(branch.required).toContain('action');
       expect(branch.additionalProperties).toBe(false);
     }
     expect(result.result.tools).toEqual(expect.arrayContaining([expect.objectContaining({name:'scene_export_glb'}),expect.objectContaining({name:'scene_keyframes',inputSchema:expect.objectContaining({required:expect.arrayContaining(['request'])})}),expect.objectContaining({name:'scene_prefab',inputSchema:expect.objectContaining({required:expect.arrayContaining(['request'])})}),expect.objectContaining({name:'scene_perception',inputSchema:expect.objectContaining({required:expect.arrayContaining(['actorIds'])})}),expect.objectContaining({name:'scene_navigation',inputSchema:expect.objectContaining({required:expect.arrayContaining(['actor','position'])})})]));
   }
  }
 } finally { await app.close(); }
});
