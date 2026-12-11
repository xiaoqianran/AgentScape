// Conservative screen-space error in drawing-buffer pixels. Perspective
// projection depends on view-space depth, not radial distance: a tile at
// the edge of a wide view can otherwise be under-refined.
export function tileScreenSpaceError(node,{position,camera,frustum,viewportHeight=540}){
  if(node.error===0)return 0;
  if(camera&&frustum&&!frustum.intersectsBox(node.box))return 0;
  const projected=node.error*viewportHeight*.5*Math.abs(camera?.projectionMatrix.elements[5]??2);
  if(camera?.isOrthographicCamera)return projected;
  let distance=node.box.distanceToPoint(position);
  if(camera?.isPerspectiveCamera){
    const e=camera.matrixWorldInverse.elements,{min,max}=node.box;
    // Minimum positive view depth over the entire AABB, including shear
    // from a parented camera. Clamp near intersections conservatively.
    const z=e[2]*(e[2]>0?max.x:min.x)+e[6]*(e[6]>0?max.y:min.y)+e[10]*(e[10]>0?max.z:min.z)+e[14];
    distance=Math.min(distance,-z);
  }
  return projected/Math.max(.05,distance);
}

export function prioritizeTileNodes(nodes,{position,camera,frustum}){
  const ranked=nodes.map(node=>({node,visible:!camera||!frustum||frustum.intersectsBox(node.box),distance:node.box.distanceToPoint(position)}));
  ranked.sort((a,b)=>Number(b.visible)-Number(a.visible)||a.distance-b.distance||a.node.id.localeCompare(b.node.id));
  return ranked.map(({node})=>node);
}

// Choose a complete REPLACE target cut. Refinement always substitutes an
// entire sibling group; score each node at most once per selection.
export function selectTileCut(root,{position,camera,frustum,viewportHeight=540,targetError=4,maxTiles,previous=new Set()}){
  // A max heap avoids rescanning the whole cut after every refinement.
  // Insertion order breaks ties exactly as the former Set traversal did.
  const cut=new Set([root]),heap=[];
  let order=0;
  const better=(a,b)=>a.score>b.score||(a.score===b.score&&a.order<b.order);
  const enqueue=node=>{
    if(!node.children.length||cut.size-1+node.children.length>maxTiles)return;
    const threshold=previous.has(node)?targetError*1.15:targetError*.85;
    const score=tileScreenSpaceError(node,{position,camera,frustum,viewportHeight});
    if(!(score>threshold&&score>0))return;
    const item={node,score,order:order++};
    let i=heap.length;heap.push(item);
    while(i>0){
      const parent=(i-1)>>1;
      if(!better(item,heap[parent]))break;
      heap[i]=heap[parent];i=parent;
    }
    heap[i]=item;
  };
  const pop=()=>{
    const top=heap[0],last=heap.pop();
    if(heap.length){
      let i=0;
      while(i*2+1<heap.length){
        let child=i*2+1;
        if(child+1<heap.length&&better(heap[child+1],heap[child]))child++;
        if(!better(heap[child],last))break;
        heap[i]=heap[child];i=child;
      }
      heap[i]=last;
    }
    return top.node;
  };
  enqueue(root);
  while(heap.length){
    const best=pop();
    // A split never decreases cut size, so an unaffordable candidate
    // can be discarded permanently for this selection.
    if(cut.size-1+best.children.length>maxTiles)continue;
    cut.delete(best);
    for(const child of best.children)cut.add(child);
    for(const child of best.children)enqueue(child);
  }
  return prioritizeTileNodes([...cut],{position,camera,frustum});
}

// Cache only an exactly unchanged view and committed cut. Loading and first
// draw transactions still execute on every frame; a new cut invalidates this.
export function createTileCutSelector(root){
  let prior=null,result=null,selections=0,reused=0;
  const same=(a,b)=>a.length===b.length&&a.every((value,i)=>Object.is(value,b[i]));
  return {
    select(options){
      const {position,camera,frustum,viewportHeight,targetError,maxTiles,previous=new Set()}=options;
      const view=[...position.toArray(),camera?.type,viewportHeight,targetError,maxTiles,
        ...(camera?.projectionMatrix.elements||[]),...(camera?.matrixWorldInverse.elements||[]),
        ...(frustum?.planes.flatMap(p=>[p.normal.x,p.normal.y,p.normal.z,p.constant])||[])];
      const committed=[...previous];
      if(prior&&same(prior.view,view)&&same(prior.committed,committed)){
        reused++;return result.slice();
      }
      selections++;
      result=selectTileCut(root,options);
      prior={view,committed};return result.slice();
    },
    diagnostics(){return {selections,reused};},
    reset(){prior=null;result=null;}
  };
}

// Plan disjoint local transactions between two complete cuts. Refinement
// proceeds one sibling level at a time, while coarsening can jump directly
// to the desired ancestor. Unrelated branches never wait for each other.
export function planTileTransitions(root,active,target,{maxTiles,position,camera,frustum}){
  if(!active.length)return [{remove:[],add:[root],root}];
  const a=new Set(active),t=new Set(target),groups=[];
  const collect=(node,cut,out)=>{
    if(cut.has(node)){out.push(node);return;}
    for(const child of node.children)collect(child,cut,out);
  };
  const visit=node=>{
    if(a.has(node)&&t.has(node))return;
    if(a.has(node)){
      if(node.children.length)groups.push({root:node,remove:[node],add:node.children});
    }else if(t.has(node)){
      const remove=[];collect(node,a,remove);
      groups.push({root:node,remove,add:[node]});
    }else for(const child of node.children)visit(child);
  };
  visit(root);
  const priorities=new Map(prioritizeTileNodes(groups.map(g=>g.root),{position,camera,frustum}).map((node,i)=>[node,i]));
  // Coarsen first to free cut slots; growth must still be budgeted against
  // actual committed nodes when some of those coarsenings are not ready.
  groups.sort((x,y)=>Number(x.add.length>x.remove.length)-Number(y.add.length>y.remove.length)||priorities.get(x.root)-priorities.get(y.root));
  let count=active.length;
  return groups.filter(group=>{
    const next=count+group.add.length-group.remove.length;
    if(next>maxTiles)return false;
    count=next;return true;
  });
}

export function applyReadyTileTransitions(active,groups,{maxTiles,isReady}){
  const cut=new Set(active);
  let committed=0;
  for(const group of groups){
    // Do not publish a stale transition planned for an older active cut.
    if((!group.remove.length&&cut.size)||group.remove.some(node=>!cut.has(node))||group.add.some(node=>cut.has(node)&&!group.remove.includes(node)))continue;
    if(cut.size-group.remove.length+group.add.length>maxTiles||!group.add.every(isReady))continue;
    for(const node of group.remove)cut.delete(node);
    for(const node of group.add)cut.add(node);
    committed++;
  }
  return {cut:[...cut],committed};
}
