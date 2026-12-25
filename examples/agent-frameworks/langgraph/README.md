# LangGraph observer (optional; trusted host code)

One read-only **real LangGraph JS** node uses the existing Agent Host adapter interface. The Host provides scoped tools and a cancellation signal. The graph calls only `scene_observe` on the existing restricted MCP connection; it cannot declare a world mutation verified. No Pi, DSH, OpenAI key, model request or LangSmith service is required. A static weather sign or an ordinary tool call does **not** need LangGraph: use this adapter only for an application already choosing that framework for orchestration.

Register the example from its own installation in your trusted server process:

```js
import { observer } from './observer.mjs';
const stack = await startLocalAgentStack({ adapters: [observer] });
// Select backend 'langgraph-observer'; close the host when finished.
```

**Reproduce without installing a framework into AgentScape.** Create an empty directory outside the repository. Copy this directory's `package.json` and `package-lock.json` into it and run `npm ci --ignore-scripts --no-fund --no-audit` there. From an AgentScape checkout with its normal dev dependencies run:

```sh
node dev/verify-langgraph-observer.mjs <absolute-external-directory>
```

The verifier refuses a repository/symlink installation; copies the example next to the independent packages, starts a real loopback Agent Host and MCP bridge on ephemeral ports, and registers the optional adapter. A fixture answers the Studio bridge's observation request with one object (`weather-board`). The test checks actual graph output, the Host receipt, the same world session, no mutation, zero model calls, and Pi/DSH unavailable. The Studio bridge reply is a fixture, **not** a real rendered or physical action. No framework-wide certification, autonomous planning, recovery or remote security boundary is claimed.

PC2 evidence: verified both the initial install and a fresh **offline npm ci** from this example lock. Node 24; `@langchain/langgraph` **1.8.2**, `@langchain/core` **1.5.7**; npm lock v3, 2 direct dependencies, **22 locked and installed packages**, 54,893,586 bytes in the initial installed dependency tree on PC2 (not npm compressed size). `/run` returned HTTP 200, `taskStatus=no-mutation`, `verified=false`, one `scene_observe` receipt. Core, Engine and the repository root acquired **zero** dependencies. Removing this example never removes a core capability. See the [upstream LangGraph JS repository](https://github.com/langchain-ai/langgraphjs) for the framework itself.
