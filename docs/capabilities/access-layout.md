# 可达布局：单层场地首片

Agent 仍调用 `proposeWorldIR` 和 `runWorldPipeline`。新增可选严格 data-only
`spatial.accessLayout`，无需生成脚本或远程 Provider。例如空白场地创建社区咖啡工作间，
实体 visitor 为 agent，order/delivery/shared 为目录中的 table，seat_a/seat_b 为 chair，
drink 为 cup 并通过 ON 关系放置在接单台。模型只指定：

```json
{
  "actorId":"visitor",
  "entrySide":"north",
  "aisleWidth":1.6,
  "seed":21,
  "stations":[{"entityId":"order","side":"left"},{"entityId":"delivery","side":"right"}]
}
```

north 指场地 -Z 侧；左右以进入方向为准。实际场地的 layout.bounds、margin 和
groundY 决定边界，角色及家具采用 Manifest 的保守 root collider 圆足印，
在中央直行通道两侧有界搜索；给服务站留出可达位置。上限 32 个命名实体、8 个服务站、
有效边长 64m、4096 次候选检查。无解或不支持即拒绝，不降级为无约束摆放。

摆放及已有关系/修复后重新检查实际物理姿势、通道和服务位；沿通道三列做 Rapier
角色形状有限采样（非连续扫掠），检查当前 Recast 从入口到出口和服务位的路径，
出口路径不得绕出通道，服务位需到达目标容差范围。针对当前场景和角色尺寸，
不等于建筑无障碍认证，也不承诺动态世界持续畅通。失败由 WorldBuilder 恢复原场景。

本次不扩展任意房壳、旋转、多楼层、审美布局或动作库，无实时 LLM 或 GPU 实测。
带 accessLayout 的版本修订暂拒绝，避免增量编辑绕过重新验证或全量重建误删编辑。
下一片再做绑定场景修订和锁定范围的局部原子重排。旧 WorldIR 不变。

复现实测：

```sh
npx vitest run tests/integration/cafe-access-layout.test.js
```

测试使用固定的语义提案生成 WorldIR（未调用实时 LLM），没有硬编码家具坐标。
这是新建开敞小型咖啡工作间的物理任务而非截图评价：空白地面生成 7 个实体，
不同方向和种子都计算实际路线；两个种子真实导航、拾取并搬运饮品到另一服务台。
负例包含宽度不足、真实环境碰撞阻挡、无效引用和非法字段。
