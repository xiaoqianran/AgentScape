import { expect, it, vi } from 'vitest';
import { EventBus } from '../../foundation/EventBus.js';

it('releases empty event types and isolates subscriptions created after a world reset', () => {
  const bus = new EventBus();
  const handler = vi.fn();
  const old = bus.on('world.ready', handler);
  bus.clear();
  const current = bus.on('world.ready', handler);
  old();
  bus.emit('world.ready');
  expect(handler).toHaveBeenCalledOnce();
  expect(current()).toBe(true);
  expect(bus.listeners.size).toBe(0);
});

it('cannot remove a new subscription with any stale cancellation handle', () => {
  const bus = new EventBus();
  const handler = vi.fn(), anchor = vi.fn();
  const keep = bus.on('world.ready', anchor);
  const old = bus.on('world.ready', handler);
  const duplicate = bus.on('world.ready', handler);
  expect(old()).toBe(true);
  const current = bus.on('world.ready', handler);
  expect(old()).toBe(false);
  expect(duplicate()).toBe(false);
  bus.emit('world.ready');
  expect(handler).toHaveBeenCalledOnce();
  expect(anchor).toHaveBeenCalledOnce();
  expect(current()).toBe(true);
  expect(keep()).toBe(true);
  expect(bus.listeners.size).toBe(0);
});

it('defers new and re-registered subscriptions until the next dispatch', () => {
  const bus = new EventBus(), seen = [];
  let offSelf, offOther;
  const self = () => {
    seen.push('self');
    if (seen.length > 5) return;
    offSelf();
    offSelf = bus.on('tick', self);
    offOther();
    bus.on('tick', () => seen.push('new'));
    bus.on('*', () => seen.push('new wildcard'));
  };
  offSelf = bus.on('tick', self);
  offOther = bus.on('tick', () => seen.push('removed'));
  bus.on('tick', () => seen.push('anchor'));
  bus.on('*', () => seen.push('wildcard'));
  bus.emit('tick');
  expect(seen).toEqual(['self', 'anchor', 'wildcard']);
  bus.emit('tick');
  expect(seen.slice(3)).toEqual(['anchor', 'self', 'new', 'wildcard', 'new wildcard']);
});

it('does not deliver an old subscription after clear and re-registration', () => {
  const bus = new EventBus(), listener = vi.fn();
  bus.on('tick', () => { bus.clear(); bus.on('tick', listener); bus.on('*', listener); });
  bus.on('tick', listener);
  bus.on('*', listener);
  bus.emit('tick');
  expect(listener).not.toHaveBeenCalled();
  bus.emit('tick');
  expect(listener).toHaveBeenCalledTimes(2);
});

it('delivers a wildcard event to its wildcard subscribers only once', () => {
  const bus = new EventBus(), listener = vi.fn();
  bus.on('*', listener);
  bus.emit('*');
  expect(listener).toHaveBeenCalledOnce();
});

it('preserves explicit fail-fast mode and isolates async observer failures on request', async () => {
  const bus = new EventBus(), next = vi.fn();
  const error = new Error('observer failed');
  const report = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    const off = bus.on('tick', () => { throw error; });
    bus.on('tick', next);
    expect(() => bus.emit('tick')).toThrow(error);
    expect(next).not.toHaveBeenCalled();
    off();
    bus.on('tick', async () => { throw error; });
    bus.emit('tick', {}, {isolateListeners:true});
    await Promise.resolve();
    expect(next).toHaveBeenCalledOnce();
    expect(report).toHaveBeenCalled();
  } finally { report.mockRestore(); }
});
