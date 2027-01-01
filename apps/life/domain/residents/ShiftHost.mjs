import {prototypes,selectEdges} from '../economy/StandDesign.js';
import {installHeadlessAssetIO} from '../../../mcp-server/HeadlessAssetIO.js';
import {createAssetModule} from '../../../../modules/asset/AssetModule.js';
import {assetManifests} from '../../../../modules/asset/registry/manifests/index.js';
import {deliverGood,forms,onSeat} from '../economy/WorkshopGoods.js';
import {industrySchema,newIndustry,industryTurn,industryPerspective,livingNeeds,portableForm} from '../economy/LifeIndustry.js';
// Trusted supervisor only. No public listener, wire-supplied principal, or background frame loop.
import {labels,near,spot,destination,isShift,districtLocation,residentDestination,runJob,navigate,arrive} from './ResidentMovement.mjs';
import {join} from 'node:path';
import * as z from 'zod/v4';
import {openScene} from '../../../../application/scene/SceneFacade.js';
import {openScenePackage} from '../../../../application/scene/ScenePackage.js';
import {ownerSnapshotFile,ownerScopeHash} from '../../../agent-host/OwnerSnapshotFile.mjs';
import {projectInteractionPoint} from '../../../../modules/world/runtime/ObjectTransform.js';
import {actorId,orderId,createDistrictProject,residentIds,pianoPracticeBinding} from '../../district.js';
import {lesson,rehearse} from '../music/Practice.mjs';
import {residentState,initial,plan,recoverAfterRest,advance,withResidentGrowth,assertResidentGrowthScope} from './ResidentRuntime.mjs';
import {choose,canRequestPolicy,reservePolicyTransport,defaultPolicyTimeoutMs,validPolicyTimeout} from './ResidentPolicy.mjs';
import {assertExplorationScope,journeyResult,experimentResult} from './ResidentExploration.mjs';
import {researchBook,validateResearch,researchView,researchSources,recordResearch,worldKnowledge} from './ResidentResearch.mjs';
import {prepareProcedures} from './ResidentProcedures.mjs';
import {residentCommitments,checkCommitmentScope} from './ResidentCommitments.mjs';
import {assertUseEpisodeScope,residentMemoryView,isUse} from './ResidentMemory.mjs';
import {legacyInstallation,installationCollection,planInstallations,installedDeviceGuard,installApprovedDevices,installationLimit} from './ResidentInstallations.mjs';
import {workAction,defaultWorkBinding} from '../../districtActivities.js';
import {residentAffordances,withResidentOffers} from './ResidentAffordances.mjs';
import {captureVisibleObjects,residentPolicyHistory,residentPolicyMemory} from './ResidentPerception.mjs';
import {createResidentSensing,surfaceAcousticsStateCodec} from './ResidentSensing.mjs';
import {isResidentScreenReader} from '../workshop/ResidentScreenReader.mjs';
import {prepare,coordinate} from './ResidentPair.mjs';
import {profileSchema} from './ResidentPlanner.mjs';
import {withResidentClock} from './ResidentClock.mjs';
import {enrollLifeAccount,lifeEconomyCodec,createLifeEconomy} from '../economy/LifeEconomy.js';
import {openCafeService,serviceCafe,resolveWorkContent,workAuthorized,verifyResidentPay,ensureDeliveryTables,initializeLifeCafe,readLifeCommerce,fulfillLifeCoffee,fulfillLifeWork} from '../economy/LifeCafe.js';
import {buyLifeLamp,placeLifeLamp,committedLifeObjects,lampId,desk} from '../economy/LifeShop.js';

const designFailures=new Set(['NPC_CARRY_LOST','LIFE_GOOD_UNSUPPORTED','CARRY_SWEEP_BLOCKED','CARRY_REORIENT_BLOCKED','CARRY_TARGET_BLOCKED','PLACE_UNAVAILABLE','NO_FREE_SURFACE_SPACE_AFTER_APPROACH','NO_FREE_SURFACE_SPACE','APPROACH_CORRECTION_FAILED']);
const {shift:SHIFT,break:BREAK,meeting:MEETING}=labels;
const vec=z.tuple([z.number(),z.number(),z.number()]);
const base={id:z.string(),residentId:z.enum(residentIds)};
const receipt=z.discriminatedUnion('status',[
  z.strictObject({...base,status:z.literal('started')}),
  z.strictObject({...base,status:z.literal('unknown')}),
  z.strictObject({...base,status:z.literal('verified'),jobId:z.string(),position:vec,steps:z.int().positive(),peer:z.strictObject({residentId:z.enum(residentIds),position:vec,jobId:z.string()}).optional()})
]);
const walkReceipt=z.discriminatedUnion('status',[
  z.strictObject({id:z.uuid(),place:z.enum(Object.keys(destination)),status:z.literal('started')}),
  z.strictObject({id:z.uuid(),place:z.enum(Object.keys(destination)),status:z.literal('unknown')}),
  z.strictObject({id:z.uuid(),place:z.enum(Object.keys(destination)),status:z.literal('verified'),jobId:z.string(),position:vec,steps:z.int().positive()})
]);
const wageReceipt=z.strictObject({id:z.literal('wage:'+orderId),kind:z.literal('wage'),actorId:z.literal(actorId),amount:z.int().positive(),orderId:z.literal(orderId),productId:z.literal('coffee')});
const coffeeReceipt=z.discriminatedUnion('status',[
  z.strictObject({id:z.uuid(),activity:z.literal('coffee'),status:z.literal('started')}),
  z.strictObject({id:z.uuid(),activity:z.literal('coffee'),status:z.literal('unknown')}),
  z.strictObject({id:z.uuid(),activity:z.literal('coffee'),status:z.literal('verified'),orderId:z.literal(orderId),objectId:z.string(),wage:wageReceipt})
]);
const purchaseReceipt=z.strictObject({id:z.string(),kind:z.literal('purchase'),actorId:z.literal(actorId),
  amount:z.int().positive(),requestId:z.uuid(),sku:z.literal('desk-lamp'),entityId:z.literal(lampId)});
const shopReceipt=z.union(['buy-lamp','place-lamp'].flatMap(activity=>[
  z.strictObject({id:z.uuid(),activity:z.literal(activity),status:z.literal('started')}),
  z.strictObject({id:z.uuid(),activity:z.literal(activity),status:z.literal('unknown')}),
  z.strictObject({id:z.uuid(),activity:z.literal(activity),status:z.literal('verified'),objectId:z.literal(lampId),
    ...(activity==='buy-lamp'?{purchase:purchaseReceipt}:{supportId:z.literal(desk)})})
]));
const serviceReceipt=z.union(['clear','restock','serve'].flatMap(activity=>[
  z.strictObject({id:z.uuid(),activity:z.literal(activity),status:z.enum(['started','unknown'])}),
  z.strictObject({id:z.uuid(),activity:z.literal(activity),status:z.literal('verified'),
    ...(activity!=='restock'?{order:z.string().min(1)}:{quantity:z.int().positive()})})
]));
const playerRequest=z.union([walkReceipt,coffeeReceipt,shopReceipt,serviceReceipt]);
const recentLimit=256,pageSize=128;
const historyPage=z.strictObject({scope:z.string(),page:z.int().nonnegative(),walks:z.array(walkReceipt).length(pageSize)});
const fileShape=z.strictObject({
  research:researchBook.optional(),industry:industrySchema.optional(),
  worldKey:z.uuid().optional(),installation:legacyInstallation.optional(),installations:installationCollection.optional(),
  inventionDays:z.partialRecord(z.enum(residentIds),z.int().nonnegative()).optional(),
  playerVersion:z.int().nonnegative().optional(),claimedStudioMinute:z.int().nonnegative().optional(),
  peerState:residentState.optional(),autonomy:residentState.optional(),schema:z.literal('agentscape.life-shifts.v1'),scope:z.string(),bundle:z.object({}).passthrough(),receipts:z.array(receipt).max(256),playerRequests:z.array(playerRequest).max(recentLimit).optional()});
const fail=code=>{throw Object.assign(new Error(code),{code});};

// The clock's existing OS lock covers both calendar and world for this entire invocation.
// Grants are authenticated, in-process, read-only object identities; never put them in a save.
export async function withResidentShiftHost(options,serve){
  const {principal,directory,worldId,ownerId,grants=new Map(),playerPrincipal=null,pollMs=60000,maxSteps=6000}=options;
  const policyTimeoutMs=options.autonomy?.policyTimeoutMs??defaultPolicyTimeoutMs;
  const openEnded=options.autonomy?.openEnded===true;
  if(openEnded&&typeof options.autonomy.policy!=='function')fail('LIFE_OPEN_POLICY_REQUIRED');
  const peerPolicy=options.autonomy?.research?.peerPolicy;
  if(options.autonomy?.research&&(!openEnded||typeof peerPolicy!=='function'))fail('LIFE_RESEARCH_CONFIG');
  const screenReader=options.screenReader;
  if(screenReader!==undefined&&(!isResidentScreenReader(screenReader)||!screenReader.matchesScope({worldId,ownerId})))
    fail('LIFE_SCREEN_READER_CONFIG');
  const readers=new Map(grants);
  const workContent=resolveWorkContent(options.workContent),work=workContent.binding;
  if(playerPrincipal!==null&&(typeof playerPrincipal!=='object'||playerPrincipal===principal||readers.has(playerPrincipal))||
      [...readers].some(([key,id])=>key===principal||!key||typeof key!=='object'||!residentIds.includes(id))||
      !Number.isSafeInteger(pollMs)||pollMs<1||pollMs>2147483647||
      !Number.isSafeInteger(maxSteps)||maxSteps<1||maxSteps>6000||!validPolicyTimeout(policyTimeoutMs))fail('LIFE_SHIFT_CONFIG');
  const scope=ownerScopeHash(worldId,ownerId);
  const disk=ownerSnapshotFile(directory,{kind:'life-resident-shifts',worldId,actorId:ownerId,maxBytes:1048576});
  let record;
  const verifiedReceipt=event=>record.receipts.find(r=>r.id===event.id&&r.status==='verified');
  return withResidentClock({...options,pollMs:0,verifiedReceipt},async clock=>{
    record=await disk.read();
    // Recover the short window after the calendar committed but before the
    // redundant receipts were removed from the active world snapshot.
    const activeReceipts=()=>record.receipts.filter(r=>!clock.isArchived(principal,r.id));

    if(record===undefined&&clock.restored)fail('LIFE_SHIFT_MISSING_CHECKPOINT');
    // Only pages referenced by the atomic checkpoint are committed. A crash before
    // that write leaves an unused page which the next rollover can safely replace.
    const archive=new Map();
    const pageFile=page=>ownerSnapshotFile(join(directory,'player-walks',String(page)),
      {kind:'walks',worldId,actorId:ownerId,maxBytes:1048576});
    const readPage=async page=>{
      const data=historyPage.safeParse(await pageFile(page).read());
      if(!data.success||data.data.scope!==scope||data.data.page!==page||
          data.data.walks.some(r=>r.status==='started'||(r.status==='verified'&&!near(r.position,destination[r.place]))))
        fail('LIFE_SHIFT_BAD_CHECKPOINT');
      return data.data.walks;
    };
    const playerVersion=()=>record.playerVersion??record.playerRequests?.length??0;
    if(record!==undefined){
      const events=clock.observe(principal).events.filter(isShift);
      if(!fileShape.safeParse(record).success||record.scope!==scope)fail('LIFE_SHIFT_BAD_CHECKPOINT');
      const gameMinute=clock.observe(principal).gameMinute;
      validateResearch(record.research,record.worldKey,gameMinute);
      for(const [index,state] of [record.autonomy,record.peerState].entries()){
        const scope={worldKey:record.worldKey,actorId:residentIds[index],gameMinute};
        checkCommitmentScope(state,scope);assertResidentGrowthScope(state,scope);assertUseEpisodeScope(state,scope);
        assertExplorationScope(state,scope);
      }
      record.receipts=activeReceipts();
      if(new Set(record.receipts.map(r=>r.id)).size!==record.receipts.length||
          record.receipts.some(r=>!events.some(e=>e.id===r.id&&e.residentId===r.residentId&&
            (r.status!=='verified'||near(r.position,spot(r.residentId,e.label))&&Boolean(r.peer)===(e.label===MEETING)&&
              (!r.peer||r.peer.residentId!==r.residentId&&near(r.peer.position,spot(r.peer.residentId,e.label)))))))
        fail('LIFE_SHIFT_BAD_CHECKPOINT');
      const actions=record.playerRequests??[];
      const archived=playerVersion()-actions.length;
      if(archived<0||archived%pageSize)fail('LIFE_SHIFT_BAD_CHECKPOINT');
      for(let page=0;page<archived/pageSize;page++){
        for(const r of await readPage(page)){
          if(archive.has(r.id))fail('LIFE_SHIFT_BAD_CHECKPOINT');
          archive.set(r.id,page);
        }
      }
      if(actions.some(r=>archive.has(r.id)))fail('LIFE_SHIFT_BAD_CHECKPOINT');
      if(new Set(actions.map(r=>r.id)).size!==actions.length||actions.some(r=>r.status==='verified'&&!r.activity&&!near(r.position,destination[r.place])))fail('LIFE_SHIFT_BAD_CHECKPOINT');
    }
    const enabled=options.autonomy, resident=residentIds[0],catalog=enabled?.affordances;
    if(catalog?.allowPart!==undefined&&typeof catalog.allowPart!=='function')fail('INVALID_RESIDENT_CATALOG');
    const invention=enabled?.invention, inventionLifetime=new AbortController();
    const acceptBrief=openEnded&&invention?.acceptBrief===true;
    if(invention&&(typeof invention.propose!=='function'||typeof invention.onResult!=='function'))fail('LIFE_INVENTION_CONFIG');
    const sensing=createResidentSensing(enabled?.surfaceAcoustics);
    const restService=enabled?.rest==null?null:await import('./ResidentRest.mjs');
    const restConfig=restService?.validateRestConfiguration(enabled.rest);let restDefinitions=[];
    // Preflight the exact approval and world/visit identity before opening a
    // scene or writing a different checkpoint.
    const installationPlan=await planInstallations(record,catalog,clock.observe(principal).gameMinute);
    let allowInstalled,scene,installedRows=installationPlan.rows;
    const grant=catalog&&typeof catalog.authorize==='function'?query=>allowInstalled(query.target)&&catalog.authorize(query)===true:catalog?.authorize;
    const usage=catalog?residentAffordances({...catalog,authorize:grant}):null;
    const goals=residentCommitments(enabled?.commitments,catalog?.recipes??[]);
    const sceneOptions={extensionCodecs:[lifeEconomyCodec,surfaceAcousticsStateCodec],hasPurposeRecipe:usage?.hasRecipe};
    if(enabled?.industry||record?.industry?.goods?.length)installHeadlessAssetIO();
    const project=createDistrictProject();
    const publicFixtures=new Set(project.objects.filter(o=>o.asset!=='builtin://agent').map(o=>o.id));
    const visibleToResident=who=>target=>grant?grant({actor:who,target,request:null}):publicFixtures.has(target);
    const workshopAssets=!record&&enabled?.industry?createAssetModule({volatile:true,manifestStore:null,libraryStore:null,
      manifests:Object.fromEntries([...new Set(['cup',...forms,...project.objects.map(o=>o.asset.slice(10))])].map(id=>[id,structuredClone(assetManifests[id])]))}):undefined;
    scene=record?await openScenePackage(record.bundle,sceneOptions):await openScene({project,assetModule:workshopAssets,...sceneOptions});
    const memoryScope=actorId=>({worldKey:record.worldKey,actorId,gameMinute:clock.observe(principal).gameMinute});
    const addOffers=(intent,actor,state,minute)=>{
      const scope=memoryScope(actor),emergence=enabled?.emergence===true;
      const offers=usage?.rank(scene,actor,state,minute,scope,{emergence})??[];
      const result=withResidentOffers(intent,goals?goals.prefer(offers,state,minute,{describe:!!peerPolicy}):offers);
      return emergence?withResidentGrowth(result,state,scope):result;
    };
    const duo=enabled?.policy==='duo';
    const localPlan=duo||enabled?.policy==='goap';
    const policy=localPlan?undefined:enabled?.policy;
    const profileFor=state=>localPlan?(state.profile??profileSchema.parse(enabled.profile??{})):undefined;
    let controller;
    let tail=Promise.resolve(),closed=false,fault=false,timer,sequence=0,running,servicing;
    const persist=async(next,keepController)=>{await disk.write(next);record=next;sequence++;if(controller!==keepController)controller?.abort();};
    const committedPositions=()=>Object.fromEntries([actorId,...residentIds].map(id=>[id,[...scene.inspectPhysics({id}).position]]));
    let poses,economyView,objects,workAvailable=false;
    const rebindInstalled=()=>{allowInstalled=installedDeviceGuard(scene,installedRows,record,catalog);};
    let screenBound=false;
    const bindScreen=()=>{if(screenReader&&!closed){screenReader.bind(scene,{worldId,ownerId});screenBound=true;}};
    const unbindScreen=()=>{if(screenBound){screenReader.bind(null);screenBound=false;}};
    try{
      rebindInstalled();
      const existing=Boolean(record),migrated=scene.extensionState.get(lifeEconomyCodec.id)===undefined;
      if(migrated&&record?.playerRequests?.some(r=>r.activity))fail('LIFE_CAFE_BAD_CHECKPOINT');
      if(!existing&&usage)for(const object of catalog.objects??[]){
        const added=await scene.addModel(object);
        if(added.status!=='succeeded')fail('LIFE_AFFORDANCE_OBJECT_REJECTED');
      }
      if(restConfig)restDefinitions=await restService.ensureResidentRestFixtures(scene,restConfig.definitions,{create:!existing});
      if(!existing)for(const object of workContent.objects){
        const added=await scene.addModel(object);
        if(added.status!=='succeeded')fail('LIFE_WORK_OBJECT_REJECTED');
      }
      if(migrated)await initializeLifeCafe(scene,work);
      const upgradedService=await openCafeService(scene);
      const accounts=scene.extensionState.get(lifeEconomyCodec.id).definition.accounts??[];
      if(accounts.some(id=>id!==resident))fail('LIFE_CAFE_BAD_CHECKPOINT');
      const enrolling=enabled&&!accounts.includes(resident);
      if(enrolling){
        await enrollLifeAccount(scene,resident);
        await ensureDeliveryTables(scene,work);
      }
      let economy=createLifeEconomy(scene,{actorId});
      async function restoreCommitted(){
        unbindScreen();
        scene.close();
        scene=await openScenePackage(record.bundle,sceneOptions);
        rebindInstalled();
        sensing.bind(scene);
        if(restConfig)restDefinitions=await restService.ensureResidentRestFixtures(scene,restConfig.definitions,{create:false});
        bindScreen();
        economy=createLifeEconomy(scene,{actorId});
      }
      const residentWallet=()=>createLifeEconomy(scene,{actorId:resident});
      let wallet=enabled?residentWallet().status():null;
      if(accounts.includes(resident))await verifyResidentPay(scene,residentWallet().status(),work);
      const jobId=day=>work.orderPrefix+'_'+resident+'_'+day;
      const readCafe=async()=>{
        const status=await readLifeCommerce(scene,economy,work);workAvailable=status.workAvailable;return status.cafe;
      };
      function finances(day){
        const lamp=economyView.lamp;
        const uncertain=record.playerRequests?.some(r=>r.activity&&r.status==='unknown');
        return {...(work===defaultWorkBinding?{stock:economyView.stock,reserve:economyView.reserve,needsSupply:!economyView.stock}:{}),lampAvailable:!lamp.ownerId&&lamp.onCounter&&!uncertain,balance:wallet.balance,price:lamp.price,wage:work.wage,
          canWork:!uncertain&&workAvailable&&workAuthorized(workContent.authorize,resident,work)&&
            (work===defaultWorkBinding||wallet.receipts.filter(r=>r.kind==='wage').length<work.deliveryIds.length)&&
            !wallet.receipts.some(r=>r.orderId===jobId(day)),
          canBuy:!uncertain&&!lamp.ownerId&&lamp.onCounter&&wallet.balance>=lamp.price,
          canPlace:!uncertain&&lamp.ownerId===resident&&lamp.onCounter&&!lamp.installed};
      }
      economyView=await readCafe();
      const sensingAdded=!installationPlan.pending&&sensing.bind(scene);
      if(!record)await persist({worldKey:crypto.randomUUID(),schema:'agentscape.life-shifts.v1',scope,bundle:await sensing.save(scene),receipts:[]});
      else if(record.receipts.some(r=>r.status==='started')||record.playerRequests?.some(r=>r.status==='started')){
        const recover=rows=>rows.map(r=>r.status==='started'?{...r,status:'unknown'}:r);
        await persist({...record,receipts:recover(record.receipts),...(record.playerRequests?{playerRequests:recover(record.playerRequests)}:{})});
      }
      const fulfilled=(record.playerRequests??[]).filter(r=>r.activity==='coffee'&&r.status==='verified');
      if(fulfilled.length>1||fulfilled.some(r=>r.objectId!==economyView.objectId||
        economyView.orderStatus!=='completed'||!economyView.receipts.some(w=>Object.keys(r.wage).every(key=>w[key]===r.wage[key]))))fail('LIFE_CAFE_BAD_CHECKPOINT');
      const bought=(record.playerRequests??[]).filter(r=>r.activity==='buy-lamp'&&r.status==='verified');
      const placed=(record.playerRequests??[]).filter(r=>r.activity==='place-lamp'&&r.status==='verified');
      if(bought.length>1||placed.length>1||Boolean(bought.length)!==(economyView.lamp.ownerId===actorId)||
          Boolean(placed.length)!==(economyView.lamp.installed&&economyView.lamp.ownerId===actorId)||bought.some(r=>r.purchase.requestId!==r.id||
          !economyView.receipts.some(w=>Object.keys(r.purchase).every(key=>w[key]===r.purchase[key]))))fail('LIFE_SHOP_BAD_CHECKPOINT');
      if((upgradedService||migrated||enrolling||sensingAdded)&&existing&&!installationPlan.pending)await persist({...record,bundle:await sensing.save(scene)});
      if(!record.worldKey)await persist({...record,worldKey:crypto.randomUUID()});
      const finishTrial=async(visitMinute,result)=>{
        const autonomy=experimentResult(record.autonomy,visitMinute,result);
        if(autonomy)await persist({...record,autonomy});
      };
      // Trial reports belong to their original process. A consumed claim
      // survives a crash, but its provider cannot resume or be called again.
      const interrupted=record.autonomy?.exploration?.experiment;
      if(interrupted?.status==='submitted')await finishTrial(interrupted.minute);
      // One fresh approved visit may extend the bounded collection. All
      // prior installations remain independent, including when their current
      // trusted catalogue or permission has been withdrawn.
      if(installationPlan.pending){
        const {bundle,rows}=await installApprovedDevices(scene,installationPlan.pending);
        const {installation,...previous}=record;
        const installations=[...installationPlan.rows,...rows];
        // Check the next guard before publishing either new content or index.
        sensing.bind(scene);
        const next={...previous,installations,bundle:sensing.enabled?await sensing.save(scene):bundle};
        const guard=installedDeviceGuard(scene,installations,next,catalog);
        await persist(next);installedRows=installations;allowInstalled=guard;
      }
      for(const g of record.industry?.goods??[]){
        if(record.industry.possessions?.[g.buyer+'/'+g.need]!==g.product||!onSeat(scene,g.id,g.seat))fail('LIFE_GOOD_BAD_CHECKPOINT');
      }
      poses=committedPositions();objects=committedLifeObjects(scene);bindScreen();
      const authorize=(p,write=false)=>{
        if(closed||p!==principal&&(write||!readers.has(p)&&!(playerPrincipal&&p===playerPrincipal)))fail('LIFE_SHIFT_FORBIDDEN');
      };
      const enqueue=fn=>{
        if(closed)fail('LIFE_SHIFT_CLOSED');
        const work=tail.then(()=>{if(fault)fail('LIFE_SHIFT_REOPEN_REQUIRED');return fn();});
        tail=work.catch(()=>{});return work;
      };
      const plant=enabled?.industry;
      const industrialView=()=>plant?{industry:record.industry??newIndustry(plant.raw)}:{};
      const industryObservation=p=>{const view=industrialView();return view.industry&&p!==principal?
        {industry:industryPerspective(view.industry,readers.get(p))}:view;};
      let processing=false,industryGeneration=0;
      async function dispatch(expected){
        const {epoch,gameMinute}=clock.observe(principal);
        const current=industrialView().industry,generation=industryGeneration;
        if(!plant||closed||fault||processing||record.autonomy?.paused||
          (expected?expected.epoch!==epoch||expected.version!==current.version:gameMinute<current.next)||
          plant.research&&gameMinute<current.next){
          if(expected)fail('LIFE_INDUSTRY_UNAVAILABLE');
          return;
        }
        processing=true;
        try{
          const next=await industryTurn(current,gameMinute,{...plant,residents:{[resident]:record.autonomy,[residentIds[1]]:record.peerState}});
          return await enqueue(async()=>{
            if(closed||generation!==industryGeneration||record.autonomy?.paused||clock.observe(principal).epoch!==epoch||
              (record.industry?.version??0)!==current.version)fail('LIFE_INDUSTRY_STALE');
            const order=current.pending;
            if(!order?.request||next.possessions?.[order.worker+'/'+order.request.need]!==order.product){
              await persist({...record,industry:next});
            }else{
              const spec=(plant.needs??livingNeeds).find(r=>r.need===order.request.need);
              try{
                const form=portableForm(spec);
                const rejected=[];
                const act=(world,metrics)=>async(actor,input)=>{
                  const walking=metrics&&actor===order.worker&&input.action==='navigate';
                  const before=walking?world.inspectPhysics({id:actor}).position:null;
                  const {id}=world.interact({actor,...input});
                  const result=await runJob(world,id,maxSteps,{allowUnverified:true});
                  const job=world.getJob(id);
                  if(job.status!=='succeeded'||job.result?.verification?.status!=='verified'){
                    const reason=job.result?.diagnostics?.[0]?.code??job.result?.value?.reason;
                    if(input.action!=='navigate'&&designFailures.has(reason))fail(reason);
                    fail('LIFE_SHIFT_UNVERIFIED');
                  }
                  if(metrics){
                    if(walking){
                      metrics.walk+=result.steps;
                      metrics.points.push([before[0],before[2]]);
                      metrics.end=world.inspectPhysics({id:actor}).position;
                    }else if(input.action!=='navigate')metrics.handling+=result.steps;
                  }
                  return result;
                };
                const trial=async(design,direct)=>{
                  const world=await openScenePackage(record.bundle,sceneOptions);
                  try{
                    const state=structuredClone(next),m={walk:0,handling:0,points:[]};
                    await deliverGood(world,state,order,form,act(world,m),design,direct);
                    const good=state.goods.at(-1);
                    return {...m,observed:good.observed,practice:good.practice.length};
                  }finally{world.close();}
                };
                const edges=order.request.goal&&selectEdges(order.request.goal);
                for(const turn of prototypes(current.goods??[],order.owner,form,edges)){
                  const design={form,turn,rejected,...(edges===undefined?{}:{edges})};
                  let baseline;
                  try{
                    baseline=await trial(design,false);
                  }catch(error){
                    if(turn||!designFailures.has(error.code))throw error;
                    rejected.push(error.code);
                    continue;
                  }
                  const {walk,handling,points:[a,b],end}=baseline;
                  const distance=([x,z],[u,v])=>Math.hypot(x-u,z-v);
                  const c=[end[0],end[2]];
                  const excessCm=Math.round(100*(distance(a,b)+distance(b,c)-distance(a,c)));
                  const route=design.route={walk,handling,excessCm,direct:null,chosen:false};
                  // Only compare complete handoffs from the same checkpoint.
                  const last=current.goods?.findLast(g=>g.buyer===order.worker)?.design?.route;
                  const repeated=excessCm>=25&&last?.excessCm>=25;
                  if(excessCm>=50||repeated||walk>handling){
                    try{
                      const alt=await trial(design,true);
                      route.direct=alt.walk;
                      route.chosen=alt.walk<walk&&alt.walk+alt.handling<walk+handling&&
                        (!baseline.observed||alt.observed)&&alt.practice>=baseline.practice;
                    }catch(error){
                      if(!designFailures.has(error.code)&&!['LIFE_SHIFT_UNVERIFIED','LIFE_SHIFT_STEP_LIMIT'].includes(error.code))throw error;
                    }
                  }
                  await deliverGood(scene,next,order,form,act(scene),design,route.chosen);
                  const delivered=next.goods.at(-1);
                  if((baseline.observed&&!delivered.observed)||delivered.practice.length<baseline.practice)
                    fail('LIFE_HANDOFF_REGRESSION');
                  break;
                }
                const updated=committedPositions(),items=committedLifeObjects(scene),cafe=await readCafe();
                await persist({...record,industry:next,bundle:await sensing.save(scene)});
                poses=updated;objects=items;economyView=cafe;
              }catch(error){
                try{await restoreCommitted();economyView=await readCafe();}
                catch(restoreError){fault=true;clearInterval(timer);throw restoreError;}
                throw error;
              }
            }
            return {version:next.version};
          });
        }finally{processing=false;}
      }
      const locationOf=(who=resident)=>districtLocation(poses,who,duo);
      const autonomy=(minute,privateView,ownerDiagnostics=false)=>{
        if(!enabled)return {};
        const state=record.autonomy??initial();
        const {memory,profile,bond,goal,commitments,growth,exploration,lastProposalRejection,...visible}=state;
        if(!ownerDiagnostics)visible.history=residentPolicyHistory(visible.history);
        if(!privateView&&visible.history.some(e=>isUse(e.action)))visible.history=visible.history.map(e=>isUse(e.action)?{minute:e.minute,source:e.source,status:e.status,action:'object-use'}:e);
        let details={};
        if(privateView){
          const at=state.paused?(state.history.at(-1)?.minute??0):minute;
          const finance=finances(Math.floor(at/1440));
          const {agenda}=openEnded?{agenda:[]}:duo?prepare(state,enabled.profile,at,locationOf(),finance,{requireRestProof:!!restConfig}).intent
            :plan(state,at,locationOf(),finance,profileFor(state));
          const scoped=residentMemoryView(memory,memoryScope(resident));
          details={...(ownerDiagnostics&&lastProposalRejection?{lastProposalRejection}:{}),...(ownerDiagnostics&&growth?{growth}:{}),...(commitments?{commitments}:{}),memory:ownerDiagnostics?scoped:residentPolicyMemory(scoped),
            ...(ownerDiagnostics&&exploration?{exploration}:{}),agenda,...(localPlan?{profile:profileFor(state),bond,...(duo?{goal}:{})}:{})};
        }
        return {autonomy:{...visible,lesson:lesson(state.piano),...details,balance:wallet.balance,
          ledger:wallet.receipts,lampOwned:economyView.lamp.ownerId===resident,lampInstalled:economyView.lamp.ownerId===resident&&economyView.lamp.installed}};
      };
      const observe=p=>{
        authorize(p);
        const v=clock.observe(principal),allow=id=>p===principal||id===readers.get(p);
        if(playerPrincipal&&p===playerPrincipal)return structuredClone({worldKey:record.worldKey,epoch:v.epoch,sequence,gameMinute:v.gameMinute,
          fault:fault||v.fault,positions:poses,...(record.research?{knowledge:worldKnowledge(record.research)}:{}),...industryObservation(p),...autonomy(v.gameMinute,false),playerVersion:playerVersion(),playerRequests:record.playerRequests??[],economy:economyView,objects});
        const events=v.events.filter(isShift);
        const {growth:peerGrowth,exploration:peerExploration,lastProposalRejection:peerRejection,...peer}=record.peerState??initial();
        const complete=record.receipts.filter(r=>r.status==='verified');
        const byId=new Map(events.map(e=>[e.id,e]));
        const label=r=>byId.get(r.id).label;
        const activity=Object.fromEntries(residentIds.filter(allow).map(id=>[id,{
          homeBreaks:complete.filter(r=>r.residentId===id&&label(r)===BREAK).map(r=>r.id),
          studioShifts:complete.filter(r=>r.residentId===id&&label(r)===SHIFT).map(r=>r.id),
          meetings:complete.filter(r=>label(r)===MEETING&&(r.residentId===id||r.peer.residentId===id))
            .map(r=>({id:r.id,peer:r.residentId===id?r.peer.residentId:r.residentId}))
        }]));
        return structuredClone({worldKey:record.worldKey,epoch:v.epoch,sequence,gameMinute:v.gameMinute,revision:v.revision,fault:fault||v.fault,
          ...industryObservation(p),events:events.filter(e=>allow(e.residentId)),
          receipts:record.receipts.filter(r=>allow(r.residentId)).map(r=>{
            if(p===principal)return r;
            const {peer,...own}=r;return own;
          }),
          ...(allow(resident)?autonomy(v.gameMinute,true,p===principal):{}),
          ...(peerPolicy&&record.research?{research:p===principal?record.research:researchView(record.research,readers.get(p))}:{}),
          ...((duo||peerPolicy)&&allow(residentIds[1])?{peerState:{...peer,...(p===principal&&peerRejection?{lastProposalRejection:peerRejection}:{}),...(p===principal&&peerGrowth?{growth:peerGrowth}:{}),
            ...(p===principal&&peerExploration?{exploration:peerExploration}:{}),
            ...(p===principal?{}:{history:residentPolicyHistory(peer.history)}),
            ...(peer.memory?{memory:p===principal?residentMemoryView(peer.memory,memoryScope(residentIds[1])):
              residentPolicyMemory(residentMemoryView(peer.memory,memoryScope(residentIds[1])))}:{}),
            paused:record.autonomy?.paused??false}}:{}),activity,positions:Object.fromEntries(Object.entries(poses).filter(([id])=>allow(id))),...(p===principal?{objects}:{})});
      };
      async function wake(){
        const before=clock.observe(principal).revision;
        const v=await clock.tick(principal);
        if(v.revision!==before)controller?.abort();
        const event=v.events.find(e=>isShift(e)&&e.status==='awaiting-execution'&&!record.receipts.some(r=>r.id===e.id));
        if(!event)return;
        const started={id:event.id,residentId:event.residentId,status:'started'};
        try{
          await persist({...record,receipts:[...record.receipts,started]});
          const result=await arrive(scene,event,maxSteps),nextPoses=committedPositions(),nextEconomy=await readCafe(),nextObjects=committedLifeObjects(scene);
          await persist({...record,bundle:await sensing.save(scene),receipts:[...record.receipts.slice(0,-1),result]});
          poses=nextPoses;economyView=nextEconomy;objects=nextObjects;
        }catch(error){fault=true;clearInterval(timer);throw error;}
      }
      // Only the host can issue a move. Never await model I/O in the world queue.
      async function cycle(){
        if(duo)return enqueue(async()=>{
          if(closed||record.autonomy?.paused)return;
          const minute=clock.observe(principal).gameMinute;
          const pair=[
            prepare(record.autonomy,enabled.profile,minute,locationOf(),finances(Math.floor(minute/1440)),{requireRestProof:!!restConfig}),
            prepare(record.peerState,enabled.peerProfile,minute,locationOf(residentIds[1]),undefined,{requireRestProof:!!restConfig})
          ];
          if(usage||enabled?.emergence)for(const [i,entry] of pair.entries())if(entry.ready)entry.intent=addOffers(entry.intent,residentIds[i],entry.state,minute);
          const choices=coordinate(pair,minute);
          for(const i of [0,1]){
            const action=choices[i];
            if(!action)continue;
            const {state,intent}=pair[i];
            await perform(residentIds[i],state,{...intent,agenda:[action]},minute,{action,source:'rule'},
              action==='meet_peer'?pair[1]:null);
            if(action==='meet_peer')break;
            // A demonstrated procedure is new evidence. The next resident gets
            // its own fresh, authorized view before committing its reserved turn.
            if(i===0&&enabled.emergence&&catalog?.share&&isUse(action)&&record.autonomy.history.at(-1)?.use?.verified&&pair[1].ready){
              const next=prepare(record.peerState,enabled.peerProfile,minute,locationOf(residentIds[1]),undefined,{requireRestProof:!!restConfig});
              next.intent=addOffers(next.intent,residentIds[1],next.state,minute);
              pair[1]=next;
              choices[1]=coordinate([{ready:false,state:record.autonomy,intent:pair[0].intent},next],minute)[1];
            }
          }
        });
        await openTurn(resident,'autonomy',policy);
        if(peerPolicy&&!closed&&!fault)await openTurn(residentIds[1],'peerState',peerPolicy);
      }
      async function openTurn(who,key,policy){
        let snapshot;
        try{
          snapshot=await enqueue(async()=>{
            if(!enabled||closed)return;
            let state=record[key]??initial();
            const {gameMinute:minute,revision}=clock.observe(principal);
            if(record.autonomy?.paused||state.paused||minute<state.next)return;
            const location=locationOf(who);
            if(localPlan)state={...state,profile:profileFor(state)};
            state=recoverAfterRest(state,location,!!restConfig);
            const day=Math.floor(minute/1440);
            const open=openEnded?{scope:memoryScope(who),position:poses[who],
              canSubmit:who===resident&&acceptBrief&&!(record.inventionDays?.[who]>=day)}:undefined;
            const intent=addOffers(plan(state,minute,location,who===resident?finances(day):undefined,profileFor(state),open),who,state,minute);
            if(peerPolicy&&intent.view.exploration){
              intent.book=record.research;intent.researchHistory=researchSources(record.research,who,state);
              intent.view.exploration.research=researchView(record.research,who,true,state);
            }
            // Reserve both a transport slot and durable budget before sending.
            // A busy noncooperative flight gets a local fallback, not another charge.
            const reservation=canRequestPolicy(intent)?reservePolicyTransport(policy):null;
            intent.committedCalls=intent.calls+Number(Boolean(reservation));
            try{
              let visibleObjects;
              if(reservation&&intent.view.exploration){
                if(catalog?.allowPart)intent.procedures=prepareProcedures(scene,who,grant,catalog.allowPart,{research:!!peerPolicy});
                const capture=captureVisibleObjects(scene,who,visibleToResident(who),intent.procedures);
                const goalOffers=(intent.view.offers??[]).filter(o=>o.goalRange);
                if(goalOffers.length){
                  intent.view.offers=intent.view.offers.map(({goalRange,...offer})=>offer);
                  visibleObjects=()=>{
                    const observation=capture(),observedGoals=goals.observeOffers(scene,who,goalOffers,observation.visible,grant);
                    return {...observation,...(observedGoals.length?{goals:observedGoals}:{})};
                  };
                }else visibleObjects=capture;
              }
              if(reservation)await persist({...record,[key]:{...(record[key]??initial()),day:intent.day,calls:intent.committedCalls}});
              controller=new AbortController();
              return {state,intent,sequence,revision,minute,controller,reservation,visibleObjects,signal:controller.signal};
            }catch(error){reservation?.release();throw error;}
          });
          if(!snapshot||closed||snapshot.signal.aborted)return;
          const {signal,intent,state,minute,reservation}=snapshot;
          let screenObservations;
          if(reservation&&screenReader&&who===resident){
            // No additional world mutation or model slot. The branded local
            // reader owns a bounded deadline and rechecks the live grant.
            let observations=[];
            try{observations=await screenReader.read(resident,{signal});}
            catch{console.warn('Life public screen observation unavailable');}
            if(signal.aborted||closed||sequence!==snapshot.sequence||clock.observe(principal).revision!==snapshot.revision)return;
            screenObservations=()=>screenReader.current(observations);
          }
          const current=()=>!closed&&!signal.aborted&&sequence===snapshot.sequence&&clock.observe(principal).revision===snapshot.revision;
          // A repair uses the original flight, deadline and world revision.
          // Reserve the extra *actual* request on disk before its dispatch.
          const reserveRepair=requestSignal=>!current()||requestSignal.aborted?false:enqueue(async()=>{
            if(!current()||requestSignal.aborted||intent.committedCalls>=24)return false;
            const nextCalls=intent.committedCalls+1;
            await persist({...record,[key]:{...record[key],calls:nextCalls}},snapshot.controller);
            intent.committedCalls=nextCalls;snapshot.sequence=sequence;
            return current()&&!requestSignal.aborted;
          });
          const decision=await choose(intent,policy,signal,{timeoutMs:policyTimeoutMs,reservation,screenObservations,visibleObjects:snapshot.visibleObjects,reserveRepair});
          if(!decision||closed||signal.aborted)return;
          await enqueue(async()=>{
            if(signal.aborted||closed||sequence!==snapshot.sequence||clock.observe(principal).revision!==snapshot.revision)return;
            // Past this boundary the admitted physical job owns its own lifecycle.
            controller=null;
            if(decision.rejected){
              // Interface rejection isn't a physical wait, a failed experiment
              // or a study origin. Keep diagnostics separate from history.
              const next=residentState.parse({...record[key],next:minute+10,
                lastProposalRejection:{minute,message:decision.rejected}});
              await persist({...record,[key]:next});
              return;
            }
            // Do not persist an unchosen rule suggestion as an unfinished utility goal.
            const selected=policy==='utility'&&intent.utility?{...intent,agenda:intent.utility.agenda}:intent;
            await perform(who,state,selected,minute,decision);
          });
        }finally{
          snapshot?.reservation?.release();
          if(controller===snapshot?.controller)controller=null;
        }
      }

      const tradeHandlers={
        [workAction]:async(account,physical,day)=>{
          await fulfillLifeWork(scene,account,physical,work,jobId(day),workContent.authorize);
          // Optional content-defined aisle clearance after verified delivery.
          if(localPlan&&work.exitPosition)await navigate(scene,resident,work.exitPosition,maxSteps);
        },
        buy_lamp:(account,physical)=>buyLifeLamp(scene,account,physical,crypto.randomUUID()),
        place_lamp:(account,physical)=>placeLifeLamp(scene,account,physical)
      };
      async function perform(resident,state,intent,minute,decision,partner=null){
          const a=decision.action;
          const target=residentDestination(poses,resident,state,a,duo);
          const waitJob=({job})=>runJob(scene,job.id,maxSteps,{allowUnverified:true});
          let ok=true;
          const startScene=scene,tick=()=>{try{return scene.inspectPhysics({id:resident}).tick;}catch{return undefined;}};
          const startTick=peerPolicy?tick():undefined;let physicsTicks;
          const measure=()=>{
            if(!peerPolicy||startScene!==scene)return;
            const elapsed=tick()-startTick;
            if(Number.isSafeInteger(elapsed)&&elapsed>=0)physicsTicks=elapsed;
          };
          // The discarded world still consumed actual simulation work; preserve
          // that cost separately from the blocked action and rolled-back state.
          const rollback=async()=>{measure();await restoreCommitted();};
          let piano=state.piano,goalResult;
          if(a==='explore'){
            const [x,z]=decision.target;
            let arrival;
            try{
              arrival=await navigate(scene,resident,[x,0,z],maxSteps);
            }catch(error){
              if(!['LIFE_SHIFT_UNVERIFIED','LIFE_SHIFT_NOT_ARRIVED','LIFE_SHIFT_STEP_LIMIT'].includes(error.code))throw error;
              await rollback();
              ok=false;
            }
            decision={...decision,journey:journeyResult(decision.target,arrival)};
          }else if(a==='experiment'){
            const receipt=await decision.procedure.execute(waitJob);
            decision={...decision,receipt};
            ok=!!receipt.jobs;
            if(!ok)await rollback();
          }else if(isUse(a)){
            const monitor=goals?.begin(scene,resident,a,grant,memoryScope(resident));
            let use;
            try{
              use=await usage.execute(scene,resident,a,waitJob,memoryScope(resident));
              goalResult=monitor?.finish(use);
            }finally{monitor?.dispose();}
            decision={...decision,use};ok=use.verified;
            if(!ok){
              // No external side effects: abandon any partial physical sequence together.
              await rollback();
            }
          }else if(a==='rest'&&restConfig){
            const selected=restService.selectResidentRest(scene,resident,restDefinitions,restConfig,state.energy);
            const result=selected?await restService.performResidentRest(scene,{actorId:resident,...selected,
              waitJob}):{verified:false};
            ok=result.verified===true;
            if(ok)decision={...decision,rest:restService.restHistoryEvidence(selected,result)};
            else{
              // A failed transfer/exit may leave transient pose/movement leases.
              // Roll back to the last committed standing world, never save or credit it.
              await rollback();
            }
          }else if(a==='meet_peer'){
            try{
              await arrive(scene,{id:crypto.randomUUID(),residentId:resident,label:MEETING},maxSteps);
            }catch(error){
              if(!['LIFE_SHIFT_UNVERIFIED','LIFE_SHIFT_NOT_ARRIVED','LIFE_SHIFT_NOT_TOGETHER','LIFE_SHIFT_STEP_LIMIT'].includes(error.code))throw error;
              // Neither participant keeps a partial move from a failed rendezvous.
              await rollback();
              ok=false;
            }
          }else if(a==='practice_piano'){
            try{
              const {targetId,point}=options.autonomy?.pianoPracticeBinding??pianoPracticeBinding;
              const resolve=()=>{
                const item=scene.inspect(targetId,{actor:resident});
                if(item.interactionPoints)return item.interactionPoints.find(p=>p.id===point.id)?.world;
                // Only old saves of the unconfigured default district lack the authored point.
                if(options.autonomy?.pianoPracticeBinding)return null;
                const pose=scene.inspectPhysics({id:targetId});
                const transform=scene.observe().objects.find(o=>o.id===targetId)?.transform;
                return transform?projectInteractionPoint(point,{...pose,scale:transform.scale}):null;
              };
              const stance=resolve();if(!stance)fail('PIANO_INTERACTION_POINT_UNAVAILABLE');
              const arrived=await navigate(scene,resident,stance.position,maxSteps);
              const current=resolve();if(!current||!near(arrived.position,current.position))fail('LIFE_SHIFT_NOT_ARRIVED');
              piano=await rehearse(scene,resident,piano,intent.day,
                input=>runJob(scene,scene.interact(input).id,maxSteps),targetId);
            }catch(error){ok=false;console.warn('Practice blocked',error.code??error.message);}
          }else if(Object.hasOwn(tradeHandlers,a)){
            if(resident!==residentIds[0])fail('LIFE_SHIFT_FORBIDDEN');
            const account=residentWallet();
            const physical=input=>runJob(scene,scene.interact({actor:resident,...input}).id,maxSteps);
            try{
              await tradeHandlers[a](account,physical,intent.day);
            }catch(error){
              // No external effects. Discard partial reservations, carries and payments together.
              await rollback();
              ok=false;
              console.warn('Resident trade blocked',a,error.code??'LIFE_TRADE_FAILED');
            }
          }else if(target){
            try{await navigate(scene,resident,target,maxSteps);}
            catch(error){
              if(!['LIFE_SHIFT_UNVERIFIED','LIFE_SHIFT_NOT_ARRIVED'].includes(error.code))throw error;
              ok=false;
            }
          }else if(a!=='wait'&&a!=='rest')fail('LIFE_SHIFT_ACTION_UNSUPPORTED');
          measure();
          if(physicsTicks!==undefined)decision={...decision,physicsTicks};
          const updatedWallet=residentWallet().status();
          const commitments=goals?.settle(state,goalResult,memoryScope(resident),{observeResearch:!!peerPolicy});
          const next=advance({...state,...(commitments?{commitments}:{}),...(piano?{piano}:{}),day:intent.day,calls:intent.committedCalls??intent.calls},minute,decision,ok,intent.agenda,updatedWallet.balance-wallet.balance,{...memoryScope(resident),scene,growthIntent:intent.growth,openEnded});
          // Align the next successful decision with the shared hour after short retries.
          if(duo&&ok&&state.history.at(-1)?.status==='blocked'&&minute%60!==0)
            next.next=minute+60-minute%60;
          const updated=committedPositions();
          const cafe=await readCafe(),items=committedLifeObjects(scene);
          const changes=resident===residentIds[0]?{autonomy:next}:{peerState:next};
          if(peerPolicy&&(Object.hasOwn(decision,'study')||decision.publish||decision.retest||decision.receipt))
            changes.research=recordResearch(record.research,record.worldKey,resident,minute,decision);
          if(partner){
            changes.peerState=advance({...partner.state,day:intent.day,calls:0},minute,decision,ok,partner.intent.agenda,0,memoryScope(residentIds[1]));
          }
          await persist({...record,...changes,bundle:await sensing.save(scene)});
          poses=updated;wallet=updatedWallet;economyView=cafe;objects=items;
      }
      async function priorRequest(id){
        if(!archive.has(id))return record.playerRequests?.find(r=>r.id===id);
        const row=(await readPage(archive.get(id))).find(r=>r.id===id);
        if(!row)fail('LIFE_SHIFT_BAD_CHECKPOINT');
        return row;
      }
      async function startRequest(started,bundle=record.bundle){
        let rows=record.playerRequests??[];
        const version=playerVersion()+1;
        if(rows.length>=recentLimit){
          // Keep financial receipts in the checkpoint for reconciliation and the UI.
          const walks=rows.filter(r=>!r.activity&&r.status!=='started').slice(0,pageSize);
          if(walks.length!==pageSize)fail('LIFE_PLAYER_CAPACITY');
          const page=archive.size/pageSize;
          await pageFile(page).write({scope,page,walks});
          for(const r of walks)archive.set(r.id,page);
          rows=rows.filter(r=>!archive.has(r.id));
        }
        await persist({...record,bundle,playerVersion:version,playerRequests:[...rows,started]});
      }
      async function finishRequest(result){
        await persist({...record,bundle:await sensing.save(scene),
          playerRequests:[...record.playerRequests.slice(0,-1),result]});
      }
      function shopAction(p,input,activity){
        if(!playerPrincipal||p!==playerPrincipal||closed)fail('LIFE_PLAYER_FORBIDDEN');
        const {id,epoch,expectedVersion}=z.strictObject({id:z.uuid(),epoch:z.uuid(),expectedVersion:z.int().nonnegative()}).parse(input);
        return enqueue(async()=>{
          if(epoch!==clock.observe(principal).epoch)fail('LIFE_PLAYER_STALE_SESSION');
          const rows=record.playerRequests??[],previous=await priorRequest(id);
          if(previous){if(previous.activity!==activity)fail('LIFE_PLAYER_REQUEST_CONFLICT');return structuredClone(previous);}
          if(playerVersion()!==expectedVersion)fail('LIFE_PLAYER_VERSION_CONFLICT');
          if(rows.some(r=>r.activity===activity&&r.status==='unknown'))fail('LIFE_SHOP_REVIEW_REQUIRED');
          const lamp=economyView.lamp;
          const service=['restock','clear','serve'].includes(activity);
          if(service){
            if(activity==='serve'?!economyView.canServe:activity==='clear'?!economyView.clearable:!economyView.reserve||economyView.stock>=defaultWorkBinding.stock[0].capacity)
              fail('LIFE_CAFE_NOT_NEEDED');
          }else if(activity==='buy-lamp'){
            if(lamp.ownerId)fail('LIFE_ECONOMY_SOLD_OUT');
            if(economyView.balance<lamp.price)fail('LIFE_ECONOMY_INSUFFICIENT_BALANCE');
            if(!lamp.onCounter)fail('LIFE_SHOP_LAMP_NOT_ON_COUNTER');
          }else{
            if(lamp.ownerId!==actorId)fail('LIFE_SHOP_NOT_OWNED');
            if(lamp.installed)fail('LIFE_SHOP_ALREADY_INSTALLED');
            if(!lamp.onCounter)fail('LIFE_SHOP_PLACE_UNAVAILABLE');
          }
          const started={id,activity,status:'started'};
          // Service operations have no external effects. Commit the result and
          // world together or restore the last checkpoint on physical failure.
          let committing=!service;
          try{
            if(!service)await startRequest(started);
            const physical=async input=>runJob(scene,scene.interact({actor:actorId,...input}).id,maxSteps);
            const outcome=service?await serviceCafe(scene,economy,physical,id,activity):activity==='buy-lamp'?await buyLifeLamp(scene,economy,physical,id):await placeLifeLamp(scene,economy,physical);
            const result={...started,status:'verified',...outcome},nextPoses=committedPositions(),nextEconomy=await readCafe(),nextObjects=committedLifeObjects(scene);
            if(service){
              const bundle=await sensing.save(scene);
              committing=true;
              await startRequest(result,bundle);
            }else await finishRequest(result);
            poses=nextPoses;economyView=nextEconomy;objects=nextObjects;return structuredClone(result);
          }catch(error){
            if(!committing){
              try{
                await restoreCommitted();
                economyView=await readCafe();
              }catch(restoreError){fault=true;clearInterval(timer);throw restoreError;}
              fail('LIFE_CAFE_BLOCKED');
            }
            fault=true;clearInterval(timer);throw error;
          }
        });
      }
      const api=Object.freeze({observe,
        async approvedInventionBench(p,targets,reference){
          authorize(p,true);
          if(!Array.isArray(targets)||!targets.length||targets.length>installationLimit||
            !(catalog?.installation||catalog?.installations))return null;
          const {readApprovedLifeCatalogue}=await import('../../../agent-host/LifeStudioCreator.js');
          // A pupil used a DIFFERENT target. Compare against the inventor's original
          // independently tested work, not an easier geometry supplied by the pupil.
          const entries=readApprovedLifeCatalogue(catalog).filter(e=>e.approval.recipe.id+'@'+e.approval.recipe.version===reference);
          const first=entries[0];
          if(!first?.trialWorld||new Set(entries.map(e=>e.approval.digest)).size!==1||
            targets.length!==first.recipe.recipe.slots.length||
            !entries.every(e=>installedRows.some(r=>r.id===e.approval.id&&r.digest===e.approval.digest)&&allowInstalled(e.approval.id)))return null;
          return {world:first.trialWorld,...first.recipe,cases:first.trialCases};
        },
        claimResidentProblem(p,who=resident,studio=false){
          authorize(p,true);
          if(!residentIds.includes(who))fail('LIFE_SHIFT_BAD_RESIDENT');
          return enqueue(async()=>{
            const minute=clock.observe(principal).gameMinute,day=Math.floor(minute/1440);
            const state=who===resident?record.autonomy:record.peerState;
            const event=state?.history.at(-1),attempt=event?.use;
            const trial=state?.exploration?.experiment;
            const direct=acceptBrief&&trial?.status==='requested'&&trial.minute===event?.minute;
            if(enabled&&(studio||direct)&&who===resident&&event?.action==='creation_studio'&&event.status==='verified'&&
              !fault&&!state.paused&&minute<state.next&&record.claimedStudioMinute!==event.minute&&
              !(record.inventionDays?.[who]>=day)){
              if(direct&&locationOf(who)!=='creation_studio')return null;
              const next={...record,claimedStudioMinute:event.minute,inventionDays:{...record.inventionDays,[who]:day}};
              if(direct)next.autonomy={...state,exploration:{...state.exploration,experiment:{...trial,status:'submitted'}}};
              await persist(next);
              return {visitMinute:event.minute,id:'studio_'+who+'_'+event.minute,
                ...(direct?{summary:trial.brief}:{history:residentPolicyHistory(state.history.slice(-6))})};
            }
            const revise=attempt?.verified===true&&attempt.discovery?.kind==='reproduction'&&attempt.jobs?.length>0;
            if(!enabled||record.autonomy?.paused||!event||!isUse(event.action)||event.minute>minute||
              Math.floor(event.minute/1440)!==day||(!revise&&!(event.status==='blocked'&&attempt?.verified===false))||
              record.claimedStudioMinute>=minute||record.inventionDays?.[who]>=day)return null;
            // A resident sees only its own current, permitted problem. Send structural
            // operations, not owner diagnostics, hidden state, coordinates or peer memory.
            const [,target,reference,...others]=event.action.split(':');
            if(![target,...others].every(id=>grant?.({actor:who,target:id,request:null})===true))return null;
            const compiled=catalog?.recipes?.find(e=>e.recipe.id+'@'+e.recipe.version===reference);
            if(!compiled)return null;
            const bindings=new Map(compiled.recipe.slots.map((slot,i)=>[slot,[target,...others][i]]));
            if(!compiled.recipe.steps.every(s=>grant({actor:who,target:bindings.get(s.slot),request:{action:'invoke',actor:who,
              target:bindings.get(s.slot),source:s.source,name:s.name,...(s.partName?{partName:s.partName}:{}),args:s.args}})===true))return null;
            // Only send the currently authorized operation the resident performed,
            // never owner test criteria, instance coordinates or another actor's memory.
            const operations=compiled.recipe.steps.map(({slot,source,name,partName,args})=>({slot,source,name,
              ...(partName?{partName}:{}),...(args&&Object.keys(args).length?{args}:{})}));
            const reason=residentPolicyHistory([event])[0].use?.reason;
            const summary=(revise?'I reproduced this procedure. Return a shorter recipe on the same slots and original test world, with a new version.':
              'My attempted use did not verify. Invent and test a procedure for its intended use.')+
              ' Observed procedure: '+JSON.stringify({reference,description:compiled.recipe.description,
                ...(reason?{reason}:{}),slots:compiled.recipe.slots,steps:operations});
            if(summary.length>2000)return null;
            await persist({...record,claimedStudioMinute:minute,inventionDays:{...record.inventionDays,[who]:day}});
            return {visitMinute:minute,id:'invention_'+who+'_'+minute,summary,residentId:who,
              ...(revise?{baseline:{reference,steps:attempt.jobs.length,targets:[target,...others]}}:{})};
          });
        },
        claimStudioVisit(p){
          if(closed||p!==principal)fail('LIFE_STUDIO_FORBIDDEN');
          return enqueue(async()=>{
            const {autonomy:state,fault,gameMinute}=observe(p);
            const visit=state?.history.at(-1);
            if(fault||state?.paused||visit?.action!=='creation_studio'||
               visit.status!=='verified'||gameMinute>=state.next)fail('LIFE_STUDIO_VISIT_REQUIRED');
            if(record.claimedStudioMinute===visit.minute)fail('LIFE_STUDIO_VISIT_USED');
            // Reserve before contacting the provider, even if its response is lost.
            const next={...record,claimedStudioMinute:visit.minute};
            await disk.write(next);
            record=next;
            return visit.minute;
          });
        },
        serve:(p,input)=>shopAction(p,input,'serve'),
        restock:(p,input)=>shopAction(p,input,'restock'),
        clearCup:(p,input)=>shopAction(p,input,'clear'),
        buyLamp:(p,input)=>shopAction(p,input,'buy-lamp'),
        placeLamp:(p,input)=>shopAction(p,input,'place-lamp'),
        walk(p,input){
          if(!playerPrincipal||p!==playerPrincipal||closed)fail('LIFE_PLAYER_FORBIDDEN');
          const {id,epoch,expectedVersion,place}=z.strictObject({id:z.uuid(),epoch:z.uuid(),expectedVersion:z.int().nonnegative(),place:z.enum(Object.keys(destination))}).parse(input);
          return enqueue(async()=>{
            if(epoch!==clock.observe(principal).epoch)fail('LIFE_PLAYER_STALE_SESSION');
            const previous=await priorRequest(id);
            if(previous){if(previous.activity||previous.place!==place)fail('LIFE_PLAYER_REQUEST_CONFLICT');return structuredClone(previous);}
            if(playerVersion()!==expectedVersion)fail('LIFE_PLAYER_VERSION_CONFLICT');
            const started={id,place,status:'started'};
            try{
              await startRequest(started);
              const {jobId,position,steps}=await navigate(scene,actorId,destination[place],maxSteps);
              const result={...started,status:'verified',jobId,position,steps},nextPoses=committedPositions(),nextEconomy=await readCafe(),nextObjects=committedLifeObjects(scene);
              await finishRequest(result);
              poses=nextPoses;economyView=nextEconomy;objects=nextObjects;return structuredClone(result);
            }catch(error){fault=true;clearInterval(timer);throw error;}
          });
        },
        coffee(p,input){
          if(!playerPrincipal||p!==playerPrincipal||closed)fail('LIFE_PLAYER_FORBIDDEN');
          const {id,epoch,expectedVersion}=z.strictObject({id:z.uuid(),epoch:z.uuid(),expectedVersion:z.int().nonnegative()}).parse(input);
          return enqueue(async()=>{
            if(epoch!==clock.observe(principal).epoch)fail('LIFE_PLAYER_STALE_SESSION');
            const rows=record.playerRequests??[],previous=await priorRequest(id);
            if(previous){if(previous.activity!=='coffee')fail('LIFE_PLAYER_REQUEST_CONFLICT');return structuredClone(previous);}
            if(playerVersion()!==expectedVersion)fail('LIFE_PLAYER_VERSION_CONFLICT');
            if(rows.some(r=>r.activity==='coffee'&&r.status==='unknown'))fail('LIFE_CAFE_REVIEW_REQUIRED');
            if(economyView.orderStatus==='completed')fail('LIFE_CAFE_ALREADY_COMPLETED');
            const started={id,activity:'coffee',status:'started'};
            try{
              await startRequest(started);
              const result={...started,status:'verified',...await fulfillLifeCoffee(scene,economy,async input=>{
                const execute=()=>runJob(scene,scene.interact({actor:actorId,...input}).id,maxSteps);
                try{await execute();}
                catch(error){
                  // Replan from the settled position after a blocked approach. Never retry a trade.
                  if(input.action!=='navigate'||error.code!=='LIFE_SHIFT_UNVERIFIED')throw error;
                  await execute();
                }
              })},nextPoses=committedPositions(),nextEconomy=await readCafe(),nextObjects=committedLifeObjects(scene);
              await finishRequest(result);
              poses=nextPoses;economyView=nextEconomy;objects=nextObjects;return structuredClone(result);
            }catch(error){fault=true;clearInterval(timer);throw error;}
          });
        },
        schedule(p,{epoch,expectedRevision,id,residentId,dueMinute,activity='shift'}={}){
          authorize(p,true);
          if(!residentIds.includes(residentId))fail('LIFE_SHIFT_BAD_RESIDENT');
          if(typeof activity!=='string'||!Object.hasOwn(labels,activity))fail('LIFE_SHIFT_BAD_ACTIVITY');
          return enqueue(async()=>{
            const before=clock.observe(principal).revision;
            const row=await clock.schedule(principal,{epoch,expectedRevision,event:{id,residentId,dueMinute,kind:'physical',label:labels[activity]}});
            if(clock.observe(principal).revision!==before)controller?.abort();
            const receipts=activeReceipts();
            if(receipts.length!==record.receipts.length){
              try{await persist({...record,receipts});}
              catch(error){fault=true;clearInterval(timer);throw error;}
            }
            return row;
          });
        },
        pause(p,{epoch,paused}){
          authorize(p,true);
          if(!enabled||typeof paused!=='boolean'||epoch!==clock.observe(principal).epoch)fail('LIFE_AUTONOMY_INVALID');
          controller?.abort();industryGeneration++;
          return enqueue(async()=>{
            await persist({...record,autonomy:{...(record.autonomy??initial()),paused}});
            return {paused};
          });
        },
        industry(p,input){authorize(p,true);return dispatch(z.strictObject({epoch:z.uuid(),version:z.int().nonnegative()}).parse(input));},
        wake(p){authorize(p,true);return tick();}
      });
      // Each wake services the authoritative clock/one due physical obligation.
      // The optional decision flight never holds that lane or the timer pending bit.
      let pending=false;
      const onFault=error=>{fault=true;clearInterval(timer);throw error;};
      function tick(waitDecision=true){
        const prior=running;
        if(!servicing)servicing=enqueue(wake).catch(onFault).finally(()=>{servicing=null;});
        return servicing.then(()=>{
          if(closed||fault||!enabled)return;
          // A second wake during model I/O services obligations without waiting
          // for or duplicating that decision. Ordinary rule callers may join.
          if(prior||running)return waitDecision&&typeof policy!=='function'?running??prior:undefined;
          running=cycle().catch(onFault).then(async()=>{
            if(plant&&!closed&&!fault){
              try{await dispatch();}catch{if(!closed)console.warn('Life industry unavailable');}
            }
            if(closed||fault||!invention)return;
            // Isolated trials run outside the world mutation queue; issues in an
            // optional inventor must never stop the resident clock. No auto-approval.
            for(const residentId of duo?residentIds:[resident]){
              try{
                const trial=acceptBrief&&record.autonomy?.exploration?.experiment;
                let r;
                try{r=await invention.propose({host:api,principal,residentId,signal:inventionLifetime.signal});}
                finally{
                  if(!closed&&trial?.status==='requested')await enqueue(()=>finishTrial(trial.minute,r));
                }
                if(!closed&&r?.status!=='no-problem')await invention.onResult(r,residentId);
              }catch{if(!closed)console.warn('Life invention unavailable');}
            }
          }).finally(()=>{running=null;});
          running.catch(()=>{}); // Also observe background failure.
          return waitDecision?running:undefined;
        });
      }
      timer=setInterval(()=>{if(pending||fault)return;pending=true;
        tick(false).catch(()=>{fault=true;clearInterval(timer);}).finally(()=>{pending=false;});
      },pollMs);
      return await serve(api);
    }finally{closed=true;inventionLifetime.abort();unbindScreen();controller?.abort();clearInterval(timer);await tail;await running?.catch(()=>{});scene.close();}
  });
}
