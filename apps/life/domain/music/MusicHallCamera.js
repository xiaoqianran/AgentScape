import {Vector3} from 'three';
import {managedHostWorld} from '../../../../application/scene/ManagedHostBindings.js';
import {getGrandPianoGeometry} from '../../../../modules/rendering/geometry/GrandPiano.js';
import {pianoId} from './LifeMusicHall.js';

const vector = value => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);
const validPose = pose => vector(pose?.position) && vector(pose?.target) &&
  pose.position.some((n, i) => n !== pose.target[i]);

/** Only inspect the actual initialized renderer; never allocate a probe context.
 * Unknown or software devices default to the inexpensive piano. Explicit high
 * detail remains available for inspection regardless of the detected device.
 */
export function automaticPianoDetail(renderer) {
  try {
    const gl=renderer?.backend?.gl??renderer?.getContext?.();
    const ext=gl?.getExtension?.('WEBGL_debug_renderer_info');
    const name=ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):'';
    if(!name||/swiftshader|llvmpipe|softpipe|software|lavapipe|basic render|warp/i.test(name))return false;
    // Trust positive device names, not browser-branded masked strings.
    return /nvidia|geforce|radeon|amd|intel|apple|mali|adreno|powervr/i.test(name);
  } catch {
    return false;
  }
}

/** Local viewport only. Reframe the real instrument once, never move the player or own a render loop. */
export function createMusicHallCamera(scene, savedDistrictPose, onDetail=()=>{}) {
  const world = managedHostWorld(scene);
  const rig = world.rendering;
  let saved = validPose(savedDistrictPose) ? savedDistrictPose : null;
  let districtPose = null;
  let choice='auto',revision=0;
  function detail(active){
    const id=++revision;
    const piano=world.store.get(pianoId)?.object;
    const view=getGrandPianoGeometry(piano);
    const high=Boolean(active&&view&&(choice==='high'||choice==='auto'&&automaticPianoDetail(rig?.renderer)));
    onDetail(high?'loading':'low');
    if(!view)return;
    void view.setDetail(high).then(()=>{
      if(id===revision&&high)onDetail('high');
    }).catch(error=>{
      if(id!==revision)return;
      onDetail('low');
      console.warn('Open Grand detail unavailable',error);
    });
  }
  return {
    get districtPose() { return districtPose; },
    setQuality(value){
      if(!['auto','high','low'].includes(value)||choice===value)return;
      choice=value;detail(Boolean(districtPose));
    },
    setActive(active) {
      if (!rig || Boolean(districtPose) === active) return;
      const piano = world.store.get(pianoId)?.object;
      if (!active) {
        // Release the heavyweight visual before the first navigation step.
        detail(false);
        rig.applyCameraState(districtPose);
        districtPose = null;
        return;
      }
      const current = rig.cameraState();
      if (!piano || !current) return;
      detail(true);
      if (saved) {
        // The engine has restored the user's actual concert orbit from the bundle.
        districtPose = saved;
        saved = null;
        return;
      }
      districtPose = current;
      const at = (x, y, z) => piano.localToWorld(new Vector3(x, y, z)).toArray();
      rig.applyCameraState({position: at(2.05, 2.22, 2.45), target: at(0, .80, -.23)});
    }
  };
}
