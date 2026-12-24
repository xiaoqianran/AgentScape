const revoluteWords = ['door','lid','hinge','flap','valve','wheel','page','leaf','cover','knob','dial','门','盖','阀','轮','页','旋钮'];
const prismaticWords = ['drawer','slider','slide','抽屉','滑轨'];
const tokenize = name => String(name || '').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
const includesWord = (name, word) => /^[a-z]+$/.test(word)
  ? (name.match(/[a-z]+/g) || []).includes(word) : name.includes(word);

function suggestActions(name, jointType) {
  if (jointType === 'prismatic') return ['slide'];
  if (['page','leaf','页'].some(word => includesWord(name, word))) return ['turnPage'];
  if (['lid','cover','door','hinge','flap','门','盖'].some(word => includesWord(name, word))) return ['open','close'];
  if (['knob','dial','旋钮'].some(word => includesWord(name, word))) return ['adjust'];
  return ['rotateJoint'];
}

// A GLB node is reviewable by name only if it owns a distinct subset of the
// visible scene's mesh nodes. DFS intervals also identify a pivot and child
// mesh that would otherwise be suggested as two independent moving parts.
function bindingIndex(document) {
  const root=document.getRoot(), scene=root.getDefaultScene() || root.listScenes()[0];
  const counts=new Map(), ranges=new Map();
  for(const node of root.listNodes()) counts.set(node.getName(),(counts.get(node.getName())||0)+1);
  let meshNodes=0;
  function visit(node) {
    const start=meshNodes;
    if(node.getMesh()) meshNodes++;
    for(const child of node.listChildren()) visit(child);
    const name=node.getName();
    if(name && name.length<=128 && counts.get(name)===1 && meshNodes>start)
      ranges.set(name,[start,meshNodes]);
  }
  for(const node of scene?.listChildren() || []) visit(node);
  for(const [name,[start,end]] of ranges) if(end-start===meshNodes) ranges.delete(name);
  return {ranges,targets:{meshNodes,nodes:[...ranges.keys()],reason:meshNodes<2?'NO_SEPARATE_GEOMETRY':
    ranges.size?null:'NO_UNIQUE_PART_NAMES'}};
}

/** Name/URDF hints may propose a joint, but never grant an executable action. */
export class ArticulationCandidatePass {
  async run(context) {
    const candidates = [];
    const proposals = new Map((context.partProposal?.parts || [])
      .filter(part => part.node && ['revolute','prismatic'].includes(part.joint?.type))
      .map(part => [part.node, part]));
    for (const node of context.inspection.nodes) {
      const name = tokenize(node.name);
      if (!name) continue;
      const provider = proposals.get(node.name);
      const revolute = revoluteWords.some(word => includesWord(name, word));
      const prismatic = prismaticWords.some(word => includesWord(name, word));
      const jointType = provider?.joint.type || (revolute ? 'revolute' : prismatic ? 'prismatic' : null);
      if (!jointType) continue;
      candidates.push({
        node:node.name, jointType, ...(provider ? {partId:provider.id} : {}),
        source:provider ? 'joint-metadata' : 'node-name-heuristic',
        confidence:provider ? Math.min(1, Math.max(0, Number(provider.confidence) || 0.75))
          : name.includes('hinge') ? .75 : jointType === 'prismatic' ? .55 : .5,
        suggestedActions:suggestActions(name, jointType),
        executable:false, physicsVerified:false, requiresReview:true
      });
    }
    const index=context.interactionProposal && context.document ? bindingIndex(context.document) : null;
    let selected=candidates;
    if(index && !context.partProposal) {
      const best=new Map();
      for(const candidate of candidates) {
        const range=index.ranges.get(candidate.node)?.join(':');
        if(range && (!best.has(range) || candidate.confidence>best.get(range).confidence)) best.set(range,candidate);
      }
      selected=[...best.values()];
    }
    const partProposal = context.partProposal || (context.interactionProposal && selected.length ? {
      version:1,source:'node-name-heuristic',parts:selected.map((candidate,index)=>({
        id:'part_' + (index+1),node:candidate.node,joint:{type:candidate.jointType},
        confidence:candidate.confidence,requiresReview:true
      }))
    } : null);
    return { ...context, ...(partProposal ? {partProposal} : {}),
      articulation: { candidates:selected, ...(index ? {bindingTargets:index.targets} : {}), source:'structural-candidate-analysis' } };
  }
}
