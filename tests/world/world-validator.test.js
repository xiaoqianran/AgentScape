import { describe, expect, it } from 'vitest';
import { WorldValidator } from '../../modules/world/verification/WorldValidator.js';

function runtime({ below = false, collision = false } = {}) {
  const bounds = (id) => ({ id, min:[0, below && id === 'a' ? -0.2 : 0, 0], max:[1,1,1], center:[.5,.5,.5], size:[1,1,1] });
  return {
    listObjects: () => [{ id: 'a' }, { id: 'b' }],
    spatial: {
      snapshot: () => new Map([['a',{ bounds:bounds('a') }], ['b',{ bounds:bounds('b') }]]),
      overlapPairs: () => collision ? [['a','b']] : []
    },
    sceneGraph: { update: () => [], list: () => [] },
    interactions: { isHeld:()=>false }
  };
}

describe('WorldValidator', () => {
  it('does not reject negative elevations or infer ground and penetration from visual bounds', () => {
    const report=new WorldValidator(runtime({below:true,collision:true})).run();
    expect(report.ok).toBe(true);
    expect(report.hard).toEqual([]);
    expect(report.advisory).toMatchObject([{code:'V_OVERLAP',object:'a',other:'b'}]);
    expect(report.physics.status).toBe('not-required');
  });
  it('does not certify a physical world without a solver; keeps revision-bound diagnostics',()=>{
    const r=runtime({below:true,collision:true});
    r.store={get:()=>({manifest:{capabilityLevel:'physical'}})};
    r.currentWorldRevision={revision:{id:'rev-old'},provenance:{source:'existing'}};
    const report=new WorldValidator(r).run({worldRevisionId:'rev-candidate'});
    expect(report.ok).toBe(true);
    expect(report.physics.status).toBe('not-verified');
    expect(report.findings.find(f=>f.code==='P_NOT_VERIFIED')).toMatchObject({worldRevisionId:'rev-candidate',severity:'advisory',repair:{eligible:false}});
    expect(r.currentWorldRevision.revision.id).toBe('rev-old');
  });

  it('returns stable count/coverage structure', () => {
    const report = new WorldValidator(runtime()).run();
    expect(report.counts).toHaveProperty('hard');
    expect(report.coverage.objects).toBe(2);
  });

  it('treats only the active Agent-to-held-object overlap as an expected carry configuration', () => {
    const r=runtime({collision:true});
    r.interactions.heldByAgent=(id)=>id==='a' ? 'b' : null;
    const report=new WorldValidator(r).run();
    expect(report.hard.some((item)=>item.code==='P_OVERLAP')).toBe(false);

    r.interactions.heldByAgent=()=>null;
    const ordinaryOverlap=new WorldValidator(r).run();
    expect(ordinaryOverlap.advisory).toEqual(expect.arrayContaining([expect.objectContaining({code:'V_OVERLAP',object:'a',other:'b'})]));
  });

  it('keeps containment uncertainty explicit with no solver',()=>{
    const r=runtime({collision:true});
    r.sceneGraph.list=()=>[{subject:'a',predicate:'INSIDE',object:'b'}];
    r.store={get:()=>({manifest:{capabilityLevel:'physical'}})};
    const report=new WorldValidator(r).run();
    expect(report.hard).toEqual([]);
    expect(report.physics.status).toBe('not-verified');
  });

  it('does not report an Agent-held floating object as unsupported', () => {
    const r=runtime();
    r.spatial.snapshot=()=>new Map([
      ['a',{bounds:{id:'a',min:[0,.9,0],max:[.3,1.2,.3],center:[.15,1.05,.15],size:[.3,.3,.3]}}],
      ['b',{bounds:{id:'b',min:[2,0,0],max:[3,1,1],center:[2.5,.5,.5],size:[1,1,1]}}]
    ]);
    r.interactions.isHeld=(id)=>id==='a';
    const report=new WorldValidator(r).run();
    expect(report.advisory.some((item)=>item.object==='a'&&item.code==='G_FLOATING')).toBe(false);
  });

});
