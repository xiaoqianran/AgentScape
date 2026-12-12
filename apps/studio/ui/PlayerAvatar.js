import avatarUrl from '../assets/player/player-anime.glb?url';
import motionUrl from '../assets/player/player-motion-library.glb?url';
import { loadDetachedGltf } from '../../../modules/asset/AssetModule.js';
import { MToonMaterialLoaderPlugin, VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';
import { MToonNodeMaterial } from '@pixiv/three-vrm/nodes';
import { retargetPlayerClips, createPlayerMotion } from './PlayerMotion.js';
import { createAvatarGrounding } from './AvatarGrounding.js';
import { disposeObject3D } from '../../../modules/rendering/disposeObject3D.js';

// The two loads settle independently so a successful sibling is also freed
// when the other fails. Ownership transfers only after the rig is ready.
export async function loadAvatar(avatar, href, renderer) {
  const [rig, animation] = await Promise.allSettled([
    loadDetachedGltf(new URL(avatarUrl, href).href,
      { plugins: [parser => new VRMLoaderPlugin(parser, renderer?.isWebGPURenderer ? {
        mtoonMaterialPlugin:new MToonMaterialLoaderPlugin(parser, { materialType:MToonNodeMaterial })
      } : {})] }),
    loadDetachedGltf(new URL(motionUrl, href).href)
  ]);
  const gltf = rig.status === 'fulfilled' ? rig.value : null;
  const source = animation.status === 'fulfilled' ? animation.value : null;
  let motion = null, grounding = null, attached = false;
  try {
    if (avatar.disposed) return;
    if (rig.status === 'rejected') throw rig.reason;
    if (animation.status === 'rejected') throw animation.reason;
    const vrm = gltf.userData.vrm;
    const model = vrm?.scene;
    if (!model) throw new Error('Missing VRM humanoid');
    VRMUtils.rotateVRM0(vrm);
    motion = createPlayerMotion(vrm, retargetPlayerClips(source, vrm));
    // Fit the rest rig before playback; a moving pose is not a stable ruler.
    grounding = createAvatarGrounding(vrm, avatar.group);
    model.traverse(node => { if (node.isMesh) { node.castShadow = true; node.receiveShadow = true; } });
    motion.update(0, false, false);
    avatar.supportY = grounding.update();
    avatar.grounding = grounding;
    avatar.motion = motion;
    avatar.state = 'ready';
    attached = true;
  } finally {
    if (source) disposeObject3D(source.scene);
    if (!attached) {
      motion?.dispose();
      grounding?.pivot.removeFromParent();
      if (gltf) disposeObject3D(gltf.scene);
    }
  }
}
