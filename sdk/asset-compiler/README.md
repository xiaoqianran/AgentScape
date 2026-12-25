# AgentScape asset compiler (local preview)

Validate and optimize an embedded GLB with the existing compiler without installing the Engine, Studio, physical solver or MCP. From the repo run `npm ci` and `npm pack ./sdk/asset-compiler`. Install the local tarball in your consumer; it is not published to npm.

```js
import {readFile} from 'node:fs/promises';
import {compileVisualAsset} from 'agentscape3d-asset-compiler';
const {manifest,optimizedBytes,quality} = await compileVisualAsset({
  bytes:new Uint8Array(await readFile('chair.glb')), assetId:'chair'
});
```

The visual entry never persists data, infers physical verification, starts a world, or needs a database. It returns validated bytes and a visual-only manifest. Installing this package alongside the scene server enables its existing recipe and import commands through the `./provider` adapter (advanced entry exposing the canonical AssetCompiler and recipe builder). Asset processing intentionally installs glTF Transform, whose dependencies include Sharp on Node. The optional external Python enrichment service is a different, independently deployed product.
