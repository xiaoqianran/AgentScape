// Positional candidates come from pairs of aligned, solid static boxes, never
// from short Recast triangle edges. Keep this pass bounded and opt-in.
const EPS=.002;
const APPROACH=2;
const BAY=.3;
const MARGIN=.45;
const MAX_BOXES=32;
const MAX_CANDIDATES=16;
const axes=[0,1,2];
const near=(a,b)=>Math.abs(a-b)<=EPS;
const vec=(x,y,z)=>[x,y,z];
const overlaps=(a,b,margin=0)=>a.min.every((v,i)=>v<=b.max[i]+(i===1?0:margin)&&a.max[i]>=b.min[i]-(i===1?0:margin));

function boxBounds(spec){
  if(!spec)return null;
  const {shape,halfExtents,translation=[0,0,0],rotation}=spec;
  const origin=Array.from(translation??[]);
  if(origin.length!==3||!origin.every(Number.isFinite)||rotation&&
      (rotation.length!==4||!Array.from(rotation).slice(0,3).every(v=>near(v,0))||!near(Math.abs(rotation[3]),1)))return null;
  if(shape==='box'){
    if(halfExtents?.length!==3||!Array.from(halfExtents).every(h=>Number.isFinite(h)&&h>EPS))return null;
    return {min:origin.map((v,i)=>v-halfExtents[i]),max:origin.map((v,i)=>v+halfExtents[i])};
  }
  // Native BoxGeometry arrives as a world-space trimesh. Verify six filled
  // rectangular faces rather than treating an arbitrary mesh AABB as solid.
  if(shape!=='trimesh'||!spec.vertices?.length||spec.vertices.length%3||spec.vertices.length>72||spec.indices?.length!==36)return null;
  const vertices=Array.from(spec.vertices),indices=Array.from(spec.indices);
  if(!vertices.every(Number.isFinite)||!indices.every(i=>Number.isInteger(i)&&i>=0&&i<vertices.length/3))return null;
  const min=axes.map(i=>Math.min(...vertices.filter((_,j)=>j%3===i)));
  const max=axes.map(i=>Math.max(...vertices.filter((_,j)=>j%3===i)));
  if(axes.some(i=>max[i]-min[i]<=EPS))return null;
  const points=[];
  for(let i=0;i<vertices.length;i+=3){
    const p=vertices.slice(i,i+3).map((v,j)=>near(v,min[j])?0:near(v,max[j])?1:-1);
    if(p.includes(-1))return null;
    points.push(p);
  }
  const faces=new Map();
  for(let i=0;i<indices.length;i+=3){
    const triangle=indices.slice(i,i+3).map(n=>points[n]);
    if(triangle.some(p=>!p)||new Set(triangle.map(p=>p.join())).size!==3)return null;
    const axis=axes.find(j=>triangle.every(p=>p[j]===triangle[0][j]));
    if(axis===undefined)return null;
    const key=2*axis+triangle[0][axis],face=faces.get(key)??[];
    faces.set(key,[...face,triangle.map(p=>p.join())]);
  }
  if(faces.size!==6)return null;
  for(const face of faces.values()){
    if(face.length!==2||new Set(face.flat()).size!==4)return null;
    const [a,b]=face[0].filter(corner=>face[1].includes(corner));
    if(a.split(',').filter((bit,i)=>bit!==b.split(',')[i]).length!==2)return null;
  }
  return {min:min.map((v,i)=>v+origin[i]),max:max.map((v,i)=>v+origin[i])};
}

function findCandidates(colliders,capsule){
  if(colliders.length>64)return [];
  const boxes=colliders.map(boxBounds).filter(b=>b&&b.max[1]-b.min[1]>=capsule.radius+capsule.halfHeight);
  if(boxes.length>MAX_BOXES)return [];
  const found=[];
  for(let i=0;i<boxes.length;i++)for(let j=i+1;j<boxes.length;j++)for(const side of [0,2]){
    const along=2-side;
    const [left,right]=[boxes[i],boxes[j]].sort((a,b)=>a.min[side]-b.min[side]);
    const lo=left.max[side],hi=right.min[side],width=hi-lo;
    const start=Math.max(left.min[along],right.min[along]),end=Math.min(left.max[along],right.max[along]);
    if(width<2*capsule.radius+.16||width>4*capsule.radius-.04||end-start<1||end-start>20||
       Math.abs(left.min[along]-right.min[along])>.15||Math.abs(left.max[along]-right.max[along])>.15||
       Math.abs(left.min[1]-right.min[1])>.15||
       Math.min(left.max[1],right.max[1])-Math.max(left.min[1],right.min[1])<capsule.halfHeight+capsule.radius)continue;
    found.push({side,along,lo,hi,width,start,end,base:Math.max(left.min[1],right.min[1])});
    if(found.length>MAX_CANDIDATES)return [];
  }
  return found.sort((a,b)=>a.base-b.base||a.side-b.side||a.lo-b.lo||a.start-b.start);
}

export async function discoverTrafficPassages(colliders,{physics,navigation,agent}){
  const capsule=agent?.physics?.colliders?.[0];
  if(agent?.physics?.colliders?.length!==1||capsule?.shape!=='capsule'||
      !physics.backend.hasCapability('scene-query')||!physics.backend.hasCapability('collision'))return [];
  const candidates=findCandidates(colliders,capsule);
  if(!candidates.length)return [];
  const current=await navigation.ensureCurrent();
  if(!current.success)return [];
  const radius=capsule.radius+.04,height=capsule.translation[1]+capsule.halfHeight+capsule.radius+.03;
  const root=side=>side===0?(u,y,v)=>vec(u,y,v):(u,y,v)=>vec(v,y,u);
  const ground=(p,y)=>physics.raycast([p[0],y+.24,p[2]],[p[0],y-.28,p[2]]);
  const supported=(p,y)=>{
    const hit=ground(p,y);
    return hit?.provenance?.kind==='environment'&&Math.abs(hit.point[1]-y)<.06;
  };
  const boxClear=(pos,size)=>physics.checkManifestPose({physics:{colliders:[{
    shape:'box',halfExtents:size.map(n=>n/2),translation:[0,(height+.035)/2,0]
  }]}},pos).clear===true;
  const findPath=(a,b)=>navigation.queryReadyPath(a,b,{maxSnapDistance:.23,endTolerance:.18,scope:'static',build:current.build});
  const direct=(a,b,side,center)=>{
    const r=findPath(a,b);
    return r.reachable&&r.cost<=Math.hypot(...a.map((n,i)=>n-b[i]))+.35&&
      r.path.every(p=>Math.abs(p[1]-a[1])<.2&&Math.abs(p[side]-center)<.23);
  };
  const accepted=[];
  for(const c of candidates){
    const {side,along,lo,hi,start,end}=c,center=(lo+hi)/2,p=root(side);
    const middle=(start+end)/2;
    const floor=ground(p(center,c.base,middle),c.base);
    if(floor?.provenance?.kind!=='environment')continue;
    const y=floor.point[1];
    const h=y+capsule.radius+capsule.halfHeight-.06;
    // Check actual wall surfaces at both mouths and in the middle; geometry
    // descriptors alone never prove that the lane physically narrows here.
    if(![start+.12,middle,end-.12].every(v=>[lo,hi].every(edge=>{
      const hit=physics.raycast(p(center,h,v),p(edge+Math.sign(edge-center)*.07,h,v));
      return hit?.provenance?.kind==='environment'&&Math.abs(hit.point[side]-edge)<.045;
    })))continue;
    const from=start-APPROACH,to=end+APPROACH;
    const a=p(center,y,from),b=p(center,y,to);
    // Physical occupancy of a continuous, conservative capsule envelope
    // from far-side approach to far-side approach, not discrete pose sampling.
    if(!boxClear(p(center,y,middle),p(2*radius,height-.035,to-from+2*radius)))continue;
    let flat=true;
    for(let i=0,segments=Math.ceil((to-from)/.35);i<=segments;i++){
      const v=from+(to-from)*i/segments;
      if(![-radius,0,radius].every(offset=>supported(p(center+offset,y,v),y))){flat=false;break;}
    }
    if(!flat||!direct(a,b,side,center)||!direct(b,a,side,center))continue;
    const min=p(lo,y-.23,start),max=p(hi,y+.23,end);
    const waitingAreas=[];
    for(const v of [from,to]){
      const entry=p(center,y,v);
      const bays=[];
      for(const direction of [-1,1]){
        const u=center+direction*(c.width/2+1.9);
        const lateral=Math.abs(u-center),baySpan=radius+BAY;
        // Validate the bay and its entire lateral connection to the entry.
        if(!boxClear(p((u+center)/2,y,v),p(lateral+2*baySpan,height-.035,2*baySpan)))continue;
        if(![-BAY-radius,0,BAY+radius].every(dx=>[-BAY-radius,0,BAY+radius].every(dz=>supported(p(u+dx,y,v+dz),y))))continue;
        // All usable root positions in the bay are on the same floor and can
        // reach the off-gate approach without an island or a circuitous route.
        const corners=[[0,0],[-BAY,-BAY],[-BAY,BAY],[BAY,-BAY],[BAY,BAY]];
        const reachable=(s,t)=>{const r=findPath(s,t);return r.reachable&&r.cost<=Math.abs(u-center)+.6&&r.path.every(n=>Math.abs(n[1]-y)<.2);};
        if(!corners.every(([dx,dz])=>{
          const point=p(u+dx,y,v+dz);return reachable(point,entry)&&reachable(entry,point);
        }))continue;
        bays.push({min:p(u-BAY,y-.23,v-BAY),max:p(u+BAY,y+.23,v+BAY)});
      }
      if(!bays.length)break;
      waitingAreas.push(...bays);
    }
    if(!waitingAreas.some(bay=>bay.min[along]>end)||!waitingAreas.some(bay=>bay.max[along]<start))continue;
    const definition={id:'auto-passage-'+(accepted.length+1),min,max,margin:MARGIN,waitingAreas};
    if(accepted.some(g=>overlaps(g,definition,2*MARGIN)||waitingAreas.some(b=>overlaps(b,g,MARGIN))||
      g.waitingAreas.some(b=>overlaps(b,definition,MARGIN))))continue;
    accepted.push(definition);
  }
  return accepted;
}
