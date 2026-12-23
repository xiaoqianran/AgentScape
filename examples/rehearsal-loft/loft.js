// Original room geometry. Each mesh under architecture doubles as its actual collision
// and navigation source; decorative meshes never affect the walkable surface.
export function createLoft({ THREE, scene }) {
  const root = new THREE.Group();
  root.name = 'Lavender rehearsal loft';
  const architecture = new THREE.Group();
  architecture.name = 'Collision and navigation architecture';
  const decor = new THREE.Group();
  decor.name = 'Rehearsal loft finishes';
  root.add(architecture, decor);
  scene.add(root);

  const standard = (color, roughness = 0.82, metalness = 0) =>
    new THREE.MeshStandardMaterial({ color, roughness, metalness });
  const floor = standard(0x695060);
  const plaster = standard(0x8f819d);
  const indigo = standard(0x3a304a);
  const timbers = [0x705044, 0x795648, 0x805d50, 0x866255, 0x745347].map(color => standard(color));
  const stage = standard(0x57404d);
  const lilac = standard(0x9180a5);
  const trim = standard(0xb8865d, 0.46, 0.32);
  const tread = standard(0x8c6250);
  const rail = standard(0x4d384e, 0.46, 0.35);
  const panel = standard(0x4e3d58);
  const shade = new THREE.MeshStandardMaterial({
    color: 0xf5d7a9, emissive: 0xffba79, emissiveIntensity: 0.35, roughness: 0.66
  });
  const box = (parent, name, size, coords, material) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), material);
    mesh.name = name;
    mesh.position.set(...coords);
    mesh.castShadow = parent === architecture;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  };
  const solid = (name, size, coords, material) => box(architecture, name, size, coords, material);
  const detail = (name, size, coords, material) => box(decor, name, size, coords, material);

  // Open front and right side are a deliberate architectural cutaway.
  solid('Ground floor', [12.8, .20, 9.6], [0, -.10, 0], floor);
  solid('North acoustic wall', [12.8, 4.65, .18], [0, 2.325, -4.70], indigo);
  solid('West plaster wall', [.18, 4.65, 9.45], [-6.31, 2.325, 0], plaster);
  solid('East service column', [.26, 4.6, .28], [6.10, 2.3, -4.37], indigo);
  solid('Mezzanine support', [.24, 1.8, .24], [1.08, .9, -2.19], indigo);
  solid('Upper gallery landing', [3.30, .20, 2.75], [4.55, 1.82, -3.375], tread);
  solid('Upper rehearsal gallery', [8.85, .20, 5.20], [-1.525, 1.82, -2.10], tread);
  solid('West upper gallery guard', [.10, .95, 5.01], [-5.90, 2.395, -2.13], rail);
  solid('East upper gallery guard', [.10, .95, 2.56], [6.15, 2.395, -3.33], rail);
  solid('Front rehearsal gallery guard', [8.75, .95, .10], [-1.525, 2.395, .45], rail);
  solid('Wall between gallery and upper stairs', [.10, .95, 2.50], [2.85, 2.395, -.80], rail);
  solid('Front gallery return guard', [.72, .95, .10], [5.79, 2.395, -2.04], rail);

  const stairX = 4.2, stairFront = 3.4, stepDepth = .45, rise = .16, steps = 12;
  for (let i = 0; i < steps; i += 1) {
    const height = (i + 1) * rise;
    const z = stairFront - (i + .5) * stepDepth;
    // Leave no fake ramp or traversable straight edge; KCC climbs these treads.
    solid('Stair tread ' + (i + 1), [2.2, height + .10, stepDepth],
      [stairX, (height - .10) / 2, z], tread);
    detail('Inset stair nosing', [2.12, .009, .026],
      [stairX, height + .0045, z + stepDepth / 2 - .034], trim);
  }
  for (const x of [3.015, 5.385]) {
    const start = new THREE.Vector3(x, 1.04, 3.52);
    const end = new THREE.Vector3(x, 2.91, -2.02);
    const beam = detail('Walnut handrail', [.068, start.distanceTo(end), .078], [0,0,0], rail);
    beam.position.copy(start).lerp(end, .5);
    beam.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0), end.clone().sub(start).normalize());
    for (let i = 0; i < steps; i += 3) {
      const z = stairFront - (i + .5) * stepDepth;
      const y = (i + 1) * rise;
      detail('Handrail post', [.044, .99, .044], [x, y + .48, z], rail);
    }
  }

  // Decorative floor finish and piano rug sit just above their collision slabs.
  for (let i = 0; i < 31; i += 1) {
    detail('Walnut floorboard', [.405, .009, 9.45], [-6.16 + .41 * i, .0045, 0],
      timbers[(i * 7 + Math.floor(i / 4)) % timbers.length]);
  }
  detail('Piano area rug', [4.65, .013, 3.32], [-3.55, 1.933, -2.05], stage);
  for (const z of [-3.625, -.475]) {
    detail('Rug binding', [4.48, .003, .034], [-3.55, 1.9405, z], lilac);
  }
  for (const x of [-5.778, -1.322]) {
    detail('Rug binding', [.034, .003, 3.17], [x, 1.9405, -2.05], lilac);
  }

  for (const x of [-4.86, -3.55, -2.24, -.93, .38]) {
    detail('Acoustic panel backing', [1.03, 2.5, .085], [x, 2.45, -4.55], panel);
    for (let rib = 0; rib < 8; rib += 1) {
      detail('Acoustic oak slat', [.048, 2.43, .056],
        [x - .44 + rib * .125, 2.45, -4.48], timbers[(rib + 2) % timbers.length]);
    }
  }
  for (const z of [-3.5, -.65, 2.05]) {
    detail('West wall acoustic felt', [.06, 1.60, 1.74], [-6.18, 2.14, z], panel);
    detail('West wall picture rail', [.075, .028, 1.78], [-6.13, 3.00, z], trim);
  }
  for (const x of [-5.24, -1.87, 3.38, 5.62]) {
    const y = x > 0 ? 3.5 : 3.22;
    detail('Amber acoustic wall lamp', [.115, .62, .095], [x, y, -4.46], shade);
    const lamp = new THREE.PointLight(0xffcd9e, 9, 5, 2);
    lamp.position.set(x, y, -4.15);
    root.add(lamp);
  }

  scene.background = new THREE.Color(0x30283e);
  root.add(new THREE.HemisphereLight(0xf6e9ff, 0x614052, 2.05));
  const key = new THREE.DirectionalLight(0xffe1bb, 2.45);
  key.position.set(-3.4, 7.8, 4.5);
  key.target.position.set(-1, 0, -1);
  key.castShadow = true;
  Object.assign(key.shadow.camera, { left: -8, right: 8, top: 7, bottom: -7, near: .5, far: 25 });
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.normalBias = .035;
  root.add(key, key.target);

  root.updateMatrixWorld(true);
  return {
    root, staticMeshes: [architecture],
    start: [-3.4, 0, 2.8], stairsEntry: [4.2, 0, 3.9], top: [4.2, 1.92, -3.2],
    piano: [-3.2, 1.92, -3.00],
    camera: { position: [9.2, 7.4, 12.2], target: [0, 1.40, -1.3] }
  };
}
