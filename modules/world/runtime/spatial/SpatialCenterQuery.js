// Short-lived center-distance queries over one explicit spatial snapshot.
// No cross-tick cache: callers capture a new snapshot after any world mutation.
const AXES=['x','y','z'];
const ROUNDING_MARGIN=.001;
const finiteVec3=value=>Array.isArray(value)&&value.length===3&&value.every(Number.isFinite);

export class SpatialCenterQuery {
  constructor(snapshot,{indexed=true}={}){
    this.snapshot=snapshot;
    this.entries=[...snapshot.values()].filter(entry=>AXES.every(axis=>Number.isFinite(entry.center[axis])));
    this.axis=null;
    if(!indexed||this.entries.length<64)return;
    const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
    for(const entry of this.entries)for(let axis=0;axis<3;axis++){
      const value=entry.center[AXES[axis]];
      min[axis]=Math.min(min[axis],value);max[axis]=Math.max(max[axis],value);
    }
    const spread=max.map((value,i)=>value-min[i]);
    if(!spread.every(Number.isFinite))return;
    const axis=spread.indexOf(Math.max(...spread));
    if(spread[axis]<=0)return;
    this.axis=axis;
    this.entries.sort((a,b)=>a.center[AXES[axis]]-b.center[AXES[axis]]);
  }

  getBounds(id){return this.snapshot.get(id)?.bounds||null;}

  within(origin,radius,{rounded=false,excludeId=null}={}){
    if(!finiteVec3(origin)||!Number.isFinite(radius)||radius<0)throw new RangeError('Invalid center query');
    let start=0,end=this.entries.length;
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
      const entry=this.entries[i];
      if(entry.id===excludeId)continue;
      const center=rounded?entry.bounds.center:[entry.center.x,entry.center.y,entry.center.z];
      const distance=Math.hypot(center[0]-origin[0],center[1]-origin[1],center[2]-origin[2]);
      if(distance<=radius)results.push({id:entry.id,bounds:entry.bounds,distance});
    }
    return results;
  }
}
