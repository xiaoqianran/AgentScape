// Reuse the authenticated transport, session manager, real solver-backed woodland
// and world_operation_* handlers. Do not accept arbitrary executor/runner options.
import {startServer} from './dist/apps/mcp-server/main.mjs';
export function startSceneServer({tokens,port,root,dataRoot,studioOrigins}={}) {
  return startServer({tokens,port,root,dataRoot,studioOrigins,toolProfile:'scene',codeExecution:{mode:'disabled'}});
}
