# Home 工作台：独立任务判定

先由仓外安装的 Home 验收程序执行任务，记录两次观察，然后离线评分：

```sh
node dev/acceptance/home-workspace.mjs <built-consumer-directory> --evidence <episode.json>
node dev/acceptance/score-home-workspace.mjs <episode.json>
```

`before` 在任务开始前，`after` 在任务完成后。每次均要求可信夹具读取当前房间的 revision/tick、桌面支撑关系，以及各自浏览器上下文中灯的实际勾选值。只有同时满足以下条件才通过：

- 同一回合的预期杯子原本不在目标桌面上，结束时是 `blue-cup ON study-desk.top`。要求求解器接触数量大于零、对应表面的支撑几何成立，且实时关系判定为真。空间位置相近或一次成功的放置回执都不够。
- 工作台处于远程连接，owner 页从关变开、只读 guest 页两次都为关。只比较操作前后的端点，不声称知道两次采样之间的所有变化。
- 世界修订号和模拟 tick 能观察到且不倒退。评分不调用 `step`、不提交命令、不访问服务；同一份证据重复评分结果不变。已关闭或过期会话的缺失观察不会以旧画面补齐。

CLI 默认评分 `before -> after`；附加阶段名（如 `expired`）可检查负例。退出码 0 为满足所有条件，1 为观察不完整或目标未达成，2 为输入文件/阶段无效。输出列出各项布尔结果。本工具不是存档重放、凭据认证、评估自主策略或防伪审计；它只对受信夹具采集的观察做独立判定。
