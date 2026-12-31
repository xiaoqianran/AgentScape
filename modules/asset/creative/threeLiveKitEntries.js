/** Optional Three-Live generators. Loading metadata does not load Three or a kit. */
const number=(minimum,maximum,defaultValue)=>({type:'number',minimum,maximum,...(defaultValue===undefined?{}:{default:defaultValue})});
const choice=(values,value)=>({type:'string',enum:values,...(value===undefined?{}:{default:value})});
const color=value=>({type:'string',pattern:'^#[0-9a-fA-F]{6}$',default:value});
const bool=defaultValue=>({type:'boolean',default:defaultValue});
const entry=(id,kit,label,description,tags,properties,example)=>({
  id:'three-live.'+id,kind:'generator',version:'2.0.1',label,description,tags,
  source:{url:'https://github.com/google/three-live/blob/ca01ccb70c4928ca0947e303138f466b6c992e59/three-live/src/kits/'+kit+'.ts',license:'Apache-2.0'},
  parameters:{type:'object',additionalProperties:false,properties},
  usage:{module:'agentscape3d-engine',function:'buildCreativeAsset',
    result:'Embedded visual GLBInput for scene.addModel; no automatic collider, light or interaction binding',
    example:"import {buildCreativeAsset} from 'agentscape3d-engine'; await scene.addModel({id:'"+id+"',asset:await buildCreativeAsset('three-live."+id+"',"+example+"),level:'visual'});"}
});
export const creativeThreeLiveKitEntries=[
  entry('window','architecture','Parametric framed window',
    'Original Three-Live window components with glazing and separate frame/sash nodes; openFraction sets a visual pose, not a simulated joint.',
    ['window','architecture','glass','frame','窗','玻璃'],{
      style:choice(['casement','single-hung','double-hung','slider','awning','hopper'],'casement'),
      width:number(.3,12,1.2),height:number(.3,12,1.4),frameWidth:number(.02,.075,.065),frameDepth:number(.03,1,.14),
      openFraction:number(0,1,0),glazing:bool(true),sill:bool(true),color:color('#795c42')
    },"{style:'casement',width:1.5,height:1.6,openFraction:.25}"),
  entry('roof','architecture','Parametric building roof',
    'Original Three-Live roof geometry, roof profile options and eave origin. Visual shell or solid; no structural or weather simulation.',
    ['architecture','roof','gable','building','屋顶','建筑'],{
      style:choice(['gable','hip','shed','mansard','gambrel','flat-parapet'],'gable'),
      width:number(.4,100,6),depth:number(.4,100,8),pitchDeg:number(5,75,30),overhang:number(0,4),
      solid:bool(false),color:color('#73594b')
    },"{style:'hip',width:6,depth:8,pitchDeg:35}"),
  entry('lamp','furniture','Parametric decorative lamp',
    'Original Three-Live table, floor, arc or desk lamp with semantic PBR finishes and optional bulb geometry. No active light or switch simulation.',
    ['furniture','lighting','lamp','decoration','灯','灯具'],{
      mount:choice(['table','floor','arc','desk'],'table'),
      shade:choice(['drum','empire','dome','globe','lantern','cone','cylinder']),
      base:choice(['ceramic-vase','column','tripod','weighted-disc','block']),
      height:number(.24,2.6),shadeRadius:number(.055,.42),armReach:number(0,1.8),
      detail:choice(['low','medium','high'],'medium'),lit:bool(true)
    },"{mount:'arc',shade:'dome',height:2.05}")
];
