# 股票推送（stock push）

**把股票量化服务（node-server）的 AI 选股/持仓实时推送接进 DSH：右侧面板看推送与历史，Agent 可查状态、
最近事件与历史记录。**

“AI 持仓”（`/ai-holding`，原 AI 选股页面）的推荐与卖出记录由 Python 写进 Redis、由 node-server 读出来；
本插件不碰业务数据，只做两件事：**Host 半**在 Node 侧常驻订阅 `GET /realtime/ai-selection`，
把 `snapshot` / `pick` / `sell` 事件收进内存 store，并以同源路由 + Agent 工具的形式暴露给页面与模型；
**Client 半**以左侧导航「插件」下方的「股票推送」行为主入口：点开在中间主区域显示整页面板
（实盘摘要卡、今日推送、分页历史与连接状态）；右侧栏页签作为可选入口保留（引导页 / 系统通知点击）。
左侧导航图标右上角带未读数红点，新推荐/卖出确认到达时弹系统通知（0.3.0）。

> 为什么要插件直连：测试站没有开 CORS，浏览器的 `fetch` 读不到 `/api/*`/SSE，只能由 Host 半在 Node 里取回再转发。

---

## 安装

构建产物 `index.js`、`client.js` 已随仓库提交，安装时不需要 clone、不需要在本机构建。

**DSH 侧栏 Plugins → Add plugin**，粘贴：

```
git+https://github.com/zh880517/dsh_plugins.git#main&path:/plugins/stock-push
```

- `#main` 跟随主分支；要固定版本就换成 commit；
- 装完自动加入 profile 的 bundle 列表并启用，重开 DSH 生效；
- 本机开发可用 `.\scripts\install-profile.ps1 -Plugin stock-push`（封装了 `plugin_manager.install_bundle` 的正确流程）。

Host 半依赖 DSH 的 `webServer` 与 `tools` 服务；缺任一服务的组合（headless / SDK-minimal）里插件不激活。

---

## 怎么用

### 打开方式

- **左侧主导航（主入口，0.3.2）**：左侧栏「插件」下面、定时任务上面的「股票推送」行，点开后在**中间主区域**
  显示独立整页面板（限宽 1100px、可滚动）。不需要会话、不依赖右侧栏是否展开；点击行由宿主自己
  `selectPanel('stock-push')`。首次点击该行（用户手势）会请求一次浏览器通知权限；图标右上角显示未读红点
  （0.3.5 从原左下角入口迁来）。
- **右侧栏页签（可选入口）**：右侧栏的「股票推送」页签仍保留，可从 guide 页卡或系统通知点击进入；
  全屏用面板自带的展示模式按钮切换。没有会话时右侧栏不存在，相关点击无副作用。
  0.3.5 起**不再有左下角（`sidebar.footer.action`）入口按钮**。

两个入口共用同一套 `StockPushPanel`，未读红点/系统通知也按「任一实例可见」统一判定。

### 面板说明（Client 半）

主区域与右侧栏共用同一个面板。

面板自上而下：

- **连接状态条**：连接态圆点（connecting / connected / reconnecting / offline）、最近推送时间、服务器时间、
  最近错误文案；右上角刷新按钮立即拉一次 feed 并重取历史。所有时间统一按**上海时区**显示
  （`Intl.DateTimeFormat('Asia/Shanghai')`，不再出现 UTC 与 +08:00 两个时钟）；没有推送事件时该位置明确标注
  「最近心跳」，不会拿 SSE 心跳冒充推送时间。连接断开但仍有数据时，顶部出现
  「连接断开，数据可能过期（最后更新 HH:mm）」，连接恢复后自动消失。
- **摘要卡**：标题标注「实盘（不含回填）」，四个指标（累计收益 / 平均收益 / 胜率 / 待卖）来自 `feed.summary`；
  「待卖」格可点，一键切到历史并只看 pending 明细。回填口径单独一行小字「回填 N 条 · 胜率 X%」，
  不与实盘数字并排混淆。涨跌按 **A 股习惯：红涨绿跌**（保留 `+`/`-` 号供色盲用户辨识）。
- **分段「今日推送」**（默认）：从 `feed.items` 按**上海时区今天**过滤——pending 且 `sourceScreeningDate`
  是今天（新推荐）、sold 且 `sellTradingDate` 是今天（卖出确认）。事件环（feed.events / watcher journal）
  只用来补卡片时间（同 taskId+日期+code+type 命中时用事件 `at`，否则 `sellTriggeredAt` / `recordedAt`），
  不再决定“今天有没有推送”。卡片按时间倒序（同时间按代码稳定排序）：pick 显示「新推荐」徽标、名称+代码、
  选股日、来源口径（实盘/回填）、任务名（不显示恒为空的推荐价/收益）；sell 显示「卖出确认」徽标、名称+代码、
  卖出价、收益率（红涨绿跌）、卖出日与选股日。分段标签带今日条数（如「今日推送 4」）；今天没有推送时显示
  「今天还没有推送」，历史有数据则给「查看历史 N 条」按钮。
- **分段「历史记录」**：30 条/页，走 `/stock-push/history`；顶部可按任务过滤、按 pending/sold/all 过滤
  （状态过滤只作用于当前页，与 `stock_push_history` 工具同语义），底部上一页/下一页。历史仍是全量口径。

面板每 2s 轮询 `/stock-push/feed?since=<seq>`；空态 / 加载态 / 错误态齐全。价格最多 3 位小数（ETF 1.941
不会被截成 1.94），收益率保留 2 位。请求失败只显示顶部一条本地化错误（网络失败 / 服务器暂不可用）并可重试，
原始错误串保留在 `title` 里供诊断。窄面板（≤420px）摘要卡自动改 2×2 布局；guide 胶囊使用插件自己的股票图标。
样式只用宿主主题 token（`--dsw-alias-*`），类名前缀 `dsp-`，随组件渲染 `<style>`。

### 未读红点与系统通知（0.3.0，0.3.1 修正可见性）

- **后台常驻监听**：插件激活后在 Client 根启动一个 feed watcher，每 2s 拉
  `/stock-push/feed?since=<cursor>`（与面板自己的轮询并存，独立游标、按 seq 去重）。
  面板**可见**时新事件只更新列表；面板不可见（收起右侧栏 / 关闭页签）时新事件才累加未读、才允许弹通知
  ——两处不会重复计数。
- **可见性判定（0.3.1）**：收起右侧边栏时 docked 正文**不会卸载**（只是 translateX），所以不能用
  mount/unmount 近似「面板打开」。面板正文从宿主 props 的 `useTabInfo()` 读 `tab.visible`
  （宿主已算好 `active && (float || (expanded && ...))`），用实例 id 维护可见集合：
  任一实例可见即视为「用户在看」并清零未读，全部不可见后才恢复累计/通知；dock 与 float 两个实例互不影响。
  宿主未下发 `useTabInfo` 时回退到「挂载即可见」的近似行为。
- **未读红点（0.3.5 迁到左侧导航）**：左侧「插件」下方「股票推送」行图标右上角显示红点 + 未读数，
  `1-9` 原样、`>9` 显示 `9+`，`0` 隐藏；`pointer-events: none` 不挡宿主行的点击/选中。
  未读数只在内存，刷新页面/重启 DSH 后从 0 开始，不落盘。
- **系统通知**：首次**点击左侧导航行**（用户手势）时，若 `Notification.permission === 'default'` 就请求一次权限
  （并发点击只发一次请求；打开面板本身不再自动请求，避免刷新后右栏自动恢复挂载时无手势被浏览器判 `denied`）；
  `denied` 后静默降级为只亮红点，不反复请求。面板不可见且权限 `granted` 时：
  - 标题：`股票推送 · 新推荐` / `股票推送 · 卖出确认`；
  - 正文：`名称 (代码) · 选股日`（待卖）或 `名称 (代码) · 卖出价 · 收益率`（已卖）；
  - `tag` 用事件 seq（合并批次用首末 seq）在系统层去重；点击通知回焦页面并打开股票推送页签；
  - 3s 窗口内的多条事件合并成一条「股票推送 · N 条新推送」，避免通知轰炸；
  - 插件刚激活/Host 重启后的首轮全量（`reset`）只替换列表、推进游标，**不通知**。

### HTTP 路由（Host 半）

| 路由 | 说明 |
|---|---|
| `GET /stock-push/feed?since=<seq>` | 增量推送 + 当前快照。`since` 缺失、早于事件环（被裁掉）或比宿主新（宿主重启过）→ `reset: true` + 全量 items + 环内全部事件 |
| `GET /stock-push/history?offset=&limit=&taskId=` | 代转服务器 `GET /api/ai-selection/history`，返回归一化后的服务器 JSON（缺省字段补齐）；15s 超时或上游失败 → 502 `{ ok:false, error }` |

`feed` 返回体：`{ ok, connection, cursor, reset, events, items, tasks, summary, backfillSummary, counts,
totalCount, seeded, seededAt, snapshotAt, serverTime }`。两个路由都是 `application/json; charset=utf-8` +
`cache-control: no-store`，并对桌面壳页面的跨源请求放行 CORS（`Origin: null` 与 `Origin: dsh-app://…` 都回显）。

### Agent 工具

| 工具 | 说明 |
|---|---|
| `stock_push_status` | 连接态（connecting/connected/reconnecting/offline）、最近事件时间、最近错误、待卖/已卖计数、收益摘要；只读内存 |
| `stock_push_recent` | 最近 N 条推送事件（pick/sell，最新在前，缺省 10，上限 200）；只读事件环 |
| `stock_push_history` | 分页历史（offset/limit 缺省 0/20，可 taskId、可 status=pending/sold）；代转服务器 |

`stock_push_history` 的 `status` 只过滤当前页——服务端 `/api/ai-selection/history` 没有 status 参数，
返回体的 `filteredNote` 会写明这一点。

---

## 会做什么

- **常驻订阅**：启动先拉一页历史播种（失败不阻塞），再连 `GET /realtime/ai-selection`；
  `snapshot` 整体替换 items/tasks/摘要，`pick`/`sell` upsert 单条记录并追加事件，`ping` 只刷新心跳。
- **重连补播种**：每次连接成功（首次与每次重连）都静默补一次历史。服务端只在频道首次被订阅时发
  `snapshot`，频道被别的订阅者维持时重连收不到快照——补播种按 key 比对，把断线期间新增的推荐补成
  `pick`、新增或 pending→sold 的记录补成 `sell`，并刷新摘要/任务/`seeded`；失败只记状态、不阻塞 SSE。
  **sold 粘性**：本地已确认卖出的记录不会被旧 `pending` 历史冲回待卖。
- **事件去重**：同 key 同类型的事件只记一次（补播种与推流对同一条记录各报一次时不会双记）。
- **后台未读与系统通知**：Client 根常驻 feed watcher（与面板轮询并存、独立游标）在面板不可见时把新事件
  累加成未读红点（`1-9`，`>9` 显示 `9+`），并按 3s 窗口合并成系统通知；面板可见时只更新列表、不计数、
  不弹通知。可见性由宿主 `useTabInfo().tab.visible` 驱动（0.3.1），收起右侧边栏（docked 正文不卸载）
  也能正确恢复累计/通知。通知权限只在入口点击（`default` 时）请求一次（并发去重），`denied` 静默降级为红点。
  首轮响应与 `reset` 只替换列表并推进游标，不通知（避免启动时把事件环旧事件弹成一屏）。
- **自愈**：断线按 1s→2s→4s→…→30s 指数退避重连；连续失败 6 次（约 61s）后连接态标 `offline` 但继续按 30s 重试；
  握手 20s 没响应头也按失败处理，避免挂在 `connecting` 里不再重试。
- **增量快照**：事件环 200 条 + 单调游标；游标过旧自动 `reset` 成全量，页面不需要自己做补偿。
- **干净卸载**：所有定时器与 `AbortController` 都由 `ctx.effect` 的 disposer 收掉，插件卸载时 SSE 立刻断开。

## 不会做什么

- **不做持久化**：全部状态在内存，DSH 重启后靠播种 + 快照重新补齐；不写 SQLite/Redis，不建自己的数据库。
- **不做鉴权**：测试站当前无鉴权（用户确认暂时不需要），插件也不加 token 字段。
- **不接收 DSH 关闭期间的推送**：DSH 没运行时 SSE 断着，那段时间的推荐/卖出只能靠 `stock_push_history`
  或重启后的快照/播种补看，事件时间线会有空档。
- **不改业务数据**：只读服务器接口，不写任何东西；也不改 Python / node-server。
- **不替代页面**：Host 半不渲染 UI；右侧面板由 Client 半渲染，但不接管主栏、不改宿主的会话/输入框布局。
- **不做本地持久化**：面板状态（事件列表、当前页、过滤条件）只在内存，关掉页签/重启 DSH 后由 feed 快照重新补齐。
- **不做未读/通知持久化**：未读数只在内存（刷新页面从 0 开始）；系统通知不落盘、不排队补发，
  权限被拒后不再反复请求。
- **不重复通知/计数**：只有 Client 根的 feed watcher 累计未读、投递通知；面板轮询只负责列表展示，
  且 watcher 按 seq 游标去重；可见性用实例集合判定（dock/float 双实例），收起侧栏不会误判为「用户在看」，
  两处同时跑也不会重复计数或弹两遍。

---

## 数据与边界

- 上游缺省 `https://quant.kylestudio.xin`（测试站），可用环境变量 `DSH_STOCK_PUSH_BASE_URL` 覆盖（本地联调/换环境）。
- 记录口径与 node-server `AiSelectionHistoryItemDto` 对齐；items 主键 `taskId:sourceScreeningDate:code`，
  同一 key 从 `pending` 变 `sold` 时是 upsert + 一条 `sell` 事件。
- 服务端 SSE 频道 `ai-selection` 需要 node-server 侧先上线（本插件对应的服务端任务）；频道未上线时
  插件照常激活，连接态停在 `reconnecting` 并在 `feed.connection.lastError` 里给出原因。

---

## 开发

```bash
npm install
npm run typecheck                    # shared + 所有插件
npm run build -- --only stock-push   # 生成 plugins/stock-push/index.js 与 client.js（产物要提交）
npm run check:docs                   # 文档目录与链接完整性
```

Client 半源码：`plugins/stock-push/src/`（`client.tsx` 页签类型 / 正文 / 入口按钮注册与常驻 watcher 装配、
`panel.tsx` 面板组件、`feed.ts` 数据契约与格式化、`feed-watch.ts` 后台 feed watcher（游标/去重）、
`unread.ts` 未读与面板可见性共享 store、`notify.ts` 系统通知判定与 3s 合并、`endpoint.ts` 同源端点解析、
`i18n.ts` 中英字典、`styles.tsx` 主题 token 样式）。

Host 半源码：`plugins/stock-push/src/`（`host.ts` 路由与生命周期、`sse.ts` 长连接、`store.ts` 内存 store、
`contract.ts` 数据契约、`source.ts` 上游访问、`tools.ts` Agent 工具）。

---

## 文档

- 架构、数据流与关键决策：[design.md](./design.md)
- 仓库文档规则与插件索引：[docs/README.md](../../README.md)
- 根目录插件表：[README.md](../../../README.md)
- 插件源码与包内短版说明：[plugins/stock-push/README.md](../../../plugins/stock-push/README.md)
