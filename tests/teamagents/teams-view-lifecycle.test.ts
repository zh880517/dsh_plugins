// M13 / T2：分组成员级「会话策略」三态（跟随角色 / 单任务 / 常驻）的 Client 面守门（设计 §23 / D60）。
// 覆盖四块：
// ① 纯逻辑——lifecycleOverride 读形状归一（旧后端缺字段降级为「跟随角色」）、生效值派生、
//    三态选项与副标题文案、表单初值/脏检查、teamDraftOf 提交 payload（members: [{roleId, lifecycle}]）；
// ② 渲染——成员行三态下拉 +「跟随角色（当前：…）」副标题 + 覆盖态「已覆盖」徽标、
//    候选下拉带角色库里默认策略、预分组卡片上的覆盖计数与色点 title；
// ③ 提交端到端——表单 state → onSubmit 收到的 payload 形状（members 有序、无 roleIds）；
// ④ i18n 与样式护栏——新 key 的 zh/en 对齐、新类名都有 CSS 规则。
// 手法同 roles-view-lifecycle.test.ts：renderToStaticMarkup + 真字典 t，不引入 jsdom。
// 注意：vitest 只收 *.test.ts（不收 .tsx），JSX 一律用 React.createElement。
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import type { Role, Team, TeamRoleEntry } from '../../plugins/teamagents/src/db.js';
import { TEXTS, interpolate, type Translate } from '../../plugins/teamagents/src/ui/i18n.js';
import {
  addTeamMember,
  isTeamFormDirty,
  memberEffectiveLifecycle,
  memberLifecycleHint,
  memberLifecycleLabel,
  memberLifecycleOverride,
  moveMember,
  normalizeLifecycleOverride,
  normalizeMemberLifecycle,
  removeTeamMember,
  roleCandidateLabel,
  roleDefaultLifecycle,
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
    lifecycle: 'resident',
    agentPreset: '',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

/** 成员条目构造器：TeamRoleEntry 已含 M13 的 lifecycleOverride（O1：不再冗余交叉类型） */
type MemberEntry = TeamRoleEntry;

function member(
  roleId: string,
  name: string,
  sort: number,
  lifecycle: Role['lifecycle'] = 'resident',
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
    roles: [member('role-a', 'Reviewer', 0, 'resident', ''), member('role-b', 'OneShot', 1, 'task', '')],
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

/** 按成员行切段（静态标记里 <li class="ta-member" …>；切到下一个成员行前） */
function memberRow(html: string, name: string): string {
  const segments = html.split('class="ta-member"');
  const hit = segments.find((segment) => segment.includes(`>${name}<`));
  expect(hit, name).toBeDefined();
  return hit!;
}

// ———————————————— ① 读形状归一与旧后端降级 ————————————————

describe('lifecycleOverride 读形状归一（M13 / D60）', () => {
  it('normalizeLifecycleOverride：只认三态字面量，缺字段/脏值降级为「跟随角色」', () => {
    expect(normalizeLifecycleOverride('')).toBe('');
    expect(normalizeLifecycleOverride('task')).toBe('task');
    expect(normalizeLifecycleOverride('resident')).toBe('resident');
    // 旧后端缺字段 / null / 历史脏值 / 大小写不匹配 → 跟随角色
    expect(normalizeLifecycleOverride(undefined)).toBe('');
    expect(normalizeLifecycleOverride(null)).toBe('');
    expect(normalizeLifecycleOverride('TASK')).toBe('');
    expect(normalizeLifecycleOverride('none')).toBe('');
  });

  it('normalizeMemberLifecycle：只认 task，其余（含缺字段）→ resident', () => {
    expect(normalizeMemberLifecycle('task')).toBe('task');
    expect(normalizeMemberLifecycle('resident')).toBe('resident');
    expect(normalizeMemberLifecycle(undefined)).toBe('resident');
    expect(normalizeMemberLifecycle('bogus')).toBe('resident');
  });

  it('memberLifecycleOverride：旧数据（只有 roleIds/roleId，无 lifecycleOverride）→ 全部按「跟随角色」', () => {
    // 旧后端 GET /teams 的成员条目形状（没有 lifecycleOverride，甚至可能没有 lifecycle）
    expect(memberLifecycleOverride({ roleId: 'role-a' })).toBe('');
    expect(memberLifecycleOverride({ roleId: 'role-a', lifecycle: 'task' })).toBe('');
    expect(memberLifecycleOverride({ roleId: 'role-a', lifecycleOverride: 'resident' })).toBe('resident');
  });

  it('memberEffectiveLifecycle：覆盖优先，否则取服务端生效值；都缺 → 常驻', () => {
    expect(memberEffectiveLifecycle({ roleId: 'r', lifecycle: 'task' })).toBe('task');
    expect(memberEffectiveLifecycle({ roleId: 'r', lifecycle: 'resident', lifecycleOverride: 'task' })).toBe('task');
    expect(memberEffectiveLifecycle({ roleId: 'r', lifecycle: 'task', lifecycleOverride: 'resident' })).toBe('resident');
    expect(memberEffectiveLifecycle({ roleId: 'r' })).toBe('resident');
  });

  it('roleDefaultLifecycle：角色缺失/非法 → 常驻（与 Host 缺省同口径）', () => {
    expect(roleDefaultLifecycle({ lifecycle: 'task' })).toBe('task');
    expect(roleDefaultLifecycle({ lifecycle: 'resident' })).toBe('resident');
    expect(roleDefaultLifecycle({})).toBe('resident');
    expect(roleDefaultLifecycle(null)).toBe('resident');
    expect(roleDefaultLifecycle(undefined)).toBe('resident');
  });
});

// ———————————————— ① 初值 / 脏检查 ————————————————

describe('teamFormValues：成员覆盖策略随初值带出（旧数据降级为跟随角色）', () => {
  it('读 API 的 lifecycleOverride 逐人带出；旧的裸成员形状 → 全部跟随角色', () => {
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
    expect(values.memberLifecycles).toEqual({ 'role-a': 'task', 'role-b': '', 'role-c': 'resident' });

    // 旧后端：成员条目只有 roleId/name/lifecycle（无 lifecycleOverride）
    const legacy = teamFormValues(
      team({ roles: [{ roleId: 'role-a', name: 'Reviewer', description: '', color: 'blue', sort: 0, lifecycle: 'task' }] }),
    );
    expect(legacy.memberLifecycles).toEqual({ 'role-a': '' });
  });

  it('新建表单：无成员、无覆盖值、无团队约定', () => {
    // M16：prompt 是新增字段，缺省空串（'' = 不注入，§26.5）
    expect(teamFormValues(null)).toEqual({ name: '', description: '', prompt: '', memberIds: [], memberLifecycles: {} });
    expect(teamFormValues(undefined)).toEqual({ name: '', description: '', prompt: '', memberIds: [], memberLifecycles: {} });
  });
});

describe('isTeamFormDirty：只改成员会话策略也算未保存修改', () => {
  const initial = team({
    roles: [member('role-a', 'Reviewer', 0, 'resident', ''), member('role-b', 'Dev', 1, 'resident', 'resident')],
  });

  it('初值不脏；覆盖值改成 task / 改回跟随、顺序/名称/描述改动都算脏', () => {
    const base = teamFormValues(initial);
    expect(isTeamFormDirty(initial, base)).toBe(false);
    // 只改一个人的策略（跟随角色 → 单任务）
    expect(isTeamFormDirty(initial, { ...base, memberLifecycles: { ...base.memberLifecycles, 'role-a': 'task' } })).toBe(true);
    // 把已有的 resident 覆盖改回「跟随角色」
    expect(isTeamFormDirty(initial, { ...base, memberLifecycles: { ...base.memberLifecycles, 'role-b': '' } })).toBe(true);
    // 顺序 / 名称 / 描述
    expect(isTeamFormDirty(initial, { ...base, memberIds: ['role-b', 'role-a'] })).toBe(true);
    expect(isTeamFormDirty(initial, { ...base, name: 'x' })).toBe(true);
    expect(isTeamFormDirty(initial, { ...base, description: 'x' })).toBe(true);
  });

  it('移除成员本身算改动（成员集合变化），无论其覆盖值是否清理', () => {
    const base = teamFormValues(initial);
    // 移除 role-b（连带删掉它的覆盖值）→ memberIds 变短 = 脏
    expect(isTeamFormDirty(initial, { ...base, memberIds: ['role-a'], memberLifecycles: { 'role-a': '' } })).toBe(true);
    // 只删覆盖值、成员集合没变（覆盖值从 resident → 跟随角色）也是脏
    expect(isTeamFormDirty(initial, { ...base, memberLifecycles: { 'role-a': '', 'role-b': '' } })).toBe(true);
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
    });
    expect(draft).toEqual({
      name: '评审组',
      description: '代码评审阵容',
      prompt: '每轮先出简报再交接',
      members: [
        { roleId: 'role-b', lifecycle: 'resident' },
        { roleId: 'role-a', lifecycle: 'task' },
      ],
    });
    // 字段集合显式锁死（服务端只认 members 这一种写形状）
    expect(Object.keys(draft).sort()).toEqual(['description', 'members', 'name', 'prompt']);
    expect(draft).not.toHaveProperty('roleIds');
    expect(Object.keys(draft.members[0]!).sort()).toEqual(['lifecycle', 'roleId']);
  });

  it('缺覆盖值的成员按「跟随角色」输出空串（不会漏字段/写 undefined）', () => {
    const draft = teamDraftOf({ name: 't', description: '', prompt: '', memberIds: ['role-a'], memberLifecycles: {} });
    expect(draft.members).toEqual([{ roleId: 'role-a', lifecycle: '' }]);
  });

  it('上移/下移后的顺序原样进 payload（成员顺序不被三态控件破坏）', () => {
    const moved = moveMember(['role-a', 'role-b', 'role-c'], 0, 1);
    const draft = teamDraftOf({ name: 't', description: '', prompt: '', memberIds: moved, memberLifecycles: {} });
    expect(draft.members.map((entry) => entry.roleId)).toEqual(['role-b', 'role-a', 'role-c']);
    // 同一成员不会重复（memberIds 由有序数组维护）
    expect(new Set(draft.members.map((entry) => entry.roleId)).size).toBe(draft.members.length);
  });
});

// ———————————————— ① 变更路径：切换策略 / 加人 / 减人（M1） ————————————————
//
// 无 DOM 渲染器：把成员行的 onChange、加人、减人规则抽成纯函数直测，再用 teamDraftOf
// 断言「变更 → 提交 payload」的语义（审查要求的最低价路径，不引入 jsdom）。

describe('成员选择状态变更的纯函数路径（M1）', () => {
  const base = {
    memberIds: ['role-a', 'role-b'],
    memberLifecycles: { 'role-a': '', 'role-b': 'resident' },
  } as const;

  it('withMemberLifecycle：切换覆盖值并归一脏值；返回新对象、不改入参', () => {
    const next = withMemberLifecycle(base, 'role-a', 'task');
    expect(next.memberLifecycles).toEqual({ 'role-a': 'task', 'role-b': 'resident' });
    expect(next.memberIds).toEqual(['role-a', 'role-b']); // 顺序不受策略切换影响
    // 参数未被改动（React 之外直接调用也安全）
    expect(base.memberLifecycles).toEqual({ 'role-a': '', 'role-b': 'resident' });

    // 脏值/非法值一律收敛为「跟随角色」
    expect(withMemberLifecycle(base, 'role-b', 'bogus').memberLifecycles['role-b']).toBe('');
    expect(withMemberLifecycle(base, 'role-b', null).memberLifecycles['role-b']).toBe('');
    // task ↔ resident 双向切换
    expect(withMemberLifecycle(base, 'role-b', 'task').memberLifecycles['role-b']).toBe('task');
  });

  it('addTeamMember：追加末尾、覆盖值重置为跟随角色（清残留）、空 id/重复 no-op', () => {
    // role-c 之前被移除过、残留了 task 覆盖值 → 重新加入必须回到「跟随角色」
    const withResidual = { ...base, memberLifecycles: { 'role-a': '', 'role-b': 'resident', 'role-c': 'task' } };
    const added = addTeamMember(withResidual, 'role-c');
    expect(added.memberIds).toEqual(['role-a', 'role-b', 'role-c']);
    expect(added.memberLifecycles['role-c']).toBe('');
    expect(added.memberLifecycles['role-b']).toBe('resident'); // 其它成员覆盖值不动

    // 重复加入 / 空 id → 原样返回（去重，不新增成员）
    expect(addTeamMember(base, 'role-a')).toEqual({ memberIds: ['role-a', 'role-b'], memberLifecycles: { 'role-a': '', 'role-b': 'resident' } });
    expect(addTeamMember(base, '')).toEqual({ memberIds: ['role-a', 'role-b'], memberLifecycles: { 'role-a': '', 'role-b': 'resident' } });
    expect(base.memberIds).toEqual(['role-a', 'role-b']);
  });

  it('removeTeamMember：连带删除该成员的覆盖值；其它成员与顺序不变；未知 id no-op', () => {
    const removed = removeTeamMember(base, 'role-b');
    expect(removed.memberIds).toEqual(['role-a']);
    expect(removed.memberLifecycles).toEqual({ 'role-a': '' }); // role-b 的 resident 一并清掉
    expect(base.memberLifecycles).toEqual({ 'role-a': '', 'role-b': 'resident' }); // 入参未改

    expect(removeTeamMember(base, 'role-x')).toEqual({ memberIds: ['role-a', 'role-b'], memberLifecycles: { 'role-a': '', 'role-b': 'resident' } });
  });

  it('变更 → payload：切换/新增/移除后的 members 形状正确（onChange 语义的落点）', () => {
    // 1) 把 Reviewer 从跟随角色切成单任务（成员行 onChange 的语义）
    const switched = withMemberLifecycle(base, 'role-a', 'task');
    expect(
      teamDraftOf({ name: 't', description: '', prompt: '', memberIds: switched.memberIds, memberLifecycles: switched.memberLifecycles }).members,
    ).toEqual([
      { roleId: 'role-a', lifecycle: 'task' },
      { roleId: 'role-b', lifecycle: 'resident' },
    ]);

    // 2) 新增成员默认跟随角色（空串），追加在末尾
    const added = addTeamMember(switched, 'role-c');
    expect(
      teamDraftOf({ name: 't', description: '', prompt: '', memberIds: added.memberIds, memberLifecycles: added.memberLifecycles }).members,
    ).toEqual([
      { roleId: 'role-a', lifecycle: 'task' },
      { roleId: 'role-b', lifecycle: 'resident' },
      { roleId: 'role-c', lifecycle: '' },
    ]);

    // 3) 移除成员后既不出现在 payload，也不再带其覆盖值
    const removed = removeTeamMember(added, 'role-a');
    expect(
      teamDraftOf({ name: 't', description: '', prompt: '', memberIds: removed.memberIds, memberLifecycles: removed.memberLifecycles }).members,
    ).toEqual([
      { roleId: 'role-b', lifecycle: 'resident' },
      { roleId: 'role-c', lifecycle: '' },
    ]);
    expect(removed.memberLifecycles).not.toHaveProperty('role-a');
  });
});

// ———————————————— ① F3：select onChange 接线（组件层 handler 直调） ————————————————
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
    };
    return { base, next, values, draft: teamDraftOf(values), dirty: isTeamFormDirty(initial, values) };
  }

  it('方向 1「跟随 → 覆盖」：onChange 直调后组件状态与提交 payload 都变成 task', () => {
    const changed = applyChange(FORM_TEAM, 'role-a', 'task');
    // 状态：覆盖值落库（两个 useState 的合并状态）
    expect(changed.next.memberLifecycles['role-a']).toBe('task');
    expect(changed.values.memberLifecycles['role-a']).toBe('task');
    // 表单变脏（父层据此弹「放弃修改？」）
    expect(changed.dirty).toBe(true);
    // 提交 payload 同步变化
    expect(changed.draft.members).toEqual([
      { roleId: 'role-a', lifecycle: 'task' },
      { roleId: 'role-b', lifecycle: '' },
      { roleId: 'role-c', lifecycle: 'task' },
    ]);
  });

  it('方向 2「覆盖 → 跟随」：raw "" 清空覆盖值，payload 回落到空串', () => {
    const changed = applyChange(FORM_TEAM, 'role-c', '');
    expect(changed.next.memberLifecycles['role-c']).toBe('');
    expect(changed.dirty).toBe(true);
    expect(changed.draft.members.map((entry) => [entry.roleId, entry.lifecycle])).toEqual([
      ['role-a', ''],
      ['role-b', ''],
      ['role-c', ''],
    ]);
  });

  it('三态往返回到初值 → 不脏（handler 不产生幽灵状态）', () => {
    const first = applyChange(FORM_TEAM, 'role-c', '');
    const back = applyChange(FORM_TEAM, 'role-c', 'task');
    expect(first.dirty).toBe(true); // 初始 role-c 是 task 覆盖，切到跟随 = 脏
    expect(back.dirty).toBe(false); // 再切回 task = 与初值一致
    expect(back.draft).toEqual(teamDraftOf(teamFormValues(FORM_TEAM)));
  });

  it('接线层归一事件 raw 脏值（"bogus" / null → 跟随角色），不会把脏值写进 payload', () => {
    for (const raw of ['bogus', null, undefined, 123]) {
      const changed = applyChange(FORM_TEAM, 'role-c', raw);
      expect(changed.values.memberLifecycles['role-c'], String(raw)).toBe('');
      expect(changed.draft.members.find((entry) => entry.roleId === 'role-c')?.lifecycle).toBe('');
    }
  });

  it('切换策略不影响成员顺序（select onChange 只改策略，不动名册顺序）', () => {
    const changed = applyChange(FORM_TEAM, 'role-a', 'resident');
    expect(changed.next.memberIds).toEqual(teamFormValues(FORM_TEAM).memberIds);
    expect(changed.draft.members.map((entry) => entry.roleId)).toEqual(['role-a', 'role-b', 'role-c']);
  });
});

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

  it('每个成员 select 的 onChange 都是函数（接线被删会红），且 value 绑定当前覆盖值', () => {
    const selects = memberSelects(captureFormTree(FORM_TEAM));
    expect(selects).toHaveLength(3);
    for (const select of selects) {
      expect(typeof select.props['onChange'], String(select.props['aria-label'])).toBe('function');
    }
    const byLabel = new Map(selects.map((select) => [String(select.props['aria-label']), select]));
    // 跟随态：value 为空串（''=跟随角色）；覆盖态：value 为覆盖值
    expect(byLabel.get('Reviewer 的会话策略，当前常驻')?.props['value']).toBe('');
    expect(byLabel.get('OneShot 的会话策略，当前单任务')?.props['value']).toBe('');
    expect(byLabel.get('Dev 的会话策略，当前单任务')?.props['value']).toBe('task');
    // 三态选项齐全（value = 提交值）
    const devOptions = collectElements(byLabel.get('Dev 的会话策略，当前单任务'))
      .filter((element) => element.type === 'option')
      .map((element) => element.props['value']);
    expect(devOptions).toEqual(['', 'task', 'resident']);
  });
});

// ———————————————— ① 选项与文案 ————————————————

describe('三态选项与副标题文案（跟随角色 / 单任务 / 常驻）', () => {
  it('选项顺序固定（跟随角色在前 = 缺省），zh/en 文案齐平', () => {
    expect(teamLifecycleOverrideOptions(tr())).toEqual([
      { value: '', label: '跟随角色' },
      { value: 'task', label: '单任务' },
      { value: 'resident', label: '常驻' },
    ]);
    expect(teamLifecycleOverrideOptions(tr('en'))).toEqual([
      { value: '', label: 'Follow role' },
      { value: 'task', label: 'One-shot' },
      { value: 'resident', label: 'Resident' },
    ]);
  });

  it('副标题：跟随角色显示角色库当前默认值；覆盖时说明运行语义', () => {
    expect(memberLifecycleHint('', 'resident', tr())).toBe('跟随角色（当前：常驻）');
    expect(memberLifecycleHint('', 'task', tr())).toBe('跟随角色（当前：单任务）');
    expect(memberLifecycleHint('task', 'resident', tr())).toBe('每轮任务完成后重建新 Agent');
    expect(memberLifecycleHint('resident', 'task', tr())).toBe('全程复用同一会话');
    expect(memberLifecycleHint('', 'task', tr('en'))).toBe('Follows the role (currently: One-shot)');
    expect(memberLifecycleHint('task', 'resident', tr('en'))).toBe('A fresh agent is created after each task round');
  });

  it('短标签与候选默认值文案（候选与成员行共用 roles.lifecycle.short / roleDefault 措辞）', () => {
    expect(memberLifecycleLabel('resident', tr())).toBe('常驻');
    expect(memberLifecycleLabel('task', tr())).toBe('单任务');
    expect(roleCandidateLabel({ name: 'QA', lifecycle: 'task' }, tr())).toBe('QA（角色默认：单任务）');
    expect(roleCandidateLabel({ name: 'QA', lifecycle: 'resident' }, tr('en'))).toBe('QA (Role default: Resident)');
    expect(roleCandidateLabel({ name: 'QA' }, tr())).toBe('QA（角色默认：常驻）');
  });
});

// ———————————————— ② 渲染：成员行三态控件 ————————————————

const ROLES: Role[] = [
  role({ id: 'role-a', name: 'Reviewer', color: 'blue', sort: 0, lifecycle: 'resident' }),
  role({ id: 'role-b', name: 'OneShot', color: 'amber', sort: 1, lifecycle: 'task' }),
  role({ id: 'role-c', name: 'Dev', color: 'green', sort: 2, lifecycle: 'resident' }),
  role({ id: 'role-d', name: 'QA', color: 'red', sort: 3, lifecycle: 'task' }),
];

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

describe('预分组表单：成员行三态「会话策略」控件（M13）', () => {
  it('每个成员行都有一个三态下拉（跟随角色 / 单任务 / 常驻）+ 含生效值的可读 aria-label', () => {
    const html = renderForm();
    expect(html.match(/class="ta-select ta-select-mini"/g)?.length).toBe(3);
    // M2：aria-label 带成员名 + 生效策略（读屏在选中项之外也能感知逐人策略）
    expect(html).toContain('aria-label="Reviewer 的会话策略，当前常驻"');
    expect(html).toContain('aria-label="OneShot 的会话策略，当前单任务"');
    expect(html).toContain('aria-label="Dev 的会话策略，当前单任务"');
    expect(html).toContain('>跟随角色<');
    expect(html).toContain('>单任务<');
    expect(html).toContain('>常驻<');
    // 控件标题与区块 hint 也在
    expect(html).toContain('>会话策略<');
    expect(html).toContain('默认跟随角色库的生命周期');
  });

  it('「跟随角色」行显示角色库当前默认值，且不带「已覆盖」徽标；角色默认标签措辞弱化', () => {
    const html = renderForm();
    const reviewer = memberRow(html, 'Reviewer');
    expect(reviewer).toContain('跟随角色（当前：常驻）');
    expect(reviewer).toContain('data-lifecycle="resident"');
    expect(reviewer).not.toContain('已覆盖');
    expect(reviewer).toContain('value="" selected=""');
    // 常驻是缺省语义：不占角色默认徽标（M8 缺省不占位）
    expect(reviewer).not.toContain('角色默认：');

    const oneShot = memberRow(html, 'OneShot');
    expect(oneShot).toContain('跟随角色（当前：单任务）');
    // M3：角色库默认的 task 不再用「一次性」强措辞，改为弱化的「角色默认：单任务」
    expect(oneShot).toContain('data-kind="task"');
    expect(oneShot).toContain('data-source="role-default"');
    expect(oneShot).toContain('角色默认：单任务');
    expect(oneShot).not.toContain('一次性');
    expect(oneShot).not.toContain('已覆盖');
  });

  it('角色默认 task 被覆盖为 resident：不再同时出现「一次性」徽标与选中「常驻」（M3）', () => {
    // 审查指出的同屏语义相左场景：OneShot 角色库默认 task，本分组覆盖 resident
    const conflict = renderForm(tr(), team({ roles: [member('role-b', 'OneShot', 0, 'task', 'resident')] }));
    const row = memberRow(conflict, 'OneShot');
    expect(row).toContain('value="resident" selected=""');
    expect(row).toContain('全程复用同一会话');
    expect(row).toContain('已覆盖');
    expect(row).toContain('data-lifecycle="resident"');
    // 覆盖态不显示按角色默认判定的强措辞/角色默认徽标（语义冲突来源）
    expect(row).not.toContain('一次性');
    expect(row).not.toContain('data-kind="task"');
    expect(row).not.toContain('data-source="role-default"');
    // 「已覆盖」徽标的 title 仍告知被覆盖的角色默认值（可发现性）
    expect(row).toContain('title="已覆盖角色库默认（单任务）"');
  });

  it('覆盖为单任务的行：选中 task、副标题说明每轮重建、带「已覆盖」徽标', () => {
    const html = renderForm();
    const dev = memberRow(html, 'Dev');
    expect(dev).toContain('value="task" selected=""');
    expect(dev).toContain('每轮任务完成后重建新 Agent');
    expect(dev).toContain('data-kind="override"');
    expect(dev).toContain('已覆盖');
    expect(dev).toContain('data-lifecycle="task"');
    expect(dev).toContain('data-lifecycle-override="true"');
  });

  it('候选下拉带角色库默认策略（措辞与成员行「角色默认」统一）', () => {
    const html = renderForm();
    // QA 未加入分组、角色库默认 task → 候选文案「QA（角色默认：单任务）」
    expect(html).toContain('QA（角色默认：单任务）');
    expect(html).toContain('value="role-d"');
  });

  it('英文界面：控件、角色默认标签与副标题走 en 字典', () => {
    const html = renderForm(tr('en'));
    expect(html).toContain('Session policy');
    expect(html).toContain('Follow role');
    expect(html).toContain('Follows the role (currently: One-shot)');
    expect(html).toContain('Role default: One-shot');
    expect(html).toContain('Overridden');
    expect(html).not.toContain('会话策略');
  });
});

// ———————————————— ② 渲染：预分组卡片上的覆盖标记 ————————————————

describe('预分组列表卡片：覆盖计数与色点 title（M13）', () => {
  it('覆盖人数 > 0 时标注；色点 title 带「名字 · 生效策略」', () => {
    const html = render(
      React.createElement(TeamsView, { t: tr(), roles: ROLES, teams: [FORM_TEAM], api: noopApi }),
    );
    expect(html).toContain('1 名成员覆盖会话策略');
    expect(html).toContain('title="Reviewer · 常驻"');
    expect(html).toContain('title="OneShot · 单任务"');
    expect(html).toContain('title="Dev · 单任务"');
  });

  it('没有覆盖时不占位（缺省语义不标注）', () => {
    const plain = render(
      React.createElement(TeamsView, {
        t: tr(),
        roles: ROLES,
        teams: [team({ roles: [member('role-a', 'Reviewer', 0, 'resident', '')] })],
        api: noopApi,
      }),
    );
    expect(plain).not.toContain('名成员覆盖会话策略');
    expect(plain).toContain('title="Reviewer · 常驻"');
  });

  it('英文界面：覆盖计数走 en 字典', () => {
    const html = render(
      React.createElement(TeamsView, { t: tr('en'), roles: ROLES, teams: [FORM_TEAM], api: noopApi }),
    );
    expect(html).toContain('Overridden session policies: 1');
  });
});

// ———————————————— ③ 提交端到端：表单 state → payload ————————————————

describe('TeamForm 提交端到端：onSubmit 收到的 payload（M13 字段接线）', () => {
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

  it('编辑已有分组：members 带每个成员的覆盖值，顺序与名册一致，且不发 roleIds', async () => {
    const draft = await submitPayload(FORM_TEAM);
    expect(draft).toEqual({
      name: '评审组',
      description: '代码评审阵容',
      // M16：编辑态也会带上团队约定（此处源分组没有约定 → 空串，不会写 undefined）
      prompt: '',
      members: [
        { roleId: 'role-a', lifecycle: '' },
        { roleId: 'role-b', lifecycle: '' },
        { roleId: 'role-c', lifecycle: 'task' },
      ],
    });
    expect(draft).not.toHaveProperty('roleIds');
  });

  it('成员顺序按 team_members.sort 归一后提交（roleIds 数组乱序不影响结果）', async () => {
    const draft = await submitPayload(
      team({
        roles: [member('role-b', 'OneShot', 1, 'task', ''), member('role-a', 'Reviewer', 0, 'resident', 'resident')],
      }),
    );
    expect(draft.members.map((entry) => entry.roleId)).toEqual(['role-a', 'role-b']);
    expect(draft.members.map((entry) => entry.lifecycle)).toEqual(['resident', '']);
  });

  it('旧数据（无 lifecycleOverride）提交时全部按跟随角色（空串），不崩', async () => {
    const draft = await submitPayload(
      team({ roles: [{ roleId: 'role-a', name: 'Reviewer', description: '', color: 'blue', sort: 0, lifecycle: 'task' }] }),
    );
    expect(draft.members).toEqual([{ roleId: 'role-a', lifecycle: '' }]);
  });
});

// ———————————————— ④ i18n 与样式护栏 ————————————————

describe('M13 客户端新增文案（zh/en 双字典）', () => {
  it('静态 key 两侧都有且非空', () => {
    const keys = [
      'team.members.lifecycle',
      'team.members.lifecycle.hint',
      'team.members.lifecycle.follow',
      'team.members.lifecycle.task',
      'team.members.lifecycle.resident',
      'team.members.lifecycle.followHint',
      'team.members.lifecycle.taskHint',
      'team.members.lifecycle.residentHint',
      'team.members.lifecycle.overridden',
      'team.members.lifecycle.overriddenHint',
      'team.members.lifecycle.roleDefault',
      'team.members.lifecycle.roleDefaultHint',
      'team.members.lifecycle.aria',
      'team.members.lifecycle.candidate',
      'teams.members.lifecycleOverridden',
    ];
    for (const key of keys) {
      expect(TEXTS.zh[key]?.trim(), `zh:${key}`).not.toBe('');
      expect(TEXTS.en[key]?.trim(), `en:${key}`).not.toBe('');
    }
    expect(TEXTS.zh['team.members.lifecycle.follow']).toBe('跟随角色');
    expect(TEXTS.zh['team.members.lifecycle.task']).toBe('单任务');
    expect(TEXTS.zh['team.members.lifecycle.resident']).toBe('常驻');
    expect(TEXTS.zh['team.members.lifecycle.overridden']).toBe('已覆盖');
    // M3：角色默认用统一的弱化措辞（成员行徽标与候选下拉共用同一个 key）
    expect(TEXTS.zh['team.members.lifecycle.roleDefault']).toBe('角色默认：{lifecycle}');
    expect(TEXTS.zh['team.members.lifecycle.candidate']).toBe('{name}（{roleDefault}）');
    // M2：aria-label 带生效值
    expect(TEXTS.zh['team.members.lifecycle.aria']).toContain('{current}');
    expect(TEXTS.en['team.members.lifecycle.aria']).toContain('{current}');
  });

  it('动态拼出的 roles.lifecycle.short.<value> 两侧都有', () => {
    for (const lifecycle of ['resident', 'task'] as const) {
      expect(TEXTS.zh[`roles.lifecycle.short.${lifecycle}`], lifecycle).toBeTruthy();
      expect(TEXTS.en[`roles.lifecycle.short.${lifecycle}`], lifecycle).toBeTruthy();
    }
  });
});

describe('M13 样式护栏（styles.tsx）', () => {
  it('成员行策略块 / 迷你下拉 / 覆盖徽标都有 CSS 规则，成员行允许换行', () => {
    const styles = fs.readFileSync(path.resolve(import.meta.dirname, '..', '..', 'plugins', 'teamagents', 'src', 'styles.tsx'), 'utf8');
    for (const selector of [
      '.ta-member-lifecycle{',
      '.ta-member-lifecycle-field{',
      '.ta-member-lifecycle-hint{',
      '.ta-select-mini{',
      '.ta-badge[data-kind="override"]{',
      '.ta-badge[data-kind="task"][data-source="role-default"]{',
    ]) {
      expect(styles, selector).toContain(selector);
    }
    // 策略块 flex-basis:100% 独占成员行第二行：成员行必须允许换行
    expect(styles).toContain('.ta-member{display:flex;align-items:center;flex-wrap:wrap');
  });
});
