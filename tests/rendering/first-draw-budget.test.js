import {describe,expect,it} from 'vitest';
import {FirstDrawBudget} from '../../modules/rendering/spatial/FirstDrawBudget.js';

describe('cooperative first-draw budget',()=>{
  it('keeps hard limits, allows one oversize page and never starves valid pages',()=>{
    const b=new FirstDrawBudget({maxDraws:2,maxBytes:100});
    expect(b.admit(120)).toBe(true);
    expect(b.admit(1)).toBe(false);
    expect(b.frame).toEqual({admitted:1,estimatedUploadBytes:120,oversize:true});
    b.begin();expect(b.admit(50)).toBe(true);expect(b.admit(50)).toBe(true);
    expect(b.admit(1)).toBe(false);
    b.observe(100);expect(b.status().effectiveDraws).toBe(2);
  });
  it('backs off under load and recovers gradually only on measured admission frames',()=>{
    const b=new FirstDrawBudget({maxDraws:4,maxBytes:128,targetMs:8});
    b.admit(16);b.observe(20);b.observe(50);
    expect(b.status()).toMatchObject({effectiveDraws:2,effectiveBytes:64,samples:1,lastCpuMs:20});
    b.begin();b.observe(1);expect(b.status().samples).toBe(1);
    for(let i=0;i<3;i++){b.begin();b.admit(16);b.observe(2);}
    expect(b.status()).toMatchObject({effectiveDraws:3,effectiveBytes:96,samples:4});
    b.begin();b.admit(16);b.observe(30);
    b.begin();b.admit(64);b.observe(30);
    expect(b.status()).toMatchObject({effectiveDraws:1,effectiveBytes:32});
    b.begin();expect(b.admit(128)).toBe(true);expect(b.admit(1)).toBe(false);
  });
});
