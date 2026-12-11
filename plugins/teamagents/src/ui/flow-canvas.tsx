// 流程画布（v1.14 / M28-5，flow-dev-plan §8.5–§8.8 / §8.15 / §8.16 / §8.18 / §8.19 / §8.20）。
//
// 两层结构（这是可测性的关键）：
// - `FlowCanvasView`：**纯展示组件**。节点、边、连线预览、框选、就地编辑、图例全部由 props 决定
//   （不读 DOM、不读时钟、不带状态）——`flow-editor-render.test.ts` 用 `renderToStaticMarkup`
//   直接渲染它来验证「某一状态长什么样」。
// - `FlowCanvas`：交互容器。指针捕获、rAF 节流、滚轮（非 passive）、空格平移、`elementFromPoint`
//   命中目标、`MutationObserver` 换色都挂在这里；图状态仍由编辑器持有，容器只上报意图。
//
// SVG 取色（§11.4）：`stroke`/`fill` **不在属性里写 `var(--…)`**（presentation attribute 对自定义
// 属性不可靠）。`FlowCanvas` 在挂载时从 `document.body` 的 computedStyle 读一次 token 真值，
// 并用 `MutationObserver` 监听 `body[data-ds-dark-theme]`，变更时 bump 一次 state 重绘。
import * as React from 'react';

import type { FlowEdge, FlowGraph, FlowNode, FlowNodeType } from '../db.js';
import type { Translate } from './i18n.js';
import {
  FLOW_NODE_LIMIT,
  NODE_HEIGHT,
  NODE_WIDTH,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  ZOOM_STEP,
  edgeGeometry,
  edgePath,
  nodeInletAnchor,
  nodeLabel,
  nodeOutletAnchor,
  nodeOutletPortAnchor,
  outletEdgesByNode,
  outletPortCount,
  outletPortOffset,
  screenToWorld,
  type FlowPoint,
  type FlowRect,
  type FlowViewport,
} from './flow-logic.js';

/** 选中对象（节点或边；`null` = 组信息面板） */
export type FlowSelection = { kind: 'node'; id: string } | { kind: 'edge'; id: string };

/** 连线态（§8.8）：源节点 / 重连的边 / 指针世界坐标 / 命中的目标与其可连判定 */
export interface FlowConnectState {
  from: string;
  /** 非空 = 重连该边（只改 `to`，不新增边） */
  fromEdge: string | null;
  cursor: FlowPoint;
  /** 指针当前命中的目标节点（`null` = 空白） */
  target: string | null;
  drop: 'ok' | 'bad' | null;
  /** `drop === 'bad'` 时的原因（面板/工具条/toast 共用一句话） */
  reason: string | null;
}

/** 画布需要的 token 取色结果（§11.4：由容器读 computedStyle，展示组件只吃字符串） */
export interface FlowCanvasColors {
  accent: string;
  error: string;
  line: string;
}

/** 缺省取色：`currentColor` 不是色值字面量，SSR/测试环境没有 document 时也不至于崩 */
const DEFAULT_COLORS: FlowCanvasColors = {
  accent: 'currentColor',
  error: 'currentColor',
  line: 'currentColor',
};

/** 边上的问题徽标文案（§3.3：问题边红色描边 + 原因徽标） */
function edgeIssueBadge(issueCodes: readonly string[], t: Translate): string | null {
  if (issueCodes.includes('branch-duplicate')) return t('flow.canvas.edgeInvalid.duplicate');
  if (issueCodes.includes('default-count')) return t('flow.canvas.edgeInvalid.defaultMissing');
  if (issueCodes.length > 0) return t('flow.canvas.invalid');
  return null;
}

/** 箭头三角（目标端；方向取最后一段控制线的切线） */
function arrowPoints(x: number, y: number, fromX: number, fromY: number): string {
  const angle = Math.atan2(y - fromY, x - fromX);
  const size = 7;
  const spread = 0.42;
  const leftX = x - size * Math.cos(angle - spread);
  const leftY = y - size * Math.sin(angle - spread);
  const rightX = x - size * Math.cos(angle + spread);
  const rightY = y - size * Math.sin(angle + spread);
  return `${x},${y} ${leftX},${leftY} ${rightX},${rightY}`;
}

/** 边显示文案（§8.11：空 = 显示分支键；默认边显示「默认」徽标） */
export function edgeLabelText(edge: FlowEdge, t: Translate): string {
  const label = (edge.label ?? '').trim();
  if (label !== '') return label;
  if (edge.isDefault === true) return t('flow.edge.defaultBadge');
  return edge.branchKey;
}

/** 两个世界坐标之间的虚线预览（新连线/重连共用；不参与默认边判定） */
function previewPath(from: FlowPoint, to: FlowPoint): string {
  const bend = Math.max(48, (to.x - from.x) * 0.5);
  return edgePath({
    x1: from.x,
    y1: from.y,
    c1x: from.x + bend,
    c1y: from.y,
    c2x: to.x - bend,
    c2y: to.y,
    x2: to.x,
    y2: to.y,
    midX: 0,
    midY: 0,
    back: false,
  });
}

/** 纯展示组件的 props（凡「某一状态长什么样」都由这里决定） */
export interface FlowCanvasViewProps {
  t: Translate;
  graph: FlowGraph;
  selection: FlowSelection | null;
  /** 多选节点 id（框选态；inspector 显示「已选 N 个节点」） */
  multi: readonly string[];
  connect: FlowConnectState | null;
  marquee: FlowRect | null;
  view: FlowViewport;
  colors?: FlowCanvasColors;
  /** 校验标红索引（`data-invalid`） */
  invalidNodes?: readonly string[];
  invalidEdges?: readonly string[];
  /** 边 id → 该边的 issue code 列表（徽标文案用） */
  edgeIssues?: Readonly<Record<string, readonly string[]>>;
  /** 角色名查表（节点 aria-label / 角色行） */
  roleName?: (roleId: string) => string;
  /** 就地编辑「显示文案」的边 id（双击边 / F2） */
  editingEdge?: string | null;
  editingLabel?: string;
  /** 空格平移态（只影响光标） */
  spacePan?: boolean;
  /** 主题代次（宿主切暗色后 bump，纯展示组件也能从 props 重建同一张画面） */
  themeBump?: number;
  /** 双击空白处的「加节点」菜单（屏幕坐标，相对画布） */
  addMenu?: { x: number; y: number } | null;
  onAddMenuPick?: (type: FlowNodeType) => void;
  onDragOver?: (event: React.DragEvent<HTMLDivElement>) => void;
  onDrop?: (event: React.DragEvent<HTMLDivElement>) => void;
  rootRef?: React.Ref<HTMLDivElement>;
  onNodePointerDown?: (nodeId: string, event: React.PointerEvent<HTMLDivElement>) => void;
  onNodeKeyDown?: (nodeId: string, event: React.KeyboardEvent<HTMLDivElement>) => void;
  /** 出口端口按下：`port.edgeId` 非空 = 从该分支重连（只改 `to`）；`null` = 新增出口 */
  onAnchorPointerDown?: (nodeId: string, port: { edgeId: string | null }, event: React.PointerEvent<HTMLButtonElement>) => void;
  onEdgePointerDown?: (edgeId: string, event: React.PointerEvent<Element>) => void;
  onEdgeDoubleClick?: (edgeId: string) => void;
  onEdgeHandlePointerDown?: (edgeId: string, event: React.PointerEvent<HTMLButtonElement>) => void;
  onBackgroundPointerDown?: (event: React.PointerEvent<HTMLDivElement>) => void;
  onPointerMove?: (event: React.PointerEvent<HTMLDivElement>) => void;
  onPointerUp?: (event: React.PointerEvent<HTMLDivElement>) => void;
  onPointerCancel?: (event: React.PointerEvent<HTMLDivElement>) => void;
  onBackgroundDoubleClick?: (event: React.MouseEvent<HTMLDivElement>) => void;
  /** 右键取消连线（§8.8） */
  onConnectCancel?: () => void;
  onInlineLabelChange?: (value: string) => void;
  onInlineLabelCommit?: () => void;
  onInlineLabelCancel?: () => void;
  /** 右键菜单（v1.14.4）：位置 + 世界坐标 + 命中对象；`null` = 关闭 */
  contextMenu?: FlowContextMenuState | null;
  onContextMenu?: (menu: FlowContextMenuState) => void;
  onContextMenuClose?: () => void;
  contextMenuSubOpen?: boolean;
  onContextMenuSubOpen?: (open: boolean) => void;
  onContextMenuDelete?: () => void;
  onContextMenuCopy?: () => void;
  onContextMenuPaste?: () => void;
  onContextMenuAddNode?: (type: FlowNodeType) => void;
  /** 剪贴板是否可粘贴 / 节点数是否已满（菜单项置灰依据） */
  clipboardReady?: boolean;
  nodeLimitReached?: boolean;
}

/** 右键菜单的四类节点（二级菜单项） */
const CONTEXT_ADD_TYPES: readonly FlowNodeType[] = ['start', 'agent', 'decision', 'end'];

/**
 * 右键菜单（v1.14.4）：删除 / 复制 / 粘贴 / 添加节点（二级菜单）。
 * 纯展示：可点与置灰全部由 props 决定；二级菜单的开合由容器持有（`submenuOpen`）。
 */
export function FlowContextMenuView(props: {
  t: Translate;
  menu: FlowContextMenuState;
  selectedCount: number;
  canDelete: boolean;
  canCopy: boolean;
  canPaste: boolean;
  canAdd: boolean;
  startExists: boolean;
  submenuOpen: boolean;
  onSubmenuOpen?: (open: boolean) => void;
  onDelete?: () => void;
  onCopy?: () => void;
  onPaste?: () => void;
  onAddNode?: (type: FlowNodeType) => void;
}): React.ReactElement {
  const { t, menu } = props;
  return (
    <div
      className="ta-flow-context"
      role="menu"
      aria-label={t('flow.menu.label')}
      style={{ left: menu.screen.x, top: menu.screen.y }}
      onPointerDown={(event) => event.stopPropagation()}
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      <button
        type="button"
        role="menuitem"
        className="ta-flow-context-item"
        data-danger="true"
        disabled={!props.canDelete}
        onClick={props.onDelete}
      >
        {t('flow.menu.delete')}
      </button>
      <button type="button" role="menuitem" className="ta-flow-context-item" disabled={!props.canCopy} onClick={props.onCopy}>
        {t('flow.menu.copy')}
        {props.canCopy && props.selectedCount > 1 && <span className="ta-flow-context-count">{props.selectedCount}</span>}
      </button>
      <button
        type="button"
        role="menuitem"
        className="ta-flow-context-item"
        disabled={!props.canPaste}
        title={props.canPaste ? '' : t('flow.menu.pasteEmpty')}
        onClick={props.onPaste}
      >
        {t('flow.menu.paste')}
      </button>
      <div className="ta-flow-context-sep" role="separator" />
      <div className="ta-flow-context-group">
        <button
          type="button"
          role="menuitem"
          aria-haspopup="menu"
          aria-expanded={props.submenuOpen}
          data-open={props.submenuOpen}
          className="ta-flow-context-item"
          disabled={!props.canAdd}
          onMouseEnter={() => props.onSubmenuOpen?.(true)}
          onFocus={() => props.onSubmenuOpen?.(true)}
          onClick={() => props.onSubmenuOpen?.(!props.submenuOpen)}
        >
          {t('flow.menu.add')}
          <span className="ta-flow-context-arrow" aria-hidden="true">
            ▸
          </span>
        </button>
        {props.submenuOpen && props.canAdd && (
          <div className="ta-flow-context-sub" role="menu" aria-label={t('flow.menu.add')}>
            {CONTEXT_ADD_TYPES.map((type) => {
              const disabled = type === 'start' && props.startExists;
              return (
                <button
                  key={type}
                  type="button"
                  role="menuitem"
                  className="ta-flow-context-item"
                  data-type={type}
                  disabled={disabled}
                  title={disabled ? t('flow.library.startExists') : ''}
                  onClick={() => props.onAddNode?.(type)}
                >
                  {t(`flow.library.${type}`)}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

/** 右键菜单状态：`screen` 相对画布左上角，`world` 是「添加节点 / 粘贴」的落点 */
export interface FlowContextMenuState {
  screen: FlowPoint;
  world: FlowPoint;
  target: { kind: 'node' | 'edge' | 'canvas'; id: string | null };
}

/**
 * 纯展示画布：`screen = world * zoom + pan` 由 world 层的 transform 表达；
 * 世界层内按 z 序依次是 svg 边 → 边文案/连线预览 → 节点 → 框选 → 重连圆点。
 * 所有交互回调都是可选的（渲染测试只关心标记结构时不必提供）。
 */
export function FlowCanvasView(props: FlowCanvasViewProps): React.ReactElement {  const { t, graph, selection, multi, connect, marquee, view } = props;
  const colors = props.colors ?? DEFAULT_COLORS;
  const invalidNodes = React.useMemo(() => new Set(props.invalidNodes ?? []), [props.invalidNodes]);
  const invalidEdges = React.useMemo(() => new Set(props.invalidEdges ?? []), [props.invalidEdges]);
  const nodeById = new Map(graph.nodes.map((node) => [node.id, node]));
  const multiSet = new Set(multi);
  const roleName = props.roleName ?? ((roleId: string) => roleId);
  const outletsByNode = outletEdgesByNode(graph);
  const outletsOf = (nodeId: string): FlowEdge[] => outletsByNode.get(nodeId) ?? [];
  const connectNode = connect === null ? undefined : nodeById.get(connect.from);
  const connectEdge = connect !== null && connect.fromEdge !== null ? graph.edges.find((edge) => edge.id === connect.fromEdge) : undefined;
  // 重连的预览从「被重连那条边自己的端口」出发；新连线从末尾的「＋ 添加出口」端口出发
  const previewSource = connectEdge === undefined ? connectNode : nodeById.get(connectEdge.from);
  const previewSourceOutlets = previewSource === undefined ? [] : outletsOf(previewSource.id);
  const previewPortCount = previewSource === undefined ? 1 : outletPortCount(previewSource, previewSourceOutlets.length);
  const previewPortIndex = (() => {
    if (connect === null || connect.fromEdge === null) return previewSourceOutlets.length; // 添加出口端口
    const index = previewSourceOutlets.findIndex((edge) => edge.id === connect.fromEdge);
    return index < 0 ? previewSourceOutlets.length : index;
  })();
  const previewStart =
    connect === null || previewSource === undefined ? null : nodeOutletPortAnchor(previewSource, previewPortIndex, previewPortCount);
  const previewTarget = connect === null || connect.target === null ? undefined : nodeById.get(connect.target);
  const previewEnd = connect === null ? null : previewTarget === undefined ? connect.cursor : nodeInletAnchor(previewTarget);

  const nodeMeta = (node: FlowNode): string => {
    if (node.type === 'agent') {
      if (node.roles.length === 0) return t('flow.node.noRoleMeta');
      const names = node.roles.map((role) => roleName(role.roleId)).join('、');
      return t('flow.node.agentMeta', { count: node.roles.length, names });
    }
    if (node.type === 'decision') return t('flow.node.decisionMeta');
    return '';
  };

  const dropBadge = connect !== null && connect.drop !== null && connect.target !== null
    ? connect.drop === 'ok'
      ? t('flow.connect.dropOk')
      : t('flow.connect.dropBad', { reason: connect.reason ?? '' })
    : null;

  return (
    <div
      className="ta-flow-canvas"
      ref={props.rootRef}
      role="application"
      tabIndex={0}
      aria-label={t('flow.canvas.label', { nodes: graph.nodes.length, edges: graph.edges.length })}
      data-space={props.spacePan === true}
      data-connected={connect !== null}
      data-theme-bump={props.themeBump ?? 0}
      onPointerDown={props.onBackgroundPointerDown}
      onPointerMove={props.onPointerMove}
      onPointerUp={props.onPointerUp}
      onPointerCancel={props.onPointerCancel}
      onDoubleClick={props.onBackgroundDoubleClick}
      onDragOver={props.onDragOver}
      onDrop={props.onDrop}
      onContextMenu={(event) => {
        // 连线中右键 = 取消（§8.8）；否则开右键菜单（v1.14.4）
        if (connect !== null) {
          event.preventDefault();
          props.onConnectCancel?.();
          return;
        }
        if (props.onContextMenu === undefined) return;
        event.preventDefault();
        const rect = event.currentTarget.getBoundingClientRect();
        const screen = { x: event.clientX - rect.left, y: event.clientY - rect.top };
        const element = event.target as Element | null;
        const nodeEl = element?.closest?.('.ta-flow-node') ?? null;
        const edgeEl = element?.closest?.('[data-edge-hit], [data-edge-label]') ?? null;
        const target =
          nodeEl !== null
            ? ({ kind: 'node', id: nodeEl.getAttribute('data-node-id') } as const)
            : edgeEl !== null
              ? ({
                  kind: 'edge',
                  id: edgeEl.getAttribute('data-edge-hit') ?? edgeEl.getAttribute('data-edge-label'),
                } as const)
              : ({ kind: 'canvas', id: null } as const);
        props.onContextMenu({ screen, world: screenToWorld(props.view, screen.x, screen.y), target });
      }}
    >
      <div className="ta-flow-world" style={{ transform: `translate(${Math.round(view.x)}px, ${Math.round(view.y)}px) scale(${view.zoom})` }}>
        <svg className="ta-flow-edges" width={WORLD_WIDTH} height={WORLD_HEIGHT} aria-hidden="true" focusable="false">
          {graph.edges.map((edge) => {
            const fromNode = nodeById.get(edge.from);
            const toNode = nodeById.get(edge.to);
            if (fromNode === undefined || toNode === undefined) return null;
            // 边的起点落在它自己的端口上（多个出口竖排后，线从各自的端口出发）
            const siblings = outletsOf(edge.from);
            const portIndex = Math.max(0, siblings.findIndex((entry) => entry.id === edge.id));
            const portCount = outletPortCount(fromNode, siblings.length);
            const geometry = edgeGeometry(fromNode, toNode, nodeOutletPortAnchor(fromNode, portIndex, portCount));
            const selected = selection !== null && selection.kind === 'edge' && selection.id === edge.id;
            const invalid = invalidEdges.has(edge.id);
            // §11.1-6：默认出口虚线也走强调色（不是普通线色）
            const stroke = invalid ? colors.error : selected || edge.isDefault === true ? colors.accent : colors.line;
            return (
              <g
                key={edge.id}
                data-edge-id={edge.id}
                data-default={edge.isDefault === true}
                data-selected={selected}
                data-invalid={invalid}
              >
                <path
                  className="ta-flow-edge"
                  d={edgePath(geometry)}
                  fill="none"
                  stroke={stroke}
                  strokeWidth={selected ? 3 : 2}
                  strokeLinecap="round"
                  strokeDasharray={edge.isDefault === true ? '7 5' : undefined}
                  vectorEffect="non-scaling-stroke"
                />
                <polygon points={arrowPoints(geometry.x2, geometry.y2, geometry.c2x, geometry.c2y)} fill={stroke} />
                <path
                  className="ta-flow-edge-hit"
                  data-edge-hit={edge.id}
                  d={edgePath(geometry)}
                  fill="none"
                  stroke="transparent"
                  strokeWidth={12}
                  vectorEffect="non-scaling-stroke"
                  onPointerDown={(event) => props.onEdgePointerDown?.(edge.id, event)}
                  onDoubleClick={() => props.onEdgeDoubleClick?.(edge.id)}
                />
              </g>
            );
          })}
          {connect !== null && previewStart !== null && previewEnd !== null && (
            <g className="ta-flow-preview" data-drop={connect.drop ?? 'none'}>
              <path
                d={previewPath(previewStart, previewEnd)}
                fill="none"
                stroke={connect.drop === 'bad' ? colors.error : colors.accent}
                strokeWidth={2}
                strokeDasharray="6 5"
              />
              <circle cx={previewEnd.x} cy={previewEnd.y} r={5} fill={connect.drop === 'bad' ? colors.error : colors.accent} />
            </g>
          )}
        </svg>

        {graph.edges.map((edge) => {
          const fromNode = nodeById.get(edge.from);
          const toNode = nodeById.get(edge.to);
          if (fromNode === undefined || toNode === undefined) return null;
          const geometry = edgeGeometry(fromNode, toNode);
          const selected = selection !== null && selection.kind === 'edge' && selection.id === edge.id;
          const invalid = invalidEdges.has(edge.id);
          const editing = props.editingEdge === edge.id;
          const badge = invalid ? edgeIssueBadge(props.edgeIssues?.[edge.id] ?? [], t) : null;
          return (
            <React.Fragment key={edge.id}>
              {editing ? (
                <input
                  className="ta-flow-edge-input"
                  style={{ left: geometry.midX, top: geometry.midY }}
                  defaultValue={props.editingLabel ?? edge.label ?? ''}
                  aria-label={t('flow.edge.label')}
                  autoFocus
                  onChange={(event) => props.onInlineLabelChange?.(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      props.onInlineLabelCommit?.();
                    } else if (event.key === 'Escape') {
                      event.preventDefault();
                      props.onInlineLabelCancel?.();
                    }
                  }}
                  onBlur={() => props.onInlineLabelCommit?.()}
                />
              ) : (
                <span
                  className="ta-flow-edge-label"
                  data-default={edge.isDefault === true}
                  data-selected={selected}
                  data-invalid={invalid}
                  data-edge-label={edge.id}
                  style={{ left: geometry.midX, top: geometry.midY }}
                  title={edgeLabelText(edge, t)}
                  onPointerDown={(event) => props.onEdgePointerDown?.(edge.id, event)}
                >
                  {edgeLabelText(edge, t)}
                  {edge.isDefault === true && (edge.label ?? '').trim() !== '' && (
                    <span className="ta-flow-edge-default">{t('flow.edge.defaultBadge')}</span>
                  )}
                  {badge !== null && <span className="ta-flow-edge-flag">{badge}</span>}
                </span>
              )}
              {selected && (
                <button
                  type="button"
                  className="ta-flow-edge-handle"
                  data-end="to"
                  style={{ left: geometry.x2 - 6, top: geometry.y2 - 6 }}
                  aria-label={t('flow.edge.reconnect')}
                  title={t('flow.edge.reconnect')}
                  tabIndex={-1}
                  onPointerDown={(event) => props.onEdgeHandlePointerDown?.(edge.id, event)}
                />
              )}
            </React.Fragment>
          );
        })}

        {graph.nodes.map((node) => {
          const selected = selection !== null && selection.kind === 'node' && selection.id === node.id;
          const isSource = connect !== null && connect.from === node.id;
          const isDropTarget = connect !== null && connect.target === node.id;
          // 出口端口：每个出边一枚（按 graph.edges 顺序从上到下），非 end 节点末尾再加一枚「＋ 添加出口」
          const outlets = outletsOf(node.id);
          const portCount = outletPortCount(node, outlets.length);
          // 末尾的「＋ 添加出口」端口只出现在「还能加出口」的节点上（开始节点恰 1 条、结束节点 0 条）
          const ports: Array<{ edge: FlowEdge | null }> = [
            ...outlets.map((edge) => ({ edge })),
            ...(portCount > outlets.length ? [{ edge: null }] : []),
          ];
          return (
            <div
              key={node.id}
              className="ta-flow-node"
              data-node-id={node.id}
              data-kind={node.type}
              data-selected={selected}
              data-multi={multiSet.has(node.id)}
              data-invalid={invalidNodes.has(node.id)}
              data-src={isSource}
              data-drop={isDropTarget ? connect.drop ?? undefined : undefined}
              role="button"
              tabIndex={0}
              aria-label={t('flow.canvas.nodeLabel', {
                title: nodeLabel(node),
                type: t(`flow.node.type.${node.type}`),
                count: node.roles.length,
              })}
              style={{ left: node.position.x, top: node.position.y, width: NODE_WIDTH, height: NODE_HEIGHT }}
              onPointerDown={(event) => props.onNodePointerDown?.(node.id, event)}
              onKeyDown={(event) => props.onNodeKeyDown?.(node.id, event)}
            >
              <span className="ta-flow-node-head">
                <span className="ta-flow-node-title">{nodeLabel(node)}</span>
                {/* 类型标签只在「有信息量」时显示：默认标题就是类型名（开始 / 结束 / Agent 节点 / 判断节点），
                    两段同字并排会被读成一团糊字（M28 用户反馈「节点文字模糊」）。 */}
                {t(`flow.node.type.${node.type}`) !== nodeLabel(node) && (
                  <span className="ta-flow-node-type">{t(`flow.node.type.${node.type}`)}</span>
                )}
              </span>
              {nodeMeta(node) !== '' && <span className="ta-flow-node-meta">{nodeMeta(node)}</span>}
              {invalidNodes.has(node.id) && (
                <span className="ta-flow-node-flag" aria-hidden="true">
                  !
                </span>
              )}
              {ports.map((port, index) => {
                const offset = outletPortOffset(index, portCount);
                const target = port.edge === null ? undefined : nodeById.get(port.edge.to);
                const portTitle =
                  port.edge === null
                    ? t('flow.node.addOutlet')
                    : t('flow.port.outletTitle', {
                        key: port.edge.branchKey,
                        target: target === undefined ? '' : nodeLabel(target),
                      });
                return (
                  <React.Fragment key={port.edge === null ? 'add' : port.edge.id}>
                    <button
                      type="button"
                      className="ta-flow-anchor"
                      data-side="out"
                      data-port={port.edge === null ? 'add' : 'outlet'}
                      data-branch={port.edge === null ? undefined : port.edge.branchKey}
                      data-edge-id={port.edge === null ? undefined : port.edge.id}
                      aria-label={portTitle}
                      title={portTitle}
                      tabIndex={-1}
                      style={{ top: offset }}
                      onPointerDown={(event) => props.onAnchorPointerDown?.(node.id, { edgeId: port.edge?.id ?? null }, event)}
                    />
                    {port.edge !== null && (
                      <span className="ta-flow-port-label" aria-hidden="true" style={{ top: offset }}>
                        {port.edge.label ?? port.edge.branchKey}
                      </span>
                    )}
                  </React.Fragment>
                );
              })}
              {isDropTarget && connect.drop !== null && <span className="ta-flow-drop">{dropBadge}</span>}
            </div>
          );
        })}

        {marquee !== null && (
          <div
            className="ta-flow-marquee"
            data-active="true"
            style={{
              left: Math.min(marquee.x1, marquee.x2),
              top: Math.min(marquee.y1, marquee.y2),
              width: Math.abs(marquee.x2 - marquee.x1),
              height: Math.abs(marquee.y2 - marquee.y1),
            }}
          />
        )}
      </div>

      {graph.nodes.length === 0 && <p className="ta-flow-empty">{t('flow.editor.empty')}</p>}

      <div className="ta-flow-legend" aria-hidden="true">
        <span className="ta-flow-legend-item">
          <span className="ta-flow-legend-line" data-kind="branch" />
          {t('flow.canvas.legend.branch')}
        </span>
        <span className="ta-flow-legend-item">
          <span className="ta-flow-legend-line" data-kind="default" />
          {t('flow.canvas.legend.default')}
        </span>
        <span className="ta-flow-legend-item">
          <span className="ta-flow-legend-line" data-kind="invalid" />
          {t('flow.canvas.legend.invalid')}
        </span>
        <span className="ta-flow-legend-hint">{t('flow.connect.legend')}</span>
      </div>

      {connect !== null && (
        <div className="ta-flow-canvas-hint" role="status">
          {connect.fromEdge !== null ? t('flow.connect.reconnecting') : t('flow.connect.armed')}
        </div>
      )}

      {props.addMenu !== null && props.addMenu !== undefined && (
        <div className="ta-flow-addmenu" style={{ left: props.addMenu.x, top: props.addMenu.y }} role="menu">
          <p className="ta-flow-addmenu-title">{t('flow.editor.library')}</p>
          {FLOW_LIBRARY_TYPES.map((type) => {
            const disabled = type === 'start' && graph.nodes.some((node) => node.type === 'start');
            return (
              <button
                key={type}
                type="button"
                role="menuitem"
                className="ta-flow-addmenu-item"
                disabled={disabled}
                title={disabled ? t('flow.library.startExists') : ''}
                onClick={() => props.onAddMenuPick?.(type)}
              >
                {t(`flow.library.${type}`)}
              </button>
            );
          })}
        </div>
      )}

      {props.contextMenu !== null && props.contextMenu !== undefined && (
        <FlowContextMenuView
          t={t}
          menu={props.contextMenu}
          selectedCount={multi.length}
          canDelete={props.contextMenu.target.kind !== 'canvas'}
          canCopy={props.contextMenu.target.kind === 'node'}
          canPaste={props.clipboardReady === true}
          canAdd={props.nodeLimitReached !== true}
          startExists={graph.nodes.some((node) => node.type === 'start')}
          submenuOpen={props.contextMenuSubOpen === true}
          onSubmenuOpen={props.onContextMenuSubOpen}
          onDelete={props.onContextMenuDelete}
          onCopy={props.onContextMenuCopy}
          onPaste={props.onContextMenuPaste}
          onAddNode={props.onContextMenuAddNode}
        />
      )}
    </div>
  );
}

// ———————— 交互容器 ————————

type CanvasMode = 'idle' | 'pan' | 'node' | 'marquee' | 'connect';

interface CanvasPointer {
  mode: CanvasMode;
  pointerId: number;
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
  worldStart: FlowPoint;
  nodeId: string | null;
  moved: boolean;
  /** 超过 4px 才算框选（§8.6） */
  far: boolean;
  /** rAF 节流：每帧最多上报一次（§8.20） */
  frame: number | null;
  pendingDx: number;
  pendingDy: number;
  snap: boolean;
}

/** 交互容器 props：图状态仍由编辑器持有，容器只上报「想做什么」 */
export interface FlowCanvasProps extends Omit<
  FlowCanvasViewProps,
  | 'onNodePointerDown'
  | 'onNodeKeyDown'
  | 'onAnchorPointerDown'
  | 'onEdgePointerDown'
  | 'onEdgeDoubleClick'
  | 'onEdgeHandlePointerDown'
  | 'onBackgroundPointerDown'
  | 'onPointerMove'
  | 'onPointerUp'
  | 'onPointerCancel'
  | 'onBackgroundDoubleClick'
  | 'marquee'
  | 'connect'
  | 'spacePan'
  | 'rootRef'
> {
  marquee: FlowRect | null;
  connect: FlowConnectState | null;
  canvasRef?: React.RefObject<HTMLDivElement | null>;
  /** 缩放（按钮/滚轮共用；锚点是画布容器内坐标） */
  onZoom: (factor: number, anchor: FlowPoint) => void;
  /** 平移（屏幕像素增量） */
  onPan: (dx: number, dy: number) => void;
  onSelectNode: (nodeId: string) => FlowGraph;
  onSelectEdge: (edgeId: string) => void;
  onSelectBackground: () => void;
  /** 拖动起点用「selectNode 返回的 flush 后图」，避免拿到 flush 前的旧快照（R1） */
  onBeginNodeDrag: (nodeId: string, preGraph: FlowGraph) => void;
  /** 拖动位移（世界坐标增量；snap = 未按 Alt） */
  onDragNodes: (dx: number, dy: number, snap: boolean) => void;
  /** 拖动结束（moved = 位移是否 ≥1px；是则编辑器压一条历史） */
  onEndNodeDrag: (moved: boolean) => void;
  onMarqueeChange: (rect: FlowRect | null) => void;
  onMarqueeEnd: (rect: FlowRect) => void;
  onConnectStart: (from: string, port?: { edgeId: string | null }) => void;
  onConnectMove: (world: FlowPoint, target: string | null) => void;
  onConnectDrop: (target: string | null) => void;
  onConnectCancel: () => void;
  onDoubleClickBackground: (event: React.MouseEvent<HTMLDivElement>) => void;
  onEdgeDoubleClick: (edgeId: string) => void;
  onEdgeHandleDown: (edgeId: string) => void;
  onNodeKeyDown: (nodeId: string, event: React.KeyboardEvent<HTMLDivElement>) => void;
  /** 节点库拖入的落点（世界坐标） */
  onDropNode: (type: FlowNodeType, world: FlowPoint) => void;
}

/** 节点类型数据（HTML5 drag 的 dataTransfer 里是字符串，落点前先验一次） */
const FLOW_NODE_TYPE_VALUES: readonly FlowNodeType[] = ['start', 'agent', 'decision', 'end'];

function isFlowNodeType(value: string): value is FlowNodeType {
  return (FLOW_NODE_TYPE_VALUES as readonly string[]).includes(value);
}

/** 命中的 `.ta-flow-node`（`elementFromPoint` 最近节点；连线落点判定用） */
function nodeIdFromPoint(clientX: number, clientY: number): string | null {
  if (typeof document === 'undefined' || typeof document.elementFromPoint !== 'function') return null;
  const element = document.elementFromPoint(clientX, clientY);
  if (element === null) return null;
  const node = element.closest?.('.ta-flow-node');
  if (node === null || node === undefined) return null;
  const id = node.getAttribute('data-node-id');
  return id === null || id === '' ? null : id;
}

/** 指针按下时该不该进平移模式（R5 可测纯函数：空格按住 / 中键 → pan，其余 → default） */
export function pointerPanMode(input: { spacePan: boolean; button: number }): 'pan' | 'default' {
  return input.spacePan || input.button === 1 ? 'pan' : 'default';
}

/** 当前主题下的画布取色（§11.4：只有 SVG 需要；节点 DOM 走 CSS token） */
export function readFlowCanvasColors(): FlowCanvasColors {
  if (typeof document === 'undefined' || typeof getComputedStyle !== 'function') return DEFAULT_COLORS;
  const style = getComputedStyle(document.body);
  const read = (name: string, fallback: string): string => {
    const value = style.getPropertyValue(name).trim();
    return value === '' ? fallback : value;
  };
  return {
    accent: read('--dsw-alias-state-business-primary', DEFAULT_COLORS.accent),
    error: read('--dsw-alias-state-error-primary', DEFAULT_COLORS.error),
    line: read('--dsw-alias-border-l3', DEFAULT_COLORS.line),
  };
}

/**
 * 交互容器：指针捕获 / rAF 节流 / 滚轮缩放 / 空格平移 / 连线落点 / 主题换色。
 * 画布内部不做图运算——位移与选中都经由 props 回给编辑器，编辑器再走 `flow-logic` 的纯函数。
 */
export function FlowCanvas(props: FlowCanvasProps): React.ReactElement {
  const rootRef = React.useRef<HTMLDivElement | null>(null);
  const pointerRef = React.useRef<CanvasPointer | null>(null);
  const [spacePan, setSpacePan] = React.useState(false);
  /** 主题代次：`MutationObserver` 监听到 body[data-ds-dark-theme] 变化就 +1，重取 SVG 真值并重绘 */
  const [themeBump, setThemeBump] = React.useState(0);
  const colors = React.useMemo(() => readFlowCanvasColors(), [themeBump]);
  // 事件回调每次渲染都会换：native 监听里读最新一份
  const latest = React.useRef(props);
  React.useEffect(() => {
    latest.current = props;
  });

  // §11.4：宿主切主题只改 body 上的属性，SVG 的 stroke/fill 是 JS 取的真值 → 必须重取重绘
  React.useEffect(() => {
    setThemeBump((value) => value + 1);
    if (typeof MutationObserver === 'undefined' || typeof document === 'undefined') return undefined;
    const observer = new MutationObserver(() => setThemeBump((value) => value + 1));
    observer.observe(document.body, { attributes: true, attributeFilter: ['data-ds-dark-theme'] });
    return () => observer.disconnect();
  }, []);

  // 滚轮缩放要求非 passive（React 的 onWheel 在部分宿主里是 passive，无法 preventDefault）
  React.useEffect(() => {
    const element = rootRef.current;
    if (element === null) return undefined;
    const onWheel = (event: WheelEvent): void => {
      event.preventDefault();
      const rect = element.getBoundingClientRect();
      const anchor = { x: event.clientX - rect.left, y: event.clientY - rect.top };
      latest.current.onZoom(event.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP, anchor);
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, []);

  // 空格按住 = 平移模式（§8.5）；输入控件里按空格不劫持
  React.useEffect(() => {
    const isTyping = (target: EventTarget | null): boolean => {
      if (target === null || !(target instanceof HTMLElement)) return false;
      const tag = target.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
    };
    const down = (event: KeyboardEvent): void => {
      if (event.code !== 'Space' || event.repeat || isTyping(event.target)) return;
      event.preventDefault();
      setSpacePan(true);
    };
    const up = (event: KeyboardEvent): void => {
      if (event.code !== 'Space') return;
      setSpacePan(false);
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, []);

  const localPoint = (event: { clientX: number; clientY: number }): FlowPoint => {
    const element = rootRef.current;
    if (element === null) return { x: 0, y: 0 };
    const rect = element.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };

  const capture = (event: React.PointerEvent<Element>): void => {
    const element = rootRef.current;
    if (element === null) return;
    try {
      element.setPointerCapture(event.pointerId);
    } catch {
      // 合成事件/测试渲染器没有活动指针：捕获失败不影响后续逻辑
    }
  };

  const begin = (mode: CanvasMode, event: React.PointerEvent<Element>, nodeId: string | null = null): void => {
    const local = localPoint(event);
    pointerRef.current = {
      mode,
      pointerId: event.pointerId,
      startX: local.x,
      startY: local.y,
      lastX: local.x,
      lastY: local.y,
      worldStart: screenToWorld(props.view, local.x, local.y),
      nodeId,
      moved: false,
      far: false,
      frame: null,
      pendingDx: 0,
      pendingDy: 0,
      snap: !event.altKey,
    };
    capture(event);
  };

  /** rAF 节流的拖动上报（§8.20：每帧最多一次 setState） */
  const queueDrag = (pointer: CanvasPointer, dx: number, dy: number): void => {
    pointer.pendingDx = dx;
    pointer.pendingDy = dy;
    if (pointer.frame !== null) return;
    const flush = (): void => {
      pointer.frame = null;
      if (pointerRef.current !== pointer || pointer.mode !== 'node') return;
      latest.current.onDragNodes(pointer.pendingDx, pointer.pendingDy, pointer.snap);
    };
    pointer.frame = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(flush) : (flush(), null);
  };

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>): void => {
    if (event.button === 1 || spacePan) {
      event.preventDefault();
      begin('pan', event);
      return;
    }
    if (event.button !== 0) return;
    // 只有真正落在空白（画布/世界层/svg）上才是框选；节点/边/锚点/圆点有自己的 handler
    const target = event.target as Element | null;
    const onObject = target?.closest?.(
      '.ta-flow-node, .ta-flow-edge-hit, .ta-flow-edge-label, .ta-flow-edge-input, .ta-flow-anchor, .ta-flow-edge-handle, .ta-flow-addmenu',
    );
    if (onObject !== null && onObject !== undefined) return;
    props.onSelectBackground();
    begin('marquee', event);
  };

  /** 空格/中键优先：节点、边、锚点上的按下也要能平移（P2-2，否则 stopPropagation 吞掉） */
  const panIfSpace = (event: React.PointerEvent<Element>): boolean => {
    if (pointerPanMode({ spacePan, button: event.button }) !== 'pan') return false;
    event.preventDefault();
    event.stopPropagation();
    begin('pan', event);
    return true;
  };

  const onNodePointerDown = (nodeId: string, event: React.PointerEvent<HTMLDivElement>): void => {
    if (panIfSpace(event)) return;
    if (event.button !== 0) return;
    const target = event.target as Element | null;
    if (target !== null && target.closest('.ta-flow-anchor') !== null) return;
    event.stopPropagation();
    // R1：先把草稿 flush 成图，再用 flush 后的图当拖动快照（否则 history 里多一条旧图）
    const flushed = props.onSelectNode(nodeId);
    props.onBeginNodeDrag(nodeId, flushed);
    begin('node', event, nodeId);
  };

  const onAnchorPointerDown = (
    nodeId: string,
    port: { edgeId: string | null },
    event: React.PointerEvent<HTMLButtonElement>,
  ): void => {
    if (panIfSpace(event)) return;
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    props.onConnectStart(nodeId, port);
    begin('connect', event, nodeId);
  };

  const onEdgePointerDown = (edgeId: string, event: React.PointerEvent<Element>): void => {
    if (panIfSpace(event)) return;
    if (event.button !== 0) return;
    event.stopPropagation();
    props.onSelectEdge(edgeId);
  };

  const onEdgeHandlePointerDown = (edgeId: string, event: React.PointerEvent<HTMLButtonElement>): void => {
    if (panIfSpace(event)) return;
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    props.onEdgeHandleDown(edgeId);
    begin('connect', event);
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>): void => {
    const pointer = pointerRef.current;
    const local = localPoint(event);
    if (pointer === null) {
      // 连线态但指针没有捕获（例如键盘进入重连）：仍然跟随
      if (props.connect !== null) {
        props.onConnectMove(screenToWorld(props.view, local.x, local.y), nodeIdFromPoint(event.clientX, event.clientY));
      }
      return;
    }
    const dx = local.x - pointer.startX;
    const dy = local.y - pointer.startY;
    const distance = Math.hypot(dx, dy);
    if (distance >= 1) pointer.moved = true;
    if (distance >= 4) pointer.far = true;
    if (pointer.mode === 'pan') {
      props.onPan(local.x - pointer.lastX, local.y - pointer.lastY);
    } else if (pointer.mode === 'node') {
      queueDrag(pointer, dx / props.view.zoom, dy / props.view.zoom);
    } else if (pointer.mode === 'marquee' && pointer.far) {
      const world = screenToWorld(props.view, local.x, local.y);
      props.onMarqueeChange({ x1: pointer.worldStart.x, y1: pointer.worldStart.y, x2: world.x, y2: world.y });
    } else if (pointer.mode === 'connect') {
      props.onConnectMove(screenToWorld(props.view, local.x, local.y), nodeIdFromPoint(event.clientX, event.clientY));
    }
    pointer.lastX = local.x;
    pointer.lastY = local.y;
  };

  const finish = (event: React.PointerEvent<HTMLDivElement>, cancelled: boolean): void => {
    const pointer = pointerRef.current;
    if (pointer === null) return;
    pointerRef.current = null;
    if (pointer.frame !== null && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(pointer.frame);
    const element = rootRef.current;
    if (element !== null && typeof element.hasPointerCapture === 'function' && element.hasPointerCapture(pointer.pointerId)) {
      element.releasePointerCapture(pointer.pointerId);
    }
    if (pointer.mode === 'node') {
      props.onEndNodeDrag(pointer.moved && !cancelled);
    } else if (pointer.mode === 'marquee') {
      const local = localPoint(event);
      const world = screenToWorld(props.view, local.x, local.y);
      const rect = { x1: pointer.worldStart.x, y1: pointer.worldStart.y, x2: world.x, y2: world.y };
      props.onMarqueeChange(null);
      if (!cancelled && pointer.far) props.onMarqueeEnd(rect);
    } else if (pointer.mode === 'connect') {
      if (cancelled) {
        props.onConnectCancel();
      } else {
        props.onConnectDrop(nodeIdFromPoint(event.clientX, event.clientY));
      }
    }
  };

  const onDoubleClick = (event: React.MouseEvent<HTMLDivElement>): void => {
    const target = event.target as Element | null;
    const label = target?.closest?.('.ta-flow-edge-label');
    if (label !== null && label !== undefined) {
      const id = label.getAttribute('data-edge-label');
      if (id !== null && id !== '') props.onEdgeDoubleClick(id);
      return;
    }
    // 双击边线本身由 SVG 命中区的 onDoubleClick 处理，别再开「加节点」菜单
    const edgeHit = target?.closest?.('.ta-flow-edge, .ta-flow-edge-hit, .ta-flow-edge-handle, .ta-flow-addmenu');
    if (edgeHit !== null && edgeHit !== undefined) return;
    const node = target?.closest?.('.ta-flow-node');
    if (node !== null && node !== undefined) return;
    props.onDoubleClickBackground(event);
  };

  const onDragOver = (event: React.DragEvent<HTMLDivElement>): void => {
    event.preventDefault();
  };

  const onDrop = (event: React.DragEvent<HTMLDivElement>): void => {
    event.preventDefault();
    const raw = event.dataTransfer.getData('application/x-ta-flow-node') || event.dataTransfer.getData('text/plain');
    if (!isFlowNodeType(raw)) return;
    const local = localPoint(event);
    latest.current.onDropNode(raw, screenToWorld(props.view, local.x, local.y));
  };

  return (
    <FlowCanvasView
      {...props}
      rootRef={(element) => {
        rootRef.current = element;
        if (props.canvasRef !== undefined) props.canvasRef.current = element;
      }}
      colors={colors}
      themeBump={themeBump}
      spacePan={spacePan}
      onNodePointerDown={onNodePointerDown}
      onNodeKeyDown={props.onNodeKeyDown}
      onAnchorPointerDown={onAnchorPointerDown}
      onEdgePointerDown={onEdgePointerDown}
      onEdgeHandlePointerDown={onEdgeHandlePointerDown}
      onBackgroundPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={(event) => finish(event, false)}
      onPointerCancel={(event) => finish(event, true)}
      onBackgroundDoubleClick={onDoubleClick}
      onConnectCancel={props.onConnectCancel}
      onDragOver={onDragOver}
      onDrop={onDrop}
    />
  );
}

/** 节点库条目类型（顺序 = §8.4 表：开始 / Agent / 判断 / 结束） */
export const FLOW_LIBRARY_TYPES = ['start', 'agent', 'decision', 'end'] as const;

/** 节点库（纯展示；`start` 已存在时置灰 + tooltip） */
export function FlowLibraryView(props: {
  t: Translate;
  graph: FlowGraph;
  onAdd: (type: (typeof FLOW_LIBRARY_TYPES)[number]) => void;
}): React.ReactElement {
  const hasStart = props.graph.nodes.some((node) => node.type === 'start');
  const full = props.graph.nodes.length >= FLOW_NODE_LIMIT;
  return (
    <div className="ta-flow-library">
      <p className="ta-flow-library-title">{props.t('flow.editor.library')}</p>
      {FLOW_LIBRARY_TYPES.map((type) => {
        const disabled = full || (type === 'start' && hasStart);
        const title = type === 'start' && hasStart ? props.t('flow.library.startExists') : full ? props.t('flow.editor.nodeDisabled') : '';
        return (
          <button
            key={type}
            type="button"
            className="ta-flow-libitem"
            data-type={type}
            disabled={disabled}
            title={title}
            draggable={!disabled}
            onDragStart={(event) => {
              event.dataTransfer.setData('application/x-ta-flow-node', type);
              event.dataTransfer.setData('text/plain', type);
              event.dataTransfer.effectAllowed = 'move';
            }}
            onClick={() => props.onAdd(type)}
          >
            <span className="ta-flow-libitem-icon" data-type={type} aria-hidden="true" />
            <span className="ta-flow-libitem-label">{props.t(`flow.library.${type}`)}</span>
            {type === 'agent' && <span className="ta-flow-libitem-tag">{props.t('flow.library.tag.agent')}</span>}
            {type === 'decision' && <span className="ta-flow-libitem-tag">{props.t('flow.library.tag.decision')}</span>}
            {type === 'start' && hasStart && <span className="ta-flow-libitem-tag">{props.t('flow.library.existing')}</span>}
          </button>
        );
      })}
      <p className="ta-flow-library-hint">{props.t('flow.library.hint')}</p>
      <p className="ta-flow-library-rules">{props.t('flow.library.rules')}</p>
      <p className="ta-flow-library-rules">{props.t('flow.library.connHint')}</p>
      <p className="ta-flow-library-rules">{props.t('flow.library.multiHint')}</p>
    </div>
  );
}
