import assert from 'node:assert/strict';
import {realpath} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {AgentScape,mountSceneSurfaceAcoustics,surfaceAcousticsStateCodec,mountSceneHeater} from 'agentscape3d-engine';
import {proveSurfaceAcoustics} from './proof.mjs';
const installed=(await realpath(fileURLToPath(import.meta.resolve('agentscape3d-engine')))).replaceAll('\\','/');
assert.ok(installed.endsWith('/node_modules/agentscape3d-engine/dist/node.js'),'Use the installed public Engine package');
const proof=await proveSurfaceAcoustics({open:AgentScape.open,mount:mountSceneSurfaceAcoustics,codec:surfaceAcousticsStateCodec,mountHeater:mountSceneHeater});
console.log(JSON.stringify({independentSurfaceAcoustics:true,...proof}));