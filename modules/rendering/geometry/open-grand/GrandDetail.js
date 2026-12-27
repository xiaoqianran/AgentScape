// Optional original Open Grand digital case and keyboard. The world still owns
// the piano entity, physical proxy, pivots, renderer, and audio.
import * as T from 'three';
import {MeshoptDecoder} from 'three/addons/libs/meshopt_decoder.module.js';
import {decodeMeshes} from './model.mjs';
import {course} from './scale.mjs';
const url=new URL('./grand.bin',import.meta.url);
const parts=new Set(['case','base','spruce','board','cast','bridge','lid','mirror','fly','prop','half','rest','keys']);
const transform=new T.Matrix4().compose(new T.Vector3(0,.02,.45),new T.Quaternion().setFromAxisAngle(new T.Vector3(0,1,0),Math.PI/2),new T.Vector3(.77,1,.92));
function colorize(g){
  const f=g.attributes.finish,c=new Float32Array(f.count*3);
  for(let i=0;i<f.count;i++){c[i*3]=f.getX(i);c[i*3+1]=f.getY(i);c[i*3+2]=f.getZ(i);}
  g.setAttribute('color',new T.BufferAttribute(c,3));g.deleteAttribute('tags');g.deleteAttribute('finish');
}
function material(roughness,metalness){return new T.MeshStandardMaterial({vertexColors:true,roughness,metalness,side:T.DoubleSide});}
function mesh(g,m){const o=new T.Mesh(g,m);o.receiveShadow=true;return o;}
function splitKeyboard(g,keys,m){
  const source=g.toNonIndexed(),pos=source.attributes.position,nor=source.attributes.normal,tag=source.attributes.tags,fin=source.attributes.finish;
  const data=new Map(),v=new T.Vector3(),n=new T.Vector3(),normalMatrix=new T.Matrix3().getNormalMatrix(transform);
  for(let i=0;i<pos.count;i+=3){
    const midi=tag.getW(i)-128,key=keys.get(midi);
    if(!key||tag.getW(i+1)!==midi+128||tag.getW(i+2)!==midi+128)continue;
    if(!data.has(midi))data.set(midi,{positions:[],normals:[],colors:[]});
    const d=data.get(midi);
    for(let j=i;j<i+3;j++){
      v.fromBufferAttribute(pos,j).applyMatrix4(transform).sub(key.pivot.position);d.positions.push(...v);
      n.fromBufferAttribute(nor,j).applyNormalMatrix(normalMatrix);d.normals.push(...n);
      d.colors.push(fin.getX(j),fin.getY(j),fin.getZ(j));
    }
  }
  source.dispose();g.dispose();
  if(data.size!==88)throw Error('Open Grand keyboard model incomplete');
  return [...data].map(([midi,d])=>{
    const g=new T.BufferGeometry();
    for(const [name,values] of [['position',d.positions],['normal',d.normals],['color',d.colors]])g.setAttribute(name,new T.Float32BufferAttribute(values,3));
    const o=mesh(g,m);o.name='open-grand:key:'+midi;return [keys.get(midi).pivot,o];
  });
}
export async function makeGrandDetail(keys,signal){
  const response=await fetch(url,{signal});
  if(!response.ok)throw Error('Open Grand model unavailable');
  const [buffer]=await Promise.all([new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer(),MeshoptDecoder.ready]);
  signal?.throwIfAborted();
  const geometries=decodeMeshes(new Uint8Array(buffer),false,parts);
  const group=new T.Group();group.name='open-grand:original-detail';group.matrix.copy(transform);group.matrixAutoUpdate=false;
  const finishes=[material(.19,.18),material(.52,.03),material(.36,.65),material(.36,.03)];
  const keyMeshes=splitKeyboard(geometries.keys,keys,finishes[3]);delete geometries.keys;
  for(const [name,g] of Object.entries(geometries)){
    colorize(g);
    const o=mesh(g,finishes[name==='cast'?2:['spruce','base','bridge'].includes(name)?1:0]);o.name='open-grand:'+name;group.add(o);
  }
  // Use the upstream 88-course survey and string radii. 243 wires share a
  // single instanced mesh; no separate physics bodies or second renderer.
  const wires=new T.InstancedMesh(new T.CylinderGeometry(1,1,1,6),new T.MeshStandardMaterial({color:0xc8b5a0,metalness:.76,roughness:.36}),243);
  const a=new T.Vector3(),b=new T.Vector3(),p=new T.Object3D(),up=new T.Vector3(0,1,0);let index=0;
  for(let i=0;i<88;i++){
    const c=course(i);
    for(let j=0;j<c.count;j++){
      const d=j-(c.count-1)*.5;
      a.set(c.x,c.y+.031,c.z+d*c.pitch);b.set(c.end[0],c.end[1]+.031,c.end[2]+d*c.spread);
      p.position.copy(a).lerp(b,.5);p.scale.set(c.radius,a.distanceTo(b),c.radius);
      p.quaternion.setFromUnitVectors(up,b.sub(a).normalize());p.updateMatrix();wires.setMatrixAt(index++,p.matrix);
    }
  }
  if(index!==243)throw Error('Open Grand string survey incomplete');
  wires.name='open-grand:strings';group.add(wires);
  return {group,keyMeshes,strings:index,dispose(){
    group.removeFromParent();for(const [,m] of keyMeshes){m.removeFromParent();m.geometry.dispose();}
    group.traverse(o=>{if(o.isMesh)o.geometry.dispose();});wires.dispose();wires.material.dispose();finishes.forEach(m=>m.dispose());
  }};
}
