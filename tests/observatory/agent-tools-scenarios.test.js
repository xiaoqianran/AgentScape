import * as THREE from "three";
import { describe, expect, it, vi } from "vitest";
import { AgentToolsScenarioContext } from "../../apps/observatory/labs/agent/AgentToolsScenarioContext.js";
import { agentToolsScenarios } from "../../apps/observatory/labs/agent/scenarios/index.js";

import { SimulationClock } from '../../apps/observatory/core/SimulationClock.js';
import { ScenarioRunner } from '../../apps/observatory/core/ScenarioRunner.js';

const createContext = async () => new AgentToolsScenarioContext({ scene: new THREE.Scene() }).init();

describe("Observatory AgentTools scenarios", () => {
  for (const scenario of agentToolsScenarios) {
    it(`${scenario.id} executes through production AgentTools and domain skills`, async () => {
      const ctx = await createContext();
      await scenario.setup(ctx);
      const debug = ctx.debugSnapshot();
      const assertions = scenario.assertions(ctx);
      expect(debug).toMatchObject({ schemaVersion: 1, source: "agent-tools" });
      expect(debug.lastTool?.name).toBeTruthy();
      expect(debug.toolCalls.length).toBeGreaterThan(0);
      expect(assertions.filter((item) => item.status !== "pending" && item.pass === false)).toEqual([]);
      ctx.dispose();
    });
  }

  it("advances physical and interaction state once per runner tick", async () => {
    const runner = new ScenarioRunner({ clock: new SimulationClock(), createContext });
    try {
      await runner.load(agentToolsScenarios.find(item => item.id === 'agent.tool.raycast'));
      const world = runner.context.world;
      const physics = vi.spyOn(world.physics, 'step');
      const interaction = vi.spyOn(world.interaction, 'update');
      runner.step(10);
      expect(runner.clock.frame).toBe(10);
      expect(physics).toHaveBeenCalledTimes(10);
      expect(physics).toHaveBeenCalledWith(1 / 60, world.store);
      expect(interaction).toHaveBeenCalledTimes(10);
    } finally { await runner.dispose(); }
  });

  it("keeps read-only spatial tools non-mutating", async () => {
    const ctx = await createContext();
    await ctx.world.addAsset({ id: "table", assetId: "table", position: [0, 0, 0] });
    const result = await ctx.call("getBounds", { id: "table" });
    const policy = ctx.registry.executionPolicy("getBounds", result);
    expect(policy).toMatchObject({ mutates: false, barrier: false, batchAcceptable: true });
    expect(policy.outcome.state).toBe("accepted");
    ctx.dispose();
  });

  it("classifies verified dropHeld as a mutating barrier", async () => {
    const scenario = agentToolsScenarios.find((item) => item.id === "agent.tool.drop-held");
    const ctx = await createContext();
    await scenario.setup(ctx);
    expect(ctx.transition.dropPolicy).toMatchObject({
      mutates: true,
      barrier: true,
      batchable: false,
      batchAcceptable: true,
      outcome: { state: "verified", verified: true, status: "dropped" }
    });
    expect(ctx.transition.after).toMatchObject({ status: "empty", actorId: "agent" });
    ctx.dispose();
  });
});
