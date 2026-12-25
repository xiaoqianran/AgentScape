import * as THREE from 'three';
import { attach } from 'agentscape3d/core';
import { displayPlugin, elementSource, displayStateCodec } from 'agentscape3d-extras/display';
import { powerPlugin } from './power.js';

const scene = new THREE.Scene(), world = attach(scene);
scene.background = new THREE.Color(0x182431);
const renderer = new THREE.WebGLRenderer({canvas:document.querySelector('#view')});
renderer.setSize(800, 300, false);
const camera = new THREE.OrthographicCamera(-4,4,1.5,-1.5,.1,10);
camera.position.z = 2;
const cards = [
  {id:'living-tv', text:'Studio • Local channel', color:'#ab5738'},
  {id:'hall-board', text:'Weather • 18 °C · Clear', color:'#287968'},
];
const storageKey = 'agentscape.example.powered-displays.v1';
const saved = JSON.parse(localStorage.getItem(storageKey) ?? '{}');
const devices = [], controls = new Map();
const removeDisplays = world.use(displayPlugin, mount => {
  for (const [index, card] of cards.entries()) {
    const canvas = document.createElement('canvas');
    canvas.width=480; canvas.height=240;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle=card.color; ctx.fillRect(0,0,480,240);
    ctx.fillStyle='white'; ctx.font='30px system-ui'; ctx.fillText(card.text,22,58);
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(3.6,1.8),new THREE.MeshBasicMaterial());
    mesh.position.x = index ? 2 : -2; scene.add(mesh);
    const display = mount(mesh);
    devices.push({id:card.id, mesh, display, initial:Object.hasOwn(saved,card.id)
      ? displayStateCodec.parse(saved[card.id]) : {visible:true}, ready:display.connect(elementSource('canvas',canvas))});
  }
});
const removePower = world.use(powerPlugin, {devices, controls});
await Promise.all(devices.map(d=>d.ready));
const draw = () => renderer.render(scene,camera);
function save() {
  localStorage.setItem(storageKey,JSON.stringify(Object.fromEntries(
    cards.map(({id}) => [id,world.inspect(id).state]))));
}
for (const {id} of cards) {
  const button = document.createElement('button');
  button.textContent = 'Switch '+id;
  const switchMyDevice = controls.get(id);
  button.onclick = async () => { await switchMyDevice(!world.inspect(id).state.visible); save(); draw(); };
  document.querySelector('#buttons').append(button);
}
draw();
document.querySelector('output').textContent = 'Ready';
window.addEventListener('pagehide', event => {
  if (event.persisted) return;
  removePower(); removeDisplays(); world.dispose();
  for (const {mesh} of devices) { mesh.geometry.dispose(); mesh.material.dispose(); }
  renderer.dispose();
});
