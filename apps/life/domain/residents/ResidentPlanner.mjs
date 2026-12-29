import * as z from 'zod/v4';
import {rankActions} from './ResidentUtility.mjs';
import {districtGoalGraph} from '../../districtActivities.js';

const level = z.int().min(0).max(100);
export const profileSchema = z.strictObject({
  music:level.default(55), sociability:level.default(45), curiosity:level.default(50)
});
export const defaultProfile=Object.freeze(profileSchema.parse({}));
export function residentInterestLevel(state,need,minute){
  const row=state.growth?.interests.find(x=>x.need===need);
  if(!row||!Number.isSafeInteger(minute)||row.minute>minute)return null;
  return Math.max(0,row.level-4*Math.floor((minute-row.minute)/1440))||null;
}
export const bondSchema = z.strictObject({
  affinity:level, lastDay:z.int().nonnegative(), meetings:z.int().positive()
});

// Unit-cost forward search. Every edge adds one fact; only the first edge
// can execute this tick. Predicted effects are never stored as world facts.
function pathTo(goal, facts, edges, allowed) {
  // Ignore unrelated edges, including actions that might bypass a cooldown.
  const needed = new Set([goal]);
  for (const fact of needed) {
    for (const [, requires, effect] of edges) {
      if (effect===fact) for (const requirement of requires) needed.add(requirement);
    }
  }
  const queue = [{facts, path:[]}], seen = new Set();
  for (const node of queue) {
    if (node.facts.has(goal)) return node.path;
    for (const [action, requires, effect] of edges) {
      if (!needed.has(effect) || node.facts.has(effect) || !requires.every(f=>node.facts.has(f))) continue;
      if (!node.path.length && !allowed.includes(action)) continue;
      const next = new Set([...node.facts, effect]);
      const key = [...next].sort().join(',');
      if (seen.has(key)) continue;
      seen.add(key);
      queue.push({facts:next, path:[...node.path, action]});
    }
  }
  return [];
}

// A selector ticks children in priority order. Each child returns a sequence
// or an empty array on failure. The host commits only its first action.
function select(...children) {
  for (const tick of children) {
    const sequence=tick();
    if (sequence.length) return sequence;
  }
  return [];
}

export function behavior(view, profile, bond, goal) {
  return select(
    ()=>view.energy<=25 ? [view.actions[0]] : [],
    ()=>goalSequence(view,profile,bond,goal),
    ()=>leisure(view,profile)
  );
}

function goalSequence(view, profile, bond, objective) {
  const {facts,edges,goals}=districtGoalGraph(view,profile,bond,objective);
  const {actions}=view;
  for (const [goal] of goals.sort((a,b)=>b[1]-a[1])) {
    const route=pathTo(goal,facts,edges,actions);
    if (route.length) return route;
  }
  return [];
}

function leisure(view,profile) {
  const ranked=rankActions(view);
  for (const item of ranked) {
    if (item.action==='creation_studio') item.score+=(profile.curiosity-50)/5;
  }
  return [ranked.sort((a,b)=>b.score-a.score)[0].action];
}

// The scheduler supplies a single budgeted brief. Re-plan after each receipt.
export function nextCreativeStep(facts){
  const edges=[
    ['arrive',[],'atDesk'],['sit',['atDesk'],'seated'],
    ['create',['seated'],'rendered'],['invite',['rendered'],'reviewed'],
    ['exhibit',['reviewed'],'shown'],['stand',['shown'],'standing'],
    ['leave',['standing'],'outside']
  ];
  if(facts.has('outside'))return null;
  return pathTo('outside',facts,edges,edges.map(([id])=>id))[0];
}
