// A deterministic reference policy, not an LLM. Accepts only public observation and objective.
// Keep exploration memory per episode; never look at the fixture, seed, or judge.
export function referencePolicy() {
  const searched=new Set(), attempted=new Set(); let stage=0;
  return ({objective,observation})=>{
    const actions=observation.actions, choose=(verb,re,part)=>actions.find(a=>a.verb===verb && (!re||re.test(a.targetLabel)) && (!part||a.part===part));
    let candidates=[];
    if(/own (computer|desk)/i.test(objective)) candidates=[choose('click',/desk lamp/i),choose('open')];
    else if(/drawer/.test(objective)) candidates=[choose('open',/cabinet/i,'upper_drawer')];
    else if(/cabinet door/.test(objective)) candidates=[choose(objective.startsWith('Close')?'close':'open',/cabinet/i,'door')];
    else if(/Sit/.test(objective)) candidates=[choose('sit',/seat/i)];
    else if(/Walk/.test(objective)) candidates=[choose('approach',/study desk/i)];
    else {
      if(/light/.test(objective)) candidates.push(choose('turnOff',/light/i));
      if(/blue cup/.test(objective)) {
        if(observation.holding) candidates.push(choose('place',/study desk/i));
        else candidates.push(choose('pickup',/blue cup/i));
      }
    }
    // Do not repeat the same failed command in the same view of the room.
    const key=a=>[stage,a.verb,a.targetLabel,a.part,a.surface].join(':');
    for(const a of candidates.filter(Boolean)) if(!attempted.has(key(a))){
      attempted.add(key(a));return {actionId:a.id};
    }
    const target=/drawer|cabinet door/.test(objective)?/cabinet/i:/Sit/.test(objective)?/seat/i:/light/.test(objective)&&!attempted.size?/light/i:observation.holding?/study desk/i:/blue cup/i;
    const near=choose('approach',target);
    if(near&&!attempted.has(key(near))){attempted.add(key(near));return {actionId:near.id};}
    const nav=actions.find(a=>a.verb==='navigate'&&!searched.has(a.targetLabel));
    if(nav){searched.add(nav.targetLabel);stage++;return {actionId:nav.id};}
    return {done:true};
  };
}
