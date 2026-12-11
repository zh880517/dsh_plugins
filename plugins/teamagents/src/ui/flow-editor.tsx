// 流程任务组编辑器（v1.14 / M28-5，flow-dev-plan §8）。
//
// 三段式分工：
// - **本文件**：整页容器。`EditorState`（§8.1 逐字：name/description/prompt/graph/history/selection/
//   view/issues/phase/notice）+ `applyGraph` 单一写入口（压历史、清 issues）+ 工具条 / 校验 banner /
//   保存 / 全局键盘 / 确认弹层 / toast。
// - `flow-canvas.tsx`：`FlowCanvasView`（纯展示）+ `FlowCanvas`（指针/rAF/滚轮/换色）。
// - `flow-inspector.tsx`：`FlowInspectorView`（组信息 / 节点 / 边 / 多选，四态全由 props 决定）。
//
// 纪律：图修改一律走 `flow-logic.ts` 的纯函数（默认边的唯一写入点在那里，§17-3）；
// 本文件不直接改 `isDefault` / `branchKey`，也不在拖动过程中压历史（§8.14）。
import * as React from 'react';

import type { FlowGraph, FlowNode, FlowNodeType, Role, Team, TeamKind } from '../db.js';
import type { Translate } from './i18n.js';
import { classifyTaError, type ErrorView } from './logic.js';
import { ConfirmDialog, ErrorBanner } from './widgets.js';
import {
  NODE_HEIGHT,
  NODE_WIDTH,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  addNode,
  addNodeRejectionText,
  addNodeRole,
  autoLayout,
  branchKeyIssueText,
  canConnect,
  changeNodeType,
  cloneGraph,
  connectNodes,
  createHistory,
  deleteEdge,
  deleteNodes,
  deriveRoleIds,
  fitViewport,
  graphSignature,
  invalidMarks,
  moveNodes,
  nodeBox,
  nodeInletAnchor,
  nodeLabel,
  nodeOutletAnchor,
  nodeOutletPortAnchor,
  nodesInRect,
  outletEdges,
  outletPortCount,
  patchEdge,
  patchNode,
  reconnectEdge,
  recordHistory,
  redoHistory,
  rejectionText,
  removeNodeRole,
  screenToWorld,
  setEdgeBranchKey,
  setEdgeDefault,
  setNodeRoleKeepSession,
  snapValue,
  nodeAtPoint,
  zoomViewportAt,
  copyNodes,
  pasteNodes,
  pasteRejectionText,
  pruneExistingIds,
  FLOW_NODE_LIMIT,
  undoHistory,
  validateGraph,
  worldToScreen,
  type FlowClipboard,
  type FlowHistoryState,
  type FlowIssue,
  type FlowPoint,
  type FlowRect,
  type FlowViewport,
} from './flow-logic.js';
import {
  FlowCanvas,
  FlowLibraryView,
  type FlowConnectState,
  type FlowContextMenuState,
  type FlowSelection,
} from './flow-canvas.js';
import { FlowInspectorView, type FlowInspectorDrafts } from './flow-inspector.js';

/**
 * flow 组的提交草稿：与 Host `POST/PUT /teamagents/teams` 的输入契约一致（v1.14 / M28-3）——
 * `kind` 由 `flowSubmitKind` 决定（`storedKind` 优先，绝不用坏图降级后的 `team.kind`）+ 完整图；
 * 名册由节点角色推导，**不带 roleIds**。
 */
export interface FlowTeamDraft {
  name: string;
  description: string;
  prompt: string;
  kind: TeamKind;
  graph: FlowGraph;
}

/**
 * 保存时的 `kind` 判定（§8.1 / M28-4 审查项）：库里的原始模式优先。
 * 坏图组的 `GET /teams/:id` 会把 `kind` 降级成 `plain`，但 `storedKind:'flow'` 才是事实——
 * 用降级值保存会把流程组写成普通组（丢图），所以这里只认 `storedKind`。
 * 旧 Host 没有 `storedKind` 字段时退回 `team.kind`（缺省 flow：本编辑器只服务流程组）。
 */
export function flowSubmitKind(storedKind: TeamKind | undefined, teamKind: TeamKind | undefined): TeamKind {
  if (storedKind === 'flow') return 'flow';
  if (storedKind === 'plain') return 'plain';
  return teamKind === 'plain' ? 'plain' : 'flow';
}

/** 组装保存草稿（纯函数；`kind` 的口径集中在 `flowSubmitKind`） */
export function buildFlowDraft(input: {
  name: string;
  description: string;
  prompt: string;
  graph: FlowGraph;
  storedKind?: TeamKind;
  teamKind?: TeamKind;
}): FlowTeamDraft {
  return {
    name: input.name.trim(),
    description: input.description,
    prompt: input.prompt,
    kind: flowSubmitKind(input.storedKind, input.teamKind),
    graph: input.graph,
  };
}

/** 保存前检查结果（纯函数；空提示词 / 缺默认出口 / 名称空都在这里拦） */
export interface FlowSaveCheck {
  nameMissing: boolean;
  issues: FlowIssue[];
  /** 库里的图读不出来（`graphError`）：画布可看不可存 */
  graphBroken: boolean;
  blocked: boolean;
}

export function flowSaveBlockers(input: {
  name: string;
  graph: FlowGraph;
  roleIds: readonly string[];
  graphError?: string | null;
}): FlowSaveCheck {
  const graphBroken = typeof input.graphError === 'string' && input.graphError !== '';
  const nameMissing = input.name.trim() === '';
  const issues = graphBroken ? [] : validateGraph(input.graph, input.roleIds);
  return { nameMissing, issues, graphBroken, blocked: nameMissing || graphBroken || issues.length > 0 };
}

/** 编辑器入参（§8.1 原样 + M28-4 交付的 `storedKind` / `graphError` 扩展） */
export interface FlowEditorProps {
  t: Translate;
  /** 角色库（节点角色下拉只列启用角色；名字查表） */
  roles: Role[];
  /** 编辑中的 flow 组（新建态缺省）。坏图组的 `graph` 为 null */
  team?: Team;
  mode: 'create' | 'edit';
  api: FlowEditorApi;
  onClose: () => void;
  onSaved: () => void;
  /** 库里的原始模式（不降级）：坏图组保存时必须仍是 flow */
  storedKind?: TeamKind;
  /** 坏图诊断原文（非空 = 保存禁用，画布保持可看） */
  graphError?: string | null;
  /** 被多少个房间使用（组信息面板提示，§8.12） */
  usedByRooms?: number;
}

/** 保存回执（P1-1）：create 必须把 `team.id` 带回来，成功后才切到 PUT 同一 id */
export type FlowSaveApiResult = { ok: true; teamId: string | null } | { ok: false; error: unknown };

/** 下一次保存该走哪个动作（纯函数；create 成功后记住 id，后续一律 update） */
export type FlowPersistTarget = { action: 'create' } | { action: 'update'; id: string } | { action: 'blocked' };

/**
 * 保存目标判定（P1-1）：有 `savedTeamId`（通常是 create 回执的 id）就 PUT 它；
 * edit 态退到 `teamId`；create 且从未保存过才是 POST。绝不能每次保存都 POST（Host 允许重名）。
 */
export function flowPersistTarget(input: {
  mode: 'create' | 'edit';
  teamId: string | null;
  savedTeamId: string | null;
}): FlowPersistTarget {
  const id = input.savedTeamId ?? (input.mode === 'edit' ? input.teamId : null);
  if (id !== null) return { action: 'update', id };
  return input.mode === 'create' ? { action: 'create' } : { action: 'blocked' };
}

/** 保存成功后的 id 记忆（P1-1）：create 回执的 id 优先，其余沿用旧值 */
export function flowRememberTeamId(savedTeamId: string | null, createdTeamId: string | null): string | null {
  return createdTeamId ?? savedTeamId;
}

/** 流程编辑器的写入口（§8.1 的 `api`）：只做 POST/PUT `/teams` 的搬运 */
export interface FlowEditorApi {
  createFlowTeam(draft: FlowTeamDraft): Promise<FlowSaveApiResult>;
  updateFlowTeam(id: string, draft: FlowTeamDraft): Promise<FlowSaveApiResult>;
}

/**
 * 编辑器状态（§8.1 逐字）：图是唯一图状态；`history` 是快照栈（`flow-logic` 的 past/future，
 * 语义等价于 §8.14 的 stack+index——容量 50、快照式）。
 */
export interface EditorState {
  name: string;
  description: string;
  prompt: string;
  graph: FlowGraph;
  history: FlowHistoryState;
  selection: FlowSelection | null;
  view: FlowViewport;
  issues: FlowIssue[];
  phase: 'ready' | 'validating' | 'saving' | 'error';
  notice: string | null;
}

/** 新建态：空图 + 一个放在世界中心的 `start`（§8.1） */
export function createStartGraph(startTitle: string): FlowGraph {
  const result = addNode({ nodes: [], edges: [] }, 'start', startTitle, {
    x: WORLD_WIDTH / 2 - NODE_WIDTH / 2,
    y: WORLD_HEIGHT / 2 - NODE_HEIGHT / 2,
  });
  return result.ok ? result.graph : { nodes: [], edges: [] };
}

/** 打开编辑器时的初始图（§8.1：create → 空图 + start；edit → team.graph；坏图 → 空图） */
export function initialEditorGraph(input: {
  mode: 'create' | 'edit';
  team?: { graph: FlowGraph | null };
  startTitle: string;
}): FlowGraph {
  const graph = input.team?.graph;
  if (graph !== null && graph !== undefined) return cloneGraph(graph);
  if (input.mode === 'create') return createStartGraph(input.startTitle);
  return { nodes: [], edges: [] };
}

/** 选中对象在图中是否还存在（撤销 / 删除后清空） */
function selectionAlive(selection: FlowSelection | null, graph: FlowGraph): FlowSelection | null {
  if (selection === null) return null;
  if (selection.kind === 'node') return graph.nodes.some((node) => node.id === selection.id) ? selection : null;
  return graph.edges.some((edge) => edge.id === selection.id) ? selection : null;
}

/** 把面板草稿落进图（保存前同步提交；返回新图，绝不改入参） */
export function applyInspectorDrafts(
  graph: FlowGraph,
  selection: FlowSelection | null,
  drafts: FlowInspectorDrafts,
): FlowGraph {
  if (selection === null) return graph;
  if (selection.kind === 'node') {
    const node = graph.nodes.find((entry) => entry.id === selection.id);
    if (node === undefined) return graph;
    let next = graph;
    if (drafts.title !== undefined) {
      const title = drafts.title.trim() === '' ? node.title : drafts.title.slice(0, 40);
      if (title !== node.title) next = patchNode(next, node.id, { title });
    }
    if (drafts.prompt !== undefined) {
      const prompt = drafts.prompt.slice(0, 2000);
      if (prompt !== node.prompt) next = patchNode(next, node.id, { prompt });
    }
    return next;
  }
  const edge = graph.edges.find((entry) => entry.id === selection.id);
  if (edge === undefined) return graph;
  let next = graph;
  if (drafts.label !== undefined) {
    const label = drafts.label.slice(0, 40);
    if (label !== (edge.label ?? '')) next = patchEdge(next, edge.id, { label });
  }
  if (drafts.description !== undefined) {
    const description = drafts.description.slice(0, 200);
    if (description !== (edge.description ?? '')) next = patchEdge(next, edge.id, { description });
  }
  if (drafts.branchKey !== undefined) {
    const result = setEdgeBranchKey(next, edge.id, drafts.branchKey);
    if (result.ok) next = result.graph;
  }
  return next;
}

/**
 * 切换选中/保存前的草稿落盘（P1-2）：把当前对象的未失焦草稿经 `applyInspectorDrafts` 落图。
 * 返回落盘后的图与「是否真的变了」——调用方据此决定压不压历史（编辑器里走 `applyGraph`）。
 */
export function flushDraftsFor(
  graph: FlowGraph,
  selection: FlowSelection | null,
  drafts: FlowInspectorDrafts,
): { graph: FlowGraph; changed: boolean } {
  const next = applyInspectorDrafts(graph, selection, drafts);
  return { graph: next, changed: next !== graph };
}

// ———————— 工具条（纯展示） ————————

export interface FlowToolbarViewProps {
  t: Translate;
  name: string;
  nameMissing?: boolean;
  phase: EditorState['phase'];
  /** 保存被拦后常驻的状态字（§8.3：红字「校验未通过 · 保存已阻止」） */
  saveBlocked?: boolean;
  /** 刚保存成功（状态字「已保存」3s） */
  justSaved?: boolean;
  /** 连线态（状态字换成「正在连线 · Esc 取消」/「正在重新连接 · Esc 取消」） */
  connect: FlowConnectState | null;
  graphBroken?: boolean;
  /** edit 态但装载失败（team 缺失）：不能保存 */
  canPersist?: boolean;
  canUndo: boolean;
  canRedo: boolean;
  canAutoLayout: boolean;
  zoom: number;
  nodeCount: number;
  edgeCount: number;
  /** 名称空时把焦点放回输入框（§8.17） */
  nameInputRef?: React.Ref<HTMLInputElement>;
  onBack: () => void;
  onNameChange: (value: string) => void;
  onSave: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onValidate: () => void;
  onAutoLayout: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onZoomReset: () => void;
}

/** 工具条（§8.3 的 7 组：返回 / 名称 / 保存·撤销·重做 / 校验·自动布局 / 右：状态字 + 缩放） */
export function FlowToolbarView(props: FlowToolbarViewProps): React.ReactElement {
  const { t } = props;
  let status = t('flow.editor.ready');
  let tone = 'idle';
  if (props.connect !== null) {
    status = props.connect.fromEdge !== null ? t('flow.connect.reconnecting') : t('flow.connect.armed');
    tone = 'connecting';
  } else if (props.phase === 'saving') {
    status = t('flow.editor.saving');
    tone = 'busy';
  } else if (props.phase === 'validating') {
    status = t('flow.editor.validating');
    tone = 'busy';
  } else if (props.saveBlocked === true) {
    status = t('flow.editor.saveBlocked');
    tone = 'error';
  } else if (props.justSaved === true) {
    status = t('flow.editor.saved');
    tone = 'ok';
  }
  const saveDisabled =
    props.phase === 'saving' ||
    props.graphBroken === true ||
    props.canPersist === false;
  // 名称空**不禁用**保存：禁用后点下去没有任何反馈（用户实测「保存无效」）。按 §8.17 走
  // 「点击 → 聚焦名称 + 红字 + toast」，按钮本身只在 saving / 图损坏 / 无法落库时禁用。
  return (
    <div className="ta-flow-toolbar">
      <button type="button" className="ta-btn" disabled={props.phase === 'saving'} onClick={props.onBack}>
        {t('flow.editor.back')}
      </button>
      <input
        ref={props.nameInputRef}
        className="ta-input ta-flow-name"
        value={props.name}
        placeholder={t('flow.editor.namePlaceholder')}
        aria-label={t('flow.editor.name')}
        aria-invalid={props.nameMissing === true}
        data-invalid={props.nameMissing === true}
        maxLength={60}
        onChange={(event) => props.onNameChange(event.target.value)}
      />
      <span className="ta-badge" data-kind="flow">
        {t('flow.editor.tag')}
      </span>
      {props.nameMissing === true && (
        <span className="ta-flow-toolbar-error" role="alert">
          {t('flow.editor.nameMissing')}
        </span>
      )}
      <button
        type="button"
        className="ta-btn ta-btn-primary"
        disabled={saveDisabled}
        title={props.graphBroken === true ? t('groups.flow.broken') : ''}
        onClick={props.onSave}
      >
        {t('flow.editor.save')}
      </button>
      <button type="button" className="ta-btn" disabled={!props.canUndo} onClick={props.onUndo}>
        {t('flow.editor.undo')}
      </button>
      <button type="button" className="ta-btn" disabled={!props.canRedo} onClick={props.onRedo}>
        {t('flow.editor.redo')}
      </button>
      <button type="button" className="ta-btn" onClick={props.onValidate}>
        {t('flow.editor.validate')}
      </button>
      <button type="button" className="ta-btn" disabled={!props.canAutoLayout} onClick={props.onAutoLayout}>
        {t('flow.editor.autoLayout')}
      </button>
      <span className="ta-flow-meta">{t('flow.editor.meta', { nodes: props.nodeCount, edges: props.edgeCount })}</span>
      <span className="ta-flow-toolbar-status" data-tone={tone} role="status">
        {status}
      </span>
      <div className="ta-flow-zoom" role="group" aria-label={t('flow.editor.zoom')}>
        <button type="button" className="ta-btn ta-btn-mini" aria-label={t('flow.editor.zoomOut')} onClick={props.onZoomOut}>
          −
        </button>
        <span className="ta-flow-zoom-value">{Math.round(props.zoom * 100)}%</span>
        <button type="button" className="ta-btn ta-btn-mini" aria-label={t('flow.editor.zoomIn')} onClick={props.onZoomIn}>
          +
        </button>
        <button type="button" className="ta-btn ta-btn-mini" onClick={props.onZoomReset} aria-label={t('flow.editor.zoomReset')}>
          100%
        </button>
      </div>
    </div>
  );
}

// ———————— 校验 banner（纯展示，§8.13 / §3.3） ————————

export interface FlowBannerViewProps {
  t: Translate;
  issues: readonly FlowIssue[];
  onLocate?: (issue: FlowIssue) => void;
}

/** 校验 banner：标题「流程还有 N 处不合法」+ ≤5 条三段式 + 「还有 N 条」+ 底部提示 */
export function FlowBannerView(props: FlowBannerViewProps): React.ReactElement {
  const { t, issues } = props;
  if (issues.length === 0) return <></>;
  const shown = issues.slice(0, 5);
  const more = issues.length - shown.length;
  return (
    <div className="ta-flow-banner" role="alert">
      <p className="ta-flow-banner-title">{t('flow.validate.title', { count: issues.length })}</p>
      <ul className="ta-flow-banner-list">
        {shown.map((issue, index) => (
          <li key={`${issue.code}-${issue.nodeId ?? ''}-${issue.edgeId ?? ''}-${index}`}>
            <button type="button" className="ta-flow-banner-item" onClick={() => props.onLocate?.(issue)}>
              <strong className="ta-flow-banner-summary">{issue.summary}</strong>
              <span className="ta-flow-banner-hint"> —— {issue.hint}</span>
              <span className="ta-flow-banner-state">{issue.state}</span>
            </button>
          </li>
        ))}
      </ul>
      {more > 0 && <p className="ta-flow-banner-more">{t('flow.validate.more', { count: more })}</p>}
      <p className="ta-flow-banner-foot">{t('flow.validate.hint')}</p>
    </div>
  );
}

// ———————— 编辑器容器 ————————

/** 待确认动作（返回未保存 / 删节点 / 改类型） */
type PendingConfirm =
  | { kind: 'close' }
  | { kind: 'node'; nodeId: string; title: string; edges: number }
  | { kind: 'type'; nodeId: string; type: FlowNodeType; affected: number };

/** 双击空白处的「加节点」菜单（屏幕坐标 + 世界坐标） */
interface AddMenuState {
  x: number;
  y: number;
  world: FlowPoint;
}

/** 拖动会话（拖动过程不压历史：pointerup 才用 `preGraph` 压一条） */
interface DragSession {
  primary: string;
  ids: string[];
  start: Map<string, FlowPoint>;
  preGraph: FlowGraph;
}

const isTypingTarget = (target: EventTarget | null): boolean => {
  if (target === null || !(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
};

/**
 * 流程编辑器（整页）：状态、历史、保存与键盘；画布与面板分别是 `FlowCanvas` / `FlowInspectorView`。
 */
export function FlowEditor(props: FlowEditorProps): React.ReactElement {
  const { t, team, mode } = props;
  const graphBroken = typeof props.graphError === 'string' && props.graphError !== '';
  const teamId = team?.id ?? null;
  /** create 保存成功后的 id（P1-1）：记住它，后续保存一律 PUT，不再 POST 出第二条同名组 */
  const [savedTeamId, setSavedTeamId] = React.useState<string | null>(teamId);
  const updateId = savedTeamId ?? (mode === 'edit' ? teamId : null);
  const canPersist = mode === 'create' || updateId !== null;

  const [editor, setEditor] = React.useState<EditorState>(() => {
    const graph = initialEditorGraph({ mode, team, startTitle: t('flow.library.start') });
    return {
      name: team?.name ?? '',
      description: team?.description ?? '',
      prompt: team?.prompt ?? '',
      graph,
      history: createHistory(),
      selection: null,
      view: { x: 0, y: 0, zoom: 1 },
      issues: [],
      phase: 'ready',
      notice: null,
    };
  });
  const [multi, setMulti] = React.useState<string[]>([]);
  const [connect, setConnect] = React.useState<FlowConnectState | null>(null);
  const [marquee, setMarquee] = React.useState<FlowRect | null>(null);
  const [drafts, setDrafts] = React.useState<FlowInspectorDrafts>({});
  const [editing, setEditing] = React.useState<{ edgeId: string; value: string } | null>(null);
  const [addMenu, setAddMenu] = React.useState<AddMenuState | null>(null);
  // 右键菜单（v1.14.4）：编辑器内剪贴板 + 二级菜单开合
  const [contextMenu, setContextMenu] = React.useState<FlowContextMenuState | null>(null);
  const [contextSubOpen, setContextSubOpen] = React.useState(false);
  const [clipboard, setClipboard] = React.useState<FlowClipboard | null>(null);
  const [confirm, setConfirm] = React.useState<PendingConfirm | null>(null);
  const [saveBlocked, setSaveBlocked] = React.useState(false);
  const [justSaved, setJustSaved] = React.useState(false);
  const [saveError, setSaveError] = React.useState<ErrorView | null>(null);
  const [nameMissing, setNameMissing] = React.useState(false);
  const [compact, setCompact] = React.useState(false);

  const canvasRef = React.useRef<HTMLDivElement | null>(null);
  const nameRef = React.useRef<HTMLInputElement | null>(null);
  const dragRef = React.useRef<DragSession | null>(null);
  const nudgeRef = React.useRef<{ nodeId: string; at: number } | null>(null);
  /** 图编辑代次：异步校验回来时图已变，就不能把旧 issue 贴回 banner */
  const editSeqRef = React.useRef(0);
  /** 已保存快照（脏检查的基线：撤销回基线也会变干净） */
  const savedRef = React.useRef({
    name: (team?.name ?? '').trim(),
    description: team?.description ?? '',
    prompt: team?.prompt ?? '',
    signature: graphSignature(initialEditorGraph({ mode, team, startTitle: t('flow.library.start') })),
  });

  const dirty =
    editor.name.trim() !== savedRef.current.name ||
    editor.description !== savedRef.current.description ||
    editor.prompt !== savedRef.current.prompt ||
    graphSignature(applyInspectorDrafts(editor.graph, editor.selection, drafts)) !== savedRef.current.signature;

  const roleName = React.useCallback(
    (roleId: string): string => props.roles.find((role) => role.id === roleId)?.name ?? roleId,
    [props.roles],
  );
  const enabledRoleIds = React.useMemo(
    () => props.roles.filter((role) => role.enabled).map((role) => role.id),
    [props.roles],
  );

  const measure = React.useCallback((): { width: number; height: number } => {
    const element = canvasRef.current;
    if (element === null) return { width: 0, height: 0 };
    const rect = element.getBoundingClientRect();
    return { width: rect.width, height: rect.height };
  }, []);

  const fitTo = React.useCallback(
    (nodes: readonly FlowNode[]): void => {
      const size = measure();
      if (size.width <= 0 || size.height <= 0) return;
      setEditor((prev) => ({ ...prev, view: fitViewport(nodes, size) }));
    },
    [measure],
  );

  /** 打开后按图取景（§8.5 初始：有图 → fitView(全图)；空图 → zoom 1、pan 居中） */
  React.useEffect(() => {
    fitTo(editor.graph.nodes);
    // 只在挂载时取景一次；之后的「自动布局/加节点」各自显式 fitTo
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** 窄屏（<980px）：inspector 变底部抽屉（§8.2 `data-compact`） */
  React.useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const query = window.matchMedia('(max-width: 979px)');
    const sync = (): void => setCompact(query.matches);
    sync();
    query.addEventListener?.('change', sync);
    return () => query.removeEventListener?.('change', sync);
  }, []);

  /** toast（校验通过 / 已保存 / 兜底提示）3s 自动清（§8.3） */
  React.useEffect(() => {
    if (editor.notice === null) return undefined;
    const timer = setTimeout(() => {
      setJustSaved(false);
      setEditor((prev) => (prev.notice === null ? prev : { ...prev, notice: null }));
    }, 3000);
    return () => clearTimeout(timer);
  }, [editor.notice]);

  /** 一次性提示（同一处 setEditor 入口，避免每个回调各写一遍） */
  const flash = React.useCallback((notice: string): void => {
    setEditor((prev) => ({ ...prev, notice }));
  }, []);

  /**
   * 图修改的唯一入口（§8.1）：写图、压历史（`record !== false`）、清 `issues`，
   * 草稿与多选一并清理；`selection` 指向不存在的对象时清空（§8.14）。
   */
  const applyGraph = React.useCallback((next: FlowGraph, options?: { record?: boolean }): void => {
    editSeqRef.current += 1;
    setEditor((prev) => ({
      ...prev,
      graph: next,
      history: options?.record === false ? prev.history : recordHistory(prev.history, prev.graph),
      issues: [],
      selection: selectionAlive(prev.selection, next),
      phase: prev.phase === 'saving' ? prev.phase : 'ready',
    }));
    setDrafts({});
    setSaveBlocked(false);
    setSaveError(null);
    setJustSaved(false);
  }, []);

  // ———————— 选择 ————————

  /**
   * 草稿落盘（P1-2 / R4）：切换选中、保存、以及所有 mutation 入口之前先把「未失焦」的字段写回图。
   * 默认压一条历史；`{record:false}` 供撤销/重做用（先落图再撤销，不能造成两步撤销）。
   */
  const flushDrafts = (options?: { record?: boolean }): FlowGraph => {
    const { graph: next, changed } = flushDraftsFor(editor.graph, editor.selection, drafts);
    if (changed) applyGraph(next, { record: options?.record !== false });
    else if (Object.keys(drafts).length > 0) setDrafts({});
    return next;
  };

  const selectNode = (nodeId: string): FlowGraph => {
    // R1：返回 flush 后的图给拖动快照用（同一指针事件里 onBeginNodeDrag 拿到的必须是它）
    const flushed = flushDrafts();
    // 点在多选集合内的节点时保留多选（拖动整组，§8.6）；点其它节点才清空
    setMulti((prev) => (prev.includes(nodeId) ? prev : []));
    setEditor((prev) => ({ ...prev, selection: { kind: 'node', id: nodeId } }));
    setDrafts({});
    setEditing(null);
    setAddMenu(null);
    closeContextMenu();
    return flushed;
  };

  const selectEdge = (edgeId: string): void => {
    flushDrafts();
    setEditor((prev) => ({ ...prev, selection: { kind: 'edge', id: edgeId } }));
    setMulti([]);
    setDrafts({});
    setEditing(null);
    setAddMenu(null);
    closeContextMenu();
  };

  const selectBackground = (): void => {
    flushDrafts();
    setEditor((prev) => (prev.selection === null ? prev : { ...prev, selection: null }));
    setMulti([]);
    setDrafts({});
    setEditing(null);
    setAddMenu(null);
    closeContextMenu();
  };

  // ———————— 视口（§8.5） ————————

  const zoomBy = (factor: number, anchor?: FlowPoint): void => {
    const size = measure();
    const point = anchor ?? { x: size.width / 2, y: size.height / 2 };
    setEditor((prev) => ({ ...prev, view: zoomViewportAt(prev.view, prev.view.zoom * factor, point) }));
  };

  const panBy = (dx: number, dy: number): void => {
    setEditor((prev) => ({ ...prev, view: { ...prev.view, x: prev.view.x + dx, y: prev.view.y + dy } }));
  };

  const zoomReset = (): void => {
    const size = measure();
    setEditor((prev) => ({ ...prev, view: zoomViewportAt(prev.view, 1, { x: size.width / 2, y: size.height / 2 }) }));
  };

  // ———————— 拖动节点（§8.7） ————————

  const beginNodeDrag = (nodeId: string, preGraph: FlowGraph): void => {
    const ids = multi.includes(nodeId) ? [...multi] : [nodeId];
    const start = new Map<string, FlowPoint>();
    for (const id of ids) {
      // 位置从 flush 后的图取（R1：editor.graph 闭包可能还是 flush 前）
      const node = preGraph.nodes.find((entry) => entry.id === id);
      if (node !== undefined) start.set(id, { x: node.position.x, y: node.position.y });
    }
    dragRef.current = { primary: nodeId, ids, start, preGraph: cloneGraph(preGraph) };
  };

  const dragNodes = (dx: number, dy: number, snap: boolean): void => {
    const session = dragRef.current;
    if (session === null) return;
    const primaryStart = session.start.get(session.primary);
    if (primaryStart === undefined) return;
    const snapped = snap
      ? { x: snapValue(primaryStart.x + dx), y: snapValue(primaryStart.y + dy) }
      : { x: Math.round(primaryStart.x + dx), y: Math.round(primaryStart.y + dy) };
    const offsetX = snapped.x - primaryStart.x;
    const offsetY = snapped.y - primaryStart.y;
    const positions = new Map<string, FlowPoint>();
    for (const id of session.ids) {
      const start = session.start.get(id);
      if (start === undefined) continue;
      positions.set(id, { x: start.x + offsetX, y: start.y + offsetY });
    }
    // R1：拖动以 flush 后的快照为基底（位置是绝对值），别再读可能滞后的 editor.graph；
    // 走唯一写入口，但拖动过程不压历史（pointerup 才用 preGraph 压一条，§8.14）
    applyGraph(moveNodes(session.preGraph, positions), { record: false });
  };

  const endNodeDrag = (moved: boolean): void => {
    const session = dragRef.current;
    dragRef.current = null;
    if (!moved || session === null) return;
    // 拖动过程不压历史；pointerup 且真的动过才压一条（§8.14）
    setEditor((prev) => ({ ...prev, history: recordHistory(prev.history, session.preGraph), issues: [] }));
  };

  // ———————— 框选（§8.6） ————————

  const marqueeEnd = (rect: FlowRect): void => {
    const ids = nodesInRect(editor.graph, rect);
    if (ids.length === 0) {
      setMulti([]);
      return;
    }
    if (ids.length === 1) {
      setMulti([]);
      selectNode(ids[0]!);
      return;
    }
    setMulti(ids);
    setEditor((prev) => ({ ...prev, selection: null }));
    setDrafts({});
  };

  // ———————— 连线（§8.8） ————————

  const startConnect = (from: string, port?: { edgeId: string | null }): void => {
    // 从某个已有出口端口拖出 = 重连那条分支（只改 to）；从末尾「＋ 添加出口」端口拖出 = 新增出口
    if (port !== undefined && port.edgeId !== null) {
      startReconnect(port.edgeId);
      return;
    }
    flushDrafts();
    const node = editor.graph.nodes.find((entry) => entry.id === from);
    if (node === undefined) return;
    const outlets = outletEdges(editor.graph, from);
    setEditor((prev) => ({ ...prev, selection: { kind: 'node', id: from } }));
    setMulti([]);
    setDrafts({});
    setConnect({
      from,
      fromEdge: null,
      cursor: nodeOutletPortAnchor(node, outlets.length, outletPortCount(node, outlets.length)),
      target: null,
      drop: null,
      reason: null,
    });
  };

  const startReconnect = (edgeId: string): void => {
    flushDrafts();
    const edge = editor.graph.edges.find((entry) => entry.id === edgeId);
    if (edge === undefined) return;
    const target = editor.graph.nodes.find((entry) => entry.id === edge.to);
    setEditor((prev) => ({ ...prev, selection: { kind: 'edge', id: edgeId } }));
    setDrafts({});
    setConnect({
      from: edge.from,
      fromEdge: edgeId,
      cursor: target === undefined ? { x: 0, y: 0 } : nodeInletAnchor(target),
      target: null,
      drop: null,
      reason: null,
    });
  };

  const connectMove = (world: FlowPoint, target: string | null): void => {
    setConnect((prev) => {
      if (prev === null) return prev;
      if (target === null) return { ...prev, cursor: world, target: null, drop: null, reason: null };
      const check =
        prev.fromEdge === null
          ? canConnect(editor.graph, prev.from, target)
          : reconnectEdge(editor.graph, prev.fromEdge, target);
      return {
        ...prev,
        cursor: world,
        target,
        drop: check.ok ? 'ok' : 'bad',
        reason: check.ok ? null : rejectionText(check, t),
      };
    });
  };

  const connectDrop = (target: string | null): void => {
    const session = connect;
    setConnect(null);
    if (session === null || target === null) return;
    const graph = flushDrafts();
    if (session.fromEdge !== null) {
      const result = reconnectEdge(graph, session.fromEdge, target);
      if (!result.ok) {
        flash(rejectionText(result, t));
        return;
      }
      applyGraph(result.graph);
      selectEdge(session.fromEdge);
      return;
    }
    const result = connectNodes(graph, session.from, target);
    if (!result.ok) {
      flash(rejectionText(result, t));
      return;
    }
    applyGraph(result.graph);
    selectEdge(result.edge.id);
  };

  // ———————— 加节点（§8.4） ————————

  const addNodeAt = (type: FlowNodeType, position: FlowPoint): void => {
    const graph = flushDrafts();
    const result = addNode(graph, type, t(`flow.library.${type}`), {
      x: position.x - NODE_WIDTH / 2,
      y: position.y - NODE_HEIGHT / 2,
    });
    if (!result.ok) {
      flash(addNodeRejectionText(result.code, t));
      return;
    }
    applyGraph(result.graph);
    setEditor((prev) => ({ ...prev, selection: { kind: 'node', id: result.node.id } }));
    setMulti([]);
    const size = measure();
    const box = nodeBox(result.node);
    const topLeft = worldToScreen(editor.view, box.x1, box.y1);
    const bottomRight = worldToScreen(editor.view, box.x2, box.y2);
    const outside =
      size.width > 0 &&
      (topLeft.x < 0 || topLeft.y < 0 || bottomRight.x > size.width || bottomRight.y > size.height);
    if (outside) fitTo([result.node]);
  };

  const addNodeAtCenter = (type: FlowNodeType): void => {
    const size = measure();
    addNodeAt(type, screenToWorld(editor.view, size.width / 2, size.height / 2));
  };

  const addNodeAtMenu = (type: FlowNodeType): void => {
    const menu = addMenu;
    setAddMenu(null);
    if (menu !== null) addNodeAt(type, menu.world);
  };

  // ———————— 右键菜单（v1.14.4）：删除 / 复制 / 粘贴 / 添加节点（二级菜单） ————————

  const closeContextMenu = (): void => {
    setContextMenu(null);
    setContextSubOpen(false);
  };

  const openContextMenu = (menu: FlowContextMenuState): void => {
    flushDrafts();
    if (menu.target.kind === 'node' && menu.target.id !== null) {
      const id = menu.target.id;
      // 右键点在已选中的多选块上→保留多选（删除/复制按选区走）；否则单选它
      if (!(multi.length > 1 && multi.includes(id))) {
        setEditor((prev) => ({ ...prev, selection: { kind: 'node', id } }));
        setMulti([]);
      }
      setDrafts({});
    } else if (menu.target.kind === 'edge' && menu.target.id !== null) {
      setEditor((prev) => ({ ...prev, selection: { kind: 'edge', id: menu.target.id as string } }));
      setMulti([]);
      setDrafts({});
    }
    // 贴着画布边缘时把菜单往回收（画布是 overflow:hidden，露出去就被裁）
    const size = measure();
    setContextMenu({
      ...menu,
      screen: { x: Math.max(4, Math.min(menu.screen.x, size.width - 200)), y: Math.max(4, Math.min(menu.screen.y, size.height - 190)) },
    });
    setContextSubOpen(false);
  };

  const contextDelete = (): void => {
    const menu = contextMenu;
    closeContextMenu();
    if (menu === null) return;
    if (menu.target.kind === 'edge' && menu.target.id !== null) {
      removeEdge(menu.target.id);
      return;
    }
    if (menu.target.kind === 'node' && menu.target.id !== null) {
      if (multi.length > 1 && multi.includes(menu.target.id)) requestDeleteSelection();
      else requestDeleteNode(menu.target.id);
    }
  };

  const contextCopy = (): void => {
    const menu = contextMenu;
    closeContextMenu();
    if (menu === null || menu.target.kind !== 'node' || menu.target.id === null) return;
    const ids = multi.length > 1 && multi.includes(menu.target.id) ? multi : [menu.target.id];
    const copied = copyNodes(flushDrafts(), ids);
    setClipboard(copied);
    flash(t('flow.menu.copied', { count: copied.nodes.length }));
  };

  const contextPaste = (): void => {
    const menu = contextMenu;
    closeContextMenu();
    if (menu === null || clipboard === null) return;
    const result = pasteNodes(flushDrafts(), clipboard, menu.world);
    if (!result.ok) {
      flash(pasteRejectionText(result.code, t));
      return;
    }
    applyGraph(result.graph);
    setMulti(result.nodes.map((node) => node.id));
    const first = result.nodes[0];
    setEditor((prev) => ({ ...prev, selection: first === undefined ? null : { kind: 'node', id: first.id } }));
    flash(t('flow.menu.pasted', { count: result.nodes.length }));
  };

  const contextAddNode = (type: FlowNodeType): void => {
    const menu = contextMenu;
    closeContextMenu();
    if (menu === null) return;
    addNodeAt(type, menu.world);
  };

  // ———————— 删除（§8.15） ————————

  const removeEdge = (edgeId: string): void => {
    const graph = flushDrafts();
    const result = deleteEdge(graph, edgeId);
    applyGraph(result.graph);
    setEditor((prev) => ({ ...prev, selection: null }));
    if (result.promoted !== null) {
      // 默认出口兜底：文案走 i18n（deleteEdge 的 message 只是中文兜底）
      const promoted = result.graph.edges.find((entry) => entry.id === result.promoted?.edgeId);
      const label = promoted?.label?.trim() || promoted?.branchKey || '';
      flash(t('flow.edge.defaultToast', { label }));
    }
  };

  const removeNodes = (nodeIds: readonly string[]): void => {
    const graph = flushDrafts();
    const result = deleteNodes(graph, nodeIds);
    applyGraph(result.graph);
    setEditor((prev) => ({ ...prev, selection: null }));
    setMulti([]);
    setEditing(null);
  };

  const requestDeleteNode = (nodeId: string): void => {
    const graph = flushDrafts();
    const node = graph.nodes.find((entry) => entry.id === nodeId);
    if (node === undefined) return;
    const edges = graph.edges.filter((edge) => edge.from === nodeId || edge.to === nodeId).length;
    if (edges > 0 || node.roles.length > 0) {
      setConfirm({ kind: 'node', nodeId, title: nodeLabel(node), edges });
      return;
    }
    removeNodes([nodeId]);
  };

  const requestDeleteSelection = (): void => {
    if (multi.length > 1) {
      removeNodes(multi);
      return;
    }
    if (editor.selection === null) return;
    if (editor.selection.kind === 'node') requestDeleteNode(editor.selection.id);
    else removeEdge(editor.selection.id);
  };

  // ———————— 撤销 / 重做（§8.14） ————————

  const undo = (): void => {
    // R4：先落草稿但不压历史，再撤销——避免「撤销撤销的是刚落盘草稿」的两步撤销
    const current = flushDrafts({ record: false });
    const result = undoHistory(editor.history, current);
    if (result === null) return;
    editSeqRef.current += 1;
    setEditor((prev) => ({
      ...prev,
      graph: result.graph,
      history: result.history,
      issues: [],
      selection: selectionAlive(prev.selection, result.graph),
      notice: null,
    }));
    // 多选与 selection 同口径：指向不存在的节点就剔除（P2-5）
    setMulti((prev) => pruneExistingIds(prev, result.graph));
    setDrafts({});
    setSaveBlocked(false);
    setJustSaved(false);
  };

  const redo = (): void => {
    const current = flushDrafts({ record: false });
    const result = redoHistory(editor.history, current);
    if (result === null) return;
    editSeqRef.current += 1;
    setEditor((prev) => ({
      ...prev,
      graph: result.graph,
      history: result.history,
      issues: [],
      selection: selectionAlive(prev.selection, result.graph),
      notice: null,
    }));
    setMulti((prev) => pruneExistingIds(prev, result.graph));
    setDrafts({});
    setSaveBlocked(false);
    setJustSaved(false);
  };

  // ———————— 属性面板的提交（草稿 → 图，一次一条历史） ————————

  const nodeFieldBlur = (nodeId: string, field: 'title' | 'prompt'): void => {
    const node = editor.graph.nodes.find((entry) => entry.id === nodeId);
    if (node === undefined) return;
    const draft = field === 'title' ? drafts.title : drafts.prompt;
    if (draft === undefined) return;
    if (field === 'title') {
      const title = draft.trim() === '' ? node.title : draft.slice(0, 40);
      if (title === node.title) {
        setDrafts({});
        return;
      }
      applyGraph(patchNode(editor.graph, nodeId, { title }));
      return;
    }
    const prompt = draft.slice(0, 2000);
    if (prompt === node.prompt) {
      setDrafts({});
      return;
    }
    applyGraph(patchNode(editor.graph, nodeId, { prompt }));
  };

  const edgeFieldBlur = (edgeId: string, field: 'branchKey' | 'label' | 'description'): void => {
    const edge = editor.graph.edges.find((entry) => entry.id === edgeId);
    if (edge === undefined) return;
    const draft = field === 'branchKey' ? drafts.branchKey : field === 'label' ? drafts.label : drafts.description;
    if (draft === undefined) return;
    if (field === 'branchKey') {
      const result = setEdgeBranchKey(editor.graph, edgeId, draft);
      if (!result.ok) {
        flash(branchKeyIssueText(result.issue, t));
        setDrafts({});
        return;
      }
      if (result.graph.edges.find((entry) => entry.id === edgeId)?.branchKey === edge.branchKey) {
        setDrafts({});
        return;
      }
      applyGraph(result.graph);
      return;
    }
    if (field === 'label') {
      const label = draft.slice(0, 40);
      if (label === (edge.label ?? '')) {
        setDrafts({});
        return;
      }
      applyGraph(patchEdge(editor.graph, edgeId, { label }));
      return;
    }
    const description = draft.slice(0, 200);
    if (description === (edge.description ?? '')) {
      setDrafts({});
      return;
    }
    applyGraph(patchEdge(editor.graph, edgeId, { description }));
  };

  const requestNodeTypeChange = (nodeId: string, type: FlowNodeType): void => {
    const graph = flushDrafts();
    const node = graph.nodes.find((entry) => entry.id === nodeId);
    if (node === undefined || node.type === type) return;
    // 会丢的东西：改为 end 时的全部出边 + 离开 agent 时的角色（§8.9 / §8.10）
    const removedEdges = type === 'end' ? graph.edges.filter((edge) => edge.from === nodeId).length : 0;
    const clearedRoles = type === 'agent' ? 0 : node.roles.length;
    if (removedEdges > 0 || clearedRoles > 0) {
      setConfirm({ kind: 'type', nodeId, type, affected: removedEdges });
      return;
    }
    applyGraph(changeNodeType(graph, nodeId, type).graph);
  };

  const confirmTypeChange = (nodeId: string, type: FlowNodeType): void => {
    const graph = flushDrafts();
    applyGraph(changeNodeType(graph, nodeId, type).graph);
  };

  // ———————— 边：默认出口 / 重连 / 就地编辑 ————————

  const setDefaultEdge = (edgeId: string): void => {
    const graph = flushDrafts();
    const edge = graph.edges.find((entry) => entry.id === edgeId);
    if (edge === undefined) return;
    applyGraph(setEdgeDefault(graph, edgeId));
    flash(t('flow.edge.defaultToast', { label: edge.label?.trim() || edge.branchKey }));
  };

  const startInlineEdit = (edgeId: string): void => {
    const edge = editor.graph.edges.find((entry) => entry.id === edgeId);
    if (edge === undefined) return;
    selectEdge(edgeId);
    setEditing({ edgeId, value: edge.label ?? '' });
  };

  const commitInlineEdit = (): void => {
    if (editing === null) return;
    const edge = editor.graph.edges.find((entry) => entry.id === editing.edgeId);
    const value = editing.value.slice(0, 40);
    setEditing(null);
    if (edge === undefined || value === (edge.label ?? '')) return;
    applyGraph(patchEdge(editor.graph, editing.edgeId, { label: value }));
  };

  // ———————— 校验 / 自动布局 / 保存（§8.3 / §8.13 / §8.16 / §8.17） ————————

  const validate = (): void => {
    // R3：先落草稿，再清「保存已阻止」/保存失败 banner，最后置「校验中…」
    //（否则 validating 会被 saveBlocked 的状态字盖住）
    const graph = flushDrafts();
    setSaveBlocked(false);
    setSaveError(null);
    setJustSaved(false);
    setEditor((prev) => ({ ...prev, phase: 'validating' }));
    const seq = editSeqRef.current;
    window.setTimeout(() => {
      // 校验期间图又被改了：丢弃旧结果，别把过期的 issue 贴回 banner
      if (seq !== editSeqRef.current) return;
      const issues = validateGraph(graph, enabledRoleIds);
      setEditor((prev) => ({ ...prev, issues, phase: 'ready' }));
      if (issues.length === 0) {
        flash(t('flow.validate.ok', { nodes: graph.nodes.length, edges: graph.edges.length }));
      }
    }, 0);
  };

  const runAutoLayout = (): void => {
    const graph = flushDrafts();
    if (graph.nodes.length < 2) return;
    const next = autoLayout(graph);
    applyGraph(next);
    fitTo(next.nodes);
  };

  const locateIssue = (issue: FlowIssue): void => {
    if (issue.edgeId !== undefined) {
      const edge = editor.graph.edges.find((entry) => entry.id === issue.edgeId);
      if (edge !== undefined) {
        selectEdge(edge.id);
        const from = editor.graph.nodes.find((node) => node.id === edge.from);
        const to = editor.graph.nodes.find((node) => node.id === edge.to);
        fitTo([from, to].filter((node): node is FlowNode => node !== undefined));
        return;
      }
    }
    if (issue.nodeId !== undefined) {
      const node = editor.graph.nodes.find((entry) => entry.id === issue.nodeId);
      if (node !== undefined) {
        selectNode(node.id);
        fitTo([node]);
      }
    }
  };

  const save = async (): Promise<void> => {
    if (editor.phase === 'saving') return;
    const target = flowPersistTarget({ mode, teamId, savedTeamId });
    if (target.action === 'blocked') return;
    // 面板里可能还有没失焦的草稿：保存前先落图（P1-2），否则存的是旧值
    const graph = flushDrafts();
    const check = flowSaveBlockers({ name: editor.name, graph, roleIds: enabledRoleIds, graphError: props.graphError });
    setNameMissing(check.nameMissing);
    if (check.nameMissing) {
      // 名称属于「还没填」而不是「图不合法」：聚焦 + 输入框红字 + toast，不挂「校验未通过」状态字
      nameRef.current?.focus();
      flash(t('flow.editor.nameMissing'));
      setEditor((prev) => ({ ...prev, phase: 'ready' }));
      return;
    }
    if (check.blocked) {
      setEditor((prev) => ({ ...prev, issues: check.issues, phase: 'ready' }));
      setSaveBlocked(true);
      return;
    }
    setEditor((prev) => ({ ...prev, phase: 'saving', issues: [], notice: null }));
    setSaveError(null);
    const draft = buildFlowDraft({
      name: editor.name,
      description: editor.description,
      prompt: editor.prompt,
      graph,
      storedKind: props.storedKind,
      teamKind: team?.kind,
    });
    const result =
      target.action === 'create'
        ? await props.api.createFlowTeam(draft)
        : await props.api.updateFlowTeam(target.id, draft);
    if (!result.ok) {
      setSaveError(classifyTaError(result.error));
      setSaveBlocked(true);
      setEditor((prev) => ({ ...prev, phase: 'error' }));
      return;
    }
    // P1-1：create 成功后记住回执 id，后续保存一律 PUT 同一 id（留驻不换模式也不重复建组）
    if (target.action === 'create') setSavedTeamId(flowRememberTeamId(savedTeamId, result.teamId));
    savedRef.current = {
      name: editor.name.trim(),
      description: editor.description,
      prompt: editor.prompt,
      signature: graphSignature(graph),
    };
    setEditor((prev) => ({
      ...prev,
      phase: 'ready',
      issues: [],
      notice: t('flow.editor.savedToast', {
        nodes: graph.nodes.length,
        edges: graph.edges.length,
        members: deriveRoleIds(graph).map(roleName).join('、') || '—',
      }),
    }));
    setSaveBlocked(false);
    setJustSaved(true);
    setDrafts({});
    props.onSaved();
  };

  const requestClose = (): void => {
    if (editor.phase === 'saving') return;
    if (dirty) {
      setConfirm({ kind: 'close' });
      return;
    }
    props.onClose();
  };

  // ———————— 全局键盘（§8.18） ————————

  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      // 节点自己的 onKeyDown 已经处理过（并 stopPropagation）：别再删第二次（P2-4）
      if (event.defaultPrevented) return;
      const modifier = event.ctrlKey || event.metaKey;
      if (modifier && (event.key === 's' || event.key === 'S')) {
        event.preventDefault();
        void save();
        return;
      }
      if (isTypingTarget(event.target)) {
        if (event.key === 'Escape') {
          setEditing(null);
          setAddMenu(null);
        }
        return;
      }
      if (modifier && (event.key === 'z' || event.key === 'Z')) {
        event.preventDefault();
        if (event.shiftKey) redo();
        else undo();
        return;
      }
      if (modifier && (event.key === 'y' || event.key === 'Y')) {
        event.preventDefault();
        redo();
        return;
      }
      if (event.key === 'Escape') {
        if (connect !== null) {
          setConnect(null);
          return;
        }
        if (contextMenu !== null) {
          closeContextMenu();
          return;
        }
        if (addMenu !== null) {
          setAddMenu(null);
          return;
        }
        if (multi.length > 0) {
          setMulti([]);
          return;
        }
        selectBackground();
        return;
      }
      if (event.key === 'Delete' || event.key === 'Backspace') {
        if (editor.selection !== null || multi.length > 0) {
          event.preventDefault();
          requestDeleteSelection();
        }
        return;
      }
      if (event.key === 'F2' && editor.selection !== null && editor.selection.kind === 'edge') {
        event.preventDefault();
        startInlineEdit(editor.selection.id);
        return;
      }
      if (event.key === 'Enter' && editor.selection !== null && editor.selection.kind === 'edge' && connect === null) {
        // 键盘等价路径：Enter 进入「重新连接」，方向键移指针 + Enter 落点（§8.18）
        event.preventDefault();
        startReconnect(editor.selection.id);
        return;
      }
      if (event.key === 'Enter' && connect !== null) {
        event.preventDefault();
        connectDrop(nodeAtPoint(editor.graph, connect.cursor) ?? connect.target);
        return;
      }
      if (event.key === '+' || event.key === '=') {
        event.preventDefault();
        zoomBy(1.1);
        return;
      }
      if (event.key === '-') {
        event.preventDefault();
        zoomBy(1 / 1.1);
        return;
      }
      if (event.key === '0') {
        event.preventDefault();
        zoomReset();
        return;
      }
      if (event.key.startsWith('Arrow') && connect !== null) {
        // 键盘连线：方向键移指针（Shift 加速），Enter 落点（§8.18）
        const step = event.shiftKey ? 40 : 8;
        const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0;
        const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0;
        if (dx === 0 && dy === 0) return;
        event.preventDefault();
        const cursor = { x: connect.cursor.x + dx, y: connect.cursor.y + dy };
        connectMove(cursor, nodeAtPoint(editor.graph, cursor));
        return;
      }
      if (event.key.startsWith('Arrow') && editor.selection !== null && editor.selection.kind === 'node') {
        const step = event.shiftKey ? 8 : 1;
        const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0;
        const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0;
        if (dx === 0 && dy === 0) return;
        event.preventDefault();
        const nodeId = editor.selection.id;
        const graph = flushDrafts();
        const node = graph.nodes.find((entry) => entry.id === nodeId);
        if (node === undefined) return;
        // 连续按键 300ms 内合并为一条历史（§8.18）
        const last = nudgeRef.current;
        const merge = last !== null && last.nodeId === nodeId && Date.now() - last.at < 300;
        nudgeRef.current = { nodeId, at: Date.now() };
        const nextPosition = { x: node.position.x + dx, y: node.position.y + dy };
        const next = moveNodes(graph, new Map([[nodeId, nextPosition]]));
        // 唯一写入口：连续按键 300ms 内合并为一条历史（§8.18）
        applyGraph(next, { record: !merge });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  // ———————— 渲染 ————————

  const marks = invalidMarks(editor.issues);
  const edgeIssues: Record<string, string[]> = {};
  for (const issue of editor.issues) {
    if (issue.edgeId === undefined) continue;
    const bucket = edgeIssues[issue.edgeId] ?? [];
    bucket.push(issue.code);
    edgeIssues[issue.edgeId] = bucket;
  }
  const canUndo = editor.history.past.length > 0;
  const canRedo = editor.history.future.length > 0;

  return (
    <div className="ta-flow-editor" data-mode={mode} data-compact={compact}>
      <FlowToolbarView
        t={t}
        name={editor.name}
        nameMissing={nameMissing}
        phase={editor.phase}
        saveBlocked={saveBlocked}
        justSaved={justSaved}
        connect={connect}
        graphBroken={graphBroken}
        canPersist={canPersist}
        canUndo={canUndo}
        canRedo={canRedo}
        canAutoLayout={editor.graph.nodes.length >= 2}
        zoom={editor.view.zoom}
        nodeCount={editor.graph.nodes.length}
        edgeCount={editor.graph.edges.length}
        nameInputRef={nameRef}
        onBack={requestClose}
        onNameChange={(value) => {
          setNameMissing(false);
          setEditor((prev) => ({ ...prev, name: value }));
        }}
        onSave={() => {
          void save();
        }}
        onUndo={undo}
        onRedo={redo}
        onValidate={validate}
        onAutoLayout={runAutoLayout}
        onZoomIn={() => zoomBy(1.1)}
        onZoomOut={() => zoomBy(1 / 1.1)}
        onZoomReset={zoomReset}
      />

      {editor.issues.length > 0 && <FlowBannerView t={t} issues={editor.issues} onLocate={locateIssue} />}

      {saveError !== null && (
        <div className="ta-flow-banner" data-kind="save-error">
          <p className="ta-flow-banner-title">{t('flow.editor.saveFailed')}</p>
          <ErrorBanner view={saveError} t={t} />
          <p className="ta-flow-banner-foot">{t('flow.editor.saveFailedHint')}</p>
        </div>
      )}

      <p className="ta-flow-help">{t('flow.connect.help')}</p>

      <div className="ta-flow-body">
        <FlowLibraryView t={t} graph={editor.graph} onAdd={addNodeAtCenter} />
        <FlowCanvas
          t={t}
          graph={editor.graph}
          selection={editor.selection}
          multi={multi}
          connect={connect}
          marquee={marquee}
          view={editor.view}
          invalidNodes={[...marks.nodes]}
          invalidEdges={[...marks.edges]}
          edgeIssues={edgeIssues}
          roleName={roleName}
          editingEdge={editing === null ? null : editing.edgeId}
          editingLabel={editing === null ? '' : editing.value}
          canvasRef={canvasRef}
          onZoom={zoomBy}
          onPan={panBy}
          onSelectNode={selectNode}
          onSelectEdge={selectEdge}
          onSelectBackground={selectBackground}
          onBeginNodeDrag={beginNodeDrag}
          onDragNodes={dragNodes}
          onEndNodeDrag={endNodeDrag}
          onMarqueeChange={setMarquee}
          onMarqueeEnd={marqueeEnd}
          onConnectStart={startConnect}
          onConnectMove={connectMove}
          onConnectDrop={connectDrop}
          onConnectCancel={() => setConnect(null)}
          onDoubleClickBackground={(event) => {
            const element = canvasRef.current;
            const rect = element === null ? null : element.getBoundingClientRect();
            const screen = {
              x: event.clientX - (rect === null ? 0 : rect.left),
              y: event.clientY - (rect === null ? 0 : rect.top),
            };
            setAddMenu({ x: screen.x, y: screen.y, world: screenToWorld(editor.view, screen.x, screen.y) });
          }}
          onEdgeDoubleClick={startInlineEdit}
          onEdgeHandleDown={startReconnect}
          onNodeKeyDown={(nodeId, event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              event.stopPropagation();
              selectNode(nodeId);
            } else if (event.key === 'Delete' || event.key === 'Backspace') {
              event.preventDefault();
              event.stopPropagation();
              // R2：节点聚焦 ≠ 单选——多选态下 Delete 必须走批量删除（§8.15）
              if (multi.length > 1) requestDeleteSelection();
              else requestDeleteNode(nodeId);
            }
          }}
          onInlineLabelChange={(value) => setEditing((prev) => (prev === null ? prev : { ...prev, value }))}
          onInlineLabelCommit={commitInlineEdit}
          onInlineLabelCancel={() => setEditing(null)}
          addMenu={addMenu === null ? null : { x: addMenu.x, y: addMenu.y }}
          onAddMenuPick={addNodeAtMenu}
          onDropNode={addNodeAt}
          contextMenu={contextMenu}
          onContextMenu={openContextMenu}
          onContextMenuClose={closeContextMenu}
          contextMenuSubOpen={contextSubOpen}
          onContextMenuSubOpen={setContextSubOpen}
          onContextMenuDelete={contextDelete}
          onContextMenuCopy={contextCopy}
          onContextMenuPaste={contextPaste}
          onContextMenuAddNode={contextAddNode}
          clipboardReady={clipboard !== null && clipboard.nodes.length > 0}
          nodeLimitReached={editor.graph.nodes.length >= FLOW_NODE_LIMIT}
        />
        <FlowInspectorView
          t={t}
          graph={editor.graph}
          roles={props.roles}
          name={editor.name}
          description={editor.description}
          prompt={editor.prompt}
          selection={editor.selection}
          multi={multi}
          drafts={drafts}
          usedByRooms={props.usedByRooms ?? 0}
          compact={compact}
          onGroupChange={(field, value) =>
            setEditor((prev) =>
              field === 'name'
                ? { ...prev, name: value }
                : field === 'description'
                  ? { ...prev, description: value }
                  : { ...prev, prompt: value },
            )
          }
          onSelect={(selection) => {
            if (selection.kind === 'node') selectNode(selection.id);
            else selectEdge(selection.id);
          }}
          onNodeFieldChange={(_nodeId, field, value) =>
            setDrafts((prev) => (field === 'title' ? { ...prev, title: value } : { ...prev, prompt: value }))
          }
          onNodeFieldBlur={nodeFieldBlur}
          onNodeTypeChange={requestNodeTypeChange}
          onNodeRoleAdd={(nodeId, roleId) => applyGraph(addNodeRole(flushDrafts(), nodeId, roleId))}
          onNodeRoleRemove={(nodeId, roleId) => applyGraph(removeNodeRole(flushDrafts(), nodeId, roleId))}
          onNodeRoleKeepSession={(nodeId, roleId, keepSession) =>
            applyGraph(setNodeRoleKeepSession(flushDrafts(), nodeId, roleId, keepSession))
          }
          onNodeOutletAdd={(nodeId, targetId) => {
            const result = connectNodes(flushDrafts(), nodeId, targetId);
            if (!result.ok) {
              flash(rejectionText(result, t));
              return;
            }
            applyGraph(result.graph);
            setEditor((prev) => ({ ...prev, selection: { kind: 'edge', id: result.edge.id } }));
          }}
          onNodeDelete={requestDeleteNode}
          onMultiDelete={() => removeNodes(multi)}
          onEdgeFieldChange={(_edgeId, field, value) =>
            setDrafts((prev) =>
              field === 'branchKey'
                ? { ...prev, branchKey: value }
                : field === 'label'
                  ? { ...prev, label: value }
                  : { ...prev, description: value },
            )
          }
          onEdgeFieldBlur={edgeFieldBlur}
          onEdgeSetDefault={setDefaultEdge}
          onEdgeReconnect={startReconnect}
          onEdgeDelete={removeEdge}
        />
      </div>

      {editor.notice !== null && (
        <div className="ta-flow-toast" role="status">
          {editor.notice}
        </div>
      )}

      {confirm !== null && (
        <ConfirmDialog
          title={
            confirm.kind === 'node'
              ? t('flow.node.delete')
              : confirm.kind === 'type'
                ? t('flow.node.changeType')
                : t('form.discard.title')
          }
          body={
            confirm.kind === 'node'
              ? t('flow.node.deleteConfirm', { title: confirm.title, count: confirm.edges })
              : confirm.kind === 'type'
                ? t('flow.node.typeChangeConfirm', { count: confirm.affected })
                : t('form.discard.body')
          }
          confirmLabel={
            confirm.kind === 'close'
              ? t('form.discard.confirm')
              : confirm.kind === 'node'
                ? t('flow.node.delete')
                : t('flow.node.changeType')
          }
          cancelLabel={confirm.kind === 'close' ? t('form.discard.cancel') : t('form.cancel')}
          onConfirm={() => {
            const pending = confirm;
            setConfirm(null);
            if (pending.kind === 'close') {
              props.onClose();
              return;
            }
            if (pending.kind === 'node') {
              removeNodes([pending.nodeId]);
              return;
            }
            confirmTypeChange(pending.nodeId, pending.type);
          }}
          onCancel={() => setConfirm(null)}
        />
      )}
    </div>
  );
}

/**
 * 编辑器装载骨架（§7.1 / §7.4）：`GET /teams/:id` 在飞时整页占位（工具条条 + 画布块），
 * 避免先闪一个空画布再被真实图替换。
 */
export function FlowEditorSkeleton({ t }: { t: Translate }): React.ReactElement {
  return (
    <div className="ta-flow-skeleton" role="status" aria-busy="true" aria-label={t('flow.editor.loading')}>
      <div className="ta-flow-skeleton-bar" />
      <div className="ta-flow-skeleton-body" />
    </div>
  );
}
