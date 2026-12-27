// Declarative, source-only greenhouse mechanisms; actual engine admission and
// solver evidence are independent of the asset author.
const c=(id,shape,position,size,color,parent=null,collision=true)=>({id,shape,position,size,color,parent,collision});
const draft=(type,name,components,motions=[])=>({schema:'agentscape.mechanical-draft',schemaVersion:1,type,name,components,motions});
// Two independently authored mechanisms. No resident code depends on these IDs or parts.
export const shade=draft('greenhouse_shade','Greenhouse sliding shade',[
  c('Mount','box',[-.08,.39,0],[1.0,.78,.46],'#477470'),
  c('Carriage','group',[0,1.05,0],[1,1,1],'#88b09f',null,false),
  c('FabricPanel','box',[0,0,0],[.4,.06,.65],'#7ca677','Carriage'),
  c('EdgeRail','box',[0,-.08,.29],[.4,.10,.055],'#466a63','Carriage')
],[{id:'shade_track',node:'Carriage',type:'prismatic',axis:[1,0,0],limits:[0,.65],open:.6,mass:1}]);
export const valve=draft('irrigation_valve','Irrigation rotary valve',[
  c('PipeBase','box',[0,.12,0],[.8,.24,.3],'#557275'),
  c('ValveBody','cylinder',[0,.43,0],[.3,.42,.3],'#496366'),
  c('Stem','group',[0,.76,0],[1,1,1],'#b07c42',null,false),
  c('TapHandle','box',[.20,0,0],[.53,.09,.10],'#b07c42','Stem'),
  c('CounterGrip','box',[-.15,0,0],[.20,.10,.10],'#b07c42','Stem')
],[{id:'valve_handle',node:'Stem',type:'revolute',axis:[0,1,0],limits:[0,1.45],open:1.35,mass:1}]);
export const stop=draft('shade_stop','Shade rail stop',[
  c('StopPost','box',[.46,.55,0],[.13,1.1,.15],'#ad4d46')
]);
