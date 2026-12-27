# Authored scientific stations

These two independent headless worlds compose already installed AgentScape
facilities. They do not install a science engine, introduce a new SDK API,
or require a model, GPU, browser, database or remote service.

The same `proof.mjs` runs against source in
`tests/integration/science-stations.test.js`, and against the existing packed
Engine and Extras npm consumer in `dev/verify-sdk-install.mjs`. For a separate
authoring project with those public packages installed, copy `author.mjs`
and `proof.mjs`, then run `node author.mjs`.

## 1. Cold-chain power outage chamber

Author an insulated case with a physical prismatic tray, and two identical
dynamic thermal samples. One sample rests on the tray; the other is physically
separated. The case root and actual `tray_slide` part have separate thermal v2
nodes, linked by an authored conductance. The case/ambient are ideally
insulated in this model (zero ambient loss). Contact conductance and material
properties are authored parameters, not measured hardware constants.

- The actual solver contact connects the tray part to the sample root. The
  source test inspects that part provenance; the external author uses the
  public measured temperatures, energy and body pose.
- Switch a 400 W tray heater on for 360 fixed steps (6 simulated seconds).
  A 250 W reserve heater trips the 500 W power bus. The delivered-watt reading and both
  heater power inputs go to zero delivery; already stored heat continues to
  redistribute. A detached identical sample stays at its initial
  temperature. The sum of the node internal-energy increases equals the
  electricity delivered, within a 1 μJ tolerance.
- Save at verified off, reopen with the required power codec, reconstruct
  trusted bindings and manually re-arm. Old power authorization is not
  restored. A host without the required codec rejects the save.

Observed on PC2 headless Rapier (K and J):

| State | Tray K | In-contact sample K | Isolated control K | Cumulative electrical J |
|---|---:|---:|---:|---:|
| 6 s powered | 296.728212 | 294.256303 | 293.15 | 2400 |
| 4 s after trip | 295.867075 | 294.997676 | 293.15 | 2400 |
| reopen | 295.867075 | 294.997676 | 293.15 | 2400 |
| explicit re-arm after 1 s off, 1 s powered | 296.409360 | 295.202122 | 293.15 | 2800 |

Energy-balance residual after re-arm: about 2.33e-10 J in this fixed test.
This is numerical conservation of the declared lumped model, not accuracy
against a real insulated box. The built-in time series retains its SI units.

## 2. Outdoor weather material calibration station

Use two identical metal coupons, impactor shapes, masses, drop heights and
listener positions. One coupon is exposed; the other has an actual collidable
canopy. Apply 10 seconds of authored rain at unit humidity, then hold
humidity constant while dropping the impactors. Both impacts are produced
by the physical solver on the same fixed tick, and the actor hears the
actual scheduled observation on the following tick.

| Measured quantity | Exposed coupon | Sheltered coupon |
|---|---:|---:|
| Moisture (unit interval) | 0.39346934 | 0 |
| Impact impulse (N·s) | 6.09010613 | 6.09010613 |
| Hearing radius (world units) | 10.11134717 | 12 |
| Actor audibility (unit interval) | 0.75731166 | 0.79550783 |

Remove the impactors from the exposure probes (they also physically occlude the
surface), then move the actual canopy away. After reopening with the required
surface codec, the previously sheltered coupon gains 0.09516258 moisture
in 2 seconds of rain. No old audible impact cue or active mount resumes
automatically. The host explicitly remounts the saved surface conditions.

The moisture/radius/audibility formulas are authored gameplay approximations,
not calibrated acoustic pressure, humidity sensor readings, chemistry, phase
change or weather forecast. The measurements are observations of the actual
simulation and intentionally distinguish runtime evidence from external-world
scientific validation. Neither example registers actor power/measurement
write permissions or changes a default engine dependency.
