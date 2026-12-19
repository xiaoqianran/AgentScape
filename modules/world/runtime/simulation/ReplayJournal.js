// Deterministic replay journal: canonical state hashing + command log +
// periodic checkpoints. Two runs with the same seed and commands must produce
// identical checkpoint hashes; the first mismatching checkpoint localizes
// divergence. Hashing is FNV-1a 64 over canonical JSON (sorted keys, floats
// rounded to 1e-6) so it runs identically in browser and Node.
export const REPLAY_JOURNAL_SCHEMA = 'agentscape.replay-journal';
export const REPLAY_JOURNAL_VERSION = 1;
const RUNTIME_FIELDS = Object.freeze(['physicsBackend','physicsVersion','platform']);
const metadataValue = (value) => value == null ? null
  : typeof value === 'string' || typeof value === 'number'
    ? (String(value).trim().slice(0,200) || null) : null;

function normalizeRuntime(runtime = {}) {
  if (!runtime || typeof runtime !== 'object' || Array.isArray(runtime))
    throw new TypeError('runtime metadata must be an object');
  return Object.fromEntries(RUNTIME_FIELDS.map(key => [key, metadataValue(runtime[key])]));
}

export function canonicalize(value) {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError('canonicalize: non-finite number');
    const rounded = Math.round(value * 1e6) / 1e6;
    return rounded === 0 ? 0 : rounded;
  }
  if (Array.isArray(value)) return value.map(canonicalize);
  if (typeof value === 'object') {
    const out = {};
    for (const key of Object.keys(value).sort()) {
      if (value[key] !== undefined) out[key] = canonicalize(value[key]);
    }
    return out;
  }
  throw new TypeError('canonicalize: unsupported type ' + typeof value);
}

export function stateHash(value) {
  const text = JSON.stringify(canonicalize(value));
  let hash = 0xcbf29ce484222325n;
  for (let i = 0; i < text.length; i++) {
    hash ^= BigInt(text.charCodeAt(i));
    hash = (hash * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return hash.toString(16).padStart(16, '0');
}

export class ReplayJournal {
  constructor({ seed = 0, checkpointEvery = 60, runtime = {} } = {}) {
    if (!Number.isSafeInteger(seed)) throw new TypeError('seed must be an integer');
    if (!Number.isInteger(checkpointEvery) || checkpointEvery < 1)
      throw new TypeError('checkpointEvery must be a positive integer');
    this.seed = seed;
    this.checkpointEvery = checkpointEvery;
    this.runtime = normalizeRuntime(runtime);
    this.entries = [];
    this.checkpoints = [];
  }

  recordCommand(tick, command) {
    if (!Number.isSafeInteger(tick) || tick < 0) throw new TypeError('tick must be a non-negative integer');
    this.entries.push({ tick, command: canonicalize(command) });
    return this.entries.length;
  }

  checkpoint(tick, state) {
    const entry = { tick, hash: stateHash(state) };
    this.checkpoints.push(entry);
    return entry;
  }

  export() {
    return {
      schema: REPLAY_JOURNAL_SCHEMA, schemaVersion: REPLAY_JOURNAL_VERSION,
      seed: this.seed, checkpointEvery: this.checkpointEvery,
      runtime: structuredClone(this.runtime),
      entries: structuredClone(this.entries),
      checkpoints: structuredClone(this.checkpoints)
    };
  }

  static validate(input) {
    if (!input || input.schema !== REPLAY_JOURNAL_SCHEMA
      || input.schemaVersion !== REPLAY_JOURNAL_VERSION
      || !Number.isSafeInteger(input.seed)
      || !Array.isArray(input.entries) || !Array.isArray(input.checkpoints)
      || input.entries.some(e => !Number.isSafeInteger(e?.tick) || e.tick < 0 || !('command' in e))
      || input.checkpoints.some(c => !Number.isSafeInteger(c?.tick) || !/^[0-9a-f]{16}$/.test(c?.hash || ''))
      || (input.runtime !== undefined && (!input.runtime || typeof input.runtime !== 'object' || Array.isArray(input.runtime)
        || RUNTIME_FIELDS.some(key => input.runtime[key] != null && typeof input.runtime[key] !== 'string'))))
      throw new Error('REPLAY_JOURNAL_INVALID');
    return input;
  }

  static fromExport(input) {
    ReplayJournal.validate(input);
    const journal = new ReplayJournal({ seed: input.seed, checkpointEvery: input.checkpointEvery, runtime: input.runtime || {} });
    journal.entries = structuredClone(input.entries);
    journal.checkpoints = structuredClone(input.checkpoints);
    return journal;
  }

  /** Compare runtime metadata first, then checkpoint hashes. */
  compare(other) {
    const otherRuntime = normalizeRuntime(other?.runtime || {});
    if (JSON.stringify(this.runtime) !== JSON.stringify(otherRuntime))
      return { tick: null, reason: 'runtime-mismatch',
        expected: structuredClone(this.runtime), actual: structuredClone(otherRuntime) };
    const theirs = new Map(other.checkpoints.map(c => [c.tick, c.hash]));
    for (const mine of this.checkpoints) {
      const hash = theirs.get(mine.tick);
      if (hash === undefined) return { tick: mine.tick, expected: mine.hash, actual: null, reason: 'missing-checkpoint' };
      if (hash !== mine.hash) return { tick: mine.tick, expected: mine.hash, actual: hash, reason: 'hash-mismatch' };
    }
    if (other.checkpoints.length > this.checkpoints.length) {
      const extra = other.checkpoints[this.checkpoints.length];
      return { tick: extra.tick, expected: null, actual: extra.hash, reason: 'extra-checkpoint' };
    }
    return null;
  }
}
