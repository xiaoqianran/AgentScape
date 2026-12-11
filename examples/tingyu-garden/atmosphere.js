// Bounded garden walkway: distances are measured on the actual 3D route.
export function createGardenRoute(T,bridge,rise){
  bridge.updateWorldMatrix(true,false);
  const points=[[0,0,11.7],[.2,0,9],[5,0,8],[9,0,5],[9,0,3],[8,0,2]].map(v=>new T.Vector3(...v));
  for(let i=0;i<=36;i++){const x=8.8-i*17.6/36;points.push(bridge.localToWorld(new T.Vector3(x,rise(x)+.12,0)));}
  points.push(new T.Vector3(-11.8,0,-2.5),new T.Vector3(-12,0,-4.2));
  const lengths=[0];for(let i=1;i<points.length;i++)lengths.push(lengths[i-1]+points[i].distanceTo(points[i-1]));
  const length=lengths.at(-1);
  const sample=distance=>{
    const d=T.MathUtils.clamp(Number.isFinite(distance)?distance:0,0,length);
    let i=1;while(i<lengths.length-1&&lengths[i]<d)i++;
    return points[i-1].clone().lerp(points[i],(d-lengths[i-1])/(lengths[i]-lengths[i-1]));
  };
  return {length,sample,heading(d){const at=T.MathUtils.clamp(Number.isFinite(d)?d:0,0,length);return sample(at+.8).sub(sample(at-.8)).normalize();}};
}

// A single GPU draw for the entire rain field. No per-drop objects or CPU updates.
export function createRain(T,count=2400){
  const positions=new Float32Array(count*6),phases=new Float32Array(count*2),offsets=new Float32Array(count*2);
  let seed=6319;const rand=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296};
  for(let i=0;i<count;i++){
    const x=(rand()-.5)*35,z=(rand()-.5)*28,y=rand()*12,p=rand();
    positions.set([x,y,z,x+.065,y,z+.02],i*6);phases.set([p,p],i*2);offsets.set([0,.43+p*.23],i*2);
  }
  const g=new T.BufferGeometry();g.setAttribute('position',new T.BufferAttribute(positions,3));g.setAttribute('phase',new T.BufferAttribute(phases,1));g.setAttribute('dropOffset',new T.BufferAttribute(offsets,1));
  const m=new T.ShaderMaterial({transparent:true,depthWrite:false,uniforms:{time:{value:0},opacity:{value:.34}},vertexShader:`
    attribute float phase;attribute float dropOffset;uniform float time;varying float alpha;
    void main(){vec3 p=position;p.y=mod(p.y-time*(7.+phase*3.),12.)+dropOffset;p.x+=sin(time*.7+phase*6.)*.25;alpha=smoothstep(0.,.6,p.y)*(1.-smoothstep(10.,12.,p.y));gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);}
  `,fragmentShader:`uniform float opacity;varying float alpha;void main(){gl_FragColor=vec4(.78,.84,.86,alpha*opacity);}`});
  const mesh=new T.LineSegments(g,m);mesh.name='GPU rain field';mesh.frustumCulled=false;mesh.layers.set(1);mesh.visible=false;
  return {mesh,update(t,enabled,night){m.uniforms.time.value=t;mesh.visible=enabled;m.uniforms.opacity.value=night?.42:.31;},dispose(){g.dispose();m.dispose();}};
}

// Koi are visible through the stylized opaque pond via an analytic surface shader,
// not separate physics objects. Positions are stable, deterministic and bounded.
export function koiPositions(T,time){
  return Array.from({length:6},(_,i)=>{
    const a=time*(.12+i*.014)+i*2.399963;
    const x=Math.cos(a)*(3.2+i*.45),y=Math.sin(a)*(1.7+i*.30);
    const heading=Math.atan2(Math.cos(a)*(1.7+i*.30),-Math.sin(a)*(3.2+i*.45));
    return new T.Vector4(x,y,heading,i%3);
  });
}
