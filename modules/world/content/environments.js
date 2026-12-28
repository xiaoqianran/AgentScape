export const ENVIRONMENTS = Object.freeze([
  Object.freeze({
    id:'valley-common',number:'世界 10',title:'山谷小镇 · Valley Common',worldFirst:true,
    headline:'沿溪流跨过桥梁，探索属于居民的山谷。',
    description:'原创低多边形山谷起步模板，具有实体两岸、桥梁、会客厅、工坊与住宅。',
    facts:['真实过桥导航','开放建筑空间','原创程序化景观'],load:()=>import('./valleyCommon.js').then(m=>m.createValleyCommon),
    bootstrap:{agent:[0,0,10]}
  }),
  Object.freeze({
    id:'cloudland-workshop',number:'世界 09',title:'云上工坊 · 积云',worldFirst:true,
    headline:'在真实三维积云下漫步。',description:'林间工坊与可随世界天气演化的程序化积云；WebGPU 高质量天空；其他后端保留普通天空。',
    facts:['程序化体积云','可复现种子','天气时间轴'],load:()=>import('./cloudlandWorkshop.js').then(m=>m.createCloudlandWorkshop),
    bootstrap:{agent:[0,0,3],table:[2.5,0,-3],cabinet:[-3,0,-5],cup:[2.85,1.4,-3]},
    coffeeCorner:{table:[2.5,0,-3],cabinet:[-3,0,-5]},
    inlineEditors:[{id:'board',label:'告示板文字',maxLength:24},{id:'sign',label:'木牌文字',maxLength:12}]
  }),
  Object.freeze({
    id:'tide-harbor',number:'世界 08',title:'水上世界 · 潮汐港',rendererMode:'webgl-legacy',worldFirst:true,
    headline:'在海上的小镇沿栈桥漫步。',description:'穿过帆船与彩旗，逛果市、转动水轮，点亮礁湖上的灯塔。',
    facts:['环形栈道','潮汐工坊','水下珊瑚'],load:()=>import('./tideHarbor/index.js').then(m=>m.createTideHarbor),
    bootstrap:{agent:[-3.9,0,3],table:[9.5,0,3.66],cup:[9.85,1.4,3.66]},
    coffeeCorner:{table:[9.5,0,3.66],cabinet:[10.4,0,-3]}
  }),
  Object.freeze({
    id:'suzhou-garden',number:'世界 07',title:'苏州园林 · 九曲桥',rendererMode:'webgl-legacy',
    headline:'在荷池两岸架起九曲桥。',description:'让 Agent 在三维园林中搭桥，从岸边查看建造前后。',
    facts:['九曲桥建造','现场对比'],load:()=>import('./suzhouGarden/index.js').then(m=>m.createSuzhouGardenEnvironment),
    bootstrap:{agent:[28,1,24],table:[32,0,26],cup:[32,1.1,26]},coffeeCorner:{table:[32,0,26]}
  }),
  Object.freeze({
    id:'yuanmingyuan-western-mansions',number:'世界 06',title:'圆明园 · 西洋楼',rendererMode:'webgl-legacy',
    headline:'走进一座可被 AI 探索的历史园林。',
    description:'程序化生成的大水法、海晏堂、远瀛观、湖泊与园林；原生接入 AgentScape Runtime。',
    facts:['大型程序化世界','地形碰撞','原生 Three.js 环境'],worldFirst:true,
    load:()=>import('./yuanmingyuan/index.js').then(module=>module.createYuanmingyuanEnvironment),
    bootstrap:{agent:[0,0,62],table:[3,0,62],cup:[3.3,1.1,62]},
    coffeeCorner:{table:[3,0,62]}
  }),
  Object.freeze({
    id:'magic-cabin',number:'世界 05',title:'魔女小屋 · 原版迁移',headline:'走进原来的二层小屋。',
    description:'原版线稿小屋：旋转楼梯、两层生活空间、门窗、书籍、魔法陈设与原地编辑。',
    facts:['原版双层房屋','丰富物件交互','世界优先'],worldFirst:true,cabin:true,
    load:()=>import('./magicCabin.js').then(({ createMagicCabin }) =>
      new URLSearchParams(globalThis.location?.search).get('cabin') === 'rain-night'
        ? options => createMagicCabin({ ...options, rainNight: true })
        : createMagicCabin),
    bootstrap:{agent:[6,0,-5],table:[7,0,2],cabinet:[7,0,5],cup:[7.35,1.4,2]},
    coffeeCorner:{table:[7,0,2],cabinet:[7,0,5]}
  }),
  Object.freeze({
    id:'woodland-workshop', number:'世界 04', title:'林间工坊', headline:'在世界里，开始创造。',
    description:'开放式工坊与林间庭院。点选物体直接操作，按需打开构建与检查工具。',
    facts:['世界优先交互','真实物理资产','开放式工坊'],
    worldFirst:true,
    inlineEditors:[
      { id:'board', label:'告示板文字', maxLength:24 },
      { id:'sign', label:'木牌文字', maxLength:12 }
    ],
    load:()=>import('./woodlandWorkshop.js').then(module=>module.createWoodlandWorkshop),
    bootstrap:{agent:[0,0,3],table:[2.5,0,-3],cabinet:[-3,0,-5],cup:[2.85,1.4,-3]},
    coffeeCorner:{table:[2.5,0,-3],cabinet:[-3,0,-5]}
  }),
  Object.freeze({
    id:'grand-urban-block', number:'世界 03', title:'大型城市街区', headline:'一个会产生真实后果的城市街区。',
    description:'一个 96 × 72 米的模块化城区，包含林荫大道、抬升街区、市民广场与长距离导航。',
    facts:['96 × 72 米世界','实例化街道生活','分块导航'],
    load:()=>import('./grandUrbanBlock.js').then((module)=>module.createGrandUrbanBlock),
    bootstrap:{agent:[0,0,-30],table:[6,.16,5],cabinet:[-6,.16,5],cup:[6.35,1.56,5]},
    coffeeCorner:{table:[6,.16,5],cabinet:[3.4,.16,5]}
  })
]);

const byId=new Map(ENVIRONMENTS.map((value)=>[value.id,value]));
// Project-only environments: a blank authoring surface and retained historic worlds.
// These do not populate the curated Studio home screen.
const legacyProjectEnvironments = /** @type {const} */ ([
  { id:'blank-world', load:()=>import('./blankWorld.js').then(m=>m.createBlankWorld) },
  { id:'life-district', load:()=>import('./lifeDistrict.js').then(m=>m.createLifeDistrict) },
  { id:'monument-hall', load:()=>import('./monumentHall.js').then(m=>m.createMonumentHall) },
  { id:'ruined-courtyard', load:()=>import('./ruinedCourtyard.js').then(m=>m.createRuinedCourtyard) },
  { id:'mistwood-sanctuary', load:()=>import('./mistwoodSanctuary.js').then(m=>m.createMistwoodSanctuary) },
  { id:'alien-frontier', load:()=>import('./alienFrontier.js').then(m=>m.createAlienFrontier) },
  { id:'industrial-cabinet-lab', load:()=>import('./blankWorld.js').then(m=>()=>m.createBlankWorld({id:'industrial-cabinet-lab'})) }
]);
const projectEnvironments = [...ENVIRONMENTS, ...legacyProjectEnvironments];
const projectById = new Map(projectEnvironments.map(entry=>[entry.id,entry]));
export const BUILTIN_ENVIRONMENT_IDS=Object.freeze([...projectById.keys()]);
export const findProjectEnvironment=(id)=>projectById.get(id)||null;
export const findEnvironment=(id)=>byId.get(id)||null;
export const DEFAULT_ENVIRONMENT=ENVIRONMENTS.find(value=>value.id==='woodland-workshop');
export const resolveEnvironment=(id)=>byId.get(id)||DEFAULT_ENVIRONMENT;
