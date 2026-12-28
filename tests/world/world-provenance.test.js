import {describe,it,expect} from 'vitest';
import {EventBus} from '../../foundation/EventBus.js';
import {recordInteractionEvidence} from '../../modules/world/verification/InteractionEvidence.js';
import {attachWorldProvenance,recordWorldEvidence,identifyWorldEvidenceSubject} from '../../modules/world/runtime/WorldProvenance.js';

const setup=()=>({events:new EventBus(),store:new Map([['a',{}],['b',{}]]),simulation:{tick:1},revision:2});
describe('world provenance',()=>{
  it('follows only explicit evidence links, detaches copies and rejects unknown parents',()=>{
    const w=setup(),h=attachWorldProvenance(w,{limit:3});
    const before=recordWorldEvidence(w,{kind:'measurement',subject:'b',evidence:{x:1}});
    const payload={y:2};const after=recordWorldEvidence(w,{kind:'effect',subject:'a',parents:[before],evidence:payload});
    payload.y=3;
    expect(recordWorldEvidence(w,{kind:'false',subject:'a',parents:[{epoch:after.epoch,seq:99}],evidence:{}})).toBeNull();
    const explanation=h.explain({subject:'a'});
    expect(explanation).toMatchObject({gaps:1,scope:'recorded-evidence-only',entries:[{kind:'measurement'},{kind:'effect',evidence:{y:2}}]});
    explanation.entries[1].evidence.y=99;
    expect(h.explain({subject:'a'}).entries[1].evidence.y).toBe(2);
    expect(w.revision).toBe(2);
  });
  it('projects only the existing verified interaction receipt without retaining raw results',()=>{
    const w=setup(),h=attachWorldProvenance(w);
    expect(recordInteractionEvidence(w,{targetId:'a',capability:'USE',verified:false})).toBeNull();
    const receipt=recordInteractionEvidence(w,{targetId:'a',capability:'USE',verified:true,commandId:'job_test',result:{value:'omitted',physicsVerified:false}});
    expect(receipt.result.value).toBe('omitted');
    const history=h.explain({subject:'a'}).entries;
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({kind:'interaction.verified',evidence:{commandId:'job_test',physicsVerified:false}});
    expect(history[0].evidence).not.toHaveProperty('result');
  });
  it('reports retention gaps and does not associate replacement objects with historical evidence',()=>{
    const w=setup(),h=attachWorldProvenance(w,{limit:2});
    const older=recordWorldEvidence(w,{kind:'measurement',subject:'b',evidence:{}});
    const identity=identifyWorldEvidenceSubject(w,'a');
    recordWorldEvidence(w,{kind:'effect',subject:identity,parents:[older],evidence:{}});
    recordWorldEvidence(w,{kind:'unrelated',subject:'b',evidence:{}});
    expect(h.explain({subject:'a'})).toMatchObject({dropped:1,missing:[older]});
    w.store.delete('a');w.store.set('a',{});
    expect(h.explain({subject:'a'}).entries).toEqual([]);
    expect(h.explain({subject:'a',incarnation:identity.incarnation}).entries).toHaveLength(1);
    w.events.emit('simulation.reset');
    expect(h.explain({subject:'a',incarnation:identity.incarnation}).closed).toBe(true);
    const fresh=attachWorldProvenance(w);
    expect(recordWorldEvidence(w,{kind:'forged',subject:'a',parents:[older],evidence:{}})).toBeNull();
    expect(fresh.explain({subject:'a'})).toMatchObject({gaps:1,entries:[]});
  });
});
