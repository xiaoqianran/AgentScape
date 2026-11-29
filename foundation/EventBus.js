export class EventBus {
  constructor() { this.listeners = new Map(); }

  on(type, handler) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(handler);
    return () => this.listeners.get(type)?.delete(handler);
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
    this.listeners.get(type)?.forEach(notify);
    this.listeners.get('*')?.forEach(notify);
    return event;
  }

  clear() { this.listeners.clear(); }
}
