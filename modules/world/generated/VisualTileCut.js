// Choose a complete REPLACE cut. Refinement always substitutes an entire
// sibling group, never an arbitrary subset that could leave a coverage hole.
export function selectTileCut(root,{position,camera,frustum,viewportHeight=540,targetError=16,maxTiles,previous=new Set()}){
  const score=node=>{
    if(!node.children.length)return 0;
    if(camera&&frustum&&!frustum.intersectsBox(node.box))return 0;
    const projected=node.error*viewportHeight*.5*Math.abs(camera?.projectionMatrix.elements[5]??2);
    const distance=Math.max(.05,node.box.distanceToPoint(position));
    return camera?.isOrthographicCamera?projected:projected/distance;
  };
  const cut=new Set([root]);
  while(true){
    let best=null,bestScore=0;
    for(const node of cut){
      if(!node.children.length||cut.size-1+node.children.length>maxTiles)continue;
      // Coarsening hysteresis prevents unnecessary cut churn near threshold.
      const threshold=previous.has(node)?targetError*1.15:targetError*.85;
      const value=score(node);
      if(value>threshold&&value>bestScore){best=node;bestScore=value;}
    }
    if(!best)break;
    cut.delete(best);for(const child of best.children)cut.add(child);
  }
  return [...cut].sort((a,b)=>a.box.distanceToPoint(position)-b.box.distanceToPoint(position)||a.id.localeCompare(b.id));
}
