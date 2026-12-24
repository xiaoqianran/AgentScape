import {
  GenerationJobContractError,
  assertJobIdentityCompatible,
  assertJobTransition,
  jobFactSignature,
  normalizeGenerationJobProjection
} from './GenerationJobProjection.js';

const clone=(value)=>value == null ? value : structuredClone(value);

export class GenerationJobStore {
  constructor() {
    this.jobs=new Map();
    this.idempotency=new Map();
  }

  get(id) {
    const job=this.jobs.get(id);
    return job ? clone(job) : null;
  }

  list() {
    return [...this.jobs.values()].map(clone).sort((a,b)=>Date.parse(b.updatedAt)-Date.parse(a.updatedAt) || a.id.localeCompare(b.id));
  }


  snapshotBaseline() { return new Map([...this.jobs].map(([id,job])=>[id,job.lastEventSequence])); }

  replaceAllAtomically(payloads = [], {baseline=null}={}) {
    if (!Array.isArray(payloads)) {
      throw new GenerationJobContractError('JOB_SNAPSHOT_INVALID','Job snapshot must be an array');
    }
    const duplicateIds=new Set();
    const seenIds=new Set();
    for (const payload of payloads) {
      const id=String(payload?.id || '').trim();
      if (seenIds.has(id)) duplicateIds.add(id);
      seenIds.add(id);
    }
    if (duplicateIds.size) {
      throw new GenerationJobContractError('JOB_SNAPSHOT_DUPLICATE_ID','Job snapshot contains duplicate Job IDs',{
        ids:[...duplicateIds]
      });
    }
    const next=new GenerationJobStore();
    for (const payload of payloads) next.apply(payload);
    // A list may arrive after a newer submit/get/cancel. Preserve current facts
    // and jobs observed during its flight; validate the entire candidate first.
    if (baseline) for (const [id,previous] of this.jobs) {
      const incoming=next.jobs.get(id);
      if (!incoming) {
        if (baseline.get(id)!==previous.lastEventSequence) next.#applyProjection(previous);
        continue;
      }
      assertJobIdentityCompatible(previous,incoming);
      if (incoming.lastEventSequence<previous.lastEventSequence) {
        next.jobs.set(id,previous);
      } else if (incoming.lastEventSequence===previous.lastEventSequence) {
        if (jobFactSignature(incoming)!==jobFactSignature(previous)) {
          throw new GenerationJobContractError('JOB_EVENT_CONFLICT','Same Job event sequence contains conflicting facts',{id,sequence:incoming.lastEventSequence});
        }
      } else assertJobTransition(previous.status,incoming.status);
    }
    this.jobs=new Map(next.jobs);
    this.idempotency=new Map(next.idempotency);
    return this.list();
  }

  apply(payload) {
    return this.#applyProjection(normalizeGenerationJobProjection(payload));
  }

  #applyProjection(next) {
    const idempotentOwner=this.idempotency.get(next.idempotencyKey);
    if (idempotentOwner && idempotentOwner.requestHash !== next.requestHash) {
      throw new GenerationJobContractError('JOB_IDEMPOTENCY_CONFLICT','Same idempotency key cannot represent a different request hash',{
        idempotencyKey:next.idempotencyKey,
        beforeRequestHash:idempotentOwner.requestHash,
        afterRequestHash:next.requestHash,
        beforeJobId:idempotentOwner.jobId,
        afterJobId:next.id
      });
    }
    if (idempotentOwner && idempotentOwner.jobId !== next.id) {
      throw new GenerationJobContractError('JOB_IDEMPOTENCY_CONFLICT','Same idempotency key cannot identify multiple Connector Jobs',{
        idempotencyKey:next.idempotencyKey,
        beforeJobId:idempotentOwner.jobId,
        afterJobId:next.id
      });
    }
    const previous=this.jobs.get(next.id);
    if (!previous) {
      this.jobs.set(next.id,next);
      this.idempotency.set(next.idempotencyKey,{requestHash:next.requestHash,jobId:next.id});
      return {state:'inserted',job:clone(next)};
    }
    assertJobIdentityCompatible(previous,next);
    if (next.lastEventSequence < previous.lastEventSequence) {
      return {state:'stale',job:clone(previous)};
    }
    if (next.lastEventSequence === previous.lastEventSequence) {
      if (jobFactSignature(next) !== jobFactSignature(previous)) {
        throw new GenerationJobContractError('JOB_EVENT_CONFLICT','Same Job event sequence contains conflicting facts',{
          id:next.id,sequence:next.lastEventSequence
        });
      }
      return {state:'idempotent',job:clone(previous)};
    }
    assertJobTransition(previous.status,next.status);
    this.jobs.set(next.id,next);
    return {state:'applied',job:clone(next)};
  }
}
