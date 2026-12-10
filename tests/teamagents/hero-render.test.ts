// hero 分组选择的展示层结构回归（M2-3，panel-render.test.ts 同款手法）：
// renderToStaticMarkup + 真字典 t，不引入 jsdom、不跑 fetch。覆盖：三态渲染断言
// （off 选组入口 / on chip+改选+关闭群聊 / locked 只读 chip）、探测失败重试、enable·disable
// 失败三段式横幅（内联与浮层内两个位置）、pickerOpen 时选择浮层真的渲染（此前缺失的接线
// 回归）、分组列表/空库引导/无角色提示、手选角色复选列表（提交按钮的禁用逻辑）。
// M7-2：关闭群聊确认框两键语义分明（确认「关闭群聊」/ 取消「取消」，中英各一组断言）。
// 注意：vitest 只收 *.test.ts（不收 .tsx），JSX 一律用 React.createElement（handoff 同款）。
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import type { Role, Team } from '../../plugins/teamagents/src/db.js';
import { TEXTS, interpolate, type Translate } from '../../plugins/teamagents/src/ui/i18n.js';
import { HeroManualList, HeroOptionView, HeroTeamsList } from '../../plugins/teamagents/src/ui/hero-option.js';
import { TaHttpError } from '../../plugins/teamagents/src/ui/ta-fetch.js';
import type { HeroRoomApi } from '../../plugins/teamagents/src/ui/room-api.js';
import type { HeroSummary } from '../../plugins/teamagents/src/ui/hero-logic.js';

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
    sort: 10,
    enabled: true,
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

const stubApi: HeroRoomApi = {
  fetchState: async () => ({ enabled: false }),
  fetchTeams: async () => ({ teams: [] }),
  fetchRoles: async () => ({ roles: [] }),
  enable: async () => ({ room: { sessionId: 's1', teamName: 'x', memberCount: 1 } }),
  disable: async () => ({ ok: true }),
};

const SUMMARY_OFF: HeroSummary = { enabled: false, teamName: null, memberCount: 0, locked: false };
const SUMMARY_ON: HeroSummary = { enabled: true, teamName: '评审组', memberCount: 2, locked: false };
const SUMMARY_LOCKED: HeroSummary = { enabled: true, teamName: null, memberCount: 3, locked: true };

function renderHeroView(overrides: Partial<Parameters<typeof HeroOptionView>[0]> = {}): string {
  const props: Parameters<typeof HeroOptionView>[0] = {
    t: tr(),
    phase: 'off',
    summary: SUMMARY_OFF,
    busy: false,
    loadError: null,
    actionError: null,
    pickerOpen: false,
    api: stubApi,
    onRetry: () => undefined,
    onOpenPicker: () => undefined,
    onCancelRoom: () => undefined,
    onSubmit: () => undefined,
    onClosePicker: () => undefined,
    cancelConfirmOpen: false,
    onConfirmCancelRoom: () => undefined,
    onDismissCancelRoom: () => undefined,
    ...overrides,
  };
  return renderToStaticMarkup(React.createElement(HeroOptionView, props));
}

/**
 * alertdialog 动作区两个按钮的文案（顺序：取消、确认）。确认框结构由 widgets.tsx ConfirmDialog
 * 固定；用正则取而不是快照，避免 CSS 类名顺序变化造成假红。
 */
function dialogActionLabels(html: string): string[] {
  const actions = /<div class="ta-dialog-actions">([\s\S]*?)<\/div>/.exec(html)?.[1] ?? '';
  return [...actions.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map((match) => match[1] ?? '');
}

const TRIPLE_ERROR = new TaHttpError(400, {
  summary: '该会话已有用户消息，不能开启房间',
  hint: '开启窗口只在新会话的空白阶段；请新建会话后选择分组。',
  state: '请求未被处理，数据未改动。',
});

describe('hero 三态渲染', () => {
  it('off：紧凑选组入口（图标 + 文案），无 chip 无浮层；busy 时入口禁用（与 chip 按钮一致）', () => {
    const html = renderHeroView({ phase: 'off', summary: SUMMARY_OFF });
    expect(html).toContain('ta-hero-entry"');
    expect(html).toContain('角色群组');
    expect(html).toContain('<svg');
    expect(html).not.toContain('class="ta-hero-chip"');
    expect(html).not.toContain('class="ta-dialog-mask"');
    const busy = renderHeroView({ phase: 'off', summary: SUMMARY_OFF, busy: true });
    expect(busy).toContain('disabled');
  });

  it('on：chip「已启用：分组名」+ 改选 + 关闭群聊（busy 时禁用）', () => {
    const html = renderHeroView({ phase: 'on', summary: SUMMARY_ON });
    expect(html).toContain('class="ta-hero-chip"');
    expect(html).toContain('data-phase="on"');
    expect(html).toContain('已启用：评审组');
    expect(html).toContain('改选');
    // M7-2：入口动作不再叫「取消」（与对话框取消键同字是用户报告的 bug）
    expect(html).toContain('关闭群聊');
    expect(html).not.toContain('>取消<');
    const busy = renderHeroView({ phase: 'on', summary: SUMMARY_ON, busy: true });
    expect(busy).toContain('disabled');
  });

  it('locked：chip 手选 fallback 文案，只读（无改选/取消按钮）', () => {
    const html = renderHeroView({ phase: 'locked', summary: SUMMARY_LOCKED });
    expect(html).toContain('data-phase="locked"');
    expect(html).toContain('已启用：手选 3 名角色');
    expect(html).not.toContain('改选');
    // 元素形态的 mini 按钮不再出现（CSS 里的 .ta-btn-mini 选择器不算）
    expect(html).not.toContain('ta-btn-mini"');
  });

  it('loading：探测中文案；探测失败：三段式 ErrorBanner + 「重试读取房间状态」按钮同显（无选组入口）', () => {
    expect(renderHeroView({ phase: 'loading', summary: null })).toContain('读取房间状态');
    const failed = renderHeroView({ phase: 'loading', summary: null, loadError: TRIPLE_ERROR });
    // M5 P1-5：不再是一个孤立无说明的「重试」——横幅说清错在哪/怎么改/当前状态
    expect(failed).toContain('class="ta-error"');
    expect(failed).toContain('该会话已有用户消息，不能开启房间');
    expect(failed).toContain('开启窗口只在新会话的空白阶段');
    expect(failed).toContain('请求未被处理，数据未改动');
    expect(failed).toContain('重试读取房间状态');
    expect(failed).not.toContain('角色群组');
  });

  it('P2：chip 文本带 title 全文（CSS 截断后仍可悬停找回）', () => {
    const html = renderHeroView({ phase: 'on', summary: SUMMARY_ON });
    expect(html).toContain('title="已启用：评审组"');
  });

  it('actionError（浮层未开）：三段式横幅渲染在 hero 行内', () => {
    const html = renderHeroView({ phase: 'off', summary: SUMMARY_OFF, actionError: TRIPLE_ERROR });
    expect(html).toContain('class="ta-error"');
    expect(html).toContain('该会话已有用户消息，不能开启房间');
    expect(html).toContain('开启窗口只在新会话的空白阶段');
    expect(html).toContain('请求未被处理，数据未改动');
  });
});

describe('hero 选择浮层（pickerOpen 接线回归 + 内容）', () => {
  it('pickerOpen：浮层真的渲染（标题/副标题/取消 + 加载态壳）——接线缺失会直接红', () => {
    const html = renderHeroView({ phase: 'off', summary: SUMMARY_OFF, pickerOpen: true });
    expect(html).toContain('class="ta-dialog-mask"');
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('选择角色群组');
    expect(html).toContain('选一个任务组');
    expect(html).toContain('读取中');
    expect(html).toContain('取消');
  });

  it('浮层开着时 actionError 进浮层内展示（不重复渲染行内横幅）', () => {
    const html = renderHeroView({ phase: 'off', summary: SUMMARY_OFF, pickerOpen: true, actionError: TRIPLE_ERROR });
    expect(html).toContain('ta-hero-dialog');
    expect(html).toContain('该会话已有用户消息，不能开启房间');
    expect((html.match(/class="ta-error"/g) ?? []).length).toBe(1);
  });

  it('P2：关闭群聊先确认——alertdialog 文案说明会删房间与群聊记录，确认/取消按钮齐备', () => {
    const html = renderHeroView({ phase: 'on', summary: SUMMARY_ON, cancelConfirmOpen: true });
    expect(html).toContain('role="alertdialog"');
    expect(html).toContain('关闭本会话的群聊？');
    expect(html).toContain('房间与群聊记录');
    expect(html).toContain('ta-dialog-actions');
  });

  it('P2 修复：确认框两键不再同字——确认「关闭群聊」/ 取消「取消」，红色键是破坏性动作', () => {
    const html = renderHeroView({ phase: 'on', summary: SUMMARY_ON, cancelConfirmOpen: true });
    const labels = dialogActionLabels(html);
    expect(labels).toHaveLength(2);
    const [cancelLabel, confirmLabel] = labels as [string, string];
    expect(cancelLabel).toBe('取消');
    expect(confirmLabel).toBe('关闭群聊');
    expect(confirmLabel).not.toBe(cancelLabel);
    expect(confirmLabel).toContain('关闭');
    // 确认（删房间）仍是破坏性红色按钮；时间窗与后果写清楚
    expect(html).toContain('ta-btn-danger');
    expect(html).toContain('仅首条用户消息发出前可关闭');
    expect(html).toContain('之后名册锁定');
    // chip 入口与确认键同名（减少歧义），但都与取消键不同字
    expect(html).toContain('关闭群聊');
  });

  it('P2 修复（英文）：确认「Turn off」/ 取消「Cancel」两键不同字', () => {
    const html = renderHeroView({ t: tr('en'), phase: 'on', summary: SUMMARY_ON, cancelConfirmOpen: true });
    const labels = dialogActionLabels(html);
    expect(labels).toHaveLength(2);
    const [cancelLabel, confirmLabel] = labels as [string, string];
    expect(cancelLabel).toBe('Cancel');
    expect(confirmLabel).toBe('Turn off');
    expect(confirmLabel).not.toBe(cancelLabel);
    expect(html).toContain('Turn off the group chat for this conversation?');
    expect(html).toContain('after that the roster is locked');
  });

  it('关闭确认关闭时不出对话框（chip 只显示「关闭群聊」入口）', () => {
    const html = renderHeroView({ phase: 'on', summary: SUMMARY_ON, cancelConfirmOpen: false });
    expect(html).not.toContain('role="alertdialog"');
    expect(html).toContain('ta-hero-chip');
    expect(html).toContain('关闭群聊');
  });
});

describe('HeroTeamsList（分组列表分支）', () => {
  it('分组卡：名称 + 成员色点序列 + 成员数 + 描述 + 手动选角色入口', () => {
    const html = renderToStaticMarkup(
      React.createElement(HeroTeamsList, {
        t: tr(),
        teams: [team()],
        roles: [role(), role({ id: 'role-b', name: 'Dev', description: '实现', color: 'green', sort: 20 })],
        hasAnyRoles: true,
        busy: false,
        onPick: () => undefined,
        onManual: () => undefined,
      }),
    );
    expect(html).toContain('class="ta-hero-team"');
    expect(html).toContain('评审组');
    expect(html).toContain('代码评审阵容');
    expect(html).toContain('class="ta-dot" data-color="blue"');
    expect(html).toContain('class="ta-dot" data-color="green"');
    expect(html).toContain('2 名成员');
    expect(html).toContain('手动选角色');
  });

  it('I2：卡片刻意只数「会被编入」的启用成员，并标注被跳过的停用成员', () => {
    // team() 的名册是 [role-a(启用), role-b(停用)] → enable 只会编入 1 人
    const html = renderToStaticMarkup(
      React.createElement(HeroTeamsList, {
        t: tr(),
        teams: [team({ roles: [
          { roleId: 'role-a', name: 'Reviewer', description: '', color: 'blue', sort: 0 },
          { roleId: 'role-b', name: 'Paused', description: '', color: 'red', sort: 1 },
        ] })],
        roles: [role()],
        hasAnyRoles: true,
        busy: false,
        onPick: () => undefined,
        onManual: () => undefined,
      }),
    );
    expect(html).toContain('1 名成员');
    expect(html).toContain('1 名已停用（开启时跳过）');
    // 停用成员的色点不出现在卡片上
    expect(html).not.toContain('data-color="red"');
    expect(html).not.toContain('data-color="green"');
  });

  it('空库：引导文案（去配置页建预分组）', () => {
    const html = renderToStaticMarkup(
      React.createElement(HeroTeamsList, { t: tr(), teams: [], roles: [], hasAnyRoles: false, busy: false, onPick: () => undefined, onManual: () => undefined }),
    );
    expect(html).toContain('还没有任务组');
    expect(html).toContain('TeamAgents 配置页创建');
    expect(html).not.toContain('手动选角色');
  });

  it('P1-9：分组卡追加成员名一行（逗号分隔 + title 全文），选组前能确认是哪些人', () => {
    const html = renderToStaticMarkup(
      React.createElement(HeroTeamsList, {
        t: tr(),
        teams: [team()],
        roles: [role(), role({ id: 'role-b', name: 'Dev', description: '实现', color: 'green', sort: 20 })],
        hasAnyRoles: true,
        busy: false,
        onPick: () => undefined,
        onManual: () => undefined,
      }),
    );
    expect(html).toContain('class="ta-hero-team-members"');
    expect(html).toContain('title="Reviewer, Dev"');
    expect(html).toContain('>Reviewer, Dev<');
  });

  it('P1-9：空名册分组给「未选成员」文案（不是空白一行）', () => {
    const html = renderToStaticMarkup(
      React.createElement(HeroTeamsList, {
        t: tr(),
        teams: [team({ roles: [] })],
        roles: [role()],
        hasAnyRoles: true,
        busy: false,
        onPick: () => undefined,
        onManual: () => undefined,
      }),
    );
    expect(html).toContain('ta-hero-team-members-empty');
    expect(html).toContain('未选成员');
  });

  it('有分组但无角色：提示先建角色（无手动入口）', () => {
    const html = renderToStaticMarkup(
      React.createElement(HeroTeamsList, { t: tr(), teams: [team()], roles: [], hasAnyRoles: false, busy: false, onPick: () => undefined, onManual: () => undefined }),
    );
    expect(html).toContain('还没有可选角色');
    expect(html).not.toContain('手动选角色');
  });

  it('M6：有角色但全部停用 → 引导去启用（而不是「还没有可选角色」）', () => {
    const html = renderToStaticMarkup(
      React.createElement(HeroTeamsList, { t: tr(), teams: [team()], roles: [], hasAnyRoles: true, busy: false, onPick: () => undefined, onManual: () => undefined }),
    );
    expect(html).toContain('角色都处于停用状态');
    expect(html).toContain('启用至少一个');
    expect(html).not.toContain('还没有可选角色');
  });

  it('busy：分组卡与手动入口禁用（提交在飞防双击）', () => {
    const html = renderToStaticMarkup(
      React.createElement(HeroTeamsList, { t: tr(), teams: [team()], roles: [role()], hasAnyRoles: true, busy: true, onPick: () => undefined, onManual: () => undefined }),
    );
    expect(html).toContain('disabled');
  });

  // ———————————— M24（D80）：hero 分组卡不再标注成员会话策略 ————————————
  it('M24：分组卡只标成员数/停用数，不再出现「一次性 / 单任务成员」计数', () => {
    const taskTeam = team({
      roles: [
        { roleId: 'role-a', name: 'Reviewer', description: '', color: 'blue', sort: 0, lifecycle: 'resident', lifecycleOverride: '' },
        { roleId: 'role-b', name: 'OneShot', description: '', color: 'amber', sort: 1, lifecycle: 'task', lifecycleOverride: 'task' },
        { roleId: 'role-c', name: 'OneShot2', description: '', color: 'violet', sort: 2, lifecycle: 'task', lifecycleOverride: 'task' },
      ],
    });
    const roles = [
      role(),
      role({ id: 'role-b', name: 'OneShot', color: 'amber', sort: 20 }),
      role({ id: 'role-c', name: 'OneShot2', color: 'violet', sort: 21 }),
    ];
    const html = renderToStaticMarkup(
      React.createElement(HeroTeamsList, { t: tr(), teams: [taskTeam], roles, hasAnyRoles: true, busy: false, onPick: () => undefined, onManual: () => undefined }),
    );
    // 成员数照旧（计数口径不变），但两个单任务成员不再产生任何策略计数
    expect(html).toContain('3 名成员');
    expect(html).not.toContain('一次性');
    expect(html).not.toContain('单任务');
    expect(html).not.toContain('名一次性成员');
    // 色点 title 只有角色名（不带「名字 · 会话策略」）
    expect(html).toContain('title="OneShot"');
    expect(html).not.toContain('OneShot · ');

    // 停用成员不编入 → 只标注停用数，也不产生策略计数
    const disabledTask = team({
      roles: [
        { roleId: 'role-a', name: 'Reviewer', description: '', color: 'blue', sort: 0, lifecycle: 'resident', lifecycleOverride: '' },
        { roleId: 'role-b', name: 'OneShot', description: '', color: 'amber', sort: 1, lifecycle: 'task', lifecycleOverride: 'task' },
      ],
    });
    const disabledHtml = renderToStaticMarkup(
      React.createElement(HeroTeamsList, {
        t: tr(),
        teams: [disabledTask],
        // 停用角色在 hero 数据面已被 enabledRoles() 过滤掉，根本不在 props.roles 里
        roles: [role()],
        hasAnyRoles: true,
        busy: false,
        onPick: () => undefined,
        onManual: () => undefined,
      }),
    );
    expect(disabledHtml).not.toContain('一次性');
    expect(disabledHtml).not.toContain('单任务');
    expect(disabledHtml).toContain('1 名已停用（开启时跳过）');

    // 全常驻阵容：同样没有策略计数（M24 起 hero 卡不读成员会话策略）
    const residentHtml = renderToStaticMarkup(
      React.createElement(HeroTeamsList, {
        t: tr(),
        teams: [team()],
        roles: [role(), role({ id: 'role-b', name: 'Dev', color: 'green', sort: 20 })],
        hasAnyRoles: true,
        busy: false,
        onPick: () => undefined,
        onManual: () => undefined,
      }),
    );
    expect(residentHtml).not.toContain('一次性');
    expect(residentHtml).not.toContain('单任务');
  });
});

describe('HeroManualList（手选角色分支）', () => {
  const roles = [
    role(),
    role({ id: 'role-b', name: 'Dev', description: '实现', color: 'green', sort: 20 }),
  ];

  it('M11：手选行在角色名前给 18px 角色头像（用角色色 token 染色；分组卡片的色点序列保持不变）', () => {
    const html = renderToStaticMarkup(
      React.createElement(HeroManualList, {
        t: tr(),
        roles: [role({ name: 'Reviewer', avatar: 'long', color: 'violet' })],
        selected: new Set<string>(),
        busy: false,
        onToggle: () => undefined,
        onBack: () => undefined,
        onSubmit: () => undefined,
      }),
    );
    const rowStart = html.indexOf('class="ta-hero-role"');
    const nameAt = html.indexOf('>Reviewer<');
    expect(rowStart).toBeGreaterThan(-1);
    expect(nameAt).toBeGreaterThan(rowStart);
    const row = html.slice(rowStart, nameAt);
    expect(row).toContain('class="ta-avatar" data-avatar="long" data-color="violet" style="width:18px;height:18px"');
    // 头像在名字之前（brief：每行角色名前加 RoleAvatar）
    expect(html.indexOf('class="ta-avatar"')).toBeLessThan(nameAt);
  });

  it('复选列表：头像 + 名称 + 描述；未勾选时提交禁用', () => {
    const html = renderToStaticMarkup(
      React.createElement(HeroManualList, {
        t: tr(),
        roles,
        selected: new Set<string>(),
        busy: false,
        onToggle: () => undefined,
        onBack: () => undefined,
        onSubmit: () => undefined,
      }),
    );
    expect(html.match(/<input type="checkbox"/g)?.length).toBe(2);
    expect(html).toContain('Reviewer');
    expect(html).toContain('只读代码审查');
    expect(html).toContain('Dev');
    expect(html).toContain('开启群聊');
    expect(html).toContain('disabled');
    expect(html).toContain('返回分组列表');
  });

  it('勾选后提交可用；勾选态带进 input', () => {
    const html = renderToStaticMarkup(
      React.createElement(HeroManualList, {
        t: tr(),
        roles,
        selected: new Set(['role-b']),
        busy: false,
        onToggle: () => undefined,
        onBack: () => undefined,
        onSubmit: () => undefined,
      }),
    );
    expect(html).toContain('checked');
    expect(html).not.toContain('disabled');
  });

  it('无角色：空态引导（去配置页建角色）', () => {
    const html = renderToStaticMarkup(
      React.createElement(HeroManualList, {
        t: tr(), roles: [], selected: new Set<string>(), busy: false, onToggle: () => undefined, onBack: () => undefined, onSubmit: () => undefined,
      }),
    );
    expect(html).toContain('还没有可选角色');
  });

  it('M24：手选列表只列角色（头像 + 名字 + 描述），不再有会话策略/生命周期徽标', () => {
    const html = renderToStaticMarkup(
      React.createElement(HeroManualList, {
        t: tr(),
        roles: [role(), role({ id: 'role-b', name: 'OneShot', color: 'amber', sort: 20 })],
        selected: new Set<string>(),
        busy: false,
        onToggle: () => undefined,
        onBack: () => undefined,
        onSubmit: () => undefined,
      }),
    );
    // 按角色行（<label class="ta-hero-role">）切段核对
    const segments = html.split('class="ta-hero-role"');
    const reviewer = segments.find((segment) => segment.includes('>Reviewer<'));
    const oneShot = segments.find((segment) => segment.includes('>OneShot<'));
    for (const segment of [reviewer, oneShot]) {
      expect(segment).not.toContain('data-kind="task"');
      expect(segment).not.toContain('一次性');
      expect(segment).not.toContain('单任务');
    }
    // 名字仍是行内主项（徽标删除没有误删名字）
    expect(oneShot).toContain('class="ta-hero-role-name">OneShot<');
  });
});
