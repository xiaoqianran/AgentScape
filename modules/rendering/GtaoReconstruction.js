import {Fn,If,float,vec2,textureSize,uv,uniform,reference,projectionDepth,getViewPosition,isBackgroundDepth} from 'three/tsl';

/**
 * Reconstruct the low-resolution native GTAO visibility on the full-size
 * G-buffer. AO texels use the same foreground depth gather as GTAONode.
 * Weight by bilinear footprint, view-space plane distance and normal
 * agreement; reject disoccluded geometry rather than smear AO over it.
 * No history, extra render target or reduction of GTAO's per-texel samples.
 */
export function createGtaoReconstruction({aoTexture,depthTexture,normalTexture,camera,radius,reversedDepth=false}){
  const near=reference('near','float',camera),far=reference('far','float',camera);
  const inverse=uniform(camera.projectionMatrixInverse);
  const depthAt=uv=>projectionDepth(depthTexture.sample(uv).r,near,far);
  const normalAt=uv=>{
    const n=normalTexture.sample(uv).rgb.toVar();
    return n.div(n.length().max(.0001));
  };
  const guideDepth=(uv,size)=>{
    // Match the native foreground 2x2 gather using explicit texel centres.
    // Three's WGSL builder can omit the sampler when the same depth texture
    // is sampled and gathered in one downstream material.
    const base=uv.mul(size).sub(.5).floor().toVar();
    const read=(x,y)=>depthTexture.sample(base.add(vec2(x,y)).clamp(vec2(0),size.sub(1)).add(.5).div(size)).r;
    const a=read(0,0),b=read(1,0),c=read(0,1),d=read(1,1);
    return projectionDepth(reversedDepth?a.max(b).max(c).max(d):a.min(b).min(c).min(d),near,far);
  };
  return Fn(()=>{
    const coord=uv().toVar(),size=vec2(textureSize(aoTexture,0)).toVar();
    const depthSize=vec2(textureSize(depthTexture,0)).toVar();
    const result=float(1).toVar();
    // A native-size pass must retain the original visibility without any
    // filtering. The branch also makes resolution changes allocation-free
    // at the graph level (only the native GTAO attachment is resized).
    If(size.x.equal(depthSize.x).and(size.y.equal(depthSize.y)),()=>{
      result.assign(aoTexture.sample(coord).r);
    }).Else(()=>{
      const depth=depthAt(coord).toVar();
      If(isBackgroundDepth(depth).not(),()=>{
        const position=getViewPosition(coord,depth,inverse).toVar(),normal=normalAt(coord).toVar();
        const tolerance=position.z.abs().mul(.0015).add(radius.mul(.035)).max(.012).toVar();
        const grid=coord.mul(size).sub(.5).toVar(),base=grid.floor().toVar(),fraction=grid.fract().toVar();
        const total=float(0).toVar(),weighted=float(0).toVar();
        for(const [x,y] of [[0,0],[1,0],[0,1],[1,1]]){
          const sampleUv=base.add(vec2(x,y)).clamp(vec2(0),size.sub(1)).add(.5).div(size).toVar();
          const sampleDepth=guideDepth(sampleUv,depthSize).toVar();
          If(isBackgroundDepth(sampleDepth).not(),()=>{
            const samplePosition=getViewPosition(sampleUv,sampleDepth,inverse).toVar();
            const sampleNormal=normalAt(sampleUv).toVar();
            const agreement=normal.dot(sampleNormal).clamp(0,1).toVar();
            const delta=samplePosition.sub(position).toVar();
            const plane=delta.dot(normal).abs().max(delta.dot(sampleNormal).abs()).div(tolerance).toVar();
            If(agreement.greaterThan(.65).and(plane.lessThan(4)),()=>{
              const bilinear=(x?fraction.x:fraction.x.oneMinus()).mul(y?fraction.y:fraction.y.oneMinus());
              const weight=bilinear.mul(agreement.pow(8)).div(plane.mul(plane).add(1)).toVar();
              weighted.addAssign(aoTexture.sample(sampleUv).r.mul(weight));total.addAssign(weight);
            });
          });
        }
        If(total.greaterThan(.02),()=>{result.assign(weighted.div(total).clamp(0,1));});
      });
    });
    return result;
  })();
}
