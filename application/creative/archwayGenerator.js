/**
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 * Adapted from three-live v2.0.1, ca01ccb70c4928ca0947e303138f466b6c992e59
 * three-live/src/kits/architecture.ts: ArchwayGeometry.
 * Modifications: reduced to two profiles, strict bounded parameters, native
 * Three.js Shape/ExtrudeGeometry rather than upstream raw buffer triangulation,
 * individually shaded PBR meshes, AgentScape GLB export and visual admission.
 * See modules/asset/creative/THREE-LIVE-LICENSE.txt for the original license.
 */
import * as THREE from 'three';
import { creativeGeneratorEntries } from '../../modules/asset/creative/generatorEntries.js';
import { exportPromotionGLB } from '../world-authoring/AuthoringPromotionSource.js';
import { disposeObject3D } from '../../modules/rendering/disposeObject3D.js';

const schema = creativeGeneratorEntries[0].parameters;

function validate(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(input)))
    throw new TypeError('ARCHWAY_PARAMETERS_INVALID');
  for (const key of Object.keys(input)) {
    if (!Object.hasOwn(schema.properties, key)) throw new TypeError('ARCHWAY_PARAMETER_UNKNOWN: ' + key);
  }
  const out = {};
  for (const [key, s] of Object.entries(schema.properties)) {
    const v = Object.hasOwn(input, key) ? input[key] : s.default;
    if (typeof v !== s.type ||
        (s.type === 'number' && (!Number.isFinite(v) || v < s.minimum || v > s.maximum)) ||
        (s.enum && !s.enum.includes(v)) || (s.pattern && !new RegExp(s.pattern).test(v)))
      throw new TypeError('ARCHWAY_PARAMETER_INVALID: ' + key);
    out[key] = v;
  }
  return out;
}

// Upstream arch contour and proportions adapted to renderer-native extrusion.
export function createCreativeArchway(input = {}) {
  const p = validate(input);
  const hs = p.span * 0.5;
  const hW = hs + p.pierWidth;
  const totalH = p.height + p.crownHeight;
  let archRise = Math.min(hs, p.height * 0.48);
  if (p.profile === 'segmental') archRise = Math.min(hs * 0.45, p.height * 0.35);
  const springY = p.height - archRise;
  const outer = [[-hW, 0], [-hs, 0], [-hs, springY]];
  const segs = 32;
  if (p.profile === 'segmental') {
    const R = (hs * hs + archRise * archRise) / (2 * archRise);
    const yc = springY + archRise - R;
    const ha = Math.asin(THREE.MathUtils.clamp(hs / R, 0, 1));
    for (let i = 1; i < segs; i++) {
      const a = Math.PI * 0.5 + ha - 2 * ha * i / segs;
      outer.push([R * Math.cos(a), yc + R * Math.sin(a)]);
    }
  } else {
    for (let i = 1; i < segs; i++) {
      const a = Math.PI - Math.PI * i / segs;
      outer.push([hs * Math.cos(a), springY + archRise * Math.sin(a)]);
    }
  }
  outer.push([hs, springY], [hs, 0], [hW, 0], [hW, totalH], [-hW, totalH]);
  const root = new THREE.Group();
  root.name = 'MasonryArchway';
  const stone = new THREE.MeshStandardMaterial({ color:p.color, roughness:0.87, metalness:0 });
  const trim = new THREE.MeshStandardMaterial({ color:new THREE.Color(p.color).multiplyScalar(0.75), roughness:0.73, metalness:0 });
  const extrude = (points, depth) => {
    const shape = new THREE.Shape(points.map(([x,y])=>new THREE.Vector2(x,y)));
    shape.closePath();
    return new THREE.ExtrudeGeometry(shape,{depth,bevelEnabled:false,steps:1}).translate(0,0,-depth/2);
  };
  const add = (name, geometry, material, x=0,y=0) => {
    const mesh = new THREE.Mesh(geometry,material);
    mesh.name=name; mesh.position.set(x,y,0); root.add(mesh);
  };
  add('ArchMasonry',extrude(outer,p.depth),stone);
  if (p.impost && springY > 0.25) {
    const impH = Math.min(0.1, springY * 0.12), projection = 0.035;
    for (const sign of [-1,1]) {
      add(sign<0?'ImpostLeft':'ImpostRight',
        new THREE.BoxGeometry(p.pierWidth + projection*2,impH,p.depth+projection*2),
        trim,sign*(hs+p.pierWidth*0.5),springY-impH*0.5);
    }
  }
  if (p.keystone) {
    const kwBot = p.span * 0.08, kwTop = p.span * 0.13;
    const kh = Math.min(p.crownHeight*0.85,Math.max(0.08,archRise*0.75),p.span*0.4);
    const drop = Math.min(kh*0.12,archRise*0.18);
    add('Keystone',extrude([[-kwBot*.5,p.height-drop],[kwBot*.5,p.height-drop],
      [kwTop*.5,p.height+kh-drop],[-kwTop*.5,p.height+kh-drop]],p.depth+0.07),trim);
  }
  return root;
}

/** Export the actual geometry as GLB using the existing AgentScape exporter. */
export async function buildCreativeArchwayGLB(input = {}, options = {}) {
  const object = createCreativeArchway(input);
  try {
    if(options.materialId) {
      const mesh=object.getObjectByName('ArchMasonry');
      const {loadCreativeMaterial}=await import('./CreativeMaterials.js');
      const material=await loadCreativeMaterial(options.materialId,options);
      mesh.material.dispose();
      mesh.material=material;
    }
    return await exportPromotionGLB({object});
  } finally {
    disposeObject3D(object);
  }
}

/** Real visual admission; never grants collisions or physical actions. */
export async function compileCreativeArchway(assets, input = {}) {
  return assets.importGLB({bytes:await buildCreativeArchwayGLB(input)});
}
