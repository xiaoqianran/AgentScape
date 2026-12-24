import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { disposeObject3D } from "../../../../modules/rendering/disposeObject3D.js";
import { nativePixelRatio, resizeDrawingBuffer } from "../../../../modules/rendering/viewportPixelRatio.js";
import styles from "./SceneViewport.module.css";

export function buildStarterScene() {
  const root = new THREE.Group();
  root.name = "Scene";
  const add = (name, geometry, color, roughness, metalness, position, rotation = [0, 0, 0]) => {
    const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color, roughness, metalness }));
    mesh.name = name;
    mesh.castShadow = name !== "Ground";
    mesh.receiveShadow = true;
    mesh.position.set(...position);
    mesh.rotation.set(...rotation);
    root.add(mesh);
    return mesh;
  };
  add("Ground", new THREE.CircleGeometry(8, 64), "#1a1a1a", 0.9, 0.05, [0, 0, 0], [-Math.PI / 2, 0, 0]);
  const grid = new THREE.GridHelper(16, 32, 0x2a2a2a, 0x222222);
  grid.position.y = 0.01;
  grid.name = "Grid";
  root.add(grid);
  const blue = add("sphere blue", new THREE.SphereGeometry(1.1, 48, 48), "#5b8cff", 0.25, 0.35, [0, 1.15, 0]);
  const pink = add("sphere pink", new THREE.SphereGeometry(0.55, 32, 32), "#ff6b9d", 0.3, 0.2, [1.5, 0.6, 0.6]);
  const yellow = add("sphere yellow", new THREE.SphereGeometry(0.45, 32, 32), "#f5c842", 0.35, 0.15, [-1.35, 0.5, 0.9]);
  const ring = add("ring gold", new THREE.TorusGeometry(1.7, 0.08, 16, 80), "#f5c842", 0.35, 0.15, [0, 1.15, 0], [Math.PI / 2.4, 0, 0]);
  add("cube glow", new THREE.BoxGeometry(0.7, 0.7, 0.7), "#ff8a7a", 0.4, 0.1, [-1.6, 0.4, -1.2], [0, 0.5, 0]);
  add("cup", new THREE.CylinderGeometry(0.35, 0.28, 0.55, 24), "#f2f2f2", 0.45, 0.05, [1.7, 0.3, -1.1]);
  add("Ground deck", new THREE.BoxGeometry(1.6, 0.18, 1.1), "#2c2c2c", 0.55, 0.2, [0, 0.1, -1.8]);
  return {
    root,
    animate(t) {
      blue.position.y = 1.15 + Math.sin(t * 1.4) * 0.08;
      pink.position.y = 0.6 + Math.sin(t * 1.8 + 1) * 0.06;
      yellow.position.y = 0.5 + Math.sin(t * 1.6 + 2) * 0.05;
      ring.rotation.z = t * 0.25;
    }
  };
}

export function highlightSelection(root, selected) {
  for (const mesh of root.children) {
    if (!mesh.isMesh) continue;
    mesh.material.emissive.set(mesh.name === selected ? "#3355ff" : "#000000");
    mesh.material.emissiveIntensity = mesh.name === selected ? 0.35 : 0;
  }
}

function createViewport(mount, onSelect, isVisible) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const canvas = renderer.domElement;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color("#0a0a0a");
  const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 100);
  camera.position.set(5.2, 3.4, 6.2);
  const key = new THREE.DirectionalLight(0xffffff, 1.6);
  key.position.set(5, 8, 4);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  const fill = new THREE.PointLight(0x5b8cff, 0.6, 30);
  fill.position.set(-4, 3, -2);
  const { root, animate } = buildStarterScene();
  scene.add(new THREE.HemisphereLight(0xffffff, 0x222222, 1.1), key, fill, root);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.maxPolarAngle = Math.PI * 0.49;
  controls.target.set(0, 1, 0);
  controls.update();
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  const pickables = root.children.filter(c => c.isMesh);
  const click = (event) => {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    pointer.set((event.clientX - rect.left) / rect.width * 2 - 1, 1 - (event.clientY - rect.top) / rect.height * 2);
    raycaster.setFromCamera(pointer, camera);
    const hit = raycaster.intersectObjects(pickables, false)[0];
    if (hit) onSelect(hit.object.name);
  };
  canvas.addEventListener("click", click);
  mount.appendChild(canvas);
  let t = 0, last = null, running = false;
  const setRunning = value => {
    if (running === value) return;
    running = value;
    last = null;
    renderer.setAnimationLoop(value ? now => {
      // ResizeObserver can run after this frame, or be delayed by other work.
      // Recheck actual visibility before animation and GPU submission.
      if (!isVisible()) {
        setRunning(false);
        return;
      }
      if (last !== null) t += Math.min((now - last) / 1000, 0.05) * 0.6;
      last = now;
      animate(t);
      controls.update();
      renderer.render(scene, camera);
    } : null);
  };
  return {
    root,
    resize(width, height) {
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      resizeDrawingBuffer(renderer, width, height, Math.min(nativePixelRatio(), 2));
    },
    setRunning,
    dispose() {
      setRunning(false);
      canvas.removeEventListener("click", click);
      controls.dispose();
      disposeObject3D(root);
      key.shadow.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    }
  };
}

export default function SceneViewport({ selected, onSelect }) {
  const mountRef = useRef(null), apiRef = useRef(null), selectionRef = useRef(selected), onSelectRef = useRef(onSelect);
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => { onSelectRef.current = onSelect; }, [onSelect]);
  useEffect(() => {
    selectionRef.current = selected;
    if (apiRef.current) highlightSelection(apiRef.current.root, selected);
  }, [selected]);
  useEffect(() => {
    const mount = mountRef.current;
    const view = mount.closest("[data-view]");
    let failed = false;
    const isVisible = () => (!view || view.getAttribute("data-active") === "1") && mount.clientWidth > 0 && mount.clientHeight > 0;
    const sync = () => {
      const width = mount.clientWidth, height = mount.clientHeight;
      const visible = isVisible();
      if (visible && !apiRef.current && !failed) {
        try {
          apiRef.current = createViewport(mount, name => onSelectRef.current?.(name), isVisible);
          highlightSelection(apiRef.current.root, selectionRef.current);
          setUnavailable(false);
        } catch {
          failed = true;
          apiRef.current?.dispose();
          apiRef.current = null;
          setUnavailable(true);
        }
      }
      if (visible) apiRef.current?.resize(width, height);
      apiRef.current?.setRunning(visible);
    };
    const resize = new ResizeObserver(sync);
    resize.observe(mount);
    const observer = new MutationObserver(sync);
    if (view) observer.observe(view, { attributes: true, attributeFilter: ["data-active"] });
    sync();
    return () => {
      resize.disconnect();
      observer.disconnect();
      apiRef.current?.dispose();
      apiRef.current = null;
    };
  }, []);
  return <div className={styles.viewport}><div ref={mountRef} className={styles.canvasMount} />
    {unavailable && <div className={styles.unavailable} role="status">3D preview is unavailable. WebGL is required.</div>}
  </div>;
}
