// A measured image-quality profile is evidence for a finite set of
// camera poses, not a bound for interpolated views or arbitrary scenes.
const fail=code=>Object.assign(new Error(code),{code});
const point=p=>Array.isArray(p)&&p.length===3&&p.every(Number.isFinite);
const digest=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const norm=v=>{const n=Math.hypot(...v);return n>1e-12?v.map(x=>x/n):null;};
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const near=(a,b,t=1e-6)=>a.length===b.length&&a.every((v,i)=>Math.abs(v-b[i])<=t);
function frame(position,target,up){
 const direction=norm(target.map((v,i)=>v-position[i]));if(!direction)return null;
 const right=norm(cross(direction,up));if(!right)return null;
 return {direction,up:cross(right,direction)};
}
export function parseGaussianOpticalProfile(raw,roots,nodes){
 if(raw==null)return null;
 if(raw.schema!=='agentscape.gaussian-optical.v1'||!Number.isSafeInteger(raw.width)||!Number.isSafeInteger(raw.height)||
  raw.width<1||raw.height<1||raw.width*raw.height>1920*1080||!Array.isArray(raw.views)||raw.views.length<1||raw.views.length>16||
  !digest(raw.sourceHash)||typeof raw.aggregation!=='string')throw fail('GAUSSIAN_OPTICAL_PROFILE_INVALID');
 const views=[],ids=new Set();
 for(const v of raw.views){
  if(typeof v.id!=='string'||!v.id||v.id.length>64||ids.has(v.id)||!point(v.position)||!point(v.target)||!point(v.up)||
    !Number.isFinite(v.fov)||v.fov<=0||v.fov>=180||!Number.isFinite(v.near)||v.near<=0||!Number.isFinite(v.far)||v.far<=v.near||
    !digest(v.referenceHash)||!Array.isArray(v.cuts)||!v.cuts.length||v.cuts.length>12)throw fail('GAUSSIAN_OPTICAL_VIEW_INVALID');
  const pose=frame(v.position,v.target,v.up);if(!pose)throw fail('GAUSSIAN_OPTICAL_POSE_INVALID');
  ids.add(v.id);const cuts=[];
  for(const c of v.cuts){
   if(!Array.isArray(c.pages)||!c.pages.length||c.pages.length>nodes.size||!Number.isSafeInteger(c.count)||c.count<1||
      !Number.isFinite(c.mae)||c.mae<0||c.mae>255||!Number.isFinite(c.ssim)||c.ssim< -1||c.ssim>1||
      !Number.isFinite(c.fullMAE)||c.fullMAE<0||c.fullMAE>255)throw fail('GAUSSIAN_OPTICAL_CUT_INVALID');
   const target=new Map();
   for(const p of c.pages){const n=nodes.get(p?.id);if(!n||n.page.sha256!==p.sha256||target.has(n.id))throw fail('GAUSSIAN_OPTICAL_PAGE_MISMATCH');target.set(n.id,n);}
   let visited=0,count=0;
   function complete(n){if(target.has(n.id)){visited++;count+=n.page.splatCount;return true;}return n.children.length>0&&n.children.every(complete);}
   if(!roots.every(complete)||visited!==target.size||count!==c.count)throw fail('GAUSSIAN_OPTICAL_COVERAGE_INVALID');
   cuts.push({target,count,mae:c.mae,ssim:c.ssim,fullMAE:c.fullMAE});
  }
  views.push({id:v.id,position:[...v.position],...pose,fov:v.fov,near:v.near,far:v.far,cuts});
 }
 return {width:raw.width,height:raw.height,sourceHash:raw.sourceHash,aggregation:raw.aggregation,views};
}
export function selectMeasuredGaussianCut(profile,pose,{capacity,maxMAE=12,minSSIM=.92,maxFullMAE=2}){
 if(!profile)return {status:'profile-unavailable'};
 if(!pose||pose.width!==profile.width||pose.height!==profile.height||pose.zoom!==1)return {status:'unmeasured-projection'};
 const v=profile.views.find(v=>near(v.position,pose.position)&&near(v.direction,pose.direction)&&near(v.up,pose.up)&&
  Math.abs(v.fov-pose.fov)<1e-6&&Math.abs(v.near-pose.near)<1e-6&&Math.abs(v.far-pose.far)<1e-6);
 if(!v)return {status:'unmeasured-view'};
 const eligible=v.cuts.filter(c=>c.count<=capacity&&c.mae<=maxMAE&&c.ssim>=minSSIM&&c.fullMAE<=maxFullMAE)
  .sort((a,b)=>a.count-b.count||a.mae-b.mae||b.ssim-a.ssim);
 if(!eligible.length)return {status:'measured-budget-or-quality-limited',viewId:v.id};
 const c=eligible[0];
 return {status:'measured-match',viewId:v.id,target:new Map(c.target),priority:[...c.target.values()],count:c.count,limited:0,
  maxProjectedError:null,mae:c.mae,ssim:c.ssim,fullMAE:c.fullMAE};
}
