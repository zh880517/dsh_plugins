// 成员章程守门（M3-1，设计 §7.1 模板逐段）：renderMemberCharter 的身份声明/职责
// 原文/工作方式/名册（@ 交接用，渲染全房间成员）/交接规则/任务/补充上下文占位。
// 纯文本渲染直测；Lead 章程（renderLeadCharter）的既有断言在 lead-scope.test.ts。
import { describe, expect, it } from 'vitest';
import { renderMemberCharter } from '../../plugins/teamagents/src/charter.js';
import type { LeadRoom, RoomMemberSnapshot } from '../../plugins/teamagents/src/rooms.js';

function member(overrides: Partial<RoomMemberSnapshot> & { roleId?: string } = {}): RoomMemberSnapshot & { roleId: string } {
  return {
    roleId: overrides.roleId ?? 'role-1',
    name: overrides.name ?? 'Dev',
    description: overrides.description ?? '写代码',
    prompt: overrides.prompt ?? '你是开发，负责实现与自测。',
    provider: overrides.provider ?? '',
    model: overrides.model ?? '',
    reasoningEffort: overrides.reasoningEffort ?? '',
    color: overrides.color ?? 'green',
  };
}

function room(members: Array<RoomMemberSnapshot & { roleId: string }>, teamName: string | null = '评审组'): LeadRoom {
  return { sessionId: 'room-1', teamName, members };
}

describe('renderMemberCharter（§7.1 模板逐段）', () => {
  it('身份声明：房间名 + 角色名 + 身份描述', () => {
    const text = renderMemberCharter(room([member()]), member(), '干活');
    expect(text).toContain('[TeamAgents 成员章程 · Host 注入]');
    expect(text).toContain('你是群「评审组」的成员 Dev：写代码。');
  });

  it('手选阵容（teamName null）用「手选角色阵容」标题', () => {
    const text = renderMemberCharter(room([member()], null), member(), '干活');
    expect(text).toContain('你是群「手选角色阵容」的成员 Dev');
  });

  it('职责原文：角色 prompt 原文整段进入', () => {
    const text = renderMemberCharter(room([member()]), member({ prompt: '第一行职责。\n第二行职责。' }), '干活');
    expect(text).toContain('你的职责章程：第一行职责。\n第二行职责。');
  });

  it('职责缺省（空 prompt）→ 占位提示不空段', () => {
    const text = renderMemberCharter(room([member()]), member({ prompt: '' }), '干活');
    expect(text).toContain('你的职责章程：（角色未配置职责提示词）');
  });

  it('工作方式：独立上下文 + 进群展示 + 具体问题不猜测', () => {
    const text = renderMemberCharter(room([member()]), member(), '干活');
    expect(text).toContain('工作方式：独立上下文完成任务；你的最终回复会以你的名义进群展示给用户；');
    expect(text).toContain('需要澄清时给出具体问题而不是猜测。');
  });

  it('名册（@ 交接用）：渲染全房间成员（不只本人）', () => {
    const members = [member({ roleId: 'role-1', name: 'Dev', description: '写代码' }), member({ roleId: 'role-2', name: 'Architect', description: '把关' })];
    const text = renderMemberCharter(room(members), members[0]!, '干活');
    expect(text).toContain('群成员名册（@ 交接用）：');
    expect(text).toContain('- Dev：写代码');
    expect(text).toContain('- Architect：把关');
  });

  it('交接规则：完成即结束 + 确知才 @（含 @Lead）+ 不为交接而交接', () => {
    const text = renderMemberCharter(room([member()]), member(), '干活');
    expect(text).toContain('交接规则：任务完成即正常结束（Lead 会收到完成通知并决定下一步）；');
    expect(text).toContain('只有当你确知下一步该谁做时才用 teamagents_mention @ 他（含 @Lead）；');
    expect(text).toContain('不确定就收尾，不要为了交接而交接。');
  });

  it('任务段：Lead 派发的任务原文', () => {
    const text = renderMemberCharter(room([member()]), member(), '实现登录模块并自测');
    expect(text).toContain('[Lead 派发的任务]\n实现登录模块并自测');
  });

  it('补充上下文（可选）：出现时成段；缺省时整段不出现', () => {
    const withContext = renderMemberCharter(room([member()]), member(), '干活', '相关设计文档在 docs/design.md');
    expect(withContext).toContain('[补充上下文]\n相关设计文档在 docs/design.md');

    const without = renderMemberCharter(room([member()]), member(), '干活');
    expect(without).not.toContain('[补充上下文]');
    const empty = renderMemberCharter(room([member()]), member(), '干活', '');
    expect(empty).not.toContain('[补充上下文]');
  });

  it('段落顺序：章程头 → 身份 → 职责 → 工作方式 → 名册 → 交接规则 → 任务 → 上下文', () => {
    const members = [member({ roleId: 'role-1' }), member({ roleId: 'role-2', name: 'Architect', description: '把关' })];
    const text = renderMemberCharter(room(members), members[0]!, '任务原文', '上下文原文');
    const order = ['[TeamAgents 成员章程 · Host 注入]', '你是群「评审组」', '你的职责章程：', '工作方式：', '群成员名册（@ 交接用）：', '交接规则：', '[Lead 派发的任务]', '[补充上下文]'];
    let cursor = -1;
    for (const marker of order) {
      const at = text.indexOf(marker);
      expect(at).toBeGreaterThan(cursor);
      cursor = at;
    }
  });
});
