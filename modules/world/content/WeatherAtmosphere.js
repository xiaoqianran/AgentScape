import {Color,FogExp2,MathUtils} from 'three';

const weatherDensity={clear:1,rain:1.65,snow:1.9,fog:3.15,storm:2.5,dust:2.85};
const cloudCoverage={clear:.48,rain:.78,snow:.84,fog:.66,storm:.94,dust:.72};
const unit=(value,fallback)=>Number.isFinite(value)?MathUtils.clamp(value,0,1):fallback;

// A weather-driven cloud descriptor; no fog, texture, renderer or second clock.
export function createWeatherClouds(layer){
  const clouds={...layer,density:.045,coverage:.48,illumination:1,sunDirection:[-.5,.8,-.3],offset:[0,0,0]};
  let wind=[.3,0,.1];
  function advance(tick){
    if(!Number.isFinite(tick))return;
    for(let i=0;i<3;i++)clouds.offset[i]=-wind[i]*(tick/60)*.25;
  }
  function apply(state={},tick=0){
    const {weather='clear'}=state,daylight=unit(state.daylight,1),humidity=unit(state.humidity,0),precipitation=unit(state.precipitation,0);
    if(clouds.form==='cumulus')clouds.seed=state.cloudSeed??layer.seed??18;
    clouds.coverage=Math.min(1,(cloudCoverage[weather]??.48)+humidity*.08);
    clouds.density=(.035+(clouds.coverage-.4)*.12+precipitation*.035)*(clouds.form==='cumulus'?4:1);
    clouds.illumination=.16+daylight*.84;
    const a=MathUtils.degToRad(state.sunAzimuth??238),e=MathUtils.degToRad(state.sunElevation??35);
    clouds.sunDirection=[Math.sin(a)*Math.cos(e),Math.sin(e),Math.cos(a)*Math.cos(e)];
    wind=state.wind?[...state.wind]:[.3,0,.1];advance(tick);
  }
  apply();
  return {clouds,apply,advance};
}

// Analytic exponential fog is environment-owned and works on both backends.
export function createWeatherAtmosphere({span,color,nightColor,clearDensity=1.3,weatherColors={},cloudLayer=null}){
  if(!Number.isFinite(span)||span<=0)throw new RangeError('Invalid atmosphere span');
  const base=new Color(color),night=new Color(nightColor);
  const palette=Object.fromEntries(Object.entries(weatherColors).map(([key,value])=>[key,new Color(value)]));
  const fog=new FogExp2(base,clearDensity/span);
  const layer=cloudLayer?createWeatherClouds(cloudLayer):null;
  function apply(state={},tick=0){
    const weather=state.weather??'clear',daylight=unit(state.daylight,1),humidity=unit(state.humidity,0),precipitation=unit(state.precipitation,0);
    const density=weatherDensity[weather]??1;
    fog.density=clearDensity/span*density*(1+.22*humidity+.18*precipitation);
    fog.color.copy(palette[weather]??base).lerp(night,(1-daylight)*.82);
    layer?.apply(state,tick);
    return fog;
  }
  apply();
  return {fog,apply,clouds:layer?.clouds??null,advance:tick=>layer?.advance(tick)};
}
