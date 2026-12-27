# Public SDK world-author acceptance

A complete independent **author-side** example: Cedar reading garden (real
prismatic shade lift) and Harbor signal study (real revolute indicator). Both
use an explicitly installed local versioned pavilion provider, existing
mechanical drafts, authored local operator points, and the same bounded
`demonstrate_adjuster@1.0.0` recipe. No AgentScape source import, custom
engine, built-in map registration, Life host internals, renderer, paid service,
or AI provider is needed.

The example uses only the public, installed `agentscape3d-engine` and Three.js
packages. Trusted author code builds the provider; the SHA-256 identifies these
exact installed example source bytes, not a publisher identity. Save data
contains only references/data and generated asset bytes, never that provider
code or a grant. Authors must install the exact provider version/digest again;
missing/mismatched versions fail before the factory runs. A host can explicitly
register another version alongside the old one; selecting it is a content
migration, not implicit restoration of a different world.

The host owns a recipe catalog and per-actor/target policy. The author may
compile data and inspect criteria, but only the trusted host can authorize
each actual recipe step. These are local owner-level SDK operations, not a
remote role API or a sandbox. `requirePhysics: true` checks existing solver
receipts, not what a proposed recipe claims. Multi-step failures may partially
mutate the world, so hosts serialize writes and own durable side effects.

## Run from outside this repository

Build and pack from the repository (Node >=22.12, project dependencies already
installed; these are source checkout packages, not a claim of npm publication):

~~~sh
node dev/build-sdk.mjs --engine
npm pack ./sdk/engine --ignore-scripts --pack-destination <consumer>
npm pack ./node_modules/three --ignore-scripts --pack-destination <consumer>
~~~

In a new physical `<consumer>` directory outside the repository, install the
two emitted tarballs (use their actual names; with the dependency cache already
available, this works offline):

~~~sh
npm init -y
npm install --offline --ignore-scripts --no-audit --no-fund ./agentscape3d-engine-1.2.0.tgz ./three-0.187.0.tgz
# Copy examples/world-author/author.mjs here, unchanged.
node author.mjs
~~~

The script rejects source aliases, checks actor-visible authored purposes,
preflight missing assets/recipe versions, explicit installation and transfer,
denied/disabled grants, blocked authored stance, and three verified physical
jobs. It writes two portable bundles to its own temporary directory and
starts an independent Node process to reopen both with the same explicit
provider and fresh grant. It verifies the exact saved nonzero joint
coordinates, rejects a historical recipe receipt as fresh evidence, waits
through resumed motor settling, and then physically closes each original
device; the transferred canopy remains open. It deletes only its own temporary
bundles. To keep a world for distribution, use the ordinary public
`scene.save()` return value and retain the provider source/version separately.

The example is deterministic author/host validation of two layouts, not a
benchmark, autonomous resident Life service, production provider loader, or
arbitrary mechanical physics claim. An authored point must be physically
reachable and pass actual sight/sweep checks. During development, the lift's
sparse geometry and front point failed visibility; the author moved the point
beside a real supporting upright and sized that upright through the lift's
motion range. No verifier or permission check was disabled.

The existing `npm run sdk:verify` gate copies the example and its
`contract-types.mts` into its already installed clean npm consumer; it performs
strict public type checking and this Node journey with no second SDK install or
browser matrix.
