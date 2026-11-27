// 内存 store：items 表 + 事件环 + 游标 + 连接态 + 任务/摘要。
//
// 设计取舍：
// - 只存内存，不落盘：推送是「当下这一刻」的信息，DSH 重启后由历史播种 + SSE 快照重新补齐；
//   落盘会引入清理与版本迁移问题，收益不抵成本（spec 2.2 明确要求内存 store）。
// - 事件环上限 200 条：页面每 2s 增量拉取，200 条足够覆盖几分钟的空档；超出后旧事件被裁掉，
//   此时 `since` 早于环首的客户端会收到 `reset: true` + 全量 items，天然自愈。
// - 游标 `cursor` 单调自增、与事件环解耦：快照替换 items 时游标不回退，客户端不会重复消费。
import {
  emptySummary,
  itemKey,
  normalizeItem,
  normalizeSummary,
  normalizeTasks,
  type AiSelectionHistoryPayload,
  type AiSelectionItem,
  type AiSelectionSummary,
  type AiSelectionTask,
} from './contract.js';
import { finiteNumber, isRecord } from './runtime.js';

/** SSE 连接状态；`offline` 表示连续失败已超出阈值（仍在按 30s 重试）。 */
export type ConnectionStatus = 'connecting' | 'connected' | 'reconnecting' | 'offline';

/** 连接体检信息（/feed 与 stock_push_status 共用）。 */
export interface ConnectionInfo {
  state: ConnectionStatus;
  /** 最近一条 SSE 消息（含 ping）的时间 */
  lastEventAt: string | null;
  /** 最近一次失败原因；连接成功后清空 */
  lastError: string | null;
  lastErrorAt: string | null;
  /** 当前连续失败次数（连接成功后归零） */
  reconnectAttempt: number;
  /** 上游服务地址（含环境变量覆盖后的结果） */
  baseUrl: string;
}

/** 推送事件类型：新推荐 / 卖出确认。 */
export type PushEventType = 'pick' | 'sell';

/** 一条推送事件。seq 由 store 单调分配，页面用它做增量游标。 */
export interface PushEvent {
  readonly seq: number;
  readonly type: PushEventType;
  readonly at: string;
  readonly item: AiSelectionItem;
}

/** 待卖/已卖计数。 */
export interface ItemCounts {
  readonly total: number;
  readonly pending: number;
  readonly sold: number;
}

/** 事件环上限（spec 2.2：环形 ≤200）。 */
export const EVENTS_LIMIT = 200;

/** Host 半的全部内存状态。 */
export interface PushStore {
  readonly connection: ConnectionInfo;
  /** key=`taskId:sourceScreeningDate:code` → 最新一条记录 */
  items: Map<string, AiSelectionItem>;
  /** 按 seq 升序的推送事件环 */
  events: PushEvent[];
  /** 已分配的最大 seq（0 表示还没有推送事件） */
  cursor: number;
  tasks: AiSelectionTask[];
  summary: AiSelectionSummary;
  backfillSummary: AiSelectionSummary;
  /** 上游报告的记录总数（可能大于本地 items 数量，服务端每页上限 100） */
  totalCount: number;
  /** 是否已经拿到过快照或播种结果（false 时页面应显示加载态） */
  seeded: boolean;
  seededAt: string | null;
  /** 最近一次 snapshot 的时间 */
  snapshotAt: string | null;
}

/**
 * 建初始 store。
 * @param baseUrl - 上游服务地址（写进 connection 供诊断）。
 * @returns 空 store。
 */
export function createStore(baseUrl: string): PushStore {
  return {
    connection: {
      state: 'connecting',
      lastEventAt: null,
      lastError: null,
      lastErrorAt: null,
      reconnectAttempt: 0,
      baseUrl,
    },
    items: new Map<string, AiSelectionItem>(),
    events: [],
    cursor: 0,
    tasks: [],
    summary: emptySummary(),
    backfillSummary: emptySummary(),
    totalCount: 0,
    seeded: false,
    seededAt: null,
    snapshotAt: null,
  };
}

/**
 * upsert 一条记录（pick/sell 与播种共用）。
 * @param store - 内存 store。
 * @param item - 归一化后的记录。
 */
export function upsertItem(store: PushStore, item: AiSelectionItem): void {
  store.items.set(itemKey(item), item);
  // 任务清单跟随记录补齐：SSE 先于快照到达时，下拉过滤也能看到任务
  if (!store.tasks.some((task) => task.taskId === item.taskId)) {
    store.tasks = [...store.tasks, { taskId: item.taskId, taskName: item.taskName }];
  }
}

/**
 * 追加一条推送事件并分配 seq；超出上限时从环首裁剪。
 * @param store - 内存 store。
 * @param type - pick / sell。
 * @param at - 事件时间（服务端给 ISO 带时区；缺失时用本地当前时间）。
 * @param item - 涉及记录。
 * @returns 刚追加的事件。
 */
export function appendEvent(store: PushStore, type: PushEventType, at: string, item: AiSelectionItem): PushEvent {
  store.cursor += 1;
  const event: PushEvent = { seq: store.cursor, type, at, item };
  store.events.push(event);
  if (store.events.length > EVENTS_LIMIT) {
    store.events.splice(0, store.events.length - EVENTS_LIMIT);
  }
  return event;
}

/**
 * 应用 SSE `snapshot`：整体替换 items / tasks / summary / backfillSummary。
 * 事件环与游标保留（快照是结构真相，事件是增量历史，两者互不覆盖）。
 * @param store - 内存 store。
 * @param message - snapshot 消息体（未知字段忽略）。
 * @param at - 快照时间。
 */
export function applySnapshot(store: PushStore, message: Record<string, unknown>, at: string): void {
  const next = new Map<string, AiSelectionItem>();
  if (Array.isArray(message.items)) {
    for (const raw of message.items) {
      const item = normalizeItem(raw);
      if (item !== undefined) next.set(itemKey(item), item);
    }
  }
  store.items = next;
  store.tasks = normalizeTasks(message.tasks);
  store.summary = normalizeSummary(message.summary);
  store.backfillSummary = normalizeSummary(message.backfillSummary);
  store.totalCount = finiteNumber(message.totalCount) ?? next.size;
  store.snapshotAt = at;
  // 快照也是「拿到过一份完整基线」：seeded / seededAt 一起更新，页面据此判断数据新鲜度
  store.seeded = true;
  store.seededAt = at;
}

/**
 * 应用历史播种结果（SSE 快照之前的基线数据）。
 * 已有快照时直接返回：快照是更新的真相，播种只补「长连接还没建立」的空窗。
 * @param store - 内存 store。
 * @param payload - 归一化过的历史接口返回体。
 * @param at - 播种时间。
 */
export function applySeed(store: PushStore, payload: AiSelectionHistoryPayload, at: string): void {
  if (store.snapshotAt !== null) return;
  const next = new Map(store.items);
  for (const item of payload.items) next.set(itemKey(item), item);
  store.items = next;
  if (payload.tasks.length > 0) store.tasks = normalizeTasks(payload.tasks);
  store.summary = payload.summary;
  store.backfillSummary = payload.backfillSummary;
  store.totalCount = payload.totalCount;
  store.seeded = true;
  store.seededAt = at;
}

/** 基线合并结果：补出了几条 pick / sell 事件。 */
export interface HistoryMergeResult {
  readonly picks: number;
  readonly sells: number;
}

/**
 * 把一次历史拉取合并进已有基线（重连补播种用），并把「断线期间发生的变化」补成推送事件。
 *
 * 规则（与 spec 2.2 的 snapshot 差分口径一致）：
 * - 本地没有这个 key + `sold` → `sell`；本地没有 + `pending` → `pick`；
 * - 本地是 `pending`、服务端已 `sold` → `sell`；
 * - 同状态（字段可能更新了价格/时间）→ 只覆盖记录，不产生事件；
 * - **sold 粘性：本地已确认 `sold`、补播种来的旧记录仍是 `pending` → 整条跳过**（不回退、不覆盖、不产生事件）——
 *   补播种请求可能在飞的时候卖出刚被确认，用旧历史把已卖记录冲回待卖会误导页面与 Agent；
 * - 服务端回退成 `pending` 之外的情形（同状态）按上面的覆盖处理。
 *
 * 两条刻意约束：
 * - **不删除**本地多出来的 key：历史接口是分页抽样（一页 100 条），删除语义只属于 SSE `snapshot`；
 * - 事件走 `recordEvent`（同 key 同类型去重），避免「补播种先发现新 pick + 服务端随后又推同一条 pick」双记。
 * @param store - 内存 store。
 * @param payload - 归一化过的历史接口返回体。
 * @param at - 合并时间（记录自己带业务时间时不用它，见 eventTimeOf）。
 * @returns 补出的 pick / sell 条数。
 */
export function mergeHistory(store: PushStore, payload: AiSelectionHistoryPayload, at: string): HistoryMergeResult {
  let picks = 0;
  let sells = 0;
  for (const item of payload.items) {
    const previous = store.items.get(itemKey(item));
    // sold 粘性守卫：已确认卖出就不接受更旧的 pending（在飞补播种常见）
    if (previous !== undefined && previous.status === 'sold' && item.status === 'pending') continue;
    upsertItem(store, item);
    if (previous === undefined) {
      if (item.status === 'sold') {
        if (recordEvent(store, 'sell', eventTimeOf(item, at), item)) sells += 1;
      } else if (recordEvent(store, 'pick', eventTimeOf(item, at), item)) {
        picks += 1;
      }
      continue;
    }
    if (
      previous.status === 'pending' &&
      item.status === 'sold' &&
      recordEvent(store, 'sell', eventTimeOf(item, at), item)
    ) {
      sells += 1;
    }
  }
  if (payload.tasks.length > 0) store.tasks = mergeTaskList(store.tasks, payload.tasks);
  store.summary = payload.summary;
  store.backfillSummary = payload.backfillSummary;
  store.totalCount = payload.totalCount;
  // 「补播种」也是历史同步：seeded / seededAt 一起更新，页面据此判断数据新鲜度
  store.seeded = true;
  store.seededAt = at;
  return { picks, sells };
}

/**
 * 补播种事件的时间：优先用记录自己的业务时间（卖出用 `sellTriggeredAt`，其余用 `recordedAt`），
 * 都没有才用补播种时刻——历史接口不带事件时间，这样补出来的事件时间线更接近真实。
 * @param item - 归一化后的记录。
 * @param fallback - 补播种时刻。
 * @returns 事件时间（ISO 带时区）。
 */
function eventTimeOf(item: AiSelectionItem, fallback: string): string {
  const triggered = item.status === 'sold' ? item.sellTriggeredAt : null;
  return triggered ?? item.recordedAt ?? fallback;
}

/**
 * 任务列表合并：按 taskId 更新名称，保留本地已有顺序（删除语义只属于 snapshot）。
 * @param current - 本地任务列表。
 * @param incoming - 服务端任务列表。
 * @returns 合并后的任务列表。
 */
function mergeTaskList(current: AiSelectionTask[], incoming: AiSelectionTask[]): AiSelectionTask[] {
  const next = current.slice();
  for (const task of incoming) {
    const index = next.findIndex((entry) => entry.taskId === task.taskId);
    if (index >= 0) next[index] = task;
    else next.push(task);
  }
  return next;
}

/**
 * 记录一条推送事件（带去重）：同一 key + 同一类型只记一次。
 *
 * 为什么需要去重：事件有两个来源——SSE 推流与重连补播种。一条推荐只会 pick 一次、只会 sell 一次，
 * 所以「同 key 同类型」重复出现必然是重放（补播种与推流对同一条记录各报一次）。
 * @param store - 内存 store。
 * @param type - pick / sell。
 * @param at - 事件时间。
 * @param item - 涉及记录。
 * @returns 实际追加了事件时为 true（被去重时为 false）。
 */
export function recordEvent(store: PushStore, type: PushEventType, at: string, item: AiSelectionItem): boolean {
  const key = itemKey(item);
  const duplicated = store.events.some((event) => event.type === type && itemKey(event.item) === key);
  if (duplicated) return false;
  appendEvent(store, type, at, item);
  return true;
}

/**
 * 待卖/已卖计数。
 * @param store - 内存 store。
 * @returns 计数快照。
 */
export function computeCounts(store: PushStore): ItemCounts {
  let pending = 0;
  let sold = 0;
  for (const item of store.items.values()) {
    if (item.status === 'sold') sold += 1;
    else pending += 1;
  }
  return { total: pending + sold, pending, sold };
}

/**
 * 把 items Map 摊平成数组（稳定按 sourceScreeningDate + code 排序，页面列表不抖）。
 * @param store - 内存 store。
 * @returns 记录数组。
 */
export function snapshotItems(store: PushStore): AiSelectionItem[] {
  return [...store.items.values()].sort((left, right) => {
    const byDate = right.sourceScreeningDate.localeCompare(left.sourceScreeningDate);
    if (byDate !== 0) return byDate;
    return right.code.localeCompare(left.code);
  });
}

/**
 * 事件环里最早一条的 seq（空环返回 undefined），供 /feed 判断游标是否已被裁掉。
 * @param store - 内存 store。
 * @returns 环首 seq 或 undefined。
 */
export function oldestEventSeq(store: PushStore): number | undefined {
  const first = store.events[0];
  return first === undefined ? undefined : first.seq;
}

/**
 * 诊断用：把 store 的连接态摊平（避免调用方直接改内部对象）。
 * @param store - 内存 store。
 * @returns 连接态副本。
 */
export function connectionSnapshot(store: PushStore): ConnectionInfo {
  return { ...store.connection };
}
