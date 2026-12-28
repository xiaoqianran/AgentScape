import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
import * as THREE from 'three';
import {Document,NodeIO} from '@gltf-transform/core';

const output=resolve('.tmp/visual-tileset-fixture');
await mkdir(output,{recursive:true});
const io=new NodeIO(),records=[];
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
async function mesh(name,size,segments,x,z,depth){
  const geometry=new THREE.PlaneGeometry(size,size,segments,segments);
  geometry.rotateX(-Math.PI/2);
  const pos=geometry.attributes.position,col=new Float32Array(pos.count*3);
  const color=new THREE.Color();
  for(let i=0;i<pos.count;i++){
    const wx=x+pos.getX(i),wz=z+pos.getZ(i);
    pos.setY(i,.9*Math.sin(wx*.09)*Math.cos(wz*.08));
    color.setRGB(.34+.07*Math.sin(wx*.1),.48+.09*Math.cos(wz*.07),.24+.05*depth);
    color.toArray(col,i*3);
  }
  geometry.computeVertexNormals();
  const doc=new Document(),buffer=doc.createBuffer(),scene=doc.createScene('tile');
  doc.getRoot().setDefaultScene(scene);
  const accessor=(type,array)=>doc.createAccessor().setType(type).setArray(array).setBuffer(buffer);
  const primitive=doc.createPrimitive().setAttribute('POSITION',accessor('VEC3',pos.array))
    .setAttribute('NORMAL',accessor('VEC3',geometry.attributes.normal.array))
    .setAttribute('COLOR_0',accessor('VEC3',col)).setIndices(accessor('SCALAR',geometry.index.array));
  scene.addChild(doc.createNode(name).setMesh(doc.createMesh().addPrimitive(primitive)));
  const bytes=await io.writeBinary(doc),uri=name+'.glb';
  await writeFile(resolve(output,uri),bytes);
  records.push({uri,triangles:segments*segments*2,bytes:bytes.length});
  geometry.dispose();
  return {uri,extras:{bytes:bytes.length,sha256:sha(bytes)}};
}
async function tile(name,size,depth,x,z,parentX=0,parentZ=0){
  const content=await mesh(name,size,[8,24,64][depth],x,z,depth);
  const result={boundingVolume:{box:[0,0,0,size/2,0,0,0,size/2,0,0,0,2]},
    geometricError:[12,5,0][depth],content};
  if(depth===0)result.refine='REPLACE';
  else result.transform=new THREE.Matrix4().makeTranslation(x-parentX,-(z-parentZ),0).toArray();
  if(depth<2){
    result.children=[];
    for(let i=0;i<4;i++){
      const nx=x+(i%2?1:-1)*size/4,nz=z+(i<2?-1:1)*size/4;
      result.children.push(await tile(name+'-'+i,size/2,depth+1,nx,nz,x,z));
    }
  }
  return result;
}
const root=await tile('tile',96,0,0,0);
const tileset={asset:{version:'1.1'},geometricError:12,root};
if(process.argv.includes('--packed')){
  // Breadth-first placement makes sibling cuts adjacent. Ordinary tile files
  // remain present for portable viewers and hosts without Range/ETag support.
  const queue=[root],parts=[];let byteLength=0;
  while(queue.length){
    const tile=queue.shift(),part=await readFile(resolve(output,tile.content.uri));
    tile.content.extras.packedOffset=byteLength;parts.push(part);byteLength+=part.length;
    queue.push(...tile.children??[]);
  }
  const blob=Buffer.concat(parts),sha256=sha(blob),uri=sha256+'.pack';
  await writeFile(resolve(output,uri),blob);
  tileset.extras={agentscapePackedGLB:{version:1,uri,sha256,byteLength,etag:'"'+sha256+'"'}};
}
const bytes=new TextEncoder().encode(JSON.stringify(tileset,null,2)+'\n');
await writeFile(resolve(output,'tileset.json'),bytes);
const manifest={schemaVersion:1,id:'visual-tileset-fixture',artifacts:{
  environment:{path:'tile.glb'},collision:{path:'tile.glb'},
  visualTileset:{path:'tileset.json',format:'json',bytes:bytes.length,sha256:sha(bytes),requireIntegrity:true,
    replaceBaseVisual:true,targetScreenSpaceError:20,loadRadius:1200,retainRadius:1400,maxTiles:16,maxInputBytes:2*1024*1024,
    maxChunkBytes:2*1024*1024,maxResidentBytes:64*1024*1024,maxEncodedBytes:8*1024*1024,downloadConcurrency:4,decodeConcurrency:2,maxFirstDrawsPerFrame:2}
}};
await writeFile(resolve(output,'manifest.json'),JSON.stringify(manifest,null,2)+'\n');
await writeFile(resolve(output,'fixture.json'),JSON.stringify(records,null,2)+'\n');
console.log(JSON.stringify({output,tiles:records.length,triangles:records.reduce((n,r)=>n+r.triangles,0),encodedBytes:records.reduce((n,r)=>n+r.bytes,0)}));
