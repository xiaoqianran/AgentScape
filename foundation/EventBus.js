import { notifyObserver } from './notifyObserver.js';

export class EventBus {
  constructor() { this.listeners = new Map(); }

  on(type, handler) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Map());
    const handlers = this.listeners.get(type);
    // Duplicate registrations share one identity; a later registration gets a new one.
    if (!handlers.has(handler)) handlers.set(handler, Symbol());
    const subscription = handlers.get(handler);
    return () => {
      if (this.listeners.get(type) !== handlers || handlers.get(handler) !== subscription) return false;
      const removed = handlers.delete(handler);
      if (handlers.size === 0) this.listeners.delete(type);
      return removed;
    };
  }

  emit(type, payload = {}, { isolateListeners = false } = {}) {
    const event = { type, at: Date.now(), ...payload };
    const types = type === '*' ? ['*'] : [type, '*'];
    const dispatch = types.map(key => [key, [...(this.listeners.get(key) || [])]]);
    for (const [key, subscriptions] of dispatch) {
      for (const [handler, identity] of subscriptions) {
        if (this.listeners.get(key)?.get(handler) !== identity) continue;
        if (isolateListeners) notifyObserver('Event listener failed for ' + type, () => handler(event));
        else handler(event);
      }
    }
    return event;
  }

  clear() { this.listeners.clear(); }
}
