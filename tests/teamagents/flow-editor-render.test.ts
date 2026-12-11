// 流程编辑器渲染守门（v1.14 / M28-5，flow-dev-plan §8 / §13）。
//
// 手法同既有渲染测试：`renderToStaticMarkup` + 真字典 t（不引入 jsdom，JSX 一律 React.createElement）。
// 关键在**展示层与交互层分离**：`FlowCanvasView` / `FlowInspectorView` / `FlowToolbarView` /
// `FlowBannerView` 的「某一状态长什么样」全部由 props 决定，所以连线态、校验标红、多选态、
// 面板红字都能在无 DOM 环境里逐条钉死；`FlowEditor` 容器只在 SSR 里验证装载/保存的静态契约。
import fs from 'node:fs';
import path from 'node:path';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import type { FlowEdge, FlowGraph, FlowNode, Role } from '../../plugins/teamagents/src/db.js';
import { TEXTS, interpolate, type Translate } from '../../plugins/teamagents/src/ui/i18n.js';
import {
  FlowBannerView,
  FlowEditor,
  FlowEditorSkeleton,
  FlowToolbarView,
  applyInspectorDrafts,
  buildFlowDraft,
  createStartGraph,
  flowSaveBlockers,
  flowSubmitKind,
  initialEditorGraph,
  type FlowEditorProps,
  type FlowToolbarViewProps,
} from '../../plugins/teamagents/src/ui/flow-editor.js';
import { FlowCanvasView, FlowContextMenuView, FlowLibraryView, type FlowCanvasViewProps } from '../../plugins/teamagents/src/ui/flow-canvas.js';
import { FlowInspectorView, type FlowInspectorViewProps } from '../../plugins/teamagents/src/ui/flow-inspector.js';
import {
  FLOW_EDGE_LIMIT,
  branchKeyIssue,
  branchKeyIssueText,
  createHistory,
  moveNodes,
  pruneExistingIds,
  recordHistory,
  rejectionText,
  undoHistory,
} from '../../plugins/teamagents/src/ui/flow-logic.js';
import * as flowLogicModule from '../../plugins/teamagents/src/ui/flow-logic.js';
import { flowPersistTarget, flowRememberTeamId, flushDraftsFor } from '../../plugins/teamagents/src/ui/flow-editor.js';
import { pointerPanMode } from '../../plugins/teamagents/src/ui/flow-canvas.js';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const SRC = path.join(ROOT, 'plugins', 'teamagents', 'src', 'ui');

function tr(locale: 'zh' | 'en' = 'zh'): Translate {
  return (key, params) => interpolate(TEXTS[locale][key] ?? key, params);
}

function render(element: React.ReactElement): string {
  return renderToStaticMarkup(element);
}

/** 取某个 `<button>` 的整段开标签（断言 disabled 用；文案在 SSR 里是纯文本） */
function buttonTag(html: string, label: string): string {
  const index = html.indexOf(`>${label}</button>`);
  expect(index, `缺少按钮「${label}」`).toBeGreaterThan(-1);
  const start = html.lastIndexOf('<button', index);
  expect(start).toBeGreaterThan(-1);
  return html.slice(start, index + 1);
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
  role({ id: 'role-a', name: 'Reviewer', sort: 0 }),
  role({ id: 'role-b', name: 'Dev', sort: 1 }),
  role({ id: 'role-c', name: 'QA', sort: 2, enabled: false }),
];

function node(id: string, type: FlowNode['type'], extra: Partial<FlowNode> = {}): FlowNode {
  return {
    id,
    type,
    title: extra.title ?? id,
    prompt: extra.prompt ?? (type === 'agent' || type === 'decision' ? '做这一步' : ''),
    roles: extra.roles ?? (type === 'agent' ? [{ roleId: 'role-a', keepSession: false }] : []),
    position: extra.position ?? { x: 0, y: 0 },
  };
}

function edge(id: string, from: string, to: string, extra: Partial<FlowEdge> = {}): FlowEdge {
  return { id, from, to, branchKey: extra.branchKey ?? 'default', isDefault: extra.isDefault ?? true, ...extra };
}

/** start → agent(任务规划) → end */
function chain(): FlowGraph {
  return {
    nodes: [node('n1', 'start', { title: '开始' }), node('n2', 'agent', { title: '任务规划' }), node('n3', 'end', { title: '结束' })],
    edges: [edge('e1', 'n1', 'n2'), edge('e2', 'n2', 'n3')],
  };
}

/** 一个 3 出口的 agent（默认 + pass + fail），用于分支说明 / 默认出口 / 分支键冲突 */
function branching(): FlowGraph {
  return {
    nodes: [
      node('n1', 'start', { title: '开始' }),
      node('n2', 'agent', { title: '代码开发', roles: [{ roleId: 'role-a', keepSession: true }] }),
      node('n3', 'end', { title: '结束A' }),
      node('n4', 'end', { title: '结束B' }),
      node('n5', 'end', { title: '结束C' }),
    ],
    edges: [
      edge('e1', 'n1', 'n2'),
      edge('e2', 'n2', 'n3'),
      edge('e3', 'n2', 'n4', { branchKey: 'pass', isDefault: false }),
      edge('e4', 'n2', 'n5', { branchKey: 'fail', isDefault: false, description: '测试失败时走这条' }),
    ],
  };
}

/** 边数打满（80）：节点面板的「添加出口」全部置灰（too-large） */
function edgeFull(): FlowGraph {
  const graph: FlowGraph = {
    nodes: [node('n1', 'start', { title: '开始' }), node('n2', 'decision', { title: '代码开发' }), node('n3', 'end', { title: '结束' })],
    edges: [edge('e0', 'n1', 'n2')],
  };
  for (let index = 1; index < FLOW_EDGE_LIMIT; index += 1) {
    graph.edges.push(edge(`x${index}`, 'n2', 'n3', { branchKey: `b${index}`, isDefault: false }));
  }
  return graph;
}

// ———————————————— ① 装载与保存契约（M28-4 审查三项 + storedKind） ————————————————

describe('编辑器装载（M28-4 审查项）', () => {
  function editorProps(overrides: Partial<FlowEditorProps> = {}): FlowEditorProps {
    return {
      t: tr(),
      roles: ROLES,
      mode: 'create',
      api: {
        createFlowTeam: async () => ({ ok: true, teamId: 'team-new' }),
        updateFlowTeam: async () => ({ ok: true, teamId: 'team-flow' }),
      },
      onClose: () => undefined,
      onSaved: () => undefined,
      ...overrides,
    };
  }

  it('create 零请求：直接进空图编辑器，自动放一个 start 节点在中心', () => {
    let created = 0;
    let updated = 0;
    const html = render(
      React.createElement(FlowEditor, editorProps({
        api: {
          createFlowTeam: async () => {
            created += 1;
            return { ok: true, teamId: 'team-new' };
          },
          updateFlowTeam: async () => {
            updated += 1;
            return { ok: true, teamId: 'team-flow' };
          },
        },
      })),
    );
    expect(created).toBe(0);
    expect(updated).toBe(0);
    expect(html).toContain('data-kind="start"');
    expect(html).toContain('data-node-id="n_1"');
    expect(html).toContain('class="ta-flow-canvas"');
    // 顶部连线方式说明（§8.8：拖锚点 / 面板添加两条等价路径都写在页面上）
    expect(html).toContain('连线方式');
    // 空图提示只在没有节点时出现；create 自动放 start，所以这里是画布而不是空态
    expect(html).not.toContain('画布还是空的');
    expect(html).toContain('value=""');
    expect(html).toContain('placeholder="未命名流程任务组"');
  });

  it('create 零请求（源码护栏）：create 分支在发 GET 之前就 return', () => {
    const page = fs.readFileSync(path.join(SRC, 'config-page.tsx'), 'utf8');
    const createAt = page.indexOf("if (target.mode === 'create') {");
    const getAt = page.indexOf('await taJson<{ team: TeamDetailRow }>');
    expect(createAt).toBeGreaterThan(-1);
    expect(getAt).toBeGreaterThan(-1);
    expect(createAt).toBeLessThan(getAt);
    expect(page).toContain('setEditorPhase(\'ready\')');
  });

  it('loading → ready：骨架先占位（aria-busy），就绪后同一页位置换成编辑器', () => {
    const skeleton = render(React.createElement(FlowEditorSkeleton, { t: tr() }));
    expect(skeleton).toContain('aria-busy="true"');
    expect(skeleton).toContain('aria-label="读取流程图…"');
    expect(skeleton).toContain('class="ta-flow-skeleton-body"');
    expect(skeleton).not.toContain('ta-flow-toolbar');

    const ready = render(React.createElement(FlowEditor, editorProps()));
    expect(ready).toContain('class="ta-flow-toolbar"');
    expect(ready).not.toContain('aria-busy="true"');

    const page = fs.readFileSync(path.join(SRC, 'config-page.tsx'), 'utf8');
    expect(page).toContain("<FlowEditorSkeleton t={t} />");
    expect(page).toContain("<FlowEditor");
    // 骨架与编辑器在同一个三元里：loading → 骨架，其余 → 编辑器（skeleton 先出现）
    expect(page.indexOf('<FlowEditorSkeleton t={t} />')).toBeLessThan(page.lastIndexOf('<FlowEditor'));
  });

  it('装载失败 / 坏图：保存禁用，画布仍可用（config-page 出 ErrorBanner + 坏图 banner）', () => {
    // edit 态但详情没装载出来（team 缺失）→ 不能保存
    const failed = render(React.createElement(FlowEditor, editorProps({ mode: 'edit' })));
    expect(buttonTag(failed, '保存')).toContain('disabled=""');
    expect(failed).toContain('class="ta-flow-canvas"');

    // 坏图（graphError 非空）：保存禁用 + toolbar 有坏图 tooltip
    const broken = render(
      React.createElement(FlowEditor, editorProps({
        mode: 'edit',
        team: {
          id: 'team-flow',
          name: '临时修复流程',
          description: '',
          prompt: '',
          kind: 'plain',
          graph: null,
          roles: [],
        },
        storedKind: 'flow',
        graphError: 'teams.graph 不是合法 JSON',
      })),
    );
    expect(buttonTag(broken, '保存')).toContain('disabled=""');
    expect(buttonTag(broken, '保存')).toContain('title="流程图损坏"');

    const page = fs.readFileSync(path.join(SRC, 'config-page.tsx'), 'utf8');
    // 详情装载失败 → 顶部三段式 ErrorBanner；坏图 → 红色 banner + 提示
    expect(page).toContain('{editorError !== null && <ErrorBanner view={classifyTaError(editorError)} t={t} />}');
    expect(page).toContain("t('groups.flow.broken')");
    expect(page).toContain("t('flow.editor.graphBrokenHint')");
    // M28-4 交付的两个扩展必须传进编辑器（storedKind 决定保存 kind、graphError 决定禁用）
    expect(page).toContain('storedKind={editorTeam?.storedKind ?? editorTeam?.kind}');
    expect(page).toContain('graphError={editorGraphError}');
  });

  it('storedKind 决定保存 kind：坏图组（team.kind 已降级 plain）仍发 kind:"flow"', () => {
    expect(flowSubmitKind('flow', 'plain')).toBe('flow');
    expect(flowSubmitKind('flow', undefined)).toBe('flow');
    expect(flowSubmitKind('plain', 'flow')).toBe('plain');
    expect(flowSubmitKind(undefined, 'plain')).toBe('plain');
    expect(flowSubmitKind(undefined, undefined)).toBe('flow');

    const draft = buildFlowDraft({
      name: '  标准开发循环  ',
      description: '流程组',
      prompt: '',
      graph: chain(),
      storedKind: 'flow',
      teamKind: 'plain',
    });
    expect(draft).toMatchObject({ kind: 'flow', name: '标准开发循环' });

    const editor = fs.readFileSync(path.join(SRC, 'flow-editor.tsx'), 'utf8');
    expect(editor).toContain('storedKind: props.storedKind');
    expect(editor).toContain('teamKind: team?.kind');
  });
});

// ———————————————— ② 画布状态（纯展示组件） ————————————————

describe('画布：空图 / 连线态 / 校验标红 / 多选 / a11y', () => {
  function canvasProps(overrides: Partial<FlowCanvasViewProps> = {}): FlowCanvasViewProps {
    return {
      t: tr(),
      graph: chain(),
      selection: null,
      multi: [],
      connect: null,
      marquee: null,
      view: { x: 0, y: 0, zoom: 1 },
      ...overrides,
    };
  }

  it('空图：画布居中给「画布还是空的」提示（引导从节点库添加）', () => {
    const html = render(React.createElement(FlowCanvasView, canvasProps({ graph: { nodes: [], edges: [] } })));
    expect(html).toContain('画布还是空的');
    expect(html).toContain('role="application"');
    expect(html).toContain('aria-label="流程画布，0 个节点，0 条连线"');
  });

  it('连线态（可连）：源节点 data-src、目标 data-drop="ok"、徽标「可连接 · 松开完成」', () => {
    const html = render(
      React.createElement(FlowCanvasView, canvasProps({
        connect: { from: 'n1', fromEdge: null, cursor: { x: 10, y: 10 }, target: 'n2', drop: 'ok', reason: null },
      })),
    );
    expect(html).toContain('data-src="true"');
    expect(html).toContain('data-drop="ok"');
    expect(html).toContain('可连接 · 松开完成');
    // 跟随指针的虚线预览（SVG 里只画在连线态）
    expect(html).toContain('class="ta-flow-preview"');
    expect(html).toContain('stroke-dasharray="6 5"');
  });

  it('连线态（不可连）：目标红环 + 原因徽标「不可连接：…」', () => {
    const html = render(
      React.createElement(FlowCanvasView, canvasProps({
        connect: {
          from: 'n2',
          fromEdge: null,
          cursor: { x: 10, y: 10 },
          target: 'n1',
          drop: 'bad',
          reason: '开始节点不能有入口',
        },
      })),
    );
    expect(html).toContain('data-drop="bad"');
    expect(html).toContain('不可连接：开始节点不能有入口');
  });

  it('重连态：工具条「正在重新连接 · Esc 取消」，预览从原边的源节点出发', () => {
    const html = render(
      React.createElement(FlowCanvasView, canvasProps({
        connect: { from: 'n2', fromEdge: 'e2', cursor: { x: 10, y: 10 }, target: null, drop: null, reason: null },
      })),
    );
    expect(html).toContain('class="ta-flow-preview"');
  });

  it('工具条连线态：正在连线 · Esc 取消', () => {
    const html = render(
      React.createElement(
        FlowToolbarView,
        toolbarProps({
          connect: { from: 'n2', fromEdge: null, cursor: { x: 0, y: 0 }, target: null, drop: null, reason: null },
        }),
      ),
    );
    expect(html).toContain('正在连线 · Esc 取消');
    expect(html).toContain('data-tone="connecting"');
  });

  it('校验标红：问题节点 data-invalid + ! 角标，问题边红色描边 + 原因徽标（不只靠颜色）', () => {
    const html = render(
      React.createElement(FlowCanvasView, canvasProps({
        invalidNodes: ['n2'],
        invalidEdges: ['e2'],
        edgeIssues: { e2: ['branch-duplicate'] },
      })),
    );
    expect(html).toContain('data-invalid="true"');
    expect(html).toContain('ta-flow-node-flag');
    expect(html).toContain('>!</span>');
    expect(html).toContain('ta-flow-edge-flag');
    expect(html).toContain('重复');
  });

  it('默认出口：虚线 + 「默认」徽标（颜色之外的第二载体）', () => {
    const html = render(React.createElement(FlowCanvasView, canvasProps()));
    expect(html).toContain('stroke-dasharray="7 5"');
    expect(html).toContain('>默认</span>');
  });

  it('多选态：节点 data-multi，inspector 显示「已选 N 个节点」+ 批量删除', () => {
    const canvas = render(React.createElement(FlowCanvasView, canvasProps({ multi: ['n2', 'n3'] })));
    expect(canvas.match(/data-multi="true"/g)?.length).toBe(2);
    const inspector = render(React.createElement(FlowInspectorView, inspectorProps({ multi: ['n2', 'n3'] })));
    expect(inspector).toContain('已选 2 个节点');
    expect(inspector).toContain('删除所选节点');
  });

  it('a11y：画布 role=application + N 节点 M 连线；节点 role=button/tabIndex/「标题，类型，角色数」', () => {
    const html = render(React.createElement(FlowCanvasView, canvasProps()));
    expect(html).toContain('aria-label="流程画布，3 个节点，2 条连线"');
    expect(html).toContain('role="button"');
    expect(html).toContain('tabindex="0"');
    expect(html).toContain('aria-label="任务规划，Agent 节点，1 个角色"');
  });

  it('框选：世界坐标矩形渲染为 .ta-flow-marquee', () => {
    const html = render(
      React.createElement(FlowCanvasView, canvasProps({ marquee: { x1: 10, y1: 20, x2: 120, y2: 90 } })),
    );
    expect(html).toContain('class="ta-flow-marquee"');
    expect(html).toContain('width:110px');
  });

  // M28 用户反馈「节点文字模糊」：默认标题与类型名同字并排（开始 开始）会被读成一团糊字。
  it('节点类型标签只在标题≠类型名时显示（默认标题不重复渲染「开始 开始」）', () => {
    const plain = {
      nodes: [node('n1', 'start', { title: '开始' }), node('n2', 'end', { title: '结束' })],
      edges: [edge('e1', 'n1', 'n2')],
    };
    const def = render(React.createElement(FlowCanvasView, canvasProps({ graph: plain })));
    expect(def).not.toContain('class="ta-flow-node-type"');
    // 开始节点的可见文字只有一处「开始」（不再有第二段同字标签）
    expect(def.match(/>开始</g)?.length).toBe(1);

    const renamed = render(
      React.createElement(
        FlowCanvasView,
        canvasProps({
          graph: {
            nodes: [node('n1', 'start', { title: '入口' }), node('n2', 'end', { title: '结束' })],
            edges: [edge('e1', 'n1', 'n2')],
          },
        }),
      ),
    );
    // 改名后的开始节点保留类型标签（信息还在）；结束节点标题仍等于类型名 → 不重复
    expect(renamed.match(/class="ta-flow-node-type"/g)?.length).toBe(1);
    expect(renamed).toContain('>入口</span>');
    expect(renamed).toContain('>开始</span>');
  });

  // 同一反馈的另一半：世界层平移取整，避免子像素平移把文字糊成半像素。
  it('世界层 transform 的平移取整（scale 保持精确）', () => {
    const html = render(
      React.createElement(
        FlowCanvasView,
        canvasProps({ view: { x: 12.6, y: -3.4, zoom: 0.8734 } }),
      ),
    );
    expect(html).toContain('translate(13px, -3px) scale(0.8734)');
  });

  // M28 用户反馈：多个出口要能在右边缘竖排，方便挑着连。
  it('出口端口竖排：每条出边一枚（按 edges 顺序、带分支键），判断节点末尾多一个「添加出口」，end 节点没有端口', () => {
    // 多出口只属判断节点（v1.14.7）：把 branching() 的分叉源换成 decision
    const portGraph = branching();
    portGraph.nodes[1] = node('n2', 'decision', { title: '代码开发' });
    const html = render(React.createElement(FlowCanvasView, canvasProps({ graph: portGraph })));
    // n1(start) 1 条出边（开始节点恰 1 条 → 没有「添加出口」端口）、n2(decision) 3 条 + 1 个「添加出口」、n3..n5(end) 0 条
    expect(html.match(/data-port="outlet"/g)?.length).toBe(4);
    expect(html.match(/data-port="add"/g)?.length).toBe(1);
    // 分支键按 graph.edges 顺序落位（同源内从上到下就是 edges 顺序）
    const order = [...html.matchAll(/data-branch="([^"]+)"/g)].map((match) => match[1]);
    expect(order).toEqual(['default', 'default', 'pass', 'fail']);
    // 同一节点内端口自下而上递增排列（跨节点各自重新居中，所以只比单个节点的切片）
    const block = (nodeId: string): string => {
      const start = html.indexOf(`data-node-id="${nodeId}"`);
      const next = html.indexOf('data-node-id="', start + 1);
      return html.slice(start, next < 0 ? undefined : next);
    };
    const topsOf = (nodeId: string): number[] =>
      [...block(nodeId).matchAll(/class="ta-flow-anchor"[^>]*style="top:([\d.]+)px"/g)].map((match) => Number(match[1]));
    const n2Tops = topsOf('n2');
    expect(n2Tops.length).toBe(4);
    for (let index = 1; index < n2Tops.length; index += 1) expect(n2Tops[index]!).toBeGreaterThan(n2Tops[index - 1]!);
    // 整排以节点竖直中线对称（4 个端口 → 中线两侧各两个）
    expect(n2Tops[0]! + n2Tops[3]!).toBeCloseTo(n2Tops[1]! + n2Tops[2]!, 6);
    // 结束节点没有端口
    expect((block('n3').match(/ta-flow-anchor/g) ?? []).length).toBe(0);
    // 出口端口带分支文案（悬停显示），「添加出口」端口没有
    expect(html.match(/class="ta-flow-port-label"/g)?.length).toBe(4);
  });

  // v1.14.5 用户口径：开始节点恰 1 条出口，只有分支节点（Agent / 判断）能动态加出口
  it('开始节点只有 1 条出口：有出口时不再给「添加出口」端口，还没出口时给一枚', () => {
    const withOutlet = render(
      React.createElement(FlowCanvasView, canvasProps({
        graph: { nodes: [node('n1', 'start', { title: '开始' }), node('n2', 'end', { title: '结束' })], edges: [edge('e1', 'n1', 'n2')] },
      })),
    );
    const startPorts = withOutlet.match(/data-port="outlet"/g)?.length ?? 0;
    expect(startPorts).toBe(1);
    expect(withOutlet).not.toContain('data-port="add"');

    const noOutlet = render(
      React.createElement(FlowCanvasView, canvasProps({
        graph: { nodes: [node('n1', 'start', { title: '开始' })], edges: [] },
      })),
    );
    expect(noOutlet.match(/data-port="add"/g)?.length).toBe(1);
    expect(noOutlet.match(/data-port="outlet"/g)).toBeNull();
  });

  it('从已有出口端口拖出 = 重连那条分支；端口把 edgeId 交给容器（源码护栏）', () => {    const canvas = fs.readFileSync(path.join(SRC, 'flow-canvas.tsx'), 'utf8');
    expect(canvas).toContain('onAnchorPointerDown?.(node.id, { edgeId: port.edge?.id ?? null }, event)');
    expect(canvas).toContain("data-port={port.edge === null ? 'add' : 'outlet'}");
    const editor = fs.readFileSync(path.join(SRC, 'flow-editor.tsx'), 'utf8');
    // startConnect 收到 edgeId 时走 startReconnect（只改 to，不新增边）
    expect(editor).toContain('if (port !== undefined && port.edgeId !== null) {');
    expect(editor).toContain('startReconnect(port.edgeId);');
  });
});

// ———————————————— ③ 节点面板 ————————————————

function inspectorProps(overrides: Partial<FlowInspectorViewProps> = {}): FlowInspectorViewProps {
  return {
    t: tr(),
    graph: chain(),
    roles: ROLES,
    name: '标准开发循环',
    description: '任务规划 → 代码开发',
    prompt: '',
    selection: null,
    multi: [],
    ...overrides,
  };
}

describe('节点属性面板（§8.10）', () => {
  it('提示词必填：空值红字 + 保存被拦（flowSaveBlockers 给 prompt-empty）', () => {
    const graph = chain();
    graph.nodes[1]!.prompt = '';
    const html = render(
      React.createElement(FlowInspectorView, inspectorProps({ graph, selection: { kind: 'node', id: 'n2' } })),
    );
    expect(html).toContain('节点 · 任务规划');
    expect(html).toContain('提示词');
    expect(html).toContain('提示词必填：不写保存会被拦');
    expect(html).toContain('data-invalid="true"');

    const check = flowSaveBlockers({ name: '有名字', graph, roleIds: ['role-a'] });
    expect(check.blocked).toBe(true);
    expect(check.issues.map((issue) => issue.code)).toContain('prompt-empty');
    // 补齐提示词后同一张图通过（证明拦截点就是提示词）
    const fixed = chain();
    expect(flowSaveBlockers({ name: '有名字', graph: fixed, roleIds: ['role-a'] }).blocked).toBe(false);
  });

  it('角色行：角色名 + 保留会话开关 + 移除；添加下拉只列启用且未添加的角色', () => {
    const graph = branching();
    const html = render(
      React.createElement(FlowInspectorView, inspectorProps({ graph, selection: { kind: 'node', id: 'n2' } })),
    );
    expect(html).toContain('Reviewer');
    expect(html).toContain('保留会话');
    expect(html).toContain('checked=""');
    expect(html).toContain('移除');
    expect(html).toContain('＋ 添加角色');
    // 下拉本体：只列 Dev（启用且未添加）；QA 停用、Reviewer 已添加都不出现
    const menuAt = html.indexOf('data-kind="add-role"');
    expect(menuAt).toBeGreaterThan(-1);
    const menu = html.slice(menuAt, html.indexOf('</details>', menuAt));
    expect(menu).toContain('Dev');
    expect(menu).not.toContain('QA');
    expect(menu).not.toContain('Reviewer');
  });

  it('agent 无角色：提示「至少添加 1 个」+ 添加下拉入口', () => {
    const graph = chain();
    graph.nodes[1]!.roles = [];
    const html = render(
      React.createElement(FlowInspectorView, inspectorProps({ graph, selection: { kind: 'node', id: 'n2' } })),
    );
    expect(html).toContain('该节点还没有角色；至少添加 1 个');
  });

  it('出口列表 +「＋ 添加出口」下拉（判断节点）：列目标，不可连置灰并给 title 原因（与拖拽同一 canConnect）', () => {
    // 多出口只属判断节点（v1.14.7）
    const graph = branching();
    graph.nodes[1] = node('n2', 'decision', { title: '代码开发' });
    const html = render(
      React.createElement(FlowInspectorView, inspectorProps({ graph, selection: { kind: 'node', id: 'n2' } })),
    );
    expect(html).toContain('出口');
    expect(html).toContain('＋ 添加出口');
    expect(html).toContain('与画布拖拽等价');
    // 出口行：默认徽标 + 目标标题
    expect(html).toContain('默认');
    expect(html).toContain('结束A');
    // 下拉：排除自己与 start（「开始」不列为目标），end 允许
    const menuAt = html.indexOf('data-kind="add-outlet"');
    const menu = html.slice(menuAt, html.indexOf('</details>', menuAt));
    expect(menu).toContain('结束B');
    expect(menu).toContain('结束C');
    expect(menu).not.toContain('开始');

    // Agent 节点没有「添加出口」入口，只给只读提示
    const agentHtml = render(
      React.createElement(FlowInspectorView, inspectorProps({ graph: branching(), selection: { kind: 'node', id: 'n2' } })),
    );
    expect(agentHtml).not.toContain('data-kind="add-outlet"');
    expect(agentHtml).toContain('Agent 节点只走 1 条默认出口');

    // 打满边数后：同一目标置灰 + title 给原因
    const full = render(
      React.createElement(FlowInspectorView, inspectorProps({ graph: edgeFull(), selection: { kind: 'node', id: 'n2' } })),
    );
    const fullMenuAt = full.indexOf('data-kind="add-outlet"');
    const fullMenu = full.slice(fullMenuAt, full.indexOf('</details>', fullMenuAt));
    expect(fullMenu).toContain('disabled=""');
    expect(fullMenu).toContain('title="流程过大（节点 ≤40、边 ≤80）"');
  });

  it('start 只读出口（没有添加出口）/ end 只读入口', () => {
    const start = render(
      React.createElement(FlowInspectorView, inspectorProps({ selection: { kind: 'node', id: 'n1' } })),
    );
    expect(start).toContain('开始节点只读：恰好 1 条出口');
    expect(start).not.toContain('data-kind="add-outlet"');
    expect(start).toContain('任务规划');

    const end = render(
      React.createElement(FlowInspectorView, inspectorProps({ selection: { kind: 'node', id: 'n3' } })),
    );
    expect(end).toContain('结束节点只读：只能有入口');
    expect(end).toContain('入口');
    expect(end).toContain('任务规划');
  });

  it('decision：提示块「判断节点不派发角色，由 Lead 选择分支」+ 提示词仍必填', () => {
    const graph: FlowGraph = {
      nodes: [node('n1', 'start', { title: '开始' }), node('n2', 'decision', { title: '方案确认', prompt: '判断方案是否 PASS' }), node('n3', 'end', { title: '结束' })],
      edges: [edge('e1', 'n1', 'n2'), edge('e2', 'n2', 'n3')],
    };
    const html = render(
      React.createElement(FlowInspectorView, inspectorProps({ graph, selection: { kind: 'node', id: 'n2' } })),
    );
    expect(html).toContain('判断节点不派发角色，进入后由 Lead 选择走哪条分支');
    expect(html).toContain('判断方案是否 PASS');
  });

  it('改类型入口在面板里（已有连线/角色时编辑器会先确认）', () => {
    const html = render(
      React.createElement(FlowInspectorView, inspectorProps({ selection: { kind: 'node', id: 'n2' } })),
    );
    expect(html).toContain('改类型');
    expect(html).toContain('data-kind="node-type"');
  });
});

// ———————————————— ④ 边属性面板 ————————————————

describe('边属性面板（§8.11）', () => {
  it('分支说明：多出口节点的非默认边空值红字「写一句分支说明，Lead 才能判断」', () => {
    const graph = branching();
    const required = render(
      React.createElement(FlowInspectorView, inspectorProps({ graph, selection: { kind: 'edge', id: 'e3' } })),
    );
    expect(required).toContain('边 · 代码开发 → 结束B');
    expect(required).toContain('分支说明');
    expect(required).toContain('写一句分支说明，Lead 才能判断');
    expect(required).toContain('data-invalid="true"');

    // 已写的边不报；单出口节点也不要求
    const filled = render(
      React.createElement(FlowInspectorView, inspectorProps({ graph, selection: { kind: 'edge', id: 'e4' } })),
    );
    expect(filled).not.toContain('写一句分支说明，Lead 才能判断');
    const single = render(
      React.createElement(FlowInspectorView, inspectorProps({ graph: chain(), selection: { kind: 'edge', id: 'e2' } })),
    );
    expect(single).not.toContain('写一句分支说明，Lead 才能判断');
  });

  it('分支键即时反馈：同源重复红框 + 文案；格式非法给格式提示；默认边只读 default', () => {
    const graph = branching();
    const conflict = render(
      React.createElement(FlowInspectorView, inspectorProps({
        graph,
        selection: { kind: 'edge', id: 'e3' },
        drafts: { branchKey: 'fail' },
      })),
    );
    expect(conflict).toContain('分支键「fail」在本节点内已存在');
    expect(conflict).toContain('data-invalid="true"');

    const format = render(
      React.createElement(FlowInspectorView, inspectorProps({
        graph,
        selection: { kind: 'edge', id: 'e3' },
        drafts: { branchKey: '中文键' },
      })),
    );
    expect(format).toContain('分支键只能用字母、数字、下划线或短横线（1–24 字符）');

    const defaultEdge = render(
      React.createElement(FlowInspectorView, inspectorProps({ graph, selection: { kind: 'edge', id: 'e2' } })),
    );
    expect(defaultEdge).toContain('默认出口的分支键固定为 default，不能改');
    expect(defaultEdge).toContain('readOnly=""');

    // 纯函数给结构化判定（展示层再走 i18n），面板与写入同一口径
    expect(branchKeyIssue(graph, 'e3', 'fail')).toEqual({ code: 'duplicate', key: 'fail' });
    expect(branchKeyIssue(graph, 'e3', '中文键')).toEqual({ code: 'format' });
    expect(branchKeyIssue(graph, 'e3', '')).toEqual({ code: 'empty' });
    expect(branchKeyIssue(graph, 'e2', 'pass')).toEqual({ code: 'default-fixed' });
    expect(branchKeyIssue(graph, 'e3', 'rework-2')).toBeNull();
    expect(branchKeyIssueText({ code: 'duplicate', key: 'fail' }, tr())).toBe('分支键「fail」在本节点内已存在，改成 fail / rework 等唯一键');
    expect(branchKeyIssueText({ code: 'format' }, tr('en'))).toBe(
      'Branch keys may only use letters, digits, underscores or dashes (1–24 characters)',
    );
  });

  it('连接只读 / 重新连接 / 删除边 / 默认出口 radio 与「已有默认出口」说明', () => {
    const graph = branching();
    const html = render(
      React.createElement(FlowInspectorView, inspectorProps({ graph, selection: { kind: 'edge', id: 'e3' } })),
    );
    expect(html).toContain('连接');
    expect(html).toContain('代码开发 → 结束B');
    expect(html).toContain('重新连接');
    expect(html).toContain('删除边');
    expect(html).toContain('默认出口');
    expect(html).toContain('type="radio"');
    expect(html).toContain('本节点已有默认出口：default → 结束A（虚线）');
    expect(html).toContain('同源唯一');
    // 命中方式的说明在 SSR 里单引号会被转义，只锁关键片段
    expect(html).toContain('teamagents_flow_run(');
    expect(html).toContain('branch:&#x27;pass&#x27;');
  });

  it('默认边：radio 选中 + 不再提示「没有默认出口」', () => {
    const graph = branching();
    const html = render(
      React.createElement(FlowInspectorView, inspectorProps({ graph, selection: { kind: 'edge', id: 'e2' } })),
    );
    expect(html).toContain('checked=""');
    expect(html).not.toContain('本节点当前没有默认出口，保存前必须选一条。');
  });
});

// ———————————————— ⑤ 校验 banner 与工具条 ————————————————

describe('校验 banner（§8.13）与工具条（§8.3）', () => {
  const issues = [
    { code: 'start-count' as const, summary: '流程必须有且只有一个开始节点（当前 2 个）', hint: '删掉多余的开始节点', state: '当前 8 节点 · 10 边 · 开始节点异常 1 处' },
    { code: 'no-outlet' as const, summary: '节点「代码审查」缺少出口', hint: '给它加一条出边', state: '当前 8 节点 · 10 边 · 缺少出口 1 处' },
    { code: 'no-inlet' as const, summary: '节点「独立测试」没有入口', hint: '从上游节点连一条边进来', state: '当前 8 节点 · 10 边 · 缺少入口 1 处' },
    { code: 'branch-duplicate' as const, summary: '节点「方案确认」的分支键「pass」重复（2 条）', hint: '改成 fail / rework 等唯一键', state: '当前 8 节点 · 10 边 · 分支键重复 1 处' },
    { code: 'default-count' as const, summary: '节点「方案确认」缺少默认出口', hint: '把其中一条边的「默认出口」勾上', state: '当前 8 节点 · 10 边 · 默认出口异常 1 处' },
    { code: 'role-empty' as const, summary: '节点「代码开发」没有绑定角色', hint: '在右侧属性面板添加角色', state: '当前 8 节点 · 10 边 · 缺少角色 1 处' },
    { code: 'prompt-empty' as const, summary: '节点「代码开发」缺少提示词', hint: '在右侧属性面板写清这一步要做什么', state: '当前 8 节点 · 10 边 · 缺少提示词 1 处' },
  ];

  it('标题「流程还有 N 处不合法」+ ≤5 条三段式 +「还有 N 条」+ role=alert', () => {
    const html = render(React.createElement(FlowBannerView, { t: tr(), issues }));
    expect(html).toContain('role="alert"');
    expect(html).toContain('流程还有 7 处不合法');
    expect(html).toContain('流程必须有且只有一个开始节点（当前 2 个）');
    expect(html).toContain('删掉多余的开始节点');
    expect(html).toContain('当前 8 节点 · 10 边 · 开始节点异常 1 处');
    // 只展示前 5 条
    expect(html).toContain('节点「方案确认」缺少默认出口');
    expect(html).not.toContain('节点「代码开发」没有绑定角色');
    expect(html).toContain('还有 2 条');
    expect(html).toContain('画布上已把问题节点/边标红；点条目可定位');
  });

  it('没有 issue 时 banner 不渲染', () => {
    expect(render(React.createElement(FlowBannerView, { t: tr(), issues: [] }))).toBe('');
  });

  it('工具条：7 组控件 + 状态字 + 缩放百分比', () => {
    const html = render(React.createElement(FlowToolbarView, toolbarProps()));
    for (const label of ['← 返回', '保存', '撤销', '重做', '校验', '自动布局']) {
      expect(html, label).toContain(label);
    }
    expect(html).toContain('3 节点 · 2 分支');
    expect(html).toContain('就绪');
    expect(html).toContain('100%');
    // 栈底：撤销/重做禁用
    expect(buttonTag(html, '撤销')).toContain('disabled=""');
    expect(buttonTag(html, '重做')).toContain('disabled=""');
  });

  it('工具条状态字：校验未通过 · 保存已阻止（红）/ 保存中… / 已保存', () => {
    const blocked = render(React.createElement(FlowToolbarView, toolbarProps({ saveBlocked: true })));
    expect(blocked).toContain('校验未通过 · 保存已阻止');
    expect(blocked).toContain('data-tone="error"');

    const saving = render(React.createElement(FlowToolbarView, toolbarProps({ phase: 'saving' })));
    expect(saving).toContain('保存中…');
    expect(buttonTag(saving, '保存')).toContain('disabled=""');

    const saved = render(React.createElement(FlowToolbarView, toolbarProps({ justSaved: true })));
    expect(saved).toContain('已保存');
    expect(saved).toContain('data-tone="ok"');
  });

  it('工具条：坏图/装载失败的保存禁用；名称空给 aria-invalid', () => {
    const broken = render(React.createElement(FlowToolbarView, toolbarProps({ graphBroken: true })));
    expect(buttonTag(broken, '保存')).toContain('disabled=""');
    const noTeam = render(React.createElement(FlowToolbarView, toolbarProps({ canPersist: false })));
    expect(buttonTag(noTeam, '保存')).toContain('disabled=""');
    const noName = render(React.createElement(FlowToolbarView, toolbarProps({ nameMissing: true })));
    expect(noName).toContain('aria-invalid="true"');
    expect(noName).toContain('请填写分组名称');
    expect(noName).toContain('role="alert"');
  });
});

// ———————————————— ⑥ 纯逻辑补充 ————————————————

describe('纯逻辑补充：初始图 / 保存草稿 / 草稿落图 / 节点库', () => {
  it('初始图：create → 中心一个 start；edit → 深拷贝 team.graph；坏图（null）→ 空图', () => {
    const created = initialEditorGraph({ mode: 'create', startTitle: '开始' });
    expect(created.nodes).toHaveLength(1);
    expect(created.nodes[0]).toMatchObject({ type: 'start', title: '开始', prompt: '', roles: [] });
    expect(created.edges).toEqual([]);
    expect(created).toEqual(createStartGraph('开始'));
    expect(initialEditorGraph({ mode: 'create', startTitle: 'Start', team: undefined })).toEqual(createStartGraph('Start'));

    const original = chain();
    const editing = initialEditorGraph({ mode: 'edit', team: { graph: original }, startTitle: '开始' });
    expect(editing).toEqual(original);
    expect(editing).not.toBe(original);

    expect(initialEditorGraph({ mode: 'edit', team: { graph: null }, startTitle: '开始' })).toEqual({ nodes: [], edges: [] });
  });

  it('applyInspectorDrafts：节点标题/提示词、边显示文案/分支说明/分支键都落进图；非法分支键不落', () => {
    const nodeCommitted = applyInspectorDrafts(chain(), { kind: 'node', id: 'n2' }, {
      title: '  新标题  ',
      prompt: '新提示词',
    });
    expect(nodeCommitted.nodes[1]).toMatchObject({ title: '  新标题  ', prompt: '新提示词' });

    const graph = branching();
    const edgeCommitted = applyInspectorDrafts(graph, { kind: 'edge', id: 'e3' }, {
      label: '未通过',
      description: '测试失败时走这条',
      branchKey: 'rework',
    });
    const edge3 = edgeCommitted.edges.find((entry) => entry.id === 'e3')!;
    expect(edge3).toMatchObject({ label: '未通过', description: '测试失败时走这条', branchKey: 'rework' });

    const rejected = applyInspectorDrafts(graph, { kind: 'edge', id: 'e3' }, { branchKey: '中文键' });
    expect(rejected.edges.find((entry) => entry.id === 'e3')!.branchKey).toBe('pass');
  });

  it('flowSaveBlockers：名称空 / 坏图 / 校验 issue 都拦；干净图放行', () => {
    expect(flowSaveBlockers({ name: '  ', graph: chain(), roleIds: ['role-a'] }).nameMissing).toBe(true);
    const broken = flowSaveBlockers({ name: 'x', graph: chain(), roleIds: ['role-a'], graphError: 'JSON 坏了' });
    expect(broken.graphBroken).toBe(true);
    expect(broken.blocked).toBe(true);
    expect(broken.issues).toEqual([]);
    expect(flowSaveBlockers({ name: 'x', graph: chain(), roleIds: ['role-a'] }).blocked).toBe(false);
  });

  it('节点库：4 条目、start 已有则置灰 + tooltip「已有开始节点」', () => {
    const html = render(React.createElement(FlowLibraryView, { t: tr(), graph: chain(), onAdd: () => undefined }));
    for (const label of ['开始', 'Agent 节点', '判断节点', '结束']) expect(html, label).toContain(label);
    expect(html).toContain('已有开始节点');
    // 「开始」条目置灰（其余不置灰）
    const startTag = html.slice(html.indexOf('data-type="start"'), html.indexOf('>', html.indexOf('data-type="start"')));
    expect(startTag).toContain('disabled=""');
    expect(html).toContain('图规则');
  });

  it('en 字典：连线态与面板关键文案不是键名', () => {
    const en = render(React.createElement(FlowToolbarView, toolbarProps({ t: tr('en'), saveBlocked: true })));
    expect(en).toContain('Validation failed · save blocked');
    const canvasEn = render(
      React.createElement(FlowCanvasView, canvasPropsForEn()),
    );
    expect(canvasEn).toContain('Flow canvas, 3 nodes, 2 connections');
    expect(canvasEn).toContain('Default outlet');
  });
});

/** 英文画布 props（en 字典抽查；与 canvasProps 同形） */
function canvasPropsForEn(): FlowCanvasViewProps {
  return {
    t: tr('en'),
    graph: chain(),
    selection: null,
    multi: [],
    connect: null,
    marquee: null,
    view: { x: 0, y: 0, zoom: 1 },
  };
}

// ———————————————— ⑦ P1 / P2 修复回归（审查裁决） ————————————————

/** 模块级画布 props（describe 内的同名 helper 只服务既有用例） */
function flowCanvasProps(overrides: Partial<FlowCanvasViewProps> = {}): FlowCanvasViewProps {
  return {
    t: tr(),
    graph: chain(),
    selection: null,
    multi: [],
    connect: null,
    marquee: null,
    view: { x: 0, y: 0, zoom: 1 },
    ...overrides,
  };
}

describe('P1-1 create 保存后切 edit：不再重复 POST 出第二条同名流程组', () => {
  it('flowPersistTarget：create 记住 id 后一律 update；edit 用 teamId；装载失败 blocked', () => {
    expect(flowPersistTarget({ mode: 'create', teamId: null, savedTeamId: null })).toEqual({ action: 'create' });
    expect(flowPersistTarget({ mode: 'create', teamId: null, savedTeamId: 'team-new' })).toEqual({
      action: 'update',
      id: 'team-new',
    });
    expect(flowPersistTarget({ mode: 'edit', teamId: 'team-flow', savedTeamId: null })).toEqual({
      action: 'update',
      id: 'team-flow',
    });
    expect(flowPersistTarget({ mode: 'edit', teamId: null, savedTeamId: null })).toEqual({ action: 'blocked' });
    // 记忆：create 回执 id 优先，缺 id 时沿用旧值
    expect(flowRememberTeamId(null, 'team-new')).toBe('team-new');
    expect(flowRememberTeamId('team-flow', null)).toBe('team-flow');
    expect(flowRememberTeamId(null, null)).toBeNull();
  });

  it('mock api 记账：create 一次 + 再保存 → 第二次 PUT 同一 id，create 只调一次', async () => {
    const calls: string[] = [];
    const api = {
      createFlowTeam: async () => {
        calls.push('POST');
        return { ok: true as const, teamId: 'team-new' };
      },
      updateFlowTeam: async (id: string) => {
        calls.push(`PUT ${id}`);
        return { ok: true as const, teamId: id };
      },
    };
    // 模拟编辑器两次保存：第一次 create 成功后记住回执 id，第二次走 update
    let savedTeamId: string | null = null;
    const saveOnce = async (): Promise<void> => {
      const target = flowPersistTarget({ mode: 'create', teamId: null, savedTeamId });
      expect(target.action).not.toBe('blocked');
      const result =
        target.action === 'create' ? await api.createFlowTeam() : await api.updateFlowTeam(target.id);
      if (target.action === 'create' && result.ok) savedTeamId = flowRememberTeamId(savedTeamId, result.teamId);
    };
    await saveOnce();
    await saveOnce();
    await saveOnce();
    expect(calls).toEqual(['POST', 'PUT team-new', 'PUT team-new']);
  });

  it('源码护栏：编辑器按 flowPersistTarget 分派、create 成功记住回执 id；config-page 把 team.id 带回来', () => {
    const editor = fs.readFileSync(path.join(SRC, 'flow-editor.tsx'), 'utf8');
    expect(editor).toContain('flowPersistTarget({ mode, teamId, savedTeamId })');
    expect(editor).toContain("target.action === 'create'");
    expect(editor).toContain('setSavedTeamId(flowRememberTeamId(savedTeamId, result.teamId))');
    const page = fs.readFileSync(path.join(SRC, 'config-page.tsx'), 'utf8');
    expect(page).toContain('response?.team?.id');
    expect(page).toContain('teamId: typeof id');
  });
});

describe('P1-2 切换选中 / 保存前草稿落盘（不再静默丢输入）', () => {
  it('flushDraftsFor：节点提示词草稿落图（changed=true）；空草稿不产生变化', () => {
    const graph = chain();
    const nodeFlush = flushDraftsFor(graph, { kind: 'node', id: 'n2' }, { prompt: '新提示词', title: '新标题' });
    expect(nodeFlush.changed).toBe(true);
    expect(nodeFlush.graph.nodes[1]).toMatchObject({ prompt: '新提示词', title: '新标题' });
    // 原图不被改
    expect(graph.nodes[1]!.prompt).toBe('做这一步');

    const edgeFlush = flushDraftsFor(branching(), { kind: 'edge', id: 'e3' }, { description: '新分支说明' });
    expect(edgeFlush.changed).toBe(true);
    expect(edgeFlush.graph.edges.find((entry) => entry.id === 'e3')!.description).toBe('新分支说明');

    const noop = flushDraftsFor(graph, { kind: 'node', id: 'n2' }, {});
    expect(noop.changed).toBe(false);
    expect(noop.graph).toBe(graph);

    // 落盘走一条历史：applyGraph 压的是落盘前的图，撤销能回到落盘前（历史 +1）
    const history = recordHistory(createHistory(), graph);
    const undone = undoHistory(history, nodeFlush.graph);
    expect(undone).not.toBeNull();
    expect(undone!.graph.nodes[1]!.prompt).toBe('做这一步');
  });

  it('源码护栏：所有 mutation 入口都先 flushDrafts；dirty 计入未失焦草稿', () => {
    const editor = fs.readFileSync(path.join(SRC, 'flow-editor.tsx'), 'utf8');
    const flushCalls = editor.match(/flushDrafts\(/g)?.length ?? 0;
    // 切换选中 5 处 + 保存 + 加节点/连线/删节点/删边/改类型/设默认/自动布局/角色增删改/撤销/重做/校验
    expect(flushCalls).toBeGreaterThanOrEqual(15);
    const anchors = [
      'const selectNode',
      'const selectEdge',
      'const selectBackground',
      'const startConnect',
      'const startReconnect',
      'const addNodeAt',
      'const connectDrop',
      'const removeEdge',
      'const removeNodes',
      'const requestDeleteNode',
      'const requestNodeTypeChange',
      'const confirmTypeChange',
      'const setDefaultEdge',
      'const runAutoLayout',
      'const undo',
      'const redo',
      'const validate',
      'const save = async',
    ];
    for (const anchor of anchors) {
      const start = editor.indexOf(anchor);
      expect(start, anchor).toBeGreaterThan(-1);
      const body = editor.slice(start, start + 700);
      expect(body, anchor).toContain('flushDrafts(');
    }
    // 角色增删 / keepSession / 出口添加也统一 flush（内联回调）
    for (const anchor of ['onNodeRoleAdd={', 'onNodeRoleRemove={', 'onNodeRoleKeepSession={', 'onNodeOutletAdd={']) {
      const start = editor.indexOf(anchor);
      expect(start, anchor).toBeGreaterThan(-1);
      expect(editor.slice(start, start + 260), anchor).toContain('flushDrafts()');
    }
    // 落盘走一条历史（applyGraph 默认 record）；撤销/重做用 record:false 避免两步撤销
    expect(editor).toContain('const flushDrafts = (options?: { record?: boolean }): FlowGraph =>');
    expect(editor).toContain('flushDraftsFor(editor.graph, editor.selection, drafts)');
    expect(editor).toContain('if (changed) applyGraph(next, { record: options?.record !== false });');
    expect(editor).toContain('flushDrafts({ record: false })');
    // dirty 把草稿算进去
    expect(editor).toContain('graphSignature(applyInspectorDrafts(editor.graph, editor.selection, drafts))');
  });
});

describe('R1 拖动快照用 flush 后的图（一次 Undo 只回退拖动）', () => {
  it('先 flush 草稿再拖动：Undo 一次回退拖动且草稿仍在，再一步才回退草稿', () => {
    const original = chain();
    const selection = { kind: 'node' as const, id: 'n2' };
    const flushed = flushDraftsFor(original, selection, { prompt: '新提示词' });
    expect(flushed.changed).toBe(true);

    // 正确历史：草稿落盘压「flush 前」；拖动开始压「flush 后」（preGraph = flush 后）
    let history = recordHistory(createHistory(), original);
    history = recordHistory(history, flushed.graph);
    const dragged = moveNodes(flushed.graph, new Map([['n2', { x: 100, y: 50 }]]));
    const undo1 = undoHistory(history, dragged)!;
    expect(undo1.graph).toEqual(flushed.graph);
    expect(undo1.graph.nodes[1]!.prompt).toBe('新提示词');
    const undo2 = undoHistory(undo1.history, undo1.graph)!;
    expect(undo2.graph.nodes[1]!.prompt).toBe('做这一步');

    // 反例（原 bug）：preGraph 用 flush 前的旧图 → Undo 一次就把草稿一起回退
    const wrongHistory = recordHistory(recordHistory(createHistory(), original), original);
    const wrongUndo = undoHistory(wrongHistory, dragged)!;
    expect(wrongUndo.graph.nodes[1]!.prompt).toBe('做这一步');
  });

  it('源码护栏：canvas 把 selectNode 的 flush 结果交给 beginNodeDrag，拖动从该快照取位置', () => {
    const canvas = fs.readFileSync(path.join(SRC, 'flow-canvas.tsx'), 'utf8');
    expect(canvas).toContain('onSelectNode: (nodeId: string) => FlowGraph;');
    expect(canvas).toContain('const flushed = props.onSelectNode(nodeId);');
    expect(canvas).toContain('props.onBeginNodeDrag(nodeId, flushed);');
    const editor = fs.readFileSync(path.join(SRC, 'flow-editor.tsx'), 'utf8');
    expect(editor).toContain('const beginNodeDrag = (nodeId: string, preGraph: FlowGraph): void =>');
    expect(editor).toContain('preGraph: cloneGraph(preGraph)');
    expect(editor).toContain('const node = preGraph.nodes.find');
    expect(editor).toContain('applyGraph(moveNodes(session.preGraph, positions), { record: false })');
  });
});

describe('R5 指针平移模式（纯函数直测）', () => {
  it('pointerPanMode：空格按住 / 中键 → pan；普通左/右键 → default', () => {
    expect(pointerPanMode({ spacePan: true, button: 0 })).toBe('pan');
    expect(pointerPanMode({ spacePan: false, button: 1 })).toBe('pan');
    expect(pointerPanMode({ spacePan: false, button: 0 })).toBe('default');
    expect(pointerPanMode({ spacePan: false, button: 2 })).toBe('default');
    const canvas = fs.readFileSync(path.join(SRC, 'flow-canvas.tsx'), 'utf8');
    expect(canvas).toContain('pointerPanMode({ spacePan, button: event.button })');
  });
});

describe('P2 回归（本轮审查小项）', () => {
  it('P2-1 返回按钮 saving 时 disabled；名称输入 maxlength=60；名称空**不**禁用保存（点击给反馈而不是无响应）', () => {
    const emptyName = render(React.createElement(FlowToolbarView, toolbarProps({ name: '' })));
    // 用户实测「保存无效」：禁用后点下去毫无反馈。名称空时按钮必须可点，由 save() 聚焦 + 红字 + toast
    expect(buttonTag(emptyName, '保存')).not.toContain('disabled=""');
    const saving = render(React.createElement(FlowToolbarView, toolbarProps({ phase: 'saving' })));
    expect(buttonTag(saving, '← 返回')).toContain('disabled=""');
    expect(buttonTag(saving, '保存')).toContain('disabled=""');
    const named = render(React.createElement(FlowToolbarView, toolbarProps()));
    expect(buttonTag(named, '保存')).not.toContain('disabled=""');
    expect(named).toContain('maxLength="60"');
  });

  it('名称空点保存：聚焦名称 + 红字 + toast（不是静默 return，也不挂「校验未通过」）', () => {
    const editor = fs.readFileSync(path.join(SRC, 'flow-editor.tsx'), 'utf8');
    // 名称缺失走独立分支：先聚焦再 toast，且**不**设置 saveBlocked（那是图不合法才有的状态字）
    expect(editor).toContain('if (check.nameMissing) {');
    expect(editor).toContain("flash(t('flow.editor.nameMissing'))");
    const branch = editor.slice(editor.indexOf('if (check.nameMissing) {'), editor.indexOf('if (check.blocked) {'));
    expect(branch).toContain('nameRef.current?.focus()');
    expect(branch).not.toContain('setSaveBlocked(true)');
    // 工具栏不再按名称空禁用保存
    expect(editor).not.toContain("props.name.trim() === ''");
  });

  it('P2-2 空格平移在节点/边/锚点上不被 stopPropagation 吞掉（源码护栏）', () => {
    const canvas = fs.readFileSync(path.join(SRC, 'flow-canvas.tsx'), 'utf8');
    expect(canvas).toContain('const panIfSpace');
    for (const anchor of ['const onNodePointerDown', 'const onAnchorPointerDown', 'const onEdgePointerDown', 'const onEdgeHandlePointerDown']) {
      const start = canvas.indexOf(anchor);
      expect(start, anchor).toBeGreaterThan(-1);
      expect(canvas.slice(start, start + 220), anchor).toContain('panIfSpace(event)');
    }
  });

  it('P2-3 校验先清「保存已阻止」再置「校验中…」，并先 flush 草稿', () => {
    const editor = fs.readFileSync(path.join(SRC, 'flow-editor.tsx'), 'utf8');
    const start = editor.indexOf('const validate = (): void =>');
    expect(start).toBeGreaterThan(-1);
    const body = editor.slice(start, start + 900);
    expect(body).toContain('flushDrafts();');
    // 顺序：flush → setSaveBlocked(false)/setSaveError(null) → phase validating（否则被 blocked 状态字盖住）
    const clearAt = body.indexOf('setSaveBlocked(false)');
    const validatingAt = body.indexOf("phase: 'validating'");
    expect(clearAt).toBeGreaterThan(-1);
    expect(validatingAt).toBeGreaterThan(clearAt);
    expect(body).toContain('setSaveError(null)');
    expect(body).toContain("phase: 'ready'");

    // 状态字优先级：validating 优先于 saveBlocked（即使两者同时为真也显示「校验中…」）
    const both = render(
      React.createElement(FlowToolbarView, toolbarProps({ phase: 'validating', saveBlocked: true })),
    );
    expect(both).toContain('校验中…');
    expect(both).not.toContain('校验未通过 · 保存已阻止');
  });

  it('P2-4 Delete 不双触发：节点 handler stopPropagation + 全局判 defaultPrevented', () => {
    const editor = fs.readFileSync(path.join(SRC, 'flow-editor.tsx'), 'utf8');
    expect(editor).toContain('if (event.defaultPrevented) return;');
    const start = editor.indexOf('onNodeKeyDown={(nodeId, event) => {');
    expect(start).toBeGreaterThan(-1);
    const body = editor.slice(start, start + 700);
    expect(body).toContain('event.stopPropagation();');
    // Enter 与 Delete 两条分支都要 stop
    expect(body.match(/event\.stopPropagation\(\)/g)?.length).toBe(2);
    // R2：多选态下 Delete 必须走批量删除，不能只删焦点节点
    expect(body).toContain('if (multi.length > 1) requestDeleteSelection();');
    expect(body).toContain('else requestDeleteNode(nodeId);');
  });

  it('P2-5 / R5 撤销/重做后多选做纯函数过滤（pruneExistingIds 直测）', () => {
    const editor = fs.readFileSync(path.join(SRC, 'flow-editor.tsx'), 'utf8');
    expect(editor.match(/pruneExistingIds\(prev, result\.graph\)/g)?.length).toBe(2);
    // 纯函数直测：顺序保留、已删除的 id 剔除
    expect(pruneExistingIds(['n2', 'gone', 'n3'], chain())).toEqual(['n2', 'n3']);
    expect(pruneExistingIds([], chain())).toEqual([]);
    expect(pruneExistingIds(['a', 'b'], { nodes: [], edges: [] })).toEqual([]);
  });

  it('P2-6 默认出口虚线用强调色（不是普通线色）', () => {
    const html = render(
      React.createElement(FlowCanvasView, {
        ...canvasPropsForTheme(),
        colors: { accent: 'ACCENT_COLOR', error: 'ERROR_COLOR', line: 'LINE_COLOR' },
      }),
    );
    // 默认边（e1/e2）的描边是强调色
    expect(html).toContain('stroke="ACCENT_COLOR"');
    // 普通分支边（构造一张非默认边图）仍是线色
    const branchGraph = branching();
    const branchHtml = render(
      React.createElement(FlowCanvasView, {
        ...canvasPropsForTheme(),
        graph: branchGraph,
        colors: { accent: 'ACCENT_COLOR', error: 'ERROR_COLOR', line: 'LINE_COLOR' },
      }),
    );
    expect(branchHtml).toContain('stroke="LINE_COLOR"');
  });

  it('P2-7 连线/分支键拒绝文案走 i18n（EN 不漏中文）', () => {
    expect(rejectionText({ ok: false, reason: 'self-loop', message: 'x' }, tr('en'))).toBe(
      'A node cannot connect to itself',
    );
    expect(rejectionText({ ok: false, reason: 'end-source', message: 'x' }, tr('en'))).toBe('End nodes cannot have outlets');
    expect(rejectionText({ ok: false, reason: 'start-target', message: 'x' }, tr('en'))).toBe(
      'Start nodes cannot have inlets',
    );
    expect(rejectionText({ ok: false, reason: 'too-large', message: 'x' }, tr('en'))).toBe(
      'Flow is too large (nodes ≤40, edges ≤80)',
    );
    expect(rejectionText({ ok: false, reason: 'duplicate-branch', key: 'pass', message: 'x' }, tr('en'))).toContain(
      'Branch key “pass” already exists',
    );
    // inspector 的置灰 title 也走同一套
    const fullEn = render(
      React.createElement(FlowInspectorView, {
        ...inspectorProps({ graph: edgeFull(), selection: { kind: 'node', id: 'n2' } }),
        t: tr('en'),
      }),
    );
    expect(fullEn).toContain('Flow is too large (nodes ≤40, edges ≤80)');
  });

  it('P2-8 / R1 拖动/方向键走唯一写入口 applyGraph，拖动以 flush 后快照为基底且不压历史', () => {
    const editor = fs.readFileSync(path.join(SRC, 'flow-editor.tsx'), 'utf8');
    expect(editor).toContain('applyGraph(moveNodes(session.preGraph, positions), { record: false })');
    expect(editor).toContain('applyGraph(next, { record: !merge })');
    expect(editor).not.toContain('graph: moveNodes(prev.graph');
  });

  it('P2-9 end 无入口文案 / start 只读提示只出现一次 / 只保留 to 端圆点 / 校验中状态字', () => {
    const orphanEnd = {
      nodes: [node('n1', 'start', { title: '开始' }), node('n9', 'end', { title: '孤立结束' })],
      edges: [] as FlowEdge[],
    };
    const end = render(
      React.createElement(FlowInspectorView, inspectorProps({ graph: orphanEnd, selection: { kind: 'node', id: 'n9' } })),
    );
    expect(end).toContain('该节点还没有入口；从上游连一条边进来');

    const start = render(
      React.createElement(FlowInspectorView, inspectorProps({ selection: { kind: 'node', id: 'n1' } })),
    );
    expect(start.match(/开始节点只读：恰好 1 条出口/g)?.length).toBe(1);

    const selectedEdge = render(
      React.createElement(FlowCanvasView, flowCanvasProps({ selection: { kind: 'edge', id: 'e2' } })),
    );
    expect(selectedEdge).toContain('data-end="to"');
    expect(selectedEdge).not.toContain('data-end="from"');

    const validating = render(React.createElement(FlowToolbarView, toolbarProps({ phase: 'validating' })));
    expect(validating).toContain('校验中…');

    const styles = fs.readFileSync(path.join(ROOT, 'plugins/teamagents/src/styles.tsx'), 'utf8');
    expect(styles).toContain('.ta-flow-node:active{z-index:3');
  });

  it('P2-10 零引用导出已删除', () => {
    expect(Object.prototype.hasOwnProperty.call(flowLogicModule, 'branchDescriptionIssue')).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(flowLogicModule, 'defaultNodeTitleKey')).toBe(false);
  });
});

/** P2-6 用的画布 props（默认色由测试显式给） */
function canvasPropsForTheme(): FlowCanvasViewProps {
  return {
    t: tr(),
    graph: chain(),
    selection: null,
    multi: [],
    connect: null,
    marquee: null,
    view: { x: 0, y: 0, zoom: 1 },
  };
}


/** 工具条 props（纯展示组件的默认入参） */
function toolbarProps(overrides: Partial<FlowToolbarViewProps> = {}): FlowToolbarViewProps {
  return {
    t: tr(),
    name: '标准开发循环',
    phase: 'ready',
    connect: null,
    canUndo: false,
    canRedo: false,
    canAutoLayout: true,
    zoom: 1,
    nodeCount: 3,
    edgeCount: 2,
    onBack: () => undefined,
    onNameChange: () => undefined,
    onSave: () => undefined,
    onUndo: () => undefined,
    onRedo: () => undefined,
    onValidate: () => undefined,
    onAutoLayout: () => undefined,
    onZoomIn: () => undefined,
    onZoomOut: () => undefined,
    onZoomReset: () => undefined,
    ...overrides,
  };
}

// 右键菜单（v1.14.4）：删除 / 复制 / 粘贴 + 「添加节点」二级菜单
describe('右键菜单', () => {
  const menuState = (overrides: Partial<{ kind: 'node' | 'edge' | 'canvas'; id: string | null }> = {}) => ({
    screen: { x: 40, y: 60 },
    world: { x: 200, y: 300 },
    target: { kind: 'node' as const, id: 'n2', ...overrides },
  });

  /** 菜单项的开标签（标签后面可能还有子节点，不能用「>label</button>」定位） */
  const attrsOf = (html: string, label: string): string => {
    const at = html.indexOf('>' + label);
    expect(at, `缺少菜单项「${label}」`).toBeGreaterThan(-1);
    const start = html.lastIndexOf('<button', at);
    return html.slice(start, html.indexOf('>', start) + 1);
  };

  function menuProps(overrides: Record<string, unknown> = {}): Parameters<typeof FlowContextMenuView>[0] {
    return {
      t: tr(),
      menu: menuState(),
      selectedCount: 1,
      canDelete: true,
      canCopy: true,
      canPaste: true,
      canAdd: true,
      startExists: true,
      submenuOpen: false,
      ...overrides,
    } as Parameters<typeof FlowContextMenuView>[0];
  }

  it('四项：删除 / 复制 / 粘贴 / 添加节点（二级菜单默认收起）', () => {
    const html = render(React.createElement(FlowContextMenuView, menuProps()));
    for (const label of ['删除', '复制', '粘贴', '添加节点']) expect(html, label).toContain(label);
    expect(html).toContain('aria-haspopup="menu"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain('ta-flow-context-sub');
    // 定位用屏幕坐标（相对画布）
    expect(html).toContain('left:40px');
    expect(html).toContain('top:60px');
  });

  it('二级菜单展开：四类节点，已有开始节点时「开始」置灰', () => {
    const html = render(React.createElement(FlowContextMenuView, menuProps({ submenuOpen: true })));
    expect(html).toContain('ta-flow-context-sub');
    expect(html).toContain('aria-expanded="true"');
    for (const label of ['开始', 'Agent 节点', '判断节点', '结束']) expect(html, label).toContain(label);
    expect(html).toContain('data-type="start"');
    // 开始已有 → 置灰 + 原因
    const startButton = html.slice(html.indexOf('data-type="start"'));
    expect(startButton.slice(0, 200)).toContain('disabled=""');
    expect(html).toContain('已有开始节点');
  });

  it('置灰规则：画布空白不能删除/复制、剪贴板空不能粘贴、节点满不能添加', () => {
    const canvas = render(
      React.createElement(FlowContextMenuView, menuProps({ menu: menuState({ kind: 'canvas', id: null }), canDelete: false, canCopy: false })),
    );
    expect(attrsOf(canvas, '删除')).toContain('disabled=""');
    expect(attrsOf(canvas, '复制')).toContain('disabled=""');

    const noClipboard = render(React.createElement(FlowContextMenuView, menuProps({ canPaste: false })));
    expect(attrsOf(noClipboard, '粘贴')).toContain('disabled=""');
    expect(noClipboard).toContain('剪贴板是空的');

    const full = render(React.createElement(FlowContextMenuView, menuProps({ canAdd: false, submenuOpen: true })));
    expect(attrsOf(full, '添加节点')).toContain('disabled=""');
    expect(full).not.toContain('ta-flow-context-sub');
  });

  it('多选复制显示数量徽标；画布把命中对象（node/edge/canvas）与世界坐标交给容器（源码护栏）', () => {
    const multi = render(React.createElement(FlowContextMenuView, menuProps({ selectedCount: 3 })));
    expect(multi).toContain('ta-flow-context-count');
    expect(multi).toContain('>3</span>');

    const canvas = fs.readFileSync(path.join(SRC, 'flow-canvas.tsx'), 'utf8');
    expect(canvas).toContain("element?.closest?.('.ta-flow-node')");
    expect(canvas).toContain("element?.closest?.('[data-edge-hit], [data-edge-label]')");
    expect(canvas).toContain('props.onContextMenu({ screen, world: screenToWorld(props.view, screen.x, screen.y), target })');
    const editor = fs.readFileSync(path.join(SRC, 'flow-editor.tsx'), 'utf8');
    // 四项都接到编辑器：删除/复制/粘贴/添加节点
    expect(editor).toContain('onContextMenuDelete={contextDelete}');
    expect(editor).toContain('onContextMenuCopy={contextCopy}');
    expect(editor).toContain('onContextMenuPaste={contextPaste}');
    expect(editor).toContain('onContextMenuAddNode={contextAddNode}');
  });
});