import assert from 'node:assert/strict';
import {realpath} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {AgentScape,mountScenePlanters,planterStateCodec,mountSceneHeater,compileSkillRecipe,runSkillRecipe} from 'agentscape3d-engine';
import {provePlanterEcology} from './proof.mjs';
const installed=(await realpath(fileURLToPath(import.meta.resolve('agentscape3d-engine')))).replaceAll('\\','/');
assert.ok(installed.endsWith('/node_modules/agentscape3d-engine/dist/node.js'),'Use the installed public Engine package');
const proof=await provePlanterEcology({open:AgentScape.open,mount:mountScenePlanters,codec:planterStateCodec,
  mountHeater:mountSceneHeater,compileSkillRecipe,runSkillRecipe});
console.log(JSON.stringify({independentPlanterEcology:true,...proof}));