import { expect, it } from 'vitest';
import { Document, NodeIO } from '@gltf-transform/core';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { buildTerrainLods } from '../../dev/experiments/asset/build-terrain-lods.mjs';

it('preserves the original and every boundary vertex across independently simplified levels', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'terrain-lod-test-'));
  try {
    const doc = new Document();
    const buffer = doc.createBuffer();
    const positions = [], indices = [];
    const size = 16;
    for (let z = 0; z <= size; z++) for (let x = 0; x <= size; x++) {
      const i = positions.length / 3;
      positions.push(x, 0, z);
      if (x < size && z < size) indices.push(i, i + size + 1, i + 1, i + 1, i + size + 1, i + size + 2);
    }
    const primitive = doc.createPrimitive()
      .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setBuffer(buffer).setArray(new Float32Array(positions)))
      .setIndices(doc.createAccessor().setType('SCALAR').setBuffer(buffer).setArray(new Uint16Array(indices)));
    doc.createScene().addChild(doc.createNode('ridge').setMesh(doc.createMesh().addPrimitive(primitive)));
    const io = new NodeIO();
    const bytes = await io.writeBinary(doc);
    const input = join(directory, 'source.glb');
    await writeFile(input, bytes);
    const result = await buildTerrainLods(input, directory);
    expect(await readFile(join(result.directory, 'lod0.glb'))).toEqual(Buffer.from(bytes));
    expect(result.levels[2].triangles).toBeLessThan(result.levels[1].triangles);
    expect(result.levels[1].triangles).toBeLessThan(result.levels[0].triangles);
    for (const level of result.levels) {
      const mesh = (await io.read(join(result.directory, level.file))).getRoot().listMeshes()[0];
      const attribute = mesh.listPrimitives()[0].getAttribute('POSITION');
      const vertices = new Set(Array.from({ length: attribute.getCount() }, (_, i) => attribute.getElement(i, []).join(',')));
      for (let i = 0; i <= size; i++) for (const p of [[0,0,i],[size,0,i],[i,0,0],[i,0,size]]) {
        expect(vertices.has(p.join(','))).toBe(true);
      }
    }
  } finally { await rm(directory, { recursive: true, force: true }); }
});
