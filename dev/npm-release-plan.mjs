// Runs in Actions before npm ci. Only the three explicitly public SDKs are eligible.
const versionPattern = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-(alpha|beta|rc)\.(?:0|[1-9]\d*))?$/;
export function releaseTag(version) {
  const match = typeof version === 'string' && versionPattern.exec(version);
  if (!match) throw new Error('Unsupported version: ' + version);
  return match[1] && match[1] !== 'beta' ? match[1] : 'latest';
}

// Actions plans run before npm ci. Compare only the narrow release grammar above.
export function requireForwardVersion(old, next) {
  const tuple = v => {
    releaseTag(v);
    const [base, pre] = v.split('-'), [stage, number] = pre?.split('.') ?? [];
    return [...base.split('.').map(BigInt), BigInt(['alpha','beta','rc',undefined].indexOf(stage)), BigInt(number ?? 0)];
  };
  const prior = tuple(old), current = tuple(next);
  const index = prior.findIndex((x, i) => x !== current[i]);
  if (index >= 0 && prior[index] > current[index]) throw new Error('Refusing version downgrade: ' + old + ' → ' + next);
}

export function planRelease({ packages, event, ref, before, requested, target = 'all', readPrevious }) {
  const isMain = ref === 'refs/heads/main';
  const isTag = event === 'push' && ref === 'refs/tags/npm-v' + requested && target === 'all';
  if (!(isMain && ['workflow_dispatch','push'].includes(event)) && !isTag)
    throw new Error('Release requires main or an exact coordinated npm-v tag');
  if (target !== 'all' && !packages.some(p => p.name === target)) throw new Error('Unknown release package');
  if (event === 'push' && ref === 'refs/heads/main') {
    if (!/^[a-f0-9]{40}$/.test(before ?? '') || /^0+$/.test(before))
      throw new Error('Cannot establish previous SDK versions; use an explicit release dispatch');
    if (requested || target !== 'all') throw new Error('Unexpected main push override');
    return packages.filter(p => {
      const old = readPrevious(before, p);
      requireForwardVersion(old, p.version); // Invalid/incomplete history or a rollback must not publish.
      return old !== p.version;
    });
  }
  if (!requested) throw new Error('An explicit release version is required');
  const selected = packages.filter(p => target === 'all' || p.name === target);
  if (selected.some(p => p.version !== requested))
    throw new Error('Requested version does not match every selected package');
  return selected;
}

export function checkedTargets(packages, serialized) {
  const keys = JSON.parse(serialized || 'null');
  const selected = packages.filter(p => Array.isArray(keys) && keys.includes(p.name + '@' + p.version));
  if (!selected.length || selected.length !== keys.length) throw new Error('Invalid release targets for this commit');
  return selected;
}
