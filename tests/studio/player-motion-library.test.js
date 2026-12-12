import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {NodeIO} from '@gltf-transform/core';
import {describe,expect,it} from 'vitest';

describe('production player assets',()=>{
  it('ships only the four required clips with complete source rig channels',async()=>{
    const binary=await readFile(new URL('../../apps/studio/assets/player/player-motion-library.glb',import.meta.url));
    expect(binary.byteLength).toBeLessThan(1100*1024);
    const root=(await new NodeIO().readBinary(binary)).getRoot();
    expect(root.listAnimations().map(clip=>clip.getName()).sort()).toEqual(['A_TPose','Idle_Loop','Sprint_Loop','Walk_Loop']);
    for(const clip of root.listAnimations()){
      expect(clip.listChannels()).toHaveLength(159);
      for(const channel of clip.listChannels()){
        expect(channel.getTargetNode()).toBeTruthy();
        const sampler=channel.getSampler();
        expect(sampler.getInput().getCount()).toBeGreaterThan(0);
        expect(sampler.getOutput().getCount()).toBeGreaterThan(0);
      }
    }
  });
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
