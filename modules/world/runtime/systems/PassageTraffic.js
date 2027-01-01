const vector=v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite);
const validBox=b=>b&&vector(b.min)&&vector(b.max)&&b.min.every((n,i)=>n<b.max[i]);
const contains=(p,b)=>vector(p)&&p.every((n,i)=>n>=b.min[i]&&n<=b.max[i]);
// Exact segment/AABB slab intersection, including the horizontal safety margin.
// Vertical coordinates remain bounded so stacked floors do not share a gate.
function crosses(a,b,box){
  let lo=0,hi=1;
  for(let i=0;i<3;i++){
    const d=b[i]-a[i];
    if(Math.abs(d)<1e-9){if(a[i]<box.min[i]||a[i]>box.max[i])return false;continue;}
    const x=(box.min[i]-a[i])/d,y=(box.max[i]-a[i])/d;
    lo=Math.max(lo,Math.min(x,y));hi=Math.min(hi,Math.max(x,y));if(lo>hi)return false;
  }
  return true;
}

/**
 * Authored single-lane volume + off-lane waiting areas. Route-ready requests
 * acquire all crossed volumes atomically, then hold them until the route ends.
 * Actual occupancy outranks the queue: a cancelled actor inside cannot be bypassed.
 */
export class PassageTraffic {
  constructor(){this.gates=new Map();this.claims=new Map();this.requests=new Map();this.seq=0;}
  register({id,min,max,waitingAreas,margin=.45}){
    if(typeof id!=='string'||!id.length||id.length>100||this.gates.has(id)||this.gates.size>=64||
      !validBox({min,max})||!Array.isArray(waitingAreas)||!waitingAreas.length||waitingAreas.length>8||
      !waitingAreas.every(validBox)||!Number.isFinite(margin)||margin<0||margin>2)throw Error('INVALID_PASSAGE');
    const bounds={min:min.map((n,i)=>i===1?n:n-margin),max:max.map((n,i)=>i===1?n:n+margin)};
    const bays=waitingAreas.map(b=>({min:[...b.min],max:[...b.max]}));
    if(bays.some(b=>b.min.every((n,i)=>n<=bounds.max[i]&&b.max[i]>=bounds.min[i])))throw Error('PASSAGE_BAY_OVERLAP');
    this.gates.set(id,{id,bounds,bays});return id;
  }
  prepare(task,path){
    const gates=[...this.gates.values()].filter(gate=>path.some((p,i)=>i>0&&crosses(path[i-1],p,gate.bounds))).map(g=>g.id).sort();
    // The same task may already have left its waiting bay. Rejoining the
    // queue for an identical gate set would strand it in the approach lane.
    const previous=this.requests.get(task);
    if(previous && previous.gates.length===gates.length && gates.every((id,i)=>previous.gates[i]===id))return;
    this.release(task);
    if(gates.length)this.requests.set(task,{gates,sequence:++this.seq,waiting:false,idleTime:0});
  }
  release(task){
    const request=this.requests.get(task);
    if(request)for(const id of request.gates)if(this.claims.get(id)===task)this.claims.delete(id);
    this.requests.delete(task);
  }
  waitOrAcquire(task,positions,isActive,dt){
    const request=this.requests.get(task);if(!request)return {status:'ready'};
    const own=positions.get(task.id)?.position;if(!own)return {status:'blocked',reason:'PASSAGE_ACTOR_UNAVAILABLE'};
    const gates=request.gates.map(id=>this.gates.get(id));
    const inside=gates.some(g=>contains(own,g.bounds));
    let blocked=false,idleOccupant=false;
    for(const gate of gates){
      const holder=this.claims.get(gate.id);
      if(holder&&holder!==task)blocked=true;
      for(const [id,other] of positions)if(id!==task.id&&contains(other.position,gate.bounds)){
        blocked=true;if(!isActive(id))idleOccupant=true;
      }
      if(!inside&&!holder){
        // FIFO among route-ready contenders; a current physical occupant may
        // evacuate even when another participant queued earlier.
        for(const [peer,entry] of this.requests)
          if(peer!==task&&entry.sequence<request.sequence&&entry.gates.includes(gate.id))blocked=true;
      }
    }
    if(!blocked){
      for(const gate of gates)this.claims.set(gate.id,task);
      request.waiting=false;request.idleTime=0;return {status:'ready'};
    }
    // Never stop a waiting actor in an unsafe approach lane. The scene
    // author must supply a bay off the transit path on both sides.
    if(!inside&&!gates.some(g=>g.bays.some(b=>contains(own,b))))return {status:'blocked',reason:'PASSAGE_WAIT_POSE_REQUIRED'};
    request.waiting=true;request.idleTime=idleOccupant?request.idleTime+dt:0;
    if(request.idleTime>=.5)return {status:'blocked',reason:'PASSAGE_OCCUPIED'};
    return {status:'waiting'};
  }
  permits(task,a,b){
    for(const gate of this.gates.values())if(crosses(a,b,gate.bounds)&&this.claims.get(gate.id)!==task)return false;
    return true;
  }
  isWaiting(task){return this.requests.get(task)?.waiting===true;}
}
