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
