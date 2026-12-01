// @ 解析器（M2-2，设计 §9.2；M4 pre-step 路由复用同一份纯逻辑）：文本按空白切段，
// 取 `@` 开头 token；token 匹配（不区分大小写）入参名册名 / `所有人`|`all` / `Lead`。
// 名册是入参（不查库）——投影（room_members 快照名）与 M4 路由（当前房间名册）
// 各传各的。零 node: 依赖，浏览器半将来同样可用。
//
// 口径决策（报告已记录，M4 路由直接沿用）：
// - 前缀只认 ASCII `@`（规范原文「取 @ 开头 token」）；全角 `＠` 不触发（测试矩阵钉死）。
// - token 与名册名严格相等（大小写不敏感）——`@名,`（结尾特殊字符）不算提及。
// - 名册名优先于特殊值：名册里有叫 `Lead` 的成员时 `@Lead` 解析为该成员，不是 `lead`。
// - 输出归一：名册命中给名册里的规范名（去重保序）；`所有人`/`all` → `all`；`Lead` → `lead`。

/** 特殊 @ 目标的归一值（严格 IM 语义：all=全体成员不含 Lead；lead=Lead 本人） */
export type SpecialMention = 'all' | 'lead';

/** 解析结果：成员名（名册规范名，去重保序）与特殊值 `all`/`lead` 按首次出现顺序混排 */
export type Mention = string | SpecialMention;

/**
 * 解析一段消息文本里的 @ 提及。
 * @param text 消息正文（空白切段：空格/Tab/换行/全角空格等 `\s` 全算分隔）
 * @param rosterNames 名册成员名（房间成员快照名或 M4 路由传的当前名册；大小写不敏感匹配）
 * @returns 去重保序的提及列表（名册规范名 + 归一后的 `all`/`lead`）；无提及时为 []
 */
export function parseMentions(text: string, rosterNames: readonly string[]): Mention[] {
  if (typeof text !== 'string' || text === '') return [];
  // 名册小写 → 规范名（名册名在角色库里 NOCASE 唯一；这里仍按首个出现兜底防重名）
  const roster = new Map<string, string>();
  for (const name of rosterNames) {
    if (typeof name !== 'string' || name === '') continue;
    const key = name.toLowerCase();
    if (!roster.has(key)) roster.set(key, name);
  }

  const seen = new Set<string>();
  const mentions: Mention[] = [];
  for (const token of text.split(/\s+/)) {
    if (!token.startsWith('@')) continue; // 只认 token 开头的 ASCII @；mid-token @（hi@Dev）不算
    const candidate = token.slice(1);
    if (candidate === '') continue; // 裸 `@` 不是提及
    const key = candidate.toLowerCase();

    let resolved: Mention | undefined;
    const rosterName = roster.get(key);
    if (rosterName !== undefined) {
      resolved = rosterName; // 名册优先：名册里叫 all/lead 的成员按成员解析
    } else if (key === 'all' || candidate === '所有人') {
      resolved = 'all';
    } else if (key === 'lead') {
      resolved = 'lead';
    }
    if (resolved === undefined) continue; // @ 不存在的名：不是提及

    if (!seen.has(resolved)) {
      seen.add(resolved);
      mentions.push(resolved);
    }
  }
  return mentions;
}
