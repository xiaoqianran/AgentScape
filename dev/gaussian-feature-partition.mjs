// Deterministic bounded local feature partition. Morton windows limit the
// spatial search; local exchanges reduce weighted feature variance.
// Exact output budget, no global N*K distance matrix.
const SH=[9,15,21];
const COV=[0,1,2,4,5,6];
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));

export function partitionGaussianFeatures(data,indices,{stride,windowGroups=8}){
 if(!Number.isSafeInteger(stride)||stride<1||!Number.isSafeInteger(windowGroups)||windowGroups<1||windowGroups>32)
   throw Error('GAUSSIAN_FEATURE_OPTIONS');
 const count=indices.length;if(!count)return [];
 const degree=data.harmonics?.length??0;
 if(degree>3)throw Error('GAUSSIAN_FEATURE_SH_INVALID');
 const dims=14+SH.slice(0,degree).reduce((n,k)=>n+k,0);
 const groups=[];
 for(let offset=0;offset<count;offset+=stride*windowGroups){
   const rows=indices.subarray(offset,Math.min(offset+stride*windowGroups,count));
   const n=rows.length,k=Math.ceil(n/stride);
   if(k===1){groups.push(rows);continue;}
   const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
   for(const i of rows)for(let a=0;a<3;a++){
      const x=data.position[i*4+a];min[a]=Math.min(min[a],x);max[a]=Math.max(max[a],x);
   }
   const span=Math.max(1e-8,Math.hypot(...max.map((v,a)=>v-min[a])));
   const features=new Float32Array(n*dims),weights=new Float64Array(n);
   for(let row=0;row<n;row++){
      const i=rows[row],p=i*4,c=i*8,base=row*dims;
      let f=base;
      for(let a=0;a<3;a++)features[f++]=4*(data.position[p+a]-min[a])/span;
      for(let a=0;a<3;a++)features[f++]=2*data.color[p+a];
      const alpha=clamp(data.color[p+3],0,1);
      features[f++]=.4*alpha;
      const trace=Math.max(1e-16,data.covariance[c]+data.covariance[c+4]+data.covariance[c+6]);
      features[f++]=.15*Math.log(trace/(span*span));
      for(const a of COV)features[f++]=.65*data.covariance[c+a]/trace;
      for(let b=0;b<degree;b++){
        const size=SH[b],scale=.7/Math.sqrt(size);
        for(let j=0;j<size;j++)features[f++]=scale*data.harmonics[b][i*size+j];
      }
      const xx=data.covariance[c],xy=data.covariance[c+1],xz=data.covariance[c+2],yy=data.covariance[c+4],yz=data.covariance[c+5],zz=data.covariance[c+6];
      weights[row]=Math.max(1e-24,alpha*Math.sqrt(Math.max(1e-24,(xx*yy-xy*xy+xx*zz-xz*xz+yy*zz-yz*yz)/3)));
      if(!Number.isFinite(weights[row])||!features.subarray(base,base+dims).every(Number.isFinite))throw Error('GAUSSIAN_FEATURE_NONFINITE');
   }
   // Start from the proven Morton groups, then exchange only between
   // adjacent groups. Bound spatial variance growth for the whole window.
   const local=Array.from({length:k},(_,g)=>Uint32Array.from({length:Math.min(stride,n-g*stride)},(_,j)=>g*stride+j));
   const totals=new Float64Array(k),sums=Array.from({length:k},()=>new Float64Array(dims));
   let spatialSecond=0;
   for(let g=0;g<k;g++)for(const row of local[g]){
     const w=weights[row],base=row*dims;totals[g]+=w;
     for(let f=0;f<dims;f++){const x=features[base+f];sums[g][f]+=w*x;if(f<3)spatialSecond+=w*x*x;}
   }
   const meanSquare=(g,limit=dims)=>{let s=0;for(let f=0;f<limit;f++)s+=sums[g][f]**2/totals[g];return s;};
   const spatialBaseline=Math.max(0,spatialSecond-local.reduce((s,_,g)=>s+meanSquare(g,3),0));
   let spatialVariance=spatialBaseline;
   const samplePositions=length=>Array.from({length:Math.min(length,16)},(_,i)=>Math.floor(i*length/Math.min(length,16)));
   for(let sweep=0;sweep<4;sweep++){
     let changed=false;
     for(let left=sweep%2;left+1<k;left+=2){
       const right=left+1,a=local[left],b=local[right],sa=sums[left],sb=sums[right];
       const aPositions=samplePositions(a.length),bPositions=samplePositions(b.length);
       for(let exchange=0;exchange<Math.min(8,a.length,b.length);exchange++){
         const oldScore=meanSquare(left)+meanSquare(right),oldSpace=meanSquare(left,3)+meanSquare(right,3);
         let best=null,bestGain=Math.max(1e-22,(Math.abs(oldScore)+1e-20)*1e-10);
         for(const ai of aPositions)for(const bi of bPositions){
           const ar=a[ai],br=b[bi],wa=weights[ar],wb=weights[br],na=totals[left]-wa+wb,nb=totals[right]-wb+wa;
           if(!(na>0&&nb>0))continue;
           let score=0,space=0;
           for(let f=0;f<dims;f++){
             const delta=wb*features[br*dims+f]-wa*features[ar*dims+f];
             const term=(sa[f]+delta)**2/na+(sb[f]-delta)**2/nb;score+=term;if(f<3)space+=term;
           }
           const nextSpace=spatialVariance+oldSpace-space,gain=score-oldScore;
           if(gain>bestGain&&nextSpace<=spatialBaseline*1.02+Math.max(1e-22,spatialSecond*1e-12)){
             best={ai,bi,ar,br,wa,wb,na,nb,nextSpace};bestGain=gain;
           }
         }
         if(!best)break;
         const {ai,bi,ar,br,wa,wb,na,nb,nextSpace}=best;
         for(let f=0;f<dims;f++){const delta=wb*features[br*dims+f]-wa*features[ar*dims+f];sa[f]+=delta;sb[f]-=delta;}
         totals[left]=na;totals[right]=nb;spatialVariance=nextSpace;
         a[ai]=br;b[bi]=ar;changed=true;
       }
     }
     if(!changed&&sweep>0)break;
   }
   for(const group of local)groups.push(Uint32Array.from(group,j=>rows[j]));
 }
 return groups;
}
