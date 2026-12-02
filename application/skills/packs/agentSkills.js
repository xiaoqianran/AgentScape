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
  add('observeAgents',meta('在同一次同步空间快照上批量感知多个 Agent；最多 16 个，且 actorIds.length * maxResults 不得超过 512。每个角色仍独立验证视场与物理射线。',['world.read','spatial.read'],['actorIds'],{
    actorIds:{type:'array',items:string,minItems:1,maxItems:16,uniqueItems:true},radius:{type:'number',minimum:.25,maximum:50},
    horizontalFov:{type:'number',minimum:1,maximum:360},verticalFov:{type:'number',minimum:1,maximum:180},
    maxResults:integer,includeOccluded:bool
  }),a=>runtime.queries.observeAgents(a.actorIds,a));
  add('listPortals',meta('列出当前世界显式声明的传送门方向、入口位置、出口位置与入口半径。普通导航不会自动瞬移。',['world.read','spatial.read']),()=>runtime.queries.listPortals());
  add('planPortalRoute',meta('只读规划步行和显式传送门的组合路线，可跨越普通导航无法连接的区域。返回有序 walk/portal 段和导航快照版本；不移动角色，执行前仍需逐段重新验证。',['world.read','spatial.read','physics.read'],['actorId','position'],{actorId:string,position:vec3,maxQueries:integer}),(a,execution)=>runtime.queries.planPortalRoute(a.actorId,a.position,{maxQueries:a.maxQueries,signal:execution?.context?.signal}));
  add('traversePortal',{...meta('角色抵达已声明的入口后显式穿越传送门。必须空手、停止移动、入口视线畅通，出口经导航与物理碰撞验证。不表示步行，也不可传入任意坐标。',['world.write','spatial.read','physics.read'],['actorId','portalId'],{actorId:string,portalId:string}),mutates:true,manualMutation:true,batchable:false},(a,execution)=>runtime.commands.traversePortal(a.actorId,a.portalId,{signal:execution.context.signal}));
  add('getAgentVisibility',meta('检查一个 Agent 是否能在当前视距和视场内真实看见目标；返回物理射线遮挡者。',['world.read','spatial.read'],['actorId','targetId'],{
    actorId:string,targetId:string,radius:{type:'number',minimum:.25,maximum:50},
    horizontalFov:{type:'number',minimum:1,maximum:360},verticalFov:{type:'number',minimum:1,maximum:180}
  }),(a)=>runtime.agents.canSee(a.actorId,a.targetId,a));
}
