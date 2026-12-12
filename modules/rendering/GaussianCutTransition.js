// A fade is admitted only when the old/new union fits the existing
// resident slot budget. Shared pages appear exactly once in the sorter.
export function planGaussianCutTransition(oldCut,newCut,capacity){
 const union=new Map([...oldCut,...newCut]),ordered=[...union.values()].sort((a,b)=>a.id.localeCompare(b.id));
 let count=0;
 const segments=ordered.map(n=>{
  const segment={id:n.id,start:count,count:n.page.splatCount,old:oldCut.has(n.id),next:newCut.has(n.id)};
  count+=segment.count;return segment;
 });
 return count<=capacity?{ordered,segments,count}:null;
}
// Optical-depth weighting preserves a pair of identical co-located
// alpha layers at the center. It is only an approximate image-space
// fade for different Gaussians, not a proof of radiance conservation.
export function applyGaussianTransitionAlpha(data,segments,getData,progress){
 if(!Number.isFinite(progress)||progress<0||progress>1)throw Error('GAUSSIAN_TRANSITION_PROGRESS');
 for(const s of segments){
  const weight=s.old&&s.next?1:s.next?progress:1-progress,source=getData(s.id)?.color;
  if(!source||source.length!==s.count*4)throw Error('GAUSSIAN_TRANSITION_PAGE');
  for(let i=0;i<s.count;i++){
   const alpha=source[i*4+3];
   data.color[(s.start+i)*4+3]=weight===0?0:weight===1?alpha:-Math.expm1(Math.log1p(-Math.min(.999999,Math.max(0,alpha)))*weight);
  }
 }
}
