# AgentScape Life delivery roadmap

The game is an independent client built on the shared AgentScape world engine. Studio remains the creator interface; Life owns gameplay rules, not rendering, physics, navigation, permissions or persistence duplicates.

| Milestone | Acceptance boundary |
| --- | --- |
| M0 Baseline | One mainline; private Home workbench and immutable publication, controlled displays, persistent world host, cooperation, supported Modal Linux CLI / Linux desktop / Windows desktop with Volume restart and teardown evidence. |
| M1 Role contract | A player, an NPC and a separately authorized Agent can sit/stand on the same physical seat; competing seat claims, ceiling clearance, and revoked bearer must fail correctly. |
| M2 Playable slice | One player can walk home → café → shop, physically fulfil a coffee order, earn once, buy and place a real lamp, and reopen the saved world with the same balance, inventory, receipt and entity. |
| M3 District | Home, café, music hall, creation studio and shop inhabit one continuous world. Real actor movement, real instrument actions/receipts, controlled creation and authorized publication, two independently scoped residents coordinating a physical or work outcome. |
| M4 Persistent residents | Resident clock, schedules, needs, jobs and social relations in one authoritative persistent world. Resume due events rather than simulating frames or keeping AI/Sandboxes alive while offline. Multi-client and restart correctness. |
| M5 Delivery | External developers create and run Life from released SDKs, residents have only authorized MCP operations, human players need neither code nor Studio. Validate separate installation before releasing; no per-object bespoke CLI. |

M0 merged in PR #91 (`ac4fb3cc`); M1/M2 in #92 (`99e48738`); M3A/B in #94/#95 (`acafd202`, `673c9586`). The three coordinated npm 1.2.0 packages were released through #96. M4A adds a bounded local physical appointment on the ordinary player. M4B joins the trusted Node calendar and real physical world in one host with durable shift receipts and conservative crash recovery. M4C adds verified arrival at home and shared meeting history without offline rewards or fictitious relationships. M5A verifies the independent SDK consumer and packaged Life player; M5B adds a separate browser player for an SDK-authored district with local save/reopen. M4D connects the ordinary Life browser in explicit host mode: one Node-authoritative scene, scoped player walking and operator resident duties, read-only 3D committed pose markers, multi-client and process restart recovery. M4E adds one atomic hosted coffee preparation, physical delivery and wage operation, with the existing wallet and real cup support in the same authoritative bundle. These remain partial slices: remote shopping/inventory placement and instrument/workshop actions and full visual object replication, shared cross-device saves, general schedules/needs/jobs/relations, and importing arbitrary custom content into the built-in Life game remain outside this slice.

## M3 working agreements

- Keep the three original places and existing object identities. Add music hall / creation studio at x=-14/+14, with actual navigable entrances and persistent instrument/display entities. No reset of an old saved balance, receipt, lamp or order.
- The music and studio capabilities reuse the existing physical interaction and display/publication subsystems. A display must bind to an actual surface in this world, use the existing render loop and release resources; do not expose renderer/raw world objects to remote roles.
- A human enters from Life UI; residents act using their own scope, not the owner route. A verified physical outcome or actual publication/review is distinct from an accepted job, screen capture or scripted assertion.
- Keep game-specific policies in Life domain modules; do not add a new engine or duplicate generic services. Test interrupted/invalid actions and save/reopen.
- Native-engine comparisons are separate reproducible scenarios (frozen scene/asset/camera/quality and comparable load). Adopt demonstrated rendering or simulation improvements into the existing engine only after regression checks. Do not substitute Godot, Unity or Unreal for Life based on one static FPS baseline.
