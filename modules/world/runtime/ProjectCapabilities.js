import * as z from 'zod/v4';
import { actorOwnsSeat } from './animation/SeatPosture.js';
import { ProjectStateMachine } from './behavior/ProjectStateMachine.js';
import {RESIDENT_DEVICE,residentDevicePolicy,deviceParameters} from './interaction/ResidentDeviceAccess.js';

const fail = code => Object.assign(new Error(code), { code });
const identifier = z.string().min(1).max(256);
const nativeDeviceRegistrars=new WeakMap();
/** Internal native host composition, deliberately not a runtime or public SceneFacade method.
 * This is a privilege boundary for the role protocol, not a sandbox against trusted JS.
 */
export function registerHostResidentDevice(capabilities,policyId,definition,options){
  const register=nativeDeviceRegistrars.get(capabilities);
  if(!register)throw fail('PROJECT_HOST_DEVICE_INVALID');
  return register(policyId,definition,options);
}
// Callback state remains owned by the project. Only JSON values cross tools/save boundaries.
export function projectJson(value) {
  const visit = (item, ancestors = new Set()) => {
    if (item === null || ['string', 'boolean'].includes(typeof item)) return;
    if (typeof item === 'number' && Number.isFinite(item)) return;
    if (!item || typeof item !== 'object' || ancestors.has(item)
      || (!Array.isArray(item) && ![Object.prototype, null].includes(Object.getPrototypeOf(item)))) throw fail('PROJECT_VALUE_NOT_JSON');
    const next = new Set(ancestors).add(item);
    for (const value of Object.values(item)) visit(value, next);
  };
  visit(value);
  return structuredClone(value);
}

/** Project-defined behavior, not a second ObjectStore or physics engine. */
export class ProjectCapabilities {
  #hostAdmissions=new WeakMap();
  constructor(runtime) {
    this.runtime=runtime;this.entities=new Map();this.stateMachines=new Map();this.closed=false;
    nativeDeviceRegistrars.set(this,(...args)=>this.#registerHostAction(...args));
  }
  assertOpen() { if (this.closed) throw fail('PROJECT_CAPABILITIES_CLOSED'); }
  has(id) { return this.entities.has(id); }
  attachmentOf(id) { return this.entities.get(id)?.attachedTo || null; }
  hasAction(id, name) { const entry=this.entities.get(id);
    return Boolean(entry && (!entry.attachedTo || this.attachmentRecord(entry))
      && [...entry.actions.keys()].some(value => value.toUpperCase() === String(name).toUpperCase())); }
  attachmentRecord(entry) {
    const current=entry.attachedTo === 'runtime' && this.runtime.store.has(entry.id)
      ? this.runtime.store.get(entry.id) : null;
    return current && current === entry.attachedRecord ? current : null;
  }
  /** Remember only live attachments before a trusted scene restore replaces ObjectStore records. */
  captureAttachments() {
    return [...this.entities.values()].filter(entry => entry.attachedTo === 'runtime' && this.attachmentRecord(entry))
      .map(entry => ({ entry, record:entry.attachedRecord, assetId:entry.attachedRecord.assetId }));
  }
  /** Rebind a preserved entity, never an already stale attachment or a different asset sharing its id. */
  rebindAttachments(attachments) {
    for (const { entry, record, assetId } of attachments) {
      if (this.entities.get(entry.id) !== entry || entry.attachedRecord !== record) continue;
      const current = this.runtime.store.get(entry.id);
      if (!current || current.assetId !== assetId) continue;
      if (entry.object === record.object) entry.object = current.object;
      const machine = this.stateMachines.get(entry.id);
      if (machine?.object === record.object) machine.object = current.object;
      entry.attachedRecord = current;
    }
  }
  actionObject(entry) { return entry.object || this.attachmentRecord(entry)?.object || null; }
  registerEntity(definition) {
    return this.#registerEntity(definition, () => definition.read === undefined ? () => ({}) : definition.read);
  }
  #registerEntity({ id, label = id, description = '', object = null, attachTo = null }, createReader) {
    this.assertOpen(); identifier.parse(id);
    if (attachTo != null && attachTo !== 'runtime') throw fail('PROJECT_ATTACHMENT_INVALID');
    if (this.has(id) || this.runtime.affordances.get(id)) throw fail('PROJECT_ENTITY_CONFLICT');
    if (attachTo === 'runtime' ? !this.runtime.store.has(id) : this.runtime.store.has(id)) {
      throw fail(attachTo ? 'PROJECT_ATTACHMENT_TARGET_NOT_FOUND' : 'PROJECT_ENTITY_CONFLICT');
    }
    if (object && !object.isObject3D) throw fail('PROJECT_ENTITY_INVALID');
    const entry = { id, label: z.string().parse(label), description: z.string().parse(description),
      object, read:createReader(), attachedTo: attachTo,
      ...(attachTo ? {attachedRecord:this.runtime.store.get(id)} : {}), actions: new Map() };
    if (typeof entry.read !== 'function') throw fail('PROJECT_ENTITY_INVALID');
    this.read(entry); this.entities.set(id, entry);
    this.runtime.events?.emit('project.capabilities.changed',{target:id,kind:'entity-registered'},{isolateListeners:true});
    return () => {
      if (this.entities.get(id)!==entry)return;
      this.entities.delete(id);
      this.runtime.events?.emit('project.capabilities.changed',{target:id,kind:'entity-unregistered'},{isolateListeners:true});
    };
  }
  registerAction(definition) { return this.#registerAction(definition); }
  /** Privileged composition, not a SceneFacade/CodeProject registration option.
   * Only native host providers call this; ordinary registerAction cannot mint admission.
   * The registration is tied to one runtime record, action incarnation and actor.
   */
  #registerHostAction(policyId,definition,{actorId}={}) {
    this.assertOpen(); this.runtime.assertWritable();
    const policy=residentDevicePolicy(policyId),entry=this.entities.get(definition.target);
    const record=entry&&this.attachmentRecord(entry);
    const actor=this.runtime.store.has(actorId)?this.runtime.store.get(actorId):null;
    if(!policy||definition.name!==policy.name||definition.actorAccess!==undefined||definition.route!==undefined||
      typeof definition.verify!=='function'||typeof definition.available!=='function'||
      !record||record.active===false||record.assetId!==policy.assetId||record.manifest?.source?.kind!=='builtin'||
      this.actionObject(entry)!==record.object||actor?.manifest?.type!=='agent'||actor.active===false)
      throw fail('PROJECT_HOST_DEVICE_INVALID');
    return this.#registerAction({...definition,parameters:deviceParameters(policy),timeoutMs:5000},
      Object.freeze({policyId,actorId,actorRecord:actor,record,bindingId:crypto.randomUUID()}));
  }
  #registerAction({ target, name, description = '', parameters = { type: 'object', properties: {}, additionalProperties: false }, execute, verify, available, route, actorAccess, timeoutMs = 60_000 }, hostAdmission) {
    this.assertOpen(); identifier.parse(name);
    const entry = this.entities.get(target);
    if (!entry) throw fail('PROJECT_ENTITY_NOT_FOUND');
    if (entry.actions.has(name)) throw fail('PROJECT_ACTION_CONFLICT');
    if (typeof execute !== 'function' || (verify != null && typeof verify !== 'function') || (available != null && typeof available !== 'function')) throw fail('PROJECT_ACTION_INVALID');
    if (route != null && (typeof route !== 'function' || typeof verify !== 'function')) throw fail('PROJECT_ACTION_ROUTE_INVALID');
    if (timeoutMs !== null && (!Number.isFinite(timeoutMs) || timeoutMs <= 0)) throw fail('PROJECT_ACTION_TIMEOUT_INVALID');
    if (actorAccess !== undefined && (!((actorAccess === 'visible' && name === 'sit') || (actorAccess === 'self' && name === 'stand')) || typeof verify !== 'function' || typeof available !== 'function')) throw fail('PROJECT_ACTOR_ACCESS_INVALID');
    const schema = projectJson(parameters);
    if (schema.type !== 'object') throw fail('PROJECT_ACTION_SCHEMA_INVALID');
    if (actorAccess && (Object.keys(schema.properties || {}).length || schema.additionalProperties !== false || !z.fromJSONSchema(schema).safeParse({}).success)) throw fail('PROJECT_ACTOR_ACCESS_INVALID');
    const action = { actorAccess, name, description: z.string().parse(description), parameters: schema,
      validate: z.fromJSONSchema(schema), execute, verify, available, route, timeoutMs };
    if(hostAdmission){
      // Admission is keyed by the exact reviewed action, not forgeable metadata.
      Object.freeze(action);this.#hostAdmissions.set(action,hostAdmission);
    }
    entry.actions.set(name, action);
    this.runtime.events?.emit('project.capabilities.changed',{target,name,kind:'action-registered'},{isolateListeners:true});
    return () => {
      if (this.entities.get(target)!==entry||entry.actions.get(name)!==action)return;
      entry.actions.delete(name);
      this.runtime.events?.emit('project.capabilities.changed',{target,name,kind:'action-unregistered'},{isolateListeners:true});
    };
  }
  /** One declarative entity, arbitrary guarded transitions, and an optional simulation clock. */
  registerStateMachine({ id, label = id, description = '', object = null, attachTo = null, ...behavior }) {
    let machine;
    const removeEntity = this.#registerEntity({ id, label, description, object, attachTo }, () => {
      machine = new ProjectStateMachine({ ...behavior, object });
      return () => machine.read();
    });
    const removeActions = [];
    try {
      for (const transition of machine.listedActions()) {
        const name = transition.name;
        removeActions.push(this.registerAction({ target:id, name, description:transition.description,
          available:() => machine.available(name),
          execute:() => {
            const result = machine.execute(name);
            if (result.changed) this.runtime.events.emit('project.machine.changed', {id,kind:'action',name,state:result.state});
            return result;
          },
          verify:({after,value}) => ({
            verified:value?.changed === true && JSON.stringify(after) === JSON.stringify(value.state),
            kind:'state-machine-transition', transition:name
          })
        }));
      }
    } catch (err) { for (const undo of removeActions.reverse()) undo(); removeEntity(); throw err; }
    this.stateMachines.set(id, machine);
    const dispose = () => {
      if (this.stateMachines.get(id) !== machine) return;
      this.stateMachines.delete(id);
      for (const undo of removeActions.reverse()) undo();
      removeEntity();
    };
    return Object.freeze({
      read:() => machine.read(),
      advance:seconds => {
        this.assertOpen();
        if (this.stateMachines.get(id) !== machine) throw fail('PROJECT_MACHINE_NOT_FOUND');
        const result = machine.advance(seconds);
        if (result.changed) this.runtime.events.emit('project.machine.changed', {id,kind:'clock',state:result.state,completed:result.completed});
        return result;
      },
      dispose
    });
  }

  exportStateMachines() {
    this.assertOpen();
    if (!this.stateMachines.size) return null;
    return {schema:'agentscape.project-machine-state',schemaVersion:1,
      entities:Object.fromEntries([...this.stateMachines].map(([id,machine]) => [id,machine.read()]))};
  }

  /** Validate every target first; failed visual sync restores prior machine states. */
  restoreStateMachines(snapshot) {
    this.assertOpen();
    if (!snapshot || snapshot.schema !== 'agentscape.project-machine-state' || snapshot.schemaVersion !== 1
      || !snapshot.entities || typeof snapshot.entities !== 'object' || Array.isArray(snapshot.entities)
      || Object.keys(snapshot).some(key => !['schema','schemaVersion','entities'].includes(key))) throw fail('PROJECT_MACHINE_SNAPSHOT_INVALID');
    projectJson(snapshot);
    const desired = [];
    for (const [id,state] of Object.entries(snapshot.entities)) {
      const machine = this.stateMachines.get(id);
      if (!machine) throw fail('PROJECT_MACHINE_NOT_FOUND');
      desired.push([id,machine,machine.validate(state)]);
    }
    // Avoid silently losing machines whose callbacks were not installed during setup.
    if (desired.length !== this.stateMachines.size) throw fail('PROJECT_MACHINE_SNAPSHOT_INVALID');
    const before = desired.map(([,machine]) => machine.read());
    try { for (const [,machine,state] of desired) machine.restore(state); }
    catch (failure) {
      for (let i=desired.length-1;i>=0;i--) try { desired[i][1].restore(before[i]); } catch { /* preserve failure */ }
      throw failure;
    }
  }

  read(entry) {
    const state = projectJson(entry.read());
    if (!state || Array.isArray(state) || typeof state !== 'object') throw fail('PROJECT_STATE_INVALID');
    return state;
  }
  readState(id) { const entry = this.entities.get(id); return entry && (!entry.attachedTo || this.attachmentRecord(entry)) ? this.read(entry) : null; }
  /** Structural role projection; no project callback or private state is read. */
  allowsActorAction(target, name, actor) {
    const entry = this.entities.get(target), action = entry?.actions.get(name);
    if (!entry || !action || (entry.attachedTo && !this.attachmentRecord(entry))) return false;
    if (action.actorAccess === 'visible') return true;
    return Boolean(action.actorAccess === 'self' && actor && actorOwnsSeat(this.runtime,target,actor) && action.available({actor,target,object:this.actionObject(entry)}) === true);
  }
  #residentDeviceBinding(entry,action,actorId) {
    const binding=this.#hostAdmissions.get(action);
    if(!binding||binding.actorId!==actorId||!entry||this.attachmentRecord(entry)!==binding.record||
      binding.record.active===false||this.actionObject(entry)!==binding.record.object)return null;
    const policy=residentDevicePolicy(binding.policyId),actor=this.runtime.store.has(actorId)?this.runtime.store.get(actorId):null;
    return policy&&binding.record.assetId===policy.assetId&&binding.record.manifest?.source?.kind==='builtin'&&
      actor===binding.actorRecord&&actor?.manifest?.type==='agent'&&actor.active!==false?binding:null;
  }
  // Project-defined read/verify callbacks are never run by discovery. Only
  // the admitted native provider's bounded availability predicate is called.
  actorActionHints(target,actor) {
    const entry=this.entities.get(target);
    if(!entry||(entry.attachedTo&&!this.attachmentRecord(entry)))return [];
    const hints=[];
    for(const [name,action] of entry.actions){
      // A host-bound device must never fall back to an unscoped project hint.
      if(this.#hostAdmissions.has(action))continue;
      hints.push({name,source:'project',...(action.actorAccess==='visible'?{actorAccess:'visible'}:{})});
    }
    return hints.concat(this.residentDeviceHints(target,actor));
  }
  residentDeviceHints(target,actor) {
    const entry=this.entities.get(target);
    if(!entry)return [];
    return [...entry.actions.values()].flatMap(action=>{
      const binding=this.#residentDeviceBinding(entry,action,actor);
      if(!binding)return [];
      let available=false;
      try{available=action.available({actor,target,object:this.actionObject(entry)})===true;}catch{/* fail closed */}
      return [{source:'project',roleCapability:RESIDENT_DEVICE,name:action.name,
        policyId:binding.policyId,bindingId:binding.bindingId,available}];
    });
  }
  authorizeResidentDevice({target,name,actor,args},expectedBinding) {
    this.assertOpen();
    const entry=this.entities.get(target),action=entry?.actions.get(name),binding=this.#residentDeviceBinding(entry,action,actor);
    if(!binding||binding.bindingId!==expectedBinding)throw fail('ROLE_TARGET_UNAVAILABLE');
    const policy=residentDevicePolicy(binding.policyId);
    if(!policy.input.safeParse(args).success)throw fail('ROLE_ACTION_ARGUMENTS_INVALID');
    if(action.available({actor,target,object:this.actionObject(entry)})!==true)throw fail('ROLE_ACTION_UNAVAILABLE');
    return policy;
  }
  actorSelfActions(actor) {
    return [...this.entities.keys()].filter(target=>this.entities.get(target).actions.get('stand')?.actorAccess==='self'&&this.allowsActorAction(target,'stand',actor))
      .map(target=>({target,name:'stand',source:'project'}));
  }
  timeoutFor(target, name) { return this.entities.get(target)?.actions.get(name)?.timeoutMs; }
  inspect(id, { actor } = {}) {
    this.assertOpen(); const entry = this.entities.get(id);
    if (!entry) throw fail('PROJECT_ENTITY_NOT_FOUND');
    const attached = !entry.attachedTo || Boolean(this.attachmentRecord(entry));
    const context = { actor, target: id, object: this.actionObject(entry) };
    return { schema: 'agentscape.project-entity', schemaVersion: 1, source: 'project', id,
      ...(entry.attachedTo ? { attachedTo:entry.attachedTo, attachmentStatus:attached?'ready':'stale' } : {}),
      label: entry.label, description: entry.description, state:attached?this.read(entry):{},
      actions: [...entry.actions.values()].map(action => ({ action: 'custom', name: action.name,
        description: action.description, parameters: projectJson(action.parameters), execution: 'project-action',
        available:attached && (action.available ? action.available(context) === true : true),
        ...(!attached ? { reason:'PROJECT_ATTACHMENT_TARGET_MISSING' } : {}),
        verification: action.verify ? 'project-defined' : 'unverified' })), physicsVerified: false };
  }
  // Only trusted actions with an explicit verifier can supply navigation links.
  hasNavigationLinks() { return [...this.entities.values()].some(e=>[...e.actions.values()].some(a=>a.route)); }
  navigationLinks(actor) {
    this.assertOpen();
    const coordinate=z.number().min(-10000).max(10000).finite();
    const point=z.tuple([coordinate,coordinate,coordinate]);
    const schema=z.object({entry:point,exit:point,cost:z.number().positive().max(10000).finite(),args:z.record(z.string(),z.unknown()).default({})}).strict();
    const links=[];
    let declared=0;
    for(const entry of this.entities.values())for(const action of entry.actions.values()){
      if(!action.route)continue;
      if(++declared>16)throw fail('ACTION_ROUTE_LINK_BUDGET');
      if(entry.attachedTo&&!this.attachmentRecord(entry))continue;
      const context={actor,target:entry.id,object:this.actionObject(entry)};
      // A link can be planned from a distance even when invoke is not yet in range. The provider guards its own resource and live placement.
      const offered=action.route(context);
      if(offered==null)continue;
      const parsed=schema.safeParse(projectJson(offered));
      if(!parsed.success||!action.validate.safeParse(parsed.data.args).success||
        Math.hypot(...parsed.data.entry.map((v,i)=>v-parsed.data.exit[i]))<=.5)
        throw fail('ACTION_ROUTE_INVALID_LINK');
      links.push({key:JSON.stringify([entry.id,action.name]),target:entry.id,name:action.name,...parsed.data});
    }
    return links.sort((a,b)=>a.key.localeCompare(b.key,'en'));
  }

  /** Structural discovery only; never execute project state or availability callbacks. */
  catalog() {
    this.assertOpen();
    return { total:this.entities.size, entities:[...this.entities.values()].map(entry=>({
      id:entry.id,label:entry.label,description:entry.description,source:'project',
      actions:[...entry.actions.values()].map(action=>({
        action:'custom',name:action.name,description:action.description,
        parameters:projectJson(action.parameters),execution:'project-action',
        available:false,reason:'LIVE_INSPECTION_REQUIRED',
        verification:action.verify?'project-defined':'unverified'
      }))
    })) };
  }
  list(options) { this.assertOpen(); return { total: this.entities.size, entities: [...this.entities.keys()].map(id => this.inspect(id, options)) }; }
  async execute({ target, name, args = {}, actor }, { signal } = {}) {
    this.assertOpen(); const entry = this.entities.get(target), action = entry?.actions.get(name);
    if (!action) throw fail('PROJECT_ACTION_NOT_FOUND');
    const parsed = action.validate.safeParse(args);
    if (!parsed.success) throw fail('PROJECT_ACTION_ARGUMENTS_INVALID');
    const attachment = entry.attachedTo ? this.attachmentRecord(entry) : null;
    if (entry.attachedTo && !attachment) throw fail('PROJECT_ATTACHMENT_TARGET_MISSING');
    const context = { actor, target, object: this.actionObject(entry), signal };
    const assertStable = () => {
      this.assertOpen();
      if (this.runtime.disposed) throw fail('WORLD_RUNTIME_DISPOSED');
      if (this.runtime.faultCode) throw fail('PROJECT_RUNTIME_QUARANTINED');
      if (entry.attachedTo && this.attachmentRecord(entry) !== attachment) throw fail('PROJECT_ATTACHMENT_TARGET_CHANGED');
    };
    if (signal?.aborted) throw fail('PROJECT_ACTION_CANCELLED');
    assertStable();
    if (action.available && action.available(context) !== true) throw fail('PROJECT_ACTION_UNAVAILABLE');
    const before = this.read(entry);
    try {
      const value = await action.execute(parsed.data, context);
      if (signal?.aborted) throw fail('PROJECT_ACTION_CANCELLED');
      if (this.entities.get(target) !== entry || entry.actions.get(name) !== action) throw fail('PROJECT_ACTION_CHANGED');
      assertStable();
      const after = this.read(entry), output = value === undefined ? null : projectJson(value);
      const evidence = action.verify ? await action.verify({ args: parsed.data, before, after, value: output }, context) : null;
      if (signal?.aborted) throw fail('PROJECT_ACTION_CANCELLED');
      if (this.entities.get(target) !== entry || entry.actions.get(name) !== action) throw fail('PROJECT_ACTION_CHANGED');
      assertStable();
      const verified = evidence === true || (evidence?.verified === true);
      const result = { status: 'project-action-completed', targetId: target, action: name,
        executed: true, verified, physicsVerified: false, evidenceKind: action.verify ? 'project-defined' : 'none',
        verificationRequested: Boolean(action.verify), before, after, value: output,
        evidence: evidence == null ? null : projectJson(evidence) };
      this.runtime.events.emit('project.action.completed', result);
      return result;
    } catch(cause) {
      let after=null;
      // A retired or isolated project must not receive fresh read callbacks.
      if (!this.closed && !this.runtime.disposed && !this.runtime.faultCode) {
        try { after=this.read(entry); } catch { /* The action may have removed the entity. */ }
      }
      throw Object.assign(new Error(cause?.message || 'PROJECT_ACTION_FAILED',{cause}),{
        code:cause?.code || 'PROJECT_ACTION_FAILED', projectMutation:{
          mutation:JSON.stringify(before)!==JSON.stringify(after)?'partial':'unknown',before,after
        }
      });
    }
  }
  dispose() { this.closed = true; nativeDeviceRegistrars.delete(this); this.stateMachines.clear(); this.entities.clear(); }
}
