// Training-free local radiance proxy. Independent implementation of common
// 3DGS projection/compositing math, not a port of any research repository.
// Orthographic group-local views approximate distant rendering; scene-level
// occluders, perspective Jacobians and SPZ/GPU quantization need GPU validation.
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const unit=a=>{const n=Math.hypot(...a);return a.map(x=>x/n);};
const bands=[9,15,21];
export function shBasis([x,y,z],degree){
 const b=[1];
 if(degree>=1)b.push(-.4886025119*y,.4886025119*z,-.4886025119*x);
 if(degree>=2)b.push(1.092548431*x*y,-1.092548431*y*z,.3153915653*(2*z*z-x*x-y*y),-1.092548431*x*z,.5462742153*(x*x-y*y));
 if(degree>=3)b.push(-.5900435899*y*(3*x*x-y*y),2.890611443*x*y*z,-.4570457995*y*(4*z*z-x*x-y*y),.3731763326*z*(2*z*z-3*x*x-3*y*y),-.4570457995*x*(4*z*z-x*x-y*y),1.445305721*z*(x*x-y*y),-.5900435899*x*(x*x-3*y*y));
 return b;
}
const bilinear=(c,a,b)=>a[0]*(c[0]*b[0]+c[1]*b[1]+c[2]*b[2])+a[1]*(c[1]*b[0]+c[3]*b[1]+c[4]*b[2])+a[2]*(c[2]*b[0]+c[4]*b[1]+c[5]*b[2]);
export function projectedCovariance(c,u,v,blur=0){
 const xx=Math.max(1e-20,bilinear(c,u,u)),xy=bilinear(c,u,v),yy=Math.max(1e-20,bilinear(c,v,v));
 const raw=Math.max(1e-40,xx*yy-xy*xy),a=xx+blur,b=yy+blur,det=Math.max(1e-40,a*b-xy*xy);
 return {xx:a,xy,yy:b,det,compensation:Math.sqrt(raw/det),inv:[b/det,-xy/det,a/det]};
}
export function alphaComposite(layers){
 let t=1;const rgb=[0,0,0];
 for(const {alpha,color} of layers){
  const a=clamp(alpha,0,.999999),w=t*a;
  for(let c=0;c<3;c++)rgb[c]+=w*color[c];
  t*=1-a;
 }
 return {alpha:1-t,rgb};
}
function row(data,i,origin){
 const p=i*4,c=i*8;
 return {center:[0,1,2].map(a=>data.position[p+a]-origin[a]),covariance:[0,1,2,4,5,6].map(a=>data.covariance[c+a]),
  color:Array.from(data.color.subarray(p,p+3)),alpha:clamp(data.color[p+3],0,.999999),
  harmonics:(data.harmonics??[]).map((a,k)=>a.subarray(i*bands[k],(i+1)*bands[k]))};
}
function coefficients(s){
 const result=[...s.color];for(const band of s.harmonics??[])result.push(...band);return result;
}
function evaluate(coeff,basis){
 const color=[0,0,0];
 for(let i=0;i<basis.length;i++)for(let c=0;c<3;c++)color[c]+=basis[i]*coeff[i*3+c];
 // This bounded proxy works in clipped encoded color; GSMesh performs
 // its own color conversion, so only GPU measurements admit a candidate.
 return color.map(x=>clamp(x,0,1));
}
function gaussianAt(p,x,y){
 const dx=x-p.x,dy=y-p.y;
 return Math.exp(-.5*Math.max(0,p.inv[0]*dx*dx+2*p.inv[1]*dx*dy+p.inv[2]*dy*dy));
}
const fibonacci=(n)=>Array.from({length:n},(_,i)=>{
 const z=1-2*(i+.5)/n,r=Math.sqrt(1-z*z),phi=i*2.399963229728653;return [r*Math.cos(phi),r*Math.sin(phi),z];
});
const defaultDirections=[[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1],...fibonacci(20)];
function makeViews(children,base){
 const degree=base.harmonics.length,out=[];
 for(const d of defaultDirections){
  const u=unit(cross(Math.abs(d[2])>.9?[0,1,0]:[0,0,1],d)),v=cross(d,u);
  const basis=shBasis(d,degree),sorted=children.map(s=>({...s,coeff:coefficients(s),depth:dot(s.center,d)})).sort((a,b)=>b.depth-a.depth);
  const parent=projectedCovariance(base.covariance,u,v);
  const scale=Math.sqrt(Math.max(1e-16,(parent.xx+parent.yy)*.5));
  // Two sampling frequencies, relative to group footprint. This is a
  // mip-like proxy; the final renderer still uses its real pixel filter.
  for(const fraction of [0,.75]){
   const blur=scale*scale*fraction*fraction;
   const reference=sorted.map(s=>{
    const p=projectedCovariance(s.covariance,u,v,blur);
    return {...p,x:dot(s.center,u),y:dot(s.center,v),alpha:s.alpha*p.compensation,color:evaluate(s.coeff,basis)};
   });
   let extentX=Math.sqrt(parent.xx+blur)*3,extentY=Math.sqrt(parent.yy+blur)*3;
   for(const r of reference){extentX=Math.max(extentX,Math.abs(r.x)+3*Math.sqrt(r.xx));extentY=Math.max(extentY,Math.abs(r.y)+3*Math.sqrt(r.yy));}
   const points=[];
   for(let i=0;i<7;i++)for(let j=0;j<7;j++){
    const x=(i-3)*extentX/3,y=(j-3)*extentY/3;
    let t=1;const rgb=[0,0,0];
    for(const p of reference){
     const a=clamp(p.alpha*gaussianAt(p,x,y),0,.999999),w=t*a;
     for(let c=0;c<3;c++)rgb[c]+=w*p.color[c];t*=1-a;
    }
    points.push({x,y,alpha:1-t,rgb});
   }
   out.push({u,v,basis,blur,points});
  }
 }
 return out;
}
function solve(A,b,n){
 const a=A.slice(),x=b.slice();
 for(let i=0;i<n;i++){
  let pivot=i;for(let r=i+1;r<n;r++)if(Math.abs(a[r*n+i])>Math.abs(a[pivot*n+i]))pivot=r;
  if(Math.abs(a[pivot*n+i])<1e-14)return null;
  if(pivot!==i){for(let j=i;j<n;j++){const t=a[i*n+j];a[i*n+j]=a[pivot*n+j];a[pivot*n+j]=t;}const t=x[i];x[i]=x[pivot];x[pivot]=t;}
  for(let r=i+1;r<n;r++){
   const f=a[r*n+i]/a[i*n+i];for(let j=i;j<n;j++)a[r*n+j]-=f*a[i*n+j];x[r]-=f*x[i];
  }
 }
 for(let i=n-1;i>=0;i--){for(let j=i+1;j<n;j++)x[i]-=a[i*n+j]*x[j];x[i]/=a[i*n+i];}
 return x;
}
function fitColor(views,shape,alpha,initial){
 const n=initial.length/3,A=new Float64Array(n*n),B=Array.from({length:3},()=>new Float64Array(n));
 let total=0;
 for(let k=0;k<views.length;k++){
  const view=views[k],b=view.basis,f=shape[k];let w=0;const target=[0,0,0];
  for(let i=0;i<f.length;i++){
   const a=f[i]*alpha;w+=a*a;
   for(let c=0;c<3;c++)target[c]+=a*view.points[i].rgb[c];
  }
  total+=w;
  for(let i=0;i<n;i++){
   for(let j=0;j<n;j++)A[i*n+j]+=w*b[i]*b[j];
   for(let c=0;c<3;c++)B[c][i]+=b[i]*target[c];
  }
 }
 const ridge=Math.max(1e-8,total*.003);
 for(let i=0;i<n;i++){A[i*n+i]+=ridge;for(let c=0;c<3;c++)B[c][i]+=ridge*initial[i*3+c];}
 const solved=B.map(b=>solve(A,b,n));if(solved.some(x=>!x))return initial;
 const result=initial.slice();
 for(let i=0;i<n;i++)for(let c=0;c<3;c++)result[i*3+c]=clamp(solved[c][i],i===0?0:-.99,i===0?1:.99);
 return result;
}
function loss(views,shape,alpha,coeff){
 let error=0,energy=0;
 for(let v=0;v<views.length;v++){
  const view=views[v],color=evaluate(coeff,view.basis);
  for(let i=0;i<view.points.length;i++){
   const p=view.points[i],a=alpha*shape[v][i];error+=(a-p.alpha)**2;
   energy+=p.alpha**2;
   for(let c=0;c<3;c++){error+=(a*color[c]-p.rgb[c])**2;energy+=p.rgb[c]**2;}
  }
 }
 return error/Math.max(1e-12,energy);
}
function shapeOf(views,cov){
 return views.map(view=>{
   const p=projectedCovariance(cov,view.u,view.v,view.blur);
   return Float64Array.from(view.points,q=>p.compensation*gaussianAt({...p,x:0,y:0},q.x,q.y));
 });
}
export function fitGaussianRadiance(data,indices,base){
 // Bounded deterministic local CPU workload; high reduction groups retain
 // the baseline rather than silently truncating source coverage.
 if(indices.length<2||indices.length>128)return {...base,fit:{status:'baseline-group-size'}};
 const children=Array.from(indices,i=>row(data,i,base.center)),views=makeViews(children,base),initial=coefficients(base);
 let best={scale:1,alpha:base.alpha,coeff:initial,loss:loss(views,shapeOf(views,base.covariance),base.alpha,initial)};
 const baselineLoss=best.loss;
 for(const scale of [.8,1,1.25,1.5]){
  const cov=base.covariance.map(x=>x*scale*scale),shape=shapeOf(views,cov);
  let xy=0,xx=0;
  for(let v=0;v<views.length;v++)for(let i=0;i<views[v].points.length;i++){xy+=shape[v][i]*views[v].points[i].alpha;xx+=shape[v][i]**2;}
  const a=clamp(xy/Math.max(xx,1e-20),0,.999999);
  for(const alpha of [base.alpha,a,clamp(a*1.15,0,.999999)]){
   const coeff=fitColor(views,shape,alpha,initial),error=loss(views,shape,alpha,coeff);
   if(Number.isFinite(error)&&error<best.loss-1e-10)best={scale,alpha,coeff,loss:error};
  }
 }
 const harmonics=[];let i=3;
 for(const size of bands.slice(0,base.harmonics.length)){harmonics.push(Float32Array.from(best.coeff.slice(i,i+size)));i+=size;}
 return {...base,covariance:base.covariance.map(x=>x*best.scale*best.scale),scale:base.scale.map(x=>x*best.scale),
   color:best.coeff.slice(0,3),alpha:best.alpha,harmonics,fit:{status:best.loss<baselineLoss?'fitted':'baseline',baselineLoss,loss:best.loss,directions:defaultDirections.length,filters:2}};
}
