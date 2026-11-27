# 股票推送（Stock push）— 插件设计文档

日期：2026-11-27
状态：Host 半（0.1.0）与 Client 半右侧面板（0.2.0）已实现；等待安装后的真机视觉验收
适用范围：`plugins/stock-push/`
上游依赖：node-server 的 `GET /api/ai-selection/history` 与 `GET /realtime/ai-selection`（SSE）

---

## 1. 定位

把股票量化服务的「AI 持仓」推送接进 DSH，两条通道、一个数据源：

- **给页面**：同源 HTTP 路由（`/stock-push/feed`、`/stock-push/history`），浏览器每 2s 增量拉；
- **给 Agent**：三个只读工具（`stock_push_status` / `stock_push_recent` / `stock_push_history`）。

插件本身不产生业务数据：数据由 Python 写 Redis、node-server 读出来并通过 SSE / REST 暴露，
插件只做「连接、归一、缓存、转发」。

**为什么必须由 Host 半直连**：测试站没有开 CORS，浏览器的 `fetch` 读不到 `/api/*` 与 SSE；
客户端半只能同源请求 Host 半，由 Host 半在 Node 侧访问上游。这也是本插件存在的主要理由——
若上游开了 CORS，页面完全可以自己连，插件就只剩「给 Agent 的工具」这一层价值。

---

## 2. 架构

```
        node-server（测试站）
          ├─ GET /api/ai-selection/history      ──┐ 播种 / 代转
          └─ GET /realtime/ai-selection (SSE)   ──┤ snapshot / pick / sell / ping
                                                │
┌───────────────────────────── DSH Host 进程 ───┼──────────────────────────────┐
│  plugins/stock-push/src/host.ts                                              │
│    ├─ sse.ts      常驻连接 + 解析 + 指数退避 + 卸载中止                        │
│    ├─ store.ts    内存 store：items Map / 事件环 200 / 游标 / 连接态 / 摘要     │
│    ├─ contract.ts 与服务端 DTO 对齐的类型 + 归一化                            │
│    ├─ source.ts   上游地址解析 + 历史接口访问（超时 / 取消）                   │
│    └─ tools.ts    三个 Agent 工具                                            │
│                                                                              │
│  ctx.webServer.register({ kind:'exact', path:'/stock-push/feed' })     ──┐    │
│  ctx.webServer.register({ kind:'exact', path:'/stock-push/history' })  ──┤    │
│  ctx.tools.register(stock_push_status|recent|history)                  ──┤    │
└────────────────────────────────────────────────────────────────────────┼────┘
                                                                         │
                                          浏览器（同源 / 桌面壳 file://）──┘
```

全部状态在内存，**不落盘**：推送是「当下这一刻」的信息，DSH 重启后由播种 + 快照重新补齐；
落盘会引入清理、版本迁移与「旧数据骗人」的问题，收益不抵成本。

浏览器侧（Client 半）不直连上游：它每 2s 打同源 `/stock-push/feed`，历史翻页打 `/stock-push/history`，
再由上面两个 Host 路由读内存 store / 代转上游——见 §6。

---

## 3. 数据流与协议

### 3.1 启动顺序

1. `apply(ctx)` 建 store（`connection.state = 'connecting'`），注册长连接 effect、两个路由、三个工具；
2. 长连接 effect 异步启动：**先播种**（`GET /api/ai-selection/history?offset=0&limit=100`，8s 超时），
   失败只写 `connection.lastError`、不阻塞；
3. **再连 SSE**（`GET /realtime/ai-selection`，`accept: text/event-stream`）；插件激活不等这两步。

先播种再连接的好处：页面第一次拉 `/feed` 就有数据可显示，不用等 SSE 快照。

### 3.1.1 每次连接成功都补一次历史（重连后的数据新鲜度）

服务端只在频道**首次被订阅**（`channelOpened`）时发 `snapshot`。如果频道一直有别的订阅者维持着，
我们重连时服务端不会补快照，于是断线期间的推荐/卖出只能靠后续推流——而那段时间的事件已经错过了。

所以 `pump` 每次握手成功（首次连接与每次重连）都**静默**补一次历史（不阻塞读流、失败只记
`connection.lastError`、在飞时跳过避免抖动时并发）：

- **没有基线**（播种失败过）→ 走 `applySeed`（不产生事件，避免一上来刷一屏假推送）；
- **已有基线**（播种或快照过）→ 走 `mergeHistory`，按 key 比对：

| 本地状态 | 服务端状态 | 结果 |
|---|---|---|
| 无此 key | `pending` | upsert + `pick` 事件 |
| 无此 key | `sold` | upsert + `sell` 事件 |
| `pending` | `sold` | upsert + `sell` 事件 |
| 同状态（价格/时间可能更新） | 同状态 | 只覆盖记录，不产生事件 |
| `sold` | `pending`（旧历史） | **整条跳过（sold 粘性）**：不回退、不覆盖、不产生事件 |

**sold 粘性**解决的是真实竞态：补播种请求在飞的时候卖出刚被确认，历史接口返回的旧 `pending` 行会把已卖记录
冲回待卖（页面与 Agent 都会被误导）。已确认卖出后只接受服务端的 `sold` 更新。

合并同时刷新 `tasks`（按 taskId 更新名称、保留本地顺序）、`summary` / `backfillSummary` / `totalCount`、
`seeded` / `seededAt`（补播种也算一次历史同步，页面据此判断新鲜度）。
**不删除**本地多出来的 key：历史接口是分页抽样（一页 100 条），删除语义只属于 `snapshot`。

补出来的事件时间优先用记录自己的业务时间（卖出取 `sellTriggeredAt`，其余取 `recordedAt`），
缺失才用补播种时刻——历史接口不带事件时间，这样时间线更接近真实。

事件去重：`recordEvent` 对「同 key 同类型」只记一次——补播种与推流可能对同一条记录各报一次，
而一条推荐只会 `pick` 一次、只会 `sell` 一次，所以重复必然是重放。

### 3.2 事件语义

| 事件 | 处理 |
|---|---|
| `snapshot` | **整体替换** items / tasks / summary / backfillSummary / totalCount；事件环与游标保留 |
| `pick` | upsert item（key=`taskId:sourceScreeningDate:code`）→ 追加 `{seq,type:'pick',at,item}` |
| `sell` | 同上，`type:'sell'`；同 key 的 pending 行被更新成 sold（一条记录两种状态，不重复占位） |
| `ping` | 只刷新 `connection.lastEventAt`，不产生事件 |

未知类型忽略；`at` 缺失时用本地当前时间兜底。归一化只放行认识的形状
（`taskId` + `code` 是识别一条记录的最小充分条件，缺任一丢弃），避免上游字段漂移把 `NaN`/`undefined`
塞进给页面与模型的 JSON。

### 3.3 增量游标与 reset

- `cursor` 单调自增（`0` 表示还没有推送事件），事件环保留最近 200 条；
- `/feed?since=N` 回 `seq > N` 的事件；
- 三种情况回 `reset: true` + **全量 items + 环内全部事件**：
  1. `since` 缺失（首次拉取）；
  2. `since` 早于环首（中间的事件已被裁掉，增量不再连续）；
  3. `since` 大于宿主 `cursor`（宿主重启过，客户端游标来自上一个进程）。

页面只需要「拿到 `reset` 就整体替换本地列表，否则追加」这一条规则即可自愈，不必处理乱序或补洞。

### 3.4 断线退避

`min(1000 × 2^attempt, 30000)`：1s → 2s → 4s → … → 30s 封顶；连接成功即归零。
连续失败 6 次（累计约 61s）后 `state='offline'`，但**仍在按 30s 重试**——`offline` 只是给 UI 的
「服务端看起来不可用」提示，不是终态。

握手阶段单独设 20s 上限：只约束「等响应头」，不约束读流（长连接本身不设总超时）。
没有这个上限时，网关把请求挂住会让连接永久停在 `connecting`、再也不重试。

### 3.5 卸载

`startRealtimeSync` 返回 `{ stop }`，由 `ctx.effect` 的 disposer 调用：先清空所有退避定时器
（挂起的 sleep 立刻返回，循环在下一个检查点退出）、再 `abort` 所有在飞请求（含播种与读流）。
两个路由与三个工具各自也是 effect 的 disposer。**不留任何后台任务**，进程可正常退出
（所有定时器都 `unref`）。

---

## 4. 关键决策

### 4.1 用 fetch 而不是 EventSource

`EventSource` 是浏览器 API，Node 里没有；而且我们需要自定义 `accept` 头与 `AbortSignal` 取消。
`fetch` + `response.body.getReader()` 手写 SSE 解析（`\n\n` 分块、`data:` 行、兼容 CRLF、忽略注释与
`event:`/`id:`）约 40 行，零 npm 依赖，也避免插件为一条长连接引入 EventSource 垫片。

### 4.2 上游地址可覆盖

缺省写死测试站 `https://quant.kylestudio.xin`（spec 要求），但读环境变量 `DSH_STOCK_PUSH_BASE_URL`
覆盖它（每次 `apply` 读一次）。这样本地联调、换环境、验证脚本都不必改代码。

### 4.3 `/history` 是代转，不是缓存

`stock_push_history` 与 `/stock-push/history` 都实时打上游（15s 超时），**不回落到内存 items**：
历史是「服务器真相」，用内存缓存冒充会让翻页结果静默变少/变旧。上游失败就明确失败（502 / 结构化工具错误），
由调用方决定重试。

### 4.4 工具失败返回结构化错误而不是抛

`stock_push_history` 失败时返回 `{ ok:false, error:{ code, message, baseUrl, guidance } }`：
工具管线不会因普通失败结束本轮，模型能读到「上游哪一步失败、怎么自愈」。
路由失败则是 502 + `{ ok:false, error }`，与页面约定的错误形状一致。

### 4.5 不鉴权

测试站当前无鉴权（用户确认），插件也不做 token：文档里写明这是测试环境的取舍，
不是「忘了做」。要上生产得先给上游加鉴权，再在插件里用 `ctx.credentials` 存凭据
（按 DSH 约定，密钥不进配置）。

### 4.6 CORS 按 Origin 分层，而不是 `*`

照抄 handoff / aiworkflow：无 `Origin`（同源/非浏览器）不设 ACAO；`Origin: null`（桌面壳 `file://`）
回 `null`；`Origin` 的 host 与请求 host 相同则回显；其它陌生网页不设 ACAO。
只读推送数据虽然敏感度低，但没必要向任意网页开放。

---

## 5. 与上游的契约

记录字段与 node-server `AiSelectionHistoryItemDto` 对齐（`taskId` / `taskName` / `status` /
`code` / `name` / `sourceScreeningDate` / `sourceKind` / `entryClosePrice` / `sellTradingDate` /
`sellTriggeredAt` / `aiSellPrice` / `returnRatePercent` / `recordedAt`），
`entryClosePrice` 等价格字段在 `pending` 行恒 `null`。

服务端 SSE 频道 `ai-selection` 需要 node-server 侧任务先上线；**频道未上线时插件照常激活**，
`/feed` 与工具都可用（播种数据来自已有 REST 接口），只是 `connection.state` 停在 `reconnecting`
并在 `lastError` 里给出握手失败原因（当前测试站返回 400：频道白名单还没放行）。

---

## 6. Client 半（右侧面板）

### 6.1 注册点

入口 `src/client.tsx`，`export const inject = ['slots', 'locale', 'sidebarRightTabs', 'sidebarRight']`
（缺任一服务插件不激活）。三个注册全部包在 `ctx.effect` 里，插件卸载即撤销：

| 注册点 | 关键参数 | 作用 |
|---|---|---|
| `ctx.sidebarRightTabs.register` | `id='@stock-push/dsh-plugin'`（也是正文 key）、`kind='stock-push'`、`title`、`guide` | 页签类型；引导页入口 id `feed`、order 20、`title`/`description` 是 thunk，`icon` 用本插件股票图标（不给会落宿主的 CubeGlyph 占位） |
| `sidebar.right.pane.tab` | `key` 必须等于页签类型 id、`locale: NS` | 面板正文；`t` 由槽位下发 |
| `sidebar.footer.action` | `id='stock-push'`、order 20、`locale: NS` | 侧栏底部入口按钮；宽栏图标+文字，窄栏仅图标并保留 `aria-label` |

### 6.2 打开流程

点击入口只调右侧栏的公开导航命令 `ctx.sidebarRight.openTab('stock-push')`：页签打开后右侧栏展开，
全屏由面板自带的展示模式按钮切换。**不调 `ctx.layout.openRightbar`**——它是 sidebar-right 席位向
frame 的「报告」接口，不是外部控制命令：首次打开会被席位自身在同一 commit 覆盖（不会自动全屏），
面板已展开时调用还会写坏 track/fullscreen 状态（悬挂覆盖会话）。
无会话时右侧栏没有 dock surface，`openTab` 会抛；入口直接 return，不做任何其它调用，点击无副作用。
放侧栏底部而不是输入框：这是常驻看板，任意页面都该能打开，不该依赖当前会话的输入框。

### 6.3 数据流

- 面板每 2s 串行轮询 `GET /stock-push/feed?since=<cursor>`（setTimeout 链，慢请求不会叠成并发风暴）。
  `reset:true` 整体替换事件；否则按 seq 去重追加，内存上限 200 条（与 Host 事件环一致）；
  items / summary / tasks / connection 每次都是全量快照，直接替换。客户端游标与 Host 游标对不上时由
  Host 的 `reset` 自愈，页面不需要补洞。
- 历史分段：30 条/页，走 `GET /stock-push/history?offset=&limit=30&taskId=`；任务过滤交给服务端（taskId），
  pending/sold/all 只在前端过滤当前页（服务端没有 status 参数，与 `stock_push_history` 工具同语义），
  面板上用一行小字写明。翻页/切任务各自带 AbortController，切换即取消上一页请求。
- 刷新按钮：立即拉一次 feed（不等定时器）+ 重取当前历史页。

### 6.4 UI 与文案

- 连接状态条（状态圆点、最近推送时间、服务器时间、最近错误）、摘要卡（实盘（不含回填）累计/平均收益、
  胜率、可点的待卖 + 回填口径小字）、分段「实时推送 / 历史记录」、空态 / 加载态 / 错误态齐全。
- **首屏默认落在「历史记录」**：实测装好插件时事件环通常为空（pick/sell 只在有新推荐/卖出时产生），
  落空的事件流会被误判成“插件坏了”；实时分段为空时用「查看历史 N 条」按钮给真实数据入口。
- **时间口径统一上海时区**：Host / 上游混用 `Z`（UTC）与 `+08:00` 的 ISO 串，面板一律
  `new Date(...)` + `Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai' })` 输出
  `YYYY-MM-DD HH:mm:ss`（无效/缺失显示 `—`）；不再出现同一面板两个时钟。
- **A 股配色**：正收益红（`state-error`）/ 负收益绿（`state-success`），`+`/`-` 号保留；卖出/已卖徽标用品牌色，
  避免被读成涨跌。
- **数字**：价格最多 3 位小数并去掉尾随 0（ETF 1.941 不被截成 1.94）；收益率 / 胜率保留 2 位。
- **过期与错误**：`connection.state !== 'connected'` 且已有数据时显示「连接断开，数据可能过期（最后更新 HH:mm）」，
  恢复后消失；请求错误只保留顶部一条本地化文案（网络失败 / 服务器暂不可用 / 返回体异常），原文进 `title`。
- **窄面板**：摘要卡用容器查询（`@container (max-width: 420px)`，另附 viewport media query 兜底）在
  ≤420px 时改 2×2，避免 4 列挤压换行。
- 样式只用主题 token（`--dsw-alias-bg-base` / `bg-layer-1/2` / `border-l1/l2` / `label-primary/secondary` /
  `brand-primary` / `state-success|warn|error-primary`），类名 `dsp-` 前缀，组件内 `<style>` 渲染；
  不 append body、不写全局选择器。
- 文案在 `src/i18n.ts` 注册到 locale 命名空间 `stock-push`（只注册 en / zh 两个基线，细分标签走 locale 回退链）；
  `locale/zh.json`、`locale/en.json` 是同一批 key 的镜像（保留 `meta` 段）。

### 6.5 卸载

轮询定时器、在飞 feed 请求、历史请求都在 effect 的 disposer 里清理 / abort；页签关闭即卸载组件，
不残留定时器与监听器。

## 7. 后续

- 安装后真机验收：`sidebar.footer.action` 出现入口、页签能打开、面板视觉与交互由用户确认；
- 服务端 SSE 频道上线后补一次真机验收（`snapshot` → `pick`/`sell` 实际到达并驱动面板）；
- 生产化前的鉴权与多环境地址管理。
