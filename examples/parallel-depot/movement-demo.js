import * as THREE from 'three';
import { startMovementTrial, outbound, inbound, east } from './movement-trial.js';
import { B } from './world.js';
import './movement.css';

const el = id => document.getElementById(id);
const steps = n => String(n).padStart(3, '0');
const colors = [0xcf4d30, 0x006c75];

// Presentation only. The target rings and name tags never enter navigation,
// actor perception or the physical scene's acceptance checks.
export function mountMovementDemo(fixture, view, camera) {
  const {scene} = fixture.host;
  document.title = '途中改向 · AgentScape';
  document.body.classList.add('trial');
  el('depot').hidden = true;
  el('movement').hidden = false;
  view.background = new THREE.Color(0x262d32);
  camera.position.set(0, 13, 10);
  camera.lookAt(0, .3, .25);
  camera.updateMatrixWorld();
  const markers = [outbound, east].map((target, i) => {
    const ring = new THREE.Mesh(new THREE.RingGeometry(.37,.46,48),
      new THREE.MeshBasicMaterial({color:colors[i], toneMapped:false}));
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(target[0], .025, target[2]);
    view.add(ring);
    const trail = new THREE.InstancedMesh(new THREE.CircleGeometry(.055, 12), ring.material, 128);
    trail.count = 0;
    trail.frustumCulled = false;
    view.add(trail);
    const label = document.createElement('span');
    label.className = i ? 'tag east' : 'tag west';
    label.textContent = i ? 'B' : 'A';
    el('stage').append(label);
    return {ring, label, trail};
  });
  const point = new THREE.Vector3();
  const dot = new THREE.Matrix4().makeRotationX(-Math.PI / 2);
  const trace = () => {
    const {positions} = fixture.telemetry();
    markers.forEach((marker, i) => {
      const p = positions[i], {trail, prev} = marker;
      if (!p || trail.count >= 128 || (prev && Math.hypot(prev[0] - p[0], prev[2] - p[2]) < .15)) return;
      trail.setMatrixAt(trail.count++, dot.setPosition(p[0], .016, p[2]));
      trail.instanceMatrix.needsUpdate = true;
      marker.prev = p;
    });
  };
  let run, finished = false, aspect, last = {};
  function log(tick, text) {
    const item = document.createElement('li'), time = document.createElement('span');
    time.textContent = steps(tick);
    item.append(time, text);
    el('events').append(item);
  }
  function showState(next) {
    if (next.heardAt != null && last.heardAt == null) log(next.heardAt, 'A 听到西侧召回声');
    if (next.turnedAt != null && last.turnedAt == null) {
      log(next.turnedAt, 'A 改向，原终点作废');
      markers[0].ring.position.z = inbound[2];
    }
    if (next.stoppedAt != null && last.stoppedAt == null) {
      log(next.stoppedAt, '你已停下 A');
      markers[0].ring.visible = false;
    }
    if (next.endedAt != null && last.endedAt == null) log(next.endedAt, 'A 结束移动');
    const active = next.endedAt == null && next.stoppedAt == null;
    el('ticks').textContent = steps(next.steps);
    el('west-state').textContent = active ? (next.revision ? '折返中' : '前往货架') : '等待共同提交';
    if (fixture.host.world.locomotion.status(B).status === 'arrived') el('east-state').textContent = '等待共同提交';
    el('turn').disabled = !active || next.revision > 0;
    el('stop').disabled = !active;
    last = next;
  }
  function draw() {
    if (aspect !== camera.aspect) {
      aspect = camera.aspect;
      camera.fov = Math.min(82, Math.max(47, 2 * Math.atan(.5 / aspect) * 180 / Math.PI));
      camera.updateProjectionMatrix();
    }
    const {positions} = fixture.telemetry();
    markers.forEach(({label}, i) => {
      // Undo/redo rebuilds the physical bodies across render frames.
      label.style.visibility = positions[i] ? 'visible' : 'hidden';
      if (!positions[i]) return;
      point.fromArray(positions[i]);
      point.y += 2.15;
      point.project(camera);
      label.style.left = (point.x + 1) * 50 + '%';
      label.style.top = (1 - point.y) * 50 + '%';
    });
    if (run && !finished && last.steps !== run.read().steps) showState(run.read());
  }
  function reportError(error) {
    el('summary').textContent = '操作中止，' + (error.code ?? error.message);
    el('summary').dataset.state = 'error';
  }
  el('start').onclick = async () => {
    const signal = el('signal').value;
    el('start').disabled = el('signal').disabled = true;
    try {
      run = startMovementTrial(scene, {recallAt:signal === 'off' ? null : Number(signal)});
      log(0, 'A 和 B 同时出发');
      el('east-state').textContent = '前往货架';
      el('summary').dataset.state = 'running';
      showState(run.read());
      trace();
      const stopTrace = scene.subscribeSimulationStep(trace);
      const [a, b] = await run.done.finally(stopTrace);
      finished = true;
      showState(run.read());
      el('turn').disabled = el('stop').disabled = true;
      const verified = job => job.status === 'succeeded' && job.result.verification.status === 'verified';
      el('west-state').textContent = verified(a) ? (a.result.value.revision ? '已折返' : '已到达')
        : a.status === 'cancelled' ? '已取消' : '未到达';
      el('east-state').textContent = verified(b) ? '已到达' : '未到达';
      if (!verified(b) || (!verified(a) && a.status !== 'cancelled')) throw Error('目标未通过验证');
      log(last.steps, '两人共同提交');
      el('summary').textContent = '本轮完成。两人的移动记为一次操作，可以一起撤销。';
      el('summary').dataset.state = 'committed';
      el('undo').disabled = false;
    } catch (error) { reportError(error); }
  };
  el('turn').onclick = () => run.redirect();
  el('stop').onclick = () => run.stop();
  for (const op of ['undo', 'redo']) el(op).onclick = async () => {
    el(op).disabled = true;
    try {
      const {value} = await scene.history({operation:op});
      if (!value.applied) throw Error('历史记录不可用');
      const undone = op === 'undo';
      el(undone ? 'redo' : 'undo').disabled = false;
      markers.forEach(({ring, trail}, i) => {
        ring.visible = !undone && (i === 1 || last.stoppedAt == null);
        trail.visible = !undone;
      });
      el('west-state').textContent = undone ? '已撤销' : last.stoppedAt != null ? '已取消' : last.revision ? '已折返' : '已到达';
      el('east-state').textContent = undone ? '已撤销' : '已到达';
      el('summary').textContent = undone ? '两人已一起回到出发位置。' : '已恢复两人的最终位置。';
      el('summary').dataset.state = undone ? 'undone' : 'committed';
    } catch (error) { reportError(error); }
  };
  return {
    draw,
    async dispose() {
      if (run && !finished) {
        run.dispose();
        await run.done;
      }
    }
  };
}
