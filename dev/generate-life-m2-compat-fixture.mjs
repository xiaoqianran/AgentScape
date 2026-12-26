import assert from 'node:assert/strict';
import {writeFile,mkdir} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
// Usage: node dev/generate-life-m2-compat-fixture.mjs /path/to/clean-exact-M2-worktree [output-dir]
// Prepare that detached worktree's ordinary node_modules and generated project libraries first.
const source='956b5dce8b0cf65e057fd45989fee26e6b1ea3d9';
if(!process.argv[2])throw Error('Supply an exact M2 worktree path');
const root=resolve(process.argv[2]);
const git=(...args)=>execFileSync('git',['-C',root,...args],{encoding:'utf8'}).trim();
assert.equal(git('rev-parse','HEAD'),source,'Expected the immutable M2 source commit');
assert.equal(git('status','--porcelain','--untracked-files=no'),'','Tracked M2 sources must be clean');
const load=path=>import(pathToFileURL(join(root,path)).href);
const {openScene}=await load('application/scene/SceneFacade.js');
const {openScenePackage}=await load('application/scene/ScenePackage.js');
const {createDistrictProject,actorId,orderId}=await load('apps/life/district.js');
const {lifeEconomyCodec,initializeLifeEconomy,createLifeEconomy}=await load('apps/life/domain/economy/LifeEconomy.js');
const {pumpScene}=await load('tests/helpers/pumpScene.js');
const output=process.argv[3]?resolve(process.argv[3]):join(root,'.tmp');await mkdir(output,{recursive:true});
const options={extensionCodecs:[lifeEconomyCodec]};
const scene=await openScene({project:createDistrictProject(),...options});
let reopened;
try {
 const com=async(request)=>(await scene.commerce(request,{requestId:crypto.randomUUID()})).value;
 const act=(operation,fields={})=>com({operation,actorId,orderId,...fields});
 const interact=async(input)=>{
  const job=await pumpScene(scene,scene.waitJob(scene.interact({actor:actorId,...input}).id),{maxSteps:9000});
  assert.equal(job.result?.verification?.status,'verified',JSON.stringify(job.result));
  return job.result.verification.evidence;
 };
 await com({operation:'setup',inventory:[{ownerId:'cafe_station',itemId:'coffee_beans',quantity:3,capacity:3}],
   recipes:[{productId:'coffee',stationId:'cafe_station',assetId:'cup',inputs:[{itemId:'coffee_beans',quantity:1}],durationTicks:0,outputOffset:[0,1.12,.35]}]});
 await com({operation:'create',orderId,customerId:'cafe_guest',destinationId:'cafe_guest_table',productId:'coffee'});
 await initializeLifeEconomy(scene,{actorId,openingBalance:0,wages:[{productId:'coffee',amount:12}],
   stock:[{sku:'desk-lamp',entityId:'shop_lamp',price:8,shopSupportId:'shop_counter'}]});
 const economy=createLifeEconomy(scene,{actorId});
 await interact({action:'navigate',position:[0,0,.7]});
 await interact({action:'navigate',position:[-1.6,0,-.65]});
 for(const op of ['claim','reserve','start']) await act(op);
 const drink=await act('collect');
 await interact({action:'pickup',target:drink.objectId});await act('pickup',{objectId:drink.objectId});
 await interact({action:'place',target:'cafe_guest_table',surfaceId:'top'});assert.equal((await act('deliver',{objectId:drink.objectId})).status,'completed');
 await economy.claimWage({orderId});
 await interact({action:'navigate',position:[7,0,.7]});await interact({action:'navigate',position:[7,0,-.45]});
 await economy.buy({sku:'desk-lamp',requestId:'legacy-proof-buy'});
 await interact({action:'pickup',target:'shop_lamp'});
 await interact({action:'place',target:'home_desk',surfaceId:'top'});
 const criteria=[{id:'installed',kind:'relation-exists',subject:'shop_lamp',predicate:'ON',object:'home_desk'}];
 assert.equal(scene.verify(criteria).verification.status,'verified');
 const wallet=await economy.status(), commerce=await com({operation:'status'});
 assert.equal(wallet.balance,4);assert.equal(wallet.receipts.length,2);assert.equal(commerce.inventory[0].quantity,2);
 const bundle=(await scene.save()).value;
 const envelope={bundle,locationId:'home'}; // exact M2 localStorage shape; no districtVersion.
 const bytes=Buffer.from(JSON.stringify(envelope),'utf8');
 const file=join(output,'m2-world-v1.json');
 await writeFile(file,bytes);
 reopened=await openScenePackage(bundle,options);
 assert.deepEqual(await createLifeEconomy(reopened,{actorId}).status(),wallet);
 assert.equal(reopened.verify(criteria).verification.status,'verified');
 const report={source,file,bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex'),schema:bundle.schema,lock:bundle.lock,locationId:envelope.locationId,wallet,coffee:{objectId:drink.objectId,order:commerce.orders[0].status,quantity:commerce.inventory[0].quantity},lamp:{entityId:'shop_lamp',position:reopened.inspectPhysics({id:'shop_lamp'}).position,on:'home_desk'},objects:reopened.observe({limit:50}).objects.map(x=>x.id),verifiedOriginalReopen:true};
 await writeFile(join(output,'m2-world-v1-evidence.json'),JSON.stringify(report,null,2));
 console.log(JSON.stringify(report,null,2));
}finally{reopened?.close();scene.close();}
