import {expect,it} from 'vitest';
import {openScene} from '../../application/scene/SceneFacade.js';
import {openScenePackage} from '../../application/scene/ScenePackage.js';
import {mountSceneHeater} from '../../application/scene/SceneHeater.js';
import {mountSceneSurfaceAcoustics,surfaceAcousticsStateCodec} from '../../application/scene/SceneSurfaceAcoustics.js';
import {createPowerBus,powerBusStateCodec} from '../../sdk/extras/power.js';
import {managedHostWorld} from '../../application/scene/ManagedHostBindings.js';
import {installHeadlessAssetIO} from '../../apps/mcp-server/HeadlessAssetIO.js';
import {proveOutageChamber,proveWeatherStation} from '../../examples/science-stations/proof.mjs';

const api={open:({bundle,...options})=>bundle?openScenePackage(bundle,options):openScene(options),
  mountHeater:mountSceneHeater,createBus:createPowerBus,powerCodec:powerBusStateCodec,
  mountAcoustics:mountSceneSurfaceAcoustics,acousticsCodec:surfaceAcousticsStateCodec};
it('composes actual tray contacts, thermal network and power outage/reopen without new engine code',async()=>{
  installHeadlessAssetIO();
  const proof=await proveOutageChamber(api,{readContacts:scene=>{
    const physics=managedHostWorld(scene).physics;
    expect(physics.articulationContacts('chamber','tray_slide')).toEqual(expect.arrayContaining([expect.objectContaining({
      target:expect.objectContaining({objectId:'sample',partName:'$root'}),evidenceKind:'solver-contact',activeContactCount:expect.any(Number)})]));
    return physics.contactPartPairs(['chamber','sample','control']);
  }});
  expect(proof).toMatchObject({energyBeforeOutageJ:2400,energyAfterOutageJ:2400,restoredEnergyJ:2800,
    optionalCodecRequired:true,restoredUnarmed:true});
  console.log('outage-science-proof',JSON.stringify(proof));
},60000);
it('compares matched solver impacts and actor hearing with true weather-facing geometry',async()=>{
  installHeadlessAssetIO();
  const proof=await proveWeatherStation(api);
  expect(proof).toMatchObject({coveredWetness:0,dryRadius:12,optionalCodecRequired:true,noReplayedSound:true});
  console.log('weather-science-proof',JSON.stringify(proof));
},60000);
