# Navigation

AgentScape 的 Navigation 只负责回答：**哪里能走、从 A 到 B 有没有可行路径。**

```text
World Geometry + Physics Obstacles
              ↓
       NavigationSystem
              ↓
      NavigationBackend
              ↓
 Recast / Detour / TileCache
              ↓
            Path
              ↓
       LocomotionSystem
```

## Public surface

`NavigationSystem` 是 World Runtime 的导航语义层：

```text
findPath(start, end)
canReach(start, end)
suggestActions(start, end)
invalidate(reason)
status()
debugSnapshot()
```

`NavigationBackend` 是可替换的技术边界：

```text
build(staticGeometry, config)
syncObstacles(obstacles)
queryPath(start, end, options)
clear()
isReady()
```

当前 production backend：

```text
RecastNavigationBackend
├─ Recast      → static NavMesh generation
├─ Detour      → path query
└─ TileCache   → dynamic obstacle updates
```

## Source of truth

静态导航输入：

```text
Environment geometry
+ fixed object geometry
- dynamic / articulated Part geometry
```

动态障碍输入只来自：

```text
PhysicsSystem.getNavigationObstacles()
```

Navigation 不读取 visual bounds 作为当前物理障碍真值。

静态几何发生变化时：

```text
World mutation
   ↓
WorldRuntime.invalidateNavigationForObject(id, reason)
   ↓
Navigation.invalidateIfStatic(record, reason)
   ↓
next query
   ↓
NavMesh rebuild
```

`NavigationSystem` 不订阅 `interaction` event，也不知道 `move / place / placeInside` 等高层动作名称。mutation→navigation invalidation 的跨系统一致性由 `WorldRuntime` 负责。

动态 collider 变化时：

```text
Physics snapshot
   ↓
syncObstacles()
   ↓
TileCache update
```

不重建 static NavMesh。

## Boundary

Navigation decides **where an actor can go**.
Locomotion decides **how the actor actually moves**.
Physics decides **whether each movement is physically valid**.

Navigation **does not own**：

- character movement / velocity / acceleration
- character controller stepping
- collision resolution
- animation
- interaction execution
- crowd movement execution

这些分别属于 `LocomotionSystem`、`PhysicsSystem`、`InteractionSystem` 或更高层 actor controller。

## Extension rule

保持当前边界冻结。新增能力只有在现有 contract 无法表达时才扩展。

未来可能的扩展：

```text
off-mesh links    → jump / ladder / elevator / teleport
crowd avoidance   → ownership 先在 Navigation vs Locomotion 间明确
large-world tiles → benchmark 后再决定是否做 incremental rebuild
```

不要引入 `NavigationManager`、`NavigationService` 等额外中间层；`NavigationSystem → NavigationBackend` 已是当前稳定边界。
## Requested arrival and path projection

A navmesh route is a plan, not a completed action. The search radius (default 0.75 m) is unchanged. Locomotion receipts distinguish the original target, navmesh projectedTarget, physics position, targetReached, projectedReached and horizontal/vertical errors. Arrival requires measured body origin inside the requested horizontal stop radius (0.18 m by default) and 0.18 m vertical tolerance. A small horizontal projection consumes part of the stop radius instead of silently widening the requested tolerance. A reachable projected endpoint may be walked to, but returns status projected when the originally requested position is not reached. Recast raster heights can differ from the physical floor: a discovered interaction pose uses the local physical support query and measured body-bottom offset to request the actual standing coordinate. Reaching that physical request at the final horizontal endpoint may succeed even when projectedReached is false; no projection-height estimate overrides the measured body position. The support ray describes a candidate, not traversal proof: live KCC movement, collision, range, sight and action checks still own completion. This is not verified navigation; partial routes and physics-blocked motion remain failures. Ground targets that represent a normal navmesh height offset still arrive; interaction planning already requests discovered standable poses.

Evidence from upstream source (2026-12-28, actual shallow checkouts): [Godot NavigationAgent3D](https://github.com/godotengine/godot/blob/b729a56c899680fdc5093270d727c5c8f31479a9/scene/3d/navigation/navigation_agent_3d.cpp#L866-L884) separates navigation finished from target reached. [Detour](https://github.com/recastnavigation/recastnavigation/blob/9f4ce64458dfae86e1239c525ddc219c4e9e06f1/Detour/Source/DetourNavMeshQuery.cpp#L1156-L1164) distinguishes partial paths. A route or off-mesh link alone does not prove actual traversal, which remains the physics controller's responsibility.
