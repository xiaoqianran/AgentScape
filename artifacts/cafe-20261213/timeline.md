# 咖啡店调用索引

共 86 次调用。序号对应原始日志行号。状态取自接口返回，最终验收需检查原始证据。

| 序号 | 工具 | 操作 | 对象或目标 | 返回值 |
|---:|---|---|---|---|
| 1 | session_create |  |  | 已返回 |
| 2 | scene_observe |  |  | 已返回 |
| 3 | scene_apply | add |  | INVALID_ARGUMENTS |
| 4 | scene_interact | ? |  | INVALID_ARGUMENTS |
| 5 | scene_observe |  | table_01 | [object Object] |
| 6 | scene_observe |  |  | 已返回 |
| 7 | scene_observe |  | agent_01 | [object Object] |
| 8 | scene_apply | spawn |  | INVALID_ARGUMENTS |
| 9 | scene_apply | add |  | INVALID_ARGUMENTS |
| 10 | scene_apply | spawn |  | INVALID_ARGUMENTS |
| 11 | scene_apply | addObject |  | INVALID_ARGUMENTS |
| 12 | scene_apply | spawnAsset |  | INVALID_ARGUMENTS |
| 13 | scene_apply | add |  | INVALID_ARGUMENTS |
| 14 | asset_list |  |  | 已返回 |
| 15 | scene_observe |  |  | 已返回 |
| 16 | action_execute | spawnAsset | guest | INVALID_ARGUMENTS |
| 17 | scene_add_model |  | guest | INVALID_ARGUMENTS |
| 18 | scene_save |  |  | succeeded |
| 19 | scene_save |  |  | succeeded |
| 20 | scene_apply | add |  | INVALID_ARGUMENTS |
| 21 | scene_apply | add |  | INVALID_ARGUMENTS |
| 22 | scene_apply | addObject |  | INVALID_ARGUMENTS |
| 23 | scene_apply | spawn |  | INVALID_ARGUMENTS |
| 24 | scene_save |  |  | succeeded |
| 25 | scene_import |  |  | PROJECT_INTEGRITY_MISMATCH |
| 26 | scene_apply | add |  | INVALID_ARGUMENTS |
| 27 | scene_apply | spawn |  | INVALID_ARGUMENTS |
| 28 | scene_apply | add |  | INVALID_ARGUMENTS |
| 29 | scene_apply | spawn |  | INVALID_ARGUMENTS |
| 30 | scene_apply | add |  | INVALID_ARGUMENTS |
| 31 | scene_apply | addAgent |  | INVALID_ARGUMENTS |
| 32 | scene_apply | spawnAgent |  | INVALID_ARGUMENTS |
| 33 | scene_prefab | instantiate | cafe | succeeded |
| 34 | scene_prefab | instantiate | seat | ASSET_UNAVAILABLE |
| 35 | scene_npc | step |  | succeeded |
| 36 | scene_observe |  |  | 已返回 |
| 37 | scene_add_model |  | chairA | succeeded |
| 38 | scene_add_model |  | chairB | succeeded |
| 39 | scene_add_model |  | entryWest | succeeded |
| 40 | scene_add_model |  | entryEast | succeeded |
| 41 | scene_npc | replay |  | succeeded |
| 42 | scene_npc | set | cafe_guest | succeeded |
| 43 | scene_npc | step |  | succeeded |
| 44 | scene_observe |  |  | 已返回 |
| 45 | scene_npc | step |  | succeeded |
| 46 | scene_observe |  |  | 已返回 |
| 47 | scene_npc | step |  | succeeded |
| 48 | scene_observe |  |  | 已返回 |
| 49 | scene_navigation |  | cafe_guest | blocked |
| 50 | scene_apply | remove, remove |  | succeeded |
| 51 | scene_observe |  |  | 已返回 |
| 52 | scene_add_model |  | entryWest | succeeded |
| 53 | scene_add_model |  | entryEast | succeeded |
| 54 | scene_navigation |  | cafe_guest | reachable |
| 55 | scene_navigation |  | cafe_guest | reachable |
| 56 | scene_navigation |  | cafe_guest | reachable |
| 57 | scene_navigation |  | cafe_guest | blocked |
| 58 | scene_npc | set | cafe_guest | succeeded |
| 59 | scene_npc | step |  | succeeded |
| 60 | scene_observe |  |  | 已返回 |
| 61 | scene_observe |  | cafe_barista → cafe_latte | [object Object] |
| 62 | scene_npc | set | cafe_barista | succeeded |
| 63 | scene_npc | step |  | succeeded |
| 64 | scene_observe |  |  | 已返回 |
| 65 | scene_npc | step |  | succeeded |
| 66 | scene_observe |  |  | 已返回 |
| 67 | scene_npc | set | cafe_barista | succeeded |
| 68 | scene_npc | step |  | succeeded |
| 69 | scene_observe |  |  | 已返回 |
| 70 | scene_observe |  | cafe_barista → cafe_B | [object Object] |
| 71 | scene_interact | place | cafe_barista → cafe_B | running |
| 72 | scene_npc | replay |  | succeeded |
| 73 | scene_job |  |  | failed |
| 74 | scene_observe |  |  | 已返回 |
| 75 | scene_npc | set | cafe_barista | succeeded |
| 76 | scene_npc | step |  | succeeded |
| 77 | scene_observe |  |  | 已返回 |
| 78 | scene_add_model |  | markerA | succeeded |
| 79 | scene_add_model |  | markerB | succeeded |
| 80 | scene_add_model |  | cafeSign | succeeded |
| 81 | scene_add_model |  | counterFront | succeeded |
| 82 | world_save |  |  | WORLD_ASSET_NOT_PUBLISHED |
| 83 | scene_save |  |  | succeeded |
| 84 | session_create |  |  | 已返回 |
| 85 | scene_import |  |  | succeeded |
| 86 | scene_observe |  |  | 已返回 |
