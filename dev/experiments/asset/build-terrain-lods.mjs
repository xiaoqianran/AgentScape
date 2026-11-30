import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { simplify } from '@gltf-transform/functions';
import { MeshoptSimplifier } from 'three/examples/jsm/libs/meshopt_simplifier.module.js';
import { assertEmbeddedGLB } from '../../../modules/asset/model/AssetInputContracts.js';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');

export async function buildTerrainLods(input, outputParent) {
  const source = await readFile(input);
  const json = assertEmbeddedGLB(source);
  const primitives = (json.meshes ?? []).flatMap(mesh => mesh.primitives);
  if (json.extensionsUsed?.length || json.skins?.length || json.animations?.length ||
      !primitives.length || primitives.some(p => p.targets?.length || (p.mode ?? 4) !== 4)) {
    throw new TypeError('Expected an embedded static triangle GLB without extensions, animation, skinning or morphs');
  }
  const io = new NodeIO();
  const directory = await mkdtemp(join(outputParent, 'terrain-lods-'));
  const levels = [];
  try {
    for (const [level, ratio] of [1, 0.5, 0.25].entries()) {
      const document = await io.readBinary(source);
      if (level) await document.transform(simplify({ simplifier: MeshoptSimplifier, ratio, error: 0.01, lockBorder: true }));
      const remaining = document.getRoot().listMeshes().flatMap(mesh => mesh.listPrimitives());
      if (remaining.length !== primitives.length) throw new Error('Simplification removed a terrain primitive');
      const triangles = remaining.reduce((sum, primitive) =>
        sum + (primitive.getIndices() ?? primitive.getAttribute('POSITION')).getCount() / 3, 0);
      const bytes = level ? await io.writeBinary(document) : source;
      const file = 'lod' + level + '.glb';
      await writeFile(join(directory, file), bytes);
      levels.push({ file, targetRatio: ratio, triangles, bytes: bytes.byteLength, sha256: digest(bytes) });
    }
    await writeFile(join(directory, 'levels.json'), JSON.stringify({ sourceSha256: digest(source), levels }, null, 2));
    return { directory, levels };
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [, , input, outputParent] = process.argv;
  if (!input || !outputParent) throw new Error('Usage: node dev/experiments/asset/build-terrain-lods.mjs INPUT.glb OUTPUT_PARENT');
  console.log(JSON.stringify(await buildTerrainLods(input, outputParent), null, 2));
}
