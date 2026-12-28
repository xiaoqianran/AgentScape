# Optional packed visual tiles

The existing geometry-only local 3D Tiles 1.1 REPLACE profile remains the default. Pack support only replaces the byte source of existing hierarchy GLBs; it does not introduce a renderer, collision system or VGS codec. Inspired by [WebGPU Virtual Mesh](https://github.com/ericflo/webgpu-virtual-mesh/tree/563e2b04bdfeeb52ebbcc7da6d061f2a433a4167). No upstream runtime or model assets are included.

## Format

Use one immutable, same-origin concatenation of complete tile GLBs per tileset. Add to the document extras:

    {"agentscapePackedGLB":{"version":1,"uri":"<sha256>.pack","sha256":"<sha256>","byteLength":123456,"etag":"\"<strong-etag>\""}}

Replace placeholders with actual values: the SHA-256 of the concatenation must be the package filename, and ETag must be the exact strong HTTP entity tag of that immutable package (including quotes). Each packed tile retains its ordinary content.uri and extras.bytes/extras.sha256, adding extras.packedOffset (a zero-based integer byte offset). Unpacked sibling tiles remain valid. All bytes must fit the declared package and existing individual tile limit. Pack size is limited to 1 TiB; no full pack is required in browser memory. The digest identifies the immutable package; each retrieved GLB's SHA-256 independently verifies the exact admitted bytes without downloading the full package.

## Hosting

Serve the pack uncompressed, with Range support (HTTP 206, exact Content-Range and matching strong ETag); if Content-Length is supplied it must equal the requested span. For a viewer on another origin, allow Range and expose Content-Range, Content-Length, Content-Encoding and ETag via CORS. The pack is fetched without credentials or redirects. Weak/missing ETag, wrong offsets/length, 200 full responses, corrupted data and unavailable ranges fall back to the original individual GLB under the same byte/hash checks and deadline. Never retry a canceled read. Keep GLBs on disk/CDN for portability and fallback.

Only simultaneously admitted, same-version adjacent pages are coalesced (up to eight pages and 8 MiB per batch, single pages have their original limit). Each page keeps its existing reservations until the fetch settles; the shared transfer stops when all callers cancel. The independently verified encoded-content cache still keys on tile hash and size. No speculative reads, additional whole-span allocation or GPU resource owner.

## Reproducible fixture

Run `node dev/experiments/world/create-visual-tileset-fixture.mjs --packed` to generate a local 21-tile terrain with both portable GLBs and packed variant. Put the generated files at a Range-capable HTTP origin, configure the strong ETag above, and load the generated manifest as before. Use the same geometry/camera path when comparing against unpacked mode; track real first-draw time, frame p95, bytes, requests, and budget peaks, not a GPU-only headline. Existing scene/physics APIs are unchanged.

This profile is not native VGS1/VMZ8 support and does not claim the upstream standalone renderer's triangle counts or GPU benchmark.
