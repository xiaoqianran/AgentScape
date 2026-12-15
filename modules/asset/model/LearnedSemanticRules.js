// Learned semantic rules: corrections feed back into inference. When a human
// or AI corrects a definition, its confirmed semantics are remembered against
// the named-node structure; the heuristic pass consults these before keyword
// rules, so the same structure is inferred correctly next time.
const clone = value => structuredClone(value);
const nodeKey = names => [...new Set((names || []).filter(Boolean).map(String))].sort().join('\n');

export class LearnedSemanticRules {
  constructor() { this.rules = new Map(); }

  /** Remember confirmed semantics for a named-node structure. Latest wins. */
  record(namedNodes, semantics) {
    const key = nodeKey(namedNodes);
    if (!key || !semantics?.type) return null;
    const existing = this.rules.get(key);
    const rule = {
      type: String(semantics.type),
      tags: [...new Set(semantics.tags || [])],
      actions: [...new Set(semantics.actions || [])],
      count: (existing?.count || 0) + 1,
      source: 'correction'
    };
    this.rules.set(key, rule);
    return clone(rule);
  }

  lookup(namedNodes) {
    const rule = this.rules.get(nodeKey(namedNodes));
    return rule ? clone(rule) : null;
  }

  export() {
    return [...this.rules.entries()].map(([key, rule]) => ({ nodes: key.split('\n'), ...clone(rule) }));
  }

  restore(input = []) {
    if (!Array.isArray(input) || input.length > 512) throw new Error('LEARNED_RULE_LIMIT');
    const next = new Map();
    for (const item of input) {
      if (!item || !Array.isArray(item.nodes) || !item.nodes.length || typeof item.type !== 'string')
        throw new Error('LEARNED_RULE_INVALID');
      next.set(nodeKey(item.nodes), {
        type: item.type, tags: [...new Set(item.tags || [])],
        actions: [...new Set(item.actions || [])],
        count: Number.isSafeInteger(item.count) ? item.count : 1, source: 'correction'
      });
    }
    this.rules = next;
    return { restored: next.size };
  }
}
