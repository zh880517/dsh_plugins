// 群聊消息流的滚动跟随规则（M5 P1-4）：2s 轮询每轮都可能来新消息，只有「用户本来就在
// 底部附近」时才自动跟随滚到底；用户上翻读历史时不抢滚动，改显示「有新消息 ↓」按钮。
//
// 纯逻辑（不碰 DOM/React）：组件把 DOM 的 scrollTop/scrollHeight/clientHeight 作为 ScrollMetrics
// 传进来，测试直测判定矩阵。阈值 8px 是「几乎贴底」的口径——留一点余量吸收亚像素与
// scrollbar-gutter 的取整误差（.ta-chat-list 有 scrollbar-gutter:stable）。

/** 「在底部附近」的容差（px）：distToBottom ≤ 8 视为跟随中 */
export const FOLLOW_THRESHOLD_PX = 8;

/** 滚动跟随状态（容器 useState 持有） */
export interface ChatScrollState {
  /** 视口是否在底部附近（true = 新消息自动跟随） */
  nearBottom: boolean;
  /** 不在底部期间来过新消息（显示「有新消息 ↓」） */
  hasNew: boolean;
}

/** 初始态：打开页签即贴底跟随 */
export const INITIAL_CHAT_SCROLL: ChatScrollState = { nearBottom: true, hasNew: false };

/** 回到底部后的状态：恢复跟随、清「有新消息」 */
export const FOLLOWING_CHAT_SCROLL: ChatScrollState = { nearBottom: true, hasNew: false };

/** 滚动容器的最小度量面（DOM 同名属性；测试给数字） */
export interface ScrollMetrics {
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
}

/** 距底部的像素距离（异常度量按 0/∞ 收敛，绝不让 NaN 参与判定） */
export function distanceToBottom(metrics: ScrollMetrics): number {
  const distance = metrics.scrollHeight - metrics.scrollTop - metrics.clientHeight;
  if (!Number.isFinite(distance)) return Number.POSITIVE_INFINITY;
  return distance < 0 ? 0 : distance;
}

/** 是否在底部附近（默认 8px 容差） */
export function isNearBottom(metrics: ScrollMetrics, threshold = FOLLOW_THRESHOLD_PX): boolean {
  return distanceToBottom(metrics) <= threshold;
}

/**
 * 用户滚动（或程序滚动）后重算状态：在底部附近 → 恢复跟随并清「有新消息」；
 * 离开底部 → 保持原有 hasNew（只有新消息到达才会点亮）。
 * 结果与输入一致时返回原引用（避免滚动事件无谓重渲染）。
 */
export function applyScroll(state: ChatScrollState, metrics: ScrollMetrics, threshold = FOLLOW_THRESHOLD_PX): ChatScrollState {
  const nearBottom = isNearBottom(metrics, threshold);
  const hasNew = nearBottom ? false : state.hasNew;
  if (nearBottom === state.nearBottom && hasNew === state.hasNew) return state;
  return { nearBottom, hasNew };
}

/** 新消息到达：跟随中保持不变（调用方负责滚到底）；不在底部则标记「有新消息」 */
export function applyNewMessages(state: ChatScrollState): ChatScrollState {
  if (state.nearBottom || state.hasNew) return state;
  return { nearBottom: false, hasNew: true };
}
