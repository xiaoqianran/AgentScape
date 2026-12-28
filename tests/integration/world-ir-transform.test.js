import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {it,expect} from 'vitest';
import {skillValidator} from '../../application/skills/SkillInputContract.js';
import {normalizeWorldIR} from '../../modules/world/spec/WorldIR.js';
import {WORLD_IR_TOOL_SCHEMA,WORLD_PLANNER_PROPOSAL_SCHEMA} from '../../modules/world/spec/WorldIRToolSchema.js';
import {WORLD_REVISION_EDIT_TOOL_SCHEMA} from '../../modules/world/spec/WorldRevision.js';
import {compileWorldIR,projectWorldIRToWorldSpec} from '../../modules/world/compiler/WorldCompilation.js';

const quaternion=[0,Math.SQRT1_2,0,Math.SQRT1_2];
const ir=transform=>({schema:'agentscape.world-ir',schemaVersion:1,revision:{id:'r1'},provenance:{source:'fixture'},
  intent:{name:'Pose world'},entities:[{id:'table',asset:{assetId:'table'},transform}]});
it('shares normalized uniform pose constraints without turning absent position into the origin',()=>{
  const normalized=normalizeWorldIR(ir({quaternion,scale:1.25}));
  expect(normalized.entities[0].transform).toEqual({quaternion,scale:1.25});
  expect(compileWorldIR(normalized).entities[0]).toMatchObject({quaternion,scale:1.25});
  expect(compileWorldIR(normalized).entities[0]).not.toHaveProperty('position');
  expect(()=>projectWorldIRToWorldSpec(normalized)).toThrowError(expect.objectContaining({code:'WORLD_IR_COMPATIBILITY_UNSUPPORTED'}));
  for(const transform of [{quaternion:[0,0,0,0]},{quaternion:[0,0,0,2]},{scale:[1,2,1]},{scale:0},{scale:21},{position:[0,Infinity,0]}])
    expect(()=>normalizeWorldIR(ir(transform))).toThrowError(expect.objectContaining({code:'WORLD_IR_TRANSFORM_INVALID'}));
  expect(normalizeWorldIR(ir({position:[1,2,3]})).entities[0].transform).toEqual({position:[1,2,3]});
  for(const schema of [WORLD_IR_TOOL_SCHEMA,WORLD_PLANNER_PROPOSAL_SCHEMA])
    expect(schema.properties.entities.items.properties.transform.properties).toMatchObject({
      quaternion:{minItems:4,maxItems:4},scale:{minimum:.05,maximum:20}
    });
  const validate=skillValidator(WORLD_IR_TOOL_SCHEMA.properties.entities.items.properties.transform);
  expect(validate({quaternion,scale:1.25})).toBe(true);
  expect(validate({scale:[1,2,1]})).toBe(false);
  expect(validate({quaternion:[0,0,1]})).toBe(false);
  const validateEdit=skillValidator(WORLD_REVISION_EDIT_TOOL_SCHEMA);
  expect(validateEdit({kind:'set-transform',entityId:'table',transform:{scale:1.5}})).toBe(true);
  expect(validateEdit({kind:'set-transform',entityId:'table',transform:{}})).toBe(false);
});

it('plans, commits, revises and reopens a real solver-backed transformed world with no Three import',async()=>{
  await promisify(execFile)(process.execPath,['--input-type=module','-e',`
    import assert from 'node:assert/strict';
    import {assertNoThreeImports,assertRestoredObjects} from './sdk/runtime/test/forbid-three.mjs';
    const {createHeadlessWorld}=await import('./sdk/runtime/src/index.js');
    const {createRapierPhysics}=await import('./sdk/runtime/src/rapier.js');
    const {createRecastNavigation}=await import('./sdk/runtime/src/recast.js');
    const {WorldBuilder}=await import('./modules/world/build/WorldBuilder.js');
    const {createBlankHeadlessWorld}=await import('./modules/world/runtime/HeadlessHost.js');
    const {buildWorldRevisionContext,createWorldRevisionProposal}=await import('./modules/world/spec/WorldRevision.js');
    const {compileValidationFindings}=await import('./modules/world/verification/Finding.js');
    const options={physicsFactory:createRapierPhysics,navigationBackendFactory:createRecastNavigation};
    const world=createHeadlessWorld(options),reopened=createHeadlessWorld(options);
    const obstructed=createHeadlessWorld({...options,environmentFactory(){
      const env=createBlankHeadlessWorld();
      const colliders=[...env.colliders,{shape:'box',halfExtents:[.4,.4,.08],translation:[0,1,1.1]}];
      return {...env,colliders,navigationColliders:colliders};
    }});
    const q=[0,Math.SQRT1_2,0,Math.SQRT1_2];
    const plan={schema:'agentscape.world-ir',schemaVersion:1,revision:{id:'pose-r1'},provenance:{source:'fixture'},
      intent:{name:'Pose world'},entities:[
        {id:'table',asset:{assetId:'table'},transform:{position:[3,0,0],quaternion:q,scale:1.25}},
        {id:'cup',asset:{assetId:'cup'},transform:{position:[-3,.01,0],scale:.75}}
      ],spatial:{relations:[{subject:'cup',predicate:'ON',object:'table',surfaceId:'top'}]},acceptance:[{id:'support',kind:'relation-exists',subject:'cup',predicate:'ON',object:'table'}]};
    const close=(a,b,tol=1e-5)=>assert.ok(a.every((v,i)=>Math.abs(v-b[i])<tol),JSON.stringify({a,b}));
    try{
      await world.init(); const builder=new WorldBuilder(world);const built=await builder.run(plan);
      assert.notEqual(built.status,'world-rejected',JSON.stringify(built.admission));
      close(world.physics.getRotation('table'),q);
      assert.equal(world.store.get('table').physicsScale,1.25);
      assert.equal(world.store.get('cup').physicsScale,.75);
      const body=world.physics.entries.get('table').body;
      const collider=world.physics.backend.colliderSnapshot(world.physics.backend.colliders(body)[0]);
      const expected=world.store.get('table').manifest.physics.colliders[0].halfExtents.map(x=>x*1.25);
      close([collider.shape.halfExtents.x,collider.shape.halfExtents.y,collider.shape.halfExtents.z],expected);
      assert.equal(world.spatial.supportGeometry('cup','table',{surfaceId:'top'}).supported,true);
      const snapshot=world.snapshot();
      await reopened.init();await reopened.restore(snapshot);
      assertRestoredObjects(reopened.snapshot().objects,snapshot.objects);
      close(reopened.physics.getRotation('table'),q);
      assert.equal(reopened.store.get('table').physicsScale,1.25);
      const base=built.pipeline.state.artifacts.worldIR;
      const findings=compileValidationFindings({hard:[{code:'P_OVERLAP',object:'table'}]},{worldRevisionId:base.revision.id});
      const context=buildWorldRevisionContext(base,findings);
      assert.throws(()=>createWorldRevisionProposal(context,{nextRevisionId:'denied',edits:[{kind:'set-transform',entityId:'cup',transform:{scale:1.5}}]}),{code:'WORLD_REVISION_SCOPE_VIOLATION'});
      const proposal=createWorldRevisionProposal(context,{nextRevisionId:'pose-r2',edits:[{kind:'set-transform',entityId:'table',transform:{scale:1.5,quaternion:[0,0,0,1]}}]});
      const revised=await builder.recompile({baseWorldIR:base,proposal,acceptChangedPlan:true});
      assert.notEqual(revised.status,'world-rejected',JSON.stringify(revised.admission));
      assert.equal(revised.worldIR.entities.find(e=>e.id==='table').transform.scale,1.5);
      assert.equal(world.store.get('table').physicsScale,1.5);
      close(world.physics.getRotation('table'),[0,0,0,1]);
      const bad=structuredClone(plan);bad.revision.id='bad';bad.entities=[{id:'cabinet',asset:{assetId:'cabinet'},transform:{scale:.8}}];bad.spatial={relations:[]};bad.acceptance=[];
      const result=await builder.run(bad);
      assert.equal(result.status,'world-rejected');assert.equal(result.admission.layout.reason,'OBJECT_SCALE_ARTICULATED_UNSUPPORTED');
      assert.equal(world.store.get('table').physicsScale,1.5);
      await obstructed.init();
      const clear=structuredClone(plan);clear.revision.id='clear';clear.entities=[{id:'table',asset:{assetId:'table'},transform:{position:[0,0,0]}}];clear.spatial={relations:[]};clear.acceptance=[];
      const obstructedBuilder=new WorldBuilder(obstructed);
      assert.notEqual((await obstructedBuilder.run(clear)).status,'world-rejected');
      const enlarged=structuredClone(clear);enlarged.revision.id='blocked';enlarged.entities[0].transform.quaternion=q;enlarged.entities[0].transform.scale=1.25;
      const rejected=await obstructedBuilder.run(enlarged);
      assert.equal(rejected.status,'world-rejected');assert.equal(rejected.admission.layout.reason,'WORLD_POSE_BLOCKED');
      assert.equal(obstructed.store.get('table').physicsScale,1);
    }finally{obstructed.dispose();reopened.dispose();world.dispose();}
    assertNoThreeImports();
  `],{timeout:30000});
},35000);
