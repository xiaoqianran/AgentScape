import { Matrix3, Matrix4, Quaternion, Vector3 } from 'three';

// GSMesh 0.0.3 binds covariance as two vec4s per splat and uses
// 256-invocation radix groups indexed by workgroupId.x. Keep the entire
// source unless the caller explicitly requests a smaller preview.
export const DEFAULT_RUNTIME_SPLAT_BUDGET = Infinity;
const RADIX_GROUP_SIZE = 256;
const usableLimit = value => Number.isFinite(value) && value > 0 ? value : Infinity;

export function gaussianDeviceCapacity(limits = {}) {
  const largestBinding = Math.min(usableLimit(limits.maxStorageBufferBindingSize), usableLimit(limits.maxBufferSize));
  const dispatchCapacity = usableLimit(limits.maxComputeWorkgroupsPerDimension) * RADIX_GROUP_SIZE;
  if (Math.min(usableLimit(limits.maxComputeInvocationsPerWorkgroup), usableLimit(limits.maxComputeWorkgroupSizeX)) < RADIX_GROUP_SIZE) return 0;
  return Math.min(Math.floor(largestBinding / 32), dispatchCapacity);
}

export function gaussianAdmission(sourceCount, maxSplats = DEFAULT_RUNTIME_SPLAT_BUDGET, limits = {}) {
  if (!Number.isSafeInteger(sourceCount) || sourceCount <= 0) throw new Error('SPZ contains no valid splats');
  const requested = Number.isFinite(maxSplats) && maxSplats > 0 ? Math.max(1, Math.floor(maxSplats)) : Infinity;
  const splatCount = Math.min(sourceCount, requested);
  const capacity = gaussianDeviceCapacity(limits);
  if (splatCount > capacity) {
    const error = new RangeError('GAUSSIAN_GPU_CAPACITY_EXCEEDED: '+splatCount+' splats requested; device supports at most '+capacity+' with the current radix renderer');
    Object.assign(error,{code:'GAUSSIAN_GPU_CAPACITY_EXCEEDED',sourceSplatCount:sourceCount,requestedSplatCount:splatCount,deviceCapacity:capacity});
    throw error;
  }
  return {sourceSplatCount:sourceCount,splatCount,sampled:splatCount!==sourceCount};
}

// Source callbacks arrive in order for each SPZ field. Allocate only the
// selected rows, never a full-size decoded source followed by a second copy.
function selectRows(sourceCount,targetCount,write,signal) {
  if(sourceCount===targetCount)return (index,a,b,c,d)=>{
    if ((index & 16383) === 0) signal?.throwIfAborted();
    write(index,a,b,c,d);
  };
  let target=0,next=0;
  return (index,a,b,c,d)=>{
    if ((index & 16383) === 0) signal?.throwIfAborted();
    if (index !== next || target >= targetCount) return;
    write(target,a,b,c,d);
    target++;
    next=Math.floor(target*sourceCount/targetCount);
  };
}

export async function decodeGaussianSpz(bytes,{maxSplats=DEFAULT_RUNTIME_SPLAT_BUDGET,limits={},signal,maxDecodedBytes=Infinity,includeRawHarmonics=false}={}) {
  signal?.throwIfAborted();
  const {SpzReader,utils}=await import('@sparkjsdev/spark');
  signal?.throwIfAborted();
  const reader=new SpzReader({fileBytes:bytes});
  try {
    await reader.parseHeader();
    signal?.throwIfAborted();
    if (reader.shDegree > 3) throw new Error('SPZ spherical harmonics degree is unsupported: '+reader.shDegree);
    const admission=gaussianAdmission(reader.numSplats,maxSplats,limits);
    const {sourceSplatCount:n,splatCount:m}=admission;
    const rawBands=includeRawHarmonics?[9,15,21].slice(0,reader.shDegree):[];
    const rawBytes=m*4*rawBands.reduce((n,k)=>n+k,0);
    if(m*(64+[0,8,24,40][reader.shDegree])+rawBytes>maxDecodedBytes)throw new RangeError('GAUSSIAN_DECODE_BUDGET_EXCEEDED');
    const position=new Float32Array(m*4),color=new Float32Array(m*4),covariance=new Float32Array(m*8),extra={},harmonics=rawBands.map(n=>new Float32Array(m*n));
    if(reader.shDegree>=1)extra.sh1=new Uint32Array(m*2);
    if(reader.shDegree>=2)extra.sh2=new Uint32Array(m*4);
    if(reader.shDegree>=3)extra.sh3=new Uint32Array(m*4);
    const origin=new Vector3(),scale=new Vector3(),rotation=new Quaternion();
    const transform=new Matrix4(),basis=new Matrix3(),transpose=new Matrix3(),result=new Matrix3();
    const select=write=>selectRows(n,m,write,signal);
    // The scale values temporarily occupy the final covariance allocation.
    // This avoids the upstream seven-float-per-splat scale/quaternion scratch
    // array and preserves its Float32 rounding before covariance conversion.
    await reader.parseSplats(
      select((i,x,y,z)=>{const j=i*4;position[j]=x;position[j+1]=y;position[j+2]=z;}),
      select((i,a)=>{color[i*4+3]=a;}),
      select((i,r,g,b)=>{const j=i*4;color[j]=r;color[j+1]=g;color[j+2]=b;}),
      select((i,x,y,z)=>{const j=i*8;covariance[j]=x;covariance[j+1]=y;covariance[j+2]=z;}),
      select((i,x,y,z,w)=>{
        const j=i*8;
        scale.set(covariance[j],covariance[j+1],covariance[j+2]);
        rotation.set(Math.fround(x),Math.fround(y),Math.fround(z),Math.fround(w));
        transform.compose(origin,rotation,scale);basis.setFromMatrix4(transform);
        transpose.copy(basis).transpose();result.multiplyMatrices(basis,transpose);
        const a=result.elements;
        covariance[j]=a[0];covariance[j+1]=a[1];covariance[j+2]=a[2];
        covariance[j+4]=a[4];covariance[j+5]=a[5];covariance[j+6]=a[8];
      }),
      select((i,sh1,sh2,sh3)=>{
        if(sh1)utils.encodeSh1Rgb(extra.sh1,i,sh1);
        if(sh2)utils.encodeSh2Rgb(extra.sh2,i,sh2);
        if(sh3)utils.encodeSh3Rgb(extra.sh3,i,sh3);
        const values=[sh1,sh2,sh3];for(let b=0;b<harmonics.length;b++)harmonics[b].set(values[b],i*rawBands[b]);
      })
    );
    signal?.throwIfAborted();
    const payloadBytes=position.byteLength+color.byteLength+covariance.byteLength+
      Object.values(extra).reduce((sum,a)=>sum+a.byteLength,0);
    return {...admission,data:{position,color,covariance,extra,...(includeRawHarmonics?{harmonics}:{})},payloadBytes,...(includeRawHarmonics?{rawHarmonicsBytes:rawBytes}:{})};
  } finally {
    // Release the gzip stream even when the header is rejected or a world switch aborts.
    await reader.reader.reader.cancel().catch(()=>{});
  }
}
