import { meta, string, number, vec3 } from '../skillPrimitives.js';

import { WorldCommands } from '../../../modules/world/runtime/WorldCommands.js';

export function registerSpatialSkills(add,runtime) {
  const queries = runtime.queries;
  const commands = runtime.commands ||= new WorldCommands(runtime);
  if (!queries) throw new TypeError('registerSpatialSkills requires runtime.queries');
  if (!commands) throw new TypeError('registerSpatialSkills requires runtime.commands');

  add('getBounds', meta('获取对象的世界空间包围盒。', ['spatial.read'], ['id'], { id: string }), (a) => queries.getBounds(a.id));
  add('findNearby', meta('查询对象附近的其他对象。', ['spatial.read'], ['id'], { id: string, radius: { type: 'number', minimum: 0 } }), (a) => queries.findNearby(a.id, a.radius ?? 2));
  add('raycast', meta('向场景发射射线并返回命中对象。', ['spatial.read'], ['origin', 'direction'], { origin: vec3, direction: vec3, maxDistance: { type: 'number', minimum: 0 } }), (a) => queries.raycast(a.origin, a.direction, a.maxDistance ?? 100));
  add('overlaps', meta('检查对象的空间包围盒是否与其他对象重叠；这不是 Physics contact/collision 查询。', ['spatial.read'], ['id'], { id: string, ignore: { type: 'array', items: string }, margin: number }), (a) => queries.overlaps(a.id, { ignore:a.ignore ?? [], margin:a.margin ?? 0.01 }));
  add('findSupportSurface', meta('查询目标对象的支撑面。', ['spatial.read'], ['targetId'], { targetId: string, surfaceId: string }), (a) => queries.findSupportSurface(a.targetId, a.surfaceId));
  add('findFreeSpace', meta('在支撑面上寻找无碰撞放置位置。', ['spatial.read'], ['id', 'targetId'], { id: string, targetId: string, surfaceId: string, clearance: { type: 'number', minimum: 0 } }), (a) => queries.findFreeSpace(a.id, a.targetId, { surfaceId:a.surfaceId, clearance:a.clearance }));
  add('canReach', meta('基于当前 navigation backend 与 physics backend 提供的动态障碍判断两个世界位置是否可达；与 findFreeSpace 不同，它回答连通性。', ['spatial.read'], ['start', 'end'], { start: vec3, end: vec3, maxSnapDistance: { type: 'number', minimum: 0 } }), (a) => queries.canReach(a.start, a.end, { maxSnapDistance:a.maxSnapDistance }));
  add('findPath', meta('基于当前 navigation backend 与 physics backend 提供的动态障碍计算路径、路径长度与端点吸附信息。', ['spatial.read'], ['start', 'end'], { start: vec3, end: vec3, maxSnapDistance: { type: 'number', minimum: 0 } }), (a) => queries.findPath(a.start, a.end, { maxSnapDistance:a.maxSnapDistance }));
  add('suggestNavigationActions', meta('当当前路径不可达时，基于动态障碍 provenance 做只读反事实诊断；建议是 provisional，执行真实动作后必须重新 findPath。', ['spatial.read'], ['start', 'end'], { start:vec3, end:vec3, maxSnapDistance:{type:'number',minimum:0}, maxCandidates:{type:'integer',minimum:1,maximum:8} }), (a) => queries.suggestNavigationActions(a.start, a.end, { maxSnapDistance:a.maxSnapDistance, maxCandidates:a.maxCandidates }));
  add('navigateTo', { ...meta('纯坐标导航：让 Agent Body 沿当前 navigation backend 生成的路径真实行走到明确世界坐标；当前 physics backend 必须提供 character-controller capability 来负责碰撞/台阶，返回 arrived 表示实际角色到达原始请求坐标；projected 表示只到达投影，targetReached=false；blocked/unreachable 表示未完成。若目的是靠近对象并 open/close，不要把对象中心当终点，应直接使用 approachAndInteract。', ['world.write', 'spatial.read', 'physics.read'], ['id', 'end'], { id:string, end:vec3, speed:{type:'number',exclusiveMinimum:0,maximum:8} }), batchable:false, mutates:true }, (a) => commands.navigate(a.id, a.end, { speed:a.speed }));
  add('moveForward', { ...meta('相对位移：让 Agent Body 从当前 physics 位姿沿 Runtime character yaw 的面向前方行走 distance 米（默认 0.8，对应“往前走一点”）。终点由 Runtime 计算，模型不得编造绝对坐标，也不得把 agent 自身 id 当作导航终点。status=arrived 且实际水平位移达到请求距离约 35% 以上才算完成；走不到返回 unreachable/blocked，不伪装成功。', ['world.write', 'spatial.read', 'physics.read'], ['id'], { id:string, distance:{type:'number',exclusiveMinimum:0,maximum:4}, speed:{type:'number',exclusiveMinimum:0,maximum:8} }), batchable:false, mutates:true }, (a) => commands.moveForward(a.id, { distance:a.distance, speed:a.speed }));
  add('listInteractablesNearMe', meta('回答“你旁边有哪些可交互物体”。以 actor（默认调用者）为圆心合并三层：① ObjectStore 资产对象 ② WorldAffordances 契约 ③ 环境原生 Three.js 交互（nativeInteractables，如魔女小屋门窗/座椅/摆件）。返回距离、动作、contractId 与执行入口（executeWorldAction / activateEnvironmentInteract）。大场景请把 radius 调到 8–20。不要手工串 canReach/listObjects。', ['world.read', 'spatial.read'], [], { actorId:string, radius:{type:'number',exclusiveMinimum:0,maximum:20} }), (args, execution) => queries.listInteractablesNearMe({
    actorId: args.actorId || execution?.context?.actor || null,
    radius: args.radius
  }));
  add('getLocomotionStatus', meta('读取 Agent Body 当前或最近一次 locomotion 状态。', ['world.read', 'physics.read'], ['id'], { id:string }), (a) => queries.locomotionStatus(a.id));
  add('findInteractionPose', meta('只读诊断/预览：按 Runtime 固定 1.5m 交互距离，为 Agent 与目标寻找满足当前 navigation backend 可达和 physics scene-query 视线的交互位；可选 action/partName 时排除 Agent 阻挡 articulation sweep 的位姿。若目标是实际走过去并 open/close，应直接调用 approachAndInteract，不要手工拆链。', ['spatial.read', 'physics.read'], ['actorId','targetId'], { actorId:string, targetId:string, action:{type:'string',enum:['open','close']}, partName:string }), (a) => queries.findInteractionPose(a.actorId, a.targetId, { action:a.action, partName:a.partName }));
  add('getNavigationStatus', meta('读取 NavMesh 派生状态、构建版本与 Agent 导航配置。', ['spatial.read']), () => queries.navigationStatus());
  add('listObservedEntities', meta('列出 Generated World 中仅用于感知/导航的语义实例证据；这些实例不是 ObjectStore 对象，也不代表可抓取、可打开或其他已验证能力。', ['world.read','spatial.read'], [], { label:string }), (a) => queries.listObservedEntities({ label:a.label }));
  add('getObservedEntity', meta('读取一个 Generated World 语义实例的观测证据；返回值仍不是 executable Object。', ['world.read','spatial.read'], ['id'], { id:string }), (a) => queries.observedEntity(a.id));
  add('planAssetNearObservedEntity', meta('为已注册资产规划一个靠近 Generated World 观测实例、且经当前 Physics Environment 碰撞预检通过的位置。这里只规划，不实例化；真正生成对象仍必须调用 spawnAsset。', ['asset.read','world.read','spatial.read'], ['assetId','id'], { assetId:string, id:string, distance:{type:'number',minimum:0}, maxDistance:{type:'number',minimum:0} }), (a) => queries.planAssetNearObservedEntity(a.assetId, a.id, { distance:a.distance, maxDistance:a.maxDistance }));
  add('findObservedEntityApproach', meta('为 Generated World 观测实例寻找 Recast 可达的附近位置。语义中心只是感知证据，可能落在物体几何内；此工具只返回导航 approach，不把观测实例提升为 Runtime Object。', ['world.read','spatial.read'], ['id','start'], { id:string, start:vec3, maxSnapDistance:{type:'number',minimum:0} }), (a) => queries.findObservedEntityApproach(a.id, a.start, { maxSnapDistance:a.maxSnapDistance }));
  add('listRelations', meta('查询 ON、NEAR、INSIDE 等语义空间关系。', ['spatial.read'], [], { subject: string, predicate: string, object: string }), (a) => queries.listRelations(a));
  add('describeObjectRelations', meta('查询一个对象的全部语义空间关系。', ['spatial.read'], ['id'], { id: string }), (a) => queries.describeObjectRelations(a.id));
}
