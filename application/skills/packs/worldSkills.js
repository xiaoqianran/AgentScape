import { WORLD_IR_TOOL_SCHEMA, WORLD_PLANNER_PROPOSAL_SCHEMA } from '../../../modules/world/spec/WorldIRToolSchema.js';
import { buildWorldProposal } from '../../../modules/world/spec/WorldPlannerProposal.js';
import { createWorldRevisionProposal, WORLD_REVISION_PROPOSAL_TOOL_SCHEMA, WORLD_REVISION_REQUEST_TOOL_SCHEMA } from '../../../modules/world/spec/WorldRevision.js';
import { WorldBuilder } from '../../../modules/world/build/WorldBuilder.js';
import { meta } from '../skillPrimitives.js';

const newWorldRevisionId=()=>{
  const id=globalThis.crypto?.randomUUID?.();
  if(!id){const error=new Error('Secure revision identity is unavailable');error.code='WORLD_PROPOSAL_ID_UNAVAILABLE';throw error;}
  return `world-${id}`;
};

export function registerWorldSkills(add,runtime,{worldBuilder = new WorldBuilder(runtime)} = {}) {
  add('proposeWorldRevision', meta('针对最近一次 world-rejected 的 Runtime-issued revision context 提交 bounded typed edits。Runtime 决定 base/next revision、Finding scope 和 affectedEntityIds；本工具只生成 proposal，不修改 Scene。成功后必须 fresh-replan，再把返回 proposal 原样提交 recompileWorldRevision。', [], ['request'], { request:WORLD_REVISION_REQUEST_TOOL_SCHEMA }), (a,{context}) => {
    const repair=context?.worldRevisionRepair;
    if(!repair?.revisionContext){const error=new Error('No Runtime-issued world revision context is available');error.code='WORLD_REVISION_CONTEXT_REQUIRED';throw error;}
    const request=a.request || {};
    return {
      status:'world-revision-proposal-ready',
      proposal:createWorldRevisionProposal(repair.revisionContext,{
        nextRevisionId:newWorldRevisionId(),reason:request.reason,edits:request.edits
      })
    };
  });

  add('recompileWorldRevision', { ...meta('执行本次 Agent run 内由 proposeWorldRevision 刚刚颁发的 bounded proposal。base World IR 由 Runtime 隐藏持有，模型不能提供或替换；acceptChangedPlan=true 后才进入 canonical recompile + fresh verification，失败自动恢复原 scene。', ['world.write','asset.read','asset.write','physics.read'], ['proposal','acceptChangedPlan'], { proposal:WORLD_REVISION_PROPOSAL_TOOL_SCHEMA, acceptChangedPlan:{type:'boolean'} }), batchable:false, mutates:true }, async (a,{context}) => {
    const baseWorldIR=context?.worldRevisionBaseIR;
    if(!baseWorldIR){const error=new Error('No Runtime-issued base World IR is available');error.code='WORLD_REVISION_BASE_REQUIRED';throw error;}
    return worldBuilder.recompile({baseWorldIR,proposal:a.proposal,acceptChangedPlan:a.acceptChangedPlan===true});
  });


  add('proposeWorldIR', meta('把 Planner 的世界语义提案封装为 Runtime-issued revision/provenance，并执行 strict normalize/reference/canonical compile 预检；不修改 Scene。只有 status=world-proposal-ready 的 worldIR 才应提交 runWorldPipeline。模型不能自行指定 revision/provenance/parent lineage。单层空间需保持入口通道和服务站可达时，使用 spatial.accessLayout（角色实体、入口方向、通道宽度米数、左右服务站实体）；不要填写角色或服务站坐标。扩展已注册动作使用精确 capability/name/source/partName/args（name 保持实际注册大小写）；预编译通过不代表宿主已安装能力或动作已验收。', [], ['proposal'], { proposal:WORLD_PLANNER_PROPOSAL_SCHEMA }), (a,{context}) => {
    const lineage=context?.worldProposalLineage || {};
    return buildWorldProposal(a.proposal,{
      revisionId:newWorldRevisionId(),
      parentRevisionId:lineage.parentRevisionId,
      reason:lineage.reason,
      evidenceRefs:lineage.evidenceRefs
    });
  });

  add('runWorldPipeline', { ...meta('提交 strict World IR v1 到 canonical compiler：替换当前 world，而不是在旧 Scene 上追加；先暂停旧规则并清空旧 Scene，再统一解析资产、Behavior、Physics、Acceptance、实例化与验证。Agent 只执行 proposeWorldIR 已颁发的 revision/provenance；不支持的语义 fail-closed。若唯一 rejection 是可生成的 search miss，Runtime 最多自动重跑一次，只为缺失 asset 开启 generation。world-ready 才视为 verified；world-provisional 不冒充验证；world-rejected 精确恢复调用前 Scene 与 committed authority。', ['generation.read', 'generation.submit', 'artifact.import', 'world.write', 'asset.read', 'asset.write', 'physics.read'], ['plan'], { plan: WORLD_IR_TOOL_SCHEMA }), batchable:false, mutates:true }, async (a) => worldBuilder.run(a.plan));

}
