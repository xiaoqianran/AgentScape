import {it,expect} from 'vitest';
import {randomBytes,randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {Client,StreamableHTTPClientTransport} from '@modelcontextprotocol/client';
import {startServer} from '../../apps/mcp-server/main.mjs';

it('edits, plays and advances a bounded fixed-tick timeline through authenticated HTTP MCP',async()=>{
 const root=await mkdtemp(path.join(tmpdir(),'agentscape-keyframes-'));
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
   const status=await call(alice,'scene_keyframes',{...base,request:{operation:'status'}});
   expect(status).toMatchObject({error:false,value:{duration:0,playhead:0,playing:false}});
   expect((await call(bob,'scene_keyframes',{...base,request:{operation:'status'}})).code).toBe('SESSION_NOT_FOUND');
   const request={operation:'replace',tracks:[{id:'dusk',kind:'environment',keyframes:[{tick:0,value:{weather:'clear',daylight:1}},{tick:60,value:{weather:'fog',daylight:0}}]}]};
   expect((await call(alice,'scene_keyframes',{...base,request})).code).toBe('REQUEST_ID_REQUIRED');
   const args={...base,request,requestId:randomUUID(),expectedRevision:status.revision};
   const replaced=await call(alice,'scene_keyframes',args);
   expect(replaced).toMatchObject({error:false,mutation:'committed',value:{duration:60,playhead:0}});
   expect(await call(alice,'scene_keyframes',args)).toEqual(replaced);
   const play=await call(alice,'scene_keyframes',{...base,requestId:randomUUID(),request:{operation:'play'}});
   expect(play).toMatchObject({error:false,value:{playing:true}});
   const step={...base,requestId:randomUUID(),request:{operation:'step',steps:30}};
   const advanced=await call(alice,'scene_keyframes',step);
   expect(advanced).toMatchObject({error:false,revision:play.revision,mutation:'none',value:{advanced:30,playhead:30,playing:true,environment:{daylight:.5,weather:'clear'}}});
   expect(await call(alice,'scene_keyframes',step)).toEqual(advanced);
   const ended=await call(alice,'scene_keyframes',{...base,requestId:randomUUID(),request:{operation:'step',steps:600}});
   expect(ended).toMatchObject({error:false,value:{advanced:30,playhead:60,playing:false,environment:{daylight:0,weather:'fog'}}});
   const seek=await call(alice,'scene_keyframes',{...base,requestId:randomUUID(),request:{operation:'seek',tick:15}});
   expect(seek).toMatchObject({error:false,value:{playhead:15,playing:false,environment:{daylight:.75}}});
   const undone=await call(alice,'scene_history',{...base,requestId:randomUUID(),operation:'undo',expectedRevision:seek.revision});
   expect(undone.error).toBe(false);
   expect(await call(alice,'scene_keyframes',{...base,request:{operation:'status'}})).toMatchObject({value:{playhead:60,playing:false}});
 }finally{
   await Promise.allSettled(clients.map(client=>client.close()));await app.close();await rm(root,{recursive:true,force:true});
 }
},60000);
