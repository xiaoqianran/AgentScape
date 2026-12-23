import { describe, it, expect } from 'vitest';
import { CorrectionTemplateStore, structureFingerprint }
  from '../../application/object-forge/CorrectionTemplates.js';

const draft = (color = '#b07849', open = 1.4) => ({
  schema: 'agentscape.mechanical-draft', schemaVersion: 1, name: 'Door', type: 'door',
  components: [
    { id: 'Frame', parent: null, shape: 'box', position: [-.78, 1, 0], size: [.1, 2, .12], color: '#778899', collision: true },
    { id: 'Panel', parent: null, shape: 'box', position: [.65, 0, 0], size: [1.25, 1.9, .06], color, collision: true }
  ],
  motions: [{ id: 'door', node: 'Panel', type: 'revolute', axis: [0, 1, 0], limits: [0, 1.57], open, mass: 5 }]
});

describe('correction templates', () => {
  it('fingerprints structure, ignoring corrected values', () => {
    expect(structureFingerprint(draft()).hash)
      .toBe(structureFingerprint(draft('#dd8844', 1.2)).hash);
    const renamed = draft(); renamed.components[1].id = 'Leaf';
    expect(structureFingerprint(renamed).hash).not.toBe(structureFingerprint(draft()).hash);
    const wrongAxis=draft();wrongAxis.motions[0].axis=[1,0,0];
    expect(structureFingerprint(wrongAxis).key).not.toBe(structureFingerprint(draft()).key);
    const welded=draft();welded.components[1].collision=false;
    expect(structureFingerprint(welded).key).not.toBe(structureFingerprint(draft()).key);
    const resized=draft();resized.components[1].size=[1,1,.06];
    expect(structureFingerprint(resized).key).not.toBe(structureFingerprint(draft()).key);
  });

  it('suggests remembered changes only when values still differ', () => {
    const store = new CorrectionTemplateStore();
    store.record(draft(), [{ path: '/components/@Panel/color', previous: '#b07849', next: '#dd8844' }]);
    const [suggestion] = store.suggest(draft());
    expect(suggestion).toMatchObject({ count: 1, verification: 'not-run',
      application: 'preview-then-apply',
      changes: [{ path: '/components/@Panel/color', value: '#dd8844' }] });
    // Already-corrected instance gets no suggestion.
    expect(store.suggest(draft('#dd8844'))).toEqual([]);
    // Different structure gets no suggestion.
    const other = draft(); other.components.pop();
    expect(store.suggest(other)).toEqual([]);
  });

  it('latest correction wins per path and survives export/restore', () => {
    const store = new CorrectionTemplateStore();
    store.record(draft(), [{ path: '/motions/@door/open', previous: 1.4, next: 1.2 }]);
    store.record(draft(), [{ path: '/motions/@door/open', previous: 1.2, next: 1.1 }]);
    const restored = new CorrectionTemplateStore();
    restored.restore(store.export());
    expect(restored.suggest(draft())[0]).toMatchObject({ count: 2,
      changes: [{ path: '/motions/@door/open', value: 1.1 }] });
    expect(() => restored.restore([{ fingerprint: 'x' }])).toThrow('CORRECTION_TEMPLATE_INVALID');
  });
});
