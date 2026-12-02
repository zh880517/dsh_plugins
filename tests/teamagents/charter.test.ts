// 成员章程守门（M3-1，设计 §7.1 模板逐段）+ M8 注入（§19.2 临时目录 / §19.4 交接 / D29）：
// renderMemberCharter 的身份声明/职责原文/工作方式/名册/交接规则/任务/补充上下文占位，
// 以及临时目录段与一次性成员退场行；Lead 章程的 M8 注入同样直测（既有断言在 lead-scope.test.ts）。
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

  it('Lead 章程（scratchDir 就绪）：绝对路径 + 一次性成员交接指引', () => {
    const text = renderLeadCharter(room([member()], '评审组', SCRATCH), [member()]);
    expect(text).toContain(`本会话临时目录（全群共享，产物与中间文件都放这里）：${SCRATCH}`);
    expect(text).toContain('一次性成员（名册里标「（一次性）」）完成即退场：收到它的结算通知后，由你决定下游并 teamagents_dispatch，把产物路径写进 context；不要重复派发已退场的任务。');
  });

  it('Lead 章程（scratchDir=null 未就绪）：不出现临时目录与交接指引', () => {
    const text = renderLeadCharter(room([member()]), [member()]);
    expect(text).not.toContain('本会话临时目录');
    expect(text).not.toContain('一次性成员（名册里标「（一次性）」）');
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

describe('M8 一次性成员注入（§19.1/D29/D30）', () => {
  it('Lead 章程名册：task 成员行尾标「（一次性）」，resident 不标', () => {
    const members = [
      member({ roleId: 'role-1', name: 'Dev', description: '写代码', lifecycle: 'task' }),
      member({ roleId: 'role-2', name: 'Architect', description: '把关', lifecycle: 'resident' }),
    ];
    const text = renderLeadCharter(room(members), members);
    expect(text).toContain('- Dev：写代码（一次性）');
    expect(text).toContain('- Architect：把关\n');
  });

  it('成员章程名册：本人与同伴的 task 行都带「（一次性）」标记', () => {
    const members = [
      member({ roleId: 'role-1', name: 'Dev', lifecycle: 'task' }),
      member({ roleId: 'role-2', name: 'Architect', description: '把关', lifecycle: 'task' }),
    ];
    const text = renderMemberCharter(room(members), members[0]!, '干活');
    expect(text).toContain('- Dev：写代码（一次性）');
    expect(text).toContain('- Architect：把关（一次性）');
  });

  it('成员章程本人是 task：注入退场语义行（工作方式之后、名册之前）', () => {
    const text = renderMemberCharter(room([member({ lifecycle: 'task' })]), member({ lifecycle: 'task' }), '干活');
    expect(text).toContain('你是一次性任务成员：本次任务完成即退场，上下文不跨任务保留。');
    expect(text.indexOf('你是一次性任务成员')).toBeGreaterThan(text.indexOf('工作方式：'));
    expect(text.indexOf('你是一次性任务成员')).toBeLessThan(text.indexOf('群成员名册'));
  });

  it('成员章程本人是 resident：不注入退场行；名册里他人是 task 也不影响本人行', () => {
    const members = [member({ lifecycle: 'resident' }), member({ roleId: 'role-2', name: 'Architect', lifecycle: 'task' })];
    const text = renderMemberCharter(room(members), members[0]!, '干活');
    expect(text).not.toContain('你是一次性任务成员');
  });

  it('scratchDir + task 同时就绪：两类注入共存（成员章程）', () => {
    const SCRATCH = '/home/dev/project/.teamagents/room-1';
    const text = renderMemberCharter(room([member({ lifecycle: 'task' })], '评审组', SCRATCH), member({ lifecycle: 'task' }), '干活');
    expect(text).toContain('你是一次性任务成员');
    expect(text).toContain(`本会话临时目录（临时文件与中间产物写这里）：${SCRATCH}`);
  });
});
