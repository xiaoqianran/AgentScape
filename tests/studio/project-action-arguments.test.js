import { describe, it, expect, vi } from 'vitest';
import { formFieldsForAction, initialActionFieldValues, actionArgumentsFromFields, actionFieldsFromJson } from '../../apps/studio/react/world/ProjectActionArguments.js';

it('preserves partial action inputs and rejects lossy JSON conversions',()=>{
  const fields=formFieldsForAction(schema);
  const args={count:0,enabled:false,mode:'walk'};
  const values=actionFieldsFromJson(fields,JSON.stringify(args));
  expect(actionArgumentsFromFields(fields,values,true)).toEqual(args);
  expect(()=>actionArgumentsFromFields(fields,values)).toThrow();
  for(const input of ['{"extra":1}','{"count":"1"}','{"destination":""}','{'])
    expect(()=>actionFieldsFromJson(fields,input)).toThrow();
});

const schema = {
 type:'object', properties:{
  destination:{type:'string',description:'目标区域'},
  speed:{type:'number',minimum:0.1,maximum:10,default:2},
  count:{type:'integer',minimum:0},
  enabled:{type:'boolean'},
  mode:{type:'string',enum:['walk','fly']}
 }, required:['destination','speed'], additionalProperties:false
};

describe('custom project action argument forms',()=>{
 it('builds typed arguments and omits unset optional fields',()=>{
  const fields=formFieldsForAction(schema);
  expect(fields.map(field=>field.name)).toEqual(['destination','speed','count','enabled','mode']);
  expect(initialActionFieldValues(fields)).toEqual({speed:'2'});
  expect(actionArgumentsFromFields(fields,{destination:'garden',speed:'2',enabled:'false',mode:'fly'}))
   .toEqual({destination:'garden',speed:2,enabled:false,mode:'fly'});
 });
 it('rejects missing required, invalid number, out-of-range and enum values before starting a job',()=>{
  const fields=formFieldsForAction(schema);
  expect(()=>actionArgumentsFromFields(fields,{speed:'2'})).toThrow('请填写动作参数：destination');
  expect(()=>actionArgumentsFromFields(fields,{destination:'garden',speed:'abc'})).toThrow('有效数字');
  expect(()=>actionArgumentsFromFields(fields,{destination:'garden',speed:'11'})).toThrow('超出范围');
  expect(()=>actionArgumentsFromFields(fields,{destination:'garden',speed:'2',count:'1.5'})).toThrow('有效数字');
  expect(()=>actionArgumentsFromFields(fields,{destination:'garden',speed:'2',mode:'unknown'})).toThrow('不在允许值内');
 });
 it('handles enum numbers and boolean values without stringifying final arguments',()=>{
  const fields=formFieldsForAction({type:'object',properties:{
   level:{type:'integer',enum:[1,2]},toggle:{type:'boolean',enum:[true,false]}
  },required:[],additionalProperties:false});
  expect(actionArgumentsFromFields(fields,{level:'2',toggle:'false'})).toEqual({level:2,toggle:false});
 });
 it('falls back to raw JSON for nested, unions or unsupported schemas',()=>{
  for(const unsupported of [
   {type:'object',properties:{point:{type:'array',items:{type:'number'}}}},
   {type:'object',properties:{config:{type:'object'}}},
   {type:'object',properties:{count:{oneOf:[{type:'number'},{type:'string'}]}}},
   {type:'object',properties:{angle:{type:'number'}},required:['missing']},
   {type:'array',items:{type:'string'}}
  ]) expect(formFieldsForAction(unsupported)).toBeNull();
 });
});

import {parseActionJson,projectActionGroups,sampleProjectInspections} from '../../apps/studio/react/world/ProjectActionArguments.js';
describe('world action directory projection',()=>{
 it('lists custom actions across all registered entities, not physical operations',()=>{
  const projectAction={id:'a:go',name:'go',executor:'project-action',source:'project',available:true};
  const physical={id:'b:move',executor:'interaction',source:'asset'};
  const view={project:{entities:[{id:'a',label:'Gate',capabilities:[projectAction,physical]},{id:'b',capabilities:[physical]},{id:'c',capabilities:[{...projectAction,id:'c:go'}]}]}};
  expect(projectActionGroups(view).map(g=>g.id)).toEqual(['a','c']);
  expect(projectActionGroups(view)[0].actions).toEqual([projectAction]);
 });
 it('accepts only an object for complex JSON arguments',()=>{
  expect(parseActionJson('{"point":[1,2,3]}')).toEqual({point:[1,2,3]});
  for(const value of ['null','[]','123','"text"'])expect(()=>parseActionJson(value)).toThrow('JSON 对象');
 });
});

it('shares selected and visible inspections without duplicate queries and isolates missing entities',()=>{
  const scene={inspect:vi.fn((id,options)=>{
    if(id==='missing')throw new Error('OBJECT_NOT_FOUND');
    return {id,actor:options.actor};
  })};
  const result=sampleProjectInspections(scene,['portal','portal','aurora','missing',''], 'worker');
  expect(scene.inspect.mock.calls).toEqual([['portal',{actor:'worker'}],['aurora',{actor:'worker'}],['missing',{actor:'worker'}]]);
  expect(result.portal).toEqual({id:'portal',actor:'worker'});
  expect(result.aurora).toEqual({id:'aurora',actor:'worker'});
  expect(result.missing).toBeNull();
  expect(Object.hasOwn(result,'')).toBe(false);
});
