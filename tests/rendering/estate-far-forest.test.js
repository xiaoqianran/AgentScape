import * as THREE from 'three';
import {expect,test,vi} from 'vitest';
import {createForestParents} from '../../examples/music-estate/far-forest.js';

test('covers missing near children once, changes only the affected parent and releases the proxy',()=>{
  const parent=new THREE.Group();
  const chunks=Array.from({length:64},(_,index)=>({id:'cell-'+index,index}));
  const proxies=createForestParents({parent,chunks,trees:2,treeMatrices:(c,write)=>{
    write(new THREE.Matrix4().makeTranslation(c.index*2,0,0),0);
    write(new THREE.Matrix4().makeTranslation(c.index*2+1,0,0),1);
  }});
  const tile=parent.children[0];
  const read=()=>tile.children.flatMap(mesh=>{
    const matrix=new THREE.Matrix4();
    return Array.from({length:mesh.count},(_,i)=>{
      mesh.getMatrixAt(i,matrix);return matrix.elements[12];
    });
  }).sort((a,b)=>a-b);
  expect(proxies.update(new Set())).toEqual({activeFarCells:64,visibleParents:16,changedParents:16});
  expect(read()).toEqual(Array.from({length:128},(_,i)=>i));
  expect(proxies.update(new Set(['cell-0','cell-1','cell-8','cell-9'])))
    .toEqual({activeFarCells:60,visibleParents:15,changedParents:1});
  expect(read()).toEqual(Array.from({length:128},(_,i)=>i).filter(i=>i>=4&&(i<16||i>=20)));
  expect(proxies.update(new Set(['cell-0','cell-1','cell-8','cell-9'])).changedParents).toBe(0);
  expect(proxies.update(new Set(['cell-0','cell-1','cell-8'])).changedParents).toBe(1);
  expect(read()).toContain(18);
  const geometryDispose=vi.spyOn(tile.children[0].geometry,'dispose');
  const meshDispose=vi.spyOn(tile.children[0],'dispose');
  proxies.dispose();proxies.dispose();
  expect(parent.children).toHaveLength(0);
  expect(proxies.read().activeFarCells).toBe(0);
  expect(geometryDispose).toHaveBeenCalledTimes(1);
  expect(meshDispose).toHaveBeenCalledTimes(1);
});
