/**
 * Copyright (c) 2024 Daniel Greenheck
 * SPDX-License-Identifier: MIT
 * EZ-Tree 1.1.0 dcf309bd86bd521083d9c70f01f2de45fdc7c457
 * Source src/lib/tree.js (section-ring meshing, stratified child placement),
 * src/lib/rng.js (seeded MWC generator). See EZ-TREE-LICENSE.txt.
 * Adaptation: bounded scene-scale parameters, simplified branch hierarchy,
 * vertex colors + folded polygon foliage instead of texture billboards,
 * native standard PBR materials, GLB; no GLSL patches or separate Three.
 */
import * as THREE from 'three';
import {creativeVegetationEntries} from '../../modules/asset/creative/vegetationEntries.js';
import {exportPromotionGLB} from '../world-authoring/AuthoringPromotionSource.js';
import {disposeObject3D} from '../../modules/rendering/disposeObject3D.js';

const schema=creativeVegetationEntries[0].parameters.properties;
function params(input){
  if(!input||typeof input!=='object'||Array.isArray(input)||
    ![Object.prototype,null].includes(Object.getPrototypeOf(input)))throw new TypeError('TREE_PARAMETERS_INVALID');
  for(const key of Object.keys(input))if(!Object.hasOwn(schema,key))throw new TypeError('TREE_PARAMETER_UNKNOWN: '+key);
  const p={};
  for(const [key,s] of Object.entries(schema)){
    const value=Object.hasOwn(input,key)?input[key]:s.default;
    if(typeof value!==s.type||(s.type==='number'&&(!Number.isFinite(value)||value<s.minimum||value>s.maximum||(s.integer&&!Number.isInteger(value))))||
      (s.enum&&!s.enum.includes(value))||(s.pattern&&!new RegExp(s.pattern).test(value)))throw new TypeError('TREE_PARAMETER_INVALID: '+key);
    p[key]=value;
  }
  return p;
}

// EZ-Tree RNG, same multiply-with-carry recurrence.
class RNG {
  constructor(seed){this.m_w=(123456789+seed)&0xffffffff;this.m_z=(987654321-seed)&0xffffffff;}
  random(max=1,min=0){
    this.m_z=(36969*(this.m_z&65535)+(this.m_z>>16))&0xffffffff;
    this.m_w=(18000*(this.m_w&65535)+(this.m_w>>16))&0xffffffff;
    return (max-min)*(((this.m_z<<16)+(this.m_w&65535))>>>0)/4294967296+min;
  }
}
const up=new THREE.Vector3(0,1,0), xAxis=new THREE.Vector3(1,0,0);
const vector=(x,y,z)=>new THREE.Vector3(x,y,z);
const buffers=()=>({positions:[],normals:[],uvs:[],colors:[],indices:[]});
function vertex(b,p,n,u,v,c){
  b.positions.push(p.x,p.y,p.z);b.normals.push(n.x,n.y,n.z);b.uvs.push(u,v);b.colors.push(c.r,c.g,c.b);
}
function geometry(b){
  const g=new THREE.BufferGeometry();
  for(const [key,values,size] of [['position',b.positions,3],['normal',b.normals,3],['uv',b.uvs,2],['color',b.colors,3]])
    g.setAttribute(key,new THREE.Float32BufferAttribute(values,size));
  // Native index selection handles geometries greater than 65,535 vertices.
  g.setIndex(b.indices);g.computeBoundingBox();g.computeBoundingSphere();return g;
}

// EZ-Tree's stratified height/radial placements with shuffled angle slots.
function placements(rng,count,start){
  const radialOffset=rng.random(),heightStep=(1-start)/count;
  const slots=Array.from({length:count},(_,i)=>i);
  for(let k=count-1;k>0;k--){const r=Math.floor(rng.random()*(k+1));[slots[k],slots[r]]=[slots[r],slots[k]];}
  return slots.map((slot,i)=>({t:start+(i+rng.random())*heightStep,azimuth:Math.PI*2*(radialOffset+(slot+rng.random(.5,-.5))/count)}));
}
function sectionAt(sections,t){
  const index=t*(sections.length-1),a=sections[Math.floor(index)],b=sections[Math.min(sections.length-1,Math.floor(index)+1)],alpha=index%1;
  return {origin:a.origin.clone().lerp(b.origin,alpha),orientation:a.orientation.clone().slerp(b.orientation,alpha),radius:THREE.MathUtils.lerp(a.radius,b.radius,alpha)};
}
function childOrientation(parent,azimuth,angle){
  return parent.clone().multiply(new THREE.Quaternion().setFromAxisAngle(up,azimuth)).multiply(new THREE.Quaternion().setFromAxisAngle(xAxis,angle));
}
// Skeleton generation is separated from ring meshing, as in upstream.
function grow(rng,origin,rotation,length,radius,sectionCount,curve=.12){
  const sections=[],p=origin.clone(),q=rotation.clone();
  for(let i=0;i<=sectionCount;i++){
    const t=i/sectionCount;
    sections.push({origin:p.clone(),orientation:q.clone(),radius:radius*Math.pow(Math.max(.025,1-t),.80),rib:i===0?1.12:1});
    if(i===sectionCount)break;
    p.add(vector(0,length/sectionCount,0).applyQuaternion(q));
    const bend=new THREE.Quaternion().setFromEuler(new THREE.Euler(rng.random(curve,-curve),0,rng.random(curve,-curve)));
    q.multiply(bend);
    const axis=up.clone().applyQuaternion(q);
    // Gentle upward growth, with strongest effect at tips; no aim singularity.
    if(i>0)q.premultiply(new THREE.Quaternion().setFromUnitVectors(axis,axis.clone().lerp(up,.035).normalize()));
  }
  return sections;
}

// Upstream's section ring, duplicate UV seam, and adjacent-quad triangulation;
// vertex-colored bark ribs and physical-length UVs are AgentScape additions.
function meshBranch(b,sections,segments,tint,root=false){
  const offset=b.positions.length/3,N=segments+1;
  const wraps=Math.max(1,Math.round(sections[0].radius*8));
  let length=0;
  for(let k=0;k<sections.length;k++){
    const section=sections[k];
    if(k)length+=section.origin.distanceTo(sections[k-1].origin);
    for(let j=0;j<=segments;j++){
      const angle=Math.PI*2*(j%segments)/segments;
      const normal=vector(Math.cos(angle),0,Math.sin(angle)).applyQuaternion(section.orientation).normalize();
      const rib=1+.10*Math.sin(angle*5)+.06*Math.sin(angle*3+k*.4);
      const radius=section.radius*(root?section.rib:1)*rib;
      const position=section.origin.clone().addScaledVector(normal,radius);
      const shade=THREE.MathUtils.clamp(.80+.20*Math.cos(angle*5)+.10*Math.sin(angle*3+k*.8),.55,1.12);
      vertex(b,position,normal,j/segments*wraps,length/.35,tint.clone().multiplyScalar(shade));
    }
  }
  for(let i=0;i<sections.length-1;i++)for(let j=0;j<segments;j++){
    const v1=offset+i*N+j,v2=v1+1,v3=v1+N,v4=v2+N;
    b.indices.push(v1,v3,v2,v2,v3,v4);
  }
}

// Folded leaves with a raised centre vein; no alpha texture, billboards,
// sprites, or custom shaders are required for GLB fidelity.
function leaf(b,origin,q,length,width,tint,rng,conifer){
  const base=b.positions.length/3;
  const outline=conifer?[[0,0],[-.48,.38],[-.32,.68],[0,1],[.32,.68],[.48,.38]]:
    [[0,0],[-.31,.22],[-.50,.45],[-.38,.72],[-.18,.91],[0,1],[.18,.91],[.38,.72],[.50,.45],[.31,.22]];
  const normal=vector(0,0,1).applyQuaternion(q).normalize();
  const varied=tint.clone().multiplyScalar(rng.random(1.25,.63));
  vertex(b,vector(0,length*.48,width*.16).applyQuaternion(q).add(origin),normal,.5,.48,varied.clone().multiplyScalar(1.12));
  for(let i=0;i<outline.length;i++){
    const [x,y]=outline[i],p=vector(x*width,y*length,0).applyQuaternion(q).add(origin);
    vertex(b,p,normal,x+.5,y,varied.clone().multiplyScalar(i===0?.80:.95));
  }
  for(let i=0;i<outline.length;i++)b.indices.push(base,base+((i+1)%outline.length)+1,base+i+1);
}
function meshLeaves(b,sections,rng,p,form){
  for(const {t,azimuth} of placements(rng,p.leafDensity,.17)){
    const at=sectionAt(sections,t);
    const angle=THREE.MathUtils.degToRad(form==='conifer'?rng.random(88,35):rng.random(85,24));
    const q=childOrientation(at.orientation,azimuth,angle);
    const length=(form==='conifer'?.065:.045)*rng.random(1.4,.65);
    leaf(b,at.origin,q,length,length*(form==='conifer'?.20:.57),p.leafTint,rng,form==='conifer');
    if(form==='conifer'){
      const second=childOrientation(at.orientation,azimuth+1.8,angle);
      leaf(b,at.origin,second,length*.9,length*.11,p.leafTint,rng,true);
    }
  }
}

export function createCreativeTree(input={}){
  const p=params(input),rng=new RNG(p.seed),wood=buffers(),foliage=buffers();
  p.barkTint=new THREE.Color(p.barkColor);p.leafTint=new THREE.Color(p.leafColor);
  const conifer=p.form==='conifer',shrub=p.form==='shrub';
  // Grow in a unit-size coordinate system; scale all meshes together at the
  // end so the requested height/spread are actual bounds, independent of seed.
  const stemLength=shrub?.48:conifer?.95:.80;
  const trunk=grow(rng,new THREE.Vector3(),new THREE.Quaternion(),stemLength,shrub?.046:.034,18,.018);
  meshBranch(wood,trunk,12,p.barkTint,true);
  for(const {t,azimuth} of placements(rng,p.branchCount,shrub?.05:conifer?.18:.30)){
    const at=sectionAt(trunk,t);
    const a=THREE.MathUtils.degToRad(conifer?rng.random(86,72):shrub?rng.random(58,35):rng.random(72,38));
    const length=(conifer?.50*(1-t)+.055:shrub?.46:.50*(1-.55*t))*rng.random(1.25,.85);
    const primary=grow(rng,at.origin,childOrientation(at.orientation,azimuth,a),length,Math.max(.0025,at.radius*.48),8,.09);
    meshBranch(wood,primary,9,p.barkTint);
    for(const {t:s,azimuth:b} of placements(rng,5,.15)){
      const sec=sectionAt(primary,s);
      const secondary=grow(rng,sec.origin,childOrientation(sec.orientation,b,rng.random(.98,.47)),
        length*(.45-.17*s)*rng.random(1.15,.8),Math.max(.0015,sec.radius*.55),5,.16);
      meshBranch(wood,secondary,7,p.barkTint);
      for(const {t:w,azimuth:d} of placements(rng,3,.25)){
        const tip=sectionAt(secondary,w);
        const twig=grow(rng,tip.origin,childOrientation(tip.orientation,d,rng.random(1.20,.28)),
          length*.19*rng.random(1.35,.7),Math.max(.0006,tip.radius*.55),3,.13);
        meshBranch(wood,twig,5,p.barkTint);
        meshLeaves(foliage,twig,rng,p,p.form);
      }
    }
  }
  // A conifer needs needles toward the terminal leader, not a bare spike.
  if(conifer)meshLeaves(foliage,trunk.slice(-6),rng,p,p.form);
  const root=new THREE.Group();root.name='CreativeTree_'+p.form;
  const bark=new THREE.MeshStandardMaterial({name:'Bark',roughness:.92,vertexColors:true});
  const leaves=new THREE.MeshStandardMaterial({name:'Foliage',roughness:.81,vertexColors:true,side:THREE.DoubleSide});
  for(const [name,b,material] of [['Branches',wood,bark],['Leaves',foliage,leaves]]){
    const mesh=new THREE.Mesh(geometry(b),material);mesh.name=name;mesh.castShadow=true;mesh.receiveShadow=true;root.add(mesh);
  }
  const box=new THREE.Box3().setFromObject(root),size=box.getSize(new THREE.Vector3());
  const horizontal=p.spread/Math.max(size.x,size.z),vertical=p.height/size.y;
  for(const mesh of root.children)mesh.geometry.translate(0,-box.min.y,0).scale(horizontal,vertical,horizontal);
  return root;
}
export async function buildCreativeTreeGLB(input={},options={}){
  const object=createCreativeTree(input);
  try{
    if(options.materialId){
      const mesh=object.getObjectByName('Branches');
      const {loadCreativeMaterial}=await import('./CreativeMaterials.js');
      const material=await loadCreativeMaterial(options.materialId,options);material.vertexColors=true;
      mesh.material.dispose();mesh.material=material;
    }
    return await exportPromotionGLB({object});
  }finally{disposeObject3D(object);}
}
export async function compileCreativeTree(assets,input={},options={}){
  return assets.importGLB({bytes:await buildCreativeTreeGLB(input,options)});
}
