import {describe,it,expect} from 'vitest';
import {bindTaskSpec} from '../../modules/agent/execution/TaskSpecBinding.js';

const checks=[
  {id:'task-entity-tree',kind:'object-exists',targetId:'tree'},
  {id:'task-action-tree-pluck',kind:'interaction-verified',targetId:'tree',capability:'PLUCK',source:'asset'},
  {id:'task-relation-cup',kind:'relation-exists',subject:'cup',predicate:'ON',object:'table'},
  {id:'task-state-door',kind:'state-equals',targetId:'door',stateKey:'open',value:true,source:'project'}
];
const spec=(over={})=>({schema:'agentscape.task-spec',schemaVersion:1,id:'task-fixture',source:'test',
  template:'general',status:'ready',requiredChecks:structuredClone(checks),visual:{required:false,status:'not-evaluated'},...over});

describe('TaskSpec to Scene task plan binding',()=>{
  it('maps all user-derived criterion kinds into a cloned immutable plan',()=>{
    const source=spec();
    const binding=bindTaskSpec(source);
    expect(binding).toMatchObject({status:'ready',coverage:'user-derived-checks',reason:null,specId:'task-fixture',dependencies:{},visualRequired:false});
    expect(binding.criteria).toEqual(checks);
    source.requiredChecks[0].targetId='changed';
    expect(binding.criteria[0].targetId).toBe('tree');
  });

  it('returns unresolved-user-requirements for review-required specs without criteria',()=>{
    const binding=bindTaskSpec(spec({status:'review-required',reason:'TASK_SPEC_COUNT_UNSUPPORTED'}));
    expect(binding).toMatchObject({status:'unresolved-user-requirements',coverage:'unresolved-user-requirements',reason:'TASK_SPEC_COUNT_UNSUPPORTED',criteria:[],dependencies:{}});
    expect(bindTaskSpec({schema:'other'})).toMatchObject({status:'unresolved-user-requirements',reason:'TASK_SPEC_INVALID'});
  });

  it('fails closed for empty, duplicate, oversized or unsupported criteria',()=>{
    expect(bindTaskSpec(spec({requiredChecks:[]}))).toMatchObject({reason:'TASK_SPEC_CRITERIA_MISSING'});
    expect(bindTaskSpec(spec({requiredChecks:[checks[0],checks[0]]}))).toMatchObject({reason:'TASK_SPEC_CRITERIA_DUPLICATE'});
    expect(bindTaskSpec(spec({requiredChecks:Array.from({length:33},(_,i)=>({id:'g'+i,kind:'object-exists',targetId:'t'+i}))}))).toMatchObject({reason:'TASK_CRITERIA_LIMIT'});
    expect(bindTaskSpec(spec({requiredChecks:[{id:'x',kind:'world-valid'}]}))).toMatchObject({reason:'TASK_SPEC_CRITERIA_UNSUPPORTED'});
  });

  it('preserves the visual review requirement instead of silently dropping it',()=>{
    expect(bindTaskSpec(spec({visual:{required:true,status:'not-evaluated'}}))).toMatchObject({status:'ready',visualRequired:true});
  });
});
