export async function createProject({ THREE, container, state }) {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(55, 1, 0.1, 100);
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  const gl = renderer.getContext();
  const viewport = gl.getParameter(gl.MAX_VIEWPORT_DIMS);
  const attachmentLimit = Math.min(renderer.capabilities.maxTextureSize, gl.getParameter(gl.MAX_RENDERBUFFER_SIZE));
  renderer.domElement.style.width = '100%';
  renderer.domElement.style.height = '100%';
  container.appendChild(renderer.domElement);

  const T=THREE, P=Math.PI, {cos,sin}=Math;
  let seed=547, time=0;
  const rnd=()=> (seed=seed*16807%2147483647)/2147483647;
  const sand=0xffdb9b, salt=0xfff4d0, brass=0xffad38, copper=0xcf6238, teal=0x088980, ink=0x183551, wood=0x834031, dark=0x422835;
  const materials=new Map(), shapes=new Map();
  function group(parent,name,x=0,y=0,z=0){
    const g=new T.Group();g.name=name;g.position.set(x,y,z);parent.add(g);return g;
  }
  function mesh(g,key,build,c,x,y,z,w,h,d,rx=0,ry=0,rz=0){
    if(!shapes.has(key))shapes.set(key,build());
    if(!materials.has(c))materials.set(c,new T.MeshStandardMaterial({color:c,flatShading:true,side:T.DoubleSide,roughness:.68}));
    const o=new T.Mesh(shapes.get(key),materials.get(c));
    o.position.set(x,y,z);o.scale.set(w,h,d);o.rotation.set(rx,ry,rz);
    o.castShadow=o.receiveShadow=true;g.add(o);return o;
  }
  const box=(g,c,...a)=>mesh(g,'box',()=>new T.BoxGeometry(),c,...a);
  const peb=(g,c,...a)=>mesh(g,'rock',()=>new T.DodecahedronGeometry(),c,...a);
  function round(g,c,x,y,z,r,h,k=1,n=20,...rot){
    return mesh(g,'r'+k+'x'+n,()=>new T.CylinderGeometry(k,1,1,n),c,x,y,z,r,h,r,...rot);
  }
  function hoop(g,c,x,y,z,r,t,rx=P/2,ry=0){
    return mesh(g,'h'+t,()=>new T.TorusGeometry(1,t,6,48),c,x,y,z,r,r,r,rx,ry);
  }
  function pole(g,c,a,b,w){
    const v=new T.Vector3(...a),u=new T.Vector3(...b),mid=v.clone().lerp(u,.5);
    const bar=round(g,c,...mid.toArray(),w,v.distanceTo(u),1,7);
    bar.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),u.sub(v).normalize());return bar;
  }
  const bay=group(scene,'月牙群岛');
  scene.background=new T.Color(0xffdfad);scene.fog=new T.FogExp2(0xffdcaf,.026);
  const sun=new T.DirectionalLight(0xffdfaa,2.35);
  sun.position.set(-12,19,8);sun.castShadow=true;
  Object.assign(sun.shadow.camera,{left:-14,right:14,bottom:-14,top:14,near:1,far:56});
  sun.shadow.mapSize.set(1024,1024);sun.shadow.normalBias=.035;
  renderer.shadowMap.enabled=true;renderer.shadowMap.type=T.PCFShadowMap;
  scene.add(sun,new T.HemisphereLight(0xfff3da,0x86abc6,1.62));
  camera.fov=41;camera.position.set(10,9.5,20);camera.lookAt(0,2,0);
  const sea=new T.Mesh(new T.PlaneGeometry(150,150,120,120),new T.ShaderMaterial({
    uniforms:{t:{value:0}},
    vertexShader:`uniform float t; varying vec2 q;
    void main(){q=position.xy;vec3 p=position;p.z=.06*sin(q.x*1.7+t*1.8)+.05*cos(q.y*2.3+t);gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);}`,
    fragmentShader:`uniform float t;varying vec2 q;
    void main(){
      float r=length(q);float a=sin(6.*q.y+sin(2.*q.x+t)+t)+cos(q.x*3.-q.y*9.+t)+sin(q.y*12.+t);
      float d=length(q-vec2(0.,1.))+a*.09;
      vec3 c=mix(vec3(.018,.55,.53),vec3(.012,.115,.26),smoothstep(5.,17.,r+a*.34));
      c*=.95+.07*a+.1*sin(q.x*1.3+q.y);
      c*=.5+.5*smoothstep(3.6,5.,d);
      c+=vec3(.29,.59,.45)*(1.-smoothstep(.0,.12,abs(d-4.05)));
      c+=vec3(1.,.82,.53)*smoothstep(2.24,2.76,a);
      c=mix(c,vec3(1.,.74,.47),smoothstep(14.,48.,r));
      gl_FragColor=vec4(c,1.);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`
  }));
  sea.rotation.x=-P/2;sea.receiveShadow=false;sea.name='落日海流';scene.add(sea);
  for(let i=0;i<24;i++){
    const a=i*2.4,r=19+rnd()*14,h=1+rnd()*9;
    const x=r*cos(a),z=r*sin(a);
    // Leave a clear approach from the portrait camera at (10, 9.5, 20).
    if (z>9 && Math.abs(x-.5*z)<14) continue;
    for(let j=0;j<3;j++){
      peb(bay,0x425975,x+j*1.7,-.8,z,3,h-j*.74+1,3,0,a,.13);
      peb(bay,0x398571,x+j*1.7,h-j*.74-1.02,z,2.3,.76,2.1);
    }
  }
  const dock=group(scene,'月牙码头',0,0,-1);
  round(dock,wood,0,.44,0,3.78,.57,1,48);
  for(let j=-15;j<=15;j++){
    const z=j*.238;
    box(dock,[0xcc884b,0xd99b5e,0xe6a465][(j+15)%3],0,.76,z,2*Math.sqrt(14.28-z*z),.13,.226);
  }
  hoop(dock,dark,0,.66,0,3.78,.027);
  for(let i=0;i<68;i++){
    const a=-2.35+i*.069;
    const g=group(dock,'弧桥',5.36*sin(a),0,5.36*cos(a));g.rotation.y=a;
    box(g,i%2?0xba7345:0xd38c4b,0,.69,0,.436,.16,1.78);
    if(i%4===0)for(const s of [-1,1]){
      round(g,wood,0,.35,.8*s,.105,1.65);
      round(g,salt,0,1.04,.8*s,.117,.084);
      round(g,dark,0,1.16,.8*s,.122,.054);
    }
  }
  for(const s of [-1,1])for(let j=0;j<7;j++)box(dock,honey(),s*(3.54+j*.194),.7,0,.185,.15,1.35);
  function honey(){return rnd()>.5?0xcb8950:0xe1a66b;}
  for(let j=0;j<6;j++) box(dock,honey(),0,.7,3.55+.22*j,1.8,.14,.21);
  const tower=group(dock,'潮汐观星台',0,0,-.35);
  for(const [y,r,h,c] of [[1,2.49,.42,ink],[1.27,2.38,.14,brass],[2.68,2.21,2.8,sand],[4.12,2.39,.25,copper],[4.37,2.57,.25,ink],[4.54,2.54,.12,brass],[4.89,1.96,.68,teal]]){
    round(tower,c,0,y,0,r,h,1,32);
  }
  for(let i=0;i<16;i++){
    const g=group(tower,'拱窗',0,0,0);g.rotation.y=i*P/8;
    box(g,copper,.428,2.69,2.17,.086,2.76,.15);
    box(g,ink,0,2.42,2.218,.64,1.9,.08);
    round(g,ink,0,3.36,2.22,.32,.09,1,16,P/2);
    box(g,brass,0,2.56,2.28,.046,2.04,.04);
    for(const y of [1.82,2.63,3.31])box(g,brass,0,y,2.28,.65,.052,.056);
    box(g,salt,0,1.55,2.31,.8,.135,.25);
    round(g,ink,0,4.91,2.47,.036,.73);
    box(g,salt,0,4.86,1.966,.34,.37,.04);
  }
  hoop(tower,brass,0,5.27,0,2.47,.019);
  mesh(tower,'cupola',()=>new T.SphereGeometry(1,32,16,0,2*P,0,P/2),teal,0,5.19,0,2,1.79,2);
  for(let j=0;j<12;j++){
    const g=group(tower,'铜肋');g.rotation.y=j*P/6;
    mesh(g,'arch',()=>new T.TorusGeometry(1,.019,5,18,P/2),brass,0,5.2,0,2.012,1.8,2);
  }
  round(tower,ink,0,7,0,.51,.22);
  const dial=group(tower,'黄道星盘',0,7.94,0);
  hoop(dial,brass,0,0,0,1.04,.047,0);
  hoop(dial,brass,0,0,0,.92,.046,0,P/2);
  hoop(dial,copper,0,0,0,1.2,.048,1.13);
  peb(dial,brass,0,0,0,.46,.46,.46);
  for(let i=0;i<8;i++)peb(dial,salt,1.04*cos(i*P/4),1.04*sin(i*P/4),0,.076,.076,.076);

  for(let i=0;i<12;i++){
    const a=i*P/6;
    const g=group(dock,'港口浮标',sin(a)*6.64,0,cos(a)*6.64);
    if(i%3!==0){
      round(g,copper,0,.08,0,.245,.46,.59);
      round(g,salt,0,.28,0,.162,.14,.78);
    }
  }
  for(const s of [-1,1]){
    for(let j=0;j<7;j++)box(dock,honey(),s*5.18,.73,.29*j-.55,1.5,.15,.278);
    for(let j=0;j<3;j++){
      const px=s*(2.62+.38*j),pz=1.34-.32*j;
      round(dock,wood,px,1.15,pz,.23,.66,1,12);
      for(const y of [.91,1.36,1.49])round(dock,ink,px,y,pz,.239,.042,1,12);
    }
    for(let j=0;j<10;j++){
      const t=j/9,x=s*(2.61+3.87*t),y=2.98+.52*t-.59*sin(t*P),z=.96-t;
      if(!j)round(dock,wood,x,1.89,z,.055,2.26);
      else pole(dock,dark,[s*(2.61+3.87*(t-1/9)),2.98+.52*(t-1/9)-.59*sin((t-1/9)*P),.96-t+1/9],[x,y,z],.016);
      round(dock,[teal,copper,brass,salt][j%4],x,y-.156,z,.006,.314,24,3);
    }
  }
  const lamps=group(dock,'航标灯');
  const bulbs=[];
  for(let i=0;i<8;i++){
    const a=i*P/4,x=3.37*sin(a+.36),z=3.37*cos(a+.36);
    round(lamps,dark,x,1.54,z,.06,1.46);
    round(lamps,ink,x,2.19,z,.21,.1);
    const bulb=round(lamps,0xffbd42,x,2.47,z,.18,.48,1,8);
    bulbs.push(bulb);
    round(lamps,copper,x,2.84,z,.31,.31,0,8);
  }
  const glow=new T.PointLight(0xff9335,9,6);
  glow.position.set(0,2.6,3.11);lamps.add(glow);
  for(let j=0;j<2;j++){
    const s=j?1:-1,x=6.3*s,z=-2.25;
    const hut=group(scene,'航海铺',x,0,z);hut.rotation.y=-s*.47;
    box(hut,wood,0,.57,0,4,.31,4);
    box(hut,salt,0,1.98,0,3.31,2.6,2.8);
    for(const k of [-1,1]){
      for(let i=0;i<8;i++){
        const u=i*.261;
        box(hut,i%2?copper:0xe17640,k*u,4.5-u*.77,0,.405,.125,3.72,0,0,-k*.61);
      }
      for(const sign of [-1,1])box(hut,wood,k*1.61,1.95,sign*1.39,.14,2.76,.14);
      box(hut,ink,k*.93,2.04,1.42,.81,1.09,.13);
      box(hut,copper,k*.93,2.04,1.52,.07,1.12,.08);
      box(hut,copper,k*.93,2.04,1.52,.89,.07,.08);
    }
    for(let i=-7;i<=7;i++)box(hut,honey(),i*.22,3.23+(1.25-Math.abs(i)*.17)/2,0,.22,1.25-Math.abs(i)*.17,2.79);
    hoop(hut,ink,0,3.65,1.45,.26,.18,0);
    box(hut,teal,0,1.68,1.44,.89,2,.16);
    for(let i=0;i<11;i++)box(hut,i%2?teal:salt,(i-5)*.292,2.88,1.86,.293,.086,1.12,.36);
    for(const a of [-1,1])for(const b of [-1,1])round(hut,wood,a*1.77,0,b*1.77,.12,1.6);
    for(let i=0;i<4;i++){
      const px=x+s*(1.66+rnd()*1.9),pz=z+rnd()*3-1.5;
      peb(bay,0x476375,px,-.2,pz,1.33,1.45,1.23);
      const h=3.5+rnd()*2;
      pole(bay,wood,[px,.63,pz],[px+s*.65,h,pz],.105);
      for(let n=0;n<11;n++){
        const a=n*2.4;
        for(let k=0;k<4;k++){
          const t=.18+k*.36;
          peb(bay,n%2?0x469345:0x86b343,px+s*.65+t*cos(a),h+.74*t-.65*t*t+n%3*.13,pz-t*sin(a),.44,.077,.23,0,a,.65-1.1*t);
        }
      }
    }
  }
  const ship=group(scene,'双帆邮船',3.5,0,6.14);ship.rotation.y=-.36;
  const sail=group(ship,'升降帆',0,.79,0);
  for(let i=-10;i<=10;i++){
    const t=i/11;
    for(let k=0;k<4;k++)box(ship,[ink,copper,teal,salt][k],i*.207,.04+k*.16+t*t*.32,0,.218,.175,(1-t*t)*(1.12+k*.21));
  }
  round(ship,wood,0,2.59,0,.058,4.36);
  for(const s of [-1,1]){
    const h=s>0?3.66:2.89;
    for(let stripe=0;stripe<6;stripe++){
      const geom=new T.PlaneGeometry(1,1,12,4);
      const v=geom.attributes.position;
      for(let i=0;i<v.count;i++){
        const u=v.getX(i)+.5,t=(stripe+v.getY(i)+.5)/6;
        v.setXYZ(i,s*(.095+u*(1-t)*(s>0?1.82:1.47)),.14+h*t,.34*sin(u*P)*(1-t)+.12*sin(t*P));
      }
      geom.computeVertexNormals();
      mesh(sail,'canvas'+s+stripe,()=>geom,stripe%3===1?copper:salt,0,0,0,1,1,1);
    }
    pole(ship,dark,[0,4.57,0],[s*2.09,.98,0],.017);
  }
  box(ship,copper,.34,4.61,0,.67,.25,.038);
  const settings={dial:true,lamps:true,sail:true,...state};
  function apply(){
    lamps.visible=true; glow.intensity=settings.lamps?12:0;
    bulbs[0].material.emissive.setHex(settings.lamps?0xffb332:0);
    bulbs[0].material.color.setHex(settings.lamps?0xffcb61:0x435368);
    sail.scale.y=settings.sail?1:.065;
  }
  // Keep each independently moving assembly in its own coordinate frame.
  // Copper ribs, windows, planks and distant scenery share GPU draw calls.
  const instances=[];
  scene.updateMatrixWorld(true);
  const moving=new Set([ship,sail,lamps,dial]);
  function batch(parent){
    const inverse=parent.matrixWorld.clone().invert();
    const buckets=new Map();
    function collect(node){
      if(node!==parent && moving.has(node))return;
      if(node.isMesh && node!==sea){
        const key=node.geometry.uuid+node.material.uuid;
        if(!buckets.has(key))buckets.set(key,[]);
        buckets.get(key).push(node);
      }
      for(const child of node.children)collect(child);
    }
    collect(parent);
    for(const nodes of buckets.values()){
      if(nodes.length<2)continue;
      const first=nodes[0];
      const pack=new T.InstancedMesh(first.geometry,first.material,nodes.length);
      nodes.forEach((node,index)=>{
        pack.setMatrixAt(index,new T.Matrix4().multiplyMatrices(inverse,node.matrixWorld));
        node.removeFromParent();
      });
      pack.castShadow=pack.receiveShadow=true;
      parent.add(pack);
      instances.push(pack);
    }
  }
  for(const parent of [bay,dock,...moving])batch(parent);
  apply();
  const resize = new ResizeObserver(() => {
    const w = container.clientWidth || 1, h = container.clientHeight || 1;
    const ratio = Math.min(window.devicePixelRatio || 1, Math.sqrt(2560*1440/(w*h)),
      Math.min(viewport[0], attachmentLimit) / w, Math.min(viewport[1], attachmentLimit) / h);
    renderer.setDrawingBufferSize(w, h, ratio);
    camera.aspect = w / h; camera.fov=2*Math.atan(Math.tan(41*P/360)*Math.max(1,1.14/camera.aspect))*180/P; camera.updateProjectionMatrix();
  });
  try { resize.observe(container, { box: 'device-pixel-content-box' }); }
  catch { resize.observe(container); }

  return {scene,camera,renderer,
    setup({scene:api}){
      for(const [id,label,object] of [['dial','黄道星盘',dial],['lamps','航标灯',lamps],['sail','邮船风帆',sail]]){
        api.registerEntity({id,label,object,read:()=>({enabled:settings[id],angle:dial.rotation.y,height:sail.scale.y,light:glow.intensity})});
        api.registerAction({target:id,name:'switch',description:'转动星盘、点灯或升帆，false 停止、熄灯或落帆',
          parameters:{type:'object',properties:{enabled:{type:'boolean'}},required:['enabled'],additionalProperties:false},
          execute({enabled}){settings[id]=enabled;apply();return {enabled};},
          verify({after,args}){return after.enabled===args.enabled && (id==='lamps'?(after.light>0)===args.enabled:id==='sail'?(after.height===1)===args.enabled:true);}
        });
      }
    },
    update({dt}){time+=dt;sea.material.uniforms.t.value=time;ship.position.y=.08*sin(time*1.7);ship.rotation.z=.037*cos(time);if(settings.dial)dial.rotation.y+=dt*.41;},
    serialize:()=>({...settings}),
    restore(snapshot){Object.assign(settings,snapshot);apply();},
    dispose(){resize.disconnect();for(const pack of instances)pack.dispose();for(const m of materials.values())m.dispose();for(const g of shapes.values())g.dispose();sea.material.dispose();sea.geometry.dispose();sun.shadow.dispose();renderer.dispose();}
  };
}
