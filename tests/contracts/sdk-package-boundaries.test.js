import { describe, it, expect } from 'vitest';
import { readFile } from 'node:fs/promises';

const read = async filename => JSON.parse(await readFile(new URL(filename, import.meta.url), 'utf8'));

describe('npm release package boundaries', () => {
  it('keeps agentscape3d a dependency-free semantic extension', async () => {
    const core = await read('../../sdk/typescript/package.json');
    expect(core.name).toBe('agentscape3d');
    expect(core.dependencies || {}).toEqual({});
    expect(Object.keys(core.exports)).toEqual(['.', './core']);
    expect(core.bin).toBeUndefined();
    expect(core.files).not.toContain('site');
    expect(core.peerDependencies.three).toBeTruthy();

    const source = await readFile(new URL('../../sdk/typescript/src/index.ts', import.meta.url), 'utf8');
    expect(source).toContain("from './core.js'");
    expect(source).not.toMatch(/(?:WorldRuntime|MCP|TaskSpec|Studio|NativeSceneHost|SceneFacade)/);
  });

  it('only loads the previous WorldRuntime through the optional engine package', async () => {
    const engine = await read('../../sdk/engine/package.json');
    expect(engine.name).toBe('agentscape3d-engine');
    expect(engine.exports).toHaveProperty('./mcp');
    expect(engine.exports).toHaveProperty('./node');
    expect(engine.exports['./client']).toEqual({ types: './client.d.mts', node: './client.mjs' });
    expect(engine.files).toEqual(expect.arrayContaining(['client.mjs', 'client.d.mts', 'remote.mjs']));
    expect(engine.dependencies['@modelcontextprotocol/client']).toBeTruthy();
    expect(engine.dependencies['@dimforge/rapier3d-compat']).toBeTruthy();
    expect(engine.files).not.toContain('site');
  });

  it('installs Studio as a separate static website with no engine dependencies', async () => {
    const studio = await read('../../sdk/studio/package.json');
    expect(studio.name).toBe('agentscape3d-studio');
    expect(studio.dependencies || {}).toEqual({});
    expect(studio.files).toContain('site');
    expect(studio.files).not.toContain('dist');
    expect(studio.exports['./cli']).toBe('./cli.mjs');
    expect(studio.exports['.']).toBe('./cli.mjs');
  });

  it('keeps MCP transport packages and optional Pi SDK releases coherent', async () => {
    const root = await read('../../package.json');
    const lock = await read('../../package-lock.json');
    const client = root.dependencies['@modelcontextprotocol/client'];
    expect(root.dependencies['@modelcontextprotocol/server']).toBe(client);
    expect(root.overrides['@modelcontextprotocol/client']).toBe(client);
    for (const name of ['client', 'core', 'server'])
      expect(lock.packages['node_modules/@modelcontextprotocol/' + name].version).toBe(client);
    for (const folder of ['engine', 'connect', 'mcp-server']) {
      const sdk = await read('../../sdk/' + folder + '/package.json');
      for (const name of ['@modelcontextprotocol/client', '@modelcontextprotocol/server', '@modelcontextprotocol/node'])
        if (sdk.dependencies[name]) expect(sdk.dependencies[name]).toBe(root.dependencies[name]);
    }
    for (const name of ['engine', 'code-compiler', 'fiber']) {
      const sdk = await read('../../sdk/' + name + '/package.json');
      expect(sdk.dependencies['@babel/parser']).toBe(root.dependencies['@babel/parser']);
    }
    const pi = await read('../../apps/agent-host/backends/pi/package.json');
    const piLock = await read('../../apps/agent-host/backends/pi/package-lock.json');
    const version = pi.dependencies['@earendil-works/pi-agent-core'];
    for (const name of ['pi-agent-core', 'pi-ai', 'pi-mcp']) {
      const pkg = '@earendil-works/' + name;
      expect(pi.dependencies[pkg]).toBe(version);
      expect(piLock.packages['node_modules/' + pkg].version).toBe(version);
    }
    expect(Object.keys(lock.packages).some(path => /node_modules\/(?:@earendil-works\/pi-|@deepseek-ai\/)/.test(path))).toBe(false);
  });
});
