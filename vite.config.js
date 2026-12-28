import { fileURLToPath } from "node:url";
import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { splitRapierWasm } from "./dev/splitRapierWasm.js";
import { capabilityDevPlugin } from "./dev/capabilityDevPlugin.js";
import { worldRepositoryPlugin } from "./dev/worldRepositoryPlugin.js";
import { nativeScenePlugin } from "./dev/nativeScenePlugin.js";
import { discoverExampleWorlds, exampleWorldPlugin } from "./dev/exampleWorldPlugin.js";
import { startServer as startAgentGateway, loadEnvFile, DEFAULT_BASE_URL, DEFAULT_MODEL } from "./apps/server/openai-compatible-agent-gateway.mjs";

// URL.pathname stays percent-encoded; fileURLToPath gives Rollup a real path on every OS.
const fromRoot = (relative) => fileURLToPath(new URL(relative, import.meta.url));

function localAgentGatewayPlugin(env) {
  return {
    name: "agentscape-local-agent-gateway",
    apply: "serve",
    configureServer(server) {
      if (process.env.VITEST) return;
      const local = {};
      loadEnvFile(".env.local", local);
      const settings = { ...env, ...local };
      const apiKey = settings.AGENTSCAPE_LLM_API_KEY || settings.AGENTSCAPE_TEST_LLM_API_KEY;
      if (!apiKey) {
        console.warn("[AgentScape] LLM Gateway not started: API key is missing");
        return;
      }
      // Route the same-origin capability API to the local gateway by default.
      if (!process.env.AGENT_ADAPTER_URL) {
        const host = settings.AGENTSCAPE_LLM_HOST || settings.AGENTSCAPE_TEST_LLM_HOST || "127.0.0.1";
        const port = settings.AGENTSCAPE_LLM_PORT || settings.AGENTSCAPE_TEST_LLM_PORT || 8788;
        if (["127.0.0.1", "localhost", "::1"].includes(host) && /^\d+$/.test(String(port)) && Number(port) > 0 && Number(port) <= 65535) {
          process.env.AGENT_ADAPTER_URL = `http://${host === "::1" ? "[::1]" : host}:${port}/agent`;
        }
      }
      const gateway = startAgentGateway({
        baseUrl: settings.AGENTSCAPE_LLM_BASE_URL || settings.AGENTSCAPE_TEST_LLM_BASE_URL || DEFAULT_BASE_URL,
        apiKey,
        model: settings.AGENTSCAPE_LLM_MODEL || settings.AGENTSCAPE_TEST_LLM_MODEL || DEFAULT_MODEL,
        models: settings.AGENTSCAPE_LLM_MODELS || settings.AGENTSCAPE_TEST_LLM_MODELS || undefined,
        host: settings.AGENTSCAPE_LLM_HOST || settings.AGENTSCAPE_TEST_LLM_HOST || "127.0.0.1",
        port: settings.AGENTSCAPE_LLM_PORT || settings.AGENTSCAPE_TEST_LLM_PORT || 8788
      });
      gateway.on("error", (error) => console.error("[AgentScape] LLM Gateway failed:", error.message));
      server.httpServer?.once("close", () => gateway.close());
    }
  };
}

// New clients use content-addressed URLs; preserve legacy URLs for an
// already-open older Studio tab. The aliases are revalidated, never immutable.
function playerAssetCompatibilityPlugin() {
  const names=['player-anime','player-motion-library'];
  return {
    name:'agentscape-player-asset-compatibility',
    configureServer(server) {
      server.middlewares.use((req,res,next)=>{
        const name=names.find(item=>req.url?.split('?')[0]==='/assets/'+item+'.glb');
        if(!name)return next();
        req.url='/apps/studio/assets/player/'+name+'.glb';
        next();
      });
    },
    generateBundle:{
      order:'post',
      handler(_,bundle){
        for(const name of names){
          const asset=Object.values(bundle).find(entry=>entry.type==='asset'&&entry.fileName.startsWith('assets/'+name+'-')&&entry.fileName.endsWith('.glb'));
          if(!asset)this.error('Missing fingerprinted player resource '+name);
          this.emitFile({type:'asset',fileName:'assets/'+name+'.glb',source:asset.source});
        }
      }
    }
  };
}

function observatoryRoutePlugin() {
  const redirect = (req, res, next) => {
    const path = req.url?.split("?", 1)[0];
    if (path !== "/observatory" && path !== "/home" && path !== "/starter" && path !== "/studio" && path !== "/imagination") return next();
    const query = req.url?.includes("?") ? req.url.slice(req.url.indexOf("?")) : "";
    res.statusCode = 308;
    res.setHeader("Location", `${path}/${query}`);
    res.end();
  };
  return {
    name: "observatory-route",
    enforce: "post",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const pathname = req.url?.split("?", 1)[0];
        if (pathname === "/starter/" || pathname === "/starter/index.html") {
          req.url = req.url.replace(pathname, "/apps/starter/index.html");
        }
        if (pathname === "/home/" || pathname === "/home/index.html" || pathname === "/imagination/" || pathname === "/imagination/index.html") {
          req.url = req.url.replace(pathname, "/apps/spline-home/index.html");
        }
        if (pathname === "/observatory/" || pathname === "/observatory/index.html") {
          req.url = req.url.replace(pathname, "/apps/observatory/index.html");
        }
        if (pathname === "/studio/" || pathname === "/studio/index.html") {
          req.url = req.url.replace(pathname, "/index.html");
        }
        if (pathname === "/" || pathname === "/index.html") {
          req.url = req.url.replace(pathname, "/apps/spline-home/index.html");
        }
        redirect(req, res, next);
      });
    },
    configurePreviewServer(server) { server.middlewares.use(redirect); },
    generateBundle: {
      order: "post",
      handler(_, bundle) {
        const starter = bundle["apps/starter/index.html"];
        if (starter) {
          delete bundle["apps/starter/index.html"];
          this.emitFile({ type: "asset", fileName: "starter/index.html", source: starter.source });
        }
        const studio = bundle["index.html"];
        if (studio) {
          delete bundle["index.html"];
          this.emitFile({ type: "asset", fileName: "studio/index.html", source: studio.source });
        }
        const home = bundle["apps/spline-home/index.html"];
        if (home) {
          delete bundle["apps/spline-home/index.html"];
          this.emitFile({ type: "asset", fileName: "home/index.html", source: home.source });
          this.emitFile({ type: "asset", fileName: "imagination/index.html", source: home.source });
          this.emitFile({ type: "asset", fileName: "index.html", source: home.source });
        }
        const entry = bundle["apps/observatory/index.html"];
        if (entry) {
          delete bundle["apps/observatory/index.html"];
          this.emitFile({ type: "asset", fileName: "observatory/index.html", source: entry.source });
        }
      }
    }
  };
}

export default defineConfig(({ mode, command }) => {
  // .env files take precedence, but inline CI variables must still be visible.
  const env = { ...process.env, ...loadEnv(mode, process.cwd(), "") };
  Object.assign(process.env, env);
  const devHost = String(env.AGENTSCAPE_DEV_HOST || "127.0.0.1").trim() || "127.0.0.1";
  // Pin the dev origin: browser drafts are isolated per origin, so Vite
  // silently drifting to another port strands them and breaks open tabs.
  const devPort = Number(env.AGENTSCAPE_DEV_PORT) || 5174;
  const exampleRoot = fromRoot("./");
  const examples = discoverExampleWorlds(exampleRoot);
  const legacy = mode === "three-r187";
  const legacyRoot=fromRoot("./dev/three-r187/node_modules/three/");
  const legacyAliases=legacy?[
    {find:/^three$/,replacement:legacyRoot+"build/three.module.js"},
    {find:/^three\/webgpu$/,replacement:legacyRoot+"build/three.webgpu.js"},
    {find:/^three\/tsl$/,replacement:legacyRoot+"build/three.tsl.js"},
    {find:/^three\/addons\//,replacement:legacyRoot+"examples/jsm/"},
    {find:/^three\//,replacement:legacyRoot}
  ]:[];
  return {
    base: "/",
    ...(legacy?{cacheDir:"node_modules/.vite-r187"}:{}),
    // Scanning all build inputs blocks React on every example and Studio.
    // Keep the graph stable when Studio opens (late optimization can invalidate
    // in-flight imports). Add new CommonJS browser dependencies here.
    optimizeDeps: command === "serve" && !process.env.VITEST ? {
      noDiscovery: true,
      include: [
        "react", "react-dom", "react-dom/client", "react/jsx-runtime", "react/jsx-dev-runtime",
        "midi-file", "zustand", "sucrase", "semver/functions/satisfies.js", "es-module-lexer", "@babel/parser",
        "@gltf-transform/core", "@gltf-transform/extensions", "@gltf-transform/functions",
        "three", "three/webgpu", "three/tsl", "zod", "zod/v4", "ajv", "ajv/dist/2020.js"
      ]
    } : undefined,
    // Use the official external-WASM Recast entry in browser builds. Node
    // tests and SDKs continue using the published compatibility entry.
    resolve: { alias: [...legacyAliases,...(command === "build" ? [{find:/^@recast-navigation\/wasm$/,replacement:"@recast-navigation/wasm/wasm"}] : [])] },
    plugins: [exampleWorldPlugin({root:exampleRoot,worlds:examples}), nativeScenePlugin({ projectRoots: ['examples/native-scene/project'] }), react(), splitRapierWasm(), playerAssetCompatibilityPlugin(), observatoryRoutePlugin(), capabilityDevPlugin(), localAgentGatewayPlugin(env), worldRepositoryPlugin(env)],
    test: {
      include: ["tests/**/*.test.js"],
      // Physics/WASM world fixtures each own native resources; cap concurrent
      // workers so desktop and CI runs do not compete with dozens of runtimes.
      maxWorkers: 4
    },
    server: {
      host: devHost,
      port: devPort,
      strictPort: true,
      warmup: { clientFiles: ["./apps/spline-home/src/main.jsx"] },
      allowedHosts: true,
      watch: {
        // .tmp holds whole checkouts (77k files); scanning it stalls every
        // dev request for tens of seconds on Windows. Never watch scratch.
        ignored: ["**/.venv/**", "**/__pycache__/**", "**/.git/**", "**/dist/**", "**/.tmp/**", "**/.tmp-*/**", "**/.studio-world-repository/**"]
      }
    },
    preview: {
      host: devHost,
      allowedHosts: true
    },
    build: {
      rollupOptions: {
        input: {
          examples: fromRoot('./examples/index.html'),
          ...Object.fromEntries(examples.filter(world=>world.previewFile).map(world=>['example-'+world.slug,fromRoot('./'+world.previewFile)])),
          worldWorkspaces: fromRoot('./examples/digital-workspace/worlds/index.html'),
          musicHall: fromRoot('./examples/music-hall/index.html'),
          musicEstate: fromRoot('./examples/music-estate/index.html'),
          mountainObservatory: fromRoot('./examples/mountain-observatory/index.html'),
          rehearsalLoft: fromRoot('./examples/rehearsal-loft/index.html'),
          lifeCafeSeat: fromRoot('./examples/life-cafe-seat/index.html'),
          planetariumLounge: fromRoot('./examples/planetarium-lounge/index.html'),
          rehearsalLadder: fromRoot('./examples/rehearsal-loft/ladder.html'),
          canalStation: fromRoot('./examples/canal-station/index.html'),
          sampleLab: fromRoot('./examples/sample-lab/index.html'),
          archiveSearch: fromRoot('./examples/archive-search/index.html'),
          lifeResidentCollaboration: fromRoot('./examples/life-resident-collaboration/index.html'),
          hearingHandoff: fromRoot('./examples/hearing-handoff/index.html'),
          parallelDepot: fromRoot('./examples/parallel-depot/index.html'),
          servicePassage: fromRoot('./examples/service-passage/index.html'),
          freightLift: fromRoot('./examples/freight-lift/index.html'),
          freightHandoff: fromRoot('./examples/freight-lift/handoff.html'),
          nativeScene: fromRoot('./examples/native-scene/index.html'),
          codeExample: fromRoot('./examples/three-code/index.html'),
          starter: fromRoot('./apps/starter/index.html'),
          life: fromRoot('./apps/life/index.html'),
          studio: fromRoot('./index.html'),
          observatory: fromRoot('./apps/observatory/index.html'),
          home: fromRoot('./apps/spline-home/index.html')
        }
        // No manualChunks: Rollup splits shared modules per entry automatically,
        // so light pages no longer download the Studio's physics/post-processing stack.
      }
    }
  };
});
