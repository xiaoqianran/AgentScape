// The parent holds only a private temporary directory; two fresh Node processes
// independently launch Chromium and provision the same stable owner namespace.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtemp,rm,readdir,readFile,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {chromium} from '@playwright/test';
import {createAgentComputerHost} from '../../apps/agent-host/AgentComputer.mjs';
import {bindAgentCreativeTool} from '../../apps/agent-host/AgentCreativeTool.mjs';
import {bindAgentArtifactFile} from '../../apps/agent-host/AgentArtifactFile.mjs';
import {bindHomeResident} from '../../apps/agent-host/HomeResident.mjs';
const [phase,directory]=process.argv.slice(2);
if(!phase){
  const root=await mkdtemp(join(tmpdir(),'agent-article-'));
  try{
    const run=phase=>{
      const result=spawnSync(process.execPath,[fileURLToPath(import.meta.url),phase,root],{encoding:'utf8',timeout:30000});
      assert.equal(result.status,0,result.stderr);
      return JSON.parse(result.stdout.trim());
    };
    const first=run('author'),second=run('restore');
    assert.notEqual(first.pid,second.pid);
    assert.deepEqual(second.resident,{...first.resident,adapterId:'dsh',modelId:'model-b'});
    assert.deepEqual(first.resident,{version:1,worldId:'home',actorId:'owner',residentId:'owner',roomId:'study',workspaceId:'desk',adapterId:'pi',modelId:'model-a'});
    assert.equal(second.frameHash,first.frameHash);assert.equal(second.text,first.text);
    console.log(JSON.stringify({freshProcesses:true,sameResidentAfterAdapterSelection:true,dom:second.text,pngSha256:second.frameHash,isolated:true,corruptAndOversizeRejected:true}));
  }finally{await rm(root,{recursive:true,force:true});}
}else{
  const a={},b={},browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined});
  const host=createAgentComputerHost(browser,{owners:[{actorId:'owner',principal:a},{actorId:'other',principal:b}],creative:true});
  const residentBinding=bindHomeResident({directory,worldId:'home',actorId:'owner',principal:a});
  let resident=await residentBinding.open(a,{roomId:'study',workspaceId:'desk',adapterId:'pi',modelId:'model-a'});
  if(phase==='restore'){
    assert.equal(resident.adapterId,'pi');
    resident=await residentBinding.select(a,{adapterId:'dsh',modelId:'model-b'});
  }
  const tool=bindAgentCreativeTool(host,{actorId:resident.actorId,principal:a});
  const config={directory,worldId:resident.worldId,actorId:resident.actorId,principal:a};
  const store=bindAgentArtifactFile(host,config);
  const write=(path,content)=>tool.execute({action:'write',path,content});
  try{
    if(phase==='restore') await assert.rejects(store.load(),{code:'WORKSPACE_NOT_OPEN'}); // no lease survived
    await tool.execute({action:'open'});
    if(phase==='author'){
      await write('article.html','<h1>My room</h1><p>Draft</p>');
      await write('article.html','<h1>My room</h1><p>Final notebook</p>');
      await write('article.css','body { color: white; background-color: #123456; }');
      assert.deepEqual(await store.save(),{status:'saved'});
      assert.deepEqual(await store.save(),{status:'saved'}); // atomic overwrite
      assert.equal((await readdir(directory)).length,2); // descriptor and private works only
    }else{
      assert.deepEqual(await tool.execute({action:'list'}),{paths:[]});
      assert.deepEqual(await store.load(),{status:'restored'});
    }
    const {text}=await tool.execute({action:'preview',path:'article.html',stylePath:'article.css'});
    const image=await tool.execute({action:'frame'});
    const frameHash=createHash('sha256').update(Buffer.from(image.data,'base64')).digest('hex');
    assert.match(text,/Final notebook/);
    if(phase==='restore'){
      const visitor=bindAgentCreativeTool(host,{actorId:'other',principal:b});await visitor.execute({action:'open'});
      const otherStore=bindAgentArtifactFile(host,{...config,actorId:'other',principal:b});
      assert.deepEqual(await otherStore.load(),{status:'missing'});
      await assert.rejects(bindAgentArtifactFile(host,{...config,principal:b}).load(),{code:'WORKSPACE_FORBIDDEN'});
      assert.deepEqual(await visitor.execute({action:'list'}),{paths:[]});
      const differentWorld=bindAgentArtifactFile(host,{...config,worldId:'different'});
      assert.deepEqual(await differentWorld.load(),{status:'missing'});
      const name=(await readdir(directory)).find(n=>n.startsWith('agent-artifacts-')),filename=join(directory,name);
      const original=await readFile(filename,'utf8');
      const otherHash=createHash('sha256').update(JSON.stringify(['home','other'])).digest('hex');
      await writeFile(join(directory,'agent-artifacts-'+otherHash+'.json'),original); // incorrect scope
      await assert.rejects(otherStore.load(),{code:'ARTIFACT_BAD_STORE_SCOPE'});
      assert.deepEqual(await visitor.execute({action:'list'}),{paths:[]});
      await writeFile(filename,'{');
      await assert.rejects(store.load(),SyntaxError);
      await writeFile(filename,'x'.repeat(1048577));
      await assert.rejects(store.load(),/OWNER_SNAPSHOT_TOO_LARGE/);
      assert.match((await tool.execute({action:'read',path:'article.html'})).content,/Final notebook/);
      await tool.execute({action:'close'});
      await assert.rejects(store.load(),{code:'WORKSPACE_NOT_OPEN'});
    }
    console.log(JSON.stringify({pid:process.pid,resident,text,frameHash}));
  }finally{try{await host.close();assert.equal(browser.contexts().length,0);}finally{await browser.close();}}
}
