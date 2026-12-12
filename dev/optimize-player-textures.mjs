import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import sharp from 'sharp';

const [input,output]=process.argv.slice(2);
if(!input||!output||resolve(input)===resolve(output))throw Error('Usage: node dev/optimize-player-textures.mjs <original.glb> <output.glb>');
const sha=data=>createHash('sha256').update(data).digest('hex');
const align4=n=>(n+3)&~3;
function parse(bytes){
  assert.equal(bytes.readUInt32LE(0),0x46546c67);
  assert.equal(bytes.readUInt32LE(4),2);
  assert.equal(bytes.readUInt32LE(8),bytes.length);
  const jsonLength=bytes.readUInt32LE(12);
  assert.equal(bytes.readUInt32LE(16),0x4e4f534a);
  const doc=JSON.parse(bytes.subarray(20,20+jsonLength));
  const binLength=bytes.readUInt32LE(20+jsonLength);
  assert.equal(bytes.readUInt32LE(24+jsonLength),0x004e4942);
  assert.equal(bytes.length,28+jsonLength+binLength);
  assert.equal(doc.buffers.length,1);
  return {doc,bin:bytes.subarray(28+jsonLength)};
}
function viewBytes(model,index){
  const view=model.doc.bufferViews[index];
  assert.equal(view.buffer,0);
  const start=view.byteOffset||0;
  assert.ok(start+view.byteLength<=model.bin.length);
  return model.bin.subarray(start,start+view.byteLength);
}
function pngChunks(bytes){
  const result=[];
  for(let offset=8;offset<bytes.length;){
    const size=bytes.readUInt32BE(offset);
    const type=bytes.toString('ascii',offset+4,offset+8);
    assert.ok(offset+12+size<=bytes.length);
    result.push({type,bytes:bytes.subarray(offset,offset+size+12)});
    offset+=12+size;
  }
  return result;
}
async function pixels(bytes){
  const {data,info}=await sharp(bytes).ensureAlpha().raw().toBuffer({resolveWithObject:true});
  return {width:info.width,height:info.height,channels:info.channels,sha256:sha(data)};
}
const source=await readFile(input);
const original=parse(source);
const doc=structuredClone(original.doc);
const replacements=new Map();
const verified=[];
for(const image of doc.images){
  assert.equal(image.mimeType,'image/png');
  const bytes=viewBytes(original,image.bufferView);
  // This specific VRM contains no color profiles or ancillary PNG metadata.
  // Refuse a different input rather than silently discard a color profile.
  assert.ok(pngChunks(bytes).every(chunk=>['IHDR','IDAT','IEND'].includes(chunk.type)),'Unexpected PNG metadata: '+image.name);
  const encoded=await sharp(bytes).png({compressionLevel:9,adaptiveFiltering:true,palette:false}).toBuffer();
  const candidate=Buffer.concat([encoded.subarray(0,8),...pngChunks(encoded).filter(chunk=>['IHDR','IDAT','IEND'].includes(chunk.type)).map(chunk=>chunk.bytes)]);
  const chosen=candidate.length<bytes.length?candidate:bytes;
  const expected=await pixels(bytes);
  assert.deepEqual(await pixels(chosen),expected,'Decoded pixels changed: '+image.name);
  replacements.set(image.bufferView,chosen);
  verified.push({name:image.name,...expected,originalBytes:bytes.length,optimizedBytes:chosen.length});
}
// Repack the buffer views without interpreting or rewriting VRM extensions,
// skeletons, accessors, meshes, morph targets, material or license metadata.
const ordered=doc.bufferViews.map((view,index)=>({index,offset:view.byteOffset||0})).sort((a,b)=>a.offset-b.offset);
const parts=[];let offset=0,originalEnd=0;
for(const {index,offset:oldOffset} of ordered){
  const view=doc.bufferViews[index];
  assert.ok(oldOffset>=originalEnd,'Overlapping source buffer views');
  assert.ok(original.bin.subarray(originalEnd,oldOffset).every(byte=>byte===0),'Non-padding bytes between views');
  originalEnd=oldOffset+view.byteLength;
  const bytes=replacements.get(index)||viewBytes(original,index);
  view.byteOffset=offset;
  view.byteLength=bytes.length;
  parts.push(bytes,Buffer.alloc(align4(bytes.length)-bytes.length));
  offset+=align4(bytes.length);
}
assert.ok(original.bin.subarray(originalEnd).every(byte=>byte===0),'Unexpected bytes after views');
const bin=Buffer.concat(parts);
doc.buffers[0].byteLength=bin.length;
const json=Buffer.from(JSON.stringify(doc),'utf8');
const jsonPadded=Buffer.concat([json,Buffer.alloc(align4(json.length)-json.length,0x20)]);
const header=Buffer.alloc(20),binHeader=Buffer.alloc(8);
header.writeUInt32LE(0x46546c67,0);header.writeUInt32LE(2,4);header.writeUInt32LE(28+jsonPadded.length+bin.length,8);
header.writeUInt32LE(jsonPadded.length,12);header.writeUInt32LE(0x4e4f534a,16);
binHeader.writeUInt32LE(bin.length,0);binHeader.writeUInt32LE(0x004e4942,4);
const result=Buffer.concat([header,jsonPadded,binHeader,bin]);
const roundTrip=parse(result);
const metadata=model=>{const copy=structuredClone(model.doc);delete copy.buffers[0].byteLength;for(const view of copy.bufferViews){delete view.byteOffset;delete view.byteLength;}return copy;};
assert.deepEqual(metadata(roundTrip),metadata(original),'GLB structural metadata changed');
for(let i=0;i<doc.bufferViews.length;i++){
  assert.ok(viewBytes(roundTrip,i).equals(replacements.get(i)||viewBytes(original,i)),'Buffer view changed unexpectedly: '+i);
}
assert.ok(result.length<source.length,'No size improvement');
await writeFile(output,result);
console.log(JSON.stringify({originalBytes:source.length,optimizedBytes:result.length,originalSha256:sha(source),optimizedSha256:sha(result),verifiedImages:verified.length,unchangedNonImageViews:doc.bufferViews.length-replacements.size,images:verified},null,2));
