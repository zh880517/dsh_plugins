// v1.10.1（用户需求原话「编辑角色和组的时候对应的角色和组就不用显示在列表中了吧」）：
// 编辑态把被编辑实体从卡片列表里隐藏（编辑表单已内联展示它，列表不再重复），复制/新建态照常全显示。
//
// 覆盖四块：
// ① 纯逻辑——visibleRolesWhileEditing / visibleTeamsWhileEditing 三形态（列表态 / 新建 / 编辑 / 复制）
//    与「不改入参、保持原顺序」；
// ② 渲染——renderRoleCards / renderTeamCards：编辑态隐藏被编辑项、其它项仍在；复制态源实体仍在；
//    新建态全部在；只有一项且正在编辑时不渲染空态文案（列表区留空）；空库空态保持原样；
// ③ 视图接线（源码护栏）——两个视图确实把 `editing` 传给渲染函数，且不再内联重复渲染列表；
// ④ 无新增文案（沿用既有空态/按钮 key，不动 i18n）。
// 手法同既有渲染测试：renderToStaticMarkup + 真字典 t，不引入 jsdom；vitest 只收 *.test.ts。
import { renderToStaticMarkup } from 'react-dom/server';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import type { Role, Team, TeamRoleEntry } from '../../plugins/teamagents/src/db.js';
import { TEXTS, interpolate, type Translate } from '../../plugins/teamagents/src/ui/i18n.js';
import { visibleRolesWhileEditing, visibleTeamsWhileEditing } from '../../plugins/teamagents/src/ui/logic.js';
import { renderRoleCards } from '../../plugins/teamagents/src/ui/roles-view.js';
import { renderTeamCards } from '../../plugins/teamagents/src/ui/teams-view.js';

function tr(locale: 'zh' | 'en' = 'zh'): Translate {
  return (key, params) => interpolate(TEXTS[locale][key] ?? key, params);
}

function role(overrides: Partial<Role> = {}): Role {
  return {
    id: 'role-a',
    name: 'Alpha',
    description: '只读代码审查',
    prompt: '职责章程',
    provider: 'deepseek',
    model: 'glm-5',
    reasoningEffort: 'high',
    color: 'blue',
    avatar: '',
    sort: 0,
    enabled: true,
    lifecycle: 'resident',
    agentPreset: '',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

const ROLES: Role[] = [
  role({ id: 'role-a', name: 'Alpha', sort: 0 }),
  role({ id: 'role-b', name: 'Beta', color: 'green', sort: 1 }),
  role({ id: 'role-c', name: 'Gamma', color: 'amber', sort: 2 }),
];

function member(roleId: string, name: string, sort: number): TeamRoleEntry {
  return { roleId, name, description: '', color: 'blue', sort, lifecycle: 'resident', lifecycleOverride: '' };
}

function team(overrides: Partial<Team> = {}): Team {
  return {
    id: 'team-1',
    name: '评审组',
    description: '代码评审阵容',
    prompt: '',
    roles: [member('role-a', 'Alpha', 0), member('role-b', 'Beta', 1)],
    ...overrides,
  };
}

const TEAMS: Team[] = [team(), team({ id: 'team-2', name: '发布组' })];

const noop = (): void => undefined;

function renderRoles(editing: { role: Role | null } | null, roles: readonly Role[] = ROLES): string {
  return renderToStaticMarkup(renderRoleCards({ t: tr(), roles, editing, onNew: noop, onEdit: noop, onCopy: noop, onDelete: noop }));
}

function renderTeams(editing: { team: Team | null } | null, teams: readonly Team[] = TEAMS): string {
  return renderToStaticMarkup(
    renderTeamCards({ t: tr(), roles: ROLES, teams, editing, onNew: noop, onEdit: noop, onCopy: noop, onDelete: noop }),
  );
}

/** 卡片计数（静态标记里每个卡片一个 `<li class="ta-card"`） */
function cardCount(html: string): number {
  return html.match(/<li class="ta-card"/g)?.length ?? 0;
}

// ———————————————— ① 纯逻辑：三形态可见列表 ————————————————

describe('visibleRolesWhileEditing：编辑态排除被编辑角色（v1.10.1）', () => {
  it('编辑态：排除命中 id，其余保持原顺序；返回新数组、不改入参', () => {
    const editing = { role: ROLES[1]! }; // Beta
    expect(visibleRolesWhileEditing(ROLES, editing).map((item) => item.name)).toEqual(['Alpha', 'Gamma']);
    // 入参未被改动
    expect(ROLES.map((item) => item.name)).toEqual(['Alpha', 'Beta', 'Gamma']);
    expect(visibleRolesWhileEditing(ROLES, editing)).not.toBe(ROLES);

    // 编辑首项 / 末项同样只少它一个
    expect(visibleRolesWhileEditing(ROLES, { role: ROLES[0]! }).map((item) => item.name)).toEqual(['Beta', 'Gamma']);
    expect(visibleRolesWhileEditing(ROLES, { role: ROLES[2]! }).map((item) => item.name)).toEqual(['Alpha', 'Beta']);
  });

  it('复制态（role:null + copyOf）与新建态（role:null）→ 全部显示（源实体是模板）', () => {
    expect(visibleRolesWhileEditing(ROLES, { role: null }).map((item) => item.name)).toEqual(['Alpha', 'Beta', 'Gamma']);
    expect(
      visibleRolesWhileEditing(ROLES, { role: null, copyOf: ROLES[0]!, initial: ROLES[0]! }).map((item) => item.name),
    ).toEqual(['Alpha', 'Beta', 'Gamma']);
  });

  it('列表态（editing = null / undefined）与空列表 → 全部照常（空数组安全）', () => {
    expect(visibleRolesWhileEditing(ROLES, null)).toHaveLength(3);
    expect(visibleRolesWhileEditing(ROLES, undefined)).toHaveLength(3);
    expect(visibleRolesWhileEditing([], null)).toEqual([]);
  });
});

describe('visibleTeamsWhileEditing：编辑态排除被编辑分组（v1.10.1）', () => {
  it('编辑态：排除命中 id，其余保持原顺序；复制/新建/列表态全部显示', () => {
    expect(visibleTeamsWhileEditing(TEAMS, { team: TEAMS[0]! }).map((item) => item.name)).toEqual(['发布组']);
    expect(visibleTeamsWhileEditing(TEAMS, { team: TEAMS[1]! }).map((item) => item.name)).toEqual(['评审组']);
    expect(visibleTeamsWhileEditing(TEAMS, { team: null }).map((item) => item.name)).toEqual(['评审组', '发布组']);
    expect(
      visibleTeamsWhileEditing(TEAMS, { team: null, copyOf: TEAMS[0]! }).map((item) => item.name),
    ).toEqual(['评审组', '发布组']);
    expect(visibleTeamsWhileEditing(TEAMS, null)).toHaveLength(2);
    // 入参未被改动
    expect(TEAMS.map((item) => item.name)).toEqual(['评审组', '发布组']);
  });
});

// ———————————————— ② 渲染：编辑态隐藏 / 复制态保留 / 新建态全显示 ————————————————

describe('renderRoleCards：编辑态隐藏被编辑角色（v1.10.1）', () => {
  it('编辑 Beta → 卡片只有 Alpha / Gamma（顺序不变），不再渲染 Beta 卡片', () => {
    const html = renderRoles({ role: ROLES[1]! });
    expect(cardCount(html)).toBe(2);
    expect(html).toContain('>Alpha<');
    expect(html).toContain('>Gamma<');
    expect(html).not.toContain('>Beta<');
    // 顺序保持原列表顺序（Alpha 在 Gamma 前）
    expect(html.indexOf('>Alpha<')).toBeLessThan(html.indexOf('>Gamma<'));
  });

  it('复制态：源角色仍在列表（操作的是新实体，模板不隐藏）', () => {
    const html = renderRoles({ role: null, copyOf: ROLES[0]! });
    expect(cardCount(html)).toBe(3);
    expect(html).toContain('>Alpha<');
    expect(html).toContain('>Beta<');
    expect(html).toContain('>Gamma<');
  });

  it('新建态 / 列表态：全部照常显示', () => {
    expect(cardCount(renderRoles({ role: null }))).toBe(3);
    expect(cardCount(renderRoles(null))).toBe(3);
  });
});

describe('renderTeamCards：编辑态隐藏被编辑分组（v1.10.1）', () => {
  it('编辑评审组 → 卡片只剩发布组；被编辑分组不再渲染', () => {
    const html = renderTeams({ team: TEAMS[0]! });
    expect(cardCount(html)).toBe(1);
    expect(html).toContain('>发布组<');
    expect(html).not.toContain('>评审组<');
  });

  it('复制态：源分组仍在列表；新建态 / 列表态全部显示', () => {
    expect(cardCount(renderTeams({ team: null, copyOf: TEAMS[0]! }))).toBe(2);
    expect(renderTeams({ team: null, copyOf: TEAMS[0]! })).toContain('>评审组<');
    expect(cardCount(renderTeams({ team: null }))).toBe(2);
    expect(cardCount(renderTeams(null))).toBe(2);
  });
});

// ———————————————— ③ 空态边界 ————————————————

describe('空态边界：库为空才显示空态；只有被编辑项时列表区留空（v1.10.1）', () => {
  it('角色：空库 + 列表态 → 渲染空态引导（条件保持原样）', () => {
    const html = renderRoles(null, []);
    expect(html).toContain('还没有角色');
    expect(cardCount(html)).toBe(0);
  });

  it('角色：全库只有一项且正在编辑它 → 不渲染空态文案，列表区留空', () => {
    const only = [role({ id: 'role-only', name: 'Solo' })];
    const html = renderRoles({ role: only[0]! }, only);
    expect(html).not.toContain('还没有角色');
    expect(html).toContain('class="ta-cards"'); // 列表容器仍在（区域留空，不是错误空态）
    expect(html).not.toContain('>Solo<');
    expect(cardCount(html)).toBe(0);
  });

  it('分组：空库空态保持；只有一项且正在编辑它 → 无空态文案、列表区留空', () => {
    expect(renderTeams(null, [])).toContain('还没有预分组');
    const only = [team({ id: 'team-only', name: '独组' })];
    const html = renderTeams({ team: only[0]! }, only);
    expect(html).not.toContain('还没有预分组');
    expect(html).toContain('class="ta-cards"');
    expect(html).not.toContain('>独组<');
    expect(cardCount(html)).toBe(0);
  });
});

// ———————————————— ④ 视图接线（源码护栏：视图必须把 editing 交给同一段渲染） ————————————————

describe('视图接线：RoleCards / TeamCards 由视图渲染并带上 editing（源码护栏）', () => {
  const srcOf = (name: string): string =>
    fs.readFileSync(path.resolve(import.meta.dirname, '..', '..', 'plugins', 'teamagents', 'src', 'ui', name), 'utf8');

  it('roles-view：调用 renderRoleCards({...editing...})，且不再内联 props.roles.map 渲染列表', () => {
    const src = srcOf('roles-view.tsx');
    expect(src).toContain('renderRoleCards({');
    expect(src).toMatch(/renderRoleCards\(\{[\s\S]{0,240}?\bediting,/);
    expect(src).not.toContain('props.roles.map((role)');
  });

  it('teams-view：调用 renderTeamCards({...editing...})，且不再内联 props.teams.map 渲染列表', () => {
    const src = srcOf('teams-view.tsx');
    expect(src).toContain('renderTeamCards({');
    expect(src).toMatch(/renderTeamCards\(\{[\s\S]{0,240}?\bediting,/);
    expect(src).not.toContain('props.teams.map((team)');
  });
});
