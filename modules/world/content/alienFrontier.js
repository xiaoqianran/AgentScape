import * as THREE from 'three';
import {createWeatherAtmosphere} from './WeatherAtmosphere.js';
import {VisualChunkResidency} from '../../rendering/VisualChunkResidency.js';
import {disposeObject3D} from '../../rendering/disposeObject3D.js';

// Stable global lattice. Adjacent visual chunks and the physics/navigation
// proxy use the very same Float32 samples; camera LOD never changes the solver.
const integer = (name, value, min, max) => {
  if (!Number.isInteger(value) || value < min || value > max) throw new RangeError(name + ' out of range');
  return value;
};
function hash(seed, x, z, channel = 0) {
  let n = (seed ^ Math.imul(x, 0x9e3779b1) ^ Math.imul(z, 0x85ebca6b) ^ Math.imul(channel + 1, 0xc2b2ae35)) >>> 0;
  n = Math.imul(n ^ (n >>> 16), 0x7feb352d);
  n = Math.imul(n ^ (n >>> 15), 0x846ca68b);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

export function createTerrainLattice({ seed = 73, chunks = 8, chunkSize = 12, segments = 8 } = {}) {
  integer('seed', seed, 0, 0xffffffff);
  integer('chunks', chunks, 2, 12);
  integer('chunkSize', chunkSize, 4, 16);
  integer('segments', segments, 2, 16);
  if (chunks % 2 || segments % 2) throw new RangeError('chunks and segments must be even');
  const steps = chunks * segments, stride = steps + 1, span = chunks * chunkSize, spacing = chunkSize / segments;
  const vertices = new Float32Array(stride * stride * 3);
  const normals = new Float32Array(vertices.length);
  const phase = [hash(seed,0,0,1),hash(seed,0,0,2),hash(seed,0,0,3)].map(x => x * Math.PI * 2);
  // Smooth, low-gradient surface with a flat central landing area.
  const height = (x,z) => {
    const blend = THREE.MathUtils.smoothstep(Math.hypot(x,z), 5, 16);
    return blend * (1.4 + .85*Math.sin(x*.105+phase[0]) * Math.cos(z*.09+phase[1]) + .6*Math.sin((x+z)*.065+phase[2]));
  };
  for (let z=0;z<=steps;z++) for (let x=0;x<=steps;x++) {
    const px=x*spacing-span/2, pz=z*spacing-span/2, i=(z*stride+x)*3;
    vertices[i]=px; vertices[i+1]=height(px,pz); vertices[i+2]=pz;
    const dx=(height(px+.1,pz)-height(px-.1,pz))/.2;
    const dz=(height(px,pz+.1)-height(px,pz-.1))/.2;
    const length=Math.hypot(dx,1,dz);
    normals[i]=-dx/length; normals[i+1]=1/length; normals[i+2]=-dz/length;
  }
  const gridIndices = n => {
    const result = new Uint32Array(n*n*6);
    let i=0;
    for(let z=0;z<n;z++) for(let x=0;x<n;x++){
      const a=z*(n+1)+x,b=a+1,c=a+n+1,d=c+1;
      result.set([a,c,b,b,c,d],i); i+=6;
    }
    return result;
  };
  // Piecewise-linear interpolation matches the collider triangle diagonal.
  function heightAt(x,z) {
    if (![x,z].every(Number.isFinite) || Math.abs(x)>span/2 || Math.abs(z)>span/2) throw new RangeError('point outside terrain');
    const gx=(x+span/2)/spacing,gz=(z+span/2)/spacing;
    const ix=Math.min(steps-1,Math.floor(gx)),iz=Math.min(steps-1,Math.floor(gz));
    const u=gx-ix,v=gz-iz, i=(iz*stride+ix)*3+1;
    const a=vertices[i],b=vertices[i+3],c=vertices[i+stride*3],d=vertices[i+stride*3+3];
    return u+v<=1 ? a+(b-a)*u+(c-a)*v : d+(c-d)*(1-u)+(b-d)*(1-v);
  }
  function chunkGeometry(cx,cz) {
    integer('chunk x',cx,0,chunks-1); integer('chunk z',cz,0,chunks-1);
    const pos=new Float32Array((segments+1)**2*3), normal=new Float32Array(pos.length),colors=new Float32Array(pos.length);
    const sand=new THREE.Color(0x9c6552), ash=new THREE.Color(0x393343), color=new THREE.Color();
    let i=0;
    for(let z=0;z<=segments;z++) for(let x=0;x<=segments;x++){
      const start=((cz*segments+z)*stride+cx*segments+x)*3;
      pos.set(vertices.subarray(start,start+3),i); normal.set(normals.subarray(start,start+3),i);
      color.copy(ash).lerp(sand,THREE.MathUtils.clamp(.25+pos[i+1]*.26,0,1)).toArray(colors,i); i+=3;
    }
    const geometry=new THREE.BufferGeometry();
    geometry.setAttribute('position',new THREE.BufferAttribute(pos,3));
    geometry.setAttribute('normal',new THREE.BufferAttribute(normal,3));
    geometry.setAttribute('color',new THREE.BufferAttribute(colors,3));
    geometry.setIndex(new THREE.BufferAttribute(gridIndices(segments),1));
    geometry.computeBoundingSphere();
    return geometry;
  }
  return {span,chunks,chunkSize,segments,heightAt,chunkGeometry,collider:{shape:'trimesh',vertices:Array.from(vertices),indices:Array.from(gridIndices(steps))}};
}

// Decorative instancing: each cell has a bounded detailed and coarse batch,
// then an empty far level. All transforms are seeded and identical across LODs.
// The clusters are intentionally non-physical (small surface pebbles/crystals).
export function createAlienFrontier({ seed = 73, chunks = 8, chunkSize = 12, segments = 8, scatter = 36, streaming = true, partitionOptions = {} } = {}) {
  integer('scatter',scatter,0,160);
  const terrain=createTerrainLattice({seed,chunks,chunkSize,segments});
  const {span}=terrain;
  const root=new THREE.Group(); root.name='AlienFrontier'; root.userData.environment='alien-frontier';
  const groundMaterial=new THREE.MeshStandardMaterial({vertexColors:true,roughness:1});
  // Terrain is the permanent, inexpensive fallback. Only its decorative
  // detail is streamed, so moving the camera cannot reveal terrain holes.
  const descriptors=[];
  let shared=null;
  let floor=null;
  for(let cz=0;cz<chunks;cz++) for(let cx=0;cx<chunks;cx++){
    const ground=new THREE.Mesh(terrain.chunkGeometry(cx,cz),groundMaterial);
    ground.name='Terrain_'+cx+'_'+cz;
    ground.receiveShadow=true;
    ground.userData.navigationIgnore=true;
    root.add(ground);
    floor ||= ground;
    if(scatter)descriptors.push({id:cx+':'+cz,cx,cz,
      x:(cx+.5)*chunkSize-span/2,z:(cz+.5)*chunkSize-span/2,
      // Two instance matrices, CPU copies plus nominal GPU upload payload.
      bytes:scatter*2*64*2});
  }
  const decorationRoot=new THREE.Group();
  decorationRoot.name='StreamedDecorations';
  decorationRoot.userData.navigationIgnore=true;
  decorationRoot.userData.decorative=true;
  // Streaming meshes own their own materials; exclude them from StyleSystem's
  // mesh transaction and retained original-material map.
  decorationRoot.userData.visualDecorationRoot=true;
  root.add(decorationRoot);

  function loadDecoration(chunk,{signal}){
    signal.throwIfAborted();
    const {cx,cz,x:centerX,z:centerZ}=chunk;
    const placements=[];
    for(let n=0;n<scatter;n++){
      const x=centerX+(hash(seed,cx,cz,4+n*4)-.5)*chunkSize;
      const z=centerZ+(hash(seed,cx,cz,5+n*4)-.5)*chunkSize;
      if(Math.hypot(x,z)<7)continue;
      placements.push({x,z,size:.045+hash(seed,cx,cz,6+n*4)*.15,angle:hash(seed,cx,cz,7+n*4)*Math.PI*2});
    }
    const lod=new THREE.LOD();
    lod.name='Scatter_'+cx+'_'+cz;
    lod.position.set(centerX,0,centerZ);
    lod.userData.navigationIgnore=true;lod.userData.decorative=true;
    const batches=[];
    try{
      if(placements.length){
        shared ||= {
          detail:new THREE.IcosahedronGeometry(1,1),
          coarse:new THREE.IcosahedronGeometry(1,0),
          material:new THREE.MeshStandardMaterial({color:0x886574,roughness:.86,metalness:.08})
        };
        const transform=new THREE.Object3D();
        for(const [geometry,distance] of [[shared.detail,0],[shared.coarse,24]]){
          const batch=new THREE.InstancedMesh(geometry,shared.material,placements.length);
          batches.push(batch);
          batch.name=distance?'ScatterCoarse':'ScatterDetail';
          batch.userData.navigationIgnore=true;batch.userData.decorative=true;
          placements.forEach(({x,z,size,angle},i)=>{
            transform.position.set(x-centerX,terrain.heightAt(x,z)+size*.35,z-centerZ);
            transform.rotation.set(.15,angle,.1);transform.scale.set(size,size*.8,size);
            transform.updateMatrix();batch.setMatrixAt(i,transform.matrix);
          });
          batch.instanceMatrix.needsUpdate=true;batch.computeBoundingSphere();
          lod.addLevel(batch,distance,.1);
        }
        lod.addLevel(new THREE.Group(),64,.1);
      }else lod.addLevel(new THREE.Group(),0);
      let released=false;
      return {object:lod,bytes:Math.max(1,placements.length*2*64*2),dispose(){
        if(released)return;released=true;
        for(const batch of batches)batch.dispose();
        lod.clear();
      }};
    }catch(error){
      for(const batch of batches)batch.dispose();
      lod.clear();
      throw error;
    }
  }

  const partition=new VisualChunkResidency({
    ...(streaming?{}:{radius:span*2,retention:0,maxChunks:chunks**2,maxBytes:Math.max(1,chunks**2*scatter*256),maxStarts:chunks**2}),
    ...partitionOptions,parent:decorationRoot,chunks:descriptors,load:loadDecoration
  });
  const cameraPosition=new THREE.Vector3();
  function updateVisualResidency(camera,{complete=false}={}){
    camera.getWorldPosition(cameraPosition);
    let status=partition.update(cameraPosition.x,cameraPosition.z);
    // Offline stills require all selected procedural tiles immediately.
    // The bounded loop never waits for arbitrary remote providers.
    if(complete){
      for(let i=0;i<descriptors.length&&!status.ready&&!status.pending&&!status.failed.length;i++){
        const previous=status.loaded;
        status=partition.update(cameraPosition.x,cameraPosition.z);
        if(status.loaded===previous)break;
      }
      if(!status.ready)throw new Error('VISUAL_RESIDENCY_NOT_READY');
    }
    return status;
  }
  // Explicit eager mode is retained only for controlled comparison fixtures.
  if(!streaming)partition.update(0,0);
  const hemi=new THREE.HemisphereLight(0x9bafd7,0x57404d,1.8);
  const sun=new THREE.DirectionalLight(0xffb58b,3.2); sun.position.set(-24,13,-16);
  const fill=new THREE.DirectionalLight(0x91aaff,1.0); fill.position.set(20,16,30);
  root.add(hemi,sun,fill);
  // Distant celestial set: presentation only, no semantic or collision proxy.
  const sky=new THREE.Group(); sky.name='DistantSky'; sky.userData.navigationIgnore=true; sky.userData.decorative=true;
  const planet=new THREE.Mesh(new THREE.SphereGeometry(12,40,24),new THREE.MeshStandardMaterial({color:0xb77e72,roughness:1,emissive:0x32223c,emissiveIntensity:.4}));
  planet.position.set(-38,33,-76); sky.add(planet);
  for(const [inner,outer,color,opacity] of [[15,18,0xd7b69b,.72],[19,23,0x9d819c,.42],[24,26,0xe3bd9d,.3]]){
    const ring=new THREE.Mesh(new THREE.RingGeometry(inner,outer,80),new THREE.MeshBasicMaterial({color,opacity,transparent:true,side:THREE.DoubleSide,depthWrite:false,fog:false}));
    ring.position.copy(planet.position); ring.rotation.set(-.96,.18,.35); sky.add(ring);
  }
  const stars=new Float32Array(360*3);
  for(let i=0;i<360;i++){
    const azimuth=hash(seed,i,0,2001)*Math.PI*2, y=.08+hash(seed,i,0,2002)*.92, radial=Math.sqrt(1-y*y);
    stars.set([126*radial*Math.cos(azimuth),126*y,126*radial*Math.sin(azimuth)],i*3);
  }
  const starGeometry=new THREE.BufferGeometry(); starGeometry.setAttribute('position',new THREE.BufferAttribute(stars,3));
  sky.add(new THREE.Points(starGeometry,new THREE.PointsMaterial({color:0xdce5ff,size:.27,sizeAttenuation:true,fog:false,transparent:true,opacity:.85,depthWrite:false})));
  sky.traverse(node=>{node.userData.navigationIgnore=true;node.userData.decorative=true;}); root.add(sky);
  const colliders=[terrain.collider];
  const particlesCount=768, positions=new Float32Array(particlesCount*3), seeds=new Float32Array(positions.length);
  for(let i=0;i<particlesCount;i++)for(let j=0;j<3;j++)seeds[i*3+j]=hash(seed,i,j,3000);
  const precipitationGeometry=new THREE.BufferGeometry();
  precipitationGeometry.setAttribute('position',new THREE.BufferAttribute(positions,3).setUsage(THREE.DynamicDrawUsage));
  const precipitation=new THREE.Points(precipitationGeometry,new THREE.PointsMaterial({color:0xa9cbec,size:.12,transparent:true,opacity:.65,depthWrite:false}));
  precipitation.name='WeatherParticles'; precipitation.visible=false; precipitation.frustumCulled=false;
  precipitation.userData.navigationIgnore=true; precipitation.userData.decorative=true; root.add(precipitation);
  let weatherState={weather:'clear',daylight:1};
  const wrap=(value,size)=>((value%size)+size)%size;
  function updateWeather(tick){
    if(!precipitation.visible)return;
    const t=tick/60,wind=weatherState.wind||[0,0,0];
    const fall=weatherState.weather==='snow'?.7:weatherState.weather==='dust'?.15:8;
    const count=precipitationGeometry.drawRange.count;
    for(let i=0;i<count;i++){
      const j=i*3;
      positions[j]=wrap(seeds[j]*span+wind[0]*t,span)-span/2;
      positions[j+2]=wrap(seeds[j+2]*span+wind[2]*t,span)-span/2;
      positions[j+1]=terrain.heightAt(positions[j],positions[j+2])+wrap(seeds[j+1]*18+(wind[1]-fall)*t,18);
    }
    precipitationGeometry.attributes.position.needsUpdate=true;
  }
  const atmosphere=createWeatherAtmosphere({span,color:0x363449,nightColor:0x111526,clearDensity:1.1,cloudLayer:{baseHeight:7,topHeight:21,noiseScale:.075,tint:0xaab8de,maxDistance:180},weatherColors:{rain:0x56637d,snow:0xb6bcd1,fog:0x77738b,storm:0x34374d,dust:0xb48266}});
  function applyTimelineEnvironment(state,tick=0){
    atmosphere.apply(state,tick);
    weatherState=structuredClone(state);
    const darkening=state.weather==='storm'?.38:state.weather==='fog'?.65:1;
    hemi.intensity=.35+1.45*state.daylight*darkening;
    sun.intensity=3.2*state.daylight*darkening;
    fill.intensity=.25+.75*state.daylight;
    if(state.sunAzimuth!=null||state.sunElevation!=null){
      const a=THREE.MathUtils.degToRad(state.sunAzimuth??238),e=THREE.MathUtils.degToRad(state.sunElevation??24);
      sun.position.set(Math.sin(a)*Math.cos(e)*32,Math.sin(e)*32,Math.cos(a)*Math.cos(e)*32);
    }else sun.position.set(-24,13,-16);
    const active=['rain','snow','storm','dust'].includes(state.weather);
    const density=state.precipitation??(active?.65:0);
    precipitationGeometry.setDrawRange(0,Math.round(particlesCount*density));
    precipitation.visible=active&&density>0;
    precipitation.material.color.set(state.weather==='dust'?0xc29a7a:state.weather==='snow'?0xe9f2ff:0xa9cbec);
    precipitation.material.size=state.weather==='snow'?.18:.12;
    updateWeather(tick);
  }
  let disposed=false;
  return {
    id:'alien-frontier',root,floor,colliders,navigationColliders:colliders,
    layout:{bounds:{min:[-span/2+1,-span/2+1],max:[span/2-1,span/2-1]},groundY:0,margin:1},
    camera:{position:[12,8,15],target:[0,.8,0],far:Math.max(150,span*2)},
    rendering:{background:0x171d33,exposure:1.08,fog:atmosphere.fog,volumetricClouds:atmosphere.clouds},
    terrain, visualPartition:partition, updateVisualResidency, applyTimelineEnvironment,
    get lods(){return decorationRoot.children;},
    step(_dt,{tick}={}){if(Number.isSafeInteger(tick)){updateWeather(tick);atmosphere.advance(tick);}},
    dispose(){
      if(disposed)return;disposed=true;
      partition.dispose();
      shared?.detail.dispose();shared?.coarse.dispose();shared?.material.dispose();shared=null;
      disposeObject3D(root);root.removeFromParent();root.clear();
    }
  };
}
