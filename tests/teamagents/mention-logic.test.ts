// 消息 @高亮的解析逻辑（M4-2，mention-logic.ts）：与 Host 半 src/mentions.ts 同口径——
// 空白切段、ASCII @ 前缀、名册名严格相等（大小写不敏感）、名册优先于特殊值、`所有人`/`all`/`Lead`。
// 覆盖：目标解析（三类 + 名册优先 + 大小写）、文本切片（位置/空白保留/非名册原样/尾随标点）。
import { describe, expect, it } from 'vitest';

import { createMentionLookup, resolveMentionTarget, scanMentionTokens, type MentionTarget } from '../../plugins/teamagents/src/ui/mention-logic.js';
import type { MemberBarEntry } from '../../plugins/teamagents/src/ui/room-logic.js';

function entry(overrides: Partial<MemberBarEntry> = {}): MemberBarEntry {
  return {
    roleId: 'role-a',
    name: 'Dev',
    description: '改代码',
    color: 'green',
    memberStatus: 'running',
    model: '',
    ...overrides,
  };
}

/** 简化断言用的目标标签（member:名 / lead / all） */
function label(target: MentionTarget | null): string | null {
  if (target === null) return null;
  if (target.kind === 'member') return `member:${target.entry.name}`;
  return target.kind;
}

describe('createMentionLookup：@ 目标解析', () => {
  const roster = [entry({ roleId: 'role-dev', name: 'Dev' }), entry({ roleId: 'role-qa', name: 'QA', color: 'blue' })];
  const lookup = createMentionLookup(roster);

  it('名册成员：大小写不敏感，命中给名册规范名与行数据', () => {
    const target = lookup('dev');
    expect(target?.kind).toBe('member');
    expect(target?.kind === 'member' ? target.entry.roleId : null).toBe('role-dev');
    expect(label(lookup('QA'))).toBe('member:QA');
  });

  it('特殊值：所有人 / all → all；Lead / lead → lead', () => {
    expect(label(lookup('所有人'))).toBe('all');
    expect(label(lookup('all'))).toBe('all');
    expect(label(lookup('All'))).toBe('all');
    expect(label(lookup('Lead'))).toBe('lead');
    expect(label(lookup('lead'))).toBe('lead');
  });

  it('名册优先：名册里有叫 Lead 的成员时 @Lead 解析为该成员（与 Host parseMentions 一致）', () => {
    const withLead = createMentionLookup([entry({ roleId: 'role-lead', name: 'Lead' })]);
    expect(label(withLead('lead'))).toBe('member:Lead');
  });

  it('不存在的名 / 空候选 → null', () => {
    expect(lookup('nobody')).toBeNull();
    expect(lookup('')).toBeNull();
    expect(lookup('  ')).toBeNull();
  });
});

describe('scanMentionTokens：纯文本切片', () => {
  const lookup = createMentionLookup([entry({ name: 'Dev' }), entry({ roleId: 'role-b', name: 'Reviewer', color: 'blue' })]);

  it('名册名/所有人/Lead 三类 token 高亮，保留原文 token 与空白', () => {
    const pieces = scanMentionTokens('@Dev 看下 @所有人 与 @Lead', lookup);
    expect(pieces.map((piece) => (piece.kind === 'mention' ? `[${piece.text}|${label(piece.target)}]` : piece.text)).join('')).toBe(
      '[@Dev|member:Dev] 看下 [@所有人|all] 与 [@Lead|lead]',
    );
  });

  it('非名册 @ 原样进文本片段（不吞字符）', () => {
    const pieces = scanMentionTokens('@nobody 你好', lookup);
    expect(pieces.length).toBe(1);
    expect(pieces[0]).toEqual({ kind: 'text', text: '@nobody 你好' });
  });

  it('token 严格相等：@Dev， 尾随标点 / hi@Dev / 全角 ＠Dev 都不算提及（与 Host 解析一致）', () => {
    for (const text of ['@Dev，继续', 'hi@Dev', '＠Dev', '@Dev.']) {
      const pieces = scanMentionTokens(text, lookup);
      expect(pieces.length, text).toBe(1);
      expect(pieces[0]?.kind, text).toBe('text');
    }
  });

  it('大小写不同的原文 token 保留书写形式（chip 显示原文，目标给规范名）', () => {
    const pieces = scanMentionTokens('@dev', lookup);
    expect(pieces[0]?.kind).toBe('mention');
    if (pieces[0]?.kind === 'mention') {
      expect(pieces[0].text).toBe('@dev');
      expect(label(pieces[0].target)).toBe('member:Dev');
    }
  });

  it('文本端点/换行保留：token 之间的空白随文本片段原样输出', () => {
    const pieces = scanMentionTokens('开头 @Dev\n第二行 @QA 结尾', createMentionLookup([entry({ name: 'Dev' }), entry({ roleId: 'role-qa', name: 'QA' })]));
    const rebuilt = pieces.map((piece) => piece.text).join('');
    expect(rebuilt).toBe('开头 @Dev\n第二行 @QA 结尾');
    expect(pieces.filter((piece) => piece.kind === 'mention').length).toBe(2);
  });

  it('空文本 → 空片段数组（渲染层不产节点）', () => {
    expect(scanMentionTokens('', lookup)).toEqual([]);
  });
});

// ———————————————— M5-2 P2：成员卡片打开后状态随名册刷新 ————————————————

describe('resolveMentionTarget（P2：卡片状态实时而非点击快照）', () => {
  const captured: MentionTarget = { kind: 'member', entry: entry({ roleId: 'role-a', name: 'Dev', memberStatus: 'running' }) };

  it('名册里有同 roleId 的新条目 → 用实时条目（状态/模型等字段跟着轮询刷新）', () => {
    const live = entry({ roleId: 'role-a', name: 'Dev', memberStatus: 'ended', model: 'deepseek/glm-5' });
    const resolved = resolveMentionTarget(captured, [entry({ roleId: 'role-b', name: 'QA' }), live]);
    expect(resolved.kind).toBe('member');
    expect(resolved.kind === 'member' ? resolved.entry : null).toBe(live);
    expect(resolved.kind === 'member' ? resolved.entry.memberStatus : null).toBe('ended');
  });

  it('名册里找不到该成员（被移出/复位/坏行跳过）→ 退回点击时捕获的条目兜底', () => {
    const resolved = resolveMentionTarget(captured, [entry({ roleId: 'role-b', name: 'QA' })]);
    expect(resolved).toBe(captured);
  });

  it('@Lead / @所有人 不是名册成员：原样返回（不受名册影响）', () => {
    const lead: MentionTarget = { kind: 'lead' };
    const all: MentionTarget = { kind: 'all' };
    expect(resolveMentionTarget(lead, [])).toBe(lead);
    expect(resolveMentionTarget(all, [])).toBe(all);
  });
});
