// @ts-check
import * as z from 'zod/v4';
import { CUMULUS_ID } from '../../modules/world/content/CloudPresets.js';
import {projectEnvironmentProviderSchema,projectEnvironmentDependency} from '../../modules/world/spec/EnvironmentProvider.js';
import {objectInteractionPoints} from '../../modules/world/spec/ObjectInteractionPoints.js';
import {objectPurposes} from '../../modules/world/spec/ObjectPurposes.js';
import { BUILTIN_ENVIRONMENT_IDS } from '../../modules/world/content/environments.js';

export const sceneObjectIdSchema = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/);
export const sceneVector3Schema = z.tuple([z.number().finite().min(-10000).max(10000), z.number().finite().min(-10000).max(10000), z.number().finite().min(-10000).max(10000)]);
const quaternionSchema = z.tuple([z.number().finite(), z.number().finite(), z.number().finite(), z.number().finite()])
  .refine(value => Math.abs(Math.hypot(...value) - 1) < 0.0001, 'Quaternion must be normalized');
const scaleSchema = z.number().finite().min(0.05).max(20);
/** @returns {z.output<typeof sceneVector3Schema>} */
const origin = () => [0, 0, 0];
/** @returns {z.output<typeof quaternionSchema>} */
const identityQuaternion = () => [0, 0, 0, 1];
export const sceneTransformSchema = z.object({
  position: sceneVector3Schema.default(origin),
  quaternion: quaternionSchema.default(identityQuaternion),
  scale: scaleSchema.default(1)
}).strict();
const builtinAssetSchema = z.string().regex(/^builtin:\/\/[a-zA-Z][a-zA-Z0-9_-]{0,63}$/);
// Portable package paths only. No URL decoding, drive paths, ADS or traversal.
export const sceneResourcePathSchema = z.string().max(240).refine(value => {
  if (!value.startsWith('./')) return false;
  return value.slice(2).split('/').every(part =>
    /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(part) && !part.endsWith('.') &&
    !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part));
}, 'Expected a portable project-relative resource path');
export const sceneAssetRefSchema = z.union([builtinAssetSchema, z.string().regex(/^asset:\/\/sha256\/[a-f0-9]{64}$/), sceneResourcePathSchema]);
const sceneObjectSchema = z.object({
  id: sceneObjectIdSchema,
  asset: sceneAssetRefSchema,
  purposes: objectPurposes.optional(),
  interactionPoints: objectInteractionPoints.optional(),
  level: z.enum(['visual', 'physical', 'interactive']),
  transform: sceneTransformSchema.default(() => ({ position: origin(), quaternion: identityQuaternion(), scale: 1 }))
}).strict();
export const sceneProjectSchema = z.object({
  schema: z.literal('agentscape.scene-project'),
  schemaVersion: z.union([z.literal(1),z.literal(2),z.literal(3)]),
  name: z.string().trim().min(1).max(100),
  environment: z.union([z.object({ type: z.literal('builtin'), id: z.enum(BUILTIN_ENVIRONMENT_IDS) }).strict(),projectEnvironmentProviderSchema]),
  style: sceneAssetRefSchema.optional(),
  // Portable initial sky. Live presentation edits and full camera/light rigs use the Scene API.
  presentation: z.object({cloudPreset:z.literal(CUMULUS_ID)}).strict().optional(),
  objects: z.array(sceneObjectSchema)
}).strict().superRefine((project, ctx) => {
  if((project.schemaVersion===3)!==(project.environment.type==='provider'))
    ctx.addIssue({code:'custom',path:['environment'],message:'External environment providers require scene project v3'});
  const used = new Set();
  for (let index = 0; index < project.objects.length; index++) {
    if(project.schemaVersion===1&&project.objects[index].interactionPoints!==undefined)ctx.addIssue({code:'custom',path:['objects',index,'interactionPoints'],message:'Interaction points require scene project v2'});
    const id = project.objects[index].id;
    if (used.has(id)) ctx.addIssue({ code: 'custom', path: ['objects', index, 'id'], message: 'Duplicate scene object ID' });
    used.add(id);
  }
});

/** @param {unknown} input */
export function parseSceneProject(input) {
  if (typeof input === 'string') {
    if (new TextEncoder().encode(input).byteLength > 256 * 1024) throw projectError('DOCUMENT_LIMIT');
    try { input = JSON.parse(input); } catch { throw projectError('INVALID_DOCUMENT'); }
  }
  if (input && typeof input === 'object' && 'schema' in input && input.schema === 'agentscape.scene-project'
    && (!('schemaVersion' in input) || (input.schemaVersion!==1&&input.schemaVersion!==2&&input.schemaVersion!==3))) throw projectError('UNSUPPORTED_VERSION');
  const result = sceneProjectSchema.safeParse(input);
  if (!result.success) throw projectError('INVALID_DOCUMENT', result.error.issues.map(issue => ({ path: issue.path, message: issue.message })));
  return result.data;
}

/** @param {string} code @param {Array<{path:PropertyKey[],message:string}>} diagnostics */
function projectError(code, diagnostics = []) {
  return Object.assign(new Error(code), { code, diagnostics });
}

/** Resolve an already extracted, bounded package of bytes. Never opens host files or URLs.
 * Filesystem/archive adapters must reject links before constructing this Map.
 * This is dependency resolution only, not asset admission or Runtime installation.
 * @param {unknown} input
 * @param {{resources?: Map<string, Uint8Array>, builtins?: Map<string, string>, plugins?: import('./WorldDocument.js').EnvironmentPlugins}} options
 */
export async function resolveSceneProject(input, { resources = new Map(), builtins = new Map(), plugins } = {}) {
  const project = parseSceneProject(input);
  if (!(resources instanceof Map) || !(builtins instanceof Map) || resources.size > 128) throw projectError('INVALID_RESOURCES');
  let total = 0;
  const names = new Set();
  const bytes = new Map();
  for (const [path, value] of resources) {
    if (!sceneResourcePathSchema.safeParse(path).success || names.has(path.toLowerCase())) throw projectError('INVALID_RESOURCE_PATH');
    names.add(path.toLowerCase());
    if (!(value instanceof Uint8Array)) throw projectError('INVALID_RESOURCES');
    total += value.byteLength;
    if (value.byteLength > 32 * 1024 * 1024 || total > 64 * 1024 * 1024) throw projectError('RESOURCE_LIMIT');
    bytes.set(path, value.slice());
  }
  const refs = new Set([...(project.environment.type==='builtin'?[`builtin://${project.environment.id}`]:[]), ...project.objects.map(object => object.asset), ...(project.style ? [project.style] : [])]);
  const dependencies = [];
  if(project.environment.type==='provider'){
    if(!plugins)throw projectError('WORLD_PLUGIN_UNAVAILABLE');
    plugins.assertAvailable(projectEnvironmentDependency(project.environment));
    dependencies.push({ref:`provider://${project.environment.id}@${project.environment.version}`,sha256:project.environment.sha256});
  }
  for (const ref of refs) {
    let sha256;
    if (ref.startsWith('builtin://') || ref.startsWith('asset://')) {
      // The host supplies hashes from its versioned built-in resource catalog.
      sha256 = builtins.get(ref);
      if (!sha256 || !/^[a-f0-9]{64}$/.test(sha256)) throw projectError('RESOURCE_UNAVAILABLE');
    } else {
      const data = bytes.get(ref);
      if (!data) throw projectError('RESOURCE_UNAVAILABLE');
      const digest = await globalThis.crypto.subtle.digest('SHA-256', data);
      sha256 = Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, '0')).join('');
    }
    dependencies.push({ ref, sha256 });
  }
  return { project, dependencies };
}
