import {expect,it} from 'vitest';
import {hasVerifiedThreeBridge} from '../../modules/rendering/ThreeCompatibility.js';
it('private bridges are only admitted on explicitly validated renderer revisions',()=>{
 for(const bridge of ['ownedMrt','gaussianStorage','meshletCompaction']){
   expect(hasVerifiedThreeBridge(bridge,'187')).toBe(true);
   expect(hasVerifiedThreeBridge(bridge,'188')).toBe(true);
   expect(hasVerifiedThreeBridge(bridge,'189')).toBe(false);
 }
 expect(hasVerifiedThreeBridge('unrecognised','188')).toBe(false);
});
