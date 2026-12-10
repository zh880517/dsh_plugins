// 成员章程守门（M3-1，设计 §7.1 模板逐段）+ M8 注入（§19.2 临时目录 / §19.4 交接 / D29；
// M24 / D80 改写）：renderMemberCharter 的身份声明/职责原文/工作方式/名册/交接规则/任务/
// 补充上下文占位，以及临时目录段与**单任务**成员的本轮复用语义行；Lead 章程的 M8 注入同样
// 直测（既有断言在 lead-scope.test.ts）。名册标记与语义行措辞在 M24 / D80 从「一次性」改为
// 「单任务」（本轮内复用会话、本轮结束退场）。
import { describe, expect, it } from 'vitest';
import { renderLeadCharter, renderMemberCharter } from '../../plugins/teamagents/src/charter.js';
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
    lifecycle: overrides.lifecycle ?? 'resident',
  };
}

function room(
  members: Array<RoomMemberSnapshot & { roleId: string }>,
  teamName: string | null = '评审组',
  scratchDir: string | null = null,
): LeadRoom {
  return { sessionId: 'room-1', teamName, scratchDir, members };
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

describe('M8 临时目录注入（§19.2）', () => {
  const SCRATCH = 'C:\\Users\\dev\\project\\.teamagents\\room-1';

  it('Lead 章程（scratchDir 就绪）：绝对路径 + 会话复用指引', () => {
    const text = renderLeadCharter(room([member()], '评审组', SCRATCH), [member()]);
    expect(text).toContain(`本会话临时目录（全群共享，产物与中间文件都放这里）：${SCRATCH}`);
    expect(text).toContain('成员的会话在任务之间保持可复用');
    expect(text).toContain('需要换新会话时由你或用户显式重置团队');
    expect(text).not.toContain('单任务');
    expect(text).not.toContain('一次性');
  });

  it('Lead 章程（scratchDir=null 未就绪）：不出现临时目录与交接指引', () => {
    const text = renderLeadCharter(room([member()]), [member()]);
    expect(text).not.toContain('本会话临时目录');
    expect(text).not.toContain('成员的会话在任务之间保持可复用');
  });

  it('成员章程（scratchDir 就绪）：临时目录段 + 收尾列产物路径约定，且在任务段之前', () => {
    const text = renderMemberCharter(room([member()], '评审组', SCRATCH), member(), '干活');
    expect(text).toContain(`本会话临时目录（临时文件与中间产物写这里）：${SCRATCH}`);
    expect(text).toContain('收尾时在回复末尾列出产物路径（每行一个绝对路径）；Lead 会把它们交给下游。');
    expect(text.indexOf('本会话临时目录')).toBeLessThan(text.indexOf('[Lead 派发的任务]'));
    expect(text.indexOf('交接规则：')).toBeLessThan(text.indexOf('本会话临时目录'));
  });

  it('成员章程（scratchDir=null 未就绪）：不出现临时目录段', () => {
    const text = renderMemberCharter(room([member()]), member(), '干活');
    expect(text).not.toContain('本会话临时目录');
    expect(text).not.toContain('收尾时在回复末尾列出产物路径');
  });
});

describe('v1.14：会话策略已移除，名册/章程不再有单任务标注', () => {
  it('Lead 章程名册：task 残留字段不改变名册行（旧快照里的 lifecycle 被忽略）', () => {
    const members = [
      member({ roleId: 'role-1', name: 'Dev', description: '写代码', lifecycle: 'task' }),
      member({ roleId: 'role-2', name: 'Architect', description: '把关', lifecycle: 'resident' }),
    ];
    const text = renderLeadCharter(room(members), members);
    expect(text).toContain('- Dev：写代码\n');
    expect(text).toContain('- Architect：把关\n');
    expect(text).not.toContain('（单任务）');
    expect(text).not.toContain('（一次性）');
  });

  it('成员章程：不再注入单任务语义行，名册行不带策略标记', () => {
    const members = [member({ lifecycle: 'task' }), member({ roleId: 'role-2', name: 'Architect', lifecycle: 'task' })];
    const text = renderMemberCharter(room(members), members[0]!, '干活');
    expect(text).not.toContain('你是单任务成员');
    expect(text).not.toContain('（单任务）');
    expect(text).toContain('- Dev：写代码');
    expect(text).toContain('- Architect：');
  });

  it('scratchDir 就绪：临时目录段仍在（与会话策略无关）', () => {
    const SCRATCH = '/home/dev/project/.teamagents/room-1';
    const text = renderMemberCharter(room([member()], '评审组', SCRATCH), member(), '干活');
    expect(text).toContain(`本会话临时目录（临时文件与中间产物写这里）：${SCRATCH}`);
  });
});