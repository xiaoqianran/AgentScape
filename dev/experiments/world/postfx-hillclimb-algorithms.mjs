// Rejected candidates are retained as isolated, reproducible experiments.
const apply=(source,edits)=>edits.reduce((s,[a,b])=>{if(s.split(a).length!==2)throw Error("BENCHMARK_BASELINE_CHANGED: "+a.slice(0,80));return s.replace(a,b);},source);

export const guideSource=source=>apply(source,[
  ["import {Fn,If,float,vec2,textureSize,uv,uniform,reference,projectionDepth,getViewPosition,isBackgroundDepth} from 'three/tsl';",
   "import {Fn,If,float,vec2,vec4,rtt,textureSize,uv,uniform,reference,projectionDepth,getViewPosition,isBackgroundDepth} from 'three/tsl';\nimport {FloatType,RedFormat,NearestFilter} from 'three';"],
  ["  const guideDepth=(uv,size)=>{",
   "  const foregroundDepth=(uv,size)=>{"],
  ["    return projectionDepth(reversedDepth?a.max(b).max(c).max(d):a.min(b).min(c).min(d),near,far);",
   "    return reversedDepth?a.max(b).max(c).max(d):a.min(b).min(c).min(d);"],
  ["  return Fn(()=>{\n    const coord=",
   "  const guide=rtt(Fn(()=>vec4(foregroundDepth(uv(),vec2(textureSize(depthTexture,0))),0,0,1))(),1,1,{type:FloatType,format:RedFormat,depthBuffer:false,minFilter:NearestFilter,magFilter:NearestFilter});\n  const visibility=Fn(()=>{\n    const coord="],
  ["const sampleDepth=guideDepth(sampleUv,depthSize).toVar();",
   "const sampleDepth=projectionDepth(guide.sample(sampleUv).r,near,far).toVar();"],
  ["  })();\n}",
   "  })();\n  return {visibility,guide};\n}"]
]);
export const guidePipeline=source=>apply(source,[
  ["    this.aoVisibility = null;\n    this.aoSize",
   "    this.aoVisibility = null;\n    this.guide = null;\n    this.aoSize"],
  ["      const visibility=(settings.resolutionScale",
   "      const reconstructed=(settings.resolutionScale"],
  ["        :aoTexture.r;\n      this.aoVisibility=visibility;",
   "        :null;\n      this.guide=reconstructed?.guide??null;\n      const visibility=reconstructed?.visibility??aoTexture.r;\n      this.aoVisibility=visibility;"],
  ["    this.clouds?.update(this.cloudSource);",
   "    if(this.guide){\n      const size=this.renderer.getDrawingBufferSize(this.aoSize),scale=this.aoNode.resolutionScale;\n      const w=Math.max(1,Math.round(size.x*scale)),h=Math.max(1,Math.round(size.y*scale));\n      this.guide.autoUpdate=scale<1;\n      if(scale<1&&(this.guide.renderTarget.width!==w||this.guide.renderTarget.height!==h))this.guide.setSize(w,h);\n      if(scale>=1)this.guide.textureNeedsUpdate=false;\n    }\n    this.clouds?.update(this.cloudSource);"],
  ["    this.aoVisibility = null;\n    this.bloomNode",
   "    this.aoVisibility = null;\n    this.guide?.dispose();this.guide=null;\n    this.bloomNode"]
]);
export const cloudSkipSource=source=>apply(source,[
  ["        const noise=mx_noise_float(q).mul(.42).add(mx_noise_float(q.mul(2.13)).mul(.12)).add(.5);\n        const cutoff=float(1).sub(u.coverage);\n        const extinction=smoothstep(cutoff,cutoff.add(.24),noise).mul(profile).mul(u.density);\n",
   "        const primary=mx_noise_float(q).mul(.42).toVar();\n        const cutoff=float(1).sub(u.coverage);\n        const covered=float(0).toVar();\n        // 3D MaterialX gradients use two signed unit axes; quintic\n        // interpolation bounds the weighted absolute 3-axis distance\n        // by 1.5, then scales by .982. Include a conservative FP margin.\n        const fineBound=.181;\n        const center=primary.add(.5).toVar();\n        If(center.sub(fineBound).greaterThanEqual(cutoff.add(.24)),()=>{covered.assign(1);})\n        .ElseIf(center.add(fineBound).greaterThan(cutoff),()=>{\n          const noise=primary.add(mx_noise_float(q.mul(2.13)).mul(.12)).add(.5);\n          covered.assign(smoothstep(cutoff,cutoff.add(.24),noise));\n        });\n        const extinction=covered.mul(profile).mul(u.density);\n"]
]);
