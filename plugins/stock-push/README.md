# @stock-push/dsh-plugin

DeepSeek Harness 插件：股票推送。把股票量化服务（node-server）的 AI 选股/持仓实时推送接进 DSH——
Host 半常驻订阅 `GET /realtime/ai-selection`，以同源路由（`/stock-push/feed`、`/stock-push/history`）
与三个 Agent 工具（`stock_push_status` / `stock_push_recent` / `stock_push_history`）暴露数据；
Client 半以左侧导航「插件」下方的「股票推送」行为主入口：点开在中间主区域显示整页面板
（摘要卡 + 今日推送 + 分页历史）；右侧栏页签作为可选入口保留（guide 页卡 / 系统通知点击）。
0.3.0 起左侧导航图标带**未读红点**（1-9，>9 显示 `9+`；0.3.5 从原左下角入口迁来），
面板不可见时新推荐/卖出确认还会弹**系统通知**（3s 合并、点击打开面板、权限 denied 时静默降级为红点）；
0.3.1 起用宿主 `useTabInfo().tab.visible` 判断面板是否真的可见（收起右侧栏时 docked 正文不卸载，
也能正确累计未读/通知）。

包目录 `plugins/stock-push/`。上游缺省 `https://quant.kylestudio.xin`，可用 `DSH_STOCK_PUSH_BASE_URL` 覆盖。

## 用法

- **左侧主导航（主入口，0.3.2）**：左侧栏「插件」下面、定时任务上面的「股票推送」行，点开在中间主区域打开整页面板
  （限宽 1100px、可滚动；不需要会话、不依赖右侧栏）。点击行由宿主自己选中面板，插件不改布局；
  首次点击该行请求一次通知权限，图标右上角显示未读红点。
- **右侧栏页签（可选入口）**：右侧栏页签仍保留（从 guide 页卡或系统通知点击进入；全屏用面板自带展示模式按钮）。
  面板每 2s 拉一次 `/stock-push/feed`，顶部是连接状态与刷新，摘要卡标注「实盘（不含回填）」并显示累计/平均收益、
  胜率、可点的待卖数，下面是「今日推送」（默认分段，按上海时区今天过滤 pending/sold，按时间倒序）与
  「历史记录」（30 条/页，可按任务与状态过滤；时间统一上海时区，涨红跌绿，价格最多 3 位小数）。
  0.3.5 起不再有左下角（`sidebar.footer.action`）入口按钮。
- **未读红点与系统通知**：插件激活即常驻监听 `/stock-push/feed`（与面板轮询并存、独立游标、按 seq 去重），
  面板不可见（收起侧栏 / 关闭页签）时新事件累加未读并弹系统通知；面板可见时只更新列表、不计数、不弹通知。
  可见性由宿主 `useTabInfo().tab.visible` 与实例集合判定（dock/float 双实例）。首次点击左侧导航行（用户手势）
  请求一次通知权限，`denied` 后只保留红点。
- **Agent 工具**：`stock_push_status` / `stock_push_recent` / `stock_push_history`，语义见完整文档。

## 文档

完整文档（定位、路由与工具、边界、数据流、关键决策）在仓库里：

- [完整文档](../../docs/plugins/stock-push/README.md)
- 架构与决策：[design.md](../../docs/plugins/stock-push/design.md)

## 开发

```bash
npm run typecheck                    # shared + 所有插件
npm run build -- --only stock-push   # 生成 index.js / client.js（产物要提交）
```

Client 半源码：`src/client.tsx`（三个注册点 + 常驻 watcher 装配）、`src/panel.tsx`（面板）、
`src/feed.ts`（数据契约与格式化）、`src/feed-watch.ts`（后台 feed watcher：游标 / reset / 去重）、
`src/unread.ts`（未读与面板可见性共享 store）、`src/notify.ts`（系统通知判定与 3s 合并）、
`src/endpoint.ts`（同源端点）、`src/i18n.ts`（中英字典）、`src/styles.tsx`（主题 token 样式）。
