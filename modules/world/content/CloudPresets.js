// Preset metadata and parameters are renderer-independent, not world entities.
export const CUMULUS_ID = 'cloud-lab-cumulus';
export const CUMULUS_PRESET=Object.freeze({form:'cumulus',seed:18,baseHeight:6,topHeight:28,noiseScale:.13,tint:0xffffff,maxDistance:150});
export function createCumulusLayer({seed=18,...overrides}={}){
  return {...CUMULUS_PRESET,...overrides,form:'cumulus',seed};
}
