// This local CLI always binds to the literal loopback interface.
import {readFile} from 'node:fs/promises';
import {runDesk} from '../../services/workspace-providers/run-desk.mjs';
const pageHTML = process.argv[2] ? await readFile(process.argv[2],'utf8') : undefined;
await runDesk({pageHTML});
