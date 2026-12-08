// M16-2（设计 §26.4 / §26.6，D71/D72）：分组级团队约定 `teams.prompt` 的 Client 面守门。
// 覆盖六块：
// ① 读形状归一——旧 Host 缺 `prompt` 字段归一 `''`（§26.5）、字符串（含换行）原样保留；
// ② 表单初值 / 脏检查——`prompt` 进 `TeamFormValues`，只改约定也算未保存修改；
// ③ 校验——4000 上限**按 trim() 后长度**计（与 Host 落库/上限口径一致）：4000 过、4001 拒，
//    首尾空白不顶内容也不让 Client 先拒 Host 本会接受的输入；计数器与校验同口径（trim 长度，
//    首尾空白不计数、内部换行照常计）；
// ④ 提交 payload——编辑态带上当前约定（不把未编辑字段误清空）、提交 **trim() 后**文本、清空后提交空串；
// ⑤ 渲染——分组表单「团队约定（可选）」多行文本框 + 计数器 + 说明，超限给三段式前两段并挡提交；
//    卡片「含团队约定」徽标；M15 复制预填带上约定；
// ⑥ i18n——新增 key 中英双侧对齐（`client-logic.test.ts` 的静态 t('key') 扫描也会兜住漏字典）。
// 手法同 teams-view-lifecycle.test.ts：renderToStaticMarkup + 真字典 t，不引入 jsdom；
// vitest 只收 *.test.ts，JSX 一律用 React.createElement。
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import type { Role, RoleLifecycle, Team, TeamRoleEntry } from '../../plugins/teamagents/src/db.js';
import { TEXTS, interpolate, type Translate } from '../../plugins/teamagents/src/ui/i18n.js';
import {
  TEAM_PROMPT_MAX_LENGTH,
  isTeamFormDirty,
  isTeamFormValuesDirty,
  teamDraftOf,
  teamFormValues,
  teamPromptOf,
  validateTeamPrompt,
  type ConfigApi,
  type TeamDraft,
} from '../../plugins/teamagents/src/ui/logic.js';
import { teamCopyTarget, teamDraftFromTeam } from '../../plugins/teamagents/src/ui/duplicate-logic.js';
import { TeamForm, TeamsView } from '../../plugins/teamagents/src/ui/teams-view.js';

function tr(locale: 'zh' | 'en' = 'zh'): Translate {
  return (key, params) => interpolate(TEXTS[locale][key] ?? key, params);
}

function role(overrides: Partial<Role> = {}): Role {
  return {
    id: 'role-a',
    name: 'Reviewer',
    description: '只读代码审查',
    prompt: '职责章程',
    provider: 'deepseek',
    model: 'glm-5',
    reasoningEffort: 'high',
    color: 'blue',
    avatar: '',
    sort: 10,
    enabled: true,
    // M24（D80）：角色不再有 lifecycle
    agentPreset: '',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

function member(roleId: string, name: string, sort: number, lifecycle: RoleLifecycle = 'resident'): TeamRoleEntry {
  return { roleId, name, description: '', color: 'blue', sort, lifecycle, lifecycleOverride: '' };
}

function team(overrides: Partial<Team> = {}): Team {
  return {
    id: 'team-1',
    name: '评审组',
    description: '代码评审阵容',
    prompt: '',
    roles: [member('role-a', 'Reviewer', 0), member('role-b', 'Dev', 1)],
    ...overrides,
  };
}

const ROLES: Role[] = [
  role({ id: 'role-a', name: 'Reviewer', color: 'blue', sort: 0 }),
  role({ id: 'role-b', name: 'Dev', color: 'green', sort: 1 }),
];

const noopApi: ConfigApi = {
  createRole: async () => ({ ok: true }),
  updateRole: async () => ({ ok: true }),
  deleteRole: async () => ({ ok: true, removedFromTeams: 0 }),
  createTeam: async () => ({ ok: true }),
  updateTeam: async () => ({ ok: true }),
  deleteTeam: async () => ({ ok: true }),
};

function render(element: React.ReactElement): string {
  return renderToStaticMarkup(element);
}

/** 编辑态团队约定：带换行的多行文本（读取/展示不 trim；校验与提交 trim 首尾，内部换行保留） */
const CONVENTION = '每轮流程：先出简报 → 实现 → 自测 → 交接。\n产物落点：.teamagents/<room>/。';

// ———————————————— ① 读形状归一（§26.5 旧 Host 兼容） ————————————————

describe('teamPromptOf：team.prompt 归一（旧 Host 缺字段 / 脏值 → 空串）', () => {
  it('字符串原样保留（多行文本不 trim、不丢换行——展示/计数用原文）', () => {
    expect(teamPromptOf(team({ prompt: CONVENTION }))).toBe(CONVENTION);
    // 读取层只做类型归一：首尾空白留在原文里，trim 只发生在校验与提交（见 ③ / ④）
    expect(teamPromptOf(team({ prompt: '  留空白也算内容  ' }))).toBe('  留空白也算内容  ');
  });

  it('缺字段 / null / 非字符串脏值 → 空串（= 不注入）', () => {
    // 旧 Host：GET /teams 的 team 对象没有 prompt 字段
    expect(teamPromptOf({ id: 't', name: '旧组', description: '', roles: [] } as unknown as Team)).toBe('');
    expect(teamPromptOf(null)).toBe('');
    expect(teamPromptOf(undefined)).toBe('');
    expect(teamPromptOf({ prompt: 123 } as unknown as Team)).toBe('');
    expect(teamPromptOf({ prompt: null } as unknown as Team)).toBe('');
  });
});

// ———————————————— ② 表单初值 / 脏检查 ————————————————

describe('teamFormValues / isTeamFormValuesDirty：团队约定进初值与脏检查基准', () => {
  it('初值带出 source 的约定；旧 Host 缺字段归一空串；新建表单空串', () => {
    expect(teamFormValues(team({ prompt: CONVENTION })).prompt).toBe(CONVENTION);
    expect(teamFormValues({ id: 't', name: '旧组', description: '', roles: [] } as unknown as Team).prompt).toBe('');
    expect(teamFormValues(null).prompt).toBe('');
    expect(teamFormValues(undefined).prompt).toBe('');
  });

  it('不脏：初值原样；只改其它字段前先确认 base 本身不脏', () => {
    const initial = team({ prompt: CONVENTION });
    expect(isTeamFormDirty(initial, teamFormValues(initial))).toBe(false);
  });

  it('只改团队约定即脏（新增 / 清空 / 改一个字都算）', () => {
    const initial = team({ prompt: CONVENTION });
    const base = teamFormValues(initial);
    expect(isTeamFormValuesDirty(base, { ...base, prompt: `${CONVENTION}！` })).toBe(true);
    expect(isTeamFormValuesDirty(base, { ...base, prompt: '' })).toBe(true);
    // 清空后与「空约定」的初值一致 → 不脏（基准同样是空串）
    const empty = teamFormValues(team({ prompt: '' }));
    expect(isTeamFormValuesDirty(empty, { ...empty, prompt: '' })).toBe(false);
  });

  it('只加首尾空白 → 不脏（Host 落库值本来就是 trim 后的，保存不会改变它，不该提示未保存）', () => {
    const initial = team({ prompt: CONVENTION });
    const base = teamFormValues(initial);
    expect(isTeamFormValuesDirty(base, { ...base, prompt: `  ${CONVENTION}\n\t ` })).toBe(false);
    // 内部改动仍算脏（只削首尾，不动内部）
    expect(isTeamFormValuesDirty(base, { ...base, prompt: `  ${CONVENTION}。 ` })).toBe(true);
  });

  it('复制预填的约定进基准 → 复制表单打开即不脏；改约定才脏', () => {
    const source = team({ prompt: CONVENTION });
    const target = teamCopyTarget(source, [source.name]);
    expect(target.initialValues.prompt).toBe(CONVENTION);
    expect(isTeamFormValuesDirty(target.initialValues, target.initialValues)).toBe(false);
    expect(isTeamFormValuesDirty(target.initialValues, { ...target.initialValues, prompt: '改过' })).toBe(true);
  });
});

// ———————————————— ③ 校验：4000 上限按 `trim()` 后长度（与 Host 同口径） ————————————————

describe('validateTeamPrompt：4000 上限按 trim() 后长度（与 Host 配置端同口径）', () => {
  it('上限常量 = 4000（与 Host `TEAM_PROMPT_MAX` 同值）', () => {
    expect(TEAM_PROMPT_MAX_LENGTH).toBe(4000);
  });

  it('空串 / trim 后 4000 通过；trim 后 4001 → too-long', () => {
    expect(validateTeamPrompt('')).toBeNull();
    expect(validateTeamPrompt('约'.repeat(4000))).toBeNull();
    expect(validateTeamPrompt('约'.repeat(4001))).toBe('too-long');
  });

  it('首尾空白使 trim 后恰好 4000 → 放行（Host 本会接受，Client 不能先拒）', () => {
    const padded = `  \n${'约'.repeat(4000)}\t  `;
    expect(padded.length).toBeGreaterThan(4000); // 原文超了，但 trim 后恰好 4000
    expect(validateTeamPrompt(padded)).toBeNull();
  });

  it('首尾空白不能顶内容：trim 后 4001 → 拒绝（上限不被首尾空白绕过）', () => {
    expect(validateTeamPrompt(`  ${'约'.repeat(4001)}  `)).toBe('too-long');
    expect(validateTeamPrompt(`\n\t${'约'.repeat(4001)}\n`)).toBe('too-long');
  });

  it('纯空白 trim 成空串 → 通过（= 无约定 / 清空）', () => {
    expect(validateTeamPrompt('')).toBeNull();
    expect(validateTeamPrompt('   \n\t  ')).toBeNull();
  });

  it('只削首尾、内部换行按原文计', () => {
    // 原文 4000（末尾那个换行会被 trim 掉 → 3999）
    expect(validateTeamPrompt('a\n'.repeat(2000))).toBeNull();
    // trim 后恰好 4000（内部换行保留，首尾没有空白）
    const exact = `a\n${'a'.repeat(3998)}`;
    expect(exact.length).toBe(4000);
    expect(validateTeamPrompt(exact)).toBeNull();
    expect(validateTeamPrompt(`${exact}\n`)).toBeNull(); // 首尾换行不算内容
    expect(validateTeamPrompt(`${exact}b`)).toBe('too-long'); // 4001
  });
});

// ———————————————— ④ 提交 payload ————————————————

describe('teamDraftOf / teamDraftFromTeam：团队约定进 payload', () => {
  it('编辑态 payload 带当前约定（字段集合显式锁死；M26 起含 flowTemplate）', () => {
    const values = { ...teamFormValues(team({ prompt: CONVENTION })) };
    const draft = teamDraftOf(values);
    expect(draft.prompt).toBe(CONVENTION);
    expect(Object.keys(draft).sort()).toEqual(['description', 'flowTemplate', 'members', 'name', 'prompt']);
    // M26：无流程的分组 → draft.flowTemplate = null（与 Host serializeFlowTemplate 同口径）
    expect(draft.flowTemplate).toBeNull();
  });

  // M26 / D82：流程声明进 payload——有声明原样带（roles 顺序无意义），空角色归一成 null
  it('flowTemplate（M26）：随表单值进出 payload；空角色 → null；勾选角色但没勾审阅 → requireReview:false', () => {
    const withFlow = { ...teamFormValues(team()), flowRoles: ['代码开发', '测试'], flowRequireReview: true };
    expect(teamDraftOf(withFlow).flowTemplate).toEqual({ roles: ['代码开发', '测试'], requireReview: true });
    expect(teamDraftOf({ ...withFlow, flowRequireReview: false }).flowTemplate).toEqual({
      roles: ['代码开发', '测试'],
      requireReview: false,
    });
    // 不勾任何流程角色 = 无流程（不是空数组：Host 侧 '' 表示无流程）
    expect(teamDraftOf({ ...teamFormValues(team()), flowRoles: [], flowRequireReview: true }).flowTemplate).toBeNull();

    // teamDraftFromTeam（复制）：源分组的流程声明一起带过去；旧 Host 缺字段 → null
    const source = team({ flowTemplate: { roles: ['代码开发'], requireReview: true } });
    expect(teamDraftFromTeam(source, '评审组-副本').flowTemplate).toEqual({ roles: ['代码开发'], requireReview: true });
    expect(teamDraftFromTeam(team(), '旧组-副本').flowTemplate).toBeNull();
  });

  it('清空约定 → 提交空串（不是漏字段/undefined）；新建 → 空串', () => {
    expect(teamDraftOf({ ...teamFormValues(team()), prompt: '' }).prompt).toBe('');
    expect(teamDraftOf(teamFormValues(null)).prompt).toBe('');
    // 纯空白 trim 成空串 = 清空（与 Host 落库口径一致）
    expect(teamDraftOf({ ...teamFormValues(team()), prompt: '   \n\t ' }).prompt).toBe('');
    // 不改其它字段时约定原样往返（「未编辑的字段不会被误清空」）
    expect(teamDraftOf(teamFormValues(team({ prompt: CONVENTION }))).prompt).toBe(CONVENTION);
  });

  it('提交 payload 用 trim() 后文本（与 Host 落库口径一致：首尾空白不会「这次存进去、下次读出来没了」）', () => {
    const base = teamFormValues(team());
    expect(teamDraftOf({ ...base, prompt: '\n  每轮先出简报  \t ' }).prompt).toBe('每轮先出简报');
    // 首尾空白 + trim 后恰好 4000 → 提交 trim 后的 4000 字符
    const limit = '约'.repeat(4000);
    expect(teamDraftOf({ ...base, prompt: `  ${limit}\n` }).prompt).toBe(limit);
    // 只削首尾：内部换行与内部空白原样保留
    expect(teamDraftOf({ ...base, prompt: ' a\n  b ' }).prompt).toBe('a\n  b');
  });

  it('teamDraftFromTeam：复制草稿带上约定（旧 Host 缺字段 → 空串）', () => {
    expect(teamDraftFromTeam(team({ prompt: CONVENTION }), '评审组-副本').prompt).toBe(CONVENTION);
    expect(
      teamDraftFromTeam({ id: 't', name: '旧组', description: '', roles: [] } as unknown as Team, '旧组-副本').prompt,
    ).toBe('');
  });
});

// ———————————————— ⑤ 渲染：表单多行框 / 计数器 / 超限 / 卡片徽标 ————————————————

describe('分组表单：团队约定多行文本框（M16）', () => {
  it('label + textarea（ta-textarea）+ 字符计数 + 「留空 = 不注入 / 开房固化」说明', () => {
    const html = render(
      React.createElement(TeamForm, {
        t: tr(),
        roles: ROLES,
        initial: team({ prompt: CONVENTION }),
        onSubmit: async () => true,
        onCancel: () => undefined,
      }),
    );
    expect(html).toContain('团队约定（可选）');
    expect(html).toContain('class="ta-input ta-textarea"');
    // 计数器：文本 + 长度按 JS length（与 Host 上限同算法）
    expect(html).toContain(`${CONVENTION.length} / 4000 字符`);
    // 说明：留空 = 不注入；开房时固化、之后改分组不影响已开启房间
    expect(html).toContain('留空 = 不注入');
    expect(html).toContain('开房时固化进房间');
    expect(html).toContain('之后改分组不影响已开启房间');
    // 约定原文渲染进 textarea（静态标记里 textarea 的 value 是子文本）
    expect(html).toContain('每轮流程：先出简报');
  });

  it('无约定时文本框为空、计数为 0 / 4000；英文界面走 en 字典', () => {
    const html = render(
      React.createElement(TeamForm, { t: tr(), roles: ROLES, initial: team(), onSubmit: async () => true, onCancel: () => undefined }),
    );
    expect(html).toContain('0 / 4000 字符');
    const en = render(
      React.createElement(TeamForm, { t: tr('en'), roles: ROLES, initial: team(), onSubmit: async () => true, onCancel: () => undefined }),
    );
    expect(en).toContain('Team convention (optional)');
    expect(en).toContain('0 / 4000 characters');
    expect(en).toContain('Empty = not injected');
  });

  it('不设 maxlength（M5-2 #6：客户端不静默截断；超限走内联校验 + 挡提交）', () => {
    const html = render(
      React.createElement(TeamForm, {
        t: tr(),
        roles: ROLES,
        initial: team({ prompt: '约'.repeat(10) }),
        onSubmit: async () => true,
        onCancel: () => undefined,
      }),
    );
    expect(html).not.toContain('maxlength');
  });

  it('超限：计数器如实显示 4001 / 4000，并给三段式前两段（带实测字符数）', () => {
    const html = render(
      React.createElement(TeamForm, {
        t: tr(),
        roles: ROLES,
        initial: team({ prompt: '约'.repeat(4001) }),
        onSubmit: async () => true,
        onCancel: () => undefined,
      }),
    );
    expect(html).toContain('4001 / 4000 字符');
    expect(html).toContain('团队约定超长（4001 / 4000 字符）');
    expect(html).toContain('删减到 4000 字符以内');
    expect(html).toContain('class="ta-field-error"');
  });

  it('恰好 4000 字符：不显示超长错误', () => {
    const html = render(
      React.createElement(TeamForm, {
        t: tr(),
        roles: ROLES,
        initial: team({ prompt: '约'.repeat(4000) }),
        onSubmit: async () => true,
        onCancel: () => undefined,
      }),
    );
    expect(html).toContain('4000 / 4000 字符');
    expect(html).not.toContain('团队约定超长');
  });

  it('F1：首尾空白 + trim 后 4000 → 计数显示 4000（不是原文长度）且放行', () => {
    const padded = `  \n${'约'.repeat(4000)}\t `;
    expect(padded.length).toBeGreaterThan(4000); // 原文超了，但 trim 后恰好 4000
    const html = render(
      React.createElement(TeamForm, {
        t: tr(),
        roles: ROLES,
        initial: team({ prompt: padded }),
        onSubmit: async () => true,
        onCancel: () => undefined,
      }),
    );
    // 计数与校验同一个数：trim 后 4000（不再显示「40xx / 4000 却不报错」的误导）
    expect(html).toContain('4000 / 4000 字符');
    expect(html).not.toContain(`${padded.length} / 4000 字符`);
    expect(html).not.toContain('团队约定超长');
  });

  it('F1：trim 后 4001 → 计数显示 4001 且拒绝（错误文案同数）', () => {
    const padded = `  ${'约'.repeat(4001)}  `; // 原文 4005，trim 后 4001
    const html = render(
      React.createElement(TeamForm, {
        t: tr(),
        roles: ROLES,
        initial: team({ prompt: padded }),
        onSubmit: async () => true,
        onCancel: () => undefined,
      }),
    );
    expect(html).toContain('4001 / 4000 字符'); // 计数器：trim 后
    expect(html).not.toContain(`${padded.length} / 4000 字符`); // 不再显示原文长度
    expect(html).toContain('团队约定超长（4001 / 4000 字符）'); // 错误文案与计数同数
    expect(html).toContain('class="ta-field-error"');
  });

  it('F1：纯空白 → 计数 0 / 4000（trim 后无内容）且不报错', () => {
    const html = render(
      React.createElement(TeamForm, {
        t: tr(),
        roles: ROLES,
        initial: team({ prompt: '   \n\t ' }),
        onSubmit: async () => true,
        onCancel: () => undefined,
      }),
    );
    expect(html).toContain('0 / 4000 字符');
    expect(html).not.toContain('团队约定超长');
  });

  it('F1：计数与首尾空白无关（同一内容加不同 padding，计数一致）', () => {
    const body = '约'.repeat(100);
    const texts = [`${body}`, `  ${body}  `, `\n${body}\t\n`].map((prompt) =>
      render(
        React.createElement(TeamForm, {
          t: tr(),
          roles: ROLES,
          initial: team({ prompt }),
          onSubmit: async () => true,
          onCancel: () => undefined,
        }),
      ),
    );
    for (const html of texts) expect(html).toContain('100 / 4000 字符');
  });
});

describe('复制分组表单：团队约定预填（M15 × M16）', () => {
  it('复制打开的新建表单预填源约定 + 复制来源提示，保存走 create 语义', () => {
    const source = team({ prompt: CONVENTION });
    const target = teamCopyTarget(source, [source.name]);
    const html = render(
      React.createElement(TeamForm, {
        t: tr(),
        roles: ROLES,
        initialValues: target.initialValues,
        copyOf: source.name,
        onSubmit: async () => true,
        onCancel: () => undefined,
      }),
    );
    expect(html).toContain('复制分组');
    expect(html).toContain('根据预分组「评审组」复制');
    expect(html).toContain('每轮流程：先出简报');
    expect(html).toContain(`${CONVENTION.length} / 4000 字符`);
    expect(target.team).toBeNull(); // 保存走 POST create，不预建行
  });
});

describe('分组卡片：「含团队约定」徽标（空约定不占位）', () => {
  it('有约定 → 徽标（ta-badge 基础样式）+ title 说明；无约定 → 不出现', () => {
    const withPrompt = render(
      React.createElement(TeamsView, { t: tr(), roles: ROLES, teams: [team({ prompt: CONVENTION })], api: noopApi }),
    );
    expect(withPrompt).toContain('含团队约定');
    // 沿用既有 ta-badge 基础样式，但不引入没有 CSS 规则的新 data-kind
    expect(withPrompt).toContain(`class="ta-badge" title="开房时固化进房间`);
    expect(withPrompt).not.toContain('data-kind="prompt"');
    const withoutPrompt = render(React.createElement(TeamsView, { t: tr(), roles: ROLES, teams: [team()], api: noopApi }));
    expect(withoutPrompt).not.toContain('含团队约定');
  });

  it('旧 Host 的 team 缺 prompt 字段 → 不报错、不显示徽标（§26.5）', () => {
    const legacy = { id: 'team-old', name: '旧组', description: '', roles: [] } as unknown as Team;
    const html = render(React.createElement(TeamsView, { t: tr(), roles: ROLES, teams: [legacy], api: noopApi }));
    expect(html).toContain('旧组');
    expect(html).not.toContain('含团队约定');
  });

  it('英文界面徽标走 en 字典', () => {
    const html = render(
      React.createElement(TeamsView, { t: tr('en'), roles: ROLES, teams: [team({ prompt: CONVENTION })], api: noopApi }),
    );
    expect(html).toContain('Has team convention');
  });
});

// ———————————————— ⑥ 提交端到端：表单 state → onSubmit payload ————————————————

describe('TeamForm 提交端到端：团队约定不丢（M16 字段接线）', () => {
  type SubmitEvent = { preventDefault: () => void };
  type FormElement = React.ReactElement<{ onSubmit: (event: SubmitEvent) => Promise<void> }>;

  /**
   * 触发 TeamForm 的真实提交路径（与 teams-view-lifecycle.test.ts 同款 Probe 手法）：
   * 无 hook 的探针组件在真实渲染期调用 TeamForm，渲染结束后调表单 onSubmit——
   * 走组件自己的闭包（同步校验 → setBusy → props.onSubmit(teamDraftOf(values))）。
   */
  async function submitPayload(initial: Team): Promise<TeamDraft | null> {
    let submitted: TeamDraft | null = null;
    let form: FormElement | null = null;
    function Probe(): React.ReactElement {
      form = TeamForm({
        t: tr(),
        roles: ROLES,
        initial,
        onSubmit: async (draft) => {
          submitted = draft;
          return true;
        },
        onCancel: () => undefined,
      }) as unknown as FormElement;
      return form;
    }
    renderToStaticMarkup(React.createElement(Probe));
    const captured = form as FormElement | null;
    if (captured === null) throw new Error('TeamForm 未被渲染');
    await captured.props.onSubmit({ preventDefault: () => undefined });
    return submitted;
  }

  it('编辑带约定的分组：payload 带原约定（不会被空串误清空）', async () => {
    const draft = await submitPayload(team({ prompt: CONVENTION }));
    expect(draft).not.toBeNull();
    expect(draft!.prompt).toBe(CONVENTION);
    expect(draft!.members.map((entry) => entry.roleId)).toEqual(['role-a', 'role-b']);
  });

  it('恰好 4000 字符 → 允许提交并原样带上', async () => {
    const limit = '约'.repeat(4000);
    const draft = await submitPayload(team({ prompt: limit }));
    expect(draft).not.toBeNull();
    expect(draft!.prompt).toBe(limit);
  });

  it('首尾空白 + trim 后 4000 → 放行，且提交 trim 后的 4000 字符（与 Host 落库一致）', async () => {
    const limit = '约'.repeat(4000);
    const draft = await submitPayload(team({ prompt: `  \n${limit}\t ` }));
    expect(draft).not.toBeNull();
    expect(draft!.prompt).toBe(limit);
    expect(draft!.prompt.length).toBe(4000);
  });

  it('超限 → 同步校验挡住提交（onSubmit 不被调用）', async () => {
    const draft = await submitPayload(team({ prompt: '约'.repeat(4001) }));
    expect(draft).toBeNull();
    // trim 后 4001（首尾空白不顶内容）同样挡住
    expect(await submitPayload(team({ prompt: `  ${'约'.repeat(4001)}  ` }))).toBeNull();
  });
});

// ———————————————— ⑦ i18n：新增 key 中英对齐 ————————————————

describe('M16 新增文案（zh / en 双字典）', () => {
  it('静态 key 两侧都有且非空', () => {
    const keys = [
      'team.prompt',
      'team.prompt.count',
      'team.prompt.hint',
      'team.promptError.tooLong.summary',
      'team.promptError.tooLong.hint',
      'teams.prompt.present',
      'teams.prompt.presentHint',
    ];
    for (const key of keys) {
      expect(TEXTS.zh[key]?.trim(), `zh:${key}`).not.toBe('');
      expect(TEXTS.en[key]?.trim(), `en:${key}`).not.toBe('');
    }
  });

  it('占位符两侧齐平：计数 / 错误文案都带 {count} 与 {max}', () => {
    for (const key of ['team.prompt.count', 'team.promptError.tooLong.summary']) {
      expect(TEXTS.zh[key], `zh:${key}`).toContain('{count}');
      expect(TEXTS.zh[key], `zh:${key}`).toContain('{max}');
      expect(TEXTS.en[key], `en:${key}`).toContain('{count}');
      expect(TEXTS.en[key], `en:${key}`).toContain('{max}');
    }
    expect(TEXTS.en['team.promptError.tooLong.hint']).toContain('{max}');
    expect(TEXTS.en['team.prompt.count']).toContain('characters');
  });

  it('说明文案钉死语义关键词：留空 = 不注入 / 开房固化 / 不影响已开启房间（两侧）', () => {
    expect(TEXTS.zh['team.prompt.hint']).toContain('留空 = 不注入');
    expect(TEXTS.zh['team.prompt.hint']).toContain('固化');
    expect(TEXTS.en['team.prompt.hint']).toContain('Empty = not injected');
    expect(TEXTS.en['team.prompt.hint']).toContain('frozen');
  });
});
