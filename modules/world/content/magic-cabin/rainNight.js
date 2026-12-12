import * as THREE from 'three';

// Keep the cutaway dry even when the roof is hidden. One dynamic line buffer
// contains both falling drops and the expanding ripples after impact.
export function createRainNight(root, floor, contracts) {
  const rig = root.getObjectByName('CabinLighting');
  const sky = rig.children.find(light => light.isHemisphereLight);
  const moon = rig.children.find(light => light.isDirectionalLight);
  sky.color.setHex(0x829acc);
  sky.groundColor.setHex(0x504568);
  sky.intensity = .95;
  moon.color.setHex(0xa5caff);
  moon.intensity = 1.05;
  moon.position.set(-8, 11, -5);
  // The original paper material is shared by the yard and indoor props.
  floor.material = new THREE.MeshStandardMaterial({ color: 0x415879, roughness: .32 });
  const entries = new Map(contracts.map(entry => [entry.id, entry]));
  for (const name of ['front-left-window', 'attic-window']) {
    const window = entries.get('cabin:' + name);
    window.restore({ ...window.capture(), open: true, cur: 1, vel: 0 });
  }
  for (const name of ['fireplace', 'table-lamp']) entries.get('cabin:' + name).request('turn_off');

  const drops = [];
  while (drops.length < 1800) {
    const x = Math.random() * 26 - 13;
    const z = Math.random() * 26 - 13;
    if (Math.abs(x) < 5.1 && Math.abs(z) < 5.1) continue;
    drops.push({ x, z, phase: Math.random(), speed: .72 + Math.random() * .38 });
  }
  const geometry = new THREE.BufferGeometry();
  const vertices = new THREE.BufferAttribute(new Float32Array(drops.length * 6 * 12), 3);
  vertices.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('position', vertices);
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 5, 0), 21);
  const rain = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({
    color: 0xb4deff, transparent: true, opacity: .36, depthWrite: false
  }));
  rain.name = 'CabinRain';
  rain.raycast = () => {};
  root.add(rain);
  const circle = Array.from({ length: 13 }, (_, i) => [Math.cos(i * Math.PI / 6), Math.sin(i * Math.PI / 6)]);
  function update(dt) {
    let index = 0;
    for (const drop of drops) {
      drop.phase = (drop.phase + dt * drop.speed) % 1;
      const { x, z, phase } = drop;
      if (phase < .82) {
        const y = (.82 - phase) * 12;
        vertices.setXYZ(index++, x - y * .047, y, z);
        vertices.setXYZ(index++, x - y * .047 - .009, y + .19, z);
      } else {
        const radius = (phase - .82) * .86;
        for (let i = 0; i < 12; i++) {
          vertices.setXYZ(index++, x + radius * circle[i][0], .005, z + radius * circle[i][1]);
          vertices.setXYZ(index++, x + radius * circle[i+1][0], .005, z + radius * circle[i+1][1]);
        }
      }
    }
    geometry.setDrawRange(0, index);
    vertices.needsUpdate = true;
  }
  update(0);
  return { update, rendering: { background: 0x17233e, fog: { color: 0x17233e, near: 22, far: 41 }, exposure: 1 } };
}
