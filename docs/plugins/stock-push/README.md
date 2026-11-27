# 股票推送（stock push）

**把股票量化服务（node-server）的 AI 选股/持仓实时推送接进 DSH：右侧面板看推送与历史，Agent 可查状态、
最近事件与历史记录。**

“AI 持仓”（`/ai-holding`，原 AI 选股页面）的推荐与卖出记录由 Python 写进 Redis、由 node-server 读出来；
本插件不碰业务数据，只做两件事：**Host 半**在 Node 侧常驻订阅 `GET /realtime/ai-selection`，
把 `snapshot` / `pick` / `sell` 事件收进内存 store，并以同源路由 + Agent 工具的形式暴露给页面与模型；
**Client 半**在右侧栏提供「股票推送」页签：实盘摘要卡、实时推送事件流、分页历史与连接状态；
侧栏底部的入口按钮一键打开面板（窄栏只显示图标）。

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

### 右侧栏面板（Client 半）

侧栏底部的「股票推送」按钮（宽栏图标 + 文字，窄栏只有图标）在右侧栏打开「股票推送」独立页签面板；
全屏用面板自带的展示模式按钮切换。没有会话时右侧栏不存在，点击无副作用（不抛错）。

面板自上而下：

- **连接状态条**：连接态圆点（connecting / connected / reconnecting / offline）、最近推送时间、服务器时间、
  最近错误文案；右上角刷新按钮立即拉一次 feed 并重取历史。所有时间统一按**上海时区**显示
  （`Intl.DateTimeFormat('Asia/Shanghai')`，不再出现 UTC 与 +08:00 两个时钟）；没有推送事件时该位置明确标注
  「最近心跳」，不会拿 SSE 心跳冒充推送时间。连接断开但仍有数据时，顶部出现
  「连接断开，数据可能过期（最后更新 HH:mm）」，连接恢复后自动消失。
- **摘要卡**：标题标注「实盘（不含回填）」，四个指标（累计收益 / 平均收益 / 胜率 / 待卖）来自 `feed.summary`；
  「待卖」格可点，一键切到历史并只看 pending 明细。回填口径单独一行小字「回填 N 条 · 胜率 X%」，
  不与实盘数字并排混淆。涨跌按 **A 股习惯：红涨绿跌**（保留 `+`/`-` 号供色盲用户辨识）。
- **分段「实时推送」**：默认落在「历史记录」分段（首次安装时事件环通常为空）；实时分段为空且历史有数据时，
  空态提供「查看历史 N 条」按钮。`pick` / `sell` 事件倒序卡片，含事件时间、代码/名称、状态徽标、任务名；
  pick 卡显示选股日/来源口径，价格与收益率只在已卖出记录上展示；`reset` 时整体替换，否则按 seq 去重追加。
- **分段「历史记录」**：30 条/页，走 `/stock-push/history`；顶部可按任务过滤、按 pending/sold/all 过滤
  （状态过滤只作用于当前页，与 `stock_push_history` 工具同语义），底部上一页/下一页。

面板每 2s 轮询 `/stock-push/feed?since=<seq>`；空态 / 加载态 / 错误态齐全。价格最多 3 位小数（ETF 1.941
不会被截成 1.94），收益率保留 2 位。请求失败只显示顶部一条本地化错误（网络失败 / 服务器暂不可用）并可重试，
原始错误串保留在 `title` 里供诊断。窄面板（≤420px）摘要卡自动改 2×2 布局；guide 胶囊使用插件自己的股票图标。
样式只用宿主主题 token（`--dsw-alias-*`），类名前缀 `dsp-`，随组件渲染 `<style>`。

### HTTP 路由（Host 半）

| 路由 | 说明 |
|---|---|
| `GET /stock-push/feed?since=<seq>` | 增量推送 + 当前快照。`since` 缺失、早于事件环（被裁掉）或比宿主新（宿主重启过）→ `reset: true` + 全量 items + 环内全部事件 |
| `GET /stock-push/history?offset=&limit=&taskId=` | 代转服务器 `GET /api/ai-selection/history`，返回归一化后的服务器 JSON（缺省字段补齐）；15s 超时或上游失败 → 502 `{ ok:false, error }` |

`feed` 返回体：`{ ok, connection, cursor, reset, events, items, tasks, summary, backfillSummary, counts,
totalCount, seeded, seededAt, snapshotAt, serverTime }`。两个路由都是 `application/json; charset=utf-8` +
`cache-control: no-store`，并对桌面壳 `file://` 页面的 `Origin: null` 放行 CORS。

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

Client 半源码：`plugins/stock-push/src/`（`client.tsx` 页签类型 / 正文 / 入口按钮注册、`panel.tsx` 面板组件、
`feed.ts` 数据契约与格式化、`endpoint.ts` 同源端点解析、`i18n.ts` 中英字典、`styles.tsx` 主题 token 样式）。

Host 半源码：`plugins/stock-push/src/`（`host.ts` 路由与生命周期、`sse.ts` 长连接、`store.ts` 内存 store、
`contract.ts` 数据契约、`source.ts` 上游访问、`tools.ts` Agent 工具）。

---

## 文档

- 架构、数据流与关键决策：[design.md](./design.md)
- 仓库文档规则与插件索引：[docs/README.md](../../README.md)
- 根目录插件表：[README.md](../../../README.md)
- 插件源码与包内短版说明：[plugins/stock-push/README.md](../../../plugins/stock-push/README.md)
