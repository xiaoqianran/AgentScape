const fail=code=>{throw Error(code);};
const finite=v=>Number.isFinite(v);
const luma=(a,i)=>.2126*a[i]+.7152*a[i+1]+.0722*a[i+2];
// Use a fixed reference crop, not a candidate-dependent crop or a
// mostly-empty whole frame alone. Include full-frame leakage separately.
export function referenceRegion(reference,width,height,{threshold=24,padding=8,background=[16,16,16]}={}){
 if(reference.length!==width*height*4)fail('GS_METRIC_SIZE');
 let x0=width,y0=height,x1=-1,y1=-1,pixels=0;
 const mask=new Uint8Array(width*height);
 for(let i=0;i<mask.length;i++){
  let delta=0;for(let c=0;c<3;c++)delta=Math.max(delta,Math.abs(reference[i*4+c]-background[c]));
  if(delta<=threshold)continue;
  mask[i]=1;pixels++;const x=i%width,y=Math.floor(i/width);
  x0=Math.min(x0,x);y0=Math.min(y0,y);x1=Math.max(x1,x);y1=Math.max(y1,y);
 }
 if(!pixels)fail('GS_EMPTY_REFERENCE');
 return {mask,pixels,box:[Math.max(0,x0-padding),Math.max(0,y0-padding),Math.min(width,x1+padding+1),Math.min(height,y1+padding+1)]};
}
export function measureGaussianImage(reference,candidate,width,height,region){
 if(reference.length!==candidate.length||reference.length!==width*height*4||region.mask.length!==width*height)fail('GS_METRIC_SIZE');
 const stats=()=>({sum:0,sq:0,channels:0}),whole=stats(),crop=stats(),foreground=stats();
 const [x0,y0,x1,y1]=region.box;
 const add=(r,d)=>{r.sum+=d;r.sq+=d*d;r.channels++;};
 for(let p=0;p<width*height;p++){
  const x=p%width,y=Math.floor(p/width),inside=x>=x0&&x<x1&&y>=y0&&y<y1;
  for(let c=0;c<3;c++){const d=Math.abs(reference[p*4+c]-candidate[p*4+c]);add(whole,d);if(inside)add(crop,d);if(region.mask[p])add(foreground,d);}
 }
 let ssim=0,blocks=0;
 // Local luminance SSIM (non-overlapping 8x8 blocks, fixed reference crop).
 for(let y=y0;y<y1;y+=8)for(let x=x0;x<x1;x+=8){
  let n=0,a=0,b=0,aa=0,bb=0,ab=0;
  for(let j=y;j<Math.min(y+8,y1);j++)for(let i=x;i<Math.min(x+8,x1);i++){
   const k=(j*width+i)*4,r=luma(reference,k),s=luma(candidate,k);
   n++;a+=r;b+=s;aa+=r*r;bb+=s*s;ab+=r*s;
  }
  a/=n;b/=n;aa=Math.max(0,aa/n-a*a);bb=Math.max(0,bb/n-b*b);ab=ab/n-a*b;
  const c1=6.5025,c2=58.5225;
  ssim+=((2*a*b+c1)*(2*ab+c2))/((a*a+b*b+c1)*(aa+bb+c2));blocks++;
 }
 const done=s=>({mae:s.sum/s.channels,psnr:s.sq?10*Math.log10(255*255*s.channels/s.sq):null,sumAbs:s.sum});
 return {full:done(whole),crop:{...done(crop),ssim:ssim/blocks,box:region.box},foreground:{...done(foreground),pixels:region.pixels}};
}

export function compareResearchCandidates(report,{maxMAE=12,minSSIM=.92}={}){
 if(report?.schema!=='agentscape.gs-research.v1'||report.backend?.backend!=='webgpu'||report.backend.fallback||
   !Array.isArray(report.views)||!report.views.length||new Set(report.views.map(v=>v.id)).size!==report.views.length||!report.variants?.moments||!Array.isArray(report.errors)||report.errors.length||
   !finite(maxMAE)||maxMAE<0||!finite(minSSIM)||minSSIM<0||minSSIM>1)fail('GS_RESEARCH_REPORT_INVALID');
 const entries=Object.entries(report.variants);
 const baseline=report.variants.moments;
 const digest=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
 if(!digest(report.sourceHash)||!digest(baseline.leafHash)||!digest(baseline.cutHash))fail('GS_RESEARCH_HASH_INVALID');
 const decisions={};let best='moments',bestLoss=Infinity;
 const base=baseline.rows;
 const key=r=>r.viewId+':'+r.level;
 if(!Array.isArray(base)||!base.length||new Set(base.map(key)).size!==base.length||!base.every(r=>Number.isSafeInteger(r.level)&&Number.isSafeInteger(r.count)&&r.count>0))fail('GS_RESEARCH_ROWS_INVALID');
 const maxLevel=Math.max(...base.map(r=>r.level));
 for(const view of report.views){
  const rows=base.filter(r=>r.viewId===view.id),reference=rows[0]?.referenceHash;
  if(!reference||!rows.every(r=>r.referenceHash===reference)||!Array.from({length:maxLevel+1},(_,i)=>i).every(l=>rows.some(r=>r.level===l)))fail('GS_RESEARCH_VIEW_INCOMPLETE');
  if(report.requireBudgeted&&(![-1,-2].every(l=>rows.some(r=>r.level===l))||rows.filter(r=>r.level<0).some(r=>!Array.isArray(r.cutIds)||!r.cutIds.length||!Number.isSafeInteger(r.capacity)||r.count>r.capacity)))fail('GS_RESEARCH_BUDGETED_INCOMPLETE');
 }
 for(const [mode,variant] of entries){
  if(variant.leafHash!==baseline.leafHash||variant.cutHash!==baseline.cutHash||variant.rows?.length!==base.length||variant.released!==true)fail('GS_RESEARCH_INCOMPATIBLE_VARIANT');
  let nonregressing=true,improved=false,loss=0,holdouts=0;
  const regressions=[];
  for(let i=0;i<base.length;i++){
   const a=base[i],b=variant.rows[i],view=report.views.find(v=>v.id===b.viewId);
   if(!view||key(a)!==key(b)||a.count!==b.count||a.capacity!==b.capacity||JSON.stringify(a.cutIds??null)!==JSON.stringify(b.cutIds??null)||!digest(a.referenceHash)||a.referenceHash!==b.referenceHash||
     a.metrics?.foreground?.pixels!==b.metrics?.foreground?.pixels||JSON.stringify(a.metrics?.crop?.box)!==JSON.stringify(b.metrics?.crop?.box))fail('GS_RESEARCH_CUT_MISMATCH');
   const x=a.metrics,y=b.metrics;
   if(b.level===maxLevel&&(y.full.sumAbs!==0||x.full.sumAbs!==0||(report.sourceCount!=null&&b.count!==report.sourceCount)))fail('GS_RESEARCH_LEAF_REFERENCE_MISMATCH');
   if(![x.foreground.mae,y.foreground.mae,x.full.sumAbs,y.full.sumAbs,x.crop.mae,y.crop.mae,x.crop.ssim,y.crop.ssim].every(finite))fail('GS_RESEARCH_METRIC_INVALID');
   if(view.split==='holdout')holdouts++;
   const ok=y.foreground.mae<=x.foreground.mae+1e-9&&y.full.sumAbs<=x.full.sumAbs&&y.crop.mae<=x.crop.mae+1e-9&&y.crop.ssim>=x.crop.ssim-1e-9;
   if(!ok){nonregressing=false;regressions.push(key(b));}
   improved||=y.foreground.mae<x.foreground.mae-1e-9||y.full.sumAbs<x.full.sumAbs||y.crop.ssim>x.crop.ssim+1e-9;
   loss+=y.crop.mae+y.foreground.mae;
  }
  if(!holdouts)fail('GS_RESEARCH_HOLDOUT_REQUIRED');
  const accepted=nonregressing&&improved;
  decisions[mode]={accepted,nonregressing,improved,regressions,loss};
  if((mode==='moments'||accepted)&&loss<bestLoss){best=mode;bestLoss=loss;}
 }
 // Select the smallest *measured uniform frontier* meeting the policy.
 // Never extrapolate to an unmeasured view or silently call it a runtime bound.
 const policy=report.views.map(view=>{
   const rows=report.variants[best].rows.filter(r=>r.viewId===view.id&&r.level>=0).sort((a,b)=>a.count-b.count||a.level-b.level);
   if(!rows.length)fail('GS_RESEARCH_VIEW_MISSING');
   const row=rows.find(r=>r.metrics.foreground.mae<=maxMAE&&r.metrics.crop.ssim>=minSSIM)??rows.at(-1);
   return {viewId:view.id,split:view.split,level:row.level,count:row.count,mae:row.metrics.foreground.mae,ssim:row.metrics.crop.ssim,
    meetsThreshold:row.metrics.foreground.mae<=maxMAE&&row.metrics.crop.ssim>=minSSIM};
 });
 return {selected:best,decisions,policy:{maxMAE,minSSIM,views:policy,scope:'measured-views-uniform-frontiers-only'}};
}
