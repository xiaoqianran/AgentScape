/** Pure metadata: importing this catalogue adds no Three.js or runtime dependency. */
export const creativeGeneratorEntries = [{
  id: 'three-live.archway',
  kind: 'generator',
  version: '2.0.1-adapted.1',
  label: 'Parametric masonry archway',
  description: 'Generate a true open masonry portal, optionally ornamented with imposts and keystone. Visual GLB only; no collider or structural certificate.',
  tags: ['architecture', 'arch', 'masonry', 'procedural', 'roman', '门洞', '拱门', '建筑'],
  source: {
    url: 'https://github.com/google/three-live/blob/ca01ccb70c4928ca0947e303138f466b6c992e59/three-live/src/kits/architecture.ts',
    license: 'Apache-2.0'
  },
  parameters: {
    type: 'object', additionalProperties: false,
    properties: {
      profile: { type: 'string', enum: ['semicircular', 'segmental'], default: 'semicircular' },
      span: { type: 'number', minimum: 0.4, maximum: 12, default: 1.8, description: 'Clear opening width in metres' },
      height: { type: 'number', minimum: 0.6, maximum: 12, default: 2.6, description: 'Clear opening crown height in metres' },
      pierWidth: { type: 'number', minimum: 0.1, maximum: 2, default: 0.45 },
      crownHeight: { type: 'number', minimum: 0.1, maximum: 2, default: 0.45 },
      depth: { type: 'number', minimum: 0.08, maximum: 3, default: 0.4 },
      keystone: { type: 'boolean', default: true },
      impost: { type: 'boolean', default: true },
      color: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$', default: '#b7a58c' }
    }
  },
  usage: {
    module:'agentscape3d-engine',
    function:'buildCreativeAsset',
    result:'GLBInput for scene.addModel; visual only, exact bytes are preserved in the project bundle',
    example:"import {buildCreativeAsset} from 'agentscape3d-engine'; await scene.addModel({id:'archway',asset:await buildCreativeAsset('three-live.archway',{span:2.4,height:3.4}),level:'visual'});"
  }
}];

// Common bounds reflect finite geometry/mesh budget, not building regulations.
const number=(minimum,maximum,defaultValue,description)=>({type:'number',minimum,maximum,...(defaultValue===undefined?{}:{default:defaultValue}),description});
const enumOf=(values,value)=>({type:'string',enum:values,default:value});
const color={type:'string',pattern:'^#[0-9a-fA-F]{6}$',default:'#b7a58c'};
const object=(properties,required=[])=>({type:'object',additionalProperties:false,properties,...(required.length?{required}:{})});
const architectureEntry=(id,label,description,tags,parameters,example)=>({
  id:'three-live.'+id,kind:'generator',version:'2.0.1-adapted.1',label,description,tags,
  source:creativeGeneratorEntries[0].source,parameters,
  usage:{module:'agentscape3d-engine',function:'buildCreativeAsset',
    result:'Embedded GLBInput for scene.addModel; visual only, no collider',
    example:"import {buildCreativeAsset} from 'agentscape3d-engine'; await scene.addModel({id:'"+id+"',asset:await buildCreativeAsset('three-live."+id+"',"+example+"),level:'visual'});"}
});
creativeGeneratorEntries.push(
  architectureEntry('wall','Parametric architectural wall','A freestanding wall with true door/window openings. x is offset from center; y is sill above the floor. Multiple non-overlapping openings.', ['architecture','wall','door','window','masonry','墙','门窗'],
    object({length:number(0.2,100,4,'Full horizontal length in metres'),height:number(0.2,30,2.8,'Wall height'),thickness:number(0.02,4,0.2,'Wall depth'),color,
      openings:{type:'array',maxItems:64,default:[],items:object({
        x:number(-50,50,undefined,'Opening center measured from wall center'),
        y:number(0,30,0,'Opening sill above floor; zero for a door'),width:number(0.02,100,undefined,'Clear opening width'),
        height:number(0.02,30,undefined,'Clear opening height'),shape:enumOf(['rect','arch','circle'],'rect')
      },['x','width','height'])}
    }),"{length:6,height:3,openings:[{x:-1.5,width:1,height:2.1},{x:1.3,y:1,width:1.3,height:1.2}]}"),
  architectureEntry('column','Parametric architectural column','Classical Tuscan, Doric and fluted columns, or square pilaster. Includes independent plinth, shaft, and capital.', ['architecture','column','masonry','classic','柱','建筑'],
    object({style:enumOf(['tuscan','doric','fluted','square-pilaster'],'doric'),
      height:number(0.4,40,3,'Height in metres'),radius:number(0.04,5,0.22,'Shaft base radius'),
      entasis:number(0.6,1,0.86,'Top-to-bottom tapered shaft radius ratio'),
      flutes:{type:'integer',minimum:8,maximum:32,default:16},
      baseHeight:number(0.02,12,undefined,'Optional total base height'),capitalHeight:number(0.02,12,undefined,'Optional total capital height'),color
    }),"{style:'fluted',height:4,radius:0.3}"),
  architectureEntry('staircase','Parametric straight staircase','Uniform risers for a specified elevation change. Solid stepped body or individual treads; no automatic support or navigability guarantee.', ['architecture','stairs','treads','楼梯','台阶'],
    object({style:enumOf(['solid','open-treads'],'solid'),
      rise:number(0.2,30,2.8,'Total elevation change in metres'),width:number(0.3,8,1,'Overall width in metres'),
      maxRiserHeight:number(0.1,0.25,0.178,'Target maximum riser height; step count is derived'),
      treadDepth:number(0.18,0.6,undefined,'Optional horizontal depth; otherwise derived'),
      treadThickness:number(0.015,0.2,0.04,'Open tread thickness'),color
    }),"{rise:2.8,width:1.5,style:'solid'}")
);
