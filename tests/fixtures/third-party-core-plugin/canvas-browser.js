import { attach } from 'agentscape3d';
import { displayPlugin, elementSource } from 'agentscape3d-extras/display';
import { CanvasTexture, Mesh, MeshBasicMaterial, OrthographicCamera, PlaneGeometry, Scene, WebGLRenderer } from 'three';

// The host owns rendering; Display only borrows the canvas as its pixel source.
export async function exercise() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 4;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#00ff00'; ctx.fillRect(0, 0, 4, 4);
  const scene = new Scene(), original = new MeshBasicMaterial(), mesh = new Mesh(new PlaneGeometry(2, 2), original);
  scene.add(mesh);
  const world = attach(scene), renderer = new WebGLRenderer();
  try {
    world.register(mesh, {id:'monitor'});
    let display;
    const unload = world.use(displayPlugin, create => { display = create(mesh); });
    await display.connect(elementSource('canvas', canvas));
    const borrowed = mesh.material.map instanceof CanvasTexture && mesh.material.map.image === canvas;
    const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
    camera.position.z = 1;
    renderer.setSize(4, 4);
    renderer.render(scene, camera);
    const gl = renderer.getContext(), pixel = new Uint8Array(4);
    gl.readPixels(2, 2, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    unload();
    return {borrowed, pixel:[...pixel], restored:mesh.material === original && mesh.parent === scene};
  } finally { world.dispose(); renderer.dispose(); mesh.geometry.dispose(); original.dispose(); }
}
