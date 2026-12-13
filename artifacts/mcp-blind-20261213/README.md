# AgentScape 零背景 MCP 盲测 · 2026-12-13

一名不继承对话的 AI 在本机独立环境接收自然语言目标，只允许读取 tools/list 与调用结果。控制端负责初始化连接、鉴权、转发和记录。未测试客户端安装、Studio 界面或视觉质量。tools.json 保存 55 项工具定义。calls.jsonl 每行一次工具调用，按 1 起算，不含目录查询。以下编号对应原始行号。

| 行号 | 实测结果 |
|---|---|
| 1–5 | 创建私有世界，观察并查找技能，添加桌子成功，chair 未找到 |
| 8、10、12–13 | 柜门到位，杯子以运动学锚点携带，放置后支撑验证为真，场景图记录 cup_01 ON rest_table |
| 14–15 | 用 4 个盒体组成长椅，作为视觉资产加入。未验证可坐性 |
| 17、21–25 | world_save 遇到 WORLD_ASSET_NOT_PUBLISHED。改为 scene_save 内联导出。第 22 行 7 项验收通过。第 23 行 value 即 rest-area.json，在第 25 行导入新会话成功 |
| 26–28 | 有效性、桌、长椅、杯子位置关系均通过，三条历史动作没有重新获得验证 |
| 29–39 | 两点自主巡逻，推进 430 ticks，角色经过两端并返回，4 项状态验收通过 |
| 40–47、63–64 | 三份 world-file 导出成功，传 fileId 导入均报 INTERACTION_UNAVAILABLE。含纯内置资产对照，未定位根因。failed-import 文件名数字为导出行号，已核对 SHA-256 |
| 55–56 | 相同世界连续验证，仅给开门条件加入 partName=door 后结果由通过变为未验证 |
| 57–61 | 内置资产对照组 world_save 和 world_restore 成功，推进模拟后 4 项状态通过 |

## 复用成功存档

创建独立会话，调用 scene_import，传入该会话的 worldSessionId、新 UUID 作为 requestId，并将 rest-area.json 解析后的整个对象作为 bundle。用第 22 行 criteria 前四项检查状态。动作证明需在新会话中重新执行动作后检查。旧会话 ID 和文件 ID 属于已关闭的测试服务。

补充对照见第 65–72 行。达到会话上限后释放会话，在未操作的新世界原地导入 world-file 成功。该测试同时改变了世界内容和导入目标，无法据此确定失败原因。测试服务随后关闭，未完成进一步隔离。

## 基线时间核对

本目录的 tools.json 于 2026-12-13 05:42 生成，早于 06:44 的代码提交 22f3c30b。该历史工具目录只有 55 项，缺少 scene_commerce，scene_apply.operations.items 与 scene_interact.interaction 也没有 anyOf 分支。因此它记录的是提交 22f3c30b 之前的 MCP 服务，不代表当前 main 的工具契约；不能据此判断当前版本仍有 Schema 暴露缺陷。当前 main 的原始 tools/list 应包含 56 项、scene_commerce、6 个 Scene 编辑分支和 14 个交互分支。
