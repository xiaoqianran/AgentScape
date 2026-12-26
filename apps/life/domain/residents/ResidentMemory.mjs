import * as z from 'zod/v4';

const count=z.int().nonnegative();
const dayOf=minute=>Math.floor(minute/1440);
export function memorySchema(action){
  const counts=z.partialRecord(action,count);
  const daily=z.strictObject({day:count,done:counts,blocked:counts,partial:z.boolean(),
    earned:count,spent:count,unfinished:z.array(action).max(5)});
  return z.strictObject({days:z.array(daily).max(30),pending:z.array(action).max(5),
    milestones:z.partialRecord(action,count)});
}

// Only committed, typed outcomes enter memory. Legacy saves have at most eight
// recent events and no historical balance deltas, so mark their summaries partial.
function append(memory,event,delta,partial){
  const day=dayOf(event.minute);
  let row=memory.days.at(-1);
  if(row?.day!==day){
    row={day,done:{},blocked:{},earned:0,spent:0,partial,unfinished:[]};
    memory.days.push(row);
    if(memory.days.length>30)memory.days.shift();
  }
  const ok=event.status==='verified',bucket=ok?row.done:row.blocked;
  bucket[event.action]=(bucket[event.action]??0)+1;
  if(ok){
    memory.milestones[event.action]=day;
    row.earned+=Math.max(0,delta);
    row.spent+=Math.max(0,-delta);
  }
  return row;
}

function recall(state){
  if(state.memory)return state.memory;
  const memory={days:[],pending:[],milestones:{}};
  for(const event of state.history)append(memory,event,0,true);
  return memory;
}

export function dailyPlan(state,minute,finance,actions){
  const memory=recall(state),day=dayOf(minute);
  const today=memory.days.find(r=>r.day===day);
  const yesterday=memory.days.find(r=>r.day===day-1);
  const goals=[];
  // Rebuild dependencies from live availability, never from a remembered balance.
  if(finance?.canPlace)goals.push('place_lamp');
  if(finance?.canBuy)goals.push('buy_lamp','place_lamp');
  if(finance?.canWork&&!finance.canPlace&&!finance.canBuy){
    goals.push('work_cafe');
    if(finance.lampAvailable)goals.push('buy_lamp','place_lamp');
  }
  if(state.piano?.history.at(-1)?.day!==day){
    if(!actions.includes('practice_piano')&&!today?.done.music_hall)goals.push('music_hall');
    goals.push('practice_piano');
  }
  const carried=memory.pending.filter(a=>goals.includes(a));
  const agenda=[...new Set(goals)];
  const recentBlocks=new Set(state.history.filter(e=>e.status==='blocked'&&minute-e.minute<60).map(e=>e.action));
  const avoid=actions.filter(a=>a!=='rest'&&(
    recentBlocks.has(a)||
    (!today&&yesterday?.blocked[a]&&!yesterday.done[a])));
  const remaining=actions.filter(a=>!avoid.includes(a));
  const allowed=remaining.length?remaining:actions;
  const priorities=agenda.filter(a=>allowed.includes(a));
  const missedMusic=yesterday?.unfinished.includes('music_hall')&&priorities.includes('music_hall');
  const preferred=priorities.includes('practice_piano')?'practice_piano':missedMusic&&priorities[0]==='work_cafe'&&finance.balance>=finance.price
    ?'music_hall':priorities[0];
  const relevant=memory.days.filter(r=>agenda.some(a=>r.blocked[a]||r.done[a])).slice(-2);
  return {agenda,carried,preferred,allowed,avoid,
    memory:{today,yesterday,relevant,lastSuccess:memory.milestones}};
}

export function remember(state,event,agenda,delta){
  const memory=structuredClone(recall(state));
  const row=append(memory,event,delta,false);
  const pending=agenda.filter(a=>event.status!=='verified'||a!==event.action);
  if(event.status==='blocked')pending.unshift(event.action);
  memory.pending=[...new Set(pending)].slice(0,5);
  row.unfinished=[...memory.pending];
  return memory;
}
