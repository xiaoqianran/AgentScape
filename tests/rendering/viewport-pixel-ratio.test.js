import { afterEach, describe, expect, it, vi } from 'vitest';
import { LAB_PIXEL_BUDGET, WORLD_PIXEL_BUDGET, viewportPixelRatio } from '../../modules/rendering/viewportPixelRatio.js';
import { resizeObservatoryRenderer } from '../../apps/observatory/visual/RendererQuality.js';

afterEach(() => vi.unstubAllGlobals());

describe('viewport pixel budget', () => {
  it.each([[1920,1080,1,1],[2560,1440,1,1],[3840,2160,1,1],[1920,1080,2,2],
    [7680,4320,1,0.5],[400,800,3,3],[3840,2160,2,1]])(
    'world %ix%i at DPR %s resolves to %s', (width,height,dpr,expected) => {
      vi.stubGlobal('devicePixelRatio',dpr);
      const actual=viewportPixelRatio(width,height);
      expect(actual).toBeCloseTo(expected);
      expect(width*height*actual*actual).toBeLessThanOrEqual(WORLD_PIXEL_BUDGET+1e-6);
    }
  );
  it('keeps observatory laboratories at their existing lower budget', () => {
    vi.stubGlobal('devicePixelRatio',2);
    const renderer={getPixelRatio:()=>2,setPixelRatio:vi.fn(),setSize:vi.fn()};
    const camera={updateProjectionMatrix:vi.fn()};
    expect(resizeObservatoryRenderer({renderer,camera,viewport:{clientWidth:3840,clientHeight:2160}}))
      .toMatchObject({pixelRatio:0.5});
    expect(viewportPixelRatio(3840,2160,LAB_PIXEL_BUDGET)).toBe(0.5);
  });
});
