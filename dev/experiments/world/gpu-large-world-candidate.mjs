// Isolated, rejected Hillclimb candidate. Never installs itself in Runtime.
const edits=[
  [
    "function drawState(source){",
    "function aggregateBounds(bounds){\n  const box=new THREE.Box3(),min=box.min,max=box.max;\n  for(let j=0;j<bounds.length;j+=8){\n    min.x=Math.min(min.x,bounds[j]-bounds[j+4]);max.x=Math.max(max.x,bounds[j]+bounds[j+4]);\n    min.y=Math.min(min.y,bounds[j+1]-bounds[j+5]);max.y=Math.max(max.y,bounds[j+1]+bounds[j+5]);\n    min.z=Math.min(min.z,bounds[j+2]-bounds[j+6]);max.z=Math.max(max.z,bounds[j+2]+bounds[j+6]);\n  }\n  return box;\n}\n\n// Strict containment, not intersection. Keep a margin for Float32 GPU\n// plane arithmetic; ambiguous/tangent bounds still use normal compaction.\nfunction fullyContained(box,frustum){\n  return frustum.planes.every(({normal:n,constant:c})=>{\n    const x=n.x*(n.x>=0?box.min.x:box.max.x);\n    const y=n.y*(n.y>=0?box.min.y:box.max.y);\n    const z=n.z*(n.z>=0?box.min.z:box.max.z);\n    return x+y+z+c>(Math.abs(x)+Math.abs(y)+Math.abs(z)+Math.abs(c)+1)*1e-6;\n  });\n}\n\nfunction drawState(source){"
  ],
  [
    "    this.bounds=buildStaticInstanceBounds(source);",
    "    this.bounds=buildStaticInstanceBounds(source);\n    this.aggregate=aggregateBounds(this.bounds);"
  ],
  [
    "    this.disposed=false;this.computed=false;this.dispatches=0;this.active=false;this.dirty=false;",
    "    this.disposed=false;this.computed=false;this.dispatches=0;this.active=false;this.dirty=false;this.nativeContained=false;"
  ],
  [
    "    if(this.dirty){\n      this.frustum.setFromProjectionMatrix(this.clip,r.coordinateSystem,camera.reversedDepth);\n      for(let i=0;i<6;i++){",
    "    this.frustum.setFromProjectionMatrix(this.clip,r.coordinateSystem,camera.reversedDepth);\n    // All original instances must be drawn. Avoid a redundant GPU scan and\n    // copy, but never bypass a depth-occlusion candidate.\n    if(!hiz&&fullyContained(this.aggregate,this.frustum)){\n      this.nativeContained=true;\n      return false;\n    }\n    if(this.dirty){\n      for(let i=0;i<6;i++){"
  ],
  [
    "    this.activeBatches=0;\n    if(!this.batches.length",
    "    this.activeBatches=0;\n    for(const batch of this.batches)batch.nativeContained=false;\n    if(!this.batches.length"
  ],
  [
    "activeBatches:this.activeBatches,failures:this.failures",
    "activeBatches:this.activeBatches,nativeContainedBatches:live.filter(b=>b.nativeContained).length,failures:this.failures"
  ]
];
export function makeContainedCandidate(source){
  for(const [before,after] of edits){
    if(source.split(before).length!==2)throw Error('STATIC_CANDIDATE_BASELINE_CHANGED: '+before.slice(0,80));
    source=source.replace(before,after);
  }
  return source;
}
