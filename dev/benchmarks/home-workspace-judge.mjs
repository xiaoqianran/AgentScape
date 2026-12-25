// Only detached observations from the trusted Home fixture enter this judge.
// It has no world, browser, clock, transport, or action methods.
const counter = n => Number.isSafeInteger(n) && n >= 0;
const connected = world => world?.display?.source==='remote' && world.display.reason==='connected';
const cupDesk = world => {
  const s=world?.support;
  return world?.cupId==='blue-cup' && s?.subject==='blue-cup' && s.predicate==='ON' &&
    s.object==='study-desk' && s.surfaceId==='top';
};

export const hasDeskContact = s => s?.truth==='true' && s.verified===true &&
  s.evidenceKind==='solver-contact+spatial-geometry' && s.geometrySupported===true &&
  Number.isSafeInteger(s.contactCount) && s.contactCount>0;

export function judgeHomeWorkspace(before, after) {
  const a=before?.world, b=after?.world, support=b?.support;
  const checks={
    observedWorld:counter(a?.revision) && counter(b?.revision) && b.revision>=a.revision &&
      counter(a.tick) && counter(b.tick) && b.tick>=a.tick,
    cupWasUnplaced:cupDesk(a) && a.support.truth==='false' && a.support.verified===false,
    cupOnDesk:cupDesk(b) && hasDeskContact(support),
    remoteConnected:connected(a) && connected(b),
    ownerLampChanged:before?.ownerLamp===false && after?.ownerLamp===true,
    guestLampUnchanged:before?.guestLamp===false && after?.guestLamp===false,
  };
  return {status:Object.values(checks).every(Boolean)?'verified':'incomplete',checks};
}
