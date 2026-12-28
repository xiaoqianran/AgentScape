/*!
 * Leaf ribbon topology adapted from WeedsJS src/blades.js
 * https://github.com/maxliebscher/WeedsJS/tree/67726edff2b001a8e9339b94774af5aaf0f39a2b
 * MIT License
 *
 * Copyright (c) 2026 maxliebscher
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in
 * all copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
 * THE SOFTWARE.
 */
const clamp=(value,fallback=0)=>Number.isFinite(value)?Math.max(0,Math.min(1,value)):fallback;
const profiles={
  meadow:{height:.55,width:.024,curve:.31,dry:'#c69956',wet:'#64903b'},
  reed:{height:1.06,width:.033,curve:.39,dry:'#c8a56a',wet:'#3c763d'},
  iris:{height:.75,width:.045,curve:.30,dry:'#ad895c',wet:'#42694a',bloom:'#e5a2dc'}
};
const own=(object,key)=>Object.hasOwn(object,key);

// Deterministic stand-local random streams: reordering or removing a patch
// does not shuffle every other patch. No Math.random or wall-clock clock.
function random(seed,id){
  for(const character of id)seed=Math.imul(seed^character.codePointAt(0),16777619);
  return ()=>{
    seed=(seed+0x6d2b79f5)|0;
    let n=Math.imul(seed^(seed>>>15),1|seed);
    n^=n+Math.imul(n^(n>>>7),61|n);
    return ((n^(n>>>14))>>>0)/4294967296;
  };
}
function geometry(THREE,profile,far){
  const p=[],c=[],indices=[];
  const color=new THREE.Color();
  const add=(x,y,z,value)=>{
    p.push(x,y,z);
    if(typeof value==='number')color.setRGB(value,value,value);
    else color.set(value);
    c.push(color.r,color.g,color.b);
  };
  // Adapt the upstream alternating rings, last stalk and interleaved ribbon
  // indices to real object-space vertices shared by both rendering backends.
  const rings=far?[0,.55,1]:[0,.26,.5,.8,1];
  const leafCount=far?3:7;
  for(let i=0;i<leafCount;i++){
    const direction=i*2.39996;
    const stalk=i===leafCount-1;
    const dx=Math.cos(direction),dz=Math.sin(direction);
    const h=profile.height*(stalk?1:.54+i*.052);
    const lean=stalk?.06:profile.curve*(.7+(i%3)*.17);
    for(const t of rings){
      const k=p.length/3;
      const mid=.014+t*t*lean,w=profile.width*(1-t*.96)*(stalk?.23:1)*(t===0?.35:1);
      for(const side of [-1,1])add(dx*mid-dz*w*side,h*t,dz*mid+dx*w*side,.38+t*.62);
      if(t>0)indices.push(k-2,k-1,k,k,k-1,k+1);
    }
  }
  if(profile.bloom){
    // A seed head / flower remains legible at both LODs; petals are opaque,
    // so there is no transparency sorting or alpha texture churn.
    const height=profile.height;
    for(let i=0;i<(far?3:5);i++){
      const a=i*2.39996,co=Math.cos(a),si=Math.sin(a),x=co*.085,z=si*.085;
      const k=p.length/3;
      add(.015,height,.06,profile.bloom);
      add(.015+x-si*.039,height+.017,.06+z+co*.039,profile.bloom);
      add(.015+x*1.35,height+.022,.06+z*1.35,'#fff4c0');
      add(.015+x+si*.039,height+.017,.06+z-co*.039,profile.bloom);
      indices.push(k,k+1,k+2,k,k+2,k+3);
    }
  }
  const result=new THREE.BufferGeometry();
  result.setAttribute('position',new THREE.Float32BufferAttribute(p,3));
  result.setAttribute('color',new THREE.Float32BufferAttribute(c,3));
  result.setIndex(indices);result.computeVertexNormals();result.computeBoundingSphere();
  return result;
}

/** Resolve visual state only. An optional planter measurement takes precedence
 * over ambient humidity; no producer in this module can change world state. */
export function vegetationInputs(weather,planter,tick,dt,initialMaturity){
  const humidity=clamp(weather?.humidity,.48),precipitation=clamp(weather?.precipitation,0);
  const sampled=planter?.sampleAvailable===true;
  const wet=sampled&&Number.isFinite(planter.capacityL)&&planter.capacityL>0
    ?clamp(planter.waterL/planter.capacityL,humidity)
    :Math.max(humidity,precipitation*.9);
  const maturity=sampled?clamp(planter.growth,initialMaturity):Math.min(1,initialMaturity+tick*dt/180);
  const health=sampled?clamp(planter.health,1):1;
  const [x,,z]=weather?.wind??[];
  const windX=Number.isFinite(x)?x:0,windZ=Number.isFinite(z)?z:0;
  const wind=Math.hypot(windX,windZ);
  return {wet,maturity,health,windX:wind?windX/wind:0,windZ:wind?windZ/wind:0,strength:clamp(wind/12)};
}

/** Project-owned optional renderer attachment; options are local authored data.
 * `groundHeight(x,z)` and `readPlanter(id)` are read-only host samplers. */
export function createVegetation(THREE,scene,{seed,patches,groundHeight=()=>0,readPlanter=()=>null}){
  if(!Number.isInteger(seed)||seed<0||seed>0xffffffff||
     !Array.isArray(patches)||patches.length>16)throw new TypeError('Invalid vegetation configuration');
  const ids=new Set();
  const plans=patches.map(patch=>{
    const {id,style,center,width,depth,count,maturity=.62}=patch;
    if(typeof id!=='string'||!id||id.length>64||ids.has(id)||!own(profiles,style)||
       !Array.isArray(center)||center.length!==2||!center.every(Number.isFinite)||
       !Number.isFinite(width)||width<=0||width>64||!Number.isFinite(depth)||depth<=0||depth>64||
       !Number.isInteger(count)||count<1||count>256||
       !Number.isFinite(maturity)||maturity<0||maturity>1)throw new TypeError('Invalid vegetation patch');
    ids.add(id);
    const next=random(seed,id),hubs=Array.from({length:4},()=>[next()-.5,next()-.5]);
    const plants=Array.from({length:count},(_,i)=>{
      const hub=hubs[i%hubs.length];
      const circle=next()*Math.PI*2,r=Math.sqrt(next())*.24;
      const u=i%5===0?next()-.5:Math.max(-.5,Math.min(.5,hub[0]+Math.cos(circle)*r));
      const v=i%5===0?next()-.5:Math.max(-.5,Math.min(.5,hub[1]+Math.sin(circle)*r));
      const x=center[0]+u*width,z=center[1]+v*depth;
      const y=groundHeight(x,z);
      if(!Number.isFinite(y))throw new TypeError('Invalid vegetation ground height');
      return {x,y,z,yaw:next()*Math.PI*2,size:.6+next()*.75,phase:next()*Math.PI*2,shade:.82+next()*.18};
    });
    return {id,style,center,maturity,plants};
  });
  if(plans.reduce((sum,patch)=>sum+patch.plants.length,0)>1024)throw new RangeError('Vegetation instance budget exceeded');
  const root=new THREE.Group();
  root.name='WeedsJS-inspired vegetation';
  const materials=new THREE.MeshLambertMaterial({vertexColors:true,side:THREE.DoubleSide});
  const library=new Map();
  const stands=plans.map(patch=>{
    if(!library.has(patch.style)){
      const profile=profiles[patch.style];
      library.set(patch.style,[
        geometry(THREE,profile,false),geometry(THREE,profile,true)
      ]);
    }
    const [near,far]=library.get(patch.style);
    const mesh=new THREE.InstancedMesh(near,materials,patch.plants.length);
    mesh.name='Vegetation · '+patch.id;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    const center=new THREE.Vector3(patch.center[0],patch.plants[0].y+.65,patch.center[1]);
    let radius=2;
    for(const plant of patch.plants)radius=Math.max(radius,Math.hypot(center.x-plant.x,center.y-plant.y,center.z-plant.z)+2);
    mesh.boundingSphere=new THREE.Sphere(center,radius);
    root.add(mesh);
    const profile=profiles[patch.style];
    return {...patch,mesh,near,far,lower:new THREE.Color(profile.dry),upper:new THREE.Color(profile.wet),
      lastWet:-1,lastHealth:-1};
  });
  scene.add(root);
  const transform=new THREE.Object3D(),color=new THREE.Color();
  const tiltAxis=new THREE.Vector3(),vertical=new THREE.Vector3(0,1,0),yaw=new THREE.Quaternion();
  let disposed=false,lastTick=-1,read=[];
  return {
    root,
    update({tick,dt,weather,camera,force=false}){
      if(disposed||(!force&&lastTick>=0&&tick>=lastTick&&tick-lastTick<3))return;
      lastTick=tick;
      read=stands.map(s=>{
        const state=vegetationInputs(weather,readPlanter(s.id),tick,dt,s.maturity);
        const {wet,maturity,health,windX,windZ,strength}=state;
        const d=camera?Math.hypot(camera.position.x-s.center[0],camera.position.y-s.plants[0].y,camera.position.z-s.center[1]):0;
        // As distance changes, an extra 2 m band prevents jitter at the edge.
        const far=d>(s.mesh.geometry===s.far?16:18);
        const mesh=s.mesh;
        mesh.geometry=far?s.far:s.near;
        mesh.count=far?Math.ceil(s.plants.length*.45):s.plants.length;
        const refreshColor=Math.abs(wet-s.lastWet)>.003||Math.abs(health-s.lastHealth)>.003;
        if(refreshColor){s.lastWet=wet;s.lastHealth=health;}
        const seconds=tick*dt;
        tiltAxis.set(windZ,0,-windX);
        for(let i=0;i<mesh.count;i++){
          const p=s.plants[i];
          const wave=strength*(.22+.16*Math.sin(seconds*5+p.phase+p.x*.55+p.z*.25));
          transform.position.set(p.x,p.y,p.z);
          transform.quaternion.setFromAxisAngle(tiltAxis,wave).multiply(yaw.setFromAxisAngle(vertical,p.yaw));
          transform.scale.set(p.size*(.6+.4*maturity),p.size*(.36+.64*maturity),p.size*(.6+.4*maturity));
          transform.updateMatrix();
          mesh.setMatrixAt(i,transform.matrix);
        }
        // Prepare all slots on color changes, including currently thinned
        // instances (the next camera movement need not allocate anything).
        if(refreshColor){
          for(let i=0;i<s.plants.length;i++)
            mesh.setColorAt(i,color.copy(s.lower).lerp(s.upper,wet).multiplyScalar(s.plants[i].shade*(.65+.35*health)));
          mesh.instanceColor.needsUpdate=true;
        }
        mesh.instanceMatrix.needsUpdate=true;
        return {id:s.id,visibleInstances:mesh.count,detail:far?'far':'near',
          triangles:mesh.count*mesh.geometry.index.count/3,...state};
      });
    },
    read:()=>read.map(state=>({...state})),
    dispose(){
      if(disposed)return;
      disposed=true;root.removeFromParent();
      for(const {mesh} of stands)mesh.dispose();
      for(const pair of library.values())for(const g of pair)g.dispose();
      materials.dispose();root.clear();read=[];
    }
  };
}
