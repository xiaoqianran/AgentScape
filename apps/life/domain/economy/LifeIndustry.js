import {racks,displayAssets} from './WorkshopGoods.js';
import * as z from 'zod/v4';
import {residentIds} from '../../district.js';
import {createHash} from 'node:crypto';
import {canonicalJson} from '../../../../foundation/canonicalJson.js';

// Recipes describe one unit. Only leaves are purchased from the district.
export const districtTrades={
  木凳:{inputs:{木板:2},ticks:5,price:13,demand:4},
  木板:{features:["支撑"],inputs:{原木:1},ticks:3},
  布包:{inputs:{帆布:1,纱线:1},ticks:4,price:16,demand:4},
  帆布:{features:["包覆","支撑"],inputs:{纱线:2},ticks:4},
  纱线:{features:["柔软","系紧"],inputs:{棉花:1},ticks:2}
};
// Content specifies needs and component properties, not finished recipes.
export const livingNeeds=[
  {after:'rest',need:'坐垫',base:'支撑',finish:'柔软'},
  {after:'practice_piano',need:'乐谱袋',base:'包覆',finish:'系紧'}
];
const natural=z.int().nonnegative(),stock=z.record(z.string(),natural);
const resident=z.enum(residentIds);
const design=z.array(z.int().min(1).max(4)).min(1).max(32);
const standardTool={material:'零件',build:2,life:2,repairs:1};
const item=z.strictObject({life:natural,repairs:natural});
const goal=z.strictObject({retain:z.int().min(0).max(3),access:z.int().min(1).max(4)});
const request=z.strictObject({goal:goal.optional(),buyer:resident,need:z.string().min(1)});
const contract=z.strictObject({request:request.optional(),product:z.string(),owner:resident,worker:resident,price:natural,wage:natural,
  quantity:natural,lanes:design,tool:z.string(),cost:natural});
const result=contract.extend({paid:natural,manual:natural,elapsed:natural,learned:z.boolean(),copied:z.boolean(),
  steps:z.array(z.strictObject({name:z.string(),units:natural,ticks:natural,actor:resident})),source:z.string()});
// Independent workshop mode uses the same material-flow executor and ledger.
// Job IDs identify committed simulated production, never physical Scene Jobs.
const hash=z.string().regex(/^[a-f0-9]{64}$/),positive=z.int().positive();
const jobFields={job:z.uuid(),minute:natural,kind:z.enum(['sale','sample']),scope:hash,inputs:stock,
  workTicks:natural,maintenanceTicks:natural,maintenance:z.array(z.enum(['build','repair','recycle'])),
  tooling:z.strictObject({material:z.string(),delta:z.int()}).optional(),
  finding:z.uuid().optional()};
const jobResult=result.extend(jobFields);
const finding=z.strictObject({id:z.uuid(),author:resident,product:z.string(),scope:hash,lanes:design,
  minQuantity:positive,maxQuantity:positive,publishedAt:natural,demonstration:z.uuid(),replication:z.uuid().optional(),counterexample:z.uuid().optional()})
  .refine(f=>f.minQuantity<=f.maxQuantity);
const workshop=z.strictObject({samples:stock,findings:z.array(finding).max(32),elapsed:natural,
  rejections:z.array(z.strictObject({actor:resident,minute:natural,message:z.string().max(160)})).max(residentIds.length).optional()});
const jobLimit=128;
const toolKey=(owner,scope,lanes)=>owner+'/'+scope+'/'+lanes.join('.');
const sameDesign=(a,b)=>a.length===b.length&&a.every((n,i)=>n===b[i]);
function matchingJob(f,j){
  return j&&f?.lanes&&j.product===f.product&&j.scope===f.scope&&sameDesign(j.lanes,f.lanes)&&j.quantity>=f.minQuantity&&j.quantity<=f.maxQuantity;
}
const improved=j=>j.workTicks<j.manual;
function validWorkshop(s){
  if(!s.workshop)return s.history.length<=8&&s.history.every(r=>!Object.hasOwn(r,'job'));
  if(s.pending||s.history.some(r=>!Object.hasOwn(r,'job'))||s.history.length>jobLimit||
      new Set((s.workshop.rejections??[]).map(r=>r.actor)).size!==(s.workshop.rejections??[]).length)return false;
  const jobs=new Map(s.history.map(j=>[j.job,j]));
  if(jobs.size!==s.history.length||new Set(s.workshop.findings.map(f=>f.id)).size!==s.workshop.findings.length||
      s.workshop.elapsed!==s.version*responseTicks+s.history.reduce((sum,j)=>sum+j.elapsed,0)||s.next<s.workshop.elapsed)return false;
  const total=kind=>s.history.filter(j=>j.kind===kind).reduce((rows,j)=>{
    const id=kind==='sale'?j.product:key(j.owner,j.product);rows[id]=(rows[id]??0)+j.quantity;return rows;
  },{});
  if(canonicalJson(total('sale'))!==canonicalJson(s.sold)||canonicalJson(total('sample'))!==canonicalJson(s.workshop.samples))return false;
  if(s.history.some((j,i)=>j.owner!==j.worker||j.wage!==0||j.elapsed!==j.workTicks+j.maintenanceTicks||
      j.paid!==(j.kind==='sale'?j.quantity*j.price:0)||j.cost!==Object.values(j.inputs).reduce((a,b)=>a+b,0)||
      j.quantity<=0||!j.steps.length||j.steps.length!==j.lanes.length||j.lanes.reduce((n,x)=>n+x-1,0)>2||
      j.steps.some(p=>p.actor!==j.owner||p.units<=0||p.ticks<=0)||j.steps.at(-1).name!==j.product||j.steps.at(-1).units!==j.quantity||
      j.workTicks!==j.steps.reduce((n,p)=>n+p.ticks,0)||j.workTicks>j.manual||!!j.tooling!==j.lanes.some(n=>n>1)||j.tool!==(j.lanes.some(n=>n>1)?toolKey(j.owner,j.scope,j.lanes):'manual')||
      (i>0&&j.minute<s.history[i-1].minute+s.history[i-1].elapsed+responseTicks)||j.finding&&!s.workshop.findings.some(f=>f.id===j.finding&&j.minute>f.publishedAt&&matchingJob(f,j))))return false;
  for(const f of s.workshop.findings){
    const d=jobs.get(f.demonstration),p=jobs.get(f.replication),c=jobs.get(f.counterexample);
    if(!matchingJob(f,d)||d.owner!==f.author||!improved(d)||f.publishedAt<=d.minute||f.publishedAt>=s.next)return false;
    if(f.replication&&(!matchingJob(f,p)||p.owner===f.author||p.tool===d.tool||p.minute<=f.publishedAt||p.finding!==f.id||!improved(p)))return false;
    if(f.counterexample&&(!matchingJob(f,c)||c.minute<=f.publishedAt||c.finding!==f.id||improved(c)||p&&c.minute<=p.minute))return false;
  }
  return true;
}
export const industrySchema=z.strictObject({
  goods:z.array(z.strictObject({design:z.strictObject({
      route:z.strictObject({walk:natural,handling:natural,excessCm:natural,direct:natural.nullable(),chosen:z.boolean()}).optional(),
      edges:z.literal([0,1,3]).optional(),turn:z.boolean(),form:z.enum(['life_cushion','life_satchel']),
      rejected:z.array(z.string()).max(1)}).optional(),packed:z.boolean(),observed:z.boolean(),learned:z.boolean(),id:z.string(),seat:z.string(),product:z.string(),need:z.string(),buyer:resident,maker:resident,
    demo:z.array(z.string()).length(2),practice:z.union([z.tuple([]),z.tuple([z.string(),z.string()])])})).max(racks.length).optional(),
  requests:z.array(request).optional(),possessions:z.record(z.string(),z.string()).optional(),skills:stock.optional(),
  version:natural,next:natural,market:natural,cash:stock,raw:stock,sold:stock,
  tools:z.record(z.string(),item),knowledge:z.record(z.string(),design),
  repaired:natural,recycled:natural,saved:natural,pending:contract.nullable(),
  source:z.string(),history:z.array(z.union([jobResult,result])).max(jobLimit),status:z.string(),workshop:workshop.optional()
}).refine(validWorkshop);
export function newIndustry(raw={原木:48,棉花:72,零件:24}){
  return industrySchema.parse({version:0,next:0,market:1500,cash:Object.fromEntries(residentIds.map(id=>[id,60])),
    raw,sold:{},tools:{},knowledge:{},repaired:0,recycled:0,saved:0,pending:null,source:'',history:[],status:'等待报价'});
}

// Generic durable goods can be used until broken, repaired with parts or
// dismantled once. Salvage stays in the same stock used by the next build.
export function maintain(items,id,action,parts,{material,build,life,repairs}=standardTool){
  if(![build,life,repairs].every(n=>Number.isSafeInteger(n)&&n>=0)||!life||!build)throw Error('LIFE_ITEM_SPEC');
  const row=items[id];
  if(action==='build'&&!row&&parts[material]>=build){
    parts[material]-=build;items[id]={life,repairs:0};
  }else if(action==='use'&&row?.life>0)row.life--;
  else if(action==='repair'&&row?.life===0&&row.repairs<repairs&&parts[material]>0){
    parts[material]--;row.repairs++;row.life=life;
  }else if(action==='recycle'&&row){
    delete items[id];parts[material]=(parts[material]??0)+Math.floor(build/2);
  }else throw Error('LIFE_ITEM_TRANSITION');
}

export function requirements(book,product,quantity){
  const raw={},steps=new Map(),path=new Set();
  function visit(name,units){
    if(!Number.isSafeInteger(units)||units<=0||path.has(name)||path.size>32)throw Error('LIFE_RECIPE_INVALID');
    if(!Object.hasOwn(book,name)){raw[name]=(raw[name]??0)+units;return;}
    path.add(name);
    for(const [input,n] of Object.entries(book[name].inputs))visit(input,n*units);
    path.delete(name);
    steps.set(name,(steps.get(name)??0)+units);
  }
  visit(product,quantity);
  return {raw,steps:Array.from(steps,([name,units])=>({name,units,ticks:book[name].ticks}))};
}

// A jig can process several units per stroke. Replay actual material flows
// with the proposed lanes, never accept a claimed speedup or output.
export function manufacture(book,order,inventory,lanes){
  const {steps}=requirements(book,order.product,order.quantity);
  if(!design.safeParse(lanes).success||lanes.length!==steps.length||lanes.reduce((n,x)=>n+x-1,0)>2)
    throw Error('LIFE_TOOL_INVALID');
  const stock={...inventory};
  let elapsed=0,manual=0;
  const log=steps.map(({name,units,ticks},i)=>{
    for(const [input,n] of Object.entries(book[name].inputs)){
      if(!(stock[input]>=units*n))throw Error('LIFE_INPUT_MISSING');
      stock[input]-=units*n;
    }
    stock[name]=(stock[name]??0)+units;
    const time=Math.ceil(units/lanes[i])*ticks;
    elapsed+=time;manual+=units*ticks;
    return {name,units,ticks:time,actor:name===order.product?order.owner:order.worker};
  });
  return {stock,elapsed,manual,steps:log};
}

export const portableForm=spec=>spec?.form??(spec?.base==='支撑'?'life_cushion':'life_satchel');

export function handlingGoal(spec,buyer,goods=[]){
  const prior=goods.findLast(g=>g.buyer===buyer&&g.design?.form===portableForm(spec));
  const failure=prior?.design.rejected[0];
  const lost=failure==='NPC_CARRY_LOST'||failure==='LIFE_GOOD_UNSUPPORTED';
  const retain=spec.finish==='系紧'?3:lost||spec.after==='work_cafe'?1:0;
  return {retain,access:retain===3?1:3};
}

function discover(s,book,needs,residents){
  const requests=s.requests??[];
  const catalog={...book};
  const parts=feature=>Object.keys(book).filter(p=>book[p].features?.includes(feature));
  for(const spec of needs){
    const {after,need,base,finish}=spec;
    for(const buyer of residentIds){
      if(s.possessions?.[key(buyer,need)]||requests.some(r=>r.buyer===buyer&&r.need===need))continue;
      if(!residents[buyer]?.history.some(e=>e.status==='verified'&&e.action===after))continue;
      requests.push({buyer,need,goal:handlingGoal(spec,buyer,s.goods)});
    }
    if(!requests.some(r=>r.need===need)||s.goods?.length>=racks.length)continue;
    for(const a of parts(base))for(const b of parts(finish)){
      if(a===b)continue;
      const product=a+'·'+b+need;
      if(Object.hasOwn(catalog,product))continue;
      const recipe={inputs:{[a]:1,[b]:1},ticks:book[a].ticks+book[b].ticks,need,demand:1};
      catalog[product]=recipe;
      const {raw,steps}=requirements(catalog,product,1);
      recipe.price=Object.values(raw).reduce((n,v)=>n+v,0)+labor(steps)+recipe.ticks;
    }
  }
  if(requests.length)s.requests=requests;
  return catalog;
}
function experience(s,owner,steps){
  const partner=residentIds.find(id=>id!==owner);
  return steps.reduce((total,r,i)=>total+(s.skills?.[key(i===steps.length-1?owner:partner,r.name)]??0),0);
}
const labor=steps=>Math.ceil(steps.slice(0,-1).reduce((n,r)=>n+r.ticks*r.units,0)/6);
function quote(s,book,product,discount){
  const {price,demand,need}=book[product];
  if(need&&discount)return;
  if(![0,1].includes(discount)||price<=discount)return;
  const unit=requirements(book,product,1).raw;
  const quantity=Math.min(demand+discount,...Object.entries(unit).map(([k,n])=>Math.floor((s.raw[k]??0)/n)));
  if(!quantity)return;
  const {raw,steps}=requirements(book,product,quantity);
  const cost=Object.values(raw).reduce((a,b)=>a+b,0);
  if(Object.entries(raw).some(([k,n])=>!(s.raw[k]>=n))||(!need&&s.market<(price-discount)*quantity))return;
  const wage=labor(steps);
  const profit=(price-discount)*quantity-cost-wage;
  if(profit<=0)return;
  return {product,price:price-discount,quantity,cost,wage,profit,steps,raw};
}

function prototype(steps){
  const lanes=steps.map(()=>1);
  for(let k=0;k<2;k++){
    const gain=steps.map(({units,ticks},i)=>ticks*(Math.ceil(units/lanes[i])-Math.ceil(units/(lanes[i]+1))));
    if(Math.max(...gain)<=0)break;
    lanes[gain.indexOf(Math.max(...gain))]++;
  }
  return lanes;
}

const key=(who,product)=>who+'/'+product;
async function decide(policy,view,local){
  if(!policy)return {value:local,source:'rule'};
  try{return {value:await policy(view),source:'model'};}
  catch{return {value:local,source:'fallback'};}
}

const responseTicks=10;
function prepareTool(s,book,product,tool,raw,owner,onAction=()=>{}){
  const bags=s.goods?.filter(g=>g.buyer===owner&&g.packed&&displayAssets[g.id]==='life_satchel')??[];
  const spec=book[product].tool??standardTool;
  const spare=()=> (s.raw[spec.material]??0)-(raw[spec.material]??0);
  const supply=count=>{
    if(spare()>=count)return true;
    const shortage=count-spare();
    if(spec.material!=='零件'||bags.length<shortage)return false;
    s.raw.零件=(s.raw.零件??0)+shortage;
    for(const bag of bags.splice(0,shortage))bag.packed=false;
    return true;
  };
  const manage=action=>{maintain(s.tools,tool,action,s.raw,spec);onAction(action);};
  if(s.tools[tool]?.life===0){
    if(s.tools[tool].repairs<spec.repairs&&supply(1)){manage('repair');s.repaired++;}
    else{manage('recycle');s.recycled++;}
  }
  if(!s.tools[tool]&&supply(spec.build))manage('build');
  return !!s.tools[tool];
}

// Compare executable batches without reserving stock or wearing actual tools.
function opportunities(s,book){
  const rows=[];
  const workload=new Map(residentIds.map(id=>[id,s.history.reduce((sum,r)=>
    sum+(r.owner===id?r.steps.at(-1)?.ticks??0:0),0)]));
  for(const [product,recipe] of Object.entries(book)){
    if(!recipe.price)continue;
    const quotes=[0,1].map(d=>quote(s,book,product,d)).filter(Boolean);
    for(const owner of residentIds){
      const tool=key(owner,product),learned=s.knowledge[tool],cash=s.cash[owner];
      const request=recipe.need&&s.requests?.find(r=>r.need===recipe.need&&r.buyer!==owner);
      if(recipe.need&&(!request||s.cash[request.buyer]<recipe.price))continue;
      for(const {raw,...o} of quotes){
        const spare=cash-o.cost-o.wage;
        if(spare<0)continue;
        const trial={goods:s.goods?.map(g=>({...g})),raw:{...s.raw},tools:{[tool]:s.tools[tool]&&{...s.tools[tool]}},repaired:0,recycled:0};
        const equipped=(!request||o.steps.some(r=>r.units>1))&&prepareTool(trial,book,product,tool,raw,owner);
        const lanes=equipped?learned??prototype(o.steps):o.steps.map(()=>1);
        const {elapsed}=manufacture(book,o,trial.raw,lanes);
        const rate=o.profit/(responseTicks+elapsed),coverage=(s.sold[product]??0)/recipe.demand;
        rows.push({...o,owner,...(request?{request}:{}),experience:experience(s,owner,o.steps),learned,equipped,elapsed,rate,coverage,maxBonus:Math.min(Math.floor(o.profit/4),spare),
          retained:!!s.tools[tool]&&!trial.recycled});
      }
    }
  }
  // Prefer the most profitable affordable lot per trade before comparing trades.
  const best=new Map();
  for(const r of rows)best.set(r.product,Math.max(best.get(r.product)??0,r.profit));
  return rows.sort((a,b)=>Number(!!b.request)-Number(!!a.request)||Number(b.profit===best.get(b.product))-Number(a.profit===best.get(a.product))||
    a.coverage-b.coverage||b.experience-a.experience||b.rate-a.rate||Number(!!b.learned)-Number(!!a.learned)||Number(b.retained)-Number(a.retained)||
    workload.get(a.owner)-workload.get(b.owner));
}

async function offer(s,book,policy){
  const offers=opportunities(s,book);
  if(!offers.length){s.status=s.goods?.length>=racks.length&&s.requests?.length?'展示位已满，保留生活委托，停止接单':'原料或资金不足，停止接单';return;}
  const {owner}=offers[0],worker=residentIds.find(id=>id!==owner);
  const choices=offers.filter(o=>o.owner===owner&&!!o.request===!!offers[0].request);
  const local={index:0,lanes:choices[0].learned??prototype(choices[0].steps)};
  const decision=await decide(policy,{role:'owner',owner,worker,cash:s.cash[owner],sold:{...s.sold},offers:structuredClone(choices)},local);
  const proposal=decision.value;
  let index=Number.isInteger(proposal?.index)?proposal.index:-1;
  if(!choices[index]){index=0;decision.source='fallback';}
  const {product,price,quantity,wage,cost,steps,learned}=choices[index];
  const tool=key(owner,product);
  const bonus=Number.isSafeInteger(proposal?.bonus)&&proposal.bonus>=0&&proposal.bonus<=choices[index].maxBonus?proposal.bonus:0;
  const order={...(choices[index].request?{request:choices[index].request}:{}),product,owner,worker,price,quantity,wage:wage+bonus,cost,tool};
  let lanes=learned??proposal?.lanes;
  try{
    const proof=manufacture(book,order,s.raw,lanes);
    if(proof.elapsed>=proof.manual)throw Error('LIFE_TOOL_INEFFECTIVE');
  }catch{lanes=prototype(steps);if(!learned&&quantity>1)decision.source='fallback';}
  s.pending={...order,lanes};
  s.source=decision.source;
  s.status=order.request?'生活委托 · '+order.request.need+'，等待接单':'已委托加工，等待接单';
}

async function fulfill(s,book,policy){
  const order=s.pending,{product,owner,worker,wage,quantity,price,tool,cost}=order;
  const {request}=order;
  if(!Object.hasOwn(book,product)||book[product].need!==request?.need||
    (request&&(request.buyer!==worker||!s.requests?.some(r=>r.buyer===worker&&r.need===request.need&&
      r.goal?.retain===request.goal?.retain&&r.goal?.access===request.goal?.access)||
      s.possessions?.[key(worker,request.need)]||!(s.cash[worker]>=price*quantity))))throw Error('LIFE_INVALID_CONTRACT');
  const fresh=quote(s,book,product,book[product].price-price);
  if(!fresh||fresh.quantity!==quantity||fresh.cost!==cost||wage<fresh.wage||wage>fresh.wage+Math.floor(fresh.profit/4)||
    s.cash[owner]<wage+cost||worker===owner||tool!==key(owner,product))throw Error('LIFE_INVALID_CONTRACT');
  const reply=await decide(policy,{role:'worker',order:structuredClone(order),minimum:fresh.wage}, {accept:wage>=fresh.wage});
  if(typeof reply.value?.accept!=='boolean'){reply.source='fallback';reply.value={accept:wage>0};}
  s.pending=null;
  if(!reply.value.accept){s.status='受托人拒绝，未扣款';return;}
  const inherited=!!s.knowledge[tool]&&!s.tools[tool];
  const equipped=(!request||order.lanes.some(n=>n>1))&&prepareTool(s,book,product,tool,fresh.raw,owner);
  const lanes=equipped?order.lanes:order.lanes.map(()=>1);
  const {stock,elapsed,manual,steps}=manufacture(book,order,s.raw,lanes);
  if(stock[product]!==quantity)throw Error('LIFE_OUTPUT_MISMATCH');
  delete stock[product];
  const pupil=key(worker,product);
  let learned=false;
  if(equipped)maintain(s.tools,tool,'use',s.raw,book[product].tool);
  if(equipped&&elapsed<manual){
    s.knowledge[tool]=lanes;
    // Reproduce the demonstrated lane layout on a different batch.
    if(!s.knowledge[pupil]){
      const test={...order,quantity:quantity+1};
      const sample=requirements(book,product,test.quantity);
      const replay=manufacture(book,test,sample.raw,lanes);
      if(replay.stock[product]===test.quantity&&replay.elapsed<replay.manual){
        s.knowledge[pupil]=[...lanes];learned=true;
      }
    }
  }
  const paid=quantity*price;
  if(request){
    s.cash[worker]-=paid;
    (s.possessions??={})[key(worker,request.need)]=product;
    s.requests=s.requests.filter(r=>r.buyer!==worker||r.need!==request.need);
    const skills=s.skills??={};
    for(const step of steps){
      const role=key(step.actor,step.name);
      skills[role]=(skills[role]??0)+step.units;
    }
  }
  s.raw=stock;s.market+=cost-(request?0:paid);s.cash[owner]+=paid-cost-wage;s.cash[worker]+=wage;
  s.sold[product]=(s.sold[product]??0)+quantity;s.saved+=manual-elapsed;
  s.history.push({...order,lanes,elapsed,manual,steps,paid,copied:equipped&&inherited,learned,source:s.source+'/'+reply.source});
  s.history=s.history.slice(-8);
  s.status=request?'已交付'+product+'，需求已满足':'交付并分账';
}

// A different, opt-in decision interface: known offers are facts, not an
// oracle for unexplored lanes. All successful direct jobs are first-class
// private evidence, just like deliberately sampled batches.
const command=z.discriminatedUnion('action',[
  z.strictObject({action:z.literal('wait')}),
  z.strictObject({action:z.enum(['produce','sample']),product:z.string(),quantity:positive,lanes:design}),
  z.strictObject({action:z.literal('publish'),job:z.uuid(),minQuantity:positive,maxQuantity:positive}),
  z.strictObject({action:z.enum(['retest','apply']),finding:z.uuid(),quantity:positive})
]);
export const industryResearchCommand=command;
const status=f=>f.counterexample?'disputed':f.replication?'reproduced':'candidate';
const jobsFor=(s,actor)=>s.history.filter(j=>j.owner===actor);
const researchCard=(s,f)=>{
  const evidence=id=>{const j=s.history.find(row=>row.job===id);return j&&{job:j.job,actor:j.owner,quantity:j.quantity,
    workTicks:j.workTicks,manual:j.manual,elapsed:j.elapsed};};
  return {...f,status:status(f),observations:[f.demonstration,f.replication,f.counterexample].filter(Boolean).map(evidence)};
};
const visibleFindings=(s,actor)=>s.workshop.findings.filter(f=>Boolean(f.replication)||residentIds.includes(actor)).map(f=>researchCard(s,f));
const compact=j=>({job:j.job,product:j.product,scope:j.scope,quantity:j.quantity,kind:j.kind,lanes:j.lanes,
  workTicks:j.workTicks,manual:j.manual,elapsed:j.elapsed,cost:j.cost,paid:j.paid,maintenance:j.maintenance,tooling:j.tooling,...(j.finding?{finding:j.finding}:{})});
function knownJobs(s,actor){
  const seen=new Set();
  return jobsFor(s,actor).slice().reverse().filter(j=>{
    const key=canonicalJson([j.scope,j.lanes,j.quantity]);
    if(seen.has(key))return false;seen.add(key);return true;
  }).slice(0,16).reverse().map(compact);
}
const maintenanceSpec=recipe=>{
  const spec=recipe.tool??standardTool,values={build:spec.buildTicks??0,repair:spec.repairTicks??0,recycle:spec.recycleTicks??0};
  if(Object.values(values).some(n=>!Number.isSafeInteger(n)||n<0))throw Error('LIFE_TOOL_SPEC');
  return {spec,values};
};
function studyProduct(book,product,r){
  if(!r||!Number.isSafeInteger(r.price)||r.price<=0||!Number.isSafeInteger(r.demand)||r.demand<=0||r.need)return;
  const {raw,steps}=requirements(book,product,1);
  const cost=Object.values(raw).reduce((a,b)=>a+b,0);
  if(!Number.isSafeInteger(cost)||cost<=0||!steps.length||steps.length>32||steps.some(v=>!Number.isSafeInteger(v.ticks)||v.ticks<=0))return;
  const {spec,values}=maintenanceSpec(r);
  // Identity includes the actual reachable process graph and tool terms, not
  // the product label alone. Changed recipes or tools are new conditions.
  const scope=createHash('sha256').update(canonicalJson({product,steps,inputs:steps.map(v=>book[v.name].inputs),spec,values})).digest('hex');
  return {product,scope,price:r.price,cost,unitInputs:raw,unitSteps:steps,
    tool:{material:spec.material,build:spec.build,life:spec.life,repairs:spec.repairs,maintenanceTicks:values}};
}
function studyOffers(s,book,actor){
  return Object.entries(book).flatMap(([product,r])=>{
    const offer=studyProduct(book,product,r);if(!offer)return [];
    const {unitInputs,cost}=offer;
    const maxSample=Math.min(r.demand,Math.floor(s.cash[actor]/cost),...Object.entries(unitInputs).map(([k,n])=>Math.floor((s.raw[k]??0)/n)));
    const maxSale=Math.min(maxSample,Math.floor(s.market/r.price));
    return maxSample>0?[{...offer,maxSample,maxSale}]:[];
  });
}
function researchView(s,book,actor,minute){
  return {role:'independent-workshop',actor,minute,cash:s.cash[actor],raw:{...s.raw},sold:{...s.sold},
    offers:studyOffers(s,book,actor),ownJobs:knownJobs(s,actor),
    tools:Object.fromEntries(Object.entries(s.tools).filter(([id])=>id.startsWith(actor+'/'))),
    findings:visibleFindings(s,actor),rejection:s.workshop.rejections?.find(r=>r.actor===actor)?.message,
    capacity:{jobs:jobLimit-s.history.length,findings:32-s.workshop.findings.length}};
}
// The public/player projection never embeds an owner's private design list
// or trial/tool identifiers. A resident sees only their own jobs and review
// candidates; the operator still receives the full actual checkpoint.
export function industryPerspective(s,actor){
  if(!s.workshop)return s;
  actor=residentIds.includes(actor)?actor:undefined;
  const {history,tools,knowledge,workshop:details,...summary}=s;
  return {...summary,history:actor?jobsFor(s,actor):[],tools:actor?
    Object.fromEntries(Object.entries(tools).filter(([id])=>id.startsWith(actor+'/'))):{},knowledge:{},
    workshop:{elapsed:details.elapsed,samples:actor?Object.fromEntries(Object.entries(details.samples).filter(([k])=>k.startsWith(actor+'/'))):{},
      findings:visibleFindings(s,actor),...(actor?{rejections:(details.rejections??[]).filter(r=>r.actor===actor)}:{})}};
}
function requireFit(f,offer,quantity,actor,action){
  if(!f||!offer||offer.scope!==f.scope||quantity<f.minQuantity||quantity>f.maxQuantity||
      f.counterexample||action==='apply'&&!f.replication||action==='retest'&&f.author===actor)
    throw Error('LIFE_FINDING_SCOPE_OR_REVIEW');
}
function executeWorkshop(previous,book,actor,minute,input){
  // Any refusal (including depleted tooling) leaves all inputs and money
  // unchanged. Only actual manufacture commits a production receipt.
  const s=structuredClone(previous);
  if(input.action==='wait')return {s,ticks:responseTicks};
  if(input.action==='publish'){
    const j=s.history.find(r=>r.job===input.job&&r.owner===actor);
    const offer=j&&studyProduct(book,j.product,book[j.product]);
    if(!offer||offer.scope!==j.scope||!improved(j)||input.minQuantity>j.quantity||input.maxQuantity<j.quantity||
        input.maxQuantity>book[j.product].demand||s.workshop.findings.length>=32||
        s.workshop.findings.some(f=>f.demonstration===j.job))throw Error('LIFE_FINDING_REQUIRES_OWN_JOB_AND_SCOPE');
    s.workshop.findings.push({id:crypto.randomUUID(),author:actor,product:j.product,scope:j.scope,lanes:j.lanes,
      minQuantity:input.minQuantity,maxQuantity:input.maxQuantity,publishedAt:minute,demonstration:j.job});
    return {s,ticks:responseTicks};
  }
  if(s.history.length>=jobLimit)throw Error('LIFE_WORKSHOP_JOB_CAPACITY');
  const review=input.action==='retest',apply=input.action==='apply';
  const f=(review||apply)&&s.workshop.findings.find(f=>f.id===input.finding);
  const product=review||apply?f?.product:input.product,quantity=input.quantity,lanes=f?f.lanes:input.lanes;
  const offer=studyOffers(s,book,actor).find(o=>o.product===product);
  if(review||apply)requireFit(f,offer,quantity,actor,input.action);
  const sample=input.action==='sample',kind=sample?'sample':'sale';
  if(!offer||quantity>(sample?offer.maxSample:offer.maxSale)||!design.safeParse(lanes).success||
      lanes.length!==offer.unitSteps.length||lanes.reduce((n,x)=>n+x-1,0)>2)throw Error('LIFE_WORKSHOP_PLAN_INVALID');
  const {raw}=requirements(book,product,quantity),cost=Object.values(raw).reduce((a,b)=>a+b,0),{spec,values}=maintenanceSpec(book[product]);
  const equipped=lanes.some(n=>n>1),tool=equipped?toolKey(actor,offer.scope,lanes):'manual',maintenance=[];
  const beforeParts=s.raw[spec.material]??0;
  if(equipped&&!prepareTool(s,book,product,tool,raw,actor,op=>maintenance.push(op)))throw Error('LIFE_WORKSHOP_TOOL_UNAVAILABLE');
  const tooling=equipped?{material:spec.material,delta:beforeParts-(s.raw[spec.material]??0)}:undefined;
  const order={product,owner:actor,worker:actor,price:offer.price,wage:0,quantity,lanes,tool,cost};
  const run=manufacture(book,order,s.raw,lanes);
  if(run.stock[product]!==quantity)throw Error('LIFE_OUTPUT_MISMATCH');
  delete run.stock[product];
  if(equipped)maintain(s.tools,tool,'use',run.stock,spec);
  const paid=sample?0:quantity*offer.price,maintenanceTicks=maintenance.reduce((n,a)=>n+values[a],0),elapsed=run.elapsed+maintenanceTicks;
  s.raw=run.stock;s.market+=cost-paid;s.cash[actor]+=paid-cost;
  if(sample)s.workshop.samples[key(actor,product)]=(s.workshop.samples[key(actor,product)]??0)+quantity;
  else s.sold[product]=(s.sold[product]??0)+quantity;
  s.saved+=Math.max(0,run.manual-elapsed);
  const job={...order,job:crypto.randomUUID(),minute,scope:offer.scope,kind,inputs:raw,workTicks:run.elapsed,maintenanceTicks,
    maintenance,...(tooling?{tooling}:{}),elapsed,manual:run.manual,steps:run.steps,paid,source:'model',learned:false,copied:false,...(f?{finding:f.id}:{})};
  s.history.push(job);
  if(f){
    const field=improved(job)?'replication':'counterexample';
    // An author's own actual counterexample can withdraw a claim, but
    // author success cannot certify it. A verified application may refute.
    if(!f[field]&&(field==='counterexample'||review&&actor!==f.author))f[field]=job.job;
  }
  return {s,ticks:responseTicks+elapsed};
}
async function studyTurn(s,minute,book,policy,configuration){
  if(typeof policy!=='function'||typeof configuration?.peerPolicy!=='function')throw Error('LIFE_WORKSHOP_POLICY_REQUIRED');
  if(!s.workshop){
    if(s.version||s.pending||s.history.length||Object.keys(s.knowledge).length||Object.keys(s.tools).length||Object.keys(s.sold).length||s.goods?.length)throw Error('LIFE_WORKSHOP_FRESH_REQUIRED');
    s.workshop={samples:{},findings:[],elapsed:0};
  }
  if(!Number.isSafeInteger(minute)||minute<s.next)throw Error('LIFE_WORKSHOP_NOT_DUE');
  const actor=residentIds[s.version%residentIds.length];
  let value,ticks=responseTicks,next=s;
  try{
    const view=researchView(s,book,actor,minute),chosen=await (actor===residentIds[0]?policy:configuration.peerPolicy)(structuredClone(view));
    const parsed=command.safeParse(chosen);
    if(!parsed.success)throw Error('LIFE_WORKSHOP_PROPOSAL_INVALID');
    value=parsed.data;
    ({s:next,ticks}=executeWorkshop(s,book,actor,minute,value));
    const retained=(next.workshop.rejections??[]).filter(r=>r.actor!==actor);
    if(retained.length)next.workshop.rejections=retained;else delete next.workshop.rejections;
    next.status=value.action==='wait'?'工坊暂歇':value.action==='publish'?'已提交实际作业证据':'工坊作业已结算';
  }catch(error){
    // An invalid proposal or unavailable policy never picks a hidden optimum.
    next.workshop.rejections=[...(next.workshop.rejections??[]).filter(r=>r.actor!==actor),
      {actor,minute,message:/^LIFE_[A-Z_]{1,100}$/.test(error?.message??'')?error.message:'LIFE_WORKSHOP_POLICY_UNAVAILABLE'}];
    next.status='提案未执行';
  }
  next.version++;next.next=minute+ticks;next.workshop.elapsed+=ticks;next.source='model';
  return industrySchema.parse(next);
}

export async function industryTurn(previous,minute,{book=districtTrades,policy,needs=livingNeeds,residents={},research}={}){
  const s=industrySchema.parse(previous);
  if(research)return studyTurn(s,minute,book,policy,research);
  if(s.workshop)throw Error('LIFE_WORKSHOP_RESEARCH_REQUIRED');
  book=discover(s,book,needs,residents);
  if(s.pending)await fulfill(s,book,policy);
  else await offer(s,book,policy);
  s.version++;
  s.next=minute+(s.pending?responseTicks:s.history.at(-1)?.elapsed??30);
  return industrySchema.parse(s);
}
