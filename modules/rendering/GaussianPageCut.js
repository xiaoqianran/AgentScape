// Coarse coverage is always complete. Upgrades are selected nearest-first;
// no tile silently loses its coarse representation to fit the GPU budget.
export function selectGaussianPageCut(cells,focus,{nearDistance,capacity,previous=new Set(),hysteresis=0}){
  const target=new Map(cells.map(c=>[c.id,c.coarse]));
  let count=cells.reduce((sum,c)=>sum+c.coarse.splatCount,0);
  if(count>capacity)throw new RangeError('GAUSSIAN_COARSE_CAPACITY');
  const ranked=cells.map(cell=>({cell,distance:Math.hypot(...cell.bounds.min.map((v,a)=>Math.max(v-focus[a],focus[a]-cell.bounds.max[a],0)))}))
    .sort((a,b)=>a.distance-b.distance||a.cell.id.localeCompare(b.cell.id));
  let limited=0;
  for(const {cell,distance} of ranked){
    const threshold=nearDistance+(previous.has(cell.fine.id)?hysteresis:0);
    if(distance>threshold)continue;
    const extra=cell.fine.splatCount-cell.coarse.splatCount;
    if(count+extra>capacity){limited++;continue;}
    target.set(cell.id,cell.fine);count+=extra;
  }
  return {target,count,limited,priority:ranked.map(({cell})=>target.get(cell.id))};
}

// A page set is packed into a single fixed-capacity globally sorted mesh.
// Contiguous typed-array copies are cheaper than copying per splat.
export function packGaussianPages(pages,target){
  const fields=[['position',4],['color',4],['covariance',8],...Object.keys(target.extra).map(key=>[key,key==='sh1'?2:4])];
  const capacity=target.position.length/4;
  const count=pages.reduce((n,page)=>n+page.position.length/4,0);
  if(!count||count>capacity)throw new RangeError('GAUSSIAN_PAGE_PACK_BUDGET');
  for(const [key,stride] of fields){
    const output=target[key]??target.extra[key];
    let cursor=0;
    for(const data of pages){
      const input=data[key]??data.extra[key];
      if(input?.length!==data.position.length/4*stride)throw new Error('GAUSSIAN_PAGE_PACK_LAYOUT');
      output.set(input,cursor);cursor+=input.length;
    }
    // Unused slots carry finite covariance but alpha zero.
    const row=output.slice(0,stride);
    if(key==='color')row[3]=0;
    for(let i=count;i<capacity;i++)output.set(row,i*stride);
  }
  return count;
}
