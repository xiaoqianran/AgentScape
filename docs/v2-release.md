# v2 development release

Version: 2.0.0-dev.1. Implementation phases are local work slices; GitHub PRs have not been created or merged automatically. The official npm Registry already lists `agentscape3d@1.0.0-beta.1` under `beta` (and currently `latest`). This historic Beta publication does not establish release acceptance of the current main commit.

## Release decision versus local engineering acceptance

Beta SDKs are continuously released to npm's latest tag after successful hosted SDK verification for the exact candidate commit. Bump only the affected public package manifests; a push to main selects exactly the changed versions. For mixed versions use a package-specific explicit dispatch to retry that package. Documentation-only changes do not require a version bump. Never reuse an immutable published version.

Independent first-use and long-duration/mobile validation remain stable product acceptance requirements, not beta publication prerequisites. Never fabricate independent evidence. The hosted SDK gate covers runtime, unit/integration tests, security audit, clean SDK consumer installation and package boundaries; browser and hardware evidence must be reported separately with known limitations.

## Reproduce

Use Node 22.12+ and npm. Run npm ci, npm run architecture:validate, npm run check, npm run test:mcp and npm run test:browser. Install Playwright Chromium first. Builds writing dist must run sequentially. Review npm audit before release.

Build the SDK with node dev/build-sdk.mjs, run npm pack in sdk/typescript and install the tarball in a fresh application. examples/recipes/table.json provides explicit colliders and a support surface. Admission and actual physical verification remain separate.

Real container tests require the Linux sandbox configured according to apps/mcp-server/PROGRAMMATIC-ASSETS.md and AGENTSCAPE_SANDBOX_INTEGRATION=1. They require no private model provider. Online generation/model-quality tests remain separate integrations.

## Stable product acceptance and evidence

- A person who did not develop the demo independently completes pickup, place, save and reopen; record elapsed time and problems. Agent automation cannot sign this requirement.
- Run CI on a clean hosted runner and review retained artifacts. Local success is not remote CI evidence.
- Confirm private security reporting, repository ownership and release permissions before publication. Beta npm publication is authorized by the continuous release policy above.
- Hardware GPU and mobile claims need measurements on those devices. Chromium software-rendering results cannot establish them.

## Versioning

Development builds use 2.0.0-dev.N; public SDK package versions evolve independently. Breaking format/API changes require explicit migration/version decisions. Unsupported major schemas are rejected. Keep the original 24 MCP tools until external client migration and an announced deprecation period. Portable bundles, projects and runtime snapshots have distinct responsibilities.

Release notes must state supported environments, capability levels, migration limits, known failures and exact validation platform. Retain browser/performance reports. Local implementation completion does not waive automated beta release gates or stable product acceptance.
