// @按钮浮层的状态机（M4-2，纯逻辑）：打开/复选/关闭/确认 → 插入结果与下一状态。
// 容器 MentionDock 只负责 useState 接线与渲染；状态迁移在这里直测
// （与 room-logic / hero-logic 同法：视图组件不承担可测逻辑）。
//
// 口径：
// - 打开浮层 = 清空选中与上次失败提示（每次从干净状态开始选）；
// - 复选保序（= 插入顺序），重复点击 token 取消；
// - 确认：选中为空 → 不插、不动状态（按钮本身禁用，纯逻辑兜底）；插入成功 → 关闭并清空；
//   插入失败（发送中/冻结/无通道）→ **保持打开 + 保留选中**，置失败提示让用户重试。
import type { MentionInsertOutcome } from './mention-insert.js';
import { insertMentionTokens, MENTION_ALL_TOKEN } from './mention-insert.js';
import type { Translate } from './i18n.js';

/** 浮层状态（容器 useState 持有） */
export interface MentionDockState {
  open: boolean;
  /** 已选 token（顺序即插入顺序；名册规范名 / 所有人 / Lead 混排） */
  selected: readonly string[];
  /** 上次确认插入失败（输入框发送中/冻结/无通道） */
  insertFailed: boolean;
}

export const CLOSED_MENTION_DOCK: MentionDockState = { open: false, selected: [], insertFailed: false };

/** 打开浮层：清空选中与失败提示（每次从干净状态开始） */
export function openMentionDock(state: MentionDockState): MentionDockState {
  if (state.open && state.selected.length === 0 && !state.insertFailed) return state;
  return { open: true, selected: [], insertFailed: false };
}

/**
 * 打开浮层 + 刷新名册（M5-2 P2「@浮层里的状态徽标会长期冻结」）：
 * 状态轮询只在群聊页签打开时发生（room-store 的 setViewOpen），而 @按钮在 composer 常驻——
 * 在「对话」页签打开 @浮层时名册状态可能是开场快照。打开瞬间强制一轮状态探测
 * （tracker.refresh()：forceState 立即拉一轮），浮层里的徽标随快照刷新。
 * 刷新与状态迁移解耦成纯函数，容器只做接线（与 mention-dock 其它状态迁移同法直测）。
 */
export function openMentionDockWithRefresh(
  state: MentionDockState,
  tracker: { refresh(): void },
): MentionDockState {
  tracker.refresh();
  return openMentionDock(state);
}

/** 关闭浮层（保留选中集：再次打开会重置，这里只关） */
export function closeMentionDock(state: MentionDockState): MentionDockState {
  return state.open ? { ...state, open: false } : state;
}

/** 复选：未选加入末尾（保序），已选移除；不动其它状态 */
export function toggleMentionToken(state: MentionDockState, token: string): MentionDockState {
  const selected = state.selected.includes(token)
    ? state.selected.filter((item) => item !== token)
    : [...state.selected, token];
  return { ...state, selected };
}

/** 确认结果：下一状态 + 插入结果（outcome 供调用方需要时提示/记录） */
export interface MentionDockConfirmResult {
  state: MentionDockState;
  outcome: MentionInsertOutcome;
}

/**
 * 预览行展开（M5 P1-1）：`@所有人` 的真实语义是「全体成员且**不含 Lead**」，快捷项文案已改
 * 「全体成员（不含 Lead）」，预览里把 token 展开成 `@所有人（N 名成员，不含 Lead）`，
 * 让插入前就能看到组提及到底覆盖谁；其余 token 原样 `@名`。
 * 插入文本不变（仍是 `@所有人 `，路由词表口径不变）。
 * @param selected 已选 token（顺序即插入顺序）
 * @param memberCount 当前名册成员数（不含 Lead）
 * @param t locale
 */
export function mentionPreviewTokens(selected: readonly string[], memberCount: number, t: Translate): string[] {
  return selected
    .filter((name) => name !== '')
    .map((name) => (name === MENTION_ALL_TOKEN ? `@${t('mention.picker.allExpanded', { count: memberCount })}` : `@${name}`));
}

/** 预览行文本（空格连接；空选中为 ''） */
export function mentionPreviewText(selected: readonly string[], memberCount: number, t: Translate): string {
  return mentionPreviewTokens(selected, memberCount, t).join(' ');
}

/**
 * 点「插入」：把选中项以 mentionSequence 交给 insertMentionTokens（captureInsertion+insertText）。
 * 成功（inserted/replaced）→ 关闭浮层并清空；失败 → 保持打开 + 保留选中 + 置失败提示，便于重试。
 * 空选中直接返回失败但不动状态（按钮禁用，防御分支）。
 * @param state 当前浮层状态
 * @param actions 槽位下发的 inputActions（形状异常按不可用处理）
 * @param draft 当前草稿（仅退化追加分支使用）
 */
export function confirmMentionDock(state: MentionDockState, actions: unknown, draft: string): MentionDockConfirmResult {
  if (state.selected.length === 0) return { state, outcome: 'failed' };
  const outcome = insertMentionTokens(actions, draft, state.selected);
  if (outcome === 'failed') return { state: { ...state, insertFailed: true }, outcome };
  return { state: { ...CLOSED_MENTION_DOCK }, outcome };
}
