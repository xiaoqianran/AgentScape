import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
const denied=[],isThree=s=>/^three(?:\/|$)/.test(s)||s.replaceAll('\\','/').includes('/node_modules/three/');
registerHooks({resolve(s,ctx,next){
  if(isThree(s)){denied.push(s);throw Error('THREE_FORBIDDEN');}
  const r=next(s,ctx);if(isThree(r.url)){denied.push(r.url);throw Error('THREE_FORBIDDEN');}
  return r;
}});
export const assertNoThreeImports = () => assert.deepEqual(denied,[], 'no Three imports, including swallowed attempts');
await assert.rejects(import('three'),/THREE_FORBIDDEN/);
denied.length=0;

export function assertRestoredObjects(actual,expected){
  assert.equal(actual.length,expected.length);
  for(let i=0;i<expected.length;i++){
    const a=actual[i],b=expected[i];
    // The solver emits float32 rotations and the snapshot loader normalizes them.
    const qa=a.transform.quaternion,qb=b.transform.quaternion;
    const sign=qa.reduce((d,v,j)=>d+v*qb[j],0)<0?-1:1;
    assert.ok(qa.every((v,j)=>Math.abs(v-sign*qb[j])<1e-6),'restored quaternion differs');
    assert.deepEqual({...a,transform:{...a.transform,quaternion:qb}},b);
  }
}
