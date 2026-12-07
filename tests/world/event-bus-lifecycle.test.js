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
