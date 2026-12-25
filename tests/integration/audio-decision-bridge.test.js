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

