import * as THREE from 'three';
import { createTrail } from 'agentscape3d-extras/trail';
import { createSpatialIndex } from 'agentscape3d-extras/spatial';
import { createParticleLayer, ConstantValue } from 'agentscape3d-extras/particles';
import { Tween, Easing } from '@tweenjs/tween.js';

export function createProject({container, onDispose, state}) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x08132b);
  const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 50);
  camera.position.z = 6;
  const renderer = onDispose(new THREE.WebGLRenderer({antialias:true}));
  container.appendChild(renderer.domElement);
  function resize() {
    const w = container.clientWidth || 640, h = container.clientHeight || 480;
    renderer.setSize(w,h);
    camera.aspect = w/h;
    camera.updateProjectionMatrix();
  }
  const observer = new ResizeObserver(resize);
  onDispose(() => observer.disconnect());
  observer.observe(container);
  resize();

  const core = new THREE.Mesh(onDispose(new THREE.IcosahedronGeometry(0.65,1)),
    onDispose(new THREE.MeshNormalMaterial({flatShading:true})));
  const star = new THREE.Mesh(onDispose(new THREE.SphereGeometry(0.09)),
    onDispose(new THREE.MeshBasicMaterial({color:0xffdd99})));
  scene.add(core,star);
  const index = onDispose(createSpatialIndex([core]));
  const ray = new THREE.Raycaster(camera.position,new THREE.Vector3(0,0,-1));
  const trail = onDispose(createTrail({target:star,lifetime:1.2,width:0.05}));
  const sparks = onDispose(createParticleLayer());
  const particles = sparks.add({
    material:onDispose(new THREE.MeshBasicMaterial({transparent:true,depthWrite:false})),
    startLife:new ConstantValue(0.65),startSpeed:new ConstantValue(0.35),
    startSize:new ConstantValue(0.025),emissionOverTime:new ConstantValue(50),worldSpace:true
  });
  scene.add(trail.object,sparks.object,particles.emitter);
  let angle = state?.angle ?? 0, speed = state?.speed ?? 1;
  const pulse = new Tween(core.scale).to({x:1.1,y:1.1,z:1.1},900)
    .easing(Easing.Sinusoidal.InOut).yoyo(true).repeat(Infinity).start(0);
  onDispose(() => pulse.stop());
  let ms = 0;
  return {
    scene,camera,renderer,
    setup({scene:api}) {
      api.registerEntity({id:'orbit',object:core,read:()=>({
        speed,angle,hit:index.intersect(ray).length>0,trail:trail.object.visible,particles:particles.particleNum
      })});
      api.registerAction({target:'orbit',name:'setSpeed',
        parameters:{type:'object',properties:{speed:{type:'number',minimum:0,maximum:5}},required:['speed'],additionalProperties:false},
        execute:args=>{speed=args.speed;return {speed};}});
    },
    update({dt}) {
      angle += dt*speed;
      ms += dt*1000;
      pulse.update(ms);
      core.rotation.y = angle;
      star.position.set(1.9*Math.cos(angle),1.1*Math.sin(angle),Math.sin(angle));
      particles.emitter.position.copy(star.position);
      trail.update(dt);
      sparks.update(dt);
    },
    serialize:()=>({angle,speed})
  };
}
