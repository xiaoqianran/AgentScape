# Aurora azimuth observatory — reusable candidate

`observatoryInstrument.mjs` is plain, serializable content: a mechanical draft,
two-step skill recipe and world candidate. The separate trusted acceptance
criteria and cases are exports for the experiment host, not candidate-provided
evidence. No runtime core path registers this instrument type.

The station is a freestanding dark basalt-colored base, metal pedestal,
24-mark dial and gold indicator. A physical revolute joint on `azimuth_pointer`
rotates to the calibrated 1.35 rad stop and returns to zero. The moving
part has its own colliders. Markers are decorative; sphere/cylinder primitive
colliders remain box approximations in MechanicalAssetDraft. Existing
asset action names `open` / `close` represent those two motor targets, not
an invented open-ended angle-control or optical simulation API.

## Real acceptance

```sh
npx vitest run tests/mcp/evolution-observatory.test.js
```

Actual headless MCP with the AgentScape physics and navigation runtime verifies:

- Draft admission, named pivot and material/mesh geometry in real exported GLB;
  declaration itself remains a candidate, not physical proof.
- Publishing a version and referencing it in two fresh worlds at distinct
  positions; actual solver angle settles near 1.33816 rad and returns to
  approximately zero. The part-scoped receipt matches the current motor
  result, and the independent acceptance criterion passes.
- Cross-identity invocation is rejected. Actual asset access still follows
  existing host policy; this is not a new world authorization mechanism.
- World save references the published version. After restore, prior
  action evidence is absent, and both actions are physically re-executed.
- A separate commissioning stop crosses the pointer trajectory without
  initial penetration. Actual solver contact blocks the same joint around
  0.52317 rad, yielding STALL, error around 0.82683 vs 0.08 tolerance, no
  verified state promotion, and no passing OPEN receipt.

This candidate is authored here by a development agent, not presented as
independently discovered by a live resident. Geometry export is verified;
no subjective visual quality, rendered browser screenshot, finger contact,
real optical measurement, or arbitrary motor control claim is made.
