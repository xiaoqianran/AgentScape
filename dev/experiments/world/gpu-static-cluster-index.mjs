// Conservative spatial hierarchy over immutable, padded instance AABBs.
// The permutation is private to rendering; source entity/instance IDs never change.
export function buildStaticClusterIndex(bounds,clusterSize=256,metric='isotropic'){
  if(!(bounds instanceof Float32Array)||bounds.length%8||!Number.isSafeInteger(clusterSize)||clusterSize<64||clusterSize%64)throw Error('INVALID_CLUSTER_INPUT');
  if(!['axis','isotropic'].includes(metric))throw Error('INVALID_CLUSTER_METRIC');
  const n=bounds.length/8,lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
  for(let i=0;i<n;i++)for(let k=0;k<3;k++){
    const c=bounds[i*8+k],e=bounds[i*8+4+k];
    if(!Number.isFinite(c)||!Number.isFinite(e)||e<0)throw Error('INVALID_CLUSTER_BOUNDS');
    lo[k]=Math.min(lo[k],c);hi[k]=Math.max(hi[k],c);
  }
  const spread=x=>{x=(x|(x<<16))&0x030000ff;x=(x|(x<<8))&0x0300f00f;x=(x|(x<<4))&0x030c30c3;return (x|(x<<2))&0x09249249;};
  const span=Math.max(...hi.map((v,k)=>v-lo[k]));
  const quant=(v,k)=>{const extent=metric==='axis'?hi[k]-lo[k]:span;return extent<=0?0:Math.min(1023,Math.max(0,Math.floor((v-lo[k])/extent*1023)));};
  const keys=new Uint32Array(n),order=new Uint32Array(n);
  for(let i=0;i<n;i++){
    const j=i*8;order[i]=i;
    keys[i]=spread(quant(bounds[j],0))|(spread(quant(bounds[j+1],1))<<1)|(spread(quant(bounds[j+2],2))<<2);
  }
  order.sort((a,b)=>keys[a]-keys[b]||a-b);
  const groups=Math.ceil(n/clusterSize);
  function build(first,end){
    const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
    let left,right;
    if(end-first>1){
      const mid=(first+end)>>>1;left=build(first,mid);right=build(mid,end);
      for(let k=0;k<3;k++){min[k]=Math.min(left.min[k],right.min[k]);max[k]=Math.max(left.max[k],right.max[k]);}
    }else{
      for(let i=first*clusterSize;i<Math.min(n,end*clusterSize);i++){
        const j=order[i]*8;
        for(let k=0;k<3;k++){min[k]=Math.min(min[k],bounds[j+k]-bounds[j+4+k]);max[k]=Math.max(max[k],bounds[j+k]+bounds[j+4+k]);}
      }
    }
    return {first,end,min,max,left,right};
  }
  const root=groups?build(0,groups):null;
  const select=(frustum,out)=>{
    if(out.length<groups)throw Error('CLUSTER_OUTPUT_TOO_SMALL');
    let count=0,visited=0;
    const visit=node=>{
      visited++;let inside=true;
      for(const {normal,constant} of frustum.planes){
        const x=normal.x,y=normal.y,z=normal.z;
        const a=x*(x>=0?node.max[0]:node.min[0]),b=y*(y>=0?node.max[1]:node.min[1]),c=z*(z>=0?node.max[2]:node.min[2]);
        // Margin covers Float32 plane conversion and GPU dot/add arithmetic.
        const margin=(Math.abs(x)*Math.max(Math.abs(node.min[0]),Math.abs(node.max[0]))+
          Math.abs(y)*Math.max(Math.abs(node.min[1]),Math.abs(node.max[1]))+
          Math.abs(z)*Math.max(Math.abs(node.min[2]),Math.abs(node.max[2]))+Math.abs(constant)+1)*1e-5;
        if(a+b+c+constant < -margin)return;
        const d=x*(x>=0?node.min[0]:node.max[0])+y*(y>=0?node.min[1]:node.max[1])+z*(z>=0?node.min[2]:node.max[2])+constant;
        if(d<=margin)inside=false;
      }
      if(inside||!node.left){for(let i=node.first;i<node.end;i++)out[count++]=i;}
      else{visit(node.left);visit(node.right);}
    };
    if(root)visit(root);
    return {count,visited,candidates:count*clusterSize};
  };
  return {order,groups,clusterSize,select};
}
