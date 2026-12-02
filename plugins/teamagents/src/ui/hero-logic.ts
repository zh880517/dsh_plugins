// hero 分组选择的纯逻辑（M2-3）：三态相位派生、chip 文案（teamName=null 的手选 fallback
// —— Lead 已裁定的口径）、enable 提交编排（改选 = 先 disable 再 enable，两次调用）、
// 手选角色的有序提交（显示序 = 提交序）。REST 细节在 room-api.ts，组件在 hero-option.tsx。
import type { Role } from '../db.js';
import type { Translate } from './i18n.js';
import type { RoomEnableBody, RoomState } from './room-logic.js';

/** hero 相位：探测中 / 未开启（选组按钮）/ 已开启未锁定（chip + 改选/取消）/ 已锁定（只读 chip） */
export type HeroPhase = 'loading' | 'off' | 'on' | 'locked';

/** hero 视角的房间摘要（状态响应或 enable 响应折算；memberCount 是 chip fallback 的 N） */
export interface HeroSummary {
  enabled: boolean;
  teamName: string | null;
  memberCount: number;
  locked: boolean;
}

/** 状态响应 → hero 摘要（roster 长度即 memberCount） */
export function heroSummaryOf(state: RoomState): HeroSummary {
  return state.enabled
    ? { enabled: true, teamName: state.teamName, memberCount: state.roster.length, locked: state.locked }
    : { enabled: false, teamName: null, memberCount: 0, locked: false };
}

/** enable 成功响应 → hero 摘要（chip 立即显示，不等下一轮状态探测） */
export function heroSummaryOfEnabled(room: { teamName: string | null; memberCount: number }): HeroSummary {
  return { enabled: true, teamName: room.teamName, memberCount: room.memberCount, locked: false };
}

/** 摘要 → 相位（null = 还在探测） */
export function heroPhaseOf(summary: HeroSummary | null): HeroPhase {
  if (summary === null) return 'loading';
  if (!summary.enabled) return 'off';
  return summary.locked ? 'locked' : 'on';
}

/** chip 文案：分组名直出；teamName=null（手选）→「手选 N 名角色」fallback */
export function heroChipText(summary: HeroSummary, t: Translate): string {
  return summary.teamName === null
    ? t('hero.chip.manual', { count: summary.memberCount })
    : t('hero.chip.enabled', { name: summary.teamName });
}

/** 手选提交序：按角色列表显示序（服务端已按 sort 排序）取勾中的 id */
export function orderedRoleIds(roles: readonly Role[], selected: ReadonlySet<string>): string[] {
  return roles.filter((role) => selected.has(role.id)).map((role) => role.id);
}

/**
 * 提交选组：未开启直接 enable；已开启（改选）先 disable 再 enable——两次调用一个动作
 * （Host 的 enable 对已开启房间返回 400 already-enabled，所以改选必须先撤销）。
 * 失败原样抛出（组件层分类成三段式横幅）；成功返回 enable 响应。
 */
export async function submitRoomSelection(
  api: { disable(sessionId: string): Promise<unknown>; enable(sessionId: string, body: RoomEnableBody): Promise<unknown> },
  sessionId: string,
  body: RoomEnableBody,
  reselect: boolean,
): Promise<unknown> {
  if (reselect) await api.disable(sessionId);
  return api.enable(sessionId, body);
}
