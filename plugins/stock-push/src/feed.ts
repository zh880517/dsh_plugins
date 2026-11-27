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

// ---- 展示格式化 ------------------------------------------------------------
// 日期一律直接展示接口给的字符串（不解析成 Date，避免时区二次转换）；
// 数值保留 2 位小数；缺失值统一显示占位符。

/**
 * 数字保留固定小数位。
 * @param value - 数字或 null。
 * @param digits - 小数位，缺省 2。
 * @returns 格式化文本，缺失时 '—'。
 */
export function formatNumber(value: number | null | undefined, digits = 2): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  return value.toFixed(digits);
}

/**
 * 收益率（带正负号）。
 * @param value - 收益率百分数，或 null。
 * @returns 形如 `+1.23%` / `-0.45%`，缺失时 '—'。
 */
export function formatSignedPercent(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  const fixed = value.toFixed(2);
  return value > 0 ? `+${fixed}%` : `${fixed}%`;
}

/**
 * 百分比（不带正负号，胜率用）。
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
 * 紧凑时间串：接口本来给的就是字符串，这里只把 `T` 换成空格并截到秒，
 * 不做时区转换；原串放在 title 里仍可见。
 * @param text - ISO 时间字符串或 null。
 * @returns 形如 `2026-11-27 14:32:49`，缺失时 '—'。
 */
export function shortStamp(text: string | null | undefined): string {
  if (typeof text !== 'string' || text === '') return '—';
  const compact = text.replace('T', ' ');
  return compact.length > 19 ? compact.slice(0, 19) : compact;
}

/** 收益率色调：涨绿（成功色）/ 跌红（错误色）/ 平灰。 */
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
