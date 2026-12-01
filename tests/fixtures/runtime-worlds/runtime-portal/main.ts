/** Deterministic visual fixture. No external assets, network or background timers. */
export function createProject({ THREE, container, state }: { THREE: any; container: HTMLElement; state?: {active?:boolean} }) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#101827');
  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
  camera.position.set(0, 1, 6);
  camera.lookAt(0, 0, 0);
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  container.appendChild(renderer.domElement);

  const geometry = new THREE.TorusGeometry(1.4, 0.18, 16, 64);
  const material = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });
  const portal = new THREE.Mesh(geometry, material);
  portal.name = 'RuntimePortal';
  scene.add(portal);
  let active: boolean = state?.active ?? false;
  const display = () => material.color.setHex(active ? 0xfbbf24 : 0x38bdf8);
  display();
  const resize = () => {
    const width = container.clientWidth || 1, height = container.clientHeight || 1;
    renderer.setSize(width, height);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  };
  const observer = new ResizeObserver(resize);
  observer.observe(container);
  resize();
  return {
    scene, camera, renderer,
    setup({ scene: api }: {scene:any}) {
      api.registerEntity({ id: 'runtime_portal', object: portal, read: () => ({ active }) });
      api.registerAction({
        target: 'runtime_portal', name: 'toggle', description: 'Toggle the portal colour',
        parameters: { type: 'object', properties: {}, additionalProperties: false },
        execute() { active = !active; display(); },
        verify({ before, after }: {before:{active:boolean};after:{active:boolean}}) { return before.active !== after.active; }
      });
    },
    update({ dt }: {dt:number}) { portal.rotation.z += dt * 0.2; },
    serialize() { return { active }; },
    restore(saved: {active?:boolean} | null) { active = saved?.active ?? false; display(); },
    dispose() { observer.disconnect(); geometry.dispose(); material.dispose(); renderer.dispose(); }
  };
}
