// 系统通知：把推送事件变成通知文案（纯函数）+ 浏览器 `Notification` API 的薄封装 + 3s 合并窗口。
//
// 设计口径：
// - 只有「面板不可见 + 权限 granted」才真的弹；权限 default 只在点击左侧导航行（用户手势）时请求一次，
//   denied 静默降级为只亮红点、不再反复请求（需求 3）；
// - 单条事件立即进入窗口，3s 内的多条合并成一条「N 条新推送」，避免推送轰炸；
//   tag 用事件 seq（单条）或批次首末 seq（合并），同一 tag 的系统通知在操作系统层面自动去重；
// - 点击通知回焦页面并打开本插件页签（`onClick` 由 Client 注入，本模块不碰 sidebar 服务）。
//
// 本模块**没有任何运行时 import**（只有 type-only import），判定逻辑全部通过注入的依赖驱动，
// 因此 node 冒烟脚本可以直接 import 本 .ts 验证权限/面板开关/合并/去重，不必起浏览器。
import type { FeedEvent } from './feed.js';

/** 浏览器通知权限；`unsupported` 表示环境没有 Notification API（无红点以外的降级）。 */
export type NotifyPermission = 'granted' | 'denied' | 'default' | 'unsupported';

/** 通知判定依赖的文案函数（slot / locale 下发的 t）。 */
export interface NotifyText {
  (key: string, params?: Record<string, unknown>): string;
}

/** 通知正文要用的格式化函数：由 Client 注入 feed.ts 的实现，保证与面板卡片同一口径。 */
export interface NotifyFormats {
  readonly price: (value: number | null | undefined) => string;
  readonly signedPercent: (value: number | null | undefined) => string;
}

/** 一条系统通知的入参。 */
export interface NotificationPlan {
  readonly title: string;
  readonly body: string;
  readonly tag: string;
}

/** 合并窗口：3s 内的多条事件合成一条通知。 */
export const NOTIFY_WINDOW_MS = 3_000;

/** 合并通知正文里最多列几个名称，其余用「等 N 条」概括。 */
export const NOTIFY_MAX_HEADS = 3;

/**
 * 权限是否为 granted。只有 granted 才允许创建系统通知（default 未授权、denied 已拒绝）。
 * @param permission - 当前通知权限。
 * @returns 可弹系统通知时为 true。
 */
export function canNotify(permission: NotifyPermission): boolean {
  return permission === 'granted';
}

/**
 * 事件对应的通知标题 key：新推荐 / 卖出确认。
 * @param type - 事件类型。
 * @returns i18n key。
 */
export function notificationTitleKey(type: FeedEvent['type']): string {
  return type === 'sell' ? 'notify.title.sell' : 'notify.title.pick';
}

/**
 * 名称 + 代码的展示头部（名称缺失时用代码当名称，与面板 NameRow 同口径）。
 * @param event - 推送事件。
 * @returns 形如 `贵州茅台 (600519)`。
 */
export function notificationHead(event: FeedEvent): string {
  const item = event.item;
  const name = item.name === '' ? item.code : item.name;
  return `${name} (${item.code})`;
}

/**
 * 单条事件正文：pending 用选股日，sold 用卖出价 + 收益率（需求 3 的正文口径）。
 * @param event - 推送事件。
 * @param t - 本地化翻译函数。
 * @param formats - 价格/收益率格式化函数。
 * @returns 形如 `贵州茅台 (600519) · 选股日 2026-11-26`。
 */
export function describeEvent(event: FeedEvent, t: NotifyText, formats: NotifyFormats): string {
  const head = notificationHead(event);
  const item = event.item;
  if (item.status === 'sold') {
    return t('notify.body.sold', {
      head,
      price: formats.price(item.aiSellPrice),
      change: formats.signedPercent(item.returnRatePercent),
    });
  }
  return t('notify.body.pending', {
    head,
    date: item.sourceScreeningDate === '' ? '—' : item.sourceScreeningDate,
  });
}

/**
 * 生成一条通知计划：单条给具体事件；多条合并成「N 条新推送」+ 名称列表。
 * @param events - 同一合并窗口内的事件（按到达顺序，调用方保证非空）。
 * @param t - 本地化翻译函数。
 * @param formats - 价格/收益率格式化函数。
 * @returns 通知计划；空数组返回 null。
 */
export function planNotification(
  events: readonly FeedEvent[],
  t: NotifyText,
  formats: NotifyFormats,
): NotificationPlan | null {
  const first = events[0];
  if (first === undefined) return null;
  if (events.length === 1) {
    return {
      title: t(notificationTitleKey(first.type)),
      body: describeEvent(first, t, formats),
      // tag 用事件 seq：同一条事件即使被重复触发，系统通知也只会有一条
      tag: `stock-push:${first.seq}`,
    };
  }
  const last = events[events.length - 1] ?? first;
  const heads = events.slice(0, NOTIFY_MAX_HEADS).map((event) => notificationHead(event));
  const separator = t('notify.listSeparator');
  const rest = events.length - heads.length;
  const body =
    rest > 0
      ? `${heads.join(separator)}${t('notify.body.more', { rest })}`
      : heads.join(separator);
  return {
    title: t('notify.title.batch', { count: events.length }),
    body,
    tag: `stock-push:batch:${first.seq}-${last.seq}`,
  };
}

/** 注入依赖：时间、文案、面板状态、投递与定时器全部可替换，便于冒烟测试。 */
export interface NotificationCenterDeps {
  readonly permission: () => NotifyPermission;
  readonly isPanelOpen: () => boolean;
  readonly plan: (events: readonly FeedEvent[]) => NotificationPlan | null;
  readonly deliver: (plan: NotificationPlan) => void;
  readonly setTimer: (callback: () => void, ms: number) => number;
  readonly clearTimer: (handle: number) => void;
}

/**
 * 系统通知中心：负责「面板不可见 + granted」的闸门与 3s 合并窗口。
 *
 * 调用顺序约定：watcher 先把新事件交给 unread store（计数），再调 `push`（通知）；
 * 两处都读同一个面板开关，但判定互不依赖，任一处失败不影响另一处。
 */
export class NotificationCenter {
  private readonly deps: NotificationCenterDeps;
  private readonly windowMs: number;
  private pending: FeedEvent[] = [];
  private timer: number | undefined = undefined;
  private disposed = false;

  /**
   * @param deps - 注入依赖。
   * @param windowMs - 合并窗口毫秒数（缺省 3s；测试可缩短）。
   */
  constructor(deps: NotificationCenterDeps, windowMs: number = NOTIFY_WINDOW_MS) {
    this.deps = deps;
    this.windowMs = windowMs;
  }

  /**
   * 接收一批新事件：面板可见或权限不足时直接丢弃（只留红点），否则进入合并窗口。
   * @param events - 新事件（watcher 已按 seq 去重）。
   * @returns 是否进入窗口等待投递（测试与诊断用）。
   */
  push(events: readonly FeedEvent[]): boolean {
    if (this.disposed || events.length === 0) return false;
    // 面板可见：用户已经在看列表，不弹系统通知、也不排队（收起/关闭后也不补弹）
    if (this.deps.isPanelOpen()) return false;
    if (!canNotify(this.deps.permission())) return false;
    for (const event of events) this.pending.push(event);
    if (this.timer === undefined) {
      this.timer = this.deps.setTimer(() => {
        this.timer = undefined;
        this.flush();
      }, this.windowMs);
    }
    return true;
  }

  /**
   * 立即投递窗口内的事件（窗口定时器到期时调用；测试里可直接调用）。
   * 投递前再检查一次面板/权限：3s 窗口里面板可能刚被打开或权限被撤销。
   */
  flush(): void {
    if (this.timer !== undefined) {
      this.deps.clearTimer(this.timer);
      this.timer = undefined;
    }
    if (this.disposed) {
      this.pending = [];
      return;
    }
    if (this.pending.length === 0) return;
    if (this.deps.isPanelOpen() || !canNotify(this.deps.permission())) {
      this.pending = [];
      return;
    }
    const batch = this.pending;
    this.pending = [];
    const plan = this.deps.plan(batch);
    if (plan !== null) this.deps.deliver(plan);
  }

  /** 插件卸载：清定时器、丢弃待投递事件（不在卸载后弹通知）。 */
  dispose(): void {
    this.disposed = true;
    if (this.timer !== undefined) {
      this.deps.clearTimer(this.timer);
      this.timer = undefined;
    }
    this.pending = [];
  }
}

/** 只用到的最小系统通知实例形状（不依赖 DOM 具体类，桌面壳也可替换实现）。 */
interface SystemNotification {
  onclick: (() => void) | null;
  close?: () => void;
}

/** 系统通知构造器（取 `globalThis.Notification`，由浏览器/桌面壳提供）。 */
type SystemNotificationCtor = new (
  title: string,
  options: { readonly body?: string; readonly tag?: string },
) => SystemNotification;

/** F3：权限请求是否在飞（模块级去重，避免首次连点入口并发弹两次授权框）。 */
let permissionRequestInFlight = false;

/**
 * 取宿主环境（浏览器 / 桌面壳）的 `globalThis.Notification`；不支持时 undefined。
 * 权限探测与构造通知都走这一个入口，避免「权限读全局、构造读模块作用域」的不一致（F4）。
 * @returns Notification 构造器或 undefined。
 */
function notificationApi(): unknown {
  const scope = globalThis as { Notification?: unknown };
  return scope.Notification;
}

/**
 * 读当前浏览器通知权限（没有 Notification API 时归为 unsupported）。
 * @returns 归一化后的权限状态。
 */
export function notificationPermission(): NotifyPermission {
  const api = notificationApi();
  if (typeof api !== 'function') return 'unsupported';
  const permission = (api as { readonly permission?: unknown }).permission;
  if (permission === 'granted' || permission === 'denied' || permission === 'default') return permission;
  return 'unsupported';
}

/**
 * 请求通知权限：只在 `default` 时请求一次（granted / denied / 不支持都不再请求）。
 *
 * - 调用点只有左侧导航行图标的 onClick（用户手势）；打开面板本身不再自动请求——刷新后右栏自动恢复挂载时
 *   没有用户手势，浏览器会直接判 denied，且之后无法恢复（F2）；
 * - 模块级在飞去重（F3）：首次连点左侧导航行时只发一次 `requestPermission()`。
 */
export function requestNotificationPermission(): void {
  if (notificationPermission() !== 'default') return;
  if (permissionRequestInFlight) return;
  const api = notificationApi();
  if (typeof api !== 'function') return;
  const request = (api as { readonly requestPermission?: unknown }).requestPermission;
  if (typeof request !== 'function') return;
  permissionRequestInFlight = true;
  try {
    const result = (request as () => unknown).call(api);
    Promise.resolve(result)
      .catch(() => undefined)
      .finally(() => {
        permissionRequestInFlight = false;
      });
  } catch {
    // 非用户手势等同步异常：释放去重锁，保持 default，下次用户点击入口时再试
    permissionRequestInFlight = false;
  }
}

/**
 * 创建一条系统通知；返回是否成功创建（权限被撤销/环境不支持时 false，调用方无需处理）。
 * @param plan - 通知标题、正文与 tag。
 * @param onClick - 用户点击通知时的动作（回焦页面并打开面板）。
 * @returns 已创建通知为 true。
 */
export function showSystemNotification(plan: NotificationPlan, onClick: () => void): boolean {
  const api = notificationApi();
  if (typeof api !== 'function') return false;
  try {
    const Ctor = api as SystemNotificationCtor;
    const notice = new Ctor(plan.title, { body: plan.body, tag: plan.tag });
    notice.onclick = () => {
      try {
        onClick();
      } finally {
        try {
          notice.close?.();
        } catch {
          // 某些壳里 close 不可用：忽略
        }
      }
    };
    return true;
  } catch {
    // 权限被撤销 / 环境限制导致构造函数抛错：静默降级为只亮红点
    return false;
  }
}
