export class AutosaveController {
  constructor({ runtime, store, delayMs = 500, retryDelayMs = 2000, maxRetries = 2 } = {}) {
    this.runtime = runtime;
    this.store = store;
    this.delayMs = delayMs;
    this.retryDelayMs = retryDelayMs;
    this.maxRetries = maxRetries;
    this.retryCount = 0;
    this.timer = null;
    this.enabled = true;
    this.editVersion = 0;
    this.savedVersion = 0;
    this.inFlight = null;
    this.unsubscribers = [];
    this.lastError = null;
  }

  start() {
    const schedule = () => this.schedule();
    for (const event of ['history.recorded', 'history.applied', 'scene.restored']) {
      this.unsubscribers.push(this.runtime.events.on(event, schedule));
    }
    return this;
  }

  schedule() {
    if (!this.enabled) return;
    this.retryCount = 0;
    this.editVersion++;
    this.runtime.events.emit('scene.autosave.pending', {}, {isolateListeners:true});
    this.#setTimer(this.delayMs);
  }

  get state() {
    if (this.inFlight) return 'saving';
    return this.editVersion === this.savedVersion ? 'saved' : 'dirty';
  }

  async flushPending(options) {
    while (this.state !== 'saved') {
      if (this.inFlight) await this.inFlight;
      else if (!await this.flush(options)) throw new Error('当前世界暂时无法保存');
    }
  }

  #setTimer(delayMs) {
    clearTimeout(this.timer);
    this.timer = setTimeout(async () => {
      try {
        const saved=this.flush();
        if(saved?.then) await saved;
        this.retryCount = 0;
      } catch {
        // A new edit resets the retry budget through schedule().
        if(!this.enabled) return;
        if(this.lastError?.code==='PROJECT_STORAGE_CONFLICT') return;
        if (this.retryCount < this.maxRetries) {
          this.retryCount++;
          this.#setTimer(this.retryDelayMs * 2 ** (this.retryCount - 1));
        } else {
          try {
            this.runtime.events.emit('scene.autosave.retry-exhausted', {
              ...this.lastError, attempts:this.retryCount + 1
            });
          } catch { /* A UI event listener must not crash the timer callback. */ }
        }
      }
    }, delayMs);
  }

  cancelPending() {
    clearTimeout(this.timer);
    this.timer = null;
    this.retryCount = 0;
  }

  flush({switchToken,reset=false}={}) {
    clearTimeout(this.timer);
    this.timer = null;
    if (!this.enabled) return null;
    if((this.blockedKey!=null && this.blockedKey===this.store.key) || this.runtime.faultCode) return null;
    const atSwitchBoundary=this.runtime.ownsWorldSwitch?.(switchToken);
    if(!atSwitchBoundary && (this.runtime.mutationOwner || this.runtime.restoring || this.runtime.history?.pending || this.runtime.history?.suspended)){
      this.#setTimer(this.delayMs);
      return null;
    }
    const version = this.editVersion;
    let stage = 'serialize';
    let scene;
    try {
      scene = this.runtime.serialize({ name: 'AgentScape Autosave' });
      stage = 'storage';
      scene.metadata={...scene.metadata,worldId:this.runtime.environment?.id,revision:this.runtime.revision};
      const saved=reset ? this.store.save(scene,{reset:true}) : this.store.save(scene);
      if(saved?.then) {
        const write = saved.then(receipt=>this.#saved(scene,version,receipt),error=>{
          this.lastError={code:error.code || 'AUTOSAVE_FAILED',stage,message:error.message};
          this.runtime.events.emit('scene.autosave.failed',this.lastError,{isolateListeners:true});
          throw error;
        }).finally(()=>{
          if(this.inFlight===write) this.inFlight=null;
        });
        this.writingVersion=version;
        this.inFlight=write;
        return write;
      }
      this.lastError = null;
      this.retryCount = 0;
    } catch (error) {
      const code = error?.name === 'QuotaExceededError' ? 'AUTOSAVE_QUOTA_EXCEEDED' : 'AUTOSAVE_FAILED';
      this.lastError = { code, stage, message: error?.message || String(error) };
      try { this.runtime.events.emit('scene.autosave.failed', { ...this.lastError, key:this.store.key || null }); }
      catch { /* Preserve the original storage error if a listener throws. */ }
      throw error;
    }
    return this.#saved(scene,version);
  }

  #saved(scene,version,receipt) {
    this.savedVersion=Math.max(this.savedVersion,version);
    this.lastReceipt=receipt;
    if(receipt?.status==='conflict-copy-saved') this.runtime.events.emit('scene.autosave.forked',receipt,{isolateListeners:true});
    this.lastError=null;
    this.runtime.events.emit('scene.autosaved', { objects: scene.objects?.length ?? 0, savedAt: scene.metadata?.savedAt ?? new Date().toISOString() },{isolateListeners:true});
    return scene;
  }

  dispose() {
    if (this.state==='dirty' || (this.inFlight && this.editVersion>this.writingVersion)) {
      try { this.flush()?.catch?.(()=>{}); } catch { /* flush reports the failure */ }
    }
    this.enabled=false;
    this.cancelPending();
    for (const off of this.unsubscribers) off();
    this.unsubscribers = [];
  }
}
