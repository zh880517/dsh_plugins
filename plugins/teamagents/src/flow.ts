// 流程运行引擎（M28-2 / v1.14，开发案 §4.1–4.7 + §5 + §6.4；设计 §34.5）。
//
// 职责边界（一份实现，三处复用）：
// - **存储**：`rooms.flow_run`（FlowRun JSON，§2.5 字段逐字）的读改写；所有写走
//   `db.transaction()`，读改写同事务（§4.7）。
// - **纯逻辑**：`resolveBranch / nextNode / deriveStatus` 不碰数据库，单测可直接钉死规则。
// - **宿主能力**：`flow.ts` 自己不 import node:、不引 IdGen——派发（子代理拉起/续投）与
//   中断由 Host 经 `FlowDeps.dispatch / interrupt` 注入，时钟经 `FlowDeps.now` 注入；
//   system 播报统一走 `rooms.insertRoomMessage`（房内 seq 单调的唯一口径）。
//
// 核心口径（§4.5，2026-12-09 用户澄清）：**分支条件是一段自然语言**——节点 `prompt` +
// 每条出口的 `description`，由 Lead 读完后调 decide 选；没有 FLOW_BRANCH 约定、没有条件
// 求值器（成员在回复里写 `FLOW_BRANCH: pass` 也**不会**影响走向，见单测）。
//
// 引擎是**同步**的：`deps.dispatch` 只触发不等待（返回 Promise 时挂 `.catch` 记为失败结算）；
// 派发同步抛错同样计入 `failed` 并从 `pending` 移除——否则节点会永久卡死（§4.3-4）。
import {
  clearMemberSession,
  listRoles,
  parseFlowGraph,
  type FlowEdge,
  type FlowGraph,
  type FlowNode,
  type SqlDatabase,
  type SqlWriter,
} from './db.js';
import {
  insertRoomMessage,
  loadDispatchRoom,
  loadRoomFlowRow,
  type DispatchMember,
  type DispatchRoom,
} from './rooms.js';
import {
  FLOW_MAX_PARALLEL_DEFAULT,
  FLOW_MAX_PARALLEL_MAX,
  FLOW_MAX_PARALLEL_MIN,
  validateFlowGraph,
  type FlowIssue,
  type FlowRoleInfo,
} from './validation.js';

// ---- 类型（§6.4 / §2.5） ---------------------------------------------------------------

/** 节点执行八态（§9.2；存进 flow_run 以保证重启后状态条一致） */
export type NodeStatus =
  | 'idle'
  | 'waiting_dispatch'
  | 'running'
  | 'waiting_branch'
  | 'done'
  | 'retrying'
  | 'paused'
  | 'ended';

/** 八态词表（读路径归一用；未知值按 idle 处理，不炸读） */
const NODE_STATUSES: ReadonlySet<string> = new Set<NodeStatus>([
  'idle',
  'waiting_dispatch',
  'running',
  'waiting_branch',
  'done',
  'retrying',
  'paused',
  'ended',
]);

/** 结束原因（end-node = 走到结束节点；stopped = Lead 手动停止；broken-graph = 预留） */
export type FlowEndReason = 'end-node' | 'stopped' | 'broken-graph';

/**
 * 暂停原因分类（v1.16 / W1）：
 * - `member-failure` / `lost-members`：成员派发或执行失败、或对账发现失联，可由 `flow_run retry` 恢复；
 * - `graph`：坏图 / 无默认出口 / 当前节点不在图里等结构问题，不可 retry（stop 后重新 start）。
 * 旧 run 没有该字段 → 读成 null，按不可 retry 处理。
 */
export type FlowPauseKind = 'member-failure' | 'lost-members' | 'graph';

/** 失败详情来源（v1.16 / W1-W2）：派发抛错 / 成员结算失败 / 对账发现失联 */
export type FlowFailureKind = 'dispatch' | 'member' | 'lost';

/** 本次运行中当前节点的失败详情（内部用；不进入 RoomFlowView） */
export interface FlowFailure {
  nodeId: string;
  roleId: string;
  roleName: string;
  kind: FlowFailureKind;
  message: string;
  ts: string;
}

/**
 * 房间运行态（开发案 §2.5，**字段逐字**）。存 `rooms.flow_run`（JSON）；`''` = 未开始。
 * `pending` 是并行结算的唯一依据：只有它包含的 roleId 的结算事件才会推进流程。
 */
export interface FlowRun {
  version: 1;
  task: string;
  status: NodeStatus;
  nodeId: string | null;
  nodeStartedAt: string | null;
  startedAt: string;
  endedAt: string | null;
  endReason: FlowEndReason | null;
  tasks: Record<string, string>;
  /**
   * 已派发、尚未结算的角色（v1.16 / W3）：`pending` 只装真正已派发的角色；
   * 超过 `maxParallel` 的同节点角色进 `queued`，等前面角色成功结算后按顺序补位。
   * 旧 run 无该字段 → 读成 []（`pending` 视为全部已派发，不重新派发）。
   */
  queued?: string[];
  pending: string[];
  settled: string[];
  failed: string[];
  /**
   * 历史失败节点（M28-7 / §9.4 的 `!` 数据源）：某角色结算 `ok=false` 时把**当前节点 id**
   * 追加（去重）。`failed` 是角色 id 且每次进节点清空——历史失败节点要靠这份才标得出来。
   * `start` 时清空；旧 run 读成 `[]`。
   */
  failedNodes: string[];
  visitCounts: Record<string, number>;
  visitOrder: string[];
  loopCount: number;
  branchKeys: string[] | null;
  branch: string | null;
  /**
   * 暂停原因摘要（M28-7 / §9.2「paused … tooltip 原因」）：`pauseFlow` 时写入，`start` 时清空；
   * 旧 run / 非暂停态读成 `null`（回退状态词文案）。
   */
  pauseReason: string | null;
  /** 暂停原因分类（v1.16 / W1）；旧 run 读成 null（不可 retry） */
  pauseKind?: FlowPauseKind | null;
  /** 本次运行当前节点的失败详情（v1.16 / W1-W2）；旧 run 读成 []，进入节点/retry/新 run 时清空 */
  failures?: FlowFailure[];
}

/** 状态条角色 chip 行（§6.4；`memberStatus` 原样透出，含 'reset'） */
export interface RoomFlowRole {
  roleId: string;
  name: string;
  keepSession: boolean;
  memberStatus: string;
}

/** 状态条分支 chip 行（§6.4） */
export interface RoomFlowBranch {
  key: string;
  label: string | null;
  description: string | null;
  isDefault: boolean;
}

/** 本节点内每个角色最后一条产出（§6.4；截断 2000 字） */
export interface RoomFlowOutput {
  roleName: string;
  content: string;
  ts: string;
}

/** 轨道数据源（§6.4 / §9.1：只给 id + title，不下发整张图） */
export interface RoomFlowNode {
  id: string;
  title: string;
}

/** 房间流程视图（Host → Client，§6.4 逐字段）：普通组 `{kind:'plain'}`，流程组见下 */
export type RoomFlowView =
  | { kind: 'plain' }
  | {
      kind: 'flow';
      groupName: string;
      graphOk: boolean;
      graphError: string | null;
      nodeId: string | null;
      nodeTitle: string | null;
      nodeIndex: number;
      nodeCount: number;
      nodeStatus: NodeStatus;
      nodeStartedAt: string | null;
      startedAt: string | null;
      endedAt: string | null;
      endReason: FlowEndReason | null;
      nodePrompt: string;
      roles: RoomFlowRole[];
      branches: RoomFlowBranch[];
      outputs: RoomFlowOutput[];
      nodeOrder: RoomFlowNode[];
      /**
       * 开始节点 id（M28-8 / v1.15.4）：开始节点由 `start` 直接跳过、引擎不会「进入」它，
       * `visitCounts` 里永远没有它；状态条据此在流程启动后把它画成已执行（见 ui/flow-status.ts）。
       * 可选：旧 Host 快照缺失时客户端按旧的 ○ 展示，不崩。
       */
      startNodeId?: string | null;
      visitCounts: Record<string, number>;
      loopCount: number;
      pending: boolean;
      task: string;
      /** 暂停原因摘要（`pauseReason`，null = 非暂停或旧 run；状态条 paused tooltip 用） */
      pauseReason: string | null;
      /** 历史失败节点 id（`failedNodes`；轨道 `!` 的契约字段，空数组 = 没有失败过） */
      failedNodes: string[];
    };

/**
 * 引擎回执视图（§4.1 `FlowSnapshot` / §6.2 工具回执的 `flow`）：与房间视图**同构**，
 * 只多一个可选 `note`——decide 走到默认出口（未知/空/'default'）时的一句说明，
 * M28-3 的工具层把它提到回执顶层 `note`（§6.2 契约），房间视图不受影响。
 */
export type FlowSnapshot = RoomFlowView & { note?: string };

// ---- 错误（§6.2 错误码；三段式 code/summary/hint/state） --------------------------------

/** 流程运行面的可预期失败（code 集合见开发案 §6.2；工具层 M28-3 补齐其余码的出口） */
export type FlowErrorCode =
  | 'room-not-enabled'
  | 'not-flow-room'
  | 'graph-invalid'
  | 'run-active'
  | 'run-idle'
  | 'task-required'
  | 'run-not-waiting'
  | 'branch-unknown'
  | 'retry-unavailable'
  | 'interrupt-unavailable'
  | 'interrupt-failed';

/** 流程引擎失败：三段式在本层完整产出（summary/hint/state 都齐，工具层直接拼接） */
export class FlowError extends Error {
  constructor(
    readonly code: FlowErrorCode,
    readonly summary: string,
    readonly hint: string,
    readonly state: string,
  ) {
    super(summary);
    this.name = 'FlowError';
  }
}

/** FlowError → 完整三段式（工具/REST 错误出口共用） */
export function describeFlowError(error: FlowError): { summary: string; hint: string; state: string } {
  return { summary: error.summary, hint: error.hint, state: error.state };
}

// ---- 依赖（Host 注入） -----------------------------------------------------------------

/**
 * 引擎的外部能力：库、时钟、派发、中断。
 * - `dispatch` 只**触发**，引擎绝不 await（返回 Promise 时挂 .catch 记为失败结算）；
 * - `interrupt` 用于离开节点 / 停止时的在跑成员中断；缺失时退化为只清簿记。
 */
export interface FlowDeps {
  db: SqlWriter;
  now(): string;
  dispatch?(input: { roomId: string; roleId: string; roleName: string; task: string }): void | Promise<void>;
  interrupt?(input: { roomId: string; roleId: string }): void | Promise<void>;
}

// ---- 纯逻辑（§4.1：单测不碰 DB 就能覆盖全部规则） ---------------------------------------

/** 默认出口的固定分支键（与 I5 / ui/flow-logic.ts 的 DEFAULT_BRANCH_KEY 同值） */
export const DEFAULT_BRANCH_KEY = 'default';

/** 分支命中方式：key / label / 默认（显式或空）/ 未知 key 兜底默认 / 无出口 */
export type BranchMatch = 'key' | 'label' | 'default' | 'fallback-default' | 'none';

/** 分支解析结果：`edge === null` = 该节点没有可用出口（坏图，调用方按 paused 处理） */
export interface BranchResolution {
  edge: FlowEdge | null;
  matched: BranchMatch;
}

/** 某节点的出边（保持 `graph.edges` 顺序：默认边的判定与循环展示都依赖它） */
function outEdgesOf(graph: FlowGraph, nodeId: string): FlowEdge[] {
  return graph.edges.filter((edge) => edge.from === nodeId);
}

/** 节点的显示名（标题空 = 用 id；与校验层的 nodeLabel 同口径） */
function nodeLabel(node: { id: string; title: string }): string {
  const title = node.title.trim();
  return title === '' ? node.id : title;
}

/**
 * 分支解析（纯函数，§4.5 表）：
 * - 空 / `'default'` → 默认出口（`isDefault===true`，退化取 `branchKey==='default'`）；
 * - 命中 `branchKey` → 走该边；再命中 `label` → 走该边（label 不参与流程语义，只是别名）；
 * - 未知 key → 走默认出口（`fallback-default`，不报错、不暂停）+ 回执 note；
 * - 没有默认边 → `edge=null`（坏图）。
 * 匹配**只做精确等值**（key 先、label 后），不忽略大小写：同源 `pass` / `PASS` 可共存时
 * 行为必须确定且可预期（Lead 传什么就走什么，不猜）。
 */
export function resolveBranch(graph: FlowGraph, nodeId: string, branch: string | null | undefined): BranchResolution {
  const edges = outEdgesOf(graph, nodeId);
  const defaultEdge = edges.find((edge) => edge.isDefault === true) ?? edges.find((edge) => edge.branchKey === DEFAULT_BRANCH_KEY) ?? null;
  const wanted = typeof branch === 'string' ? branch.trim() : '';
  if (wanted === '' || wanted === DEFAULT_BRANCH_KEY) return { edge: defaultEdge, matched: 'default' };
  const byKey = edges.find((edge) => edge.branchKey === wanted);
  if (byKey !== undefined) return { edge: byKey, matched: 'key' };
  const byLabel = edges.find((edge) => (edge.label ?? '').trim() === wanted);
  if (byLabel !== undefined) return { edge: byLabel, matched: 'label' };
  return { edge: defaultEdge, matched: defaultEdge === null ? 'none' : 'fallback-default' };
}

/** 下一节点解析结果：`ok=false` 的 reason 全部按坏图处理（paused，不抛异常） */
export type NextNodeResult =
  | { ok: true; node: FlowNode; edge: FlowEdge }
  | { ok: false; reason: 'node-not-found' | 'no-edge' | 'dangling-edge' };

/**
 * 从 `nodeId` 沿分支前进（纯函数）：
 * - 传分支键 = decide 语义（未知 key 走默认，§4.5）；
 * - 不传 = 自动前进语义（`start` 的后继、单出边自动推进）：优先默认出口，
 *   没有默认出口但有唯一出边时退化走它（正常图由 I3 保证有默认边，这里是脏图兜底）。
 */
export function nextNode(graph: FlowGraph, nodeId: string, branch?: string | null): NextNodeResult {
  const from = graph.nodes.find((node) => node.id === nodeId);
  if (from === undefined) return { ok: false, reason: 'node-not-found' };
  const explicit = branch !== undefined && branch !== null;
  let edge = resolveBranch(graph, nodeId, branch ?? null).edge;
  if (edge === null && !explicit) {
    const edges = outEdgesOf(graph, nodeId);
    edge = edges.length === 1 ? edges[0]! : null;
  }
  if (edge === null) return { ok: false, reason: 'no-edge' };
  const target = graph.nodes.find((node) => node.id === edge.to);
  if (target === undefined) return { ok: false, reason: 'dangling-edge' };
  return { ok: true, node: target, edge };
}

/**
 * 状态推导（纯函数）：把「存储态 + 图」归一成状态条的八态。
 * - 无 run → `idle`；`ended` 是终态（记录保留到 disable / 新 start，坏图也不改）；
 * - 图快照解析不出来 / 当前节点已不在图里 → `paused`（坏图降级，§4.2 末两行）；
 * - 存储态 `running` 且当前节点 `visitCounts > 1` → **`retrying`**（回边重跑，§9.2 八态里
 *   唯一「由引擎派生而不落库」的状态：存储态仍写 `running`，状态条/回执看到的是 `retrying`）；
 * - 其余原样返回。
 */
export function deriveStatus(run: FlowRun | null, graph: FlowGraph | null): NodeStatus {
  if (run === null) return 'idle';
  if (run.status === 'ended') return 'ended';
  if (graph === null) return 'paused';
  if (run.nodeId === null) return run.status === 'idle' ? 'idle' : 'paused';
  if (!graph.nodes.some((node) => node.id === run.nodeId)) return 'paused';
  if (run.status === 'running' && (run.visitCounts[run.nodeId] ?? 0) > 1) return 'retrying';
  return run.status;
}

/** 八态的中文标签（三段式 state 段 / 播报可读性；与 §9.2 文案同口径） */
const NODE_STATUS_TEXT: Readonly<Record<NodeStatus, string>> = {
  idle: '未开始',
  waiting_dispatch: '等待派发',
  running: '执行中',
  waiting_branch: '等待分支',
  done: '已完成',
  retrying: '重试中',
  paused: '已暂停',
  ended: '已结束',
};

/** 状态中文标签（未知值原样返回） */
function statusText(status: NodeStatus): string {
  return NODE_STATUS_TEXT[status] ?? status;
}

/**
 * 状态中文标签的公开只读出口（M28-3 / §6.5）：成员章程的「流程位置」段要用同一个词表，
 * 在这里导出而不是在 charter.ts 再抄一份——避免「未开始 / 空闲」这类双真源漂移。
 */
export function flowStatusLabel(status: NodeStatus): string {
  return statusText(status);
}

// ---- 存储读（§4.1 readFlowState） ------------------------------------------------------

/** 字符串数组归一（坏 JSON 里的脏值一律丢弃，不炸读） */
function stringArrayOf(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

/** 暂停分类归一（未知值按 null = 旧 run / 不可 retry） */
function pauseKindOf(value: unknown): FlowPauseKind | null {
  return value === 'member-failure' || value === 'lost-members' || value === 'graph' ? value : null;
}

/** 失败详情归一（只收形状完整的条目；旧 run 缺失 → []） */
function failuresOf(value: unknown): FlowFailure[] {
  if (!Array.isArray(value)) return [];
  const out: FlowFailure[] = [];
  for (const item of value) {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) continue;
    const row = item as Record<string, unknown>;
    if (typeof row.nodeId !== 'string' || typeof row.roleId !== 'string' || typeof row.roleName !== 'string') continue;
    if (row.kind !== 'dispatch' && row.kind !== 'member' && row.kind !== 'lost') continue;
    if (typeof row.message !== 'string' || typeof row.ts !== 'string') continue;
    out.push({
      nodeId: row.nodeId,
      roleId: row.roleId,
      roleName: row.roleName,
      kind: row.kind,
      message: row.message,
      ts: row.ts,
    });
  }
  return out;
}

/** `Record<string, number>` 归一 */
function countRecordOrEmpty(value: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const [key, count] of Object.entries(value as Record<string, unknown>)) {
    if (typeof count === 'number' && Number.isFinite(count)) out[key] = count;
  }
  return out;
}

/** `Record<string, string>` 归一 */
function textRecordOrEmpty(value: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const [key, text] of Object.entries(value as Record<string, unknown>)) {
    if (typeof text === 'string') out[key] = text;
  }
  return out;
}

/**
 * `rooms.flow_run` 原始值 → FlowRun（`''` / 坏 JSON / 形状不符 → null，读路径不崩）。
 * 缺字段按空值补齐（升级前写入的旧记录也能读）。
 */
function parseFlowRun(raw: string): FlowRun | null {
  if (raw === '') return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const row = parsed as Record<string, unknown>;
  const status = typeof row.status === 'string' && NODE_STATUSES.has(row.status) ? (row.status as NodeStatus) : 'idle';
  const endReason =
    row.endReason === 'end-node' || row.endReason === 'stopped' || row.endReason === 'broken-graph' ? row.endReason : null;
  return {
    version: 1,
    task: typeof row.task === 'string' ? row.task : '',
    status,
    nodeId: typeof row.nodeId === 'string' ? row.nodeId : null,
    nodeStartedAt: typeof row.nodeStartedAt === 'string' ? row.nodeStartedAt : null,
    startedAt: typeof row.startedAt === 'string' ? row.startedAt : '',
    endedAt: typeof row.endedAt === 'string' ? row.endedAt : null,
    endReason,
    tasks: textRecordOrEmpty(row.tasks),
    queued: stringArrayOf(row.queued),
    pending: stringArrayOf(row.pending),
    settled: stringArrayOf(row.settled),
    failed: stringArrayOf(row.failed),
    visitCounts: countRecordOrEmpty(row.visitCounts),
    visitOrder: stringArrayOf(row.visitOrder),
    loopCount: typeof row.loopCount === 'number' && Number.isFinite(row.loopCount) ? row.loopCount : 0,
    branchKeys: Array.isArray(row.branchKeys) ? stringArrayOf(row.branchKeys) : null,
    branch: typeof row.branch === 'string' ? row.branch : null,
    // 旧 run（M28-6 及以前）没有这两个字段：读成 null / []，不整包降级
    pauseReason: typeof row.pauseReason === 'string' && row.pauseReason !== '' ? row.pauseReason : null,
    pauseKind: pauseKindOf(row.pauseKind),
    failures: failuresOf(row.failures),
    failedNodes: stringArrayOf(row.failedNodes),
  };
}

/** 读房间运行态（`''` / 坏 JSON = null = 未开始）；房间不存在也返回 null */
export function readFlowState(db: SqlDatabase, roomId: string): FlowRun | null {
  const row = loadRoomFlowRow(db, roomId);
  if (row === undefined) return null;
  return parseFlowRun(row.flowRun);
}

/** 写回运行态（调用方负责事务；`''` 不会被写——ended 记录要保留给状态条） */
function writeFlowRun(db: SqlWriter, roomId: string, run: FlowRun): void {
  db.prepare('UPDATE rooms SET flow_run = ? WHERE id = ?').run(JSON.stringify(run), roomId);
}

/** 角色库 → 校验/文案用的最小信息表（每次读图都现取：角色停用/删除立刻反映到 graphOk） */
function roleInfoMap(db: SqlDatabase): Map<string, FlowRoleInfo> {
  const map = new Map<string, FlowRoleInfo>();
  for (const role of listRoles(db)) map.set(role.id, { name: role.name, enabled: role.enabled });
  return map;
}

/** 图快照的只读体检结果（`graph===null` = 解析失败；`issues` 非空 = 校验失败） */
interface GraphCheck {
  graph: FlowGraph | null;
  issues: FlowIssue[];
}

/** 读 `rooms.flow_graph` 并跑一遍校验（≤40 节点，成本可忽略；§6.4 每次读取都重跑） */
function checkGraph(db: SqlDatabase, raw: string): GraphCheck {
  const graph = parseFlowGraph(raw);
  if (graph === null) return { graph: null, issues: [] };
  return { graph, issues: validateFlowGraph(graph, roleInfoMap(db)) };
}

/** graphError 摘要（§6.4：graphOk=false 时的原因摘要，不长于一行） */
function graphErrorOf(check: GraphCheck): string | null {
  if (check.graph === null) return '流程快照无法解析（按普通任务组运行）';
  if (check.issues.length === 0) return null;
  const head = check.issues
    .slice(0, 3)
    .map((issue) => issue.summary)
    .join('；');
  const rest = check.issues.length > 3 ? `；还有 ${check.issues.length - 3} 处` : '';
  return `流程还有 ${check.issues.length} 处不合法：${head}${rest}`;
}

/** 图状态串（三段式 state 段用） */
function graphStateOf(graph: FlowGraph | null, issues: readonly FlowIssue[]): string {
  if (graph === null) return '流程图快照无法解析。';
  const base = `当前 ${graph.nodes.length} 节点 · ${graph.edges.length} 边`;
  if (issues.length === 0) return `${base}，校验通过。`;
  return `${base} · ${issues.length} 处不合法：${issues
    .slice(0, 3)
    .map((issue) => issue.summary)
    .join('；')}${issues.length > 3 ? '…' : ''}`;
}

// ---- 快照（§4.1 flowSnapshot / §6.4） --------------------------------------------------

/** 本节点内每个角色最后一条 member 消息的截断上限（§4.5：避免 Lead 翻整段群聊） */
export const FLOW_OUTPUT_MAX_CHARS = 2000;

/** 房间成员行 → 快照角色行（`memberStatus` 原样透出，含 'reset'） */
function roleRowsOf(node: FlowNode | null, room: DispatchRoom | undefined): RoomFlowRole[] {
  if (node === null) return [];
  return node.roles.map((role) => {
    const member = room?.members.find((entry) => entry.roleId === role.roleId);
    return {
      roleId: role.roleId,
      name: member?.name ?? '',
      keepSession: role.keepSession === true,
      memberStatus: member?.memberStatus ?? 'not_started',
    };
  });
}

/** 当前节点出边 → 快照分支行（key/label/description/isDefault） */
function branchRowsOf(node: FlowNode | null, graph: FlowGraph | null): RoomFlowBranch[] {
  if (node === null || graph === null) return [];
  return outEdgesOf(graph, node.id).map((edge) => ({
    key: edge.branchKey,
    label: typeof edge.label === 'string' && edge.label.trim() !== '' ? edge.label.trim() : null,
    description: typeof edge.description === 'string' && edge.description.trim() !== '' ? edge.description.trim() : null,
    isDefault: edge.isDefault === true,
  }));
}

/**
 * 本节点开始后的成员产出（§4.5）：`room_messages` 里 `kind='member'` 且 `ts >= nodeStartedAt`，
 * 每个角色只取最后一条（按 roleId，退化按角色名），正文截断 2000 字，按 ts 升序返回。
 * 用 `>=`（不是 `>`）：进入节点与成员消息可能落在同一毫秒。
 */
function outputsOf(db: SqlDatabase, roomId: string, startedAt: string | null): RoomFlowOutput[] {
  if (startedAt === null) return [];
  const rows = db
    .prepare(
      "SELECT author_role_id, author_name, content, ts FROM room_messages WHERE room_id = ? AND kind = 'member' AND ts >= ? ORDER BY seq ASC",
    )
    .all(roomId, startedAt) as Array<{ author_role_id: string | null; author_name: string; content: string; ts: string }>;
  const lastByRole = new Map<string, RoomFlowOutput>();
  for (const row of rows) {
    const key = row.author_role_id ?? row.author_name;
    lastByRole.set(key, {
      roleName: row.author_name,
      content: row.content.length > FLOW_OUTPUT_MAX_CHARS ? row.content.slice(0, FLOW_OUTPUT_MAX_CHARS) : row.content,
      ts: row.ts,
    });
  }
  return [...lastByRole.values()].sort((left, right) => (left.ts < right.ts ? -1 : left.ts > right.ts ? 1 : 0));
}

/**
 * 房间流程视图（Host → Client 的唯一数据源，§6.4 逐字段）：
 * - `kind`：`rooms.flow_graph === ''` → plain（普通组与旧房间）；
 * - `graphOk`：**每次读取**都用快照图重跑 `validateFlowGraph`（≤40 节点，成本可忽略）；
 * - `nodeIndex` 是 `graph.nodes` 下标 + 1（不是进度百分比），`nodeId===null → 0`；
 * - `pending` 布尔 = `nodeStatus === 'waiting_branch'`；
 * - `outputs` 只给本节点开始后的消息（每角色最后一条）。
 */
export function flowSnapshot(db: SqlDatabase, roomId: string): RoomFlowView {
  const row = loadRoomFlowRow(db, roomId);
  if (row === undefined || row.flowGraph === '') return { kind: 'plain' };
  const check = checkGraph(db, row.flowGraph);
  const graph = check.graph;
  const run = parseFlowRun(row.flowRun);
  const graphOk = graph !== null && check.issues.length === 0;
  const nodeOrder: RoomFlowNode[] = (graph?.nodes ?? []).map((entry) => ({ id: entry.id, title: nodeLabel(entry) }));
  const node = run === null || graph === null ? null : currentNodeOf(graph, run);
  const nodeId = node?.id ?? run?.nodeId ?? null;
  const nodeIndex = nodeId === null || graph === null ? 0 : graph.nodes.findIndex((entry) => entry.id === nodeId) + 1;
  const nodeStatus = deriveStatus(run, graph);
  const room = loadDispatchRoom(db, roomId);
  return {
    kind: 'flow',
    groupName: row.teamName ?? '',
    graphOk,
    graphError: graphErrorOf(check),
    nodeId,
    nodeTitle: node === null ? null : nodeLabel(node),
    nodeIndex,
    nodeCount: graph?.nodes.length ?? 0,
    nodeStatus,
    nodeStartedAt: run?.nodeStartedAt ?? null,
    startedAt: run?.startedAt ?? null,
    endedAt: run?.endedAt ?? null,
    endReason: run?.endReason ?? null,
    nodePrompt: node?.prompt ?? '',
    roles: roleRowsOf(node, room),
    branches: branchRowsOf(node, graph),
    outputs: outputsOf(db, roomId, run?.nodeStartedAt ?? null),
    nodeOrder,
    startNodeId: graph?.nodes.find((node) => node.type === 'start')?.id ?? null,
    visitCounts: run?.visitCounts ?? {},
    loopCount: run?.loopCount ?? 0,
    pending: nodeStatus === 'waiting_branch',
    task: run?.task ?? '',
    pauseReason: run?.pauseReason ?? null,
    failedNodes: run?.failedNodes ?? [],
  };
}

/** 章程「流程位置」段的出口行（M28-3 / §6.5）：在 §6.4 的 branch 行上补出目标节点标题 */
export interface FlowExitView extends RoomFlowBranch {
  /** 目标节点的显示名（标题空 = 节点 id；目标不在图里 = 原样给边上的 to） */
  toTitle: string;
}

/** 章程「流程位置」段的数据（§6.5）：视图本身 + 每条出口的目标标题 */
export interface FlowPosition {
  view: Extract<RoomFlowView, { kind: 'flow' }>;
  exits: FlowExitView[];
}

/**
 * 成员章程「流程位置」段的数据源（M28-3 / §6.5，**只读**）：`flowSnapshot` + 当前节点出边的
 * 目标标题。§6.4 的 `branches` 只有 key/label/description/isDefault（客户端不需要目标节点），
 * 章程文案却要写「pass → 代码审查」，所以在同一份快照图上补一次（不新增存储、不改 §6.4 契约）。
 * 普通组 / 还没进入节点 / 图解析不出来 → null（章程零注入，与「仅 flow 房间且有 run」同口径）。
 */
export function flowPosition(db: SqlDatabase, roomId: string): FlowPosition | null {
  const view = flowSnapshot(db, roomId);
  if (view.kind !== 'flow' || view.nodeId === null) return null;
  const row = loadRoomFlowRow(db, roomId);
  const graph = row === undefined ? null : parseFlowGraph(row.flowGraph);
  if (graph === null) return null;
  const node = graph.nodes.find((entry) => entry.id === view.nodeId) ?? null;
  if (node === null) return null;
  const titles = new Map(graph.nodes.map((entry) => [entry.id, nodeLabel(entry)]));
  const edges = outEdgesOf(graph, node.id);
  // branches 与 edges 同源同序（都由 outEdgesOf 产出）：按下标补 toTitle，不复制一遍归一逻辑
  const exits = branchRowsOf(node, graph).map((branch, index) => {
    const to = edges[index]?.to ?? '';
    return { ...branch, toTitle: titles.get(to) ?? to };
  });
  return { view, exits };
}

// ---- 引擎内部 -------------------------------------------------------------------------

/** 进入节点的推进次数上限（脏图 / 全失败自环的护栏：超过即 paused，绝不死循环） */
const MAX_FLOW_ENTRIES = 64;

/** 失败消息摘要上限（写入 FlowRun.failures / pauseReason 的长度护栏） */
const FAILURE_MESSAGE_MAX = 500;

/** 节点并发上限（W3）：缺省 2，范围 1..20；脏值（绕过了形状校验的旧数据）回退缺省 */
function maxParallelOf(node: FlowNode): number {
  const value = node.maxParallel;
  if (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= FLOW_MAX_PARALLEL_MIN &&
    value <= FLOW_MAX_PARALLEL_MAX
  ) {
    return value;
  }
  return FLOW_MAX_PARALLEL_DEFAULT;
}

/** 节点角色去重（保持声明顺序；同一角色在一个节点里只派发一次） */
function nodeRoleIds(node: FlowNode): string[] {
  return node.roles.map((role) => role.roleId).filter((roleId, index, all) => all.indexOf(roleId) === index);
}

/** 旧 run 可能没有 queued 字段：统一按数组访问（不原地写坏读取路径） */
function queuedOf(run: FlowRun): string[] {
  if (!Array.isArray(run.queued)) run.queued = [];
  return run.queued;
}

/** 旧 run 可能没有 failures 字段：统一按数组访问 */
function failureListOf(run: FlowRun): FlowFailure[] {
  if (!Array.isArray(run.failures)) run.failures = [];
  return run.failures;
}

/** 失败来源的短标签（pauseReason 混排时用） */
const FAILURE_KIND_LABEL: Readonly<Record<FlowFailureKind, string>> = {
  dispatch: '派发失败',
  member: '执行失败',
  lost: '失联/已结束',
};

/** 无错误摘要时的保守占位（不伪造具体原因） */
function defaultFailureMessage(kind: FlowFailureKind): string {
  if (kind === 'dispatch') return '派发失败（未返回错误详情）';
  if (kind === 'lost') return '对账：成员失联/已结束';
  return '成员执行失败（未返回错误原因）';
}

/** 暂停原因里的一条失败明细 */
function failureDetailText(failure: FlowFailure, mixed: boolean): string {
  const message = failure.message.trim() === '' ? defaultFailureMessage(failure.kind) : failure.message;
  return mixed
    ? `${failure.roleName}（${FAILURE_KIND_LABEL[failure.kind]}：${message}）`
    : `${failure.roleName}（${message}）`;
}

/**
 * 失败暂停原因摘要（W1/W2）：角色名 + 最强可得的错误摘要；同一种来源合并措辞，
 * 混合来源逐条标注来源。queued 中尚未派发的角色也会说明，提示 retry 会一并重派。
 */
function failurePauseReason(node: FlowNode, failures: readonly FlowFailure[], queuedCount: number): string {
  const count = failures.length;
  const kinds = new Set(failures.map((failure) => failure.kind));
  const uniform = kinds.size === 1 ? failures[0]!.kind : null;
  const head =
    uniform === 'lost'
      ? `节点「${nodeLabel(node)}」对账发现 ${count} 个成员失联/已结束`
      : uniform === 'dispatch'
        ? `节点「${nodeLabel(node)}」有 ${count} 个角色派发失败`
        : uniform === 'member'
          ? `节点「${nodeLabel(node)}」有 ${count} 个角色执行失败`
          : `节点「${nodeLabel(node)}」有 ${count} 个角色失败`;
  const details = failures.map((failure) => failureDetailText(failure, uniform === null)).join('；');
  const queuedPart = queuedCount === 0 ? '' : `；另有 ${queuedCount} 个角色排队未派发，retry 会一并重派`;
  return `${head}：${details}${queuedPart}`;
}

/** 一次操作内待触发的派发（事务提交后统一触发；不在事务里调用外部派发通道） */
interface DispatchRequest {
  roleId: string;
  roleName: string;
  task: string;
}

/** 一次引擎操作的上下文（图 + 名册 + 待派发队列 + 推进计数） */
interface EngineCtx {
  deps: FlowDeps;
  roomId: string;
  graph: FlowGraph;
  room: DispatchRoom | undefined;
  dispatches: DispatchRequest[];
  entered: number;
  /**
   * 中断失败的播报队列（修复轮 F6-a）：宿主的 `interrupt` 副作用不会随事务回滚撤销，
   * 所以播报**不能**写在引擎事务里（回滚会连播报一起丢）。同步失败先入队，事务结束后
   * 由 {@link flushInterruptFailures} 统一落库；异步 reject 在提交后才到，直接落。
   */
  interruptFailures: string[];
  /** 队列是否已 flush（异步 reject 可能晚于 flush：此时直接落库，不再入队） */
  flushed: boolean;
  /** system 播报（房内 seq 单调；ts 用注入时钟） */
  post(content: string): void;
}

/** 建一次操作的上下文（名册读一次，供角色名/成员状态/keepSession 用） */
function createCtx(deps: FlowDeps, roomId: string, graph: FlowGraph): EngineCtx {
  const ctx: EngineCtx = {
    deps,
    roomId,
    graph,
    room: loadDispatchRoom(deps.db, roomId),
    dispatches: [],
    entered: 0,
    interruptFailures: [],
    flushed: false,
    post(content: string): void {
      insertRoomMessage(deps.db, {
        roomId,
        kind: 'system',
        authorRoleId: null,
        authorName: 'TeamAgents',
        content,
        ts: deps.now(),
        sourceSession: null,
        sourceSeq: null,
        meta: null,
      });
    },
  };
  return ctx;
}

/**
 * 中断失败播报的落点（修复轮 F6-a）：事务未结束 → 入队；已 flush（异步 reject 晚到）→
 * 直接安全落库。两条路径共用 `postSystemMessageSafe`，文案与 `stopFlow` 一致。
 */
function reportInterruptFailure(ctx: EngineCtx, text: string): void {
  if (ctx.flushed) {
    postSystemMessageSafe(ctx.deps, ctx.roomId, text);
    return;
  }
  ctx.interruptFailures.push(text);
}

/** 事务结束后统一落中断失败播报（提交/回滚都一样：中断副作用已经发生，播报不能丢） */
function flushInterruptFailures(ctx: EngineCtx): void {
  for (const text of ctx.interruptFailures.splice(0)) postSystemMessageSafe(ctx.deps, ctx.roomId, text);
  ctx.flushed = true;
}

/** 名册成员行（角色不在名册 = undefined；引擎不因脏角色 id 抛错） */
function memberOf(ctx: EngineCtx, roleId: string): DispatchMember | undefined {
  return ctx.room?.members.find((member) => member.roleId === roleId);
}

/** 已进入节点的总次数（「进入第 N 步」的 N：执行步数，不是图中序号） */
function stepsOf(run: FlowRun): number {
  return Object.values(run.visitCounts).reduce((sum, count) => sum + count, 0);
}

/** 分支单行文案：`pass · 通过（「测试全绿」）（默认）`（播报与派发任务共用） */
function branchLine(edges: readonly FlowEdge[]): string {
  if (edges.length === 0) return '（无出口）';
  return edges
    .map((edge) => {
      const label = typeof edge.label === 'string' && edge.label.trim() !== '' ? ` · ${edge.label.trim()}` : '';
      const description =
        typeof edge.description === 'string' && edge.description.trim() !== '' ? `（${edge.description.trim()}）` : '';
      const flag = edge.isDefault === true ? '（默认）' : '';
      return `${edge.branchKey}${label}${description}${flag}`;
    })
    .join(' / ');
}

/**
 * 进入节点时写给角色的任务文本（§4.3-2）：节点 `prompt` + 节点标题 + 出口说明
 * （`key` + label + description + 默认标记）。同时落 `flow_run.tasks[nodeId]`，
 * 并通过 `flowSnapshot().nodePrompt / branches` 回给 Lead。
 */
function buildNodeTask(node: FlowNode, edges: readonly FlowEdge[]): string {
  const prompt = node.prompt.trim();
  const lines = [
    prompt === '' ? '（本节点未写提示词）' : prompt,
    '',
    `节点：${nodeLabel(node)}`,
    node.type === 'decision'
      ? `本步不派发角色（判断节点），有 ${edges.length} 条出口：${branchLine(edges)}`
      : `本步有 ${edges.length} 条出口：${branchLine(edges)}`,
    '完成后如实汇报本步产出与结论；走哪条出口由 Lead 判断，不要自行推进流程。',
  ];
  return lines.join('\n');
}

/**
 * 坏图/不可推进 → 暂停（§4.2：endReason 留空，播报一次「流程不可用」；原因摘要落 `pauseReason`）。
 * v1.16（W1）：结构类暂停写 `pauseKind='graph'`——不可 retry，需要修正后 stop 再 start。
 */
function pauseFlow(ctx: EngineCtx, run: FlowRun, reason: string): void {
  const first = run.status !== 'paused';
  run.status = 'paused';
  run.branchKeys = null;
  run.pauseReason = reason;
  run.pauseKind = 'graph';
  if (first) safePost(ctx, `流程不可用：${reason}；流程已暂停，不会再推进。`);
}

/**
 * 失败暂停（v1.16 / W1）：成员派发/执行失败或对账失联导致的暂停。
 * - 保留 `queued`（未派发角色）与 `failed`（失败角色），等 retry 一并重派；
 * - 进入 `paused` + `pauseKind=member-failure|lost-members`，原因为角色名 + 错误摘要；
 * - 群内 system 播报说明可用 `flow_run retry` 恢复（与 Lead 注入、status、tooltip 同源）。
 */
function pauseForFailures(ctx: EngineCtx, run: FlowRun, node: FlowNode): void {
  const recorded = failureListOf(run).filter((failure) => failure.nodeId === node.id);
  const persisted: FlowFailure[] =
    recorded.length > 0
      ? recorded
      : (run.failed ?? []).map((roleId) => ({
          nodeId: node.id,
          roleId,
          roleName: memberOf(ctx, roleId)?.name ?? roleId,
          kind: 'member',
          message: defaultFailureMessage('member'),
          ts: ctx.deps.now(),
        }));
  const kind: FlowPauseKind = persisted.some((failure) => failure.kind === 'lost') ? 'lost-members' : 'member-failure';
  const reason = failurePauseReason(node, persisted, queuedOf(run).length);
  const first = run.status !== 'paused';
  run.status = 'paused';
  run.branchKeys = null;
  run.pauseKind = kind;
  run.pauseReason = reason;
  if (first) {
    safePost(
      ctx,
      `流程已暂停：${reason}；修复根因后可调用 teamagents_flow_run({action:"retry"}) 重派失败/未完成角色。`,
    );
  }
}

/** 错误文本（中断失败播报用；非 Error 也给出可读串） */
function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * 中断失败的播报文案（M28-2 修复轮 / F6）：引擎层**无法确认**中断是否真正生效——只保证
 * 簿记按 reset/ended 收口。`interrupt-unavailable` 之类的预检留给工具层（M28-3）。
 */
function interruptFailureText(nameOrId: string, error: unknown): string {
  return `中断成员「${nameOrId}」失败：${errorText(error)}；已按重置处理，但该子会话可能仍在运行。`;
}

/** system 播报的**尽力而为**版本：播报失败绝不影响控制流（状态推进优先） */
function safePost(ctx: EngineCtx, content: string): void {
  try {
    ctx.post(content);
  } catch {
    // 播报失败（库异常等）不影响状态推进
  }
}

/**
 * 把一个中断调用收敛成「同步抛错会汇报、异步 reject 也会汇报」：
 * 中断失败**不改控制流**——调用方照样清簿记/推进；异步分支用同样的安全播报兜底。
 */
function runInterrupt(
  interrupt: (input: { roomId: string; roleId: string }) => void | Promise<void>,
  input: { roomId: string; roleId: string; name: string },
  report: (text: string) => void,
): void {
  try {
    const pending = interrupt({ roomId: input.roomId, roleId: input.roleId });
    if (pending !== undefined && typeof (pending as Promise<void>).catch === 'function') {
      void (pending as Promise<void>).catch((error) => report(interruptFailureText(input.name, error)));
    }
  } catch (error) {
    report(interruptFailureText(input.name, error));
  }
}

/**
 * 离开节点（§4.6）：对该节点 `roles` 逐个处理——
 * `keepSession=true` 保留 `child_session_id`（下次派发走 resume）；
 * `false` 的在跑先 `deps.interrupt`（尽力而为；失败落一条播报但**不改控制流**），
 * 再 `clearMemberSession`（child=NULL + reset）。
 * 未绑定本节点的角色一概不动；从未激活过的角色没有会话可清，跳过（不把「未激活」写成「已重置」）。
 */
function leaveNode(ctx: EngineCtx, node: FlowNode): void {
  for (const role of node.roles) {
    if (role.keepSession === true) continue;
    const member = memberOf(ctx, role.roleId);
    if (member !== undefined && member.childSessionId !== null && member.memberStatus === 'running' && ctx.deps.interrupt !== undefined) {
      runInterrupt(ctx.deps.interrupt, { roomId: ctx.roomId, roleId: role.roleId, name: member.name }, (text) =>
        reportInterruptFailure(ctx, text),
      );
    }
    if (member !== undefined && member.childSessionId === null && member.memberStatus === 'not_started') continue;
    clearMemberSession(ctx.deps.db, ctx.roomId, role.roleId);
  }
}

/**
 * 沿一条边前进：离开当前节点（keepSession）→ 记分支 → 回边计数（`loopCount`，只展示）→ 进入下一节点。
 * 目标节点不存在（悬空边）= 坏图 → paused。
 */
function advanceTo(ctx: EngineCtx, run: FlowRun, from: FlowNode, edge: FlowEdge | undefined): void {
  if (edge === undefined) {
    pauseFlow(ctx, run, `节点「${nodeLabel(from)}」没有可用出口`);
    return;
  }
  const target = ctx.graph.nodes.find((node) => node.id === edge.to);
  if (target === undefined) {
    pauseFlow(ctx, run, `连线指向的节点不存在（${edge.to}）`);
    return;
  }
  leaveNode(ctx, from);
  run.branch = edge.branchKey;
  // 回边计数（§2.5 loopCount「走回边次数」，只展示不限制）：目标节点在 visitOrder 里排在
  // 当前节点之前（或就是当前节点）= 往回走，计一次；首次访问与正向前进都不计。
  const fromIndex = run.visitOrder.indexOf(from.id);
  const toIndex = run.visitOrder.indexOf(target.id);
  if (toIndex >= 0 && toIndex <= fromIndex) run.loopCount += 1;
  enterNode(ctx, run, target);
}

/**
 * 节点全部结算（§4.2/§4.5）：
 * - 出边 = 1 → 瞬时 `done` 后自动前进（不需要 Lead 操作）；
 * - 出边 > 1 → `waiting_branch` + 播报「等待 Lead 选择分支：…」；
 * - 出边 = 0 / 边不可解析 → paused。
 */
function completeNode(ctx: EngineCtx, run: FlowRun, node: FlowNode): void {
  const edges = outEdgesOf(ctx.graph, node.id);
  if (edges.length === 0) {
    pauseFlow(ctx, run, `节点「${nodeLabel(node)}」没有出口`);
    return;
  }
  if (edges.length === 1) {
    run.status = 'done';
    advanceTo(ctx, run, node, edges[0]);
    return;
  }
  run.status = 'waiting_branch';
  run.branchKeys = edges.map((edge) => edge.branchKey);
  ctx.post(`等待 Lead 选择分支：${branchLine(edges)}`);
}

/**
 * 进入节点（§4.3）：写 nodeId/nodeStartedAt/状态/结算集合与任务文本，然后按类型分流——
 * - `end`：`ended` + `end-node` + 播报「流程结束 · 经过 N 个节点」；
 * - `decision`：不派发，直接 `waiting_branch` + 播报可选分支；
 * - `agent`：`pending=roles`，把派发请求压入队列（事务提交后并行触发），状态 `running`；
 * - `start`：正常不可能被进入（I2），防御式按单出边前进。
 */
function enterNode(ctx: EngineCtx, run: FlowRun, node: FlowNode): void {
  ctx.entered += 1;
  if (ctx.entered > MAX_FLOW_ENTRIES) {
    pauseFlow(ctx, run, `单次推进超过 ${MAX_FLOW_ENTRIES} 个节点（疑似回边与派发失败叠加）`);
    return;
  }
  const now = ctx.deps.now();
  run.nodeId = node.id;
  run.nodeStartedAt = now;
  run.queued = [];
  run.pending = [];
  run.settled = [];
  run.failed = [];
  run.failures = [];
  run.branchKeys = null;
  run.pauseKind = null;
  run.pauseReason = null;
  run.visitCounts[node.id] = (run.visitCounts[node.id] ?? 0) + 1;
  if (!run.visitOrder.includes(node.id)) run.visitOrder.push(node.id);
  const edges = outEdgesOf(ctx.graph, node.id);
  if (node.type === 'agent' || node.type === 'decision') run.tasks[node.id] = buildNodeTask(node, edges);
  const step = stepsOf(run);

  if (node.type === 'end') {
    run.status = 'ended';
    run.endReason = 'end-node';
    run.endedAt = now;
    ctx.post(`流程结束 · 经过 ${run.visitOrder.length} 个节点`);
    return;
  }
  if (node.type === 'decision') {
    run.status = 'waiting_branch';
    run.branchKeys = edges.map((edge) => edge.branchKey);
    ctx.post(`进入第 ${step} 步 · ${nodeLabel(node)} · 判断节点（不派发角色）；等待 Lead 选择分支：${branchLine(edges)}`);
    return;
  }
  if (node.type === 'agent') {
    ctx.post(`进入第 ${step} 步 · ${nodeLabel(node)}`);
    run.status = 'running';
    const roleIds = nodeRoleIds(node);
    const limit = maxParallelOf(node);
    // W3：同时最多派发 maxParallel 个角色，其余进 queued 等成功结算后按声明顺序补位。
    run.pending = roleIds.slice(0, limit);
    run.queued = roleIds.slice(limit);
    for (const roleId of run.pending) {
      ctx.dispatches.push({ roleId, roleName: memberOf(ctx, roleId)?.name ?? roleId, task: run.tasks[node.id] ?? '' });
    }
    if (run.pending.length === 0 && run.queued.length === 0) completeNode(ctx, run, node); // 脏图：agent 节点没有角色 → 立即结算
    return;
  }
  // start：I2 保证无入边（不会被进入）；脏图里被走到时按单出边前进，不抛异常
  advanceTo(ctx, run, node, edges[0]);
}

/**
 * 触发本次操作收集的派发（§4.3-3：**并行**、不等待）。
 * - 没有注入 `dispatch`（退化组合）→ 直接按派发失败结算，节点不会永久卡死；
 * - 同步抛错 → 按失败结算并记录错误文本（W2：进入 failures/pauseReason）；
 * - 返回 Promise → 挂 `.catch` 记为失败结算（成功结算由宿主 subagent/end 事件驱动）。
 * - 失败结算会等其它在跑成员结束后让节点进入失败暂停（W1），不会静默推进。
 */
function fireDispatches(ctx: EngineCtx): void {
  const requests = ctx.dispatches;
  ctx.dispatches = [];
  for (const request of requests) {
    const dispatch = ctx.deps.dispatch;
    if (dispatch === undefined) {
      settleFailed(ctx.deps, ctx.roomId, request.roleId, '流程引擎未注入派发通道');
      continue;
    }
    try {
      const pending = dispatch({ roomId: ctx.roomId, ...request });
      if (pending !== undefined && typeof (pending as Promise<void>).catch === 'function') {
        (pending as Promise<void>).catch((error) =>
          settleFailed(ctx.deps, ctx.roomId, request.roleId, errorText(error)),
        );
      }
    } catch (error) {
      settleFailed(ctx.deps, ctx.roomId, request.roleId, errorText(error));
    }
  }
}

/** 派发失败 = 一次失败结算（带错误文本；幂等：`pending` 不含该角色时 onMemberSettled 自行忽略） */
function settleFailed(deps: FlowDeps, roomId: string, roleId: string, reason: string): void {
  onMemberSettled(deps, { roomId, roleId, ok: false, reason, kind: 'dispatch' });
}

// ---- 引擎入口（§4.1） -----------------------------------------------------------------

/** 新建 run（每次 start 覆盖旧记录；§4.2：ended 记录也会被新 start 覆盖） */
function newRun(task: string, now: string): FlowRun {
  return {
    version: 1,
    task,
    status: 'waiting_dispatch',
    nodeId: null,
    nodeStartedAt: null,
    startedAt: now,
    endedAt: null,
    endReason: null,
    tasks: {},
    queued: [],
    pending: [],
    settled: [],
    failed: [],
    failedNodes: [],
    visitCounts: {},
    visitOrder: [],
    loopCount: 0,
    branchKeys: null,
    branch: null,
    pauseReason: null,
    pauseKind: null,
    failures: [],
  };
}

/** 房间 + 图 + 运行态的公共前置（start/decide/stop 共用；错误顺序：房间 > 模式 > 图） */
interface FlowTarget {
  row: NonNullable<ReturnType<typeof loadRoomFlowRow>>;
  check: GraphCheck;
}

/**
 * 图前置的要求（M28-2 修复轮）：
 * - `'valid'`（start）：图必须解析得出来 **且** `validateFlowGraph` 通过；
 * - `'parsable'`（decide / stop）：只要求解析得出非空图，**不跑校验**——图在运行中变坏
 *   （角色被停用、非默认边说明被删等）时仍要能推进或收尾，否则 run 会卡在 waiting_branch
 *   只剩 stop（死锁）。
 */
type GraphRequirement = 'valid' | 'parsable';

/** 读房间并体检图；普通组 / 坏图各自抛三段式（§6.2） */
function requireFlowRoom(deps: FlowDeps, roomId: string, requirement: GraphRequirement): FlowTarget {
  const db = deps.db;
  const row = loadRoomFlowRow(db, roomId);
  if (row === undefined) {
    throw new FlowError(
      'room-not-enabled',
      `会话 ${roomId} 未开启 TeamAgents 群聊`,
      '流程只能在已开启的房间上运行；先开启群聊（Flow 组或手选角色都可以）。',
      `会话 ${roomId} 没有房间行。`,
    );
  }
  if (row.flowGraph === '') {
    throw new FlowError(
      'not-flow-room',
      '本房间是普通任务组，没有流程图',
      '流程操作只对流程任务组（开启时按 flow 组开房）可用；普通任务组直接派发即可。',
      `房间 ${roomId} 的流程快照为空（普通任务组）。`,
    );
  }
  const check = checkGraph(db, row.flowGraph);
  if (check.graph === null) {
    throw new FlowError(
      'graph-invalid',
      '本房间的流程快照无法解析',
      '让用户在 TeamAgents 配置页修好流程图并重新开房（图在开房时快照进房间，改组不影响已开房间）。',
      graphStateOf(check.graph, check.issues),
    );
  }
  if (requirement === 'valid' && check.issues.length > 0) {
    throw new FlowError(
      'graph-invalid',
      `本房间的流程图有 ${check.issues.length} 处不合法`,
      '让用户在 TeamAgents 配置页修好流程图并重新开房（图在开房时快照进房间，改组不影响已开房间）。',
      graphStateOf(check.graph, check.issues),
    );
  }
  return { row, check };
}

/** 当前节点定位（读视图用；节点不存在 = null，由调用方按坏图处理） */
function currentNodeOf(graph: FlowGraph, run: FlowRun): FlowNode | null {
  if (run.nodeId === null) return null;
  return graph.nodes.find((node) => node.id === run.nodeId) ?? null;
}

/**
 * 开始流程（§4.2 start 行）：
 * 无 run / 已 ended 才允许；建 FlowRun → 进入 `start` 节点的**后继**（多条出边走默认边）→
 * `visitOrder=[节点]` → 播报「进入第 1 步 · X」→ 返回运行态快照。
 * 图必须存在且 `validateFlowGraph` 通过（这里不给「图变坏也能开」的口子）。
 * @throws FlowError room-not-enabled / not-flow-room / task-required / graph-invalid / run-active
 */
export function startFlow(deps: FlowDeps, input: { roomId: string; task: string }): FlowSnapshot {
  const roomId = input.roomId;
  const { check } = requireFlowRoom(deps, roomId, 'valid');
  const graph = check.graph!;
  const task = typeof input.task === 'string' ? input.task.trim() : '';
  if (task === '') {
    throw new FlowError(
      'task-required',
      'start 需要非空 task（本次任务描述）',
      'task 传一句话说明这一轮要完成什么（≤500 字）；它也是状态条与结束播报里的任务名。',
      '请求未被处理，流程未开始。',
    );
  }
  const ctx = createCtx(deps, roomId, graph);
  try {
    deps.db.transaction(() => {
      // 修复轮 F2：存在性判定与建 run 同事务（原来在事务外读，两个并发 start 都能过检 →
      // 后写者静默覆盖前者的 run）。这里读的是事务内的最新值，TOCTOU 消除，行为对外不变。
      const existing = readFlowState(deps.db, roomId);
      if (existing !== null && existing.status !== 'ended') {
        throw new FlowError(
          'run-active',
          `流程已在运行中（第 ${nodeStepText(graph, existing)}），不能重复开始`,
          '先等当前节点结算、用 teamagents_flow_run decide 推进；成员失败暂停时先 action:retry 重派，或 action:stop 结束这一轮再 start（结构问题不能 retry）。',
          runStateText(graph, existing),
        );
      }
      const fresh = newRun(task, deps.now());
      const startNode = graph.nodes.find((node) => node.type === 'start');
      if (startNode === undefined) {
        pauseFlow(ctx, fresh, '缺少开始节点');
      } else {
        const next = nextNode(graph, startNode.id, null);
        if (!next.ok) pauseFlow(ctx, fresh, `开始节点没有可用的后继（${next.reason}）`);
        else enterNode(ctx, fresh, next.node);
      }
      writeFlowRun(deps.db, roomId, fresh);
    })();
  } finally {
    // F6-a：中断失败播报在事务外落（回滚也不丢——宿主的 interrupt 副作用不会回滚）
    flushInterruptFailures(ctx);
  }
  fireDispatches(ctx);
  return flowSnapshot(deps.db, roomId);
}

/** 「第 i/N 步 · 节点」文案（三段式 state 段片段；nodeId 不在图里时给 id） */
function nodeStepText(graph: FlowGraph, run: FlowRun): string {
  if (run.nodeId === null) return '未进入节点';
  const index = graph.nodes.findIndex((node) => node.id === run.nodeId);
  const node = index >= 0 ? graph.nodes[index] : undefined;
  const title = node === undefined ? run.nodeId : nodeLabel(node);
  return `${index >= 0 ? index + 1 : 0}/${graph.nodes.length} 步 · ${title}`;
}

/** 运行态 → 三段式 state 段（decide/start 的误调提示用） */
function runStateText(graph: FlowGraph, run: FlowRun): string {
  return `当前${nodeStepText(graph, run)} · ${statusText(run.status)}（任务：${run.task === '' ? '未命名' : run.task}）。`;
}

/**
 * 选择分支（§4.5 decide 行）：
 * 命中 `branchKey` 或 `label` → 走该边；`reason` 落 system 播报；
 * 未知 / 空 / `'default'` → 走**默认出口** + 回执 `note`（不报错、不暂停）。
 * 图只要求**可解析**（不跑 `validateFlowGraph`）：图在运行中变坏（角色被停用等）仍能推进。
 * @throws FlowError room-not-enabled / not-flow-room / graph-invalid（解析不出）/ run-idle / run-not-waiting
 */
export function decideFlow(deps: FlowDeps, input: { roomId: string; branch: string; reason?: string }): FlowSnapshot {
  const roomId = input.roomId;
  const { check } = requireFlowRoom(deps, roomId, 'parsable');
  const graph = check.graph!;
  const state = readFlowState(deps.db, roomId);
  if (state === null) {
    throw new FlowError(
      'run-idle',
      '当前没有进行中的流程（还没 start）',
      '先 teamagents_flow_run action:start（task 传任务描述）开始这一轮流程。',
      '房间的 flow_run 为空（未开始）。',
    );
  }
  if (state.status !== 'waiting_branch') {
    throw new FlowError(
      'run-not-waiting',
      `当前流程不在等待分支（状态：${statusText(state.status)}）`,
      '只有节点全部结算（或判断节点）进入「等待分支」后才需要 decide；成员失败暂停时先 action:retry 重派，结构问题或收尾用 action:stop。',
      runStateText(graph, state),
    );
  }

  const ctx = createCtx(deps, roomId, graph);
  const branch = typeof input.branch === 'string' ? input.branch.trim() : '';
  const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
  let note: string | undefined;
  try {
    deps.db.transaction(() => {
      const run = readFlowState(deps.db, roomId);
      if (run === null) return;
      if (run.status !== 'waiting_branch') return; // 竞争兜底：已被 stop/结算推进
      const node = currentNodeOf(graph, run);
      if (node === null) {
        pauseFlow(ctx, run, '当前节点不在流程图里');
        writeFlowRun(deps.db, roomId, run);
        return;
      }
      const resolution = resolveBranch(graph, node.id, branch);
      const chosenEdge = resolution.edge;
      if (chosenEdge === null) {
        pauseFlow(ctx, run, `节点「${nodeLabel(node)}」没有默认出口，分支「${branch === '' ? '（空）' : branch}」无法解析`);
        writeFlowRun(deps.db, roomId, run);
        return;
      }
      const chosen = chosenEdge.branchKey;
      if (resolution.matched === 'default') {
        note = `未指定有效分支${branch === '' ? '（空）' : `（${branch}）`}，已走默认出口「${chosen}」`;
      } else if (resolution.matched === 'fallback-default') {
        note = `分支「${branch}」不在当前节点的出口里，已走默认出口「${chosen}」`;
      }
      const target = graph.nodes.find((entry) => entry.id === chosenEdge.to);
      ctx.post(
        `Lead 选择分支：${chosen}${target === undefined ? '' : ` → ${nodeLabel(target)}`}${
          reason === '' ? '' : ` · 原因：${reason}`
        }${note === undefined ? '' : ` · ${note}`}`,
      );
      advanceTo(ctx, run, node, chosenEdge);
      writeFlowRun(deps.db, roomId, run);
    })();
  } finally {
    // F6-a：中断失败播报在事务外落（回滚也不丢）
    flushInterruptFailures(ctx);
  }
  fireDispatches(ctx);
  const snapshot = flowSnapshot(deps.db, roomId);
  return note === undefined ? snapshot : { ...snapshot, note };
}

/** retry 不可用（三段式；state 段尽量给出当前运行态） */
function retryUnavailableError(graph: FlowGraph | null, run: FlowRun | null, summary: string): FlowError {
  return new FlowError(
    'retry-unavailable',
    summary,
    'flow_run retry 只用于成员派发/执行失败或对账失联造成的暂停；修正根因后重试。结构损坏（pauseKind=graph）或旧 run 请先 action:stop 结束，再 action:start 开新一轮。',
    graph !== null && run !== null ? runStateText(graph, run) : '当前没有可重试的流程运行。',
  );
}

/**
 * 重试失败暂停的流程（v1.16 / W1-W3）：只重派**当前节点尚未成功结算**的角色（失败 + 排队），
 * 不新建 run、不增加 `visitCounts` / 不改 `visitOrder`、保留已成功角色；清空本次失败详情与
 * 暂停原因，从 `failedNodes` 去掉当前节点；按节点 `maxParallel` 重新并发派发。
 * 前置：`status='paused'` 且 `pauseKind` 为 `member-failure` / `lost-members`，有 failed 或 queued。
 * @throws FlowError room-not-enabled / not-flow-room / graph-invalid / retry-unavailable
 */
export function retryFlow(deps: FlowDeps, input: { roomId: string }): FlowSnapshot {
  const roomId = input.roomId;
  const { check } = requireFlowRoom(deps, roomId, 'parsable');
  const graph = check.graph!;
  const state = readFlowState(deps.db, roomId);
  if (state === null) throw retryUnavailableError(graph, null, '当前没有可重试的流程（还没 start）');
  if (state.status !== 'paused') {
    throw retryUnavailableError(graph, state, `当前流程不在暂停态（状态：${statusText(state.status)}），没有可重试的失败`);
  }
  if (state.pauseKind !== 'member-failure' && state.pauseKind !== 'lost-members') {
    throw retryUnavailableError(
      graph,
      state,
      state.pauseKind === 'graph'
        ? '当前暂停是流程图/结构问题导致的，不能 retry；修正后 stop 再 start'
        : '当前暂停来自旧版本或未知原因（pauseKind 缺失），不能 retry；stop 后重新 start',
    );
  }
  if ((state.failed?.length ?? 0) === 0 && (state.queued?.length ?? 0) === 0) {
    throw retryUnavailableError(graph, state, '当前暂停没有失败或未派发的角色，无需 retry');
  }

  const ctx = createCtx(deps, roomId, graph);
  try {
    deps.db.transaction(() => {
      const run = readFlowState(deps.db, roomId);
      if (run === null) throw retryUnavailableError(graph, null, '当前没有可重试的流程（还没 start）');
      if (run.status !== 'paused') {
        throw retryUnavailableError(graph, run, `当前流程不在暂停态（状态：${statusText(run.status)}），没有可重试的失败`);
      }
      if (run.pauseKind !== 'member-failure' && run.pauseKind !== 'lost-members') {
        throw retryUnavailableError(graph, run, '当前暂停不是成员失败/失联导致的，不能 retry');
      }
      if ((run.failed?.length ?? 0) === 0 && (run.queued?.length ?? 0) === 0) {
        throw retryUnavailableError(graph, run, '当前暂停没有失败或未派发的角色，无需 retry');
      }
      const node = currentNodeOf(graph, run);
      if (node === null || node.type !== 'agent') {
        throw retryUnavailableError(graph, run, '当前节点不在流程图里或不是可派发角色的 Agent 节点，不能 retry');
      }
      const alreadySettled = new Set(run.settled);
      const requeue = nodeRoleIds(node).filter((roleId) => !alreadySettled.has(roleId));
      if (requeue.length === 0) throw retryUnavailableError(graph, run, '当前节点没有失败或未完成的角色，无需 retry');

      run.failed = [];
      run.failures = [];
      run.pending = [];
      run.queued = [];
      run.branchKeys = null;
      run.pauseKind = null;
      run.pauseReason = null;
      run.failedNodes = run.failedNodes.filter((nodeId) => nodeId !== node.id);
      run.status = 'running';
      if (typeof run.tasks[node.id] !== 'string') {
        run.tasks[node.id] = buildNodeTask(node, outEdgesOf(graph, node.id));
      }
      const limit = maxParallelOf(node);
      run.pending = requeue.slice(0, limit);
      run.queued = requeue.slice(limit);
      for (const roleId of run.pending) {
        ctx.dispatches.push({ roleId, roleName: memberOf(ctx, roleId)?.name ?? roleId, task: run.tasks[node.id] ?? '' });
      }
      ctx.post(
        `流程重试 · 节点「${nodeLabel(node)}」重派 ${requeue.length} 个角色（已成功角色不重派）：${requeue
          .map((roleId) => memberOf(ctx, roleId)?.name ?? roleId)
          .join('、')}`,
      );
      writeFlowRun(deps.db, roomId, run);
    })();
  } finally {
    flushInterruptFailures(ctx);
  }
  fireDispatches(ctx);
  return flowSnapshot(deps.db, roomId);
}

/**
 * 停止流程（§4.2 stop 行 / §4.6）：
 * `status='ended'` + `endReason='stopped'` + `endedAt`；`pending` 里的角色**一律**
 * 中断 + `clearMemberSession`（`keepSession=true` 也一样——run 已结束）。
 * 图只要求**可解析**（不跑校验）：图在运行中变坏也要能收尾。
 * @throws FlowError room-not-enabled / not-flow-room / graph-invalid（解析不出）/ run-idle
 */
export function stopFlow(deps: FlowDeps, input: { roomId: string }): FlowSnapshot {
  const roomId = input.roomId;
  requireFlowRoom(deps, roomId, 'parsable');
  const state = readFlowState(deps.db, roomId);
  if (state === null || state.status === 'ended') {
    throw new FlowError(
      'run-idle',
      state === null ? '当前没有进行中的流程（还没 start）' : '流程已经结束，没有可停止的运行',
      'start 之后才能 stop；要再跑一轮请先 action:start（会覆盖上一轮记录）。',
      state === null ? '房间的 flow_run 为空（未开始）。' : `上一轮结束原因：${state.endReason ?? '未知'}。`,
    );
  }

  // 中断在清 child 之前（宿主按 roleId 反查子会话；先清就查不到了）。尽力而为：
  // 失败落一条播报（F6），但**不改变控制流**——簿记仍按 ended + reset 收口。
  const room = loadDispatchRoom(deps.db, roomId);
  const nameOf = (roleId: string): string => room?.members.find((member) => member.roleId === roleId)?.name ?? roleId;
  // 典型路径下中断先于「流程已停止」播报，所以同步失败即时落；异步 reject 晚到时也走同一个
  // 安全播报（不缓冲——缓冲会在事务提交后就丢掉晚到的文本）。
  const report = (text: string): void => {
    postSystemMessageSafe(deps, roomId, text);
  };
  for (const roleId of state.pending) {
    const interrupt = deps.interrupt;
    if (interrupt === undefined) continue;
    runInterrupt(interrupt, { roomId, roleId, name: nameOf(roleId) }, report);
  }

  deps.db.transaction(() => {
    const run = readFlowState(deps.db, roomId);
    if (run === null || run.status === 'ended') return;
    const now = deps.now();
    for (const roleId of run.pending) clearMemberSession(deps.db, roomId, roleId);
    run.pending = [];
    run.queued = [];
    run.branchKeys = null;
    run.status = 'ended';
    run.endReason = 'stopped';
    run.endedAt = now;
    writeFlowRun(deps.db, roomId, run);
    insertRoomMessage(deps.db, {
      roomId,
      kind: 'system',
      authorRoleId: null,
      authorName: 'TeamAgents',
      content: `流程已停止 · 经过 ${run.visitOrder.length} 个节点`,
      ts: now,
      sourceSession: null,
      sourceSeq: null,
      meta: null,
    });
  })();
  return flowSnapshot(deps.db, roomId);
}

/** system 播报的独立安全版（事务外/异步分支用）：失败绝不外抛 */
function postSystemMessageSafe(deps: FlowDeps, roomId: string, content: string): void {
  try {
    insertRoomMessage(deps.db, {
      roomId,
      kind: 'system',
      authorRoleId: null,
      authorName: 'TeamAgents',
      content,
      ts: deps.now(),
      sourceSession: null,
      sourceSeq: null,
      meta: null,
    });
  } catch {
    // 播报失败不影响控制流
  }
}

/** 同步结算链的最大嵌套深度（见 onMemberSettled 的护栏说明） */
const MAX_SETTLE_DEPTH = 32;

/** 当前同步结算链深度（引擎全同步，等价于这条链的调用栈深度） */
let settleDepth = 0;

/**
 * 成员结算钩子（§4.4；宿主 subagent/end 折叠路径在 `applySubagentEnd` **之后**调用）：
 * - `pending` 不含该 roleId → 忽略（旧节点迟到事件 / 重复事件；天然幂等）；
 * - 成功：移除并记入 `settled`，按 W3 从 `queued` 补位；`pending`/`queued` 都空才完成节点；
 * - 失败（v1.16 / W1）：移除并记入 `failed` + `failures`，不再从 `queued` 补位；
 *   等 `pending` 里的在跑成员结算完，再进入 `paused`（可 retry），绝不静默推进；
 * - `reason` / `kind` 由派发失败（dispatch）、宿主成员结算（member）、对账失联（lost）传入。
 * 引擎同步、绝不向上抛（派发/中断的失败只影响簿记）。
 */
export function onMemberSettled(
  deps: FlowDeps,
  input: { roomId: string; roleId: string; ok: boolean; reason?: string; kind?: FlowFailureKind },
): void {
  // 同步闭环护栏：派发同步失败 + 回边会形成 settle → advance → dispatch(throw) → settle 的
  // 同步递归（脏图里可能无限），超过深度就在**最外层能落地的地方**把 run 暂停，绝不打爆调用栈。
  if (settleDepth >= MAX_SETTLE_DEPTH) {
    try {
      forcePauseRun(deps, input.roomId, '同步推进次数异常（派发失败与回边叠加）');
    } catch {
      // 兜底失败也不上抛：调用方是宿主生命周期路径
    }
    return;
  }
  settleDepth += 1;
  try {
    settleOnce(deps, input);
  } finally {
    settleDepth -= 1;
  }
}

/** 兜底暂停（护栏触发时用：不经引擎推进，只把 run 收口成 paused + 一条播报） */
function forcePauseRun(deps: FlowDeps, roomId: string, reason: string): void {
  const row = loadRoomFlowRow(deps.db, roomId);
  if (row === undefined || row.flowGraph === '') return;
  deps.db.transaction(() => {
    const run = readFlowState(deps.db, roomId);
    if (run === null || run.status === 'ended' || run.status === 'paused') return;
    const now = deps.now();
    run.status = 'paused';
    run.branchKeys = null;
    run.pauseReason = reason;
    run.pauseKind = 'graph';
    // 修复轮 F3：暂停即清空 pending——残留待结算项会让「已暂停」的 run 被迟到事件推进
    run.pending = [];
    run.queued = [];
    writeFlowRun(deps.db, roomId, run);
    insertRoomMessage(deps.db, {
      roomId,
      kind: 'system',
      authorRoleId: null,
      authorName: 'TeamAgents',
      content: `流程不可用：${reason}；流程已暂停，不会再推进。`,
      ts: now,
      sourceSession: null,
      sourceSeq: null,
      meta: null,
    });
  })();
}

/**
 * 从 `queued` 按顺序补位到 `pending`（并发不超过节点 `maxParallel`），并为新派发角色登记
 * 事务提交后的派发请求（W3）。只在没有失败角色时调用——有失败时不再派发新角色。
 */
function refillQueue(ctx: EngineCtx, run: FlowRun, node: FlowNode): void {
  const limit = maxParallelOf(node);
  const queued = queuedOf(run);
  while (run.pending.length < limit && queued.length > 0) {
    const roleId = queued.shift()!;
    if (run.pending.includes(roleId) || run.settled.includes(roleId) || run.failed.includes(roleId)) continue;
    run.pending.push(roleId);
    ctx.dispatches.push({ roleId, roleName: memberOf(ctx, roleId)?.name ?? roleId, task: run.tasks[node.id] ?? '' });
  }
}

/** 单次结算处理（onMemberSettled 的主体；护栏与测试用外层壳保证深度可回收） */
function settleOnce(
  deps: FlowDeps,
  input: { roomId: string; roleId: string; ok: boolean; reason?: string; kind?: FlowFailureKind },
): void {
  const roomId = input.roomId;
  const row = loadRoomFlowRow(deps.db, roomId);
  if (row === undefined || row.flowGraph === '') return;
  const state = readFlowState(deps.db, roomId);
  // 修复轮 F3：`paused` / `ended` 是结束态，迟到结算一律幂等忽略（不再改动 visitCounts/visitOrder）
  if (state === null || state.status === 'paused' || state.status === 'ended' || !state.pending.includes(input.roleId)) return;
  const check = checkGraph(deps.db, row.flowGraph);
  const graph = check.graph;
  const ctx = createCtx(deps, roomId, graph ?? { nodes: [], edges: [] });
  try {
    deps.db.transaction(() => {
      const run = readFlowState(deps.db, roomId);
      if (run === null || run.status === 'paused' || run.status === 'ended') return;
      if (!run.pending.includes(input.roleId)) return;
      run.pending = run.pending.filter((roleId) => roleId !== input.roleId);
      if (input.ok) {
        if (!run.settled.includes(input.roleId)) run.settled.push(input.roleId);
      } else {
        if (!run.failed.includes(input.roleId)) run.failed.push(input.roleId);
        // 历史失败节点（§9.4 的 `!`）：记**当前节点**（去重），`enterNode` 不清它——
        // 只有 `start` 建新 run 时才归零，这样推进到下一节点后失败仍标得出来。
        if (run.nodeId !== null && !run.failedNodes.includes(run.nodeId)) run.failedNodes.push(run.nodeId);
        const kind = input.kind ?? 'member';
        const rawReason = typeof input.reason === 'string' ? input.reason.trim() : '';
        const message = (rawReason === '' ? defaultFailureMessage(kind) : rawReason).slice(0, FAILURE_MESSAGE_MAX);
        failureListOf(run).push({
          nodeId: run.nodeId ?? '',
          roleId: input.roleId,
          roleName: memberOf(ctx, input.roleId)?.name ?? input.roleId,
          kind,
          message,
          ts: deps.now(),
        });
      }
      const node = graph === null ? null : currentNodeOf(graph, run);
      // 成功且没有失败角色时才补位；一旦有角色失败，queued 保留给 retry，不再派发新角色。
      if (input.ok && run.failed.length === 0 && node !== null) refillQueue(ctx, run, node);
      if (run.pending.length > 0) {
        writeFlowRun(deps.db, roomId, run);
        return;
      }
      if (graph === null || node === null) {
        pauseFlow(ctx, run, graph === null ? '流程快照无法解析' : '当前节点不在流程图里');
        writeFlowRun(deps.db, roomId, run);
        return;
      }
      if (run.failed.length > 0) {
        pauseForFailures(ctx, run, node);
        writeFlowRun(deps.db, roomId, run);
        return;
      }
      completeNode(ctx, run, node);
      writeFlowRun(deps.db, roomId, run);
    })();
  } finally {
    // F6-a：中断失败播报在事务外落（回滚也不丢）
    flushInterruptFailures(ctx);
  }
  fireDispatches(ctx);
}

// ---- 派发闸门（§5） -------------------------------------------------------------------

/** 闸门结果：放行（可带一次性播报）/ 拒绝（三段式 + code flow-locked） */
export type FlowGateResult =
  | { allowed: true; announce?: string }
  | { allowed: false; reason: 'flow-locked'; summary: string; hint: string; state: string };

/** 坏图放行时的播报文案（§5：进程内每个房间只播一次） */
const BROKEN_GRAPH_ANNOUNCE = '流程不可用，按普通组继续：本房间的流程图快照解析/校验未通过，派发不受流程节点限制。';

/**
 * 图合法但运行态指着一个图里没有的节点（防御态，正常不会出现）的播报文案（修复轮 F4）：
 * 与「快照解析/校验失败」区分开——这句说明的是**状态与图不一致**，不是图坏了。
 */
const RUN_GRAPH_MISMATCH_ANNOUNCE =
  '流程状态与流程图不一致（当前节点已不在图中），按普通组继续：派发不受流程节点限制。';

/** 已播报过流程异常的房间（进程内去重；插件重载后重置，最多再播一条） */
const announcedBrokenRooms = new Set<string>();

/** @internal 测试专用：重置「流程不可用」播报去重集合（M28-3 不依赖它） */
export function resetFlowAnnouncements(): void {
  announcedBrokenRooms.clear();
}

/**
 * 流程派发闸门（§5 的五段判定，顺序不可换）：
 * 1. `flow_graph === ''` → 放行（普通组 / 旧房间）；
 * 2. 图解析/校验失败 → 放行 + 一次性播报「流程不可用，按普通组继续」（进程内 Set 去重）；
 * 3. 无 run 或 run 已 `ended` → 放行（未开始 / 已结束，Lead 可自由派发）；
 * 4. 当前节点的 `roles` 含该 roleId → 放行；
 * 5. 否则拒绝 `flow-locked`（三段式见 §5 示例）。
 *
 * 只读（播报由调用方用返回的 `announce` 落库）；**只作用于 `teamagents_dispatch`**——
 * 用户 @（pre-step 路由）与成员 @（mention）走 `deliverToMember`，不受闸门限制（§5 末两条）。
 */
export function flowDispatchGate(db: SqlDatabase, roomId: string, roleId: string): FlowGateResult {
  const evaluation = evaluateGate(db, roomId, roleId);
  if (!evaluation.allowed) return evaluation;
  if (evaluation.announce === undefined) return { allowed: true };
  if (announcedBrokenRooms.has(roomId)) return { allowed: true };
  announcedBrokenRooms.add(roomId);
  return evaluation;
}

/** 闸门判定本体（不碰去重集合；`flowBypassNote` 与 `flowDispatchGate` 共用） */
function evaluateGate(db: SqlDatabase, roomId: string, roleId: string): FlowGateResult {
  const row = loadRoomFlowRow(db, roomId);
  if (row === undefined || row.flowGraph === '') return { allowed: true };
  const check = checkGraph(db, row.flowGraph);
  if (check.graph === null || check.issues.length > 0) return { allowed: true, announce: BROKEN_GRAPH_ANNOUNCE };
  const graph = check.graph;
  const run = parseFlowRun(row.flowRun);
  if (run === null || run.status === 'ended') return { allowed: true };
  const node = currentNodeOf(graph, run);
  if (node === null) return { allowed: true, announce: RUN_GRAPH_MISMATCH_ANNOUNCE };
  if (node.roles.some((role) => role.roleId === roleId)) return { allowed: true };

  const room = loadDispatchRoom(db, roomId);
  const nameOf = (id: string): string => room?.members.find((member) => member.roleId === id)?.name ?? id;
  const allowedNames = node.roles.map((role) => nameOf(role.roleId)).join('/');
  const index = graph.nodes.findIndex((entry) => entry.id === node.id);
  const groupName = row.teamName === null || row.teamName.trim() === '' ? '未命名任务组' : row.teamName.trim();
  return {
    allowed: false,
    reason: 'flow-locked',
    summary: `流程锁定：当前节点「${nodeLabel(node)}」只派发 ${allowedNames === '' ? '（无角色）' : allowedNames}`,
    hint: '等本节点结算，或让 Lead 用 teamagents_flow_run decide/stop 推进流程；要自由派发先结束流程。',
    state: `当前第 ${index + 1}/${graph.nodes.length} 步 · ${nodeLabel(node)} · ${statusText(run.status)}；房间：${groupName}（流程任务组）`,
  };
}

/**
 * 用户/成员 **@ 直达** 的流程锁定提示（§5 末条 / 设计 §34.5-9）：@ 不受闸门限制，但
 * 当闸门**本会拒绝**时落一条 system note，便于回溯「这条消息绕过了流程节点」。
 * 只读、无去重（每次 @ 都值得记一笔）；放行时返回 null。
 */
export function flowBypassNote(db: SqlDatabase, roomId: string, roleId: string): string | null {
  const evaluation = evaluateGate(db, roomId, roleId);
  if (evaluation.allowed) return null;
  return `用户直呼（流程锁定中）：${evaluation.summary.replace(/^流程锁定：/, '')}；本次按用户消息直接投递，不推进流程。`;
}
