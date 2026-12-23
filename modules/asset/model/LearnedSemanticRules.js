// Learned semantic rules: corrections feed back into inference. When a human
// or AI corrects a definition, its confirmed semantics are remembered against
// a source hash; old name-only records remain advisory. A matching hash
// proves source identity, not a verified semantic action.
const clone = value => structuredClone(value);
const nodeKey = names => [...new Set((names || []).filter(Boolean).map(String))].sort().join('\n');

const sourceKey = (names,sourceHash) => sourceHash ? 'sha256:'+sourceHash : 'nodes:'+nodeKey(names);
const validHash = value => typeof value==='string' && /^[a-f0-9]{64}$/.test(value);
export class LearnedSemanticRules {
  constructor() { this.rules = new Map(); }

  /** Remember confirmed semantics for a named-node structure. Latest wins. */
  record(namedNodes, semantics, sourceHash = null) {
    if (!nodeKey(namedNodes) || !semantics?.type || (sourceHash!==null && !validHash(sourceHash))) return null;
    const key = sourceKey(namedNodes,sourceHash);
    const existing = this.rules.get(key);
    const rule = {
      type: String(semantics.type),
      tags: [...new Set(semantics.tags || [])],
      actions: [...new Set(semantics.actions || [])],
      count: (existing?.count || 0) + 1,
      source: 'correction',nodes:nodeKey(namedNodes).split('\n'),...(sourceHash?{sourceHash}:{})
    };
    this.rules.set(key, rule);
    return clone(rule);
  }

  lookup(namedNodes,sourceHash=null) {
    const rule = this.rules.get(sourceKey(namedNodes,sourceHash));
    return rule ? clone(rule) : null;
  }

  export() {
    return [...this.rules.values()].map(clone);
  }

  restore(input = []) {
    if (!Array.isArray(input) || input.length > 512) throw new Error('LEARNED_RULE_LIMIT');
    const next = new Map();
    for (const item of input) {
      if (!item || !Array.isArray(item.nodes) || !item.nodes.length || typeof item.type !== 'string' || (item.sourceHash!=null && !validHash(item.sourceHash)))
        throw new Error('LEARNED_RULE_INVALID');
      next.set(sourceKey(item.nodes,item.sourceHash), {
        type: item.type, tags: [...new Set(item.tags || [])],
        actions: [...new Set(item.actions || [])],
        count: Number.isSafeInteger(item.count) ? item.count : 1, source: 'correction',
        nodes:nodeKey(item.nodes).split('\n'),...(item.sourceHash?{sourceHash:item.sourceHash}:{})
      });
    }
    this.rules = next;
    return { restored: next.size };
  }
}
