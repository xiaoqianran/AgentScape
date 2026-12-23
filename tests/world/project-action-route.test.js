import {expect,test} from 'vitest';
import {ProjectCapabilities} from '../../modules/world/runtime/ProjectCapabilities.js';
import {planProjectActionRoute} from '../../modules/world/runtime/ActionRoute.js';
const runtime=()=>({store:new Map(),affordances:{get:()=>null}});
const definition={target:'device',name:'cross',execute:()=>null,verify:()=>true};
const edge=()=>({entry:[1,0,0],exit:[2,0,0],cost:1,args:{revision:3}});
test('only a trusted verifier-bearing route callback with valid action arguments may advertise a link',()=>{
  const api=new ProjectCapabilities(runtime());
  api.registerEntity({id:'device'});
  expect(()=>api.registerAction({...definition,verify:undefined,route:edge})).toThrow('PROJECT_ACTION_ROUTE_INVALID');
  const remove=api.registerAction({...definition,route:edge});
  expect(()=>api.navigationLinks('a')).toThrow('ACTION_ROUTE_INVALID_LINK');
  remove();
  api.registerAction({...definition,route:({actor})=>actor==='a'?edge():null,available:()=>false,
    parameters:{type:'object',properties:{revision:{type:'integer'}},required:['revision'],additionalProperties:false}});
  expect(api.inspect('device',{actor:'a'}).actions[0].available).toBe(false);
  expect(api.navigationLinks('b')).toEqual([]);
  expect(api.navigationLinks('a')).toMatchObject([{target:'device',name:'cross',args:{revision:3}}]);
});
test('a bounded query budget never promotes an unresolved path to executable truth',async()=>{
  const actor={manifest:{type:'agent'}};
  const snapshot={success:true,build:{},obstacles:{}};
  const nav={ensureCurrent:async()=>snapshot,isCurrentBuild:()=>true,queryReadyPath:()=>({reachable:false}),buildVersion:1};
  const world={ready:true,store:new Map([['a',actor]]),environment:{},navigation:nav,physics:{getPosition:()=>[0,0,0]},
    projectCapabilities:{navigationLinks:()=>[{key:'edge',target:'device',name:'cross',...edge()}]}};
  const route=await planProjectActionRoute(world,'a',[3,0,0],{maxQueries:1});
  expect(route).toMatchObject({reachable:false,reason:'ACTION_ROUTE_BUDGET_EXHAUSTED',queryCount:1,executionVerified:false,legs:[]});
});
