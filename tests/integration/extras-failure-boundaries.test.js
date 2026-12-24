import { it,expect,vi } from 'vitest';
import * as T from 'three';
import {createScope} from '../../sdk/extras/scope.js';
import {createTrail} from '../../sdk/extras/trail.js';
import {createSpatialIndex,createPointSnapshot} from '../../sdk/extras/spatial.js';
import {createParticleLayer} from '../../sdk/extras/particles.js';

it('aggregates rejected scope cleanup without unhandled rejection',async()=>{
 const scope=createScope(),clean=vi.fn();scope.own(clean);scope.own(async()=>{throw Error('async callback')});
 expect(()=>scope.dispose()).toThrow('SCOPE_CLEANUP_FAILED');expect(clean).toHaveBeenCalledOnce();await new Promise(r=>setImmediate(r));
});
it('rejects corrupt trail coordinates atomically and resumes from the previous finite state',()=>{
 const target=new T.Group(), trail=createTrail({target,capacity:4});
 trail.update(.1);target.position.x=1;trail.update(.1);
 const array=trail.object.geometry.attributes.position.array, before=array.slice(), count=trail.object.geometry.drawRange.count;
 for(const x of [NaN,1e100]){target.position.x=x;expect(()=>trail.update(.1)).toThrow('TRAIL_NONFINITE_SAMPLE');expect(array).toEqual(before);expect(trail.object.geometry.drawRange.count).toBe(count);}
 target.position.x=2;expect(trail.update(.1)).toBe(true);expect(array.every(Number.isFinite)).toBe(true);trail.dispose();
});
it('attempts material cleanup even if a geometry listener throws',()=>{
 const trail=createTrail({target:new T.Group()}),clean=vi.fn();
 trail.object.geometry.addEventListener('dispose',()=>{throw Error('bad listener')});
 trail.object.material.addEventListener('dispose',clean);
 expect(()=>trail.dispose()).toThrow('TRAIL_CLEANUP_FAILED');expect(clean).toHaveBeenCalledOnce();trail.dispose();
});
it('continues particle layer cleanup after one system throws and preserves borrowed material',()=>{
 const scene=new T.Scene(), layer=createParticleLayer(), material=new T.MeshBasicMaterial(), release=vi.fn();
 material.addEventListener('dispose',release);
 const a=layer.add({material}),b=layer.add({material});
 scene.add(layer.object,a.emitter,b.emitter);layer.update(.1);
 a.addEventListener('destroy',()=>{throw Error('bad destroy listener')});
 expect(()=>layer.dispose()).toThrow('PARTICLE_LAYER_CLEANUP_FAILED');
 expect(scene.children).toHaveLength(0);expect(layer.object.batches).toHaveLength(0);expect(release).not.toHaveBeenCalled();layer.dispose();material.dispose();
});
it('uses one BVH per shared geometry, refits/rebuilds all its meshes and rebinds geometry replacements',()=>{
 const g=new T.BoxGeometry(),a=new T.Mesh(g),b=new T.Mesh(g);a.position.z=-3;b.position.z=-6;
 const q=createSpatialIndex([a,b]),ray=new T.Raycaster(new T.Vector3(10,0,0),new T.Vector3(0,0,-1));
 g.translate(10,0,0);q.refit(a);
 expect(new Set(q.intersect(ray).map(h=>h.object))).toEqual(new Set([a,b]));
 g.translate(10,0,0);q.rebuild(a);ray.ray.origin.x=20;
 expect(new Set(q.intersect(ray).map(h=>h.object))).toEqual(new Set([a,b]));
 a.geometry=new T.BoxGeometry();q.rebuild(a);
 expect(new Set(q.intersect(ray).map(h=>h.object))).toEqual(new Set([b]));
 q.dispose();expect(()=>q.refit(b)).toThrow('INDEX_CLOSED');g.dispose();a.geometry.dispose();
});
it('rejects asynchronous filters without an unhandled rejection or truthy promise match',async()=>{
 const mesh=new T.Mesh(new T.BoxGeometry());mesh.position.z=-3;
 const rays=createSpatialIndex([mesh]), points=createPointSnapshot([mesh]), ray=new T.Raycaster(new T.Vector3(),new T.Vector3(0,0,-1));
 expect(()=>rays.intersect(ray,{filter:async()=>false})).toThrow('INDEX_FILTER_MUST_BE_SYNCHRONOUS');
 expect(()=>points.nearest([0,0,0],{filter:async()=>{throw Error('bad')}})).toThrow('POINT_FILTER_MUST_BE_SYNCHRONOUS');
 await new Promise(r=>setImmediate(r));
 expect(rays.intersect(ray).length).toBeGreaterThan(0);expect(points.nearest([0,0,0])).toBe(mesh);rays.dispose();points.dispose();
});
it('does not repopulate a disposed point snapshot or publish a nested refresh',()=>{
 const a=new T.Group(),b=new T.Group(),q=createPointSnapshot([a]);
 a.getWorldPosition=()=>q.refresh([b]);expect(()=>q.refresh()).toThrow('POINT_REFRESH_ACTIVE');expect(q.nearest([0,0,0])).toBe(a);
 a.getWorldPosition=v=>{q.dispose();return v.set(1,2,3);};expect(()=>q.refresh()).toThrow('POINT_SNAPSHOT_CLOSED');expect(q.size).toBe(0);
});
