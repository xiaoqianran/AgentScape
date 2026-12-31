import {actionEffects} from '../../districtActivities.js';
export const explorationNovelty=(curiosity,completed)=>curiosity/(2+completed);

// Rank only actions already admitted by the planner. Stable ties retain planner order.
export function rankActions(view,utility,profile) {
  const {actions, energy, enjoyment, history, memory, carried, day} = view;
  const {preferred,agenda}=utility??view;
  return actions.map(action => {
    const effect = actionEffects[action] ?? {};
    const last = memory.lastSuccess[action];
    const reasons = {
      ...(utility?.scores.has(action)?{opportunity:utility.scores.get(action)}:{}),
      goal: action === preferred ? 100 : agenda.includes(action) ? 45 : 0,
      carry: carried.includes(action) ? 12 : 0,
      recovery: Math.min(effect.recovery ?? 0, Math.max(0,45-energy))*2,
      leisure: Math.min(effect.enjoyment ?? 0, Math.max(0,40-enjoyment)),
      interest: ((profile?.[effect.interest] ?? 50)-50)/5,
      novelty: last == null ? 12 : Math.min(4,day-last)*3,
      visits: -4*(memory.today?.done[action] ?? 0),
      repetition: -8*history.slice(-3).filter(e=>e.action===action).length,
      idle: effect.idle ? -20 : 0
    };
    return {action, reasons, score:Object.values(reasons).reduce((a,b)=>a+b,0)};
  }).sort((a,b)=>b.score-a.score);
}
