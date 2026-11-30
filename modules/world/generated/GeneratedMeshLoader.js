import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { PLYLoader } from 'three/examples/jsm/loaders/PLYLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { disposeObject3D } from '../../rendering/disposeObject3D.js';
import { applyGeneratedWorldGeometryTransform } from './GeneratedWorldCoordinates.js';

export const SUPPORTED_MESH_FORMATS = new Set(['glb', 'ply']);

export const sourceFormat = (source) => {
  const explicit = source.format?.toLowerCase();
  if (explicit) return explicit;
  const path = source.url?.split(/[?#]/, 1)[0] || '';
  return path.slice(path.lastIndexOf('.') + 1).toLowerCase();
};

const glbGeometry = (scene) => {
  const geometries = [];
  let result;
  try {
    scene.updateWorldMatrix(true, true);
    scene.traverse((node) => {
      if (!node.isMesh || !node.geometry?.getAttribute?.('position')) return;
      const geometry = node.geometry.clone();
      geometries.push(geometry);
      geometry.applyMatrix4(node.matrixWorld);
    });
    if (!geometries.length) throw new TypeError('Generated world GLB contains no triangle mesh');
    result = geometries.length === 1 ? geometries[0] : mergeGeometries(geometries, false);
    if (!result) throw new TypeError('Generated world GLB meshes could not be merged');
    return result;
  } finally {
    geometries.forEach(item => { if (item !== result) item.dispose(); });
  }
};

const ensureGpuCompatibleAttributes = (geometry) => {
  for (const [name, attribute] of Object.entries(geometry.attributes || {})) {
    if (!(attribute?.array instanceof Float64Array)) continue;
    const replacement = new THREE.BufferAttribute(
      Float32Array.from(attribute.array),
      attribute.itemSize,
      attribute.normalized
    );
    replacement.name = attribute.name;
    replacement.setUsage(attribute.usage);
    geometry.setAttribute(name, replacement);
  }
  return geometry;
};

export async function loadMesh(source, coordinateSystem, metersPerUnit) {
  const format = sourceFormat(source);
  if (!SUPPORTED_MESH_FORMATS.has(format)) throw new TypeError(`Unsupported generated world mesh format: ${format || 'unknown'}`);
  let geometry;
  if (format === 'ply') {
    const loader = new PLYLoader();
    geometry = source.data
      ? loader.parse(source.data.byteOffset===0&&source.data.byteLength===source.data.buffer.byteLength?source.data.buffer:source.data.buffer.slice(source.data.byteOffset,source.data.byteOffset+source.data.byteLength))
      : await loader.loadAsync(source.url);
  } else {
    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
    const gltf = source.data
      ? await loader.parseAsync(source.data.byteOffset===0&&source.data.byteLength===source.data.buffer.byteLength?source.data.buffer:source.data.buffer.slice(source.data.byteOffset,source.data.byteOffset+source.data.byteLength), '')
      : await loader.loadAsync(source.url);
    try { geometry = glbGeometry(gltf.scene); }
    finally {
      const resources = new THREE.Group();
      resources.add(...(gltf.scenes?.length ? gltf.scenes : [gltf.scene]));
      disposeObject3D(resources);
    }
  }
  try {
    applyGeneratedWorldGeometryTransform(geometry, coordinateSystem, metersPerUnit);
    if (!geometry.getAttribute('normal')) geometry.computeVertexNormals();
    ensureGpuCompatibleAttributes(geometry);
    return geometry;
  } catch(error) {
    geometry.dispose();
    throw error;
  }
}

