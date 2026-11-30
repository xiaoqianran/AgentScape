import {meta,string,number,vec3} from '../skillPrimitives.js';

const quaternion={type:'array',items:number,minItems:4,maxItems:4};
const integer={type:'integer',minimum:1,maximum:128};
const bool={type:'boolean'};

export function registerAgentSkills(add,runtime){
  if(!runtime.agents)return;
  add('listAgents',meta('列出当前同一个 WorldRuntime 中所有智能体：位置、朝向、导航状态和持物状态。多个 Agent 共用同一物理与导航世界。',['world.read']),()=>runtime.agents.list());
  add('spawnAgent',{...meta('在当前世界生成一个具备真实 Kinematic Physics 与 Recast 导航能力的智能体。最多 64 个；返回新 Agent ID。',['world.write'],[],{id:string,position:vec3,quaternion,scale:number}),batchable:false,mutates:true},a=>runtime.agents.spawn(a));
  add('removeAgent',{...meta('移除一个空手的智能体；如果它正持有物体，必须先 dropHeld。',['world.write'],['id'],{id:string}),batchable:false,mutates:true},a=>runtime.agents.remove(a.id));
  add('observeNearby',meta('具身局部感知：从指定 Agent 的眼睛位置按半径、水平/垂直视场角筛选对象，再用当前 Physics scene-query 射线验证真实遮挡。默认只返回可见对象；includeOccluded 可返回遮挡者证据。不是语义猜测，也不会把视觉对象提升为可交互物理对象。',['world.read','spatial.read'],[],{
    actorId:string,radius:{type:'number',minimum:.25,maximum:50},
    horizontalFov:{type:'number',minimum:1,maximum:360},verticalFov:{type:'number',minimum:1,maximum:180},
    maxResults:integer,includeOccluded:bool
  }),(a,execution)=>runtime.agents.observe(a.actorId||execution?.context?.actor||null,a));
  add('getAgentVisibility',meta('检查一个 Agent 是否能在当前视距和视场内真实看见目标；返回物理射线遮挡者。',['world.read','spatial.read'],['actorId','targetId'],{
    actorId:string,targetId:string,radius:{type:'number',minimum:.25,maximum:50},
    horizontalFov:{type:'number',minimum:1,maximum:360},verticalFov:{type:'number',minimum:1,maximum:180}
  }),(a)=>runtime.agents.canSee(a.actorId,a.targetId,a));
}
