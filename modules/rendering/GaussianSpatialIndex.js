// Build one immutable CPU spatial index. The per-view path visits cells,
// not the complete point cloud. A resident cut is deterministic and global.
const validFocus=value=>Array.isArray(value)&&value.length===3&&value.every(Number.isFinite);
const fail=code=>Object.assign(new RangeError(code),{code});
export class GaussianSpatialIndex {
  constructor(data,{cellSize=4,maxCells=65536}={}){
    if(!Number.isFinite(cellSize)||cellSize<=0||!Number.isSafeInteger(maxCells)||maxCells<1||maxCells>65536)
      throw fail('GAUSSIAN_LOD_OPTIONS_INVALID');
    const count=data.position.length/4;
    if(!Number.isSafeInteger(count)||count<1||count>0xffffffff)throw fail('GAUSSIAN_LOD_DATA_INVALID');
    this.cellSize=cellSize;this.count=count;
    const byKey=new Map(),cells=[],membership=new Uint32Array(count);
    for(let i=0;i<count;i++){
      const grid=[0,1,2].map(axis=>Math.floor(data.position[i*4+axis]/cellSize));
      if(!grid.every(Number.isSafeInteger))throw fail('GAUSSIAN_LOD_DATA_INVALID');
      const key=grid.join(',');
      let cell=byKey.get(key);
      if(!cell){
        if(cells.length>=maxCells)throw fail('GAUSSIAN_LOD_CELL_LIMIT');
        cell={id:cells.length,min:grid.map(g=>g*cellSize),max:grid.map(g=>(g+1)*cellSize),count:0,start:0};
        if(![...cell.min,...cell.max].every(Number.isFinite))throw fail('GAUSSIAN_LOD_DATA_INVALID');
        cells.push(cell);byKey.set(key,cell);
      }
      cell.count++;membership[i]=cell.id;
    }
    let offset=0;
    for(const cell of cells){cell.start=offset;offset+=cell.count;}
    const rows=new Uint32Array(count),cursor=new Uint32Array(cells.length);
    for(let i=0;i<count;i++){
      const cell=cells[membership[i]];
      rows[cell.start+cursor[cell.id]++]=i;
    }
    this.cells=cells;this.rows=rows;
  }
  select(focus,{nearDistance=12,farStride=4,capacity=this.count,previous=null}={}){
    if(!validFocus(focus)||!Number.isFinite(nearDistance)||nearDistance<0||
       !Number.isSafeInteger(farStride)||farStride<1||farStride>1024||
       !Number.isSafeInteger(capacity)||capacity<1)throw fail('GAUSSIAN_LOD_OPTIONS_INVALID');
    const near=new Uint8Array(this.cells.length);
    let count=0,nearCells=0,nearSplats=0;
    for(const cell of this.cells){
      const distance=Math.hypot(...cell.min.map((min,a)=>Math.max(min-focus[a],focus[a]-cell.max[a],0)));
      const close=distance<=nearDistance;
      if(close){near[cell.id]=1;nearCells++;nearSplats+=cell.count;}
      count+=close?cell.count:Math.ceil(cell.count/farStride);
    }
    const stats={count,nearCells,nearSplats,cells:this.cells.length};
    if(count>capacity)return {status:'budget-limited',...stats,capacity};
    if(previous&&previous.length===near.length&&near.every((v,i)=>v===previous[i]))
      return {status:'unchanged',near,...stats};
    const indices=new Uint32Array(count);
    let out=0;
    for(const cell of this.cells){
      const stride=near[cell.id]?1:farStride;
      for(let i=0;i<cell.count;i+=stride)indices[out++]=this.rows[cell.start+i];
    }
    // Stable input row order preserves deterministic tie behavior in global sort.
    indices.sort();
    return {status:'selected',indices,near,...stats};
  }
}
export function gaussianRowFields(data){
  const count=data.position.length/4;
  const fields=[['position',4,data.position],['color',4,data.color],['covariance',8,data.covariance]];
  for(const [key,stride] of [['sh1',2],['sh2',4],['sh3',4]])if(data.extra?.[key])fields.push([key,stride,data.extra[key]]);
  if(fields.some(([,stride,array])=>!ArrayBuffer.isView(array)||array.length!==count*stride))throw fail('GAUSSIAN_LOD_DATA_INVALID');
  return fields;
}
export function createGaussianResidentData(source,capacity){
  const data={extra:{}};
  for(const [key,stride,array] of gaussianRowFields(source)){
    const output=new array.constructor(capacity*stride);
    if(key.startsWith('sh'))data.extra[key]=output;else data[key]=output;
  }
  return data;
}
export function packGaussianRows(source,target,indices){
  const count=source.position.length/4,capacity=target.position.length/4;
  if(!indices.length||indices.length>capacity||indices.some(i=>i>=count))throw fail('GAUSSIAN_LOD_BUDGET');
  const destinations=new Map(gaussianRowFields(target).map(([key,stride,array])=>[key,{stride,array}]));
  for(const [key,stride,input] of gaussianRowFields(source)){
    const dest=destinations.get(key);
    if(dest?.stride!==stride)throw fail('GAUSSIAN_LOD_DATA_INVALID');
    const output=dest.array;
    for(let i=0;i<indices.length;i++){const offset=indices[i]*stride;output.set(input.subarray(offset,offset+stride),i*stride);}
    // Inactive slots keep valid covariance/position but are transparent.
    const fallback=input.subarray(indices[0]*stride,indices[0]*stride+stride);
    for(let i=indices.length;i<capacity;i++){output.set(fallback,i*stride);if(key==='color')output[i*stride+3]=0;}
  }
}
