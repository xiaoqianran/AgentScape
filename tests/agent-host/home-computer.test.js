import {expect,it} from 'vitest';
import {Client} from '@modelcontextprotocol/client';
import {McpServer,InMemoryTransport} from '@modelcontextprotocol/server';
import {createHomeComputerTools} from '../../apps/agent-host/HomeComputerTools.mjs';

it('scopes optional real MCP tools by authorized account, world and grant; revocation hides output',async()=>{
  const alice=Object.freeze({owner:'a',worldId:'house',actorId:'helper',worldSessionId:'s1'});
  const bob=Object.freeze({...alice,owner:'b'});
  const blocked=Object.freeze({...alice,actorId:'visitor'});
  const active=new Set([alice,bob,blocked]),calls=[],closed=[];
  let revoke;
  const frames=[];const provider={async desktop(owner,profile,op){frames.push([owner,profile,op]);if(revoke)await revoke();return {png:'cHJpdmF0ZS1mcmFtZQ=='};},async runProject(owner,request){
    calls.push([owner,request]);if(revoke)await revoke();
    return {exitCodes:[0],project:{version:1,files:{'out.txt':'private'}}};
  },async close(owner){closed.push(owner);}};
  const register=createHomeComputerTools({provider,roles:{active:r=>active.has(r)},allow:r=>r!==blocked});
  const clients=[],servers=[];
  async function connect(role){
    const server=new McpServer({name:'computer-test',version:'1'}),client=new Client({name:'test',version:'1'});
    register(server,role);const [a,b]=InMemoryTransport.createLinkedPair();
    await server.connect(a);await client.connect(b);
    clients.push(client);servers.push(server);return client;
  }
  try{
    const a=await connect(alice),b=await connect(bob),x=await connect(blocked);
    expect((await x.listTools()).tools).toHaveLength(0);
    const args={files:{'main.py':'print(2)'},run:['main.py'],export:['out.txt']};
    expect((await a.callTool({name:'home_computer_run',arguments:args})).isError).not.toBe(true);
    expect((await b.callTool({name:'home_computer_run',arguments:args})).isError).not.toBe(true);
    expect(calls[0][0].world).not.toBe(calls[1][0].world);
    const a2=await connect(alice);
    await a2.callTool({name:'home_computer_run',arguments:args});
    expect(calls[0][0]).toBe(calls[2][0]);
    const bad=await a.callTool({name:'home_computer_run',arguments:{...args,owner:{world:'bad'}}});
    expect(bad.isError).toBe(true);expect(calls).toHaveLength(3);
    const frame={name:'home_computer_desktop',arguments:{profile:'windows-desktop',op:{action:'frame'}}};
    expect((await a.callTool(frame)).content[0]).toMatchObject({type:'image',mimeType:'image/png',data:'cHJpdmF0ZS1mcmFtZQ=='});
    expect(frames[0][0]).toBe(calls[0][0]);
    expect((await a.callTool({...frame,arguments:{...frame.arguments,owner:'someone else'}})).isError).toBe(true);
    expect(frames).toHaveLength(1);
    revoke=async()=>active.delete(bob);
    const stale=await b.callTool(frame);expect(stale.isError).toBe(true);expect(JSON.stringify(stale)).not.toContain('cHJpdmF0ZS1mcmFtZQ==');
    active.add(bob);
    revoke=async()=>active.delete(alice);
    const r=await a.callTool({name:'home_computer_run',arguments:args});
    expect(r.isError).toBe(true);expect(JSON.stringify(r)).not.toContain('private');
    expect(closed).toContain(calls[0][0]);
    expect((await a.callTool({name:'home_computer_run',arguments:args})).isError).toBe(true);
    expect(calls).toHaveLength(4);
    expect((await b.callTool({name:'home_computer_close',arguments:{}})).isError).not.toBe(true);
    expect(closed).toContain(calls[1][0]);
  }finally{await Promise.allSettled([...clients.map(c=>c.close()),...servers.map(s=>s.close())]);}
});

it('routes auto and explicit sandbox calls over real MCP without trusting client deployment names',async()=>{
  const role={owner:'a',worldId:'house',actorId:'helper'};
  const server=new McpServer({name:'runtime',version:'1'}),client=new Client({name:'test',version:'1'});
  const provider={
    targets:[{target:'sum',mode:'function'},{target:'ping',mode:'app'}],
    async execute(owner,{target,input}){return [owner.actor,target,input];},
    async runProject(owner,{run}){return run;},async desktop(){return {png:'YQ=='};},async close(){}
  };
  createHomeComputerTools({provider,roles:{active:()=>true},allow:()=>true})(server,role);
  const [a,b]=InMemoryTransport.createLinkedPair();
  await server.connect(a);await client.connect(b);
  try{
    expect((await client.listTools()).tools.some(t=>t.name==='home_compute')).toBe(true);
    const call=args=>client.callTool({name:'home_compute',arguments:args});
    for(const target of ['sum','ping']){
      const result=await call({target,input:{a:1}});
      expect(JSON.parse(result.content[0].text)).toEqual({untrusted:['helper',target,{a:1}]});
    }
    expect((await call({mode:'sandbox',target:'project',input:{run:['app.py']}})).content[0].text).toBe('["app.py"]');
    expect((await call({target:'desktop',input:{profile:'windows-desktop',op:{action:'frame'}}})).content[0].type).toBe('image');
    expect((await call({target:'project',input:{run:['../app.py']}})).isError).toBe(true);
  }finally{await client.close();await server.close();}
});
