// Data-only authoring presets. No renderer, plugin, shader, or remote fetch at import.
import {creativeEnvironmentEntries} from './environmentEntries.js';
const GOLDEN_TEMPLE = 'https://github.com/Leonxlnx/golden-temple';
const FOLIO = 'https://github.com/brunosimon/folio-2025';
const usage = {
  style: 'await scene.setStyle(entry.stylePack)',
  presentation: "await scene.apply({requestId,operations:[{type:'setPresentation',presentation:{...scene.observe().presentation,...entry.presentation}}]})"
};
const sun = (name,color,intensity,position,target,extent) => ({
  type:'directional',name,color,intensity,position,target,castShadow:true,
  shadow:{mapSize:2048,extent,bias:-0.00015,normalBias:0.025,radius:2}
});
const fill = (name,color,intensity,position,target) => ({
  type:'directional',name,color,intensity,position,target,castShadow:false
});
const spot = (name,color,intensity,position,target,distance,angle) => ({
  type:'spot',name,color,intensity,position,target,distance,angle,penumbra:0.4,castShadow:true,
  shadow:{mapSize:1024,bias:-0.00015,normalBias:0.025}
});
const recipe = ({id,label,description,tags,source=GOLDEN_TEMPLE,background,fog,exposure,environment,lights}) => ({
  id:'creative/render/'+id,kind:'recipe',version:'1.0.0',label,description,tags,
  source:{url:source,license:'MIT',relation:'inspiration; original parameters, no upstream assets or shaders'},
  usage:{...usage},
  assets:[{url:creativeEnvironmentEntries.find(entry=>entry.preset===environment.preset)?.source.url || (environment.preset==="courtyard"?"https://polyhaven.com/a/courtyard":"https://polyhaven.com/a/solitude_interior"),license:"CC0"}],
  stylePack:{
    schema:'agentscape.style-pack',schemaVersion:1,id:'creative/render/'+id,version:'1.0.0',
    requires:['material.standard','material.preserve-original','renderer.exposure','scene.fog'],
    material:{mode:'standard',roughness:0.8,metalness:0,unsupported:'preserve',preserveOriginal:true},
    lighting:{ambient:0,directional:0},
    scene:{background,fog},
    postprocessing:{exposure,toneMapping:'aces',shadows:true}
  },
  presentation:{lights,environment:{background:false,...environment}}
});
export const creativeRenderEntries = [
  recipe({
    id:'golden-hour',label:'Golden Hour',description:'Low warm sun and cool sky fill. Retain roughness, metal and normal maps. Move target and extent to the actual subject.',
    tags:['lighting','hdr','fog','outdoor','golden-hour'],
    background:'#d8c8b0',fog:{color:'#d8c8b0',near:22,far:120},exposure:1,
    environment:{preset:'courtyard',intensity:0.65},
    lights:[sun('Low sun','#ffc88a',2.3,[15,8,10],[0,1,0],20),fill('Cool bounce','#b8d9ff',0.35,[-8,10,-5],[0,1,0])]
  }),
  recipe({
    id:'overcast-forest',label:'Overcast Forest',description:'Cool diffuse light, muted distance haze and soft side light for moss, stone and foliage.',
    tags:['lighting','hdr','fog','outdoor','forest'],source:FOLIO,
    background:'#c3cfc7',fog:{color:'#c3cfc7',near:15,far:80},exposure:0.95,
    environment:{preset:'courtyard',intensity:1.15},
    lights:[sun('Filtered daylight','#e3efff',0.9,[9,16,-6],[0,1,0],18),fill('Canopy bounce','#c5dfc0',0.2,[-4,4,6],[0,1,0])]
  }),
  recipe({
    id:'museum-night',label:'Museum Night',description:'Low environment intensity with two targeted exhibit lights; intended for glass and reflective materials.',
    tags:['lighting','hdr','fog','interior','night'],
    background:'#141c2a',fog:{color:'#141c2a',near:25,far:90},exposure:0.9,
    environment:{preset:'interior',intensity:0.35},
    lights:[spot('Warm exhibit','#ffe2b6',100,[3,6,4],[0,1,0],18,0.5),spot('Cool rim','#a7d4ff',70,[-4,4,-3],[0,1,0],16,0.65)]
  }),
  recipe({
    id:'window-light',label:'Window Light',description:'Neutral daylight with a warm edge, ideal for workshop tools, paper and wood.',
    tags:['lighting','hdr','fog','interior','workshop'],
    background:'#d0c5b8',fog:{color:'#d0c5b8',near:35,far:150},exposure:1.05,
    environment:{preset:'interior',intensity:1},
    lights:[sun('Window key','#fff2dd',2.1,[-7,6,4],[0,1,0],12),fill('Room bounce','#c7dbec',0.3,[5,3,-5],[0,1,0])]
  })
  ,recipe({
    id:'coastal-dusk',label:'Coastal Dusk · 金色海岸黄昏',description:'Golden sky panorama with warm low sun and cool reflected sky. Keep PBR and use a long landscape sightline.',
    tags:['lighting','hdr','outdoor','dusk','sunset','海岸','黄昏','夕阳'],
    background:'#b9a9a4',fog:{color:'#c9bab0',near:30,far:150},exposure:0.86,
    environment:{preset:'creative-golden-sky',intensity:0.8,background:true},
    lights:[sun('Dusk key','#ffbd82',1.65,[13,6,5],[0,1,0],24),fill('Sky bounce','#a5c3ec',0.28,[-8,6,-5],[0,1,0])]
  }),recipe({
    id:'misty-morning',label:'Misty Morning · 薄雾清晨',description:'A soft cool panoramic sky, low-contrast light and distance haze. Suits forest, wetlands and stone paths.',
    tags:['lighting','hdr','outdoor','mist','forest','晨雾','阴天','森林'],
    background:'#bccbc5',fog:{color:'#bdc9c5',near:18,far:95},exposure:0.94,
    environment:{preset:'creative-misty-sky',intensity:1.1,background:true},
    lights:[sun('Clouded morning','#e6edf0',0.68,[10,15,-4],[0,1,0],23),fill('Ground bounce','#c5d0b9',0.22,[-5,3,6],[0,1,0])]
  })
  ,{
    id:'creative/render/weather-clouds',kind:'effect',version:'1.0.0',
    label:'Cumulus Weather',description:'Existing saved weather-responsive cumulus cloud preset; visual only. WebGPU atmosphere pass required for clouds; headless keeps weather state, not pixels.',
    tags:['clouds','weather','atmosphere','visual'],
    source:{url:'https://github.com/xiaoqianran/AgentScape',license:'MIT',relation:'existing native CloudPresets and WebGpuPostFxPipeline'},
    presentation:{cloudPreset:'cloud-lab-cumulus'},
    usage:{presentation:usage.presentation}
  }
];
