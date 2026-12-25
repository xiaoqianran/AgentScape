import {fileURLToPath} from 'node:url';
import {agentScapeFiber} from 'agentscape3d-fiber/vite';
export default {plugins:[agentScapeFiber({projectRoots:[fileURLToPath(new URL('./src/',import.meta.url))]})]};
