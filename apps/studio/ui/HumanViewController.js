import * as THREE from 'three';
import { disposeObject3D } from '../../../modules/rendering/disposeObject3D.js';

export const HUMAN_VIEW_MODES = Object.freeze(['orbit', 'first', 'third']);
export const HUMAN_EYE_HEIGHT = 1.62;

// Query-only capsule: it is never spawned as an asset. Production Rapier answers whether the
// human volume fits before the camera is allowed to move there.
export const HUMAN_QUERY_MANIFEST = Object.freeze({
  physics:{ colliders:[ Object.freeze({ shape:'capsule', radius:0.3, halfHeight:0.5, translation:[0,0.82,0] }) ] }
});

// Spawning uses a wider probe so a pose that only just fits against a wall is rejected.
const SPAWN_QUERY_MANIFEST = Object.freeze({
  physics:{ colliders:[ Object.freeze({ shape:'capsule', radius:0.42, halfHeight:0.5, translation:[0,0.92,0] }) ] }
});

const FEET_CLEARANCE = 0.02;
const STEP_HEIGHT = 0.35;
const GROUND_PROBE_MARGIN = 0.025;
const WALK_SPEED = 3.1;
const RUN_SPEED = 6.2;
const GRAVITY = 9.81;
const LOOK_SENSITIVITY = 0.0026;
const MAX_PITCH = Math.PI / 2 - 0.06;
const MAX_FRAME_SECONDS = 0.05;
const THIRD_PERSON_DISTANCE = 3.2;
const UP = new THREE.Vector3(0, 1, 0);

const KEY_CODES = Object.freeze({
  KeyW:'forward', ArrowUp:'forward',
  KeyS:'back', ArrowDown:'back',
  KeyA:'left', ArrowLeft:'left',
  KeyD:'right', ArrowRight:'right',
  ShiftLeft:'shift', ShiftRight:'shift'
});

const VIEW_BUTTONS = Object.freeze([['orbit','轨道'],['first','第一人称'],['third','第三人称']]);

// A view-only avatar never enters ObjectStore, Physics or Navigation.
function createAvatar() {
  const group = new THREE.Group();
  group.name = '$human-view';
  group.userData.viewOnly = true;
  group.visible = false;
  return { group, disposed:false, state:'idle', supportY:null };
}

// Orbit stays the default; first / third person only take over while a mode is active.
export class HumanViewController {
  constructor({ world, ui = null, windowTarget = globalThis.window, blockLook = null } = {}) {
    const viewport = world?.rendering?.viewport?.();
    if (!viewport) throw new TypeError('HumanViewController requires an initialized RenderingSystem viewport');
    this.world = world;
    this.viewport = viewport;
    this.camera = viewport.camera;
    this.controls = viewport.controls;
    this.element = viewport.element;
    this.windowTarget = windowTarget;
    this.blockLook = typeof blockLook === 'function' ? blockLook : null;
    this.mode = 'orbit';
    this.keys = new Set();
    this.look = null;
    this.lastFrameTime = null;
    this.verticalVelocity = 0;
    this.initialSpawn = true;
    this.lastGroundedPosition = null;
    this.yaw = 0;
    this.pitch = -0.08;
    this.position = new THREE.Vector3();
    this.eye = new THREE.Vector3(0, HUMAN_EYE_HEIGHT, 0);
    this.orientation = new THREE.Quaternion(0, 0, 0, 1);
    this.manifest = HUMAN_QUERY_MANIFEST;
    this.orbitState = world.rendering.cameraState?.() || null;
    this.avatar = createAvatar();
    world.scene?.add?.(this.avatar.group);
    this.buttons = [];
    this.panel = null;

    this.onPointerDown = (event) => {
      if (this.mode === 'orbit' || event.button !== 0 || this.blockLook?.()) { this.look = null; return; }
      this.look = { x:event.clientX, y:event.clientY, id:event.pointerId };
    };
    this.onPointerMove = (event) => {
      if (!this.look || this.look.id !== event.pointerId) return;
      const dx = event.clientX - this.look.x;
      const dy = event.clientY - this.look.y;
      this.look.x = event.clientX;
      this.look.y = event.clientY;
      this.yaw -= dx * LOOK_SENSITIVITY;
      this.pitch = THREE.MathUtils.clamp(this.pitch - dy * LOOK_SENSITIVITY, -MAX_PITCH, MAX_PITCH);
    };
    this.onPointerUp = (event) => { if (this.look?.id === event.pointerId) this.look = null; };
    this.onPointerCancel = () => { this.look = null; };
    this.onKeyDown = (event) => {
      const key = KEY_CODES[event.code];
      if (!key || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.target?.matches?.('input, textarea, select')) return;
      this.keys.add(key);
      if (this.mode === 'orbit') return;
      event.preventDefault?.();
    };
    this.onKeyUp = (event) => {
      const key = KEY_CODES[event.code];
      if (key) this.keys.delete(key);
    };
    this.element.addEventListener('pointerdown', this.onPointerDown);
    this.element.addEventListener('pointermove', this.onPointerMove);
    this.element.addEventListener('pointerup', this.onPointerUp);
    this.element.addEventListener('pointercancel', this.onPointerCancel);
    this.windowTarget?.addEventListener?.('keydown', this.onKeyDown);
    this.windowTarget?.addEventListener?.('keyup', this.onKeyUp);
    this.onBlur = () => { this.keys.clear(); this.look = null; };
    this.windowTarget?.addEventListener?.('blur', this.onBlur);
    if (ui?.viewport) this.mountPanel(ui);
  }

  mountPanel(ui) {
    const panel = document.createElement('div');
    panel.className = 'cabin-views human-views';
    panel.setAttribute('aria-label','视角控制');
    for (const [mode, label] of VIEW_BUTTONS) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.setAttribute('aria-pressed', 'false');
      button.addEventListener('click', () => this.setMode(mode));
      panel.append(button);
      this.buttons.push({ mode, button });
    }
    const hint = document.createElement('span');
    hint.className = 'human-views-hint';
    this.hint=hint;
    hint.textContent = 'WASD 移动 · Shift 加速 · 拖动画面转视角';
    panel.append(hint);
    ui.viewport.append(panel);
    this.panel = panel;
    this.refreshPanel();
    this.refreshAvatarStatus();
  }

  refreshPanel() {
    if(this.hint)this.hint.textContent=this.mode==='orbit'
      ? '左键旋转 · 右键平移 · 滚轮缩放'
      : 'WASD 移动 · Shift 加速 · 拖动画面转视角';
    for (const { mode, button } of this.buttons) {
      const active = mode === this.mode;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    }
  }

  setMode(mode) {
    if (!HUMAN_VIEW_MODES.includes(mode) || mode === this.mode) return false;
    const previous = this.mode;
    if (mode === 'orbit') {
      this.controls.enabled = true;
      if (this.orbitState) this.world.rendering.applyCameraState?.(this.orbitState);
      this.look = null;
      this.keys.clear();
      this.avatar.group.visible = false;
    } else {
      if (previous === 'orbit') {
        const nextOrbit = this.world.rendering.cameraState?.() || this.orbitState;
        const resume = Boolean(this.lastGroundedPosition && this.orbitState && nextOrbit &&
          ['position','target'].every(key => nextOrbit[key]?.length === 3 &&
            nextOrbit[key].every((value,index)=>Math.abs(value-this.orbitState[key][index])<1e-4)));
        this.orbitState = nextOrbit;
        if (!this.placeFromView(resume)) return false;
      }
      this.controls.enabled = false;
      this.avatar.group.visible = mode === 'third';
    }
    this.mode = mode;
    if (mode === 'third') this.ensureAvatar();
    if (mode !== 'orbit') this.applyCamera();
    this.refreshPanel();
    this.refreshAvatarStatus();
    this.world.events?.emit?.('human-view.mode', { mode });
    return true;
  }

  // Only third-person rendering needs a visible rig. First-person collision and
  // camera movement do not depend on the avatar or animation library.
  ensureAvatar() {
    const avatar=this.avatar;
    const href=globalThis.window?.location?.href;
    if (!href || avatar.disposed || !['idle','error'].includes(avatar.state)) return;
    avatar.state='loading';
    delete avatar.error;
    void import('./PlayerAvatar.js').then(({loadAvatar})=>{
      if (!avatar.disposed) return loadAvatar(avatar,href,this.world.rendering?.renderer);
    }).catch(error=>{
      if (avatar.disposed) return;
      avatar.state='error';
      avatar.error=String(error);
      console.error('Player avatar loading failed',error);
    }).finally(()=>{
      if (!avatar.disposed) this.refreshAvatarStatus();
    });
  }

  // Prefer an authored initial spawn; resume an unchanged orbit view at the last safe pose.
  placeFromView(resume = false) {
    const euler = new THREE.Euler().setFromQuaternion(this.camera.quaternion, 'YXZ');
    this.yaw = euler.y;
    this.pitch = THREE.MathUtils.clamp(euler.x, -MAX_PITCH, MAX_PITCH);
    const target = this.controls?.target;
    const start = resume ? {position:this.lastGroundedPosition.toArray()} :
      this.initialSpawn ? this.world.environment?.humanSpawn : null;
    const spawn = this.resolveSpawn(target?.x ?? this.camera.position.x, target?.z ?? this.camera.position.z, start);
    if (!spawn) return false;
    const [x, z, y] = spawn;
    this.position.set(x, y, z);
    this.lastGroundedPosition = this.position.clone();
    this.initialSpawn = false;
    if (start && x === start.position[0] && z === start.position[2] && Array.isArray(start.target)) {
      const direction = new THREE.Vector3(...start.target).sub(this.position).sub(new THREE.Vector3(0,HUMAN_EYE_HEIGHT,0));
      this.yaw = Math.atan2(-direction.x,-direction.z);
      this.pitch = THREE.MathUtils.clamp(Math.atan2(direction.y,Math.hypot(direction.x,direction.z)),-MAX_PITCH,MAX_PITCH);
    }
    this.verticalVelocity = 0;
    this.applyCamera();
    return true;
  }

  resolveSpawn(x, z, start = null) {
    const groundY = this.world.environment?.layout?.groundY ?? 0;
    // The look-at target may sit against a wall, so the wider spawn probe decides first.
    const candidates = [[x,z,groundY],[this.camera.position.x,this.camera.position.z,groundY],[0,0,groundY]];
    if (Array.isArray(start?.position) && start.position.length === 3 && start.position.every(Number.isFinite)) {
      candidates.unshift([start.position[0],start.position[2],start.position[1]]);
    }
    const authored = Array.isArray(start?.position) && start.position.length === 3 && start.position.every(Number.isFinite);
    const bounds = this.world.environment?.layout?.bounds;
    const valid = (cx, cz) => !bounds?.min || !bounds?.max ||
      (cx >= bounds.min[0] && cx <= bounds.max[0] && cz >= bounds.min[1] && cz <= bounds.max[1]);
    const tryPose = (cx, cz, fromY, maxRise) => {
      if (!valid(cx,cz)) return null;
      const ground = this.groundHeight(cx, cz, fromY, maxRise);
      return ground !== null && this.clear(cx, cz, ground + FEET_CLEARANCE, SPAWN_QUERY_MANIFEST) ? [cx, cz, ground] : null;
    };
    for (const [i,[cx,cz,fromY]] of candidates.entries()) {
      const pose = tryPose(cx,cz,fromY,authored && i===0 ? STEP_HEIGHT : HUMAN_EYE_HEIGHT);
      if(pose) return pose;
    }
    // Deterministic bounded fallback when a camera target or authored spawn is blocked.
    // Every candidate must still have physical ground and a clear capsule.
    const [sx,sz,sy] = authored ? [start.position[0],start.position[2],start.position[1]] : [x,z,groundY];
    for (const radius of [0.75,1.5,3,5]) for (let i=0;i<8;i++) {
      const angle=i*Math.PI/4;
      const pose=tryPose(sx+Math.cos(angle)*radius,sz+Math.sin(angle)*radius,sy,HUMAN_EYE_HEIGHT);
      if(pose) return pose;
    }
    return null;
  }

  clear(x, z, y, manifest = this.manifest) {
    const physics = this.world.physics;
    if (typeof physics?.checkManifestPose !== 'function') return true;
    const pose = physics.checkManifestPose(manifest, [x, y, z]);
    if (!pose?.checked) return true;
    return Boolean(pose.clear);
  }

  groundHeight(x, z, fromY = null, maxRise = STEP_HEIGHT) {
    const physics = this.world.physics;
    const fallback = this.world.environment?.layout?.groundY ?? 0;
    if (typeof physics?.raycast !== 'function') return fallback;
    const baseY = fromY ?? this.position.y;
    const originY = baseY + maxRise + GROUND_PROBE_MARGIN;
    const hit = physics.raycast([x, originY, z], [x, originY - 6, z]);
    const height = hit?.point?.[1];
    return Number.isFinite(height) && height <= baseY + maxRise + 1e-5 ? height : null;
  }

  update(frameTime = null) {
    const dt = this.delta(frameTime);
    if (this.mode === 'orbit') {
      this.refreshAvatarStatus();
      return false;
    }
    const before = this.position.clone();
    this.integrate(dt);
    if (this.mode === 'third') {
      this.avatar.motion?.update(dt, Math.hypot(this.position.x-before.x,this.position.z-before.z)>0.0001, this.keys.has('shift'));
      if (this.avatar.grounding) this.avatar.supportY = this.avatar.grounding.update();
    }
    this.applyCamera();
    this.refreshAvatarStatus();
    // Another controller may flip the rig back on; the human view owns the camera while active.
    this.controls.enabled = false;
    return true;
  }

  refreshAvatarStatus() {
    if (!this.panel?.dataset) return;
    const data=this.panel.dataset;
    data.avatarState=this.avatar.state;
    if (this.avatar.error) data.avatarError=this.avatar.error;
    else delete data.avatarError;
    if (this.mode === 'third' && this.hint) {
      const hint=this.avatar.state==='loading'?'正在加载人物模型，可继续移动…':
        this.avatar.state==='error'?'人物加载失败，切换视角后可重试。':'WASD 移动 · Shift 加速 · 拖动画面转视角';
      if(this.hint.textContent!==hint)this.hint.textContent=hint;
    }
    if (this.mode !== 'orbit') {
      data.feetY=this.position.y.toFixed(3);
      data.visualSupportY=this.avatar.supportY === null ? '' : this.avatar.supportY.toFixed(3);
    }
  }

  delta(frameTime) {
    const time = Number.isFinite(frameTime) ? frameTime : (this.lastFrameTime ?? 0) + 16.7;
    if (this.lastFrameTime === null) {
      this.lastFrameTime = time;
      return 0;
    }
    const seconds = Math.min(MAX_FRAME_SECONDS, Math.max(0, (time - this.lastFrameTime) / 1000));
    this.lastFrameTime = time;
    return seconds;
  }

  integrate(dt) {
    if (!dt) return;
    const speed = this.keys.has('shift') ? RUN_SPEED : WALK_SPEED;
    const forwardInput = (this.keys.has('forward') ? 1 : 0) - (this.keys.has('back') ? 1 : 0);
    const strafeInput = (this.keys.has('right') ? 1 : 0) - (this.keys.has('left') ? 1 : 0);
    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);
    let dx = -sin * forwardInput + cos * strafeInput;
    let dz = -cos * forwardInput - sin * strafeInput;
    const length = Math.hypot(dx, dz);
    if (length > 0) {
      dx = dx / length * speed * dt;
      dz = dz / length * speed * dt;
    }
    this.moveHorizontally(dx, dz);
    this.verticalVelocity = Math.max(-14, this.verticalVelocity - GRAVITY * dt);
    const ground = this.groundHeight(this.position.x, this.position.z);
    if (ground !== null && ground <= this.position.y + STEP_HEIGHT + 1e-5 &&
        this.position.y + this.verticalVelocity * dt <= ground + FEET_CLEARANCE &&
        this.clear(this.position.x, this.position.z, ground + FEET_CLEARANCE)) {
      this.position.y = ground;
      this.verticalVelocity = 0;
      this.lastGroundedPosition = this.position.clone();
    } else {
      this.position.y += this.verticalVelocity * dt;
      if (this.lastGroundedPosition && this.position.y < this.lastGroundedPosition.y - 3) {
        this.position.copy(this.lastGroundedPosition);
        this.verticalVelocity = 0;
        this.keys.clear();
      }
    }
  }

  moveHorizontally(dx, dz) {
    if (!dx && !dz) return false;
    const y = this.position.y;
    const step = (x, z) => {
      const support = this.groundHeight(x, z, y);
      const nextY = support !== null && support > y ? support : y;
      if (nextY - y > STEP_HEIGHT + 1e-5 || !this.clear(x, z, nextY + FEET_CLEARANCE)) return false;
      // Clearance belongs to the query, never to the stored feet coordinate.
      this.position.set(x, nextY, z);
      return true;
    };
    const x = this.position.x;
    const z = this.position.z;
    if (step(x + dx, z + dz)) return true;
    // Prefer the larger component on flat walls. A nearly axial input can
    // otherwise spend every frame moving only its tiny sideways component.
    const alongX = Math.abs(dx) >= Math.abs(dz);
    if (dx && dz && (alongX ? step(x + dx, z) : step(x, z + dz))) return true;
    // Project onto two pairs of forward tangents (45° and ~63°). Each
    // candidate still needs full capsule clearance and never adds speed.
    for (const slope of [1, 2]) {
      const scale = 1 / (1 + slope * slope);
      // Use remaining head-on clearance before introducing lateral motion.
      if (step(x + dx * scale, z + dz * scale)) return true;
      for (const side of [-slope, slope]) {
        if (step(x + (dx - side * dz) * scale, z + (dz + side * dx) * scale)) return true;
      }
    }
    if (alongX ? dz && step(x, z + dz) : dx && step(x + dx, z)) return true;
    return false;
  }

  applyCamera() {
    this.eye.set(this.position.x, this.position.y + HUMAN_EYE_HEIGHT, this.position.z);
    this.orientation.setFromEuler(new THREE.Euler(this.pitch, this.yaw, 0, 'YXZ'));
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(this.orientation);
    if (this.mode === 'third') {
      const hit = this.world.physics?.raycast?.([this.eye.x, this.eye.y, this.eye.z], [
        this.eye.x - forward.x * THIRD_PERSON_DISTANCE,
        this.eye.y - forward.y * THIRD_PERSON_DISTANCE,
        this.eye.z - forward.z * THIRD_PERSON_DISTANCE
      ]);
      const distance = hit?.point ? Math.max(0.5, hit.distance - 0.3) : THIRD_PERSON_DISTANCE;
      this.camera.position.copy(this.eye).addScaledVector(forward, -distance);
    } else {
      this.camera.position.copy(this.eye);
    }
    this.camera.quaternion.copy(this.orientation);
    this.avatar.group.position.copy(this.position);
    this.avatar.group.quaternion.setFromAxisAngle(UP, this.yaw);
  }

  // The human view pose feeds interaction range so in-world actions use the real viewpoint.
  viewPose() {
    if (this.mode === 'orbit') return null;
    return { position:[...this.eye.toArray()], rotation:[...this.orientation.toArray()] };
  }

  resetForEnvironment() {
    this.look = null;
    this.keys.clear();
    this.verticalVelocity = 0;
    this.lastFrameTime = null;
    this.initialSpawn = true;
    this.lastGroundedPosition = null;
    this.controls.enabled = true;
    this.avatar.group.visible = false;
    this.mode = 'orbit';
    this.orbitState = this.world.rendering.cameraState?.() || null;
    this.refreshPanel();
  }

  dispose() {
    this.element.removeEventListener('pointerdown', this.onPointerDown);
    this.element.removeEventListener('pointermove', this.onPointerMove);
    this.element.removeEventListener('pointerup', this.onPointerUp);
    this.element.removeEventListener('pointercancel', this.onPointerCancel);
    this.windowTarget?.removeEventListener?.('keydown', this.onKeyDown);
    this.windowTarget?.removeEventListener?.('keyup', this.onKeyUp);
    this.windowTarget?.removeEventListener?.('blur', this.onBlur);
    if (this.mode !== 'orbit') this.setMode('orbit');
    this.avatar.group.parent?.remove?.(this.avatar.group);
    this.avatar.disposed = true;
    this.avatar.motion?.dispose();
    disposeObject3D(this.avatar.group);
    this.panel?.remove?.();
    this.panel = null;
    this.buttons = [];
    this.keys.clear();
  }
}
