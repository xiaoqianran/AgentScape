// One destination at a time. Only the latest one needs a path. Keep a short
// receipt trail even if a controller changes its mind several times per tick.
const HISTORY_LIMIT = 8;

function copyTarget(target) {
  if (!Array.isArray(target) || target.length !== 3 ||
      !Number.isFinite(target[0]) || !Number.isFinite(target[1]) || !Number.isFinite(target[2]))
    throw new TypeError('Movement target requires finite [3]');
  return [...target];
}

export class MovementGoal {
  constructor(target, isCurrent, beforeStep = null) {
    this.target = copyTarget(target);
    this.revision = 0;
    this.superseded = [];
    this.isCurrent = isCurrent;
    this.beforeStep = beforeStep;
    this.closed = false;
  }

  get active() { return !this.closed && this.isCurrent(); }

  redirect(expectedRevision, target) {
    if (!this.active) return {status:'closed'};
    if (expectedRevision !== this.revision) return {status:'stale', revision:this.revision};
    const next = copyTarget(target);
    if (this.target.every((v, i) => v === next[i])) return {status:'kept', revision:this.revision};
    this.superseded.push({revision:this.revision, target:this.target});
    if (this.superseded.length > HISTORY_LIMIT) this.superseded.shift();
    this.target = next;
    this.revision++;
    return {status:'accepted', revision:this.revision};
  }

  receipt() {
    return {target:[...this.target], revision:this.revision, superseded:structuredClone(this.superseded)};
  }

  close() { this.closed = true; this.beforeStep = null; }
}
