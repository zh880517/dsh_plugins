// 插件运行时文案：命名空间 `stock-push`，中文 + 英文，语言切换后槽位内立即生效。
//
// 注册方式照 handoff 的成熟写法：只注册 en / zh 两个基线字典；`zh-CN`、`zh-Hans` 这类细分标签
// 由 locale 服务的回退链落到 `zh`，不需要重复注册。重复注册（HMR、重复 apply）容错忽略；
// 缺键时退回英文而不是把 key 甩给用户。
//
// 只覆盖插件自己产生的 UI 文案。Host / 服务器返回的错误文本（中文）原样展示，
// 不做二次翻译，避免英文界面下出现「服务端中文 + 插件英文」混排。
//
// 两处字典必须保持一致：
// - 本文件是运行时字典（ctx.locale.register 用）；
// - `locale/zh.json` / `locale/en.json` 是插件清单展示文案的镜像（带 meta 段），
//   供市场/详情页读取，并让「文案在哪」一眼可见。

/** 插件在 Client locale 服务里的命名空间。 */
export const NS = 'stock-push';

/** 槽位下发的翻译函数（支持 `{name}` 占位符）。 */
export interface Translate {
  (key: string, params?: Record<string, unknown>): string;
}

const ZH: Record<string, string> = {
  title: '股票推送',
  guideDescription: '接收 AI 持仓（选股）与卖出推送，并翻查历史推荐/卖出记录。',
  'entry.label': '股票推送',
  'entry.tooltip': '打开股票推送面板',
  'entry.unreadAria': '{label}（{count} 条未读）',

  'panel.refresh': '刷新',
  'panel.loading': '正在连接股票推送…',
  'panel.error': '读取推送失败',
  'panel.invalid': '推送返回体无法识别',
  'panel.networkError': '连不上宿主推送路由，请确认 DSH 正在运行。',
  'panel.upstreamError': '服务器暂不可用，请稍后重试。',
  'panel.retry': '重试',

  'section.label': '面板分段',
  'section.history': '历史记录',
  'tabs.today': '今日推送',
  'today.tabCount': '今日推送 {count}',
  'today.count': '{count} 条',
  'today.emptyTitle': '今天还没有推送',
  'today.emptyHint': '今天还没有新的选股或卖出记录。',
  'today.viewHistory': '查看历史 {count} 条',
  'today.badge.pick': '新推荐',
  'today.badge.sell': '卖出确认',

  'conn.connecting': '连接中',
  'conn.connected': '已连接',
  'conn.reconnecting': '重连中',
  'conn.offline': '离线',
  'conn.lastEvent': '最近推送',
  'conn.lastHeartbeat': '最近心跳',
  'conn.stale': '连接断开，数据可能过期（最后更新 {time}）',
  'conn.serverTime': '服务器时间',
  'conn.lastError': '最近错误',

  'summary.title': '实盘（不含回填）',
  'summary.totalReturn': '累计收益',
  'summary.averageReturn': '平均收益',
  'summary.winRate': '胜率',
  'summary.pending': '待卖',
  'summary.pendingAction': '查看待卖明细',
  'summary.records': '{count} 条',
  'summary.backfillLine': '回填 {count} 条 · 胜率 {winRate}',

  'notify.title.pick': '股票推送 · 新推荐',
  'notify.title.sell': '股票推送 · 卖出确认',
  'notify.title.batch': '股票推送 · {count} 条新推送',
  'notify.body.pending': '{head} · 选股日 {date}',
  'notify.body.sold': '{head} · 卖出价 {price} · {change}',
  'notify.listSeparator': '、',
  'notify.body.more': ' 等 {rest} 条',

  'status.pending': '待卖',
  'status.sold': '已卖',
  'source.live': '实盘',
  'source.backfill': '回填',

  'metric.sellPrice': '卖出价',
  'metric.sellTime': '卖出时间',
  'metric.returnRate': '收益率',
  'metric.task': '任务',
  'metric.sellDate': '卖出日',
  'metric.screeningDate': '选股日',

  'history.taskAll': '全部任务',
  'history.statusLabel': '状态过滤',
  'history.status.all': '全部',
  'history.status.pending': '待卖',
  'history.status.sold': '已卖',
  'history.filterNote': '服务端不支持状态参数，状态过滤只作用于当前页。',
  'history.emptyTitle': '暂无历史记录',
  'history.emptyHint': '服务器还没有可翻查的推荐/卖出记录。',
  'history.emptyFiltered': '当前页没有符合状态过滤的记录。',
  'history.loading': '正在加载历史…',
  'history.error': '加载历史失败',
  'history.range': '第 {from}-{to} 条 / 共 {total} 条',
  'history.page': '第 {page} / {pages} 页',
  'history.prev': '上一页',
  'history.next': '下一页',
};

const EN: Record<string, string> = {
  title: 'Stock push',
  guideDescription: 'Receive live AI pick and sell pushes, and browse historical pick and sell records.',
  'entry.label': 'Stock push',
  'entry.tooltip': 'Open the stock push panel',
  'entry.unreadAria': '{label} ({count} unread)',

  'panel.refresh': 'Refresh',
  'panel.loading': 'Connecting to stock push…',
  'panel.error': 'Could not read pushes',
  'panel.invalid': 'Unrecognized push response',
  'panel.networkError': 'Cannot reach the host push route. Make sure DSH is running.',
  'panel.upstreamError': 'The server is unavailable. Try again later.',
  'panel.retry': 'Retry',

  'section.label': 'Panel sections',
  'section.history': 'History',
  'tabs.today': "Today's pushes",
  'today.tabCount': "Today's pushes {count}",
  'today.count': '{count} items',
  'today.emptyTitle': 'No pushes today yet',
  'today.emptyHint': 'No new picks or sell records today.',
  'today.viewHistory': 'View {count} records',
  'today.badge.pick': 'New pick',
  'today.badge.sell': 'Sell confirmed',

  'conn.connecting': 'Connecting',
  'conn.connected': 'Connected',
  'conn.reconnecting': 'Reconnecting',
  'conn.offline': 'Offline',
  'conn.lastEvent': 'Last push',
  'conn.lastHeartbeat': 'Last heartbeat',
  'conn.stale': 'Connection lost; data may be stale (last update {time})',
  'conn.serverTime': 'Server time',
  'conn.lastError': 'Last error',

  'summary.title': 'Live (excl. backfill)',
  'summary.totalReturn': 'Total return',
  'summary.averageReturn': 'Average return',
  'summary.winRate': 'Win rate',
  'summary.pending': 'Pending',
  'summary.pendingAction': 'View pending records',
  'summary.records': '{count} records',
  'summary.backfillLine': 'Backfill {count} records · win rate {winRate}',

  'notify.title.pick': 'Stock push · New pick',
  'notify.title.sell': 'Stock push · Sell confirmed',
  'notify.title.batch': 'Stock push · {count} new pushes',
  'notify.body.pending': '{head} · screened {date}',
  'notify.body.sold': '{head} · sold at {price} · {change}',
  'notify.listSeparator': ', ',
  'notify.body.more': ' and {rest} more',

  'status.pending': 'Pending',
  'status.sold': 'Sold',
  'source.live': 'Live',
  'source.backfill': 'Backfill',

  'metric.sellPrice': 'Sell price',
  'metric.sellTime': 'Sold at',
  'metric.returnRate': 'Return',
  'metric.task': 'Task',
  'metric.sellDate': 'Sell date',
  'metric.screeningDate': 'Screening date',

  'history.taskAll': 'All tasks',
  'history.statusLabel': 'Status filter',
  'history.status.all': 'All',
  'history.status.pending': 'Pending',
  'history.status.sold': 'Sold',
  'history.filterNote': 'The server has no status parameter, so the status filter applies to this page only.',
  'history.emptyTitle': 'No history yet',
  'history.emptyHint': 'The server has no pick or sell records to browse.',
  'history.emptyFiltered': 'No records on this page match the status filter.',
  'history.loading': 'Loading history…',
  'history.error': 'Could not load history',
  'history.range': '{from}-{to} of {total}',
  'history.page': 'Page {page} of {pages}',
  'history.prev': 'Previous',
  'history.next': 'Next',
};

/** 运行时字典（测试用来断言中英 key 对齐）。 */
export const TEXTS: Readonly<Record<'zh' | 'en', Readonly<Record<string, string>>>> = { zh: ZH, en: EN };

/**
 * 把字典注册到客户端 locale 服务；返回释放函数（重复注册的标签直接跳过）。
 * @param ctx - Client 上下文（`locale` 已注入）。
 * @returns 一次性释放函数。
 */
export function registerTexts(ctx: any): () => void {
  const disposers: Array<() => void> = [];
  const packs: Array<[string, Record<string, string>]> = [
    ['en', EN],
    ['zh', ZH],
  ];
  for (const [locale, dict] of packs) {
    try {
      const dispose = ctx.locale.register(NS, locale, dict);
      if (typeof dispose === 'function') disposers.push(dispose);
    } catch {
      // 已注册或不支持的标签：忽略，其余 locale 继续
    }
  }
  return () => {
    for (const dispose of disposers) {
      try {
        dispose();
      } catch {
        // 忽略重复释放
      }
    }
  };
}
