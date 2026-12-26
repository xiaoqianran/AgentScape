// Role-scoped relay: only synthetic authorized frame and left/right choice; no bearer leaves the process.
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';
import {start} from './fixture.mjs';
const f=await start(),dir=await mkdtemp(join(tmpdir(),'as-r3-live-'));
try{
 const cs=await Promise.all(['west','east'].map(id=>f.client(id)));
 for(const {id,page} of cs){
  await page.getByRole('button',{name:'Claim',exact:true}).click();await page.waitForFunction(()=>client.where().epoch>0);
  await page.locator('img').screenshot({path:join(dir,id+'.png')});
 }
 console.log('READY '+dir);
 const until=Date.now()+90000;
 const chosen=await Promise.all(cs.map(async({id})=>{while(Date.now()<until){const s=await readFile(join(dir,id+'.choice'),'utf8').catch(()=>null);
  if(s&&/^(left|right)$/.test(s.trim()))return s.trim()==='right'?1:0;await delay(150)}throw Error('role decision timeout')}));
 const results=await Promise.all(cs.map(async({id,page},i)=>{
  const img=page.locator('img');await img.click({position:{x:chosen[i]?240:80,y:104}});
  await page.waitForFunction(()=>document.querySelector('output').value.includes('confirmed'));
  const task=f.desks.get(id),log=await task.page.locator('li').allTextContents();
  assert.equal(log.length,1);assert.equal(chosen[i],task.solution);await img.screenshot({path:join(dir,id+'-after.png')});
  return {desk:id,selected:chosen[i]?'right':'left',receipt:log[0],correct:true};
 }));console.log(JSON.stringify({results}));
}finally{console.log(JSON.stringify({cleanup:await f.close()}));await rm(dir,{recursive:true,force:true});}
