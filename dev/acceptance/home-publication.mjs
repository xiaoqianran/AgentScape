// Two independent processes, dedicated browsers and credentials. Only owner intent and CAS cross restart.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtemp,rm,readdir,readFile,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from '@playwright/test';
import {createAgentComputerHost} from '../../apps/agent-host/AgentComputer.mjs';
import {bindAgentCreativeTool} from '../../apps/agent-host/AgentCreativeTool.mjs';
import {bindAgentArtifactFile} from '../../apps/agent-host/AgentArtifactFile.mjs';
import {createHomePublication} from '../../apps/agent-host/HomePublication.mjs';

const [phase,directory]=process.argv.slice(2);
const hash=b=>createHash('sha256').update(b).digest('hex');
if(!phase) {
  const root=await mkdtemp(join(tmpdir(),'home-publication-'));
  const run=phase=>{
    const r=spawnSync(process.execPath,[fileURLToPath(import.meta.url),phase,root],{timeout:45000,encoding:'utf8'});
    assert.equal(r.status,0,r.stderr||r.error?.message);return JSON.parse(r.stdout.trim());
  };
  try{
    const first=run('publish'),second=run('restore');
    assert.notEqual(first.pid,second.pid);assert.equal(first.version,second.version);
    assert.equal(first.png,second.png);
    console.log(JSON.stringify({freshProcesses:[first.pid,second.pid],version:first.version,frameHash:first.png,
      privateDraftNotPublished:true,tvBUnauthorized:true,sameAfterRestart:true,expiryRevokeWithdrawVerified:true,
      foreignWorldOwnerAndCorruptRejected:true,chromium:first.browser}));
  }finally{await rm(root,{force:true,recursive:true});}
} else {
  const principal={},actorId='resident',worldId='house',other={},tvA={},tvB={};
  const displays=[{worldId,displayId:'tv-a',principal:tvA},{worldId,displayId:'tv-b',principal:tvB}];
  const config={directory,principal,actorId,worldId,displays};
  const blockDir=join(directory,'publication-blocks-'+hash(JSON.stringify([worldId,actorId])));
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined});
  const host=createAgentComputerHost(browser,{owners:[{actorId,principal},{actorId:'visitor',principal:other}],creative:true});
  const author=bindAgentCreativeTool(host,{actorId,principal});
  const drafts=bindAgentArtifactFile(host,config);
  const create=()=>createHomePublication(host,config);
  const denied=fn=>assert.rejects(fn,/PUBLICATION_FORBIDDEN/);
  let pub=await create();
  const capture=async()=>hash(Buffer.from(await (await pub.frame(tvA)).arrayBuffer()));
  const expiry=()=>Date.now()+60000;
  const write=(path,content)=>author.execute({action:'write',path,content});
  const source={path:'notice.html',stylePath:'sheet.css'};
  try{
    let version,png;
    if(phase==='publish'){
      await author.execute({action:'open'});
      await write('notes.txt','Unrelated private notes');
      await write(source.path,'<main><h1>Friday exhibition</h1></main>');
      await write(source.stylePath,'body {background-color: #123456; color: white;}');
      assert.match((await author.execute({action:'preview',...source})).text,/Friday exhibition/);
      const rendered=await author.execute({action:'frame'});
      png=hash(Buffer.from(rendered.data,'base64'));
      await write('private.html','<p>Owner-only current screen</p>');
      await author.execute({action:'preview',path:'private.html'});
      const currentFrame=async()=>(await author.execute({action:'frame'})).data;
      const privateFrame=await currentFrame(),pages=browser.contexts()[0].pages().length;
      const published=await pub.publish(principal,source);
      assert.equal(await currentFrame(),privateFrame);assert.equal(browser.contexts()[0].pages().length,pages);
      version=published.version;assert.equal(published.frameHash,png);
      await denied(()=>pub.grant(other,{version,displayId:'tv-b',expiresAt:expiry()}));
      await denied(()=>pub.grant(principal,{version,displayId:'unknown',expiresAt:expiry()}));
      await denied(()=>pub.grant(principal,{version:'0'.repeat(64),displayId:'tv-a',expiresAt:expiry()}));
      await pub.grant(principal,{version,displayId:'tv-a',expiresAt:expiry()});
      assert.equal(await capture(),png);await denied(()=>pub.frame(tvB));await denied(()=>pub.frame(principal));
      await write(source.path,'<h1>Unpublished Monday planning</h1>');await drafts.save();
      assert.match((await author.execute({action:'preview',...source})).text,/Monday planning/);
      assert.notEqual(hash(Buffer.from((await author.execute({action:'frame'})).data,'base64')),png);
      assert.equal(await capture(),png);
      await write('unsupported.html','<button>Unsupported interaction</button>');
      await assert.rejects(pub.publish(principal,{path:'unsupported.html'}),/ARTIFACT_UNSUPPORTED_PREVIEW/);
      await assert.rejects(author.execute({action:'capture',...source}),/ARTIFACT_BAD_COMMAND/);
      await author.execute({action:'close'});assert.equal(await capture(),png);
      const node=JSON.parse(await readFile(join(blockDir,version),'utf8'));
      assert.deepEqual(node.data.files.map(f=>f.path),[source.path,source.stylePath]);
      assert.equal(node.data.files[0].content,'<main><h1>Friday exhibition</h1></main>');
    }else{
      await denied(()=>pub.frame(tvA));
      await assert.rejects(pub.resume(principal,'tv-a'),/RESTORE_REQUIRED/);
      const state=await pub.restore(principal);[version]=state.versions;
      await denied(()=>pub.frame(tvA));await denied(()=>pub.resume(principal,'tv-b'));
      assert.equal((await pub.resume(principal,'tv-a')).version,version);
      png=await capture();await denied(()=>pub.frame(tvB));
      await author.execute({action:'open'});await drafts.load();
      assert.match((await author.execute({action:'read',path:source.path})).content,/Monday planning/);
      assert.equal(await capture(),png);
      await assert.rejects(createHomePublication(host,{...config,principal:other}),/BAD_CONFIG/);
      await assert.rejects(createHomePublication(host,{...config,displays:[{...displays[0],worldId:'another'}]}),/BAD_CONFIG/);
      const foreign=await createHomePublication(host,{...config,worldId:'another',displays:[]});
      assert.equal((await foreign.restore(principal)).status,'missing');
      const original=(await readdir(directory)).find(f=>f.startsWith('home-publication-'));
      const manifest=await readFile(join(directory,original));
      const foreignFile=join(directory,'home-publication-'+hash(JSON.stringify(['another',actorId]))+'.json');
      await writeFile(foreignFile,manifest);
      await assert.rejects(foreign.restore(principal),/BAD_SNAPSHOT/);foreign.close();
      const block=join(blockDir,png),bytes=await readFile(block);
      const changed=Buffer.from(bytes);changed[changed.length-1]^=1;await writeFile(block,changed);
      await assert.rejects(pub.frame(tvA),/INTEGRITY/);await assert.rejects(pub.restore(principal),/INTEGRITY/);
      await denied(()=>pub.frame(tvA));await writeFile(block,bytes);await pub.restore(principal);
      await pub.resume(principal,'tv-a');assert.equal(await capture(),png);
      await pub.grant(principal,{version,displayId:'tv-b',expiresAt:Date.now()+100});
      await new Promise(r=>setTimeout(r,150));await denied(()=>pub.frame(tvB));
      await pub.revoke(principal,'tv-a');await denied(()=>pub.frame(tvA));
      pub.close();pub=await create();await pub.restore(principal);
      await denied(()=>pub.resume(principal,'tv-a'));await denied(()=>pub.resume(principal,'tv-b'));
      await pub.grant(principal,{version,displayId:'tv-a',expiresAt:expiry()});
      await pub.withdraw(principal,version);await denied(()=>pub.frame(tvA));
      pub.close();pub=await create();assert.deepEqual((await pub.restore(principal)).versions,[]);
      await denied(()=>pub.resume(principal,'tv-a'));
    }
    console.log(JSON.stringify({pid:process.pid,version,png,browser:browser.version()}));
  }finally{pub.close();await host.close();await browser.close();}
}
