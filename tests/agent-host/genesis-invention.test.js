import {expect,it} from 'vitest';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {withResidentShiftHost} from '../../apps/life/domain/residents/ShiftHost.mjs';
import {approveLifeObject,createLifeStudioCreator} from '../../apps/agent-host/LifeStudioCreator.js';
import {shadowTheatreCandidate as example} from '../../examples/evolution/shadowTheatre.mjs';
import {ownerSnapshotFile} from '../../apps/agent-host/OwnerSnapshotFile.mjs';
import {installHeadlessAssetIO} from '../../apps/mcp-server/HeadlessAssetIO.js';
import {openScenePackage} from '../../application/scene/ScenePackage.js';
import {lifeEconomyCodec} from '../../apps/life/domain/economy/LifeEconomy.js';
import {surfaceAcousticsStateCodec} from '../../apps/life/domain/residents/ResidentSensing.mjs';

const A='life_resident_a', B='life_resident_b';
const sourceId='stuck_marker';
const publicationId='two_signal_markers';
const first=[-10.5,0,2.46], second=[-9.75,0,2.46];
const roles=['lower','upper'];
const requirement=(targetId,id=targetId)=>({id,kind:'interaction-verified',
  targetId,capability:'OPEN',source:'physical-articulation',partName:'lift'});
function candidate(){
  const recipe={...example.recipe,id:'signal_two_levels',
    description:'Present both levels of a field signal.',slots:roles,
    steps:roles.map(slot=>({slot,source:'asset',name:'open',partName:'lift'}))};
  const models=roles.map((slot,i)=>({...structuredClone(example.world.models[0]),
    id:slot,position:[i*.75,0,3],purposes:[{need:'curiosity',recipe:recipe.id,version:recipe.version,group:'levels',slot}]}));
  return {...structuredClone(example),recipe,world:{...example.world,name:'Two level signal markers',models}};
}

it('uses a real blocked resident job to invent, retrial and install a two-object skill, then saves the true result',async()=>{
  installHeadlessAssetIO();
  const directory=await mkdtemp(join(tmpdir(),'life-genesis-invention-'));
  const principal={}, reader={}, peer={};
  const disk=ownerSnapshotFile(directory,{kind:'life-resident-shifts',worldId:'genesis-invention',actorId:'owner',maxBytes:1048576});
  const old=example.world.models[0],stagePos=[-12,0,2.63];
  const obstruction={id:'vertical_stop',position:[stagePos[0],1.055,stagePos[2]],asset:{
    schema:'agentscape.asset-recipe',schemaVersion:1,id:'vertical_stop',
    parts:[{id:'limit',geometry:{type:'box',size:[.26,.10,.13]}}],
    capabilities:{level:'physical',physics:{body:'fixed',colliders:[{shape:'box',halfExtents:[.13,.05,.065]}]}}
  }};
  const oldCatalog={objects:[{...old,id:sourceId,position:stagePos},obstruction],
    recipes:[{recipe:example.recipe,criteria:[requirement('stage')]}],
    authorize:({actor,target})=>actor===A&&target===sourceId};
  const result=[],inputs=[];
  const proposal=createLifeStudioCreator({maxAttempts:2,provider:{kind:'synthetic',id:'genesis-fixture',propose(input){
    inputs.push({...input,signal:undefined});
    const next=candidate();
    if(inputs.length===1)next.recipe.steps[1].name='close';
    return next;
  }}},{allowedEnvironments:['monument-hall'],capabilities:[{source:'asset',name:'open'},{source:'asset',name:'close'}],
    criteria:roles.map(slot=>requirement(slot,'opened_'+slot)),
    cases:[{id:'short_aisle',actorPosition:[0,0,0]},{id:'shifted_aisle',offset:[4,0,0],actorPosition:[3,0,0]}]});
  let minute=0,choice=sourceId;
  const open=(catalog,serve)=>withResidentShiftHost({directory,worldId:'genesis-invention',ownerId:'owner',principal,
    grants:new Map([[reader,A],[peer,B]]),now:()=>1700000000000+minute*60000,pollMs:999999,
    autonomy:{affordances:catalog,invention:{propose:proposal,onResult:r=>result.push(r)},policy:async view=>{
      const actionId=view.actions.find(id=>id.startsWith('use:'+choice+':'));
      return {actionId:actionId??view.actions[0]};
    }}},serve);
  const persistedObject=(snapshot,id)=>snapshot.bundle.snapshot.objects.find(o=>o.id===id);
  try{
    let approved,blockedPlacement,used;
    await open(oldCatalog,async host=>{
      expect(await proposal({host,principal})).toMatchObject({status:'no-problem'});
      await expect(proposal({host,principal:peer})).rejects.toThrow();
      expect(inputs).toHaveLength(0);
      await host.wake(principal);
      const failed=host.observe(reader).autonomy.history.at(-1);
      expect(failed).toMatchObject({action:'use:'+sourceId+':'+example.recipe.id+'@1.0.0',status:'blocked',use:{verified:false}});
      expect(host.observe(peer).autonomy).toBeUndefined();

      // The autonomous cycle, not a human brief, detects the blocked need.
      for(const m of [1,2,3]){if(result.some(row=>row.status==='awaiting-approval'))break;minute=m;await host.wake(principal);}
      const produced=result.find(row=>row.status==='awaiting-approval');
      expect(produced,JSON.stringify(result.map(r=>({status:r.status,attempts:r.attempts})))).toBeDefined();
      expect(inputs).toHaveLength(2);
      expect(inputs[0].trigger.kind).not.toBe('user-request');
      for(const input of inputs){
        expect(input).not.toHaveProperty('criteria');
        expect(input).not.toHaveProperty('cases');
        expect(input).not.toHaveProperty('memory');
      }
      expect(inputs[1].feedback).toMatchObject({status:'rejected',reasons:expect.arrayContaining([expect.any(String)])});
      expect(produced.attempts.map(r=>r.status)).toEqual(['rejected','awaiting-approval']);
      expect(produced.report.trials).toHaveLength(2);
      expect(produced.report.trials.every(t=>t.passed&&t.steps.length===2&&
        t.steps.every(s=>s.outcome.physicsVerified)&&new Set(t.steps.map(s=>s.target)).size===2)).toBe(true);
      const before=await disk.read();
      expect(persistedObject(before,publicationId)).toBeUndefined();
      expect(persistedObject(before,publicationId+'_upper')).toBeUndefined();
      const approval={id:publicationId,position:first,expectedDigest:produced.report.digest,
        authorize:()=>true,allowUse:({actor})=>actor===A};
      await expect(approveLifeObject(produced.report,{...approval,authorize:()=>false})).rejects.toThrow('SKILL_TRIAL_APPROVAL_DENIED');
      await expect(approveLifeObject(produced.report,{...approval,expectedDigest:'0'.repeat(64)})).rejects.toThrow('SKILL_TRIAL_DIGEST_MISMATCH');
      expect(await disk.read()).toEqual(before);
      approved=await approveLifeObject(produced.report,approval);
      // The first member fits in the entrance; the second overlaps its jamb.
      blockedPlacement=await approveLifeObject(produced.report,{...approval,position:[-6.3,0,2.03]});
      expect(approved.objects.map(o=>[o.id,o.position])).toEqual([[publicationId,first],[publicationId+'_upper',second]]);
    });
    const last=minute;
    await open(oldCatalog,async host=>{minute=last+1;await host.wake(principal);});
    expect(inputs).toHaveLength(2); // Reservation survives closing the host.
    const beforeInstall=await disk.read();
    await expect(open(blockedPlacement,()=>{throw Error('Partially installed work');}))
      .rejects.toMatchObject({code:'LIFE_INSTALLATION_PLACEMENT_BLOCKED',details:{id:publicationId+'_upper'}});
    expect(await disk.read()).toEqual(beforeInstall);
    choice=publicationId;
    await open(approved,async host=>{
      const installed=await disk.read();
      expect(installed.installations.map(o=>[o.id,o.group,o.slot])).toEqual(
        [[publicationId,publicationId,'lower'],[publicationId+'_upper',publicationId,'upper']]);
      expect(persistedObject(installed,publicationId)?.purposes[0]).toMatchObject({slot:'lower',group:publicationId});
      expect(persistedObject(installed,publicationId+'_upper')?.purposes[0]).toMatchObject({slot:'upper',group:publicationId});
      minute=60;await host.wake(principal);
      used=host.observe(reader).autonomy.history.at(-1);
      expect(used,JSON.stringify(used)).toMatchObject({action:'use:'+publicationId+':signal_two_levels@1.0.0:'+publicationId+'_upper',
        status:'verified',use:{verified:true}});
      expect(new Set(used.use.jobs).size).toBe(2);
      expect(host.observe(peer).autonomy).toBeUndefined();
    });
    await open(approved,async host=>{
      expect(host.observe(reader).autonomy.history.at(-1)).toEqual(used);
      await host.wake(principal);
      expect(host.observe(reader).autonomy.history.at(-1)).toEqual(used);
    });
    const state=await disk.read();
    const scene=await openScenePackage(state.bundle,{extensionCodecs:[lifeEconomyCodec,surfaceAcousticsStateCodec]});
    try{
      const coordinates=[];
      for(const id of [publicationId,publicationId+'_upper']){
        const action=scene.inspect(id,{actor:A}).actions.find(a=>a.action==='open'&&a.partName==='lift');
        expect(action.state.coordinate).toBeGreaterThan(.35);
        coordinates.push(action.state.coordinate);
      }
      console.info('genesis-invention-proof',JSON.stringify({targets:approved.objects.map(o=>o.id),coordinates,
        jobs:used.use.jobs,proposalRounds:inputs.length,secondMemberRollback:true,independentLayouts:2}));
    }finally{scene.close();}
    expect(inputs).toHaveLength(2);
  }finally{await rm(directory,{recursive:true,force:true});}
},90000);
