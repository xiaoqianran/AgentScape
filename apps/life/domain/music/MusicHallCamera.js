import {Vector3} from 'three';
import {managedHostWorld} from '../../../../application/scene/ManagedHostBindings.js';
import {pianoId} from './LifeMusicHall.js';

const vector = value => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);
const validPose = pose => vector(pose?.position) && vector(pose?.target) &&
  pose.position.some((n, i) => n !== pose.target[i]);

/** Local viewport only. Reframe the real instrument once, never move the player or own a render loop. */
export function createMusicHallCamera(scene, savedDistrictPose) {
  const world = managedHostWorld(scene);
  const rig = world.rendering;
  let saved = validPose(savedDistrictPose) ? savedDistrictPose : null;
  let districtPose = null;
  return {
    get districtPose() { return districtPose; },
    setActive(active) {
      if (!rig || Boolean(districtPose) === active) return;
      if (!active) {
        rig.applyCameraState(districtPose);
        districtPose = null;
        return;
      }
      const piano = world.store.get(pianoId)?.object;
      const current = rig.cameraState();
      if (!piano || !current) return;
      if (saved) {
        // The engine has restored the user's actual concert orbit from the bundle.
        districtPose = saved;
        saved = null;
        return;
      }
      districtPose = current;
      const at = (x, y, z) => piano.localToWorld(new Vector3(x, y, z)).toArray();
      rig.applyCameraState({position: at(1.8, 1.95, 2.05), target: at(0, .62, -.16)});
    }
  };
}
