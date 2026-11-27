// 后台常驻 feed watcher：插件激活即开始、随插件卸载停止（需求 1）。
//
// 与右侧面板里那套轮询并存，但职责分开：
// - 面板轮询只服务「列表展示」（连接态、摘要、历史都不受影响，继续由面板自己拉）；
// - 本 watcher 是未读红点与系统通知的唯一数据源：维护自己的 `since` 游标，按 seq 去重，
//   把「真正新到的事件」交给 unread store / NotificationCenter。
// 两处都打同一个 `/stock-push/feed`，但只有这里会累计未读、弹通知，所以不会重复计数/通知。
//
// 通知防轰炸的两条规则：
// 1. 首轮响应（基线，含 Host 重启后的 reset）只做列表替换，绝不通知——否则插件刚激活就会把
//    事件环里已有的历史一次性弹成一屏通知；
// 2. 增量里的 seq 必须大于游标才算新事件（reset 时游标按 Host 最新值重设）。
//
// 本模块**没有任何运行时 import**（只有 type-only import；fetch/normalize/定时器全部注入），
// 因此 node 冒烟脚本可以直接 import 本 .ts 驱动完整游标/去重语义。
import type { FeedEvent } from './feed.js';

/** 轮询间隔（spec 2.3：每 2s 一次，与面板一致）。 */
export const FEED_WATCH_INTERVAL_MS = 2_000;

/** watcher 需要从 `/stock-push/feed` 返回体里拿到的最小切片。 */
export interface FeedBatch {
  readonly cursor: number;
  readonly reset: boolean;
  readonly events: readonly FeedEvent[];
}

/** feed 返回体归一化函数（Client 注入 `feed.ts` 的 `normalizeFeed`）。 */
export type FeedNormalizer = (raw: unknown) => FeedBatch | undefined;

/** watcher 的游标状态：`initialized=false` 表示还没拿到过第一份有效响应。 */
export interface WatchState {
  readonly cursor: number;
  readonly initialized: boolean;
}

/** 一轮拉取的结果。 */
export interface WatchStep {
  /** 游标推进后的状态。 */
  readonly state: WatchState;
  /** 本次真正新到的事件（seq 升序，已去重）；基线 / reset 时为空。 */
  readonly fresh: readonly FeedEvent[];
  /** 需要整体替换列表时给出全量事件（基线 / reset），否则 null 表示不动列表。 */
  readonly replace: readonly FeedEvent[] | null;
}

/**
 * seq 升序去重（同一批里重复上报的 seq 只留一条）。
 * @param events - 原始事件。
 * @returns 升序且 seq 唯一的事件数组。
 */
function dedupeBySeq(events: readonly FeedEvent[]): FeedEvent[] {
  const seen = new Set<number>();
  const list: FeedEvent[] = [];
  for (const event of events) {
    if (seen.has(event.seq)) continue;
    seen.add(event.seq);
    list.push(event);
  }
  list.sort((left, right) => left.seq - right.seq);
  return list;
}

/**
 * 纯函数：把一份 feed 响应并入游标状态。
 *
 * 规则：
 * - 首轮响应（`initialized=false`）或 `reset=true` → 视为基线：`replace` 给全量、`fresh` 为空；
 * - 增量响应 → `fresh` 只保留 `seq > 旧游标` 的事件（同 seq 重复上报天然被过滤），`replace` 为 null；
 * - 游标取 `max(旧游标, 响应 cursor, 事件最大 seq)`；reset（Host 重启）时以响应 cursor 为准，
 *   允许游标回退，否则会永远拉不到新进程的事件。
 *
 * @param previous - 上一轮状态。
 * @param batch - 本轮归一化后的响应。
 * @returns 下一轮状态与本轮动作。
 */
export function applyFeedBatch(previous: WatchState, batch: FeedBatch): WatchStep {
  const events = dedupeBySeq(batch.events);
  const maxSeq = events.length === 0 ? 0 : (events[events.length - 1]?.seq ?? 0);
  const reset = batch.reset || !previous.initialized;
  if (reset) {
    const cursor = Math.max(batch.cursor, maxSeq);
    return { state: { cursor, initialized: true }, fresh: [], replace: events };
  }
  const cursor = Math.max(previous.cursor, batch.cursor, maxSeq);
  const fresh = events.filter((event) => event.seq > previous.cursor);
  return { state: { cursor, initialized: true }, fresh, replace: null };
}

/** watcher 注入依赖：请求、归一化、回调与定时器全部可替换，便于冒烟测试。 */
export interface FeedWatcherDeps {
  readonly fetchFeed: (since: number, signal: AbortSignal) => Promise<unknown>;
  readonly normalize: FeedNormalizer;
  readonly onStep: (step: WatchStep) => void;
  readonly onError?: (error: unknown) => void;
  readonly setTimer: (callback: () => void, ms: number) => number;
  readonly clearTimer: (handle: number) => void;
}

/**
 * 常驻 feed watcher：串行轮询（上一轮结束才排下一轮，慢请求不会叠成并发风暴），
 * 停止时清定时器并 abort 在飞请求。
 */
export class FeedWatcher {
  private readonly deps: FeedWatcherDeps;
  private readonly intervalMs: number;
  private state: WatchState = { cursor: 0, initialized: false };
  private stopped = false;
  private inFlight = false;
  private timer: number | undefined = undefined;
  private abort: AbortController | null = null;

  /**
   * @param deps - 注入依赖。
   * @param intervalMs - 轮询间隔（缺省 2s；测试可缩短）。
   */
  constructor(deps: FeedWatcherDeps, intervalMs: number = FEED_WATCH_INTERVAL_MS) {
    this.deps = deps;
    this.intervalMs = intervalMs;
  }

  /** 启动：立即拉一轮，之后串行排下一轮。 */
  start(): void {
    if (this.stopped || this.inFlight || this.timer !== undefined) return;
    void this.pollOnce();
  }

  /**
   * 拉一轮 feed 并把结果交给 `onStep`。公开给冒烟测试直接 await；
   * 插件运行路径只经 `start()` 的定时循环调用。
   * @returns 本轮结束（含失败）时 resolve。
   */
  async pollOnce(): Promise<void> {
    if (this.stopped || this.inFlight) return;
    this.inFlight = true;
    const controller = new AbortController();
    this.abort = controller;
    try {
      const raw = await this.deps.fetchFeed(this.state.cursor, controller.signal);
      if (this.stopped) return;
      const batch = this.deps.normalize(raw);
      if (batch === undefined) return;
      const step = applyFeedBatch(this.state, batch);
      this.state = step.state;
      this.deps.onStep(step);
    } catch (error) {
      // 卸载 abort 不算错误；其余错误静默交给下一轮重试（面板自身的轮询负责展示错误）
      if (!controller.signal.aborted && !this.stopped) this.deps.onError?.(error);
    } finally {
      this.inFlight = false;
      if (this.abort === controller) this.abort = null;
      if (!this.stopped) this.schedule();
    }
  }

  /** 排下一轮（已有定时器或已停止时不重复排）。 */
  private schedule(): void {
    if (this.stopped || this.timer !== undefined) return;
    this.timer = this.deps.setTimer(() => {
      this.timer = undefined;
      void this.pollOnce();
    }, this.intervalMs);
  }

  /** 停止：清定时器 + abort 在飞请求；停止后即使 in-flight 响应回来也不再回调。 */
  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    if (this.timer !== undefined) {
      this.deps.clearTimer(this.timer);
      this.timer = undefined;
    }
    this.abort?.abort();
    this.abort = null;
  }
}
