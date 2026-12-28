import { describe, expect, it } from 'vitest';
import { TraceRecorder } from '../../foundation/TraceRecorder.js';

describe('TraceRecorder', () => {
  it('creates and verifies a chained audit trace', () => {
    const trace = new TraceRecorder();
    trace.emit('a', { x: 1 }, { actor: 'agent' });
    trace.emit('b', { y: 2 }, { actor: 'world' });
    expect(trace.verify()).toMatchObject({ ok: true, entries: 2 });
    expect(trace.list()[1].integrity.previousHash).toBe(trace.list()[0].integrity.hash);
  });

  it('keeps verification valid after the retention window trims old entries', () => { const trace = new TraceRecorder({ limit: 2 }); trace.emit('a'); trace.emit('b'); trace.emit('c'); expect(trace.list()).toHaveLength(2); expect(trace.verify()).toMatchObject({ ok:true, entries:2 }); });

  it('summarizes binary payloads instead of retaining large buffers', () => { const trace = new TraceRecorder(); trace.emit('binary', { bytes: new Uint8Array(1024) }); expect(trace.list()[0].payload.bytes).toEqual({ type:'Uint8Array', bytes:1024 }); });

  it('rejects unissued parents while allowing an evicted earlier audit sequence', () => {
    const trace = new TraceRecorder({limit:1});
    expect(()=>trace.emit('bad',{}, {causedBy:[999]})).toThrow('Invalid trace parent sequence');
    const first=trace.emit('first');trace.emit('second');
    trace.emit('third',{}, {causedBy:[first.seq]});expect(trace.verify().ok).toBe(true);
  });

  it('detaches input references, returned events and read results', () => {
    const trace=new TraceRecorder();const first=trace.emit('first');const parents=[first.seq];
    const second=trace.emit('second',{nested:{value:1}},{causedBy:parents});
    parents.push(99);second.payload.nested.value=2;trace.list()[1].payload.nested.value=3;
    expect(trace.list()[1]).toMatchObject({causedBy:[first.seq],payload:{nested:{value:1}}});
    expect(trace.verify().ok).toBe(true);
  });

  it('does not let a mutating or throwing observer corrupt or abort the trace', () => {
    const trace=new TraceRecorder({events:{emit(_type,entry){entry.payload.x=9;throw Error('observer');}}});
    expect(()=>trace.emit('a',{x:1})).not.toThrow();
    expect(trace.list()[0].payload.x).toBe(1);expect(trace.verify().ok).toBe(true);
  });

  it('detects tampering', () => {
    const trace = new TraceRecorder();
    trace.emit('a', { x: 1 });
    trace.entries[0].payload.x = 99;
    expect(trace.verify().ok).toBe(false);
  });
});
