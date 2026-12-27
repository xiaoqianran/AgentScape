import { RenderPipeline } from 'three/webgpu';
import { fxaa } from 'three/examples/jsm/tsl/display/FXAANode.js';
import { pass, mrt, output, normalView, positionView, screenCoordinate, uv, vec2, vec3, vec4, fwidth, mix, convertToTexture, renderOutput, textureSize } from 'three/tsl';

// Compare actual adjacent samples instead of 2x2 derivative blocks. Keep
// stroke width in screen pixels and filter the final paper image in sRGB.
export function createInkPass(renderer, scene, camera) {
  const layer = pass(scene, camera, { samples: 0 });
  layer.setMRT(mrt({ output, normal: normalView, eyeDistance: vec4(positionView.z.negate(), 0, 0, 1) }));
  const color = layer.getTextureNode('output');
  const normal = layer.getTextureNode('normal');
  const distance = layer.getTextureNode('eyeDistance');
  const coord = uv();
  const pixel = vec2(1).div(vec2(textureSize(normal)));
  const n = normal.sample(coord).xyz;
  const d = distance.sample(coord).r;
  const neighbor = offset => {
    const other = coord.add(offset.mul(pixel)).clamp(pixel.mul(.5), vec2(1).sub(pixel.mul(.5)));
    const nd = distance.sample(other).r;
    const nn = normal.sample(other).xyz;
    const depth = d.sub(nd).abs().div(d.abs().min(nd.abs()).max(.2)).smoothstep(.015,.075);
    const crease = n.sub(nn).length().smoothstep(.20,.65);
    return depth.max(crease);
  };
  const edge = neighbor(vec2(1,0)).max(neighbor(vec2(-1,0)))
    .max(neighbor(vec2(0,1))).max(neighbor(vec2(0,-1)));
  const light = color.rgb.dot(vec3(.213,.715,.072)).max(0).sqrt().clamp();
  const { x, y } = screenCoordinate;
  const stroke = phase => {
    const v = phase.sin();
    const aa = fwidth(v).mul(.45).clamp(.04,.45);
    return v.smoothstep(aa.negate().add(.76),aa.add(.76));
  };
  const hatch = stroke(x.add(y).mul(.7)).mul(light.smoothstep(.22,.68).oneMinus())
    .max(stroke(x.sub(y).mul(.77)).mul(light.smoothstep(.08,.35).oneMinus()));
  const grain = x.mul(13.7).add(y.mul(41.3)).sin().mul(.009);
  const tone = light.mul(5).round().div(5).mul(.78).add(.22)
    .mul(hatch.mul(.83).oneMinus()).add(grain).mul(edge.mul(.92).oneMinus()).clamp();
  const ink = vec4(mix(vec3(.009), vec3(.93,.91,.85), tone), color.a);
  const pipeline = new RenderPipeline(renderer);
  pipeline.outputColorTransform = false;
  const input = convertToTexture(renderOutput(ink),null,null,{depthBuffer:false});
  const filtered = fxaa(input);
  pipeline.outputNode = filtered;
  return { camera, render: () => pipeline.render(), dispose() { filtered.dispose(); input.dispose(); pipeline.dispose(); layer.dispose(); } };
}

