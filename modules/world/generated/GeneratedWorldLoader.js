import { disposeObject3D } from '../../rendering/disposeObject3D.js';
import { prepareVisualChunks } from './GeneratedVisualChunks.js';
import { readVisualTileset } from './VisualTileset.js';
import { readVisualChunkBytes } from './VisualChunkSource.js';
import { VisualDecodeClient } from './VisualDecodeClient.js';
import { sharedVisualContentCache } from './VisualContentCache.js';
import * as THREE from 'three';
import { transformGeneratedWorldBounds, transformGeneratedWorldPoint, validateGeneratedWorldCoordinates } from './GeneratedWorldCoordinates.js';

import { loadMesh, sourceFormat, SUPPORTED_MESH_FORMATS } from './GeneratedMeshLoader.js';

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
  visualTileset = null,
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
  if(visualChunks?.hierarchy||visualChunks&&visualTileset)throw new TypeError('VISUAL_TILESET_AND_CHUNKS_CONFLICT');
  if(visualTileset?.replaceBaseVisual!=null&&typeof visualTileset.replaceBaseVisual!=='boolean')throw new TypeError('VISUAL_TILESET_BASE_VISUAL_INVALID');
  let spec=visualChunks,tilesetDescriptor=null;
  if(visualTileset){
    const {source:input,...settings}=visualTileset;
    const source=asSource(input,'visual tileset');
    if(!source)throw new TypeError('VISUAL_TILESET_SOURCE_REQUIRED');
    const baseUrl=source.baseUrl||source.url;
    const normalized=await readVisualTileset(source,{...settings,baseUrl});
    spec={loadRadius:2000,retainRadius:2200,...settings,...normalized};
    tilesetDescriptor=sourceDescriptor(source);
  }
  const decodeCoordinates=visualTileset?'y-up':coordinateSystem,decodeScale=visualTileset?1:metersPerUnit;
  const createVisualChunks = spec == null ? null : prepareVisualChunks(spec, decodeCoordinates, decodeScale,
    {
      async download(input,signal,options){
        const source=asSource(input,'visual chunk');
        const format=sourceFormat(source);
        if(!SUPPORTED_MESH_FORMATS.has(format))throw new Error('VISUAL_CHUNK_FORMAT_UNSUPPORTED');
        const data=options.contentCache?await sharedVisualContentCache.read(source,{...options,signal}):await readVisualChunkBytes(source,{...options,signal});
        return {data,format};
      },
      cacheStatus:()=>sharedVisualContentCache.status(),
      createDecoder({decodeConcurrency,decodeWorker,maxGeometryBytes}){
        const client=new VisualDecodeClient({concurrency:decodeConcurrency,useWorker:decodeWorker});
        return {decode:(source,signal)=>client.decode(source,signal,{coordinateSystem:decodeCoordinates,metersPerUnit:decodeScale,maxGeometryBytes}),
          prepare:()=>client.prepare(),status:()=>client.status(),dispose:()=>client.dispose()};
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

  // Some tilesets cover the entire base proxy, others decorate only part
  // of it. Only explicit full-cover sources may replace its presentation.
  // Keep node.visible and the geometry intact for static navigation input.
  const createVisualLayer=visualTileset?.replaceBaseVisual&&createVisualChunks
    ?(scene,onError,options)=>{
      const stream=createVisualChunks(scene,onError,options);
      const originalVisibility=floor.material.visible;
      return {...stream,update(...args){
        const state=stream.update(...args);
        floor.material.visible=originalVisibility&&!state.hierarchy.published;
        return state;
      },dispose(){try{stream.dispose();}finally{floor.material.visible=originalVisibility;}}};
    }:createVisualChunks;

  return {
    id,
    root,
    floor,
    ...(navigationRoot ? { navigationRoot } : {}),
    colliders:[collider],
    // Large immutable base meshes may use cluster frustum culling. No
    // depth occluders are guessed from generated content.
    ...(rendering?.gpuMeshlets===true&&geometry.index?.count>=60000?{gpuMeshletMeshes:[floor]}:{}),
    ...(createVisualLayer ? { createVisualChunks:createVisualLayer } : {}),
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
      ...(tilesetDescriptor?{visualTileset:tilesetDescriptor}:{}),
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
    visualTileset:artifacts.visualTileset==null?null:{...artifacts.visualTileset,source:artifactSource(artifacts.visualTileset)},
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
