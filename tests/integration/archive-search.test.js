import {expect,test} from 'vitest';
import {setImmediate} from 'node:timers/promises';
import {createArchiveSearch,archiveScenario} from '../../examples/archive-search/world.js';
const observe=f=>f.host.scene.observeAgents({actorIds:[f.actor],view:'actor'}).observations[0];
async function run(f,interaction){
  const api=f.host.scene,start=api.interact({actor:f.actor,...interaction});
  for(let i=0;i<2400&&api.getJob(start.id).status==='running';i++){
    api.step();if(i%12===0)await setImmediate();else await Promise.resolve();
  }
  const job=await api.waitJob(start.id);
  expect(job.status,JSON.stringify(job)).toBe('succeeded');
  expect(job.result.verification.status).toBe('verified');
  return job;
}
test.each([1,2,701,702])('physical archive exploration returns correct piece, seed %i',async seed=>{
  const f=await createArchiveSearch({seed});
  try{
    const initial=observe(f);
    expect(initial.observations.map(x=>x.label)).toContain('大厅交接台');
    expect(initial.observations.map(x=>x.label)).toContain('西侧通道标记');
    expect(initial.observations.map(x=>x.label)).toContain('东侧通道标记');
    for(const piece of archiveScenario(seed).pieces)expect(JSON.stringify(initial)).not.toContain(piece.id);
    const marker=initial.observations.find(x=>x.label==='西侧通道标记');
    const nav=position=>run(f,{action:'navigate',position});
    await nav([marker.position[0]-.5,0,marker.position[2]+.4]);
    await nav([marker.position[0]-.5,0,-2.3]);
    let seen=observe(f);
    expect(seen.lastSeen.find(x=>x.label==='大厅交接台')).toMatchObject({locationStatus:'unconfirmed'});
    await nav([-3.3,0,-2.75]);
    seen=observe(f);

    const chosen=seen.observations.find(o=>f.goal.includes(o.label)&&o.actionHints.some(h=>h.name==='pickup'));
    expect(chosen).toBeTruthy();
    await run(f,{action:'invoke',target:chosen.id,source:'native-physics',name:'pickup',args:{}});
    seen=observe(f);
    expect(seen.heldObject).toBe(chosen.id);
    expect(seen.lastSeen.some(item=>item.id===chosen.id)).toBe(false);
    const destination=seen.lastSeen.find(o=>o.label==='大厅交接台');
    expect(destination.locationStatus).toBe('unconfirmed');
    const [x,,z]=destination.lastSeenPosition;
    await nav([x,0,z+2.1]);
    await nav([x,0,z+1.25]);
    seen=observe(f);
    const table=seen.observations.find(o=>o.label==='大厅交接台');
    expect(table?.actionHints).toContainEqual({name:'place',source:'native-physics',surfaceIds:['top']});
    await run(f,{action:'invoke',target:table.id,source:'native-physics',name:'place',args:{surfaceId:'top'}});
    expect(f.verify().value).toMatchObject({status:'world-accepted',verifiedCount:3,failedCount:0});
  }finally{f.close();}
},30000);
