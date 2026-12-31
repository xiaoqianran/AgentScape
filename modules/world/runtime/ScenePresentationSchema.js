import * as z from 'zod/v4';
import { creativeEnvironmentEntries } from '../../rendering/creative/environmentEntries.js';
import { CUMULUS_ID } from '../content/CloudPresets.js';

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
// One trusted local content list drives UI, validation and rendering. New HDRIs
// add a card, not another independent hard-coded enum or remote-fetch permission.
export const PRESENTATION_HDRI_CHOICES=Object.freeze([
  {id:'interior',label:'室内',url:'/assets/lighting/solitude_interior_1k.hdr'},
  {id:'courtyard',label:'庭院',url:'/assets/lighting/courtyard_1k.hdr'},
  {id:'street',label:'街道',url:'/assets/grand-urban-block/urban_street_01_1k.hdr'},
  ...creativeEnvironmentEntries.map(entry=>({id:entry.preset,label:entry.label,url:entry.resource.url}))
].map(Object.freeze));
export const PRESENTATION_HDRI_PRESETS=Object.freeze(Object.fromEntries(PRESENTATION_HDRI_CHOICES.map(item=>[item.id,item.url])));
export const presentationEnvironmentSchema=z.object({
  preset:z.enum([...Object.keys(PRESENTATION_HDRI_PRESETS),'none']),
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
