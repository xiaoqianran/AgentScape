import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {NodeIO,PropertyType} from '@gltf-transform/core';
import {prune} from '@gltf-transform/functions';

const [input,output]=process.argv.slice(2);
if(!input||!output||resolve(input)===resolve(output))throw new Error('Usage: node dev/optimize-player-motion.mjs <original.glb> <output.glb>');
const keep=new Set(['A_TPose','Idle_Loop','Walk_Loop','Sprint_Loop']);
const io=new NodeIO();
const hash=accessor=>{
  const array=accessor.getArray();
  return createHash('sha256').update(Buffer.from(array.buffer,array.byteOffset,array.byteLength)).digest('hex');
};
function snapshot(doc){
  const root=doc.getRoot();
  return {
    rig:root.listNodes().map(node=>({
      name:node.getName(),matrix:node.getMatrix(),children:node.listChildren().map(child=>child.getName())
    })),
    animations:root.listAnimations().filter(clip=>keep.has(clip.getName())).map(clip=>({
      name:clip.getName(),
      channels:clip.listChannels().map(channel=>{
        const sampler=channel.getSampler();
        return [channel.getTargetNode().getName(),channel.getTargetPath(),sampler.getInterpolation(),hash(sampler.getInput()),hash(sampler.getOutput())];
      })
    }))
  };
}
const source=await readFile(input);
const doc=await io.readBinary(source);
const before=snapshot(doc);
assert.equal(before.animations.length,keep.size,'Required locomotion clips missing');
for(const clip of doc.getRoot().listAnimations()){
  if(keep.has(clip.getName()))continue;
  // Disposing the animation alone leaves sampler references alive in the graph.
  for(const channel of clip.listChannels())channel.dispose();
  for(const sampler of clip.listSamplers())sampler.dispose();
  clip.dispose();
}
await doc.transform(prune({propertyTypes:[PropertyType.ACCESSOR,PropertyType.BUFFER],keepLeaves:true,keepAttributes:true,keepIndices:true,keepSolidTextures:true,keepExtras:true}));
const binary=await io.writeBinary(doc);
const roundTrip=await io.readBinary(binary);
const after=snapshot(roundTrip);
assert.equal(JSON.stringify(after.animations),JSON.stringify(before.animations),'Animation keyframes changed');
assert.deepEqual(after.rig.map(({name,children})=>({name,children})),before.rig.map(({name,children})=>({name,children})),'Rig hierarchy changed');
const maxRigMatrixDelta=Math.max(...after.rig.flatMap((node,i)=>node.matrix.map((v,j)=>Math.abs(v-before.rig[i].matrix[j]))));
assert.ok(maxRigMatrixDelta<1e-6,'Unexpected rig transform drift: '+maxRigMatrixDelta);
assert.equal(roundTrip.getRoot().listAnimations().length,keep.size);
await writeFile(output,binary);
console.log(JSON.stringify({originalBytes:source.length,optimizedBytes:binary.length,clips:[...keep],maxRigMatrixDelta,verified:'rig hierarchy and every retained input/output keyframe SHA-256'}));
