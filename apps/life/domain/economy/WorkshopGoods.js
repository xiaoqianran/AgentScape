import {edgeCounts,forms,standRecipe} from './StandDesign.js';
export {forms};
// Previous saves keep their chairs. Only local geometry can enter the projection.
export const racks=[16,12,16,12];
const standId=(index,form,turn,edges,legacy=false)=>'workshop_stand_'+(legacy?'':edges===undefined?'v2_':'e'+edges+'_')+index+'_'+form+(turn?'_turn':'');
export const stands=Object.fromEntries(racks.flatMap((_,i)=>forms.flatMap(form=>
  [false,true].flatMap(turn=>[
    [standId(i,form,turn,undefined,true),{form,turn,legacy:true}],
    ...[undefined,...edgeCounts].map(edges=>[standId(i,form,turn,edges),{form,turn,edges}])
  ]))));
export const displayAssets=Object.fromEntries([...Object.keys(stands).map(id=>[id,'stand']),...racks.flatMap((_,i)=>[
  ['workshop_seat_'+i,'chair'],...forms.map(asset=>[asset+'_'+i,asset])
])]);
export function onSeat(scene,id,seat){
  return scene.verify([{id:'delivery',kind:'relation-exists',subject:id,predicate:'ON',object:seat}]).verification.status==='verified';
}

export async function deliverGood(scene,state,order,form,act,design,direct=false){
  const {owner:maker,worker:buyer,product,request:{need}}=order;
  const goods=state.goods??=[],index=goods.length,x=racks[index];
  if(!x||!forms.includes(form))throw Error('LIFE_DISPLAY_UNAVAILABLE');
  const id=form+'_'+index,seat=standId(index,form,design.turn,design.edges);
  for(const [name,asset,position] of [[seat,standRecipe(form,design.turn,false,design.edges),[x,0,index<2?-1.6:5.2]],[id,'builtin://'+form,[14,1.11,-1.25]]]){
    const added=await scene.addModel({id:name,asset,transform:{position,...(name===seat&&index>=2?{quaternion:[0,1,0,0]}:{})},level:'physical'});
    if(added.status!=='succeeded')throw Error('LIFE_GOOD_SPAWN_FAILED');
  }

  const walk=(actor,x,z)=>act(actor,{action:'navigate',position:[x,0,z]});
  const demonstrate=async actor=>{
    const take=await act(actor,{action:'pickup',target:id});
    const put=await act(actor,{action:'place',target:seat,surfaceId:'seat'});
    if(!onSeat(scene,id,seat))throw Object.assign(Error('LIFE_GOOD_UNSUPPORTED'),{code:'LIFE_GOOD_UNSUPPORTED'});
    return [take.jobId,put.jobId];
  };
  // Approach from the aisle facing the workbench, outside the carry path.
  const center=x>14?15:13;
  if(index<2){
    if(!direct)await walk(buyer,center,4.4);
    await walk(buyer,center,1.65);
  }else{
    if(!direct)await walk(buyer,x>14?12:16,6);
    await walk(buyer,14,5.6);
  }
  const demo=await demonstrate(maker);
  const view=scene.observeAgents({actorIds:[buyer],view:'actor'}).observations[0];
  const observed=view?.actorId===buyer&&view.status==='observed'&&view.view==='actor'&&
    [maker,id,seat].every(target=>view.observations.some(o=>o.id===target&&o.visibility==='visible'&&Number.isFinite(o.distance)));
  await walk(maker,x>14?13:15,.7);
  const learned=goods.some(g=>g.buyer===buyer&&displayAssets[g.id]===form&&g.practice.length===2);
  const practice=observed||learned?await demonstrate(buyer):[];
  // Store one actual spare after the owner demonstrates safe handling.
  const packed=form==='life_satchel'&&practice.length===2&&state.raw.零件>0;
  if(packed)state.raw.零件--;
  goods.push({design,id,seat,product,need,buyer,maker,demo,practice,observed,learned,packed});
}