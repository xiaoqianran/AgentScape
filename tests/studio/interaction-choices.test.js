import { expect, it } from 'vitest';
import { choiceKey, editorKind, groupOf, interactionChoices, interactionRequest } from '../../apps/studio/react/inspect/InteractionChoices.ts';

const parameters={type:'object',properties:{intensity:{type:'integer',minimum:0,maximum:7}},required:['intensity']};
const model={source:'composite',actions:[],capabilities:[
  {name:'inspect',executor:'query',available:true,source:'asset',parameters:{}},
  {name:'pulse',executor:'project-action',source:'project',available:true,parameters},
  {name:'pulse',executor:'interaction',source:'asset',partName:'lever',available:false,canApproach:true,parameters:{partName:{type:'string',enum:['lever'],required:true}}},
  {name:'calibrate',executor:'world-action',source:'environment',available:true,parameters:{}},
  {name:'pickup',executor:'interaction',source:'asset',available:false,reason:'HANDS_FULL',parameters:{}}
]};
it('discovers previously unknown providers and verbs while preserving exact invocation identity',()=>{
  const items=interactionChoices(model);
  expect(items.map(choiceKey)).toEqual(['pickup::asset','pulse::project','pulse:lever:asset','calibrate::environment']);
  expect(items.map(a=>groupOf(a,'r1'))).toEqual(['blocked','parameters','approach','ready']);
  expect(groupOf(items[3],null)).toBe('blocked');
  expect(()=>interactionRequest(model,items[0],'r1','device')).toThrow();
  expect(interactionRequest(model,items[2],'r1','device')).toEqual({action:'invoke',name:'pulse',source:'asset',partName:'lever',actor:'r1',target:'device',args:{}});
  expect(interactionRequest(model,items[3],'r1','device').source).toBe('environment');
});
it('uses declared field types rather than guessing from the verb or submitting empty arguments',()=>{
  const [action]=interactionChoices({...model,capabilities:[{...model.capabilities[1],name:'push'}]});
  expect(editorKind(action)).toBe('declared');
  expect(()=>interactionRequest(model,action,'r1','device')).toThrow('请先填写');
  for(const values of [{},{intensity:'2.5'},{intensity:'20'}])expect(()=>interactionRequest(model,action,'r1','device',{values})).toThrow();
  expect(interactionRequest(model,action,'r1','device',{values:{intensity:'2'}})).toEqual({action:'invoke',name:'push',source:'project',actor:'r1',target:'device',args:{intensity:2}});
});
