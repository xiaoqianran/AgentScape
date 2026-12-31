/**
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 * Adapted from three-live v2.0.1, ca01ccb70c4928ca0947e303138f466b6c992e59,
 * three-live/src/kits/architecture.ts: WallGeometry, ColumnGeometry, codeStairSpec.
 * Uses renderer-native Shape/ExtrudeGeometry/LatheGeometry, explicit opening
 * validation and separate renderable components. Not a structural/code certificate.
 * License: modules/asset/creative/THREE-LIVE-LICENSE.txt
 */
import * as THREE from 'three';
import { creativeGeneratorEntries } from '../../modules/asset/creative/generatorEntries.js';
import { exportPromotionGLB } from '../world-authoring/AuthoringPromotionSource.js';
import { disposeObject3D } from '../../modules/rendering/disposeObject3D.js';

const schema = name => creativeGeneratorEntries.find(e=>e.id==='three-live.'+name).parameters;
function validate(s,v,path) {
  const fail = ()=>{throw new TypeError('CREATIVE_ARCHITECTURE_PARAMETER_INVALID: '+path);};
  if(v===undefined && Object.hasOwn(s,'default')) v=s.default;
  if(v===undefined) return undefined;
  if(s.type==='object') {
    if(!v||typeof v!=='object'||Array.isArray(v)||![Object.prototype,null].includes(Object.getPrototypeOf(v))) fail();
    for(const k of Object.keys(v)) if(!Object.hasOwn(s.properties,k)) fail();
    for(const k of s.required||[]) if(!Object.hasOwn(v,k)||v[k]===undefined) fail();
    return Object.fromEntries(Object.entries(s.properties).map(([k,c])=>[k,validate(c,v[k],path+'.'+k)]));
  }
  if(s.type==='array') {
    if(!Array.isArray(v)||v.length>s.maxItems) fail();
    return v.map((item,i)=>validate(s.items,item,path+'['+i+']'));
  }
  const numeric=s.type==='number'||s.type==='integer';
  if((numeric?(typeof v!=='number'||!Number.isFinite(v)||(s.type==='integer'&&!Number.isInteger(v))):typeof v!==s.type)
      || (numeric&&(v<s.minimum||v>s.maximum))
      || (s.enum&&!s.enum.includes(v)) || (s.pattern&&!new RegExp(s.pattern).test(v))) fail();
  return v;
}
function parameters(name,input){return validate(schema(name),input,name);}
const material = color=>new THREE.MeshStandardMaterial({color,roughness:0.84,metalness:0});
function mesh(group,name,geometry,mat,x=0,y=0,z=0) {
  const m=new THREE.Mesh(geometry,mat);m.name=name;m.position.set(x,y,z);group.add(m);return m;
}
const points = coords=>coords.map(([x,y])=>new THREE.Vector2(x,y));
const shape = coords=>new THREE.Shape(points(coords));
function extrusion(outline,depth,holes=[]) {
  const s=shape(outline);s.closePath();
  for(const loop of holes){const path=new THREE.Path(points(loop));path.closePath();s.holes.push(path);}
  return new THREE.ExtrudeGeometry(s,{depth,bevelEnabled:false,steps:1}).translate(0,0,-depth/2);
}
function box(group,name,mat,w,h,d,x,y,z=0){return mesh(group,name,new THREE.BoxGeometry(w,h,d),mat,x,y,z);}

// Openings share the source WallGeometry's coordinate convention: x is centered,
// y is sill height, z=0 is the wall midplane. Door notches form the outside
// boundary; intermediate windows are real holes, not planes/textures.
export function createCreativeWall(input={}) {
  const p=parameters('wall',input), l=-p.length/2, r=p.length/2;
  const ops=p.openings.map(o=>({...o,left:o.x-o.width/2,right:o.x+o.width/2,top:o.y+o.height}));
  for(let i=0;i<ops.length;i++){
    const o=ops[i];
    if(o.left<=l||o.right>=r||o.y<0||o.top>=p.height)
      throw new RangeError('CREATIVE_WALL_OPENING_OUTSIDE_WALL');
    if(o.shape==='circle'&&(Math.abs(o.width-o.height)>1e-6||o.y===0))
      throw new RangeError('CREATIVE_WALL_CIRCLE_REQUIRES_EQUAL_SIZE_INTERIOR_OPENING');
    for(const other of ops.slice(0,i))
      if(o.left<=other.right&&o.right>=other.left&&o.y<=other.top&&o.top>=other.y)
        throw new RangeError('CREATIVE_WALL_OPENINGS_OVERLAP');
  }
  const contour=o=>{
    const {left,right,y,top,x,width,height}=o;
    if(o.shape==='rect')return [[left,y],[left,top],[right,top],[right,y]];
    if(o.shape==='circle')return Array.from({length:48},(_,i)=>{
      const a=2*Math.PI*i/48;return [x+width/2*Math.cos(a),y+height/2+height/2*Math.sin(a)];
    });
    const rise=Math.min(width/2,height*0.48),sy=top-rise;
    return [[left,y],[left,sy],...Array.from({length:31},(_,i)=>{
      const a=Math.PI-Math.PI*(i+1)/32;
      return [x+width/2*Math.cos(a),sy+rise*Math.sin(a)];
    }),[right,sy],[right,y]];
  };
  const outer=[[l,0]];
  for(const o of ops.filter(o=>o.y===0).sort((a,b)=>a.left-b.left))outer.push(...contour(o));
  outer.push([r,0],[r,p.height],[l,p.height]);
  const holes=ops.filter(o=>o.y>0).map(contour);
  const g=new THREE.Group();g.name='ArchitecturalWall';
  mesh(g,'WallMasonry',extrusion(outer,p.thickness,holes),material(p.color));
  return g;
}

// Source ColumnGeometry's classical plinth / entasis / echinus / abacus profiles.
// Distinct parts remain available to tools and can be recolored independently.
export function createCreativeColumn(input={}){
  const p=parameters('column',input),r=p.radius,h=p.height;
  const base=p.baseHeight??Math.min(h*0.1,r*1.1),cap=p.capitalHeight??Math.min(h*0.1,r*1.05);
  if(base+cap>=h)throw new RangeError('CREATIVE_COLUMN_BASE_CAPITAL_EXCEED_HEIGHT');
  const g=new THREE.Group();g.name='ArchitecturalColumn';
  const stone=material(p.color),rt=r*p.entasis,top=h-cap;
  const pl=base*0.42,ab=cap*0.42;
  box(g,'Plinth',stone,r*2.65,pl,r*2.65,0,pl/2);
  box(g,'Abacus',stone,r*2.5,ab,r*2.5,0,h-ab/2);
  if(p.style==='square-pilaster'){
    box(g,'BaseMoulding',stone,2.3*r,base-pl,2.3*r,0,(base+pl)/2);
    box(g,'PilasterShaft',stone,r+rt,top-base,r+rt,0,(base+top)/2);
    box(g,'CapitalMoulding',stone,2.3*r,cap-ab,2.3*r,0,(top+h-ab)/2);
  } else {
    const lathe=(name,profile)=>mesh(g,name,new THREE.LatheGeometry(points(profile),64),stone);
    const span=base-pl;
    lathe('BaseMoulding',p.style==='tuscan'?
      [[0,pl],[r*1.24,pl],[r*1.26,pl+span*0.5],[r*1.06,pl+span*0.85],[r,base],[0,base]]:
      [[0,pl],[r*1.26,pl],[r*1.28,pl+span*0.28],[r*1.12,pl+span*0.52],[r*1.18,pl+span*0.76],[r,base],[0,base]]);
    if(p.style==='fluted'){
      const mid=(r+rt)/2,n=p.flutes*8;
      const loop=Array.from({length:n},(_,i)=>{
        const a=2*Math.PI*i/n,rad=mid*(1-0.075*Math.sin(Math.PI*(i%8)/8));
        return [rad*Math.cos(a),rad*Math.sin(a)];
      });
      const geom=extrusion(loop,top-base).rotateX(-Math.PI/2);
      mesh(g,'FlutedShaft',geom,stone,0,(base+top)/2);
    } else {
      lathe('EntasisShaft',[[0,base],[r,base],[r*(0.65+0.35*p.entasis),base+(top-base)*0.35],
      [r*(0.3+0.7*p.entasis),base+(top-base)*0.7],[rt,top],[0,top]]);
    }
    lathe('CapitalMoulding',[[0,top],[rt,top],[rt*1.08,top+(cap-ab)*0.22],[1.24*r,h-ab],[0,h-ab]]);
  }
  return g;
}

// Exact uniform risers from source codeStairSpec; this variant produces a self-
// contained straight flight with a final tread at the specified rise, not a
// collision/navmesh claim. The underlying building needs its own landing.
export function createCreativeStaircase(input={}){
  const p=parameters('staircase',input);
  const count=Math.ceil(p.rise/p.maxRiserHeight);
  if(count>256)throw new RangeError('CREATIVE_STAIRCASE_TOO_MANY_STEPS');
  const step=p.rise/count, tread=p.treadDepth??Math.max(0.279,0.635-2*step);
  const g=new THREE.Group();g.name='ArchitecturalStaircase';
  const mat=material(p.color);
  if(p.style==='solid'){
    const profile=[[0,0],[0,step]];
    for(let i=0;i<count;i++){
      profile.push([(i+1)*tread,(i+1)*step]);
      if(i<count-1)profile.push([(i+1)*tread,(i+2)*step]);
    }
    profile.push([count*tread,0]);
    mesh(g,'SteppedBody',extrusion(profile,p.width).rotateY(-Math.PI/2),mat);
  }else{
    for(let i=0;i<count;i++)box(g,'Tread_'+(i+1),mat,p.width,Math.min(step*0.8,p.treadThickness),tread,0,
      (i+1)*step-Math.min(step*0.8,p.treadThickness)/2,(i+0.5)*tread);
  }
  g.userData={steps:count,riserHeight:step,treadDepth:tread,totalRise:p.rise,run:count*tread};
  return g;
}

async function build(create,input,options={}){
  const object=create(input);
  try{
    if(options.materialId){
      const {loadCreativeMaterial}=await import('./CreativeMaterials.js');
      const mat=await loadCreativeMaterial(options.materialId,options);
      const old=new Set();
      object.traverse(node=>{if(node.isMesh){old.add(node.material);node.material=mat;}});
      for(const m of old)m.dispose();
    }
    return await exportPromotionGLB({object});
  }finally{disposeObject3D(object);}
}
export const buildCreativeWallGLB=(input={},options={})=>build(createCreativeWall,input,options);
export const buildCreativeColumnGLB=(input={},options={})=>build(createCreativeColumn,input,options);
export const buildCreativeStaircaseGLB=(input={},options={})=>build(createCreativeStaircase,input,options);
