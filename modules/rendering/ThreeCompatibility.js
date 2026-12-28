import {REVISION} from 'three';

// Private renderer bridges need explicit real-device verification per revision.
// Public API consumers are not version-gated here.
// r188: owned MRT disposal, dynamic/streamed/hierarchy Gaussian storage,
// and temporal meshlet index compaction passed on PC2 RTX 4060.
// Unknown revisions keep the safe fallback instead of probing private internals.
const verified=Object.freeze({ownedMrt:['187','188'],gaussianStorage:['187','188'],meshletCompaction:['187','188']});
export function hasVerifiedThreeBridge(name,revision=REVISION){return verified[name]?.includes(revision)===true;}
