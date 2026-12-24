const copy=value=>value===undefined?undefined:structuredClone(value);
const detachedCommand=({apply,...data})=>({...copy(data),...(apply?{apply}:{})});

export class CommandHistory {
  constructor({ apply, runExclusive = (operation) => operation(), limit = 100, onCommit = () => {}, events = null, assertAvailable = () => {} } = {}) {
    this.apply = apply;
    this.onCommit = onCommit;
    this.runExclusive = runExclusive;
    this.assertAvailable = assertAvailable;
    this.disposed = false;
    this.limit = limit;
    this.events = events;
    this.undoStack = [];
    this.redoStack = [];
    this.pending = null;
    this.suspended = false;
    this.applying = false;
    this.lastSkipped = null;
  }

  assertOpen() {
    this.assertAvailable();
    if (this.disposed) throw Object.assign(new Error('HISTORY_DISPOSED'), {code:'HISTORY_DISPOSED'});
  }

  notify(type, payload) {
    this.events?.emit(type, payload, { isolateListeners:true });
  }

  begin(label, before, beforePhysics) {
    this.assertOpen();
    if (this.suspended || this.pending) return false;
    this.pending = { label, before:copy(before), beforePhysics:copy(beforePhysics) };
    return true;
  }

  commit(after, meta = {}, afterPhysics) {
    this.assertOpen();
    if (this.suspended || !this.pending) return false;
    const command = { ...this.pending, after:copy(after), afterPhysics:copy(afterPhysics), meta:copy(meta), at: Date.now() };
    this.pending = null;
    if (JSON.stringify(command.before) === JSON.stringify(command.after) && JSON.stringify(command.beforePhysics) === JSON.stringify(afterPhysics)) return false;
    this.undoStack.push(command);
    if (this.undoStack.length > this.limit) this.undoStack.shift();
    this.redoStack.length = 0;
    this.lastSkipped = null;
    this.onCommit();
    this.notify('history.changed', this.status());
    this.notify('history.recorded', { label: command.label, meta:copy(command.meta) });
    return true;
  }

  /**
   * Interleave a non-WorldSerializer edit in the same Runtime history timeline.
   * Caller owns the already committed mutation and supplies reversible, local
   * serializable state. Applying an old command remains guarded by runExclusive.
   */
  recordExternal(label, before, after, apply, meta = {}) {
    this.assertOpen();
    if (this.suspended || this.pending || this.applying) {
      const error = new Error('History is busy');
      error.code = 'WORLD_MUTATION_BUSY';
      throw error;
    }
    if (typeof apply !== 'function') throw new TypeError('External history requires apply');
    if (JSON.stringify(before) === JSON.stringify(after)) return false;
    this.undoStack.push({label,before:copy(before),after:copy(after),apply,meta:copy(meta),at:Date.now()});
    if (this.undoStack.length > this.limit) this.undoStack.shift();
    this.redoStack.length = 0;
    this.lastSkipped = null;
    this.onCommit();
    this.notify('history.changed',this.status());
    this.notify('history.recorded',{label,meta});
    return true;
  }

  cancel() { this.pending = null; }
  canUndo() { return this.undoStack.length > 0; }
  canRedo() { return this.redoStack.length > 0; }
  status() { return { undo: this.undoStack.length, redo: this.redoStack.length, canUndo: this.canUndo(), canRedo: this.canRedo(), ...(this.lastSkipped?{lastSkipped:copy(this.lastSkipped)}:{}) }; }

  async undo() { return this.step('undo'); }
  async redo() { return this.step('redo'); }

  // 恢复成功后才转移历史栈：apply 抛错时命令留在原栈，历史记录不会丢失。
  // applying 同时阻止重入，避免 UI 连点让两次恢复交错执行。
  async step(direction) {
    this.assertOpen();
    if (this.applying) return false;
    if (this.pending) {
      const error = new Error('Cannot restore history during an unfinished mutation');
      error.code = 'WORLD_MUTATION_BUSY';
      throw error;
    }
    const expected=(direction==='undo'?this.undoStack:this.redoStack).at(-1);
    if(!expected){this.lastSkipped=null;return false;}
    return this.runExclusive(() => this.applyStep(direction,expected));
  }

  async applyStep(direction,expected) {
    this.assertOpen();
    if(this.applying)return false;
    if(this.pending)throw Object.assign(new Error('Cannot restore history during an unfinished mutation'),{code:'WORLD_MUTATION_BUSY'});
    const undoing = direction === 'undo';
    const from = undoing ? this.undoStack : this.redoStack;
    const to = undoing ? this.redoStack : this.undoStack;
    if (!from.length) return false;
    const command = from[from.length - 1];
    if(expected&&command!==expected)return false;
    this.applying = true;
    this.suspended = true;
    this.lastSkipped=null;
    let skipped=null;
    try {
      // Restore owns its input. A partially failing or mutating restore
      // must never corrupt the historical source or the next retry.
      const state = copy(undoing ? command.before : command.after);
      if (command.apply) await command.apply(state);
      else await this.apply(state, copy(undoing ? command.beforePhysics : command.afterPhysics));
      this.assertOpen();
    } catch(error) {
      // A code-owned object may have disappeared since its edit was recorded.
      // Only this exact external command + missing-object error is non-replayable;
      // all other failures preserve the original command for a safe retry.
      if(command.label!=='scene:editNative'||!command.apply||command.meta?.source!=='scene-api'||
        typeof command.meta.id!=='string'||error?.code!=='NATIVE_EDIT_OBJECT_NOT_FOUND')throw error;
      this.assertOpen();
      skipped={direction,label:command.label,id:command.meta.id,reason:error.code};
    } finally {
      this.suspended = false;
      this.applying = false;
    }
    from.pop();
    if(skipped){
      this.lastSkipped=skipped;
      this.onCommit();
      this.notify('history.changed',this.status());
      this.notify('history.skipped',copy(skipped));
      return false; // This click only discards the stale command, never performs an older edit.
    }
    to.push(command);
    this.onCommit();
    this.notify('history.changed', this.status());
    this.notify('history.applied', { direction, label: command.label });
    return detachedCommand(command);
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.pending = null;
    this.undoStack.length = 0;
    this.redoStack.length = 0;
  }

  clear() {
    this.assertOpen();
    if(this.applying)throw Object.assign(new Error('Cannot clear history while restoring'),{code:'WORLD_MUTATION_BUSY'});
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    this.pending = null;
    this.lastSkipped = null;
    this.notify('history.changed', this.status());
  }
}
