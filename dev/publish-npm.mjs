import { execFileSync } from 'node:child_process';
import { appendFileSync, createReadStream, mkdirSync, readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { confirmPublished, lookupRegistry } from './npm-release-confirmation.mjs';
import { publishPackages } from './npm-release-upload.mjs';
import { checkedTargets, planRelease, releaseTag, requireForwardVersion } from './npm-release-plan.mjs';

const root = resolve(import.meta.dirname, '..');
const registry = 'https://registry.npmjs.org/';
const destination = resolve(root, '.tmp-npm-release');
const eligible = [
  ['sdk/typescript', 'agentscape3d'],
  ['sdk/engine', 'agentscape3d-engine'],
  ['sdk/studio', 'agentscape3d-studio'],
  ['sdk/runtime', 'agentscape3d-runtime'],
  ['sdk/providers/rapier', 'agentscape3d-physics-rapier'],
  ['sdk/providers/jolt', 'agentscape3d-physics-jolt'],
  ['sdk/providers/recast', 'agentscape3d-navigation-recast']
].map(([folder, name]) => {
  const directory = resolve(root, folder);
  const manifest = JSON.parse(readFileSync(resolve(directory, 'package.json'), 'utf8'));
  if (manifest.name !== name || manifest.private || manifest.publishConfig?.registry !== registry ||
      manifest.publishConfig?.access !== 'public') throw new Error('Invalid release manifest: ' + name);
  const tag = releaseTag(manifest.version);
  if (manifest.publishConfig.tag !== tag) throw new Error('Invalid release tag for ' + name);
  return { directory, name, version: manifest.version, tag };
});

const mode = process.argv[2];
// Both verify and main CI always pack the complete allowlist, so same-commit
// artifact recovery is independent of the subset selected for this release.
const packages = ['preflight', 'verify-artifacts', 'publish', 'confirm'].includes(mode)
  ? checkedTargets(eligible, process.env.RELEASE_TARGETS) : eligible;
const npm = (args, cwd = root) => execFileSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', args,
  { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], shell: process.platform === 'win32' });
const tarball = p => resolve(destination, p.name + '-' + p.version + '.tgz');

function verifyArchive(pkg) {
  const path = tarball(pkg);
  if (!existsSync(path)) throw new Error('Missing tarball: ' + pkg.name);
  const manifest = JSON.parse(execFileSync('tar', ['-xOf', path, 'package/package.json'], { encoding:'utf8', maxBuffer:1_000_000 }));
  if (manifest.name !== pkg.name || manifest.version !== pkg.version || manifest.private ||
      manifest.publishConfig?.registry !== registry || manifest.publishConfig?.access !== 'public' ||
      manifest.publishConfig?.tag !== pkg.tag) throw new Error('Archive manifest mismatch: ' + pkg.name);
}
const summary = text => {
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text + '\n');
};
async function integrityOf(path) {
  const hash = createHash('sha512');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return 'sha512-' + hash.digest('base64');
}
function requireIntegrities(input) {
  if (!input || typeof input !== 'object' || Object.keys(input).length !== packages.length ||
      packages.some(p => !/^sha512-[A-Za-z0-9+/]{86}==$/.test(input[p.name] ?? '')))
    throw new Error('Missing or invalid release artifact integrity receipts');
  return input;
}

if (mode === 'plan') {
  const ref = process.env.GITHUB_REF;
  const tagVersion = ref?.startsWith('refs/tags/npm-v') ? ref.slice('refs/tags/npm-v'.length) : undefined;
  if (tagVersion && process.env.GITHUB_ACTIONS === 'true') {
    execFileSync('git', ['merge-base', '--is-ancestor', 'HEAD', 'origin/main'], { cwd: root, stdio: 'inherit' });
  }
  const selected = planRelease({
    packages: eligible, event: process.env.GITHUB_EVENT_NAME, ref, before: process.env.PREVIOUS_SHA,
    requested: tagVersion ?? process.env.REQUESTED_VERSION,
    target: tagVersion ? 'all' : process.env.REQUESTED_PACKAGE || 'all',
    readPrevious: (sha, p) => {
      const prior = JSON.parse(execFileSync('git',
      ['show', sha + ':' + p.directory.slice(root.length + 1).replaceAll('\\', '/') + '/package.json'],
      { cwd: root, encoding: 'utf8' }));
      if (prior.name !== p.name) throw new Error('Release history has a different package name: ' + p.name);
      // Bootstrap only the previous, explicitly private development sentinel.
      return prior.private === true && prior.version === '0.0.0-development' ? '0.0.0' : prior.version;
    }
  });
  const keys = selected.map(p => p.name + '@' + p.version);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT,
    'targets=' + JSON.stringify(keys) + '\nshould_publish=' + (keys.length !== 0) + '\n');
  console.log('Release plan:', keys.length ? keys.join(', ') : 'unchanged; no upload');
} else if (mode === 'preflight') {
  const records = await Promise.all(packages.map(p => lookupRegistry(p.name, p.version)));
  const occupied = packages.filter((p, i) => records[i] !== null);
  if (occupied.length) throw new Error('No verified original artifact available for published version: ' +
    occupied.map(p => p.name + '@' + p.version).join(', ') + '; use the original artifact or a new version');
  console.log('All release versions are available.');
} else if (mode === 'pack') {
  mkdirSync(destination, { recursive: true });
  for (const p of packages) {
    const result = JSON.parse(npm(['pack', '--ignore-scripts', '--json', '--pack-destination', destination], p.directory));
    const packed = Array.isArray(result) ? result[0] : result[p.name];
    if (!packed || packed.name !== p.name || packed.version !== p.version || !existsSync(tarball(p))) throw new Error('Unexpected tarball: ' + p.name);
    // npm pack can succeed without a dist directory; refuse incomplete public entry points.
    const manifest = JSON.parse(readFileSync(resolve(p.directory, 'package.json'), 'utf8'));
    const files = new Set(packed.files.map(item => item.path));
    const entries = value => typeof value === 'string' ? [value] : Object.values(value ?? {}).flatMap(entries);
    for (const entry of [...entries(manifest.exports), ...entries(manifest.bin), ...entries(manifest.types)]) {
      if (!files.has(entry.replace(/^\.\//, ''))) throw new Error(p.name + ' missing packed entry: ' + entry);
    }
    console.log('Packed:', packed.filename, packed.integrity);
  }
} else if (mode === 'verify-artifacts') {
  for (const p of packages) verifyArchive(p);
} else if (mode === 'publish') {
  if (process.env.GITHUB_ACTIONS !== 'true' || !process.env.ACTIONS_ID_TOKEN_REQUEST_URL || !process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN) {
    throw new Error('Publishing requires GitHub Actions OIDC');
  }
  // Check every artifact before making any irreversible registry changes.
  for (const p of packages) verifyArchive(p);
  // Also guard explicit dispatch/tag retries against moving an existing dist-tag backward.
  await Promise.all(packages.map(async p => {
    const existingTag = await lookupRegistry(p.name, p.tag);
    if (existingTag?.version != null) requireForwardVersion(existingTag.version, p.version);
  }));
  const integrities = requireIntegrities(Object.fromEntries(await Promise.all(packages.map(async p =>
    [p.name, await integrityOf(tarball(p))]))));
  await publishPackages({
    packages, integrities,
    upload: p => console.log(npm(['publish', tarball(p), '--registry=' + registry, '--access=public', '--tag=' + p.tag, '--ignore-scripts'])),
    report(p, status) {
      const line = '- ' + p.name + '@' + p.version + ': ' + status;
      console.log(line);
      summary(line);
    }
  });
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT,
    'integrities=' + JSON.stringify(integrities) + '\n');
  summary('Publication acknowledged; public visibility is checked by the separate confirm job.');
} else if (mode === 'confirm') {
  const integrities = requireIntegrities(JSON.parse(process.env.RELEASE_INTEGRITIES || 'null'));
  const results = await Promise.allSettled(packages.map(async p => {
    await confirmPublished({ name: p.name, version: p.version, tag: p.tag, integrity: integrities[p.name] });
    console.log('Verified:', p.name + '@' + p.tag, p.version);
    summary('- ' + p.name + '@' + p.version + ' (' + p.tag + '): publicly visible and integrity verified');
  }));
  const failures = results.filter(item => item.status === 'rejected');
  for (const item of failures) summary('- Confirmation incomplete: ' + item.reason.message);
  if (failures.length) throw new AggregateError(failures.map(item => item.reason),
    'Public registry confirmation incomplete; rerun the failed confirm job only, without uploading again');
} else throw new Error('Usage: node dev/publish-npm.mjs plan|preflight|pack|verify-artifacts|publish|confirm');
