// Only observed runtimes retain bounded revision invalidations, never world state.
const journals = new WeakMap();
const capacity = 128;
export function advanceWorldRevision(world) {
  const revision = ++world.revision;
  const entries = journals.get(world);
  if (entries) {
    if (entries.length === capacity) entries.shift();
    entries.push(revision);
  }
}
export function readWorldRevisions(world, worldSessionId, after, limit = 32) {
  if (!journals.has(world)) journals.set(world, []);
  const entries = journals.get(world);
  const head = world.revision;
  const cursor = revision => ({worldSessionId, revision});
  const reset = () => ({status:'snapshot-required', cursor:cursor(head), revisions:[], hasMore:false});
  if (!after || after.worldSessionId !== worldSessionId || after.revision > head ||
      after.revision < (entries.length ? entries[0] - 1 : head)) {
    return reset();
  }
  const revisions = entries.filter(value => value > after.revision).slice(0, limit);
  if ((!revisions.length && after.revision < head) ||
      revisions.some((value,index) => value !== after.revision + index + 1)) return reset();
  const last = revisions.at(-1) ?? after.revision;
  return {status:'ok', cursor:cursor(last), revisions, hasMore:last < head};
}
