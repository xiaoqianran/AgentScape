import { fileURLToPath } from 'node:url';
import { runStudioCli } from '../sdk/studio/cli.mjs';
import * as runtimeModule from '../apps/shared/node/WorldRuntimeRegistry.js';
import { runWorldRuntimeCli } from '../apps/shared/node/WorldRuntimeCli.js';

const args=process.argv.slice(2);
// Production-style host: build once, then run compatible worlds without Vite.
if(['list','open','run'].includes(args[0]))await runWorldRuntimeCli(args[0],args.slice(1));
else await runStudioCli(args,{
  siteRoot:fileURLToPath(new URL('../dist/',import.meta.url)),
  runtimeModule
});
