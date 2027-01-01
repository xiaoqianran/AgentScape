import {loadRatio} from './BodyController.js';
import {PassageTraffic} from './PassageTraffic.js';
import {MovementGoal} from './MovementGoal.js';

export const DEFAULT_WAYPOINT_TOLERANCE = 0.18;

const finiteVec3 = (value) => Array.isArray(value) && value.length === 3 &&
  Number.isFinite(value[0]) && Number.isFinite(value[1]) && Number.isFinite(value[2]);
const round = (value) => Number(value.toFixed(4));
const roundVec3 = (value) => value.map(round);
const horizontalDistance = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]);
const cross2=(a,b)=>a[0]*b[1]-a[1]*b[0];
// Predict intersections of the two current waypoint segments, not infinite
// destination rays. The closer actor goes first; ID breaks near ties.
// Collision control still belongs to the physical character controller.
function crossingConflict(own,other,forward,minimum){
  if(!other.heading||!own.heading)return null;
  const heading=other.heading,dot=forward[0]*heading[0]+forward[1]*heading[1];
  if(dot<-.75||dot>.8)return null;
  const denominator=cross2(forward,heading);
  if(Math.abs(denominator)<.3)return null;
  const separation=[other.position[0]-own.position[0],other.position[2]-own.position[2]];
  const a=cross2(separation,heading)/denominator,b=cross2(separation,forward)/denominator;
  if(a<-.05||b<-.05||a>own.segmentLength+.05||b>other.segmentLength+.05)return null;
  const va=Math.max(.25,own.cruiseSpeed),vb=Math.max(.25,other.cruiseSpeed);
  if(a>Math.max(minimum*2,va*1.5)||b>Math.max(minimum*2,vb*1.5))return null;
  if(Math.abs(a/va-b/vb)>Math.max(.85,minimum/Math.min(va,vb)))return null;
  const yieldTo=a>b+.12||(Math.abs(a-b)<=.12&&own.id.localeCompare(other.id)>0);
  return {yieldTo,limit:Math.max(0,(a-minimum*1.2)*2)};
}
// A path follower may use a wider vertical tolerance to negotiate stairs.
const goalReached=(position,goal,tolerance)=>horizontalDistance(position,goal)<=tolerance&&Math.abs(position[1]-goal[1])<=.42;
// Terminal evidence compares the actual body origin with BOTH the requested
// coordinate and the projected endpoint, not just a route waypoint.
const arrivalReached=(position,goal,tolerance)=>finiteVec3(position)&&finiteVec3(goal)&&
  horizontalDistance(position,goal)<=tolerance&&Math.abs(position[1]-goal[1])<=DEFAULT_WAYPOINT_TOLERANCE;
// The physical target may already be met at the final horizontal point,
// even when the rasterized height differs from the physical floor.
function endpointReached(position,target,projected,stop,pathStop) {
  return arrivalReached(position,projected,pathStop) ||
    (arrivalReached(position,target,stop)&&finiteVec3(projected)&&horizontalDistance(position,projected)<=pathStop);
}
// A nearby projection can consume part of the requested stop radius.
// Finish closer to it instead of adding two tolerances.
function projectedStop(route,target,stop){
  const projected=route?.end?.snapped ?? route?.path?.at(-1);
  const offset=finiteVec3(projected)?horizontalDistance(projected,target):0;
  return offset<stop?stop-offset:stop;
}
export function arrivalEvidence(position,target,route,stop=DEFAULT_WAYPOINT_TOLERANCE) {
  const projectedTarget=route?.end?.snapped||route?.path?.at(-1)||null;
  const error=goal=>finiteVec3(position)&&finiteVec3(goal)
    ?{horizontal:round(horizontalDistance(position,goal)),vertical:round(Math.abs(position[1]-goal[1]))}:null;
  return {targetReached:arrivalReached(position,target,stop),
    projectedReached:arrivalReached(position,projectedTarget,stop),
    projectedTarget, targetError:error(target), projectedError:error(projectedTarget),
    arrivalTolerance:{horizontal:stop,vertical:DEFAULT_WAYPOINT_TOLERANCE}};
}
const yawFromQuat = ([x, y, z, w]) => Math.atan2(2 * (w * y + x * z), 1 - 2 * (y * y + z * z));
const angleDelta = (from, to) => Math.atan2(Math.sin(to - from), Math.cos(to - from));
const remainingDistance = (task, current) => {
  let distance = horizontalDistance(current, task.path[task.step]);
  for (let i = task.step + 1; i < task.path.length; i += 1) distance += horizontalDistance(task.path[i - 1], task.path[i]);
  return distance;
};

// A slowly receding target can share one more step of an already verified
// straight segment. Leave enough room to brake even at full speed. Never
// extrapolate past a waypoint or assume a turn in the new route is clear.
function forwardExtension(task, current, dt) {
  if (!current || task.replanning || task.stuck || task.step !== task.path.length - 1) return null;
  const end = task.path[task.step], target = task.goal.target;
  const distance = horizontalDistance(current, end);
  const braking = task.speed ** 2 / (2 * task.accel);
  if (distance <= task.stop + braking + task.speed * dt ||
      !arrivalReached(end, target, task.speed * .5)) return null;
  const x = (end[0] - current[0]) / distance, z = (end[2] - current[2]) / distance;
  const dx = target[0] - end[0], dz = target[2] - end[2];
  if (dx * x + dz * z <= 0 || Math.abs(dx * z - dz * x) > task.stop / 2) return null;
  return {x, z, minDot:Math.cos(Math.min(task.turn * dt, .2))};
}

function continuesForward(heading, current, point) {
  const dx = point[0] - current[0], dz = point[2] - current[2];
  const length = Math.hypot(dx, dz);
  return length > 1e-6 && dx * heading.x + dz * heading.z >= length * heading.minDot;
}

export class LocomotionSystem {
  constructor({ store, physics, navigation, events = null, nativeHeldBy=null } = {}) {
    this.store = store;
    this.physics = physics;
    this.navigation = navigation;
    this.events = events;
    this.nativeHeldBy=nativeHeldBy;
    this.navigationEpoch=0;
    this.tasks = new Map();
    this.pendingRoutes = new Map();
    this.agentPositions=new Map();
    this.requestVersions=new WeakMap();
    this.movementOwners=new WeakMap();
    this.traffic=new PassageTraffic();
  }

  async navigate(id, target, options = {}) {
    return this.#start(id, target, options, null);
  }

  // Only an already reserved movement can opt into revisable destinations.
  async follow(id, goal, options = {}) {
    if (!(goal instanceof MovementGoal) || !options.owner ||
        this.movementOwners.get(this.store.get(id))?.owner !== options.owner || !goal.active)
      throw new Error('MOVEMENT_NOT_OWNED');
    return this.#start(id, goal.target, options, goal);
  }

  #start(id, target, { speed = 2.2, accel = 8, turn = 8, replans = 1, waypointTolerance = DEFAULT_WAYPOINT_TOLERANCE, stop = waypointTolerance, timeout = 45, owner = null }, goal) {
    if (!this.store?.has(id)) throw new Error(`Object not found: ${id}`);
    if (!finiteVec3(target)) throw new Error('navigate target requires finite [3]');
    if (!Number.isFinite(speed) || speed <= 0 || speed > 8) throw new Error('navigate speed must be within (0, 8]');
    if (!Number.isFinite(accel) || accel <= 0) throw new Error('navigate accel must be > 0');
    if (!Number.isFinite(turn) || turn <= 0) throw new Error('navigate turn must be > 0');
    if (!Number.isInteger(replans) || replans < 0 || replans > 3) throw new Error('navigate replans must be within [0, 3]');
    if (!Number.isFinite(waypointTolerance) || waypointTolerance <= 0) throw new Error('navigate waypointTolerance must be > 0');
    if (!Number.isFinite(stop) || stop <= 0) throw new Error('navigate stop must be > 0');
    if (!Number.isFinite(timeout) || timeout <= 0) throw new Error('navigate timeout must be > 0');
    const record = this.store.get(id);
    if (record.manifest.type !== 'agent' || !record.manifest.actions?.includes('navigate')) throw new Error(`Object is not a navigable agent: ${id}`);
    if (record.manifest.physics?.body !== 'kinematic') throw new Error(`Navigable agent must use a kinematic body: ${id}`);
    const movementOwner=this.movementOwners.get(record);
    if(movementOwner && movementOwner.owner!==owner)
      return {status:'cancelled',id,target:[...target],reason:'LOCOMOTION_RESERVED'};
    const start = this.physics.getPosition(id);
    if (!start) throw new Error(`Physics body not available: ${id}`);

    const epoch = this.navigationEpoch;
    this.cancel(id, 'REPLACED');
    // A cancellation listener can replace the actor, take the lease, or
    // start a newer path. Never overwrite a pending promise it just created.
    if (this.isBusy(id) || this.navigationEpoch !== epoch || this.movementOwners.get(record) !== movementOwner ||
        !this.store.has(id) || this.store.get(id) !== record)
      return {status:'cancelled', id, target:[...target], reason:'REPLACED'};
    return new Promise((resolve, reject) => {
      const task = {
        id, record, owner, goal, revision:goal?.revision ?? 0, target:[...target],
        speed, accel, turn, replans, stop, waypointTolerance, timeout,
        time:0, v:0, vy:-0.5, stuck:0, grounded:null, hits:[], avoidanceCount:0,
        replanning:false, replanCount:0, replanWait:0, searches:0, resolve, reject
      };
      this.pendingRoutes.set(id, task);
      this.#plan(task, start);
    });
  }

  // At most one current lookup plus one obsolete lookup. Further edits
  // collapse into the latest target even when the path backend is stalled.
  async #plan(task, start) {
    task.lookup = null;
    if (task.searches >= 2) {
      task.queued = true;
      return;
    }
    task.queued = false;
    const {id, revision, target} = task;
    // Path identity and destination revision differ when a small correction
    // can use the same endpoint. A replacement search always gets a new token.
    const lookup = task.lookup = {target};
    task.searches++;
    let installing = false;
    try {
      const route = await this.navigation.findPath(start, target);
      if (this.pendingRoutes.get(id) !== task || task.lookup !== lookup) return;
      if (!this.store.has(id) || this.store.get(id) !== task.record)
        return this.#endPending(task, {status:'cancelled', reason:'OBJECT_REMOVED'});
      if (!this.#ownsGoal(task))
        return this.#endPending(task, {status:'cancelled', reason:'MOVEMENT_CONTROL_LOST'});
      if (task.goal && task.goal.revision !== revision) {
        const end = route.end?.snapped ?? route.path?.at(-1);
        if (task.goal.revision !== task.revision || !route.reachable ||
            !arrivalReached(end, task.target, task.stop / 2) || this.navigation.isRouteCurrent?.(route) === false) {
          task.queued = true;
          return;
        }
      }
      installing = true;
      this.#installRoute(task, route);
    } catch (error) {
      if (task.lookup !== lookup || (this.pendingRoutes.get(id) !== task && this.tasks.get(id) !== task)) return;
      if (!installing && task.goal && task.goal.revision !== revision) {
        task.queued = true;
        return;
      }
      this.pendingRoutes.delete(id);
      this.tasks.delete(id);
      this.traffic.release(task);
      task.goal?.close();
      task.reject(error);
    } finally {
      task.searches--;
    }
  }

  #installRoute(task, route) {
    const {id, record, target, stop, speed} = task;
    const position = this.physics.getPosition(id);
    if (!finiteVec3(position)) return this.#endPending(task, {status:'cancelled', reason:'OBJECT_REMOVED'});
    if (!route.reachable) return this.#endPending(task, {
      status:'unreachable', position:roundVec3(position),
      reason:route.reason || 'NO_PATH', ...arrivalEvidence(position, target, route, stop),
      targetReached:false, projectedReached:false, route
    });
    if (this.navigation.isRouteCurrent?.(route) === false)
      return this.#endPending(task, {status:'unreachable', reason:'NAVIGATION_ROUTE_STALE', route});

    const path = route.path, pathStop = projectedStop(route, target, stop);
    if (endpointReached(position, target, route.end?.snapped || path.at(-1) || target, stop, pathStop)) {
      const evidence = arrivalEvidence(position, target, route, stop);
      const status = evidence.targetReached ? 'arrived' : 'projected';
      const reason = evidence.targetReached ? {} : {reason:'REQUESTED_TARGET_NOT_REACHED'};
      record.state.navigation = {status, target:[...target], speed, ...evidence, ...reason};
      return this.#endPending(task, {status, position:roundVec3(position), ...evidence, ...reason, route});
    }
    if (path.length <= 1)
      return this.#endPending(task, {status:'unreachable', reason:'END_POSITION_NOT_REACHED', route});

    if (task.extension) {
      if (!continuesForward(task.extension, position, path[1])) task.v = task.measuredSpeed = 0;
      task.extension = null;
    }
    Object.assign(task, {route, path, pathStop, step:1});
    this.traffic.prepare(task, path);
    record.state.navigation = {status:'moving', target:[...target], speed, step:1, pathCost:route.cost};
    this.pendingRoutes.delete(id);
    this.tasks.set(id, task);
    // A listener can synchronously stop the actor. Publish only after registration.
    this.events?.emit(task.started ? 'locomotion.redirected' : 'locomotion.started', {
      id, target:[...target], pathCost:route.cost, waypoints:path.length,
      ...(task.goal ? {revision:task.revision} : {})
    });
    task.started = true;
  }

  #ownsGoal(task) {
    return !task.goal || (task.goal.active && this.movementOwners.get(task.record)?.owner === task.owner);
  }

  #receipt(task, result) {
    if (!task.goal) return result;
    task.goal.close();
    return {...result, ...task.goal.receipt(), time:round(task.time)};
  }

  #endPending(task, details) {
    if (this.pendingRoutes.get(task.id) !== task) return;
    this.pendingRoutes.delete(task.id);
    this.traffic.release(task);
    if (task.extension && this.store.has(task.id) && this.store.get(task.id) === task.record)
      this.physics.cancelCharacterMovement?.(task.id);
    const result = this.#receipt(task, {id:task.id, target:[...task.target], ...details});
    if (task.goal && this.store.has(task.id) && this.store.get(task.id) === task.record &&
        !['arrived', 'projected'].includes(result.status)) {
      task.record.state.navigation = {status:result.status, target:[...result.target], reason:result.reason};
    }
    task.resolve(result);
  }

  #reuseEndpoint(task) {
    if (task.replanning || this.tasks.get(task.id) !== task) return false;
    const target = task.goal.target, end = task.route.end?.snapped ?? task.path.at(-1);
    // Always compare with the routed endpoint. A sequence of tiny deltas
    // must not march the target away from the route. Keep at least half
    // the braking radius and spend the rest on projection error.
    if (!arrivalReached(end, target, task.stop / 2)) return false;
    task.pathStop = task.stop - horizontalDistance(end, target);
    task.target = [...target];
    task.revision = task.goal.revision;
    task.record.state.navigation.target = [...target];
    return true;
  }

  #refreshGoal(task, dt) {
    const {id, goal} = task;
    if (!this.#ownsGoal(task) || !this.store.has(id) || this.store.get(id) !== task.record) {
      this.cancelOwned(id, task.owner, 'MOVEMENT_CONTROL_LOST');
      return;
    }
    goal.beforeStep?.();
    if (goal.closed) return; // A queued stop released this task synchronously.
    if (task.extension) {
      // The query missed the next fixed step. Resume from rest when it arrives.
      task.extension = null;
      task.v = task.measuredSpeed = 0;
    }
    if (goal.revision !== task.revision) {
      if (this.#reuseEndpoint(task)) return;
      const sameSearch = this.pendingRoutes.has(id) && !task.queued &&
        arrivalReached(task.lookup?.target, goal.target, task.stop / 2);
      task.revision = goal.revision;
      task.target = [...goal.target];
      if (this.tasks.has(id) && !this.traffic.isWaiting(task)) {
        task.extension = forwardExtension(task, this.physics.getPosition(id), dt);
        if (task.extension) return;
      }
      if (!sameSearch) {
        this.physics.cancelCharacterMovement?.(id);
        this.tasks.delete(id);
        this.pendingRoutes.set(id, task);
        Object.assign(task, {
          queued:true, replanning:false, v:0, measuredSpeed:0, stuck:0, replanWait:0, hits:[], avoidanceCount:0
        });
      }
    }
    if (!this.pendingRoutes.has(id)) return;
    // Initial search, superseded searches, replans and actual motion share a deadline.
    task.time += dt;
    if (task.time > task.timeout) return this.#endPending(task, {status:'blocked', reason:'LOCOMOTION_TIMEOUT'});
    if (task.queued) this.#plan(task, this.physics.getPosition(id));
  }

  registerPassage(definition){
    if(this.tasks.size||this.pendingRoutes.size)throw Error('PASSAGE_REGISTRATION_BUSY');
    return this.traffic.register(definition);
  }

  isBusy(id){return this.tasks.has(id)||this.pendingRoutes.has(id);}
  // Active special traversal owns the actor until it hands motion back to walking.
  reserveMovement(id,owner){
    const record=this.store?.has(id) && this.store.get(id);
    if(!record || !owner || this.isBusy(id) || this.movementOwners.has(record))return null;
    const lease={owner};
    this.movementOwners.set(record,lease);
    const release=()=>{if(this.movementOwners.get(record)===lease)this.movementOwners.delete(record);};
    release.isCurrent=()=>Boolean(this.store?.has(id)&&this.store.get(id)===record&&this.movementOwners.get(record)===lease);
    return release;
  }
  requestVersion(id){
    return this.store?.has(id)?this.requestVersions.get(this.store.get(id))??0:null;
  }

  status(id) {
    const pending = this.pendingRoutes.get(id);
    if (pending?.goal) return {
      status:'planning', id, revision:pending.revision, target:[...pending.target], time:round(pending.time), v:0
    };
    if (this.tasks.has(id)) {
      const task = this.tasks.get(id);
      return {
        status:'moving', id, target:[...task.target], step:task.step,
        ...(task.goal ? {revision:task.revision, ...(task.replanning ? {phase:'replanning'} : {})} : {}),
        ...(this.traffic.isWaiting(task)?{phase:'waiting-passage'}:{}),
        waypointCount:task.path.length, time:round(task.time), speed:task.speed, v:round(task.v),
        stuck:round(task.stuck), grounded:task.grounded, avoidanceCount:task.avoidanceCount, replanCount:task.replanCount,
        hits:structuredClone(task.hits)
      };
    }
    if (!this.store?.has(id)) return { status:'missing', id };
    return structuredClone(this.store.get(id).state?.navigation || { status:'idle' });
  }

  update(dt) {
    if (!Number.isFinite(dt) || dt <= 0) return;
    // Sample revisions before building the shared avoidance snapshot, on
    // every fixed step (including multiple steps in a single render frame).
    for (const task of this.pendingRoutes.values()) if (task.goal) this.#refreshGoal(task, dt);
    for (const task of this.tasks.values()) if (task.goal) this.#refreshGoal(task, dt);
    if (!this.tasks.size) return;
    this.rebuildAgentIndex();
    // All steering reads the same tick snapshot; stable application order also
    // avoids dependence on the order in which asynchronous routes completed.
    for (const task of [...this.tasks.values()].sort((a,b)=>a.id.localeCompare(b.id))) {
      if (this.tasks.get(task.id) !== task) continue;
      this.updateTask(task,dt);
      if (task.extension && this.tasks.get(task.id) === task && !task.replanning) {
        this.tasks.delete(task.id);
        this.pendingRoutes.set(task.id, task);
        this.#plan(task, this.physics.getPosition(task.id));
      }
    }
  }

  rebuildAgentIndex(){
    this.agentPositions.clear();
    this.carriedBy = new Map();
    this.agentBuckets = null;
    this.crowdStats = { candidates: 0, moving: this.tasks.size, queued: 0 };
    for(const [id,record] of this.store?.entries?.()||this.store?.list?.()||[]){
      const holder = record.state?.heldBy;
      if (holder?.kind === 'agent') {
        if (!this.carriedBy.has(holder.id)) this.carriedBy.set(holder.id, []);
        this.carriedBy.get(holder.id).push([id,record]);
      }
      if(record.manifest?.type!=='agent'||record.active===false)continue;
      const position=this.physics.getPosition(id);
      if(!finiteVec3(position))continue;
      const capsule=record.manifest.physics?.colliders?.find(c=>c.shape==='capsule');
      const scale=record.physicsScale??record.object?.scale?.x??1;
      const radius=(capsule?.radius??.32)*scale;
      const extent=(capsule?.halfHeight??.53)*scale+radius;
      const y=position[1]+(capsule?.translation?.[1]??.85)*scale;
      const task=this.tasks.get(id),next=task&&!task.replanning&&!this.traffic.isWaiting(task)?task.path[task.step]:null;
      const dx=next?next[0]-position[0]:0,dz=next?next[2]-position[2]:0,length=Math.hypot(dx,dz);
      this.agentPositions.set(id,{id,position:[...position],radius,minY:y-extent,maxY:y+extent,
        heading:length>1e-5?[dx/length,dz/length]:null,speed:task?.measuredSpeed??task?.v??0,segmentLength:length,cruiseSpeed:task?.speed??task?.v??0});

    }
    if (this.agentPositions.size <= 64) return;
    // Both segments can extend 1.5 seconds to a crossing. Include scaled
    // clearances and closing-speed braking before pruning any neighbors.
    let span = 1;
    for (const agent of this.agentPositions.values())
      span = Math.max(span, 4 * (2 * agent.radius + .22), 3 * agent.cruiseSpeed, 3 * agent.speed);
    this.agentSpan = span;
    this.agentBuckets = new Map();
    let order = 0;
    for (const agent of this.agentPositions.values()) {
      agent.order = order++;
      agent.cx = Math.floor(agent.position[0] / span);
      agent.cz = Math.floor(agent.position[2] / span);
      if (![agent.cx, agent.cz].every(Number.isSafeInteger)) { this.agentBuckets = null; return; }
      const key = agent.cx + ',' + agent.cz;
      if (!this.agentBuckets.has(key)) this.agentBuckets.set(key, []);
      this.agentBuckets.get(key).push(agent);
    }
  }

  nearbyAgents(own) {
    if (!this.agentBuckets) return this.agentPositions.values();
    const result = [];
    for (let x = -1; x <= 1; x++) for (let z = -1; z <= 1; z++) {
      const bucket = this.agentBuckets.get((own.cx + x) + ',' + (own.cz + z));
      if (bucket) result.push(...bucket);
    }
    return result.sort((a,b) => a.order - b.order);
  }

  agentAvoidance(id,position,forward){
    const own=this.agentPositions.get(id);
    if(!own)return {x:forward[0],z:forward[1],neighbors:0};
    position=own.position;
    let pushX=0,pushZ=0,lateral=0,neighbors=0,speedLimit=Infinity,crossingYield=false,following=false;
    for(const other of this.nearbyAgents(own)){
      if (this.crowdStats) this.crowdStats.candidates++;
      if(other.id===id||own.maxY<=other.minY||other.maxY<=own.minY)continue;
      const dx=position[0]-other.position[0],dz=position[2]-other.position[2],distance=Math.hypot(dx,dz);
      const minimum=own.radius+other.radius+.22,range=minimum*1.65;
      const ahead=-dx*forward[0]-dz*forward[1];
      const across=Math.abs(dx*forward[1]-dz*forward[0]);
      // Same-lane moving leaders need longitudinal following, not the
      // reciprocal side-step used for head-on encounters. A snapshot-based
      // closing-speed horizon starts braking before body contact.
      if(other.heading&&ahead>0&&across<minimum*.75&&
        other.heading[0]*forward[0]+other.heading[1]*forward[1]>.8&&
        ahead<Math.max(range,minimum+Math.max(0,own.speed-other.speed)*1.25)){
        neighbors++;
        const limit=Math.max(0,other.speed+(ahead-minimum)*2);
        speedLimit=Math.min(speedLimit,limit);following=true;
        continue;
      }
      const conflict=crossingConflict(own,other,forward,minimum);
      if(conflict){
        neighbors++;
        if(conflict.yieldTo){speedLimit=Math.min(speedLimit,conflict.limit);crossingYield=true;}
        continue;
      }
      if(distance>=range)continue;
      neighbors++;
      const weight=Math.max(0,Math.min(1,(range-distance)/(range-minimum*.35)));
      if(ahead>.12){
        // Both agents pass to the same LOCAL side, hence opposite world
        // offsets when their headings are opposite.
        lateral+=weight;
        pushX-=forward[0]*weight*.2;pushZ-=forward[1]*weight*.2;
      }else if(distance>1e-5){
        pushX+=dx/distance*weight;pushZ+=dz/distance*weight;
      }else lateral+=(id.localeCompare(other.id)<0?1:-1)*weight;
    }
    if(!neighbors)return {x:forward[0],z:forward[1],neighbors:0};
    const sideX=-forward[1],sideZ=forward[0],side=Math.max(-1,Math.min(1,lateral));
    let x=forward[0]+pushX*.8+sideX*side*.72,z=forward[1]+pushZ*.8+sideZ*side*.72;
    const along=x*forward[0]+z*forward[1];
    if(along<.35){x+=forward[0]*(.35-along);z+=forward[1]*(.35-along);}
    const length=Math.hypot(x,z);
    const speed=Number.isFinite(speedLimit)?{speedLimit,...(crossingYield?{crossingYield:true}:{}),...(following?{following:true}:{})}:{};
    return length>1e-8?{x:x/length,z:z/length,neighbors,...speed}:{x:forward[0],z:forward[1],neighbors,...speed};
  }

  updateTask(task, dt) {
    // A listener on another actor may have submitted a change after the
    // shared snapshot. Do not complete an obsolete target in this step.
    if (task.goal && task.goal.revision !== task.revision) return;
    task.time += dt;
    if (task.time > task.timeout) {
      this.finish(task, 'blocked', { reason:'LOCOMOTION_TIMEOUT' });
      return;
    }
    if (task.replanning) {
      task.replanWait += dt;
      if (task.replanWait > 0.5) this.finish(task, 'blocked', { reason:'PHYSICS_BLOCKED', hits:task.hits });
      return;
    }
    if (!this.store.has(task.id) || this.store.get(task.id) !== task.record || !this.physics.getPosition(task.id)) {
      this.finish(task, 'cancelled', { reason:'OBJECT_REMOVED' });
      return;
    }

    let current = this.physics.getPosition(task.id);
    if(this.navigation.isRouteCurrent?.(task.route)===false){
      this.physics.cancelCharacterMovement?.(task.id);
      if(task.replanCount<task.replans)this.replan(task,current);
      else this.finish(task,'blocked',{reason:'NAVIGATION_ROUTE_STALE',position:current});
      return;
    }
    const traffic=this.traffic.waitOrAcquire(task,this.agentPositions,id=>this.tasks.has(id)||this.pendingRoutes.has(id),dt);
    if(traffic.status==='blocked'){this.finish(task,'blocked',{reason:traffic.reason,position:current});return;}
    if(traffic.status==='waiting'){this.physics.cancelCharacterMovement?.(task.id);task.v=0;task.measuredSpeed=0;task.stuck=0;return;}
    this.advanceStep(task, current);

    if (task.step >= task.path.length) {
      this.finish(task, 'arrived', { position:current });
      return;
    }

    const remaining = remainingDistance(task, current);
    if (remaining <= task.pathStop && endpointReached(current,task.target,task.route.end?.snapped||task.path.at(-1),task.stop,task.pathStop)) {
      this.finish(task, 'arrived', { position:current });
      return;
    }

    const point = task.path[task.step];
    const dx = point[0] - current[0];
    const dz = point[2] - current[2];
    const distance = Math.hypot(dx, dz);
    if (distance < 1e-8) {
      task.stuck += dt;
      if (task.stuck > 1.25) this.finish(task, 'blocked', { reason:'NO_HORIZONTAL_PROGRESS', position:current });
      return;
    }

    const brakeSpeed = Math.sqrt(2 * task.accel * Math.max(0, remaining - ((Math.abs(current[1]-task.path.at(-1)[1])<=DEFAULT_WAYPOINT_TOLERANCE||Math.abs(current[1]-task.target[1])<=DEFAULT_WAYPOINT_TOLERANCE)?task.pathStop:0)));
    const targetSpeed = Math.min(task.speed, brakeSpeed);
    const delta = task.accel * dt;
    task.v = targetSpeed > task.v ? Math.min(targetSpeed, task.v + delta) : Math.max(targetSpeed, task.v - delta);
    const direction=this.agentAvoidance(task.id,current,[dx/distance,dz/distance]);
    if(Number.isFinite(direction.speedLimit))task.v=Math.min(task.v,direction.speedLimit);
    let horizontalStep = Math.min(distance, task.v * dt);
    task.avoidanceCount=direction.neighbors;
    if ((direction.crossingYield || direction.following) && direction.speedLimit < .22)
      this.crowdStats.queued++;
    const carried = [...(this.carriedBy.get(task.id) ?? [])];
    const nativeHeld=this.nativeHeldBy?.(task.id);
    if(nativeHeld)carried.push([nativeHeld,null]);
    for(const [id] of carried)horizontalStep *= 1-.35*Math.min(1,loadRatio(this.store,task.id,id));
    const priorRotation=nativeHeld?this.physics.getRotation(task.id):null;
    this.steer(task, direction.x, direction.z, dt, carried.length > 0);
    task.vy = Math.max(-8, task.vy - 9.81 * dt);
    const desired = [direction.x * horizontalStep, task.vy * dt, direction.z * horizontalStep];
    const movement = this.applyMove(task, desired, current, carried,priorRotation);
    if (!movement) return;
    if (movement.grounded) task.vy = -0.5;

    const movedHorizontally = Math.hypot(movement.movement[0], movement.movement[2]);
    task.measuredSpeed=movedHorizontally/dt;
    const predicted = [current[0] + movement.movement[0], current[1] + movement.movement[1], current[2] + movement.movement[2]];
    const progress = distance - horizontalDistance(predicted, point);
    // A commanded queue stop is not a failed physics movement. The original
    // task deadline remains the hard bound even if a leader never clears.
    if((direction.crossingYield||direction.following)&&direction.speedLimit<.22)task.stuck=0;
    else if (movedHorizontally < horizontalStep * 0.12 || progress < 0.001) task.stuck += dt;
    else task.stuck = 0;

    if (task.stuck > 1.25) {
      if (task.replanCount < task.replans) this.replan(task, current);
      else this.finish(task, 'blocked', { reason:'PHYSICS_BLOCKED', position:current, hits:task.hits });
    }
  }

  advanceStep(task, current) {
    while (task.step < task.path.length) {
      const point = task.path[task.step];
      const tolerance = task.step === task.path.length - 1 ? task.pathStop : task.waypointTolerance;
      if (!(task.step===task.path.length-1?endpointReached(current,task.target,point,task.stop,tolerance):goalReached(current,point,tolerance))) break;
      task.step += 1;
      const record = this.store.get(task.id);
      if (record.state.navigation) record.state.navigation.step = task.step;
    }
  }

  steer(task, dx, dz, dt, carrying) {
    if (carrying) {
      this.physics.faceCharacter(task.id, [dx, 0, dz]);
      return;
    }
    const rotation = this.physics.getRotation(task.id);
    if (!rotation) return;
    const yaw = yawFromQuat(rotation);
    const targetYaw = Math.atan2(-dx, -dz);
    const turn = Math.max(-task.turn * dt, Math.min(task.turn * dt, angleDelta(yaw, targetYaw)));
    const nextYaw = yaw + turn;
    this.physics.faceCharacter(task.id, [-Math.sin(nextYaw), 0, -Math.cos(nextYaw)]);
  }

  applyMove(task, desired, current, carried,priorRotation=null) {
    const predicted=current.map((v,i)=>v+desired[i]);
    if(!this.traffic.permits(task,current,predicted)){
      if(priorRotation)this.physics.setCharacterYaw(task.id,yawFromQuat(priorRotation));
      this.finish(task,'blocked',{reason:'PASSAGE_UNCLAIMED',position:current});return null;
    }
    const movement = this.physics.moveCharacter(task.id, desired, { ignoreIds:carried.map(([id]) => id) });
    if (!movement.success) {
      if(priorRotation)this.physics.setCharacterYaw(task.id,yawFromQuat(priorRotation));
      this.finish(task, 'blocked', { reason:movement.code, position:current });
      return null;
    }
    task.grounded = movement.grounded === true;
    task.hits = (movement.collisions || []).slice(0, 4);
    for (const [carriedId] of carried) {
      const anchor = this.store.get(task.id).manifest.embodiment?.holdAnchor;
      const pose = this.physics.anchorPose(task.id, anchor, { next:true });
      const clearance = pose && this.physics.checkBodyMotion(carriedId, pose.position, pose.rotation, { excludeIds:[task.id] });
      if (!pose || !clearance?.clear) {
        if(priorRotation)this.physics.setCharacterYaw(task.id,yawFromQuat(priorRotation));
        this.finish(task, 'blocked', { reason:'CARRIED_OBJECT_BLOCKED', position:current, carry:{id:carriedId, clearance:clearance || null} });
        return null;
      }
      this.physics.setHeldTarget(carriedId, pose.position, pose.rotation);
    }
    return movement;
  }

  async replan(task, current) {
    if (this.tasks.get(task.id)!==task || task.replanning || task.replanCount >= task.replans) return false;
    const revision = task.revision;
    const currentPlan = () => this.tasks.get(task.id) === task && task.revision === revision &&
      (!task.goal || (task.goal.revision === revision && this.#ownsGoal(task)));
    task.replanning = true;
    task.extension = null;
    task.searches++;
    task.replanCount += 1;
    task.replanWait = 0;
    this.physics.cancelCharacterMovement?.(task.id);
    try {
      const route = await this.navigation.findPath(current, task.target);
      if (!currentPlan()) return false;
      if(route.reachable&&this.navigation.isRouteCurrent?.(route)===false){
        this.finish(task,'blocked',{reason:'NAVIGATION_ROUTE_STALE',position:current});return false;
      }
      if (!route.reachable || !Array.isArray(route.path) || route.path.length <= 1) {
        this.finish(task, 'blocked', {
          reason:route.reason || 'REPLAN_FAILED',
          position:current,
          hits:task.hits
        });
        return false;
      }
      task.route = route;
      task.path = route.path;
      task.pathStop=projectedStop(route,task.target,task.stop);
      this.traffic.prepare(task,task.path);
      task.step = 1;
      task.v = 0;
      task.measuredSpeed = 0;
      task.stuck = 0;
      task.replanWait = 0;
      task.hits = [];
      const record = this.store.get(task.id);
      if (record.state.navigation) {
        record.state.navigation.step = 1;
        record.state.navigation.pathCost = route.cost;
      }
      this.events?.emit('locomotion.replanned', { id:task.id, target:[...task.target], count:task.replanCount, pathCost:route.cost, waypoints:route.path.length });
      return true;
    } catch (error) {
      if (currentPlan()) this.finish(task, 'blocked', { reason:'REPLAN_FAILED', position:current, hits:task.hits });
      return false;
    } finally {
      task.searches--;
      if (task.revision === revision) task.replanning = false;
    }
  }

  finish(task, status, details = {}) {
    if (this.tasks.get(task.id)!==task) return;
    const superseded = task.extension || (task.goal && task.goal.revision !== task.revision);
    if (superseded && status === 'arrived') return;
    const target = task.goal?.target ?? task.target;
    const sameActor = this.store.has(task.id) && this.store.get(task.id) === task.record;
    if (sameActor) this.physics.cancelCharacterMovement?.(task.id);
    this.tasks.delete(task.id);
    this.traffic.release(task);
    const position = sameActor ? this.physics.getPosition(task.id) || details.position || null : null;
    const evidence=arrivalEvidence(position,target,superseded ? null : task.route,task.stop);
    if(status==='arrived'){
      if(!evidence.targetReached&&!evidence.projectedReached){status='blocked';details={...details,reason:'PROJECTED_TARGET_NOT_REACHED'};}
      else if(!evidence.targetReached){status='projected';details={...details,reason:'REQUESTED_TARGET_NOT_REACHED'};}
    }else{
      // Cancellation/partial paths and obstruction are not completed motions.
      evidence.targetReached=false;
      evidence.projectedReached=false;
    }
    if (sameActor) {
      const record = this.store.get(task.id);
      record.state.navigation = {
        status, target:[...target], speed:task.speed, ...evidence,
        ...(details.reason ? { reason:details.reason } : {})
      };
    }
    const result = this.#receipt(task, {
      status, id:task.id, target:[...target],
      position:position ? roundVec3(position) : null,
      ...evidence,
      time:round(task.time),
      ...(superseded ? {} : {pathCost:task.route.cost, waypointCount:task.path.length}),
      ...(details.reason ? { reason:details.reason } : {}),
      ...(details.hits ? { hits:details.hits } : {}),
      ...(details.carry ? { carry:details.carry } : {})
    });
    // The event bus copies only the outer object. Never share nested
    // evidence with observers, and forward a fatal listener error to the
    // transaction even though this task has already left the active map.
    try {
      this.events?.emit(`locomotion.${status}`, structuredClone(result));
    } catch (error) {
      task.reject(error);
      return;
    }
    task.resolve(result);
  }

  cancel(id, reason = 'CANCELLED') {
    const pending=this.pendingRoutes.get(id);
    const task=this.tasks.get(id);
    // Invalidate the original actor's requests even if its ID has been reused.
    const record = (pending ?? task)?.record ?? (this.store?.has(id) ? this.store.get(id) : null);
    if (record) this.requestVersions.set(record, (this.requestVersions.get(record) ?? 0) + 1);
    if(pending)this.#endPending(pending,{status:'cancelled',reason});
    if(task)this.finish(task,'cancelled',{reason});
    return Boolean(pending||task);
  }

  cancelOwned(id, owner, reason = 'CANCELLED') {
    const active=this.pendingRoutes.get(id)||this.tasks.get(id);
    return Boolean(active&&owner&&active.owner===owner&&this.cancel(id,reason));
  }

  cancelAll(reason = 'RUNTIME_DISPOSED') {
    this.navigationEpoch++;
    for(const id of new Set([...this.pendingRoutes.keys(),...this.tasks.keys()]))this.cancel(id,reason);
  }
}
