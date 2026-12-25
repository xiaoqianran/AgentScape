# Agent Host: independent framework consumer acceptance

The executable fixture is `tests/browser/agent-adapter-consumer.spec.js`. Run it from a checkout with project dependencies and Playwright Chromium installed:

```sh
npm run libraries:build
npm run test:browser -- tests/browser/agent-adapter-consumer.spec.js
```

The consumer registers a developer-owned `workshop-rules` adapter using the documented public Host constructor. Its decision loop is deterministic and does not import Pi or DSH or call any model endpoint. It is not a claim that any named third-party framework has been certified.

The test uses a fresh production Studio build, real Chromium, a real loopback Agent Host and restricted MCP server, and isolated test identities. To avoid claiming the locally configured Host port, Playwright relays Studio's standard loopback port to an ephemeral test Host; health and streamed task results come from that real Host, not from recorded or mocked responses. The chosen adapter advances real Studio actor jobs, and the Host's finalizer independently checks the same world and terminal evidence.

An exploratory run without the retreat step deliberately remains an incomplete result: the door motor reached and settled at −1.35000008 rad (target −1.35), and the asset interaction receipt was verified, but the world check returned `P_OVERLAP` for the actor and cabinet bounding volumes at the approach position. That finding is about the validator's bounding volumes, not proof that the physics solver penetrated the cabinet. The final test objective explicitly includes returning to the actor's observed starting position through real navigation before verification. It does not remove, override, or bypass the world-valid requirement.

A separate run writes a visible chair but omits actual verification and returns invented completion metadata; it must remain incomplete. Cancellation is cooperative and does not roll back a committed scene operation. The fixture checks disabled or unknown adapter IDs, middleware authorization against a second owner, the restricted tool catalog, and expiration of a retained tool handle after completion. A registered Node module is trusted host code, not an operating-system sandbox or a separate actor role.

## Result

PC2 production browser gate: **1/1 passed**, 15.959 s for the browser case (27.7 s including build and preview). Studio discovered and selected `Workshop Rules`; its actual NDJSON result was `completed / verified:true` following the successful physical open and navigation jobs. An independent owner MCP call verified the live door receipt. The visible unverified chair remained `incomplete / SCENE_VERIFICATION_MISSING`, the stopped run returned `cancelled / RUN_CANCELLED`, and the foreign owner lookup returned `SESSION_NOT_FOUND`. No model API was called.
