import {readFileSync} from 'node:fs';

// Profiles are intentionally not npm workspaces: root npm ci must never
// install them. Check the exact local profile, not config or ancestor modules.
export function backendInstalled(id) {
  if (id!=='pi' && id!=='dsh') return false;
  const directory=new URL(id+'/',import.meta.url);
  try {
    const read=url=>JSON.parse(readFileSync(url,'utf8'));
    const dependencies=read(new URL('package.json',directory)).dependencies;
    return Object.entries(dependencies).every(([name,version])=>
      read(new URL('node_modules/'+name+'/package.json',directory)).version===version);
  } catch { return false; }
}
