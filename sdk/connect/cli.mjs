#!/usr/bin/env node
import { remoteHelp, runRemote } from './dist/remote.mjs';
import { AgentScapeClientError } from './dist/client.mjs';

const args = process.argv.slice(2);
if (args[0] === '--json') args.shift();
const command = args.shift();
if (!command || ['--help', '-h', 'help'].includes(command)) {
  console.log(remoteHelp);
} else {
  try {
    const result = await runRemote(command, args);
    if (result !== undefined) console.log(JSON.stringify(result));
  } catch (error) {
    const known = error instanceof AgentScapeClientError;
    const code = known ? error.code : 'CLI_ERROR';
    console.error(JSON.stringify({ version: 1, ok: false, error: {
      code, message: known ? error.message : 'AgentScape CLI failed.'
    }, ...(known && error.details !== undefined && { details: error.details }) }));
    process.exitCode = code === 'TIMEOUT' ? 124 : code === 'CANCELLED' ? 130 : known && error.usage ? 2 : 1;
  }
}
