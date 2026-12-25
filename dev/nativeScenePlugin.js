import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Opt-in startup adapter for native projects. Fiber hints only modify the compiled module.
 * Add project directories here; their ordinary `import ... from 'three'` stays intact.
 * The shim resolves `three` normally, so addons and the Runtime share one instance.
 */
const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

export function nativeScenePlugin({ projectRoots = [], fiber = false, discoveryModule, sourceHints = false, useViteRoot = false } = {}) {
  const resolveRoots = base => projectRoots.map(root => path.resolve(base, root));
  // Preserve repository-relative paths for the internal native Three shim.
  let roots = resolveRoots(useViteRoot ? process.cwd() : REPO_ROOT);
  const shim = fileURLToPath(new URL('../application/native-scene/NativeThreeModule.js', import.meta.url));
  const discovery = discoveryModule || fileURLToPath(new URL('../application/native-scene/NativeRenderDiscovery.js', import.meta.url)).replaceAll('\\','/');
  const fiberId = '\0agentscape-fiber-canvas';
  const relativeToRoot = file => {
    if (file.split(path.sep).includes('node_modules') || file === shim) return null;
    for (const root of roots) {
      const relative = path.relative(root, file);
      if (relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative))
        return relative.replaceAll('\\','/');
    }
    return null;
  };
  return {
    name: 'agentscape-native-scene', enforce: 'pre',
    configResolved(config) {
      if (useViteRoot) roots = resolveRoots(config.root);
    },
    resolveId(source, importer, options) {
      const isFiber = fiber && source === '@react-three/fiber';
      if ((!isFiber && (source !== 'three' || discoveryModule)) || !importer || importer.startsWith('\0') || options?.ssr) return null;
      const file = path.resolve(importer.split('?')[0]);
      if (relativeToRoot(file)) return isFiber ? fiberId : shim;
      return null;
    },
    async transform(code,id,options) {
      if (!fiber || !sourceHints || options?.ssr || !/\.[jt]sx$/.test(id) || id.startsWith('\0')) return null;
      const entry = relativeToRoot(path.resolve(id));
      if (!entry || entry.length > 256) return null;
      const {annotateFiber} = await import('./fiberSourceHints.js');
      return annotateFiber(code,entry,discovery);
    },
    load(id) {
      if (!fiber || id !== fiberId) return null;
      return [
        "import * as React from 'react';",
        "import * as Fiber from '@react-three/fiber';",
        "export * from '@react-three/fiber';",
        "import {createFiberCanvas} from "+JSON.stringify(discovery)+";",
        "export const Canvas = createFiberCanvas(React, Fiber);"
      ].join('\n');
    },
  };
}

// The compatibility Engine and the standalone adapter choose their own default discovery registry.
export function fiberVitePlugin(defaultModule, {projectRoots=['src'], sourceHints=true, discoveryModule=defaultModule}={}) {
  return nativeScenePlugin({fiber:true, sourceHints, discoveryModule, projectRoots, useViteRoot:true});
}
