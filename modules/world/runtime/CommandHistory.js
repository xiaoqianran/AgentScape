export class CommandHistory {
  constructor({ apply, runExclusive = (operation) => operation(), limit = 100, onCommit = () => {}, events = null } = {}) {
    this.apply = apply;
    this.onCommit = onCommit;
    this.runExclusive = runExclusive;
    this.limit = limit;
    this.events = events;
    this.undoStack = [];
    this.redoStack = [];
    this.pending = null;
    this.suspended = false;
    this.applying = false;
  }

  notify(type, payload) {
    this.events?.emit(type, payload, { isolateListeners:true });
  }

  begin(label, before, beforePhysics) {
    if (this.suspended || this.pending) return false;
    this.pending = { label, before, beforePhysics };
    return true;
  }

  commit(after, meta = {}, afterPhysics) {
    if (this.suspended || !this.pending) return false;
    const command = { ...this.pending, after, afterPhysics, meta, at: Date.now() };
    this.pending = null;
    if (JSON.stringify(command.before) === JSON.stringify(command.after) && JSON.stringify(command.beforePhysics) === JSON.stringify(afterPhysics)) return false;
    this.undoStack.push(command);
    if (this.undoStack.length > this.limit) this.undoStack.shift();
    this.redoStack.length = 0;
    this.onCommit();
    this.notify('history.changed', this.status());
    this.notify('history.recorded', { label: command.label, meta });
    return true;
  }

  /**
   * Interleave a non-WorldSerializer edit in the same Runtime history timeline.
   * Caller owns the already committed mutation and supplies reversible, local
   * serializable state. Applying an old command remains guarded by runExclusive.
   */
  recordExternal(label, before, after, apply, meta = {}) {
    if (this.suspended || this.pending || this.applying) {
      const error = new Error('History is busy');
      error.code = 'WORLD_MUTATION_BUSY';
      throw error;
    }
    if (typeof apply !== 'function') throw new TypeError('External history requires apply');
    if (JSON.stringify(before) === JSON.stringify(after)) return false;
    this.undoStack.push({label,before:structuredClone(before),after:structuredClone(after),apply,meta,at:Date.now()});
    if (this.undoStack.length > this.limit) this.undoStack.shift();
    this.redoStack.length = 0;
    this.onCommit();
    this.notify('history.changed',this.status());
    this.notify('history.recorded',{label,meta});
    return true;
  }

  cancel() { this.pending = null; }
  canUndo() { return this.undoStack.length > 0; }
  canRedo() { return this.redoStack.length > 0; }
  status() { return { undo: this.undoStack.length, redo: this.redoStack.length, canUndo: this.canUndo(), canRedo: this.canRedo() }; }

  async undo() { return this.step('undo'); }
  async redo() { return this.step('redo'); }

  // 恢复成功后才转移历史栈：apply 抛错时命令留在原栈，历史记录不会丢失。
  // applying 同时阻止重入，避免 UI 连点让两次恢复交错执行。
  async step(direction) {
    if (this.applying) return false;
    if (this.pending) {
      const error = new Error('Cannot restore history during an unfinished mutation');
      error.code = 'WORLD_MUTATION_BUSY';
      throw error;
    }
    return this.runExclusive(() => this.applyStep(direction));
  }

  async applyStep(direction) {
    const undoing = direction === 'undo';
    const from = undoing ? this.undoStack : this.redoStack;
    const to = undoing ? this.redoStack : this.undoStack;
    if (!from.length) return false;
    const command = from[from.length - 1];
    this.applying = true;
    this.suspended = true;
    try {
      const state = undoing ? command.before : command.after;
      if (command.apply) await command.apply(state);
      else await this.apply(state, undoing ? command.beforePhysics : command.afterPhysics);
    } finally {
      this.suspended = false;
      this.applying = false;
    }
    from.pop();
    to.push(command);
    this.onCommit();
    this.notify('history.changed', this.status());
    this.notify('history.applied', { direction, label: command.label });
    return command;
  }

  clear() {
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    this.pending = null;
    this.notify('history.changed', this.status());
  }
}
