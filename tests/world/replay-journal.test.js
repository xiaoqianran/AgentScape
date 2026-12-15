import { describe, it, expect } from 'vitest';
import { ReplayJournal, stateHash, canonicalize }
  from '../../modules/world/runtime/simulation/ReplayJournal.js';
import { SimulationSession }
  from '../../modules/world/runtime/simulation/SimulationSession.js';

describe('replay journal', () => {
  it('hashes canonically: key order and float noise do not matter', () => {
    expect(stateHash({ b: 1, a: [1.0000001, -0] })).toBe(stateHash({ a: [1, 0], b: 1 }));
    expect(stateHash({ a: 1 })).not.toBe(stateHash({ a: 2 }));
    expect(canonicalize({ x: undefined, y: 1 })).toEqual({ y: 1 });
  });

  it('two deterministic runs produce identical checkpoints; tampering diverges', () => {
    const run = (commands) => {
      const state = { x: 0, v: 0 };
      const journal = new ReplayJournal({ seed: 42, checkpointEvery: 10 });
      const session = new SimulationSession({
        journal,
        snapshotWorld: () => structuredClone(state),
        executeStep: (dt, { tick }) => {
          for (const c of commands.filter(c => c.tick === tick)) state.v += c.command.impulse;
          state.x += state.v * dt;
        }
      });
      for (const c of commands) journal.recordCommand(c.tick, c.command);
      for (let i = 0; i < 30; i++) session.step();
      return journal;
    };
    const commands = [{ tick: 1, command: { impulse: 2 } }, { tick: 15, command: { impulse: -1 } }];
    const a = run(commands), b = run(commands);
    expect(a.checkpoints).toHaveLength(3);
    expect(a.compare(b)).toBeNull();
    const tampered = run([{ tick: 1, command: { impulse: 3 } }, commands[1]]);
    expect(a.compare(tampered)).toMatchObject({ tick: 10, reason: 'hash-mismatch' });
  });

  it('export/restore round-trips and validates', () => {
    const journal = new ReplayJournal({ seed: 7, checkpointEvery: 5 });
    journal.recordCommand(0, { action: 'open', target: 'door' });
    journal.checkpoint(5, { door: 'open' });
    const restored = ReplayJournal.fromExport(journal.export());
    expect(restored.compare(journal)).toBeNull();
    expect(() => ReplayJournal.fromExport({ schema: 'x' })).toThrow('REPLAY_JOURNAL_INVALID');
  });
});
