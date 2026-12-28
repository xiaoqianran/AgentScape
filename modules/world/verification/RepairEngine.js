import { assertFindingRevision, compileValidationFindings, normalizeFinding } from './Finding.js';
import { physicalLayoutEvidence } from './PhysicalLayoutEvidence.js';

export class RepairEngine {
  constructor(runtime) { this.runtime = runtime; }

  async repair(report, { maxRepairs = 20, worldRevisionId = null, silent = false } = {}) {
    const currentRevisionId=worldRevisionId || this.runtime.currentWorldRevision?.revision?.id || null;
    const findings=(report?.findings?.length?report.findings:compileValidationFindings(report||{},{worldRevisionId:currentRevisionId})).map((item,index)=>normalizeFinding(item,{index}));
    assertFindingRevision(findings,currentRevisionId);
    const hardFindings=findings.filter((finding)=>finding.severity==='hard');
    const beforeCounts=report?.counts || {hard:hardFindings.length,advisory:findings.filter((finding)=>finding.severity==='advisory').length};
    const before = this.runtime.snapshot();
    const applied = [];
    const ignored=[];
    for (const finding of hardFindings.slice(0, maxRepairs)) {
      if (!finding.repair.eligible) { ignored.push({findingId:finding.id,code:finding.code,reason:'NOT_REPAIRABLE'}); continue; }
      const candidates = finding.repair.strategy === 'separate_overlap'
        ? finding.affectedObjects : finding.affectedObjects.slice(0, 1);
      const objectId = candidates.find(id => this.runtime.interactions.supports?.(this.runtime.store.get(id), 'move') !== false);
      if (!objectId) {
        ignored.push({ findingId:finding.id, code:finding.code, reason:'MOVE_UNSUPPORTED' });
        continue;
      }
      // Legacy below-zero reports do not establish a floor or its height.
      if (finding.repair.strategy === 'lift_to_ground') {
        ignored.push({findingId:finding.id,code:finding.code,reason:'GROUND_GEOMETRY_REQUIRED'});
        continue;
      }
      if (finding.repair.strategy === 'separate_overlap') {
        const checked=()=>physicalLayoutEvidence(this.runtime.physics,[objectId],{ignorePair:(a,b)=>
          this.runtime.interactions.heldByAgent?.(a)===b || this.runtime.interactions.heldByAgent?.(b)===a});
        const current=checked();
        if(current.status!=='verified'||!current.penetrations.some(hit=>finding.affectedObjects.includes(hit.other))){
          ignored.push({findingId:finding.id,code:finding.code,reason:'PENETRATION_NOT_VERIFIED'});
          continue;
        }
        const record = this.runtime.store.get(objectId);
        const p = record.object.position.toArray();
        let solved = false;
        for (const [dx, dz] of [[0.25,0],[-0.25,0],[0,0.25],[0,-0.25],[0.5,0],[0,0.5]]) {
          this.runtime.interactions.move(objectId, [p[0]+dx, p[1], p[2]+dz],{silent});
          const result=checked();
          if(result.status==='verified'&&!result.penetrations.length){ solved=true;break; }
        }
        if (solved) applied.push({ findingId:finding.id,code: finding.code, object: objectId, action: 'separate_overlap' });
        else { this.runtime.interactions.move(objectId, p,{silent}); ignored.push({findingId:finding.id,code:finding.code,reason:'REPAIR_SEARCH_EXHAUSTED'}); }
        continue;
      }
      ignored.push({findingId:finding.id,code:finding.code,reason:'STRATEGY_UNSUPPORTED'});
    }
    this.runtime.sceneGraph.changed();
    const after = this.runtime.validator.run({worldRevisionId:currentRevisionId});
    if (after.counts.hard > beforeCounts.hard) {
      await this.runtime.restoreSnapshot(before);
      return { status:'repair-failed',accepted: false, reason: 'hard_findings_increased', before: beforeCounts, after: after.counts, applied: [], ignored, findingsConsumed:hardFindings.map((finding)=>finding.id) };
    }
    return { status:'repair-applied',accepted: true, before: beforeCounts, after: after.counts, applied, ignored, findingsConsumed:hardFindings.map((finding)=>finding.id) };
  }
}
