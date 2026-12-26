import { defineConfig,configDefaults } from 'vitest/config';

// Keep test collection independent of dev servers, gateways and local secrets.
const groups = {
  core: ['core', 'agent', 'agent-host', 'artifact', 'asset', 'contracts', 'generation', 'mcp', 'server'],
  ui: ['studio', 'observatory', 'rendering'],
  world: ['world', 'integration', 'e2e'],
};
// SDK-specific suites run in the explicit installed-backend lane; do not
// require heavy provider packages during ordinary Core/UI/World collection.
const backendGroups={
  pi:['tests/agent-host/pi-backend.test.js'],
  dsh:['tests/agent-host/dsh-backend.test.js','tests/agent-host/dsh-live.test.js']
};
backendGroups.backends=[...backendGroups.pi,...backendGroups.dsh];
const group = process.env.AGENTSCAPE_TEST_GROUP;
if (group && !groups[group] && !backendGroups[group]) throw new Error(`Unknown test group: ${group}`);

export default defineConfig({
  test: {
    include: backendGroups[group] ?? (group
      ? groups[group].map(directory => `tests/${directory}/**/*.test.js`)
      : ['tests/**/*.test.js']),
    exclude: backendGroups[group] ? configDefaults.exclude : [...configDefaults.exclude,...backendGroups.backends],
    maxWorkers: group === 'world' ? 1 : 4,
    forbidOnly: Boolean(process.env.CI),
  },
});
