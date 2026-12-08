// M15 / T5（task-53）：角色与预分组的「复制」Client 面守门（设计 §25.3 / §25.5，D69/D70）。
// 覆盖五块：
// ① 纯逻辑——nextCopyName / nextTeamCopyName 的递增与**统一 NOCASE** 占用判定（角色/分组同口径，
//    裁决 R2；显式 name 规则不同：角色重名拒绝、分组允许）、
//    roleDraftFromRole / teamDraftFromTeam 的预填映射矩阵（空串 / 0 / disabled / 三态覆盖 /
//    旧 Host 缺字段降级）、roleCopyTarget / teamCopyTarget 的「新建语义 + 预填初值」；
// ② 端到端保存链——复制态保存发 **POST create**（新 id 由假 IO 的「服务端」生成、列表新增一条），
//    绝不对源 id 发 PUT/update，源实体字段零变化；编辑态仍走 PUT（分派器本身有守门）；
// ③ 渲染——角色卡/分组卡各一个「复制」按钮；复制表单标题「复制角色 / 复制分组」+ 来源提示 +
//    源实体字段预填（名字是下一个可用后缀名）、含 disabled 成员的源分组照原样进表单；
// ④ 零副作用——点「复制」不发任何写请求（不预建行）、表单取消只调 onCancel 不调 onSubmit；
// ⑤ i18n——新增按钮/标题/来源提示 key 的 zh/en 双侧对齐。
// 手法同 roles-view-lifecycle.test.ts：renderToStaticMarkup + 真字典 t，不引入 jsdom（无 DOM
// 渲染器，视图接线用「假 IO 请求序列」+ 源码静态守门夹住）；vitest 只收 *.test.ts，JSX 一律
// React.createElement。
import fs from 'node:fs';
import path from 'node:path';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import {
  createRole,
  createTeam,
  migrateSchema,
  type IdGen,
  type Role,
  type Team,
} from '../../plugins/teamagents/src/db.js';
import { duplicateRole, duplicateTeam } from '../../plugins/teamagents/src/duplicate.js';
import { NodeSqliteDb } from '../../plugins/teamagents/src/sqlite.js';
import { TEXTS, interpolate, type Translate } from '../../plugins/teamagents/src/ui/i18n.js';
import {
  COPY_SUFFIX,
  nextCopyName,
  nextTeamCopyName,
  roleCopyTarget,
  roleDraftFromRole,
  teamCopyTarget,
  teamDraftFromTeam,
} from '../../plugins/teamagents/src/ui/duplicate-logic.js';
import {
  isRoleFormDirty,
  isTeamFormValuesDirty,
  roleFormValues,
  submitRoleDraft,
  submitTeamDraft,
  type ConfigApi,
  type ModelCatalogEntry,
  type RoleDraft,
  type TeamDraft,
} from '../../plugins/teamagents/src/ui/logic.js';
import { RoleForm, RolesView } from '../../plugins/teamagents/src/ui/roles-view.js';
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
    agentPreset: '',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

const CATALOG: ModelCatalogEntry[] = [{ provider: 'deepseek', model: 'glm-5', reasoningEfforts: ['low', 'high'] }];

const ROLES: Role[] = [
  role({ id: 'role-a', name: 'Reviewer', color: 'blue', sort: 0 }),
  role({ id: 'role-b', name: 'OneShot', color: 'amber', sort: 1 }),
  role({ id: 'role-c', name: 'Dev', color: 'green', sort: 2 }),
];

function member(roleId: string, name: string, sort: number, lifecycle: 'resident' | 'task', lifecycleOverride: '' | 'resident' | 'task'): Team['roles'][number] {
  return { roleId, name, description: '', color: 'blue', sort, lifecycle, lifecycleOverride };
}

function team(overrides: Partial<Team> = {}): Team {
  return {
    id: 'team-1',
    name: '评审组',
    description: '代码评审阵容',
    prompt: '',
    // M26 / D82：分组流程声明（缺省 = 无流程）
    flowTemplate: null,
    roles: [member('role-b', 'OneShot', 1, 'task', ''), member('role-a', 'Reviewer', 0, 'resident', ''), member('role-c', 'Dev', 2, 'resident', 'task')],
    ...overrides,
  };
}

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

interface TreeElement {
  type: unknown;
  props: Record<string, unknown>;
}

/** 把元素树摊平成数组（只用于结构/接线断言；不引入 React 内部 API） */
function collectElements(node: React.ReactNode, out: TreeElement[] = []): TreeElement[] {
  if (node === null || node === undefined || typeof node === 'boolean') return out;
  if (typeof node === 'string' || typeof node === 'number') return out;
  if (Array.isArray(node)) {
    for (const child of node) collectElements(child as React.ReactNode, out);
    return out;
  }
  const element = node as TreeElement;
  out.push(element);
  collectElements(element.props['children'] as React.ReactNode, out);
  return out;
}

/**
 * 用 Probe 手法拿到组件返回的元素树（hooks 在真实渲染期执行，元素树供接线断言）。
 * 注意：`renderComponent` 必须**直接调用**组件函数（`RolesView({...})`），不能
 * `React.createElement(RolesView, ...)`——后者拿到的是组件元素本身，看不到它返回的子树
 * （roles-view-lifecycle.test.ts 的 Probe 同款约定）。
 */
function captureElement(renderComponent: () => React.ReactElement): React.ReactElement {
  let captured: React.ReactElement | null = null;
  function Probe(): React.ReactElement {
    const element = renderComponent();
    captured = element;
    return element;
  }
  renderToStaticMarkup(React.createElement(Probe));
  if (captured === null) throw new Error('组件未被渲染');
  return captured;
}

/** 按钮文案查找（type + children 纯文本） */
function buttons(tree: React.ReactNode, label: string): TreeElement[] {
  return collectElements(tree).filter((element) => element.type === 'button' && element.props['children'] === label);
}

/** 角色卡片段（与 roles-view-lifecycle.test.ts 同款切段法） */
function cardSegment(html: string, name: string): string {
  const at = html.indexOf(`>${name}<`);
  expect(at, name).toBeGreaterThan(-1);
  const start = html.lastIndexOf('class="ta-card"', at);
  expect(start, name).toBeGreaterThan(-1);
  const next = html.indexOf('class="ta-card"', at);
  return html.slice(start, next === -1 ? undefined : next);
}

// ———————————————— ① nextCopyName：后缀规则与递增 ————————————————

describe('nextCopyName：副本名递增（§25.2）', () => {
  it('后缀是连字符 `-副本`（角色名禁空白，分隔符不能是空格）', () => {
    expect(COPY_SUFFIX).toBe('-副本');
    expect(nextCopyName('Reviewer', [])).toBe('Reviewer-副本');
    // 源角色自己通常在占用表里，但候选名不同，不影响首个候选
    expect(nextCopyName('Reviewer', ['Reviewer'])).toBe('Reviewer-副本');
  });

  it('1 → 2 → 3 递增：占用则 `-副本2`、`-副本3`…', () => {
    expect(nextCopyName('Reviewer', ['Reviewer-副本'])).toBe('Reviewer-副本2');
    expect(nextCopyName('Reviewer', ['Reviewer-副本', 'Reviewer-副本2'])).toBe('Reviewer-副本3');
    expect(nextCopyName('Reviewer', ['Reviewer-副本', 'Reviewer-副本2', 'Reviewer-副本3'])).toBe('Reviewer-副本4');
  });

  it('NOCASE 占用判定（roles.name UNIQUE 是 NOCASE，@ 解析也不分大小写）', () => {
    expect(nextCopyName('Reviewer', ['reviewer-副本'])).toBe('Reviewer-副本2');
    expect(nextCopyName('Reviewer', ['REVIEWER-副本', 'Reviewer-副本2'])).toBe('Reviewer-副本3');
  });

  it('NOCASE 边界：源名的大小写变体不挡首候选，占用的候选名（NOCASE）才推进', () => {
    // 占用表里是源的另一种大小写 `X`（正常不会出现，roles.name NOCASE 唯一；这里锁死「比全名不比前缀」）
    expect(nextCopyName('x', ['X'])).toBe('x-副本');
    // 候选全名 `x-副本` 与 `X-副本` NOCASE 相同 → 视为占用，推进到 `x-副本2`
    expect(nextCopyName('x', ['X-副本'])).toBe('x-副本2');
    expect(nextCopyName('Reviewer', ['REVIEWER-副本'])).toBe('Reviewer-副本2');
  });

  it('中间空号不跳过（只认前缀连续占用），非相关名字不影响', () => {
    expect(nextCopyName('Reviewer', ['Other-副本', 'Reviewer-副本2'])).toBe('Reviewer-副本');
    expect(nextCopyName('Reviewer', ['Reviewer', 'Reviewer-副本3'])).toBe('Reviewer-副本');
  });
});

describe('nextTeamCopyName：分组副本名与角色统一按 NOCASE 判占用（§25.2 / 裁决 R2）', () => {
  it('同 case 仍走 `-副本` 递增（可辨识性目的）', () => {
    expect(nextTeamCopyName('评审组', [])).toBe('评审组-副本');
    expect(nextTeamCopyName('Reviewer', ['Reviewer-副本'])).toBe('Reviewer-副本2');
    expect(nextTeamCopyName('Reviewer', ['Reviewer-副本', 'Reviewer-副本2'])).toBe('Reviewer-副本3');
  });

  it('NOCASE：`X-副本` 存在时复制 `x` 得 `x-副本2`（与角色侧同口径）', () => {
    expect(nextTeamCopyName('x', ['X-副本'])).toBe('x-副本2');
    expect(nextTeamCopyName('x', ['x-副本'])).toBe('x-副本2');
    expect(nextTeamCopyName('Reviewer', ['REVIEWER-副本'])).toBe('Reviewer-副本2');
    expect(nextCopyName('x', ['X-副本'])).toBe('x-副本2'); // 两侧同一内部实现
  });

  it('边界：占用表里的 `X`（源名的大小写变体）不挡首候选——比较候选全名而非前缀', () => {
    // 分组名无唯一约束时 X 与 x 可共存；复制 x 的首候选 x-副本 与 X 不重名
    expect(nextTeamCopyName('x', ['X'])).toBe('x-副本');
    expect(nextCopyName('x', ['X'])).toBe('x-副本');
  });
});

// ———————————————— ① roleDraftFromRole：逐字段预填矩阵 ————————————————

describe('roleDraftFromRole：源角色 → 副本草稿（逐字段原样）', () => {
  it('全部 11 个字段照抄（name 换成副本名；含 disabled / 绑定 preset / 显式头像）', () => {
    const source = role({
      name: 'Reviewer',
      description: '只读代码审查',
      prompt: '职责章程',
      provider: 'deepseek',
      model: 'glm-5',
      reasoningEffort: 'high',
      color: 'amber',
      avatar: 'headset',
      sort: 7,
      enabled: false,
      agentPreset: 'cordis',
    });
    expect(roleDraftFromRole(source, 'Reviewer-副本')).toEqual({
      name: 'Reviewer-副本',
      description: '只读代码审查',
      prompt: '职责章程',
      provider: 'deepseek',
      model: 'glm-5',
      reasoningEffort: 'high',
      color: 'amber',
      avatar: 'headset',
      sort: 7,
      enabled: false,
      agentPreset: 'cordis',
    });
  });

  it('空串与 0 原样保留（跟随 Lead 的模型三项、sort=0、空 color 不被缺省值顶掉）', () => {
    const source = role({ provider: '', model: '', reasoningEffort: '', color: '', avatar: '', sort: 0, agentPreset: '' });
    const draft = roleDraftFromRole(source, 'Zero-副本');
    expect(draft).toMatchObject({
      name: 'Zero-副本',
      provider: '',
      model: '',
      reasoningEffort: '',
      color: '',
      avatar: '',
      sort: 0,
      agentPreset: '',
    });
  });

  it('name 省略时保留原名（纯映射）；字段集合锁死防漂移（M24 / D80：无 lifecycle）', () => {
    const draft = roleDraftFromRole(role());
    expect(draft.name).toBe('Reviewer');
    expect(Object.keys(draft).sort()).toEqual(
      ['agentPreset', 'avatar', 'color', 'description', 'enabled', 'model', 'name', 'prompt', 'provider', 'reasoningEffort', 'sort'].sort(),
    );
  });

  it('旧 Host 缺字段（agentPreset / avatar）与脏值降级，不崩也不写 undefined', () => {
    const legacy = {
      id: 'role-old',
      name: 'Legacy',
      description: '',
      prompt: '',
      provider: '',
      model: '',
      reasoningEffort: '',
      color: 'red',
      sort: 3,
      enabled: true,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    } as unknown as Role;
    expect(roleDraftFromRole(legacy, 'Legacy-副本')).toEqual({
      name: 'Legacy-副本',
      description: '',
      prompt: '',
      provider: '',
      model: '',
      reasoningEffort: '',
      color: 'red',
      avatar: '',
      sort: 3,
      enabled: true,
      agentPreset: '',
    });
    // 非 allowlist 头像 / NaN sort 都降级；旧数据里残留的 lifecycle 不会被搬进草稿
    const dirty = { ...role({ avatar: 'bogus', sort: Number.NaN }), lifecycle: 'task' } as unknown as Role;
    const draft = roleDraftFromRole(dirty, 'Dirty-副本');
    expect(draft.avatar).toBe('');
    expect(draft.sort).toBe(0);
    expect(draft).not.toHaveProperty('lifecycle');
  });
});

// ———————————————— ① teamDraftFromTeam：顺序 + 三态覆盖 ————————————————

describe('teamDraftFromTeam：源分组 → 副本草稿（顺序 + 逐成员会话策略）', () => {
  it('成员按 team_members.sort 归一（输入乱序也按 sort 出），description 照抄，name 换副本名', () => {
    const source = team();
    expect(teamDraftFromTeam(source, '评审组-副本')).toEqual({
      name: '评审组-副本',
      description: '代码评审阵容',
      // M16：团队约定随复制带出（此处源分组无约定 → 空串）
      prompt: '',
      // M26 / D82：流程声明随复制带出（此处源分组无流程 → null）
      flowTemplate: null,
      members: [
        { roleId: 'role-a', lifecycle: '' }, // sort 0，未覆盖（常驻）
        { roleId: 'role-b', lifecycle: '' }, // sort 1，未覆盖（常驻）
        { roleId: 'role-c', lifecycle: 'task' }, // sort 2，覆盖为单任务
      ],
    });
  });

  it('三态覆盖值原样带出：\'\' / task / resident；name 省略时保留原名', () => {
    const source = team({
      roles: [
        member('role-a', 'A', 0, 'resident', 'resident'),
        member('role-b', 'B', 1, 'task', 'task'),
        member('role-c', 'C', 2, 'resident', ''),
      ],
    });
    const draft = teamDraftFromTeam(source);
    expect(draft.name).toBe('评审组');
    expect(draft.members.map((entry) => entry.lifecycle)).toEqual(['resident', 'task', '']);
  });

  it('旧 Host 成员条目缺 lifecycleOverride / 脏值 → 全部「未覆盖（常驻）」（空串）', () => {
    const legacy = {
      id: 'team-old',
      name: 'Legacy',
      description: '',
      roles: [
        { roleId: 'role-a', name: 'A', description: '', color: 'blue', sort: 0 },
        { roleId: 'role-b', name: 'B', description: '', color: 'red', sort: 1, lifecycleOverride: 'bogus' },
      ],
    } as unknown as Team;
    expect(teamDraftFromTeam(legacy, 'Legacy-副本').members).toEqual([
      { roleId: 'role-a', lifecycle: '' },
      { roleId: 'role-b', lifecycle: '' },
    ]);
  });

  it('空分组 → members []；形状不认识的条目跳过；不改入参顺序', () => {
    expect(teamDraftFromTeam(team({ roles: [] }), '空组-副本')).toEqual({
      name: '空组-副本',
      description: '代码评审阵容',
      prompt: '',
      flowTemplate: null,
      members: [],
    });
    const messy = {
      id: 'team-messy',
      name: 'Messy',
      description: '',
      roles: [null, 'bad', { name: 'no-role-id' }, { roleId: 'role-a', sort: 0 }],
    } as unknown as Team;
    expect(teamDraftFromTeam(messy, 'Messy-副本').members).toEqual([{ roleId: 'role-a', lifecycle: '' }]);
    const source = team();
    const before = source.roles.map((entry) => entry.roleId);
    teamDraftFromTeam(source, 'X-副本');
    expect(source.roles.map((entry) => entry.roleId)).toEqual(before);
  });
});

// ———————————————— ① 复制目标：新建语义 + 预填初值 ————————————————

describe('roleCopyTarget：新建语义 + 预填初值', () => {
  it('role 恒为 null（保存走 POST create，不走 update）；initial 是逐字段副本 + 下一个可用名', () => {
    const source = role({ id: 'role-a', name: 'Reviewer', sort: 10, enabled: false });
    const target = roleCopyTarget(source, [source.name, 'Reviewer-副本']);
    expect(target.role).toBeNull();
    expect(target.copyOf).toBe(source);
    expect(target.initial.id).toBe(''); // 还不是库里的实体
    expect(target.initial.name).toBe('Reviewer-副本2');
    expect(target.initial).toMatchObject({ description: '只读代码审查', prompt: '职责章程', sort: 10, enabled: false });
    expect(target.initial).not.toHaveProperty('lifecycle');
  });

  it('复制表单初值不脏（打开即取消不会有「放弃修改」打扰）', () => {
    const source = role();
    const target = roleCopyTarget(source, [source.name]);
    expect(isRoleFormDirty(target.initial, roleFormValues(target.initial))).toBe(false);
  });
});

describe('teamCopyTarget：新建语义 + 成员顺序/覆盖值预填', () => {
  it('team 恒为 null；initialValues 成员按 sort 排好、会话策略归一成两态；名字按字面递增', () => {
    const source = team();
    const target = teamCopyTarget(source, [source.name, '评审组-副本']);
    expect(target.team).toBeNull();
    expect(target.copyOf).toBe(source);
    expect(target.initialValues.name).toBe('评审组-副本2');
    expect(target.initialValues.description).toBe('代码评审阵容');
    expect(target.initialValues.memberIds).toEqual(['role-a', 'role-b', 'role-c']);
    // M24 / D80：旧数据 '' 在复制表单里也归一成显式常驻（表单状态的不变式：只持有两态）
    expect(target.initialValues.memberLifecycles).toEqual({ 'role-a': 'resident', 'role-b': 'resident', 'role-c': 'task' });
  });

  it('空分组复制：initialValues 成员为空；复制表单初值不脏', () => {
    const source = team({ roles: [] });
    const target = teamCopyTarget(source, [source.name]);
    expect(target.initialValues.memberIds).toEqual([]);
    expect(target.initialValues.memberLifecycles).toEqual({});
    expect(isTeamFormValuesDirty(target.initialValues, target.initialValues)).toBe(false);
    // 预填值直接当表单初值时也不脏（TeamForm 的脏检查基准就是它）
    expect(isTeamFormValuesDirty(target.initialValues, { ...target.initialValues })).toBe(false);
  });

  it('§25.4：源分组含 **disabled 角色成员**（带覆盖）→ 复制草稿里该成员仍在，顺序与覆盖保持', () => {
    const source = team({
      roles: [
        member('role-off', 'PausedDev', 0, 'task', 'resident'), // disabled 角色、分组级覆盖为常驻
        member('role-a', 'Reviewer', 1, 'resident', ''),
      ],
    });
    // teamDraftFromTeam 保留「未覆盖」原值（Host 写路径的 ''），但复制表单初值归一成两态
    const draft = teamDraftFromTeam(source, '评审组-副本');
    expect(draft.members).toEqual([
      { roleId: 'role-off', lifecycle: 'resident' },
      { roleId: 'role-a', lifecycle: '' },
    ]);
    const target = teamCopyTarget(source, ['评审组']);
    expect(target.initialValues.memberIds).toEqual(['role-off', 'role-a']);
    expect(target.initialValues.memberLifecycles).toEqual({ 'role-off': 'resident', 'role-a': 'resident' });
  });

  // M26 / D82：流程声明是分组内容——复制草稿带上，复制表单初值预填（否则副本会丢流程）
  it('流程声明随复制（M26 / D82）：draft 带 flowTemplate，copyTarget 预填 flowRoles/flowRequireReview', () => {
    const source = team({ flowTemplate: { roles: ['Reviewer', 'Dev'], requireReview: true } });
    expect(teamDraftFromTeam(source, '评审组-副本').flowTemplate).toEqual({ roles: ['Reviewer', 'Dev'], requireReview: true });
    const target = teamCopyTarget(source, [source.name]);
    expect(target.initialValues.flowRoles).toEqual(['Reviewer', 'Dev']);
    expect(target.initialValues.flowRequireReview).toBe(true);

    // 无流程分组：预填为空数组 + 不要求审阅
    const plain = teamCopyTarget(team(), [team().name]);
    expect(plain.initialValues.flowRoles).toEqual([]);
    expect(plain.initialValues.flowRequireReview).toBe(false);
  });
});

// ———————————————— ② 渲染：卡片「复制」按钮 ————————————————

describe('卡片「复制」按钮（角色 / 分组）', () => {
  it('每个角色卡都有一个「复制」按钮（中文文案 + onClick 接线）', () => {
    const html = render(React.createElement(RolesView, { t: tr(), roles: ROLES, models: CATALOG, api: noopApi }));
    expect(html.match(/>复制</g)?.length).toBe(ROLES.length);
    for (const source of ROLES) expect(cardSegment(html, source.name)).toContain('>复制<');
    const tree = captureElement(() => RolesView({ t: tr(), roles: ROLES, models: CATALOG, api: noopApi }));
    const copyButtons = buttons(tree, '复制');
    expect(copyButtons).toHaveLength(ROLES.length);
    for (const button of copyButtons) expect(typeof button.props['onClick']).toBe('function');
  });

  it('每个预分组卡都有一个「复制」按钮；英文界面走 en 字典（Duplicate）', () => {
    const zhHtml = render(React.createElement(TeamsView, { t: tr(), roles: ROLES, teams: [team()], api: noopApi }));
    expect(zhHtml.match(/>复制</g)?.length).toBe(1);
    const enHtml = render(React.createElement(TeamsView, { t: tr('en'), roles: ROLES, teams: [team()], api: noopApi }));
    expect(enHtml.match(/>Duplicate</g)?.length).toBe(1);
    const tree = captureElement(() => TeamsView({ t: tr(), roles: ROLES, teams: [team()], api: noopApi }));
    const copyButtons = buttons(tree, '复制');
    expect(copyButtons).toHaveLength(1);
    expect(typeof copyButtons[0]?.props['onClick']).toBe('function');
  });
});

// ———————————————— ② 渲染：复制表单标题 + 来源提示 + 预填 ————————————————

describe('复制角色表单：标题 / 来源 / 预填', () => {
  const source = role();
  const target = roleCopyTarget(source, [source.name]);

  function copyFormHtml(t: Translate = tr()): string {
    return render(
      React.createElement(RoleForm, {
        t,
        models: CATALOG,
        initial: target.initial,
        copyOf: target.copyOf.name,
        onSubmit: async () => true,
        onCancel: () => undefined,
      }),
    );
  }

  it('标题「复制角色」+ 来源提示（不是「编辑角色」）', () => {
    const html = copyFormHtml();
    expect(html).toContain('>复制角色<');
    expect(html).toContain('根据角色「Reviewer」复制');
    expect(html).not.toContain('>编辑角色<');
    // 普通编辑表单不受影响（无 copyOf）
    const editHtml = render(React.createElement(RoleForm, { t: tr(), models: CATALOG, initial: source, onSubmit: async () => true, onCancel: () => undefined }));
    expect(editHtml).toContain('>编辑角色<');
    expect(editHtml).not.toContain('复制角色');
  });

  it('字段全部预填：名字是副本名、描述/提示词/模型/推理强度/sort 都在（角色表单无生命周期字段）', () => {
    const html = copyFormHtml();
    expect(html).toContain('value="Reviewer-副本"');
    expect(html).toContain('value="只读代码审查"');
    expect(html).toContain('>职责章程<');
    expect(html).toContain('value="deepseek"');
    expect(html).toContain('value="glm-5"');
    expect(html).toContain('value="high" selected=""'); // reasoningEffort 原样
    expect(html).toContain('value="10"'); // sort 原样
  });

  it('disabled + 显式头像/preset 的源角色也逐字段带出（角色表单不再有生命周期单选）', () => {
    const special = role({ name: 'A', avatar: 'headset', agentPreset: 'cordis', enabled: false });
    const specialTarget = roleCopyTarget(special, [special.name]);
    const html = render(
      React.createElement(RoleForm, {
        t: tr(),
        models: CATALOG,
        initial: specialTarget.initial,
        copyOf: specialTarget.copyOf.name,
        onSubmit: async () => true,
        onCancel: () => undefined,
      }),
    );
    // 绑定 preset 作为当前值追加在「继承 Lead 的组合」之后
    expect(html).toContain('value="cordis"');
    // 头像网格把源角色的显式头像选为当前项（M11 / D41）：恰好一个选项 data-selected="true"，且是 headset
    const selectedAvatarOptions = [...html.matchAll(/<label class="ta-avatar-option[^"]*" data-selected="true"[^>]*>([\s\S]*?)<\/label>/g)];
    expect(selectedAvatarOptions).toHaveLength(1);
    expect(selectedAvatarOptions[0]![1]).toContain('value="headset"');
    // M24 / D80：角色表单没有生命周期单选组（该设置只在分组里）
    expect(html).not.toContain('ta-role-lifecycle');
    expect(html).not.toContain('>生命周期<');
  });
});

describe('复制分组表单：标题 / 来源 / 成员顺序与覆盖值预填', () => {
  const source = team();
  const target = teamCopyTarget(source, [source.name]);

  function copyFormHtml(t: Translate = tr()): string {
    return render(
      React.createElement(TeamForm, {
        t,
        roles: ROLES,
        initialValues: target.initialValues,
        copyOf: target.copyOf.name,
        onSubmit: async () => true,
        onCancel: () => undefined,
      }),
    );
  }

  it('标题「复制分组」+ 来源提示 + 描述预填', () => {
    const html = copyFormHtml();
    expect(html).toContain('>复制分组<');
    expect(html).toContain('根据预分组「评审组」复制');
    expect(html).toContain('value="评审组-副本"');
    expect(html).toContain('value="代码评审阵容"');
    // 编辑态标题不变
    const editHtml = render(React.createElement(TeamForm, { t: tr(), roles: ROLES, initial: source, onSubmit: async () => true, onCancel: () => undefined }));
    expect(editHtml).toContain('>编辑预分组<');
    expect(editHtml).not.toContain('复制分组');
  });

  it('成员顺序与逐成员会话策略预填（覆盖为单任务的那行 select 选中 task，未覆盖的行选中常驻）', () => {
    const html = copyFormHtml();
    const namesAt = [...html.matchAll(/class="ta-member-name">([^<]+)</g)].map((match) => match[1]);
    expect(namesAt).toEqual(['Reviewer', 'OneShot', 'Dev']);
    expect(html).toContain('value="task" selected=""'); // Dev 的覆盖值
    // M24 / D80：未覆盖（''）在表单里按常驻回显——两行都选中 resident，不再有「跟随角色」空选项
    expect(html.match(/value="resident" selected=""/g)?.length).toBe(2);
    expect(html).not.toContain('value="" selected=""');
    expect(html).toContain('aria-label="Dev 的会话策略，当前单任务"');
    expect(html).toContain('aria-label="Reviewer 的会话策略，当前常驻"');
  });

  it('§25.4：含 disabled 角色成员的源分组 → 复制表单里该成员仍在（带「已停用」徽标与覆盖值）', () => {
    const rolesWithDisabled: Role[] = [...ROLES, role({ id: 'role-off', name: 'PausedDev', enabled: false })];
    const sourceWithDisabled = team({
      roles: [member('role-off', 'PausedDev', 0, 'task', 'resident'), member('role-a', 'Reviewer', 1, 'resident', '')],
    });
    const copyTarget = teamCopyTarget(sourceWithDisabled, [sourceWithDisabled.name]);
    const html = render(
      React.createElement(TeamForm, {
        t: tr(),
        roles: rolesWithDisabled,
        initialValues: copyTarget.initialValues,
        copyOf: copyTarget.copyOf.name,
        onSubmit: async () => true,
        onCancel: () => undefined,
      }),
    );
    const namesAt = [...html.matchAll(/class="ta-member-name">([^<]+)</g)].map((match) => match[1]);
    expect(namesAt).toEqual(['PausedDev', 'Reviewer']); // 停用成员未被过滤
    expect(html).toContain('data-disabled="true"');
    expect(html).toContain('已停用');
    // 分组级覆盖值（常驻）仍选中，成员行保留
    expect(html).toContain('aria-label="PausedDev 的会话策略，当前常驻"');
    expect(html).toContain('value="resident" selected=""');
  });
});

// ———————————————— ③ 零副作用：点复制不落库 / 取消不创建 ————————————————

describe('复制零副作用（不预建行、取消不调 create）', () => {
  it('点角色卡「复制」不发任何写请求（只是打开预填表单）', () => {
    const api: ConfigApi = {
      createRole: vi.fn(async () => ({ ok: true as const })),
      updateRole: vi.fn(async () => ({ ok: true as const })),
      deleteRole: vi.fn(async () => ({ ok: true as const, removedFromTeams: 0 })),
      createTeam: vi.fn(async () => ({ ok: true as const })),
      updateTeam: vi.fn(async () => ({ ok: true as const })),
      deleteTeam: vi.fn(async () => ({ ok: true as const })),
    };
    const tree = captureElement(() => RolesView({ t: tr(), roles: ROLES, models: CATALOG, api }));
    const copyButtons = buttons(tree, '复制');
    expect(copyButtons).toHaveLength(ROLES.length);
    for (const button of copyButtons) (button.props['onClick'] as () => void)();
    expect(api.createRole).not.toHaveBeenCalled();
    expect(api.updateRole).not.toHaveBeenCalled();
    expect(api.deleteRole).not.toHaveBeenCalled();
  });

  it('点分组卡「复制」不发任何写请求', () => {
    const api: ConfigApi = {
      createRole: vi.fn(async () => ({ ok: true as const })),
      updateRole: vi.fn(async () => ({ ok: true as const })),
      deleteRole: vi.fn(async () => ({ ok: true as const, removedFromTeams: 0 })),
      createTeam: vi.fn(async () => ({ ok: true as const })),
      updateTeam: vi.fn(async () => ({ ok: true as const })),
      deleteTeam: vi.fn(async () => ({ ok: true as const })),
    };
    const tree = captureElement(() => TeamsView({ t: tr(), roles: ROLES, teams: [team()], api }));
    const copyButtons = buttons(tree, '复制');
    expect(copyButtons).toHaveLength(1);
    (copyButtons[0]?.props['onClick'] as () => void)();
    expect(api.createTeam).not.toHaveBeenCalled();
    expect(api.updateTeam).not.toHaveBeenCalled();
  });

  it('复制角色表单：取消只调 onCancel，不提交（不创建）', () => {
    const source = role();
    const target = roleCopyTarget(source, [source.name]);
    const submitted: RoleDraft[] = [];
    const cancelled: number[] = [];
    const tree = captureElement(() =>
      RoleForm({
        t: tr(),
        models: CATALOG,
        initial: target.initial,
        copyOf: target.copyOf.name,
        onSubmit: async (draft) => {
          submitted.push(draft);
          return true;
        },
        onCancel: () => cancelled.push(1),
      }),
    );
    const cancel = buttons(tree, '取消');
    expect(cancel).toHaveLength(1);
    (cancel[0]?.props['onClick'] as () => void)();
    expect(cancelled).toHaveLength(1);
    expect(submitted).toHaveLength(0);
  });

  it('复制分组表单：取消只调 onCancel，不提交（不创建）', () => {
    const source = team();
    const target = teamCopyTarget(source, [source.name]);
    const submitted: TeamDraft[] = [];
    const cancelled: number[] = [];
    const tree = captureElement(() =>
      TeamForm({
        t: tr(),
        roles: ROLES,
        initialValues: target.initialValues,
        copyOf: target.copyOf.name,
        onSubmit: async (draft) => {
          submitted.push(draft);
          return true;
        },
        onCancel: () => cancelled.push(1),
      }),
    );
    const cancel = buttons(tree, '取消');
    expect(cancel).toHaveLength(1);
    (cancel[0]?.props['onClick'] as () => void)();
    expect(cancelled).toHaveLength(1);
    expect(submitted).toHaveLength(0);
  });

  it('复制角色表单保存（submit）提交的就是逐字段副本（create payload 直接吃源字段）', async () => {
    const source = role({ enabled: false, agentPreset: 'cordis', avatar: 'headset' });
    const target = roleCopyTarget(source, [source.name]);
    let submitted: RoleDraft | null = null;
    const tree = captureElement(() =>
      RoleForm({
        t: tr(),
        models: CATALOG,
        initial: target.initial,
        copyOf: target.copyOf.name,
        onSubmit: async (draft) => {
          submitted = draft;
          return true;
        },
        onCancel: () => undefined,
      }),
    );
    const form = collectElements(tree).find((element) => element.type === 'form');
    expect(form).toBeDefined();
    await (form?.props['onSubmit'] as (event: { preventDefault: () => void }) => Promise<void>)({ preventDefault: () => undefined });
    expect(submitted).toEqual(roleDraftFromRole(source, 'Reviewer-副本'));
  });

  it('复制分组表单保存（submit）提交成员顺序 + 覆盖值（create payload 直接吃源字段）', async () => {
    const source = team();
    const target = teamCopyTarget(source, [source.name]);
    let submitted: TeamDraft | null = null;
    const tree = captureElement(() =>
      TeamForm({
        t: tr(),
        roles: ROLES,
        initialValues: target.initialValues,
        copyOf: target.copyOf.name,
        onSubmit: async (draft) => {
          submitted = draft;
          return true;
        },
        onCancel: () => undefined,
      }),
    );
    const form = collectElements(tree).find((element) => element.type === 'form');
    expect(form).toBeDefined();
    await (form?.props['onSubmit'] as (event: { preventDefault: () => void }) => Promise<void>)({ preventDefault: () => undefined });
    // 提交的是表单值（成员顺序 + 逐成员会话策略）：'' （未覆盖）在保存时归一成显式的 resident，
    // 与下拉显示同一口径；真实覆盖值照原样带过。
    expect(submitted).toEqual({
      name: '评审组-副本',
      description: '代码评审阵容',
      prompt: '',
      flowTemplate: null,
      members: [
        { roleId: 'role-a', lifecycle: 'resident' },
        { roleId: 'role-b', lifecycle: 'resident' },
        { roleId: 'role-c', lifecycle: 'task' },
      ],
    });
  });
});

// ———————————————— ③ 端到端保存链：复制 → 保存 = POST create（Important①） ————————————————
//
// 无 DOM 渲染器（仓库不引入 jsdom）时，用「假 IO（记录请求序列 + 服务端生成的 id）」跑通
// 「复制目标 → 保存分派 → 实际 HTTP 动作」：复制态若被改成编辑语义，这里会看到 PUT 源 id 且源实体被覆盖。

/** 角色假 IO：create 由「服务端」分配新 id 并追加一行；update 按 id 覆盖既有行；requests 记录动作序列 */
function fakeRoleIo(seed: readonly Role[]): {
  roles: Role[];
  requests: string[];
  api: Pick<ConfigApi, 'createRole' | 'updateRole'>;
} {
  const roles = seed.map((item) => ({ ...item }));
  const requests: string[] = [];
  let created = 0;
  return {
    roles,
    requests,
    api: {
      createRole: async (draft: RoleDraft) => {
        created += 1;
        requests.push('POST /roles');
        roles.push({
          ...draft,
          id: `server-role-${created}`,
          createdAt: '2026-12-03T10:00:00.000Z',
          updatedAt: '2026-12-03T10:00:00.000Z',
        });
        return { ok: true as const };
      },
      updateRole: async (id: string, draft: RoleDraft) => {
        requests.push(`PUT /roles/${id}`);
        const index = roles.findIndex((item) => item.id === id);
        if (index >= 0) roles[index] = { ...(roles[index] as Role), ...draft };
        return { ok: true as const };
      },
    },
  };
}

/** 预分组假 IO 同上（成员行按提交的 members 顺序写入） */
function fakeTeamIo(seed: readonly Team[]): {
  teams: Team[];
  requests: string[];
  api: Pick<ConfigApi, 'createTeam' | 'updateTeam'>;
} {
  const teams = seed.map((item) => ({ ...item, roles: [...item.roles] }));
  const requests: string[] = [];
  let created = 0;
  return {
    teams,
    requests,
    api: {
      createTeam: async (draft: TeamDraft) => {
        created += 1;
        requests.push('POST /teams');
        teams.push({
          id: `server-team-${created}`,
          name: draft.name,
          description: draft.description,
          roles: draft.members.map((entry, index) => ({
            roleId: entry.roleId,
            name: entry.roleId,
            description: '',
            color: '',
            sort: index,
            lifecycle: entry.lifecycle === 'task' ? 'task' : 'resident',
            lifecycleOverride: entry.lifecycle,
          })),
        });
        return { ok: true as const };
      },
      updateTeam: async (id: string, draft: TeamDraft) => {
        requests.push(`PUT /teams/${id}`);
        const index = teams.findIndex((item) => item.id === id);
        if (index >= 0) {
          teams[index] = {
            ...(teams[index] as Team),
            name: draft.name,
            description: draft.description,
            roles: draft.members.map((entry, sort) => ({
              roleId: entry.roleId,
              name: entry.roleId,
              description: '',
              color: '',
              sort,
              lifecycle: entry.lifecycle === 'task' ? 'task' : 'resident',
              lifecycleOverride: entry.lifecycle,
            })),
          };
        }
        return { ok: true as const };
      },
    },
  };
}

describe('复制 → 保存整链分派（复制走 POST create，绝不对源 id 发 PUT）', () => {
  it('角色：进入复制态后保存 → 只发 POST /roles，新 id 由服务端生成、列表 +1，源角色字段零变化', async () => {
    const source = role({ id: 'role-src', name: 'Reviewer', enabled: false });
    const io = fakeRoleIo([source]);
    // 「进入复制态」= 点「复制」时视图做的那一步（roleCopyTarget → role:null + 预填初值）
    const target = roleCopyTarget(source, io.roles.map((item) => item.name));
    const draft = roleDraftFromRole(source, target.initial.name);
    const result = await submitRoleDraft(io.api, target, draft);
    expect(result.ok).toBe(true);
    // 只发生一次 create；没有对源 roleId 的 PUT/update
    expect(io.requests).toEqual(['POST /roles']);
    expect(io.roles).toHaveLength(2);
    const createdRole = io.roles.find((item) => item.id !== source.id) as Role;
    expect(createdRole.id).toBe('server-role-1'); // 新 id 由服务端（假 IO）生成
    expect(createdRole.name).toBe('Reviewer-副本');
    expect(createdRole).toMatchObject({
      description: '只读代码审查',
      prompt: '职责章程',
      provider: 'deepseek',
      model: 'glm-5',
      reasoningEffort: 'high',
      color: 'blue',
      avatar: '',
      sort: 10,
      enabled: false,
      agentPreset: '',
    });
    expect(createdRole).not.toHaveProperty('lifecycle');
    // 源实体字段零变化（若误走 update 会被副本字段覆盖）
    expect(io.roles.find((item) => item.id === source.id)).toEqual(source);
  });

  it('分组：进入复制态后保存 → 只发 POST /teams，成员照原样，源分组零变化', async () => {
    const source = team();
    const io = fakeTeamIo([source]);
    const target = teamCopyTarget(source, io.teams.map((item) => item.name));
    const draft = teamDraftFromTeam(source, target.initialValues.name);
    const result = await submitTeamDraft(io.api, target, draft);
    expect(result.ok).toBe(true);
    expect(io.requests).toEqual(['POST /teams']);
    expect(io.teams).toHaveLength(2);
    const createdTeam = io.teams.find((item) => item.id !== source.id) as Team;
    expect(createdTeam.id).toBe('server-team-1');
    expect(createdTeam.name).toBe('评审组-副本');
    expect(createdTeam.description).toBe('代码评审阵容');
    expect(createdTeam.roles.map((entry) => entry.roleId)).toEqual(['role-a', 'role-b', 'role-c']);
    expect(createdTeam.roles.map((entry) => entry.lifecycleOverride)).toEqual(['', '', 'task']);
    expect(io.teams.find((item) => item.id === source.id)).toEqual(source);
  });

  it('对照：编辑态保存走 PUT 源 id（分派器确实按目标区分，不是恒 create）', async () => {
    const source = role({ id: 'role-src', name: 'Reviewer' });
    const io = fakeRoleIo([source]);
    await submitRoleDraft(io.api, { role: source }, roleDraftFromRole(source, 'Reviewer'));
    expect(io.requests).toEqual(['PUT /roles/role-src']);
    const teamSource = team();
    const teamIo = fakeTeamIo([teamSource]);
    await submitTeamDraft(teamIo.api, { team: teamSource }, teamDraftFromTeam(teamSource, teamSource.name));
    expect(teamIo.requests).toEqual(['PUT /teams/team-1']);
  });
});

// ———————————————— ③ 视图接线静态守门 ————————————————
//
// 无 DOM 渲染器时，视图内部的 requestCopy（点按钮 → 复制态）与 submitX（保存 → 分派）只能
// 靠源码静态守门夹住：把 requestCopy 改成编辑语义（requestEdit({ role })）会让复制后保存走 PUT，
// 静态断言直接红。仓库既有同款手法（i18n 静态 t('key') 扫描 / styles 类名守卫）。

function uiViewSource(file: 'roles-view.tsx' | 'teams-view.tsx'): string {
  return fs.readFileSync(path.resolve(import.meta.dirname, '..', '..', 'plugins', 'teamagents', 'src', 'ui', file), 'utf8');
}

/** 取源码中 from 起、到下一个 to 之前的片段（函数体足够用；缺锚点即红） */
function sourceSection(source: string, from: string, to: string): string {
  const start = source.indexOf(from);
  expect(start, `缺少锚点 ${from}`).toBeGreaterThan(-1);
  const end = source.indexOf(to, start + from.length);
  expect(end, `缺少锚点 ${to}`).toBeGreaterThan(-1);
  return source.slice(start, end);
}

describe('视图接线静态守门（复制改编辑语义 / 保存绕过分派器都会红）', () => {
  it('roles-view：requestCopy 走 roleCopyTarget（新建语义），submitRole 走 submitRoleDraft', () => {
    const source = uiViewSource('roles-view.tsx');
    const copySection = sourceSection(source, 'const requestCopy', 'const submitRole');
    expect(copySection).toContain('roleCopyTarget(');
    expect(copySection).not.toContain('requestEdit({ role })'); // 复制按钮绝不复用编辑分支
    const submitSection = sourceSection(source, 'const submitRole', 'const confirmDelete');
    expect(submitSection).toContain('submitRoleDraft(');
  });

  it('teams-view：requestCopy 走 teamCopyTarget，submitTeam 走 submitTeamDraft', () => {
    const source = uiViewSource('teams-view.tsx');
    const copySection = sourceSection(source, 'const requestCopy', 'const submitTeam');
    expect(copySection).toContain('teamCopyTarget(');
    expect(copySection).not.toContain('requestEdit({ team })');
    const submitSection = sourceSection(source, 'const submitTeam', 'const confirmDelete');
    expect(submitSection).toContain('submitTeamDraft(');
  });
});

// ———————————————— ③ Host / Client 名字规则交叉一致（§25.2） ————————————————

/** 新库（内存）+ 全量迁移（与 duplicate.test.ts 同一入口） */
function openMemoryDb(): NodeSqliteDb {
  const db = new NodeSqliteDb(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  migrateSchema(db);
  return db;
}

function makeIdGen(): IdGen {
  let n = 0;
  let tick = 0;
  return {
    roleId: () => `role-cross${(n += 1)}`,
    teamId: () => `team-cross${(n += 1)}`,
    now: () => `2026-12-03T10:00:${String((tick += 1)).padStart(2, '0')}.000Z`,
  };
}

describe('Host / Client 自动名交叉一致（§25.2 / 裁决 R2：角色与分组统一 NOCASE，两边逐字相同）', () => {
  it('角色：同名与 NOCASE 冲突下，Client nextCopyName 与 Host duplicateRole 的自动名逐例一致', () => {
    const db = openMemoryDb();
    try {
      const gen = makeIdGen();
      const source = createRole(db, { name: 'reviewer' }, gen);
      // 大小写不同的既有副本名：Host 按 NOCASE 视为占用
      createRole(db, { name: 'REVIEWER-副本' }, gen);
      const taken = ['reviewer', 'REVIEWER-副本'];
      const duplicate = duplicateRole(db, { sourceId: source.id }, gen);
      expect(duplicate).toBeDefined();
      expect(duplicate?.name).toBe(nextCopyName('reviewer', taken));
      expect(duplicate?.name).toBe('reviewer-副本2');
    } finally {
      db.close();
    }
  });

  it('分组：同一套 NOCASE 口径（`X-副本` 占用 → `x-副本2`；源名大小写变体 `X` 不挡首候选）', () => {
    const db = openMemoryDb();
    try {
      const gen = makeIdGen();
      // 场景 1：源名的大小写变体共存（分组名无唯一约束）→ 首候选 `x-副本` 不被 `X` 挡住
      const lower = createTeam(db, { name: 'x' }, gen);
      createTeam(db, { name: 'X' }, gen);
      const firstDup = duplicateTeam(db, { sourceId: lower.id }, gen);
      expect(firstDup).toBeDefined();
      expect(firstDup?.name).toBe(nextTeamCopyName('x', ['x', 'X']));
      expect(firstDup?.name).toBe('x-副本');

      // 场景 2：大小写不同的既有副本名 → Host NOCASE 视为占用，与 Client 预填名逐字一致
      const teamLower = createTeam(db, { name: 'team' }, gen);
      createTeam(db, { name: 'TEAM-副本' }, gen);
      const taken = ['team', 'TEAM-副本'];
      const secondDup = duplicateTeam(db, { sourceId: teamLower.id }, gen);
      expect(secondDup).toBeDefined();
      expect(secondDup?.name).toBe(nextTeamCopyName('team', taken));
      expect(secondDup?.name).toBe('team-副本2');
      // 角色侧同输入同口径（不再有「角色 NOCASE / 分组字面」两种口径）
      expect(nextCopyName('team', taken)).toBe(nextTeamCopyName('team', taken));
    } finally {
      db.close();
    }
  });
});

// ———————————————— ④ i18n：新增 key 的 zh/en 对齐 ————————————————

describe('M15 客户端新增文案（zh/en 双字典）', () => {
  it('按钮 / 标题 / 来源提示的静态 key 两侧都有且非空', () => {
    const keys = ['roles.copy', 'roles.copy.title', 'roles.copy.source', 'teams.copy', 'teams.copy.title', 'teams.copy.source'];
    for (const key of keys) {
      expect(TEXTS.zh[key]?.trim(), `zh:${key}`).not.toBe('');
      expect(TEXTS.en[key]?.trim(), `en:${key}`).not.toBe('');
    }
    expect(TEXTS.zh['roles.copy.title']).toBe('复制角色');
    expect(TEXTS.en['roles.copy.title']).toBe('Duplicate role');
    expect(TEXTS.zh['teams.copy.title']).toBe('复制分组');
    expect(TEXTS.en['teams.copy.title']).toBe('Duplicate team');
  });

  it('来源提示的占位符插值：角色名 / 分组名各自落到文案里（且说明「保存才创建」）', () => {
    expect(interpolate(TEXTS.zh['roles.copy.source'] ?? '', { name: 'Reviewer' })).toContain('「Reviewer」');
    expect(interpolate(TEXTS.zh['roles.copy.source'] ?? '', { name: 'Reviewer' })).toContain('保存后才创建');
    expect(interpolate(TEXTS.en['teams.copy.source'] ?? '', { name: 'Review Team' })).toContain('Review Team');
    expect(interpolate(TEXTS.en['roles.copy.source'] ?? '', { name: 'Reviewer' })).toContain('only after you save');
  });
});
