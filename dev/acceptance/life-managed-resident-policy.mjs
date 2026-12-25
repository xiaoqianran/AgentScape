import {randomUUID} from 'node:crypto';
import {Client,StreamableHTTPClientTransport} from '@modelcontextprotocol/client';
const delay=ms=>new Promise(r=>setTimeout(r,ms));
process.once('message',async({url,token,position})=>{
  const client=new Client({name:'life-managed-resident',version:'1'});
  try{
    await client.connect(new StreamableHTTPClientTransport(new URL(url),{requestInit:{headers:{Authorization:'Bearer '+token}}}));
    async function call(name,args={}){
      for(let n=0;n<80;n++){
        const output=await client.callTool({name,arguments:args});
        const value=JSON.parse(output.content[0].text);
        if(!output.isError)return value;
        if(value.code!=='ROLE_BUSY')throw Error(JSON.stringify(value));
        // Busy rejected before dispatch. Interact needs a fresh observation
        // and request id; owner contention is not an unknown-result retry.
        if(name==='scene_interact')return {busy:true};
        await delay(80);
      }
      throw Error('ROLE_BUSY_TIMEOUT');
    }
    const initial=await call('scene_perception');
    let job;
    for(let n=0;n<80;n++){
      await call('scene_perception');
      job=await call('scene_interact',{requestId:randomUUID(),interaction:{action:'navigate',position}});
      if(!job.busy)break;
      await delay(80);
    }
    if(!job?.id)throw Error('NAV_ADMISSION_TIMEOUT');
    for(let n=0;n<500;n++){
      job=await call('scene_job',{jobId:job.id});
      if(job.status!=='running')break;
      await delay(100);
    }
    if(job.status!=='succeeded'||job.verification!=='verified')throw Error(JSON.stringify(job));
    const final=await call('scene_perception');
    process.send({pid:process.pid,initial,job,final});
  }catch(error){process.send({error:error.message});process.exitCode=1;}
  finally {await client.close();process.disconnect();}
});
