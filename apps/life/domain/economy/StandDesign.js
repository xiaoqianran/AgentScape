import {assetManifests} from '../../../../modules/asset/registry/manifests/index.js';

// Only trusted portable forms supply dimensions. All distances are in metres.
export const forms=['life_cushion','life_satchel'];
export function standRecipe(form,turn=false){
  if(!forms.includes(form))throw Error('LIFE_UNKNOWN_FORM');
  const [x,,z]=assetManifests[form].physics.colliders[0].halfExtents;
  // After a turn, reserve the full swept footprint instead of axis-aligned extents.
  const radius=Math.hypot(x,z);
  const w=turn?2*radius+.24:2*x+.14,d=turn?w:2*z+.14,h=.77,t=.05;
  const parts=[];
  const box=(id,position,size,color)=>parts.push({id,position,geometry:{type:'box',size},material:{color}});
  box('top',[0,h-t/2,0],[w,t,d],'#bd8554');
  // Narrow loads use a centre post with a foot. Deep loads need wider support.
  if(d<w*.75){
    box('post',[0,h/2,0],[.09,h-2*t,.09],'#38555a');
    box('foot',[0,t/2,0],[w*.85,t,d],'#38555a');
  }else{
    for(const side of [-1,1])box(side<0?'left':'right',[side*w*.37,(h-t)/2,0],[t,h-t,d*.85],'#38555a');
  }
  return {schema:'agentscape.asset-recipe',schemaVersion:1,id:'stand/'+form+(turn?'_turn':''),parts,
    capabilities:{level:'physical',surfaces:[{id:'seat',localPosition:[0,h,0],size:[w,d]}],
      physics:{body:'fixed',mass:4,friction:.6,colliders:parts.map(p=>({
        shape:'box',halfExtents:p.geometry.size.map(n=>n/2),translation:p.position
      }))}}};
}

// A resident can reuse a design they made or independently reproduced.
// Only a verified same-form design can skip the narrow prototype.
export function prototypes(goods,maker,form){
  const prior=goods.findLast(g=>g.design?.form===form&&
    (g.maker===maker||g.buyer===maker&&g.observed&&g.practice.length===2));
  return prior?.design.turn?[true]:[false,true];
}
