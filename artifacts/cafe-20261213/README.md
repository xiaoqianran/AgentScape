# 咖啡店的第一单 · 2026-12-13

[任务与复跑方法](../../docs/experiments/cafe/README.md) · [平面图](floor.html) · [调用索引](timeline.md) · [原始日志](calls.jsonl) · [工具定义](tools.json) · [世界文件](cafe.asworld)

一个无对话历史的 AI 通过本地 full MCP 服务使用 55 项工具的目录及反馈，独立选择调用。共 86 次调用，其中 21 次 INVALID_ARGUMENTS。首次成功建店靠第 34 次 scene_prefab。scene_apply 的 operations.items 只声明通用对象，建议提供具体操作类型和必填字段，出错时返回字段路径。未人工提示解法。

| 日志行号 | 证据 |
|---|---|
| 2、34–40 | 模板已有 4 个对象，另建两名角色、柜台、A/B 桌、杯子、座椅和入口 |
| 42–60 | 顾客从 XZ (-4,7) 跨过 Z=6 双柱入口至 (-4,5.48)，一度不可达。AI 重建入口标记并修改目标，顾客步行到 (-3.02,5.13) |
| 62–66 | 店员从柜台拿取 cafe_latte，支撑接触已核实，运动学锚点携带，未验证手指抓握 |
| 67–77 | 放杯受阻，#73 报 CARRY_REORIENT_BLOCKED。AI 增加持杯退步对齐任务，#76 放置完成、接触稳定，#77 杯子唯一 ON 关系指向 cafe_B.top。由放置完成推断已松杯，未额外读取店员空手标志 |
| 78–81 | 补上 A/B 标识、店招和柜台正面 |
| 82–86 | world_save 因未发布资产失败。scene_save 导出 world-file 并在全新会话导入，18 个对象及杯桌关系复查通过 |

营业动作和恢复均有证据。严格验收保留空手状态独立核验一项。两个 NPC 依次执行各自策略，外部 AI 安排先后和调整失败任务。未验证并发协作、真实渲染效果、座椅可坐性或重启恢复。本轮文件恢复成功不能证明上轮其他场景的导入故障已修复。

本地副本与本轮服务导出文件 SHA-256 一致。961a52ea0c136cb9aca692a923b205206035ee8b15763d4592470f60900faf4d

## 基线时间核对

本目录的 tools.json 于 2026-12-13 05:47 生成，早于 06:44 的代码提交 22f3c30b。该历史工具目录只有 55 项，缺少 scene_commerce，scene_apply.operations.items 与 scene_interact.interaction 也没有 anyOf 分支。因此本轮盲测使用的是提交 22f3c30b 之前的 MCP 服务；其参数错误数据不能直接归因于当前 main 的工具 Schema。当前 main 的原始 tools/list 应包含 56 项、scene_commerce、6 个 Scene 编辑分支和 14 个交互分支。
