// 成员栏展示层结构回归（M3-2 + M4-2，hero-render.test.ts 同款手法）：renderToStaticMarkup + 真字典 t，
// 不引入 jsdom、不跑 fetch。覆盖：五态状态徽标（文案 + data-status 样式钩子）、模型徽标两形态
// （provider/model 截断 + title 全文 / 空串「跟随 Lead」）、Lead 置顶行（标识 + 状态；useSession
// 桥可用走会话运行态，桥缺席/形状异常降级消息活跃度推导两分支）、折叠态、空名册、容器初始展开。
// M4 折入：React.memo 生效护栏（Minor#24）与 Lead 徽标紧凑 chip 静态样式断言（Minor#27）。
// M4-2：行点击快捷 @（元素树直调到行 DOM 的 onClick + 真 insertMentionTokens 断言插入文本）、
// 停止按钮可见性（running/error）/ busy 禁用 / 乐观 ended / 行内错误。
// 注意：vitest 只收 *.test.ts（不收 .tsx），JSX 一律用 React.createElement（handoff 同款）。
import fs from 'node:fs';
import path from 'node:path';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import { TEXTS, interpolate, type Translate } from '../../plugins/teamagents/src/ui/i18n.js';
import { MemberBarView, MemberRow, TeamMemberBar } from '../../plugins/teamagents/src/ui/member-bar.js';
import { insertMentionTokens } from '../../plugins/teamagents/src/ui/mention-insert.js';
import {
  EMPTY_MEMBER_INTERACTIONS,
  applyInterruptOutcome,
  beginInterrupt,
  pruneSettledEnded,
  type MemberBarEntry,
  type MemberInteractions,
  type MemberStatus,
  type RoomMessage,
} from '../../plugins/teamagents/src/ui/room-logic.js';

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

// ———————————————— M4-2：行点击快捷 @ / 停止按钮 / 乐观 ended ————————————————

function interactions(overrides: Partial<MemberInteractions> = {}): MemberInteractions {
  return { busy: overrides.busy ?? new Set(), ended: overrides.ended ?? new Set(), errors: overrides.errors ?? new Map() };
}

/** 展开成员栏的完整视图 props（新增可选 props 给默认值） */
function viewProps(overrides: Partial<Parameters<typeof MemberBarView>[0]> = {}): Parameters<typeof MemberBarView>[0] {
  return {
    t: tr(),
    roster: [],
    messages: [],
    useSession: undefined,
    collapsed: false,
    onToggleCollapsed: () => undefined,
    ...overrides,
  };
}

/** 遍历元素树（只递归 props.children，不执行组件） */
function collect(element: unknown, out: React.ReactElement[] = []): React.ReactElement[] {
  if (element === null || element === undefined || typeof element === 'boolean') return out;
  if (Array.isArray(element)) {
    for (const child of element) collect(child, out);
    return out;
  }
  if (typeof element !== 'object') return out;
  const node = element as React.ReactElement;
  out.push(node);
  collect((node.props as { children?: unknown }).children, out);
  return out;
}

/** 取某成员行的**行 DOM**（调用 MemberRow 内层函数——无 hook，直接调用安全；行 DOM 是内层 div） */
function memberRowDom(props: Parameters<typeof MemberBarView>[0], roleId: string): React.ReactElement {
  const tree = MemberBarView(props);
  const element = collect(tree).find(
    (node) => node.type === MemberRow && (node.props as { entry: MemberBarEntry }).entry.roleId === roleId,
  );
  if (element === undefined) throw new Error(`no member row ${roleId}`);
  const inner = (MemberRow as unknown as { type: (input: unknown) => React.ReactElement }).type;
  const item = inner(element.props);
  const row = collect(item).find((node) => {
    const className = (node.props as { className?: unknown }).className;
    return typeof className === 'string' && className.split(/\s+/).includes('ta-memberbar-row');
  });
  if (row === undefined) throw new Error(`no row DOM ${roleId}`);
  return row;
}

/** 取 Lead 置顶行的行 DOM（LeadRow 是普通函数组件，直接调用安全） */
function leadRowDom(props: Parameters<typeof MemberBarView>[0]): React.ReactElement {
  const tree = MemberBarView(props);
  const element = collect(tree).find((node) => {
    if (typeof node.type !== 'function') return false;
    const candidate = node.props as Record<string, unknown>;
    // LeadRow 的 props：t + useSession + messages + onInsert（MemberRow 没有 messages）
    return Object.hasOwn(candidate, 'messages') && Object.hasOwn(candidate, 'onInsert') && typeof candidate.t === 'function';
  });
  if (element === undefined) throw new Error('no lead row');
  return (element.type as (input: unknown) => React.ReactElement)(element.props);
}

/** 记录插入调用形状的假 inputActions（TokenSpan 按宿主真实形状 {start,end,draftRev}） */
function fakeMentionActions(): { calls: Array<{ kind: string; text?: string }>; actions: Record<string, unknown>; span: { start: number; end: number; draftRev: number } } {
  const calls: Array<{ kind: string; text?: string }> = [];
  const span = { start: 4, end: 4, draftRev: 2 };
  return {
    calls,
    span,
    actions: {
      captureInsertion: () => span,
      insertText: (text: string): boolean => {
        calls.push({ kind: 'insert', text });
        return true;
      },
      setDraft: (text: string): void => {
        calls.push({ kind: 'setDraft', text });
      },
    },
  };
}

describe('成员栏：行点击快捷 @（M4-2）', () => {
  it('名册行点击 → 真 insertMentionTokens 在光标处插 `@名 `（captureInsertion + insertText，不走 setDraft）', () => {
    const { calls, actions } = fakeMentionActions();
    const row = memberRowDom(
      viewProps({
        roster: [entry({ roleId: 'role-a', name: 'Dev' })],
        onInsertMention: (name) => insertMentionTokens(actions, '', [name]),
      }),
      'role-a',
    );
    (row.props as { onClick?: () => void }).onClick?.();
    expect(calls).toEqual([{ kind: 'insert', text: '@Dev ' }]);
    expect(calls.some((call) => call.kind === 'setDraft')).toBe(false);
  });

  it('行是 role=button + data-clickable=true；无插入通道（只读/折叠）时 data-clickable=false 且不可点', () => {
    const clickable = memberRowDom(viewProps({ roster: [entry({ roleId: 'role-a', name: 'Dev' })], onInsertMention: () => undefined }), 'role-a');
    expect((clickable.props as { role?: string }).role).toBe('button');
    expect((clickable.props as { 'data-clickable'?: string })['data-clickable']).toBe('true');
    const readOnly = memberRowDom(viewProps({ roster: [entry({ roleId: 'role-a', name: 'Dev' })] }), 'role-a');
    expect((readOnly.props as { role?: string }).role).toBeUndefined();
    expect((readOnly.props as { 'data-clickable'?: string })['data-clickable']).toBe('false');
  });

  it('键盘 Enter/Space 也触发插入（行是 role=button）', () => {
    const onInsertMention = vi.fn();
    const row = memberRowDom(viewProps({ roster: [entry({ roleId: 'role-a', name: 'Dev' })], onInsertMention }), 'role-a');
    const handler = (row.props as { onKeyDown?: (event: { key: string; preventDefault: () => void }) => void }).onKeyDown;
    handler?.({ key: 'Enter', preventDefault: () => undefined });
    handler?.({ key: 'x', preventDefault: () => undefined });
    expect(onInsertMention).toHaveBeenCalledTimes(1);
    expect(onInsertMention).toHaveBeenCalledWith('Dev');
  });

  it('M1：行内停止按钮的键盘激活不插 @名（keydown 的 target 不是行本身时行 handler 直接返回）', () => {
    const onInsertMention = vi.fn();
    const onStopMember = vi.fn();
    const row = memberRowDom(
      viewProps({
        roster: [entry({ roleId: 'role-a', name: 'Dev', memberStatus: 'running' })],
        onInsertMention,
        onStopMember,
      }),
      'role-a',
    );
    const handler = (row.props as { onKeyDown?: (event: unknown) => void }).onKeyDown;
    const preventDefault = vi.fn();
    // 事件来自内部 button：target !== currentTarget → 行只管插入的 handler 不动作
    handler?.({ key: 'Enter', target: { nodeName: 'BUTTON' }, currentTarget: { nodeName: 'DIV' }, preventDefault });
    expect(onInsertMention).not.toHaveBeenCalled();
    expect(preventDefault).not.toHaveBeenCalled();
    // 行自己的 Enter（target === currentTarget）才插入
    const self = { nodeName: 'DIV' };
    handler?.({ key: 'Enter', target: self, currentTarget: self, preventDefault: () => undefined });
    expect(onInsertMention).toHaveBeenCalledWith('Dev');
    // 停止按钮自身的 keydown 会 stopPropagation（不冒泡到行）
    const stop = collect(row).find((node) => {
      const className = (node.props as { className?: unknown }).className;
      return typeof className === 'string' && className.split(/\s+/).includes('ta-memberbar-stop');
    });
    if (stop === undefined) throw new Error('no stop button');
    const stopBubble = vi.fn();
    (stop.props as { onKeyDown: (event: { stopPropagation: () => void }) => void }).onKeyDown({ stopPropagation: stopBubble });
    expect(stopBubble).toHaveBeenCalledTimes(1);
    expect(onInsertMention).toHaveBeenCalledTimes(1); // 仍是行自身那一次
  });

  it('Lead 置顶行点击 / 键盘 → 插入 `@Lead `（与名册行同一插入姿势）', () => {
    const { calls, actions } = fakeMentionActions();
    const lead = leadRowDom(viewProps({ onInsertMention: (name) => insertMentionTokens(actions, '', [name]) }));
    (lead.props as { onClick?: () => void }).onClick?.();
    expect(calls).toEqual([{ kind: 'insert', text: '@Lead ' }]);
  });
});

describe('成员栏：停止按钮可见性（M4-2）', () => {
  it('running / error 行才有停止按钮；idle / not_started / ended 没有', () => {
    const statuses: MemberStatus[] = ['not_started', 'running', 'idle', 'ended', 'error'];
    const html = renderBar({
      roster: statuses.map((memberStatus, index) => entry({ roleId: `role-${memberStatus}`, name: `N${index}`, memberStatus })),
      onStopMember: () => undefined,
    });
    expect(html.match(/class="ta-btn ta-btn-mini ta-memberbar-stop"/g)?.length).toBe(2);
    // 停止按钮只挂在 running / error 两行上（按 data-role-id 切段核对）
    const segments = html.split('data-role-id="');
    for (const segment of segments) {
      const roleId = segment.slice(0, segment.indexOf('"'));
      const hasStop = segment.includes('ta-memberbar-stop');
      expect(hasStop, roleId).toBe(roleId === 'role-running' || roleId === 'role-error');
    }
  });

  it('无停止通道（容器未注入 api）→ 即使 running 也不显示按钮', () => {
    const html = renderBar({ roster: [entry({ memberStatus: 'running' })], onStopMember: undefined });
    expect(html).not.toContain('ta-memberbar-stop');
  });

  it('点停止按钮 → onStop(roleId) 且 stopPropagation（不触发行点击 @）', () => {
    const onStopMember = vi.fn();
    const onInsertMention = vi.fn();
    const row = memberRowDom(
      viewProps({
        roster: [entry({ roleId: 'role-a', name: 'Dev', memberStatus: 'running' })],
        onStopMember,
        onInsertMention,
      }),
      'role-a',
    );
    const stop = collect(row).find((node) => {
      const className = (node.props as { className?: unknown }).className;
      return typeof className === 'string' && className.split(/\s+/).includes('ta-memberbar-stop');
    });
    if (stop === undefined) throw new Error('no stop button');
    const stopPropagation = vi.fn();
    (stop.props as { onClick: (event: { stopPropagation: () => void }) => void }).onClick({ stopPropagation });
    expect(onStopMember).toHaveBeenCalledWith('role-a');
    expect(stopPropagation).toHaveBeenCalledTimes(1);
    expect(onInsertMention).not.toHaveBeenCalled();
  });

  it('停止请求在飞（busy）：按钮禁用且文案「停止中…」（防双击的第二道保险）', () => {
    const html = renderBar({
      roster: [entry({ roleId: 'role-a', name: 'Dev', memberStatus: 'running' })],
      onStopMember: () => undefined,
      interactions: interactions({ busy: new Set(['role-a']) }),
    });
    expect(html).toContain('停止中');
    expect(html).toMatch(/class="ta-btn ta-btn-mini ta-memberbar-stop" disabled=""/);
  });
});

describe('成员栏：乐观 ended 与行内错误（M4-2）', () => {
  it('乐观 stopped 的 running 行显示已结束并收起停止按钮；实际已 ended 的行同理', () => {
    const optimistic = renderBar({
      roster: [entry({ roleId: 'role-a', name: 'Dev', memberStatus: 'running' })],
      onStopMember: () => undefined,
      interactions: interactions({ ended: new Set(['role-a']) }),
    });
    expect(optimistic).toContain('data-status="ended"');
    expect(optimistic).toContain('已结束');
    expect(optimistic).not.toContain('ta-memberbar-stop');
  });

  it('乐观覆盖只在实际仍是 running/error 时生效：实际 ended/idle 用实际值（轮询对齐后自动失效）', () => {
    const actualEnded = renderBar({
      roster: [entry({ roleId: 'role-a', name: 'Dev', memberStatus: 'ended' })],
      interactions: interactions({ ended: new Set(['role-a']) }),
    });
    expect(actualEnded).toContain('data-status="ended"');
    const actualIdle = renderBar({
      roster: [entry({ roleId: 'role-a', name: 'Dev', memberStatus: 'idle' })],
      interactions: interactions({ ended: new Set(['role-a']) }),
    });
    expect(actualIdle).toContain('data-status="idle"');
  });

  it('停止失败 → 行内小字（role=alert，一句话原文），其余行不受影响', () => {
    const html = renderBar({
      roster: [entry({ roleId: 'role-a', name: 'Dev', memberStatus: 'running' }), entry({ roleId: 'role-b', name: 'QA', memberStatus: 'running' })],
      onStopMember: () => undefined,
      interactions: interactions({ errors: new Map([['role-a', '成员 Dev 当前状态是「空闲」，不可停止']]) }),
    });
    expect(html).toContain('ta-memberbar-row-error');
    expect(html).toContain('role="alert"');
    expect(html).toContain('不可停止');
    // 另一行仍有停止按钮（错误不阻塞其余行）
    expect(html).toContain('ta-memberbar-stop');
    // 错误只挂 role-a 行
    const segments = html.split('data-role-id="');
    const roleA = segments.find((segment) => segment.startsWith('role-a"'));
    const roleB = segments.find((segment) => segment.startsWith('role-b"'));
    expect(roleA).toContain('不可停止');
    expect(roleB).not.toContain('不可停止');
  });

  it('I1：停止 → 对齐轮 → 重新拉起（实际 running，标记已剪）→ 如实显示 running 且停止按钮回来', () => {
    // 完整状态序列（与容器同一套纯函数）：
    // ① 停止成功：乐观标记生效（实际仍是 running → 显示 ended、按钮消失）
    let state = applyInterruptOutcome(beginInterrupt(EMPTY_MEMBER_INTERACTIONS, 'role-a'), 'role-a', { kind: 'stopped', name: 'Dev' });
    const optimistic = renderBar({
      roster: [entry({ roleId: 'role-a', name: 'Dev', memberStatus: 'running' })],
      onStopMember: () => undefined,
      interactions: state,
    });
    expect(optimistic).toContain('data-status="ended"');
    expect(optimistic).not.toContain('ta-memberbar-stop');

    // ② 对齐轮：名册实际 ended → pruneSettledEnded 剪掉标记（容器该 effect 的同一函数）
    state = pruneSettledEnded(state, [{ roleId: 'role-a', memberStatus: 'ended' }]);
    expect(state.ended.has('role-a')).toBe(false);

    // ③ 重新 @ 拉起：实际 running → 如实 running + 停止按钮重新出现（不再撒谎）
    const revived = renderBar({
      roster: [entry({ roleId: 'role-a', name: 'Dev', memberStatus: 'running' })],
      onStopMember: () => undefined,
      interactions: state,
    });
    expect(revived).toContain('data-status="running"');
    expect(revived).toContain('ta-memberbar-stop');
    expect(revived).toContain('停止');
  });
});
