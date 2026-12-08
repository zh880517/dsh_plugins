// M24 / D80（设计 §31.2）：预分组里的「会话策略」收敛为**两态**——常驻（缺省）/ 单任务。
//
// 本文件由 M13 的「三态（跟随角色 / 单任务 / 常驻）」改写而来（文件名沿用 teams-view-lifecycle.test.ts，
// 便于对照旧用例）。核心变化：角色库不再提供生命周期默认值，`''` 的语义从「跟随角色」变成
// 「未覆盖（按常驻生效）」；**表单状态只持有两态 `'resident'` / `'task'`**——旧数据 `''` / 缺字段
// 在 teamFormValues 装载时归一成 `'resident'`，比较与提交也先归一（`teamDraftOf` 恒写显式
// `'resident'` / `'task'`，不再把 `''` 写进请求体）。下拉只列两态；成员行删掉「角色默认：…」「已覆盖」
// 两套派生展示；卡片计数从「N 名成员覆盖会话策略」改成「N 名单任务成员」。覆盖：
// ① 纯逻辑——覆盖值/生效值归一（不再读角色库默认值）、表单初值/脏检查、提交 payload；
// ② 变更路径——切换策略 / 加人 / 减人的纯函数 + select onChange 接线；
// ③ 渲染——成员行两态下拉 + 副标题、候选下拉只显示角色名、卡片单任务计数与色点 title；
// ④ i18n 与样式护栏——新两态文案 zh/en 对齐、已删 key 两侧都不再残留。
// 手法同 panel-render.test.ts：renderToStaticMarkup + 真字典 t，不引入 jsdom。
// 注意：vitest 只收 *.test.ts（不收 .tsx），JSX 一律用 React.createElement。
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import type { Role, Team, TeamRoleEntry } from '../../plugins/teamagents/src/db.js';
import { TEXTS, interpolate, type Translate } from '../../plugins/teamagents/src/ui/i18n.js';
import * as logic from '../../plugins/teamagents/src/ui/logic.js';
import {
  addTeamMember,
  isTeamFormDirty,
  lifecycleSelectValue,
  memberEffectiveLifecycle,
  memberLifecycleHint,
  memberLifecycleLabel,
  memberLifecycleOverride,
  moveMember,
  normalizeLifecycleOverride,
  removeTeamMember,
  teamDraftOf,
  teamFormValues,
  teamLifecycleOverrideOptions,
  withMemberLifecycle,
  type ConfigApi,
  type TeamDraft,
  type TeamLifecycleOverride,
} from '../../plugins/teamagents/src/ui/logic.js';
import { TeamForm, TeamsView, applyMemberLifecycleChange } from '../../plugins/teamagents/src/ui/teams-view.js';

function tr(locale: 'zh' | 'en' = 'zh'): Translate {
  return (key, params) => interpolate(TEXTS[locale][key] ?? key, params);
}

/** M24：角色不再有 lifecycle（角色只描述「是谁、怎么干活」） */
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

/**
 * 成员条目构造器：`lifecycle` 是**生效值**（服务端给），`lifecycleOverride` 是覆盖值（`''` = 未覆盖）。
 * M24 起客户端只读覆盖值派生，生效值仅供 Host 侧展示口径参考。
 */
type MemberEntry = TeamRoleEntry;

function member(
  roleId: string,
  name: string,
  sort: number,
  lifecycle: MemberEntry['lifecycle'] = 'resident',
  lifecycleOverride: TeamLifecycleOverride = '',
  color = 'blue',
): MemberEntry {
  return { roleId, name, description: '', color, sort, lifecycle, lifecycleOverride };
}

function team(overrides: Partial<Team> = {}): Team {
  return {
    id: 'team-1',
    name: '评审组',
    description: '代码评审阵容',
    roles: [member('role-a', 'Reviewer', 0, 'resident', ''), member('role-b', 'OneShot', 1, 'resident', '')],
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

/** 按成员行切段（静态标记里 <li class="ta-member" …>；切到下一个成员行前）。
 *  第 0 段是表单头部（M26 起含流程角色勾选区，也会出现角色名），跳过以免误命中。 */
function memberRow(html: string, name: string): string {
  const segments = html.split('class="ta-member"').slice(1);
  const hit = segments.find((segment) => segment.includes(`>${name}<`));
  expect(hit, name).toBeDefined();
  return hit!;
}

// ———————————————— ① 读形状归一与旧后端降级 ————————————————

describe('lifecycleOverride 读形状归一（M13 取值域不变，M24 语义收口）', () => {
  it('normalizeLifecycleOverride：只认三态字面量，缺字段/脏值降级为「未覆盖」', () => {
    expect(normalizeLifecycleOverride('')).toBe('');
    expect(normalizeLifecycleOverride('task')).toBe('task');
    expect(normalizeLifecycleOverride('resident')).toBe('resident');
    // 旧后端缺字段 / null / 历史脏值 / 大小写不匹配 → 未覆盖
    expect(normalizeLifecycleOverride(undefined)).toBe('');
    expect(normalizeLifecycleOverride(null)).toBe('');
    expect(normalizeLifecycleOverride('TASK')).toBe('');
    expect(normalizeLifecycleOverride('none')).toBe('');
  });

  it('normalizeMemberLifecycle 已随「生效值不参与展示」移除（logic 不再导出该函数）', () => {
    // M24 / D80：生效策略只看覆盖值（memberEffectiveLifecycle），不再需要「生效值归一」这个独立口径；
    // 该函数已删除，防止有人把「服务端生效值」重新接进展示链。
    const source = fs.readFileSync(new URL('../../plugins/teamagents/src/ui/logic.ts', import.meta.url), 'utf8');
    expect(source).not.toContain('export function normalizeMemberLifecycle');
  });

  it('memberLifecycleOverride：旧数据（只有 roleId，无 lifecycleOverride）→ 全部按「未覆盖」', () => {
    // 旧后端 GET /teams 的成员条目形状（没有 lifecycleOverride，甚至可能没有 lifecycle）
    expect(memberLifecycleOverride({ roleId: 'role-a' })).toBe('');
    expect(memberLifecycleOverride({ roleId: 'role-a', lifecycle: 'task' })).toBe('');
    expect(memberLifecycleOverride({ roleId: 'role-a', lifecycleOverride: 'resident' })).toBe('resident');
  });

  it('memberEffectiveLifecycle：覆盖优先，否则常驻——**不再**读角色库/服务端生效值（M24）', () => {
    // 关键收口：只有生效值、没有覆盖值的旧条目按常驻（旧角色库的 task 默认值不再生效）
    expect(memberEffectiveLifecycle({ roleId: 'r', lifecycle: 'task' })).toBe('resident');
    expect(memberEffectiveLifecycle({ roleId: 'r', lifecycle: 'resident' })).toBe('resident');
    expect(memberEffectiveLifecycle({ roleId: 'r' })).toBe('resident');
    // 覆盖值优先
    expect(memberEffectiveLifecycle({ roleId: 'r', lifecycle: 'task', lifecycleOverride: 'task' })).toBe('task');
    expect(memberEffectiveLifecycle({ roleId: 'r', lifecycle: 'task', lifecycleOverride: 'resident' })).toBe('resident');
    expect(memberEffectiveLifecycle({ roleId: 'r', lifecycleOverride: 'task' })).toBe('task');
    // 脏覆盖值 → 未覆盖 → 常驻
    expect(memberEffectiveLifecycle({ roleId: 'r', lifecycleOverride: 'weird' })).toBe('resident');
  });

  it('lifecycleSelectValue：空串 / resident / 脏值 → resident；task → task（下拉回显口径）', () => {
    expect(lifecycleSelectValue('')).toBe('resident');
    expect(lifecycleSelectValue('resident')).toBe('resident');
    expect(lifecycleSelectValue('task')).toBe('task');
    expect(lifecycleSelectValue('weird' as TeamLifecycleOverride)).toBe('resident');
    expect(lifecycleSelectValue(null as unknown as TeamLifecycleOverride)).toBe('resident');
  });

  it('角色库默认值相关的派生函数已移除（roleDefaultLifecycle / roleCandidateLabel 不再导出）', () => {
    expect('roleDefaultLifecycle' in logic).toBe(false);
    expect('roleCandidateLabel' in logic).toBe(false);
    // 角色生命周期那套（表单 radio 选项）也一并删掉
    expect('ROLE_LIFECYCLES' in logic).toBe(false);
    expect('lifecycleOptions' in logic).toBe(false);
    expect('lifecycleLabel' in logic).toBe(false);
  });
});

// ———————————————— ① 初值 / 脏检查 ————————————————

describe('teamFormValues：成员覆盖策略随初值带出（旧数据空串归一成常驻）', () => {
  it('读 API 的 lifecycleOverride 逐人带出；旧数据空串 / 缺字段 → 装载即归一成 resident', () => {
    const values = teamFormValues(
      team({
        roles: [
          member('role-a', 'Reviewer', 0, 'resident', 'task'),
          member('role-b', 'OneShot', 1, 'task', ''),
          member('role-c', 'Dev', 2, 'resident', 'resident'),
        ],
      }),
    );
    expect(values.memberIds).toEqual(['role-a', 'role-b', 'role-c']);
    // M24 / D80：表单状态只持有两态——'' （未覆盖）在装载时按常驻归一，不进 state
    expect(values.memberLifecycles).toEqual({ 'role-a': 'task', 'role-b': 'resident', 'role-c': 'resident' });
    expect(Object.values(values.memberLifecycles).every((value) => value === 'resident' || value === 'task')).toBe(true);

    // 旧后端：成员条目只有 roleId/name/lifecycle（无 lifecycleOverride）→ 未覆盖 → resident。
    // 注意服务端生效值仍是 task：M24 起客户端只认覆盖值，不跟角色库/旧默认值走。
    const legacy = teamFormValues(
      team({ roles: [{ roleId: 'role-a', name: 'Reviewer', description: '', color: 'blue', sort: 0, lifecycle: 'task' }] }),
    );
    expect(legacy.memberLifecycles).toEqual({ 'role-a': 'resident' });

    // 历史脏覆盖值同样归一到常驻（下拉里只有两态，不能出现第三态）
    const dirty = teamFormValues(
      team({ roles: [member('role-a', 'Reviewer', 0, 'resident', 'weird' as TeamLifecycleOverride)] }),
    );
    expect(dirty.memberLifecycles).toEqual({ 'role-a': 'resident' });
  });

  it('新建表单：无成员、无覆盖值、无团队约定、无流程', () => {
    // M16：prompt 是 M16 字段，缺省空串（'' = 不注入，§26.5）
    // M26：flowRoles 空数组 + flowRequireReview false（空角色 = 无流程）
    expect(teamFormValues(null)).toEqual({
      name: '',
      description: '',
      prompt: '',
      memberIds: [],
      memberLifecycles: {},
      flowRoles: [],
      flowRequireReview: false,
    });
    expect(teamFormValues(undefined)).toEqual({
      name: '',
      description: '',
      prompt: '',
      memberIds: [],
      memberLifecycles: {},
      flowRoles: [],
      flowRequireReview: false,
    });
  });
});

describe('isTeamFormDirty：只改成员会话策略才算未保存修改（旧值不再假脏）', () => {
  const initial = team({
    roles: [member('role-a', 'Reviewer', 0, 'resident', ''), member('role-b', 'Dev', 1, 'resident', '')],
  });

  it('初值不脏；旧值空串与 resident 视为同一策略（不假脏）；换成单任务才算脏', () => {
    const base = teamFormValues(initial);
    // 旧数据（无覆盖）装载后全是 resident
    expect(base.memberLifecycles).toEqual({ 'role-a': 'resident', 'role-b': 'resident' });
    expect(isTeamFormDirty(initial, base)).toBe(false);
    // 只改一个人的策略（常驻 → 单任务）
    expect(isTeamFormDirty(initial, { ...base, memberLifecycles: { ...base.memberLifecycles, 'role-a': 'task' } })).toBe(true);
    // 旧值 '' 与 'resident' 是同一策略 → 不算改动（归一前的「假脏」场景）
    expect(isTeamFormDirty(initial, { ...base, memberLifecycles: { ...base.memberLifecycles, 'role-b': '' } })).toBe(false);
    // 单任务 → 常驻 是真改动
    const withTask = teamFormValues(
      team({ roles: [member('role-a', 'Reviewer', 0, 'resident', ''), member('role-b', 'Dev', 1, 'resident', 'task')] }),
    );
    expect(isTeamFormDirty(initial, { ...base, memberLifecycles: { ...withTask.memberLifecycles } })).toBe(true);
    // 顺序 / 名称 / 描述
    expect(isTeamFormDirty(initial, { ...base, memberIds: ['role-b', 'role-a'] })).toBe(true);
    expect(isTeamFormDirty(initial, { ...base, name: 'x' })).toBe(true);
    expect(isTeamFormDirty(initial, { ...base, description: 'x' })).toBe(true);
  });

  it('移除成员本身算改动（成员集合变化），清掉其覆盖值也仍是改动', () => {
    const withTask = team({
      roles: [member('role-a', 'Reviewer', 0, 'resident', ''), member('role-b', 'Dev', 1, 'resident', 'task')],
    });
    const base = teamFormValues(withTask);
    expect(base.memberLifecycles).toEqual({ 'role-a': 'resident', 'role-b': 'task' });
    // 移除 role-b（连带删掉它的覆盖值）→ memberIds 变短 = 脏
    expect(isTeamFormDirty(withTask, { ...base, memberIds: ['role-a'], memberLifecycles: { 'role-a': 'resident' } })).toBe(true);
    // 成员集合没变、只把 role-b 从单任务改回常驻 = 脏（策略真的变了）
    expect(
      isTeamFormDirty(withTask, { ...base, memberLifecycles: { 'role-a': 'resident', 'role-b': 'resident' } }),
    ).toBe(true);
  });

  it('成员集合与顺序都没变时，已不在名册的残留覆盖值键不参与比较（不把表单标脏）', () => {
    const base = teamFormValues(initial);
    // 名册仍是 role-a/role-b、覆盖值与初值一致，只多了一个不属于当前成员的 role-x 键 → 不脏
    // （删除成员时 removeTeamMember 会清键；这里锁住「残留键无害」的防御语义）
    expect(
      isTeamFormDirty(initial, {
        ...base,
        memberLifecycles: { ...base.memberLifecycles, 'role-x': 'task' },
      }),
    ).toBe(false);
  });
});

// ———————————————— ① 提交 payload 形状 ————————————————

describe('teamDraftOf：保存 payload = members: [{roleId, lifecycle}]', () => {
  it('逐成员输出 roleId + 覆盖值；顺序即成员顺序；不再发 roleIds；M16 起带 prompt', () => {
    const draft = teamDraftOf({
      name: '评审组',
      description: '代码评审阵容',
      prompt: '每轮先出简报再交接',
      memberIds: ['role-b', 'role-a'],
      memberLifecycles: { 'role-a': 'task', 'role-b': 'resident' },
      flowRoles: [],
      flowRequireReview: false,
    });
    expect(draft).toEqual({
      name: '评审组',
      description: '代码评审阵容',
      prompt: '每轮先出简报再交接',
      // M26：无流程分组 → flowTemplate null（不是空数组）
      flowTemplate: null,
      members: [
        { roleId: 'role-b', lifecycle: 'resident' },
        { roleId: 'role-a', lifecycle: 'task' },
      ],
    });
    // 字段集合显式锁死（服务端只认 members 这一种写形状；M26 起多 flowTemplate）
    expect(Object.keys(draft).sort()).toEqual(['description', 'flowTemplate', 'members', 'name', 'prompt']);
    expect(draft).not.toHaveProperty('roleIds');
    expect(Object.keys(draft.members[0]!).sort()).toEqual(['lifecycle', 'roleId']);
  });

  it('提交恒为两态：缺值 / 旧值空串 / 脏值都由 teamDraftOf 归一成显式 resident（设计 §31.2）', () => {
    const draftOf = (memberLifecycles: Record<string, TeamLifecycleOverride>) =>
      teamDraftOf({ name: 't', description: '', prompt: '', memberIds: ['role-a'], memberLifecycles, flowRoles: [], flowRequireReview: false });
    // 缺覆盖值 / 旧值空串 → 显式 resident（不再把 '' 写进请求体）
    expect(draftOf({}).members).toEqual([{ roleId: 'role-a', lifecycle: 'resident' }]);
    expect(draftOf({ 'role-a': '' }).members).toEqual([{ roleId: 'role-a', lifecycle: 'resident' }]);
    expect(draftOf({ 'role-a': 'resident' }).members).toEqual([{ roleId: 'role-a', lifecycle: 'resident' }]);
    expect(draftOf({ 'role-a': 'task' }).members).toEqual([{ roleId: 'role-a', lifecycle: 'task' }]);
    // 脏值同样收敛成常驻：请求体只出现 resident / task 两个字面量
    expect(draftOf({ 'role-a': 'weird' as TeamLifecycleOverride }).members).toEqual([
      { roleId: 'role-a', lifecycle: 'resident' },
    ]);
  });

  it('上移/下移后的顺序原样进 payload（成员顺序不被两态控件破坏）', () => {
    const moved = moveMember(['role-a', 'role-b', 'role-c'], 0, 1);
    const draft = teamDraftOf({ name: 't', description: '', prompt: '', memberIds: moved, memberLifecycles: {}, flowRoles: [], flowRequireReview: false });
    expect(draft.members.map((entry) => entry.roleId)).toEqual(['role-b', 'role-a', 'role-c']);
    // 同一成员不会重复（memberIds 由有序数组维护）
    expect(new Set(draft.members.map((entry) => entry.roleId)).size).toBe(draft.members.length);
  });
});

// ———————————————— ② 变更路径：切换策略 / 加人 / 减人（M1） ————————————————
//
// 无 DOM 渲染器：把成员行的 onChange、加人、减人规则抽成纯函数直测，再用 teamDraftOf
// 断言「变更 → 提交 payload」的语义（审查要求的最低价路径，不引入 jsdom）。

describe('成员选择状态变更的纯函数路径（M1）', () => {
  // M24：选择状态也只持有两态（旧数据在装载/切换时都已归一，不再有 ''）
  const base = {
    memberIds: ['role-a', 'role-b'],
    memberLifecycles: { 'role-a': 'resident', 'role-b': 'resident' },
  } as const;

  it('withMemberLifecycle：切换覆盖值并归一成两态；返回新对象、不改入参', () => {
    const next = withMemberLifecycle(base, 'role-a', 'task');
    expect(next.memberLifecycles).toEqual({ 'role-a': 'task', 'role-b': 'resident' });
    expect(next.memberIds).toEqual(['role-a', 'role-b']); // 顺序不受策略切换影响
    // 参数未被改动（React 之外直接调用也安全）
    expect(base.memberLifecycles).toEqual({ 'role-a': 'resident', 'role-b': 'resident' });

    // 脏值/非法值（含空串）一律收敛为常驻——状态里不允许出现第三态
    expect(withMemberLifecycle(base, 'role-b', 'bogus').memberLifecycles['role-b']).toBe('resident');
    expect(withMemberLifecycle(base, 'role-b', null).memberLifecycles['role-b']).toBe('resident');
    expect(withMemberLifecycle(base, 'role-b', '').memberLifecycles['role-b']).toBe('resident');
    expect(withMemberLifecycle(base, 'role-b', 123).memberLifecycles['role-b']).toBe('resident');
    // task ↔ resident 双向切换
    expect(withMemberLifecycle(base, 'role-b', 'task').memberLifecycles['role-b']).toBe('task');
    expect(withMemberLifecycle(withMemberLifecycle(base, 'role-b', 'task'), 'role-b', 'resident').memberLifecycles['role-b']).toBe(
      'resident',
    );
  });

  it('addTeamMember：追加末尾、覆盖值重置为常驻（清残留）、空 id/重复 no-op', () => {
    // role-c 之前被移除过、残留了 task 覆盖值 → 重新加入必须回到「常驻」
    const withResidual = { ...base, memberLifecycles: { 'role-a': 'resident', 'role-b': 'resident', 'role-c': 'task' } };
    const added = addTeamMember(withResidual, 'role-c');
    expect(added.memberIds).toEqual(['role-a', 'role-b', 'role-c']);
    expect(added.memberLifecycles['role-c']).toBe('resident');
    expect(added.memberLifecycles['role-b']).toBe('resident'); // 其它成员覆盖值不动

    // 重复加入 / 空 id → 原样返回（去重，不新增成员）
    expect(addTeamMember(base, 'role-a')).toEqual({
      memberIds: ['role-a', 'role-b'],
      memberLifecycles: { 'role-a': 'resident', 'role-b': 'resident' },
    });
    expect(addTeamMember(base, '')).toEqual({
      memberIds: ['role-a', 'role-b'],
      memberLifecycles: { 'role-a': 'resident', 'role-b': 'resident' },
    });
    expect(base.memberIds).toEqual(['role-a', 'role-b']);
  });

  it('removeTeamMember：连带删除该成员的覆盖值；其它成员与顺序不变；未知 id no-op', () => {
    const removed = removeTeamMember(base, 'role-b');
    expect(removed.memberIds).toEqual(['role-a']);
    expect(removed.memberLifecycles).toEqual({ 'role-a': 'resident' }); // role-b 的策略一并清掉
    expect(base.memberLifecycles).toEqual({ 'role-a': 'resident', 'role-b': 'resident' }); // 入参未改

    expect(removeTeamMember(base, 'role-x')).toEqual({
      memberIds: ['role-a', 'role-b'],
      memberLifecycles: { 'role-a': 'resident', 'role-b': 'resident' },
    });
  });

  it('变更 → payload：切换/新增/移除后的 members 形状正确（onChange 语义的落点）', () => {
    // 1) 把 Reviewer 从常驻切成单任务（成员行 onChange 的语义）
    const switched = withMemberLifecycle(base, 'role-a', 'task');
    expect(
      teamDraftOf({ name: 't', description: '', prompt: '', memberIds: switched.memberIds, memberLifecycles: switched.memberLifecycles, flowRoles: [], flowRequireReview: false }).members,
    ).toEqual([
      { roleId: 'role-a', lifecycle: 'task' },
      { roleId: 'role-b', lifecycle: 'resident' },
    ]);

    // 2) 新增成员默认常驻，追加在末尾
    const added = addTeamMember(switched, 'role-c');
    expect(
      teamDraftOf({ name: 't', description: '', prompt: '', memberIds: added.memberIds, memberLifecycles: added.memberLifecycles, flowRoles: [], flowRequireReview: false }).members,
    ).toEqual([
      { roleId: 'role-a', lifecycle: 'task' },
      { roleId: 'role-b', lifecycle: 'resident' },
      { roleId: 'role-c', lifecycle: 'resident' },
    ]);

    // 3) 移除成员后既不出现在 payload，也不再带其覆盖值
    const removed = removeTeamMember(added, 'role-a');
    expect(
      teamDraftOf({ name: 't', description: '', prompt: '', memberIds: removed.memberIds, memberLifecycles: removed.memberLifecycles, flowRoles: [], flowRequireReview: false }).members,
    ).toEqual([
      { roleId: 'role-b', lifecycle: 'resident' },
      { roleId: 'role-c', lifecycle: 'resident' },
    ]);
    expect(removed.memberLifecycles).not.toHaveProperty('role-a');
  });
});

// ———————————————— ② F3：select onChange 接线（组件层 handler 直调） ————————————————
//
// 仓库无 DOM 渲染器：用组件层导出的 applyMemberLifecycleChange（TeamForm 的 select.onChange
// 实际调用的同一个函数）直调，沿「事件 raw 值 → 归一 → 组件状态 → teamDraftOf payload」整链断言；
// 另用元素树静态断言「渲染出的每个成员 select 都挂了 onChange」，接线被删会红。

describe('F3：成员策略 select 的 onChange 接线（切换 → 状态 → payload 整链）', () => {
  /** 模拟组件内「事件 → 两个 useState → values」的落点（初值取自 teamFormValues，与 TeamForm useState 同源） */
  function applyChange(initial: Team, roleId: string, rawValue: unknown) {
    const base = teamFormValues(initial);
    const next = applyMemberLifecycleChange(
      { memberIds: base.memberIds, memberLifecycles: base.memberLifecycles },
      roleId,
      rawValue,
    );
    const values = {
      name: base.name,
      description: base.description,
      // M16：团队约定同样进表单 values（副本/编辑态都带）
      prompt: base.prompt,
      memberIds: next.memberIds,
      memberLifecycles: next.memberLifecycles,
      // M26：流程声明同样进表单 values（换成员策略不影响流程）
      flowRoles: base.flowRoles,
      flowRequireReview: base.flowRequireReview,
    };
    return { base, next, values, draft: teamDraftOf(values), dirty: isTeamFormDirty(initial, values) };
  }

  it('方向 1「常驻 → 单任务」：onChange 直调后组件状态与提交 payload 都变成 task', () => {
    const changed = applyChange(FORM_TEAM, 'role-a', 'task');
    // 状态：两态策略落库（两个 useState 的合并状态）
    expect(changed.next.memberLifecycles['role-a']).toBe('task');
    expect(changed.values.memberLifecycles['role-a']).toBe('task');
    // 表单变脏（父层据此弹「放弃修改？」）
    expect(changed.dirty).toBe(true);
    // 提交 payload 同步变化（未改动的成员由 teamDraftOf 归一成显式 resident）
    expect(changed.draft.members).toEqual([
      { roleId: 'role-a', lifecycle: 'task' },
      { roleId: 'role-b', lifecycle: 'resident' },
      { roleId: 'role-c', lifecycle: 'task' },
    ]);
  });

  it('方向 2「单任务 → 常驻」：onChange raw "resident" 落成显式常驻（payload 恒带两态字面量）', () => {
    const changed = applyChange(FORM_TEAM, 'role-c', 'resident');
    expect(changed.next.memberLifecycles['role-c']).toBe('resident');
    expect(changed.dirty).toBe(true);
    expect(changed.draft.members.map((entry) => [entry.roleId, entry.lifecycle])).toEqual([
      ['role-a', 'resident'],
      ['role-b', 'resident'],
      ['role-c', 'resident'],
    ]);
  });

  it('切回初值策略 → 不脏（空串归一成 resident，与初值同一策略，不再假脏）', () => {
    // role-a 装载后就是 resident：事件给 '' 也归一成 resident，不产生改动
    const same = applyChange(FORM_TEAM, 'role-a', '');
    expect(same.next.memberLifecycles['role-a']).toBe('resident');
    expect(same.dirty).toBe(false);
    // resident → 单任务（脏） → 再切回常驻（与初值一致，不脏）
    const task = applyChange(FORM_TEAM, 'role-a', 'task');
    expect(task.dirty).toBe(true);
    const back = applyChange(FORM_TEAM, 'role-a', 'resident');
    expect(back.dirty).toBe(false);
    expect(back.draft).toEqual(teamDraftOf(teamFormValues(FORM_TEAM)));
  });

  it('接线层把事件 raw 脏值归一成常驻（bogus / null / 数字 / 空串），不会把第三态写进 payload', () => {
    for (const raw of ['bogus', null, undefined, 123, '']) {
      const changed = applyChange(FORM_TEAM, 'role-c', raw);
      expect(changed.values.memberLifecycles['role-c'], String(raw)).toBe('resident');
      expect(changed.draft.members.find((entry) => entry.roleId === 'role-c')?.lifecycle).toBe('resident');
    }
  });

  it('切换策略不影响成员顺序（select onChange 只改策略，不动名册顺序）', () => {
    const changed = applyChange(FORM_TEAM, 'role-a', 'resident');
    expect(changed.next.memberIds).toEqual(teamFormValues(FORM_TEAM).memberIds);
    expect(changed.draft.members.map((entry) => entry.roleId)).toEqual(['role-a', 'role-b', 'role-c']);
  });
});

// ———————————————— ② 选项与文案 ————————————————

describe('两态选项与副标题文案（常驻 / 单任务）', () => {
  it('选项只有两态、顺序固定（常驻在前 = 缺省在前），zh/en 文案齐平', () => {
    expect(teamLifecycleOverrideOptions(tr())).toEqual([
      { value: 'resident', label: '常驻' },
      { value: 'task', label: '单任务' },
    ]);
    expect(teamLifecycleOverrideOptions(tr('en'))).toEqual([
      { value: 'resident', label: 'Resident' },
      { value: 'task', label: 'One-shot' },
    ]);
    // 不再有「跟随角色」选项（空串）：下拉只列两个提交值
    expect(teamLifecycleOverrideOptions(tr())).toHaveLength(2);
    expect(teamLifecycleOverrideOptions(tr()).map((option) => option.value)).not.toContain('');
  });

  it('副标题只剩两个参数：task 走 taskHint，其余（含未覆盖）走 residentHint', () => {
    // 函数元数锁死：M13 的第三个参数 roleDefault 已删（回退会在这里先红）
    expect(memberLifecycleHint.length).toBe(2);
    expect(memberLifecycleHint('', tr())).toBe('跨轮复用同一会话，保留长期上下文');
    expect(memberLifecycleHint('resident', tr())).toBe('跨轮复用同一会话，保留长期上下文');
    expect(memberLifecycleHint('task', tr())).toBe('本轮任务内复用；本轮结束退场，下一轮新会话');
    expect(memberLifecycleHint('', tr('en'))).toBe('One session reused across rounds, keeping long-term context');
    expect(memberLifecycleHint('task', tr('en'))).toBe(
      'Reused within this task round; retires when the round ends, fresh session next round',
    );
  });

  it('短标签走 team.members.lifecycle.<value>（值域只有常驻 / 单任务）', () => {
    expect(memberLifecycleLabel('resident', tr())).toBe('常驻');
    expect(memberLifecycleLabel('task', tr())).toBe('单任务');
    expect(memberLifecycleLabel('resident', tr('en'))).toBe('Resident');
    expect(memberLifecycleLabel('task', tr('en'))).toBe('One-shot');
  });
});

// ———————————————— ③ 渲染：成员行两态控件 ————————————————

const ROLES: Role[] = [
  role({ id: 'role-a', name: 'Reviewer', color: 'blue', sort: 0 }),
  role({ id: 'role-b', name: 'OneShot', color: 'amber', sort: 1 }),
  role({ id: 'role-c', name: 'Dev', color: 'green', sort: 2 }),
  role({ id: 'role-d', name: 'QA', color: 'red', sort: 3 }),
];

/**
 * 表单初值：role-a / role-b 的覆盖值在库里是空串（旧数据），装载后归一成 resident；
 * role-c 显式单任务。role-b 的服务端生效值故意留 task，验证客户端不读它。
 */
const FORM_TEAM = team({
  roles: [
    member('role-a', 'Reviewer', 0, 'resident', ''),
    member('role-b', 'OneShot', 1, 'task', ''),
    member('role-c', 'Dev', 2, 'resident', 'task'),
  ],
});

function renderForm(t: Translate = tr(), initial: Team = FORM_TEAM): string {
  return render(React.createElement(TeamForm, { t, roles: ROLES, initial, onSubmit: async () => true, onCancel: () => undefined }));
}

describe('预分组表单：成员行两态「会话策略」控件（M24）', () => {
  it('每个成员行都有一个两态下拉（常驻 / 单任务）+ 含生效值的可读 aria-label', () => {
    const html = renderForm();
    expect(html.match(/class="ta-select ta-select-mini"/g)?.length).toBe(3);
    // M2：aria-label 带成员名 + 生效策略（读屏在选中项之外也能感知逐人策略）
    expect(html).toContain('aria-label="Reviewer 的会话策略，当前常驻"');
    // role-b 服务端生效值是 task，但覆盖值为空 → 装载归一成常驻（M24：不再跟角色库走）
    expect(html).toContain('aria-label="OneShot 的会话策略，当前常驻"');
    expect(html).toContain('aria-label="Dev 的会话策略，当前单任务"');
    // 选项两态、常驻在前
    expect(html.match(/<option value="resident"/g)?.length).toBe(3);
    expect(html.match(/<option value="task"/g)?.length).toBe(3);
    // 成员行的下拉里不再有「跟随角色」空值项（添加候选下拉的 placeholder 不受影响）
    const lifecycleSelects = [...html.matchAll(/<select class="ta-select ta-select-mini"[\s\S]*?<\/select>/g)].map(
      (match) => match[0],
    );
    expect(lifecycleSelects).toHaveLength(3);
    for (const select of lifecycleSelects) {
      expect(select).not.toContain('<option value=""');
    }
    // 控件标题与区块 hint 也在（新文案讲常驻 / 单任务语义）
    expect(html).toContain('>会话策略<');
    expect(html).toContain('常驻：跨轮一直复用同一会话；单任务：');
  });

  it('旧数据空串装载后按常驻回显：选中 resident、副标题走 residentHint、不带「已覆盖」徽标', () => {
    const html = renderForm();
    const reviewer = memberRow(html, 'Reviewer');
    expect(reviewer).toContain('data-lifecycle="resident"');
    expect(reviewer).toContain('value="resident" selected=""');
    expect(reviewer).toContain('>常驻</option><option value="task">单任务</option>');
    expect(reviewer).toContain('跨轮复用同一会话，保留长期上下文');
    expect(reviewer).not.toContain('已覆盖');
    expect(reviewer).not.toContain('跟随角色');
    expect(reviewer).not.toContain('角色默认：');
    // 旧字段 data-lifecycle-override 已删（三态派生展示的样式钩子）
    expect(html).not.toContain('data-lifecycle-override');

    const oneShot = memberRow(html, 'OneShot');
    expect(oneShot).toContain('value="resident" selected=""');
    expect(oneShot).toContain('data-lifecycle="resident"');
    // M24：角色库默认 task 的旧数据也不再显示「角色默认：单任务」徽标
    expect(oneShot).not.toContain('角色默认');
    expect(oneShot).not.toContain('data-source="role-default"');
    expect(oneShot).not.toContain('一次性');
  });

  it('显式单任务的行：选中 task、副标题说明本轮结束退场、data-lifecycle=task', () => {
    const html = renderForm();
    const dev = memberRow(html, 'Dev');
    expect(dev).toContain('value="task" selected=""');
    expect(dev).toContain('本轮任务内复用；本轮结束退场，下一轮新会话');
    expect(dev).toContain('data-lifecycle="task"');
    // 两态后不再有「已覆盖」徽标（常驻/单任务都是本分组的正式设置）
    expect(dev).not.toContain('data-kind="override"');
    expect(dev).not.toContain('已覆盖');
  });

  it('候选下拉只显示角色名（不再带角色库默认策略）', () => {
    const html = renderForm();
    // QA 未加入分组 → 候选只有名字，没有「（角色默认：…）」后缀
    expect(html).toContain('<option value="role-d">QA</option>');
    expect(html).not.toContain('角色默认');
    expect(html).not.toContain('QA（');
    expect(html).not.toContain('QA (');
  });

  it('英文界面：两态控件与副标题走 en 字典，旧的「跟随角色 / 已覆盖」文案不出现', () => {
    const html = renderForm(tr('en'));
    expect(html).toContain('Session policy');
    expect(html).toContain('<option value="resident" selected="">Resident</option>');
    expect(html).toContain('<option value="task">One-shot</option>');
    expect(html).toContain('One session reused across rounds, keeping long-term context');
    expect(html).toContain('Reused within this task round; retires when the round ends, fresh session next round');
    expect(html).not.toContain('Follow role');
    expect(html).not.toContain('Role default');
    expect(html).not.toContain('Overridden');
    expect(html).not.toContain('会话策略');
  });
});

// ———————————————— ② F3：渲染出的 select 接线存在性 ————————————————

describe('F3：渲染出的每个成员 select 都挂着 onChange（接线存在性 + 当前值绑定）', () => {
  type TreeElement = React.ReactElement<Record<string, unknown>>;

  /** 递归收集元素树（静态渲染前捕获的 TeamForm 返回值），用来断言 JSX 接线本身 */
  function collectElements(node: React.ReactNode, out: TreeElement[] = []): TreeElement[] {
    if (node === null || node === undefined) return out;
    if (typeof node === 'string' || typeof node === 'number' || typeof node === 'boolean') return out;
    if (Array.isArray(node)) {
      for (const child of node) collectElements(child as React.ReactNode, out);
      return out;
    }
    const element = node as TreeElement;
    out.push(element);
    collectElements(element.props['children'] as React.ReactNode, out);
    return out;
  }

  /** 用 Probe 手法拿到 TeamForm 的元素树（hooks 在真实渲染期执行，元素树供结构断言） */
  function captureFormTree(initial: Team): React.ReactElement {
    let captured: React.ReactElement | null = null;
    function Probe(): React.ReactElement {
      captured = TeamForm({ t: tr(), roles: ROLES, initial, onSubmit: async () => true, onCancel: () => undefined });
      return captured;
    }
    renderToStaticMarkup(React.createElement(Probe));
    if (captured === null) throw new Error('TeamForm 未被渲染');
    return captured;
  }

  function memberSelects(tree: React.ReactNode): TreeElement[] {
    return collectElements(tree).filter((element) => {
      const className = element.props['className'];
      if (typeof className !== 'string') return false;
      const tokens = className.split(/\s+/);
      return tokens.includes('ta-select') && tokens.includes('ta-select-mini');
    });
  }

  it('每个成员 select 的 onChange 都是函数（接线被删会红），value 绑定下拉回显值（两态）', () => {
    const selects = memberSelects(captureFormTree(FORM_TEAM));
    expect(selects).toHaveLength(3);
    for (const select of selects) {
      expect(typeof select.props['onChange'], String(select.props['aria-label'])).toBe('function');
    }
    const byLabel = new Map(selects.map((select) => [String(select.props['aria-label']), select]));
    // M24：value 取 lifecycleSelectValue（'' → 'resident'），不再是空串（否则下拉选中项对不上）
    expect(byLabel.get('Reviewer 的会话策略，当前常驻')?.props['value']).toBe('resident');
    expect(byLabel.get('OneShot 的会话策略，当前常驻')?.props['value']).toBe('resident');
    expect(byLabel.get('Dev 的会话策略，当前单任务')?.props['value']).toBe('task');
    // 选项只有两态（value = 提交值）
    const devOptions = collectElements(byLabel.get('Dev 的会话策略，当前单任务'))
      .filter((element) => element.type === 'option')
      .map((element) => element.props['value']);
    expect(devOptions).toEqual(['resident', 'task']);
  });
});

// ———————————————— ③ 渲染：预分组卡片上的单任务计数 ————————————————

describe('预分组列表卡片：单任务计数与色点 title（M24）', () => {
  function renderTeams(teams: readonly Team[], roles: readonly Role[], t: Translate = tr()): string {
    return render(React.createElement(TeamsView, { t, roles, teams, api: noopApi }));
  }

  it('单任务人数 > 0 时标注；色点 title 带「名字 · 生效策略」', () => {
    const html = renderTeams([FORM_TEAM], ROLES);
    expect(html).toContain('1 名单任务成员');
    expect(html).toContain('title="Reviewer · 常驻"');
    expect(html).toContain('title="OneShot · 常驻"'); // 服务端 lifecycle=task 也不影响（不读它）
    expect(html).toContain('title="Dev · 单任务"');
    // 旧的「覆盖会话策略」计数已删
    expect(html).not.toContain('名成员覆盖会话策略');
  });

  it('全员常驻 → 不显示单任务计数（缺省语义不占位）', () => {
    const plain = renderTeams([team({ roles: [member('role-a', 'Reviewer', 0, 'resident', '')] })], ROLES);
    expect(plain).not.toContain('名单任务成员');
    expect(plain).toContain('title="Reviewer · 常驻"');
  });

  it('停用成员不编入 → 也不计入单任务人数（与「N 名成员」同口径）', () => {
    const rolesWithDisabledDev = ROLES.map((entry) => (entry.id === 'role-c' ? { ...entry, enabled: false } : entry));
    const html = renderTeams([FORM_TEAM], rolesWithDisabledDev);
    expect(html).toContain('1 名已停用（开启时跳过）');
    expect(html).not.toContain('名单任务成员');
  });

  it('英文界面：单任务计数与色点 title 走 en 字典', () => {
    const html = renderTeams([FORM_TEAM], ROLES, tr('en'));
    expect(html).toContain('1 one-shot');
    expect(html).toContain('title="Dev · One-shot"');
    expect(html).not.toContain('Overridden session policies');
  });
});

// ———————————————— ④ 提交端到端：表单 state → payload ————————————————

describe('TeamForm 提交端到端：onSubmit 收到的 payload（M24 字段接线）', () => {
  type SubmitEvent = { preventDefault: () => void };
  type FormElement = React.ReactElement<{ onSubmit: (event: SubmitEvent) => Promise<void> }>;

  /**
   * 触发 TeamForm 的真实提交路径（同 roles-view-lifecycle.test.ts 的 Probe 手法）：
   * 无 hook 的探针组件在真实渲染期调用 TeamForm、留下元素树，渲染结束后调表单 onSubmit——
   * 走组件自己的闭包（校验 → setBusy → props.onSubmit(teamDraftOf(values))）。
   */
  async function submitPayload(initial: Team): Promise<TeamDraft> {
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
    const draft = submitted as TeamDraft | null;
    if (draft === null) throw new Error('onSubmit 未被调用');
    return draft;
  }

  it('编辑已有分组：members 恒为两态字面量（旧数据空串 → resident），顺序与名册一致，且不发 roleIds', async () => {
    const draft = await submitPayload(FORM_TEAM);
    expect(draft).toEqual({
      name: '评审组',
      description: '代码评审阵容',
      // M16：编辑态也会带上团队约定（此处源分组没有约定 → 空串，不会写 undefined）
      prompt: '',
      // M26：源分组没有流程声明 → 显式 null（不是漏字段/undefined）
      flowTemplate: null,
      members: [
        { roleId: 'role-a', lifecycle: 'resident' },
        { roleId: 'role-b', lifecycle: 'resident' },
        { roleId: 'role-c', lifecycle: 'task' },
      ],
    });
    expect(draft).not.toHaveProperty('roleIds');
    // 请求体里只出现两态字面量（设计 §31.2：旧数据 '' 回显常驻、保存后写成显式 resident）
    expect(draft.members.every((entry) => entry.lifecycle === 'resident' || entry.lifecycle === 'task')).toBe(true);
  });

  it('成员顺序按 team_members.sort 归一后提交（roleIds 数组乱序不影响结果）', async () => {
    const draft = await submitPayload(
      team({
        roles: [member('role-b', 'OneShot', 1, 'resident', ''), member('role-a', 'Reviewer', 0, 'resident', 'resident')],
      }),
    );
    expect(draft.members.map((entry) => entry.roleId)).toEqual(['role-a', 'role-b']);
    expect(draft.members.map((entry) => entry.lifecycle)).toEqual(['resident', 'resident']);
  });

  it('旧数据（无 lifecycleOverride）提交时全部按显式常驻（resident），不崩', async () => {
    const draft = await submitPayload(
      team({ roles: [{ roleId: 'role-a', name: 'Reviewer', description: '', color: 'blue', sort: 0, lifecycle: 'task' }] }),
    );
    expect(draft.members).toEqual([{ roleId: 'role-a', lifecycle: 'resident' }]);
  });
});

// ———————————————— ④ i18n 与样式护栏 ————————————————

describe('M24 客户端文案（zh/en 双字典）', () => {
  it('两态静态 key 两侧都有且非空', () => {
    const keys = [
      'team.members.lifecycle',
      'team.members.lifecycle.hint',
      'team.members.lifecycle.task',
      'team.members.lifecycle.resident',
      'team.members.lifecycle.taskHint',
      'team.members.lifecycle.residentHint',
      'team.members.lifecycle.aria',
      'teams.members.task',
    ];
    for (const key of keys) {
      expect(TEXTS.zh[key]?.trim(), `zh:${key}`).not.toBe('');
      expect(TEXTS.en[key]?.trim(), `en:${key}`).not.toBe('');
    }
    expect(TEXTS.zh['team.members.lifecycle.task']).toBe('单任务');
    expect(TEXTS.zh['team.members.lifecycle.resident']).toBe('常驻');
    expect(TEXTS.zh['team.members.lifecycle.taskHint']).toBe('本轮任务内复用；本轮结束退场，下一轮新会话');
    expect(TEXTS.zh['team.members.lifecycle.residentHint']).toBe('跨轮复用同一会话，保留长期上下文');
    // 卡片计数文案（M24 更正：不是「名一次性成员」，en 是 one-shot）
    expect(TEXTS.zh['teams.members.task']).toBe('{count} 名单任务成员');
    expect(TEXTS.en['teams.members.task']).toBe('{count} one-shot');
    // M2：aria-label 带生效值
    expect(TEXTS.zh['team.members.lifecycle.aria']).toContain('{current}');
    expect(TEXTS.en['team.members.lifecycle.aria']).toContain('{current}');
    // 区块 hint 讲清两种语义（常驻跨轮复用 / 单任务本轮结束退场）
    expect(TEXTS.zh['team.members.lifecycle.hint']).toContain('常驻');
    expect(TEXTS.zh['team.members.lifecycle.hint']).toContain('单任务');
    expect(TEXTS.zh['team.members.lifecycle.hint']).toContain('本轮结束');
  });

  it('三态/角色默认相关的 key 已从两侧字典删除', () => {
    const removed = [
      'team.members.lifecycle.follow',
      'team.members.lifecycle.followHint',
      'team.members.lifecycle.overridden',
      'team.members.lifecycle.overriddenHint',
      'team.members.lifecycle.roleDefault',
      'team.members.lifecycle.roleDefaultHint',
      'team.members.lifecycle.candidate',
      'teams.members.lifecycleOverridden',
      'roles.lifecycle.short.resident',
      'roles.lifecycle.short.task',
    ];
    for (const locale of ['zh', 'en'] as const) {
      for (const key of removed) {
        expect(TEXTS[locale][key], `${locale}:${key}`).toBeUndefined();
      }
    }
  });
});

describe('M24 样式护栏（styles.tsx）', () => {
  it('成员行策略块 / 迷你下拉仍有 CSS 规则，成员行允许换行', () => {
    const styles = fs.readFileSync(
      path.resolve(import.meta.dirname, '..', '..', 'plugins', 'teamagents', 'src', 'styles.tsx'),
      'utf8',
    );
    for (const selector of [
      '.ta-member-lifecycle{',
      '.ta-member-lifecycle-field{',
      '.ta-member-lifecycle-hint{',
      '.ta-select-mini{',
    ]) {
      expect(styles, selector).toContain(selector);
    }
    // 策略块 flex-basis:100% 独占成员行第二行：成员行必须允许换行
    expect(styles).toContain('.ta-member{display:flex;align-items:center;flex-wrap:wrap');
  });
});
