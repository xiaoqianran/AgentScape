import {setImmediate as yieldLoop} from 'node:timers/promises';
import {WebIO} from '@gltf-transform/core';
import {Quaternion, Vector3} from 'three';
import {expect,it} from 'vitest';
import {compileRecipeGeometry} from '../../modules/asset/production/AssetRecipe.js';
import {createSession} from '../../application/createSession.js';
import {createAssetModule} from '../../modules/asset/AssetModule.js';
import {createHeadlessGLTFLoader} from '../../apps/mcp-server/HeadlessGLTFLoader.js';
import {installHeadlessAssetIO} from '../../apps/mcp-server/HeadlessAssetIO.js';
import {createMonumentHall} from '../../modules/world/content/monumentHall.js';
import {openScenePackage} from '../../application/scene/ScenePackage.js';

const pivot='Node_3', target=.6;
// Independently authored GLB test asset; anonymous names and no semantic actions.
// Fixed negative keeps identical node names and geometry but omits motion evidence.
async function lampSource({welded=false,duplicate=false}={}) {
  const built=await compileRecipeGeometry({schema:'agentscape.asset-recipe',schemaVersion:1,id:'fixture/desk_lamp',
    parts:[
      {id:'Node_0',position:[-.3,.04,0],geometry:{type:'cylinder',radius:.22,height:.08}},
      {id:'Node_1',position:[-.3,.38,0],geometry:{type:'cylinder',radius:.035,height:.60}},
      {id:'Node_2',position:[-.245,.7,0],geometry:{type:'box',size:[.15,.05,.07]}},
      {id:pivot,position:[0,.7,0]},
      {id:'Node_4',parent:pivot,position:[0,0,0],geometry:{type:'tapered-cylinder',radiusTop:.07,radiusBottom:.12,height:.09}},
      {id:'Node_5',parent:pivot,position:[0,-.06,0]}
    ]});
  const io=new WebIO(),doc=await io.readBinary(built.bytes),root=doc.getRoot();
  if(duplicate) root.getDefaultScene().addChild(doc.createNode(pivot));
  if(!welded) {
    const buffer=root.listBuffers()[0],q=a=>new Quaternion().setFromAxisAngle(new Vector3(0,0,1),a).toArray();
    const input=doc.createAccessor().setType('SCALAR').setArray(new Float32Array([0,1,2])).setBuffer(buffer);
    const output=doc.createAccessor().setType('VEC4').setArray(new Float32Array([...q(0),...q(.3),...q(target)])).setBuffer(buffer);
    const animation=doc.createAnimation('ObservedTilt');
    const sampler=doc.createAnimationSampler().setInput(input).setOutput(output).setInterpolation('LINEAR');
    animation.addSampler(sampler).addChannel(doc.createAnimationChannel().setTargetNode(root.listNodes().find(n=>n.getName()===pivot)).setTargetPath('rotation').setSampler(sampler));
  }
  return {kind:'glb',bytes:await io.writeBinary(doc),name:'unseen.glb'};
}
async function fixture() {
  installHeadlessAssetIO();
  const session=createSession(null,{assetModule:createAssetModule({gltfLoader:createHeadlessGLTFLoader()}),environmentFactory:()=>createMonumentHall({loadAssets:false})});
  await session.world.init();await session.scene.addModel({id:'actor',asset:'builtin://agent'});
  return session;
}
const reviewOf=proposal=>{
  const candidate=proposal.kinematics.hypotheses.find(h=>h.source==='gltf-animation');
  return {proposalId:proposal.proposalId,confirmed:true,physics:{body:'fixed',mass:2,friction:.5},
    parts:[{id:'head',node:pivot,parent:'$root',motionHypothesisId:candidate.id,
      physics:{body:'dynamic',mass:.3,friction:.5},joint:{type:'revolute',axis:[0,0,1],parentAnchor:[0,.7,0],childAnchor:[0,0,0],limits:[0,target]}}]};
};
const finish=async (scene,job)=>{
  for(let n=0;n<1600 && scene.getJob(job.id).status==='running';n++){
    scene.step();if(n%12===0)await yieldLoop();else await Promise.resolve();
  }
  return scene.waitJob(job.id);
};
const fixtureBox=(scene,id,position,size)=>scene.addModel({id,position,asset:{
  schema:'agentscape.asset-recipe',schemaVersion:1,id:'fixture/'+id,
  parts:[{id:'Box',geometry:{type:'box',size}}],
  capabilities:{level:'physical',physics:{body:'fixed',mass:1,friction:.5,
    colliders:[{shape:'box',halfExtents:size.map(v=>v/2),translation:[0,0,0]}]}}
}});
const aim=(scene,id,angle)=>finish(scene,scene.interact({actor:'actor',target:id,action:'rotateJoint',args:{part:'head',target:angle}}));

// Actual point of shade opening and actual world orientation, independent of
// motor target and API success. Intersect its geometric beam axis with desk plane.
function beamPoint(world,id,y=.15){
  const head=world.store.get(id).object.getObjectByName(pivot);
  head.updateWorldMatrix(true,true);
  const origin=head.localToWorld(new Vector3(0,-.06,0));
  const direction=new Vector3(0,-1,0).applyQuaternion(head.getWorldQuaternion(new Quaternion()));
  if(direction.y>=-.001)return null;
  return origin.addScaledVector(direction,(y-origin.y)/direction.y);
}
it('screens and reviews a newly imported lamp; live joint aims at a desk point, not at a numeric success receipt',async()=>{
  const {scene,world}=await fixture();
  try {
    const source=await lampSource(),proposal=await scene.prepareAsset(source),review=reviewOf(proposal);
    const candidate=proposal.kinematics.hypotheses.find(h=>h.source==='gltf-animation');
    expect(candidate).toMatchObject({axisWorld:[0,0,1],limits:[0,target],reviewFrame:{parent:'$root'},executable:false});
    const screened=await scene.screenAsset({...source,proposalId:proposal.proposalId,hypothesisIds:[candidate.id]});
    expect(screened.results[0],JSON.stringify(screened.results[0])).toMatchObject({mechanicalFeasible:true,admission:'not-granted',functionVerified:false});
    await scene.addModel({id:'lamp_a',asset:{...source,review},position:[.65,0,0]});
    await scene.addModel({id:'lamp_b',asset:{...source,review},position:[2.5,0,0]});
    const gold=new Vector3(.65+.55*Math.tan(target),.15,0);
    await fixtureBox(scene,'desk_marker',[gold.x,.125,0],[.17,.05,.17]);
    expect(beamPoint(world,'lamp_a').distanceTo(gold)).toBeGreaterThan(.3);
    const beforeB=beamPoint(world,'lamp_b');
    const done=await aim(scene,'lamp_a',target);
    expect(done,JSON.stringify(done)).toMatchObject({status:'succeeded',result:{value:{physicsVerified:true}}});
    expect(beamPoint(world,'lamp_a').distanceTo(gold)).toBeLessThan(.08);
    console.info('Lamp acceptance: aim offset (m)',beamPoint(world,'lamp_a').distanceTo(gold),
      'second instance drift (m)',beamPoint(world,'lamp_b').distanceTo(beforeB));
    expect(beamPoint(world,'lamp_b').distanceTo(beforeB)).toBeLessThan(.01);
    expect((await aim(scene,'lamp_a',.85))).toMatchObject({status:'failed',result:{value:{reason:'JOINT_LIMIT_EXCEEDED'}}});
    expect(beamPoint(world,'lamp_a').distanceTo(gold)).toBeLessThan(.08);

    expect((await aim(scene,'lamp_a',0)).status).toBe('succeeded');
    // Actual external fixed collider intersects the swept shade, but not rest pose.
    await fixtureBox(scene,'sweep_blocker',[.65,.805,0],[.20,.07,.22]);
    const blocked=await aim(scene,'lamp_a',target);
    expect(blocked.status,JSON.stringify(blocked)).not.toBe('succeeded');
    console.info('Lamp acceptance: blocked',blocked.status,blocked.result?.value?.reason);
    expect(beamPoint(world,'lamp_a').distanceTo(gold)).toBeGreaterThan(.08);
    await scene.remove({id:'sweep_blocker'});
    expect((await aim(scene,'lamp_a',target)).status).toBe('succeeded');
    expect(beamPoint(world,'lamp_a').distanceTo(gold)).toBeLessThan(.08);

    const saved=await scene.save(),reopened=await openScenePackage(saved.value);
    try{
      expect(reopened.inspect('lamp_a',{actor:'actor'}).actions.find(a=>a.action==='rotateJoint')).toMatchObject({available:true});
      const reset=await aim(reopened,'lamp_a',0);
      expect(reset.status).toBe('succeeded');
      expect((await aim(reopened,'lamp_a',target)).status).toBe('succeeded');
    }finally{reopened.close();}
    await scene.remove({id:'lamp_a'});
    await scene.addModel({id:'lamp_a',asset:await lampSource({welded:true}),level:'visual',position:[.65,0,0]});
    const stale=await aim(scene,'lamp_a',target);
    expect(stale.status).not.toBe('succeeded');
  }finally{scene.close();world.dispose();}
},120000);

it('rejects missing/forged evidence, stale bindings, wrong axes and duplicated node names',async()=>{
  const {scene,world}=await fixture();
  try {
    const source=await lampSource(),proposal=await scene.prepareAsset(source),review=reviewOf(proposal);
    const before=world.assetModule.catalog.list().length;
    const add=(asset,r)=>scene.addModel({id:'lamp_bad',asset:{...asset,review:r}});
    const wrong=structuredClone(review);wrong.parts[0].joint.axis=[1,0,0];
    await expect(add(source,wrong)).rejects.toMatchObject({code:'MOTION_EVIDENCE_MISMATCH'});
    const welded=await lampSource({welded:true}),weldedProposal=await scene.prepareAsset(welded);
    expect(weldedProposal.kinematics.hypotheses.filter(h=>h.source==='gltf-animation')).toEqual([]);
    await expect(add(welded,review)).rejects.toMatchObject({code:'PROPOSAL_MISMATCH'});
    await expect(add(welded,{...review,proposalId:weldedProposal.proposalId})).rejects.toMatchObject({code:'MOTION_EVIDENCE_MISMATCH'});
    const duplicate=await lampSource({duplicate:true}),duplicateProposal=await scene.prepareAsset(duplicate);
    await expect(add(duplicate,{...review,proposalId:duplicateProposal.proposalId})).rejects.toThrow();
    expect(world.store.has('lamp_bad')).toBe(false);
    expect(world.assetModule.catalog.list()).toHaveLength(before);
  }finally{scene.close();world.dispose();}
},120000);
