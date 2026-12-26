import * as z from 'zod/v4';

const count=z.int().nonnegative();
const dayOf=minute=>Math.floor(minute/1440),maxUses=64;
const dynamic=key=>key.startsWith('use:');
const bounded=values=>{const keys=Object.keys(values);return keys.length<=maxUses||keys.filter(dynamic).length<=maxUses;};
// Fixed actions retain their original lifetime semantics. Only the newest 64
// distinct dynamic keys per bucket are retained, regardless of world size.
function write(bucket,key,value){
  if(dynamic(key)){
    delete bucket[key];
    if(Object.keys(bucket).length>=maxUses){
      const uses=Object.keys(bucket).filter(dynamic);
      if(uses.length>=maxUses)delete bucket[uses[0]];
    }
  }
  bucket[key]=value;
}
export function memorySchema(action){
  const counts=z.partialRecord(action,count).refine(bounded);
  const daily=z.strictObject({day:count,done:counts,blocked:counts,partial:z.boolean(),
    earned:count,spent:count,unfinished:z.array(action).max(5)});
  return z.strictObject({days:z.array(daily).max(30),pending:z.array(action).max(5),
    milestones:counts});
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
  write(bucket,event.action,(bucket[event.action]??0)+1);
  if(ok){
    write(memory.milestones,event.action,day);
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
  const agenda=[...new Set(goals)];
  const carried=memory.pending.filter(a=>agenda.includes(a));
  const recentBlocks=new Set();
  for(const event of state.history){
    if(event.status==='blocked'&&minute-event.minute<60)recentBlocks.add(event.action);
  }
  const avoid=[],remaining=[];
  for(const action of actions){
    const blocked=action!=='rest'&&(recentBlocks.has(action)||
      (!today&&yesterday?.blocked[action]&&!yesterday.done[action]));
    (blocked?avoid:remaining).push(action);
  }
  const allowed=remaining.length?remaining:actions;
  const priorities=agenda.filter(a=>allowed.includes(a));
  const missedMusic=yesterday?.unfinished.includes('music_hall')&&priorities.includes('music_hall');
  const preferred=priorities.includes('practice_piano')?'practice_piano':missedMusic&&priorities[0]==='work_cafe'&&finance.balance>=finance.price
    ?'music_hall':priorities[0];
  const relevant=[];
  for(let i=memory.days.length-1;i>=0&&relevant.length<2;i--){
    const row=memory.days[i];
    if(agenda.some(a=>row.blocked[a]||row.done[a]))relevant.unshift(row);
  }
  return {agenda,carried,preferred,allowed,avoid,
    memory:{today,yesterday,relevant,lastSuccess:memory.milestones}};
}

function recordOutcome(memory,event,agenda,delta){
  const row=append(memory,event,delta,false);
  const pending=agenda.filter(a=>event.status!=='verified'||a!==event.action);
  if(event.status==='blocked')pending.unshift(event.action);
  memory.pending=[...new Set(pending)].slice(0,5);
  row.unfinished=[...memory.pending];
  return memory;
}

export function remember(state,event,agenda,delta){
  return recordOutcome(structuredClone(recall(state)),event,agenda,delta);
}

// Internal to ResidentRuntime: the subsequent schema parse validates and detaches
// this snapshot. Copy only fields recordOutcome can write before that parse.
export function stageMemory(state,event,agenda,delta){
  const previous=recall(state),days=previous.days.slice(),last=days.at(-1);
  if(last?.day===dayOf(event.minute)){
    days[days.length-1]={...last,done:{...last.done},blocked:{...last.blocked}};
  }
  return recordOutcome({...previous,days,milestones:{...previous.milestones}},event,agenda,delta);
}
