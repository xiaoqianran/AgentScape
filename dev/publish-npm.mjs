import { execFileSync } from 'node:child_process';
import { appendFileSync, createReadStream, mkdirSync, readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { confirmPublished, lookupRegistry } from './npm-release-confirmation.mjs';
import { publishPackages } from './npm-release-upload.mjs';
import { shouldPublish } from './npm-release-plan.mjs';

const root = resolve(import.meta.dirname, '..');
const registry = 'https://registry.npmjs.org/';
const destination = resolve(root, '.tmp-npm-release');
const packages = [
  ['sdk/typescript', 'agentscape3d'],
  ['sdk/engine', 'agentscape3d-engine'],
  ['sdk/studio', 'agentscape3d-studio']
].map(([folder, name]) => {
  const directory = resolve(root, folder);
  const manifest = JSON.parse(readFileSync(resolve(directory, 'package.json'), 'utf8'));
  if (manifest.name !== name || manifest.private || manifest.publishConfig?.registry !== registry ||
      manifest.publishConfig?.access !== 'public') throw new Error('Invalid release manifest: ' + name);
  return { directory, name, version: manifest.version, tag: manifest.publishConfig.tag };
});

const version = packages[0].version;
if (!/^\d+\.\d+\.\d+(?:-(?:alpha|beta|rc)\.\d+)?$/.test(version)) throw new Error('Unsupported version: ' + version);
const channel = version.includes('-') ? version.split('-')[1].split('.')[0] : 'latest';
// Public beta is the default install channel; alpha and rc stay opt-in.
const tag = channel === 'beta' ? 'latest' : channel;
if (packages.some(p => p.version !== version || p.tag !== tag)) throw new Error('SDK versions or tags differ');
const requested = process.env.REQUESTED_VERSION || (process.env.GITHUB_REF?.startsWith('refs/tags/npm-v') ?
  process.env.GITHUB_REF.slice('refs/tags/npm-v'.length) : '');
if (requested && requested !== version) throw new Error('Requested version does not match manifests');
if (process.env.RELEASE_TAG && process.env.RELEASE_TAG !== tag) throw new Error('Release tag does not match manifests');
const npm = (args, cwd = root) => execFileSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', args,
  { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], shell: process.platform === 'win32' });
const tarball = p => resolve(destination, p.name + '-' + version + '.tgz');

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

const mode = process.argv[2];
if (mode === 'plan') {
  if (process.env.GITHUB_ACTIONS === 'true') {
    if (!requested && process.env.GITHUB_REF !== 'refs/heads/main') throw new Error('An explicit release version is required');
    // A tag may only publish a commit reachable from the protected release branch.
    if (process.env.GITHUB_REF?.startsWith('refs/tags/')) {
      execFileSync('git', ['merge-base', '--is-ancestor', 'HEAD', 'origin/main'], { cwd: root, stdio: 'inherit' });
    }
  }
  const publish = shouldPublish({
    event: process.env.GITHUB_EVENT_NAME, ref: process.env.GITHUB_REF, before: process.env.PREVIOUS_SHA,
    version, readPrevious: sha => packages.map(p => JSON.parse(execFileSync('git',
      ['show', sha + ':' + p.directory.slice(root.length + 1).replaceAll('\\', '/') + '/package.json'],
      { cwd: root, encoding: 'utf8' })).version)
  });
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT,
    'version=' + version + '\ntag=' + tag + '\nshould_publish=' + publish + '\n');
  if (!publish) console.log('SDK version unchanged; skipping npm release.');
  console.log('Release plan:', version, tag, packages.map(p => p.name).join(', '));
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
    if (!packed || packed.name !== p.name || packed.version !== version || !existsSync(tarball(p))) throw new Error('Unexpected tarball: ' + p.name);
    console.log('Packed:', packed.filename, packed.integrity);
  }
} else if (mode === 'publish') {
  if (process.env.GITHUB_ACTIONS !== 'true' || !process.env.ACTIONS_ID_TOKEN_REQUEST_URL || !process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN) {
    throw new Error('Publishing requires GitHub Actions OIDC');
  }
  if (!requested) throw new Error('An explicit release version is required');
  // Check every artifact before making any irreversible registry changes.
  for (const p of packages) if (!existsSync(tarball(p))) throw new Error('Missing tarball: ' + p.name);
  const integrities = requireIntegrities(Object.fromEntries(await Promise.all(packages.map(async p =>
    [p.name, await integrityOf(tarball(p))]))));
  await publishPackages({
    packages, integrities,
    upload: p => console.log(npm(['publish', tarball(p), '--registry=' + registry, '--access=public', '--tag=' + tag, '--ignore-scripts'])),
    report(p, status) {
      const line = '- ' + p.name + '@' + version + ': ' + status;
      console.log(line);
      summary(line);
    }
  });
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT,
    'integrities=' + JSON.stringify(integrities) + '\n');
  summary('Publication acknowledged; public visibility is checked by the separate confirm job.');
} else if (mode === 'confirm') {
  if (!requested) throw new Error('An explicit release version is required');
  const integrities = requireIntegrities(JSON.parse(process.env.RELEASE_INTEGRITIES || 'null'));
  const results = await Promise.allSettled(packages.map(async p => {
    await confirmPublished({ name: p.name, version, tag, integrity: integrities[p.name] });
    console.log('Verified:', p.name + '@' + tag, version);
    summary('- ' + p.name + '@' + version + ' (' + tag + '): publicly visible and integrity verified');
  }));
  const failures = results.filter(item => item.status === 'rejected');
  for (const item of failures) summary('- Confirmation incomplete: ' + item.reason.message);
  if (failures.length) throw new AggregateError(failures.map(item => item.reason),
    'Public registry confirmation incomplete; rerun the failed confirm job only, without uploading again');
} else throw new Error('Usage: node dev/publish-npm.mjs plan|preflight|pack|publish|confirm');
