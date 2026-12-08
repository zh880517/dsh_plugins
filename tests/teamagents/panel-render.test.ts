// 面板展示层结构回归（handoff panel-render 同款手法）：renderToStaticMarkup + 真字典 t，
// 不引入 jsdom、不跑 fetch。覆盖：角色卡列表/空态、角色表单（下拉与自由文本两种形态）、
// 预分组卡（成员色点序列）、预分组表单（成员有序 + 上移/下移按钮态）、确认对话框、
// 三段式错误横幅、诊断空态、页面壳的 loading 相位。交互逻辑已由 client-logic 覆盖。
// 注意：vitest 只收 *.test.ts（不收 .tsx），JSX 一律用 React.createElement（handoff 同款）。
import fs from 'node:fs';
import path from 'node:path';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import type { Role, Team } from '../../plugins/teamagents/src/db.js';
import { TEXTS, interpolate, type Translate } from '../../plugins/teamagents/src/ui/i18n.js';
import { TeamAgentsConfigPage, UnavailablePanel } from '../../plugins/teamagents/src/ui/config-page.js';
import { RoleForm, RolesView } from '../../plugins/teamagents/src/ui/roles-view.js';
import { TeamForm, TeamsView } from '../../plugins/teamagents/src/ui/teams-view.js';
import { ConfirmDialog, ErrorBanner } from '../../plugins/teamagents/src/ui/widgets.js';
import type { ConfigApi, ErrorView, ModelCatalogEntry } from '../../plugins/teamagents/src/ui/logic.js';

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
    // M11：头像（空串 = 自动，按角色名散列）
    avatar: '',
    sort: 10,
    enabled: true,
    // M24（D80）：角色不再有 lifecycle —— 常驻 / 单任务是预分组里的会话策略
    agentPreset: '',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

function team(overrides: Partial<Team> = {}): Team {
  return {
    id: 'team-1',
    name: '评审组',
    description: '代码评审阵容',
    roles: [
      { roleId: 'role-a', name: 'Reviewer', description: '', color: 'blue', sort: 0, lifecycle: 'resident' },
      { roleId: 'role-b', name: 'Dev', description: '', color: 'green', sort: 1, lifecycle: 'resident' },
    ],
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

const CATALOG: ModelCatalogEntry[] = [
  { provider: 'deepseek', model: 'glm-5', reasoningEfforts: ['low', 'high'] },
  { provider: 'openai', model: 'gpt-5', reasoningEfforts: ['medium'] },
];

/** 渲染快捷方式：createElement(props) */
function render(element: React.ReactElement): string {
  return renderToStaticMarkup(element);
}

describe('角色视图', () => {
  it('列表：头像 + 名称 + 描述 + enabled 徽标 + sort + 模型行 + 编辑/删除/新建', () => {
    const roles = [
      role(),
      role({ id: 'role-b', name: 'Dev', description: '开发', color: 'green', enabled: false, sort: 20, provider: '', model: '' }),
    ];
    const html = render(
      React.createElement(RolesView, { t: tr(), roles, models: CATALOG, api: noopApi }),
    );
    expect(html).toContain('Reviewer');
    expect(html).toContain('只读代码审查');
    // M11：卡片头色点换成「头像 × 颜色」——avatar 空串按名字散列（Reviewer → bear，回归锚）
    expect(html).toContain('class="ta-avatar" data-avatar="bun" data-color="blue"');
    expect(html).toContain('class="ta-avatar" data-avatar="cap" data-color="green"');
    expect(html).not.toContain('class="ta-dot" data-color="blue"');
    expect(html).toContain('启用');
    expect(html).toContain('已停用');
    expect(html).toContain('排序 10');
    expect(html).toContain('模型：deepseek · glm-5');
    expect(html).toContain('模型：跟随 Lead');
    expect(html).toContain('编辑');
    expect(html).toContain('删除');
    expect(html).toContain('新建角色');
  });

  it('M11：角色卡用显式 avatar（选了耳机就画耳机，不再按名字散列）', () => {
    const html = render(
      React.createElement(RolesView, {
        t: tr(),
        roles: [role({ name: 'DocReader', avatar: 'headset', color: 'violet' })],
        models: CATALOG,
        api: noopApi,
      }),
    );
    expect(html).toContain('data-avatar="headset"');
    expect(html).toContain('data-color="violet"');
    // 卡片头保留名字（头像不是可访问名的唯一来源）
    expect(html).toContain('>DocReader<');
  });

  it('空库空态（D8）：引导创建第一个角色，含主行动按钮', () => {
    const html = render(React.createElement(RolesView, { t: tr(), roles: [], models: CATALOG, api: noopApi }));
    expect(html).toContain('还没有角色');
    expect(html).toContain('空库起步');
    expect(html).toContain('新建角色');
    expect(html).not.toContain('ta-card"');
  });

  it('英文界面使用英文文案', () => {
    const html = render(React.createElement(RolesView, { t: tr('en'), roles: [], models: CATALOG, api: noopApi }));
    expect(html).toContain('No roles yet');
    expect(html).not.toContain('还没有角色');
  });

  it('M9：绑定 Agent preset 的卡片显示「组合：<名字>」徽标；继承（空串）不占位', () => {
    const html = render(
      React.createElement(RolesView, {
        t: tr(),
        roles: [role({ id: 'role-p', name: 'DocReader', agentPreset: 'cordis' }), role({ id: 'role-i', name: 'Dev' })],
        models: CATALOG,
        api: noopApi,
      }),
    );
    expect(html.match(/data-kind="preset"/g)?.length).toBe(1);
    // 静态渲染不跑 effect（目录尚未取到）→ 徽标退回 id 原文；title 给完整 id
    expect(html).toContain('组合：cordis');
    expect(html).toContain('title="cordis"');
  });
});

describe('角色表单', () => {
  it('目录非空：三项下拉都含「跟随 Lead」空选项与目录值，色板 6 个 token', () => {
    // 编辑态：provider/model/effort 已有值 → 三个下拉各自带出目录选项
    const html = render(
      React.createElement(RoleForm, { t: tr(), models: CATALOG, initial: role(), onSubmit: async () => true, onCancel: () => undefined }),
    );
    expect(html.match(/<option value="">跟随 Lead<\/option>/g)?.length).toBe(3);
    expect(html).toContain('value="deepseek"');
    expect(html).toContain('value="openai"');
    expect(html).toContain('value="glm-5"');
    expect(html).toContain('value="high"');
    for (const token of ['blue', 'violet', 'green', 'amber', 'red', 'deepseek']) {
      expect(html).toContain(`data-color="${token}"`);
    }
    expect(html).toContain('保存');
    expect(html).toContain('取消');
  });

  it('P1-10 色板 a11y：radio 有中文可读名（aria-label/title 不再甩 token）+ 用途 hint', () => {
    const html = render(
      React.createElement(RoleForm, { t: tr(), models: CATALOG, initial: role(), onSubmit: async () => true, onCancel: () => undefined }),
    );
    // 6 个颜色各一个 aria-label（中文字典）
    for (const label of ['蓝色', '紫色', '绿色', '琥珀色', '红色', 'DeepSeek 蓝']) {
      expect(html).toContain(`aria-label="${label}"`);
    }
    expect(html).toContain('title="蓝色"');
    expect(html).not.toContain('title="blue"'); // 此前 label 的 title 是 token 本身
    // M11：颜色现在先用在「头像染色」上（成员栏色点已被头像替代），hint 随之如实改写
    expect(html).toContain('用于头像染色、预分组卡片色点与消息气泡边');
    // 键盘聚焦可见：样式表里有 :has(input:focus-visible)/:focus-within 焦点环
    const styles = fs.readFileSync(path.resolve(import.meta.dirname, '..', '..', 'plugins', 'teamagents', 'src', 'styles.tsx'), 'utf8');
    expect(styles).toContain('.ta-swatch:focus-within{outline:2px solid');
    expect(styles).toContain('.ta-swatch:has(input:focus-visible){outline:2px solid');
  });

  it('M5-2 #6：客户端不再有 maxLength 限制（服务端只受 2MiB body 限制），改为「建议简短」hint', () => {
    const html = render(
      React.createElement(RoleForm, { t: tr(), models: CATALOG, initial: role(), onSubmit: async () => true, onCancel: () => undefined }),
    );
    expect(html).not.toContain('maxlength');
    expect(html).toContain('建议简短');
  });

  it('新建态（provider 空 = 跟随）：模型/强度两个下拉禁用且不列目录模型', () => {
    const html = render(
      React.createElement(RoleForm, { t: tr(), models: CATALOG, onSubmit: async () => true, onCancel: () => undefined }),
    );
    expect(html).toContain('value="deepseek"');
    expect(html).not.toContain('value="glm-5"'); // provider 跟随时模型下拉不列目录
    expect(html.match(/disabled/g)?.length).toBe(2); // 模型 + 强度两个 select
    // M5 P2：禁用下拉不再只是灰掉，附一行「下一步做什么」
    expect(html).toContain('先选提供方，再选模型。');
    expect(html).toContain('先选模型，再选推理强度。');
  });

  it('目录为空：三项降级为自由文本输入（placeholder = 留空跟随）并带说明', () => {
    const html = render(
      React.createElement(RoleForm, { t: tr(), models: [], onSubmit: async () => true, onCancel: () => undefined }),
    );
    expect(html).toContain('模型目录为空：直接填写即可（留空 = 跟随 Lead）。');
    expect(html.match(/placeholder="留空 = 跟随 Lead"/g)?.length).toBe(3);
    // 模型目录为空不再产出 provider/model/effort 三个 <select>；M9 的 Agent 组合下拉恒有继承项
    expect(html.match(/<select /g)?.length).toBe(1);
    expect(html.match(/<option /g)?.length).toBe(1);
  });

  it('编辑模式：初值带进表单', () => {
    const html = render(
      React.createElement(RoleForm, { t: tr(), models: CATALOG, initial: role(), onSubmit: async () => true, onCancel: () => undefined }),
    );
    expect(html).toContain('value="Reviewer"');
    expect(html).toContain('编辑角色');
    expect(html).toContain('职责章程');
  });

  it('M9：「Agent 组合」下拉——继承项在首位，presets 用 name ?? id，broken 加注「（不可用）」且 disabled', () => {
    const html = render(
      React.createElement(RoleForm, {
        t: tr(),
        models: CATALOG,
        initial: role(),
        presetCatalog: {
          available: true,
          presets: [
            { id: 'cordis', name: 'Cordis 组合', description: '内置组合' },
            { id: 'docreader', broken: 'preset 激活失败：缺少 skill-filesystem' },
          ],
        },
        onSubmit: async () => true,
        onCancel: () => undefined,
      }),
    );
    expect(html).toContain('Agent 组合');
    expect(html).toContain('角色的技能与工具集由 Agent preset 承载');
    expect(html.indexOf('继承 Lead 的组合')).toBeGreaterThan(-1);
    expect(html.indexOf('继承 Lead 的组合')).toBeLessThan(html.indexOf('value="cordis"'));
    expect(html).toContain('Cordis 组合');
    expect(html).toContain('docreader（不可用）');
    expect(html).toContain('disabled=""'); // broken preset 不可选
    expect(html).toContain('title="preset 激活失败：缺少 skill-filesystem"');
  });
});

describe('预分组视图', () => {
  it('列表：名称 + 描述 + 成员色点序列 + 成员数', () => {
    const html = render(
      React.createElement(TeamsView, {
        t: tr(),
        roles: [role(), role({ id: 'role-b', name: 'Dev', color: 'green' })],
        teams: [team()],
        api: noopApi,
      }),
    );
    expect(html).toContain('评审组');
    expect(html).toContain('代码评审阵容');
    expect(html).toContain('class="ta-dot" data-color="blue"');
    expect(html).toContain('class="ta-dot" data-color="green"');
    expect(html).toContain('2 名成员');
    expect(html).toContain('编辑');
    expect(html).toContain('删除');
  });

  it('P1-9：配置页卡片补成员名一行（CSS 截断 + title 全文），不再只有色点 + 计数', () => {
    const html = render(
      React.createElement(TeamsView, {
        t: tr(),
        roles: [role(), role({ id: 'role-b', name: 'Dev', color: 'green' })],
        teams: [team()],
        api: noopApi,
      }),
    );
    expect(html).toContain('class="ta-team-names"');
    expect(html).toContain('title="Reviewer, Dev"');
    expect(html).toContain('>Reviewer, Dev<');
  });

  it('空态：引导新建预分组', () => {
    const html = render(React.createElement(TeamsView, { t: tr(), roles: [], teams: [], api: noopApi }));
    expect(html).toContain('还没有预分组');
    expect(html).toContain('新建预分组');
  });

  it('无成员的分组显示「未选成员」', () => {
    const html = render(
      React.createElement(TeamsView, { t: tr(), roles: [], teams: [team({ roles: [] })], api: noopApi }),
    );
    expect(html).toContain('未选成员');
  });

  it('I2：卡片计数只数启用成员，并标注被 enable 跳过的停用成员（与 hero 卡片同口径）', () => {
    const html = render(
      React.createElement(TeamsView, {
        t: tr(),
        // role-b（Dev）在角色库里停用 → enable 会跳过
        roles: [role(), role({ id: 'role-b', name: 'Dev', color: 'green', enabled: false })],
        teams: [team()],
        api: noopApi,
      }),
    );
    expect(html).toContain('1 名成员');
    expect(html).toContain('1 名已停用（开启时跳过）');
    expect(html).not.toContain('2 名成员');
    // 停用成员的色点不在卡片上（绿色点只剩…没有）
    expect(html).not.toContain('class="ta-dot" data-color="green"');
  });
});

describe('预分组表单（成员有序多选 + 上移/下移）', () => {
  const roles = [
    role({ id: 'role-a', name: 'Reviewer', color: 'blue', sort: 0 }),
    role({ id: 'role-b', name: 'Dev', color: 'green', sort: 1 }),
    role({ id: 'role-c', name: 'QA', color: 'amber', sort: 2 }),
  ];

  it('成员按序成行；首行上移禁用、末行下移禁用；添加下拉只列未选角色', () => {
    const html = render(
      React.createElement(TeamForm, { t: tr(), roles, initial: team(), onSubmit: async () => true, onCancel: () => undefined }),
    );
    expect(html).toContain('Reviewer');
    expect(html).toContain('Dev');
    // 首行上移 + 末行下移 + 未选候选时的「添加」按钮（pendingAdd 为空）共 3 处禁用属性；
    // M26 起流程勾选区还有 1 处——未勾任何流程角色时「进入循环前需要方案审阅」开关禁用
    expect(html.match(/disabled=""/g)?.length).toBe(4);
    // 添加下拉不含已加入的 Reviewer/Dev，只含 QA
    expect(html).toContain('value="role-c"');
    expect(html).not.toContain('value="role-a"');
    expect(html).not.toContain('value="role-b"');
    expect(html).toContain('上移');
    expect(html).toContain('下移');
    expect(html).toContain('移除');
    expect(html).toContain('添加');
  });

  it('M5-2 #6：预分组表单去掉客户端 maxLength，名称/描述给「建议简短」提示', () => {
    const html = render(
      React.createElement(TeamForm, { t: tr(), roles, initial: team(), onSubmit: async () => true, onCancel: () => undefined }),
    );
    expect(html).not.toContain('maxlength');
    expect(html).toContain('建议简短：配置页与选择浮层里长名字会被截断。');
    expect(html).toContain('建议简短：显示在预分组卡片上。');
  });

  it('无角色可选时提示先去建角色；候选耗尽时提示全部已加入', () => {
    const noRoles = render(
      React.createElement(TeamForm, { t: tr(), roles: [], onSubmit: async () => true, onCancel: () => undefined }),
    );
    expect(noRoles).toContain('还没有可选角色：先在「角色」视图里创建。');
    const allJoined = render(
      React.createElement(TeamForm, {
        t: tr(),
        roles,
        initial: team({
          roles: [
            { roleId: 'role-a', name: 'Reviewer', description: '', color: 'blue', sort: 0 },
            { roleId: 'role-b', name: 'Dev', description: '', color: 'green', sort: 1 },
            { roleId: 'role-c', name: 'QA', description: '', color: 'amber', sort: 2 },
          ],
        }),
        onSubmit: async () => true,
        onCancel: () => undefined,
      }),
    );
    expect(allJoined).toContain('全部角色都已加入');
  });

  // ———————————— M5 P1-6：停用角色的展示口径 ————————————
  it('已选中的停用角色保留展示并标注「已停用」（不静默删）', () => {
    const withDisabled = [
      role({ id: 'role-a', name: 'Reviewer', sort: 0 }),
      role({ id: 'role-b', name: 'Paused', color: 'red', sort: 1, enabled: false }),
    ];
    const html = render(
      React.createElement(TeamForm, {
        t: tr(),
        roles: withDisabled,
        initial: team({
          roles: [
            { roleId: 'role-a', name: 'Reviewer', description: '', color: 'blue', sort: 0 },
            { roleId: 'role-b', name: 'Paused', description: '', color: 'red', sort: 1 },
          ],
        }),
        onSubmit: async () => true,
        onCancel: () => undefined,
      }),
    );
    // 成员行仍在（保留展示），并且带「已停用」徽标与 data-disabled 弱化钩子
    expect(html).toContain('>Paused<');
    expect(html).toContain('data-disabled="true"');
    expect(html).toContain('已停用');
    // 停用角色不进添加下拉（此处启用角色已全部加入 → 候选空、提示「全部角色都已加入」）
    expect(html).toContain('全部角色都已加入');
    expect(html).not.toContain('value="role-b"');
  });

  it('剩余角色全停用 → 候选为空的原因文案是「没有启用」而不是「全部角色都已加入」', () => {
    const allDisabled = [
      role({ id: 'role-a', name: 'A', sort: 0, enabled: false }),
      role({ id: 'role-b', name: 'B', sort: 1, enabled: false }),
    ];
    const html = render(
      React.createElement(TeamForm, { t: tr(), roles: allDisabled, initial: team({ roles: [] }), onSubmit: async () => true, onCancel: () => undefined }),
    );
    expect(html).toContain('没有启用的角色可以加入');
    expect(html).not.toContain('全部角色都已加入');
    expect(html).not.toContain('还没有可选角色');
  });

  // ———————————— M24（D80）：成员行只有两态会话策略，不再有「角色默认」派生展示 ————————————
  it('成员行：会话策略只有常驻 / 单任务两态；覆盖值为空时按常驻回显，不出现「角色默认」徽标', () => {
    const roles = [
      role({ id: 'role-a', name: 'Reviewer', color: 'blue', sort: 0 }),
      role({ id: 'role-b', name: 'OneShot', color: 'amber', sort: 1 }),
    ];
    const html = render(
      React.createElement(TeamForm, {
        t: tr(),
        roles,
        initial: team({
          roles: [
            { roleId: 'role-a', name: 'Reviewer', description: '', color: 'blue', sort: 0, lifecycle: 'resident', lifecycleOverride: '' },
            // 服务端生效值仍是 task（旧数据）：M24 起客户端只认覆盖值 → 按常驻回显
            { roleId: 'role-b', name: 'OneShot', description: '', color: 'amber', sort: 1, lifecycle: 'task', lifecycleOverride: '' },
          ],
        }),
        onSubmit: async () => true,
        onCancel: () => undefined,
      }),
    );
    // 按成员行（<li class="ta-member" …>）切段核对，避免被表单其它文案命中；
    // 第 0 段是表单头部（M26 起含流程角色勾选区，也会出现角色名），跳过
    const segments = html.split('class="ta-member"').slice(1);
    const reviewer = segments.find((segment) => segment.includes('>Reviewer<'));
    const oneShot = segments.find((segment) => segment.includes('>OneShot<'));
    for (const segment of [reviewer, oneShot]) {
      expect(segment).toContain('<option value="resident" selected="">常驻</option><option value="task">单任务</option>');
      // 三态派生的「角色默认：…」徽标已删（旧数据也不再显示）
      expect(segment).not.toContain('data-source="role-default"');
      expect(segment).not.toContain('角色默认');
      expect(segment).not.toContain('一次性');
    }
    expect(reviewer).toContain('跨轮复用同一会话，保留长期上下文');
    expect(oneShot).toContain('data-lifecycle="resident"');

    // 英文界面：同一口径（en 字典），旧的三态文案不出现
    const en = render(
      React.createElement(TeamForm, {
        t: tr('en'),
        roles,
        initial: team({
          roles: [
            { roleId: 'role-a', name: 'Reviewer', description: '', color: 'blue', sort: 0, lifecycle: 'resident', lifecycleOverride: '' },
            { roleId: 'role-b', name: 'OneShot', description: '', color: 'amber', sort: 1, lifecycle: 'task', lifecycleOverride: '' },
          ],
        }),
        onSubmit: async () => true,
        onCancel: () => undefined,
      }),
    );
    expect(en).toContain('Session policy');
    expect(en).toContain('<option value="resident" selected="">Resident</option>');
    expect(en).not.toContain('Role default');
    expect(en).not.toContain('Overridden');
    expect(en).not.toContain('一次性');
  });
});

describe('对话框与横幅', () => {
  it('删除确认对话框：标题/正文（仅影响此后开启的会话）/取消/删除', () => {
    const html = render(
      React.createElement(ConfirmDialog, {
        title: tr()('roles.delete.title', { name: 'Reviewer' }),
        body: tr()('roles.delete.body'),
        confirmLabel: tr()('roles.delete.confirm'),
        cancelLabel: tr()('roles.delete.cancel'),
        onConfirm: () => undefined,
        onCancel: () => undefined,
      }),
    );
    expect(html).toContain('删除角色「Reviewer」？');
    expect(html).toContain('删除仅影响此后开启的会话');
    expect(html).toContain('取消');
    expect(html).toContain('role="alertdialog"');
  });

  it('三段式错误横幅：summary/hint/state 三段原文逐行展示', () => {
    const view: ErrorView = {
      kind: 'triple',
      summary: '角色名「A B」含空白字符（空格/全角空格/Tab/换行等）',
      hint: '换一个不含空白的名字。',
      state: '当前共 1 个角色（Reviewer）。',
      status: 400,
    };
    const html = render(React.createElement(ErrorBanner, { view, t: tr() }));
    expect(html).toContain('class="ta-error"');
    expect(html).toContain('角色名「A B」含空白字符（空格/全角空格/Tab/换行等）');
    expect(html).toContain('换一个不含空白的名字。');
    expect(html).toContain('当前共 1 个角色（Reviewer）。');
  });

  it('网络失败横幅：locale 兜底文案，不出现三段式空行', () => {
    const html = render(
      React.createElement(ErrorBanner, { view: { kind: 'network', summary: '', hint: '', state: '', status: 0 }, t: tr() }),
    );
    expect(html).toContain('连不上 TeamAgents 路由');
    expect(html).not.toContain('ta-error-detail');
  });

  it('无契约体的响应横幅：HTTP 状态行 + locale 文案', () => {
    const html = render(
      React.createElement(ErrorBanner, { view: { kind: 'unrecognized', summary: 'HTTP 503', hint: '', state: '', status: 503 }, t: tr() }),
    );
    expect(html).toContain('返回体无法识别（HTTP 503）');
  });
});

describe('诊断空态与页面壳', () => {
  it('UnavailablePanel：标题 + 提示 + Host 诊断原文 + 重试按钮', () => {
    const html = render(
      React.createElement(UnavailablePanel, {
        t: tr(),
        reason: '数据库 schema 版本 9 高于当前插件支持的 1',
        onRetry: () => undefined,
      }),
    );
    expect(html).toContain('TeamAgents 数据库暂不可用');
    expect(html).toContain('schema 版本 9');
    expect(html).toContain('重试');
  });

  it('页面壳：静态渲染（effects 不跑）显示 loading 相位与标题', () => {
    const html = render(React.createElement(TeamAgentsConfigPage, { t: tr() }));
    expect(html).toContain('TeamAgents · 角色与预分组');
    expect(html).toContain('读取中');
    // loading 相位下导航与视图尚未挂载（「新建角色」不在），刷新按钮在头部
    expect(html).not.toContain('新建角色');
    expect(html).toContain('刷新');
    // P2 #7：装载中刷新按钮禁用（in-flight 语义；就绪后连点也不会交错两批 allSettled）
    const refreshAt = html.indexOf('刷新');
    expect(html.slice(refreshAt - 200, refreshAt)).toContain('disabled');
  });

  it('M5-2 M5：切视图会卸载视图 → config-page 在脏表单时先确认（源码护栏）', () => {
    const src = (name: string): string =>
      fs.readFileSync(path.resolve(import.meta.dirname, '..', '..', 'plugins', 'teamagents', 'src', 'ui', name), 'utf8');
    const page = src('config-page.tsx');
    expect(page).toContain('const [pendingView, setPendingView]');
    expect(page).toContain('const requestView = (next:');
    expect(page).toContain("onClick={() => requestView('roles')}");
    expect(page).toContain("onClick={() => requestView('teams')}");
    expect(page).toContain('onDirtyChange={onRolesDirty}');
    expect(page).toContain('onDirtyChange={onTeamsDirty}');
    expect(page).toContain("title={t('form.discard.title')}");
    // 两个视图把「正在编辑且表单有改动」上报给 config-page
    for (const name of ['roles-view.tsx', 'teams-view.tsx']) {
      const view = src(name);
      expect(view, name).toContain('onDirtyChange?: (dirty: boolean) => void');
      expect(view, name).toContain('reportViewDirty?.(editingDirty)');
    }
  });
});
