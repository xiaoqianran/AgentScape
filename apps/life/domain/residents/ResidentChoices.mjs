// The district describes consequences. The ranking algorithm knows neither
// resident identities nor a daily itinerary. Unannotated places remain usable.
import {useResource} from './ResidentAffordances.mjs';
const effects = {
  music_hall: {interest:'music'},
  practice_piano: {interest:'music', resource:'grand_piano'},
  meet_peer: {interest:'sociability', mutual:true},
  creation_studio: {interest:'curiosity'},
  stroll: {interest:'curiosity'},
  rest: {recovery:40},
  home: {recovery:20},
  work_cafe: {income:true},
  buy_lamp: {cost:true},
  place_lamp: {use:true},
  wait: {idle:true}
};

export const resourceOf=action=>useResource(action)??effects[action]?.resource;

export function evaluate(state, actions, minute, finance) {
  const day=Math.floor(minute/1440);
  const recent=state.memory?.days.slice(-7)??[];
  return actions.map(action=>{
    const effect=effects[action]??{};
    const last=state.history.findLast(e=>e.action===action);
    const completed=recent.reduce((n,d)=>n+(d.done[action]??0),0);
    const failed=recent.reduce((n,d)=>n+(d.blocked[action]??0),0);
    const today=recent.at(-1);
    const visits=today?.day===day?today.done[action]??0:0;
    const interest=effect.interest?state.profile[effect.interest]:0;
    const goal=state.goal;
    const reasons={
      interest:interest*(1-state.enjoyment/150),
      recovery:(effect.recovery??0)*Math.max(0,60-state.energy)/25,
      novelty:state.profile.curiosity/(2+completed),
      experience:12*(completed-failed)/(2+completed+failed),
      familiarity:effect.mutual?(state.bond?.affinity??0)/10:0,
      saturation:-12*visits,
      recency:last?-Math.max(0,24-(minute-last.minute)/10):0,
      blocked:last?.status==='blocked'&&minute-last.minute<60?-100:0,
      income:effect.income?100*finance.wage/(finance.wage+finance.balance+1):0,
      ownership:effect.cost?50*finance.balance/(finance.price+finance.balance+1):0,
      use:effect.use?40:0,
      idle:effect.idle?-12:0,
      commitment:goal?.action===action&&goal.days<goal.target&&goal.lastDay!==day?30:0
    };
    return {action,reasons,score:Object.values(reasons).reduce((sum,x)=>sum+x,0),
      resource:effect.resource,mutual:!!effect.mutual};
  }).sort((a,b)=>b.score-a.score);
}
