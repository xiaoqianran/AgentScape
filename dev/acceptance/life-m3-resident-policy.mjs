// One independent process per resident: one scoped bearer, only live MCP tool results.
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import {Client,StreamableHTTPClientTransport} from '@modelcontextprotocol/client';
import sharp from 'sharp';

process.once('message',async({url,token,policy,job,goal,color})=>{
  const client=new Client({name:policy,version:'1'}),actions=[];
  const returnBay=[-1.6,0,.55];
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(url),{requestInit:{headers:{Authorization:'Bearer '+token}}}));
    const names=(await client.listTools()).tools.map(t=>t.name);
    const raw=(name,args={})=>client.callTool({name,arguments:args});
    const errorCode=r=>r.isError?JSON.parse(r.content[0].text).code:null;
    // The existing Studio bridge admits one RPC at a time. Retry explicit BUSY only, never unknown results.
    const call=async(name,args={})=>{for(let i=0;i<12;i++){const r=await raw(name,args);const code=errorCode(r);if(code==='ROLE_BUSY'&&name!=='scene_interact'){await sleep(500+i*20);continue;}if(code)throw Object.assign(Error(code),{code});return JSON.parse(r.content[0].text);}throw Error('ROLE_BUSY_TIMEOUT:'+name);};
    const denied=async(name,args)=>{try{const r=await raw(name,args);assert.equal(r.isError,true);return true;}catch(e){assert.match(e.message,/tool|invalid|argument|method/i);return true;}};
    const sense=()=>call('scene_perception');
    const wait=async(fn,limit=80)=>{for(let i=0;i<limit;i++){const v=await fn();if(v)return v;await sleep(650);}throw Error(policy+': timeout');};
    const result=async id=>wait(async()=>{const v=await call('scene_job',{jobId:id});return v.status!=='running'?v:null;},120);
    const start=async(interaction,requestId=randomUUID())=>call('scene_interact',{requestId,interaction});
    const act=async(interaction,{duplicate=false}={})=>{
      let requestId=randomUUID(),j;for(let i=0;i<10;i++){try{j=await start(interaction,requestId);break;}catch(e){if(e.code!=='ROLE_BUSY')throw e;await sleep(650);await sense();requestId=randomUUID();}}assert.ok(j,'ACTOR_ADMISSION_BUSY_TIMEOUT');
      if(duplicate)assert.deepEqual(await start(interaction,requestId),j);
      const receipt=await result(j.id);
      assert.equal(receipt.status,'succeeded',JSON.stringify({policy,interaction,receipt}));
      assert.equal(receipt.verification,'verified',JSON.stringify({policy,interaction,receipt}));
      actions.push({action:interaction.action,target:interaction.target,jobId:j.id,verified:true});
      return receipt;
    };
    const seen=(report,label,name)=>report.observations.find(o=>o.label===label&&o.actionHints?.some(h=>h.name===name));
    const navigate=async(position)=>{await sense();return act({action:'navigate',position});};
    const route=async(positions)=>{await sense();return act({action:'navigate_route',positions});};
    assert.ok(!names.includes('scene_observe')&&!names.includes('scene_verify')&&!names.includes('studio_actor_grant'));
    await denied('scene_interact',{requestId:randomUUID(),interaction:{action:'navigate',actor:'other-actor',position:[0,0,0]}});
    await denied('scene_observe',{});
    if(policy==='author'){
      assert.ok(names.includes('home_review_offer')&&!names.includes('home_review_read'));
      const first=await sense(),cup=seen(first,'青色咖啡样品','pickup');
      assert.ok(cup,JSON.stringify(first));
      await act({action:'pickup',target:cup.id},{duplicate:true});
      const holding=await sense();assert.equal(holding.heldObject,cup.id);
      // Offer signals a real held sample plus an immutable published notice. Reviewer may try a contending pickup before accepting.
      await call('home_review_offer',job);await call('home_review_offer',job);
      await wait(async()=>(await call('home_review_history')).find(r=>r.id===job.id&&r.status==='accepted'));
      await route([[-1.6,0,.8],[1.55,0,.8],[1.95,0,.1]]);
      const report=await sense(),handoff=seen(report,'cafe_guest_table','place');
      assert.ok(handoff,JSON.stringify(report));
      await act({action:'place',target:handoff.id,surfaceId:'top'});
      await navigate(returnBay);
      await wait(async()=>(await call('home_review_history')).find(r=>r.id===job.id&&r.status==='replied'),160);
      const evidence=await call('home_review_verify',{id:job.id});
      assert.ok(evidence.verified);
      process.send({policy,pid:process.pid,evidence,actions});
    }else{
      assert.equal(policy,'reviewer');assert.ok(names.includes('home_review_read')&&!names.includes('home_review_offer'));
      const pre=await sense(),known=seen(pre,'青色咖啡样品','pickup');
      const task=await wait(async()=>(await call('home_review_inbox')).find(r=>r.status==='offered'));
      const key={id:task.id};const now=await sense(),cup=seen(now,'青色咖啡样品','pickup')||known;
      // Do not guess an unseen ID. The role may know a formerly visible sample, but must re-observe to manipulate it.
      const contention={attempted:Boolean(cup),blocked:false};
      assert.ok(cup,JSON.stringify({pre,now}));
      let busy;for(let i=0;i<10;i++){busy=await raw('scene_interact',{requestId:randomUUID(),interaction:{action:'pickup',target:cup.id}});if(errorCode(busy)!=='ROLE_BUSY')break;await sleep(650);await sense();}
      if(busy.isError){contention.error=errorCode(busy);assert.ok(['ROLE_TARGET_UNAVAILABLE','ROLE_ACTION_FAILED'].includes(contention.error),JSON.stringify(busy));contention.blocked=true;}
      else {const blocked=await result(JSON.parse(busy.content[0].text).id);assert.equal(blocked.status,'failed');assert.equal(blocked.verification,'unverified');contention.blocked=true;contention.receipt=blocked;}
      assert.equal(contention.blocked,true);
      await route([[0,0,4.4],[0,0,3.4]]);
      await call('home_review_accept',key);
      // The previous route may still own the approach after physical placement. Observe both the sample and the author clear of the shared approach before leaving the street.
      const cleared=await wait(async()=>{
        const r=await sense(),item=seen(r,'青色咖啡样品','pickup');
        const author=r.observations.find(o=>o.id==='life_m3_author'&&o.visibility==='visible');
        const onHandoff=item&&item.position[0]>.7&&item.position[0]<2.3&&item.position[2]<-1.32&&item.position[1]>1.17;
        // Actor perception reports an animated bounds center, not a body origin.
        // Wait for the visible author to approach the authored return mark,
        // well past the approach boundary; the trusted audit checks solver clearance.
        const inReturnBay=author&&Math.hypot(author.position[0]-returnBay[0],author.position[2]-returnBay[2])<.3;
        return onHandoff&&inReturnBay?{tick:r.tick,authorPosition:author.position}:null;
      },100);
      await navigate([1.55,0,-.42]);
      const handoff=await sense(),item=seen(handoff,'青色咖啡样品','pickup');
      assert.ok(item,JSON.stringify(handoff));await act({action:'pickup',target:item.id});
      // Public district route via the street, then into Home or the merged Creation Studio.
      await route([[1.55,0,.8],[0,0,.8],[0,0,3.4],[goal.finalX,0,3.4],[goal.finalX,0,.8],[goal.finalX+.4,0,.1]]);
      const report=await sense(),destination=seen(report,goal.finalSupport,'place');
      assert.ok(destination,JSON.stringify(report));
      await act({action:'place',target:destination.id,surfaceId:'top'});
      const image=await raw('home_review_read',key);assert.ok(!image.isError,JSON.stringify(image.content));
      const png=Buffer.from(image.content[0].data,'base64'),{data,info}=await sharp(png).removeAlpha().raw().toBuffer({resolveWithObject:true});
      let matches=0;for(let i=0;i<data.length;i+=info.channels)if(color.every((c,k)=>Math.abs(c-data[i+k])<=3))matches++;
      const ratio=matches/(info.width*info.height);
      const reply=await call('home_review_reply',{...key,verdict:ratio>.6?'approve':'changes-requested'});
      const frameHash=createHash('sha256').update(png).digest('hex');assert.equal(reply.reply.frameHash,frameHash);
      process.send({policy,pid:process.pid,contention,cleared,ratio,frameHash,actions,reply});
    }
  }catch(e){process.send({policy,error:e.stack||e.message,actions});process.exitCode=1;}
  finally{await client.close().catch(()=>{});process.disconnect();}
});
