import { bootstrapWorld } from '../../../modules/agent/bootstrapWorld.js';
import { replaceStudioEnvironment } from './replaceStudioEnvironment.js';
import { releaseWorldEnvironment } from '../../../modules/world/runtime/WorldResources.js';
import { resolveStudioWorldIdentity, studioSceneStoreKey } from './StudioWorldIdentity.js';

const asMessage=(error)=>error?.message || String(error);

export class WorldSession {
  constructor({
    world,
    tools,
    store,
    autosave,
    builtins=[],
    fallback=null,
    onIdentityChange=()=>{},
    onEnvironmentChange=()=>{},
    log=()=>{}
  }={}) {
    if(!world?.snapshot || !world?.restore || !world?.clearObjects || !world?.replaceEnvironment) {
      throw new TypeError('WorldSession requires WorldRuntime');
    }
    if(!tools?.call) throw new TypeError('WorldSession requires AgentTools');
    if(!store?.setKey || !store?.save || !store?.load || !store?.has) {
      throw new TypeError('WorldSession requires a scene store');
    }
    if(!autosave?.flush || !autosave?.cancelPending) {
      throw new TypeError('WorldSession requires AutosaveController');
    }

    Object.assign(this,{world,tools,store,autosave,builtins,fallback,onIdentityChange,onEnvironmentChange,log});
    this.busy=false;
    this.disposed=false;
    this.current=this.#resolveIdentity();
    this.#applyIdentity(this.current);
    this.stopEnvironmentListener=world.events?.on?.('environment.replaced',()=>this.#adoptExternalEnvironment()) || null;
  }

  async open(source=null,{reason='world-session-open',requireSaved=false}={}) {
    this.#assertReady();
    if(source==null) return this.#runTransition(async()=>{
      await this.autosave.flushPending?.({switchToken:this.switchToken});
      const identity=this.#syncIdentity();
      const restoration=await this.#restoreOrBootstrap(identity,requireSaved);
      if(restoration.mode==='missing') return {status:'missing',identity};
      if(Number.isInteger(this.world.revision)) this.world.revision++;
      this.world.history?.clear?.();
      if(restoration.mode==='bootstrapped') this.autosave.schedule?.();
      this.world.events?.emit?.('world.session.ready',{id:identity.id},{isolateListeners:true});
      return {status:'world-ready',identity,restoration};
    });

    return this.#runTransition(async()=>{
      await this.autosave.flush({switchToken:this.switchToken});
      const nextEnvironment=typeof source==='function' ? await source() : source;
      return this.#replace(nextEnvironment,{reason,flush:false});
    });
  }

  async replace(nextEnvironment,{reason='world-session-replace'}={}) {
    this.#assertReady();
    return this.#runTransition(()=>this.#replace(nextEnvironment,{reason,flush:true}));
  }

  async openCopy(id) {
    this.#assertReady();
    return this.#runTransition(async()=>{
      const previous=this.store.key;
      const before=this.world.snapshot();
      const blocked=this.autosave.blockedKey;
      await this.autosave.flush({switchToken:this.switchToken});
      const outgoing=this.store.key;
      try {
        this.store.selectCopy(id);
        const restoration=await this.#restoreOrBootstrap(this.current,true);
        if(restoration.mode==='missing') throw new Error('WORLD_COPY_MISSING');
        this.world.revision++;
        this.world.history.clear();
      } catch(error) {
        this.store.selectCopy(outgoing);
        this.autosave.blockedKey=blocked===previous ? outgoing : blocked;
        try { await this.world.restoreSnapshot(before); }
        catch(rollbackError) {
          this.autosave.blockedKey=outgoing;
          throw new AggregateError([error,rollbackError],'World copy rollback failed',{cause:error});
        }
        throw error;
      }
    });
  }

  async reset() {
    this.#assertReady();
    return this.#runTransition(async()=>{
      const sceneBefore=this.world.snapshot();
      const protectedKey=this.autosave.blockedKey;
      this.autosave.cancelPending();
      this.autosave.blockedKey=null;

      try {
        await this.world.clearObjects();
        await bootstrapWorld(this.transitionTools || this.tools,this.current?.bootstrap || {});
        this.world.history?.clear?.();
        if(Number.isInteger(this.world.revision)) this.world.revision++;
        await this.autosave.flush({switchToken:this.switchToken,reset:true});
        this.world.events?.emit?.('world.session.reset',{id:this.current?.id || null},{isolateListeners:true});
        return {
          status:'world-reset',
          identity:this.current,
          objects:this.world.queries?.listObjects?.().length ?? 0
        };
      } catch(error) {
        this.autosave.blockedKey=protectedKey;
        try {
          this.autosave.cancelPending();
          await this.world.clearObjects({silent:true});
          await (this.world.restoreSnapshot || this.world.restore).call(this.world,sceneBefore);
          this.world.history?.clear?.();
        } catch(rollbackError) {
          const failure=new AggregateError([error,rollbackError],'WorldSession reset rollback failed',{cause:error});
          failure.code='WORLD_SESSION_RESET_ROLLBACK_FAILED';
          this.autosave.blockedKey=this.store.key;
          failure.rollbackError=rollbackError;
          throw failure;
        }
        throw error;
      }
    });
  }

  dispose() {
    if(this.disposed) return;
    this.disposed=true;
    this.autosave.cancelPending();
    this.autosave.dispose?.();
    this.stopEnvironmentListener?.();
    this.stopEnvironmentListener=null;
  }

  async #replace(nextEnvironment,{reason,flush=true}) {
    if(!nextEnvironment) throw new TypeError('WorldSession replace requires nextEnvironment');
    if(nextEnvironment===this.world.environment) {
      if(flush) await this.autosave.flushPending?.({switchToken:this.switchToken});
      const identity=this.#syncIdentity();
      const restoration=await this.#restoreOrBootstrap(identity);
      if(Number.isInteger(this.world.revision)) this.world.revision++;
      this.world.history?.clear?.();
      return {status:'world-ready',identity,restoration,reused:true};
    }

    const previousEnvironment=this.world.environment;
    const previousIdentity=this.current;
    const previousStoreKey=this.store.key;
    const previousBlockedKey=this.autosave.blockedKey;
    const previousScene=this.world.snapshot();
    let replaced=false;
    let replacementStarted=false;

    try {
      if(flush) await this.autosave.flush({switchToken:this.switchToken});
      replacementStarted=true;
      const result=await replaceStudioEnvironment(this.world,nextEnvironment,{
        reason,
        disposePrevious:false
      });
      replaced=true;

      const identity=this.#syncIdentity();
      const restoration=await this.#restoreOrBootstrap(identity);
      this.world.history?.clear?.();
      if(Number.isInteger(this.world.revision)) this.world.revision++;
      await this.autosave.flush({switchToken:this.switchToken});

      try { await this.onEnvironmentChange({
        phase:'commit',
        reason,
        previousEnvironment,
        environment:nextEnvironment,
        previousIdentity,
        identity
      }); } catch(error) { this.log(asMessage(error),'error'); }

      let warning=result.warning || null;
      try { releaseWorldEnvironment(previousEnvironment); }
      catch(error) {
        warning={code:'PREVIOUS_ENVIRONMENT_DISPOSE_FAILED',message:asMessage(error)};
      }

      const committed={
        ...result,
        identity,
        restoration,
        ...(warning?{warning}:{})
      };
      this.world.events?.emit?.('world.session.changed',{
        id:identity.id,
        previousId:previousIdentity?.id || null,
        reason
      },{isolateListeners:true});
      return committed;
    } catch(error) {
      if(!replacementStarted) {
        try { releaseWorldEnvironment(nextEnvironment); } catch { /* Preserve the persistence failure. */ }
        throw error;
      }
      if(!replaced) throw error;
      this.autosave.blockedKey=previousBlockedKey;
      await this.#rollbackReplacement({
        error,
        reason,
        previousEnvironment,
        previousIdentity,
        previousStoreKey,
        previousScene,
        nextEnvironment
      });
      throw error;
    }
  }

  async #rollbackReplacement({
    error,
    reason,
    previousEnvironment,
    previousIdentity,
    previousStoreKey,
    previousScene,
    nextEnvironment
  }) {
    let rollbackError=null;
    try {
      if(this.world.disposed || this.world.faultCode) throw error;
      this.autosave.cancelPending();
      this.store.setKey(previousStoreKey);
      await this.world.clearObjects({silent:true});
      if(this.world.environment!==previousEnvironment) {
        await this.world.replaceEnvironment(previousEnvironment,{
          disposePrevious:false,
          reason:`${reason}:rollback`
        });
      }
      await (this.world.restoreSnapshot || this.world.restore).call(this.world,previousScene);
      this.current=previousIdentity;
      this.onIdentityChange(previousIdentity);
      this.world.history?.clear?.();
      await this.onEnvironmentChange({
        phase:'rollback',
        reason,
        previousEnvironment:nextEnvironment,
        environment:previousEnvironment,
        previousIdentity:this.#resolveIdentity(nextEnvironment),
        identity:previousIdentity,
        error
      });
    } catch(cause) {
      rollbackError=cause;
    }

    for(const environment of [nextEnvironment,previousEnvironment]) {
      if(this.world.disposed || this.world.environment!==environment) {
        try { releaseWorldEnvironment(environment); }
        catch(disposeError) { console.warn('Detached environment disposal failed',disposeError); }
      }
    }

    if(rollbackError) {
      this.autosave.blockedKey=this.store.key;
      if(this.world.disposed) throw error;
      const failure=new AggregateError([error,rollbackError],'WorldSession replacement rollback failed',{cause:error});
      failure.code='WORLD_SESSION_ROLLBACK_FAILED';
      failure.rollbackError=rollbackError;
      this.world.quarantine?.(failure.code);
      throw failure;
    }
  }

  async #restoreOrBootstrap(identity,requireSaved=false) {
    try {
      const scene=await this.store.load();
      if(scene==null) {
        if(requireSaved) return {mode:"missing"};
        await bootstrapWorld(this.transitionTools || this.tools,identity?.bootstrap || {});
        this.autosave.blockedKey=null;
        return {mode:'bootstrapped'};
      }

      await (this.world.restoreSnapshot || this.world.restore).call(this.world,scene);
      this.log('已恢复自动保存','result');
      const hasAgent=this.world.queries?.listObjects?.().some((record)=>record.type==='agent') ?? true;
      if(!hasAgent && identity?.bootstrap?.agent) {
        await (this.transitionTools || this.tools).call('spawnAsset',{
          assetId:'agent',
          position:identity.bootstrap.agent,
          instanceId:'agent_01'
        });
        this.log('旧版自动保存已升级 · 已加入 agent_01','result');
      }
      this.autosave.blockedKey=null;
      return requireSaved ? {mode:'restored',scene} : {mode:'restored'};
    } catch(error) {
      this.log(`恢复自动保存失败：${asMessage(error)}`,'error');
      this.autosave.cancelPending();
      this.autosave.blockedKey=this.store.key;
      throw Object.assign(new Error(asMessage(error),{cause:error}),{code:'WORLD_SESSION_RESTORE_FAILED',status:'restore-failed'});
    }
  }

  #resolveIdentity(environment=this.world.environment) {
    return resolveStudioWorldIdentity(environment,{
      builtins:this.builtins,
      fallback:this.fallback
    });
  }

  #applyIdentity(identity) {
    this.autosave.cancelPending();
    this.store.setKey(studioSceneStoreKey(identity));
    this.current=identity;
    this.onIdentityChange(identity);
    return identity;
  }

  #syncIdentity() {
    return this.#applyIdentity(this.#resolveIdentity());
  }

  #adoptExternalEnvironment() {
    if(this.busy || this.disposed) return;
    try {
      const previousIdentity=this.current;
      const identity=this.#syncIdentity();
      Promise.resolve(this.onEnvironmentChange({
        phase:'external',
        reason:'environment.replaced',
        previousEnvironment:null,
        environment:this.world.environment,
        previousIdentity,
        identity
      })).catch((error)=>this.log(`世界界面重绑定失败：${asMessage(error)}`,'error'));
    } catch(error) {
      this.log(`世界会话同步失败：${asMessage(error)}`,'error');
    }
  }

  async #runTransition(operation) {
    if(this.busy) {
      const error=new Error('WorldSession transition already in progress');
      error.code='WORLD_SESSION_BUSY';
      throw error;
    }
    this.busy=true;
    try {
      if(!this.world.withWorldSwitch) return await operation();
      if(this.tools.scene?.getLifecycleState()==='executing') throw Object.assign(new Error('WORLD_MUTATION_BUSY'),{code:'WORLD_MUTATION_BUSY'});
      return await this.world.withWorldSwitch(async token=>{
        this.switchToken=token;
        this.transitionTools={call:(name,args)=> name==='spawnAsset'
          ? this.world.commands.spawn(args.assetId,{position:args.position,id:args.instanceId})
          : this.tools.scene.addModel(args.model,{switchToken:token})};
        try {return await operation();} finally {this.transitionTools=null;this.switchToken=null;}
      });
    }
    finally { this.busy=false; }
  }

  #assertReady() {
    if(!this.disposed) return;
    const error=new Error('WorldSession has been disposed');
    error.code='WORLD_SESSION_DISPOSED';
    throw error;
  }
}
