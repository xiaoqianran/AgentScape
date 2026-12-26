import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {resolve,dirname} from 'node:path';
import assert from 'node:assert/strict';
const [manifestPath,receiptPath]=process.argv.slice(2);
const meta=JSON.parse(readFileSync(manifestPath,'utf8')),receipt=JSON.parse(readFileSync(receiptPath,'utf8'));
const b=readFileSync(resolve(dirname(manifestPath),meta.scene.glb));
const sha=createHash('sha256').update(b).digest('hex');
assert.equal(sha, meta.scene.sha256);assert.equal(sha, receipt.sourceSha256);
const model=JSON.parse(b.subarray(20,20+b.readUInt32LE(12)).toString());
const identity=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1];
const mul=(a,b)=>Array.from({length:16},(_,i)=>[0,1,2,3].reduce((sum,k)=>sum+a[k*4+i%4]*b[Math.floor(i/4)*4+k],0));
const expected=new Map();
function visit(i,parent){
  const n=model.nodes[i];
  assert(n.matrix&&!n.translation&&!n.rotation&&!n.scale,'manifest currently requires explicit node matrices');
  const transform=mul(parent,n.matrix);
  if(n.mesh!==undefined){
    assert(!expected.has(n.mesh),'instanced meshes require explicit instance matching');
    const triangles=model.meshes[n.mesh].primitives.reduce((sum,p)=>{
      assert.equal(p.mode??4,4);assert(p.indices!==undefined);
      return sum+model.accessors[p.indices].count/3;
    },0);
    expected.set(n.mesh,{position:[transform[12]*100,transform[14]*100,transform[13]*100],triangles});
  }
  for(const child of n.children??[])visit(child,transform);
}
for(const i of model.scenes[model.scene??0].nodes)visit(i,identity);
assert.equal(expected.size,meta.scene.meshes);
assert.equal(receipt.importedMeshes.length,expected.size);
let maxError=0;
for(const item of receipt.importedMeshes){
  const name=item.asset.match(/LifeMesh_(\d+)\.LifeMesh_/);assert(name);
  const i=Number(name[1]),e=expected.get(i);assert(e);
  const error=Math.hypot(...e.position.map((v,j)=>v-item.world_cm[j]));
  maxError=Math.max(error,maxError);
  assert(error<.01,JSON.stringify({item,e,error}));
  assert.equal(item.triangles,e.triangles);
  expected.delete(i);
}
assert.equal(expected.size,0);
console.log(JSON.stringify({verifiedMeshInstances:receipt.importedMeshes.length,verifiedTriangles:receipt.importedTriangles,maxWorldPositionErrorCm:maxError,sourceSha256:sha}));
