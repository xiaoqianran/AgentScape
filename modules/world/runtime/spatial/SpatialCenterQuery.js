// Short-lived center-distance queries over one explicit spatial snapshot.
// No cross-tick cache: callers capture a new snapshot after any world mutation.
const AXES=['x','y','z'];
const ROUNDING_MARGIN=.001;
const finiteVec3=value=>Array.isArray(value)&&value.length===3&&value.every(Number.isFinite);
const copyBounds=({id,min,max,center,size})=>({id,min:[...min],max:[...max],center:[...center],size:[...size]});

function sortAxis(entries){
  if(entries.length<64)return null;
  const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
  for(const entry of entries)for(let axis=0;axis<3;axis++){
    const value=entry.center[AXES[axis]];
    min[axis]=Math.min(min[axis],value);max[axis]=Math.max(max[axis],value);
  }
  const spread=max.map((value,i)=>value-min[i]);
  if(!spread.every(Number.isFinite))return null;
  const axis=spread.indexOf(Math.max(...spread));
  if(spread[axis]<=0)return null;
  return axis;
}

export class SpatialCenterQuery {
  constructor(snapshot,{indexed=true,centerIndexFactory=null}={}){
    this.snapshot=snapshot;
    this.entries=[...snapshot.values()].filter(entry=>AXES.every(axis=>Number.isFinite(entry.center[axis])));
    this.axis=null;
    if(!indexed)return;
    const axis=sortAxis(this.entries);
    if(centerIndexFactory) {
      // Detached values only; the index never receives the world's objects or bounds.
      const centers=Object.freeze(this.entries.map(({center})=>Object.freeze([center.x,center.y,center.z])));
      const query=centerIndexFactory(centers);
      if(query!=null && typeof query!=='function')throw new TypeError('centerIndexFactory must return a candidate function or null');
      if(query){ this.candidates=query; this.resultAxis=axis; return; }
    }
    if(axis===null)return;
    this.axis=axis;
    this.entries.sort((a,b)=>a.center[AXES[axis]]-b.center[AXES[axis]]);
  }

  getBounds(id){
    const bounds=this.snapshot.get(id)?.bounds;
    return bounds ? copyBounds(bounds) : null;
  }

  within(origin,radius,{rounded=false,excludeId=null}={}){
    if(!finiteVec3(origin)||!Number.isFinite(radius)||radius<0)throw new RangeError('Invalid center query');
    let entries=this.entries;
    const candidates=this.candidates;
    if(candidates){
      // A trusted broad phase may over-return; exact distance and exclusion remain here.
      const indices=candidates(Object.freeze([...origin]),radius+(rounded?ROUNDING_MARGIN:0));
      if(indices!=null){
        if(!Array.isArray(indices))throw new TypeError('Invalid spatial candidate indices');
        const unique=new Set();
        for(const i of indices){
          if(!Number.isInteger(i)||i<0||i>=entries.length)throw new TypeError('Invalid spatial candidate indices');
          unique.add(i);
        }
        // Match built-in ordering even if a provider returns reversed, tied or repeated IDs.
        const key=AXES[this.resultAxis];
        entries=[...unique].sort((a,b)=>(key && this.entries[a].center[key]-this.entries[b].center[key]) || a-b).map(i=>this.entries[i]);
      } else if(this.resultAxis!==null){
        const key=AXES[this.resultAxis];
        entries=[...entries].sort((a,b)=>a.center[key]-b.center[key]);
      }
    }
    let start=0,end=entries.length;
    if(this.axis!==null){
      const axis=this.axis,key=AXES[axis],margin=rounded?ROUNDING_MARGIN:0;
      const low=origin[axis]-radius-margin,high=origin[axis]+radius+margin;
      let left=0,right=end;
      while(left<right){
        const middle=Math.floor((left+right)/2);
        if(this.entries[middle].center[key]<low)left=middle+1;else right=middle;
      }
      start=left;right=end;
      while(left<right){
        const middle=Math.floor((left+right)/2);
        if(this.entries[middle].center[key]<=high)left=middle+1;else right=middle;
      }
      end=left;
    }
    const results=[];
    for(let i=start;i<end;i++){
      const entry=entries[i];
      if(entry.id===excludeId)continue;
      const center=rounded?entry.bounds.center:[entry.center.x,entry.center.y,entry.center.z];
      const distance=Math.hypot(center[0]-origin[0],center[1]-origin[1],center[2]-origin[2]);
      if(distance<=radius)results.push({id:entry.id,bounds:copyBounds(entry.bounds),distance});
    }
    return results;
  }
}
