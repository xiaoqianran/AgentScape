import {it,expect} from 'vitest';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {withResidentShiftHost} from '../../apps/life/domain/residents/ShiftHost.mjs';
import {ownerSnapshotFile} from '../../apps/agent-host/OwnerSnapshotFile.mjs';
import {openScene} from '../../application/scene/SceneFacade.js';
import {createDistrictProject,actorId} from '../../apps/life/district.js';
import {pumpScene} from '../helpers/pumpScene.js';
import {openScenePackage} from '../../application/scene/ScenePackage.js';
import {installHeadlessAssetIO} from '../../apps/mcp-server/HeadlessAssetIO.js';
import {lifeEconomyCodec,createLifeEconomy} from '../../apps/life/domain/economy/LifeEconomy.js';
import {resolveWorkContent,initializeLifeCafe,fulfillLifeCoffee,readLifeCafe} from '../../apps/life/domain/economy/LifeCafe.js';

const worker='life_resident_a',station='north_repair_workbench',target='repair_dispatch_shelf';
const binding={schemaVersion:1,stationId:station,pointId:'assembly',customerId:'cafe_guest',deliveryIds:[target],
  recipe:{productId:'repaired_lamp',assetId:'desk_lamp',inputs:[{itemId:'lamp_kit',quantity:1}],durationTicks:0,outputOffset:[0,1.12,.46]},
  stock:[{itemId:'lamp_kit',quantity:2,capacity:2}],wage:16,orderPrefix:'repair'};
const box=(id,size,position,color)=>({id,geometry:{type:'box',size},position,material:{color}});
function workbench(){
  const parts=[
    box('Worktop',[1.62,.16,.9],[0,1,0],'#4a6669'),
    box('Base',[.9,.9,.72],[-.08,.45,0],'#6d5960'),
    box('Backstop',[1.62,.32,.08],[0,1.2,-.4],'#998b6b')
  ];
  return {schema:'agentscape.asset-recipe',schemaVersion:1,id:'repairBench',
    parts,capabilities:{level:'physical',surfaces:[{id:'top',localPosition:[0,1.08,0],size:[1.5,.75]}],physics:{body:'fixed',colliders:parts.map(p=>({shape:'box',halfExtents:p.geometry.size.map(v=>v/2),translation:p.position}))}}};
}
const grant=({actor,target,productId})=>actor===worker&&target===station&&productId===binding.recipe.productId;
const workContent=(authorize=grant,block=false)=>({binding,authorize,objects:[
  {id:station,asset:workbench(),transform:{position:[6,0,4.4],quaternion:[0,Math.SQRT1_2,0,Math.SQRT1_2]},level:'physical',
    interactionPoints:[{id:'assembly',position:[-1.2,0,0],forward:[1,0,0]}]},
  {id:target,asset:'builtin://table',position:[14,0,4.8],level:'physical'},
  ...(block?[{id:'repair_blocker',asset:{schema:'agentscape.asset-recipe',schemaVersion:1,id:'repairBlocker',
    parts:[box('stop',[.9,1.8,.9],[0,.9,0],'#997755')],capabilities:{level:'physical',physics:{body:'fixed',colliders:[{shape:'box',halfExtents:[.45,.9,.45],translation:[0,.9,0]}]}}},
    position:[6,0,5.6],level:'physical'}]:[])
]});
async function fixture(test,options={}){
  installHeadlessAssetIO();
  const directory=await mkdtemp(join(tmpdir(),'life-content-work-')),principal={},player={};
  const disk=ownerSnapshotFile(directory,{kind:'life-resident-shifts',worldId:'workshop',actorId:'owner',maxBytes:1048576});
  const open=(extra,serve)=>withResidentShiftHost({directory,principal,playerPrincipal:player,
    worldId:'workshop',ownerId:'owner',now:()=>1700000000000,pollMs:999999,autonomy:{},
    workContent:workContent(),...options,...extra},serve);
  const inspect=async fn=>{
    const bundle=(await disk.read()).bundle;
    const scene=await openScenePackage(bundle,{extensionCodecs:[lifeEconomyCodec]});
    try{await fn(scene,bundle);}finally{scene.close();}
  };
  try{await test({open,inspect,principal,player,disk});}finally{await rm(directory,{recursive:true,force:true});}
}
it('uses a differently shaped and rotated workbench, distinct stock and wages, without a second planner action',()=>fixture(async({open,inspect,principal,player})=>{
  let history,receipt;
  await open({},async host=>{
    await host.wake(principal);
    const owner=host.observe(principal),a=owner.autonomy;
    history=a.history;receipt=a.ledger[0];
    expect(history.at(-1)).toMatchObject({action:'work_cafe',source:'rule',status:'verified'});
    expect(receipt).toMatchObject({kind:'wage',productId:'repaired_lamp',amount:16,actorId:worker});
    expect(a.balance).toBe(16);
    expect(host.observe(player).economy.stock).toBe(3); // Player recipe unchanged
  });
  await inspect(async(scene,bundle)=>{
    const status=(await scene.commerce({operation:'status'})).value;
    const order=status.orders.find(o=>o.orderId===receipt.orderId);
    expect(order).toMatchObject({status:'completed',productId:'repaired_lamp',destinationId:target,actorId:worker,objectId:expect.any(String)});
    expect(status.inventory.find(i=>i.itemId==='lamp_kit')).toMatchObject({quantity:1,available:1,reserved:0});
    expect(status.inventory.find(i=>i.itemId==='coffee_beans')).toMatchObject({quantity:3});
    expect(scene.verify([{id:'repaired-lamp-support',kind:'relation-exists',subject:order.objectId,predicate:'ON',object:target}]).verification.status).toBe('verified');
    const point=scene.inspect(station,{actor:worker}).interactionPoints[0].world;
    expect(point.position[0]).toBeCloseTo(6);expect(point.position[2]).toBeCloseTo(5.6);
    expect(bundle.project.objects.find(o=>o.id===station).asset).not.toBe('builtin://table');
    // Infrastructure already bound by Commerce cannot be destroyed/reused.
    await expect(scene.remove({id:station})).rejects.toThrow('COMMERCE_ENTITY_IN_USE'); await expect(scene.replaceAsset({id:station,asset:'builtin://table'})).rejects.toThrow('COMMERCE_ENTITY_IN_USE');
    expect(scene.inspect(station,{actor:worker}).interactionPoints).toHaveLength(1);
    expect(await createLifeEconomy(scene,{actorId:worker}).claimWage({orderId:receipt.orderId})).toEqual(receipt);
    expect(createLifeEconomy(scene,{actorId:worker}).status().balance).toBe(16);
    console.log('repair-work-proof',JSON.stringify({point,orderId:receipt.orderId,objectId:order.objectId,wage:receipt.amount}));
  });
  await open({workContent:workContent(()=>false)},async host=>{
    await host.wake(principal);
    expect(host.observe(principal).autonomy.history).toEqual(history);
    expect(host.observe(principal).autonomy.ledger).toEqual([receipt]);
  });
  await expect(open({workContent:undefined},async()=>{})).rejects.toThrow('LIFE_WORK_BINDING_MISMATCH');
  const mismatched=workContent();mismatched.binding={...binding,wage:17};
  await expect(open({workContent:mismatched},async()=>{})).rejects.toThrow('LIFE_WORK_BINDING_MISMATCH');
}),30000);

it.each(['forbidden','revoked','blocked'])('rejects %s alternate work without consuming inventory or wages',mode=>fixture(async({open,inspect,principal})=>{
  let calls=0;
  const allowed=mode==='forbidden'?()=>false:mode==='revoked'?input=>grant(input)&&++calls<=2:grant;
  await open({workContent:workContent(allowed,mode==='blocked')},async host=>{
    await host.wake(principal);
    const a=host.observe(principal).autonomy;
    expect(a.balance).toBe(0);expect(a.ledger).toEqual([]);
    expect(a.history.some(e=>e.action==='work_cafe'&&e.status==='verified')).toBe(false);
    if(mode!=='forbidden')expect(a.history.at(-1)).toMatchObject({action:'work_cafe',status:'blocked'});
  });
  await inspect(async scene=>{
    const state=(await scene.commerce({operation:'status'})).value;
    expect(state.orders.map(o=>o.productId)).toEqual(['coffee']);
    expect(state.inventory.find(i=>i.itemId==='lamp_kit')).toMatchObject({quantity:2,available:2,reserved:0});
  });
}),30000);
it('validates data independently from trusted grants and rejects executable/ambiguous content',()=>{
  expect(()=>resolveWorkContent({...workContent(),authorize:null})).toThrow();
  expect(()=>resolveWorkContent({...workContent(),binding:{...binding,recipe:{...binding.recipe,durationTicks:1}}})).toThrow();
  expect(()=>resolveWorkContent({...workContent(),binding:{...binding,stock:[{itemId:'wrong',quantity:2,capacity:2}]}})).toThrow();
  expect(()=>resolveWorkContent({...workContent(),binding:{...binding,pointId:'unknown'}})).toThrow();
  expect(()=>resolveWorkContent({...workContent(),binding:{...binding,run:'arbitrary code'}})).toThrow();
});

it('keeps the real legacy v1 coffee preparation point and settlement on reopen',async()=>{
  const project=createDistrictProject();project.schemaVersion=1;
  for(const object of project.objects)delete object.interactionPoints;
  const options={extensionCodecs:[lifeEconomyCodec]};
  let scene=await openScene({project,...options});
  try{
    await initializeLifeCafe(scene);
    const bundle=(await scene.save()).value;scene.close();scene=await openScenePackage(bundle,options);
    expect(scene.inspect('cafe_station',{actor:actorId}).interactionPoints).toBeUndefined();
    const economy=createLifeEconomy(scene,{actorId});
    await fulfillLifeCoffee(scene,economy,async input=>{
      const job=await pumpScene(scene,scene.waitJob(scene.interact({actor:actorId,...input}).id),{maxSteps:9000});
      expect(job.result.verification.status).toBe('verified');
    });
    expect(await readLifeCafe(scene,economy)).toMatchObject({balance:12,stock:2,orderStatus:'completed',supported:true});
  }finally{scene.close();}
},30000);
