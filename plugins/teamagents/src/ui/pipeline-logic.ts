// 开发流水线（M12 / 设计 §22.9）Client 半纯逻辑：REST 契约类型 + 防御解析 + 进度条视图模型 +
// 控制动作的请求折叠与文案。不碰 DOM / fetch（测试直测）；渲染层见 ui/pipeline-bar.tsx。
//
// 契约（Lead 钉死；与 Host 半 T3 同口径，见 pipeline-api-contract.md）：
// - GET  /teamagents/sessions/:id/pipeline
//     → { enabled:false } | { enabled:true, pipeline, pipelineStatus, progress, tasks }
// - POST /teamagents/sessions/:id/pipeline/control { action, taskId?, confirm? }
//     → { ok:true, action, pipelineStatus, task? }
// - POST /teamagents/sessions/:id/reset-team {}
//     → { ok:true, cleared, interrupted, systemSeq }
//
// 解析口径沿用 room-logic：形状不对不崩——整包不采信返回 null（流水线 UI 整个不渲染）；
// 单条任务/阶段坏行跳过（名册容错 D22 同款）；`fresh` 是**展示增强字段**（M24 / D80 起由服务端
// 按**成员行是否还有可复用会话**派生）：缺失/类型不对按 fresh=true（下一次会新开会话，○/●/✓）降级，
// 不丢整包、不查 roster。
import type { Translate } from './i18n.js';
import { classifyTaError, type ErrorView } from './logic.js';

// ———————— REST 契约类型（Client 视角；camelCase） ————————

/** 阶段级状态（设计 §22.3 图二） */
export type PipelineStageStatus = 'pending' | 'running' | 'passed' | 'failed' | 'error' | 'aborted';

/** 任务级状态（设计 §22.3 图一） */
export type PipelineTaskStatus = 'queued' | 'active' | 'passed' | 'failed' | 'cancelled';

/** 房间流水线闸门状态 */
export type PipelineStatus = 'running' | 'paused';

/** 阶段种类：work 执行段 / gate 门禁段 */
export type PipelineStageKind = 'work' | 'gate';

/** 阶段定义（GET 输出；`fresh` = 该角色下一次派发是否新开会话，由成员行派生） */
export interface PipelineStageDefinition {
  id: string;
  role: string;
  kind: PipelineStageKind;
  /** true = 下一次派发新开会话（fresh，○/●/✓）；false = 复用已有会话（sticky，◇/◆/✓） */
  fresh: boolean;
  /** 门禁失败回退目标；无回退 = null（键恒出现，不用 undefined） */
  failTo: string | null;
}

/** 流水线定义 */
export interface PipelineDefinition {
  stages: PipelineStageDefinition[];
  autoAdvance: boolean;
  maxAttempts: number;
}

/** 任务行（GET 输出；全部任务都返回，≤50 条） */
export interface PipelineTask {
  taskId: string;
  seq: number;
  title: string;
  /** 当前阶段 id（终态任务保留最后值） */
  stage: string;
  stageStatus: PipelineStageStatus;
  /** 已派发的重做轮数（0 = 未开始；UI 的「第 N/M 轮」） */
  attempts: number;
  status: PipelineTaskStatus;
  artifactCount: number;
  /** handoff 首个非空行（服务端已截 80 字符；空 = ""，不用 null） */
  handoffFirstLine: string;
  /**
   * 结算降级（M14 / §24.7 / D66）：有结论摘要但档案没落盘——结论全文只在群聊可见。
   * 新字段缺失按 false 归一（旧 Host 不下发该键；与既有「新字段可缺省」口径一致）。
   */
  degraded: boolean;
}

/** 队列进度 */
export interface PipelineProgress {
  total: number;
  done: number;
  /** active 任务的 seq；无 active = null */
  activeSeq: number | null;
}

/** GET /pipeline 两态响应 */
export type PipelineSnapshot = { enabled: false } | PipelineSnapshotEnabled;

export interface PipelineSnapshotEnabled {
  enabled: true;
  pipeline: PipelineDefinition;
  pipelineStatus: PipelineStatus;
  progress: PipelineProgress;
  tasks: PipelineTask[];
}

/** 群聊播报 meta.pipeline（T2 写入 / T4 读；round = 该任务当前尝试轮次，1 起） */
export interface PipelineMeta {
  taskId: string;
  seq: number;
  stage: string;
  round: number;
}

/** 控制动作（UI 只用到 pause/resume/skip/retry/rebuild；advance/teardown 无按钮入口） */
export type PipelineControlAction = 'pause' | 'resume' | 'skip' | 'retry' | 'rebuild' | 'advance' | 'teardown';

/** 契约 action 词表（M2：回执只认这 7 个，畸形 action 按「拿不到契约体」降级失败） */
const CONTROL_ACTIONS: readonly PipelineControlAction[] = [
  'pause',
  'resume',
  'skip',
  'retry',
  'rebuild',
  'advance',
  'teardown',
];

/** control 成功响应里的任务子形（仅在动作作用于具体任务时出现） */
export interface PipelineControlTask {
  taskId: string;
  seq: number;
  stage: string;
  stageStatus: PipelineStageStatus;
  status: PipelineTaskStatus;
}

/** control 成功响应 */
export interface PipelineControlReceipt {
  action: string;
  pipelineStatus: PipelineStatus;
  task: PipelineControlTask | null;
}

/** reset-team 成功响应（cleared = 清成 not_started 的 task 成员数；interrupted = 其中在跑被中断数） */
export interface PipelineResetReceipt {
  cleared: number;
  interrupted: number;
}

/** POST control 请求体（契约允许 taskId/confirm 可选） */
export interface PipelineControlBody {
  action: PipelineControlAction;
  taskId?: string;
  confirm?: boolean;
}

/** 流水线控制 IO 面（默认实现 room-api.createTaPipelineApi；测试注入假件） */
export interface PipelineControlApi {
  control(sessionId: string, body: PipelineControlBody): Promise<unknown>;
  resetTeam(sessionId: string): Promise<unknown>;
}

// ———————— 防御解析 ————————

const STAGE_STATUSES: readonly PipelineStageStatus[] = ['pending', 'running', 'passed', 'failed', 'error', 'aborted'];
const TASK_STATUSES: readonly PipelineTaskStatus[] = ['queued', 'active', 'passed', 'failed', 'cancelled'];

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

/** 安全非负整数（可选下限）：不是有限安全整数 / 越界 → null */
function readInt(value: unknown, min: number): number | null {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min) return null;
  return value;
}

function toStageStatus(raw: unknown): PipelineStageStatus {
  return typeof raw === 'string' && (STAGE_STATUSES as readonly string[]).includes(raw)
    ? (raw as PipelineStageStatus)
    : 'pending';
}

function toTaskStatus(raw: unknown): PipelineTaskStatus {
  return typeof raw === 'string' && (TASK_STATUSES as readonly string[]).includes(raw)
    ? (raw as PipelineTaskStatus)
    : 'queued';
}

/** 阶段行解析：坏行返回 null（跳过） */
function parseStage(raw: unknown): PipelineStageDefinition | null {
  if (!isObject(raw)) return null;
  const id = readString(raw.id);
  if (id === null || id === '') return null;
  const role = readString(raw.role);
  if (role === null) return null;
  const kind: PipelineStageKind = raw.kind === 'gate' ? 'gate' : 'work';
  // fresh 是展示增强字段（M24 / D80 由成员行派生）：缺省 / 非布尔按 true（下一次派发新会话）降级——sticky 提示条不带；
  // 这比「整个流水线不渲染」温和（契约以 Host 为准，服务端始终下发该键）。
  const fresh = typeof raw.fresh === 'boolean' ? raw.fresh : true;
  const failTo = typeof raw.failTo === 'string' && raw.failTo !== '' ? raw.failTo : null;
  return { id, role, kind, fresh, failTo };
}

/** 任务行解析：坏行返回 null（跳过；不拖垮整包） */
function parseTask(raw: unknown): PipelineTask | null {
  if (!isObject(raw)) return null;
  const taskId = readString(raw.taskId);
  if (taskId === null || taskId === '') return null;
  const seq = readInt(raw.seq, 1);
  if (seq === null) return null;
  const title = readString(raw.title) ?? '';
  const stage = readString(raw.stage) ?? '';
  return {
    taskId,
    seq,
    title,
    stage,
    stageStatus: toStageStatus(raw.stageStatus),
    attempts: readInt(raw.attempts, 0) ?? 0,
    status: toTaskStatus(raw.status),
    artifactCount: readInt(raw.artifactCount, 0) ?? 0,
    handoffFirstLine: readString(raw.handoffFirstLine) ?? '',
    // 降级是展示增强字段（M14）：缺失/非 true 一律按 false（旧 Host 不崩，不多弹提示）
    degraded: raw.degraded === true,
  };
}

/**
 * progress 解析（M7：与任务表交叉校验）。
 * 服务端 progress 与 tasks 一致时采信服务端值（契约示例里 tasks 可能只是截断展示）；
 * 任一不一致（total 小于返回行数 / done 小于实际 passed 数 / done > total）→ 以 tasks 派生值为准，
 * 避免脏包渲染出「12/3」这类异常计数。缺 progress 整段时同样按 tasks 推导。
 */
function parseProgress(raw: unknown, tasks: readonly PipelineTask[]): PipelineProgress {
  const derivedDone = tasks.filter((task) => task.status === 'passed').length;
  const derivedTotal = tasks.length;
  const activeByStatus = tasks.find((task) => task.status === 'active');
  const derivedActiveSeq = activeByStatus === undefined ? null : activeByStatus.seq;
  if (!isObject(raw)) {
    return { total: derivedTotal, done: derivedDone, activeSeq: derivedActiveSeq };
  }
  const rawTotal = readInt(raw.total, 0) ?? derivedTotal;
  const rawDone = readInt(raw.done, 0) ?? derivedDone;
  const inconsistent = rawTotal < derivedTotal || rawDone < derivedDone || rawDone > rawTotal;
  const total = inconsistent ? derivedTotal : rawTotal;
  const done = inconsistent ? derivedDone : rawDone;
  // activeSeq：必须指向返回的任务行；指向不存在的 seq → 退任务表里的 active 行（再没有 = null）
  const rawActive = raw.activeSeq === null || raw.activeSeq === undefined ? null : readInt(raw.activeSeq, 1);
  let activeSeq = rawActive;
  if (activeSeq !== null && !tasks.some((task) => task.seq === activeSeq)) activeSeq = derivedActiveSeq;
  return { total, done, activeSeq };
}

/**
 * GET /pipeline 响应体 → PipelineSnapshot；整包不认 → null（调用方隐藏流水线 UI）。
 * 单条任务/阶段坏行跳过；`enabled:false` 必须是显式 false，其余非 true 一律拒收。
 */
export function parsePipelineSnapshot(body: unknown): PipelineSnapshot | null {
  if (!isObject(body)) return null;
  if (body.enabled === false) return { enabled: false };
  if (body.enabled !== true) return null;
  if (!isObject(body.pipeline)) return null;
  if (!Array.isArray(body.pipeline.stages)) return null;
  const stages: PipelineStageDefinition[] = [];
  for (const raw of body.pipeline.stages) {
    const parsed = parseStage(raw);
    if (parsed !== null) stages.push(parsed);
  }
  const autoAdvance = typeof body.pipeline.autoAdvance === 'boolean' ? body.pipeline.autoAdvance : true;
  // maxAttempts 契约 1–5（create 校验兜住）；越界/非整数按缺省 3 展示，不把脏值透给 UI
  const rawMaxAttempts = readInt(body.pipeline.maxAttempts, 1);
  const maxAttempts = rawMaxAttempts === null || rawMaxAttempts > 5 ? 3 : rawMaxAttempts;
  const pipelineStatus: PipelineStatus = body.pipelineStatus === 'paused' ? 'paused' : 'running';
  const tasks: PipelineTask[] = [];
  if (Array.isArray(body.tasks)) {
    for (const raw of body.tasks) {
      const parsed = parseTask(raw);
      if (parsed !== null) tasks.push(parsed);
    }
  }
  return {
    enabled: true,
    pipeline: { stages, autoAdvance, maxAttempts },
    pipelineStatus,
    progress: parseProgress(body.progress, tasks),
    tasks,
  };
}

/**
 * meta.pipeline → PipelineMeta（只做展示增强）：seq 必须是非负安全整数、stage 必须非空字符串，
 * 否则返回 null——调用方**忽略该键而不是拒整条消息**（播报徽标不值得丢一条群消息）。
 */
export function parsePipelineMeta(raw: unknown): PipelineMeta | null {
  if (!isObject(raw)) return null;
  const seq = readInt(raw.seq, 1);
  if (seq === null) return null;
  const stage = readString(raw.stage);
  if (stage === null || stage === '') return null;
  const taskId = readString(raw.taskId) ?? '';
  const round = readInt(raw.round, 1) ?? 1;
  return { taskId, seq, stage, round };
}

/** control 成功响应 → 回执；`ok` 非 true / `action` 不在契约词表 / pipelineStatus 越界 → null */
export function parseControlReceipt(body: unknown): PipelineControlReceipt | null {
  if (!isObject(body) || body.ok !== true) return null;
  const action = readString(body.action);
  if (action === null || !(CONTROL_ACTIONS as readonly string[]).includes(action)) return null;
  const pipelineStatus: PipelineStatus | null =
    body.pipelineStatus === 'running' || body.pipelineStatus === 'paused' ? body.pipelineStatus : null;
  if (pipelineStatus === null) return null;
  let task: PipelineControlTask | null = null;
  if (isObject(body.task)) {
    const taskId = readString(body.task.taskId);
    const seq = readInt(body.task.seq, 1);
    const stage = readString(body.task.stage);
    if (taskId !== null && taskId !== '' && seq !== null && stage !== null) {
      task = {
        taskId,
        seq,
        stage,
        stageStatus: toStageStatus(body.task.stageStatus),
        status: toTaskStatus(body.task.status),
      };
    }
  }
  return { action, pipelineStatus, task };
}

/** reset-team 成功响应 → 回执；计数缺失/为负 → null */
export function parseResetTeamReceipt(body: unknown): PipelineResetReceipt | null {
  if (!isObject(body) || body.ok !== true) return null;
  const cleared = readInt(body.cleared, 0);
  const interrupted = readInt(body.interrupted, 0);
  if (cleared === null || interrupted === null) return null;
  return { cleared, interrupted };
}

// ———————— 控制动作：请求折叠（绝不抛错，行内提示） ————————

/** 控制动作结果（ok = 服务端已受理并给出新闸门态） */
export type PipelineActionOutcome =
  | { kind: 'ok'; action: PipelineControlAction; receipt: PipelineControlReceipt }
  | { kind: 'failed'; message: string };

/** 重置团队结果 */
export type ResetTeamOutcome =
  | { kind: 'ok'; receipt: PipelineResetReceipt }
  | { kind: 'failed'; message: string };

/**
 * 控制动作失败的行内文案（与成员栏停止按钮同交互口径）：
 * - triple：summary + hint 两行（`.ta-pipeline-error{white-space:pre-wrap}`）；
 * - network / unrecognized / unknown：locale 兜底（无服务端 hint 可给）。
 * hint 为空串时只给 summary（不产生尾随空行）。
 */
export function controlFailureText(view: ErrorView, t: Translate): string {
  if (view.kind === 'triple') return view.hint === '' ? view.summary : `${view.summary}\n${view.hint}`;
  if (view.kind === 'network') return t('error.network');
  if (view.kind === 'unrecognized') return t('error.unrecognized', { status: view.status });
  return t('error.unknown');
}

/** 调 control REST 并把结果折叠成 outcome——**绝不抛错**（行内错误提示，不阻塞其余按钮）。 */
export async function requestPipelineControl(
  api: PipelineControlApi,
  sessionId: string,
  action: PipelineControlAction,
  taskId: string | undefined,
  t: Translate,
): Promise<PipelineActionOutcome> {
  try {
    const body: PipelineControlBody = taskId === undefined ? { action } : { action, taskId };
    const receipt = parseControlReceipt(await api.control(sessionId, body));
    if (receipt === null) return { kind: 'failed', message: t('pipeline.controlFailed') };
    return { kind: 'ok', action, receipt };
  } catch (error) {
    return { kind: 'failed', message: controlFailureText(classifyTaError(error), t) };
  }
}

/** 调 reset-team REST 并把结果折叠成 outcome——同样绝不抛错。 */
export async function requestResetTeam(
  api: PipelineControlApi,
  sessionId: string,
  t: Translate,
): Promise<ResetTeamOutcome> {
  try {
    const receipt = parseResetTeamReceipt(await api.resetTeam(sessionId));
    if (receipt === null) return { kind: 'failed', message: t('pipeline.controlFailed') };
    return { kind: 'ok', receipt };
  } catch (error) {
    return { kind: 'failed', message: controlFailureText(classifyTaError(error), t) };
  }
}

// ———————— 容器级动作执行（M8：异步编排抽成直测函数） ————————

/**
 * 一次控制动作的异步执行结果（容器只负责把它落成 UI）：
 * ok → 本地成功提示 + onChanged 刷新；failed → 行内错误；stale → 会话已切走，丢弃。
 */
export type PipelineActionRun =
  | { kind: 'ok'; notice: string }
  | { kind: 'failed'; message: string }
  | { kind: 'stale' };

/** 重置团队动作的异步执行结果（同 PipelineActionRun；ok 带服务端计数文案） */
export type ResetTeamRun = PipelineActionRun;

/**
 * 执行一次 control 动作并决定结果是否该落地（M8）：发起请求 → **await 之后**再核对
 * `isCurrentSession()`（切会话/切房间后迟到的 resolve 一律丢弃，不把旧房间的提示写进新房间）。
 * 容器在请求前自行置 busy（busyRef 同步闸），这里只负责「请求 + 折叠 + 落地判定 + 文案」。
 */
export async function runPipelineAction(options: {
  api: PipelineControlApi;
  sessionId: string;
  action: PipelineControlAction;
  taskId: string | undefined;
  /** 当前聚焦任务序号（成功提示「已跳过任务 N」用） */
  seq: number | null;
  t: Translate;
  /** 动作落地前的会话一致性检查（容器传 `() => sessionRef.current === sessionId`） */
  isCurrentSession: () => boolean;
}): Promise<PipelineActionRun> {
  const outcome = await requestPipelineControl(
    options.api,
    options.sessionId,
    options.action,
    options.taskId,
    options.t,
  );
  if (!options.isCurrentSession()) return { kind: 'stale' };
  if (outcome.kind === 'failed') return { kind: 'failed', message: outcome.message };
  return { kind: 'ok', notice: pipelineNoticeText(options.action, options.seq, options.t) };
}

/** 执行一次 reset-team 动作（同 runPipelineAction 的落地判定；成功提示带 cleared/interrupted 计数）。 */
export async function runResetTeamAction(options: {
  api: PipelineControlApi;
  sessionId: string;
  t: Translate;
  isCurrentSession: () => boolean;
}): Promise<ResetTeamRun> {
  const outcome = await requestResetTeam(options.api, options.sessionId, options.t);
  if (!options.isCurrentSession()) return { kind: 'stale' };
  if (outcome.kind === 'failed') return { kind: 'failed', message: outcome.message };
  return { kind: 'ok', notice: pipelineResetNoticeText(outcome.receipt, options.t) };
}

// ———————— 进度条视图模型（阶段点 + 按钮出现条件） ————————

/** 阶段点（一个阶段一个；形状区分会话策略） */
export interface PipelineStageNode {
  id: string;
  role: string;
  kind: PipelineStageKind;
  /** true = fresh（○/●/✓）；false = sticky（◇/◆/✓），渲染层给 title 提示 */
  fresh: boolean;
  state: PipelineStageStatus;
  /** 形状符号（fresh ○/●/✓/✗，sticky ◇/◆/✓/✗） */
  glyph: string;
  /** 聚焦任务的当前阶段 */
  current: boolean;
}

/** 进度条渲染模型（纯数据；组件只做展示） */
export interface PipelineBarModel {
  total: number;
  done: number;
  /** 聚焦任务：active 任务优先，否则最近一个 failed 任务；都没有 = null（队列空/全完成） */
  task: PipelineTask | null;
  /** 显示的任务序号（focus.seq）；无 focus = null（渲染层退 done/total） */
  seq: number | null;
  title: string;
  /** 当前尝试轮次（attempts；0 = 未开始 → null，不显示「第 0 轮」） */
  round: number | null;
  maxAttempts: number;
  paused: boolean;
  stages: PipelineStageNode[];
  /** 失败/error/aborted 的红色摘要（handoffFirstLine，服务端已截 80）；null = 不显示 */
  failure: string | null;
  /**
   * 结算降级提示（M14 / §24.7 / D66）：最近一条 degraded 任务（有结论但档案缺失，
   * 结论全文只在群聊可见）。null = 不显示。只加一行提示，不弹窗、不改布局骨架。
   * 审查 M3：只留渲染真正消费的 `seq`（taskId 无消费方，去掉保持模型干净）。
   */
  degraded: { seq: number } | null;
  canPause: boolean;
  canResume: boolean;
  canSkip: boolean;
  canRetry: boolean;
  /** 当前阶段为 sticky（resident 角色）时出现（D58）：换新会话 */
  canRebuild: boolean;
}

/** 失败类阶段状态（条下红摘要 + retry 按钮的触发条件） */
const FAILURE_STAGE_STATUSES: ReadonlySet<PipelineStageStatus> = new Set(['failed', 'error', 'aborted']);

/** 阶段点形状：fresh ○/●/✓，sticky ◇/◆/✓；失败/error/aborted 统一 ✗（颜色由 data-state 表达） */
export function stageGlyph(state: PipelineStageStatus, fresh: boolean): string {
  if (state === 'passed') return '✓';
  if (state === 'running') return fresh ? '●' : '◆';
  if (FAILURE_STAGE_STATUSES.has(state)) return '✗';
  return fresh ? '○' : '◇';
}

/**
 * snapshot → 进度条模型；`enabled:false` / null / 空 stages → null（渲染层整个不渲染）。
 * M6：`stages` 为空（全坏行/空定义）时宁可整个隐藏，也不渲染「只有任务计数、没有阶段点」的半截条。
 *
 * 阶段点状态推导：聚焦任务的 stage 之前的阶段 = passed（已完成），当前阶段 = 任务行的
 * stageStatus，之后的阶段 = pending。门禁 fail 回退后任务行 stage 指向回退目标，因此「之后的
 * 阶段」会如实回到 pending（不会骗成已完成）。
 * M1：全部任务 passed（无 active、无 failed 的完成态）时所有阶段点按 ✓ 展示——否则「任务 12/12」
 * 却一个 ✓ 都没有，容易误读成没跑过。
 */
export function buildPipelineBar(snapshot: PipelineSnapshot | null | undefined): PipelineBarModel | null {
  if (snapshot === null || snapshot === undefined || snapshot.enabled !== true) return null;
  const { pipeline, pipelineStatus, progress, tasks } = snapshot;
  if (pipeline.stages.length === 0) return null;
  const allPassed = tasks.length > 0 && tasks.every((task) => task.status === 'passed');
  // active 任务以 contract 的 progress.activeSeq 为准（服务端派生字段）；名册式回退到 status。
  const activeBySeq = progress.activeSeq === null ? undefined : tasks.find((task) => task.seq === progress.activeSeq);
  const active = activeBySeq ?? tasks.find((task) => task.status === 'active') ?? null;
  // 失败任务（耗尽/error/aborted 队列暂停）时 active 已为空，焦点落到最近一个 failed 任务上，
  // 让红摘要与 retry/skip 按钮仍然可达（设计 §22.9：failed/error/aborted 态）。
  const failedTask = [...tasks].reverse().find((task) => task.status === 'failed') ?? null;
  const focus = active ?? failedTask;
  const currentIndex = focus === null ? -1 : pipeline.stages.findIndex((stage) => stage.id === focus.stage);
  const stages: PipelineStageNode[] = pipeline.stages.map((stage, index) => {
    let state: PipelineStageStatus = allPassed ? 'passed' : 'pending';
    if (focus !== null && currentIndex >= 0) {
      if (index < currentIndex) state = 'passed';
      else if (index === currentIndex) state = focus.stageStatus;
    }
    return {
      id: stage.id,
      role: stage.role,
      kind: stage.kind,
      fresh: stage.fresh,
      state,
      glyph: stageGlyph(state, stage.fresh),
      current: index === currentIndex && currentIndex >= 0,
    };
  });
  const failureState = focus !== null && (FAILURE_STAGE_STATUSES.has(focus.stageStatus) || focus.status === 'failed');
  const failure = failureState && focus.handoffFirstLine !== '' ? focus.handoffFirstLine : null;
  // 降级提示取最近一条（seq 最大）degraded 任务：焦点是 active 时也能看见「上一条结论只剩群聊」。
  const degradedTask = [...tasks].reverse().find((task) => task.degraded) ?? null;
  const currentStage = currentIndex >= 0 ? pipeline.stages[currentIndex]! : null;
  return {
    total: progress.total,
    done: progress.done,
    task: focus,
    seq: focus === null ? null : focus.seq,
    title: focus === null ? '' : focus.title,
    round: focus !== null && focus.attempts > 0 ? focus.attempts : null,
    maxAttempts: pipeline.maxAttempts,
    paused: pipelineStatus === 'paused',
    stages,
    failure,
    degraded: degradedTask === null ? null : { seq: degradedTask.seq },
    canPause: pipelineStatus === 'running',
    canResume: pipelineStatus === 'paused',
    canSkip: focus !== null && focus.status !== 'passed' && focus.status !== 'cancelled',
    canRetry: failureState === true,
    canRebuild: active !== null && currentStage !== null && currentStage.fresh === false,
  };
}

// ———————— 文案（确认弹层 / 成功提示） ————————

/** 确认弹层文案（skip：取消任务；reset：结束本轮并收尾单任务成员） */
export function pipelineConfirmCopy(
  kind: 'skip' | 'reset',
  taskTitle: string,
  t: Translate,
): { title: string; body: string; confirmLabel: string; cancelLabel: string } {
  if (kind === 'skip') {
    return {
      title: t('pipeline.confirm.skip.title', { title: taskTitle }),
      body: t('pipeline.confirm.skip.body'),
      confirmLabel: t('pipeline.confirm.skip.confirm'),
      cancelLabel: t('pipeline.confirm.cancel'),
    };
  }
  return {
    title: t('pipeline.confirm.reset.title'),
    body: t('pipeline.confirm.reset.body'),
    confirmLabel: t('pipeline.confirm.reset.confirm'),
    cancelLabel: t('pipeline.confirm.cancel'),
  };
}

/** 控制动作成功后的行内提示（3s 自动清；reset 走 pipelineResetNoticeText） */
export function pipelineNoticeText(action: PipelineControlAction, seq: number | null, t: Translate): string {
  const params = { seq: seq ?? 0 };
  switch (action) {
    case 'pause':
      return t('pipeline.notice.paused');
    case 'resume':
      return t('pipeline.notice.resumed');
    case 'skip':
      return t('pipeline.notice.skipped', params);
    case 'retry':
      return t('pipeline.notice.retried', params);
    case 'rebuild':
      return t('pipeline.notice.rebuilt', params);
    case 'advance':
      return t('pipeline.notice.advanced', params);
    case 'teardown':
      return t('pipeline.notice.teardown');
  }
}

/** 重置团队成功提示（带服务端计数） */
export function pipelineResetNoticeText(receipt: PipelineResetReceipt, t: Translate): string {
  return t('pipeline.notice.reset', { cleared: receipt.cleared, interrupted: receipt.interrupted });
}
