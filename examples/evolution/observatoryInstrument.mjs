/**
 * A source-only, declarative candidate for a new instrument. The author does not
 * assert successful execution, and the host does not know this instrument type.
 */
const c=(id,shape,position,size,color,parent=null,collision=true)=>({id,shape,position,size,color,parent,collision});
const ticks=Array.from({length:24},(_,i)=>{
  const a=i*Math.PI/12;
  return c('Tick'+i,'box',[Number((.64*Math.cos(a)).toFixed(5))||0,1.015,Number((.64*Math.sin(a)).toFixed(5))||0],
    i%6===0?[.065,.018,.065]:[.025,.013,.025],i%6===0?'#d9c17a':'#6d9b9d',null,false);
});
export const observatoryDraft={
  schema:'agentscape.mechanical-draft',schemaVersion:1,name:'Aurora azimuth observatory',type:'aurora_azimuth_observatory',
  components:[
    c('BasaltFoot','box',[0,.075,0],[1.40,.15,1.40],'#24303b'),
    c('Pedestal','cylinder',[0,.49,0],[.34,.68,.34],'#445463'),
    c('Collar','cylinder',[0,.85,0],[.52,.09,.52],'#aa8551'),
    c('AzimuthDial','cylinder',[0,.95,0],[1.48,.10,1.48],'#172e38'),
    ...ticks,
    c('NorthMark','box',[.72,1.02,0],[.05,.025,.085],'#e4b868',null,false),
    c('Pivot','group',[0,1.14,0],[1,1,1],'#b79153',null,false),
    c('Spindle','cylinder',[0,0,0],[.14,.12,.14],'#b79153','Pivot'),
    c('Pointer','box',[.32,0,0],[.58,.065,.075],'#cba968','Pivot'),
    c('PointerTip','sphere',[.63,0,0],[.085,.085,.085],'#d9f2eb','Pivot'),
    c('Counterweight','box',[-.1,0,0],[.18,.09,.10],'#526571','Pivot')
  ],
  motions:[{id:'azimuth_pointer',node:'Pivot',type:'revolute',axis:[0,1,0],limits:[0,1.45],open:1.35,mass:1,friction:.6,stiffness:80,damping:12}]
};
export const observatoryRecipe={
  schema:'agentscape.skill-recipe',schemaVersion:1,id:'cycle_azimuth_observation',version:'1.0.0',
  description:'Turn the azimuth indicator to its calibrated observation stop and return it to zero.',
  slots:['instrument'],
  steps:[{slot:'instrument',source:'asset',name:'open',partName:'azimuth_pointer',args:{}},
    {slot:'instrument',source:'asset',name:'close',partName:'azimuth_pointer',args:{}}]
};
// Trusted acceptance fixture, not a field of the untrusted candidate.
export const observatoryCriteria=[
  {id:'returned',kind:'interaction-verified',targetId:'instrument',capability:'CLOSE',source:'physical-articulation',partName:'azimuth_pointer'}
];
export const observatoryCases=[{id:'north-bench',offset:[0,0,0],actorPosition:[0,0,0]},{id:'east-bench',offset:[4,0,0],actorPosition:[1,0,0]}];
export const observatoryCandidate={
  schema:'agentscape.skill-candidate',schemaVersion:1,recipe:observatoryRecipe,
  world:{name:'Aurora sky-measurement station',environment:{type:'builtin',id:'monument-hall'},
    models:[{id:'instrument',asset:observatoryDraft,position:[0,0,7],level:'interactive'}]}
};
