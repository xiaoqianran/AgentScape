import { describe, expect, it, vi } from 'vitest';
import { Group, Mesh, MeshBasicMaterial, PlaneGeometry, Texture } from 'three';
import { browserSource, createDisplay } from '../../sdk/extras/display.js';

const make = () => new Mesh(new PlaneGeometry(), new MeshBasicMaterial());

describe('display input ownership', () => {
  it('does not click a screen hidden by any ancestor, including after reparenting', async () => {
    const frame = new Group(), branch = new Group(), panel = make(), hostMaterial = panel.material;
    frame.add(branch); branch.add(panel);
    const texture = new Texture(), click = vi.fn(), dispose = vi.fn();
    const display = createDisplay(panel);
    try {
      await display.connect({open:()=>({texture,click,dispose,width:16,height:8})});
      const point = {x:.5,y:.5};
      expect(await display.click(point)).toBe(true);
      frame.visible = false;
      expect(await display.click(point)).toBe(false);
      branch.visible = false;
      frame.visible = true;
      expect(await display.click(point)).toBe(false);
      frame.add(panel);
      expect(await display.click(point)).toBe(true);
      expect(click).toHaveBeenCalledTimes(2);
    } finally {
      display.dispose();
    }
    expect(panel.material).toBe(hostMaterial);
    expect(dispose).toHaveBeenCalledOnce();
  });

  it('invokes a structural WorkspaceSession click with its original receiver and input signal', async () => {
    const panel = make(), display = createDisplay(panel), seen = [];
    const header = new Uint8Array(24), view = new DataView(header.buffer);
    [0x89504e47, 0x0d0a1a0a, 13, 0x49484452, 4, 3].forEach((word,i)=>view.setUint32(i*4,word));
    const bitmap = {width:4,height:3,close:vi.fn()};
    vi.stubGlobal('document',{createElement:()=>({getContext:()=>({drawImage:vi.fn()})})});
    vi.stubGlobal('createImageBitmap',async()=>bitmap);
    try {
      const session = {
        width:4, height:3,
        async capture(){return new Blob([header],{type:'image/png'});},
        async click(point,signal){seen.push({receiver:this,point,signal});},
        async close(){},
      };
      await display.connect(browserSource(session));
      expect(await display.click({x:1,y:1})).toBe(true);
      expect(seen).toHaveLength(1);
      expect(seen[0].receiver).toBe(session);
      expect(seen[0].point).toEqual({x:3,y:0});
      expect(seen[0].signal).toBeInstanceOf(AbortSignal);
      expect(seen[0].signal.aborted).toBe(false);
      expect(bitmap.close).toHaveBeenCalledOnce();
    } finally {
      display.dispose();
      vi.unstubAllGlobals();
    }
    expect(seen[0].signal.aborted).toBe(true);
  });
});
