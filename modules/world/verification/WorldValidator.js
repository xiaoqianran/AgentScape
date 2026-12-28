import { compileValidationFindings } from './Finding.js';
import { physicalLayoutEvidence } from './PhysicalLayoutEvidence.js';

export class WorldValidator {
  constructor(runtime) { this.runtime = runtime; }

  run({ worldRevisionId = null } = {}) {
    const snapshot = this.runtime.spatial.snapshot();
    this.runtime.sceneGraph.update(snapshot);
    const hard = [], advisory = [];
    const ids = [...snapshot.keys()];
    const physicalIds=ids.filter(id=>{
      const record=this.runtime.store?.get(id);
      return record?.manifest?.capabilityLevel!=='visual' &&
        (record?.manifest?.capabilityLevel==='physical'||record?.manifest?.physics || this.runtime.physics?.entries?.has(id));
    });
    const physicalSet=new Set(physicalIds);
    const expectedCarryOverlap=(object,other)=>this.runtime.interactions.heldByAgent?.(object)===other
      || this.runtime.interactions.heldByAgent?.(other)===object;
    const physics=physicalLayoutEvidence(this.runtime.physics,physicalIds,{ignorePair:expectedCarryOverlap});
    for(const hit of physics.penetrations){
      hard.push({...hit,code:hit.other==='$environment'?'P_ENVIRONMENT_OVERLAP':'P_OVERLAP',message:'Collider penetration exceeds tolerance'});
    }
    for(const hit of physics.unknown)advisory.push({...hit,code:'P_NOT_VERIFIED',message:'Physical layout could not be verified'});

    // Absolute height is not an engine-wide ground plane. Unsupported-looking
    // objects remain a visual advisory; actual ground penetration is above.
    for (const id of ids) {
      const bounds=snapshot.get(id).bounds;
      const record=this.runtime.store?.get(id);
      const bottom=record?.manifest?.id==='agent' && record.manifest.source?.kind==='builtin'
        ? record.object.position.y : bounds.min[1];
      if(bottom>0.12){
        const relations=this.runtime.sceneGraph.list({subject:id});
        if(!relations.some(r=>r.predicate==='ON'||r.predicate==='INSIDE')&&!this.runtime.interactions.isHeld?.(id))
          advisory.push({code:'G_FLOATING',object:id,message:'Object appears unsupported',measure:bounds.min[1]});
      }
    }

    const relations=this.runtime.sceneGraph.list();
    const relationKeys=new Set(relations.map(edge=>`${edge.subject}|${edge.predicate}|${edge.object}`));
    const visualBoundsCache=new Map();
    for(const [object,other] of this.runtime.spatial.overlapPairs({margin:0.015,snapshot})){
      if(expectedCarryOverlap(object,other))continue;
      // Physical pairs are judged by actual loaded shapes, including their
      // rotations, parts, sensor and collision-layer settings.
      if(physicalSet.has(object)&&physicalSet.has(other))continue;
      if(this.runtime.spatial.visualOverlapDisproved?.(object,other,visualBoundsCache))continue;
      if(relationKeys.has(`${object}|INSIDE|${other}`)||relationKeys.has(`${other}|INSIDE|${object}`))continue;
      advisory.push({code:'V_OVERLAP',object,other,message:'Visual bounding volumes overlap (not physical penetration evidence)'});
    }

    for(const edge of relations){
      if(edge.predicate==='ON'&&!relationKeys.has(`${edge.object}|SUPPORTS|${edge.subject}`))
        hard.push({code:'R_ASYMMETRIC',object:edge.subject,other:edge.object,message:'ON relation missing inverse SUPPORTS relation'});
    }
    const report={
      schema:1,ok:hard.length===0,counts:{hard:hard.length,advisory:advisory.length},
      hard,advisory,physics,coverage:{objects:ids.length,relations:relations.length}
    };
    report.findings=compileValidationFindings(report,{worldRevisionId:worldRevisionId||this.runtime.currentWorldRevision?.revision?.id||null});
    return report;
  }
}
