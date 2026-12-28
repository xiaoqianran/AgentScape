import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { RepairEngine } from '../../modules/world/verification/RepairEngine.js';

function belowGroundRuntime({ worsen = false } = {}) {
  const object = new THREE.Group(); object.position.set(0, -0.2, 0);
  let validationCalls = 0;
  const runtime = {
    snapshot: vi.fn(() => ({ before: true })),
    restoreSnapshot: vi.fn(async () => {}),
    store: { get: () => ({ object }) },
    spatial: {
      getBounds: () => ({ min: [0, object.position.y, 0] }),
      overlappingIds: () => []
    },
    interactions: { move: vi.fn((_id, p) => object.position.fromArray(p)) },
    sceneGraph: { changed: vi.fn(), update: vi.fn() },
    validator: {
      run: vi.fn(() => {
        validationCalls += 1;
        return { counts: { hard: worsen ? 2 : 0, advisory: 0 }, hard: [], advisory: [] };
      })
    }
  };
  runtime.validationCalls = () => validationCalls;
  return runtime;
}

describe('RepairEngine', () => {
  it('moves the movable side of an overlap and skips unsupported lifts', async () => {
    const runtime = belowGroundRuntime();
    const agent = {};
    const movable = runtime.store.get();
    runtime.store.get = id => id === 'agent' ? agent : movable;
    runtime.interactions.supports = record => record !== agent;
    const result = await new RepairEngine(runtime).repair({ hard:[
      {code:'G_BELOW_GROUND',object:'agent'},
      {code:'P_OVERLAP',object:'agent',other:'table'}
    ] });
    expect(runtime.interactions.move).not.toHaveBeenCalled();
    expect(result.applied).toEqual([]);
    expect(result.ignored.map(item=>item.reason)).toEqual(['MOVE_UNSUPPORTED','PENETRATION_NOT_VERIFIED']);
  });

  it('does not lift objects to an assumed ground plane from legacy reports', async () => {
    const runtime = belowGroundRuntime();
    const engine = new RepairEngine(runtime);
    const result = await engine.repair({ counts:{hard:1,advisory:0}, hard:[{ code:'G_BELOW_GROUND', object:'a' }] });
    expect(result.accepted).toBe(true);
    expect(result.applied).toEqual([]);
    expect(result.ignored[0].reason).toBe('GROUND_GEOMETRY_REQUIRED');
    expect(runtime.interactions.move).not.toHaveBeenCalled();
  });

  it('restores the snapshot if hard findings increase', async () => {
    const runtime = belowGroundRuntime({ worsen:true });
    const engine = new RepairEngine(runtime);
    const result = await engine.repair({ counts:{hard:1,advisory:0}, hard:[{ code:'G_BELOW_GROUND', object:'a' }] });
    expect(result.accepted).toBe(false);
    expect(runtime.restoreSnapshot).toHaveBeenCalledWith({ before:true });
  });
});


it('rejects stale revision findings before taking a repair snapshot', async () => {
  const runtime=belowGroundRuntime();
  runtime.currentWorldRevision={revision:{id:'rev-current'},provenance:{source:'planner'}};
  const engine=new RepairEngine(runtime);
  const report={counts:{hard:1,advisory:0},hard:[],advisory:[],findings:[{
    schema:'agentscape.finding',schemaVersion:1,id:'old',source:'world-validator',severity:'hard',code:'G_BELOW_GROUND',worldRevisionId:'rev-old',affectedObjects:['a'],message:'',evidence:{},repair:{eligible:true,strategy:'lift_to_ground'}
  }]};
  await expect(engine.repair(report)).rejects.toMatchObject({code:'FINDING_REVISION_MISMATCH'});
  expect(runtime.snapshot).not.toHaveBeenCalled();
  expect(runtime.interactions.move).not.toHaveBeenCalled();
});

it('ignores non-repairable findings instead of inventing a mutation strategy', async () => {
  const runtime=belowGroundRuntime();
  const engine=new RepairEngine(runtime);
  const report={counts:{hard:1,advisory:0},hard:[],advisory:[],findings:[{
    schema:'agentscape.finding',schemaVersion:1,id:'rel',source:'world-validator',severity:'hard',code:'R_ASYMMETRIC',affectedObjects:['a'],message:'',evidence:{},repair:{eligible:false}
  }]};
  const result=await engine.repair(report);
  expect(result).toMatchObject({status:'repair-applied',accepted:true,applied:[],ignored:[{findingId:'rel',reason:'NOT_REPAIRABLE'}]});
  expect(runtime.interactions.move).not.toHaveBeenCalled();
});


it('repairs candidate-revision findings without temporarily committing that revision', async () => {
  const runtime=belowGroundRuntime();
  runtime.currentWorldRevision={revision:{id:'rev-old'},provenance:{source:'existing'}};
  const engine=new RepairEngine(runtime);
  const report={counts:{hard:1,advisory:0},hard:[],advisory:[],findings:[{
    schema:'agentscape.finding',schemaVersion:1,id:'candidate',source:'world-validator',severity:'hard',code:'G_BELOW_GROUND',worldRevisionId:'rev-candidate',affectedObjects:['a'],message:'',evidence:{},repair:{eligible:true,strategy:'lift_to_ground'}
  }]};
  const result=await engine.repair(report,{worldRevisionId:'rev-candidate'});
  expect(result.accepted).toBe(true);
  expect(runtime.validator.run).toHaveBeenCalledWith({worldRevisionId:'rev-candidate'});
  expect(runtime.currentWorldRevision.revision.id).toBe('rev-old');
});


it('propagates silent candidate repair mutations without changing repair semantics', async () => {
  const runtime=belowGroundRuntime();
  const engine=new RepairEngine(runtime);
  const result=await engine.repair({counts:{hard:1,advisory:0},hard:[{code:'G_BELOW_GROUND',object:'a'}]},{silent:true});
  expect(result.accepted).toBe(true);
  expect(runtime.interactions.move).not.toHaveBeenCalled();
  expect(result.ignored[0].reason).toBe('GROUND_GEOMETRY_REQUIRED');
});
