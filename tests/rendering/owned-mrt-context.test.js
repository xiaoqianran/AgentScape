import {it,expect,vi} from 'vitest';
import {releaseOwnedMrtContext} from '../../modules/rendering/OwnedMrtContext.js';
it('releases only the graph-owned MRT render objects and context keys',()=>{
 const owned={},foreign={},direct={mrt:null},ownContext={mrt:owned},otherContext={mrt:foreign};
 const objects=new Set(),a={context:ownContext},b={context:otherContext},c={context:direct};
 a.dispose=vi.fn(()=>objects.delete(a));b.dispose=vi.fn(()=>objects.delete(b));c.dispose=vi.fn(()=>objects.delete(c));
 for(const x of [a,b,c])objects.add(x);
 const contexts={own:ownContext,foreign:otherContext,direct};
 const renderer={_objects:{_renderObjects:objects},_renderContexts:{_renderContexts:contexts}};
 expect(releaseOwnedMrtContext(renderer,owned)).toBe(1);
 expect(a.dispose).toHaveBeenCalledOnce();expect(b.dispose).not.toHaveBeenCalled();expect(c.dispose).not.toHaveBeenCalled();
 expect([...objects]).toEqual([b,c]);expect(Object.keys(contexts)).toEqual(['foreign','direct']);
 expect(releaseOwnedMrtContext(renderer,owned)).toBe(0);expect(releaseOwnedMrtContext(renderer,null)).toBe(0);
});
