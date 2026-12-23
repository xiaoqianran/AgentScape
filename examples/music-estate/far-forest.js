import * as THREE from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';

function colored(geometry,color){
  const rgb=new THREE.Color(color);
  const values=new Float32Array(geometry.attributes.position.count*3);
  for(let i=0;i<values.length;i+=3){values[i]=rgb.r;values[i+1]=rgb.g;values[i+2]=rgb.b;}
  geometry.setAttribute('color',new THREE.BufferAttribute(values,3));
  return geometry;
}

// One draw group for each 2×2 cell parent. Compact only when its child
// residency mask changes; all transforms come from the original trees.
export function createForestParents({parent,chunks,trees,treeMatrices}){
  const parts=[
    colored(new THREE.CylinderGeometry(.085,.13,1.6,3),0x4f3d35),
    colored(new THREE.ConeGeometry(.95,3,4).translate(0,1.67,0),0x274536)
  ];
  const geometry=mergeGeometries(parts);
  for(const part of parts)part.dispose();
  const material=new THREE.MeshStandardMaterial({vertexColors:true});
  const tileGroup=new THREE.Group();tileGroup.name='Estate far canopy';
  parent.add(tileGroup);
  const groups=new Map();
  for(const cell of chunks){
    const key=Math.floor((cell.index%8)/2)+':'+Math.floor(cell.index/16);
    if(!groups.has(key))groups.set(key,[]);
    const matrices=[];
    treeMatrices(cell,matrix=>matrices.push(matrix.clone()));
    groups.get(key).push({id:cell.id,matrices});
  }
  const parents=[...groups].map(([key,children])=>{
    const mesh=new THREE.InstancedMesh(geometry,material,children.length*trees);
    mesh.name='far-'+key;mesh.count=0;mesh.visible=false;tileGroup.add(mesh);
    return {children,mesh,mask:-1};
  });
  let activeFarCells=0,visibleParents=0,changedParents=0,closed=false;
  const read=()=>({activeFarCells,visibleParents,changedParents});
  return {
    update(near){
      activeFarCells=visibleParents=changedParents=0;
      for(const node of parents){
        const {children,mesh}=node;
        let mask=0;
        for(let i=0;i<children.length;i++)if(!near.has(children[i].id))mask|=1<<i;
        if(mask!==node.mask){
          let count=0;
          for(let i=0;i<children.length;i++)if(mask&(1<<i)){
            for(const matrix of children[i].matrices)mesh.setMatrixAt(count++,matrix);
          }
          mesh.count=count;mesh.visible=count>0;mesh.instanceMatrix.needsUpdate=true;
          if(count>0)mesh.computeBoundingSphere();
          node.mask=mask;changedParents++;
        }
        activeFarCells+=mesh.count/trees;
        visibleParents+=Number(mesh.visible);
      }
      if(activeFarCells+near.size!==chunks.length)throw Error('ESTATE_FOREST_COVERAGE_INVALID');
      return read();
    },
    read,
    dispose(){
      if(closed)return;
      closed=true;activeFarCells=visibleParents=changedParents=0;
      for(const node of parents)node.mesh.dispose();
      tileGroup.removeFromParent();tileGroup.clear();geometry.dispose();material.dispose();
    }
  };
}
