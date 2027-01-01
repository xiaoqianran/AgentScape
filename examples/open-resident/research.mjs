// Offline protocol exercise. The policies are fixtures, not language models;
// the scene, resident views, joints, evidence, grants and checkpoints are real.
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';
import {withResidentShiftHost} from '../../apps/life/domain/residents/ShiftHost.mjs';
import {installHeadlessAssetIO} from '../../apps/mcp-server/HeadlessAssetIO.js';
import {lifeModelPolicy} from '../../apps/agent-host/LifeModelPolicy.js';
import {shadowTheatreCandidate} from '../evolution/shadowTheatre.mjs';
import {compileSkillRecipe} from '../../application/skills/SkillRecipe.js';
import {recipeIdentity} from '../../apps/life/domain/residents/ResidentInstallations.mjs';

// The optional measured-goal pair differs in only the first device's actual
// actuator travel. The existing authored goal, labels, layout, grants and
// resident policies are identical. No study or expected answer is seeded.
export function researchScenario({goalScenario}={}){
  if(goalScenario!==undefined&&!['problem','control'].includes(goalScenario))throw Error('LIFE_GOAL_SCENARIO_INVALID');
  const a='life_resident_a',source=shadowTheatreCandidate.world.models[0],
    recipe=structuredClone(shadowTheatreCandidate.recipe),criteria=[{id:'working_aperture',kind:'interaction-verified',
      targetId:'stage',partName:'lift',source:'physical-articulation',capability:'OPEN'}];
  const ids=['unit_7f18','unit_22be','unit_51fd','unit_98ac'];
  const objects=[[-11.8,2.46],[-10.25,2.46],[10.2,2.46],[11.75,2.46]].map(([x,z],i)=>{
    const asset=structuredClone(source.asset);
    if(i===3||i===0&&goalScenario==='problem')asset.motions[0].open=.11;
    return {id:goalScenario?ids[i]:'unit_'+crypto.randomUUID().slice(0,8),asset,position:[x,0,z],
      ...(goalScenario&&i===0?{purposes:structuredClone(source.purposes)}:{})};
  });
  const affordances={objects,recipes:goalScenario?[{recipe,criteria}]:[],authorize:({actor,target})=>objects.slice(actor===a?0:2,actor===a?2:4).some(o=>o.id===target),
    allowPart:()=>true};
  const commitments=goalScenario?[{id:'working_aperture',recipeSha256:recipeIdentity(compileSkillRecipe(recipe,criteria)).sha256,
    requiredCheck:'working_aperture',min:.35,max:.48,days:1}]:undefined;
  return {objects,affordances,commitments};
}
export async function researchExample({live=false,goalScenario}={}){
  if(goalScenario&&!live)throw Error('Use the offline motivation comparison test, or opt in with --live.');
  installHeadlessAssetIO();
  const directory=await mkdtemp(join(tmpdir(),'resident-research-'));
  const principal={},readerA={},readerB={},player={},a='life_resident_a',b='life_resident_b';
  const {affordances,commitments}=researchScenario({goalScenario});
  const grants=new Map([[readerA,a],[readerB,b]]);
  const question='Can a short action sequence produce a repeatable positive displacement?';
  const select=view=>view.exploration.visible.filter(o=>o.operations?.length).sort((a,b)=>a.position[0]-b.position[0]);
  const step=o=>{
    const op=o.operations.find(s=>s.name==='open'&&s.joint==='prismatic'&&Number.isFinite(s.coordinate));
    assert.ok(op);return {target:o.id,partName:op.partName,name:op.name};
  };
  const wait={actionId:'wait'};
  let minute=0,review='wait',seen,blockedSource;
  const policy=view=>{
    const {research}=view.exploration,available=select(view);
    if(!view.history.length)return {trySteps:available.map(step)};
    if(!research.question){
      const e=view.history.findLast(e=>e.status==='blocked'&&e.action==='experiment');
      assert.ok(e,'Need a real blocked experiment');
      blockedSource=e.minute;
      return {...wait,study:{fromMinute:e.minute,question}};
    }
    if(!research.findings.length)return {trySteps:[step(available[0])],learnAs:'lift once',
      publish:{step:0,joint:'prismatic',minDelta:.25}};
    // A cannot certify their own result, even using a second authorized target.
    return available.length?{retest:research.findings[0].id,targets:[available.at(-1).id]}:wait;
  };
  const peerPolicy=view=>{
    const {research}=view.exploration,available=select(view);
    assert.ok(!JSON.stringify(view).includes(question),'Private inquiry leaked to peer');
    const paper=research.findings[0];if(!paper||review==='wait')return wait;
    seen=paper.status;
    if(review==='return')return {moveTo:[11,5]};
    if(review==='face')return {moveTo:[11,3.6]};
    const target=review==='confirm'?available[0]:available.at(-1);
    assert.ok(target,'Peer cannot see an authorized test target');
    return {retest:paper.id,targets:[target.id]};
  };
  let policies;
  const open=serve=>withResidentShiftHost({directory,worldId:'research',ownerId:'owner',principal,playerPrincipal:player,grants,
    now:()=>1700000000000+minute*60000,pollMs:999999,autonomy:{policy:policies[0],openEnded:true,research:{peerPolicy:policies[1]},affordances,...(commitments?{commitments}:{})}},serve);
  const wake=async(host,at,phase)=>{minute=at;review=phase;await host.wake(principal);return host.observe(principal);};
  try{
    if(live){
      const limit=Number(process.env.LIFE_LIVE_MAX_REQUESTS??16);
      if(!Number.isSafeInteger(limit)||limit<1||limit>32)throw Error('LIFE_LIVE_MAX_REQUESTS must be 1–32');
      let requests=0;
      const request=(url,options)=>{
        if(requests>=limit)throw Error('LIFE_LIVE_REQUEST_LIMIT');
        requests++;return fetch(url,options);
      };
      policies=[lifeModelPolicy(process.env,undefined,request),lifeModelPolicy(process.env,undefined,request)];
      // Explicit CLI opt-in only. No staged decisions or forced publication.
      const turns=[];
      for(const start of [0,1440])await open(async host=>{
        for(let t=0;t<4&&requests<limit;t++){
          const s=await wake(host,start+60*t,'free');
          const at=s.gameMinute,result=state=>{
            const outcome=state?.history.at(-1);
            return outcome?.minute===at?outcome:null;
          },rejection=state=>state?.lastProposalRejection?.minute===at?state.lastProposalRejection:null;
          turns.push({minute:at,A:result(s.autonomy),B:result(s.peerState),
            ARejection:rejection(s.autonomy),BRejection:rejection(s.peerState)});
        }
      });
      const state=await open(host=>host.observe(principal));
      return {policy:'configured language model',...(goalScenario?{goalScenario}:{}),requests,turns,
        goals:state.autonomy.commitments?.entries??[],trials:state.research?.trials??[],
        questions:state.research?.questions??[],findings:state.research?.findings??[]};
    }
    policies=[policy,peerPolicy];
    await open(async host=>{
      const start=await wake(host,0,'wait');
      assert.equal(start.autonomy.history.at(-1).status,'blocked');
      const after=await wake(host,10,'wait');
      assert.equal(after.research.questions[0].origin.minute,blockedSource);
      assert.equal(after.research.findings.length,0);
    });
    let proof;
    await open(async host=>{
      const first=await wake(host,1440,'wait');
      const paper=first.research.findings[0];
      assert.ok(paper?.demonstration.jobs.length,'No solver-verified candidate');
      assert.equal(paper.question.minute,10);
      assert.equal(paper.demonstration.actor,a);
      assert.equal(paper.replication,undefined);
      assert.equal(host.observe(readerB).research.findings[0].status,'candidate');
      assert.deepEqual(host.observe(player).knowledge,[]);
      const independent=await wake(host,1500,'confirm');
      assert.equal(seen,'candidate');
      assert.equal(independent.autonomy.history.at(-1).source,'fallback');
      proof=independent.research.findings[0];
      assert.ok(proof.replication,'New independent execution is required');
      assert.equal(proof.replication.actor,b);
      assert.notEqual(proof.replication.targets[0],proof.demonstration.targets[0]);
      assert.notEqual(proof.replication.jobs[0],proof.demonstration.jobs[0]);
      assert.equal(host.observe(readerA).research.findings[0].status,'reproduced');
    });
    await open(async host=>{
      assert.deepEqual(host.observe(principal).research.findings[0],proof);
      await wake(host,1560,'return');
      await wake(host,1620,'face');
      const after=await wake(host,1680,'challenge');
      assert.equal(seen,'reproduced');
      proof=after.research.findings[0];
      assert.ok(proof.counterexample,'Short-stroke machine must contradict the prediction');
      assert.notEqual(proof.counterexample.targets[0],proof.replication.targets[0]);
      assert.equal(host.observe(readerB).research.findings[0].status,'disputed');
      assert.equal(host.observe(player).research,undefined);
      assert.equal(host.observe(player).knowledge[0].status,'disputed');
      assert.ok(!JSON.stringify(host.observe(readerB).research).includes(proof.demonstration.targets[0]));
    });
    await open(host=>assert.ok(host.observe(principal).research.findings[0].counterexample));
    return {policy:'offline deterministic',firstBlocked:blockedSource,questionAt:proof.question.minute,
      finding:proof.id,prediction:proof.prediction,
      trials:Object.fromEntries(['demonstration','replication','counterexample'].map(k=>[k,proof[k]])),status:'disputed'};
  }finally{await rm(directory,{recursive:true,force:true});}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)
  console.log(JSON.stringify(await researchExample({live:process.argv.includes('--live'),
    goalScenario:process.argv.includes('--goal-gap')?'problem':process.argv.includes('--goal-control')?'control':undefined}),null,2));
