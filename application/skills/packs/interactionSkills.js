import { compileInteractionIntent, recompileBehaviorCommand, executeBehaviorCommand, verifyBehaviorCommand } from '../../../modules/world/runtime/behavior/BehaviorCompiler.js';
import { recordInteractionEvidence } from '../../../modules/world/verification/InteractionEvidence.js';
import { meta, string } from '../skillPrimitives.js';

const recordBehaviorEvidence = (runtime, command, result, source) => {
  const verification=verifyBehaviorCommand(command,result);
  const targetId=command.capability==='PLACE' ? command.supportId : command.targetId;
  recordInteractionEvidence(runtime,{targetId,capability:command.capability,verified:verification.verified===true,source,partName:result?.partName,commandId:command.commandId,result});
  return verification;
};

import { WorldCommands } from '../../../modules/world/runtime/WorldCommands.js';

export function registerInteractionSkills(add,runtime) {
  const queries = runtime.queries;
  const commands = runtime.commands ||= new WorldCommands(runtime);
  if (!queries) throw new TypeError('registerInteractionSkills requires runtime.queries');
  if (!commands) throw new TypeError('registerInteractionSkills requires runtime.commands');
  add('carryTogether',{...meta('短距离搬运动态物体。先走到物体旁，双人需相对站立。dx、dz 为水平位移（米），最长 4 米。可指定近等高固定 supportId；指定时，真实落稳并与该支撑接触才成功。握点为几何采样，不是手指力学。',['world.write','physics.read'],['actorId','targetId','dx','dz'],{
    actorId:string,partnerId:string,targetId:string,dx:{type:'number'},dz:{type:'number'},supportId:string
  }),batchable:false,mutates:true},async(a,{context}={})=>{
    const result=await commands.carryTogether({...a,signal:context?.signal});
    recordInteractionEvidence(runtime,{targetId:a.targetId,capability:'CARRY',verified:result.verified,source:'body-carry',result});
    return result;
  });
  add('approachAndInteract', { ...meta('具身 open/close 的首选单一工具：若 actorId/targetId/action 已知，应直接调用本工具，不要先调用 listObjects/findInteractionPose/navigateTo。内部完成交互位搜索、真实 navigate、距离/物理视线/action-sweep 二次验证，再请求 motor target 并等待 live joint completion。只有 status=action-completed 且 targetReached=true/settled=true 才表示动作最终完成；STALL 返回 action-failed，TIMEOUT 返回 action-unverified。整个任务是一个 mutation。', ['world.write','spatial.read','physics.read'], ['actorId','targetId','action'], { actorId:string, targetId:string, action:{type:'string',enum:['open','close']}, partName:string, speed:{type:'number',exclusiveMinimum:0,maximum:8} }), batchable:false, mutates:true }, async (a) => {
    const command=compileInteractionIntent({id:`direct-${a.action}`,actorId:a.actorId,targetId:a.targetId,capability:a.action},{worldRevisionId:runtime.currentWorldRevision?.revision?.id});
    const result=await commands.approachAndInteract(a.actorId,a.targetId,a.action,{partName:a.partName,speed:a.speed});
    recordBehaviorEvidence(runtime,command,result,'approachAndInteract');
    return result;
  });
  add('executeBehaviorCommand', { ...meta('执行 typed RuntimeCommand：宿主从意图重编命令，不采信传入的验收字段。旧 OPEN/CLOSE/PICKUP/PLACE/SWITCH 保持原语义。其它已发现能力指定精确 name/source/partName 和 args，由相同 Scene Job 执行与验收。', ['world.write','spatial.read','physics.read'], ['command'], { command:{type:'object'} }), batchable:false, mutates:true,manualMutation:true }, async (a,{registry,context}) => {
    const command=recompileBehaviorCommand(a.command);
    if(command.invocation){
      const result=await executeBehaviorCommand(runtime,command,{invokeRegistered:async interaction=>{
        // Reuse the existing owner Skill authorization, cancellation and Job.
        // Restricted actor MCP roles do not expose either owner Skill.
        if(!registry.get('interactScene'))throw Object.assign(new Error('Scene executor unavailable'),{code:'BEHAVIOR_EXECUTOR_UNAVAILABLE'});
        const response=await registry.invoke('interactScene',{interaction},context);
        if(!response.success)throw Object.assign(new Error(response.error.message),{code:response.error.code});
        return response.result;
      }});
      // Scene owns proof. Do not create a duplicate receipt with a different source.
      return {...result,behaviorCommand:command};
    }
    const run=async()=>{
      const result=await executeBehaviorCommand(runtime,command);
      const verification=recordBehaviorEvidence(runtime,command,result,'executeBehaviorCommand');
      return {...result,behaviorCommand:command,verification};
    };
    return !context.skipHistory&&runtime.mutate
      ? runtime.mutate('skill:executeBehaviorCommand',run,{source:context.actor||'agent',skill:'executeBehaviorCommand',input:a})
      : run();
  });
  add('getArticulationStatus', meta('读取 articulated object 的 live joint 状态：当前 coordinate、requestedAction、verifiedAction，以及 moving/completed/failed/unverified observer 结果。STALL 若当前 physics backend 提供 contact evidence，会附 blockerCandidates；它表示失败时正在接触，不证明唯一因果。不会把 motor request 当成完成。', ['world.read','physics.read'], ['id'], { id:string, partName:string }), (a) => queries.articulationStatus(a.id,a.partName));
  add('approachAndPickup', { ...meta('具身 pickup：若 actorId/targetId 已知，应直接调用本工具，不要先调用 listObjects/findInteractionPose/navigateTo。Agent 先走到固定 1.5m 交互位并复核当前 physics scene-query LOS，再对对象到 hold anchor 做 shape-sweep；成功后记录 heldBy 并以 kinematic anchor 携带。不是 grasp force verification。', ['world.write','spatial.read','physics.read'], ['actorId','targetId'], { actorId:string, targetId:string, speed:{type:'number',exclusiveMinimum:0,maximum:8} }), batchable:false, mutates:true }, async (a) => {
    const command=compileInteractionIntent({id:'direct-pickup',actorId:a.actorId,targetId:a.targetId,capability:'PICKUP'},{worldRevisionId:runtime.currentWorldRevision?.revision?.id});
    const result=await commands.approachAndPickup(a.actorId,a.targetId,{speed:a.speed});
    recordBehaviorEvidence(runtime,command,result,'approachAndPickup');
    return result;
  });
  add('approachAndPlace', { ...meta('具身 place 的首选单一工具：若 actorId/supportId 已知且 Agent 已持物，应直接调用本工具，不要先调用 listObjects/findInteractionPose/navigateTo。被放置物由 actor 当前 held ownership 自动推导，不要传 held object id。supportId 是接收物体的支撑对象 ID（例如 table_01）；surfaceId 只是该支撑对象 Manifest 中可选的 surface 名（例如 top），绝不是对象 ID。内部完成 carry-aware approach、当前 physics backend 的 shape-cast release、Dynamic settle 与 ON/SUPPORTS post-condition。只有 status=placed 且 supportVerified=true 才表示最终放置成功。', ['world.write','spatial.read','physics.read'], ['actorId','supportId'], { actorId:{type:'string',description:'持有物体的 Agent ID，例如 agent_01'}, supportId:{type:'string',description:'接收放置物的支撑对象 ID，例如 table_01；不要填 cup_01'}, surfaceId:{type:'string',description:'可选 surface 名，例如 top；不要填对象 ID'}, speed:{type:'number',exclusiveMinimum:0,maximum:8} }), batchable:false, mutates:true }, async (a) => {
    const command=compileInteractionIntent({id:'direct-place',actorId:a.actorId,supportId:a.supportId,capability:'PLACE'},{worldRevisionId:runtime.currentWorldRevision?.revision?.id});
    const result=await commands.approachAndPlace(a.actorId,a.supportId,{surfaceId:a.surfaceId,speed:a.speed});
    recordBehaviorEvidence(runtime,command,result,'approachAndPlace');
    return result;
  });
  add('dropHeld', { ...meta('释放 Agent 当前 kinematic-anchor held object，恢复其原始 Physics body type。', ['world.write','physics.read'], ['actorId'], { actorId:string }), batchable:false, mutates:true }, (a) => commands.dropHeld(a.actorId));
  add('getCarryStatus', meta('读取 Agent 当前 held-object ownership；held 只表示 kinematic-anchor attachment，不等于 graspVerified。', ['world.read','physics.read'], ['actorId'], { actorId:string }), (a) => queries.carryStatus(a.actorId));
}
