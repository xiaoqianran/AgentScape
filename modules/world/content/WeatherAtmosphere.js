import {Color,FogExp2,MathUtils} from 'three';

// Analytic exponential distance extinction, not a ray-marched volume.
// Keep a single environment-owned fog object; the renderer already supports
// FogExp2 on both backends. Timeline seek/restore is deterministic.
const weatherDensity={clear:1,rain:1.65,snow:1.9,fog:3.15,storm:2.5,dust:2.85};
const unit=(value,fallback)=>Number.isFinite(value)?MathUtils.clamp(value,0,1):fallback;
export function createWeatherAtmosphere({span,color,nightColor,clearDensity=1.3,weatherColors={}}){
  if(!Number.isFinite(span)||span<=0)throw new RangeError('Invalid atmosphere span');
  const base=new Color(color),night=new Color(nightColor);
  const palette=Object.fromEntries(Object.entries(weatherColors).map(([key,value])=>[key,new Color(value)]));
  const fog=new FogExp2(base,clearDensity/span);
  function apply(state={}){
    const weather=state.weather??'clear',daylight=unit(state.daylight,1),humidity=unit(state.humidity,0),precipitation=unit(state.precipitation,0);
    const density=weatherDensity[weather]??1;
    fog.density=clearDensity/span*density*(1+.22*humidity+.18*precipitation);
    fog.color.copy(palette[weather]??base).lerp(night,(1-daylight)*.82);
    return fog;
  }
  return {fog,apply};
}
