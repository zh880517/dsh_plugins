// Client 半 @ 高亮的纯逻辑（M4-2，设计 §11.3「消息流 @处理」）：把消息正文里的 @token
// 解析成「名册成员 / Lead / 所有人」目标，供 chat-view 渲染成 `ta-md-mention` 高亮 chip。
//
// 口径与 Host 半的 src/mentions.ts **逐字对齐**（同一段文本在路由侧与展示侧必须同解）：
// - token = 空白切段后以 ASCII `@` 开头的整段（`text.matchAll(/\S+/g)` 与 `split(/\s+/)` 同边界）；
// - token 与名册名严格相等（大小写不敏感），`@名，`（尾随标点）不算提及；
// - 名册优先于特殊值（名册里真有叫 Lead/all 的成员时按成员解析）；
// - `所有人` | `all` → 组提及；`lead` → Lead 本人。
// 不碰 DOM / React，测试直测。
import type { MemberBarEntry } from './room-logic.js';

/** @ 高亮的目标：名册成员（带卡片数据）/ Lead / 所有人（组，不可点开单人卡片） */
export type MentionTarget =
  | { kind: 'member'; entry: MemberBarEntry }
  | { kind: 'lead' }
  | { kind: 'all' };

/** token 候选名 → 目标；不匹配返回 null（调用方保持原样文本） */
export type MentionLookup = (candidate: string) => MentionTarget | null;

/**
 * 成员卡片打开后的实时目标（M5-2 P2「成员卡片打开后状态不再更新」）：`MentionTarget` 是点击
 * 瞬间捕获的快照，卡片开着时轮询刷新了名册也不会变。这里按 roleId 从**当前名册**取实时条目；
 * 名册里已没有该成员（被移出/房间复位/解析失败跳过）时退回点击时的捕获值兜底。
 */
export function resolveMentionTarget(target: MentionTarget, roster: readonly MemberBarEntry[]): MentionTarget {
  if (target.kind !== 'member') return target;
  const live = roster.find((entry) => entry.roleId === target.entry.roleId);
  return live === undefined ? target : { kind: 'member', entry: live };
}

/**
 * 用名册建 @ 解析器（与 Host parseMentions 同优先级：名册 > `所有人`/`all` > `Lead`）。
 * 名册名重复（数据畸形）取首个；空名跳过。
 */
export function createMentionLookup(roster: readonly MemberBarEntry[]): MentionLookup {
  const byName = new Map<string, MemberBarEntry>();
  for (const entry of roster) {
    if (entry.name === '') continue;
    const key = entry.name.toLowerCase();
    if (!byName.has(key)) byName.set(key, entry);
  }
  return (candidate: string): MentionTarget | null => {
    if (typeof candidate !== 'string' || candidate === '') return null;
    const key = candidate.toLowerCase();
    const member = byName.get(key);
    if (member !== undefined) return { kind: 'member', entry: member };
    if (key === 'all' || candidate === '所有人') return { kind: 'all' };
    if (key === 'lead') return { kind: 'lead' };
    return null;
  };
}

/** 一段纯文本 → text/mention 片段（mention.text 保留原文 token，不做规范化） */
export type MentionPiece<T> =
  | { kind: 'text'; text: string }
  | { kind: 'mention'; text: string; target: T };

/**
 * 把一段**纯文本**切成 text/mention 片段：空白分隔的每个 token 独立判定（与 Host 切段同边界，
 * 因此 `@Dev，`、`hi@Dev`、全角 `＠Dev` 都保持原样）。非名册的 @ 原样进 text 片段。
 * 只处理调用方给的纯文本——代码块/行内代码由 chat-view 的 markdown 层保证不进这里（设计 §11.3）。
 * @param text 纯文本（可以含空白与换行）
 * @param resolve token 候选名 → 目标（通常 createMentionLookup 的产物）
 */
export function scanMentionTokens<T>(text: string, resolve: (candidate: string) => T | null): Array<MentionPiece<T>> {
  if (text === '') return [];
  const pieces: Array<MentionPiece<T>> = [];
  let cursor = 0;
  for (const match of text.matchAll(/\S+/g)) {
    const token = match[0];
    const index = match.index ?? 0;
    const target = token.startsWith('@') && token.length > 1 ? resolve(token.slice(1)) : null;
    if (target === null) continue;
    if (index > cursor) pieces.push({ kind: 'text', text: text.slice(cursor, index) });
    pieces.push({ kind: 'mention', text: token, target });
    cursor = index + token.length;
  }
  if (cursor === 0) return [{ kind: 'text', text }];
  if (cursor < text.length) pieces.push({ kind: 'text', text: text.slice(cursor) });
  return pieces;
}
