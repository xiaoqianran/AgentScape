// Optional per-instance moisture. No changes to shared material definitions.
export function attachSurfaceConditions(world, surfaces) {
  const state = new Map(surfaces.map(({ id, wetness = 0, exposed = true }) => {
    if (!id || !Number.isFinite(wetness) || wetness < 0 || wetness > 1)
      throw new RangeError('Invalid surface');
    return [id, { wetness, exposed }];
  }));
  const unsubscribe = world.simulation.subscribeStep(dt => {
    const env = world.timeline.environmentState();
    const rain = ['rain', 'storm'].includes(env.weather) ? env.precipitation ?? 1 : 0;
    const wind = Math.hypot(...(env.wind ?? [0, 0, 0]));
    for (const [id, surface] of state) {
      const kelvin = world.thermal?.readState(id)?.temperatureK;
      const celsius = kelvin == null ? env.temperatureC ?? 20 : kelvin - 273.15;
      const drying = (1 - (env.humidity ?? 0.5)) * (1 + wind / 5)
        * Math.max(0.1, 1 + (celsius - 20) / 30) / 120;
      const uptake = surface.exposed ? rain / 20 : 0;
      const rate = uptake + drying;
      if (rate > 0) surface.wetness += (uptake / rate - surface.wetness) * -Math.expm1(-rate * dt);
    }
  });
  return {
    wetnessOf: p => state.get(p.objectId ?? p.environmentId)?.wetness ?? 0,
    snapshot: () => Array.from(state, ([id, surface]) => ({ id, ...surface })),
    dispose: unsubscribe
  };
}

// One switched resistive load per thermal node. Keep unrelated base heat intact.
export function bindHeater(thermal, id, { watts, nodeId } = {}) {
  if (!Number.isFinite(watts) || watts <= 0) throw new RangeError('Invalid heater watts');
  const read = () => thermal.readState(id, nodeId)?.heatPowerW;
  const base = read();
  if (!Number.isFinite(base)) throw new Error('Missing thermal node');
  let powered = false, disposed = false;
  function setPowered(enabled) {
    if (disposed || typeof enabled !== 'boolean') throw new Error('Invalid heater command');
    if (powered === enabled) return;
    if (read() !== base + (powered ? watts : 0)) throw new Error('Thermal power changed externally');
    thermal.setHeatPower(id, base + (enabled ? watts : 0), { nodeId });
    powered = enabled;
  }
  return {
    setPowered,
    dispose() {
      if (!disposed && powered && read() === base + watts) setPowered(false);
      disposed = true;
    }
  };
}
