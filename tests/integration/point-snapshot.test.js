import { it, expect } from 'vitest';
import { Group, Scene, Vector3, InstancedMesh, BoxGeometry, MeshBasicMaterial, Matrix4 } from 'three';
import { createPointSnapshot } from '../../sdk/extras/spatial.js';

const mesh = (x,y=0,z=0) => {const g=new Group();g.position.set(x,y,z);return g;};
it('preserves identity, insertion order, nearest ties and caller exclusion', () => {
  const a=mesh(-1), b=mesh(1), c=mesh(3), snapshot=createPointSnapshot([a,b,a,c]);
  expect(snapshot.size).toBe(3);
  expect(snapshot.within([0,0,0],1)).toEqual([a,b]);
  expect(snapshot.nearest([0,0,0])).toBe(b); // last input wins a tie, like native scan
  expect(snapshot.nearest([0,0,0],{exclude:b})).toBe(a);
  expect(snapshot.nearest(a)).toBe(b);
  expect(snapshot.nearest([0,0,0],{filter:()=>false})).toBeNull();
  snapshot.dispose();
});

it('captures explicit member positions, not implicit scene scans; refresh reflects reparent/membership', () => {
  const scene=new Scene(), parent=mesh(4), item=mesh(1), outside=mesh(30);
  scene.add(parent,outside);parent.add(item);
  const q=createPointSnapshot([item]);
  expect(q.within([5,0,0],0)).toEqual([item]);
  parent.position.x=9;scene.remove(parent);
  expect(q.within([5,0,0],0)).toEqual([item]);
  expect(q.within([10,0,0],0)).toEqual([]);
  q.refresh();expect(q.within([10,0,0],0)).toEqual([item]); // detached kept explicitly
  q.refresh([outside]);expect(q.nearest([10,0,0])).toBe(outside);
  expect(()=>q.nearest(item)).toThrow('POINT_ORIGIN_UNAVAILABLE');
  q.dispose();expect(q.size).toBe(0);expect(()=>q.refresh()).toThrow('POINT_SNAPSHOT_CLOSED');
});

it('skips nonfinite positions, rejects invalid query parameters and keeps prior snapshot on failed refresh', () => {
  const a=mesh(1), bad=mesh(NaN), c=mesh(200), q=createPointSnapshot([a,bad,c]);
  expect(q.skipped).toBe(1);expect(q.size).toBe(2);
  expect(q.nearest([0,0,0])).toBe(a);expect(q.within([0,0,0],3)).toEqual([a]);
  expect(()=>q.nearest([NaN,0,0])).toThrow('POINT_ORIGIN_UNAVAILABLE');
  expect(()=>q.within([0,0,0],-1)).toThrow('POINT_RADIUS_INVALID');
  expect(()=>q.refresh([{}])).toThrow('POINT_OBJECT_REQUIRED');
  expect(q.nearest([0,0,0])).toBe(a);
  bad.position.set(0,0,0);q.refresh();expect(q.skipped).toBe(0);
  expect(q.nearest([0,0,0])).toBe(bad);q.dispose();
});

it('does not pretend InstancedMesh instances have independent object identities', () => {
  const batch=new InstancedMesh(new BoxGeometry(),new MeshBasicMaterial(),2);
  batch.setMatrixAt(0,new Matrix4().makeTranslation(80,0,0));batch.setMatrixAt(1,new Matrix4().makeTranslation(90,0,0));
  const s=createPointSnapshot([batch]);
  expect(s.within([80,0,0],1)).toEqual([]);
  expect(s.within([0,0,0],1)).toEqual([batch]);
  s.dispose();batch.geometry.dispose();batch.material.dispose();
});

it('matches a linear center scan across seeded 3D positions and filtered requests', () => {
  const objs=Array.from({length:1000},(_,i)=>mesh(i%11,(i*13)%29,(i*31)%47));
  const q=createPointSnapshot(objs), temp=new Vector3(), filter=o=>o.position.z%2===0;
  for(let i=0;i<100;i++){
    const point=[i%21,(i*23)%31,i%43],radius=i%7;
    const candidates=objs.filter(filter);
    const distances=candidates.map(o=>[o,Math.hypot(...o.getWorldPosition(temp).toArray().map((v,j)=>v-point[j]))]);
    const expected=distances.filter(([,d])=>d<=radius).map(([o])=>o);
    const closest=distances.reduce((best,item)=>!best||item[1]<=best[1]?item:best,null)?.[0]??null;
    expect(q.within(point,radius,{filter})).toEqual(expected);
    expect(q.nearest(point,{filter})).toBe(closest);
  }
  q.dispose();
});

it('uses one captured generation even if a filter refreshes the next snapshot', () => {
  const a=mesh(1),b=mesh(2),next=mesh(100),q=createPointSnapshot([a,b]);
  let refreshed=false;
  expect(q.within([0,0,0],5,{filter:()=>{
    if(!refreshed){refreshed=true;q.refresh([next]);}
    return true;
  }})).toEqual([a,b]);
  expect(q.nearest([0,0,0])).toBe(next);
  q.dispose();
});
