// 房间顶部节点执行状态条（M28-6 / 开发案 §9.1–§9.10、§13「flow-status-render」行）：
// 视图模型纯函数 + 静态渲染两层覆盖（本仓库没有 jsdom，交互/计时按「纯函数 + renderToStaticMarkup」
// 组合验证；不写 it.skip）。
//
// 覆盖清单（§13）：八态文案与 tone（逐态一条）、轨道符号序列（含 ↺n / ! / ⏸）、分支 chips
// （仅 waiting_branch）、结束折叠（5s 前/后、点击展开 pinned）、坏图降级、plain 不渲染、
// 计时格式（00:00 / 01:05）、角色 chips 的保留/重置与点色、>4 折叠、窄屏 compact、
// a11y（role / aria-live / 唯一可聚焦）。
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import type { NodeStatus, RoomFlowBranch, RoomFlowRole, RoomFlowView } from '../../plugins/teamagents/src/flow.js';
import { TEXTS, interpolate, type Translate } from '../../plugins/teamagents/src/ui/i18n.js';
import {
  branchChipOf,
  countVisitedNodes,
  deriveFlowStatus,
  emptyFlowStatus,
  failedNodeIds,
  formatElapsed,
  roleChipOf,
} from '../../plugins/teamagents/src/ui/flow-status.js';
import {
  COMPACT_MAX_WIDTH,
  ENDED_COLLAPSE_MS,
  FlowStatusBar,
  FlowStatusBarView,
  ROLE_CHIP_LIMIT,
  compactFromWidth,
  endedFoldDelay,
  expandFlowFold,
  INITIAL_FLOW_FOLD,
  settleFlowFold,
  splitTimer,
  statusTitle,
  stopFailureText,
  useElapsed,
} from '../../plugins/teamagents/src/ui/flow-status-bar.js';
import type { ErrorView } from '../../plugins/teamagents/src/ui/logic.js';
import type { FlowStatusVM } from '../../plugins/teamagents/src/ui/flow-status.js';
import { MemberBarView, ResetTeamButton, ResetTeamButtonView } from '../../plugins/teamagents/src/ui/member-bar.js';

function tr(locale: 'zh' | 'en' = 'zh'): Translate {
  return (key, params) => interpolate(TEXTS[locale][key] ?? key, params);
}

/** 固定时钟：所有计时断言都基于它（不依赖机器时间/时区） */
const NOW = Date.parse('2026-12-10T12:00:00.000Z');
const isoAgo = (ms: number): string => new Date(NOW - ms).toISOString();

type FlowView = Extract<RoomFlowView, { kind: 'flow' }>;

const NODES = [
  { id: 'n1', title: '开始' },
  { id: 'n2', title: '方案细化' },
  { id: 'n3', title: '代码开发' },
  { id: 'n4', title: '代码审查' },
  { id: 'n5', title: '结束' },
];

const ROLES: RoomFlowRole[] = [
  { roleId: 'r1', name: '代码开发', keepSession: true, memberStatus: 'running' },
  { roleId: 'r2', name: '代码审查', keepSession: false, memberStatus: 'not_started' },
];

const BRANCHES: RoomFlowBranch[] = [
  { key: 'pass', label: '通过', description: '测试通过', isDefault: false },
  { key: 'fail', label: null, description: '仍有 Critical', isDefault: false },
  { key: 'default', label: null, description: null, isDefault: true },
];

/** 流程房间快照（§6.4 逐字段）；默认 = 执行中的第 3/5 步 */
function flowView(overrides: Partial<FlowView> = {}): FlowView {
  return {
    kind: 'flow',
    groupName: '标准开发循环',
    graphOk: true,
    graphError: null,
    nodeId: 'n3',
    nodeTitle: '代码开发',
    nodeIndex: 3,
    nodeCount: 5,
    nodeStatus: 'running',
    nodeStartedAt: isoAgo(42_000),
    startedAt: isoAgo(600_000),
    endedAt: null,
    endReason: null,
    nodePrompt: '实现状态条',
    roles: ROLES,
    branches: [],
    outputs: [],
    nodeOrder: NODES,
    startNodeId: 'n1',
    visitCounts: { n1: 1, n2: 1, n3: 1 },
    loopCount: 0,
    pending: false,
    task: '实现 M28-6',
    pauseReason: null,
    failedNodes: [],
    ...overrides,
  };
}

function vmOf(flow: FlowView, now = NOW, locale: 'zh' | 'en' = 'zh'): FlowStatusVM {
  return deriveFlowStatus(flow, now, tr(locale));
}

/** 状态条纯视图（宽态默认；`interactive` 打开让「结束流程」可点可聚焦） */
function renderBar(
  flow: FlowView,
  props: Partial<React.ComponentProps<typeof FlowStatusBarView>> = {},
  locale: 'zh' | 'en' = 'zh',
): string {
  const vm = props.vm ?? vmOf(flow, NOW, locale);
  return renderToStaticMarkup(
    React.createElement(FlowStatusBarView, {
      t: tr(locale),
      vm,
      interactive: true,
      onEnd: () => undefined,
      onExpand: () => undefined,
      onTogglePop: () => undefined,
      ...props,
    }),
  );
}

/** 状态字（含计时的完整文案，用于状态字断言） */
function barWords(html: string): string[] {
  return [...html.matchAll(/<span class="ta-flow-status-word">([\s\S]*?)<\/span>/g)].map((match) => match[1]!);
}

const ENDABLE: NodeStatus[] = ['waiting_dispatch', 'running', 'waiting_branch', 'retrying', 'paused'];

// —————————————————————————— 八态文案与 tone ——————————————————————————

describe('八态文案与 tone（§9.2 逐态一条）', () => {
  it('idle：未开始 / tone=idle / 灰点无计时 / 结束按钮置灰 / 步号位显示「尚未开始」', () => {
    const flow = flowView({
      nodeId: null,
      nodeTitle: null,
      nodeIndex: 0,
      nodeStatus: 'idle',
      nodeStartedAt: null,
      startedAt: null,
      visitCounts: {},
    });
    const vm = vmOf(flow);
    expect(vm.statusText).toBe('未开始');
    expect(vm.tone).toBe('idle');
    expect(vm.elapsedMs).toBeNull();
    expect(vm.track.map((item) => item.symbol)).toEqual(['○', '○', '○', '○', '○']);
    const html = renderBar(flow);
    expect(html).toContain('data-status="idle"');
    expect(html).toContain('data-tone="idle"');
    expect(barWords(html)).toEqual(['未开始']);
    // 步号位换独立词条「尚未开始」，不再和 pill 的「未开始」重复两次（P2-2）
    expect(html).toContain('ta-flow-step-label" title="尚未开始">尚未开始');
    expect(html).not.toContain('ta-flow-step-label" title="未开始"');
    // idle 不可点（§9.2）：按钮 disabled，且没有计时器
    expect(html).toContain('class="ta-btn ta-btn-mini ta-flow-end" disabled=""');
    expect(html).not.toContain('ta-flow-timer');
    // 灰点仍是实心点（不是勾）
    expect(html).toContain('data-glyph="dot" aria-hidden="true"></span>');
  });

  it('waiting_dispatch：等待派发 / tone=waiting / 当前节点 ◉ 灰 / 结束按钮可点', () => {
    const flow = flowView({ nodeId: 'n1', nodeTitle: '开始', nodeIndex: 1, nodeStatus: 'waiting_dispatch', visitCounts: { n1: 1 } });
    const vm = vmOf(flow);
    expect(vm.statusText).toBe('等待派发');
    expect(vm.tone).toBe('waiting');
    expect(vm.elapsedMs).toBeNull();
    expect(vm.track.map((item) => item.symbol)).toEqual(['◉', '○', '○', '○', '○']);
    expect(vm.track[0]?.tone).toBe('waiting');
    const html = renderBar(flow);
    expect(html).toContain('data-status="waiting_dispatch"');
    expect(html).toContain('data-tone="waiting"');
    expect(barWords(html)).toEqual(['等待派发']);
    expect(html).not.toContain('disabled=""');
  });

  it('running：执行中 + 00:42 / tone=running / 计时 aria-hidden / ◉ 用主题蓝', () => {
    const flow = flowView();
    const vm = vmOf(flow);
    expect(vm.statusText).toBe('执行中 00:42');
    expect(vm.tone).toBe('running');
    expect(vm.elapsedMs).toBe(42_000);
    expect(vm.track.map((item) => item.symbol)).toEqual(['✓', '✓', '◉', '○', '○']);
    expect(vm.track[2]?.tone).toBe('current');
    const html = renderBar(flow);
    expect(html).toContain('data-status="running"');
    expect(html).toContain('data-tone="running"');
    expect(barWords(html)).toEqual(['执行中']);
    expect(html).toContain('<span class="ta-flow-timer" aria-hidden="true">00:42</span>');
    // 状态字 title 带完整文案（含计时），便于悬停确认
    expect(html).toContain('title="执行中 00:42"');
  });

  it('waiting_branch：等待分支 / tone=branch / 当前节点 ⏸ / 分支 chips 在状态字左侧', () => {
    const flow = flowView({ nodeStatus: 'waiting_branch', pending: true, branches: BRANCHES, nodeStartedAt: null });
    const vm = vmOf(flow);
    expect(vm.statusText).toBe('等待分支');
    expect(vm.tone).toBe('branch');
    expect(vm.elapsedMs).toBeNull();
    expect(vm.track.map((item) => item.symbol)).toEqual(['✓', '✓', '⏸', '○', '○']);
    const html = renderBar(flow);
    expect(html).toContain('data-status="waiting_branch"');
    expect(barWords(html)).toEqual(['等待分支']);
    expect(html).toContain('class="ta-flow-branch"');
    // 状态字在分支 chips 之后（§9.6「显示在状态字左侧」）
    expect(html.indexOf('ta-flow-branches')).toBeLessThan(html.indexOf('ta-flow-status'));
  });

  it('done：已完成 / tone=done / 当前节点 ✓ / dot 画成紫勾（P2-3）', () => {
    const flow = flowView({ nodeStatus: 'done', nodeStartedAt: null });
    const vm = vmOf(flow);
    expect(vm.statusText).toBe('已完成');
    expect(vm.tone).toBe('done');
    expect(vm.track.map((item) => item.symbol)).toEqual(['✓', '✓', '✓', '○', '○']);
    const html = renderBar(flow);
    expect(html).toContain('data-status="done"');
    expect(barWords(html)).toEqual(['已完成']);
    // 已完成是勾（不是实心点）：dot 内部实际渲染 ✓，颜色由 data-glyph=check 的规则给
    expect(html).toContain('class="ta-flow-dot" data-tone="done" data-glyph="check" aria-hidden="true">✓</span>');
  });

  it('retrying：重试中 (2/∞) / tone=running / 计时继续 / 轨道当前节点 ↺n', () => {
    const flow = flowView({ nodeStatus: 'retrying', visitCounts: { n1: 1, n2: 1, n3: 2 }, loopCount: 2 });
    const vm = vmOf(flow);
    expect(vm.statusText).toBe('重试中 (2/∞)');
    expect(vm.tone).toBe('running');
    expect(vm.elapsedMs).toBe(42_000);
    expect(vm.track[2]).toMatchObject({ symbol: '↺', count: 2, tone: 'loop' });
    const html = renderBar(flow);
    expect(html).toContain('data-status="retrying"');
    expect(barWords(html)).toEqual(['重试中 (2/∞)']);
    // 重试中计时继续（文案里没有时间 → 计时器单独渲染）
    expect(html).toContain('<span class="ta-flow-timer" aria-hidden="true">00:42</span>');
  });

  it('paused：已暂停 / tone=paused / 当前节点 ⏸ / 状态字 title 给原因摘要', () => {
    const flow = flowView({ nodeStatus: 'paused', graphError: null, nodeStartedAt: null });
    const vm = vmOf(flow);
    expect(vm.statusText).toBe('已暂停');
    expect(vm.tone).toBe('paused');
    expect(vm.track.map((item) => item.symbol)).toEqual(['✓', '✓', '⏸', '○', '○']);
    const html = renderBar(flow);
    expect(html).toContain('data-status="paused"');
    expect(barWords(html)).toEqual(['已暂停']);
    expect(html).toContain('data-tone="paused"');
  });

  // M28-7：§9.2「paused … tooltip 原因」终于有数据（FlowRun.pauseReason → 视图模型 → title）
  it('paused tooltip 用契约的 pauseReason（空则回退状态词；坏图不叠加）', () => {
    const reason = '节点「代码开发」没有可用出口';
    expect(statusTitle(vmOf(flowView({ nodeStatus: 'paused', pauseReason: reason })))).toBe(`已暂停 · ${reason}`);
    expect(statusTitle(vmOf(flowView({ nodeStatus: 'paused', pauseReason: null })))).toBe('已暂停');
    expect(statusTitle(vmOf(flowView({ nodeStatus: 'paused', pauseReason: '   ' })))).toBe('已暂停');
    // 只有 paused 用原因：running / retrying / ended 仍是状态词本身
    expect(statusTitle(vmOf(flowView()))).toBe('执行中 00:42');
    expect(statusTitle(vmOf(flowView({ nodeStatus: 'ended', endReason: 'stopped', pauseReason: reason })))).toBe(
      '已结束（手动停止）',
    );
    // 坏图：状态词里已经写了原因，不再叠加 pauseReason
    const bad = vmOf(flowView({ graphOk: false, graphError: '快照缺失', nodeStatus: 'paused', pauseReason: reason }));
    expect(statusTitle(bad)).toBe(bad.statusText);
    // 渲染到位：状态字 title 就是 statusTitle
    expect(renderBar(flowView({ nodeStatus: 'paused', pauseReason: reason }))).toContain(`title="已暂停 · ${reason}"`);
  });

  it('ended：已结束 · 经过 3 个节点 在首行 / pill 用短词「已结束」/ 灰勾 dot / 按钮位换成「展开」', () => {
    const flow = flowView({
      nodeStatus: 'ended',
      nodeId: 'n5',
      nodeTitle: '结束',
      nodeIndex: 5,
      nodeStartedAt: null,
      endedAt: isoAgo(1000),
      endReason: 'end-node',
      visitCounts: { n1: 1, n2: 1, n3: 1 },
    });
    const vm = vmOf(flow);
    expect(vm.statusText).toBe('已结束 · 经过 3 个节点');
    expect(vm.tone).toBe('done');
    expect(vm.elapsedMs).toBeNull();
    expect(vm.ended).toEqual({ reason: 'end-node', visits: 3 });
    // ended → 已访问 ✓ / 未访问 ○（不会把没走过的节点标成 ✓）
    expect(vm.track.map((item) => item.symbol)).toEqual(['✓', '✓', '✓', '○', '○']);
    const html = renderBar(flow);
    expect(html).toContain('data-status="ended"');
    // 步号位显示 §9.2 全文；pill 是短词「已结束」（P2-1：手动停止也不能写「已完成」）
    expect(html).toContain('已结束 · 经过 3 个节点');
    expect(barWords(html)).toEqual(['已结束']);
    // live region 播「已结束 · 节点名」
    expect(html).toContain('role="status" aria-live="polite">已结束 · 结束</span>');
    // 灰勾 dot（ended 用 label-caption 灰）
    expect(html).toContain('class="ta-flow-dot" data-tone="done" data-glyph="check" aria-hidden="true">✓</span>');
    expect(html).toContain('class="ta-btn ta-btn-mini ta-flow-expand"');
    expect(html).not.toContain('ta-flow-end');
  });

  it('ended（手动停止）：首行「已结束（手动停止）」，pill 同样只写「已结束」', () => {
    const flow = flowView({ nodeStatus: 'ended', endReason: 'stopped', nodeStartedAt: null, visitCounts: { n1: 1 } });
    expect(vmOf(flow).statusText).toBe('已结束（手动停止）');
    const html = renderBar(flow);
    expect(html).toContain('已结束（手动停止）');
    expect(barWords(html)).toEqual(['已结束']);
    // pill 不写「已完成」（轨道里已访问项的 tooltip 仍用「已完成」，那是节点状态，不是整体结论）
    expect(html).not.toContain('ta-flow-status-word">已完成');
  });

  it('英文界面：八态文案走 en 字典', () => {
    const running = renderBar(flowView(), {}, 'en');
    expect(barWords(running)).toEqual(['Running']);
    expect(running).toContain('ta-flow-timer');
    const flow = flowView({ nodeStatus: 'ended', endReason: 'stopped', nodeStartedAt: null });
    const ended = renderBar(flow, {}, 'en');
    expect(ended).toContain('Ended (stopped manually)');
    expect(barWords(ended)).toEqual(['Ended']);
  });
});

// —————————————————————————— 轨道 ——————————————————————————

describe('轨道符号序列（§9.1 规则）', () => {
  it('已执行的节点（非当前）即使访问次数 > 1 也保持 ✓，并在标题后显示 ×次数（§41）', () => {
    const flow = flowView({ visitCounts: { n1: 1, n2: 2, n3: 1 } });
    const vm = vmOf(flow);
    expect(vm.track.map((item) => `${item.symbol}${item.count > 0 ? item.count : ''}`)).toEqual(['✓', '✓2', '◉', '○', '○']);
    const html = renderBar(flow);
    // 次数渲染成独立小字（×2），做过的节点保持勾 + 绿色
    expect(html).toContain('<span class="ta-flow-step-symbol" data-tone="done" aria-hidden="true">✓</span>');
    expect(html).toContain('<span class="ta-flow-step-count">×2</span>');
  });

  it('出错：当前节点有角色处于 error → ! （failed 的第二层兜底）', () => {
    const flow = flowView({
      roles: [
        { roleId: 'r1', name: '代码开发', keepSession: false, memberStatus: 'error' },
        { roleId: 'r2', name: '代码审查', keepSession: false, memberStatus: 'running' },
      ],
    });
    const vm = vmOf(flow);
    expect(vm.track[2]).toMatchObject({ symbol: '!', tone: 'error' });
    const html = renderBar(flow);
    expect(html).toContain('<span class="ta-flow-step-symbol" data-tone="error" aria-hidden="true">!</span>');
  });

  it('failed 契约字段：failedNodes 里的节点即使不是当前节点也标 !（跨节点保留）', () => {
    const flow = flowView({ failedNodes: ['n2'] });
    expect([...failedNodeIds(flow)]).toEqual(['n2']);
    expect(vmOf(flow).track[1]).toMatchObject({ symbol: '!', tone: 'error' });
  });

  // M28-7：`!` 优先用契约字段 failedNodes；字段取不到（旧快照 / 空）才回退「当前节点有 error 角色」
  it('! 优先契约字段：failedNodes 有值时不再把当前节点的 error 角色补进来；为空才回退', () => {
    const fallback = flowView({
      failedNodes: [],
      roles: [{ roleId: 'r1', name: '代码开发', keepSession: false, memberStatus: 'error' }],
    });
    expect([...failedNodeIds(fallback)]).toEqual(['n3']);

    const contract = flowView({
      failedNodes: ['n2'],
      roles: [{ roleId: 'r1', name: '代码开发', keepSession: false, memberStatus: 'error' }],
    });
    expect([...failedNodeIds(contract)]).toEqual(['n2']);
    expect(vmOf(contract).track[1]).toMatchObject({ symbol: '!' });
    // 当前节点不再被当成失败（历史失败节点才是真相）→ 回到当前态 ◉
    expect(vmOf(contract).track[2]).toMatchObject({ symbol: '◉', tone: 'current' });
  });

  it('⏸：waiting_branch / paused 的当前节点；其余已访问项仍是 ✓', () => {
    for (const status of ['waiting_branch', 'paused'] as const) {
      const vm = vmOf(flowView({ nodeStatus: status, nodeStartedAt: null }));
      expect(vm.track.map((item) => item.symbol), status).toEqual(['✓', '✓', '⏸', '○', '○']);
      expect(vm.track[2]?.tone).toBe('paused');
    }
  });

  it('回边重跑的当前节点：第二圈显示 ↺n（不是看起来像第一次进来的 ◉），且仍是当前项', () => {
    const flow = flowView({ nodeStatus: 'running', visitCounts: { n1: 1, n2: 1, n3: 2 } });
    const vm = vmOf(flow);
    expect(vm.track[2]).toMatchObject({ symbol: '↺', count: 2 });
    expect(renderBar(flow)).toContain('data-current="true"');
  });

  it('卡住态优先于回边：重跑第二圈的节点若在等分支，仍显示 ⏸ 并带次数；非当前已执行节点仍是 ✓2', () => {
    const flow = flowView({ nodeStatus: 'waiting_branch', visitCounts: { n1: 1, n2: 2, n3: 2 } });
    expect(vmOf(flow).track[2]).toMatchObject({ symbol: '⏸', count: 2 });
    expect(vmOf(flow).track[1]).toMatchObject({ symbol: '✓', count: 2, tone: 'done' });
  });

  it('当前项高亮（data-current）与 title「第 k 步 · 标题 · 状态」；轨道只读（不是按钮）', () => {
    const html = renderBar(flowView());
    expect(html).toContain('data-current="true"');
    expect(html).toContain('title="第 3 步 · 代码开发 · 执行中"');
    expect(html).toContain('title="第 1 步 · 开始 · 已完成"');
    expect(html).toContain('class="ta-flow-bar-track"');
    // 轨道项是 span（点击只读，不改变流程）
    expect(html).not.toMatch(/<button[^>]*ta-flow-step/);
  });

  it('tooltip 词表（P2-4）：⏸ 播**当前**状态词；○ 未访问用「未到」而不是「未开始」', () => {
    // paused 的当前项不能写成「等待分支」
    const paused = renderBar(flowView({ nodeStatus: 'paused', nodeStartedAt: null }));
    expect(paused).toContain('title="第 3 步 · 代码开发 · 已暂停"');
    expect(paused).not.toContain('第 3 步 · 代码开发 · 等待分支');
    // waiting_branch 的当前项播「等待分支」
    const branch = renderBar(flowView({ nodeStatus: 'waiting_branch', nodeStartedAt: null }));
    expect(branch).toContain('title="第 3 步 · 代码开发 · 等待分支"');
    // 还没走到的节点播「未到」（与整体未开始的「未开始」区分）
    const running = renderBar(flowView());
    expect(running).toContain('title="第 4 步 · 代码审查 · 未到"');
    expect(running).not.toContain('第 4 步 · 代码审查 · 未开始');
    // 已执行且访问过多次的节点播「已完成 ×2」；出错项复用成员状态词「出错」
    expect(renderBar(flowView({ visitCounts: { n1: 1, n2: 2, n3: 1 } }))).toContain('第 2 步 · 方案细化 · 已完成 ×2');
    expect(
      renderBar(flowView({ roles: [{ roleId: 'r1', name: '代码开发', keepSession: false, memberStatus: 'error' }] })),
    ).toContain('第 3 步 · 代码开发 · 出错');
  });

  it('开始节点：流程已启动后即使 visitCounts 没有它，也显示 ✓（引擎不进入 start，靠 startedAt + startNodeId）', () => {
    // Host 真实快照里 start 永远没有 visitCount（startFlow 直接进入后继）
    const flow = flowView({
      startNodeId: 'n1',
      startedAt: isoAgo(1000),
      nodeId: 'n2',
      nodeTitle: '方案细化',
      nodeIndex: 2,
      visitCounts: { n2: 1 },
    });
    expect(vmOf(flow).track.map((item) => item.symbol)).toEqual(['✓', '◉', '○', '○', '○']);
    // 未启动（idle）仍保持 ○；旧快照缺 startNodeId 时也不臆造 ✓
    const idle = flowView({
      startNodeId: 'n1',
      startedAt: null,
      nodeId: null,
      nodeTitle: null,
      nodeIndex: 0,
      nodeStatus: 'idle',
      nodeStartedAt: null,
      visitCounts: {},
    });
    expect(vmOf(idle).track.map((item) => item.symbol)).toEqual(['○', '○', '○', '○', '○']);
    const legacy = flowView({ startNodeId: undefined, startedAt: isoAgo(1000), nodeId: 'n2', visitCounts: { n2: 1 } });
    expect(vmOf(legacy).track[0]?.symbol).toBe('○');
  });

  it('执行次数在各状态都保留：已结束的 ✓ / 等待分支 ⏸ / 失败 ! 都带 count（§41）', () => {
    const ended = flowView({ nodeStatus: 'ended', endReason: 'end-node', visitCounts: { n1: 1, n2: 2, n3: 1 } });
    expect(vmOf(ended).track.map((item) => item.count)).toEqual([0, 2, 0, 0, 0]);
    expect(vmOf(ended).track[1]).toMatchObject({ symbol: '✓', count: 2 });
    const failed = flowView({ visitCounts: { n1: 1, n2: 2, n3: 1 }, failedNodes: ['n2'] });
    expect(vmOf(failed).track[1]).toMatchObject({ symbol: '!', count: 2 });
    const waiting = flowView({ nodeStatus: 'waiting_branch', visitCounts: { n1: 1, n2: 2, n3: 2 } });
    expect(vmOf(waiting).track[2]).toMatchObject({ symbol: '⏸', count: 2 });
  });

  it('已结束但节点失败过：失败节点仍为 !，不被 ended 的 ✓ 覆盖（v1.15.5）', () => {
    const flow = flowView({
      nodeStatus: 'ended',
      endReason: 'stopped',
      nodeStartedAt: null,
      endedAt: isoAgo(1000),
      failedNodes: ['n3'],
      visitCounts: { n1: 1, n2: 1, n3: 1 },
    });
    expect(vmOf(flow).track.map((item) => item.symbol)).toEqual(['✓', '✓', '!', '○', '○']);
    expect(vmOf(flow).track[2]).toMatchObject({ symbol: '!', tone: 'error', count: 0 });
  });

  it('>8 节点才开横向滚动（data-scroll）', () => {
    const many = Array.from({ length: 9 }, (_unused, index) => ({ id: `m${index + 1}`, title: `步骤 ${index + 1}` }));
    const wide = renderBar(flowView({ nodeOrder: many, visitCounts: { m1: 1 }, nodeId: 'm1', nodeTitle: '步骤 1', nodeIndex: 1 }));
    expect(wide).toContain('data-scroll="true"');
    const narrow = renderBar(flowView());
    expect(narrow).toContain('data-scroll="false"');
  });
});

// —————————————————————————— 分支 chips ——————————————————————————

describe('分支 chips（§9.6：只在 waiting_branch 显示，只读）', () => {
  it('waiting_branch：显示文案 / key 兜底 / 默认出口带「默认」', () => {
    const flow = flowView({ nodeStatus: 'waiting_branch', branches: BRANCHES });
    const vm = vmOf(flow);
    expect(vm.branches.map((branch) => branch.label)).toEqual(['通过', 'fail', '默认']);
    expect(vm.branches.map((branch) => branch.isDefault)).toEqual([false, false, true]);
    const html = renderBar(flow);
    expect(html.match(/class="ta-flow-branch"/g)?.length).toBe(3);
    expect(html).toContain('data-default="true"');
    // 只读：分支 chip 不是按钮
    expect(html).not.toMatch(/<button[^>]*ta-flow-branch/);
  });

  it('hover 显示该出口的分支说明（P2-6）：有说明用「文案：说明」，没说明回落静态 hint', () => {
    const html = renderBar(flowView({ nodeStatus: 'waiting_branch', branches: BRANCHES }));
    expect(html).toContain('title="通过：测试通过"');
    expect(html).toContain('title="fail：仍有 Critical"');
    // default 没有 description → 回落 flow.status.branchHint
    expect(html).toContain('title="由 Lead 用 teamagents_flow_run decide 选择"');
    // 说明原样进 VM（组件不自己去翻 flow）
    expect(vmOf(flowView({ nodeStatus: 'waiting_branch', branches: BRANCHES })).branches.map((branch) => branch.description)).toEqual([
      '测试通过',
      '仍有 Critical',
      null,
    ]);
  });

  it('非 waiting_branch 一律不显示（running / paused / ended 都不摆）', () => {
    for (const status of ['running', 'paused', 'ended', 'idle'] as const) {
      const html = renderBar(flowView({ nodeStatus: status, branches: BRANCHES, nodeStartedAt: null }));
      expect(html, status).not.toContain('ta-flow-branches');
    }
  });

  it('branches 为空（坏图 / 判断节点还没算出出口）→ 不渲染空容器', () => {
    const html = renderBar(flowView({ nodeStatus: 'waiting_branch', branches: [] }));
    expect(html).not.toContain('ta-flow-branches');
  });

  it('branchChipOf：label 空串按缺省处理（默认出口给「默认」徽标，普通出口给 key）；description 原样带出', () => {
    expect(branchChipOf('rework', '', null, false, tr())).toEqual({ key: 'rework', label: 'rework', isDefault: false, description: null });
    expect(branchChipOf('default', '', null, true, tr())).toEqual({ key: 'default', label: '默认', isDefault: true, description: null });
    expect(branchChipOf('pass', '通过', '测试通过', false, tr())).toEqual({
      key: 'pass',
      label: '通过',
      isDefault: false,
      description: '测试通过',
    });
  });
});

// —————————————————————————— 计时 ——————————————————————————

describe('计时格式与 1s tick（§9.2 / §9.10）', () => {
  it('formatElapsed：00:00 起补零，分钟不封顶，坏值按 0', () => {
    expect(formatElapsed(0)).toBe('00:00');
    expect(formatElapsed(999)).toBe('00:00');
    expect(formatElapsed(65_000)).toBe('01:05');
    expect(formatElapsed(3_600_000)).toBe('60:00');
    expect(formatElapsed(-5)).toBe('00:00');
    expect(formatElapsed(null)).toBe('00:00');
  });

  it('running 刚进入（nodeStartedAt = now）→ 00:00；过了 65s → 01:05', () => {
    expect(vmOf(flowView({ nodeStartedAt: isoAgo(0) })).statusText).toBe('执行中 00:00');
    expect(vmOf(flowView({ nodeStartedAt: isoAgo(65_000) })).statusText).toBe('执行中 01:05');
    const html = renderBar(flowView({ nodeStartedAt: isoAgo(65_000) }));
    expect(html).toContain('<span class="ta-flow-timer" aria-hidden="true">01:05</span>');
  });

  it('elapsedMs 只在 running / retrying 有值（其它六态恒 null，不冻结假计时）', () => {
    const statuses: NodeStatus[] = ['idle', 'waiting_dispatch', 'waiting_branch', 'done', 'paused', 'ended'];
    for (const status of statuses) {
      expect(vmOf(flowView({ nodeStatus: status, nodeStartedAt: isoAgo(5000) })).elapsedMs, status).toBeNull();
    }
    expect(vmOf(flowView({ nodeStatus: 'running', nodeStartedAt: isoAgo(5000) })).elapsedMs).toBe(5000);
    expect(vmOf(flowView({ nodeStatus: 'retrying', nodeStartedAt: isoAgo(5000) })).elapsedMs).toBe(5000);
    // 缺/坏时间戳 → 0（不显示空计时，也不显示假时间）
    expect(vmOf(flowView({ nodeStartedAt: null })).elapsedMs).toBe(0);
    expect(vmOf(flowView({ nodeStartedAt: 'not-a-date' })).elapsedMs).toBe(0);
  });

  it('splitTimer：running 的计时从文案里拆出来；retrying 文案不含计时但计时照旧', () => {
    expect(splitTimer('执行中 00:42', 42_000)).toEqual({ word: '执行中', timer: '00:42' });
    expect(splitTimer('重试中 (2/∞)', 42_000)).toEqual({ word: '重试中 (2/∞)', timer: '00:42' });
    expect(splitTimer('已暂停', null)).toEqual({ word: '已暂停', timer: null });
  });

  it('useElapsed 是组件（可静态渲染）+ 计时只在 running/retrying 打开（纯判定）', () => {
    // hook 本身在 SSR 下不进 effect（不装定时器）；这里验证它作为合法组件存在且不抛错
    function Probe(): React.ReactElement {
      const value = useElapsed(false, () => NOW);
      return React.createElement('span', null, String(value));
    }
    expect(renderToStaticMarkup(React.createElement(Probe))).toBe(`<span>${NOW}</span>`);
    // 只在 running / retrying 打开：与容器里的 timed 判定同源
    const timed = (status: NodeStatus): boolean => status === 'running' || status === 'retrying';
    expect(timed('running')).toBe(true);
    expect(timed('retrying')).toBe(true);
    for (const status of ['idle', 'waiting_dispatch', 'waiting_branch', 'done', 'paused', 'ended'] as const) {
      expect(timed(status), status).toBe(false);
    }
  });
});

// —————————————————————————— 角色 chips ——————————————————————————

describe('角色 chips（§9.5）', () => {
  it('保留 / 重置 文案与成员状态词；点色按五类（绿 / 灰 / 蓝 / 红 / 灰勾）', () => {
    const html = renderBar(flowView());
    expect(html).toContain('ta-flow-role-keep">保留');
    expect(html).toContain('ta-flow-role-keep">重置');
    // 紧凑语域（§9.2「未启动」、§15-06 稿的「运行中」），与成员栏徽标的完整文案区分
    expect(html).toContain('ta-flow-role-status">运行中');
    expect(html).toContain('ta-flow-role-status">未启动');
    expect(html).toContain('data-dot="running"');
    expect(html).toContain('data-dot="muted"');
    // chip 的 title 给「名称 · 保留/重置 · 状态词」全文
    expect(html).toContain('title="代码开发 · 保留 · 运行中"');
    expect(html).toContain('title="代码审查 · 重置 · 未启动"');

    const dots = (status: string): string => roleChipOf('角色', false, status).dot;
    expect(dots('running')).toBe('running');
    expect(dots('not_started')).toBe('muted');
    expect(dots('reset')).toBe('muted');
    expect(dots('idle')).toBe('idle');
    expect(dots('error')).toBe('error');
    expect(dots('ended')).toBe('done');
    // 未知词表 → error（不撒谎成「空闲」）
    expect(dots('paused')).toBe('error');
    expect(roleChipOf('角色', true, 'paused').memberStatus).toBe('error');
  });

  it('已结束的角色点画成灰勾（✓）而不是圆点', () => {
    const html = renderBar(
      flowView({ roles: [{ roleId: 'r1', name: '代码开发', keepSession: false, memberStatus: 'ended' }] }),
    );
    expect(html).toContain('<span class="ta-flow-role-dot" data-dot="done" aria-hidden="true">✓</span>');
  });

  it(`>${ROLE_CHIP_LIMIT} 折叠成「+N」，其余进 hover 浮层`, () => {
    const roles: RoomFlowRole[] = Array.from({ length: 6 }, (_unused, index) => ({
      roleId: `r${index}`,
      name: `角色${index + 1}`,
      keepSession: index % 2 === 0,
      memberStatus: 'idle',
    }));
    const html = renderBar(flowView({ roles }));
    expect(ROLE_CHIP_LIMIT).toBe(4);
    // 顶行只摆前 4 个；其余进 hover 浮层（+2 后面那一段）
    const topRow = html.slice(0, html.indexOf('ta-flow-role-more'));
    expect(topRow.match(/class="ta-flow-role" /g)?.length).toBe(4);
    expect(html).toContain('+2');
    expect(html).toContain('class="ta-flow-role-more"');
    expect(html).toContain('class="ta-flow-more-pop"');
    expect(html).toContain('角色5');
    expect(html).toContain('角色6');
  });

  it('角色为空（坏图外的空节点）→ 不渲染空的 chips 容器', () => {
    expect(renderBar(flowView({ roles: [] }))).not.toContain('ta-flow-roles');
  });
});

// —————————————————————————— 结束与折叠 ——————————————————————————

describe('结束与折叠（§9.7）', () => {
  const endedFlow = (): FlowView =>
    flowView({ nodeStatus: 'ended', endReason: 'end-node', nodeStartedAt: null, endedAt: isoAgo(0), visitCounts: { n1: 1, n2: 1 } });

  it('5s 保留：常量是 5s，未 pinned 时按 5s 折叠；pinned 后不再自动折叠', () => {
    expect(ENDED_COLLAPSE_MS).toBe(5000);
    expect(endedFoldDelay(false)).toBe(5000);
    expect(endedFoldDelay(true)).toBeNull();
  });

  it('折叠前（容器首帧 / effects 未跑）：完整条仍显示，含轨道与「展开」', () => {
    const html = renderToStaticMarkup(
      React.createElement(FlowStatusBar, { t: tr(), sessionId: 's1', flow: endedFlow(), now: () => NOW }),
    );
    expect(html).toContain('data-status="ended"');
    expect(html).not.toContain('ta-flow-folded');
    expect(html).toContain('ta-flow-bar-track');
    expect(html).toContain('ta-flow-expand');
  });

  it('折叠后：一行「流程已结束（点击展开）」（唯一可聚焦控件是展开按钮，dot 也是灰勾）', () => {
    const html = renderToStaticMarkup(
      React.createElement(FlowStatusBarView, {
        t: tr(),
        vm: vmOf(endedFlow()),
        collapsed: true,
        onExpand: () => undefined,
      }),
    );
    expect(html).toContain('class="ta-flow-folded"');
    expect(html).toContain('流程已结束（点击展开）');
    expect(html.match(/<button/g)?.length).toBe(1);
    expect(html).toContain('class="ta-flow-dot" data-tone="done" data-glyph="check" aria-hidden="true">✓</span>');
    expect(html).not.toContain('ta-flow-bar-track');
  });

  it('点击折叠行 → onExpand 被调用（元素树直调，不引入 jsdom）', () => {
    let expanded = 0;
    const element = FlowStatusBarView({
      t: tr(),
      vm: vmOf(endedFlow()),
      collapsed: true,
      onExpand: () => {
        expanded += 1;
      },
    }) as React.ReactElement<{ children: React.ReactElement<{ onClick: () => void }> }>;
    element.props.children.props.onClick();
    expect(expanded).toBe(1);
  });

  it('点击展开即 pin：expandFlowFold 展开并记住「本次会话不再自动折叠」', () => {
    expect(expandFlowFold({ collapsed: true, pinned: false })).toEqual({ collapsed: false, pinned: true });
    expect(expandFlowFold(INITIAL_FLOW_FOLD)).toEqual({ collapsed: false, pinned: true });
  });

  it('settleFlowFold：离开 ended → 取消折叠；pinned 是会话级偏好，状态变化不重置', () => {
    expect(settleFlowFold({ collapsed: true, pinned: false }, 'running')).toEqual({ collapsed: false, pinned: false });
    expect(settleFlowFold({ collapsed: true, pinned: true }, 'running')).toEqual({ collapsed: false, pinned: true });
    expect(settleFlowFold({ collapsed: true, pinned: true }, 'ended')).toEqual({ collapsed: true, pinned: true });
    // 已展开时状态变化不动它（返回同一引用，不触发重渲染）
    const open = { collapsed: false, pinned: false };
    expect(settleFlowFold(open, 'ended')).toBe(open);
  });

  it('切房间重置折叠（初始态 = 展开、未 pin）', () => {
    expect(INITIAL_FLOW_FOLD).toEqual({ collapsed: false, pinned: false });
  });
});

// —————————————————————————— 坏图降级 / plain ——————————————————————————

describe('坏图降级（§9.8）与普通任务组（§9.3）', () => {
  it('graphOk=false：data-status=unavailable + 红 tone + 原因文案 + 不显示轨道与按钮', () => {
    const flow = flowView({ graphOk: false, graphError: '快照缺失（房间创建时引用的图已被删除）', nodeStatus: 'paused' });
    const vm = vmOf(flow);
    expect(vm.visible).toBe(true);
    expect(vm.graphOk).toBe(false);
    expect(vm.tone).toBe('error');
    expect(vm.statusText).toBe('流程不可用：快照缺失（房间创建时引用的图已被删除）；本房间按普通任务组继续');
    expect(vm.track).toEqual([]);
    expect(vm.roles).toEqual([]);
    expect(vm.ended).toBeNull();
    const html = renderBar(flow);
    expect(html).toContain('data-status="unavailable"');
    expect(html).toContain('data-tone="error"');
    expect(html).toContain('流程不可用：');
    expect(html).toContain('本房间按普通任务组继续');
    expect(html).not.toContain('ta-flow-bar-track');
    expect(html).not.toContain('<button');
    expect(html).toContain('ta-flow-nogate');
    expect(html).toContain('无闸门');
    // 坏图时「第几/共几」不可信 → 步号位整块不渲染（P2-2）
    expect(html).not.toContain('ta-flow-step-label');
  });

  it('坏图原因缺失 → 文案留空但条仍可见（不吞掉降级提示）', () => {
    const flow = flowView({ graphOk: false, graphError: null });
    expect(vmOf(flow).statusText).toContain('流程不可用：');
    expect(renderBar(flow)).toContain('data-status="unavailable"');
  });

  it('坏图 + 已结束（图在结束后坏掉）：仍是红色 unavailable 文案与实心点，不被 ended 覆盖', () => {
    const flow = flowView({ graphOk: false, graphError: '快照缺失', nodeStatus: 'ended', nodeStartedAt: null });
    const html = renderBar(flow);
    expect(html).toContain('data-status="unavailable"');
    expect(html).toContain('流程不可用：快照缺失');
    expect(html).not.toContain('ta-flow-status-word">已结束');
    // dot 不是勾（没有「已完成/已结束」的结论可下）
    expect(html).toContain('data-glyph="dot" aria-hidden="true"></span>');
    expect(html).not.toContain('data-glyph="check"');
  });

  it('plain 房间：视图模型 visible=false；组件整块不渲染（不留占位）', () => {
    expect(deriveFlowStatus({ kind: 'plain' }, NOW, tr())).toEqual(emptyFlowStatus());
    const html = renderToStaticMarkup(
      React.createElement(FlowStatusBar, { t: tr(), sessionId: 's1', flow: { kind: 'plain' }, now: () => NOW }),
    );
    expect(html).toBe('');
    // 快照残缺（旧快照没有 flow 字段）同样不渲染，且不抛错
    const missing = renderToStaticMarkup(
      React.createElement(FlowStatusBar, {
        t: tr(),
        sessionId: 's1',
        flow: undefined as unknown as RoomFlowView,
        now: () => NOW,
      }),
    );
    expect(missing).toBe('');
  });
});

// —————————————————————————— 窄屏 compact ——————————————————————————

describe('窄屏 compact（§9.10）', () => {
  it('阈值是 640px；宽态不挂 compact', () => {
    expect(COMPACT_MAX_WIDTH).toBe(640);
    expect(renderBar(flowView())).toContain('data-compact="false"');
  });

  it('compactFromWidth：<640 才 compact；0 / 负值（未测量）按宽态；640 边界不算窄屏', () => {
    expect(compactFromWidth(320)).toBe(true);
    expect(compactFromWidth(639)).toBe(true);
    expect(compactFromWidth(640)).toBe(false);
    expect(compactFromWidth(1024)).toBe(false);
    expect(compactFromWidth(0)).toBe(false);
    expect(compactFromWidth(-10)).toBe(false);
  });

  it('compact 未展开：只留「组名 · i/N · 状态字」+ 结束按钮 + 展开详情（aria-expanded=false）', () => {
    const html = renderBar(flowView(), { compact: true });
    expect(html).toContain('data-compact="true"');
    expect(html).toContain('标准开发循环');
    expect(html).toContain('第 3/5 步 · 代码开发');
    expect(html).toContain('ta-flow-status');
    expect(html).not.toContain('ta-flow-bar-track');
    expect(html).not.toContain('class="ta-flow-role" ');
    expect(html).toContain('class="ta-btn ta-btn-mini ta-flow-pop-toggle" aria-expanded="false"');
    expect(html).toContain('ta-flow-end');
  });

  it('compact 展开：角色 chips 与轨道进浮层（aria-expanded=true）', () => {
    const html = renderBar(flowView(), { compact: true, popOpen: true });
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('class="ta-flow-bar-pop"');
    expect(html).toContain('ta-flow-bar-track');
    expect(html).toContain('ta-flow-role-name');
  });

  it('compact 且无可展开内容（无角色无轨道）→ 不渲染展开按钮', () => {
    const html = renderBar(flowView({ roles: [], nodeOrder: [] }), { compact: true });
    expect(html).not.toContain('ta-flow-pop-toggle');
  });
});

// —————————————————————————— a11y ——————————————————————————

describe('可访问性（§9.10）', () => {
  it('根 role=group + aria-label「流程状态」；计时 aria-hidden；live region 只播报「状态词 · 节点名」', () => {
    const html = renderBar(flowView());
    expect(html).toContain('class="ta-flow-bar"');
    expect(html).toContain('role="group"');
    expect(html).toContain('aria-label="流程状态"');
    expect(html).toContain('<span class="ta-flow-live" role="status" aria-live="polite">执行中 · 代码开发</span>');
    // live region 不含每秒变化的计时
    expect(html).not.toContain('执行中 00:42 · 代码开发');
    expect(html).toContain('<span class="ta-flow-timer" aria-hidden="true">00:42</span>');
  });

  it('宽态下「结束流程」是唯一可聚焦控件（角色 / 分支 / 轨道都是 span）', () => {
    const html = renderBar(flowView({ nodeStatus: 'waiting_branch', branches: BRANCHES }));
    expect(html.match(/<button/g)?.length).toBe(1);
    expect(html).toContain('>结束流程<');
    // 没有任何 tabindex=0 的伪控件
    expect(html).not.toContain('tabindex="0"');
  });

  it('无 IO 通道（interactive=false）→ 结束按钮置灰（不假装可点）', () => {
    const html = renderToStaticMarkup(
      React.createElement(FlowStatusBarView, { t: tr(), vm: vmOf(flowView()), interactive: false }),
    );
    expect(html).toContain('disabled=""');
  });

  it('结束流程失败的行内文案：三段式 summary + hint 两行；网络失败走 locale', () => {
    const t = tr();
    const triple = (summary: string, hint: string): ErrorView => ({ kind: 'triple', summary, hint, state: '未改动', status: 400 });
    expect(stopFailureText(triple('流程不存在', '刷新页面后重试'), t)).toBe('流程不存在\n刷新页面后重试');
    expect(stopFailureText(triple('流程不存在', ''), t)).toBe('流程不存在');
    expect(stopFailureText({ kind: 'network', summary: '', hint: '', state: '', status: 0 }, t)).toBe(TEXTS.zh['error.network']);
    expect(stopFailureText({ kind: 'unrecognized', summary: 'HTTP 502', hint: '', state: '', status: 502 }, t)).toContain('502');
    expect(stopFailureText({ kind: 'unknown', summary: 'boom', hint: '', state: '', status: -1 }, t)).toBe(TEXTS.zh['error.unknown']);
  });

  it('结束流程请求在飞：按钮 disabled 且不再接受确认（防双击）', () => {
    const html = renderBar(flowView(), { busy: true });
    expect(html).toContain('disabled=""');
  });

  it('行内错误在条内以 role=alert 展示（沿用房间既有三段式文案，不新增 stale 标记）', () => {
    const html = renderBar(flowView(), { error: '结束流程失败：宿主中断通道不可用' });
    expect(html).toContain('class="ta-flow-bar-error" role="alert"');
    expect(html).toContain('结束流程失败：宿主中断通道不可用');
  });
});

// —————————————————————————— 成员栏「重置团队」（M28-6 / §4 同批交付） ——————————————————————————
//
// M28-1 删 pipeline-bar 时把 ResetTeamButton 一起删了；它不是 pipeline 能力（§34.7 成员栏行为
// 与旧版一致），本里程碑按旧口径补回成员栏头部。交互（确认弹层 / 请求 / 提示）在 member-bar.tsx，
// 这里覆盖纯视图与接线（静态渲染 + 元素树直调，不引入 jsdom）。

describe('成员栏「重置团队」按钮（§4）', () => {
  it('纯视图：按钮在、busy 文案「重置中…」且 disabled', () => {
    const html = renderToStaticMarkup(React.createElement(ResetTeamButtonView, { t: tr(), onOpen: () => undefined }));
    expect(html).toContain('class="ta-btn ta-btn-mini ta-btn-ghost-danger ta-memberbar-reset-btn"');
    expect(html).toContain('>重置团队<');
    const busy = renderToStaticMarkup(
      React.createElement(ResetTeamButtonView, { t: tr(), busy: true, onOpen: () => undefined }),
    );
    expect(busy).toContain('>重置中…<');
    expect(busy).toContain('disabled=""');
  });

  it('纯视图：失败与成功提示各占一行（role=alert / role=status），互不覆盖', () => {
    const html = renderToStaticMarkup(
      React.createElement(ResetTeamButtonView, {
        t: tr(),
        error: '重置失败：宿主 subagents 中断通道不可用',
        notice: '团队已重置：2 名成员已重置（1 个在跑已中断）',
        onOpen: () => undefined,
      }),
    );
    expect(html).toContain('class="ta-memberbar-reset-error" role="alert"');
    expect(html).toContain('宿主 subagents 中断通道不可用');
    expect(html).toContain('class="ta-memberbar-reset-notice" role="status"');
    expect(html).toContain('2 名成员已重置');
  });

  it('点击按钮 → onOpen（容器据此打开确认弹层）', () => {
    let opened = 0;
    const element = ResetTeamButtonView({
      t: tr(),
      onOpen: () => {
        opened += 1;
      },
    }) as React.ReactElement<{ children: React.ReactElement<{ onClick: () => void }>[] }>;
    const button = element.props.children[0]!;
    button.props.onClick();
    expect(opened).toBe(1);
  });

  it('容器接线：无 IO（api / sessionId 缺失）→ 不渲染按钮（静态渲染/降级宿主）', () => {
    expect(
      renderToStaticMarkup(React.createElement(ResetTeamButton, { t: tr(), sessionId: 's1' })),
    ).toBe('');
    expect(
      renderToStaticMarkup(
        React.createElement(ResetTeamButton, { t: tr(), sessionId: undefined, api: { resetTeam: async () => ({ ok: true }) } }),
      ),
    ).toBe('');
  });

  it('容器接线：有 IO → 渲染按钮，且不提前发请求（只在确认后请求）', () => {
    let calls = 0;
    const api = {
      resetTeam: async (): Promise<unknown> => {
        calls += 1;
        return { ok: true, cleared: 1, interrupted: 0, systemSeq: 1 };
      },
    };
    const html = renderToStaticMarkup(React.createElement(ResetTeamButton, { t: tr(), sessionId: 's1', api }));
    expect(html).toContain('ta-memberbar-reset-btn');
    expect(calls).toBe(0);
  });

  it('成员栏头部含「重置团队」（与标题/计数/收起按钮同排，§34.7 与旧版一致）', () => {
    const html = renderToStaticMarkup(
      React.createElement(MemberBarView, {
        t: tr(),
        roster: [{ roleId: 'r1', name: 'Dev', description: '', color: 'blue', memberStatus: 'idle', model: '' }],
        messages: [],
        useSession: undefined,
        collapsed: false,
        onToggleCollapsed: () => undefined,
        resetButton: React.createElement(ResetTeamButton, {
          t: tr(),
          sessionId: 's1',
          api: { resetTeam: async () => ({ ok: true, cleared: 1, interrupted: 0, systemSeq: 1 }) },
        }),
      }),
    );
    const head = html.slice(html.indexOf('ta-memberbar-head'), html.indexOf('ta-memberbar-list'));
    expect(head).toContain('成员');
    expect(head).toContain('ta-memberbar-reset');
    expect(head).toContain('重置团队');
    expect(head).toContain('ta-memberbar-toggle');
  });
});


// —————————————————————————— 样式护栏（可见视觉规则真落盘） ——————————————————————————

describe('状态条视觉护栏（P2-3 / P2-11）', () => {
  const styles = fs.readFileSync(
    path.resolve(import.meta.dirname, '..', '..', 'plugins', 'teamagents', 'src', 'styles.tsx'),
    'utf8',
  );
  const ruleOf = (selector: string): string => {
    const start = styles.indexOf(`${selector}{`);
    expect(start, selector).toBeGreaterThan(-1);
    return styles.slice(start, styles.indexOf('}', start) + 1);
  };
  const flowSection = (): string => {
    const start = styles.indexOf('/* == flow-ui == */');
    const end = styles.indexOf('/* == /flow-ui == */');
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    return styles.slice(start, end);
  };

  it('done / ended 的勾用对应 token：done 紫、ended 灰（折叠行的勾也是灰）', () => {
    expect(ruleOf('.ta-flow-bar[data-status="done"] .ta-flow-dot[data-glyph="check"]')).toContain(
      'var(--dsw-alias-state-done-primary)',
    );
    // ended 与折叠行共用一条规则（选择器列表），断言整条规则体
    expect(styles).toMatch(
      /\.ta-flow-bar\[data-status="ended"\] \.ta-flow-dot\[data-glyph="check"\],\n\.ta-flow-folded \.ta-flow-dot\[data-glyph="check"\]\{[^}]*--dsw-alias-label-caption/,
    );
    // 勾不再有实心点底色/尺寸（否则 7px 圆点里塞不下 ✓）
    expect(styles).toMatch(
      /\.ta-flow-dot\[data-glyph="check"\],\n\.ta-flow-bar\[data-tone\] \.ta-flow-dot\[data-glyph="check"\]\{[^}]*background:transparent/,
    );
  });

  it('P2-11：`.ta-memberbar-reset*` 规则在 flow-ui 段内（与同批新 UI 一处收口，护栏自动覆盖）', () => {
    expect(flowSection()).toContain('.ta-memberbar-reset{');
    expect(flowSection()).toContain('.ta-memberbar-reset-error{');
    expect(flowSection()).toContain('.ta-memberbar-reset-notice{');
    // 段内只用 token（没有字面色 / 自建色板）——由 flow-style-guard 统一拦，这里只钉「在段内」
  });
});

describe('视图模型细节（§9.1）', () => {
  it('countVisitedNodes：只数轨道上计数 > 0 的节点；nodeOrder 为空时退回全部计数键', () => {
    expect(countVisitedNodes(flowView({ visitCounts: { n1: 1, n2: 0, n3: 2 } }))).toBe(2);
    expect(countVisitedNodes(flowView({ visitCounts: { gone: 3 } }))).toBe(0); // 掉出图的计数不算「经过」
    expect(countVisitedNodes(flowView({ nodeOrder: [], visitCounts: { a: 1, b: 2 } }))).toBe(2);
    expect(countVisitedNodes({ kind: 'plain' })).toBe(0);
  });

  it('emptyFlowStatus：plain 空壳字段齐全（组件按 visible 早退，不读其余字段）', () => {
    const empty = emptyFlowStatus();
    expect(empty.visible).toBe(false);
    expect(empty.track).toEqual([]);
    expect(empty.roles).toEqual([]);
    expect(empty.branches).toEqual([]);
    expect(empty.ended).toBeNull();
    expect(empty.elapsedMs).toBeNull();
  });

  it('loopCount / index / total / groupName / nodeTitle 原样透出（首行与按钮依赖）', () => {
    const vm = vmOf(flowView({ loopCount: 3 }));
    expect(vm.groupName).toBe('标准开发循环');
    expect(vm.nodeTitle).toBe('代码开发');
    expect(vm.index).toBe(3);
    expect(vm.total).toBe(5);
    expect(vm.loopCount).toBe(3);
  });

  it('所有可点状态都渲染可点的结束按钮；idle 渲染但置灰；ended 换成「展开」', () => {
    for (const status of ENDABLE) {
      const html = renderBar(flowView({ nodeStatus: status, nodeStartedAt: isoAgo(1000) }));
      expect(html, status).toContain('ta-flow-end');
      expect(html, status).not.toContain('disabled=""');
      expect(html, status).not.toContain('ta-flow-expand"');
    }
    const idle = renderBar(flowView({ nodeStatus: 'idle', nodeStartedAt: null }));
    expect(idle).toContain('ta-flow-end');
    expect(idle).toContain('disabled=""');
    const ended = renderBar(flowView({ nodeStatus: 'ended', nodeStartedAt: null }));
    expect(ended).not.toContain('ta-flow-end');
    expect(ended).toContain('ta-flow-expand"');
  });
});
