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
import { MemberBarView, MemberRow, StatusBadge, TeamMemberBar, INSERT_ERROR_CLEAR_MS, insertRowError, type MemberInsertError } from '../../plugins/teamagents/src/ui/member-bar.js';
import { insertMentionTokens } from '../../plugins/teamagents/src/ui/mention-insert.js';
import {
  EMPTY_MEMBER_INTERACTIONS,
  applyInterruptOutcome,
  beginInterrupt,
  parseRoomState,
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
    const labels = ['未激活', '工作中', '空闲中', '已结束', '出错'];
    const html = renderBar({
      roster: statuses.map((memberStatus, index) => entry({ roleId: `role-${memberStatus}`, name: `N${index}`, memberStatus })),
    });
    for (const [index, status] of statuses.entries()) {
      expect(html).toContain(`data-status="${status}"`);
      expect(html).toContain(labels[index]!);
    }
  });

  it('M23：statusKind=reset（reset_team 清理后未重新拉起）→ 单独徽标「已重置（还未激活）」', () => {
    const html = renderBar({ roster: [entry({ roleId: 'role-reset', memberStatus: 'not_started', statusKind: 'reset' })] });
    expect(html).toContain('data-status="reset"');
    expect(html).toContain('已重置（还未激活）');
  });

  it('头像 + 角色名 + 行 title（角色名——M5 P0-1 名字截断后仍可悬停找回）三件都在行里', () => {
    const html = renderBar({ roster: [entry({ roleId: 'role-b', name: 'Dev', description: '改代码', color: 'green', memberStatus: 'running' })] });
    expect(html).toContain('data-role-id="role-b"');
    // M11（D42 展示面③）：行首色点换成 20px 角色头像（用角色色 token 染色）
    expect(html).toContain('class="ta-avatar" data-avatar="cap" data-color="green" style="width:20px;height:20px"');
    expect(html).not.toContain('ta-dot');
    expect(html).toContain('>Dev<');
    // P0-1：行 title 换成名字（此前是身份描述，名字被截断后无从找回）
    expect(html).toContain('title="Dev"');
    expect(html).not.toContain('title="改代码"');
  });

  it('M11：快照 avatar 优先于按名字散列（同一名字配不同头像要各画各的）', () => {
    const html = renderBar({
      roster: [
        entry({ roleId: 'role-fox', name: 'Dev', color: 'blue', avatar: 'long' }),
        entry({ roleId: 'role-auto', name: 'Dev', color: 'green' }),
      ],
    });
    expect(html.match(/data-avatar="long"/g)?.length).toBe(1);
    expect(html.match(/data-avatar="cap"/g)?.length).toBe(1); // 'Dev' 的自动散列落点（回归锚）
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

  it('useSession 桥可用：会话 running=true → 工作中；running=false → 空闲中（优先于消息活跃度）', () => {
    const running = renderBar({ useSession: sessionBridge({ running: true }), messages: [leadMessage(60000)] });
    expect(running).toContain('data-status="running"');
    const idle = renderBar({ useSession: sessionBridge({ running: false }), messages: [leadMessage(1000)] });
    expect(idle).toContain('data-status="idle"');
  });

  it('桥缺席或快照形状异常 → 降级消息活跃度推导：<15s 工作中，≥15s 空闲中', () => {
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
    expect(html).not.toContain('工作中');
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

/** 取 Lead 置顶行的行 DOM（LeadRow 是普通函数组件；M5 P0-1 起行外层多了一层 item 容器） */
function leadRowDom(props: Parameters<typeof MemberBarView>[0]): React.ReactElement {
  const tree = MemberBarView(props);
  const element = collect(tree).find((node) => {
    if (typeof node.type !== 'function') return false;
    const candidate = node.props as Record<string, unknown>;
    // LeadRow 的 props：t + useSession + messages + onInsert（MemberRow 没有 messages）
    return Object.hasOwn(candidate, 'messages') && Object.hasOwn(candidate, 'onInsert') && typeof candidate.t === 'function';
  });
  if (element === undefined) throw new Error('no lead row');
  const item = (element.type as (input: unknown) => React.ReactElement)(element.props);
  const row = collect(item).find((node) => {
    const className = (node.props as { className?: unknown }).className;
    return typeof className === 'string' && className.split(/\s+/).includes('ta-memberbar-row');
  });
  if (row === undefined) throw new Error('no lead row DOM');
  return row;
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

  it('键盘 Enter/Space 也触发插入（行是 role=button；回调带 roleId 供行内错误定位）', () => {
    const onInsertMention = vi.fn();
    const row = memberRowDom(viewProps({ roster: [entry({ roleId: 'role-a', name: 'Dev' })], onInsertMention }), 'role-a');
    const handler = (row.props as { onKeyDown?: (event: { key: string; preventDefault: () => void }) => void }).onKeyDown;
    handler?.({ key: 'Enter', preventDefault: () => undefined });
    handler?.({ key: 'x', preventDefault: () => undefined });
    expect(onInsertMention).toHaveBeenCalledTimes(1);
    expect(onInsertMention).toHaveBeenCalledWith('Dev', 'role-a');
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
    expect(onInsertMention).toHaveBeenCalledWith('Dev', 'role-a');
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

// ———————————————— M5 P0-1：成员栏两行布局（230px 宽度预算） ————————————————

describe('成员栏两行布局（M5 P0-1）', () => {
  it('行结构：第一行 row-main（头像 + 角色名），第二行 row-meta（状态 + 模型 + 停止）', () => {
    const html = renderBar({
      roster: [entry({ roleId: 'role-a', name: 'Dev', model: 'deepseek/deepseek-reasoner', memberStatus: 'running' })],
      onStopMember: () => undefined,
    });
    // 从该成员行的 item 容器开始切（Lead 行也有 row-main，不能取第一个）
    const itemStart = html.indexOf('data-role-id="role-a"');
    const mainStart = html.indexOf('ta-memberbar-row-main', itemStart);
    const metaStart = html.indexOf('ta-memberbar-row-meta', itemStart);
    expect(mainStart).toBeGreaterThan(itemStart);
    expect(metaStart).toBeGreaterThan(mainStart);
    const main = html.slice(mainStart, metaStart);
    // 名字独占第一行：状态徽标 / 模型徽标 / 停止按钮都不在 main 里
    expect(main).toContain('>Dev<');
    expect(main).toContain('ta-avatar');
    expect(main).not.toContain('ta-memberbar-status');
    expect(main).not.toContain('ta-memberbar-model');
    expect(main).not.toContain('ta-memberbar-stop');
    // 第二行承载其余三件
    const meta = html.slice(metaStart);
    expect(meta).toContain('ta-memberbar-status');
    expect(meta).toContain('data-status="running"');
    expect(meta).toContain('ta-memberbar-model');
    expect(meta).toContain('deepseek/deepseek-reasoner');
    expect(meta).toContain('ta-memberbar-stop');
  });

  it('样式护栏：栏宽 230px + overflow-x:hidden；名字 min-width:6em；模型 max-width 72px；行是列布局', () => {
    const styles = fs.readFileSync(
      path.resolve(import.meta.dirname, '..', '..', 'plugins', 'teamagents', 'src', 'styles.tsx'),
      'utf8',
    );
    /** 取一条 CSS 规则原文（按选择器起始定位到第一个 }） */
    const rule = (selector: string): string => {
      const start = styles.indexOf(`${selector}{`);
      expect(start, selector).toBeGreaterThan(-1);
      const end = styles.indexOf('}', start);
      return styles.slice(start, end + 1);
    };
    const bar = rule('.ta-memberbar');
    expect(bar).toContain('width:230px');
    // 只写 overflow-y:auto 会让另一轴被算成 auto → 横向滚动条；显式 hidden 收口
    expect(bar).toContain('overflow-x:hidden');
    expect(rule('.ta-memberbar-row')).toContain('flex-direction:column');
    expect(rule('.ta-memberbar-name')).toContain('min-width:6em');
    expect(rule('.ta-memberbar-model')).toContain('max-width:72px');
    // P2：偏好减少动效时关闭 spinner 与 running 呼吸
    expect(styles).toContain('prefers-reduced-motion: reduce');
    expect(styles.match(/animation:none/g)?.length).toBeGreaterThanOrEqual(2);
  });
});

// ———————————————— M5-2 P2：折叠态「N 运行中」计数点 ————————————————

describe('成员栏折叠态：运行中计数点（M5-2 P2）', () => {
  it('有 running 时折叠条显示计数点 + 数字，title/aria-label 给全文', () => {
    const html = renderBar({
      collapsed: true,
      roster: [entry({ roleId: 'role-a', memberStatus: 'running' }), entry({ roleId: 'role-b', memberStatus: 'idle' })],
    });
    expect(html).toContain('ta-memberbar-collapsed-running');
    expect(html).toContain('ta-memberbar-collapsed-dot');
    expect(html).toContain('title="1 名成员工作中"');
    expect(html).toContain('aria-label="1 名成员工作中"');
  });

  it('无 running（全 idle/ended）→ 不显示计数点；乐观 ended 的 running 行不计入', () => {
    const idle = renderBar({ collapsed: true, roster: [entry({ roleId: 'role-a', memberStatus: 'idle' })] });
    expect(idle).not.toContain('ta-memberbar-collapsed-running');
    const optimistic = renderBar({
      collapsed: true,
      roster: [entry({ roleId: 'role-a', memberStatus: 'running' })],
      interactions: interactions({ ended: new Set(['role-a']) }),
    });
    expect(optimistic).not.toContain('ta-memberbar-collapsed-running');
    // 多行 running 计数聚合
    const two = renderBar({
      collapsed: true,
      roster: [entry({ roleId: 'role-a', memberStatus: 'running' }), entry({ roleId: 'role-b', memberStatus: 'running' })],
    });
    expect(two).toContain('aria-label="2 名成员工作中"');
  });

  it('展开态不渲染折叠计数点（信息由行状态徽标承担）', () => {
    const html = renderBar({ collapsed: false, roster: [entry({ memberStatus: 'running' })] });
    expect(html).not.toContain('ta-memberbar-collapsed-running');
  });
});

describe('成员栏 M5-2 样式护栏', () => {
  it('停止失败行内错误可折行（summary+hint 两行）：pre-wrap，不再 nowrap+ellipsis', () => {
    const styles = fs.readFileSync(
      path.resolve(import.meta.dirname, '..', '..', 'plugins', 'teamagents', 'src', 'styles.tsx'),
      'utf8',
    );
    const start = styles.indexOf('.ta-memberbar-row-error{');
    expect(start).toBeGreaterThan(-1);
    const rule = styles.slice(start, styles.indexOf('}', start) + 1);
    expect(rule).toContain('white-space:pre-wrap');
    expect(rule).not.toContain('text-overflow:ellipsis');
  });

  it('折叠计数点样式存在（窄条内的小圆点 + 数字）', () => {
    const styles = fs.readFileSync(
      path.resolve(import.meta.dirname, '..', '..', 'plugins', 'teamagents', 'src', 'styles.tsx'),
      'utf8',
    );
    expect(styles).toContain('.ta-memberbar-collapsed-running{');
    expect(styles).toContain('.ta-memberbar-collapsed-dot{');
  });

  it('M5-2 M6：折叠条放宽到 36px（两位数「N」放得下），计数点带 max-width 兜底', () => {
    const styles = fs.readFileSync(
      path.resolve(import.meta.dirname, '..', '..', 'plugins', 'teamagents', 'src', 'styles.tsx'),
      'utf8',
    );
    const start = styles.indexOf('.ta-memberbar[data-collapsed="true"]{');
    expect(start).toBeGreaterThan(-1);
    const barRule = styles.slice(start, styles.indexOf('}', start) + 1);
    expect(barRule).toContain('width:36px');
    const badgeStart = styles.indexOf('.ta-memberbar-collapsed-running{');
    const badgeRule = styles.slice(badgeStart, styles.indexOf('}', badgeStart) + 1);
    expect(badgeRule).toContain('max-width:100%');
    expect(badgeRule).toContain('overflow:hidden');
  });
});

// ———————————————— M5 P1-2：行点击插入失败不再静默 ————————————————

describe('成员栏行点击插入失败提示（M5 P1-2）', () => {
  it('insertRowError：失败给 {key,message}，成功（inserted/replaced）清空', () => {
    expect(insertRowError('role-a', 'failed', '插入失败：输入框当前不可编辑')).toEqual({
      key: 'role-a',
      message: '插入失败：输入框当前不可编辑',
    });
    expect(insertRowError('role-a', 'inserted', '插入失败：输入框当前不可编辑')).toBeNull();
    expect(insertRowError('role-a', 'replaced', '插入失败：输入框当前不可编辑')).toBeNull();
    // 3s 自动清：常量口径与 brief 一致
    expect(INSERT_ERROR_CLEAR_MS).toBe(3000);
  });

  it('fake inputActions 返回 false → 插入结果 failed → 行内错误渲染（真链路）', () => {
    const actions = {
      captureInsertion: () => ({ start: 0, end: 0, draftRev: 1 }),
      insertText: () => false,
      setDraft: () => undefined,
    };
    const outcome = insertMentionTokens(actions, '', ['Dev']);
    expect(outcome).toBe('failed');
    const error = insertRowError('role-a', outcome, tr()('mention.insert.failed'))!;
    const html = renderBar({ roster: [entry({ roleId: 'role-a', name: 'Dev' })], insertError: error });
    expect(html).toContain('ta-memberbar-row-error');
    expect(html).toContain('role="alert"');
    expect(html).toContain('插入失败：输入框当前不可编辑');
    // 错误挂在该行的 item 容器里（按 data-role-id 切段）
    const segments = html.split('data-role-id="');
    const roleA = segments.find((segment) => segment.startsWith('role-a"'));
    expect(roleA).toContain('插入失败');
  });

  it('Lead 行同样处理：key="Lead" → Lead 行下方显示错误；名册行不受影响', () => {
    const error: MemberInsertError = { key: 'Lead', message: '插入失败：输入框当前不可编辑（发送中或已冻结），请稍后重试。' };
    const html = renderBar({ roster: [entry({ roleId: 'role-a', name: 'Dev' })], insertError: error });
    const leadSegment = html.slice(html.indexOf('ta-memberbar-lead'), html.indexOf('data-role-id="role-a"'));
    expect(leadSegment).toContain('ta-memberbar-row-error');
    expect(leadSegment).toContain('插入失败');
    const roleA = html.split('data-role-id="').find((segment) => segment.startsWith('role-a"'));
    expect(roleA).not.toContain('插入失败');
  });

  it('插入成功不显示错误；插入错误与停止失败的既有行内提示共存时以停止错误优先', () => {
    const noError = renderBar({ roster: [entry({ roleId: 'role-a' })], insertError: insertRowError('role-a', 'inserted', 'x') });
    expect(noError).not.toContain('ta-memberbar-row-error');
    const both = renderBar({
      roster: [entry({ roleId: 'role-a', name: 'Dev', memberStatus: 'running' })],
      onStopMember: () => undefined,
      interactions: interactions({ errors: new Map([['role-a', '成员 Dev 当前状态是「空闲」，不可停止']]) }),
      insertError: { key: 'role-a', message: '插入失败' },
    });
    expect(both).toContain('不可停止');
    expect(both.match(/ta-memberbar-row-error/g)?.length).toBe(1);
  });
});

// ———————————————— M8 / M24：单任务成员（会话策略小标 + 「已退场」文案） ————————————————

describe('成员栏会话策略（M24：单任务 = 本轮任务内常驻）', () => {
  it('StatusBadge：ended + task → 「已退场」；ended + resident/缺省 → 仍是「已结束」', () => {
    const retired = renderToStaticMarkup(React.createElement(StatusBadge, { status: 'ended', lifecycle: 'task', t: tr() }));
    expect(retired).toContain('已退场');
    expect(retired).not.toContain('已结束');
    // ended 词表共用，data-status 仍是 ended（样式钩子不变，只有文案按生命周期分叉）
    expect(retired).toContain('data-status="ended"');
    expect(retired).toContain('data-lifecycle="task"');

    const endedResident = renderToStaticMarkup(React.createElement(StatusBadge, { status: 'ended', lifecycle: 'resident', t: tr() }));
    expect(endedResident).toContain('已结束');
    expect(endedResident).not.toContain('已退场');
    const endedLegacy = renderToStaticMarkup(React.createElement(StatusBadge, { status: 'ended', t: tr() }));
    expect(endedLegacy).toContain('已结束'); // 旧房间/旧服务端缺 lifecycle：按常驻成员
    expect(endedLegacy).not.toContain('data-lifecycle');
  });

  it('StatusBadge：非 ended 状态不受生命周期影响（running/idle/error 照旧）', () => {
    for (const status of ['not_started', 'idle', 'running', 'error'] as const) {
      const html = renderToStaticMarkup(React.createElement(StatusBadge, { status, lifecycle: 'task', t: tr() }));
      expect(html, status).toBe(renderToStaticMarkup(React.createElement(StatusBadge, { status, t: tr() })));
    }
  });

  it('名册行：task 成员在名字旁有「单任务」小标，resident 行没有；状态文案「已退场」', () => {
    const html = renderBar({
      roster: [
        entry({ roleId: 'role-task', name: 'OneShot', memberStatus: 'ended', lifecycle: 'task' }),
        entry({ roleId: 'role-res', name: 'Reviewer', memberStatus: 'ended', lifecycle: 'resident' }),
      ],
    });
    const segments = html.split('data-role-id="');
    const taskRow = segments.find((segment) => segment.startsWith('role-task"'));
    const residentRow = segments.find((segment) => segment.startsWith('role-res"'));
    expect(taskRow).toContain('ta-memberbar-task-badge');
    // M24：徽标文案「一次性」→「单任务」（语义从「用一次就退场」改为「本轮任务内常驻」）
    expect(taskRow).toContain('单任务');
    expect(taskRow).not.toContain('一次性');
    expect(taskRow).toContain('已退场');
    expect(residentRow).not.toContain('ta-memberbar-task-badge');
    expect(residentRow).toContain('已结束');
    expect(residentRow).not.toContain('已退场');
  });

  it('缺 lifecycle 的旧名册行：无小标、文案「已结束」（不因为缺字段崩或误标一次性）', () => {
    const html = renderBar({ roster: [entry({ roleId: 'role-a', name: 'Legacy', memberStatus: 'ended' })] });
    expect(html).not.toContain('ta-memberbar-task-badge');
    expect(html).toContain('已结束');
  });

  it('乐观 stopped 的 task 成员同样显示「已退场」（乐观窗口内文案一致，不闪回「已结束」）', () => {
    const html = renderBar({
      roster: [entry({ roleId: 'role-a', name: 'OneShot', memberStatus: 'running', lifecycle: 'task' })],
      onStopMember: () => undefined,
      interactions: interactions({ ended: new Set(['role-a']) }),
    });
    expect(html).toContain('data-status="ended"');
    expect(html).toContain('已退场');
    expect(html).not.toContain('ta-memberbar-stop');
  });

  it('英文界面：Retired / One-shot（locale 走真字典）', () => {
    const html = renderBar({
      t: tr('en'),
      roster: [entry({ roleId: 'role-a', name: 'OneShot', memberStatus: 'ended', lifecycle: 'task' })],
    });
    expect(html).toContain('Retired');
    expect(html).toContain('One-shot');
    expect(html).not.toContain('已退场');
  });

  it('task 成员行的 aria-label 带上会话策略语义（与名字旁的视觉小标同口径）', () => {
    const task = renderBar({ roster: [entry({ roleId: 'role-a', name: 'OneShot', lifecycle: 'task' })], onInsertMention: () => undefined });
    expect(task).toContain('aria-label="点击插入 @OneShot 到输入框（单任务成员）"');
    expect(task).not.toContain('一次性任务成员）');
    const resident = renderBar({ roster: [entry({ roleId: 'role-b', name: 'Dev' })], onInsertMention: () => undefined });
    expect(resident).toContain('aria-label="点击插入 @Dev 到输入框"');
    expect(resident).not.toContain('单任务成员）');
  });

  // M24 / D80：单任务会话在本轮内同样复用 → 「重建」对角色的两种会话策略都可用（服务端已删 400 分支）
  it('「重建」按钮对两种会话策略都可用（不再排除单任务成员）', () => {
    const html = renderBar({
      roster: [
        entry({ roleId: 'role-res', name: 'Reviewer', lifecycle: 'resident' }),
        entry({ roleId: 'role-task', name: 'OneShot', lifecycle: 'task' }),
      ],
      onRebuildMember: () => undefined,
    });
    expect(html.match(/class="ta-btn ta-btn-mini ta-memberbar-rebuild"/g)?.length).toBe(2);
    const segments = html.split('data-role-id="');
    const taskRow = segments.find((segment) => segment.startsWith('role-task"'));
    expect(taskRow).toContain('ta-memberbar-rebuild');
    expect(taskRow).toContain('title="重建 OneShot：中断（如在跑），下次派发使用全新子会话"');
    // 容器没给重建通道时仍然两行都不渲染（通道缺失 ≠ 策略限制）
    const noChannel = renderBar({
      roster: [
        entry({ roleId: 'role-res', name: 'Reviewer', lifecycle: 'resident' }),
        entry({ roleId: 'role-task', name: 'OneShot', lifecycle: 'task' }),
      ],
    });
    expect(noChannel).not.toContain('ta-memberbar-rebuild');
  });
});

describe('名册 lifecycle / agentPreset 解析（M8/M9：REST roster 行 → MemberBarEntry）', () => {
  function stateWith(roster: unknown[]): unknown {
    return { enabled: true, teamName: null, roster, locked: false, counts: { messages: 0 } };
  }

  const base = { roleId: 'role-a', name: 'Dev', description: '', color: 'blue', memberStatus: 'idle', model: '' };

  it('task / resident 原样带出；缺字段 → 不带 lifecycle（按 resident 展示）；未知值同样视为未提供', () => {
    const parsed = parseRoomState(
      stateWith([
        { ...base, lifecycle: 'task' },
        { ...base, roleId: 'role-b', lifecycle: 'resident' },
        { ...base, roleId: 'role-c' },
        { ...base, roleId: 'role-d', lifecycle: 'weird' },
      ]),
    );
    if (parsed === null || !parsed.enabled) throw new Error('state 应可解析');
    expect(parsed.roster.map((entry) => entry.lifecycle)).toEqual(['task', 'resident', undefined, undefined]);
  });

  it('lifecycle 形状不对（数字/对象）不丢整行——只当未提供（名册容错，D22）', () => {
    const parsed = parseRoomState(stateWith([{ ...base, lifecycle: 1 }, { ...base, roleId: 'role-b', lifecycle: { kind: 'task' } }]));
    if (parsed === null || !parsed.enabled) throw new Error('state 应可解析');
    expect(parsed.roster).toHaveLength(2);
    expect(parsed.roster.every((entry) => entry.lifecycle === undefined)).toBe(true);
  });

  // M9（§20.3 / D36）：roster 行带 agentPreset 快照；空串/缺字段/旧服务端 = 继承 Lead（不展示）
  it('agentPreset 原样带出；空串/缺字段/形状不对都当「继承 Lead」（undefined，不丢整行）', () => {
    const parsed = parseRoomState(
      stateWith([
        { ...base, agentPreset: 'cordis' },
        { ...base, roleId: 'role-b', agentPreset: '' },
        { ...base, roleId: 'role-c' },
        { ...base, roleId: 'role-d', agentPreset: 42 },
        { ...base, roleId: 'role-e', agentPreset: { id: 'cordis' } },
      ]),
    );
    if (parsed === null || !parsed.enabled) throw new Error('state 应可解析');
    expect(parsed.roster.map((entry) => entry.agentPreset)).toEqual(['cordis', undefined, undefined, undefined, undefined]);
    expect(parsed.roster).toHaveLength(5); // 形状不对只丢字段，不丢行
  });

  // M11（§21.2 / D41）：roster 行带 enable 时固化的内置头像 id；空串/缺字段/非字符串 = 自动（undefined，
  // 客户端按角色名散列），同样不丢整行（名册容错 D22）。
  it('avatar 原样带出；空串/缺字段/形状不对都当「自动」（undefined，不丢整行）', () => {
    const parsed = parseRoomState(
      stateWith([
        { ...base, avatar: 'long' },
        { ...base, roleId: 'role-b', avatar: '' },
        { ...base, roleId: 'role-c' },
        { ...base, roleId: 'role-d', avatar: 42 },
      ]),
    );
    if (parsed === null || !parsed.enabled) throw new Error('state 应可解析');
    expect(parsed.roster.map((entry) => entry.avatar)).toEqual(['long', undefined, undefined, undefined]);
    expect(parsed.roster).toHaveLength(4); // 形状不对只丢字段，不丢行
  });
});
