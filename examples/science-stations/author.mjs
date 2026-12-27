import assert from 'node:assert/strict';
import {realpath} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {AgentScape,mountSceneHeater,mountSceneSurfaceAcoustics,surfaceAcousticsStateCodec} from 'agentscape3d-engine';
import {createPowerBus,powerBusStateCodec} from 'agentscape3d-extras/power';
import {proveOutageChamber,proveWeatherStation} from './proof.mjs';

for(const name of ['agentscape3d-engine','agentscape3d-extras/power']){
  const installed=(await realpath(fileURLToPath(import.meta.resolve(name)))).replaceAll('\\','/');
  assert.ok(installed.includes('/node_modules/'),'Use the installed public packages, not repository internals');
}
const api={open:AgentScape.open,mountHeater:mountSceneHeater,createBus:createPowerBus,powerCodec:powerBusStateCodec,
  mountAcoustics:mountSceneSurfaceAcoustics,acousticsCodec:surfaceAcousticsStateCodec};
console.log(JSON.stringify({independentScientificWorld:'outage-chamber',...await proveOutageChamber(api)}));
console.log(JSON.stringify({independentScientificWorld:'weather-station',...await proveWeatherStation(api)}));
