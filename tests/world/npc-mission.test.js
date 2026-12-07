import {describe,it,expect} from 'vitest';
import {missionGoalSchema,missionProgressSchema,initMission,missionView,validMissionProgress,nextMissionGoal,chooseDestination,completeVisit,failMissionAttempt} from '../../modules/world/runtime/NpcMission.js';

describe('mission graph independent invariants',()=>{
  it('matches an independent topological reference across shuffled dependency graphs and mixed outcomes',()=>{
    let seed=713;
    const random=n=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)%n);
    for(let round=0;round<256;round++){
      const count=1+random(16),reference=new Map(),raw=[],entries=new Map();
      for(let i=0;i<count;i++){
        const id='g'+i,dependsOn=Array.from({length:i},(_,j)=>'g'+j).filter(()=>random(4)===0);
        const goal={id,kind:'visit',dependsOn,destinations:[[i+1,0,0]]};
        raw.push(goal);
        const entry={id,failedAttempts:0,triedDestinations:[],evidence:null,lastFailure:null};
        let expected;
        if(dependsOn.some(p=>['failed','blocked'].includes(reference.get(p))))expected='blocked';
        else if(dependsOn.some(p=>reference.get(p)!=='completed'))expected='waiting';
        else{
          const choice=random(3);
          expected=['completed','failed','ready'][choice];
          if(choice===0)entry.evidence={kind:'visit',destinationIndex:0,position:[i+1,0,0]};
          if(choice===1){entry.failedAttempts=1;entry.triedDestinations=[0];entry.lastFailure='unreachable';}
        }
        reference.set(id,expected);entries.set(id,entry);
      }
      for(let i=raw.length-1;i>0;i--){const j=random(i+1);[raw[i],raw[j]]=[raw[j],raw[i]];}
      const goal=missionGoalSchema.parse({kind:'mission',goals:raw});
      const progress=missionProgressSchema.parse(raw.map(g=>entries.get(g.id)));
      expect(validMissionProgress(goal,progress)).toBe(true);
      const view=missionView(goal,progress);
      for(const row of view.goals)expect(row.status).toBe(reference.get(row.id));
      const eligible=raw.filter(g=>reference.get(g.id)==='ready');
      expect(nextMissionGoal(goal,progress)?.goal.id??null).toBe(eligible[0]?.id??null);
      expect(nextMissionGoal(goal,progress,{allowVisit:false})).toBeNull();
      const states=[...reference.values()];
      expect(view.status).toBe(states.every(s=>s==='completed')?'completed':states.some(s=>s==='ready'||s==='waiting')?'running':'failed');
    }
  });
  it('accepts only the declared physical destination and uses untried alternatives after verified failures',()=>{
    const mission=missionGoalSchema.parse({kind:'mission',goals:[{id:'arrive',kind:'visit',destinations:[[1,0,0],[3,0,0]]}]});
    const [goal]=mission.goals,[entry]=initMission(mission);
    expect(chooseDestination(goal,entry,[0,0,0])).toMatchObject({index:0,arrived:false});
    expect(completeVisit(goal,entry,0,[1,2,0])).toBe(false);
    failMissionAttempt(goal,entry,'position-unverified',0);
    expect(chooseDestination(goal,entry,[0,0,0])).toMatchObject({index:1,arrived:false});
    failMissionAttempt(goal,entry,'unreachable',0);
    expect(entry.failedAttempts).toBe(1);
    expect(completeVisit(goal,entry,1,[3,0,0])).toBe(true);
    expect(validMissionProgress(mission,[entry])).toBe(true);
    expect(missionView(mission,[entry]).status).toBe('completed');
  });
  it('rejects impossible or inconsistent durable progress without trusting claimed completion',()=>{
    const mission=missionGoalSchema.parse({kind:'mission',goals:[
      {id:'first',kind:'visit',destinations:[[1,0,0]]},{id:'second',kind:'observe',targetId:'signal',dependsOn:['first']}
    ]});
    const progress=initMission(mission);
    progress[1].evidence={kind:'observe',targetId:'signal',position:[0,0,0]};
    expect(validMissionProgress(mission,progress)).toBe(false);
    progress[0].evidence={kind:'visit',destinationIndex:0,position:[1,0,0]};
    expect(validMissionProgress(mission,progress)).toBe(true);
    progress[1].evidence.targetId='different';
    expect(validMissionProgress(mission,progress)).toBe(false);
    progress[1].evidence.targetId='signal';progress[0].evidence.position=[0,0,0];
    expect(validMissionProgress(mission,progress)).toBe(false);
  });
});
