import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {describe,expect,it} from 'vitest';

describe('lossless production VRM',()=>{
  it('matches the verified texture manifest and stays within the release budget',async()=>{
    const bytes=await readFile(new URL('../../apps/studio/assets/player/player-anime.glb',import.meta.url));
    const report=JSON.parse(await readFile(new URL('../../docs/verification/player-textures-lossless.json',import.meta.url),'utf8'));
    expect(bytes.length).toBeLessThan(11*1024*1024);
    expect(bytes.length).toBe(report.optimizedBytes);
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(report.optimizedSha256);
    const doc=JSON.parse(bytes.subarray(20,20+bytes.readUInt32LE(12)));
    expect(doc.images).toHaveLength(report.verifiedImages);
    expect(doc.extensions.VRM).toBeTruthy();
    expect(report.unchangedNonImageViews).toBe(182);
    expect(report.images.every(image=>image.optimizedBytes<=image.originalBytes)).toBe(true);
  });
});
