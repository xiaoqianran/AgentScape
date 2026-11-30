import {expect,it} from 'vitest';
import {HeadlessWorldHost} from '../../apps/mcp-server/HeadlessWorldHost.js';

it('restores active sounds and future cues through both scene and simulation saves', async()=>{
  const host=await HeadlessWorldHost.create({codeExecution:{mode:'disabled'}});
  try {
    const {world}=host;
    const {timeline,simulation}=world;
    timeline.schedule(simulation.tick+1,{kind:'sound',source:'cabinet_01',category:'alarm',ticks:3,radius:30});
    timeline.schedule(simulation.tick+2,{kind:'environment',weather:'rain',daylight:.5,wind:[3,0,-2],humidity:.8,precipitation:.6,temperatureC:12});
    simulation.step();
    const checkpoint=simulation.snapshot();
    const scene=JSON.parse(JSON.stringify(checkpoint.world));
    const heard=()=>timeline.observeSounds('agent_01').map(s=>s.category);
    for(let i=0;i<4;i++) simulation.step();
    expect(heard()).toEqual([]);
    await world.restore(scene);
    expect(heard()).toEqual(['alarm']);
    simulation.step();
    expect(timeline.environment).toEqual({weather:'rain',daylight:.5,wind:[3,0,-2],humidity:.8,precipitation:.6,temperatureC:12});
    const weatherScene=world.snapshot();
    await simulation.restore(checkpoint);
    expect(timeline.environment.weather).toBe('clear');
    expect(heard()).toEqual(['alarm']);
    simulation.step();
    expect(timeline.environment.weather).toBe('rain');
    simulation.step();
    simulation.step();
    expect(heard()).toEqual([]);
    await world.restore(weatherScene);
    expect(timeline.environmentState().wind).toEqual([3,0,-2]);
    delete scene.configuration.timeline;
    await world.restore(scene);
    expect(timeline.environment.weather).toBe('clear');
  } finally {host.close();}
});

it('preflights required extensions and round-trips optional state in Headless',async()=>{
  const host=await HeadlessWorldHost.create({codeExecution:{mode:'disabled'}});
  try {
    const {world}=host;
    const snapshot=world.snapshot();
    snapshot.extensions={
      'vendor.instrument':{version:9,required:false,state:{patch:'upright'},vendorNote:'keep'},
      'agentscape.audio':{version:1,required:false,state:{music:.35}}
    };
    await world.restore(snapshot);
    expect(world.snapshot().extensions).toEqual(snapshot.extensions);
    for (const id of Object.keys(snapshot.extensions)) {
      const incompatible=structuredClone(snapshot);
      incompatible.extensions[id].required=true;
      await expect(world.restore(incompatible)).rejects.toThrow();
      expect(world.snapshot().extensions).toEqual(snapshot.extensions);
    }
  } finally {host.close();}
});
