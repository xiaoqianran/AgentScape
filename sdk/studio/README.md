# AgentScape Studio (optional)

Install with npm install agentscape3d-studio.

**agentscape3d-studio** contains the bundled Studio and static website, independent of the lightweight semantic Core and its dependencies.

~~~bash
npx agentscape3d-studio web --port 4173
~~~

It binds to 127.0.0.1 by default. Use --host 0.0.0.0 only if sharing with other devices is intended. The package also exposes startStudio({ host, port }) from agentscape3d-studio/cli.

The npm site uses the CLI (or `startStudio`) to serve legacy asset URLs from the same fingerprinted files. For generic static hosting (GitHub Pages, Vercel or another file server without these aliases), build the repository with `npm run build` and deploy `dist/`; it intentionally retains all compatibility files.

The static site can use a separately configured MCP backend; its presence does not grant an AI agent permissions. Studio execution and approval policies remain application concerns. See docs/sdk-packages.md.

## Single-host world runtime

Install the optional Engine alongside Studio to enable a local source directory:

```bash
agentscape start --worlds ./worlds --port 4173
agentscape list
agentscape run ./world.ts --worlds ./worlds
```

Add compatible manifest directories without restarting the host. Local source execution requires explicit approval in Studio. The directory-enabled host is loopback-only; standalone static Studio remains dependency-free. See [Runtime Host](https://github.com/xiaoqianran/AgentScape/blob/main/docs/architecture/runtime-host.md).
