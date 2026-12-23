# 天文馆休息廊：通用坐下/站起（P0）

`npm run dev` 后打开 `/examples/planetarium-lounge/`，先点「走向座位并坐下」，再点「起身」。普通身材（1×）和高身材（1.2×）使用同一组原始机器人动作，分别走向水平长椅、旋转 90° 的高靠背座椅；两类座具的复合实体碰撞体和插槽坐标不同。

## 契约与范围
- `modules/world/runtime/animation/SeatPosture.js` 是现有排练阁楼姿态控制提取后的内部模块，不是新 SDK 或另一个 Scene Job。局部坐标槽位含 `localPosition`、`localRotation`（可选单位四元数）、`width`、`depth`、`floorOffset`、`standingOffset`。运行时读取实际刚体槽位姿。
- 先实际走到接近位；普通导航到点容差留下的小距离由同一导航碰撞求解器在预约内以 2.5 cm 停止阈值补齐，而不是放宽髋部位移限制，再按姿态使用真实骨骼。座面中心和四个足迹方向射线校验支撑，逐固定步检查采样骨骼姿态及实体净空，终态校验髋部、弯腿和脚下地面。单座物件绑定独占预约，运动租约持续覆盖坐姿和起身。身份检查避免旧角色、旧座或取消任务污染同 ID 新对象。失败后仅恢复已检验的稳定姿态；无法安全恢复时保留预约、标记 `needs-recovery`，等待站立位清空。
- `FixedStepAction` 管理固定步和取消；复用 Rapier 查询、原有 Sitting/Standing 动作和手部 TwoBoneIK。原阁楼同一控制器，琴键试听回归不变。缺少必需骨骼/动画、过小座面、不可达或被障碍挡住就拒绝。
- 仅一个座具一个占用位、对应的支持面与接近位需声明；当前实测两种比例并非任意人体或自动猜座位。旋转支持验证水平座具。胶囊仍在原接近站位，座姿净空由有限骨骼探针校验，未实现全身动态碰撞体或体重承载、连续肢体扫掠；明确 `loadBearingVerified:false`、`physicsContact:false`。不是受力证明或自动未知家具识别。

## 验收
`npx vitest run tests/integration/planetarium-seat-posture.test.js tests/integration/rehearsal-loft-posture.test.js tests/world/fixed-step-action.test.js tests/world/two-bone-ik.test.js tests/world/rehearsal-loft-piano.test.js`

两种比例和座具的真实 Rapier 净空及支撑、取消、重复身份、座位争用、移除后解锁、窄柱伪座面、阻塞起身；旧阁楼姿态与琴键保留。浏览器用 `npx playwright test tests/browser/planetarium-lounge.spec.js tests/browser/rehearsal-loft.spec.js` 从生产版验证导航、坐下、起身及原黑键演奏。
