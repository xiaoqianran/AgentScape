import {batchStaticMeshes,surfaceTexture,leafCluster,createPondReflection} from './visual.js';
export function createProject({THREE:T,container,state}) {
  const scene=new T.Scene();
  const camera=new T.PerspectiveCamera(42,1,.1,180);
  const renderer=container?new T.WebGLRenderer({antialias:true}):{render(){},dispose(){},extensions:{has:()=>false}};
  const settings={night:false,lanterns:true,ripples:true,...state};
  if(container){
    renderer.setPixelRatio(Math.min(devicePixelRatio,1.75));
    renderer.shadowMap.enabled=true;renderer.shadowMap.type=T.PCFSoftShadowMap;renderer.shadowMap.autoUpdate=false;renderer.shadowMap.needsUpdate=true;
    renderer.toneMapping=T.ACESFilmicToneMapping;renderer.toneMappingExposure=1.12;
    container.appendChild(renderer.domElement);
  }
  let seed=76123;
  const rand=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296};
  const mat=(color,roughness=.85)=>new T.MeshStandardMaterial({color,roughness});
  const plaster=mat(0xece4cf),tile=mat(0x3f4141),tileEdge=mat(0x64625e),wood=mat(0x684132),redWood=mat(0x874b39),stone=mat(0xa6a29a),paleStone=mat(0xc8c0ad),soil=mat(0x827c65),bark=mat(0x5c4b39),grass=mat(0x9c9b6d);
  const greens=[0x88965b,0x647e54,0xa2a46a,0x52694c,0xb7ae73].map(c=>mat(c));
  const reds=[0x9f473b,0xc86b42,0xd89151,0x783c36].map(c=>mat(c));
  const stones=[0xa8a69b,0x8e908a,0xbdb8a8,0x777e78].map(c=>mat(c));
  const textures=[surfaceTexture(T,0),surfaceTexture(T,1),surfaceTexture(T,2)];
  for(const m of [plaster,stone,paleStone,...stones]){m.map=textures[0];m.bumpMap=textures[0];m.bumpScale=.025;}
  for(const m of [tile,tileEdge,soil,grass]){m.map=textures[1];}
  for(const m of [wood,redWood,bark]){m.map=textures[2];m.bumpMap=textures[2];m.bumpScale=.015;}
  for(const m of [...greens,...reds])m.side=T.DoubleSide;
  const glow=new T.MeshStandardMaterial({color:0xffd196,emissive:0xffa553,emissiveIntensity:0.5,roughness:.65});
  const group=(name,x=0,y=0,z=0,parent=scene)=>{const g=new T.Group();g.name=name;g.position.set(x,y,z);parent.add(g);return g};
  const mesh=(g,geo,m,x=0,y=0,z=0)=>{const o=new T.Mesh(geo,m);o.position.set(x,y,z);o.castShadow=true;o.receiveShadow=true;g.add(o);return o};
  const box=(g,w,h,d,x,y,z,m)=>mesh(g,new T.BoxGeometry(w,h,d),m,x,y,z);
  const cylinder=(g,a,b,h,x,y,z,m,n=12)=>mesh(g,new T.CylinderGeometry(a,b,h,n),m,x,y,z);
  const sphere=(g,r,x,y,z,m,sx=1,sy=1,sz=1)=>{const o=mesh(g,new T.IcosahedronGeometry(r,1),m,x,y,z);o.scale.set(sx,sy,sz);return o};
  const beam=(g,a,b,r,m)=>{const va=new T.Vector3(...a),vb=new T.Vector3(...b),d=vb.clone().sub(va);const o=cylinder(g,r,r,d.length(),...va.clone().add(vb).multiplyScalar(.5).toArray(),m,8);o.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),d.normalize());return o};
  const staticMeshes=[];
  const base=group('Garden grounds');staticMeshes.push(box(base,35,.65,28,0,-.65,0,soil));
  box(base,34.8,.15,27.8,0,-.24,0,grass);
  const pond=group('Lotus pond',-1.8,-.12,.1);
  const pondShape=new T.Shape();const boundary=[];
  for(let i=0;i<80;i++){const a=i/80*Math.PI*2;const r=1+.075*Math.sin(3*a)+.045*Math.cos(5*a);const x=8.4*r*Math.cos(a),z=5.6*r*Math.sin(a);boundary.push([x,z]);i?pondShape.lineTo(x,-z):pondShape.moveTo(x,-z)}
  pondShape.closePath();
  const waterMaterial=new T.ShaderMaterial({
    uniforms:{time:{value:0},night:{value:0},ripple:{value:1},reflectionMap:{value:null},reflectionMatrix:{value:new T.Matrix4()},reflectionReady:{value:0}},
    vertexShader:`varying vec2 vP; varying vec3 vWorld; varying vec4 vReflect;
      uniform mat4 reflectionMatrix;
      void main(){vP=position.xy;vec4 world=modelMatrix*vec4(position,1.);vWorld=world.xyz;vReflect=reflectionMatrix*world;gl_Position=projectionMatrix*viewMatrix*world;}`,
    fragmentShader:`varying vec2 vP; varying vec3 vWorld; varying vec4 vReflect;
      uniform float time,night,ripple,reflectionReady;uniform sampler2D reflectionMap;
      void main(){vec2 p=vP;float t=time*ripple;
      float a=p.x*2.8+p.y*1.3+t*.85,b=p.y*4.1-p.x*1.4-t*.61,c=p.x*7.2+p.y*4.8+t*.41;
      vec2 distortion=vec2(cos(a)+.45*cos(c),sin(b)+.35*sin(c))*.004*ripple;
      vec2 uv=clamp(vReflect.xy/max(vReflect.w,.0001)+distortion,vec2(.002),vec2(.998));
      vec3 reflection=texture2D(reflectionMap,uv).rgb;
      vec3 N=normalize(vec3(distortion.x*15.,1.,distortion.y*15.));
      float fresnel=.18+.72*pow(1.-clamp(dot(normalize(cameraPosition-vWorld),N),0.,1.),3.);
      vec3 deep=mix(vec3(.055,.14,.12),vec3(.018,.033,.058),night);
      vec3 sky=mix(vec3(.48,.42,.31),vec3(.08,.09,.16),night);
      vec3 color=mix(deep,mix(sky,reflection,reflectionReady),fresnel*reflectionReady+.10);
      float highlight=pow(.5+.5*sin(c+sin(a)*.8),24.)*.025*ripple;
      color+=highlight*mix(vec3(.95,.78,.51),vec3(.42,.52,.78),night);
      gl_FragColor=vec4(color,1.);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      }`
  });
  const water=mesh(pond,new T.ShapeGeometry(pondShape,24),waterMaterial);water.name='Reflective lotus pond';water.rotation.x=-Math.PI/2;water.position.y=.18;water.castShadow=false;water.receiveShadow=false;
  const reflection=container?createPondReflection(T,renderer,water,waterMaterial.uniforms):null;
  let runtimeWorld,lastRevision=-1;
  for(let i=0;i<boundary.length;i++){const [x,z]=boundary[i];const s=sphere(pond,.39+rand()*.25,x,.24,z,stones[i%4],1.3,.65,.9);s.rotation.y=rand()*6.28;}
  // Roof geometry: curved eaves and raised corner tips, with individual tile ribs.
  function roof(g,w,d,y,h){
    const roofGroup=group('Curved tiled roof',0,y,0,g);
    for(const side of [-1,1]){
      const point=(u,v)=>[u*w/2,h*(1-v)*(1-v)+.38*Math.pow(Math.abs(u),5)*v*v,side*v*d/2];
      const verts=[],idx=[];const nx=32,nz=12;
      for(let j=0;j<=nz;j++)for(let i=0;i<=nx;i++)verts.push(...point(i/nx*2-1,j/nz));
      for(let j=0;j<nz;j++)for(let i=0;i<nx;i++){const a=j*(nx+1)+i,b=a+nx+1;idx.push(a,b,a+1,a+1,b,b+1)}
      const geo=new T.BufferGeometry();geo.setAttribute('position',new T.Float32BufferAttribute(verts,3));geo.setIndex(idx);geo.computeVertexNormals();
      const roofMat=tile.clone();roofMat.side=T.DoubleSide;mesh(roofGroup,geo,roofMat);
      for(let i=0;i<=Math.ceil(w/.28);i++){const u=i/Math.ceil(w/.28)*2-1;const points=Array.from({length:13},(_,j)=>{const [x,y,z]=point(u,j/12);return new T.Vector3(x,y+.045,z)});mesh(roofGroup,new T.TubeGeometry(new T.CatmullRomCurve3(points),12,.035,5,false),i%5===0?tileEdge:tile);}
      for(let i=0;i<24;i++)beam(roofGroup,point(i/12-1,1),point((i+1)/12-1,1),.075,tileEdge);
    }
    beam(roofGroup,[-w/2,h+.09,0],[w/2,h+.09,0],.14,tileEdge);
    for(const s of [-1,1])beam(roofGroup,[s*w/2,h+.08,0],[s*(w/2+.32),h+.42,0],.10,tile);
    return roofGroup;
  }
  function pavilion(name,x,z,w,d,yaw=0){
    const g=group(name,x,0,z);g.rotation.y=yaw;
    staticMeshes.push(box(g,w+.65,.35,d+.65,0,.1,0,paleStone));
    box(g,w+.15,.12,d+.15,0,.32,0,wood);
    for(const a of [-1,1])for(const b of [-1,1]){
      cylinder(g,.13,.16,2.7,a*(w/2-.25),1.7,b*(d/2-.25),redWood);
      cylinder(g,.23,.27,.22,a*(w/2-.25),.45,b*(d/2-.25),stone);
    }
    for(const z of [-d/2+.25,d/2-.25]){
      box(g,w,.19,.18,0,3.03,z,wood);
      for(let i=0;i<9;i++)box(g,.055,.52,.10,-w/2+.35+i*(w-.7)/8,2.78,z,redWood);
      box(g,w,.10,.13,0,2.51,z,wood);
      for(let i=0;i<8;i++){const x=-w/2+.42+i*(w-.84)/7;const a=box(g,.24,.24,.075,x,2.79,z+.025,wood);a.rotation.z=Math.PI/4;const b=box(g,.15,.15,.085,x,2.79,z+.04,redWood);b.rotation.z=Math.PI/4;}
    }
    for(const x of [-w/2+.25,w/2-.25]){
      box(g,.18,.20,d,x,3.03,0,wood);
      box(g,.12,.11,d,x,1.1,0,redWood);
      for(let i=0;i<7;i++)box(g,.08,.65,.07,x,.76,-d/2+.32+i*(d-.64)/6,wood);
      box(g,.45,.12,d-.45,x*.78,.65,0,wood);
    }
    for(const x of [-w/2+.25,w/2-.25])for(const z of [-d/2+.25,d/2-.25]){
      box(g,.52,.14,.47,x,2.97,z,wood);box(g,.36,.14,.34,x,2.83,z,redWood);
      for(const a of [-1,1]){beam(g,[x,2.53,z],[x+a*.44,2.97,z],.065,wood);beam(g,[x,2.53,z],[x,2.97,z+a*.44],.065,wood);}
    }
    roof(g,w+1.35,d+1.35,3.15,1.08);
    return g;
  }
  const pavilionA=pavilion('Waterside pavilion',4.8,-5.3,4.8,3.7,.08);
  const pavilionB=pavilion('Listening pavilion',-11.4,3.1,3.6,3.2,Math.PI/2);
  // White perimeter walls with cap tiles and decorative lattice openings.
  const walls=group('Garden enclosure');
  function wallSegment(x,z,length,yaw=0,openings=[]){
    const g=group('White wall',x,0,z,walls);g.rotation.y=yaw;
    if(!openings.length)box(g,length,2.35,.28,0,1.175,0,plaster);
    else{
      box(g,length,.68,.28,0,.34,0,plaster);box(g,length,.48,.28,0,2.11,0,plaster);
      let left=-length/2;
      for(const x of openings){
        const edge=x-.72;box(g,edge-left,1.19,.28,(left+edge)/2,1.275,0,plaster);left=x+.72;
        for(const y of [.68,1.87])box(g,1.58,.11,.34,x,y,0,stone);
        for(const a of [-1,1])box(g,.12,1.19,.34,x+a*.72,1.275,0,stone);
        for(let j=-2;j<=2;j++){box(g,.045,1.12,.1,x+j*.23,1.275,0,wood);box(g,1.33,.045,.1,x,1.275+j*.18,0,wood);}
        const d=box(g,.5,.5,.1,x,1.275,.01,redWood);d.rotation.z=Math.PI/4;
      }
      box(g,length/2-left,1.19,.28,(length/2+left)/2,1.275,0,plaster);
    }
    box(g,length+.1,.19,.46,0,2.36,0,tile);
    for(let i=0;i<Math.ceil(length/.28);i++)box(g,.25,.10,.53,-length/2+.14+i*.28,2.48,0,tileEdge);
    box(g,length,.22,.38,0,.11,0,stone);
  }
  wallSegment(0,-12.6,32,0,[-8,0,8]);wallSegment(-16,-1.8,21,Math.PI/2);wallSegment(16,-1.8,21,Math.PI/2);
  wallSegment(-9.03,12.5,13.94);wallSegment(9.03,12.5,13.94);
  const gate=group('Moon gate',0,0,12.5);
  // Ring-shaped masonry surrounds a genuinely open circular doorway.
  const ringShape=new T.Shape();ringShape.absarc(0,0,1.95,0,Math.PI*2,false);
  const hole=new T.Path();hole.absarc(0,0,1.43,0,Math.PI*2,true);ringShape.holes.push(hole);
  mesh(gate,new T.ExtrudeGeometry(ringShape,{depth:.38,bevelEnabled:true,bevelSize:.045,bevelThickness:.045,bevelSegments:2,curveSegments:48}),plaster,0,1.72,-.19);
  const rim=mesh(gate,new T.TorusGeometry(1.45,.09,10,64),stone,0,1.72,.22);rim.castShadow=true;
  box(gate,3.1,.16,.9,0,.03,0,stone);roof(gate,4.5,1.45,3.72,.55);
  // Arched stone bridge: deck segments, stone balustrades and solid rail posts.
  const bridge=group('Arched stone bridge',-2.2,0,.6);bridge.rotation.y=-.13;
  const rise=x=>.12+1.25*Math.max(0,1-(x/8.8)**2);
  for(let i=0;i<52;i++){
    const x=-8.67+i*.34,y=rise(x);
    const step=box(bridge,.36,.22,1.65,x,y,0,stones[i%3]);step.rotation.z=Math.atan(-2.5*x/(8.8*8.8));
    if(i%3===0)for(const z of [-.86,.86]){box(bridge,.16,.61,.18,x,y+.36,z,paleStone);box(bridge,.24,.10,.25,x,y+.69,z,stone);}
    if(i<51)for(const z of [-.86,.86])beam(bridge,[x,y+.57,z],[x+.34,rise(x+.34)+.57,z],.07,stone);
  }
  // Continuous masonry arch fascia beneath the stone deck.
  const archShape=new T.Shape();
  archShape.moveTo(-8.8,.02);
  for(let i=0;i<=52;i++){const x=-8.8+i*17.6/52;archShape.lineTo(x,rise(x)-.08);}
  for(let i=52;i>=0;i--){const x=-8.8+i*17.6/52;archShape.lineTo(x,Math.max(.02,rise(x)-.42));}
  archShape.closePath();
  for(const z of [-.83,.69])mesh(bridge,new T.ExtrudeGeometry(archShape,{depth:.14,bevelEnabled:false}),stone,0,0,z);
  // Winding paths with individually placed irregular flagstones.
  const paths=group('Winding paths');
  function path(points,width){
    const curve=new T.CatmullRomCurve3(points.map(([x,z])=>new T.Vector3(x,.02,z)));
    const len=curve.getLength(),n=Math.ceil(len/.52);
    for(let i=0;i<=n;i++){const p=curve.getPointAt(i/n),t=curve.getTangentAt(i/n),yaw=Math.atan2(t.x,t.z);
      for(let j=-1;j<=1;j++){const o=box(paths,width/3-.025,.09,.49,p.x+Math.cos(yaw)*j*width/3,.015,p.z-Math.sin(yaw)*j*width/3,stones[(i+j+4)%4]);o.rotation.y=yaw+(rand()-.5)*.10;}
    }
  }
  path([[0,12],[.2,9],[5,8],[9,5],[10,-1],[6,-5]],2.1);
  path([[0,9],[-6,8],[-10,6],[-11,3],[-12,-2],[-10,-7],[0,-9],[6,-7]],1.7);
  path([[-11.8,1],[-11,.1]],1.6);path([[6.5,1.8],[8,2],[9,3]],1.6);
  // Sculptural rockery with natural fractured silhouettes.
  const rockery=group('Taihu rockery',-10.4,0,-7);
  for(let i=0;i<28;i++){const a=rand()*Math.PI*2,r=rand()*2.5;const o=sphere(rockery,.65+rand()*.8,Math.cos(a)*r,.4+rand()*1.3,Math.sin(a)*r,stones[i%4],.65+rand()*.7,1+rand()*1.4,.65+rand()*.5);o.rotation.set(rand()*.5,rand()*6.28,rand()*.5);}
  // Instanced foliage clusters preserve a rich silhouette without per-leaf draw calls.
  const trees=group('Maples and garden trees');
  const leafGeo=leafCluster(T),mapleGeo=leafCluster(T,true);
  function tree(x,z,h,palette){
    const g=group('Tree',x,0,z,trees);const tip=[.25,h*.66,.12];
    beam(g,[0,0,0],tip,h*.045,bark);
    const clusters=[];
    for(let i=0;i<8;i++){const a=i*2.39996,r=h*(.16+rand()*.18),y=h*(.58+rand()*.34),end=[Math.cos(a)*r,y,Math.sin(a)*r];beam(g,[0,h*.35,0],end,h*.016,bark);clusters.push(end);}
    const dummy=new T.Object3D();
    palette.forEach((m,k)=>{const leaves=new T.InstancedMesh(palette===reds?mapleGeo:leafGeo,m,74);let n=0;for(let i=0;i<74;i++){
      const c=clusters[(i+k*3)%clusters.length],a=rand()*6.28,r=h*.15*Math.sqrt(rand());dummy.position.set(c[0]+Math.cos(a)*r,c[1]+(rand()-.5)*h*.19,c[2]+Math.sin(a)*r);
      const s=h*(.09+rand()*.10);dummy.scale.set(s*1.5,s*.75,s*1.2);dummy.rotation.set(rand()*3,rand()*6,rand()*3);dummy.updateMatrix();leaves.setMatrixAt(n++,dummy.matrix);}
      leaves.castShadow=true;leaves.receiveShadow=true;g.add(leaves);});
  }
  for(const [x,z,h] of [[-13,8,5.5],[-8,10,4.7],[9,10,5],[12,-7,5.8],[-7,-10,6],[-13,-5,4.9],[13,3,5]])tree(x,z,h,greens);
  tree(7.5,5.3,5.1,reds);tree(-6.5,-6.2,4.4,reds);tree(12.5,8.8,4.5,reds);
  const bamboo=group('Bamboo grove',13,0,-2.8);
  for(let i=0;i<38;i++){const x=(rand()-.5)*3.2,z=(rand()-.5)*5,h=3+rand()*2.6;const stem=group('Bamboo',x,0,z,bamboo);stem.rotation.z=(rand()-.5)*.16;cylinder(stem,.035,.06,h,0,h/2,0,greens[i%5],7);
    for(let j=1;j<6;j++){const y=h*j/6;cylinder(stem,.064,.064,.045,0,y,0,greens[2],7);const a=j*2.4+i;beam(stem,[0,y,0],[Math.cos(a)*.46,y+.31,Math.sin(a)*.46],.018,greens[1]);for(let k=0;k<3;k++){const o=sphere(stem,.23,Math.cos(a)*(.38+k*.11),y+.26+k*.07,Math.sin(a)*(.38+k*.11),greens[(i+k)%5],1.4,.15,.42);o.rotation.y=-a;}}
  }
  // Lotus leaves and pink flowers.
  const lotus=group('Lotus flowers',0,0,0,pond);const lotusGreen=mat(0x81934f),pink=mat(0xe5a6ae),ivory=mat(0xf5ded3);
  for(let i=0;i<36;i++){const a=rand()*6.28,r=.45+rand()*.43,x=Math.cos(a)*8*r,z=Math.sin(a)*5*r;if(Math.abs(z-.6)<1.15)continue;
    const leaf=mesh(lotus,new T.CircleGeometry(.24+rand()*.24,18,0,Math.PI*1.86),lotusGreen,x,.21,z);leaf.rotation.x=-Math.PI/2;leaf.rotation.z=rand()*6.28;
    if(i%3===0){cylinder(lotus,.02,.025,.38,x,.40,z,lotusGreen);for(let k=0;k<9;k++){const b=k*6.28/9;const petal=sphere(lotus,.15,x+Math.cos(b)*.12,.64,z+Math.sin(b)*.12,k%2?pink:ivory,.53,1.2,.55);petal.rotation.z=Math.sin(b)*.55;}sphere(lotus,.07,x,.65,z,mat(0xe0b755));}
  }
  // Low ground cover in deliberately placed beds, clear of the winding paths.
  const groundcover=group('Ground cover');
  const tufts=new T.InstancedMesh(leafCluster(T),greens[2],420),dummy=new T.Object3D();
  const beds=[[-13,-9],[-7,11],[11,9],[13,-8],[-13,5],[7,-10]];
  for(let i=0;i<420;i++){const [x,z]=beds[i%beds.length],a=rand()*6.28,r=Math.sqrt(rand())*1.65;dummy.position.set(x+Math.cos(a)*r,.12,z+Math.sin(a)*r);const k=.18+rand()*.32;dummy.scale.set(k,k*.8,k);dummy.rotation.set(0,rand()*6.28,0);dummy.updateMatrix();tufts.setMatrixAt(i,dummy.matrix);}
  tufts.castShadow=true;tufts.receiveShadow=true;groundcover.add(tufts);
  const lanternGroup=group('Garden lanterns');const lamps=[];
  for(const [x,z] of [[-4,9],[4,9],[8,5],[-10,5],[-10,-3],[6,-7],[10,-2],[-6,-8]]){
    const g=group('Stone lantern',x,0,z,lanternGroup);
    cylinder(g,.26,.38,.22,0,.11,0,stone);cylinder(g,.10,.15,.69,0,.55,0,stone);
    box(g,.53,.11,.53,0,.93,0,stone);box(g,.34,.38,.34,0,1.15,0,glow);
    for(const a of [-1,1])for(const b of [-1,1])box(g,.07,.45,.07,a*.21,1.15,b*.21,wood);
    cylinder(g,.04,.43,.24,0,1.49,0,tile,4).rotation.y=Math.PI/4;
    const l=new T.PointLight(0xffb46a,0,4,2);l.position.y=1.2;g.add(l);lamps.push(l);
  }
  const sun=new T.DirectionalLight(0xffedce,2.5);sun.position.set(-19,19,12);sun.castShadow=true;sun.shadow.mapSize.set(2048,2048);Object.assign(sun.shadow.camera,{left:-22,right:22,top:21,bottom:-21,near:.5,far:80});sun.shadow.normalBias=.07;scene.add(sun);
  const hemi=new T.HemisphereLight(0xfff1de,0x827f65,1.38);scene.add(hemi);
  const fill=new T.DirectionalLight(0xffe5cc,.48);fill.position.set(14,10,-9);scene.add(fill);
  const excluded=new Set([...staticMeshes,water]);
  for(const root of [base,pavilionA,pavilionB,walls,gate,bridge,paths,rockery,trees,bamboo,lotus,lanternGroup])batchStaticMeshes(T,root,excluded);
  const apply=()=>{scene.background=new T.Color(settings.night?0x34354b:0xe7ddca);scene.fog=new T.FogExp2(scene.background,settings.night?.014:.009);sun.intensity=settings.night?.32:2.65;sun.color.set(settings.night?0xb7c9ec:0xffedce);hemi.intensity=settings.night?.72:1.38;fill.intensity=settings.night?.15:.48;glow.emissiveIntensity=settings.lanterns?(settings.night?2.6:.5):0;lamps.forEach(l=>l.intensity=settings.lanterns?(settings.night?10:0):0);waterMaterial.uniforms.night.value=Number(settings.night);waterMaterial.uniforms.ripple.value=Number(settings.ripples);reflection?.invalidate();if(container)renderer.shadowMap.needsUpdate=true;};apply();
  let yaw=.42,pitch=.57,dist=39;const look=new T.Vector3(0,1,0);
  const view=()=>{camera.position.set(look.x+dist*Math.sin(yaw)*Math.cos(pitch),look.y+dist*Math.sin(pitch),look.z+dist*Math.cos(yaw)*Math.cos(pitch));camera.lookAt(look);};view();
  const resize=()=>{if(container){const w=container.clientWidth||1000,h=container.clientHeight||700;renderer.setSize(w,h);camera.aspect=w/h;camera.updateProjectionMatrix();}};
  const ro=container?new ResizeObserver(resize):null;ro?.observe(container);resize();
  const el=renderer.domElement;let drag=null;
  const down=e=>{drag=[e.clientX,e.clientY];el.setPointerCapture?.(e.pointerId)};
  const move=e=>{if(!drag)return;yaw-=(e.clientX-drag[0])*.006;pitch=Math.max(.15,Math.min(1.4,pitch+(e.clientY-drag[1])*.005));drag=[e.clientX,e.clientY];view()};
  const up=()=>{drag=null};const wheel=e=>{e.preventDefault();dist=Math.max(12,Math.min(68,dist+e.deltaY*.025));view()};
  const listeners={pointerdown:down,pointermove:move,pointerup:up,pointercancel:up,wheel};
  if(el){el.style.touchAction='none';for(const [name,fn] of Object.entries(listeners))el.addEventListener(name,fn,{passive:false});}
  return {scene,camera,renderer,staticMeshes,
    setup({scene:api,world}){
      runtimeWorld=world;
      const entities=[['pavilion','水榭',pavilionA],['listening_pavilion','听雨亭',pavilionB],['bridge','石拱桥',bridge],['moon_gate','月洞门',gate],['rockery','太湖石假山',rockery],['bamboo','竹林',bamboo],['lotus','荷花',lotus]];
      for(const [id,label,object] of entities){api.registerEntity({id,label,object,read:()=>({label,exists:true})});api.registerEditable({id,label,object,properties:['position','quaternion','scale','visible']});}
      for(const [id,label,object,key,name] of [['lighting','日夜照明',base,'night','set_night'],['lanterns','园林灯笼',lanternGroup,'lanterns','set_enabled'],['pond','荷塘水面',pond,'ripples','set_ripples']]){
        api.registerEntity({id,label,object,read:()=>({enabled:settings[key]})});
        api.registerAction({target:id,name,description:'设置'+label,parameters:{type:'object',properties:{enabled:{type:'boolean'}},required:['enabled'],additionalProperties:false},execute({enabled}){settings[key]=enabled;apply();return {enabled}},verify({after,args}){return {verified:after.enabled===args.enabled}}});
      }
    },
    update({timestamp}){waterMaterial.uniforms.time.value=timestamp*.001;},
    // User-added simulated objects may move without a revision change. Recompute while present.
    render(){if(runtimeWorld&&(lastRevision!==runtimeWorld.revision||runtimeWorld.store.size>0)){lastRevision=runtimeWorld.revision;reflection?.invalidate();if(container)renderer.shadowMap.needsUpdate=true;}reflection?.render(scene,camera);renderer.render(scene,camera);},
    serialize(){return {...settings}},restore(saved){Object.assign(settings,saved||{});apply()},
    dispose(){ro?.disconnect();if(el)for(const [name,fn] of Object.entries(listeners))el.removeEventListener(name,fn);const geos=new Set(),mats=new Set();scene.traverse(o=>{if(o.geometry)geos.add(o.geometry);if(o.material)mats.add(o.material);if(o.isInstancedMesh)o.dispose();});geos.forEach(g=>g.dispose());mats.forEach(m=>m.dispose());sun.shadow.dispose();reflection?.dispose();textures.forEach(t=>t.dispose());renderer.dispose();}
  };
}
