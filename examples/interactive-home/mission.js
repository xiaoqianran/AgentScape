import { rooms } from './home.js';

export async function runMission(home, report=()=>{}) {
  const {api,posture,lamp,bulb}=home, actor='helper', searched=[];
  async function command(input) {
    const job=api.interact({actor,...input}), end=await api.waitJob(job.id);
    if(end.status!=='succeeded') throw Error((input.name??input.action)+': '+JSON.stringify(end.result?.diagnostics??end));
    return end.result;
  }
  const walk = position=>command({action:'navigate',position});
  const invoke=(name,target,source,args={})=>command({action:'invoke',name,target,source,args});
  const demand=(ok,reason)=>{if(!ok)throw Error(reason);};
  // The map contains inspection points, not the cup location. Never query a hidden cup ID.
  async function inspectRoom(room) {
    const [x,z]=rooms[room]; await walk([x,0,z+2.8]); await walk([x,0,z+1.85]);
    const obs=api.observeAgents({actorIds:[actor],view:'actor',radius:2.7}).observations[0];
    demand(obs?.status==='observed','Actor perception unavailable');
    searched.push(room);
    const item=obs.observations.find(item=>item.label==='Blue cup'&&item.visibility==='visible');
    report(room+': '+(item?'found blue cup':'not visible')); return item;
  }
  const opened=await command({action:'open',target:'cupboard',partName:'door'});
  demand(opened.verification?.status==='verified'||opened.value?.physicsVerified===true,'Cupboard motion unverified');
  const door=api.inspect('cupboard').actions.find(a=>a.partName==='door'&&a.state)?.state;
  demand(Number.isFinite(door?.coordinate)&&Math.abs(door.coordinate+1.35)<.08,'Cabinet door did not reach its open angle');
  report('Cupboard opened');
  const cup=await inspectRoom('kitchen')??await inspectRoom('living');
  if(!cup) return {status:'not-found',searched};
  await walk([cup.position[0],0,cup.position[2]+.78]);
  await invoke('pickup',cup.id,'native-physics');
  await walk([2,0,-.9]);
  const placed=await invoke('place','study-desk','native-physics',{surfaceId:'top'});
  const onDesk=()=>api.verify([{id:'on-desk',kind:'relation-exists',subject:cup.id,predicate:'ON',object:'study-desk',surfaceId:'top'}]).value.checks[0];
  demand(placed.value?.support?.contactVerified===true&&onDesk().verified,'Desk solver contact unverified');
  report('Cup resting on study desk');
  await walk([-2,0,-.95]);
  const at=api.observeAgents({actorIds:[actor],view:'actor',radius:2}).observations[0]?.origin;
  demand(at&&Math.hypot(at[0]-bulb.position.x,at[2]-bulb.position.z)<1.15,'Kitchen switch out of reach');
  await invoke('turnOff','kitchen-lamp','project');
  demand(lamp.read().powered===false&&!bulb.visible,'Light did not turn off');
  report('Kitchen light off');
  await walk(posture.approachPosition()); await invoke('sit','living-seat','project');
  const seated=posture.read(),support=onDesk();
  demand(seated.posture==='seated'&&seated.evidence?.supported===true&&support.verified,'Final state unverified');
  report('Seated in living room');
  return {status:'verified',searched,deskEvidence:support.evidenceKind,lightOn:bulb.visible,
    seat:seated.seatId,posture:seated.posture,seatEvidence:seated.evidence};
}
