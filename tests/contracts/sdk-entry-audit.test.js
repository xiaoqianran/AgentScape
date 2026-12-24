import { describe,it,expect } from 'vitest';
import { mkdtempSync,writeFileSync,rmSync,mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname,join } from 'node:path';
import { boundaryFailures,inspectArchive } from '../../dev/sdk-entry-audit.mjs';
import { validateDomainBoundaries } from '../../dev/validate-domain-boundaries.mjs';

const manifest={name:'agentscape3d-engine',exports:{'.':{browser:'./browser.js',node:'./node.js'}},dependencies:{sharp:'1'}};
const policy={deps:['sharp'],entries:['.#browser','.#node']};
function fixture(files,run) {
  const root=mkdtempSync(join(tmpdir(),'sdk-boundary-test-'));
  try {
    for(const [name,text] of Object.entries(files)) {
      mkdirSync(dirname(join(root,name)),{recursive:true});
      writeFileSync(join(root,name),text);
    }
    return run(root,Object.keys(files));
  } finally {rmSync(root,{recursive:true,force:true});}
}
describe('SDK dependency boundaries',()=>{
  it('traces transitive and literal lazy edges, without charging lazy deps to startup',()=>{
    fixture({'browser.js':"export * from './bridge.js'",'bridge.js':"export const load=()=>import('./impl.js')",'impl.js':"import 'node:fs'; import 'sharp/impl'",'node.js':"import 'node:net'"},(dir,files)=>{
      const graph=inspectArchive(dir,files,manifest);
      expect(graph.entries['.#browser'].initial.builtins).toEqual([]);
      expect(graph.entries['.#browser'].reachable.builtins).toEqual(['fs']);
      expect(graph.origins.sharp).toEqual(['impl.js']);
      expect(boundaryFailures(manifest,graph,policy)).toEqual(['.#browser reaches Node builtin fs','.#browser reaches server dependency sharp']);
    });
  });
  it('permits Node-only code, but rejects missing packed imports and removed entries',()=>{
    fixture({'browser.js':'export {}','node.js':"import 'node:fs'; export * from './missing.js'"},(dir,files)=>{
      const graph=inspectArchive(dir,files,manifest);
      expect(boundaryFailures(manifest,graph,{...policy,entries:[...policy.entries,'./old#node']})).toEqual(['Removed public entry: ./old#node','.#node missing packed import: node.js -> ./missing.js']);
    });
  });
  it('catches a bundled cross-layer import and a backdoor through the existing cleanup helper',()=>{
    fixture({'docs/architecture/target-architecture.md':'fixture','sdk/typescript/src/core.js':"import '../../extras/lifecycle.js'; import '../../../modules/world/bad.js'",'sdk/extras/lifecycle.js':"export * from '../../apps/studio/private.js'"},dir=>{
      const hits=validateDomainBoundaries(dir).failures.filter(e=>e.startsWith('Lightweight SDK'));
      expect(hits).toHaveLength(2);
    });
  });
});
