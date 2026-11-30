// 未读红点与「面板是否可见」的共享 store（模块级单例，不持久化，页面刷新即从 0 开始）。
//
// 为什么需要它：左侧导航图标（`sidebar.panellist`，0.3.5 起）与右侧面板正文（`sidebar.right.pane.tab`）
// 是互不相邻的插槽，未读数是它们之间唯一需要共享的数据。这里用模块级 store +
// `useSyncExternalStore` 的轻量写法（与 handoff 的 panelTarget 同款），不引状态库、不挂全局事件。
//
// 红线：**只有 Client 根里的常驻 feed watcher 调 `pushFreshEvents` / `replaceEvents`。**
// 面板自己那套 2s 轮询只负责「列表展示」，绝不写未读，否则同一条事件会被两处各计一次、
// 通知两遍（需求 1 的「不重复通知/计数」就是靠这条约定 + watcher 的 seq 游标去重共同保证的）。
//
// 本模块**没有任何运行时 import**（只有 type-only import，类型在 strip 后消失），
// 因此 node 冒烟脚本可以直接 import 本 .ts 验证未读/去重语义，不必起浏览器。
import type { FeedEvent } from './feed.js';

/** 入口红点最多显示到 9，超过显示 `9+`（真正的未读数仍在快照里）。 */
export const UNREAD_BADGE_MAX = 9;

/** watcher 事件日志上限：与 `feed.ts` 的 `EVENTS_LIMIT`（200，Host 事件环同口径）一致。 */
const JOURNAL_LIMIT = 200;

/** 未读上限：只是防止数十年不点导致数字溢出，红点本身最多显示 9+。 */
const UNREAD_CAP = 9_999;

/** 共享快照：未读数 + 面板是否可见 + watcher 收到的最近事件（面板据此并入列表）。 */
export interface PushPresence {
  readonly unread: number;
  readonly panelOpen: boolean;
  readonly events: readonly FeedEvent[];
}

const EMPTY: PushPresence = Object.freeze({ unread: 0, panelOpen: false, events: Object.freeze([]) });

let snapshot: PushPresence = EMPTY;
const listeners = new Set<() => void>();

/**
 * 当前「可见」的面板实例集合（dock + float 两个实例会同时存在）。
 *
 * 为什么不是 mount/unmount 近似：DSH 收起右侧边栏时 docked 正文**不会卸载**（只是 translateX 收起），
 * 所以面板挂载 ≠ 用户看得见。实例可见性由 `sidebar.right.pane.tab` 的 `useTabInfo().tab.visible`
 * 驱动（宿主已算好 active && (float || (expanded && ...))），隐藏时仍保留实例、仍然可以轮询，
 * 只是不再清零/遮挡未读。
 */
const visiblePanels = new Set<string>();

/** 通知所有订阅者（单个监听器抛错不影响其它监听器）。 */
function emit(): void {
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // 订阅者自己的渲染错误交给 React 边界处理，这里只保证其余订阅者仍被通知
    }
  }
}

/** 换快照并通知订阅者；快照冻结，`useSyncExternalStore` 依赖引用变化判断是否重渲染。 */
function publish(next: PushPresence): void {
  snapshot = Object.freeze(next);
  emit();
}

/**
 * 订阅共享快照（`useSyncExternalStore` 用）。
 * @param listener - 快照变化时调用。
 * @returns 取消订阅函数。
 */
export function subscribePushPresence(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * 读当前共享快照；未变化时返回同一引用（`useSyncExternalStore` 的约定）。
 * @returns 不可变快照。
 */
export function getPushPresence(): PushPresence {
  return snapshot;
}

/**
 * 纯函数：算下一未读数。面板可见时恒为 0（用户正在看，不需要红点），否则累加新增条数。
 * @param current - 当前未读数。
 * @param added - 本次新增（去重后）的事件条数。
 * @param panelOpen - 面板是否打开。
 * @returns 下一未读数（非负整数，带上限）。
 */
export function nextUnread(current: number, added: number, panelOpen: boolean): number {
  if (panelOpen) return 0;
  const safeCurrent = Number.isFinite(current) && current > 0 ? Math.trunc(current) : 0;
  const safeAdded = Number.isFinite(added) && added > 0 ? Math.trunc(added) : 0;
  return Math.min(UNREAD_CAP, safeCurrent + safeAdded);
}

/**
 * 红点上的文字：0 隐藏，1-9 原样，>9 显示 `9+`。
 * @param count - 未读数。
 * @returns 红点文本；0 或非法值返回空串（调用方据此不渲染红点）。
 */
export function unreadBadgeText(count: number): string {
  if (!Number.isFinite(count) || count <= 0) return '';
  const whole = Math.trunc(count);
  return whole > UNREAD_BADGE_MAX ? `${UNREAD_BADGE_MAX}+` : String(whole);
}

/**
 * 设置某个面板实例是否「真的可见」（`sidebar.right.pane.tab` 的 `useTabInfo().tab.visible` 驱动）。
 *
 * 收起右侧边栏时 docked 正文仍然挂载，所以必须由宿主可见性驱动、不能用 mount/unmount 近似：
 * - `visible=true`：记入可见集合；只要有一个实例可见，未读就清零（用户正在看）；
 * - `visible=false`：移出可见集合；全部实例都不可见后才恢复累计未读 / 允许通知；
 * - 同一实例重复调用幂等；dock + float 两个实例互不影响。
 * @param instanceId - 面板实例 id（`React.useId()`，每个实例唯一）。
 * @param visible - 宿主算出的可见性。
 */
export function setPanelVisibility(instanceId: string, visible: boolean): void {
  if (visible) visiblePanels.add(instanceId);
  else visiblePanels.delete(instanceId);
  const panelOpen = visiblePanels.size > 0;
  const unread = visible ? 0 : snapshot.unread;
  if (snapshot.panelOpen === panelOpen && snapshot.unread === unread) return;
  publish({ ...snapshot, panelOpen, unread });
}

/**
 * 是否有任一面板实例可见（后台 watcher 的未读/通知判定都读它）。
 * @returns 任一实例可见时为 true。
 */
export function isPanelOpen(): boolean {
  return visiblePanels.size > 0;
}

/**
 * 把 seq 升序去重后截到上限；不看原数组顺序（Host 给的是升序，但这里防御上游漂移）。
 * @param events - 待整理事件。
 * @param limit - 保留条数上限。
 * @returns 新的、升序且 seq 唯一的事件数组。
 */
function ordered(events: readonly FeedEvent[], limit: number): readonly FeedEvent[] {
  const seen = new Set<number>();
  const list: FeedEvent[] = [];
  for (const event of events) {
    if (seen.has(event.seq)) continue;
    seen.add(event.seq);
    list.push(event);
  }
  list.sort((left, right) => left.seq - right.seq);
  return list.slice(-limit);
}

/**
 * 合并事件日志：只接收 seq 没见过的事件，返回合并结果与真正新增条数。
 * 「真正新增」按 seq 去重，保证同一事件即使被重复喂进来也只计一次未读、只进一次日志。
 * @param previous - 已保留的事件（升序）。
 * @param incoming - 新到事件。
 * @returns 合并后事件数组与新增条数。
 */
function mergeJournal(
  previous: readonly FeedEvent[],
  incoming: readonly FeedEvent[],
): { readonly events: readonly FeedEvent[]; readonly added: number } {
  const seen = new Set<number>(previous.map((event) => event.seq));
  const added: FeedEvent[] = [];
  for (const event of incoming) {
    if (seen.has(event.seq)) continue;
    seen.add(event.seq);
    added.push(event);
  }
  if (added.length === 0) return { events: previous, added: 0 };
  const merged = [...previous, ...added].sort((left, right) => left.seq - right.seq).slice(-JOURNAL_LIMIT);
  return { events: merged, added: added.length };
}

/**
 * 判断两组事件是否内容相同（同长度且同 seq、同引用）：相同则不发布，避免无谓重渲染。
 * @param left - 一组事件。
 * @param right - 另一组事件。
 * @returns 可视为同一份列表时为 true。
 */
function sameEvents(left: readonly FeedEvent[], right: readonly FeedEvent[]): boolean {
  if (left === right) return true;
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}

/**
 * 后台 watcher 收到「必为新事件」的增量：并入事件日志；面板不可见时累加未读。
 * 面板可见时只更新日志（列表仍会刷新），未读保持 0——这是需求 2 的核心判定。
 * @param fresh - watcher 按游标筛出的新事件（seq 升序）。
 */
export function pushFreshEvents(fresh: readonly FeedEvent[]): void {
  if (fresh.length === 0) return;
  const merged = mergeJournal(snapshot.events, fresh);
  if (merged.added === 0) return;
  const unread = nextUnread(snapshot.unread, merged.added, isPanelOpen());
  if (unread === snapshot.unread && merged.events === snapshot.events) return;
  publish({ ...snapshot, events: merged.events, unread });
}

/**
 * watcher 的 reset / 首轮基线：整体替换事件日志（不累加未读、不通知）。
 * 首次加载与 Host 重启时事件环可能是旧的，用全量替换让列表自愈即可。
 * @param events - feed 返回的全量事件（Host 事件环）。
 */
export function replaceEvents(events: readonly FeedEvent[]): void {
  const next = ordered(events, JOURNAL_LIMIT);
  if (sameEvents(snapshot.events, next)) return;
  publish({ ...snapshot, events: next });
}
