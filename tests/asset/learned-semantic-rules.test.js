import { describe, it, expect } from 'vitest';
import { LearnedSemanticRules } from '../../modules/asset/model/LearnedSemanticRules.js';
import { SemanticHeuristicPass }
  from '../../modules/asset/production/compiler/passes/SemanticHeuristicPass.js';

const context = (namedNodes, label = 'mystery.glb') => ({
  label, sourceName: 'mystery.glb', geometry: { namedNodes }
});

describe('learned semantic rules', () => {
  it('correction semantics override keyword heuristics for the same structure', async () => {
    const learned = new LearnedSemanticRules();
    const pass = new SemanticHeuristicPass({ learnedRules: learned });
    const before = await pass.run(context(['Frame', 'Panel']));
    expect(before.semantics).toMatchObject({ type: 'object', confidence: 0.2, source: 'heuristic' });
    learned.record(['Panel', 'Frame'], { type: 'school_hinge', tags: ['door'], actions: ['door'] });
    const after = await pass.run(context(['Frame', 'Panel']));
    expect(after.semantics).toMatchObject({ type: 'school_hinge', tags: ['door'],
      actions: ['door'], confidence: 0.9, source: 'correction-template', correctionCount: 1 });
    // Different structure still falls back to heuristics.
    const other = await pass.run(context(['Frame']));
    expect(other.semantics.source).toBe('heuristic');
  });

  it('export/restore round-trips and validates', () => {
    const learned = new LearnedSemanticRules();
    learned.record(['A', 'B'], { type: 'cabinet', tags: ['storage'], actions: ['open'] });
    const restored = new LearnedSemanticRules();
    restored.restore(learned.export());
    expect(restored.lookup(['B', 'A'])).toMatchObject({ type: 'cabinet', count: 1 });
    expect(() => restored.restore([{ nodes: [] }])).toThrow('LEARNED_RULE_INVALID');
  });
});
