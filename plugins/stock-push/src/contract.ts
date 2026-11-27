// 与服务端 node-server 的 AI 选股/持仓契约对齐的数据类型与归一化。
//
// 契约来源（spec 2.1 / 2.2 节）：
// - GET /api/ai-selection/history → { tasks, summary, backfillSummary, totalCount, offset, limit, items }
// - GET /realtime/ai-selection    → snapshot / pick / sell 事件，字段与 AiSelectionHistoryItemDto 对齐
//
// 归一化的目的：上游是独立服务，字段可能缺失或类型漂移；这里只放行自己认识的形状，
// 坏字段降级成 null/缺省而不是把 NaN 或 undefined 塞进 JSON 返回给页面与 Agent。
import { finiteNumber, isRecord, nonEmptyText, numberOrNull, textOrNull } from './runtime.js';

/** 待卖 / 已卖。 */
export type AiSelectionStatus = 'pending' | 'sold';

/** 来源：实盘选股（live）或历史回填（backfill）。 */
export type AiSelectionSourceKind = 'live' | 'backfill';

/** 一条推荐/卖出记录，字段与 node-server 的 AiSelectionHistoryItemDto 完全对齐。 */
export interface AiSelectionItem {
  readonly taskId: string;
  readonly taskName: string;
  readonly status: AiSelectionStatus;
  readonly code: string;
  readonly name: string;
  readonly sourceScreeningDate: string;
  readonly sourceKind: AiSelectionSourceKind;
  readonly entryClosePrice: number | null;
  readonly sellTradingDate: string | null;
  readonly sellTriggeredAt: string | null;
  readonly aiSellPrice: number | null;
  readonly returnRatePercent: number | null;
  readonly recordedAt: string | null;
}

/** 选股任务（下拉过滤用）。 */
export interface AiSelectionTask {
  readonly taskId: string;
  readonly taskName: string;
}

/** 收益摘要（实盘与回填各一份，结构一致）。 */
export interface AiSelectionSummary {
  readonly totalCount: number;
  readonly pendingCount: number;
  readonly profitableCount: number;
  readonly losingCount: number;
  readonly flatCount: number;
  readonly tradingDayCount: number;
  readonly totalReturnPercent: number;
  readonly averageReturnPercent: number;
  readonly winRatePercent: number;
  readonly bestReturnPercent: number;
  readonly worstReturnPercent: number;
}

/** GET /api/ai-selection/history 的完整返回体。 */
export interface AiSelectionHistoryPayload {
  readonly tasks: AiSelectionTask[];
  readonly summary: AiSelectionSummary;
  readonly backfillSummary: AiSelectionSummary;
  readonly totalCount: number;
  readonly offset: number;
  readonly limit: number;
  readonly items: AiSelectionItem[];
}

/**
 * items 的稳定主键：`taskId:sourceScreeningDate:code`（与 spec 和服务端指纹口径一致）。
 * @param item - 一条记录。
 * @returns Map key。
 */
export function itemKey(item: AiSelectionItem): string {
  return `${item.taskId}:${item.sourceScreeningDate}:${item.code}`;
}

/** 空摘要（播种 / 快照之前也有稳定形状，页面与工具不用判空）。 */
export function emptySummary(): AiSelectionSummary {
  return {
    totalCount: 0,
    pendingCount: 0,
    profitableCount: 0,
    losingCount: 0,
    flatCount: 0,
    tradingDayCount: 0,
    totalReturnPercent: 0,
    averageReturnPercent: 0,
    winRatePercent: 0,
    bestReturnPercent: 0,
    worstReturnPercent: 0,
  };
}

/**
 * 摘要归一化：缺字段按 0（上游本来就用 0 表示「无成交」）。
 * @param raw - 上游 summary / backfillSummary。
 * @returns 结构完整的摘要。
 */
export function normalizeSummary(raw: unknown): AiSelectionSummary {
  const record = isRecord(raw) ? raw : {};
  const num = (key: keyof AiSelectionSummary): number => finiteNumber(record[key]) ?? 0;
  return {
    totalCount: num('totalCount'),
    pendingCount: num('pendingCount'),
    profitableCount: num('profitableCount'),
    losingCount: num('losingCount'),
    flatCount: num('flatCount'),
    tradingDayCount: num('tradingDayCount'),
    totalReturnPercent: num('totalReturnPercent'),
    averageReturnPercent: num('averageReturnPercent'),
    winRatePercent: num('winRatePercent'),
    bestReturnPercent: num('bestReturnPercent'),
    worstReturnPercent: num('worstReturnPercent'),
  };
}

/**
 * 任务列表归一化：丢掉没有 taskId 的行，名称缺省用 taskId 兜底。
 * @param raw - 上游 tasks 数组。
 * @returns 干净的 task 列表。
 */
export function normalizeTasks(raw: unknown): AiSelectionTask[] {
  if (!Array.isArray(raw)) return [];
  const tasks: AiSelectionTask[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    if (!isRecord(entry)) continue;
    const taskId = nonEmptyText(entry.taskId);
    if (taskId === undefined || seen.has(taskId)) continue;
    seen.add(taskId);
    tasks.push({ taskId, taskName: nonEmptyText(entry.taskName) ?? taskId });
  }
  return tasks;
}

/**
 * 单条记录归一化：taskId 与 code 是识别一条记录的最小充分条件，缺任一就丢弃。
 * 其余字段按契约降级（状态只认 pending/sold，未知状态按 pending；来源只认 backfill）。
 * @param raw - 上游 item。
 * @returns 归一化后的记录，或 undefined（不可识别）。
 */
export function normalizeItem(raw: unknown): AiSelectionItem | undefined {
  if (!isRecord(raw)) return undefined;
  const taskId = nonEmptyText(raw.taskId);
  const code = nonEmptyText(raw.code);
  if (taskId === undefined || code === undefined) return undefined;
  return {
    taskId,
    taskName: nonEmptyText(raw.taskName) ?? '',
    status: nonEmptyText(raw.status) === 'sold' ? 'sold' : 'pending',
    code,
    name: nonEmptyText(raw.name) ?? '',
    sourceScreeningDate: nonEmptyText(raw.sourceScreeningDate) ?? '',
    sourceKind: nonEmptyText(raw.sourceKind) === 'backfill' ? 'backfill' : 'live',
    entryClosePrice: numberOrNull(raw.entryClosePrice),
    sellTradingDate: textOrNull(raw.sellTradingDate),
    sellTriggeredAt: textOrNull(raw.sellTriggeredAt),
    aiSellPrice: numberOrNull(raw.aiSellPrice),
    returnRatePercent: numberOrNull(raw.returnRatePercent),
    recordedAt: textOrNull(raw.recordedAt),
  };
}

/**
 * 历史接口返回体归一化（播种与 /history 代转共用）。
 * @param raw - 上游 JSON。
 * @returns 结构完整的返回体。
 */
export function normalizeHistoryPayload(raw: unknown): AiSelectionHistoryPayload {
  const record = isRecord(raw) ? raw : {};
  const items: AiSelectionItem[] = [];
  if (Array.isArray(record.items)) {
    for (const entry of record.items) {
      const item = normalizeItem(entry);
      if (item !== undefined) items.push(item);
    }
  }
  return {
    tasks: normalizeTasks(record.tasks),
    summary: normalizeSummary(record.summary),
    backfillSummary: normalizeSummary(record.backfillSummary),
    totalCount: finiteNumber(record.totalCount) ?? items.length,
    offset: finiteNumber(record.offset) ?? 0,
    limit: finiteNumber(record.limit) ?? items.length,
    items,
  };
}
