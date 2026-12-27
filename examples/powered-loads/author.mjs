import assert from 'node:assert/strict';
import {realpath} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {Mesh,PlaneGeometry,MeshBasicMaterial,Texture} from 'three';
import {AgentScape,mountSceneHeater} from 'agentscape3d-engine';
import {createDisplayDevice,textureSource} from 'agentscape3d-extras/display';
import {createPowerBus,powerBusStateCodec} from 'agentscape3d-extras/power';

for(const name of ['agentscape3d-engine','agentscape3d-extras/power']){
  const resolved=(await realpath(fileURLToPath(import.meta.resolve(name)))).replaceAll('\\','/');
  assert.ok(resolved.includes('/node_modules/'),'Use the installed public npm package, not a repository alias');
}
const dt=1/60,area={schema:'agentscape.scene-project',schemaVersion:1,name:'Independent warming cabinet',
  environment:{type:'builtin',id:'monument-hall'},objects:[]};
const draft={schema:'agentscape.mechanical-draft',schemaVersion:1,name:'Ceramic warming panel',type:'ceramic_panel',
  body:'fixed',components:[{id:'Panel',shape:'box',position:[0,.4,0],size:[.7,.8,.25],color:'#997755',collision:true}],motions:[],
  simulation:{schema:'agentscape.simulation-profile',schemaVersion:1,model:'lumped-thermal-v1',
    material:{name:'ceramic',densityKgM3:1000,specificHeatJkgK:1000,conductivityWmK:.8,provenance:'authored'},
    thermal:{mass:{mode:'explicit',massKg:1},initialTemperatureK:293.15,heatPowerW:2,ambientTemperatureK:293.15,
      ambientConductanceWPerK:0,contactConductanceWPerK:0}}
};
const codecs=[powerBusStateCodec],inspect=async scene=>(await scene.thermalExperiment({operation:'inspect',targetId:'ceramic'})).value.state;
let scene=await AgentScape.open({project:area,extensionCodecs:codecs});
const bus=createPowerBus({capacityW:400}),mesh=new Mesh(new PlaneGeometry(),new MeshBasicMaterial()),original=mesh.material,texture=new Texture();
const display=createDisplayDevice(mesh,{sources:new Map([['public',textureSource(texture)]]),authorize:id=>id==='public'});
let heater,stop,restored,newHeater;
try{
  assert.equal((await scene.addModel({id:'ceramic',asset:draft,position:[0,0,0]})).status,'succeeded');
  heater=mountSceneHeater(scene,{id:'ceramic',watts:300});
  const h=bus.bindLoad({id:'heater',ratedW:300,identity:heater,setPowered:heater.setPowered,readPowered:heater.readPowered,isRetired:heater.isRetired});
  const screen=bus.bindLoad({id:'notice',ratedW:70,identity:display,setPowered:display.setPower,readPowered:()=>display.read().visible});
  h.request(true);screen.request(true);await display.switchSource('public');
  assert.equal(mesh.material.map,texture);assert.equal(bus.read().deliveredW,370);
  stop=scene.subscribeSimulationStep(delta=>bus.step(delta));
  for(let i=0;i<60;i++)scene.step();
  assert.equal(bus.read().energyJ,370);assert.ok(Math.abs((await inspect(scene)).temperatureK-293.452)<1e-7);
  bus.quiesce();assert.equal(mesh.material.map,null);assert.equal((await inspect(scene)).heatPowerW,2);
  const snapshot=bus.snapshot();await scene.extensionState.set(powerBusStateCodec.id,snapshot,{required:true});
  const bundle=(await scene.save()).value;
  stop();stop=null;bus.dispose();heater.dispose();scene.close();
  scene=await AgentScape.open({bundle,extensionCodecs:codecs});
  restored=createPowerBus({capacityW:400,snapshot:scene.extensionState.get(powerBusStateCodec.id)});
  assert.equal(restored.read().requestedW,370);assert.equal(restored.read().deliveredW,0);
  assert.equal((await inspect(scene)).heatPowerW,2);
  newHeater=mountSceneHeater(scene,{id:'ceramic',watts:300});
  const fresh=restored.bindLoad({id:'heater',ratedW:300,identity:newHeater,setPowered:newHeater.setPowered,readPowered:newHeater.readPowered,isRetired:newHeater.isRetired});
  assert.equal(fresh.read().armed,false);fresh.request(true);
  stop=scene.subscribeSimulationStep(delta=>restored.step(delta));
  for(let i=0;i<60;i++)scene.step();
  assert.equal(restored.read().energyJ,670);assert.ok(Math.abs((await inspect(scene)).temperatureK-293.754)<1e-7);
  console.log(JSON.stringify({independentPowerAuthor:true,initialJ:370,restoredJ:670,temperatureK:(await inspect(scene)).temperatureK,unboundNoticeW:0}));
}finally{
  stop?.();restored?.dispose();bus.dispose();newHeater?.dispose();heater?.dispose();scene.close();
  display.dispose();assert.equal(mesh.material,original);texture.dispose();mesh.geometry.dispose();original.dispose();
}
