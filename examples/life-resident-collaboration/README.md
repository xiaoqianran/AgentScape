# Life M3：两个居民协作、实体交接与发布作品审核

这是独立验收页，不改 Life 主 UI 或增加第二套居民/动作框架。复用 `createLifeDistrict()` 的真实房间、碰撞及布置；`createDistrictProject()` 的实际桌椅由原 builtin 工厂与原物理定义绑定到同一个 NativeSceneHost。验收页明确使用原生实体交互权限，而不是在正式 Life 场景中改写全部 managed assets。集成新增创作工作室后自动选择 `creation_studio_desk` 为最终送达桌；旧基线使用现有 `home_desk`。

- 两个真实独立 Node 确定性策略进程，各自只获得本人 `/actor-mcp` bearer，并通过同一个真实 Studio 浏览器 Session 操作其实际机器人。不会给策略 owner token、scene global verify、任意 world mutation、文件访问或其他居民状态；不调用 LLM。
- 作者实际拿起咖啡馆样品，发布作品审核请求；审阅居民尝试争用已有样品，必须收到拒绝/未验证回执，随后沿街道让位。作者利用可见目标完成实际交接；审阅者重新观察样品并携带到最终桌。
- 使用已有 HomePublication + HomeCollaboration，真实独立私有工作区发布 immutable PNG，并做未授权访问、同一请求重试、角色越权、拒绝读其他人 job、撤销 bearer 校验。审阅策略从真实 PNG 像素执行确定性判断，不读取更新后的私有红色草稿。发布仍需可信 host 显式显示 grant，不由审核派发暗授。
- 物理证据由场景固定步观察者独立记录（作者持有、客桌实际接触、审阅者持有、最后桌实际接触、备用杯未动）；`scene.verify` 还检查碰撞接触+实际支撑和已释放状态。口头宣称或操作请求不能代替回执。
- 如 Studio bridge 明确返回 ROLE_BUSY，策略层可有限重试；未知结果不得重放。携带中的杯可能挡住桌面中心视线，策略使用斜向实际接近，不绕开可见性与角色权限。
- 首轮只涵盖静态街区、真实机器人动态、咖啡杯交接与静态作品审核。没有 LLM 推理、任意任务协作、调度器或新 ResidentClock 行为，没有物理负重手部模拟，未连接 Modal/云资源。创作工作室的真实显示装置与音乐厅由其他 M3 线路提供。

生产浏览器验收：

```sh
npx playwright test tests/browser/life-m3-resident-collaboration.spec.js
```

授权逻辑回归：`npx vitest run tests/agent-host/home-collaboration.test.js tests/mcp/actor-role-registry.test.js`。

## PC2 基线实际验收

固定 956b5dce：生产 Chromium 1/1 通过，两个不同 PID；9 个物理动作 verified（作者4、审阅者5）；争抢同一样品的真实 job failed/unverified，最终支撑/释放/备用样品 3/3。两个居民执行同一真实世界，不得访问对方 job 或私有草稿；审阅 PNG 真实蓝色匹配比例 96.44%，独立作者核实同一 frame hash；撤销审阅者 bearer 返回 HTTP401。旧基线终点 home_desk；创作工作室集成后应重新验收 x14 终点。HomeCollaboration 与 ActorRoleRegistry 回归 14/14。

## M3 五地点集成复验

固定 e6af4b5b：原策略真实复现失败，B 在 [1.919,.020,-.835] 试图导航至客桌同一站位，A 尚在 [1.574,.020,-.242]，返回 failed/unverified，未假报取杯。杯已交接但不等于通道已让开。修复后 B 只根据自身感知确认样品到桌、A 可见且退到左侧安全区，再进入；独立物理固定步另验 authorClear。生产 Chromium 1/1 PASS：作者取杯1205→实际交接1717→作者让道1843→B本人观察1858→B取杯2043→创作工作室 x14 桌2949落稳。
原有真实抢杯失败/未验证、越权拒绝、撤令401与真实PNG审核维持，物理3/3通过、备用杯未动。
