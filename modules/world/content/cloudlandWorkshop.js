import {createWoodlandWorkshop} from './woodlandWorkshop.js';
import {createWeatherAtmosphere} from './WeatherAtmosphere.js';
import {createCumulusLayer} from './CloudPresets.js';

export function createCloudlandWorkshop(options={}){
  const env=createWoodlandWorkshop(options);
  const atmosphere=createWeatherAtmosphere({span:65,color:0xb7d9ef,nightColor:0x25304a,clearDensity:.8,
    cloudLayer:createCumulusLayer()});
  const sun=env.root.children.find(node=>node.isDirectionalLight);
  const hemi=env.root.children.find(node=>node.isHemisphereLight);
  env.id='cloudland-workshop';env.root.userData.environment=env.id;
  env.storageKey='agentscape.cloudland.text.v1';
  env.camera={position:[12,5,17],target:[0,5,-2]};
  env.views=[{label:'云景',position:[10,2.5,10],target:[0,11,-20]},...env.views];
  env.rendering={...env.rendering,background:0x78b7ed,fog:atmosphere.fog,volumetricClouds:atmosphere.clouds};
  env.applyTimelineEnvironment=(state={},tick=0)=>{
    atmosphere.apply({...state,sunAzimuth:state.sunAzimuth??326,sunElevation:state.sunElevation??50},tick);
    if(sun){sun.position.fromArray(atmosphere.clouds.sunDirection).multiplyScalar(17);sun.intensity=3*(state.daylight??1);}
    if(hemi)hemi.intensity=.5+2*(state.daylight??1);
  };
  env.step=(_dt,{tick}={})=>atmosphere.advance(tick);
  env.applyTimelineEnvironment();
  return env;
}
