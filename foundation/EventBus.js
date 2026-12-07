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
    const notify = handler => {
      if (!isolateListeners) return handler(event);
      const report = error => console.error(`Event listener failed for ${type}`, error);
      try {
        const pending = handler(event);
        if (pending?.then) Promise.resolve(pending).catch(report);
      } catch (error) { report(error); }
    };
    this.listeners.get(type)?.forEach((_, handler) => notify(handler));
    this.listeners.get('*')?.forEach((_, handler) => notify(handler));
    return event;
  }

  clear() { this.listeners.clear(); }
}
