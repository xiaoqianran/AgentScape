// Bundle the existing loader, never a parallel implementation. External libraries
// remain real npm dependencies; the consumer's Three.js owns all object identity.
import { rolldown } from 'rolldown';
import { fileURLToPath } from 'node:url';
const here = path => fileURLToPath(new URL(path, import.meta.url));
const bundle = await rolldown({
  input: here('../../modules/rendering/loadGaussianSplatVisual.js'),
  external: id => ['three', 'three-mesh-bvh', 'three-gsmesh', '@sparkjsdev/spark'].includes(id) || id.startsWith('three/'),
});
try {
  await bundle.write({file: here('dist/index.js'), format: 'es', codeSplitting:false});
} finally {
  await bundle.close();
}
