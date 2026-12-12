import {Matrix4,Quaternion} from 'three';
import {partitionGaussianFeatures} from './gaussian-feature-partition.mjs';
import {fitGaussianRadiance} from './gaussian-radiance-fit.mjs';
import {partitionGaussianPairs} from './gaussian-pair-partition.mjs';

const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const area=c=>Math.sqrt(Math.max(1e-24,(c[0]*c[3]-c[1]*c[1]+c[0]*c[5]-c[2]*c[2]+c[3]*c[5]-c[4]*c[4])/3));
const spread=x=>{x=(x|(x<<16))&0x030000ff;x=(x|(x<<8))&0x0300f00f;x=(x|(x<<4))&0x030c30c3;return (x|(x<<2))&0x09249249;};
function spatialOrder(data,indices,min,max){
 const keys=new Uint32Array(indices.length),order=Uint32Array.from(indices,(_,i)=>i);
 for(let i=0;i<indices.length;i++){
  const j=indices[i]*4,q=a=>spread(clamp(Math.floor(1023*(data.position[j+a]-min[a])/Math.max(1e-12,max[a]-min[a])),0,1023));
  keys[i]=q(0)|(q(1)<<1)|(q(2)<<2);
 }
 order.sort((a,b)=>keys[a]-keys[b]||indices[a]-indices[b]);
 return order;
}
// Symmetric 3x3 Jacobi eigensystem, columns form a right-handed basis.
export function covarianceToSpz(c){
 const a=[c[0],c[1],c[2],c[1],c[3],c[4],c[2],c[4],c[5]],v=[1,0,0,0,1,0,0,0,1];
 for(let iteration=0;iteration<24;iteration++){
  let p=0,q=1;for(const [i,j] of [[0,2],[1,2]])if(Math.abs(a[i*3+j])>Math.abs(a[p*3+q])){p=i;q=j;}
  const off=a[p*3+q];
  if(Math.abs(off)<=1e-12*Math.max(1e-12,Math.abs(a[0]),Math.abs(a[4]),Math.abs(a[8])))break;
  const angle=.5*Math.atan2(2*off,a[q*3+q]-a[p*3+p]),cs=Math.cos(angle),sn=Math.sin(angle);
  const app=a[p*3+p],aqq=a[q*3+q];
  for(let k=0;k<3;k++){
   if(k!==p&&k!==q){const ap=a[k*3+p],aq=a[k*3+q];a[k*3+p]=a[p*3+k]=cs*ap-sn*aq;a[k*3+q]=a[q*3+k]=sn*ap+cs*aq;}
   const vp=v[k*3+p],vq=v[k*3+q];v[k*3+p]=cs*vp-sn*vq;v[k*3+q]=sn*vp+cs*vq;
  }
  a[p*3+p]=cs*cs*app-2*cs*sn*off+sn*sn*aqq;a[q*3+q]=sn*sn*app+2*cs*sn*off+cs*cs*aqq;
  a[p*3+q]=a[q*3+p]=0;
 }
 const matrix=new Matrix4().set(v[0],v[1],v[2],0,v[3],v[4],v[5],0,v[6],v[7],v[8],0,0,0,0,1);
 const rotation=new Quaternion().setFromRotationMatrix(matrix).normalize();
 return {scale:[a[0],a[4],a[8]].map(x=>Math.sqrt(Math.max(x,1e-12))),rotation:rotation.toArray()};
}

// Match alpha-area weighted first/second moments and mean DC color.
// Opacity uses an approximate average projected area, not a guarantee
// of radiance preservation for every viewing direction.
export function mergeGaussianMoments(data,indices){
 if(!indices.length)throw Error('GAUSSIAN_MOMENT_EMPTY');
 const origin=Array.from(data.position.subarray(indices[0]*4,indices[0]*4+3));
 let mass=0,opacityMass=0;
 const center=[0,0,0],color=[0,0,0],second=[0,0,0,0,0,0];
 const pairs=[[0,0],[0,1],[0,2],[1,1],[1,2],[2,2]];
 const bands=[9,15,21].slice(0,data.harmonics?.length??0);
 const harmonics=bands.map(size=>new Float64Array(size));
 for(const i of indices){
  const j=i*4,k=i*8,p=[data.position[j]-origin[0],data.position[j+1]-origin[1],data.position[j+2]-origin[2]],cov=[data.covariance[k],data.covariance[k+1],data.covariance[k+2],data.covariance[k+4],data.covariance[k+5],data.covariance[k+6]];
  const alpha=clamp(data.color[j+3],0,.999999),surface=area(cov),w=Math.max(alpha*surface,1e-24);
  if(![...p,...cov,alpha,w,...data.color.subarray(j,j+3)].every(Number.isFinite))throw Error('GAUSSIAN_MOMENT_NONFINITE');
  mass+=w;opacityMass+=-Math.log1p(-alpha)*surface;
  for(let a=0;a<3;a++){center[a]+=w*p[a];color[a]+=w*data.color[j+a];}
  for(let a=0;a<6;a++){const [x,y]=pairs[a];second[a]+=w*(cov[a]+p[x]*p[y]);}
  for(let band=0;band<bands.length;band++){
   const stride=bands[band],offset=i*stride,input=data.harmonics[band],output=harmonics[band];
   for(let k=0;k<stride;k++){
    const value=input[offset+k];if(!Number.isFinite(value))throw Error('GAUSSIAN_MOMENT_SH_INVALID');
    output[k]+=w*value;
   }
  }
 }
 if(!(mass>0))throw Error('GAUSSIAN_MOMENT_EMPTY');
 for(let a=0;a<3;a++){center[a]/=mass;color[a]/=mass;}
 const covariance=second.map((s,a)=>{const [x,y]=pairs[a];return s/mass-center[x]*center[y];});
 const {scale,rotation}=covarianceToSpz(covariance);
 const alpha=clamp(-Math.expm1(-opacityMass/area(covariance)),0,.999999);
 return {center:center.map((v,i)=>v+origin[i]),color,covariance,scale,rotation,alpha,
   harmonics:harmonics.map(band=>Float32Array.from(band,v=>v/mass))};
}

export function writeMomentPage(writer,data,indices,{min,max,stride},mode='moments'){
 const order=spatialOrder(data,indices,min,max),ordered=Uint32Array.from(order,i=>indices[i]);
 const groups=mode==='adaptive'?partitionGaussianFeatures(data,ordered,{stride}):mode==='pairwise'?partitionGaussianPairs(data,ordered,{stride}):Array.from({length:Math.ceil(ordered.length/stride)},(_,j)=>ordered.subarray(j*stride,(j+1)*stride));
 if(groups.length!==writer.numSplats)throw Error('GAUSSIAN_FEATURE_COUNT_MISMATCH');
 for(let j=0;j<groups.length;j++){
  const baseline=mergeGaussianMoments(data,groups[j]);
  const merged=mode==='radiance'?fitGaussianRadiance(data,groups[j],baseline):baseline;
  writer.setCenter(j,...merged.center);writer.setRgb(j,...merged.color);writer.setAlpha(j,merged.alpha);
  writer.setScale(j,...merged.scale);writer.setQuat(j,...merged.rotation);
  if(merged.harmonics.length)writer.setSh(j,...merged.harmonics);
 }
}
