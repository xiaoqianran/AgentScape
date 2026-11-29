import {createExampleCatalog} from '../../../application/native-scene/ExampleWorldCatalog.js';
const manifests=import.meta.glob('../../../examples/**/world.example.json',{eager:true,import:'default'});
export const PUBLISHED_CODE_WORLDS=createExampleCatalog(Object.entries(manifests).map(([path,meta])=>[path.replace(/^\.\.\/\.\.\/\.\.\//,''),meta]));
export const findPublishedCodeWorld=slug=>PUBLISHED_CODE_WORLDS.find(world=>world.slug===slug)||null;
