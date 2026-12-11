// Explicit spatial preview. One globally sorted GSMesh consumes the selected
// rows, so chunk boundaries cannot introduce independent alpha-sort errors.
export function selectGaussianSpatialLod(data,{focus,cellSize=4,nearDistance=12,farStride=4,maxCells=65536}={}){
  if(!Array.isArray(focus)||focus.length!==3||!focus.every(Number.isFinite)||
    !Number.isFinite(cellSize)||cellSize<=0||!Number.isFinite(nearDistance)||nearDistance<0||
    !Number.isSafeInteger(farStride)||farStride<1||farStride>1024||
    !Number.isSafeInteger(maxCells)||maxCells<1||maxCells>65536)throw new RangeError('GAUSSIAN_LOD_OPTIONS_INVALID');
  const count=data.position.length/4;
  if(!Number.isSafeInteger(count)||count<1)throw new Error('GAUSSIAN_LOD_DATA_INVALID');
  const cells=new Map(),selected=new Uint8Array(count);
  for(let i=0;i<count;i++){
    const xyz=[data.position[i*4],data.position[i*4+1],data.position[i*4+2]];
    if(!xyz.every(Number.isFinite))throw new Error('GAUSSIAN_LOD_DATA_INVALID');
    const grid=xyz.map(x=>Math.floor(x/cellSize));
    if(!grid.every(Number.isSafeInteger))throw new Error('GAUSSIAN_LOD_DATA_INVALID');
    const key=grid.join(',');
    let cell=cells.get(key);
    if(!cell){
      if(cells.size>=maxCells)throw new RangeError('GAUSSIAN_LOD_CELL_LIMIT');
      const distance=Math.hypot(...grid.map((g,a)=>Math.max(g*cellSize-focus[a],focus[a]-(g+1)*cellSize,0)));
      cell={near:distance<=nearDistance,count:0,selected:0};
      cells.set(key,cell);
    }
    if(cell.near||cell.count%farStride===0){selected[i]=1;cell.selected++;}
    cell.count++;
  }
  const splatCount=[...cells.values()].reduce((sum,cell)=>sum+cell.selected,0);
  function copy(input,stride){
    if(!input||input.length!==count*stride)throw new Error('GAUSSIAN_LOD_DATA_INVALID');
    const output=new input.constructor(splatCount*stride);
    let row=0;
    for(let i=0;i<count;i++)if(selected[i]){output.set(input.subarray(i*stride,(i+1)*stride),row*stride);row++;}
    return output;
  }
  const extra={};
  for(const [key,stride] of [['sh1',2],['sh2',4],['sh3',4]])if(data.extra?.[key])extra[key]=copy(data.extra[key],stride);
  return {data:splatCount===count?data:{position:copy(data.position,4),color:copy(data.color,4),covariance:copy(data.covariance,8),extra},
    sourceSplatCount:count,splatCount,sampled:splatCount!==count,
    lod:{mode:'spatial-preview',cells:cells.size,nearCells:[...cells.values()].filter(cell=>cell.near).length,focus:[...focus],cellSize,nearDistance,farStride}};
}
