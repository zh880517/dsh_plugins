// 客户端半的数据契约：`/stock-push/feed` 与 `/stock-push/history` 的返回体归一化 + 展示格式化。
//
// 归一化复用 Host 半的 contract.ts（AiSelectionItem / AiSelectionSummary / 历史返回体），
// 这样页面与路由不会各写一套字段口径；这里只补 Host 路由独有的外层字段
// （connection / cursor / reset / events / counts / seeded）。
//
// 页面永远拿归一化后的结构：上游字段漂移或宿主返回 502 时，要么降级成空，要么抛出可读错误，
// 不会把 undefined/NaN 直接塞进 JSX。
import {
  normalizeHistoryPayload,
  normalizeItem,
  normalizeSummary,
  normalizeTasks,
  type AiSelectionHistoryPayload,
  type AiSelectionItem,
  type AiSelectionSummary,
  type AiSelectionTask,
} from './contract.js';
import { finiteNumber, isRecord, nonEmptyText, textOrNull } from './runtime.js';

/** 宿主 SSE 连接态（与 Host 半 store.ts 的 ConnectionStatus 一致）。 */
export type FeedConnectionState = 'connecting' | 'connected' | 'reconnecting' | 'offline';

/** `/stock-push/feed` 里的连接体检信息。 */
export interface FeedConnection {
  readonly state: FeedConnectionState;
  readonly lastEventAt: string | null;
  readonly lastError: string | null;
  readonly lastErrorAt: string | null;
  readonly reconnectAttempt: number;
  readonly baseUrl: string;
}

/** 待卖 / 已卖计数。 */
export interface FeedCounts {
  readonly total: number;
  readonly pending: number;
  readonly sold: number;
}

/** 推送事件类型：新推荐 / 卖出确认。 */
export type FeedEventType = 'pick' | 'sell';

/** 一条推送事件（页面按 seq 去重与排序）。 */
export interface FeedEvent {
  readonly seq: number;
  readonly type: FeedEventType;
  readonly at: string;
  readonly item: AiSelectionItem;
}

/** `/stock-push/feed` 的归一化返回体。 */
export interface FeedBody {
  readonly connection: FeedConnection;
  readonly cursor: number;
  readonly reset: boolean;
  readonly events: FeedEvent[];
  readonly items: AiSelectionItem[];
  readonly tasks: AiSelectionTask[];
  readonly summary: AiSelectionSummary;
  readonly backfillSummary: AiSelectionSummary;
  readonly counts: FeedCounts;
  readonly totalCount: number;
  readonly seeded: boolean;
  readonly seededAt: string | null;
  readonly snapshotAt: string | null;
  readonly serverTime: string;
}

/** 历史列表状态过滤（与 Host 工具同语义：只过滤当前页）。 */
export type HistoryFilterStatus = 'all' | 'pending' | 'sold';

/** 页面保留的事件条数上限（与 Host 事件环一致）。 */
export const EVENTS_LIMIT = 200;

/** 历史列表每页条数（spec 2.3：30 条/页）。 */
export const HISTORY_PAGE_SIZE = 30;

/**
 * 归一化 `/stock-push/feed` 返回体。
 * @param raw - fetch 解析后的 JSON。
 * @returns 结构完整的 feed；完全不是 feed 形状时 undefined（调用方按错误处理）。
 */
export function normalizeFeed(raw: unknown): FeedBody | undefined {
  if (!isRecord(raw)) return undefined;
  if (raw.ok === false) return undefined;
  // 至少要有快照字段或连接态，避免把任意 JSON 当 feed 渲染成空面板
  if (!Array.isArray(raw.items) && !isRecord(raw.connection)) return undefined;

  const events: FeedEvent[] = [];
  if (Array.isArray(raw.events)) {
    for (const entry of raw.events) {
      const event = normalizeFeedEvent(entry);
      if (event !== undefined) events.push(event);
    }
  }
  const items: AiSelectionItem[] = [];
  if (Array.isArray(raw.items)) {
    for (const entry of raw.items) {
      const item = normalizeItem(entry);
      if (item !== undefined) items.push(item);
    }
  }
  const counts = isRecord(raw.counts) ? raw.counts : {};
  return {
    connection: normalizeConnection(raw.connection),
    cursor: finiteNumber(raw.cursor) ?? 0,
    reset: raw.reset === true,
    events,
    items,
    tasks: normalizeTasks(raw.tasks),
    summary: normalizeSummary(raw.summary),
    backfillSummary: normalizeSummary(raw.backfillSummary),
    counts: {
      total: finiteNumber(counts.total) ?? items.length,
      pending: finiteNumber(counts.pending) ?? 0,
      sold: finiteNumber(counts.sold) ?? 0,
    },
    totalCount: finiteNumber(raw.totalCount) ?? items.length,
    seeded: raw.seeded === true,
    seededAt: textOrNull(raw.seededAt),
    snapshotAt: textOrNull(raw.snapshotAt),
    serverTime: textOrNull(raw.serverTime) ?? '',
  };
}

/**
 * 归一化单条推送事件：seq 与 item 缺任一就丢弃（无法去重/展示）。
 * @param raw - 事件对象。
 * @returns 归一化后的事件或 undefined。
 */
export function normalizeFeedEvent(raw: unknown): FeedEvent | undefined {
  if (!isRecord(raw)) return undefined;
  const type = nonEmptyText(raw.type);
  if (type !== 'pick' && type !== 'sell') return undefined;
  const seq = finiteNumber(raw.seq);
  if (seq === undefined) return undefined;
  const item = normalizeItem(raw.item);
  if (item === undefined) return undefined;
  return { seq, type, at: textOrNull(raw.at) ?? '', item };
}

/**
 * 归一化连接体检：未知状态按 connecting 展示（不把界面卡在空白）。
 * @param raw - feed.connection。
 * @returns 结构完整的连接信息。
 */
function normalizeConnection(raw: unknown): FeedConnection {
  const record = isRecord(raw) ? raw : {};
  const state = nonEmptyText(record.state);
  return {
    state:
      state === 'connected' || state === 'reconnecting' || state === 'offline' || state === 'connecting'
        ? state
        : 'connecting',
    lastEventAt: textOrNull(record.lastEventAt),
    lastError: textOrNull(record.lastError),
    lastErrorAt: textOrNull(record.lastErrorAt),
    reconnectAttempt: finiteNumber(record.reconnectAttempt) ?? 0,
    baseUrl: nonEmptyText(record.baseUrl) ?? '',
  };
}

/**
 * 解析 `/stock-push/history` 返回体。
 * 成功时是服务器原样的历史 payload；失败时 Host 返回 502 + `{ ok:false, error }`，这里转成异常，
 * 避免把失败响应当成「空历史」静默展示。非 JSON、空响应体、缺 `items` 的响应同样抛错，
 * 让面板进入错误态并提供重试，而不是显示「暂无历史记录」。
 * @param raw - fetch 解析后的 JSON。
 * @returns 归一化后的历史返回体。
 * @throws 当 Host 报告上游不可用、或响应体不是历史 payload 时。
 */
export function parseHistoryResponse(raw: unknown): AiSelectionHistoryPayload {
  if (raw === undefined || !isRecord(raw)) throw new Error('历史接口返回了无法解析的响应');
  if (raw.ok === false) {
    const error = isRecord(raw.error) ? raw.error : {};
    throw new Error(nonEmptyText(error.message) ?? '历史接口不可用');
  }
  if (!Array.isArray(raw.items)) throw new Error('历史接口返回体缺少 items');
  return normalizeHistoryPayload(raw);
}

/**
 * 合并推送事件：reset 时整体替换，否则按 seq 去重追加并保留最近 EVENTS_LIMIT 条。
 * @param previous - 页面已保留的事件（seq 升序）。
 * @param incoming - 本次 feed 返回的增量（或全量）事件。
 * @param reset - 本次是否为 reset 全量。
 * @returns 新的事件数组（seq 升序）。
 */
export function mergeEvents(
  previous: readonly FeedEvent[],
  incoming: readonly FeedEvent[],
  reset: boolean,
): FeedEvent[] {
  if (reset) return incoming.slice(-EVENTS_LIMIT);
  const seen = new Set<number>(previous.map((event) => event.seq));
  const merged = [...previous];
  for (const event of incoming) {
    if (seen.has(event.seq)) continue;
    seen.add(event.seq);
    merged.push(event);
  }
  merged.sort((left, right) => left.seq - right.seq);
  return merged.slice(-EVENTS_LIMIT);
}

/**
 * 合并任务下拉的数据源（feed.tasks 与 history.tasks 各可能先到）。
 * @param left - 一组任务。
 * @param right - 另一组任务。
 * @returns 按 taskId 去重后的任务列表。
 */
export function mergeTasks(left: readonly AiSelectionTask[], right: readonly AiSelectionTask[]): AiSelectionTask[] {
  const seen = new Set<string>();
  const merged: AiSelectionTask[] = [];
  for (const task of [...left, ...right]) {
    if (seen.has(task.taskId)) continue;
    seen.add(task.taskId);
    merged.push(task);
  }
  return merged;
}

// ---- 今日推送（0.3.4） ------------------------------------------------------
// 「今日推送」不再看 SSE 事件环，而是从 feed.items 里按上海时区的“今天”筛：
// - 选股：pending 且 sourceScreeningDate === 今天；
// - 卖出：sold 且 sellTradingDate === 今天。
// 事件环（feed.events / watcher 的 journal）只用来补卡片上的事件时间（同 taskId+日期+code+type 命中时
// 用事件 at，否则退 sellTriggeredAt / recordedAt），以及未读/通知；不再决定“有没有推送”。

/** 上海时区“今天”的日期格式化器：en-CA 的日期部分正好是 `YYYY-MM-DD`。 */
const SHANGHAI_TODAY = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/**
 * 计算上海时区的今天（`YYYY-MM-DD`），不依赖本地时区裸 `Date`。
 * @param now - 当前时刻（测试可注入）；缺省取系统当前时间。
 * @returns 形如 `2026-11-30`。
 */
export function shanghaiToday(now: Date = new Date()): string {
  return SHANGHAI_TODAY.format(now);
}

/** 今日推送卡片类型：新推荐（pending）/ 卖出确认（sold）。 */
export type TodayPushType = 'pick' | 'sell';

/** 一条「今日推送」卡片：由 feed.items 里今天的记录 + 事件环里的时间合成。 */
export interface TodayPushCard {
  /** 去重键：`type|taskId|sourceScreeningDate|code`。 */
  readonly key: string;
  readonly type: TodayPushType;
  readonly item: AiSelectionItem;
  /** 卡片时间：优先事件 `at`，否则 `sellTriggeredAt` / `recordedAt`。 */
  readonly timeAt: string | null;
  /** 排序用 epoch 毫秒；时间缺失/无法解析时为 0（排最后）。 */
  readonly sortAt: number;
}

/**
 * 判断一条记录属于今天的哪类推送。
 * @param item - 一条推荐/卖出记录。
 * @param today - 上海时区的 `YYYY-MM-DD`。
 * @returns `pick` / `sell` / null（不属于今天）。
 */
export function todayPushTypeOf(item: AiSelectionItem, today: string): TodayPushType | null {
  if (item.status === 'pending') return item.sourceScreeningDate === today ? 'pick' : null;
  if (item.status === 'sold') return item.sellTradingDate === today ? 'sell' : null;
  return null;
}

/**
 * 事件匹配键：同 taskId + sourceScreeningDate + code + type 才算同一条。
 * @param type - pick / sell。
 * @param item - 记录。
 * @returns 字符串键。
 */
function todayEventKey(type: TodayPushType, item: AiSelectionItem): string {
  return `${type}|${item.taskId}|${item.sourceScreeningDate}|${item.code}`;
}

/**
 * 生成「今日推送」卡片列表：过滤今天、补充事件时间、按时间倒序（同时间按代码稳定排序）。
 * @param items - `/stock-push/feed` 的 items（当前快照）。
 * @param events - 事件环（feed.events 与 watcher journal 合并后的列表）。
 * @param today - 上海时区 `YYYY-MM-DD`（测试可注入）。
 * @returns 今日卡片数组。
 */
export function todayPushCards(
  items: readonly AiSelectionItem[],
  events: readonly FeedEvent[],
  today: string,
): TodayPushCard[] {
  // 事件环里同键可能有多条（重置/重放），升序覆盖后保留最新一条 at。
  const eventAt = new Map<string, string>();
  for (const event of events) {
    if (event.at === '') continue;
    eventAt.set(todayEventKey(event.type, event.item), event.at);
  }
  const cards: TodayPushCard[] = [];
  for (const item of items) {
    const type = todayPushTypeOf(item, today);
    if (type === null) continue;
    const key = todayEventKey(type, item);
    const fallback = type === 'sell' ? (item.sellTriggeredAt ?? item.recordedAt) : item.recordedAt;
    const timeAt = eventAt.get(key) ?? fallback ?? null;
    const epoch = timeAt === null ? Number.NaN : Date.parse(timeAt);
    cards.push({ key, type, item, timeAt, sortAt: Number.isFinite(epoch) ? epoch : 0 });
  }
  cards.sort(
    (left, right) =>
      right.sortAt - left.sortAt ||
      left.item.code.localeCompare(right.item.code) ||
      left.key.localeCompare(right.key),
  );
  return cards;
}

// ---- 展示格式化 ------------------------------------------------------------
// 时间一律按上海时区显示：上游 / Host 混用 `Z`（UTC）与 `+08:00` 的 ISO 串，
// 直接切片会在同一面板里出现 UTC 07:34 与 +08:00 14:32 两个时钟；这里统一
// `new Date(...)` + `Intl.DateTimeFormat('Asia/Shanghai')` 格式化，无效/缺失显示 '—'。
// 价格最多 3 位小数并去掉尾随 0（ETF 1.941 不能被截成 1.94）；收益率保留 2 位。

/** 上海时区格式化器；`hourCycle: h23` 避免 zh-CN 把午夜格式化成 24 点。 */
const SHANGHAI_FORMATTER = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

/**
 * 取格式化结果里的一段。
 * @param parts - `formatToParts` 结果。
 * @param type - 段类型。
 * @returns 段文本，缺失时空串。
 */
function partOf(parts: Intl.DateTimeFormatPart[], type: Intl.DateTimeFormatPartTypes): string {
  return parts.find((part) => part.type === type)?.value ?? '';
}

/**
 * ISO 时间 → 上海时区 `YYYY-MM-DD HH:mm:ss`。
 * 接受 `Z`（UTC）与 `+08:00`（上海）两种串，都换算到同一时区显示。
 * @param value - ISO 时间字符串或 null。
 * @returns 形如 `2026-11-27 15:34:20`；缺失或无法解析时 '—'。
 */
export function formatShanghaiTime(value: string | null | undefined): string {
  if (typeof value !== 'string' || value.trim() === '') return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  const parts = SHANGHAI_FORMATTER.formatToParts(date);
  return `${partOf(parts, 'year')}-${partOf(parts, 'month')}-${partOf(parts, 'day')} ${partOf(parts, 'hour')}:${partOf(parts, 'minute')}:${partOf(parts, 'second')}`;
}

/**
 * ISO 时间 → 上海时区 `HH:mm`（离线/过期提示里的“最后更新”用）。
 * @param value - ISO 时间字符串或 null。
 * @returns 形如 `15:34`；缺失或无法解析时 '—'。
 */
export function formatShanghaiClock(value: string | null | undefined): string {
  const text = formatShanghaiTime(value);
  return text === '—' ? '—' : text.slice(11, 16);
}

/**
 * 价格：最多 3 位小数，去掉尾随 0（低价 ETF 的 1.941 不会被截成 1.94）。
 * @param value - 价格或 null。
 * @returns 格式化文本，缺失时 '—'。
 */
export function formatPrice(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  const fixed = value.toFixed(3);
  return fixed.replace(/0+$/, '').replace(/\.$/, '');
}

/**
 * 收益率（带正负号，保留 2 位）。
 * @param value - 收益率百分数，或 null。
 * @returns 形如 `+1.23%` / `-0.45%`，缺失时 '—'。
 */
export function formatSignedPercent(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  const fixed = value.toFixed(2);
  return value > 0 ? `+${fixed}%` : `${fixed}%`;
}

/**
 * 百分比（不带正负号，胜率用，保留 2 位）。
 * @param value - 百分数，或 null。
 * @returns 形如 `55.00%`，缺失时 '—'。
 */
export function formatPercent(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  return `${value.toFixed(2)}%`;
}

/**
 * 统计条数（整数）。
 * @param value - 计数，或 null。
 * @returns 整数字符串，缺失时 '—'。
 */
export function formatCount(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  return String(Math.trunc(value));
}

/**
 * 收益率色调：up = 涨（A 股习惯渲染为红）、down = 跌（渲染为绿）、flat = 平。
 * 具体颜色映射在 styles.tsx：`--dsw-alias-state-error-primary`（红）/`state-success-primary`（绿）互换。
 */
export type ReturnTone = 'up' | 'down' | 'flat';

/**
 * 数值色调。
 * @param value - 收益率百分数，或 null。
 * @returns up / down / flat。
 */
export function returnTone(value: number | null | undefined): ReturnTone {
  if (typeof value !== 'number' || !Number.isFinite(value) || value === 0) return 'flat';
  return value > 0 ? 'up' : 'down';
}
