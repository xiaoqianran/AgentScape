import * as THREE from 'three';
import {createCumulusLayer} from '../content/CloudPresets.js';
import {createWeatherClouds} from '../content/WeatherAtmosphere.js';
import {parseScenePresentation} from './ScenePresentationSchema.js';
export * from './ScenePresentationSchema.js';

function aim(object,target){
  object.lookAt(new THREE.Vector3(...target));
  if(object.target){object.target.position.set(0,0,-1);object.add(object.target);}
}

/** Same construction for a live world and its detached visual export. */
export function buildPresentationGroup(input){
  const state=parseScenePresentation(input);
  const root=new THREE.Group();
  root.name='AgentScapePresentation';
  if(state.camera){
    const c=state.camera;
    const camera=new THREE.PerspectiveCamera(c.fov,c.aspect,c.near,c.far);
    camera.name=c.name;camera.position.fromArray(c.position);aim(camera,c.target);root.add(camera);
  }
  for(const l of state.lights){
    const light=l.type==='directional'?new THREE.DirectionalLight(l.color,l.intensity):
      l.type==='point'?new THREE.PointLight(l.color,l.intensity,l.distance,2):
      new THREE.SpotLight(l.color,l.intensity,l.distance,l.angle,l.penumbra,2);
    light.name=l.name??l.type;light.position.fromArray(l.position);
    light.castShadow=l.castShadow===true;
    if(light.castShadow){
      const shadow=light.shadow,settings=l.shadow||{};
      const size=settings.mapSize??1024;
      shadow.mapSize.set(size,size);
      if(settings.bias!==undefined)shadow.bias=settings.bias;
      if(settings.normalBias!==undefined)shadow.normalBias=settings.normalBias;
      if(settings.radius!==undefined)shadow.radius=settings.radius;
      if(l.type==='directional'&&settings.extent!==undefined){
        const extent=settings.extent,camera=shadow.camera;
        camera.left=-extent;camera.right=extent;camera.top=extent;camera.bottom=-extent;
        camera.updateProjectionMatrix();
      }
      shadow.needsUpdate=true;
    }
    if(l.target)aim(light,l.target);
    root.add(light);
  }
  return {state,root};
}

/** World-owned rig, independent of navigation cameras and environment-owned lighting.
 * Data is authoritative; Three objects are a replaceable projection of that data. */
export class ScenePresentation {
  #state=null;
  cloudWeather=null;
  #root=null;
  constructor(scene,onChange=()=>{}){this.scene=scene;this.onChange=onChange;}
  get camera(){return this.#root?.children.find(node=>node.isCamera)??null;}
  snapshot(){return this.#state?structuredClone(this.#state):null;}
  replace(input={}){
    const {state,root}=buildPresentationGroup(input);
    this.releaseRoot();
    this.#root=root.children.length?root:null;
    if(state.cloudPreset!==this.#state?.cloudPreset)
      this.cloudWeather=state.cloudPreset?createWeatherClouds(createCumulusLayer()):null;
    this.#state=this.#root||state.environment||state.cloudPreset?state:null;
    if(this.#root)this.scene.add(this.#root);
    this.onChange(this.snapshot(),this.camera);
    return this.snapshot();
  }
  releaseRoot(){
    this.#root?.traverse(node=>{if(node.isLight)node.shadow?.dispose?.();});
    this.#root?.removeFromParent();
  }
  dispose(){
    this.releaseRoot();this.#root=null;this.#state=null;this.cloudWeather=null;
  }
}
