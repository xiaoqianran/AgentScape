import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {describe, expect, it} from 'vitest';
import {createAudioDecisionClient} from '../../sdk/extras/audio-decision.js';
import {createModalJevProvider} from '../../services/audio-providers/modal-jev/index.mjs';

// This invokes the actual Node/Python transport and shared queue. Only Modal's
// network/GPU service is replaced by the local, explicitly labelled SDK fixture.
const python=process.env.TEST_PYTHON;
const fixture=fileURLToPath(new URL('../../services/audio-providers/modal-jev/fixtures/sdk_standin.py',import.meta.url));
const wav=Uint8Array.from(Buffer.from('UklGRiYAAABXQVZFZm10IBAAAAABAAEAgD4AAAB9AAACABAAZGF0YQIAAAAAAA==','base64'));
const request=questionId=>({questionId,question:'Is this silence?',audio:[wav]});

describe.skipIf(!python)('shared queue + actual Python bridge (offline SDK fixture)',()=>{
  it('drains an abandoned batch before submitting a new actor request through the same worker',async()=>{
    let launches=0,entered;
    const dispatch=new Promise(resolve=>{entered=resolve;});
    const receipts=[];
    const bridge=createModalJevProvider({python},(exe,args,options)=>{
      launches++;
      return spawn(exe,[...args.slice(0,3),fixture,...args.slice(3)],options);
    });
    const provider={async decide(items,options){
      entered();
      const result=await bridge.decide(items,options);
      receipts.push({size:items.length,pid:result.pid,lookups:result.lookups,calls:result.calls});
      return result;
    }};
    const client=createAudioDecisionClient({provider,batchWindowMs:5,timeoutMs:10000});
    try{
      const a=new AbortController(),b=new AbortController();
      const first=client.verify(request('wait'),{signal:a.signal}).catch(e=>e.code);
      const second=client.verify(request('second'),{signal:b.signal}).catch(e=>e.code);
      await dispatch;
      a.abort();b.abort();
      expect(await Promise.all([first,second])).toEqual(['AUDIO_ABORTED','AUDIO_ABORTED']);
      const next=await client.verify(request('third'));
      expect(next.answers.third).toEqual({type:'noul',noul:0.8});
      expect(receipts.map(x=>x.size)).toEqual([2,1]);
      expect(receipts[0].pid).toBe(receipts[1].pid);
      expect(receipts.map(x=>x.lookups)).toEqual([1,1]);
      expect(receipts.map(x=>x.calls)).toEqual([1,2]);
      expect(launches).toBe(1);
    }finally{client.close();bridge.close();}
  },15000);
});

import {randomBytes,randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Client,StreamableHTTPClientTransport} from '@modelcontextprotocol/client';
import {startServer} from '../../apps/mcp-server/main.mjs';

describe.skipIf(!python)('two real actor MCP clients share one private bridge',()=>{
  it('uses the warmed fixture handle and batches independent authorized actors, never cross-reads clips',async()=>{
    const root=await mkdtemp(join(tmpdir(),'agentscape-jev-joint-'));
    const token=randomBytes(32).toString('hex'),clients=[],receipts=[];
    let app;
    const bridge=createModalJevProvider({python},(exe,args,options)=>spawn(exe,[...args.slice(0,3),fixture,...args.slice(3)],options));
    const shared=createAudioDecisionClient({batchWindowMs:100,timeoutMs:10000,provider:{async decide(items,options){
      const reply=await bridge.decide(items,options);
      receipts.push({size:items.length,pid:reply.pid,lookups:reply.lookups});
      return reply;
    }}});
    const read=result=>JSON.parse(result.content[0].text);
    try{
      await shared.verify(request('warm'));
      app=await startServer({tokens:[{identity:'owner',token}],port:0,root,dataRoot:join(root,'assets'),
        security:{rate:Infinity},audioDecisionClient:shared});
      const connect=async(bearer,endpoint)=>{
        const c=new Client({name:'audio-joint',version:'1.0.0'});clients.push(c);
        await c.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:'+app.port+endpoint),
          {requestInit:{headers:{Authorization:'Bearer '+bearer}}}));
        return c;
      };
      const owner=await connect(token,'/mcp');
      const {worldSessionId}=app.studioBridge.registerAuto(randomUUID(),'audio-joint','fixture-runtime');
      await owner.callTool({name:'studio_session_status',arguments:{worldSessionId}});
      const actor=async actorId=>{
        const grant=read(await owner.callTool({name:'studio_actor_grant',arguments:{worldSessionId,actorId,ttlSeconds:60}}));
        const binding=app.actorBindings.authenticate(grant.token);
        const receipt=app.actorAudio.provide(binding,{wav,source:'environment'});
        return {clipId:receipt.clipId,client:await connect(grant.token,grant.endpoint)};
      };
      const [one,two]=await Promise.all([actor('alice'),actor('bob')]);
      const verify=(actor,clipId,questionId)=>actor.client.callTool({name:'audio_verify',
        arguments:{clipIds:[clipId],questionId,question:'Is this silence?'}});
      const denied=await verify(one,two.clipId,'cross');
      expect(denied.isError).toBe(true);
      expect(read(denied)).toEqual({code:'AUDIO_CLIP_UNAVAILABLE'});
      const [a,b]=await Promise.all([verify(one,one.clipId,'alice'),verify(two,two.clipId,'bob')]);
      expect(read(a).answers.alice.noul).toBe(.8);
      expect(read(b).answers.bob.noul).toBe(.8);
      expect(read(a).evidence[0].clipId).toBe(one.clipId);
      expect(read(b).evidence[0].clipId).toBe(two.clipId);
      expect(receipts.map(x=>x.size)).toEqual([1,2]);
      expect(new Set(receipts.map(x=>x.pid)).size).toBe(1);
      expect(receipts.every(x=>x.lookups===1)).toBe(true);
    }finally{
      for(const c of clients.reverse())await c.close();
      await app?.close();shared.close();bridge.close();
      await rm(root,{recursive:true,force:true});
    }
  },20000);
});

