import { disposeObject3D } from '../../rendering/disposeObject3D.js';
import { prepareVisualChunks } from './GeneratedVisualChunks.js';
import { readVisualChunkBytes, preflightVisualGLB, geometryPayloadBytes } from './VisualChunkSource.js';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { PLYLoader } from 'three/examples/jsm/loaders/PLYLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { applyGeneratedWorldGeometryTransform, transformGeneratedWorldBounds, transformGeneratedWorldPoint, validateGeneratedWorldCoordinates } from './GeneratedWorldCoordinates.js';

const SUPPORTED_MESH_FORMATS = new Set(['glb', 'ply']);

const asBytes = (value) => {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  return null;
};

const asSource = (value, name) => {
  if (value == null) return null;
  if (typeof value === 'string' && value.trim()) return { url:value.trim() };
  if (typeof value !== 'object') throw new TypeError(`${name} must be a URL string, { url }, or { data, format }`);
  if (typeof value.url === 'string' && value.url.trim()) return { ...value, url:value.url.trim() };
  const data = asBytes(value.data);
  if (data && typeof value.format === 'string' && value.format.trim()) return { ...value, data, format:value.format.trim().toLowerCase() };
  throw new TypeError(`${name} must be a URL string, { url }, or { data, format }`);
};

const sourceFormat = (source) => {
  const explicit = source.format?.toLowerCase();
  if (explicit) return explicit;
  const path = source.url?.split(/[?#]/, 1)[0] || '';
  return path.slice(path.lastIndexOf('.') + 1).toLowerCase();
};

const sourceDescriptor = (source) => {
  if (!source) return null;
  const format = sourceFormat(source);
  return {
    ...(source.url ? { url:source.url } : {}),
    ...(format ? { format } : {}),
    ...(source.data ? { bytes:source.data.byteLength } : source.byteLength!=null||source.bytes!=null?{bytes:source.byteLength??source.bytes}:{}),
    ...(source.sha256?{sha256:source.sha256}:{})
  };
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

const loadSemantics = async (source, coordinateSystem, metersPerUnit) => {
  if (!source) return null;
  const value = source.data
    ? JSON.parse(new TextDecoder().decode(source.data))
    : await (async () => {
        const response = await fetch(source.url);
        if (!response.ok) throw new Error(`Failed to load generated world semantics: ${response.status}`);
        return response.json();
      })();
  if (Array.isArray(value)) return value; // legacy category-only payload
  if (![1,2].includes(value?.schemaVersion) || !Array.isArray(value.categories) || !Array.isArray(value.instances)) return value;
  const instances = value.instances.map((instance) => {
    if (!instance || typeof instance !== 'object' || Array.isArray(instance)) return instance;
    if (value.schemaVersion === 1) {
      if (!Array.isArray(instance.center) || !instance.bbox) return structuredClone(instance);
      return {
        ...structuredClone(instance),
        center:transformGeneratedWorldPoint(instance.center, coordinateSystem, metersPerUnit),
        bbox:transformGeneratedWorldBounds(instance.bbox, coordinateSystem, metersPerUnit)
      };
    }
    const localization=instance.localization;
    if (localization?.kind !== 'point-scale' || !Array.isArray(localization.center)) return structuredClone(instance);
    return {
      ...structuredClone(instance),
      localization:{
        ...structuredClone(localization),
        center:transformGeneratedWorldPoint(localization.center, coordinateSystem, metersPerUnit),
        scale:Number(localization.scale) * metersPerUnit,
        ...(Array.isArray(localization.leftPoint)?{leftPoint:transformGeneratedWorldPoint(localization.leftPoint,coordinateSystem,metersPerUnit)}:{}),
        ...(Array.isArray(localization.rightPoint)?{rightPoint:transformGeneratedWorldPoint(localization.rightPoint,coordinateSystem,metersPerUnit)}:{})
      }
    };
  });
  return { ...structuredClone(value), instances };
};

const resolveRelativeUrl = (path, baseUrl) => {
  if (!path) return null;
  if (!baseUrl) return path;
  return new URL(path, baseUrl).href;
};

const deriveCameraFromGeometry = (geometry) => {
  geometry.computeBoundingBox();
  const bounds = geometry.boundingBox;
  if (!bounds || bounds.isEmpty()) return { position:[8,5,8], target:[0,1,0], far:120 };
  const center = bounds.getCenter(new THREE.Vector3());
  const size = bounds.getSize(new THREE.Vector3());
  const radius = Math.max(size.length() * 0.5, 1);
  const distance = Math.max(radius * 2.2, 6);
  const offset = new THREE.Vector3(1, 0.65, 1).normalize().multiplyScalar(distance);
  return {
    position:center.clone().add(offset).toArray(),
    target:center.toArray(),
    far:Math.max(120, distance * 6)
  };
};

const loadJsonSource = async (value, name) => {
  const source = asSource(value, name);
  if (!source) throw new TypeError(`${name} is required`);
  if (source.data) return { data:JSON.parse(new TextDecoder().decode(source.data)), source, baseUrl:source.baseUrl || null };
  const response = await fetch(source.url);
  if (!response.ok) throw new Error(`Failed to load ${name}: ${response.status}`);
  return { data:await response.json(), source, baseUrl:response.url || source.url };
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

export function geometryToTrimeshCollider(geometry) {
  const position = geometry?.getAttribute?.('position');
  if (!position || position.itemSize !== 3 || position.count < 3) throw new TypeError('Generated world mesh requires triangle positions');
  const vertices = Array.from(position.array);
  if (!vertices.every(Number.isFinite)) throw new TypeError('Generated world mesh contains non-finite vertices');

  const sourceIndex = geometry.getIndex();
  const indices = sourceIndex ? Array.from(sourceIndex.array) : Array.from({ length:position.count }, (_, index) => index);
  if (indices.length < 3 || indices.length % 3 !== 0 || !indices.every((value) => Number.isInteger(value) && value >= 0 && value < position.count)) {
    throw new TypeError('Generated world mesh requires valid triangle indices');
  }
  return { shape:'trimesh', vertices, indices };
}

async function loadMesh(source, coordinateSystem, metersPerUnit) {
  const format = sourceFormat(source);
  if (!SUPPORTED_MESH_FORMATS.has(format)) throw new TypeError(`Unsupported generated world mesh format: ${format || 'unknown'}`);
  let geometry;
  if (format === 'ply') {
    const loader = new PLYLoader();
    geometry = source.data
      ? loader.parse(source.data.buffer.slice(source.data.byteOffset, source.data.byteOffset + source.data.byteLength))
      : await loader.loadAsync(source.url);
  } else {
    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
    const gltf = source.data
      ? await loader.parseAsync(source.data.buffer.slice(source.data.byteOffset, source.data.byteOffset + source.data.byteLength), '')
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

async function loadNavigationRoot(sources, coordinateSystem, metersPerUnit) {
  if (!sources.length) return null;
  const root = new THREE.Group();
  root.name = 'GeneratedWorldNavigation';
  try {
    for (let offset = 0; offset < sources.length; offset += 2) {
      const batch = sources.slice(offset, offset + 2);
      const results = await Promise.allSettled(batch.map(source => loadMesh(source, coordinateSystem, metersPerUnit)));
      for (const result of results) {
        if (result.status === 'fulfilled') {
          const mesh = new THREE.Mesh(result.value, new THREE.MeshBasicMaterial({ visible:false }));
          mesh.name = 'GeneratedWorldNavigationMesh';
          root.add(mesh);
        }
      }
      const failure = results.find(result => result.status === 'rejected');
      if (failure) throw failure.reason;
    }
    return root;
  } catch (error) {
    disposeObject3D(root);
    throw error;
  }
}

/**
 * Load externally generated world files into AgentScape's existing runtime.
 * Generation stays outside AgentScape; this function only turns artifacts into
 * the Environment shape already consumed by Rendering, Physics and Navigation.
 */
export async function loadGeneratedWorld({
  id = 'generated-world',
  mesh,
  visual = null,
  semantics = null,
  navigation = null,
  collision = null,
  visualChunks = null,
  coordinateSystem = 'y-up',
  metersPerUnit = 1,
  layout = null,
  camera = null,
  rendering = null
} = {}) {
  const meshSource = asSource(mesh, 'mesh');
  if (!meshSource) throw new TypeError('loadGeneratedWorld requires mesh');
  validateGeneratedWorldCoordinates(coordinateSystem, metersPerUnit);

  const visualSource = asSource(visual, 'visual');
  const semanticsSource = asSource(semantics, 'semantics');
  const tiledNavigation = navigation != null && typeof navigation === 'object' && 'tiles' in navigation;
  if (tiledNavigation && (!Array.isArray(navigation.tiles) || !navigation.tiles.length ||
      navigation.tiles.some(tile => !tile) || navigation.url || navigation.data)) {
    throw new TypeError('Expected nonempty navigation tiles without a single navigation source');
  }
  const navigationSources = (tiledNavigation ? navigation.tiles : navigation == null ? [] : [navigation])
    .map(tile => asSource(tile, 'navigation'));
  const navigationDescriptor = tiledNavigation ? { tiles: navigationSources.map(sourceDescriptor) } : sourceDescriptor(navigationSources[0]);
  const collisionSource = asSource(collision, 'collision');
  const createVisualChunks = visualChunks == null ? null : prepareVisualChunks(visualChunks, coordinateSystem, metersPerUnit,
    {
      async download(input,signal,options){
        const source=asSource(input,'visual chunk');
        const format=sourceFormat(source);
        if(!SUPPORTED_MESH_FORMATS.has(format))throw new Error('VISUAL_CHUNK_FORMAT_UNSUPPORTED');
        return {data:await readVisualChunkBytes(source,{...options,signal}),format};
      },
      async decode(source,signal,options){
        if(source.format==='glb')preflightVisualGLB(source.data,options.maxGeometryBytes);
        signal.throwIfAborted();
        const geometry=await loadMesh(source,coordinateSystem,metersPerUnit);
        try{
          if(geometryPayloadBytes(geometry)>options.maxGeometryBytes*2)throw new Error('VISUAL_CHUNK_DECODE_LIMIT');
          return geometry;
        }catch(error){geometry.dispose();throw error;}
      }
    });
  let proxyCollider;
  if (collisionSource) {
    const proxy = await loadMesh(collisionSource, coordinateSystem, metersPerUnit);
    try {
      proxyCollider = geometryToTrimeshCollider(proxy);
    } finally {
      proxy.dispose();
    }
  }
  const [meshResult, semanticsResult, navigationResult] = await Promise.allSettled([
    loadMesh(meshSource, coordinateSystem, metersPerUnit),
    loadSemantics(semanticsSource, coordinateSystem, metersPerUnit),
    loadNavigationRoot(navigationSources, coordinateSystem, metersPerUnit)
  ]);
  let collider;
  const geometry = meshResult.value;
  const navigationRoot = navigationResult.value;
  try {
    const failure = [meshResult, semanticsResult, navigationResult].find(result => result.status === 'rejected');
    if (failure) throw failure.reason;
    collider = proxyCollider ?? geometryToTrimeshCollider(geometry);
  } catch (error) {
    geometry?.dispose();
    if (navigationRoot) disposeObject3D(navigationRoot);
    throw error;
  }
  const semanticData = semanticsResult.value;
  const root = new THREE.Group();
  root.name = 'GeneratedWorld';
  root.userData.generatedSemantics = semanticData;

  const hasVertexColors=Boolean(geometry.getAttribute('color'));
  const floor = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
    color:hasVertexColors ? 0xffffff : 0x8f98a3,
    vertexColors:hasVertexColors,
    side:THREE.DoubleSide
  }));
  floor.name = 'GeneratedWorldMesh';
  floor.receiveShadow = true;
  root.add(floor);

  return {
    id,
    root,
    floor,
    ...(navigationRoot ? { navigationRoot } : {}),
    colliders:[collider],
    ...(createVisualChunks ? { createVisualChunks } : {}),
    ...(layout ? { layout:structuredClone(layout) } : {}),
    camera:camera ? structuredClone(camera) : deriveCameraFromGeometry(geometry),
    ...(rendering ? { rendering:structuredClone(rendering) } : {}),
    semantics:semanticData,
    generated:{
      mesh:sourceDescriptor(meshSource),
      visual:visualSource ? { ...sourceDescriptor(visualSource), source:visualSource, status:'deferred' } : null,
      semantics:semanticsSource ? { ...sourceDescriptor(semanticsSource), data:semanticData } : null,
      navigation:navigationDescriptor ? { ...navigationDescriptor, locomotionGround:true } : null,
      ...(collisionSource ? { collision: sourceDescriptor(collisionSource) } : {}),
      collisionGeometry:collisionSource ? 'proxy' : 'environment',
      coordinateSystem,
      metersPerUnit
    },
    dispose(){
      floor.geometry?.dispose?.();
      floor.material?.dispose?.();
      navigationRoot?.traverse?.((node) => { node.geometry?.dispose?.(); node.material?.dispose?.(); });
    }
  };
}

/**
 * Load the compact runtime/world.json emitted by modal-world. Artifact paths in
 * the manifest are resolved relative to the manifest URL before crossing the
 * existing generated-world Environment boundary.
 */
export async function loadGeneratedWorldManifest(manifest) {
  const { data, source, baseUrl } = await loadJsonSource(manifest, 'generated world manifest');
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new TypeError('Generated world manifest must be an object');
  if (data.schemaVersion !== 1) throw new TypeError(`Unsupported generated world manifest version: ${data.schemaVersion}`);
  const artifacts = data.artifacts;
  if (!artifacts || typeof artifacts !== 'object' || Array.isArray(artifacts)) throw new TypeError('Generated world manifest requires artifacts');
  const environment = artifacts.environment;
  if (!environment?.path) throw new TypeError('Generated world manifest requires artifacts.environment.path');

  const artifactSource = (artifact) => artifact?.path ? {
    url:resolveRelativeUrl(artifact.path, baseUrl),
    ...(artifact.format ? { format:artifact.format } : {}),
    ...(artifact.bytes!=null?{bytes:artifact.bytes}:{}),
    ...(artifact.byteLength!=null?{byteLength:artifact.byteLength}:{}),
    ...(artifact.sha256!=null?{sha256:artifact.sha256}:{})
  } : null;

  if (artifacts.collision != null && !artifacts.collision.path) {
    throw new TypeError('Generated world collision proxy requires artifacts.collision.path');
  }
  const loaded = await loadGeneratedWorld({
    id:data.id || 'generated-world',
    mesh:artifactSource(environment),
    visual:artifactSource(artifacts.visual),
    semantics:artifactSource(artifacts.semantics),
    navigation:artifacts.navigation?.tiles === undefined ? artifactSource(artifacts.navigation) : {
      url:artifacts.navigation.path, tiles:artifacts.navigation.tiles.map(artifactSource)
    },
    collision:artifactSource(artifacts.collision),
    visualChunks:artifacts.visualChunks == null ? null : {
      ...artifacts.visualChunks,
      tiles:artifacts.visualChunks.tiles.map(tile => ({
        ...tile, source:artifactSource(tile),
        lods:tile.lods?.map(lod => ({ ...lod, source:artifactSource(lod) }))
      }))
    },
    coordinateSystem:data.coordinateSystem || 'y-up',
    metersPerUnit:data.metersPerUnit ?? 1,
    layout:data.layout || null,
    camera:data.camera || null,
    rendering:data.rendering || null
  });
  loaded.generated.manifest = {
    ...sourceDescriptor(source),
    schemaVersion:data.schemaVersion,
    mesh:data.mesh ? structuredClone(data.mesh) : null,
    compiler:data.compiler ? structuredClone(data.compiler) : null
  };
  return loaded;
}
