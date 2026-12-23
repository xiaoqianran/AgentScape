# Legacy headless object pages: direct and HTTP

The remote `world_observe` contract returns managed object summaries in live insertion order, current actor information, the first 100 incident relations in graph order, total and continuation. Building a full Scene API observation just to discard it is not part of this contract. The narrow path retains the lifecycle/ownership and graph freshness checks. It does not enumerate native entities, run unrelated project read callbacks, inspect all affordances, or serialize unrelated object state. A broken unrelated read callback can still fail a full `scene_observe`; it no longer fails this compact page. Project callback purity is not enforced by JavaScript; any previous incidental side effects of those discarded reads are intentionally not replayed. Use an explicit action for mutations.

## Reproduce

Install the locked dependencies and build project libraries in both trees. Run the same harness from the candidate checkout on the same machine, changing only `BENCH_ROOT`:

```sh
BENCH_ROOT=/path/to/base node dev/benchmarks/headless-observe-page.mjs
BENCH_ROOT=/path/to/candidate node dev/benchmarks/headless-observe-page.mjs
```

On a Linux cloud machine (Xeon Platinum 8573C, Node v24.24.0), six fresh processes ran **base, new, new, base, base, new**. Baseline: `2e74a479a3b2c9bd858e833dd431cbc486540223`. Same default 64-object capacity, same woodland template, managed physical cup population, same live graph and actual authenticated Streamable HTTP MCP client. Fixtures are populated outside timing; no cap or authorization bypass is used for queries. Direct includes the whole host method; HTTP includes client, transport, server dispatch, authorization and output serialization, without world creation, rendering or external network latency. After three warmups per case, each process reports median of nine group averages (six calls per group for direct, two for HTTP). Values below are medians of three process medians per revision, not individual call percentiles. All twelve unique request cases returned identical full semantic response digests across six processes; the HTTP assertions additionally compare every field to the host response, excluding session ID and execution envelope.

| Objects | Offset / limit | Returned objects / relations | Direct ms, base → new | HTTP ms, base → new |
|---:|---:|---:|---:|---:|
| 4 | 0 / 1 | 1 / 0 | 0.769 → 0.012 | 13.01 → 10.94 |
| 4 | 0 / 50 | 4 / 4 | 0.878 → 0.052 | 10.43 → 10.94 |
| 4 | 3 / 1 | 1 / 0 | 0.640 → 0.006 | 10.12 → 9.06 |
| 4 | 4 / 25 | 0 / 0 | 0.541 → 0.004 | 9.47 → 9.99 |
| 16 | 0 / 1 | 1 / 10 | 1.537 → 0.037 | 11.09 → 8.91 |
| 16 | 0 / 50 | 16 / 96 | 1.505 → 0.256 | 11.87 → 9.73 |
| 16 | 15 / 1 | 1 / 12 | 1.631 → 0.040 | 9.67 → 7.98 |
| 16 | 16 / 25 | 0 / 0 | 1.137 → 0.003 | 9.98 → 8.86 |
| 64 | 0 / 1 | 1 / 56 | 5.092 → 0.143 | 13.11 → 8.64 |
| 64 | 0 / 50 | 50 / 100 | 5.486 → 0.323 | 15.08 → 8.49 |
| 64 | 63 / 1 | 1 / 20 | 5.419 → 0.100 | 13.76 → 7.98 |
| 64 | 64 / 25 | 0 / 0 | 4.303 → 0.003 | 11.88 → 7.23 |

[Six per-process measurements, response digests and exact production blobs](headless-observe-page.results.json).

At 64 objects the first object plus its 56 relations changed from **5.09 to 0.143 ms** in the host (~35.7×) and **13.11 to 8.64 ms** over HTTP (~1.52×). A broad 50-object page with the 100-edge cap was ~1.78× faster over HTTP. At four objects, HTTP varied around parity, including small regressions. Empty-page direct timings are microseconds, not evidence of a similar speedup on user requests. This is not a global engine claim.

The benchmark above measures warm reads. Dirty graph repair is still performed, including on an empty page; edge traversal may still visit all nonmatching edges. Functional tests separately cover graph repair, both layout variants, delete/reinsert, snapshot restore, unknown/closed sessions, native exclusions and an independent multi-actor depot.
