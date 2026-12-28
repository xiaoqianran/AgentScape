import {expect,it} from 'vitest';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {withResidentShiftHost} from '../../apps/life/domain/residents/ShiftHost.mjs';
import {approveLifeObject,createLifeStudioCreator} from '../../apps/agent-host/LifeStudioCreator.js';
import {shadowTheatreCandidate as candidate} from '../../examples/evolution/shadowTheatre.mjs';
import {ownerSnapshotFile} from '../../apps/agent-host/OwnerSnapshotFile.mjs';
import {installHeadlessAssetIO} from '../../apps/mcp-server/HeadlessAssetIO.js';
import {openScenePackage} from '../../application/scene/ScenePackage.js';
import {lifeEconomyCodec} from '../../apps/life/domain/economy/LifeEconomy.js';

const member='life_resident_b';
const effect={policyId:'curtain_call',requiredCheck:'raised',enjoymentDelta:7};
const plan={allowedEnvironments:['monument-hall'],capabilities:[{source:'asset',name:'open'}],
  criteria:[{id:'raised',kind:'interaction-verified',targetId:'stage',capability:'OPEN',source:'physical-articulation',partName:'lift'}],
  cases:[{id:'aisle',offset:[0,0,0],actorPosition:[0,0,0]},{id:'wing',offset:[4,0,0],actorPosition:[1,0,0]}]};
function stopAt([x,,z]){
  return {id:'travel_stop',position:[x,1.055,z],asset:{schema:'agentscape.asset-recipe',schemaVersion:1,id:'travel_stop',
    parts:[{id:'stop',geometry:{type:'box',size:[.26,.10,.13]}}],capabilities:{level:'physical',
      physics:{body:'fixed',colliders:[{shape:'box',halfExtents:[.13,.05,.065]}]}}}};
}

it.each([
  ['stall_east',[12,0,2.63],'reward'],['stall_west',[11.65,0,2.35],'no-policy'],
  ['blocked_stall',[12,0,2.63],'blocked']
])('independently approves and discovers new resident creation %s (%j, %s)',async(id,position,mode)=>{
  installHeadlessAssetIO();
  const directory=await mkdtemp(join(tmpdir(),'life-creator-')),principal={},peer={};
  const disk=ownerSnapshotFile(directory,{kind:'life-resident-shifts',worldId:id,actorId:'owner',maxBytes:1048576});
  let minute=0,permitted=true,catalog,event,settledEnjoyment;
  const run=(policy,affordances,serve)=>withResidentShiftHost({directory,worldId:id,ownerId:'owner',principal,
    grants:new Map([[peer,member]]),now:()=>1700000000000+minute*60000,pollMs:999999,
    autonomy:{policy,peerProfile:{curiosity:100,music:0,sociability:0},affordances}},serve);
  const create=createLifeStudioCreator({provider:{kind:'synthetic',id:'paper-artist-fixture',propose:input=>{
    expect(input).not.toHaveProperty('cases');expect(input).not.toHaveProperty('criteria');
    return structuredClone(candidate);
  }}},plan);
  try{
    await run(async()=>({actionId:'creation_studio'}),mode==='blocked'?{objects:[stopAt(position)],recipes:[],authorize:()=>false}:undefined,async host=>{
      await host.wake(principal);
      const result=await create({host,principal,id:'paper-theatre-brief',summary:'Create a physical stage that raises a paper silhouette.'});
      expect(result.status,JSON.stringify(result.attempts)).toBe('awaiting-approval');
      expect(result.report.trials.map(t=>[t.case.id,t.passed])).toEqual([['aisle',true],['wing',true]]);
      const options={id,position,expectedDigest:result.report.digest,authorize:()=>true,
        allowUse:({actor})=>actor===member&&permitted,effect};
      await expect(approveLifeObject(result.report,{...options,authorize:()=>false})).rejects.toThrow('SKILL_TRIAL_APPROVAL_DENIED');
      await expect(approveLifeObject(result.report,{...options,effect:{...effect,target:'other'}})).rejects.toThrow('INVALID_RESIDENT_EFFECT_POLICY');
      await expect(approveLifeObject(result.report,{...options,effect:{...effect,requiredCheck:'fake'}})).rejects.toThrow('INVALID_RESIDENT_EFFECT_POLICY');
      catalog=await approveLifeObject(result.report,options);
      expect(catalog.installation.need).toBe('curiosity');
    });
    if(mode==='no-policy'){
      // The saved object cannot restore a withdrawn benefit policy on reopen.
      await run('duo',catalog,async()=>{});
      catalog={recipes:catalog.recipes,authorize:({actor})=>actor===member&&permitted};
    }
    // Native duo policy gets actor-scoped visible objects, not a supplied action/target.
    await run('duo',catalog,async host=>{
      // Curiosity can make B visit the workshop first. Do not override that
      // choice or supply a target; evaluate the next ordinary decision there.
      let state=host.observe(peer).peerState,before=state.enjoyment;
      for(let turn=0;turn<3;turn++){
        before=state.enjoyment;minute=turn*60;await host.wake(principal);
        state=host.observe(peer).peerState;event=state.history.at(-1);
        if(event?.action.startsWith('use:'))break;
      }
      expect(event,JSON.stringify(event)).toMatchObject({action:'use:'+id+':reveal_silhouette@1.0.0',
        status:mode==='blocked'?'blocked':'verified',use:{verified:mode!=='blocked'}});
      if(mode==='reward')expect(event.use.effect).toMatchObject({actual:7,policyId:effect.policyId,jobId:event.use.jobs[0],before,after:before+7});
      else expect(event.use.effect).toBeUndefined();
      settledEnjoyment=before+(mode==='reward'?7:0);expect(state.enjoyment).toBe(settledEnjoyment);
    });
    const record=await disk.read();
    expect(record.installations[0]).toMatchObject({id,need:'curiosity'});
    expect(record.installations[0]).not.toHaveProperty('effect');
    const scene=await openScenePackage(record.bundle,{extensionCodecs:[lifeEconomyCodec]});
    try{
      const item=scene.inspect(id,{actor:member});expect(item.purposes).toEqual(candidate.world.models[0].purposes);
      const q=item.actions.find(a=>a.partName==='lift'&&a.action==='open').state.coordinate;
      if(mode==='blocked')expect(q).toBeLessThan(.20);else expect(q).toBeGreaterThan(.35);
      console.info('paper-stage-proof',JSON.stringify({id,mode,minute:event.minute,q,delta:event.use.effect?.actual??0,
        job:event.use.jobs?.[0]??null,receipt:event.status,worlds:plan.cases.map(c=>c.id)}));
    }finally{scene.close();}
    await run('duo',catalog,async host=>{
      await host.wake(principal);expect(host.observe(peer).peerState.history.at(-1)).toEqual(event);
      expect(host.observe(peer).peerState.enjoyment).toBe(settledEnjoyment);
    });
    permitted=false;minute+=240;
    await run('duo',catalog,async host=>{
      await host.wake(principal);const recent=host.observe(peer).peerState.history;
      expect(recent.filter(e=>e.action===event.action)).toHaveLength(1);
      expect(recent.at(-1).use?.effect).toBeUndefined();
    });
  }finally{await rm(directory,{recursive:true,force:true});}
},60000);
