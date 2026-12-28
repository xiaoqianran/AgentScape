import {MAX_SCENE_COORDINATE,MIN_UNIFORM_SCALE,MAX_UNIFORM_SCALE} from './SceneTransform.js';
const text={type:'string',minLength:1};
const scalar={anyOf:[{type:'string'},{type:'number'},{type:'boolean'},{type:'null'}]};
const vec3={type:'array',items:{type:'number',minimum:-MAX_SCENE_COORDINATE,maximum:MAX_SCENE_COORDINATE},minItems:3,maxItems:3};
const quaternion={type:'array',items:{type:'number'},minItems:4,maxItems:4,description:'Normalized quaternion [x,y,z,w], length 1'};
const scale={type:'number',minimum:MIN_UNIFORM_SCALE,maximum:MAX_UNIFORM_SCALE,description:'Uniform object scale'};
const strict=(properties,required=[])=>({type:'object',additionalProperties:false,properties,required});

const asset=strict({
  assetId:text,query:text,prompt:text,type:text,generate:{type:'boolean'},provider:text
});
asset.anyOf=[{required:['assetId']},{required:['query']},{required:['prompt']},{required:['type']}];

const physicsRequirement=strict({
  bodyClass:{type:'string',enum:['transform','rigid','articulated','character','soft','cloth']},
  requiredCapabilities:{type:'array',items:text,uniqueItems:true},
  executionMode:{type:'string',enum:['render-only','realtime','validation-only']},
  qualityPolicy:strict({
    deterministicRequired:{type:'boolean'},realtimeRequired:{type:'boolean'},fallbackPolicy:{type:'string',enum:['deny']}
  })
});

export const WORLD_TRANSFORM_TOOL_SCHEMA=strict({position:vec3,quaternion,scale});
const entity=strict({
  id:text,asset,
  transform:WORLD_TRANSFORM_TOOL_SCHEMA,
  physicsRequirement,
  capabilityIntent:{type:'array',items:text,uniqueItems:true},
  initialState:{type:'object',additionalProperties:scalar}
},['id','asset']);

const observationAnchor=strict({
  kind:{type:'string',enum:['observation']},id:text,label:text
},['kind']);
observationAnchor.anyOf=[{required:['id']},{required:['label']}];

const relationCommon={
  subject:text,surfaceId:text,receptacleId:text,distance:{type:'number',exclusiveMinimum:0}
};
const relation={oneOf:[
  strict({...relationCommon,predicate:{type:'string',enum:['ON','NEAR','INSIDE']},object:text},['subject','predicate','object']),
  strict({...relationCommon,predicate:{type:'string',enum:['NEAR']},anchor:observationAnchor},['subject','predicate','anchor'])
]};

const interactionCommon={id:text,actorId:text,targetId:text,supportId:text,description:{type:'string'}};
const interaction={oneOf:[
  strict({...interactionCommon,capability:{type:'string',enum:['OPEN','CLOSE','PICKUP']}},['id','targetId','capability']),
  strict({...interactionCommon,capability:{type:'string',enum:['PLACE']}},['id','supportId','capability']),
  strict({...interactionCommon,capability:{type:'string',enum:['SWITCH']},stateKey:text,value:scalar},['id','targetId','capability','stateKey','value']),
  // Qualified names select the existing registered-capability path. Argument
  // schemas are provider-owned; the canonical compiler checks bounded JSON.
  strict({id:text,actorId:text,targetId:text,description:{type:'string'},capability:text,
    name:{type:'string',minLength:1,maxLength:256},source:{type:'string',minLength:1,maxLength:256},
    partName:{type:'string',minLength:1,maxLength:100},args:{type:'object'}},['id','targetId','capability','name'])
]};

const ruleCondition={oneOf:[
  strict({kind:{type:'string',enum:['equals']},targetId:text,stateKey:text,value:scalar},['kind','targetId','stateKey','value']),
  strict({kind:{type:'string',enum:['not-equals']},targetId:text,stateKey:text,value:scalar},['kind','targetId','stateKey','value'])
]};
const ruleEffect=strict({kind:{type:'string',enum:['set-state']},targetId:text,stateKey:text,value:scalar},['kind','targetId','stateKey','value']);
const rule=strict({id:text,event:text,condition:ruleCondition,effect:ruleEffect,description:{type:'string'}},['id','event','effect']);

const acceptance={oneOf:[
  strict({id:text,kind:{type:'string',enum:['world-valid']},description:{type:'string'}},['id','kind']),
  strict({id:text,kind:{type:'string',enum:['object-exists']},targetId:text,description:{type:'string'}},['id','kind','targetId']),
  strict({id:text,kind:{type:'string',enum:['state-equals']},targetId:text,stateKey:text,value:scalar,source:text,description:{type:'string'}},['id','kind','targetId','stateKey','value']),
  strict({id:text,kind:{type:'string',enum:['interaction-verified']},targetId:text,capability:text,partName:text,source:text,description:{type:'string'}},['id','kind','targetId','capability']),
  strict({id:text,kind:{type:'string',enum:['relation-exists']},subject:text,predicate:{type:'string',enum:['ON','NEAR','INSIDE','CONTAINS','SUPPORTS']},object:text,surfaceId:text,description:{type:'string'}},['id','kind','subject','predicate','object']),
  strict({id:text,kind:{type:'string',enum:['no-unresolved']},description:{type:'string'}},['id','kind'])
]};

export const WORLD_IR_TOOL_SCHEMA=strict({
  schema:{type:'string',enum:['agentscape.world-ir']},
  schemaVersion:{type:'integer',enum:[1]},
  revision:strict({id:text,parentId:text,reason:{type:'string'}},['id']),
  provenance:strict({source:text,sourceId:text,createdBy:text,evidenceRefs:{type:'array',items:text,uniqueItems:true}},['source']),
  intent:strict({name:text,description:{type:'string'},task:{type:'string'}},['name']),
  policy:strict({
    generation:strict({provider:text,generate:{type:'boolean'}}),
    physics:strict({fallbackPolicy:{type:'string',enum:['deny']}})
  }),
  entities:{type:'array',items:entity},
  // Canonical normalization emits an empty constraints list. It carries no
  // executable operations and is accepted only as an empty round-trip field.
  spatial:strict({relations:{type:'array',items:relation},constraints:{type:'array',maxItems:0},accessLayout:strict({
    actorId:text, entrySide:{type:'string',enum:['north','south','east','west']}, aisleWidth:{type:'number',minimum:.8,maximum:4},
    seed:{type:'integer',minimum:0,maximum:4294967295},
    stations:{type:'array',minItems:1,maxItems:8,items:strict({entityId:text,side:{type:'string',enum:['left','right']}},['entityId','side'])}
  },['actorId','entrySide','aisleWidth','stations'])},['relations']),
  interactions:{type:'array',items:interaction},
  rules:{type:'array',items:rule},
  acceptance:{type:'array',items:acceptance}
},['schema','schemaVersion','revision','provenance','intent','entities','spatial','interactions','rules','acceptance']);

const {schema: _schema, schemaVersion: _schemaVersion, revision: _revision, provenance: _provenance, ...plannerProperties}=WORLD_IR_TOOL_SCHEMA.properties;
const {constraints: _constraints, ...plannerSpatial}=plannerProperties.spatial.properties;
export const WORLD_PLANNER_PROPOSAL_SCHEMA={
  type:'object',additionalProperties:false,
  properties:{...plannerProperties,spatial:strict(plannerSpatial,['relations'])},
  required:WORLD_IR_TOOL_SCHEMA.required.filter((key)=>!['schema','schemaVersion','revision','provenance'].includes(key))
};
