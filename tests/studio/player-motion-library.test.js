import {readFile} from 'node:fs/promises';
import {NodeIO} from '@gltf-transform/core';
import {describe,expect,it} from 'vitest';

describe('production player motion library',()=>{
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
});
