// Export measured evidence together with the exact immutable asset.
// The runtime checks every page hash and the complete cut topology.
export function makeGaussianOpticalProfile(report,selection,manifest){
 const rows=report.variants[selection.selected].rows,nodes=new Map();
 function visit(n){nodes.set(n.id,n);n.children.forEach(visit);}
 manifest.roots.forEach(visit);
 function uniform(level){const out=[];function walk(n,d){if(d>=level||!n.children.length)out.push(n.id);else n.children.forEach(c=>walk(c,d+1));}manifest.roots.forEach(n=>walk(n,0));return out;}
 return {schema:'agentscape.gaussian-optical.v1',width:report.camera.width,height:report.camera.height,sourceHash:report.sourceHash,
   aggregation:selection.selected,views:report.views.map(v=>{
     const measured=rows.filter(r=>r.viewId===v.id);
     return {id:v.id,position:v.position,target:v.target,up:v.up??[0,1,0],fov:v.fov??55,near:v.near??.1,far:v.far??1000,
       referenceHash:measured[0].referenceHash,cuts:measured.map(r=>({count:r.count,mae:r.metrics.foreground.mae,ssim:r.metrics.crop.ssim,
         fullMAE:r.metrics.full.mae,pages:(r.cutIds??uniform(r.level)).map(id=>({id,sha256:nodes.get(id).page.sha256}))}))};
   })};
}
