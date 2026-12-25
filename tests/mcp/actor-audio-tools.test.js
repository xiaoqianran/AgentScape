import { afterEach, describe, expect, it, vi } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import { request } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { InMemoryTransport, McpServer } from '@modelcontextprotocol/server';
import { startServer } from '../../apps/mcp-server/main.mjs';
import { createActorAudioTools } from '../../apps/mcp-server/ActorAudioTools.js';

const toolNames=['audio_classify','audio_score','audio_verify'];
const teardown=[];
afterEach(async()=>{for(const close of teardown.splice(0).reverse())await close();});

function wav(sample=12) {
  const buf=Buffer.alloc(48);
  buf.write('RIFF');buf.writeUInt32LE(40,4);buf.write('WAVEfmt ',8);
  buf.writeUInt32LE(16,16);buf.writeUInt16LE(1,20);buf.writeUInt16LE(1,22);
  buf.writeUInt32LE(16000,24);buf.writeUInt32LE(32000,28);buf.writeUInt16LE(2,32);
  buf.writeUInt16LE(16,34);buf.write('data',36);buf.writeUInt32LE(4,40);
  buf.writeInt16LE(sample,44);return buf;
}
function fixtureClient() {
  function result(questionId,answer) {
    return { model:'synthetic-audio-fixture', private:'DO_NOT_EXPOSE',answers:{ [questionId]:{...answer,private:'DO_NOT_EXPOSE'} } };
  }
  return {
    classify:vi.fn(async ({questionId})=>result(questionId,{type:'choice',choice:'door',probabilities:{door:0.75,other:0.25}})),
    verify:vi.fn(async ({questionId})=>result(questionId,{type:'noul',noul:0.8})),
    score:vi.fn(async ({questionId})=>result(questionId,{type:'score',score:0.8,mapped_score:4.2,probabilities:{0:0.2,1:0.8}})),
  };
}
function waitUntilStarted() {
  return Promise.withResolvers();
}
const decode=result=>JSON.parse(result.content[0].text);
const listAudio=async c=>(await c.listTools()).tools.map(t=>t.name).filter(n=>n.startsWith('audio_')).sort();
const classifyArgs=clipId=>({clipIds:[clipId],questionId:'scene',question:'Which sound is most prominent?',criteria:['door','other']});
const classify=(client,clipId)=>client.callTool({name:'audio_classify',arguments:classifyArgs(clipId)});

async function setup(audioDecisionClient) {
  const root=await mkdtemp(join(tmpdir(),'agentscape-actor-audio-')),token=randomBytes(32).toString('hex');
  teardown.push(()=>rm(root,{recursive:true,force:true}));
  let now=Date.now();
  const app=await startServer({tokens:[{identity:'owner',token}],port:0,root,dataRoot:join(root,'assets'),
    studioBridgeOptions:{now:()=>now},security:{rate:Infinity},...(audioDecisionClient?{audioDecisionClient}:{})});
  teardown.push(()=>app.close());
  const connect=async (bearer,endpoint='/mcp')=>{
    const client=new Client({name:'actor-audio-test',version:'1.0.0'});
    teardown.push(()=>client.close());
    await client.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:'+app.port+endpoint),
      {requestInit:{headers:{Authorization:'Bearer '+bearer}}}));
    return client;
  };
  const owner=await connect(token);
  const studio=app.studioBridge.registerAuto(randomUUID(),'audio-fixture','fixture-runtime');
  const {worldSessionId}=studio;
  const ownerCall=async(name,args)=>decode(await owner.callTool({name,arguments:args}));
  await ownerCall('studio_session_status',{worldSessionId});
  const grant=async actorId=>{
    const grant=await ownerCall('studio_actor_grant',{worldSessionId,actorId,ttlSeconds:60});
    return {grant,binding:app.actorBindings?.authenticate(grant.token),client:await connect(grant.token,grant.endpoint)};
  };
  return {app,owner,ownerCall,studio,connect,grant,advance(ms){now+=ms;}};
}

describe('opt-in actor audio decisions over the actual MCP server',()=>{
  it('leaves owner and default actor tool lists unchanged',async()=>{
    const f=await setup();
    const a=await f.grant('listener');
    expect(f.app.actorAudio).toBeUndefined();
    expect(await listAudio(a.client)).toEqual([]);
    expect(await listAudio(f.owner)).toEqual([]);
  });

  it('keeps navigation-only Life grants free of optional audio tools',async()=>{
    const shared=fixtureClient(),f=await setup(shared);
    const pair=f.app.studioBridge.pair('owner');
    f.app.studioBridge.connect(pair.pairCode,'life-runtime',{worldId:'life-district',navigationActors:['resident']});
    const grant=await f.ownerCall('studio_actor_grant',{worldSessionId:pair.worldSessionId,actorId:'resident',ttlSeconds:60});
    const actor=await f.connect(grant.token,grant.endpoint);
    const binding=f.app.actorBindings.authenticate(grant.token);
    const clip=f.app.actorAudio.provide(binding,{wav:wav(),source:'environment'});
    expect(await listAudio(actor)).toEqual([]);
    await expect(actor.callTool({name:'audio_verify',arguments:{clipIds:[clip.clipId],question:'Is it audible?'}})).rejects.toThrow('Tool audio_verify not found');
    expect(shared.verify).not.toHaveBeenCalled();
  });

  it('shares one client across grants and projects only decision data',async()=>{
    const shared=fixtureClient(),f=await setup(shared);
    const [a,b,empty]=await Promise.all([f.grant('alice'),f.grant('bob'),f.grant('no-clip')]);
    const w=wav(23);
    const clip=f.app.actorAudio.provide(a.binding,{wav:w,source:'environment'});
    w.writeInt16LE(99,44);
    const reference=f.app.actorAudio.provide(a.binding,{wav:wav(42),source:'tts-candidate'});
    const other=f.app.actorAudio.provide(b.binding,{wav:wav(55),source:'tv-media'});
    expect(await listAudio(a.client)).toEqual(toolNames);
    expect(await listAudio(empty.client)).toEqual([]);
    expect(await listAudio(f.owner)).toEqual([]);
    const out=decode(await classify(a.client,clip.clipId));
    expect(out).toEqual({kind:'audio-decision',model:'synthetic-audio-fixture',evidence:[clip],
      answers:{scene:{type:'choice',choice:'door',probabilities:{door:0.75,other:0.25}}}});
    expect(Buffer.from(shared.classify.mock.calls[0][0].audio[0]).readInt16LE(44)).toBe(23);
    const cross=await classify(a.client,other.clipId);
    expect(cross.isError).toBe(true);
    expect(decode(cross)).toEqual({code:'AUDIO_CLIP_UNAVAILABLE'});
    expect(f.app.actorAudio.revoke(b.binding,clip.clipId)).toBe(false);
    expect(()=>f.app.actorAudio.provide({...a.binding},{wav:wav(),source:'environment'})).toThrow('AUDIO_ROLE_UNAVAILABLE');

    const checked=decode(await a.client.callTool({name:'audio_verify',arguments:{
      clipIds:[reference.clipId,clip.clipId],question:'Do the clips feature the same voice?',
      audioRoles:['reference','comparison'],
    }}));
    expect(checked).toMatchObject({evidence:[reference,clip],answers:{q1:{type:'noul',noul:0.8}}});
    expect(shared.verify.mock.calls[0][0].audioRoles).toEqual(['reference','comparison']);
    const scored=decode(await b.client.callTool({name:'audio_score',arguments:{
      clipIds:[other.clipId],questionId:'quality',question:'Rate clarity.',criteria:['poor','excellent'],scoreValues:[1,5],
    }}));
    expect(scored.answers.quality).toEqual({type:'score',score:0.8,mapped_score:4.2,
      probabilities:{0:0.2,1:0.8},legend:{0:'poor',1:'excellent'}});
    expect(scored.evidence).toEqual([other]);
    expect(shared.classify).toHaveBeenCalledTimes(1);
  });

  it('rejects tool fields outside clip references, expiry, and malformed provider output',async()=>{
    const shared=fixtureClient(),f=await setup(shared),a=await f.grant('alice');
    const short=f.app.actorAudio.provide(a.binding,{wav:wav(),source:'environment',ttlMs:1000});
    const long=f.app.actorAudio.provide(a.binding,{wav:wav(),source:'player-upload'});
    const bad=await a.client.callTool({name:'audio_classify',arguments:{...classifyArgs(long.clipId),audio:['/tmp/file.wav']}});
    expect(bad.isError).toBe(true);
    f.advance(1010);
    const expired=await classify(a.client,short.clipId);
    expect(decode(expired)).toEqual({code:'AUDIO_CLIP_UNAVAILABLE'});
    expect(shared.classify).not.toHaveBeenCalled();
    shared.classify.mockResolvedValueOnce({model:'fixture',answers:{scene:{type:'choice',choice:'door',
      probabilities:{door:0.9,other:0.9},private:'/tmp/file.wav'}}});
    const malformed=await classify(a.client,long.clipId);
    expect(malformed.isError).toBe(true);
    expect(decode(malformed)).toEqual({code:'AUDIO_INVALID_RESPONSE'});
  });

  it.each(['clip','actor','world'])('aborts an in-flight decision on %s revocation before returning any evidence',async mode=>{
    const shared=fixtureClient(),f=await setup(shared),a=await f.grant('alice');
    const clip=f.app.actorAudio.provide(a.binding,{wav:wav(),source:'environment'});
    const started=waitUntilStarted(),reply=Promise.withResolvers();
    shared.classify.mockImplementationOnce((_request,{signal})=>{started.resolve(signal);return reply.promise;});
    const result=classify(a.client,clip.clipId);
    const signal=await started.promise;
    if(mode==='clip') expect(f.app.actorAudio.revoke(a.binding,clip.clipId)).toBe(true);
    if(mode==='actor') expect(await f.ownerCall('studio_actor_revoke',{grantId:a.grant.grantId})).toEqual({revoked:true});
    if(mode==='world') {
      f.app.studioBridge.updateWorld(f.studio.worldSessionId,f.studio.studioToken,'second','new-runtime');
      f.app.studioBridge.updateWorld(f.studio.worldSessionId,f.studio.studioToken,'audio-fixture','fixture-runtime');
    }
    const denied=await result;
    expect(denied.isError).toBe(true);
    expect(decode(denied)).toEqual({code:mode==='clip'?'AUDIO_CLIP_UNAVAILABLE':'AUDIO_ROLE_UNAVAILABLE'});
    expect(signal.aborted).toBe(true);
    reply.resolve({model:'fixture',answers:{scene:{type:'choice',choice:'door',probabilities:{door:1,other:0}}}});
  });

  it('abandons a decision when its actual caller disconnects',async()=>{
    const shared=fixtureClient(),f=await setup(shared),a=await f.grant('alice');
    const clip=f.app.actorAudio.provide(a.binding,{wav:wav(),source:'environment'});
    const started=waitUntilStarted();
    shared.classify.mockImplementationOnce((_request,{signal})=>{started.resolve(signal);return new Promise(()=>{});});
    const socket=request('http://127.0.0.1:'+f.app.port+a.grant.endpoint,{method:'POST',headers:{
      Authorization:'Bearer '+a.grant.token,'Content-Type':'application/json',Accept:'application/json, text/event-stream',
    }});
    socket.on('error',()=>{}); // The client intentionally drops its connection below.
    socket.end(JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',
      params:{name:'audio_classify',arguments:classifyArgs(clip.clipId)}}));
    try {
      const signal=await started.promise;
      socket.destroy();
      await expect.poll(()=>signal.aborted,{timeout:1000}).toBe(true);
    } finally {socket.destroy();}
  });


  it('threads the official MCP cancel signal into the shared client',async()=>{
    const fixture=fixtureClient(),binding={},roles={active:x=>x===binding};
    const api=createActorAudioTools({roles,client:fixture});
    const clip=api.provide(binding,{wav:wav(),source:'environment'});
    const server=new McpServer({name:'fixture',version:'1'});
    api.register(server,binding);
    const [clientTransport,serverTransport]=InMemoryTransport.createLinkedPair();
    const client=new Client({name:'fixture',version:'1'});
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    teardown.push(async()=>{api.close();await client.close();await server.close();});
    const started=waitUntilStarted();
    const observedAbort=Promise.withResolvers();
    fixture.classify.mockImplementationOnce((_req,{signal})=>{
      signal.addEventListener('abort',observedAbort.resolve,{once:true});started.resolve(signal);
      return new Promise(()=>{});
    });
    const controller=new AbortController();
    const result=client.callTool({name:'audio_classify',arguments:classifyArgs(clip.clipId)},{signal:controller.signal});
    const rejected=expect(result).rejects.toThrow();
    const signal=await started.promise;
    controller.abort();
    await observedAbort.promise;
    await rejected;
    expect(signal.aborted).toBe(true);
  });
});
