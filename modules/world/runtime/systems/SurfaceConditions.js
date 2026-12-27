// Optional per-instance moisture. No changes to shared material definitions.
export function attachSurfaceConditions(world, surfaces, {isActive=()=>true, exposureOf=(_id,exposed)=>exposed}={}) {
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
      if(!isActive(id))continue;
      const exposed=exposureOf(id,surface.exposed);
      // An unavailable physical exposure sample must not invent a wet/dry result.
      if(typeof exposed!=='boolean')continue;
      const kelvin = world.thermal?.readState(id)?.temperatureK;
      const celsius = kelvin == null ? env.temperatureC ?? 20 : kelvin - 273.15;
      const drying = (1 - (env.humidity ?? 0.5)) * (1 + wind / 5)
        * Math.max(0.1, 1 + (celsius - 20) / 30) / 120;
      const uptake = exposed ? rain / 20 : 0;
      const rate = uptake + drying;
      if (rate > 0) surface.wetness += (uptake / rate - surface.wetness) * -Math.expm1(-rate * dt);
    }
  });
  return {
    wetnessOf: p => {const id=p.objectId??p.environmentId;return isActive(id)?state.get(id)?.wetness??0:0;},
    snapshot: () => Array.from(state, ([id, surface]) => ({ id, ...surface })),
    dispose: unsubscribe
  };
}

// One switched resistive load per exact thermal node. Keep unrelated base heat intact.
const heaterNodes=new WeakSet();
export function bindHeater(thermal, id, { watts, nodeId='root' } = {}) {
  if (!Number.isFinite(watts) || watts <= 0) throw new RangeError('Invalid heater watts');
  // Use the exact registered node incarnation, not just an ID and a coincidental
  // equal heatPowerW on a replacement asset.
  const entry=thermal.entries.get(id),node=entry?.nodes.get(nodeId);
  const current=()=>Boolean(node&&thermal.entries.get(id)===entry&&entry.nodes.get(nodeId)===node);
  const read = () => current()?thermal.readState(id,nodeId)?.heatPowerW:undefined;
  const base = read();
  if (!Number.isFinite(base)||!Number.isFinite(base+watts)||Math.abs(base+watts)>1e9) throw new Error('Missing or invalid thermal node');
  if(heaterNodes.has(node))throw new Error('Thermal node already has a heater binding');
  heaterNodes.add(node);
  let powered = false, disposed = false;
  function readPowered(){
    if(disposed||!current())throw new Error('Heater binding is stale');
    if(read()!==base+(powered?watts:0))throw new Error('Thermal power changed externally');
    return powered;
  }
  function setPowered(enabled) {
    if (typeof enabled !== 'boolean') throw new Error('Invalid heater command');
    if (readPowered() === enabled) return;
    thermal.setHeatPower(id, base + (enabled ? watts : 0), { nodeId });
    powered = enabled;
  }
  return {
    setPowered,readPowered,
    // Only exact node removal or successful restoration of base heat retires
    // this trusted binding. A live read failure is not retirement.
    isRetired:()=>disposed||!current(),
    dispose() {
      if(disposed)return;
      if(current()){setPowered(false);readPowered();}
      disposed=true;heaterNodes.delete(node);
    }
  };
}
