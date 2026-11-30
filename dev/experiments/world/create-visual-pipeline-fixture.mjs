import {mkdir,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve,relative,sep} from 'node:path';
import * as THREE from 'three';
import {Document,NodeIO} from '@gltf-transform/core';

const root=resolve('.tmp'),output=resolve(process.argv[2]||'.tmp/visual-pipeline-fixture');
const rel=relative(root,output);
if(!rel||rel==='..'||rel.startsWith('..'+sep))throw Error('FIXTURE_OUTPUT_MUST_BE_INSIDE_TMP');
await mkdir(output,{recursive:true});
const count=12,segments=128,size=8,io=new NodeIO();
const tiles=[];
for(let i=0;i<count;i++){
  const x=(i%4-1.5)*size,z=(Math.floor(i/4)-1)*size;
  const geometry=new THREE.PlaneGeometry(size,size,segments,segments);
  geometry.rotateX(-Math.PI/2);
  const positions=geometry.attributes.position;
  for(let v=0;v<positions.count;v++)positions.setY(v,.12*Math.sin(positions.getX(v)*2)*Math.cos(positions.getZ(v)*2));
  geometry.computeVertexNormals();
  const doc=new Document(),buffer=doc.createBuffer(),scene=doc.createScene('fixture');
  doc.getRoot().setDefaultScene(scene);
  const accessor=(type,array)=>doc.createAccessor().setType(type).setArray(array).setBuffer(buffer);
  const primitive=doc.createPrimitive().setAttribute('POSITION',accessor('VEC3',positions.array))
    .setAttribute('NORMAL',accessor('VEC3',geometry.attributes.normal.array))
    .setAttribute('TEXCOORD_0',accessor('VEC2',geometry.attributes.uv.array))
    .setIndices(accessor('SCALAR',geometry.index.array));
  scene.addChild(doc.createNode('tile').setTranslation([x,0,z]).setMesh(doc.createMesh().addPrimitive(primitive)));
  const bytes=await io.writeBinary(doc),path='tile-'+i+'.glb';
  await writeFile(resolve(output,path),bytes);
  tiles.push({id:'tile-'+i,path,bytes:bytes.byteLength,sha256:createHash('sha256').update(bytes).digest('hex'),
    bounds:{min:[x-size/2,-.12,z-size/2],max:[x+size/2,.12,z+size/2]}});
  geometry.dispose();
}
const manifest={schemaVersion:1,id:'visual-pipeline-benchmark',artifacts:{
  environment:{path:'tile-0.glb'},collision:{path:'tile-0.glb'},
  visualChunks:{loadRadius:100,retainRadius:110,requireIntegrity:true,tiles,
    maxInputBytes:2*1024*1024,maxEncodedBytes:6*1024*1024,maxChunkBytes:4*1024*1024,maxResidentBytes:96*1024*1024,maxTiles:12,
    downloadConcurrency:4,decodeConcurrency:1,maxFirstDrawBytesPerFrame:16*1024*1024,maxFirstDrawsPerFrame:2}
}};
await writeFile(resolve(output,'manifest.json'),JSON.stringify(manifest,null,2)+'\n');
console.log(JSON.stringify({output,count,trianglesPerTile:segments*segments*2,totalTriangles:count*segments*segments*2,encodedBytes:tiles.reduce((sum,t)=>sum+t.bytes,0)}));
