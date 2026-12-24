import { describe, expect, it } from 'vitest';
import { skillValidator } from '../../application/skills/SkillInputContract.js';
import { WORLD_IR_TOOL_SCHEMA, WORLD_PLANNER_PROPOSAL_SCHEMA } from '../../modules/world/spec/WorldIRToolSchema.js';

describe('WorldIR access layout tool contract', () => {
  const spatial = {relations:[], accessLayout:{actorId:'actor',entrySide:'north',aisleWidth:1.2,seed:3,
    stations:[{entityId:'counter',side:'left'}]}};

  it('accepts access intent in proposal and normalized execution without accepting arbitrary constraints', () => {
    const proposal = skillValidator(WORLD_PLANNER_PROPOSAL_SCHEMA.properties.spatial);
    const execution = skillValidator(WORLD_IR_TOOL_SCHEMA.properties.spatial);
    expect(proposal(spatial)).toBe(true);
    expect(execution({...spatial,constraints:[]})).toBe(true);
    expect(proposal({...spatial,constraints:[]})).toBe(false);
    expect(execution({...spatial,constraints:[{kind:'unknown'}]})).toBe(false);
    expect(proposal({...spatial,accessLayout:{...spatial.accessLayout,aisleWidth:'wide'}})).toBe(false);
    expect(proposal({...spatial,accessLayout:{...spatial.accessLayout,position:[0,0,0]}})).toBe(false);
  });
});
