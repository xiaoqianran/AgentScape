// Trusted content defaults, not engine / resident algorithms. Legacy action IDs
// remain stable in saved histories. A different workplace can bind the same work
// activity without teaching the planner about its product, fixture or location.
const freeze=value=>{if(value&&typeof value==='object'&&!Object.isFrozen(value)){Object.values(value).forEach(freeze);Object.freeze(value);}return value;};
export const cafeStationPoint=freeze({id:'prepare',position:[0,0,1.15],forward:[0,0,-1]});
export const defaultWorkBinding=freeze({
  schemaVersion:1,stationId:'cafe_station',pointId:cafeStationPoint.id,
  recipe:{productId:'coffee',assetId:'cup',inputs:[{itemId:'coffee_beans',quantity:1}],durationTicks:0,outputOffset:[0,1.12,.35]},
  stock:[{itemId:'coffee_beans',quantity:3,capacity:3}],customerId:'cafe_guest',
  deliveryIds:['cafe_table_a','cafe_table_b'],wage:12,orderPrefix:'cafe',exitPosition:[-3.4,0,3.3]
});
export const cafeSupply=freeze({ownerId:'shop_counter',position:[7,0,-.45],batches:3});
export const workAction='work_cafe';
export const trades=freeze([workAction,'buy_lamp','place_lamp']);
export const actionEffects=freeze({
  music_hall:{interest:'music',enjoyment:15},
  practice_piano:{interest:'music',resource:'grand_piano',enjoyment:15},
  meet_peer:{interest:'sociability',mutual:true,enjoyment:15},
  creation_studio:{interest:'curiosity'},
  stroll:{interest:'curiosity',enjoyment:15},
  rest:{recovery:40,energy:0},home:{recovery:20},
  [workAction]:{income:true,energy:24},buy_lamp:{cost:true},place_lamp:{use:true},
  wait:{idle:true,energy:0}
});
export function tradeOpportunities(finance){
  return !finance?[]:[
    ...(finance.canPlace?['place_lamp']:[]),...(finance.canBuy?['buy_lamp']:[]),
    ...(finance.canWork&&!finance.canPlace&&!finance.canBuy?[workAction]:[])
  ];
}
export function districtAgenda(state,day,finance,actions,today){
  const goals=[];
  if(finance?.canPlace)goals.push('place_lamp');
  if(finance?.canBuy)goals.push('buy_lamp','place_lamp');
  if(finance?.canWork&&!finance.canPlace&&!finance.canBuy){
    goals.push(workAction);
    if(finance.lampAvailable)goals.push('buy_lamp','place_lamp');
  }
  if(state.piano?.history.at(-1)?.day!==day){
    if(!actions.includes('practice_piano')&&!today?.done.music_hall)goals.push('music_hall');
    goals.push('practice_piano');
  }
  return [...new Set(goals)];
}
export function districtPreferred(priorities,yesterday,finance){
  const missedMusic=yesterday?.unfinished.includes('music_hall')&&priorities.includes('music_hall');
  return priorities.includes('practice_piano')?'practice_piano':missedMusic&&priorities[0]===workAction&&finance.balance>=finance.price
    ?'music_hall':priorities[0];
}
// A wage matters less as savings grow. Purchase prerequisites remain separate.
export function incomeScore({wage=0,balance=0}){
  return 100*wage/(wage+balance+1);
}
export function districtGoalGraph(view,profile,bond,objective){
  const {finance:f,actions,enjoyment,day}=view;
  const bonus=action=>objective?.action===action&&objective.days<objective.target&&objective.lastDay!==day?30:0;
  const facts=new Set(),edges=[],goals=[];
  if(f?.canPlace)facts.add('owned');
  if(f?.canBuy)facts.add('funded');
  if(f?.canWork){
    edges.push([workAction,[],'paid']);
    if(f.balance+f.wage>=f.price)edges.push([workAction,[],'funded']);
    goals.push(['paid',incomeScore(f)]);
  }
  if(f?.lampAvailable)edges.push(['buy_lamp',['funded'],'owned']);
  edges.push(['place_lamp',['owned'],'installed']);
  goals.push(['installed',120]);
  if(actions.includes('practice_piano'))facts.add('visited');
  if(!view.memory.today?.done.practice_piano){
    edges.push(['music_hall',[],'visited'],['practice_piano',['visited'],'played']);
    goals.push(['played',35+bonus('practice_piano')+profile.music+(100-enjoyment)/5]);
  }
  if(actions.includes('meet_peer')){
    edges.push(['meet_peer',[],'met']);
    goals.push(['met',profile.sociability+bonus('meet_peer')+(bond?.affinity??0)/5]);
  }
  return {facts,edges,goals};
}
