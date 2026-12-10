// M28-4（flow-dev-plan §7.2–§7.4）：分组视图两区块（普通任务组 / 流程任务组）的渲染守门。
//
// 覆盖：
// ① 两区块结构——`<section data-kind="plain"|"flow">`、各自标题/新建按钮、**没有类型切换控件**、
//    各自空态整句文案；
// ② 卡片——plain 卡（成员色点/计数/成员名/含团队约定徽标、编辑·复制·删除、**无**节点徽标）与
//    flow 卡（N 节点 · M 分支、被 N 个房间使用（快照运行）、成员由节点推导、编辑流程图·复制·删除）；
//    坏图 flow 组（storedKind=flow + graphError）必须留在流程区块并显示「流程图损坏」；
// ③ 区块归属 / 坏图判定 / 删除文案三个纯函数矩阵（含老 Host 缺字段的降级）；
// ④ 普通组表单精简——四字段、无会话策略/lifecycle/流程勾选、团队约定 6 行 + 4000 计数、
//    名称 ≤60 / 描述 ≤200 的即时超长文案、**成员允许为空**；
// ⑤ 列表骨架 2 行（§7.4）；
// ⑥ 流程编辑器壳（M28-4 最小壳）+ 两条接线：新建 → create、编辑流程图 → edit(teamId)；
// ⑦ i18n：新增 key 中英双侧、占位符齐平，旧 `teams.*` 视图键已删除而 hero 共用键仍在。
//
// 手法同既有渲染测试：renderToStaticMarkup + 真字典 t（不引入 jsdom，JSX 一律 React.createElement）。
import fs from 'node:fs';
import path from 'node:path';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import type { Role, Team, TeamRoleEntry } from '../../plugins/teamagents/src/db.js';
import { TEXTS, interpolate, type Translate } from '../../plugins/teamagents/src/ui/i18n.js';
import {
  TEAM_DESCRIPTION_MAX_LENGTH,
  TEAM_NAME_MAX_LENGTH,
  duplicateTeamVia,
  teamDescriptionIssueText,
  teamNameIssueText,
  validateTeamDescription,
  validateTeamName,
  type ConfigApi,
  type TeamDraft,
} from '../../plugins/teamagents/src/ui/logic.js';
import {
  GroupsSkeleton,
  GroupsView,
  groupDeleteBody,
  isFlowGraphBroken,
  renderFlowCards,
  teamSectionOf,
  TeamForm,
  type TeamListRow,
} from '../../plugins/teamagents/src/ui/groups-view.js';
import { FlowEditor } from '../../plugins/teamagents/src/ui/flow-editor.js';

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

const ROLES: Role[] = [
  role({ id: 'role-a', name: 'Reviewer', color: 'blue', sort: 0 }),
  role({ id: 'role-b', name: 'Dev', color: 'green', sort: 1 }),
  role({ id: 'role-c', name: 'QA', color: 'amber', sort: 2 }),
];

function member(roleId: string, name: string, sort: number, color = 'blue'): TeamRoleEntry {
  return { roleId, name, description: '', color, sort };
}

/** 普通任务组的列表行（plain / graph 恒 null） */
function plainTeam(overrides: Partial<TeamListRow> = {}): TeamListRow {
  return {
    id: 'team-plain',
    name: '常规任务开发组',
    description: '任务列表驱动的通用开发组',
    prompt: '',
    kind: 'plain',
    storedKind: 'plain',
    graph: null,
    roles: [member('role-a', 'Reviewer', 0, 'blue'), member('role-b', 'Dev', 1, 'green')],
    memberCount: 2,
    nodeCount: 0,
    edgeCount: 0,
    usedByRooms: 0,
    graphError: null,
    ...overrides,
  };
}

/** 流程任务组的列表行（8 节点 · 9 分支、被 2 个房间使用） */
function flowTeam(overrides: Partial<TeamListRow> = {}): TeamListRow {
  return {
    id: 'team-flow',
    name: '标准开发循环',
    description: '任务规划 → 方案细化 → 代码开发 → 独立测试',
    prompt: '',
    kind: 'flow',
    storedKind: 'flow',
    graph: null,
    roles: [member('role-a', '任务规划', 0), member('role-b', '方案细化', 1)],
    memberCount: 2,
    nodeCount: 8,
    edgeCount: 9,
    usedByRooms: 2,
    graphError: null,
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
  duplicateTeam: async () => ({ ok: true, name: '' }),
};

function render(element: React.ReactElement): string {
  return renderToStaticMarkup(element);
}

/** 取某一区块的标记段（两区块平级、不嵌套，所以到下一个 `</section>` 就是本区块） */
function sectionHtml(html: string, kind: 'plain' | 'flow'): string {
  const start = html.indexOf(`data-kind="${kind}"`);
  expect(start, `缺少 ${kind} 区块`).toBeGreaterThan(-1);
  const end = html.indexOf('</section>', start);
  expect(end, `缺少 ${kind} 区块闭合`).toBeGreaterThan(-1);
  return html.slice(start, end);
}

/** 取源码中 from 起、到下一个 to 之前的片段（函数体足够用；缺锚点即红） */
function sourceSection(source: string, from: string, to: string): string {
  const start = source.indexOf(from);
  expect(start, `缺少锚点 ${from}`).toBeGreaterThan(-1);
  const end = source.indexOf(to, start + from.length);
  expect(end, `缺少锚点 ${to}`).toBeGreaterThan(-1);
  return source.slice(start, end);
}

interface TreeElement {
  type: unknown;
  props: Record<string, unknown>;
}

/** 把元素树摊平成数组（只用于接线断言；不引入 React 内部 API） */
function collectElements(node: React.ReactNode, out: TreeElement[] = []): TreeElement[] {
  if (node === null || node === undefined || typeof node === 'boolean') return out;
  if (typeof node === 'string' || typeof node === 'number') return out;
  if (Array.isArray(node)) {
    for (const child of node as React.ReactNode[]) collectElements(child, out);
    return out;
  }
  const element = node as TreeElement;
  out.push(element);
  collectElements(element.props['children'] as React.ReactNode, out);
  return out;
}

/** 用 Probe 拿组件返回的元素树（直接调用组件函数，hooks 在真实渲染期执行） */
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

// ———————————————— ① 两区块结构（无类型切换控件） ————————————————

describe('分组视图：普通 / 流程两区块（§7.2）', () => {
  it('两个 section（data-kind）+ 各自标题与新建按钮；没有类型切换控件', () => {
    const html = render(React.createElement(GroupsView, { t: tr(), roles: ROLES, teams: [], api: noopApi }));
    // 恰好两个分组区块
    expect(html.match(/<section class="ta-group-section" data-kind="/g)?.length).toBe(2);
    expect(sectionHtml(html, 'plain')).toContain('普通任务组');
    expect(sectionHtml(html, 'plain')).toContain('＋ 新建普通任务组');
    expect(sectionHtml(html, 'flow')).toContain('流程任务组');
    expect(sectionHtml(html, 'flow')).toContain('＋ 新建流程任务组');
    // 没有「普通 / 流程」切换控件：空列表下不出现下拉与单选，也没有切换按钮组
    expect(html).not.toContain('<select');
    expect(html).not.toContain('type="radio"');
    expect(html).not.toContain('data-kind="switch"');
    expect(html).not.toContain('ta-segmented');
  });

  it('两区块空态各自一句文案 + 各自新建（互不吞并）', () => {
    const html = render(React.createElement(GroupsView, { t: tr(), roles: ROLES, teams: [], api: noopApi }));
    const plain = sectionHtml(html, 'plain');
    const flow = sectionHtml(html, 'flow');
    expect(plain).toContain('还没有普通任务组。新建一个，配置角色与团队约定即可开房。');
    expect(flow).toContain('还没有流程任务组。新建一个，用流程图编排每一步的角色与分支。');
    // 空态带本区块的新建按钮（两个区块各一个）
    expect(plain).toContain('＋ 新建普通任务组');
    expect(flow).toContain('＋ 新建流程任务组');
  });

  it('英文界面：两区块标题 / 新建按钮 / 空态走 en 字典', () => {
    const html = render(React.createElement(GroupsView, { t: tr('en'), roles: ROLES, teams: [], api: noopApi }));
    expect(html).toContain('Plain groups');
    expect(html).toContain('Flow groups');
    expect(html).toContain('+ New plain group');
    expect(html).toContain('+ New flow group');
    expect(html).toContain('No plain groups yet');
    expect(html).toContain('No flow groups yet');
  });
});

// ———————————————— ② 卡片 ————————————————

describe('普通任务组卡片（沿用既有分组卡样式）', () => {
  it('名称/描述/成员色点/成员数/成员名/含团队约定徽标 + 编辑·复制·删除；没有节点/分支徽标', () => {
    const html = render(
      React.createElement(GroupsView, {
        t: tr(),
        roles: ROLES,
        teams: [plainTeam({ prompt: '每轮先出简报' })],
        api: noopApi,
      }),
    );
    const plain = sectionHtml(html, 'plain');
    expect(plain).toContain('常规任务开发组');
    expect(plain).toContain('任务列表驱动的通用开发组');
    expect(plain).toContain('class="ta-dot" data-color="blue"');
    expect(plain).toContain('class="ta-dot" data-color="green"');
    expect(plain).toContain('2 名成员');
    expect(plain).toContain('title="Reviewer, Dev"');
    expect(plain).toContain('含团队约定');
    expect(plain).toContain('>编辑<');
    expect(plain).toContain('>复制<');
    expect(plain).toContain('>删除<');
    // 普通组没有图：不显示节点/分支徽标，也不出现「编辑流程图」
    expect(plain).not.toContain('节点 · ');
    expect(plain).not.toContain('编辑流程图');
    // 流程区块此时是空态（不与普通组混排）
    expect(sectionHtml(html, 'flow')).toContain('还没有流程任务组');
    expect(sectionHtml(html, 'flow')).not.toContain('常规任务开发组');
  });

  it('停用成员的计数/色点口径与 hero 卡片一致（只数启用成员并标注被跳过）', () => {
    const html = render(
      React.createElement(GroupsView, {
        t: tr(),
        roles: [role({ id: 'role-a', name: 'Reviewer' }), role({ id: 'role-b', name: 'Dev', color: 'green', enabled: false })],
        teams: [plainTeam()],
        api: noopApi,
      }),
    );
    expect(html).toContain('1 名成员');
    expect(html).toContain('1 名已停用（开启时跳过）');
    expect(html).not.toContain('class="ta-dot" data-color="green"');
  });
});

describe('流程任务组卡片（徽标 / 使用中 / 坏图）', () => {
  it('N 节点 · M 分支 + 被 N 个房间使用（快照运行）+ 成员由节点推导 + 编辑流程图·复制·删除', () => {
    const html = render(React.createElement(GroupsView, { t: tr(), roles: ROLES, teams: [flowTeam()], api: noopApi }));
    const flow = sectionHtml(html, 'flow');
    expect(flow).toContain('标准开发循环');
    expect(flow).toContain('8 节点 · 9 分支');
    expect(flow).toContain('被 2 个房间使用（快照运行）');
    expect(flow).toContain('成员由节点推导：任务规划、方案细化');
    expect(flow).toContain('>编辑流程图<');
    expect(flow).toContain('>复制<');
    expect(flow).toContain('>删除<');
    // 流程卡不显示成员色点/名册计数（成员由节点推导，不是手选名册）
    expect(flow).not.toContain('class="ta-dot"');
    expect(flow).not.toContain('2 名成员');
    // 普通区块是空态，不混入流程卡
    expect(sectionHtml(html, 'plain')).toContain('还没有普通任务组');
  });

  it('usedByRooms = 0 → 不渲染「被 0 个房间使用」', () => {
    const html = render(
      React.createElement(GroupsView, { t: tr(), roles: ROLES, teams: [flowTeam({ usedByRooms: 0 })], api: noopApi }),
    );
    expect(html).not.toContain('被 0 个房间使用');
    expect(html).toContain('8 节点 · 9 分支');
  });

  it('坏图 flow 组（kind 降级 plain + storedKind flow + graphError）留在流程区块并显示「流程图损坏」', () => {
    const broken = flowTeam({
      id: 'team-broken',
      name: '临时修复流程',
      kind: 'plain', // 读路径降级后的有效模式
      storedKind: 'flow', // 库里的原始模式
      graph: null,
      nodeCount: 0,
      edgeCount: 0,
      graphError: 'teams.graph 不是合法 JSON',
      roles: [],
    });
    const html = render(React.createElement(GroupsView, { t: tr(), roles: ROLES, teams: [broken], api: noopApi }));
    const flow = sectionHtml(html, 'flow');
    expect(flow).toContain('临时修复流程');
    expect(flow).toContain('流程图损坏');
    // 读不出来的图不报「0 节点 · 0 分支」（会误导成空图）
    expect(flow).not.toContain('0 节点 · 0 分支');
    // 不放错区块（否则会被当成普通组、图彻底不可见）
    const plain = sectionHtml(html, 'plain');
    expect(plain).not.toContain('临时修复流程');
    expect(plain).toContain('还没有普通任务组');
    expect(html).toContain('data-kind="flow-broken"');
  });

  it('英文界面徽标走 en 字典（nodes · branches / Used by rooms）', () => {
    const html = render(React.createElement(GroupsView, { t: tr('en'), roles: ROLES, teams: [flowTeam()], api: noopApi }));
    expect(html).toContain('8 nodes · 9 branches');
    expect(html).toContain('Used by 2 rooms (snapshot run)');
    expect(html).toContain('Edit flow chart');
  });
});

// ———————————————— ③ 纯函数：区块归属 / 坏图 / 删除文案 ————————————————

describe('teamSectionOf / isFlowGraphBroken / groupDeleteBody', () => {
  it('区块归属按原始 storedKind，其次降级后的 kind；老数据缺字段按普通组', () => {
    expect(teamSectionOf(flowTeam())).toBe('flow');
    // 坏图组：kind 已降级成 plain，但 storedKind 仍是 flow
    expect(teamSectionOf(flowTeam({ kind: 'plain', storedKind: 'flow' }))).toBe('flow');
    expect(teamSectionOf(plainTeam())).toBe('plain');
    // storedKind 与 kind 冲突时以原始列为准（防御）
    expect(teamSectionOf(plainTeam({ kind: 'flow', storedKind: 'plain' }))).toBe('plain');
    // 老 Host / 老测试 fixture：两个字段都缺 → 普通组
    expect(teamSectionOf(plainTeam({ kind: undefined as unknown as Team['kind'], storedKind: undefined }))).toBe('plain');
  });

  it('坏图判定只看 flow 组且 graphError 非空', () => {
    expect(isFlowGraphBroken(flowTeam())).toBe(false);
    expect(isFlowGraphBroken(flowTeam({ graphError: null }))).toBe(false);
    expect(isFlowGraphBroken(flowTeam({ graphError: '' }))).toBe(false);
    expect(isFlowGraphBroken(flowTeam({ graphError: '坏 JSON' }))).toBe(true);
    // 普通组即便带了脏的 graphError 也不算坏图（不是流程图）
    expect(isFlowGraphBroken(plainTeam({ graphError: '脏数据' }))).toBe(false);
  });

  it('删除文案：flow 组被房间使用时追加「（有 N 个房间正在使用它的快照）」', () => {
    const base = TEXTS.zh['groups.delete.body']!;
    expect(groupDeleteBody(plainTeam({ usedByRooms: 3 }), tr())).toBe(base);
    expect(groupDeleteBody(flowTeam({ usedByRooms: 0 }), tr())).toBe(base);
    const used = groupDeleteBody(flowTeam({ usedByRooms: 3 }), tr());
    expect(used).toBe(`${base}（有 3 个房间正在使用它的快照）`);
    // 英文侧同样追加
    expect(groupDeleteBody(flowTeam({ usedByRooms: 1 }), tr('en'))).toContain('(1 rooms are using its snapshot)');
  });

  it('renderFlowCards 可直接渲染（空列表 = 流程空态），与视图内一致', () => {
    const empty = render(
      renderFlowCards({ t: tr(), teams: [], onNew: () => undefined, onEditFlow: () => undefined, onCopy: () => undefined, onDelete: () => undefined }),
    );
    expect(empty).toContain('还没有流程任务组');
    const one = render(
      renderFlowCards({ t: tr(), teams: [flowTeam()], onNew: () => undefined, onEditFlow: () => undefined, onCopy: () => undefined, onDelete: () => undefined }),
    );
    expect(one).toContain('8 节点 · 9 分支');
  });
});

// ———————————————— ④ 普通组表单（精简） ————————————————

describe('普通任务组表单（§7.3 精简）', () => {
  function formHtml(initial: Team | null = plainTeam(), locale: 'zh' | 'en' = 'zh'): string {
    return render(
      React.createElement(TeamForm, {
        t: tr(locale),
        roles: ROLES,
        initial,
        onSubmit: async () => true,
        onCancel: () => undefined,
      }),
    );
  }

  it('四字段齐全：名称* / 身份描述 / 团队约定（6 行 + 4000 计数）/ 成员角色', () => {
    const html = formHtml();
    expect(html).toContain('名称 *');
    expect(html).toContain('身份描述');
    expect(html).toContain('团队约定（可选）');
    expect(html).toContain('rows="6"');
    expect(html).toContain('0 / 4000 字符');
    expect(html).toContain('成员角色（顺序即名册顺序）');
    expect(html).toContain('上移');
    expect(html).toContain('下移');
    expect(html).toContain('移除');
  });

  it('删掉的字段不再出现：会话策略 / lifecycle / 开发循环勾选（flowTemplate）', () => {
    const html = formHtml();
    expect(html).not.toContain('会话策略');
    expect(html).not.toContain('lifecycle');
    expect(html).not.toContain('开发循环');
    expect(html).not.toContain('flowTemplate');
    expect(html).not.toContain('type="checkbox"');
    const en = formHtml(plainTeam(), 'en');
    expect(en).not.toContain('Session policy');
    expect(en).not.toContain('lifecycle');
  });

  it('身份描述超长（> 200）即时给三段式前两段；恰好 200 不报错', () => {
    const over = formHtml(plainTeam({ description: '约'.repeat(TEAM_DESCRIPTION_MAX_LENGTH + 1) }));
    expect(over).toContain('身份描述超长（201 / 200 字符）');
    expect(over).toContain('删减到 200 字符以内');
    expect(over).toContain('class="ta-field-error"');
    const exact = formHtml(plainTeam({ description: '约'.repeat(TEAM_DESCRIPTION_MAX_LENGTH) }));
    expect(exact).not.toContain('身份描述超长');
  });

  it('名称 ≤60：纯函数 + 文案（表单在首次提交后才显示内联错误，所以这里锁校验与文案）', () => {
    expect(TEAM_NAME_MAX_LENGTH).toBe(60);
    expect(validateTeamName('')).toBe('required');
    expect(validateTeamName('  ')).toBe('required');
    expect(validateTeamName('常规任务开发组')).toBeNull();
    expect(validateTeamName('约'.repeat(60))).toBeNull();
    expect(validateTeamName('约'.repeat(61))).toBe('too-long');
    // 首尾空白不顶内容（与团队约定同口径）
    expect(validateTeamName(`  ${'约'.repeat(60)}  `)).toBeNull();
    const text = teamNameIssueText('too-long', tr(), 61);
    expect(text.summary).toBe('分组名超长（61 / 60 字符）');
    expect(text.hint).toContain('删减到 60 字符以内');
    // 必填分支文案不变（既有断言口径）
    expect(teamNameIssueText('required', tr()).summary).toBe('分组名不能为空');
    // 描述侧同样的边界
    expect(TEAM_DESCRIPTION_MAX_LENGTH).toBe(200);
    expect(validateTeamDescription('约'.repeat(200))).toBeNull();
    expect(validateTeamDescription('约'.repeat(201))).toBe('too-long');
    expect(teamDescriptionIssueText(201, tr()).summary).toBe('身份描述超长（201 / 200 字符）');
    expect(teamDescriptionIssueText(201, tr('en')).summary).toContain('201 / 200');
  });

  it('成员角色不强制至少 1 个：空名册照常显示「尚未选择成员」并可提交（roleIds 为空数组）', async () => {
    const empty = plainTeam({ roles: [] });
    const html = formHtml(empty);
    expect(html).toContain('尚未选择成员');
    expect(html).not.toContain('ta-field-error');

    // 真提交路径：名称非空 → 不挡提交，payload 的 roleIds 是空数组
    let submitted: TeamDraft | null = null;
    const tree = captureElement(() =>
      TeamForm({
        t: tr(),
        roles: ROLES,
        initial: empty,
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
    expect(submitted).not.toBeNull();
    expect(submitted!.roleIds).toEqual([]);
  });

  it('成员行仍有上下移与移除、添加下拉只列启用角色（精简不删交互）', () => {
    const html = formHtml(
      plainTeam({
        roles: [member('role-a', 'Reviewer', 0), member('role-b', 'Dev', 1)],
      }),
    );
    // 首行上移 + 末行下移 + pendingAdd 空时的「添加」按钮 = 3 处禁用
    expect(html.match(/disabled=""/g)?.length).toBe(3);
    expect(html).toContain('value="role-c"');
    expect(html).not.toContain('value="role-a"');
    expect(html).not.toContain('value="role-b"');
  });
});

// ———————————————— ⑤ 列表骨架（§7.4） ————————————————

describe('列表装载骨架（2 行）', () => {
  it('两个骨架行 + role=status + aria-label 文案（中英）', () => {
    const html = render(React.createElement(GroupsSkeleton, { t: tr() }));
    expect(html.match(/class="ta-skeleton-row"/g)?.length).toBe(2);
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('aria-label="读取分组…"');
    expect(render(React.createElement(GroupsSkeleton, { t: tr('en') }))).toContain('aria-label="Loading groups…"');
  });

  it('config-page：分组视图装载中渲染骨架、角色视图仍是页面 loading（源码护栏）', () => {
    const page = fs.readFileSync(
      path.resolve(import.meta.dirname, '..', '..', 'plugins', 'teamagents', 'src', 'ui', 'config-page.tsx'),
      'utf8',
    );
    expect(page).toContain('<GroupsSkeleton t={t} />');
    expect(page).toContain("<LoadingState text={t('page.loading')} />");
  });
});

// ———————————————— ⑥ 编辑器接线（新建 / 编辑流程图） ————————————————

describe('流程编辑器接线（§7.1）：新建不发请求、编辑带 teamId', () => {
  it('点「＋ 新建流程任务组」→ {mode:"create"}；点「编辑流程图」→ {mode:"edit", teamId}', () => {
    const open = vi.fn();
    const tree = captureElement(() =>
      GroupsView({
        t: tr(),
        roles: ROLES,
        teams: [plainTeam(), flowTeam()],
        api: noopApi,
        onOpenFlowEditor: open,
      }),
    );
    const newFlow = buttons(tree, '＋ 新建流程任务组');
    expect(newFlow).toHaveLength(1);
    (newFlow[0]?.props['onClick'] as () => void)();
    expect(open).toHaveBeenCalledWith({ mode: 'create' });

    const editFlow = buttons(tree, '编辑流程图');
    expect(editFlow).toHaveLength(1);
    (editFlow[0]?.props['onClick'] as () => void)();
    expect(open).toHaveBeenCalledWith({ mode: 'edit', teamId: 'team-flow' });
  });

  it('两区块「复制」都从 requestCopy 分发：plain → 预填表单（teamCopyTarget），flow → Host duplicate', () => {
    const src = fs.readFileSync(
      path.resolve(import.meta.dirname, '..', '..', 'plugins', 'teamagents', 'src', 'ui', 'groups-view.tsx'),
      'utf8',
    );
    // 两区块共用同一个入口（按钮语义一致），由 requestCopy 按 kind 分发
    expect(src.match(/onCopy: requestCopy/g)?.length).toBe(2);
    expect(src).toContain('const requestCopy');
    expect(src).toContain("if (teamSectionOf(team) === 'flow')");
    expect(src).toContain('duplicateFlowGroup(team)');
    // plain 分支保持既有预填新建表单语义（D70）
    expect(src).toContain('teamCopyTarget(');
    // flow 分支不碰表单：duplicateFlowGroup 只调 api.duplicateTeam，不 setEditing / 不 requestEdit
    const flowCopy = sourceSection(src, 'const duplicateFlowGroup', 'const requestCopy');
    expect(flowCopy).toContain('api.duplicateTeam(');
    expect(flowCopy).not.toContain('setEditing');
    expect(flowCopy).not.toContain('requestEdit');
    expect(flowCopy).not.toContain('TeamForm');
  });
});

// ———————————————— ⑥b flow 组复制走 Host duplicate（§7.2 / §2.4） ————————————————

describe('flow 组复制：POST /teams/duplicate（图深拷贝，绝不落成普通组）', () => {
  it('duplicateTeamVia：URL = /teams/duplicate、body 只有 {sourceId}，回执名字用于提示', async () => {
    const calls: Array<{ suffix: string; body: unknown }> = [];
    const post = async (suffix: string, body: { sourceId: string }): Promise<unknown> => {
      calls.push({ suffix, body });
      return { team: { id: 'team-copy', name: '标准开发循环-副本' } };
    };
    const result = await duplicateTeamVia(post, 'team-flow');
    expect(calls).toEqual([{ suffix: '/teams/duplicate', body: { sourceId: 'team-flow' } }]);
    // 不传 name：副本名由 Host 递增（<原名>-副本），Client 不预设
    expect(Object.keys(calls[0]!.body as object)).toEqual(['sourceId']);
    expect(result).toEqual({ ok: true, name: '标准开发循环-副本' });
  });

  it('duplicateTeamVia：回执缺 team.name → 空串（调用方退回源名）；请求失败 → {ok:false} 原样带回', async () => {
    expect(await duplicateTeamVia(async () => ({}), 'team-flow')).toEqual({ ok: true, name: '' });
    const error = new Error('HTTP 400');
    const failed = await duplicateTeamVia(async () => {
      throw error;
    }, 'team-flow');
    expect(failed.ok).toBe(false);
    if (!failed.ok) expect(failed.error).toBe(error);
  });

  it('点 flow 卡「复制」→ 只调 api.duplicateTeam(sourceId)（不发 create/update、不打开表单）', () => {
    const duplicateTeam = vi.fn(async () => ({ ok: true as const, name: '标准开发循环-副本' }));
    const createTeam = vi.fn(async () => ({ ok: true as const }));
    const updateTeam = vi.fn(async () => ({ ok: true as const }));
    const api: ConfigApi = { ...noopApi, duplicateTeam, createTeam, updateTeam };
    // 只放流程组：此时唯一一个「复制」按钮就属于流程卡
    const tree = captureElement(() => GroupsView({ t: tr(), roles: ROLES, teams: [flowTeam()], api }));
    const copyButtons = buttons(tree, '复制');
    expect(copyButtons).toHaveLength(1);
    (copyButtons[0]?.props['onClick'] as () => void)();
    expect(duplicateTeam).toHaveBeenCalledTimes(1);
    expect(duplicateTeam).toHaveBeenCalledWith('team-flow');
    // 复制不是「保存新建」：create/update 一个都不该发
    expect(createTeam).not.toHaveBeenCalled();
    expect(updateTeam).not.toHaveBeenCalled();
  });

  it('坏图组「复制」禁用 + title 说明（不造半个组），正常流程组不禁用', () => {
    const broken = flowTeam({
      id: 'team-broken',
      name: '临时修复流程',
      kind: 'plain',
      storedKind: 'flow',
      graph: null,
      nodeCount: 0,
      edgeCount: 0,
      graphError: 'teams.graph 不是合法 JSON',
      roles: [],
    });
    const html = render(
      renderFlowCards({
        t: tr(),
        teams: [flowTeam(), broken],
        onNew: () => undefined,
        onEditFlow: () => undefined,
        onCopy: () => {
          throw new Error('坏图组的复制按钮不该被点到');
        },
        onDelete: () => undefined,
      }),
    );
    // 两张卡：第一张（正常）复制可用，第二张（坏图）禁用并带原因
    const segments = html.split('>复制<');
    expect(segments).toHaveLength(3); // 两张卡各一个「复制」
    expect(segments[0]).not.toContain('disabled');
    expect(segments[1]).toContain('disabled');
    expect(segments[1]).toContain('流程图损坏，复制不出可用的流程组');
    expect(html).toContain('title="流程图损坏，复制不出可用的流程组；先在编辑器里修好流程图再复制。"');
  });

  it('config-page 的 api 把 duplicateTeam 接到 Host duplicate，并在成功后静默刷新（源码护栏）', () => {
    const page = fs.readFileSync(
      path.resolve(import.meta.dirname, '..', '..', 'plugins', 'teamagents', 'src', 'ui', 'config-page.tsx'),
      'utf8',
    );
    expect(page).toContain('duplicateTeam: async (sourceId)');
    expect(page).toContain('duplicateTeamVia(');
    expect(page).toContain('if (result.ok) await load(false)');
  });
});

describe('流程编辑器壳（M28-4 最小壳）', () => {
  function editorProps(team?: Team): Parameters<typeof FlowEditor>[0] {
    return {
      t: tr(),
      roles: ROLES,
      ...(team === undefined ? {} : { team }),
      mode: team === undefined ? 'create' : 'edit',
      api: { createFlowTeam: async () => ({ ok: true }), updateFlowTeam: async () => ({ ok: true }) },
      onClose: () => undefined,
      onSaved: () => undefined,
    };
  }

  it('工具条「← 返回」+ 名称 + 状态字 +「保存」禁用；body 是 M28-5 占位（没有画布/节点/校验）', () => {
    const html = render(React.createElement(FlowEditor, editorProps(flowTeam())));
    expect(html).toContain('← 返回');
    expect(html).toContain('value="标准开发循环"');
    expect(html).toContain('就绪');
    // §7.4：装载失败时「保存」禁用——本里程碑编辑器壳没有保存逻辑，保存按钮恒禁用（M28-5 接）
    const saveAt = html.indexOf('>保存<');
    expect(saveAt).toBeGreaterThan(-1);
    expect(html.slice(Math.max(0, saveAt - 200), saveAt)).toContain('disabled');
    expect(html).toContain('流程编辑器（M28-5）');
    // 本里程碑不实现画布/节点/连线/校验/撤销
    expect(html).not.toContain('ta-flow-canvas');
    expect(html).not.toContain('ta-flow-node');
    expect(html).not.toContain('自动布局');
    expect(html).not.toContain('撤销');
    expect(html).not.toContain('校验');
  });

  it('新建态：无 team 时名称空、占位文案走 en 字典', () => {
    const zh = render(React.createElement(FlowEditor, editorProps()));
    expect(zh).toContain('placeholder="未命名流程任务组"');
    const en = render(React.createElement(FlowEditor, { ...editorProps(), t: tr('en') }));
    expect(en).toContain('← Back');
    expect(en).toContain('Flow editor (M28-5)');
  });

  it('返回脏检查接线：dirty 时先弹「放弃未保存的修改？」（源码护栏，无 DOM 渲染器）', () => {
    const src = fs.readFileSync(
      path.resolve(import.meta.dirname, '..', '..', 'plugins', 'teamagents', 'src', 'ui', 'flow-editor.tsx'),
      'utf8',
    );
    expect(src).toContain('const dirty = name.trim() !== initialName.trim()');
    expect(src).toContain('if (dirty) {');
    expect(src).toContain('setPendingClose(true)');
    expect(src).toContain("title={t('form.discard.title')}");
    expect(src).toContain('onConfirm={() => {');
  });
});

// ———————————————— ⑦ i18n ————————————————

describe('M28-4 文案（zh / en 双字典）', () => {
  const required = [
    'groups.plain.title',
    'groups.flow.title',
    'groups.plain.new',
    'groups.flow.new',
    'groups.plain.empty',
    'groups.flow.empty',
    'groups.flow.meta',
    'groups.usedBy',
    'groups.flow.broken',
    'groups.flow.members',
    'groups.copied',
    'groups.copy.brokenHint',
    'groups.delete.usedBy',
    'groups.loading',
    'groups.plain.form.new',
    'groups.plain.form.edit',
    'flow.editGraph',
    'flow.members.derived',
    'flow.editor.back',
    'flow.editor.ready',
    'flow.editor.save',
    'flow.editor.placeholder',
    'flow.editor.graphBrokenHint',
    'nav.groups',
    'team.nameError.too-long.summary',
    'team.nameError.too-long.hint',
    'team.descriptionError.tooLong.summary',
    'team.descriptionError.tooLong.hint',
  ];

  it('新增 key 两侧都有且非空', () => {
    for (const key of required) {
      expect(TEXTS.zh[key]?.trim(), `zh:${key}`).not.toBe('');
      expect(TEXTS.en[key]?.trim(), `en:${key}`).not.toBe('');
    }
  });

  it('占位符两侧齐平：节点/分支数、房间数、成员名、超长字符数', () => {
    for (const key of ['groups.flow.meta', 'groups.flow.members', 'groups.usedBy', 'groups.delete.usedBy']) {
      const zhPlaceholders = [...TEXTS.zh[key]!.matchAll(/\{([a-zA-Z]+)\}/g)].map((match) => match[1]).sort();
      const enPlaceholders = [...TEXTS.en[key]!.matchAll(/\{([a-zA-Z]+)\}/g)].map((match) => match[1]).sort();
      expect(enPlaceholders, key).toEqual(zhPlaceholders);
    }
    expect(TEXTS.zh['groups.flow.meta']).toContain('{nodes}');
    expect(TEXTS.zh['groups.flow.meta']).toContain('{edges}');
    expect(TEXTS.zh['groups.usedBy']).toContain('{count}');
    expect(TEXTS.zh['team.nameError.too-long.summary']).toContain('{max}');
    expect(TEXTS.en['team.descriptionError.tooLong.summary']).toContain('{max}');
  });

  it('配置页/表单的固定文案口径（两区块标题、坏图文案、成员推导说明）', () => {
    expect(TEXTS.zh['groups.plain.title']).toBe('普通任务组');
    expect(TEXTS.zh['groups.flow.title']).toBe('流程任务组');
    expect(TEXTS.zh['groups.plain.empty']).toContain('配置角色与团队约定');
    expect(TEXTS.zh['groups.flow.empty']).toContain('用流程图编排');
    expect(TEXTS.zh['groups.flow.broken']).toBe('流程图损坏');
    expect(TEXTS.zh['groups.flow.meta']).toBe('{nodes} 节点 · {edges} 分支');
    expect(TEXTS.zh['groups.usedBy']).toBe('被 {count} 个房间使用（快照运行）');
    expect(TEXTS.zh['flow.members.derived']).toContain('成员由节点角色自动生成');
    expect(TEXTS.zh['flow.editGraph']).toBe('编辑流程图');
    expect(TEXTS.zh['flow.editor.back']).toBe('← 返回');
    expect(TEXTS.zh['flow.editor.ready']).toBe('就绪');
  });

  it('旧 teams.* 视图键已删除；hero / 分组卡片共用的键仍在', () => {
    for (const key of [
      'teams.new',
      'teams.edit',
      'teams.copy',
      'teams.copy.title',
      'teams.copy.source',
      'teams.delete',
      'teams.empty.title',
      'teams.empty.hint',
      'teams.delete.title',
      'teams.delete.body',
      'teams.delete.cancel',
      'teams.delete.confirm',
      'teams.deleted',
      'nav.teams',
    ]) {
      expect(key in TEXTS.zh, `zh:${key}`).toBe(false);
      expect(key in TEXTS.en, `en:${key}`).toBe(false);
    }
    // 仍被 hero 选择浮层 / 普通组卡片使用
    for (const key of ['teams.members', 'teams.members.disabled', 'teams.noMembers', 'teams.prompt.present', 'teams.prompt.presentHint']) {
      expect(TEXTS.zh[key]?.trim(), `zh:${key}`).not.toBe('');
      expect(TEXTS.en[key]?.trim(), `en:${key}`).not.toBe('');
    }
  });
});
