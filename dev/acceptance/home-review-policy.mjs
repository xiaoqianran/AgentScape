// Separate deterministic policy process per resident. IPC inputs never include another role's bearer.
import assert from 'node:assert/strict';
import {setTimeout as sleep} from 'node:timers/promises';
import {createHash} from 'node:crypto';
import {Client,StreamableHTTPClientTransport} from '@modelcontextprotocol/client';
import sharp from 'sharp';

process.once('message',async({url,token,policy,job,color})=>{
  const client=new Client({name:policy,version:'1'});
  try{
    await client.connect(new StreamableHTTPClientTransport(new URL(url),{requestInit:{headers:{Authorization:'Bearer '+token}}}));
    const names=(await client.listTools()).tools.map(t=>t.name);
    const raw=(name,args={})=>client.callTool({name,arguments:args});
    const call=async(name,args)=>{const r=await raw(name,args);assert.ok(!r.isError,JSON.stringify(r.content));return JSON.parse(r.content[0].text);};
    const wait=async fn=>{for(let i=0;i<100;i++){const v=await fn();if(v)return v;await sleep(150);}throw Error('REVIEW_TIMEOUT');};
    if(policy==='request-proof'){
      assert.ok(!names.includes('home_review_read'));
      await call('home_review_offer',job);await call('home_review_offer',job);
      await wait(async()=>(await call('home_review_history')).find(r=>r.id===job.id&&r.status==='replied'));
      const evidence=await call('home_review_verify',{id:job.id});
      process.send({policy,pid:process.pid,evidence});
    }else{
      assert.equal(policy,'match-palette');assert.ok(!names.includes('home_review_offer'));
      const task=await wait(async()=>(await call('home_review_inbox')).find(r=>r.status==='offered'));
      const key={id:task.id};await call('home_review_accept',key);
      const image=await raw('home_review_read',key);assert.ok(!image.isError,JSON.stringify(image.content));
      const png=Buffer.from(image.content[0].data,'base64');
      const {data,info}=await sharp(png).removeAlpha().raw().toBuffer({resolveWithObject:true});
      let matches=0;
      for(let i=0;i<data.length;i+=info.channels)
        if(color.every((c,k)=>Math.abs(c-data[i+k])<=3))matches++;
      const ratio=matches/(info.width*info.height);
      const response=await call('home_review_reply',{...key,verdict:ratio>.60?'approve':'changes-requested'});
      const digest=createHash('sha256').update(png).digest('hex');assert.equal(response.reply.frameHash,digest);
      process.send({policy,pid:process.pid,matchedFraction:ratio,frameHash:digest});
    }
  }catch(err){process.send({error:err.message});process.exitCode=1;}
  finally{await client.close();process.disconnect();}
});
