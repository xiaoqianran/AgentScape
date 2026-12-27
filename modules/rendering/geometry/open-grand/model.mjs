import * as T from 'three';
import {MeshoptDecoder as codec} from 'three/addons/libs/meshopt_decoder.module.js';

export function decodeMeshes(data,compact=false,selected=null){
  const size=new DataView(data.buffer).getUint32(0,true);
  const {materials,parts}=JSON.parse(new TextDecoder().decode(data.subarray(4,4+size)));
  if(compact&&materials.some(m=>!Number.isInteger(m[3])||m[3]<0||m[3]>65535))
    throw Error('Invalid material family');
  let i=size+4;
  const geometries={};
  const palette=compact?null:materials.map(([hex,rough,metal,family])=>[...new T.Color(hex).toArray(),rough,metal,family]);
  for(const {name,n,faces,lengths} of parts){
    const [pp,nn,aa,ff]=lengths.map(len=>data.subarray(i,(i+=len)));
    if(selected&&!selected.has(name))continue;
    const coords=new Int32Array(n*3),normal=new Int16Array(n*2),objects=new Uint8Array(n*4),index=n<=65535?new Uint16Array(faces*3):new Uint32Array(faces*3);
    codec.decodeVertexBuffer(new Uint8Array(coords.buffer),n,12,pp);
    codec.decodeVertexBuffer(new Uint8Array(normal.buffer),n,4,nn);
    codec.decodeVertexBuffer(objects,n,4,aa);
    codec.decodeIndexBuffer(new Uint8Array(index.buffer),faces*3,index.BYTES_PER_ELEMENT,ff);
    const p=new Float32Array(n*3),nv=new Float32Array(n*3);
    const tags=compact?new Uint16Array(n*4):new Float32Array(n*4);
    const finish=compact?null:new Float32Array(n*4);
    for(let j=0;j<n;j++) {
      const k=j*3,t=j*4;
      p[k]=coords[k]*1e-5;p[k+1]=coords[k+1]*1e-5;p[k+2]=coords[k+2]*1e-5;
      const x=normal[j*2]/2047,y=normal[j*2+1]/2047,z=1-Math.abs(x)-Math.abs(y);
      const a=z<0?(1-Math.abs(y))*(x<0?-1:1):x,b0=z<0?(1-Math.abs(x))*(y<0?-1:1):y;
      const len=1/Math.sqrt(a*a+b0*b0+z*z);
      nv[k]=a*len;nv[k+1]=b0*len;nv[k+2]=z*len;
      if(compact){
        tags[t]=256+objects[t];tags[t+1]=materials[objects[t]][3];
        tags[t+2]=objects[t+3];tags[t+3]=objects[t+1]*128+objects[t+2];
        continue;
      }
      const material=palette[objects[t]];
      finish[t]=material[0];finish[t+1]=material[1];finish[t+2]=material[2];finish[t+3]=material[3];
      tags[t]=material[4];tags[t+1]=material[5];tags[t+2]=objects[t+3]/255;tags[t+3]=objects[t+1]*128+objects[t+2];
    }
    const geo=new T.BufferGeometry();
    for(const [attr,a,stride] of [['position',p,3],['normal',nv,3],['tags',tags,4]]){
      geo.setAttribute(attr,new T.BufferAttribute(a,stride));
    }
    // Both shader inputs may alias one vertex buffer. Other assemblies
    // still supply distinct, full-precision per-vertex finish records.
    geo.setAttribute('finish',compact?geo.attributes.tags:new T.BufferAttribute(finish,4));
    geo.setIndex(new T.BufferAttribute(index,1));
    geo.computeBoundingSphere();
    geometries[name]=geo;
  }
  return geometries;
}
