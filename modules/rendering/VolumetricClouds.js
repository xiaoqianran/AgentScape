import {Color,Vector3,Data3DTexture,RedFormat,LinearFilter,RepeatWrapping} from 'three';
import {buildCumulus,grid} from './cloud-lab/cumulus.js';
import {Fn,If,Loop,Break,float,vec3,vec4,uniform,reference,uv,getViewPosition,projectionDepth,mx_noise_float,smoothstep,texture3D} from 'three/tsl';

export const CLOUD_STEPS=20;
export const CUMULUS_STEPS=64;
const bounded=(value,fallback,min,max)=>Number.isFinite(value)?Math.min(max,Math.max(min,value)):fallback;
const vector=(value,fallback)=>Array.isArray(value)&&value.length===3&&value.every(Number.isFinite)?value:fallback;
export function normalizeVolumetricClouds(input={}){
  const baseHeight=bounded(input.baseHeight,10,-100,1000);
  const topHeight=bounded(input.topHeight,baseHeight+12,baseHeight+.5,baseHeight+200);
  const direction=new Vector3(...vector(input.sunDirection,[-.5,.8,-.3]));
  if(direction.lengthSq()<1e-8)direction.set(0,1,0);
  return {baseHeight,topHeight,form:input.form==='cumulus'?'cumulus':'slab',seed:Math.trunc(bounded(input.seed,18,0,0xffffffff)),density:bounded(input.density,.055,0,1),
    coverage:bounded(input.coverage,.55,0,1),noiseScale:bounded(input.noiseScale,.09,.005,2),
    maxDistance:bounded(input.maxDistance,150,1,500),
    tint:bounded(input.tint,0xb6c5df,0,0xffffff),
    illumination:bounded(input.illumination,1,0,3),
    sunDirection:direction.normalize().toArray(),
    offset:vector(input.offset,[0,0,0]).map(v=>bounded(v,0,-100000,100000))};
}

/** Depth-clipped, world-space heterogeneous cloud slab. Beer-Lambert
 * extinction and approximate directional single scattering are integrated
 * along the visible ray. No shadow-map lighting or cloud cast shadows.
 * Inline in the existing HDR composite: no extra render target/canvas.
 */
export function createVolumetricClouds({depthNode,camera,settings}){
  const u={base:uniform(0),top:uniform(1),density:uniform(0),coverage:uniform(0),scale:uniform(.09),
    maxDistance:uniform(150),tint:uniform(new Color()),illumination:uniform(1),
    sun:uniform(new Vector3()),offset:uniform(new Vector3())};
  const shaped=settings.form==='cumulus';
  const formTexture=shaped?new Data3DTexture(buildCumulus(normalizeVolumetricClouds(settings).seed),...grid):null;
  if(formTexture){
    formTexture.format=RedFormat;
    formTexture.minFilter=formTexture.magFilter=LinearFilter;
    formTexture.wrapS=formTexture.wrapR=RepeatWrapping;
    formTexture.needsUpdate=true;
  }
  const steps=shaped?CUMULUS_STEPS:CLOUD_STEPS;
  let currentSeed=normalizeVolumetricClouds(settings).seed;
  function update(input){
    const v=normalizeVolumetricClouds(input);
    const changed=Boolean(formTexture&&v.seed!==currentSeed);
    if(changed){
      currentSeed=v.seed;
      formTexture.image.data=buildCumulus(currentSeed);
      formTexture.needsUpdate=true;
    }
    u.base.value=v.baseHeight;u.top.value=v.topHeight;u.density.value=v.density;
    u.coverage.value=v.coverage;u.scale.value=v.noiseScale;u.maxDistance.value=v.maxDistance;
    u.tint.value.setHex(v.tint);u.illumination.value=v.illumination;
    u.sun.value.fromArray(v.sunDirection);u.offset.value.fromArray(v.offset);
    return changed;
  }
  update(settings);
  const inverse=uniform(camera.projectionMatrixInverse),world=uniform(camera.matrixWorld);
  const near=reference('near','float',camera),far=reference('far','float',camera);
  // The original field is a signed, smoothed ellipsoid union (midpoint .5).
  // Tile horizontally in world space; preserve empty margins and sample only
  // inside the depth-clipped vertical slab. No second renderer or sky pass.
  const densityAt=Fn(([p,h])=>{
    const q=p.add(u.offset).mul(u.scale).toVar();
    const noise=mx_noise_float(q.mul(3.5)).mul(.085).add(mx_noise_float(q.mul(8.4)).mul(.035));
    const tile=u.top.sub(u.base).mul(11.6/7.5);
    const cx=p.x.add(u.offset.x).div(tile).add(.5),cz=p.z.add(u.offset.z).div(tile).add(.5);
    const cell=cx.floor().mul(17).add(cz.floor().mul(29));
    // Alternate mirrored forms and small in-cell displacement. The scaffold
    // has an empty margin so neighboring tiles do not need seam blending.
    const x=cx.fract().sub(.5).mul(cell.mod(2).lessThan(1).select(-1,1)).add(.5).add(cell.mul(.87).sin().mul(.035));
    const z=cz.fract().sub(.5).mul(cell.mod(3).lessThan(1).select(-1,1)).add(.5).add(cell.mul(.61).sin().mul(.035));
    const uvw=vec3(x,h,z);
    const field=texture3D(formTexture,uvw).r;
    return smoothstep(float(.5).add(float(.55).sub(u.coverage).mul(.10)),.62,field.add(noise));
  });
  const integrate=Fn(()=>{
    const result=vec4(0).toVar();
    const depth=projectionDepth(depthNode.sample(uv()).r,near,far);
    const view=getViewPosition(uv(),depth,inverse).toVar();
    const ray=world.mul(vec4(view,0)).xyz.toVar(),origin=world.mul(vec4(0,0,0,1)).xyz.toVar();
    const length=ray.length().max(.0001).toVar(),dir=ray.div(length).toVar();
    const dy=dir.y.abs().max(.0001).mul(dir.y.lessThan(0).select(-1,1));
    const a=u.base.sub(origin.y).div(dy),b=u.top.sub(origin.y).div(dy);
    const entry=a.min(b).max(0).toVar(),exit=a.max(b).min(length).min(u.maxDistance).toVar();
    // A nearly horizontal ray within the layer still has a finite segment.
    If(dir.y.abs().lessThan(.0001),()=>{
      entry.assign(0);
      exit.assign(origin.y.greaterThan(u.base).and(origin.y.lessThan(u.top)).select(length.min(u.maxDistance),0));
    });
    If(exit.greaterThan(entry).and(u.density.greaterThan(0)),()=>{
      const step=exit.sub(entry).div(steps).toVar();
      const transmission=float(1).toVar(),scatter=vec3(0).toVar();
      const light=u.tint.mul(u.illumination).mul(dir.dot(u.sun).max(0).pow(6).mul(.75).add(.48)).toVar();
      // A fixed per-pixel offset decorrelates marching planes without a
      // temporal history or another frame loop. Slab remains unchanged.
      const jitter=shaped?uv().x.mul(12.9898).add(uv().y.mul(78.233)).sin().mul(43758.5453).fract():float(.5);
      Loop(steps,({i})=>{
        const p=origin.add(dir.mul(entry.add(step.mul(float(i).add(jitter))))).toVar();
        const h=p.y.sub(u.base).div(u.top.sub(u.base)).toVar();
        const profile=smoothstep(0,.18,h).mul(smoothstep(0,.22,float(1).sub(h)));
        const q=p.add(u.offset).mul(u.scale).toVar();
        const noise=mx_noise_float(q).mul(.42).add(mx_noise_float(q.mul(2.13)).mul(.12)).add(.5);
        const cutoff=float(1).sub(u.coverage);
        const extinction=shaped?densityAt(p,h).mul(u.density):smoothstep(cutoff,cutoff.add(.24),noise).mul(profile).mul(u.density);
        const absorb=extinction.mul(step).negate().exp().toVar();
        // A short directional optical-depth approximation supplies cloud
        // relief, while the existing HDR single-scattering path owns color.
        const sampleP=p.add(u.sun.mul(u.top.sub(u.base).mul(.13)));
        const sampleH=sampleP.y.sub(u.base).div(u.top.sub(u.base));
        const relief=shaped?densityAt(sampleP,sampleH.clamp(0,1)).oneMinus().mul(.9).add(.42):float(1);
        scatter.addAssign(light.mul(relief).mul(transmission).mul(absorb.oneMinus()));
        transmission.mulAssign(absorb);
        If(transmission.lessThan(.015),()=>Break());
      });
      result.assign(vec4(scatter,transmission.oneMinus()));
    });
    return result;
  });
  const composite=base=>Fn(()=>{
    const volume=integrate().toVar();
    return vec4(base.rgb.mul(volume.a.oneMinus()).add(volume.rgb),base.a);
  })();
  return {update,composite,steps,form:shaped?'cumulus':'slab',dispose(){formTexture?.dispose();}};
}
