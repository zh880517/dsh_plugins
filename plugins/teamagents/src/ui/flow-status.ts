// 房间顶部节点执行状态条的视图模型（M28-6 / 开发案 §9.1）：**纯函数**，不碰 DOM、不读时间源
// （`now` 由调用方给，1s tick 在 flow-status-bar.tsx 的 useElapsed 里）。测试直测本文件。
//
// 数据源只有一份：Host 的 `RoomFlowView`（src/flow.ts 的 §6.4 契约，随 state 轮进 RoomTracker 快照）。
// 状态条不自己算图、不存状态——八态、轨道、角色/分支 chips 全部从这一个结构推导。
//
// 三处「文档写了、契约里没有」的字段，这里按可得数据推导并在报告里登记：
// 1. `ended.visits`：§9.1 写 `visitOrder.length`（去重后节点数），但 `RoomFlowView` 没有
//    `visitOrder`。改由 `visitCounts` 里计数 > 0 的**轨道节点数**推导（`nodeOrder` 为空时退回
//    全部计数键）——两者语义相同且不受「同节点被删过」影响。
// 2. `failed`（§9.1「该节点在 failed 非空 → !」）：M28-7 起契约新增 `flow.failedNodes`（节点 id
//    列表，宿主在失败结算时落、跨节点保留），`!` 优先读它；字段缺失（旧快照）才退到「当前节点
//    有角色处于 error」——派发/结算失败会记进 `failed` 并让该角色落到 error，这是同一信号。
// 3. 计时：`elapsedMs` 只在 running/retrying 有值；`nodeStartedAt` 缺失/不可解析按 0（00:00）,
//    否则「执行中」会显示成空计时。
// M28-7 另补：`pauseReason`（§9.2「paused … tooltip 原因」的契约字段）随视图模型透出。
import type { NodeStatus, RoomFlowView } from '../flow.js';
import type { Translate } from './i18n.js';

/** 状态条底色/点色语义（§9.1 `tone`；具体 token 在 styles.tsx 的 flow-ui 段） */
export type FlowStatusTone = 'idle' | 'waiting' | 'running' | 'branch' | 'error' | 'paused' | 'done';

/** 轨道符号（§9.1 / §9.4）：未到 / 执行中 / 已完成 / 回边重试 / 出错 / 等待分支 */
export type FlowTrackSymbol = '○' | '◉' | '✓' | '↺' | '!' | '⏸';

/**
 * 轨道项配色语义（§11.3 末段）：`pending` 弱文字、`current` 主题蓝、`waiting` 灰、`done` 绿、
 * `loop` 紫、`error` 红、`paused` 琥珀。渲染层只认这七个词，token 只写在样式里。
 */
export type FlowTrackTone = 'pending' | 'current' | 'waiting' | 'done' | 'loop' | 'error' | 'paused';

/** 角色 chip 的点色（§9.5）：绿=工作中 / 灰=未激活或已重置 / 蓝=空闲 / 红=出错 / 灰勾=已结束 */
export type FlowRoleDot = 'running' | 'muted' | 'idle' | 'error' | 'done';

/** 角色 chip（§9.1 roles 行 + §9.5） */
export interface FlowStatusRole {
  name: string;
  keepSession: boolean;
  /** 归一到六态词表（未知值按 error，与 room-logic.parseRosterEntry 同口径） */
  memberStatus: string;
  dot: FlowRoleDot;
}

/** 分支 chip（§9.1 branches 行 + §9.6 / flow-ux §5.3）：只读，`label` 缺省用 key，
 *  默认出口用「默认」徽标；`description` 是 hover 里要显示的「这条出口什么情况走」。 */
export interface FlowStatusBranch {
  key: string;
  label: string;
  isDefault: boolean;
  /** 出口说明（§3.2 边属性；null = 没写，tooltip 回落到静态 hint） */
  description: string | null;
}

/** 轨道项（§9.1 track 行 + §9.4） */
export interface FlowStatusTrackItem {
  id: string;
  title: string;
  symbol: FlowTrackSymbol;
  tone: FlowTrackTone;
  /** `↺` 的回边次数（其它符号为 0） */
  count: number;
}

/** 状态条视图模型（§9.1 字段逐个照抄；plain 房间给 `visible:false` 的空壳） */
export interface FlowStatusVM {
  visible: boolean;
  graphOk: boolean;
  groupName: string;
  nodeTitle: string | null;
  index: number;
  total: number;
  status: NodeStatus;
  /** i18n 后的状态词（running 带 00:42 计时；retrying 带 (n/∞)） */
  statusText: string;
  tone: FlowStatusTone;
  elapsedMs: number | null;
  roles: FlowStatusRole[];
  branches: FlowStatusBranch[];
  track: FlowStatusTrackItem[];
  loopCount: number;
  ended: { reason: string; visits: number } | null;
  /** 暂停原因摘要（§9.2 paused tooltip；null = 非暂停 / 旧快照无该字段 → 回退状态词） */
  pauseReason: string | null;
}

/** 状态条「结束流程」的 IO 面（默认实现 room-api.createTaFlowApi；组件测试注入假件） */
export interface FlowStopApi {
  /** POST /teamagents/sessions/:id/flow-run {action:'stop'}（返回原始体，状态随 state 轮对齐） */
  stop(sessionId: string): Promise<unknown>;
}

/** 房间不是流程任务组（或快照缺失）时的空壳：状态条整块不渲染 */
export function emptyFlowStatus(): FlowStatusVM {
  return {
    visible: false,
    graphOk: false,
    groupName: '',
    nodeTitle: null,
    index: 0,
    total: 0,
    status: 'idle',
    statusText: '',
    tone: 'idle',
    elapsedMs: null,
    roles: [],
    branches: [],
    track: [],
    loopCount: 0,
    ended: null,
    pauseReason: null,
  };
}

/**
 * 计时格式：`mm:ss`（分钟不封顶，秒补零）。`null` / 负数 → `00:00`（§9.2「00:00 起补零」）。
 * 例：0 → `00:00`，65_000 → `01:05`，3_600_000 → `60:00`。
 */
export function formatElapsed(elapsedMs: number | null): string {
  const totalSeconds = elapsedMs === null || !Number.isFinite(elapsedMs) ? 0 : Math.max(0, Math.floor(elapsedMs / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

/** 八态 → tone（§9.2；retrying 与 running 同底色，点色由 `[data-status="retrying"]` 覆盖成主题蓝） */
const TONE_BY_STATUS: Readonly<Record<NodeStatus, FlowStatusTone>> = {
  idle: 'idle',
  waiting_dispatch: 'waiting',
  running: 'running',
  waiting_branch: 'branch',
  done: 'done',
  retrying: 'running',
  paused: 'paused',
  ended: 'done',
};

/** 成员状态六态词表（与 room-logic.MemberStatus 同词；未知值按 error） */
const MEMBER_STATUSES: ReadonlySet<string> = new Set(['not_started', 'reset', 'running', 'idle', 'ended', 'error']);

/** 成员状态 → chip 点色（§9.5：未激活/已重置共用灰点） */
const DOT_BY_MEMBER_STATUS: Readonly<Record<string, FlowRoleDot>> = {
  running: 'running',
  not_started: 'muted',
  reset: 'muted',
  idle: 'idle',
  ended: 'done',
  error: 'error',
};

/** 计数归一：非有限/负数 → 0（坏 JSON 不炸轨道） */
function visitCount(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * `ended.visits`（§9.1）：去重后的已访问节点数。`RoomFlowView` 没有 `visitOrder`，用
 * `visitCounts` 推导：优先只数**轨道上**的节点（`nodeOrder`，与状态条展示同口径），
 * `nodeOrder` 为空（图解析不出来时）退回全部计数键。
 */
export function countVisitedNodes(flow: RoomFlowView): number {
  if (flow.kind !== 'flow') return 0;
  const counts = flow.visitCounts ?? {};
  if (flow.nodeOrder.length === 0) {
    return Object.keys(counts).filter((id) => visitCount(counts[id]) > 0).length;
  }
  return flow.nodeOrder.filter((node) => visitCount(counts[node.id]) > 0).length;
}

/**
 * failed 节点（§9.1「该节点在 failed 非空 → !」）：M28-7 起契约字段是 `flow.failedNodes`
 * （宿主在失败结算时记当前节点、跨节点保留）——**优先**用它；字段缺失（旧快照 / 旧 Host）才退回
 * 「当前节点有角色处于 error」这条同源信号。两条都拿不到 → 空集。
 */
export function failedNodeIds(flow: RoomFlowView): ReadonlySet<string> {
  if (flow.kind !== 'flow') return new Set<string>();
  const raw: unknown = (flow as { failedNodes?: unknown }).failedNodes;
  if (Array.isArray(raw)) {
    const ids = new Set<string>();
    for (const item of raw) if (typeof item === 'string' && item !== '') ids.add(item);
    if (ids.size > 0) return ids;
  }
  if (flow.nodeId !== null && flow.roles.some((role) => role.memberStatus === 'error')) {
    return new Set<string>([flow.nodeId]);
  }
  return new Set<string>();
}

/** 角色行 → chip（§9.5）；未知 memberStatus 归一到 error（不丢行、不撒谎成「空闲」） */
export function roleChipOf(name: string, keepSession: boolean, memberStatus: string): FlowStatusRole {
  const status = MEMBER_STATUSES.has(memberStatus) ? memberStatus : 'error';
  return { name, keepSession, memberStatus: status, dot: DOT_BY_MEMBER_STATUS[status] ?? 'error' };
}

/** 分支行 → chip（§9.6）：`label` 缺省用分支键，默认出口另给「默认」徽标（样式层看 data-default）；
 *  `description` 原样带出给 hover（flow-ux §5.3：hover 显示该出口的分支说明）。 */
export function branchChipOf(
  key: string,
  label: string | null,
  description: string | null,
  isDefault: boolean,
  t: Translate,
): FlowStatusBranch {
  const text = label !== null && label !== '' ? label : isDefault ? t('flow.edge.defaultBadge') : key;
  return { key, label: text, isDefault, description };
}

/** 当前节点的计时基数（毫秒）；非 running/retrying → null */
function elapsedOf(flow: Extract<RoomFlowView, { kind: 'flow' }>, now: number): number | null {
  if (flow.nodeStatus !== 'running' && flow.nodeStatus !== 'retrying') return null;
  const started = flow.nodeStartedAt === null ? Number.NaN : Date.parse(flow.nodeStartedAt);
  if (Number.isNaN(started)) return 0; // 缺/坏时间戳：按 00:00 展示（不显示空计时或假时间）
  return Math.max(0, now - started);
}

/**
 * 状态词（§9.2 / §10）。`running` 的 `{time}` 由调用方给的 `elapsedMs` 插值；`retrying` 用
 * 回边次数（`(n/∞)`）；`ended` 区分手动停止与走到结束节点。坏图（`graphOk=false`）走
 * `flow.status.unavailable`，并把原因摘要插进 `{reason}`。
 */
function statusTextOf(
  status: NodeStatus,
  t: Translate,
  extras: { elapsedMs: number | null; retryCount: number; visits: number; endReason: string | null; graphOk: boolean; graphError: string | null },
): string {
  if (!extras.graphOk) return t('flow.status.unavailable', { reason: extras.graphError ?? '' });
  switch (status) {
    case 'idle':
      return t('flow.status.idle');
    case 'waiting_dispatch':
      return t('flow.status.waitingDispatch');
    case 'running':
      return t('flow.status.running', { time: formatElapsed(extras.elapsedMs) });
    case 'waiting_branch':
      return t('flow.status.waitingBranch');
    case 'done':
      return t('flow.status.done');
    case 'retrying':
      return t('flow.status.retrying', { count: extras.retryCount });
    case 'paused':
      return t('flow.status.paused');
    case 'ended':
      return extras.endReason === 'stopped'
        ? t('flow.status.endedStopped')
        : t('flow.status.ended', { count: extras.visits });
    default:
      // NodeStatus 是封闭联合；防御未来 Host 版本的未知值（旧客户端不显示空白条）
      return t('flow.status.idle');
  }
}

/**
 * 轨道推导（§9.1，按 `nodeOrder` 顺序）。优先级：
 * 出错 `!`（含已结束/手动停止的历史失败节点，不能被 `✓` 覆盖）→ 已结束 → 已访问 `✓` /
 * 未访问 `○`；非结束 → 当前卡住态 `⏸` → 当前重试 `↺n`（running + 访问次数 > 1）→ 当前节点
 * （running/waiting_dispatch 的 `◉`、done 的 `✓`）→ 已访问 `✓` → 未访问 `○`。
 *
 * v1.15.4 / §41 修订：
 * - **开始节点**：引擎从 start 的后继直接进入、永远不「进入」start，`visitCounts` 里没有它；
 *   流程已启动（`startedAt !== null`）后按已执行 `✓` 展示（`startNodeId` 由 Host 视图提供，
 *   旧快照缺字段时保持原样 ○）；
 * - **已执行的节点统一是 ✓**：非当前节点即使访问次数 > 1 也不再画成回边 `↺`（那是「回边重试」
 *   的语义，容易把已完成的节点误读成还在重试）；`↺` 只留给当前节点第二圈重跑；
 * - **执行次数**：`visitCounts > 1` 的节点头上始终带次数（`count = 访问次数`），不再只在 `↺`
 *   分支显示——已结束、等待分支/暂停、失败节点也会显示 `×n`。
 */
function trackOf(
  flow: Extract<RoomFlowView, { kind: 'flow' }>,
  failed: ReadonlySet<string>,
  retryCount: number,
): FlowStatusTrackItem[] {
  const counts = flow.visitCounts ?? {};
  const status = flow.nodeStatus;
  const started = flow.startedAt !== null;
  const startNodeId = typeof flow.startNodeId === 'string' ? flow.startNodeId : null;
  return flow.nodeOrder.map((node) => {
    const recorded = visitCount(counts[node.id]);
    // 开始节点没有 visitCount，但流程已启动即代表它已被经过（只影响轨道展示，不改进度计数）
    const visits = recorded > 0 ? recorded : started && startNodeId !== null && node.id === startNodeId ? 1 : 0;
    const repeat = visits > 1 ? visits : 0;
    const isCurrent = node.id === flow.nodeId;
    const base = { id: node.id, title: node.title };
    // 失败标记优先于结束态：否则手动停止/结束后 `failedNodes` 会被 ended 的 ✓ 掩盖，
    // 用户只看到「已结束」+ 全绿轨道，看不出哪个节点实际失败过（v1.15.5 / §42）。
    if (failed.has(node.id)) return { ...base, symbol: '!' as const, tone: 'error' as const, count: repeat };
    if (status === 'ended') {
      return visits > 0
        ? { ...base, symbol: '✓' as const, tone: 'done' as const, count: repeat }
        : { ...base, symbol: '○' as const, tone: 'pending' as const, count: 0 };
    }
    // 当前节点的「卡住」态优先：等待分支 / 暂停必须看得见（它们才是要人去处理的），
    // 即使这个节点是回边重跑的第二圈。
    if (isCurrent && (status === 'waiting_branch' || status === 'paused')) {
      return { ...base, symbol: '⏸' as const, tone: 'paused' as const, count: repeat };
    }
    if (isCurrent && status === 'retrying') {
      // 回边刚触发、计数还没落到 2：仍按 ↺ 展示（§9.2「重试中 → 轨道当前节点 ↺n」）
      return { ...base, symbol: '↺' as const, tone: 'loop' as const, count: retryCount };
    }
    // 当前节点第二次进入（引擎派生 retrying 前的 running 边界）：仍按重试展示并带次数
    if (isCurrent && visits > 1) return { ...base, symbol: '↺' as const, tone: 'loop' as const, count: visits };
    if (isCurrent) {
      if (status === 'done') return { ...base, symbol: '✓' as const, tone: 'done' as const, count: 0 };
      if (status === 'waiting_dispatch') return { ...base, symbol: '◉' as const, tone: 'waiting' as const, count: 0 };
      return { ...base, symbol: '◉' as const, tone: 'current' as const, count: 0 };
    }
    if (visits > 0) return { ...base, symbol: '✓' as const, tone: 'done' as const, count: repeat };
    return { ...base, symbol: '○' as const, tone: 'pending' as const, count: 0 };
  });
}

/**
 * 房间流程视图 → 状态条视图模型（§9.1，纯函数；`now` 是唯一时间源）。
 * plain 房间直接返回空壳（`visible:false`，组件据整块不渲染）。
 */
export function deriveFlowStatus(flow: RoomFlowView, now: number, t: Translate): FlowStatusVM {
  // 防御旧调用方/旧快照（`flow` 字段缺席时快照里是 undefined）：按普通任务组整块不渲染，
  // 绝不让状态条把整个群聊页签拖崩。
  if (flow === null || flow === undefined || typeof flow !== 'object' || flow.kind !== 'flow') return emptyFlowStatus();
  const status = flow.nodeStatus;
  const counts = flow.visitCounts ?? {};
  const visits = countVisitedNodes(flow);
  const currentVisits = flow.nodeId === null ? 0 : visitCount(counts[flow.nodeId]);
  // 重试次数（§9.2「重试中 (n/∞)」）：当前节点的访问次数（轨道 `↺n` 用同一口径）；
  // 当前节点没有计数（计数还没落盘）时退回 run 级 loopCount，再不行按 1（正在重试至少 1 次）。
  const retryCount = currentVisits > 0 ? currentVisits : Math.max(1, flow.loopCount);
  const elapsedMs = elapsedOf(flow, now);
  const ended = status === 'ended' && flow.graphOk
    ? { reason: flow.endReason ?? 'end-node', visits }
    : null;
  const statusText = statusTextOf(status, t, {
    elapsedMs,
    retryCount,
    visits,
    endReason: flow.endReason,
    graphOk: flow.graphOk,
    graphError: flow.graphError,
  });
  // 坏图（§9.8）：红色 unavailable 条，不显示轨道与按钮；角色/分支 chips 一并收起
  // （图不可用时当前节点角色也不可信，留着会给出「这一步还在跑这些角色」的错误暗示）。
  if (!flow.graphOk) {
    return {
      visible: true,
      graphOk: false,
      groupName: flow.groupName,
      nodeTitle: flow.nodeTitle,
      index: flow.nodeIndex,
      total: flow.nodeCount,
      status,
      statusText,
      tone: 'error',
      elapsedMs: null,
      roles: [],
      branches: [],
      track: [],
      loopCount: flow.loopCount,
      ended: null,
      pauseReason: flow.pauseReason ?? null,
    };
  }
  return {
    visible: true,
    graphOk: true,
    groupName: flow.groupName,
    nodeTitle: flow.nodeTitle,
    index: flow.nodeIndex,
    total: flow.nodeCount,
    status,
    statusText,
    tone: TONE_BY_STATUS[status] ?? 'idle',
    elapsedMs,
    roles: flow.roles.map((role) => roleChipOf(role.name, role.keepSession, role.memberStatus)),
    branches: flow.branches.map((branch) => branchChipOf(branch.key, branch.label, branch.description, branch.isDefault, t)),
    track: trackOf(flow, failedNodeIds(flow), retryCount),
    loopCount: flow.loopCount,
    ended,
    pauseReason: flow.pauseReason ?? null,
  };
}
