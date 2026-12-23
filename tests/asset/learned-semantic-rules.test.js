import { describe, it, expect } from 'vitest';
import { assetDigest } from '../../modules/asset/model/AssetInputContracts.js';
import { LearnedSemanticRules } from '../../modules/asset/model/LearnedSemanticRules.js';
import { SemanticHeuristicPass }
  from '../../modules/asset/production/compiler/passes/SemanticHeuristicPass.js';

const context = (namedNodes, bytes = new Uint8Array([1])) => ({
  label:'mystery.glb', sourceName:'mystery.glb', geometry:{namedNodes},bytes
});

describe('learned semantic rules', () => {
  it('correction semantics override keyword heuristics for the same structure', async () => {
    const learned = new LearnedSemanticRules();
    const pass = new SemanticHeuristicPass({ learnedRules: learned });
    const before = await pass.run(context(['Frame', 'Panel']));
    expect(before.semantics).toMatchObject({ type: 'object', confidence: 0.2, source: 'heuristic' });
    const semantic={type:'school_hinge',tags:['door'],actions:['door']};
    learned.record(['Panel','Frame'],semantic);
    expect((await pass.run(context(['Panel','Frame']))).semantics.source).toBe('heuristic');
    learned.record(['Panel','Frame'],semantic,await assetDigest(new Uint8Array([1])));
    const after = await pass.run(context(['Frame', 'Panel']));
    expect(after.semantics).toMatchObject({ type: 'school_hinge', tags: ['door'],
      actions: ['move'], confidence: 0.9, source: 'correction-template', correctionCount: 1 });
    // Different structure still falls back to heuristics.
    const restored=new LearnedSemanticRules();
    restored.restore(learned.export());
    expect((await new SemanticHeuristicPass({learnedRules:restored}).run(context(['Node_renamed']))).semantics.source).toBe('correction-template');
    const other = await pass.run(context(['Panel','Frame'],new Uint8Array([2])));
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
