import {it,expect} from 'vitest';
import {buildCodeProject} from '../../dev/build-code-project.mjs';
import {installHeadlessAssetIO} from '../../apps/mcp-server/HeadlessAssetIO.js';
import {openWorkshopProcess} from '../../examples/light-water-workshop/process.mjs';

it('separates electric heat from gravity irrigation in four matched runs and requires fresh grants on reopen',async()=>{
  installHeadlessAssetIO();
  const project=await buildCodeProject({entry:'examples/light-water-workshop/world.js',id:'world_f3c26dca702b449db483a8e270fabd20',name:'Light & Water'});
  const rows=[],near=(a,b)=>expect(a).toBeCloseTo(b,7);
  let saved,prior;
  for(const gate of [false,true])for(const supply of [false,true]){
    const room=await openWorkshopProcess(project,{prepareGateOpen:gate});
    try{
      const start=room.read();near(start.bedC,20);near(start.soilL,.5);near(start.tankL,3);
      expect(start).toMatchObject({ticks:0,energyJ:0,irrigationL:0,exposed:true});
      if(gate)expect(start.openFraction).toBeGreaterThan(.8);else expect(start.openFraction).toBe(0);
      room.armWater(true);room.supply(supply);room.armHeat(true);
      const end=room.step(600);expect(end).toMatchObject({ticks:600,energyJ:supply?10000:0,rainL:0,exposed:true});
      if(gate){expect(end.openFraction).toBeGreaterThan(.8);expect(end.irrigationL).toBeGreaterThan(.9);expect(end.overflowL).toBeGreaterThan(0);}
      else{expect(end.irrigationL).toBe(0);expect(end.overflowL).toBe(0);}
      near(start.tankL-end.tankL,end.irrigationL);
      near(start.soilL+end.irrigationL+end.rainL-end.evaporationL-end.transpirationL-end.overflowL,end.soilL);
      rows.push({supply,gate,...end,tankDrawL:start.tankL-end.tankL});
      if(gate&&supply){
        room.supply(false);const off=room.read();near(off.bedC,end.bedC);expect(off.deliveredW).toBe(0);
        const cooling=room.step(60);expect(cooling.energyJ).toBe(end.energyJ);
        expect(cooling.bedC).toBeLessThan(off.bedC);expect(cooling.bedC).toBeGreaterThan(20);
        room.supply(true);saved=await room.save();prior=room.read();
      }
    }finally{room.close();}
  }
  for(const [cold,hot] of [[rows[0],rows[1]],[rows[2],rows[3]]]){
    expect(hot.bedC).toBeGreaterThan(cold.bedC+8);
    expect(hot.evaporationL).toBeGreaterThan(cold.evaporationL);
    near(hot.irrigationL,cold.irrigationL);
  }
  const reopened=await openWorkshopProcess(saved);
  try{
    const r=reopened.read();near(r.bedC,prior.bedC);near(r.tankL,prior.tankL);near(r.soilL,prior.soilL);
    expect(r).toMatchObject({energyJ:prior.energyJ,deliveredW:0,heatArmed:false,irrigationArmed:false});
    const idle=reopened.step(60);expect(idle.openFraction).toBeGreaterThan(.8);
    near(idle.irrigationL,r.irrigationL);near(idle.tankL,r.tankL);near(idle.energyJ,r.energyJ);
    reopened.armHeat(true);reopened.armWater(true);const fresh=reopened.step(60);
    near(fresh.energyJ,r.energyJ+1000);expect(fresh.tankL).toBeLessThan(idle.tankL);
  }finally{reopened.close();}
  console.log('WORKSHOP_MATCHED',JSON.stringify(rows));
},120000);
