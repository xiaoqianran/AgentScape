// Minimal mutable transform owned by a non-rendering host.
export const createPoseRecord = (position = [0,0,0]) => ({
  transform: {position, quaternion: [0,0,0,1], scale: [1,1,1]}, userData: {},
});
