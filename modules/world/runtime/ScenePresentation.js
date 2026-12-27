import * as THREE from 'three';
import * as z from 'zod/v4';
import {CUMULUS_ID,createCumulusLayer} from '../content/CloudPresets.js';
import {createWeatherClouds} from '../content/WeatherAtmosphere.js';

const vector=z.tuple([z.number().finite().min(-100000).max(100000),z.number().finite().min(-100000).max(100000),z.number().finite().min(-100000).max(100000)]);
const name=z.string().trim().min(1).max(100);
const color=z.string().regex(/^#[a-fA-F0-9]{6}$/);
const shadowSettings=z.object({
  mapSize:z.union([z.literal(512),z.literal(1024),z.literal(2048),z.literal(4096)]).optional(),
  bias:z.number().finite().min(-.01).max(.01).optional(),
  normalBias:z.number().finite().min(0).max(.5).optional(),
  radius:z.number().finite().min(0).max(8).optional()
}).strict();
const lightBase={name:name.optional(),color:color.default('#ffffff'),intensity:z.number().finite().min(0).max(100000),position:vector,castShadow:z.boolean().optional(),shadow:shadowSettings.optional()};
const directionalShadow=shadowSettings.extend({extent:z.number().finite().min(.5).max(500).optional()});
export const MAX_PRESENTATION_SHADOW_TEXELS=32*1024*1024;
const directed={target:vector};
const lightSchema=z.discriminatedUnion('type',[
  z.object({...lightBase,...directed,type:z.literal('directional'),shadow:directionalShadow.optional()}).strict(),
  z.object({...lightBase,type:z.literal('point'),distance:z.number().finite().min(0).default(0)}).strict(),
  z.object({...lightBase,...directed,type:z.literal('spot'),distance:z.number().finite().min(0).default(0),
    angle:z.number().positive().max(Math.PI/2).default(Math.PI/4),penumbra:z.number().min(0).max(1).default(0)}).strict()
]);
export const presentationCameraSchema=z.object({
  name:name.default('Camera'),position:vector,target:vector,fov:z.number().min(10).max(110).default(45),
  aspect:z.number().positive().max(10).default(16/9),near:z.number().positive().default(.1),far:z.number().positive().default(1000)
}).strict();
export const presentationLightsSchema=z.array(lightSchema).max(16).superRefine((lights,ctx)=>{
  let texels=0,custom=false;
  for(const [index,light] of lights.entries()){
    if(light.type==='point'&&(light.shadow?.mapSize??1024)>1024)ctx.addIssue({code:'custom',path:[index,'shadow','mapSize'],message:'Point shadow faces are limited to 1024'});
    if(!light.castShadow)continue;
    custom||=Boolean(light.shadow);
    const size=light.shadow?.mapSize??1024;
    texels+=size*size*(light.type==='point'?8:1);
  }
  // Legacy rigs without custom shadow settings remain readable. New custom
  // allocations account for every active authored light and point atlas.
  if(custom&&texels>MAX_PRESENTATION_SHADOW_TEXELS)ctx.addIssue({code:'custom',message:'Authored shadow texture budget exceeded'});
});
export const PRESENTATION_HDRI_PRESETS=Object.freeze({
  interior:'/assets/lighting/solitude_interior_1k.hdr',
  courtyard:'/assets/lighting/courtyard_1k.hdr',
  street:'/assets/grand-urban-block/urban_street_01_1k.hdr'
});
export const presentationEnvironmentSchema=z.object({
  preset:z.enum(['interior','courtyard','street','none']),
  intensity:z.number().finite().min(0).max(5).default(1),
  background:z.boolean().default(false)
}).strict();
export const scenePresentationSchema=z.object({
  cloudPreset:z.literal(CUMULUS_ID).optional(),
  camera:presentationCameraSchema.nullable().default(null),
  lights:presentationLightsSchema.default([]),
  environment:presentationEnvironmentSchema.nullable().optional()
}).strict();

const fail=code=>Object.assign(new Error(code),{code});
const coincident=(a,b)=>Math.hypot(...a.map((v,i)=>v-b[i]))<1e-6;
export function parseScenePresentation(input={}){
  const state=scenePresentationSchema.parse(input);
  if(state.camera){
    if(state.camera.far<=state.camera.near)throw fail('SCENE_EXPORT_CAMERA_INVALID');
    if(coincident(state.camera.position,state.camera.target))throw fail('SCENE_EXPORT_DIRECTION_INVALID');
  }
  for(const light of state.lights)
    if(light.target&&coincident(light.position,light.target))throw fail('SCENE_EXPORT_DIRECTION_INVALID');
  return state;
}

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
