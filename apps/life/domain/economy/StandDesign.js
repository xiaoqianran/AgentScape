import {assetManifests} from '../../../../modules/asset/registry/manifests/index.js';

// Only trusted portable forms supply dimensions. All distances are in metres.
export const forms=['life_cushion','life_satchel'];
const h=.77,t=.05;

// A front opening is mandatory. Symmetric side rails are added as a pair.
export const edgeCounts=[0,1,3];
export function selectEdges({retain,access}){
  const count=edgeCounts.find(n=>n>=retain&&4-n>=access);
  if(count===undefined)throw Error('LIFE_CONFLICTING_ACCESS');
  return count;
}

// Keep the approach edge open. Rails sit outside the usable surface.
// Split each axis into the fewest bays with at most 24 cm of overhang.
export function composeSupport(width,depth,loadHeight,loadBreadth,box,edges=loadHeight>loadBreadth?3:0){
  if(![width,depth,loadHeight,loadBreadth].every(n=>Number.isFinite(n)&&n>=.1&&n<=2))
    throw Error('LIFE_INVALID_SPAN');
  const r=.02;
  if(!edgeCounts.includes(edges))throw Error('LIFE_INVALID_EDGES');
  const guard=edges>0;
  const w=width+(edges===3?2*r:0),d=depth+(guard?r:0);
  const offset=guard?-r/2:0;
  box('top',[0,h-t/2,offset],[w,t,d],'#bd8554');
  function supports(span){
    const count=Math.max(2,Math.ceil(span/.48));
    return Array.from({length:count},(_,i)=>span*((i+.5)/count-.5));
  }
  const xs=supports(w),zs=supports(d);
  for(const [i,x] of xs.entries()){
    for(const [j,z] of zs.entries())
      box('leg_'+i+'_'+j,[x,(h-t)/2,z+offset],[t,h-t,t],'#38555a');
    // Join long rows below the deck, between the legs.
    for(let j=1;j<zs.length&&d>.6;j++)
      box('tie_'+i+'_'+j,[x,h/3,(zs[j]+zs[j-1])/2+offset],[t,t,zs[j]-zs[j-1]-t],'#38555a');
  }
  if(guard){
    const lip=Math.min(.10,loadHeight/4),y=h+lip/2;
    if(edges===3)for(const side of [-1,1])
      box(side<0?'left':'right',[side*(width+r)/2,y,0],[r,lip,depth],'#bd8554');
    box('back',[0,y,-(depth+r)/2],[w,lip,r],'#bd8554');
  }
}

export function standRecipe(form,turn=false,legacy=false,edges){
  if(!forms.includes(form))throw Error('LIFE_UNKNOWN_FORM');
  const [x,y,z]=assetManifests[form].physics.colliders[0].halfExtents;
  // After a turn, reserve the full swept footprint instead of axis-aligned extents.
  const radius=Math.hypot(x,z);
  const w=turn?2*radius+.24:2*x+.14,d=turn?w:2*z+.14;
  const parts=[];
  const box=(id,position,size,color)=>parts.push({id,position,geometry:{type:'box',size},material:{color}});
  if(!legacy)composeSupport(w,d,2*y,2*Math.min(x,z),box,edges);
  else {
    box('top',[0,h-t/2,0],[w,t,d],'#bd8554');
    // Narrow loads use a centre post with a foot. Deep loads need wider support.
    if(d<w*.75){
      box('post',[0,h/2,0],[.09,h-2*t,.09],'#38555a');
      box('foot',[0,t/2,0],[w*.85,t,d],'#38555a');
    }else{
      for(const side of [-1,1])box(side<0?'left':'right',[side*w*.37,(h-t)/2,0],[t,h-t,d*.85],'#38555a');
    }
  }
  return {schema:'agentscape.asset-recipe',schemaVersion:1,id:(legacy?'stand/':'support/')+form+(turn?'_turn':'')+(edges===undefined?'':'_e'+edges),parts,
    capabilities:{level:'physical',surfaces:[{id:'seat',localPosition:[0,h,0],size:[w,d]}],
      physics:{body:'fixed',mass:4,friction:.6,colliders:parts.map(p=>({
        shape:'box',halfExtents:p.geometry.size.map(n=>n/2),translation:p.position
      }))}}};
}

// A resident can reuse a design they made or independently reproduced.
// Only a verified same-form design can skip the narrow prototype.
export function prototypes(goods,maker,form,edges){
  const prior=goods.findLast(g=>g.design?.form===form&&g.design.edges===edges&&
    (g.maker===maker||g.buyer===maker&&g.observed&&g.practice.length===2));
  return prior?.design.turn?[true]:[false,true];
}
