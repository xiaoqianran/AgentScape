// Server-only: capability passed to the authenticated host, never to Studio or MCP.
import {execFile} from 'node:child_process';
import {isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';

const bridge = fileURLToPath(new URL('./bridge.py', import.meta.url));
const limit = 4 * 1024 * 1024;

export function modalComputerProvider({python, app}, launch = execFile) {
  if (typeof python !== 'string' || !isAbsolute(python) || typeof app !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(app))
    throw new TypeError('Expected an absolute host Python path and an existing Modal App name');
  const active = new Set();
  return {
    async runProject(owner, {project, run, export: files = []}) {
      // owner must come from the host session, not from the project or tool call.
      const identity = ['world', 'actor', 'session'].map(k => owner?.[k]);
      if (identity.some(v => typeof v !== 'string' || !v.length || v.length > 128))
        throw new TypeError('Authenticated principal required');
      const key = JSON.stringify(identity);
      const body = JSON.stringify({owner:{world:identity[0],actor:identity[1],session:identity[2]},project,run,export:files});
      if (Buffer.byteLength(body) > limit) throw new RangeError('Project too large');
      if (active.has(key) || active.size >= 2) throw new Error('Computer unavailable: capacity');
      active.add(key);
      return new Promise((resolve, reject) => {
        const child = launch(python, ['-E', '-s', '-B', bridge, app],
          {timeout:150000, maxBuffer:limit, windowsHide:true, encoding:'utf8'}, (error, stdout) => {
            if (error) {
              // Invalid input never allocates. Ambiguous cloud or child failure
              // keeps the slot blocked for operator reconciliation; do not retry.
              if (error.code === 2 || error.code === 3) active.delete(key);
              const reason = {2:'Invalid computer request', 3:'Computer operation failed'};
              reject(new Error(reason[error.code] || 'Computer completion not confirmed'));
              return;
            }
            try { const result = JSON.parse(stdout); active.delete(key); resolve(result); }
            catch { reject(new Error('Invalid computer response')); }
          });
        child.stdin.on('error', () => {}); // final status is handled above
        child.stdin.end(body);
      });
    }
  };
}

export {modalSessionProvider} from './session.mjs';
