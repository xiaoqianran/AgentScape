import { afterEach, describe, expect, it, vi } from 'vitest';
import { LAB_PIXEL_BUDGET, viewportPixelRatio, worldPixelRatio, drawingBufferLimits, resizeDrawingBuffer } from '../../modules/rendering/viewportPixelRatio.js';
import { resizeObservatoryRenderer } from '../../apps/observatory/visual/RendererQuality.js';

afterEach(() => vi.unstubAllGlobals());

describe('viewport pixel policy', () => {
  it.each([[1920,1080,1],[2560,1440,1],[3840,2160,1],[1920,1080,2],
    [7680,4320,1],[400,800,3],[3840,2160,2]])(
    'native world %ix%i at DPR %s', (width,height,dpr) => {
      vi.stubGlobal('devicePixelRatio',dpr);
      expect(viewportPixelRatio(width,height)).toBe(dpr);
      expect(worldPixelRatio(width,height,1,{width:16384,height:16384})).toBe(dpr);
    }
  );
  it('only clips to real hardware dimensions and permits explicit supersampling', () => {
    vi.stubGlobal('devicePixelRatio',2);
    const limits=drawingBufferLimits({backend:{device:{limits:{maxTextureDimension2D:8192}}}});
    expect(limits).toEqual({width:8192,height:8192});
    expect(worldPixelRatio(7680,4320,1,limits)).toBeCloseTo(8192/7680);
    expect(worldPixelRatio(1920,1080,1.5,limits)).toBe(3);
    expect(worldPixelRatio(1920,1080,.5,limits)).toBe(1);
  });
  it('uses the smallest WebGL attachment and viewport limit', () => {
    const gl={MAX_TEXTURE_SIZE:1,MAX_RENDERBUFFER_SIZE:2,MAX_VIEWPORT_DIMS:3,
      getParameter:vi.fn(id=>({1:16384,2:8192,3:[4096,8192]})[id])};
    expect(drawingBufferLimits({backend:{gl}})).toEqual({width:4096,height:8192});
  });
  it('resizes the drawing buffer atomically on real Three renderers', () => {
    const renderer={setDrawingBufferSize:vi.fn(),setPixelRatio:vi.fn(),setSize:vi.fn()};
    resizeDrawingBuffer(renderer,3840,2160,2);
    expect(renderer.setDrawingBufferSize).toHaveBeenCalledWith(3840,2160,2);
    expect(renderer.setPixelRatio).not.toHaveBeenCalled();
    expect(renderer.setSize).not.toHaveBeenCalled();
  });
  it('keeps observatory laboratories at their existing lower budget', () => {
    vi.stubGlobal('devicePixelRatio',2);
    const renderer={getPixelRatio:()=>2,setPixelRatio:vi.fn(),setSize:vi.fn()};
    const camera={updateProjectionMatrix:vi.fn()};
    expect(resizeObservatoryRenderer({renderer,camera,viewport:{clientWidth:3840,clientHeight:2160}}))
      .toMatchObject({pixelRatio:0.5});
    expect(viewportPixelRatio(3840,2160,LAB_PIXEL_BUDGET)).toBe(0.5);
  });
});
