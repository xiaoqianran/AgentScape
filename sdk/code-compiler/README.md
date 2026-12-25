# AgentScape code compiler (local preview)

For trusted development tools or CI that need a portable Code Project, without physics, MCP or Studio. This uses the same WorldCompiler and offline project-library snapshots as the complete Engine. It is private; from the repo run `npm ci` then `npm pack ./sdk/code-compiler`, and install that tarball into the consumer.

```js
import { buildCodeProject } from 'agentscape3d-code-compiler';
const project = await buildCodeProject({
  id:'demo', entry:'main.ts',
  files:{ 'main.ts':'export function createProject(){ return {}; }' }
});
```

A disk entry can use the project's installed dependencies; virtual files use the bounded, offline resolver. Compilation does not start a world or execute the generated project. This is not a security sandbox for untrusted build toolchains.
