import { expectTypeOf } from 'vitest';
import type { parseSceneProject as parseRuntime } from '../../application/scene/SceneProject.js';
import type { parseSceneProject as parseSdk } from 'agentscape3d-engine/declaration';
import type { SceneHandle } from 'agentscape3d-engine/declaration';
import type { exportScenePackage } from '../../application/scene/ScenePackage.js';

// Compare the inferred parser signature with the declaration shipped to SDK consumers.
expectTypeOf<typeof parseRuntime>().toEqualTypeOf<typeof parseSdk>();

type ExportedPackage = Awaited<ReturnType<typeof exportScenePackage>>;
type SavedPackage = Awaited<ReturnType<SceneHandle['save']>>['value'];
expectTypeOf<ExportedPackage>().toEqualTypeOf<SavedPackage>();
