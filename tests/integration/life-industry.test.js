import {it,expect} from 'vitest';
import {requirements,maintain,industryTurn,newIndustry,manufacture} from '../../apps/life/domain/economy/LifeIndustry.js';

it('supports wear, repair and one salvage for an unrelated durable item',()=>{
  const stock={steel:4},items={};
  const act=a=>maintain(items,'violin-stand',a,stock,{material:'steel',life:1,build:3,repairs:1});
  act('build');act('use');
  expect(()=>act('use')).toThrow();
  act('repair');act('use');
  expect(()=>act('repair')).toThrow();
  act('recycle');expect(stock.steel).toBe(1);
  expect(()=>act('recycle')).toThrow();
});

it('uses a branched supply graph, rejects loops and missing input without partial debits',()=>{
  const book={print:{inputs:{paper:2,ink:1},ticks:4},ink:{inputs:{water:2,dye:1},ticks:3},paper:{inputs:{water:1,pulp:2},ticks:6}};
  const order={product:'print',quantity:3},stock={water:12,pulp:12,dye:3};
  expect(requirements(book,'print',3).raw).toEqual(stock);
  const run=manufacture(book,order,stock,[2,1,2]);
  expect(run.stock).toEqual({print:3,ink:0,paper:0,water:0,dye:0,pulp:0});
  expect(run.elapsed).toBeLessThan(run.manual);
  expect(()=>manufacture(book,order,{...stock,dye:2},[2,1,2])).toThrow();
  expect(stock).toEqual({water:12,pulp:12,dye:3});
  expect(()=>manufacture(book,order,stock,[4,4,4])).toThrow();
  book.ink.inputs.print=1;
  expect(()=>requirements(book,'print',1)).toThrow();
});

it('conserves budgets over ten contracts, transfers knowledge, wears out tools and stops at depletion',async()=>{
  let state=newIndustry();
  const results=[];
  for(let i=0;i<20;i++){
    state=await industryTurn(JSON.parse(JSON.stringify(state)),state.next);
    expect(Object.values(state.cash).reduce((a,b)=>a+b,state.market)).toBe(1620);
    if(!state.pending)results.push(state.history.at(-1));
  }
  expect(results).toHaveLength(10);
  expect(results.every(r=>r.elapsed<r.manual&&r.steps[0].actor===r.worker&&r.steps.at(-1).actor===r.owner)).toBe(true);
  expect(results.some(r=>r.copied&&results.some(t=>t.learned&&t.worker===r.owner&&t.product===r.product))).toBe(true);
  expect(state.sold).toEqual({布包:24,木凳:24});
  expect(state.repaired).toBeGreaterThan(0);expect(state.recycled).toBeGreaterThan(0);
  const stopped=await industryTurn(state,state.next);
  expect(stopped.pending).toBeNull();expect(stopped.cash).toEqual(state.cash);
  expect(stopped.raw).toEqual(state.raw);
});

it('keeps refusals atomic and falls back to manual work with no parts',async()=>{
  const s=newIndustry({棉花:15,零件:0});
  const pending=await industryTurn(s,0,{policy:()=>({index:0,lanes:[999],price:-1})});
  expect(pending.source).toBe('fallback');
  const refused=await industryTurn(pending,10,{policy:()=>({accept:false})});
  expect(refused.cash).toEqual(s.cash);expect(refused.raw).toEqual(s.raw);
  expect(refused.pending).toBeNull();
  const delivered=await industryTurn(pending,10);
  expect(delivered.history[0].manual).toBe(delivered.history[0].elapsed);
  expect(delivered.knowledge).toEqual({});
  expect(pending.raw).toEqual(s.raw);
  pending.pending.wage=1000;
  await expect(industryTurn(pending,10)).rejects.toThrow('LIFE_INVALID_CONTRACT');
});

it('runs a new trade from content alone and completes a smaller final lot',async()=>{
  const book={
    book:{inputs:{sheet:2},ticks:4,price:12,demand:4,tool:{material:'iron',life:1,build:3,repairs:0}},
    sheet:{inputs:{pulp:1},ticks:2}
  };
  let s=newIndustry({iron:6,pulp:14});
  for(let i=0;i<4;i++)s=await industryTurn(s,s.next,{book});
  expect(s.history.map(r=>r.quantity)).toEqual([5,2]);
  expect(s.sold.book).toBe(7);expect(s.raw.iron).toBe(0);
  expect(s.history[1].copied).toBe(true);
  expect((await industryTurn(s,s.next,{book})).pending).toBeNull();
});

it('finds a solvent owner and compares actual equipment without spending on quotes',async()=>{
  const s=newIndustry({原木:10,零件:0});
  const [a,b]=Object.keys(s.cash);
  s.cash[a]=0;
  expect((await industryTurn(s,0)).pending.owner).toBe(b);
  s.cash[a]=60;
  s.tools[b+'/木凳']={life:1,repairs:0};
  const quote=await industryTurn(s,0);
  expect(quote.pending.owner).toBe(b);
  expect(quote.tools).toEqual(s.tools);
  expect(quote.raw).toEqual(s.raw);
  s.tools[b+'/木凳'].life=0;
  expect((await industryTurn(s,0)).pending.owner).toBe(a);
});

it('recognizes learned skills and reserves recipe inputs ahead of new tooling',async()=>{
  const book={tile:{inputs:{clay:1},price:9,demand:4,ticks:6,tool:{material:'clay',build:2,life:2,repairs:1}}};
  const s=newIndustry({clay:7}),b=Object.keys(s.cash)[1];
  s.knowledge[b+'/tile']=[3];
  const q=await industryTurn(s,0,{book});
  expect(q.pending.owner).toBe(b);
  s.raw.clay=5;
  const offer=await industryTurn(s,0,{book});
  const done=await industryTurn(offer,10,{book});
  expect(done.raw.clay).toBe(0);
  expect(done.tools).toEqual({});
  expect(done.history[0].elapsed).toBe(done.history[0].manual);
});

it('compares time-adjusted returns and reconsiders unmet demand',async()=>{
  const book={slow:{inputs:{ore:1},ticks:100,price:12,demand:4},fast:{inputs:{ore:1},ticks:1,price:10,demand:4}};
  let s=newIndustry({ore:12});
  s=await industryTurn(s,0,{book});
  expect(s.pending.product).toBe('fast');
  s=await industryTurn(s,10,{book});
  expect((await industryTurn(s,s.next,{book})).pending.product).toBe('slow');
});

const buyer='life_resident_a',maker='life_resident_b';
const life=(action,status='verified')=>({residents:{[buyer]:{history:[{action,status}]}}});
it('follows a verified shortage through a restart and pays from the buyer once',async()=>{
  const first=newIndustry({原木:1,棉花:1,零件:4});
  expect((await industryTurn(first,0,life('rest','blocked'))).requests).toBeUndefined();
  const q=await industryTurn(first,0,life('rest'));
  expect(q.pending).toMatchObject({request:{buyer,need:'坐垫'},owner:maker,worker:buyer,quantity:1});
  expect(q.raw).toEqual(first.raw);
  const done=await industryTurn(JSON.parse(JSON.stringify(q)),10);
  expect(done.possessions[buyer+'/坐垫']).toBe(q.pending.product);
  expect(done.cash[buyer]).toBe(first.cash[buyer]-q.pending.price+q.pending.wage);
  expect(done.cash[buyer]+done.cash[maker]+done.market).toBe(1620);
  expect(done.raw).toMatchObject({原木:0,棉花:0,零件:4});
  expect(done.skills[maker+'/'+q.pending.product]).toBe(1);
  expect((await industryTurn(done,30,life('rest'))).requests).toEqual([]);
});

it('keeps an unmet request, finds substitute materials and rejects invalid settlements',async()=>{
  const first=await industryTurn(newIndustry({棉花:0}),0,life('rest'));
  expect(first.requests).toEqual([{buyer,need:'坐垫',goal:{retain:0,access:3}}]);
  first.raw.棉花=3;
  const q=await industryTurn(first,30);
  expect(q.pending.product).toBe('帆布·纱线坐垫');
  const no=await industryTurn(q,40,{policy:()=>({accept:false})});
  expect(no.requests).toEqual(first.requests);
  expect(no.possessions).toBeUndefined();
  expect(no.cash).toEqual(first.cash);
  expect(no.raw).toEqual(first.raw);
  q.pending.request.buyer=maker;
  await expect(industryTurn(q,40)).rejects.toThrow('LIFE_INVALID_CONTRACT');
});

it('discovers an unfamiliar specialty from compatible components and learns from fulfillment',async()=>{
  const book={shell:{features:['rigid'],inputs:{ore:1},ticks:2},lining:{features:['soft'],inputs:{fibre:1},ticks:1}};
  const config={book,needs:[{after:'stroll',need:'case',base:'rigid',finish:'soft'}]};
  const q=await industryTurn(newIndustry({ore:1,fibre:1}),0,{...config,...life('stroll')});
  const done=await industryTurn(q,10,config);
  expect(done.possessions[buyer+'/case']).toBe('shell·liningcase');
  expect(done.skills[buyer+'/lining']).toBe(1);
});

it('transfers a design only to its maker and a successful observer of that form',async()=>{
  const {prototypes,standRecipe}=await import('../../apps/life/domain/economy/StandDesign.js');
  const form='life_satchel',g={maker,buyer,design:{form,turn:true},practice:[],observed:true};
  expect(prototypes([g],maker,form)).toEqual([true]);
  expect(prototypes([g],buyer,form)).toEqual([false,true]);
  g.practice=['pickup','place'];
  expect(prototypes([g],buyer,form)).toEqual([true]);
  expect(prototypes([g],buyer,'life_cushion')).toEqual([false,true]);
  g.observed=false;
  expect(prototypes([g],buyer,form)).toEqual([false,true]);
  expect(standRecipe(form,true).parts[0].geometry.size[2]).toBeGreaterThan(standRecipe(form).parts[0].geometry.size[2]);
  expect(()=>standRecipe('unknown')).toThrow();
});

it('combines supports, ties and open-front retaining edges from dimensions alone',async()=>{
  const {composeSupport,standRecipe}=await import('../../apps/life/domain/economy/StandDesign.js');
  const parts=[];
  const collect=(id,position,size)=>parts.push({id,position,size});
  composeSupport(1.3,.8,.3,.15,collect);
  expect(parts.filter(p=>p.id.startsWith('leg_'))).toHaveLength(6);
  expect(parts.filter(p=>p.id.startsWith('tie_'))).toHaveLength(3);
  expect(parts.every(p=>p.size.every(n=>n>0))).toBe(true);
  expect(()=>composeSupport(Infinity,.8,.3,.15,collect)).toThrow();
  for(const form of ['life_satchel','life_cushion']){
    const {parts,capabilities:{physics,surfaces:[surface]}}=standRecipe(form,true);
    expect(physics.colliders).toHaveLength(parts.length);
    const guards=parts.filter(p=>p.position[1]>surface.localPosition[1]);
    expect(guards.length).toBe(form==='life_satchel'?3:0);
    for(const p of guards){
      const [x,,z]=p.position,[w,,d]=p.geometry.size;
      expect(Math.abs(x)-w/2>=surface.size[0]/2-1e-8||-z-d/2>=surface.size[1]/2-1e-8).toBe(true);
    }
  }
});

it('chooses the least enclosure satisfying access and retention, independently of product names',async()=>{
  const {selectEdges,standRecipe,prototypes}=await import('../../apps/life/domain/economy/StandDesign.js');
  for(const [after,expected] of [['rest',0],['work_cafe',1]]){
    const q=await industryTurn(newIndustry({棉花:3,零件:4}),0,{
      ...life(after),needs:[{after,need:'同一件物品',base:'支撑',finish:'柔软'}]});
    const edges=selectEdges(q.pending.request.goal);
    expect(edges).toBe(expected);
    const {parts}=standRecipe('life_cushion',false,false,edges);
    expect(parts.some(p=>p.id==='back')).toBe(expected===1);
    expect(parts.some(p=>p.id==='left')).toBe(false);
  }
  expect(selectEdges({retain:2,access:1})).toBe(3);
  expect(()=>selectEdges({retain:2,access:3})).toThrow('LIFE_CONFLICTING_ACCESS');
  const form='life_cushion',goods=[{maker,design:{form,turn:true,edges:1}}];
  expect(prototypes(goods,maker,form,0)).toEqual([false,true]);
  expect(prototypes(goods,maker,form,1)).toEqual([true]);
});

it('learns retention only from a relevant loss, not from unrelated delays',async()=>{
  const {handlingGoal}=await import('../../apps/life/domain/economy/LifeIndustry.js');
  const spec={after:'rest',base:'支撑',finish:'柔软'};
  for(const code of ['NPC_CARRY_LOST','LIFE_GOOD_UNSUPPORTED']){
    const goods=[{buyer,design:{form:'life_cushion',rejected:[code]}}];
    expect(handlingGoal(spec,buyer,goods)).toEqual({retain:1,access:3});
    expect(handlingGoal(spec,maker,goods).retain).toBe(0);
    expect(handlingGoal({...spec,form:'life_satchel'},buyer,goods).retain).toBe(0);
    goods[0].design.rejected=['APPROACH_CORRECTION_FAILED'];
    expect(handlingGoal(spec,buyer,goods).retain).toBe(0);
  }
});
