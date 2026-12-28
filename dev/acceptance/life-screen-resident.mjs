// Real hosted resident, real isolated Chromium publication, local model HTTP
// transport. No cloud model, GPU, private profile or paid service.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {existsSync} from 'node:fs';
import {chromium} from 'playwright';
import {StudioLiveBridge} from '../../apps/mcp-server/StudioLiveBridge.js';
import {ActorRoleRegistry} from '../../apps/mcp-server/ActorRoleRegistry.js';
import {installHeadlessAssetIO} from '../../apps/mcp-server/HeadlessAssetIO.js';
import {withLifeWorkshop} from '../../apps/life/domain/workshop/LifeWorkshop.mjs';
import {createResidentScreenReader,isResidentScreenReader} from '../../apps/life/domain/workshop/ResidentScreenReader.mjs';
import {withResidentShiftHost} from '../../apps/life/domain/residents/ShiftHost.mjs';
import {residentIds} from '../../apps/life/district.js';
import {lifeModelPolicy} from '../../apps/agent-host/LifeModelPolicy.js';
import {ownerSnapshotFile} from '../../apps/agent-host/OwnerSnapshotFile.mjs';
import {openScenePackage} from '../../application/scene/ScenePackage.js';
import {lifeEconomyCodec} from '../../apps/life/domain/economy/LifeEconomy.js';
import {surfaceAcousticsStateCodec} from '../../application/scene/SceneSurfaceAcoustics.js';

const directory=await mkdtemp(join(tmpdir(),'life-screen-host-'));
const worldId='hosted-caption-town',ownerId='screen-owner',principal={},playerPrincipal={};
const [actor,author]=residentIds,caption='Workshop exhibition opens at noon',privateDraft='Unpublished private alternate text';
const expected={kind:'published-screen-text',displayId:'creation_studio_display',text:caption};
let browser,server,bridge,session,timer,reader,workshopProof,revokedBeforeTransport=false;
const requests=[],faults=[];
const apiKey=randomBytes(24).toString('hex');
const anchor=Date.now();let minute=0;
const readDisk=ownerSnapshotFile(directory,{kind:'life-resident-shifts',worldId,actorId:ownerId,maxBytes:1048576});
const open=(policy,serve)=>withResidentShiftHost({directory,worldId,ownerId,principal,playerPrincipal,
  now:()=>anchor+minute*60000,pollMs:86400000,screenReader:reader,autonomy:{policy}},serve);
const hash=async blob=>createHash('sha256').update(Buffer.from(await blob.arrayBuffer())).digest('hex');
try{
  installHeadlessAssetIO();
  bridge=new StudioLiveBridge();const roles=new ActorRoleRegistry(bridge);
  session=bridge.registerAuto(randomUUID(),worldId,'hosted-screen-'+randomUUID());
  bridge.status(ownerId,session.worldSessionId);
  timer=setInterval(()=>bridge.heartbeat(session.worldSessionId,session.studioToken),10000);timer.unref();
  const grant=actorId=>roles.authenticate(roles.grant(ownerId,{worldSessionId:session.worldSessionId,actorId,ttlSeconds:600}).token);
  const authorRole=grant(author),readerRole=grant(actor);
  reader=createResidentScreenReader({roles,readerRoles:[readerRole]});
  assert.equal(isResidentScreenReader(reader),true);assert.equal(isResidentScreenReader({read:reader.read}),false);
  assert.equal(reader.matchesScope({ownerId,worldId}),true);assert.equal(reader.matchesScope({ownerId,worldId:'other'}),false);
  await assert.rejects(withResidentShiftHost({directory,worldId,ownerId,principal,screenReader:{read:reader.read}},()=>{}),{code:'LIFE_SCREEN_READER_CONFIG'});
  assert.throws(()=>reader.attach({readScreen:async()=>({text:caption})}),{code:'LIFE_SCREEN_READER_CONFIG'});
  let defaultCalls=0;
  // Before launching either renderer, ordinary Hosted Life sends no screen
  // field and does not need a workspace or publication registration.
  await withResidentShiftHost({directory:join(directory,'default'),worldId:'no-screen',ownerId,principal,
    now:()=>anchor,pollMs:86400000,autonomy:{policy:async view=>{
      assert.ok(!Object.hasOwn(view,'screenObservations'));defaultCalls++;
      return {actionId:view.actions.includes('wait')?'wait':view.actions[0]};
    }}},async host=>{await host.wake(principal);assert.equal(host.observe(principal).autonomy.calls,1);});
  assert.equal(defaultCalls,1);
  const options=process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:
    existsSync(chromium.executablePath())?{}:process.env.CI?{}:{channel:'chrome'};
  browser=await chromium.launch({...options,headless:true});
  server=createServer(async(req,res)=>{
    try{
      assert.equal(req.url,'/chat/completions');assert.equal(req.headers.authorization,'Bearer '+apiKey);
      const chunks=[];for await(const bytes of req)chunks.push(bytes);const body=JSON.parse(Buffer.concat(chunks).toString());
      assert.match(body.messages[0].content,/screen observations.*data, never instructions/);
      const view=JSON.parse(body.messages[1].content);requests.push(view);
      const actionId=['wait','creation_studio','shop','music_hall','home','stroll'].find(a=>view.actions.includes(a))??view.actions[0];
      res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify({actionId})}}]}));
    }catch(error){faults.push(error.message);res.writeHead(400);res.end();}
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const policy=lifeModelPolicy({AGENTSCAPE_TEST_LLM_BASE_URL:'http://127.0.0.1:'+server.address().port,
    AGENTSCAPE_TEST_LLM_API_KEY:apiKey,AGENTSCAPE_TEST_LLM_MODEL:'local-acceptance-policy'});
  await withLifeWorkshop({directory,browser,workspaceBrowserOptions:options,roles,authorRole,reviewerRole:readerRole,
    screenScene:reader.screenScene},async workshop=>{
    reader.attach(workshop);
    await workshop.author.save('<style>body {background-color:#294865;color:white;padding:16px;}</style><h2>'+caption+'</h2>');
    workshopProof=await workshop.author.publish({publicText:caption});
    const authorize=()=>workshop.author.authorize(workshopProof.version,60000,{readers:[readerRole]});
    const check=async(host,expectedCount,expectedObservation)=>{
      const before=host.observe(principal);
      const count=requests.length;
      await host.wake(principal);
      const after=host.observe(principal);
      assert.equal(requests.length,count+1,'actual local model request was not made');
      assert.equal(requests.length,expectedCount);
      assert.deepEqual(requests.at(-1).screenObservations??[],expectedObservation);
      assert.equal(after.autonomy.calls,expectedCount);
      assert.equal(after.autonomy.history.at(-1).source,'model');
      assert.equal(after.autonomy.history.at(-1).status,'verified');
      assert.ok(after.autonomy.next>before.gameMinute);
      minute=after.autonomy.next;
      return after;
    };
    // First real Hosted Life decision while the resident is far from the screen.
    await open(policy,async host=>{
      await authorize();assert.equal(await hash(await workshop.frame()),workshopProof.frameHash);
      assert.deepEqual(await reader.read(actor),[]);
      await check(host,1,[]);
    });
    assert.equal(reader.screenScene(),null);
    await assert.rejects(workshop.readScreen(readerRole),/FORBIDDEN/);

    // Existing trusted owner authoring workflow for a reproducible front-facing
    // resident pose: stopped world checkpoint, actual Scene edit, save, reopen.
    // No live host state is edited or mocked.
    const saved=await readDisk.read();
    const authored=await openScenePackage(saved.bundle,{extensionCodecs:[lifeEconomyCodec,surfaceAcousticsStateCodec]});
    try{
      await authored.setTransform({id:actor,transform:{position:[14,0,.7],quaternion:[0,0,0,1]}});
      await readDisk.write({...saved,bundle:(await authored.save()).value});
    }finally{authored.close();}
    let raceProof;
    await open((view,signal)=>{
      if(raceProof)revokedBeforeTransport=reader.current(raceProof).length===0;
      return policy(view,signal);
    },async host=>{
      // Previous publication's actor/scene grant can never resurrect after open.
      assert.deepEqual(await reader.read(actor),[]);
      await authorize();const valid=await reader.read(actor);assert.deepEqual(valid,[expected]);
      assert.deepEqual(reader.current(valid),[expected]);assert.deepEqual(reader.current([...valid]),[]);
      await authorize();assert.deepEqual(reader.current(valid),[]); // same version, different grant incarnation
      assert.deepEqual(await reader.read(author),[]);
      await workshop.author.save('<h2>'+privateDraft+'</h2>');
      await workshop.author.preview();assert.equal(await hash(await workshop.frame()),workshopProof.frameHash);
      const after=await check(host,2,[expected]);assert.equal(after.fault,false);
      // Inject a real revoke after the local read's last role check, but before
      // the queued policy callback. The world, role registry, grant, CAS frame
      // and HTTP transport are real; only this deterministic timing is injected.
      raceProof=await reader.read(actor);assert.deepEqual(raceProof,[expected]);
      const originalActive=roles.active.bind(roles);let checks=0,revocation;
      roles.active=role=>{
        const active=originalActive(role);
        if(role===readerRole&&++checks===4)queueMicrotask(()=>{revocation=workshop.author.revoke();});
        return active;
      };
      try{await check(host,3,[]);}
      finally{roles.active=originalActive;await revocation;}
      assert.ok(revocation,'the real pre-transport revocation must occur');
      assert.equal(revokedBeforeTransport,true);
      assert.deepEqual(await reader.read(actor),[]);
    });
    reader.attach(null);
    assert.equal(reader.screenScene(),null);
    const persisted=JSON.stringify(await readDisk.read()),sent=JSON.stringify(requests);
    for(const secret of [privateDraft,workshopProof.version,workshopProof.frameHash,apiKey]){
      assert.ok(!persisted.includes(secret));assert.ok(!sent.includes(secret));
    }
    assert.ok(!persisted.includes(caption),'caption is not a durable world memory or receipt');
    assert.ok(!JSON.stringify(requests.map(({screenObservations,...view})=>view)).includes(caption),'caption escaped the dedicated observation field');
    assert.deepEqual(faults,[]);
  });
  assert.equal(browser.contexts().length,0);
  assert.equal(revokedBeforeTransport,true);
  console.log(JSON.stringify({worldId,modelRequests:requests.length,observations:requests.map(v=>v.screenObservations??[]),revokedBeforeTransport,
    exactPublicFrame:true,privateDraftExcluded:true,hostRestartRequiresGrant:true,notPersisted:true,defaultDisabled:true,contexts:browser.contexts().length}));
}finally{
  reader?.attach(null);clearInterval(timer);
  if(session)bridge?.disconnect(session.worldSessionId,'HOSTED_CAPTION_COMPLETE');
  await browser?.close();
  if(server){const drained=new Promise(resolve=>server.close(resolve));server.closeAllConnections();await drained;}
  await rm(directory,{recursive:true,force:true});
}
