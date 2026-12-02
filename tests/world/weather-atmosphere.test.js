import {describe,it,expect} from 'vitest';
import {createWeatherAtmosphere} from '../../modules/world/content/WeatherAtmosphere.js';
import {createAlienFrontier} from '../../modules/world/content/alienFrontier.js';
import {createMistwoodSanctuary} from '../../modules/world/content/mistwoodSanctuary.js';

describe('weather-driven world atmosphere',()=>{
 it('uses a stable fog instance, finite physical-distance density and deterministic timeline seeking',()=>{
   const a=createWeatherAtmosphere({span:100,color:0xcccccc,nightColor:0x112233,weatherColors:{storm:0x667788}});
   const fog=a.fog,initial=fog.color.getHex(),density=fog.density;
   expect(fog.isFogExp2).toBe(true);
   expect(a.apply({weather:'storm',daylight:.3,humidity:1,precipitation:1})).toBe(fog);
   expect(fog.density).toBeGreaterThan(density*2);
   expect(fog.color.getHex()).not.toBe(initial);
   const state={weather:'fog',daylight:.5,humidity:.8};
   a.apply(state);const sample=[fog.density,fog.color.getHex()];
   a.apply({weather:'clear',daylight:1});expect([fog.density,fog.color.getHex()]).toEqual([density,initial]);
   a.apply(state);expect([fog.density,fog.color.getHex()]).toEqual(sample);
 });
 it.each([['alien',()=>createAlienFrontier({chunks:4,scatter:0})],['forest',()=>createMistwoodSanctuary({chunks:4,undergrowth:0})]])('updates the %s renderer-owned fog without altering collider data',(_name,create)=>{
   const env=create();
   try{
     const fog=env.rendering.fog,colliders=env.colliders,original=fog.density;
     expect(fog.isFogExp2).toBe(true);
     env.applyTimelineEnvironment({weather:'fog',daylight:.6,humidity:.8},60);
     expect(env.rendering.fog).toBe(fog);expect(fog.density).toBeGreaterThan(original*3);
     expect(env.colliders).toBe(colliders);
     env.applyTimelineEnvironment({weather:'clear',daylight:1},0);
     expect(fog.density).toBe(original);
   }finally{env.dispose();}
 });
});

it('drives one cloud settings object from deterministic weather and timeline samples',()=>{
  const a=createWeatherAtmosphere({span:100,color:0xffffff,nightColor:0,cloudLayer:{baseHeight:8,topHeight:24}});
  const clouds=a.clouds,initial=structuredClone(clouds);
  a.apply({weather:'storm',daylight:.2,wind:[2,0,1],humidity:1,precipitation:1},120);
  expect(a.clouds).toBe(clouds);expect(clouds.coverage).toBeGreaterThan(initial.coverage);
  expect(clouds.density).toBeGreaterThan(initial.density);expect(clouds.offset).toEqual([-1,-0,-.5]);
  a.advance(240);expect(clouds.offset).toEqual([-2,-0,-1]);
  a.advance(120);expect(clouds.offset).toEqual([-1,-0,-.5]);
  a.apply({weather:'clear',daylight:1},0);expect(clouds).toEqual(initial);
});
