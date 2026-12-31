import { searchCreativeResources } from '../../creative/CreativeCatalog.js';
import { assetAdmission } from '../../../modules/asset/model/admission.js';
import { WorldCommands } from '../../../modules/world/runtime/WorldCommands.js';
import { meta, string } from '../skillPrimitives.js';
import { verifyAndUpdateAssetArticulation } from '../../../modules/asset/AssetModule.js';

const registerManifest = async (runtime, manifest, options = {}) => {
  if (typeof runtime.assetModule?.registerManifest !== 'function') throw new TypeError('Asset skills require AssetModule.registerManifest');
  return runtime.assetModule.registerManifest(manifest, options);
};

export function registerAssetSkills(add,runtime) {
  const commands = runtime.commands ||= new WorldCommands(runtime);
  if (!commands) throw new TypeError('registerAssetSkills requires runtime.commands');
  add('replaceAsset',{...meta('显式升级实体引用的资产版本，保留实体标识和变换，重置交互状态；失败恢复原实体。',['world.write','asset.read','physics.read'],['id','assetId'],{id:string,assetId:string}),mutates:true,manualMutation:true,batchable:false},a=>commands.replaceAsset(a.id,a.assetId));
  add('compileAsset', {
    ...meta('把 GLB 编译为可运行的 Agent 资产。', ['asset.write'], [], { url:string, sourceName:string, assetId:string, label:string, partProposal:{type:'object'}, partSegmentation:{type:'object'} }),
    batchable:false,
    validate: (input,context) => input?.url || context.fileBytes instanceof Uint8Array ? { ok: true } : { ok: false, message: 'url or bytes required' }
  }, async (input,{context}) => {
    const compiler = await runtime.generation?.getAssetCompiler?.();
    if (!compiler) throw Object.assign(new Error('Asset Compiler is not configured'), { code:'ASSET_COMPILER_UNAVAILABLE' });
    const result = await compiler.compile(context.fileBytes instanceof Uint8Array ? {...input,bytes:context.fileBytes} : input);
    await registerManifest(runtime, result.manifest);
    runtime.events.emit('asset.compiled', { assetId: result.manifest.id, report: result });
    return result;
  });
  add('verifyAssetArticulation', { ...meta('在隔离的已配置 physics backend 中执行 Part/Joint 运动轨迹验证（目标、碰撞、停滞、回程），并把结果写回 Manifest；backend 缺少所需 capability 时验证应失败关闭。', ['asset.write', 'physics.read'], ['assetId'], { assetId: string }), mutates: false, batchable:false }, async (a) => {
    const report = await verifyAndUpdateAssetArticulation(runtime.assetModule,a.assetId);
    const manifest = structuredClone(runtime.assetModule.getManifest(a.assetId));
    commands.syncAssetVerification(a.assetId, manifest);
    const admission=assetAdmission(manifest);
    runtime.events.emit('asset.verified', { assetId: a.assetId, articulation: report, admission:admission.status });
    return { ...report, readiness: admission.status, admission };
  });
  add('inspectCompiledAsset', meta('读取已编译资产的编译报告。', ['asset.read'], ['assetId'], { assetId: string }), (a) => runtime.assetModule.getManifest(a.assetId).compiler || null);
  add('listAssets', meta('列出资产库。', ['asset.read']), () => runtime.assetModule.catalog.list());
  add('searchAssets', meta('按名称、类型、标签或别名搜索可复用资产。', ['asset.read'], ['query'], { query: string, limit: { type: 'integer', minimum: 1, maximum: 20 } }), (a) => runtime.assetModule.catalog.search(a.query, { limit: a.limit ?? 8 }));
  add('searchCreativeResources', meta('搜索可复用的资产、参数化生成器、渲染效果及配方，返回调用方式、来源与参数；只读。', ['asset.read'], [], {query:string,kind:{type:'string',enum:['asset','generator','effect','recipe']},id:string,limit:{type:'integer',minimum:1,maximum:50}}), a => searchCreativeResources(a,runtime.assetModule.catalog.list()));
  add('generateAsset', { ...meta('使用已配置的生成后端创建并注册缺失资产；调用前应先搜索。生成结果可能是 asset-provisional，不能因此假定世界已验证。', ['asset.write','generation.read','generation.submit','artifact.import'], ['prompt'], { prompt: string, authoringIntent:{type:'object',properties:{usage:{type:'string',enum:['static','movable','interactive']}},required:['usage'],additionalProperties:false} }), batchable:false }, async (a) => {
    if(typeof runtime.generation?.generateAsset!=='function'){
      return {status:'generator_not_configured',prompt:a.prompt,hint:'Generation runtime is not configured.'};
    }
    const result=await runtime.generation.generateAsset(a.prompt,{authoringIntent:a.authoringIntent});
    if (result.status==='image_input_required') return result;
    const status=result.admission?.status || (result.status==='generator_not_configured'?'not-configured':'provisional');
    return { ...result, status:result.status==='generator_not_configured'?result.status:`asset-${status}` };
  });
}
