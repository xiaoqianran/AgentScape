// Accessing the property itself can throw SecurityError in restricted contexts.
export function optionalStorage(name) {
  try { return globalThis[name] ?? null; }
  catch { return null; }
}
