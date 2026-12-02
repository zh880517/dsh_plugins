// 成员栏展示层结构回归（M3-2，hero-render.test.ts 同款手法）：renderToStaticMarkup + 真字典 t，
// 不引入 jsdom、不跑 fetch。覆盖：五态状态徽标（文案 + data-status 样式钩子）、模型徽标两形态
// （provider/model 截断 + title 全文 / 空串「跟随 Lead」）、Lead 置顶行（标识 + 状态；useSession
// 桥可用走会话运行态，桥缺席/形状异常降级消息活跃度推导两分支）、折叠态、空名册、容器初始展开。
// M4 折入：React.memo 生效护栏（Minor#24）与 Lead 徽标紧凑 chip 静态样式断言（Minor#27）。
// 注意：vitest 只收 *.test.ts（不收 .tsx），JSX 一律用 React.createElement（handoff 同款）。
import fs from 'node:fs';
import path from 'node:path';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { TEXTS, interpolate, type Translate } from '../../plugins/teamagents/src/ui/i18n.js';
import { MemberBarView, MemberRow, TeamMemberBar } from '../../plugins/teamagents/src/ui/member-bar.js';
import type { MemberBarEntry, MemberStatus, RoomMessage } from '../../plugins/teamagents/src/ui/room-logic.js';

function tr(locale: 'zh' | 'en' = 'zh'): Translate {
  return (key, params) => interpolate(TEXTS[locale][key] ?? key, params);
}

function entry(overrides: Partial<MemberBarEntry> = {}): MemberBarEntry {
  return {
    roleId: 'role-a',
    name: 'Reviewer',
    description: '只读审查',
    color: 'blue',
    memberStatus: 'idle',
    model: '',
    ...overrides,
  };
}

/** 最近一条 lead 消息（ts 相对当前时刻，供降级方案两分支断言） */
function leadMessage(ageMs: number): RoomMessage {
  return {
    seq: 1,
    kind: 'lead',
    authorName: 'Lead',
    authorColor: null,
    content: '开工',
    ts: new Date(Date.now() - ageMs).toISOString(),
    meta: null,
  };
}

/** useSession 桥的假实现：selector 对给定快照求值（会话运行态由快照 running 提供） */
function sessionBridge(snapshot: unknown): (selector: (state: unknown) => unknown) => unknown {
  return (selector) => selector(snapshot);
}

function renderBar(overrides: Partial<Parameters<typeof MemberBarView>[0]> = {}): string {
  const props: Parameters<typeof MemberBarView>[0] = {
    t: tr(),
    roster: [],
    messages: [],
    useSession: undefined,
    collapsed: false,
    onToggleCollapsed: () => undefined,
    ...overrides,
  };
  return renderToStaticMarkup(React.createElement(MemberBarView, props));
}

describe('成员栏：名册行', () => {
  it('五态状态徽标各一：文案 + data-status 样式钩子（灰/绿/品牌动态/暗/红）', () => {
    const statuses: MemberStatus[] = ['not_started', 'running', 'idle', 'ended', 'error'];
    const labels = ['未入群', '执行任务中', '空闲', '已结束', '出错'];
    const html = renderBar({
      roster: statuses.map((memberStatus, index) => entry({ roleId: `role-${memberStatus}`, name: `N${index}`, memberStatus })),
    });
    for (const [index, status] of statuses.entries()) {
      expect(html).toContain(`data-status="${status}"`);
      expect(html).toContain(labels[index]!);
    }
  });

  it('色点 + 角色名 + 行 title（身份描述）三件都在行里', () => {
    const html = renderBar({ roster: [entry({ roleId: 'role-b', name: 'Dev', description: '改代码', color: 'green', memberStatus: 'running' })] });
    expect(html).toContain('data-role-id="role-b"');
    expect(html).toContain('data-color="green"'); // ColorDot 的角色色
    expect(html).toContain('>Dev<');
    expect(html).toContain('title="改代码"');
  });

  it('模型徽标两形态：非空 provider/model（title 给截断前全文）；空串「跟随 Lead」', () => {
    const withModel = renderBar({ roster: [entry({ model: 'deepseek/glm-5' })] });
    expect(withModel).toContain('title="deepseek/glm-5"');
    expect(withModel).toContain('>deepseek/glm-5<');
    expect(withModel).not.toContain('ta-memberbar-model-follow');

    const follow = renderBar({ roster: [entry({ model: '' })] });
    expect(follow).toContain('ta-memberbar-model-follow');
    expect(follow).toContain('跟随 Lead');
    expect(follow).not.toContain('deepseek/glm-5');
  });

  it('空名册：只有 Lead 置顶行，计数 0，无名册行（已开启空名册的防御形态）', () => {
    const html = renderBar({ roster: [] });
    expect(html).toContain('ta-memberbar-lead');
    expect(html).toContain('共 0 名成员（不含 Lead）');
    expect(html).not.toContain('data-role-id=');
  });

  it('两条名册行按快照顺序渲染（Lead 行恒在名册之前）', () => {
    const html = renderBar({
      roster: [entry({ roleId: 'role-a', name: 'A' }), entry({ roleId: 'role-b', name: 'B' })],
    });
    expect(html.indexOf('data-role-id="role-a"')).toBeLessThan(html.indexOf('data-role-id="role-b"'));
    expect(html.indexOf('ta-memberbar-lead')).toBeLessThan(html.indexOf('data-role-id="role-a"'));
  });
});

describe('成员栏：Lead 置顶行状态', () => {
  it('Lead 标识在置顶行；Lead 行不带模型徽标（用宿主原生会话模型菜单）', () => {
    const html = renderBar({ roster: [entry({ model: 'deepseek/glm-5' })] });
    expect(html).toContain('ta-memberbar-lead-badge');
    expect(html).toContain('>Lead<');
    // Lead 行片段（置顶行起点到第一条名册行之间）不含模型徽标
    const leadSegment = html.slice(html.indexOf('ta-memberbar-lead'), html.indexOf('data-role-id="role-a"'));
    expect(leadSegment).toContain('ta-memberbar-status');
    expect(leadSegment).not.toContain('ta-memberbar-model');
  });

  it('useSession 桥可用：会话 running=true → 执行任务中；running=false → 空闲（优先于消息活跃度）', () => {
    const running = renderBar({ useSession: sessionBridge({ running: true }), messages: [leadMessage(60000)] });
    expect(running).toContain('data-status="running"');
    const idle = renderBar({ useSession: sessionBridge({ running: false }), messages: [leadMessage(1000)] });
    expect(idle).toContain('data-status="idle"');
  });

  it('桥缺席或快照形状异常 → 降级消息活跃度推导：<15s 执行任务中，≥15s 空闲', () => {
    const recent = renderBar({ messages: [leadMessage(3000)] });
    expect(recent).toContain('data-status="running"');
    const stale = renderBar({ messages: [leadMessage(30000)] });
    expect(stale).toContain('data-status="idle"');
    // 桥给了非对象快照 → selector 读不到布尔 → 同样降级（无消息 = 空闲）
    const badBridge = renderBar({ useSession: sessionBridge('not-a-snapshot') });
    expect(badBridge).toContain('data-status="idle"');
  });
});

describe('成员栏：折叠与容器', () => {
  it('折叠态：窄条只剩展开按钮（data-collapsed=true / aria-expanded=false / 无置顶行与名册）', () => {
    const html = renderBar({ collapsed: true, roster: [entry()] });
    expect(html).toContain('data-collapsed="true"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('展开成员栏');
    expect(html).not.toContain('ta-memberbar-lead');
    expect(html).not.toContain('ta-memberbar-list');
  });

  it('展开态：头 + 收起按钮（aria-expanded=true）+ 置顶行 + 名册行', () => {
    const html = renderBar({ collapsed: false, roster: [entry()] });
    expect(html).toContain('data-collapsed="false"');
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('收起成员栏');
    expect(html).toContain('成员</span>');
    expect(html).toContain('ta-memberbar-lead');
    expect(html).toContain('data-role-id="role-a"');
  });

  it('英文界面文案（locale 走真字典）', () => {
    const html = renderBar({ t: tr('en'), roster: [entry({ memberStatus: 'running', model: '' })] });
    expect(html).toContain('Members');
    expect(html).toContain('Working');
    expect(html).toContain('Follows Lead');
    expect(html).not.toContain('执行任务中');
  });

  it('TeamMemberBar 容器：初始展开（折叠状态由容器持有，视图两形态直测）', () => {
    const html = renderToStaticMarkup(
      React.createElement(TeamMemberBar, {
        t: tr(),
        roster: [entry()],
        messages: [],
        useSession: undefined,
      }),
    );
    expect(html).toContain('data-collapsed="false"');
    expect(html).toContain('data-role-id="role-a"');
    expect(html).toContain('ta-memberbar-toggle');
  });
});

describe('成员栏：memo 与样式护栏（M3-2 审查 Minor#24 / #27）', () => {
  it('MemberRow 是 React.memo 包裹（roster 引用稳定机制有真实消费者，不闪）', () => {
    const memoType = Symbol.for('react.memo');
    expect((MemberRow as unknown as { $$typeof?: symbol }).$$typeof).toBe(memoType);
  });

  it('Lead 徽标 CSS 是紧凑 chip：flex:0 0 auto + margin-right:auto，无 flex:1 / width:fit-content 矛盾', () => {
    const styles = fs.readFileSync(
      path.resolve(import.meta.dirname, '..', '..', 'plugins', 'teamagents', 'src', 'styles.tsx'),
      'utf8',
    );
    const start = styles.indexOf('.ta-memberbar-lead-badge{');
    expect(start).toBeGreaterThan(-1);
    const end = styles.indexOf('}', start);
    const rule = styles.slice(start, end + 1);
    expect(rule).toContain('flex:0 0 auto');
    expect(rule).toContain('margin-right:auto');
    expect(rule).not.toContain('flex:1');
    expect(rule).not.toContain('width:fit-content');
    expect(rule).not.toContain('min-width');
  });
});
