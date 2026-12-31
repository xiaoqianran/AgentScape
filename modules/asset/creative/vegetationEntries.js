/** Pure metadata. Geometry is generated only when explicitly requested. */
export const creativeVegetationEntries = [{
  id:'ez-tree.procedural-tree',
  kind:'generator',
  version:'1.1.0-adapted.1',
  label:'Seeded branching tree',
  description:'Grow repeatable branching silhouettes with real tapered bark geometry and shaped vertex-colored leaves. Broadleaf, conifer and shrub forms. Visual only; not a botanical growth simulation.',
  tags:['tree','vegetation','nature','garden','forest','procedural','树木','植物','灌木'],
  source:{
    url:'https://github.com/dgreenheck/ez-tree/tree/dcf309bd86bd521083d9c70f01f2de45fdc7c457',
    license:'MIT'
  },
  parameters:{
    type:'object',additionalProperties:false,properties:{
      form:{type:'string',enum:['broadleaf','conifer','shrub'],default:'broadleaf'},
      seed:{type:'number',minimum:0,maximum:2147483647,integer:true,default:18},
      height:{type:'number',minimum:.001,maximum:10000,default:5,description:'Overall height in metres'},
      spread:{type:'number',minimum:.001,maximum:10000,default:4.2,description:'Maximum horizontal canopy span in metres'},
      branchCount:{type:'number',minimum:4,maximum:12,integer:true,default:8},
      leafDensity:{type:'number',minimum:8,maximum:48,integer:true,default:28,description:'Leaf or needle cluster count per terminal branch'},
      barkColor:{type:'string',pattern:'^#[0-9a-fA-F]{6}$',default:'#65503a'},
      leafColor:{type:'string',pattern:'^#[0-9a-fA-F]{6}$',default:'#527d34'}
    }
  },
  usage:{
    module:'agentscape3d-engine',function:'buildCreativeAsset',
    result:'Embedded GLBInput for scene.addModel; visual only, no synthesized colliders or skills',
    example:"import {buildCreativeAsset} from 'agentscape3d-engine'; await scene.addModel({id:'tree',asset:await buildCreativeAsset('ez-tree.procedural-tree',{seed:42,form:'conifer',height:7,spread:3.5}),level:'visual'});"
  }
}];
