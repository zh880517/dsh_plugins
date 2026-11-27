# @stock-push/dsh-plugin

DeepSeek Harness 插件：股票推送。把股票量化服务（node-server）的 AI 选股/持仓实时推送接进 DSH——
Host 半常驻订阅 `GET /realtime/ai-selection`，以同源路由（`/stock-push/feed`、`/stock-push/history`）
与三个 Agent 工具（`stock_push_status` / `stock_push_recent` / `stock_push_history`）暴露数据；
Client 半在右侧栏提供「股票推送」页签（摘要卡 + 实时推送 + 分页历史）与侧栏底部入口按钮。

包目录 `plugins/stock-push/`。上游缺省 `https://quant.kylestudio.xin`，可用 `DSH_STOCK_PUSH_BASE_URL` 覆盖。

## 用法

- **右侧栏面板**：点侧栏底部的「股票推送」按钮在右侧栏打开独立页签面板（全屏用面板自带的展示模式按钮）。面板每 2s 拉一次
  `/stock-push/feed`，顶部是连接状态与刷新，摘要卡标注「实盘（不含回填）」并显示累计/平均收益、胜率、可点的待卖数，
  下面是「实时推送」（pick/sell 倒序卡片）与「历史记录」（30 条/页，可按任务与状态过滤；首屏默认落在历史，
  时间统一上海时区，涨红跌绿，价格最多 3 位小数）。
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

Client 半源码：`src/client.tsx`（三个注册点）、`src/panel.tsx`（面板）、`src/feed.ts`（数据契约与格式化）、
`src/endpoint.ts`（同源端点）、`src/i18n.ts`（中英字典）、`src/styles.tsx`（主题 token 样式）。
