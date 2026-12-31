# Scene API 服务边界

Scene API 是 SDK、MCP、Studio 共用的应用层入口；各服务负责调用真实的 `WorldRuntime`，不创建第二份对象、物理、导航或关系状态。

## 文件职责

| 文件 | 职责 | 私有状态 |
| --- | --- | --- |
| `SceneFacade.js` | 对外 API、运行时生命周期、执行互斥、revision、查询与 Scene 技能注册 | `busy`、`closed`、`revision`、`selectedActor` |
| `SceneContracts.js` | Zod 输入契约、结果错误与诊断定义 | 无 |
| `SceneEditService.js` | 资产准入、增删改、批处理、幂等请求窗口及模型编译接入 | 请求去重窗口 |
| `SceneJobController.js` | 物理/环境交互、异步 Job、取消与结果证据 | Job Map；共用 Facade 的互斥标志 |
| `ScenePersistence.js` | 快照、项目包、区块化世界存档、导入与恢复 | 无 |

## 保留的不变量

1. 外部继续调用 `scene.apply()`、`scene.addModel()`、`scene.interact()`、`scene.waitJob()`、`scene.save()` 等原始方法；`sceneAgentModelSchema`、`sceneInteractionSchema` 和 `sceneError` 仍可由 Facade 导入。
2. 批量编辑先校验所有资产，执行后按操作记录历史。某一步失败时返回已经提交的 `applied`、失败位置及 `notRun`，不将此前成功操作全部回滚。
3. 同一请求 ID 的相同操作可幂等重放，冲突请求拒绝；revision 来自原 Runtime 历史事件。
4. 执行中的 Job 占用 Facade 的互斥门；取消请求将中断信号传递至真实交互、移动和环境能力，取消后的结果不得标为已验证。
5. 存档导入继续委托原有 `WorldIO`、`ScenePackage`；世界切换、资源准入、原子发布和恢复由原实现执行，不在应用层复制状态。
6. `WorldRuntime` 仍然是世界对象、物理、导航和场景关系的唯一状态来源。多个消费者使用同一 Runtime 时，Facade 使用同一实例。

## 回归验收

运行 `npm run check`；重点覆盖 `tests/integration/scene-service-boundaries.test.js`、`scene-facade.test.js`、`scene-batched-edits.test.js`、`scene-request-window.test.js`、`scene-package.test.js`、`tests/mcp/scene-api.test.js` 和原生存档测试。

本次是职责分离，不更改公开 API，也不新增独立 Scene 状态。

## 便携二进制场景（.scape）

Studio 的「保存与文件」默认便携导出为 `.scape`。这是普通 ZIP，不是新的运行时或资产库：

```text
world.json                    project、snapshot、style、editable、lock
assets/<sha256>.glb           原始 GLB，每个 SHA-256 只保存一次
```

ZIP 中的 project 资源路径仍为版本 1 的逻辑索引；descriptor 使用 SHA-256
定位实际二进制文件，保留 ID、定义及字节长度。版本 2 的 lock.content 对元数据
计算摘要，并通过 descriptor 的 SHA-256 验证实际 GLB。ZIP 不解包到任意本地路径，
资源数、声明解压大小及内容哈希仍经过原有准入边界。GLB 不进行 Base64 转换。
运行时恢复复用旧包的隔离预检、环境匹配和事务，失败不会改动当前世界。

- `scene.saveArchive()` 返回 Uint8Array，`AgentScape.open({bundle:bytes})`
  或 `scene.importProject(bytes)` 读取；Blob、ArrayBuffer 同样支持。
- `scene.save()`、旧 JSON 导出与导入、现有 MCP JSON 合约保持兼容；
  `convertScenePackageToArchive(json)` 无需启动世界即可转换已校验的旧存档。
- `.asworld` 的独立分块流式世界存储不变，仍适合超出便携存档预算的大型世界。
  这不是完整物理检查点，也不会自动安装缺失的环境插件、HDRI 等外部依赖。
