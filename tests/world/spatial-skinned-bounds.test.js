import { expect, it, vi } from 'vitest';
import { readFile } from 'node:fs/promises';
import { Bone, Box3, BoxGeometry, Float32BufferAttribute, Group, Mesh, MeshBasicMaterial,
  PerspectiveCamera, Scene, Skeleton, SkinnedMesh, Uint16BufferAttribute, Vector3 } from 'three';
import { clone as cloneSkeleton } from 'three/addons/utils/SkeletonUtils.js';
import { createHeadlessGLTFLoader } from '../../apps/mcp-server/HeadlessGLTFLoader.js';
import { createAssetModule } from '../../modules/asset/AssetModule.js';
import { assetManifests } from '../../modules/asset/registry/manifests/index.js';
import { attachNativeScene } from '../../application/native-scene/NativeSceneHost.js';
import { spatialSnapshotEntry } from '../../modules/world/runtime/spatial/SpatialSnapshot.js';
import { disposeObject3D } from '../../modules/rendering/disposeObject3D.js';

const bytes = () => readFile(new URL('../../public/assets/agent-robot.glb', import.meta.url));
const equalVector = (a,b) => expect(a.distanceTo(b)).toBeLessThan(1e-5);
const sampleVertices = (root, box) => {
  // Independent vertex witness: update the actual pose exactly as the renderer
  // does; do not rely on potentially stale mesh.boundingBox values.
  const sample = new Box3(), point = new Vector3(), expanded = box.clone().expandByScalar(1e-5);
  root.traverse(node => {
    if (!node.isMesh || !node.geometry?.attributes.position) return;
    for (let i=0;i<node.geometry.attributes.position.count;i++) {
      node.getVertexPosition(i,point).applyMatrix4(node.matrixWorld);
      expect(expanded.containsPoint(point)).toBe(true);
      sample.expandByPoint(point);
    }
  });
  return sample;
};

it('keeps translated managed GLB skins the same size before the first render', async () => {
  const loader=createHeadlessGLTFLoader(), assets=createAssetModule({ manifests:structuredClone(assetManifests),
    gltfLoader:loader,volatile:true,manifestStore:null,libraryStore:null });
  const host=new Scene(),session=await attachNativeScene({scene:host,camera:new PerspectiveCamera(),assetModule:assets,
    renderer:{render(){throw new Error('HOST_RENDER_CALLED');},extensions:{has:()=>false}},autoStart:false});
  try {
    const visual=await assets.importGLB({bytes:new Uint8Array(await bytes()),level:'visual'});
    const result=await session.scene.apply({operations:[0,100].map(x=>({type:'add',model:{
      id:'robot-'+x,asset:visual.asset,position:[x,0,0],level:'visual'
    }}))});
    expect(result.status).toBe('succeeded');
    const a=session.world.store.get('robot-0').object,b=session.world.store.get('robot-100').object;
    // Graph already contains a spatial snapshot from the edit; no manual
    // matrix/bone update by the caller has happened.
    const graph=session.world.sceneGraph.index;
    const boxA=graph.spatialSnapshot.get('robot-0').box,boxB=graph.spatialSnapshot.get('robot-100').box;
    equalVector(boxA.getSize(new Vector3()),boxB.getSize(new Vector3()));
    equalVector(boxB.min.clone().sub(boxA.min),new Vector3(100,0,0));
    expect(boxA.getSize(new Vector3()).length()).toBeLessThan(4);
    expect(graph.cells.get('robot-100').size).toBeLessThan(12);
    host.updateMatrixWorld(true);
    sampleVertices(a,boxA); sampleVertices(b,boxB);
  } finally { session.close(); }
},30_000);

it('refreshes actual GLB bone pose without corrupting another instance or shared geometry', async () => {
  const root=await createHeadlessGLTFLoader().loadBytes(new Uint8Array(await bytes()));
  const host=new Scene(), parent=new Group(),a=cloneSkeleton(root),b=cloneSkeleton(root);
  parent.position.set(20,2,3);parent.rotation.y=.37;parent.scale.setScalar(1.25);
  host.add(parent);parent.add(a,b);b.position.x=100;
  try {
    const first=spatialSnapshotEntry('a',a),second=spatialSnapshotEntry('b',b);
    equalVector(first.size,second.size);
    equalVector(second.box.min.clone().sub(first.box.min),
      parent.localToWorld(new Vector3(100,0,0)).sub(parent.localToWorld(new Vector3())));
    expect(first.size.length()).toBeLessThan(5);
    const firstSkin=a.getObjectByName('HandR_1'),secondSkin=b.getObjectByName('HandR_1');
    expect(firstSkin.geometry).toBe(secondSkin.geometry);
    expect(firstSkin.skeleton).not.toBe(secondSkin.skeleton);
    const bone=firstSkin.skeleton.bones.find(node=>node.name==='UpperArmR');
    host.updateMatrixWorld(true);
    const beforeVertices=sampleVertices(a,first.box);
    sampleVertices(b,second.box);
    bone.rotation.z+=1.1;
    a.scale.setScalar(.7);
    const moved=spatialSnapshotEntry('a',a),unchanged=spatialSnapshotEntry('b',b);
    host.updateMatrixWorld(true);
    const posedVertices=sampleVertices(a,moved.box);
    expect(posedVertices.getSize(new Vector3()).distanceTo(beforeVertices.getSize(new Vector3()))).toBeGreaterThan(.1);
    equalVector(second.box.min,unchanged.box.min);equalVector(second.box.max,unchanged.box.max);
    expect(firstSkin.geometry).toBe(secondSkin.geometry);
  } finally { parent.clear(); disposeObject3D(root); }
});

it('updates a skeleton that lives outside the queried mesh subtree and keeps rigid mesh bounds unchanged', () => {
  const geometry=new BoxGeometry(), count=geometry.attributes.position.count;
  geometry.setAttribute('skinIndex',new Uint16BufferAttribute(new Uint16Array(count*4),4));
  const weights=new Float32Array(count*4);for(let i=0;i<count;i++)weights[i*4]=1;
  geometry.setAttribute('skinWeight',new Float32BufferAttribute(weights,4));
  const material=new MeshBasicMaterial(),mesh=new SkinnedMesh(geometry,material);
  const host=new Scene(),rig=new Group(),bone=new Bone();
  rig.add(bone);host.add(rig,mesh);host.updateMatrixWorld(true);
  mesh.bind(new Skeleton([bone]));
  try {
    const initial=spatialSnapshotEntry('skin',mesh);
    rig.position.set(2,3,4); // no renderer or updateMatrixWorld between changes and query
    const moved=spatialSnapshotEntry('skin',mesh);
    equalVector(moved.center.clone().sub(initial.center),new Vector3(2,3,4));
    host.updateMatrixWorld(true); sampleVertices(mesh,moved.box);
    const rigid=new Mesh(geometry,material);rigid.position.set(6,7,8);host.add(rigid);
    const original=new Box3().setFromObject(rigid);
    const update=vi.spyOn(rigid,'updateMatrixWorld');
    const ordinary=spatialSnapshotEntry('rigid',rigid);
    equalVector(ordinary.box.min,original.min);equalVector(ordinary.box.max,original.max);
    expect(update).not.toHaveBeenCalled();
  } finally { geometry.dispose();material.dispose(); }
});
