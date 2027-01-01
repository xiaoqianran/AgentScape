import {test,expect} from '@playwright/test';
import {randomBytes} from 'node:crypto';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

test('open Life host shows the private intention and verified waypoint only to its operator',async({baseURL,page})=>{
  const directory=await mkdtemp(join(tmpdir(),'life-open-ui-'));
  const token=()=>randomBytes(32).toString('hex');
  const operator=token(),player=token();
  const goal='找到一个能看清街道的地方';
  const note='观察 <em>光线</em> 的变化';
  const model=createServer(async(req,res)=>{
    let body='';
    for await(const chunk of req)body+=chunk;
    const view=JSON.parse(JSON.parse(body).messages[1].content);
    const decision=view.exploration?{moveTo:[-8.25,4.6],rememberAs:'听风处',intention:{goal,note}}:{actionId:'wait'};
    res.setHeader('Content-Type','application/json');
    res.end(JSON.stringify({choices:[{message:{content:JSON.stringify(decision)}}]}));
  });
  model.listen(0,'127.0.0.1');
  await once(model,'listening');
  const child=spawn(process.execPath,['apps/life/host.mjs'],{env:{...process.env,
    LIFE_AUTONOMY:'open',LIFE_INDUSTRY:'',LIFE_HOST_DIR:directory,LIFE_UI_ORIGIN:new URL(baseURL).origin,LIFE_HOST_PORT:'0',
    LIFE_OPERATOR_TOKEN:operator,LIFE_PLAYER_TOKEN:player,LIFE_A_TOKEN:token(),LIFE_B_TOKEN:token(),
    AGENTSCAPE_TEST_LLM_MODEL:'offline',AGENTSCAPE_TEST_LLM_BASE_URL:'http://127.0.0.1:'+model.address().port,
    AGENTSCAPE_TEST_LLM_API_KEY:'fixture'},stdio:['ignore','pipe','inherit']});
  const exit=once(child,'exit');
  try{
    const url=await Promise.race([exit.then(()=>{throw Error('Host stopped before startup');}),new Promise(resolve=>{
      let log='';
      child.stdout.on('data',chunk=>{
        log+=chunk;
        const match=log.match(/listening on (http:\/\/127\.0\.0\.1:\d+)/);
        if(match)resolve(match[1]);
      });
    })]);
    await page.goto('/apps/life/?mode=host');
    async function connect(key){
      await page.locator('#host-url').fill(url);
      await page.locator('#host-token').fill(key);
      await page.locator('#host-connect button').click();
    }
    await connect(operator);
    await page.locator('#host-journal summary').click();
    const journal=page.locator('#host-days');
    await expect(journal).toContainText(goal);
    await expect(journal).toContainText(note);
    await expect(journal.locator('em')).toHaveCount(0);
    await expect(journal).toContainText('听风处');
    await expect(journal).toContainText('已抵达');
    expect(await page.evaluate(()=>JSON.stringify(localStorage))).not.toContain(goal);
    await page.locator('#host-disconnect').click();
    await connect(player);
    await expect(page.locator('#host-player')).toBeVisible();
    await expect(page.locator('#host-journal')).toBeHidden();
    await expect(journal).toBeEmpty();
    await expect(page.locator('#host-luna')).toContainText('自主探索');
  }finally{
    child.kill();
    await exit;
    model.closeAllConnections();
    await new Promise(resolve=>model.close(resolve));
    await rm(directory,{recursive:true,force:true});
  }
});
