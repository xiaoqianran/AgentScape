import * as THREE from 'three';
const palette=[0xe9b878,0x72e9d8,0xe4a3c9], zones=['nexus','aurora','eclipse'], centers=[0,44,-44];
export function createProject({container}) {
 const scene=new THREE.Scene(), camera=new THREE.PerspectiveCamera(44,1,.1,250);
 const renderer=container?new THREE.WebGLRenderer({antialias:true}):{render(){},extensions:{has:()=>false},dispose(){}};
 if(container){renderer.setPixelRatio(Math.min(devicePixelRatio,1.75));renderer.toneMapping=THREE.ACESFilmicToneMapping;renderer.toneMappingExposure=1.35;container.append(renderer.domElement);}
 scene.background=new THREE.Color(0x101323);scene.fog=new THREE.FogExp2(0x151c30,.009);
 const sky=new THREE.Mesh(new THREE.SphereGeometry(180,48,32),new THREE.ShaderMaterial({side:THREE.BackSide,depthWrite:false,uniforms:{tint:{value:new THREE.Color(palette[0])}},vertexShader:'varying vec3 p;void main(){p=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',fragmentShader:'varying vec3 p;uniform vec3 tint;void main(){vec3 d=normalize(p);float h=exp(-pow((d.y-.08)*3.,2.));float n=sin(d.x*8.+sin(d.z*13.))*sin(d.z*7.+d.y*5.);vec3 c=mix(vec3(.008,.012,.035),vec3(.10,.12,.19),h);c+=tint*h*(.035+.055*n);gl_FragColor=vec4(c,1.); #include <colorspace_fragment>\n}'.replace('; #',';\n#')}));
 scene.add(sky,new THREE.HemisphereLight(0xdbe7ff,0x62516c,1.8));
 const sun=new THREE.DirectionalLight(0xffe2b8,3.2);sun.position.set(-8,12,9);scene.add(sun);
 const rim=new THREE.DirectionalLight(0x879aff,2.0);rim.position.set(10,5,-8);scene.add(rim);
 const root=new THREE.Group();scene.add(root);
 const stone=new THREE.MeshStandardMaterial({color:0x454951,metalness:.15,roughness:.78});
 const ivory=new THREE.MeshStandardMaterial({color:0xb7a9a1,metalness:.22,roughness:.47});
 const dark=new THREE.MeshStandardMaterial({color:0x272b3a,metalness:.66,roughness:.39});
 const glow=c=>new THREE.MeshBasicMaterial({color:c});
 const metal=c=>new THREE.MeshStandardMaterial({color:c,metalness:.7,roughness:.29,emissive:c,emissiveIntensity:.12});
 function mesh(g,m,parent,x=0,y=0,z=0){const o=new THREE.Mesh(g,m);o.position.set(x,y,z);parent.add(o);return o;}
 const rings=[], crystals=[], platforms=[], islands=[];
 const rand=i=>{const v=Math.sin(i*127.1+311.7)*43758.5453;return v-Math.floor(v);};
 const vertex='varying vec2 v;void main(){v=uv*2.-1.;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}';
 const fragment=`varying vec2 v;uniform float time;uniform vec3 tint;
 float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
 float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);}
 void main(){float r=length(v),a=atan(v.y,v.x);vec2 q=vec2(a*2.4+r*4.,r*11.-time*.65);float n=noise(q)+.5*noise(q*2.1);float spiral=pow(.5+.5*sin(a*5.+r*24.-time*1.8+n*4.),5.);float edge=exp(-pow((r-.91)*18.,2.));vec3 c=tint*(.09+n*.24+spiral*.8+edge*1.6)+vec3(.8,.9,1.)*edge*.5;gl_FragColor=vec4(c,1.);
 #include <tonemapping_fragment>
 #include <colorspace_fragment>
 }`;
 for(let j=0;j<3;j++){
  const g=new THREE.Group();g.position.x=centers[j];root.add(g);islands.push(g);
  const accent=metal(palette[j]),lit=glow(palette[j]);
  // Terraced monolithic plinth with concentric engraved rings.
  mesh(new THREE.CylinderGeometry(7.7,6.8,.55,12),stone,g,0,-.4,0);
  mesh(new THREE.CylinderGeometry(7.25,7.6,.16,12),dark,g,0,-.05,0);
  mesh(new THREE.CylinderGeometry(6.8,6.8,.10,96),ivory,g,0,.08,0);
  for(const r of [3.2,5.2,6.45])mesh(new THREE.TorusGeometry(r,.025,8,128),accent,g,0,.15,0).rotation.x=Math.PI/2;
  for(let i=0;i<12;i++){const a=i*Math.PI/6;const o=mesh(new THREE.BoxGeometry(.065,.025,1.1),lit,g,5.8*Math.cos(a),.16,5.8*Math.sin(a));o.rotation.y=Math.PI/2-a;}
  // Irregular suspended rock strata beneath the architecture.
  for(let i=0;i<20;i++){const a=i*2.39996,r=2+rand(i+j*31)*4.5;const rock=mesh(new THREE.DodecahedronGeometry(1.1+rand(i+51)*1.2,0),stone,g,Math.cos(a)*r,-1.1-rand(i+14)*1.8,Math.sin(a)*r);rock.scale.set(1.3,1.6+rand(i+71),1.1);rock.rotation.set(i*.7,i*1.3,i*.2);}
  const portal=new THREE.Group();portal.position.set(0,3.35,-1.8);g.add(portal);
  const ring=mesh(new THREE.TorusGeometry(2.65,.075,12,160),lit,portal);rings.push(ring);
  mesh(new THREE.TorusGeometry(2.85,.21,8,120),dark,portal);
  mesh(new THREE.TorusGeometry(3.04,.045,8,120),accent,portal);
  mesh(new THREE.TorusGeometry(2.48,.028,8,120),lit,portal);
  const disk=mesh(new THREE.CircleGeometry(2.47,128),new THREE.ShaderMaterial({side:THREE.DoubleSide,uniforms:{time:{value:0},tint:{value:new THREE.Color(palette[j])}},vertexShader:vertex,fragmentShader:fragment}),portal);
  ring.userData.disk=disk;
  const halo=mesh(new THREE.PlaneGeometry(9,9),new THREE.ShaderMaterial({transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,side:THREE.DoubleSide,uniforms:{tint:{value:new THREE.Color(palette[j])}},vertexShader:vertex,fragmentShader:'varying vec2 v;uniform vec3 tint;void main(){float r=length(v);float a=exp(-pow((r-.62)*9.,2.))*.20*(1.-smoothstep(.8,1.,r));gl_FragColor=vec4(tint,a);}' }),portal,0,0,-.12);
  for(let i=0;i<32;i++){const a=i*Math.PI/16;const marker=mesh(new THREE.BoxGeometry(.055,.23,.08),accent,portal,Math.sin(a)*3.13,Math.cos(a)*3.13,0);marker.rotation.z=-a;}
  for(const sign of [-1,1]){
   mesh(new THREE.BoxGeometry(.65,4.0,.95),stone,g,sign*3.15,2,-1.8);
   mesh(new THREE.BoxGeometry(.08,3.6,.06),lit,g,sign*3.15,2,-1.29);
   mesh(new THREE.BoxGeometry(1.1,.22,1.35),ivory,g,sign*3.15,.23,-1.8);
  }
  const light=new THREE.PointLight(palette[j],35,18,2);light.position.set(0,3.1,-.9);g.add(light);
  for(let i=0;i<8;i++){const a=i*Math.PI/4+.24,r=5.1;const c=new THREE.Group();c.position.set(r*Math.cos(a),1.1,r*Math.sin(a));g.add(c);
   for(let k=0;k<3;k++){const shard=mesh(new THREE.CylinderGeometry(0,.25+k*.05,1.2+rand(i*3+k)*1.6,5),accent,c,(k-1)*.32,.5+k*.15,0);shard.rotation.z=(k-1)*.25;}
   mesh(new THREE.TorusGeometry(.48,.022,6,48),lit,c,0,-.46,0).rotation.x=Math.PI/2;
   crystals.push({object:c,phase:i+j});
  }
  if(j===2){for(let i=0;i<5;i++){const o=new THREE.Group();o.position.set(-2.4+i*1.2,.4,2.6);g.add(o);mesh(new THREE.BoxGeometry(1.16,.22,1.8),ivory,o);mesh(new THREE.BoxGeometry(1.05,.04,.06),lit,o,0,.13,.84);platforms.push(o);}}
  if(j===1){for(let i=0;i<13;i++){const a=i*2.39996,r=3.6+rand(i)*2;const stalk=mesh(new THREE.CylinderGeometry(.04,.13,1.8+rand(i+2)*1.8,6),stone,g,Math.cos(a)*r,1,Math.sin(a)*r);stalk.rotation.z=.15*Math.sin(i);mesh(new THREE.IcosahedronGeometry(.13,1),lit,stalk,0,1.2,0);}}
  if(j===0){for(const s of [-1,1])for(let i=0;i<3;i++){const x=s*(4.1+i*.55);mesh(new THREE.BoxGeometry(.35,3.8-i*.65,.65),ivory,g,x,(3.8-i*.65)/2,-4.2);}}
 }
 const stars=[];for(let i=0;i<2800;i++){const a=i*2.399963,b=rand(i)*2-1,r=95+rand(i+9)*35;stars.push(Math.cos(a)*r,b*65+12,Math.sin(a)*r);}
 const geo=new THREE.BufferGeometry();geo.setAttribute('position',new THREE.Float32BufferAttribute(stars,3));scene.add(new THREE.Points(geo,new THREE.PointsMaterial({color:0xe0dfff,size:.12,transparent:true,opacity:.65})));
 const traveller=mesh(new THREE.IcosahedronGeometry(.23,1),glow(0xffe3ad),root,0,1,1.8);
 let zone='nexus',uses=0,field=false,folded=false,elapsed=0;
 const target=new THREE.Vector3(),look=new THREE.Vector3(),currentLook=new THREE.Vector3();
 function apply(snap=false){const j=zones.indexOf(zone);traveller.position.set(centers[j],1,1.8);target.set(centers[j]+6.4,5.5,17.8);look.set(centers[j]-.2,2.15,-.7);sky.material.uniforms.tint.value.setHex(palette[j]);if(snap){camera.position.copy(target);currentLook.copy(look);camera.lookAt(currentLook);}for(let i=0;i<platforms.length;i++){platforms[i].position.y=folded?.4+i*.45:.4;platforms[i].rotation.y=folded?i*.22:0;}}
 const resize=()=>{if(container){const w=container.clientWidth||800,h=container.clientHeight||600;renderer.setSize(w,h);camera.aspect=w/h;camera.updateProjectionMatrix();}};
 const observer=container&&new ResizeObserver(resize);observer?.observe(container);resize();apply(true);
 const read=()=>({zone,uses,field,folded,x:traveller.position.x});
 const fieldRead=()=>({enabled:field,height:crystals[8].object.position.y});
 const foldRead=()=>({folded,height:platforms[4].position.y});
 const booleanArgs={type:'object',properties:{enabled:{type:'boolean'}},required:['enabled'],additionalProperties:false};
 function setField(enabled){field=enabled;for(let i=8;i<16;i++)crystals[i].object.position.y=field?2.5:1.1;}
 return {scene,camera,renderer,setup({scene:api}){
 api.registerEntity({id:'portal',label:'Stargate network',object:rings[0],read});
 api.registerEntity({id:'aurora',label:'Aurora crystal field',object:crystals[8].object,read:fieldRead});
 api.registerEntity({id:'eclipse',label:'Eclipse folding staircase',object:platforms[0],read:foldRead});
 api.registerAction({target:'portal',name:'teleport',description:'Travel through the stargate to a distinct island',parameters:{type:'object',properties:{destination:{type:'string',enum:zones}},required:['destination'],additionalProperties:false},execute({destination}){zone=destination;uses++;apply(true);},verify({before,after,args}){return {verified:after.zone===args.destination&&after.uses===before.uses+1&&traveller.position.x===centers[zones.indexOf(args.destination)]};}});
 api.registerAction({target:'aurora',name:'levitate',description:'Animate the crystal field upward (project-defined, not physical gravity)',parameters:booleanArgs,execute({enabled}){setField(enabled);},verify({after,args}){return {verified:after.enabled===args.enabled&&Math.abs(after.height-(args.enabled?2.5:1.1))<.001};}});
 api.registerAction({target:'eclipse',name:'fold',description:'Reconfigure the staircase geometry',parameters:booleanArgs,execute({enabled}){folded=enabled;apply();},verify({after,args}){return {verified:after.folded===args.enabled&&Math.abs(after.height-(args.enabled?2.2:.4))<.001};}});
 },update({dt}){elapsed+=dt;for(const ring of rings)ring.userData.disk.material.uniforms.time.value=elapsed;for(const c of crystals)c.object.rotation.y=elapsed*.12+c.phase;traveller.rotation.y=elapsed;const alpha=1-Math.exp(-Math.min(dt,.1)*3);camera.position.lerp(target,alpha);currentLook.lerp(look,alpha);camera.lookAt(currentLook);},serialize(){return {zone,uses,field,folded,elapsed};},restore(s){if(s){({zone,uses,folded,elapsed}=s);setField(s.field);apply(true);}},dispose(){observer?.disconnect();const geometries=new Set(),materials=new Set();scene.traverse(o=>{if(o.geometry)geometries.add(o.geometry);if(o.material)materials.add(o.material);});geometries.forEach(g=>g.dispose());materials.forEach(m=>m.dispose());renderer.dispose();}};
}
