// v1.10.2（用户澄清的手风琴式）：编辑/新建/复制表单与卡片在**同一条** `<ul class="ta-cards">` 里，
// 表单放在 `<li>` 中按条目位置插槽——编辑第 N 项 → 表单替换第 N 项原位；新建 → 置顶；复制 → 源条目
// 之后（源卡片保留）。角色视图与预分组视图**完全同构**（两侧各一份定位纯函数与一组顺序断言）。
//
// 覆盖：
// ① 定位纯函数矩阵（roleFormSlot / teamFormSlot）：编辑首/中/末 → 原下标 + replace；复制 → 源下标+1；
//    源不存在/新建 → 0；列表态 → null；不改入参；
// ② 元素树顺序（角色）：[card1, form, card2] 顺序、编辑首/中/末、新建置顶、复制在源后、取消恢复、
//    单实体编辑、空列表空态；
// ③ 元素树顺序（分组）：与角色同矩阵（用户特别强调两侧一致）；
// ④ 视图接线源码护栏：两个视图都把 `<RoleForm/>` / `<TeamForm/>` 作为 `form` 传给渲染函数，
//    且不再内联 `props.roles.map((role)` / `props.teams.map((team)` 渲染列表。
// 手法同既有渲染测试：renderToStaticMarkup + 真字典 t + 真实表单组件，不引入 jsdom。
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import type { Role, Team, TeamRoleEntry } from '../../plugins/teamagents/src/db.js';
import { TEXTS, interpolate, type Translate } from '../../plugins/teamagents/src/ui/i18n.js';
import { roleFormSlot, teamFormSlot } from '../../plugins/teamagents/src/ui/logic.js';
import { teamCopyTarget } from '../../plugins/teamagents/src/ui/duplicate-logic.js';
import { RoleForm, renderRoleCards } from '../../plugins/teamagents/src/ui/roles-view.js';
import { TeamForm, renderTeamCards } from '../../plugins/teamagents/src/ui/groups-view.js';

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
    // M24（D80）：角色不再有 lifecycle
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

const TEAMS: Team[] = [
  team({ id: 'team-1', name: '评审组' }),
  team({ id: 'team-2', name: '发布组' }),
  team({ id: 'team-3', name: '测试组' }),
];

const noop = (): void => undefined;

/** 角色编辑目标（视图里的 RoleEditTarget 同形） */
type RoleTarget = { role: Role | null; copyOf?: Role; initial?: Role };
/** 分组编辑目标（视图里的 TeamEditTarget 同形） */
type TeamTarget = { team: Team | null; copyOf?: Team; initialValues?: ReturnType<typeof teamCopyTarget>['initialValues'] };

/** 渲染角色卡片区（含真实 RoleForm；editing 为 null 时无表单） */
function renderRoles(editing: RoleTarget | null, roles: readonly Role[] = ROLES): string {
  const form =
    editing === null
      ? null
      : React.createElement(RoleForm, {
          t: tr(),
          models: [],
          initial: editing.initial ?? editing.role,
          copyOf: editing.copyOf?.name,
          onSubmit: async () => true,
          onCancel: () => undefined,
        });
  return renderToStaticMarkup(
    renderRoleCards({ t: tr(), roles, editing, form, onNew: noop, onEdit: noop, onCopy: noop, onDelete: noop }),
  );
}

/** 渲染分组卡片区（含真实 TeamForm；复制态用 teamCopyTarget 的预填值） */
function renderTeams(editing: TeamTarget | null, teams: readonly Team[] = TEAMS): string {
  const form =
    editing === null
      ? null
      : React.createElement(TeamForm, {
          t: tr(),
          roles: ROLES,
          initial: editing.team,
          initialValues: editing.initialValues,
          copyOf: editing.copyOf?.name,
          onSubmit: async () => true,
          onCancel: () => undefined,
        });
  return renderToStaticMarkup(
    renderTeamCards({ t: tr(), roles: ROLES, teams, editing, form, onNew: noop, onEdit: noop, onCopy: noop, onDelete: noop }),
  );
}

/** 卡片计数（静态标记里每个卡片一个 `<li class="ta-card"`） */
function cardCount(html: string): number {
  return html.match(/<li class="ta-card"/g)?.length ?? 0;
}

/** 表单标记（表单标题即 aria-label；同一条列表里恒为 0 或 1 个） */
function formCount(html: string): number {
  return html.match(/class="ta-form"/g)?.length ?? 0;
}

/** 各标记首次出现的下标（用于断言顺序） */
function positions(html: string, markers: readonly string[]): number[] {
  return markers.map((marker) => {
    const at = html.indexOf(marker);
    expect(at, `标记未出现：${marker}`).toBeGreaterThan(-1);
    return at;
  });
}

/** 断言 markers 在 html 中严格从左到右出现 */
function expectOrder(html: string, markers: readonly string[]): void {
  const found = positions(html, markers);
  expect(found, `顺序不符合预期：${markers.join(' < ')}`).toEqual([...found].sort((left, right) => left - right));
}

// ———————————————— ① 定位纯函数矩阵 ————————————————

describe('roleFormSlot：编辑→原位替换；复制→源后；新建→置顶；列表态→null', () => {
  it('编辑首/中/末项 → 该下标 + replace=true', () => {
    expect(roleFormSlot(ROLES, { role: ROLES[0]! })).toEqual({ index: 0, replace: true });
    expect(roleFormSlot(ROLES, { role: ROLES[1]! })).toEqual({ index: 1, replace: true });
    expect(roleFormSlot(ROLES, { role: ROLES[2]! })).toEqual({ index: 2, replace: true });
  });

  it('复制：源中间 → 源下标+1；源末项 → 列表长度（追加末尾）；源不在列表 → 置顶', () => {
    expect(roleFormSlot(ROLES, { role: null, copyOf: ROLES[1]! })).toEqual({ index: 2, replace: false });
    expect(roleFormSlot(ROLES, { role: null, copyOf: ROLES[2]! })).toEqual({ index: 3, replace: false });
    expect(roleFormSlot(ROLES, { role: null, copyOf: role({ id: 'role-gone', name: 'Gone' }) })).toEqual({
      index: 0,
      replace: false,
    });
  });

  it('新建 → 置顶；编辑目标不在列表 → 退回置顶且不替换', () => {
    expect(roleFormSlot(ROLES, { role: null })).toEqual({ index: 0, replace: false });
    expect(roleFormSlot(ROLES, { role: role({ id: 'role-gone' }) })).toEqual({ index: 0, replace: false });
  });

  it('列表态（null / undefined）→ null；空列表新建 → 置顶；不改入参', () => {
    expect(roleFormSlot(ROLES, null)).toBeNull();
    expect(roleFormSlot(ROLES, undefined)).toBeNull();
    expect(roleFormSlot([], { role: null })).toEqual({ index: 0, replace: false });
    expect(ROLES.map((item) => item.name)).toEqual(['Alpha', 'Beta', 'Gamma']);
  });
});

describe('teamFormSlot：与角色侧完全同构（分组矩阵）', () => {
  it('编辑首/中/末项 → 该下标 + replace=true；复制 → 源下标+1；新建/源不存在 → 置顶', () => {
    expect(teamFormSlot(TEAMS, { team: TEAMS[0]! })).toEqual({ index: 0, replace: true });
    expect(teamFormSlot(TEAMS, { team: TEAMS[1]! })).toEqual({ index: 1, replace: true });
    expect(teamFormSlot(TEAMS, { team: TEAMS[2]! })).toEqual({ index: 2, replace: true });
    expect(teamFormSlot(TEAMS, { team: null, copyOf: TEAMS[1]! })).toEqual({ index: 2, replace: false });
    expect(teamFormSlot(TEAMS, { team: null, copyOf: TEAMS[2]! })).toEqual({ index: 3, replace: false });
    expect(teamFormSlot(TEAMS, { team: null, copyOf: team({ id: 'team-gone', name: 'Gone' }) })).toEqual({
      index: 0,
      replace: false,
    });
    expect(teamFormSlot(TEAMS, { team: null })).toEqual({ index: 0, replace: false });
    expect(teamFormSlot(TEAMS, { team: team({ id: 'team-gone' }) })).toEqual({ index: 0, replace: false });
  });

  it('列表态 → null；空列表新建 → 置顶；不改入参', () => {
    expect(teamFormSlot(TEAMS, null)).toBeNull();
    expect(teamFormSlot(TEAMS, undefined)).toBeNull();
    expect(teamFormSlot([], { team: null })).toEqual({ index: 0, replace: false });
    expect(TEAMS.map((item) => item.name)).toEqual(['评审组', '发布组', '测试组']);
  });
});

// ———————————————— ② 角色：元素树顺序（手风琴式） ————————————————

describe('renderRoleCards：编辑表单替换被编辑项原位', () => {
  it('编辑中间项 → [Alpha 卡, 表单, Gamma 卡]；Beta 卡片不再单独出现', () => {
    const html = renderRoles({ role: ROLES[1]! });
    expect(cardCount(html)).toBe(2);
    expect(formCount(html)).toBe(1);
    expectOrder(html, ['<span class="ta-card-name">Alpha</span>', 'aria-label="编辑角色"', '<span class="ta-card-name">Gamma</span>']);
    expect(html).not.toContain('<span class="ta-card-name">Beta</span>');
    // 表单 `<li>` 在既有 ta-cards 列表里（不是列表外的独立块）
    expect(html).toMatch(/<ul class="ta-cards">[\s\S]*aria-label="编辑角色"/);
  });

  it('编辑首项 → 表单在最前；编辑末项 → 表单在最后（前后卡片都在）', () => {
    const first = renderRoles({ role: ROLES[0]! });
    expectOrder(first, ['aria-label="编辑角色"', '<span class="ta-card-name">Beta</span>', '<span class="ta-card-name">Gamma</span>']);
    expect(first).not.toContain('<span class="ta-card-name">Alpha</span>');

    const last = renderRoles({ role: ROLES[2]! });
    expectOrder(last, ['<span class="ta-card-name">Alpha</span>', '<span class="ta-card-name">Beta</span>', 'aria-label="编辑角色"']);
    expect(last).not.toContain('<span class="ta-card-name">Gamma</span>');
  });

  it('新建 → 表单置顶（所有卡片之前）', () => {
    const html = renderRoles({ role: null });
    expect(cardCount(html)).toBe(3);
    expectOrder(html, ['aria-label="新建角色"', '<span class="ta-card-name">Alpha</span>', '<span class="ta-card-name">Beta</span>', '<span class="ta-card-name">Gamma</span>']);
  });

  it('复制 → 表单插在源卡片之后（源卡片保留原位）', () => {
    const middle = renderRoles({ role: null, copyOf: ROLES[1]! });
    expect(cardCount(middle)).toBe(3);
    expectOrder(middle, ['<span class="ta-card-name">Alpha</span>', '<span class="ta-card-name">Beta</span>', 'aria-label="复制角色"', '<span class="ta-card-name">Gamma</span>']);

    const last = renderRoles({ role: null, copyOf: ROLES[2]! });
    expectOrder(last, ['<span class="ta-card-name">Alpha</span>', '<span class="ta-card-name">Beta</span>', '<span class="ta-card-name">Gamma</span>', 'aria-label="复制角色"']);
  });

  it('取消/保存后（editing 回到 null）表单消失、卡片按原位恢复', () => {
    const html = renderRoles(null);
    expect(formCount(html)).toBe(0);
    expect(cardCount(html)).toBe(3);
    expectOrder(html, ['<span class="ta-card-name">Alpha</span>', '<span class="ta-card-name">Beta</span>', '<span class="ta-card-name">Gamma</span>']);
  });

  it('防御：editing 非 null 但没有 form 节点 → 不插槽、不吞卡片（全部照常渲染）', () => {
    const html = renderToStaticMarkup(
      renderRoleCards({ t: tr(), roles: ROLES, editing: { role: ROLES[1]! }, onNew: noop, onEdit: noop, onCopy: noop, onDelete: noop }),
    );
    expect(formCount(html)).toBe(0);
    expect(cardCount(html)).toBe(3);
    expect(html).toContain('<span class="ta-card-name">Beta</span>');
  });
});

// ———————————————— ③ 分组：元素树顺序（与角色同矩阵） ————————————————

describe('renderTeamCards：编辑表单替换被编辑分组原位（与角色视图一致）', () => {
  it('编辑中间项 → [评审组卡, 表单, 测试组卡]；发布组卡片不再单独出现', () => {
    const html = renderTeams({ team: TEAMS[1]! });
    expect(cardCount(html)).toBe(2);
    expect(formCount(html)).toBe(1);
    expectOrder(html, ['<span class="ta-card-name">评审组</span>', 'aria-label="编辑普通任务组"', '<span class="ta-card-name">测试组</span>']);
    expect(html).not.toContain('<span class="ta-card-name">发布组</span>');
    expect(html).toMatch(/<ul class="ta-cards">[\s\S]*aria-label="编辑普通任务组"/);
  });

  it('编辑首项 / 末项 → 表单分别在最前 / 最后', () => {
    const first = renderTeams({ team: TEAMS[0]! });
    expectOrder(first, ['aria-label="编辑普通任务组"', '<span class="ta-card-name">发布组</span>', '<span class="ta-card-name">测试组</span>']);
    expect(first).not.toContain('<span class="ta-card-name">评审组</span>');

    const last = renderTeams({ team: TEAMS[2]! });
    expectOrder(last, ['<span class="ta-card-name">评审组</span>', '<span class="ta-card-name">发布组</span>', 'aria-label="编辑普通任务组"']);
    expect(last).not.toContain('<span class="ta-card-name">测试组</span>');
  });

  it('新建 → 表单置顶；复制 → 表单插在源分组之后（源卡保留）', () => {
    const created = renderTeams({ team: null });
    expect(cardCount(created)).toBe(3);
    expectOrder(created, ['aria-label="新建普通任务组"', '<span class="ta-card-name">评审组</span>', '<span class="ta-card-name">发布组</span>', '<span class="ta-card-name">测试组</span>']);

    const source = TEAMS[1]!;
    const copy = renderTeams({ team: null, copyOf: source, initialValues: teamCopyTarget(source, ['评审组']).initialValues });
    expect(cardCount(copy)).toBe(3);
    expectOrder(copy, ['<span class="ta-card-name">评审组</span>', '<span class="ta-card-name">发布组</span>', 'aria-label="复制分组"', '<span class="ta-card-name">测试组</span>']);
  });

  it('取消/保存后恢复；表单 `<li>` 不加额外布局（列表仍是既有 ta-cards flex 列）', () => {
    const html = renderTeams(null);
    expect(formCount(html)).toBe(0);
    expect(cardCount(html)).toBe(3);
    expectOrder(html, ['<span class="ta-card-name">评审组</span>', '<span class="ta-card-name">发布组</span>', '<span class="ta-card-name">测试组</span>']);

    // 表单 li 不带额外 class / 属性（不新加布局骨架，维持既有 card 间距）
    const withForm = renderTeams({ team: TEAMS[1]! });
    expect(withForm).toContain('<li><form class="ta-form"');
    expect(withForm).toContain('<ul class="ta-cards">');
  });

  it('防御：editing 非 null 但没有 form 节点 → 全部卡片照常渲染', () => {
    const html = renderToStaticMarkup(
      renderTeamCards({ t: tr(), roles: ROLES, teams: TEAMS, editing: { team: TEAMS[1]! }, onNew: noop, onEdit: noop, onCopy: noop, onDelete: noop }),
    );
    expect(formCount(html)).toBe(0);
    expect(cardCount(html)).toBe(3);
    expect(html).toContain('<span class="ta-card-name">发布组</span>');
  });
});

// ———————————————— ④ 空列表空态 ————————————————

describe('空列表：空态保持；正在新建时只渲染表单', () => {
  it('角色：空库 + 列表态 → 空态文案；空库 + 新建 → 表单置顶、无空态', () => {
    expect(renderRoles(null, [])).toContain('还没有角色');
    const html = renderRoles({ role: null }, []);
    expect(html).not.toContain('还没有角色');
    expect(formCount(html)).toBe(1);
    expect(html).toContain('aria-label="新建角色"');
  });

  it('分组：空库 + 列表态 → 空态文案；空库 + 新建 → 表单置顶、无空态', () => {
    expect(renderTeams(null, [])).toContain('还没有普通任务组');
    const html = renderTeams({ team: null }, []);
    expect(html).not.toContain('还没有普通任务组');
    expect(formCount(html)).toBe(1);
    expect(html).toContain('aria-label="新建普通任务组"');
  });

  it('全库只有一项且正在编辑它 → 只剩表单（无空态文案，卡片被替换）', () => {
    const onlyRole = [role({ id: 'role-only', name: 'Solo' })];
    const rolesHtml = renderRoles({ role: onlyRole[0]! }, onlyRole);
    expect(rolesHtml).not.toContain('还没有角色');
    expect(formCount(rolesHtml)).toBe(1);
    expect(cardCount(rolesHtml)).toBe(0);

    const onlyTeam = [team({ id: 'team-only', name: '独组' })];
    const teamsHtml = renderTeams({ team: onlyTeam[0]! }, onlyTeam);
    expect(teamsHtml).not.toContain('还没有普通任务组');
    expect(formCount(teamsHtml)).toBe(1);
    expect(cardCount(teamsHtml)).toBe(0);
  });
});

// ———————————————— ⑤ 视图接线（源码护栏） ————————————————

describe('视图接线：表单作为 form 传入渲染函数、列表不再内联渲染（源码护栏）', () => {
  const srcOf = (name: string): string =>
    fs.readFileSync(path.resolve(import.meta.dirname, '..', '..', 'plugins', 'teamagents', 'src', 'ui', name), 'utf8');

  it('roles-view：renderRoleCards({...form:<RoleForm...>...})，且不再内联 props.roles.map 渲染列表', () => {
    const src = srcOf('roles-view.tsx');
    expect(src).toContain('renderRoleCards({');
    expect(src).toMatch(/renderRoleCards\(\{[\s\S]{0,400}?<RoleForm/);
    expect(src).toMatch(/renderRoleCards\(\{[\s\S]{0,400}?\bediting,/);
    expect(src).not.toContain('props.roles.map((role)');
  });

  it('groups-view：renderTeamCards({...form:<TeamForm...>...})，且不再内联 props.teams.map 渲染列表', () => {
    const src = srcOf('groups-view.tsx');
    expect(src).toContain('renderTeamCards({');
    expect(src).toMatch(/renderTeamCards\(\{[\s\S]{0,400}?<TeamForm/);
    expect(src).toMatch(/renderTeamCards\(\{[\s\S]{0,400}?\bediting,/);
    expect(src).not.toContain('props.teams.map((team)');
  });
});
