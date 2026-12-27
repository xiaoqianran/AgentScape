import { describe, it, expect } from 'vitest';
import { Scene } from 'three';
import { attach } from '../../sdk/typescript/src/core.js';

const plugin = (id, extras = {}, install = () => {}) => ({
  manifest: { id, version: '1.0.0', apiVersion: 1, ...extras }, install
});

describe('Core extension contract', () => {
  it('preflights incompatibility, bad ranges, missing capabilities, duplicate IDs and providers', () => {
    const world = attach(new Scene());
    let installs = 0;
    const attempt = (id, extra) => world.use(plugin(id, extra, () => ++installs));
    const off = world.use(plugin('display', { requires: { core: '^1.0.0' }, provides: ['display.surface'] }));
    expect(world.listCapabilities()).toEqual([{ name: 'display.surface', pluginId: 'display' }]);
    expect(() => attempt('display', {})).toThrow('PLUGIN_ID_CONFLICT');
    expect(() => attempt('x', { apiVersion: 2 })).toThrow('PLUGIN_API_UNSUPPORTED');
    expect(() => attempt('x', { requires: { core: '^9.0.0' } })).toThrow('PLUGIN_CORE_INCOMPATIBLE');
    expect(() => attempt('x', { requires: { core: 'latest' } })).toThrow('PLUGIN_CORE_RANGE_INVALID');
    expect(() => attempt('x', { requires: { capabilities: ['missing'] } })).toThrow('PLUGIN_CAPABILITY_MISSING: missing');
    expect(() => attempt('x', { provides: ['display.surface'] })).toThrow('PLUGIN_CAPABILITY_CONFLICT');
    try { attempt('x', { requires: { core: '~1.0.0' } }); }
    catch (error) { expect(error.code).toBe('PLUGIN_CORE_RANGE_INVALID'); }
    expect(installs).toBe(0);
    const stop = world.use(plugin('video', { requires: { capabilities: ['display.surface'] } }));
    expect(() => off()).toThrow('PLUGIN_IN_USE: video');
    stop(); off();
    expect(world.hasCapability('display.surface')).toBe(false);
  });

  it('reserves identity during setup, never exposes half-installed services, cancels before rollback', () => {
    const world = attach(new Scene());
    let aborted = false;
    const p = plugin('test', { provides: ['x'] }, (_w, _options, scope) => {
      expect(() => world.use(p)).toThrow('PLUGIN_ID_CONFLICT');
      expect(world.hasCapability('x')).toBe(false);
      scope.defer(() => { aborted = scope.signal.aborted; });
      throw Error('failed');
    });
    expect(() => world.use(p)).toThrow('failed');
    expect(aborted).toBe(true);
    expect(world.listCapabilities()).toEqual([]);
    world.use(plugin('test', { provides: ['x'] }));
    world.dispose();
  });

  it('removes only the disposed install and lets cooperative async work ignore stale completions', async () => {
    const world = attach(new Scene()), log = [];
    let resume, ready;
    const off = world.use((_w, _, { signal }) => {
      ready = new Promise(r => { resume = r; }).then(() => { if (!signal.aborted) log.push('late'); });
      return () => log.push(signal.aborted);
    });
    expect(off()).toBe(true); expect(off()).toBe(false);
    resume(); await ready;
    expect(log).toEqual([true]);
  });
});

it('keeps dependencies and identity reserved through failing teardown',()=>{
  const world=attach(new Scene());
  const off=world.use(plugin('base',{provides:['base']}));
  const stop=world.use(plugin('device',{requires:{capabilities:['base']},provides:['switch']},()=>()=>{
    expect(world.hasCapability('switch')).toBe(false);
    expect(()=>world.use(plugin('device'))).toThrow('PLUGIN_ID_CONFLICT');
    expect(off).toThrow('PLUGIN_IN_USE');
    throw Error('cleanup failed');
  }));
  expect(stop).toThrow('cleanup failed');
  expect(off()).toBe(true);
  world.use(plugin('device',{provides:['switch']}));
  world.dispose();
});
