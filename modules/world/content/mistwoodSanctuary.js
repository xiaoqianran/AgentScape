import * as THREE from 'three';
import {createWeatherAtmosphere} from './WeatherAtmosphere.js';
import {createTerrainLattice} from './alienFrontier.js';
import {VisualChunkResidency} from '../../rendering/VisualChunkResidency.js';
import {disposeObject3D} from '../../rendering/disposeObject3D.js';

const integer=(name,v,min,max)=>{if(!Number.isSafeInteger(v)||v<min||v>max)throw new RangeError(name+' out of range');};
function random(seed,x,z,channel){
  let n=(seed^Math.imul(x+1,0x9e3779b1)^Math.imul(z+1,0x85ebca6b)^Math.imul(channel+1,0xc2b2ae35))>>>0;
  n=Math.imul(n^(n>>>16),0x7feb352d);n=Math.imul(n^(n>>>15),0x846ca68b);
  return ((n^(n>>>16))>>>0)/4294967296;
}
function trailDistance(x,z,span){
  return Math.min(Math.abs(x-2.4*Math.sin(z*.075)),Math.abs(z-1.8*Math.sin(x*.07)),Math.hypot(x,z)-7,Math.hypot(x,z+span*.31)-6);
}
const decoration=node=>{node.userData.navigationIgnore=true;node.userData.decorative=true;return node;};
const payloadPerPlant=2*(64+12)*2; // two LOD instance matrices/colors, CPU + nominal GPU

export function createForestLayout({seed=2718,chunks=12,chunkSize=12,segments=8,treeGrid=3,undergrowth=720}={}){
  integer('treeGrid',treeGrid,1,3);integer('undergrowth',undergrowth,0,1024);
  const terrain=createTerrainLattice({seed,chunks,chunkSize,segments}),{span}=terrain;
  const trees=[],cells=[];
  const r=(cx,cz,k)=>random(seed,cx,cz,k);
  function plants(cell){
    const {cx,cz,x,z}=cell,placements=[];
    for(let i=0;i<undergrowth;i++){
      const px=x+(r(cx,cz,100+i*5)-.5)*chunkSize,pz=z+(r(cx,cz,101+i*5)-.5)*chunkSize;
      if(trailDistance(px,pz,span)<1.25)continue;
      const patch=.5+.5*Math.sin(px*.22)*Math.cos(pz*.18);
      const kind=r(cx,cz,102+i*5)<.055?'flower':r(cx,cz,103+i*5)<.11+.17*patch?'fern':'grass';
      placements.push({x:px,z:pz,y:terrain.heightAt(px,pz),kind,size:.55+.8*r(cx,cz,104+i*5),angle:r(cx,cz,20000+i)*Math.PI*2});
    }
    return placements;
  }
  for(let cz=0;cz<chunks;cz++)for(let cx=0;cx<chunks;cx++){
    const x=(cx+.5)*chunkSize-span/2,z=(cz+.5)*chunkSize-span/2,cell={id:cx+':'+cz,cx,cz,x,z,bytes:Math.max(1,undergrowth*payloadPerPlant)};
    cells.push(cell);
    for(let j=0;j<treeGrid;j++)for(let i=0;i<treeGrid;i++){
      const slot=j*treeGrid+i,k=slot*7;
      // Jitter within disjoint subcells prevents overlapping trunk proxies.
      const px=x+((i+.5+(r(cx,cz,k)-.5)*.45)/treeGrid-.5)*chunkSize;
      const pz=z+((j+.5+(r(cx,cz,k+1)-.5)*.45)/treeGrid-.5)*chunkSize;
      if(trailDistance(px,pz,span)<2.4||Math.abs(px)>span/2-1||Math.abs(pz)>span/2-1)continue;
      const pine=r(cx,cz,k+2)<.63,height=(pine?7:5.5)+r(cx,cz,k+3)*(pine?5:4);
      const radius=Math.min(chunkSize/treeGrid*.13,.18+.22*r(cx,cz,k+4));
      trees.push({id:cell.id+':'+slot,x:px,z:pz,y:terrain.heightAt(px,pz),height,radius,pine,angle:r(cx,cz,k+5)*Math.PI*2,tone:r(cx,cz,k+6)});
    }
  }
  return {terrain,trees,cells,plants,span,seed,undergrowth};
}

// A few opaque geometric blades/fronds rather than thousands of alpha-tested
// cards. All placements, species and colours are independent of residency.
function plantGeometry(kind,detail){
  const positions=[],colors=[];
  const base=new THREE.Color(kind==='flower'?0xb680c1:0x345f35),tip=new THREE.Color(kind==='flower'?0xf4d9a2:0x91b867);
  const triangle=(a,b,c)=>{positions.push(...a,...b,...c);base.toArray(colors,colors.length);base.toArray(colors,colors.length);tip.toArray(colors,colors.length);};
  const blade=(angle,length,width,lean=0)=>{
    const x=Math.cos(angle),z=Math.sin(angle),dx=Math.cos(angle+Math.PI/2),dz=Math.sin(angle+Math.PI/2);
    triangle([-dx*width,0,-dz*width],[dx*width,0,dz*width],[x*lean,length,z*lean]);
  };
  if(kind==='fern'&&detail){
    for(let a=0;a<4;a++){
      const angle=a*Math.PI/2+.4,dx=Math.cos(angle),dz=Math.sin(angle),sx=-dz,sz=dx;
      for(let j=1;j<=4;j++){
        const t=j/5,reach=t*.55,y=.18+.42*Math.sin(t*2.2),w=.13*(1-t)+.025;
        for(const side of [-1,1])triangle([dx*reach,y,dz*reach],[dx*(reach+.08),y+.025,dz*(reach+.08)],[dx*(reach+.035)+side*sx*w,y+.05,dz*(reach+.035)+side*sz*w]);
      }
      blade(angle,.45,.035,.46);
    }
  }else if(kind==='flower'&&detail){
    blade(0,.43,.015,.02);blade(Math.PI/2,.43,.015,.02);
    for(let i=0;i<5;i++){
      const a=i*Math.PI*2/5,b=a+.7;
      triangle([0,.43,0],[Math.cos(a)*.13,.47,Math.sin(a)*.13],[Math.cos(b)*.13,.47,Math.sin(b)*.13]);
    }
  }else{
    const count=detail?3:1;
    for(let i=0;i<count;i++)blade(i*Math.PI*2/count,.28+i*.07,.055,.12);
  }
  const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  g.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));g.computeVertexNormals();g.computeBoundingSphere();return g;
}

export function createMistwoodSanctuary({seed=2718,chunks=12,chunkSize=12,segments=8,treeGrid=3,undergrowth=720,streaming=true,partitionOptions={},volumetricLighting=false}={}){
  const layout=createForestLayout({seed,chunks,chunkSize,segments,treeGrid,undergrowth});
  const {terrain,trees,cells,span}=layout,root=new THREE.Group();root.name='MistwoodSanctuary';root.userData.environment='mistwood-sanctuary';
  const groundMaterial=new THREE.MeshStandardMaterial({vertexColors:true,roughness:1});
  const moss=new THREE.Color(0x516841),earth=new THREE.Color(0x93816b),shadow=new THREE.Color(0x354e38),color=new THREE.Color();
  let floor;
  for(const cell of cells){
    const geometry=terrain.chunkGeometry(cell.cx,cell.cz),pos=geometry.attributes.position,colors=geometry.attributes.color;
    for(let i=0;i<pos.count;i++){
      const x=pos.getX(i),z=pos.getZ(i),blend=THREE.MathUtils.clamp(.45+.32*Math.sin(x*.13)*Math.cos(z*.18),0,1);
      color.copy(shadow).lerp(moss,blend);
      const trail=1-THREE.MathUtils.smoothstep(trailDistance(x,z,span),.7,2.1);
      color.lerp(earth,trail*.92);colors.setXYZ(i,color.r,color.g,color.b);
    }
    const mesh=decoration(new THREE.Mesh(geometry,groundMaterial));mesh.name='ForestTerrain_'+cell.id;mesh.receiveShadow=true;root.add(mesh);floor??=mesh;
  }

  // Persistent trunks and crowns: a collision never depends on a camera's
  // decorative residency. The physics/nav cylinder stays at the visible trunk.
  const treeRoot=new THREE.Group();treeRoot.name='ForestTrees';treeRoot.userData.navigationIgnore=true;root.add(treeRoot);
  const wood=new THREE.MeshStandardMaterial({color:0xffffff,roughness:.94});
  const leaves=new THREE.MeshStandardMaterial({color:0xffffff,roughness:.96});
  const trunkGeo=new THREE.CylinderGeometry(.66,1,1,8),pineGeo=new THREE.ConeGeometry(1,1,9),crownGeo=new THREE.IcosahedronGeometry(1,1);
  const trunks=[],pines=[],crowns=[],colliders=[terrain.collider];
  for(const tree of trees){
    const {x,y,z,height,radius,pine,angle,tone}=tree,stem=height*(pine?.78:.68);
    trunks.push({x,y:y+stem/2,z,sx:radius,sy:stem,sz:radius,angle,tone});
    colliders.push({shape:'cylinder',radius,halfHeight:stem/2,translation:[x,y+stem/2,z]});
    if(pine){
      for(let tier=0;tier<3;tier++){
        const h=height*(.45-tier*.065),width=height*(.19-tier*.033);
        pines.push({x,y:y+height*(.44+tier*.19),z,sx:width,sy:h,sz:width,angle:angle+tier*.6,tone:(tone+tier*.16)%1});
      }
    }else{
      for(let lobe=0;lobe<5;lobe++){
        const a=angle+lobe*Math.PI*.4,spread=lobe===0?0:height*.15,s=height*(lobe===0?.28:.21);
        crowns.push({x:x+Math.cos(a)*spread,y:y+height*(lobe===0?.9:.78),z:z+Math.sin(a)*spread,sx:s,sy:s*.82,sz:s,angle:a,tone:(tone+lobe*.11)%1});
      }
    }
  }
  const transform=new THREE.Object3D();
  function batch(name,geometry,material,placements,low,high,parent){
    if(!placements.length)return null;
    const mesh=decoration(new THREE.InstancedMesh(geometry,material,placements.length));mesh.name=name;
    const dark=new THREE.Color(low),light=new THREE.Color(high);
    placements.forEach((p,i)=>{
      transform.position.set(p.x,p.y,p.z);transform.rotation.set(0,p.angle,0);transform.scale.set(p.sx,p.sy,p.sz);transform.updateMatrix();
      mesh.setMatrixAt(i,transform.matrix);color.copy(dark).lerp(light,p.tone);mesh.setColorAt(i,color);
    });
    mesh.instanceMatrix.needsUpdate=true;mesh.instanceColor.needsUpdate=true;mesh.computeBoundingSphere();parent.add(mesh);
    return mesh;
  }
  const gpuDrivenBatches=[
    batch('PersistentTreeTrunks',trunkGeo,wood,trunks,0x463a31,0x9b7958,treeRoot),
    batch('ConiferCanopies',pineGeo,leaves,pines,0x2c553d,0x74975a,treeRoot),
    batch('BroadleafCanopies',crownGeo,leaves,crowns,0x386648,0x9ca864,treeRoot)
  ].filter(Boolean);
  // Empty batches still have a caller-owned geometry/material.
  const persistentGeometries=[trunkGeo,pineGeo,crownGeo],persistentMaterials=[wood,leaves];

  const plantsRoot=decoration(new THREE.Group());plantsRoot.name='ForestUndergrowth';plantsRoot.userData.visualDecorationRoot=true;root.add(plantsRoot);
  let shared=null;
  function loadPlantCell(cell,{signal}){
    signal.throwIfAborted();
    const placements=layout.plants(cell),lod=decoration(new THREE.LOD()),batches=[];
    lod.name='Vegetation_'+cell.id;lod.position.set(cell.x,0,cell.z);
    try{
      if(placements.length){
        shared??={material:new THREE.MeshStandardMaterial({vertexColors:true,side:THREE.DoubleSide,roughness:1}),
          detail:Object.fromEntries(['grass','fern','flower'].map(kind=>[kind,plantGeometry(kind,true)])),
          coarse:plantGeometry('grass',false)};
        const near=decoration(new THREE.Group()),far=decoration(new THREE.Group());
        const local=placements.map(p=>({x:p.x-cell.x,z:p.z-cell.z,y:p.y,angle:p.angle,sx:p.size,sy:p.size,sz:p.size,
          tone:random(seed,Math.round(p.x*100),Math.round(p.z*100),90000),kind:p.kind}));
        for(const kind of ['grass','fern','flower']){
          const mesh=batch(kind,shared.detail[kind],shared.material,local.filter(p=>p.kind===kind),0xa4bb88,0xffffff,near);
          if(mesh)batches.push(mesh);
        }
        const coarse=batch('CoarseUndergrowth',shared.coarse,shared.material,local,0x9ab27b,0xffffff,far);
        if(coarse)batches.push(coarse);
        lod.addLevel(near,0);lod.addLevel(far,26,.12);lod.addLevel(new THREE.Group(),68,.1);
      }else lod.addLevel(new THREE.Group(),0);
      let released=false;
      return {object:lod,bytes:Math.max(1,placements.length*payloadPerPlant),dispose(){if(released)return;released=true;for(const mesh of batches)mesh.dispose();lod.clear();}};
    }catch(error){for(const mesh of batches)mesh.dispose();lod.clear();throw error;}
  }
  const descriptors=undergrowth?cells:[];
  const partition=new VisualChunkResidency({radius:48,retention:10,maxChunks:24,maxBytes:8*1024*1024,maxStarts:2,
    ...(streaming?{}:{radius:span*2,retention:0,maxChunks:cells.length,maxBytes:Math.max(1,cells.length*undergrowth*payloadPerPlant),maxStarts:cells.length}),
    ...partitionOptions,parent:plantsRoot,chunks:descriptors,load:loadPlantCell});
  const cameraPosition=new THREE.Vector3();
  function updateVisualResidency(camera,{complete=false}={}){
    camera.getWorldPosition(cameraPosition);
    let status=partition.update(cameraPosition.x,cameraPosition.z);
    if(complete){
      for(let i=0;i<descriptors.length&&!status.ready&&!status.pending&&!status.failed.length;i++){
        const old=status.loaded;status=partition.update(cameraPosition.x,cameraPosition.z);if(old===status.loaded)break;
      }
      if(!status.ready)throw new Error('VISUAL_RESIDENCY_NOT_READY');
    }
    return status;
  }
  if(!streaming)partition.update(0,0);

  // The old landmark and central clearing now form an explicit portal pair.
  const monument=new THREE.Group();monument.name='AncientStoneRing';
  const portalZ=-span*.31,portalY=terrain.heightAt(0,portalZ);
  monument.position.set(0,portalY,portalZ);
  const stone=new THREE.MeshStandardMaterial({color:0x627573,roughness:.88});
  const ring=new THREE.Mesh(new THREE.TorusGeometry(3.8,.48,7,48,Math.PI*1.5),stone);ring.position.y=4.35;
  ring.rotation.z=-Math.PI/4;monument.add(ring);
  for(const x of [-2.69,2.69]){
    const y=terrain.heightAt(x,portalZ),foot=new THREE.Mesh(new THREE.BoxGeometry(1.45,1.6,1.5),stone);
    foot.position.set(x,y-portalY+.8,0);monument.add(foot);
    colliders.push({shape:'box',halfExtents:[.725,.8,.75],translation:[x,y+.8,portalZ]});
  }
  // Ring itself is elevated decorative geometry; supports have native proxies.
  monument.userData.navigationIgnore=true;root.add(monument);
  const homeY=terrain.heightAt(0,0);
  const portalMaterial=new THREE.MeshStandardMaterial({color:0x4ecfb2,emissive:0x2ca88e,emissiveIntensity:1.8,roughness:.36});
  const portalGeometry=new THREE.TorusGeometry(1.27,.075,8,48);
  const gate=(name,y,z)=>{
    const marker=decoration(new THREE.Mesh(portalGeometry,portalMaterial));
    marker.name=name;marker.position.set(0,y+1.36,z);root.add(marker);return marker;
  };
  gate('MistwoodNorthPortal',portalY,portalZ);gate('MistwoodClearingPortal',homeY,0);
  const portals=[{id:'mistwood:north-to-clearing',label:'古林石环 → 中央林间空地',entry:[0,portalY,portalZ],exit:[0,homeY,0],entryRadius:1.2},
    {id:'mistwood:clearing-to-north',label:'中央林间空地 → 古林石环',entry:[0,homeY,0],exit:[0,portalY,portalZ],entryRadius:1.2}];
  const hemi=new THREE.HemisphereLight(0xc9dfd1,0x394432,1.8),sun=new THREE.DirectionalLight(0xffe7bb,3.1),fill=new THREE.DirectionalLight(0x91c6d2,.8);
  sun.position.set(-36,35,-22);fill.position.set(20,17,30);root.add(hemi,sun,fill);
  const lightShafts=volumetricLighting?{light:sun,density:.9,maxDensity:.32,tint:0xffe7bb}:null;
  if(lightShafts){
    sun.castShadow=true;sun.shadow.mapSize.set(2048,2048);
    const extent=Math.min(38,span*.5);
    Object.assign(sun.shadow.camera,{left:-extent,right:extent,bottom:-extent,top:extent,near:.5,far:140});
    sun.shadow.camera.updateProjectionMatrix();sun.shadow.bias=-.00015;sun.shadow.normalBias=.05;
    // Opt-in native shadow casters; GPU static-instance camera culling must
    // not discard off-camera trees that cast visible shadows.
    for(const mesh of gpuDrivenBatches){mesh.castShadow=true;mesh.receiveShadow=true;}
    monument.traverse(node=>{if(node.isMesh){node.castShadow=true;node.receiveShadow=true;}});
  }
  const atmosphere=createWeatherAtmosphere({span,color:0xc1d3c8,nightColor:0x18263b,clearDensity:1.55,cloudLayer:{baseHeight:15,topHeight:31,noiseScale:.06,tint:0xd6e6e2,maxDistance:200},weatherColors:{rain:0x9badae,snow:0xd7e3e5,fog:0xb9d0c8,storm:0x647688,dust:0xb4a181}});
  function applyTimelineEnvironment(state,tick=0){
    atmosphere.apply(state,tick);
    const daylight=Number.isFinite(state.daylight)?state.daylight:1,weather=state.weather;
    const dim=weather==='storm'?.45:weather==='fog'?.72:1;
    if(lightShafts)lightShafts.density=weather==='fog'?1.35:weather==='storm'?.9:.7;
    hemi.intensity=.25+1.55*daylight*dim;sun.intensity=3.1*daylight*dim;fill.intensity=.2+.6*daylight;
    if(state.sunAzimuth!=null||state.sunElevation!=null){
      const a=THREE.MathUtils.degToRad(state.sunAzimuth??240),e=THREE.MathUtils.degToRad(state.sunElevation??40);
      sun.position.set(Math.sin(a)*Math.cos(e)*48,Math.sin(e)*48,Math.cos(a)*Math.cos(e)*48);
    }else sun.position.set(-36,35,-22);
  }
  let disposed=false;
  return {id:'mistwood-sanctuary',root,floor,terrain,trees:layout.trees,colliders,navigationColliders:colliders,portals,
    layout:{bounds:{min:[-span/2+1,-span/2+1],max:[span/2-1,span/2-1]},groundY:0,margin:1},
    camera:{position:[11,7,15],target:[0,3,-span*.22],far:span*2.5},
    rendering:{background:0xc9d9d1,exposure:1.04,fog:atmosphere.fog,volumetricClouds:atmosphere.clouds,...(lightShafts?{lightShafts}:{})},
    visualPartition:partition,updateVisualResidency,applyTimelineEnvironment,gpuDrivenBatches,
    ecosystem:{seed,span,cells:cells.length,treeCount:trees.length,persistentInstances:trunks.length+pines.length+crowns.length,plantCandidates:cells.length*undergrowth,portal:[0,portalY,portalZ]},
    get lods(){return plantsRoot.children;},
    step(_dt,{tick}={}){atmosphere.advance(tick);},
    dispose(){
      if(disposed)return;disposed=true;partition.dispose();
      if(lightShafts)sun.shadow.dispose();
      if(shared){Object.values(shared.detail).forEach(g=>g.dispose());shared.coarse.dispose();shared.material.dispose();shared=null;}
      // disposeObject3D owns attached geometry/materials, plus explicit release
      // for never-attached (zero species) persistent resources.
      const used=new Set(),materials=new Set();
      treeRoot.traverse(node=>{if(node.isInstancedMesh)node.dispose();if(node.geometry)used.add(node.geometry);if(node.material)materials.add(node.material);});
      persistentGeometries.filter(g=>!used.has(g)).forEach(g=>g.dispose());
      persistentMaterials.filter(m=>!materials.has(m)).forEach(m=>m.dispose());
      disposeObject3D(root);root.removeFromParent();root.clear();
    }};
}
