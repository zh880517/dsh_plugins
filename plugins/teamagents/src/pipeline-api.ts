// 开发流水线 API 服务层（M12 / T3，设计 §22.7–§22.9）：Agent 工具（tools.ts）与 REST
// （host.ts）**共用同一套服务函数**——查询投影、七个 control 动作、团队重置（reset_team）
// 与流水线外的成员重建（rebuild）。本层只做「校验 + 台账状态修复 + 闸门/kick」；真正的派发
// 仍走 pipeline.ts 的 dispatchStage（唯一派发函数，T2 已实现），状态机语义一字不改。
//
// 错误纪律：可预期失败统一抛 PipelineApiError（三段式 summary/hint/state + HTTP 状态码）
// 或复用 rooms 的 RoomError；T1 数据层的 PipelineDataError 由 describePipelineDataError
// 映射成三段式（工具/REST 两个出口共用）。未知异常由调用方兜底成三段式，绝不裸奔。
import type { SqlDatabase, SqlWriter } from './db.js';
import {
  PipelineDataError,
  ROOM_TASK_LIMIT,
  activateNextRoomTask,
  cancelRoomTask,
  createPipeline,
  getActiveRoomTask,
  getPipelineStatus,
  getRoomTask,
  handoffDegraded,
  listRoomTasks,
  loadPipeline,
  reopenFailedRoomTask,
  setPipelineStatus,
  teardownPipeline,
  type HandoffDegradedReason,
  type PipelineStatus,
  type RoomTask,
  type RoomTaskStageStatus,
  type RoomTaskStatus,
} from './pipeline-tasks.js';
import {
  dispatchStage,
  hasPendingStage,
  pipelineKick,
  resetStageToPending,
  type DispatchStageReason,
  type PipelineDeps,
} from './pipeline.js';
import {
  RoomError,
  loadDispatchRoom,
  markMemberEnded,
  postPipelineSystemMessage,
  postSystemMessage,
  retireTaskMembers,
  type DispatchMember,
  type DispatchRoom,
} from './rooms.js';
import { readPipelineCreateInput, type PipelineDefinition, type PipelineStage } from './validation.js';

// ---- 错误类型（工具与 REST 共用的三段式出口） ----------------------------------------

/** 流水线 API 的可预期失败（summary=错在哪 / hint=正确姿势 / state=当前状态；status 供 REST 用） */
export class PipelineApiError extends Error {
  constructor(
    readonly code: string,
    readonly summary: string,
    readonly hint: string,
    readonly state: string,
    readonly status: 400 | 404 = 400,
  ) {
    super(summary);
  }
}

/** PipelineApiError → 三段式（工具拒绝与路由 400/404 共用） */
export function describePipelineApiError(error: PipelineApiError): { summary: string; hint: string; state: string } {
  return { summary: error.summary, hint: error.hint, state: error.state };
}

/**
 * T1 数据层受控失败 → 三段式提示（数据层只给 message=错在哪；正确姿势按 code 补齐）。
 * create 走事务回滚、control 的 reopen 也是单事务，故 state 统一「数据未改动」；唯一例外是
 * 任务板满（§24.5 / D64）——create 场景的当前状态更值得说清「流水线未创建、任务板行数保持原样」。
 */
export function describePipelineDataError(error: PipelineDataError): { summary: string; hint: string; state: string } {
  const hint = (() => {
    switch (error.code) {
      case 'room-not-found':
        return '该会话还没有开启 TeamAgents 群聊；先 enable 房间（空会话）再声明流水线。';
      case 'pipeline-already-declared':
        return '一个房间只能有一条开发流水线；先 teamagents_pipeline_control({action:"teardown"}) 拆除当前流水线后再重建。';
      case 'pipeline-not-declared':
        return '先 teamagents_pipeline_create 声明流水线与任务清单，再操作队列。';
      case 'pipeline-no-work-stage':
      case 'invalid-work-stage':
        return '流水线的阶段定义里必须有 work 执行段；retry failed 只能回到 work 段。检查 stages 定义后重建流水线。';
      case 'active-task-exists':
        return '一房最多一个 active 任务：等当前任务通过/跳过，或 teardown 后重建。';
      case 'empty-task-list':
        return 'tasks 至少传 1 条任务；任务更多时拆成多批（teardown 后重建）。';
      case 'task-conflict':
        return '任务 id 或房内序号冲突（整批已回滚）：重试一次；持续冲突则 teardown 后重建流水线。';
      case 'room-task-limit':
        // M14 / D64 三段式的「正确姿势」：历史行不自动裁剪，只能用户显式 teardown 或换房。
        // 修复轮 1（Lead 拍板严格上限）：容量 = 当前行数 + 本次新建条数，拒绝时 summary 已给准确数字。
        return `先 teamagents_pipeline_control({action:"teardown"}) 清空本房历史任务行（群聊历史保留），或换一个新会话重新 enable + 声明流水线；任务板上限 ${ROOM_TASK_LIMIT} 行（按「当前行数 + 本次新建条数」计），历史终态行也计入，插件不会自动删除它们。`;
    }
  })();
  const state =
    error.code === 'room-task-limit'
      ? '请求未被处理：流水线未创建，任务板行数保持原样（不自动裁剪）。'
      : '请求未被处理，数据未改动。';
  return { summary: error.message, hint, state };
}

/** 房间未开启的三段式（与 rooms 既有口径一致，工具/REST 共用） */
function roomNotEnabled(roomId: string): RoomError {
  return new RoomError(
    'room-not-enabled',
    roomId,
    `会话 ${roomId} 未开启 TeamAgents 群聊`,
    `只有已开启 TeamAgents 群聊的房间才能使用开发流水线；GET /teamagents/sessions/${roomId} 确认状态，或先 enable 房间。`,
  );
}

// ---- 只读投影（GET /pipeline 与 teamagents_pipeline_status 共用） --------------------

/** 阶段行（契约 §1.2：fresh 服务端派生、failTo 无回退时为 null） */
export interface PipelineStageView {
  id: string;
  role: string;
  kind: 'work' | 'gate';
  fresh: boolean;
  failTo: string | null;
}

/**
 * 任务级结算降级原因（M14 / §24.7 / D66）。目前只有一种：`handoff` 有结论摘要但
 * `handoff_path` 为 NULL——档案没落盘（会话临时目录不可用/写入失败，或本次结算显式清过路径）。
 * 判定真源是 `pipeline-tasks.ts` 的 `handoffDegraded`（审查 M2 收敛，避免与 pipeline.ts 各写一份）。
 */
export type PipelineTaskDegradedReason = HandoffDegradedReason;

/** 任务行（契约 §1.2：全部任务都返回，按 seq 升序） */
export interface PipelineTaskView {
  taskId: string;
  seq: number;
  title: string;
  stage: string;
  stageStatus: RoomTaskStageStatus;
  attempts: number;
  status: RoomTaskStatus;
  artifactCount: number;
  /** handoff 首个非空行截断 80 字符；空 → ""（不用 null） */
  handoffFirstLine: string;
  /** 结算降级：有结论摘要但档案缺失（§24.7）。缺省归一为 false（旧 Host 不下发该键时客户端按 false） */
  degraded: boolean;
  /** 仅 degraded=true 时出现：降级原因 */
  degradedReason?: PipelineTaskDegradedReason;
}

/** 队列进度（契约 §1.2：total=任务总数、done=passed 数、activeSeq=active 任务 seq 或 null） */
export interface PipelineProgressView {
  total: number;
  done: number;
  activeSeq: number | null;
}

/** GET /pipeline 的两种形态（未声明只给 `{enabled:false}`，不要多余键） */
export type PipelineSnapshotPayload = { enabled: false } | PipelineSnapshotEnabledPayload;

export interface PipelineSnapshotEnabledPayload {
  enabled: true;
  pipeline: { stages: PipelineStageView[]; autoAdvance: boolean; maxAttempts: number };
  pipelineStatus: PipelineStatus;
  progress: PipelineProgressView;
  tasks: PipelineTaskView[];
  /** 任务板实际行数（含终态历史行；= tasks.length，独立暴露给调用方做上限判断） */
  taskCount: number;
  /** 任务板行数上限（= pipeline-tasks 的 ROOM_TASK_LIMIT；不自动裁剪） */
  taskLimit: number;
}

/**
 * teamagents_pipeline_status = GET 同构子集 + active 任务 handoff（≤10 行）。
 * `degradedHint`：仅在存在 degraded 任务时出现的一行提示（结论只在群聊可见、档案缺失），
 * 三段式风格（错在哪 / 正确姿势 / 当前状态），无 degraded 时不带该键。
 */
export type PipelineStatusPayload = { enabled: false } | (PipelineSnapshotEnabledPayload & { activeHandoff: string; degradedHint?: string });

/** 任务 handoff 首个非空行（去首尾空白后截断 80 字符） */
function handoffFirstLine(handoff: string): string {
  const line = handoff.split(/\r\n|\r|\n/).find((entry) => entry.trim() !== '') ?? '';
  return line.trim().slice(0, 80);
}

/** 文本前 max 行（≤max 时原样返回；超出只取前 max 行，不加省略行以守住行数预算） */
function firstLines(text: string, max: number): string {
  if (text === '') return '';
  const lines = text.split(/\r\n|\r|\n/);
  return lines.length <= max ? text : lines.slice(0, max).join('\n');
}

/**
 * 名册角色名（大小写不敏感）→ 成员行（create 已把 role 归一成快照写法，这里再兜一层容错）。
 * M24 / D80：`fresh` 不再由角色生命周期派生，改由**成员行是否还有可复用会话**派生——
 * not_started / ended（或无 child）→ 下一次派发会拉起新会话（fresh）；idle / running / error
 * → 会走 prompt 复用的 sticky 路径。
 */
function memberOf(room: DispatchRoom, roleName: string): DispatchMember | undefined {
  const target = roleName.trim().toLowerCase();
  return room.members.find((member) => member.name.trim().toLowerCase() === target);
}

/** 成员行是否会在下一次派发时拉起新会话（= fresh；查不到名册按 fresh 降级，与客户端缺省一致） */
function freshNextDispatch(member: DispatchMember | undefined): boolean {
  if (member === undefined) return true;
  return member.childSessionId === null || member.memberStatus === 'not_started' || member.memberStatus === 'ended';
}

/** 阶段行（fresh = 该阶段角色下一次派发是否新开会话） */
function stageViews(definition: PipelineDefinition, room: DispatchRoom | undefined): PipelineStageView[] {
  return definition.stages.map((stage) => ({
    id: stage.id,
    role: stage.role,
    kind: stage.kind,
    fresh: room === undefined ? true : freshNextDispatch(memberOf(room, stage.role)),
    failTo: stage.failTo ?? null,
  }));
}

/**
 * 结算降级判定（M14 / §24.7 / D66）：**只由 room_tasks 两列派生**，条件本身复用
 * `pipeline-tasks.handoffDegraded`（全仓唯一真源，pipeline.ts 结算判定用同一个函数）——
 * `handoff` 非空 = 有结论摘要，而 `handoff_path` 为 NULL = 档案没落盘（pipeline.ts 的
 * degraded 分支在落盘失败时显式把 handoff_path 清 NULL，M2 口径；本次结算清过路径的
 * 场景同样落成「handoff 有值 + path NULL」）。handoff 为空（无结论）不算降级。
 */
function taskDegradedOf(task: RoomTask): { degraded: boolean; degradedReason?: PipelineTaskDegradedReason } {
  const reason = handoffDegraded({ handoff: task.handoff, handoffPath: task.handoffPath });
  return reason === null ? { degraded: false } : { degraded: true, degradedReason: reason };
}

/** 任务行投影 */
function taskView(task: RoomTask): PipelineTaskView {
  return {
    taskId: task.taskId,
    seq: task.seq,
    title: task.title,
    stage: task.stage,
    stageStatus: task.stageStatus,
    attempts: task.attempts,
    status: task.status,
    artifactCount: task.artifacts.length,
    handoffFirstLine: handoffFirstLine(task.handoff),
    ...taskDegradedOf(task),
  };
}

/** control 响应里的任务子形（契约 §2：不含 title/handoff） */
export interface PipelineControlTaskView {
  taskId: string;
  seq: number;
  stage: string;
  stageStatus: RoomTaskStageStatus;
  status: RoomTaskStatus;
}

function controlTaskView(task: RoomTask): PipelineControlTaskView {
  return {
    taskId: task.taskId,
    seq: task.seq,
    stage: task.stage,
    stageStatus: task.stageStatus,
    status: task.status,
  };
}

/** 任务表 → 进度（与 pipelineProgress 同口径，直接由已读任务表派生避免二次查询） */
function progressOf(tasks: readonly RoomTask[]): PipelineProgressView {
  const active = tasks.find((task) => task.status === 'active');
  return {
    total: tasks.length,
    done: tasks.filter((task) => task.status === 'passed').length,
    activeSeq: active === undefined ? null : active.seq,
  };
}

/**
 * 组装 GET /pipeline 的响应（房间不存在/未声明流水线一律 `{enabled:false}`，恒 200——
 * 契约 §1.1；客户端只在房间页签里轮询，不会拿不到 404）。
 */
export function buildPipelineSnapshot(db: SqlDatabase, roomId: string): PipelineSnapshotPayload {
  const snapshot = loadPipeline(db, roomId);
  if (snapshot === undefined || snapshot.definition === null) return { enabled: false };
  const room = loadDispatchRoom(db, roomId);
  const tasks = listRoomTasks(db, roomId);
  return {
    enabled: true,
    pipeline: {
      stages: stageViews(snapshot.definition, room),
      autoAdvance: snapshot.definition.autoAdvance,
      maxAttempts: snapshot.definition.maxAttempts,
    },
    pipelineStatus: snapshot.status,
    progress: progressOf(tasks),
    tasks: tasks.map(taskView),
    // M14 / D64：任务板真实行数（= 全部历史行）与上限，**不裁剪**任何行；
    // 超额时 pipeline_create 在三段式拒绝里给出「当前 N 行 / 上限 200」。
    taskCount: tasks.length,
    taskLimit: ROOM_TASK_LIMIT,
  };
}

/** 降级任务提示里最多列出的任务序号数（防 200 行全降级时把提示行拉爆） */
const DEGRADED_HINT_MAX_SEQS = 10;

/**
 * 有 degraded 任务时的一行提示（M14 / §24.7 / D66；三段式：错在哪 / 正确姿势 / 当前状态）。
 * 无 degraded 任务 → undefined（调用方不带该键，避免空串噪声）。
 */
function degradedHintOf(tasks: readonly PipelineTaskView[]): string | undefined {
  const degraded = tasks.filter((task) => task.degraded);
  if (degraded.length === 0) return undefined;
  const seqs = degraded.slice(0, DEGRADED_HINT_MAX_SEQS).map((task) => `#${task.seq}`);
  const seqText = degraded.length > DEGRADED_HINT_MAX_SEQS ? `${seqs.join('、')} 等 ${degraded.length} 个` : seqs.join('、');
  return `有 ${degraded.length} 个任务的结论档案未能落盘（${seqText}）：这些任务的结论全文只在群聊消息里，需要时直接读群消息；台账状态未受影响（降级只影响交接档案能否读全文，不改变本轮通过/失败判定；该失败时仍按失败策略处理）。`;
}

/** 组装 teamagents_pipeline_status 的响应（GET 同构 + activeHandoff ≤10 行；无 active → ""） */
export function buildPipelineStatusPayload(db: SqlDatabase, roomId: string): PipelineStatusPayload {
  const snapshot = buildPipelineSnapshot(db, roomId);
  if (!snapshot.enabled) return { enabled: false };
  const active = getActiveRoomTask(db, roomId);
  const degradedHint = degradedHintOf(snapshot.tasks);
  return {
    ...snapshot,
    activeHandoff: active === undefined ? '' : firstLines(active.handoff, 10),
    ...(degradedHint === undefined ? {} : { degradedHint }),
  };
}

// ---- create（仅 Lead 工具；REST 创建 P2） --------------------------------------------

/** create 回执（brief 钉死形状：阶段数/任务数/闸门/首任务） */
export interface PipelineCreateResult {
  ok: true;
  stages: number;
  tasks: number;
  pipelineStatus: PipelineStatus;
  /** 诊断增强（非契约必填）：首阶段未派发时给出原因（manual 模式/subagent-limit 等） */
  dispatched?: false;
  dispatchReason?: DispatchStageReason;
  activeTask: {
    taskId: string;
    seq: number;
    title: string;
    stage: string;
    stageStatus: RoomTaskStageStatus;
    status: RoomTaskStatus;
  };
}

/**
 * 声明流水线 + 建任务 + 在本次调用内派发首阶段（设计 §22.8）：
 * - 已声明流水线的房间三段式拒绝（先 teardown，D44）；
 * - create 校验矩阵全复用 T1 的 readPipelineCreateInput（roster 名册来自房间快照）；
 * - 首阶段派发传 `parent`（工具层 = exec.agent，live Lead；无「Lead 不在线」窗口）。
 * manual 模式（autoAdvance=false）下 dispatchStage 按 T2 语义返回 manual-mode（首段保持
 * pending，等 Lead advance）——create 不绕过模式闸门。
 */
export async function createPipelineForRoom(
  deps: PipelineDeps,
  input: { roomId: string; body: unknown; parent?: unknown; signal?: AbortSignal },
): Promise<PipelineCreateResult> {
  const db = deps.openDb();
  const room = loadDispatchRoom(db, input.roomId);
  if (room === undefined) throw roomNotEnabled(input.roomId);
  const snapshot = loadPipeline(db, input.roomId);
  if (snapshot === undefined) throw roomNotEnabled(input.roomId);
  if (snapshot.definition !== null) {
    throw new PipelineApiError(
      'pipeline-already-declared',
      `会话 ${input.roomId} 已声明开发流水线`,
      '一个房间只能有一条开发流水线：先 teamagents_pipeline_control({action:"teardown"}) 拆除当前流水线（群聊历史保留），再重新 create。',
      '请求未被处理，流水线未创建。',
    );
  }
  const parsed = readPipelineCreateInput(input.body, room.members.map((member) => member.name));
  const definition: PipelineDefinition = {
    stages: parsed.stages,
    autoAdvance: parsed.autoAdvance,
    maxAttempts: parsed.maxAttempts,
  };
  const created = createPipeline(db, {
    roomId: input.roomId,
    definition,
    tasks: parsed.tasks,
    gen: { taskId: () => `task-${deps.requestId()}`, now: () => deps.gen.now() },
  });
  const dispatch = await dispatchStage(
    {
      roomId: input.roomId,
      ...(input.parent === undefined ? {} : { parent: input.parent }),
      ...(input.signal === undefined ? {} : { signal: input.signal }),
    },
    deps,
  );
  const active = getActiveRoomTask(db, input.roomId) ?? created[0];
  if (active === undefined) {
    // createPipeline 至少建 1 条任务（tasks 校验 1–50），这里只是防御兜底
    throw new PipelineApiError('create-empty', '流水线任务创建结果为空（内部错误）', '这是插件缺陷，不是调用姿势问题；稍后重试或反馈维护者。', '请求未完成，请用 teamagents_pipeline_status 确认当前台账。');
  }
  return {
    ok: true,
    // 诊断用：首阶段是否真的派发（manual 模式/subagent-limit 时 false），不进模型契约
    ...(dispatch.dispatched ? {} : { dispatched: false as const, dispatchReason: dispatch.reason }),
    stages: parsed.stages.length,
    tasks: created.length,
    pipelineStatus: getPipelineStatus(db, input.roomId) ?? 'running',
    activeTask: {
      taskId: active.taskId,
      seq: active.seq,
      title: active.title,
      stage: active.stage,
      stageStatus: active.stageStatus,
      status: active.status,
    },
  };
}

// ---- control 七动作（POST /pipeline/control 与 teamagents_pipeline_control 共用） ----

/** control 动作词表（设计 §22.7 动作表；顺序即 UI/契约词表） */
export const PIPELINE_CONTROL_ACTIONS = ['pause', 'resume', 'skip', 'retry', 'rebuild', 'advance', 'teardown'] as const;

export type PipelineControlAction = (typeof PIPELINE_CONTROL_ACTIONS)[number];

/** control 回执（契约 §2；task 仅 skip/retry/rebuild 出现，teardown 额外带 removedTasks） */
export interface PipelineControlResult {
  ok: true;
  action: PipelineControlAction;
  pipelineStatus: PipelineStatus;
  task?: PipelineControlTaskView;
  removedTasks?: number;
  /** advance 诊断（M2/O10）：未真正派发时出现（lead-offline/subagent-limit/inflight/task-not-pending） */
  dispatched?: false;
  dispatchReason?: DispatchStageReason;
}

/** 读请求体（非 JSON 对象 → 三段式） */
function controlBodyOf(body: unknown): Record<string, unknown> {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw new PipelineApiError(
      'body-invalid',
      '请求体必须是一个 JSON 对象',
      '请求体形如 {"action":"pause"}；action 取 pause/resume/skip/retry/rebuild/advance/teardown，skip/retry/rebuild 还需 taskId。',
      '请求未被处理，流水线状态未改动。',
    );
  }
  return body as Record<string, unknown>;
}

/** 读 action（词表外 → 三段式） */
function controlActionOf(raw: unknown): PipelineControlAction {
  if (typeof raw !== 'string' || !(PIPELINE_CONTROL_ACTIONS as readonly string[]).includes(raw)) {
    throw new PipelineApiError(
      'action-invalid',
      `action 不合法（收到 ${JSON.stringify(raw)}）`,
      `action 必须是 ${PIPELINE_CONTROL_ACTIONS.join('|')} 之一；例如 {"action":"pause"}。`,
      '请求未被处理，流水线状态未改动。',
    );
  }
  return raw as PipelineControlAction;
}

/** 任务定位（skip/retry/rebuild 必需；缺 taskId / 任务不存在 → 三段式） */
function requireTask(db: SqlDatabase, roomId: string, action: PipelineControlAction, rawTaskId: unknown): RoomTask {
  if (typeof rawTaskId !== 'string' || rawTaskId.trim() === '') {
    throw new PipelineApiError(
      'task-id-required',
      `动作 ${action} 需要 taskId`,
      `taskId 取 teamagents_pipeline_status 输出里 tasks[].taskId；例如 {"action":"${action}","taskId":"task-…"}。`,
      '请求未被处理，数据未改动。',
    );
  }
  const task = getRoomTask(db, roomId, rawTaskId);
  if (task === undefined) {
    throw new PipelineApiError(
      'task-not-found',
      `任务 ${rawTaskId} 不存在（可能已被 teardown 或跳过）`,
      '流水线任务 id 以 teamagents_pipeline_status 输出的 tasks[].taskId 为准；队列被拆除后用 pipeline_create 重建。',
      '请求未被处理，数据未改动。',
    );
  }
  return task;
}

/** 阶段定义（按任务当前 stage id 查；坏定义 → undefined） */
function stageOf(definition: PipelineDefinition, stageId: string): PipelineStage | undefined {
  return definition.stages.find((stage) => stage.id === stageId);
}

/** 名册里的阶段成员（大小写不敏感；create 已归一角色名） */
function stageMemberOf(room: DispatchRoom, stage: PipelineStage | undefined): DispatchMember | undefined {
  if (stage === undefined) return undefined;
  const target = stage.role.trim().toLowerCase();
  return room.members.find((member) => member.name.trim().toLowerCase() === target);
}

interface StageStopPlan {
  roleId: string;
  childSessionId: string;
}

/**
 * 对在跑成员会话发 fire-and-return interrupt（D53 机制；authority=user）。
 * 中断通道缺失/调用异常 → 三段式（防假成功：成员还在跑却把台账改成没在跑）。
 * @param label 错误文案里的主体（「阶段「dev」」/「成员 Dev（ad-hoc 执行）」）
 */
function interruptMemberSession(deps: PipelineDeps, member: DispatchMember, label: string): void {
  if (member.childSessionId === null) return;
  // P0 纪律（修复轮 3）：保留服务对象、方法调用（宿主 subagents.interrupt 实现读 this.manager，
  // 解构后裸调用会在生产炸成「中断失败」）。存在性判断保留原三段式。
  const subagents = deps.subagents;
  if (typeof subagents.interrupt !== 'function') {
    throw new PipelineApiError(
      'interrupt-unavailable',
      `停止${label}的执行失败：宿主 subagents 中断通道不可用`,
      '当前宿主组合缺少 subagents.interrupt；重启 DSH 或检查插件服务组合后重试（流水线状态未改动）。',
      '请求未被处理，流水线状态未改动。',
    );
  }
  try {
    subagents.interrupt(member.childSessionId, { kind: 'user' });
  } catch (error) {
    throw new PipelineApiError(
      'interrupt-failed',
      `停止${label}的执行失败：${error instanceof Error ? error.message : String(error)}`,
      '稍后重试；若持续失败，等该成员本轮自然结束后再操作（那时阶段已结算，可直接 retry）。',
      '请求未被处理，流水线状态未改动。',
    );
  }
}

/**
 * 停掉在跑阶段的执行（D53 机制）：interrupt（fire-and-return）+ 返回待在同一事务里
 * markMemberEnded 的成员行定位。只有「任务阶段 running + 成员行仍是这个 child + running」
 * 才需要中断（换段/终态后的旧 child 迟到事件本就由 stage_child 守卫忽略）。
 */
function planStageStop(room: DispatchRoom, task: RoomTask, stage: PipelineStage | undefined, deps: PipelineDeps): StageStopPlan | undefined {
  if (stage === undefined || task.stageStatus !== 'running' || task.stageChild === null) return undefined;
  const member = stageMemberOf(room, stage);
  if (member === undefined || member.childSessionId !== task.stageChild || member.memberStatus !== 'running') return undefined;
  interruptMemberSession(deps, member, `阶段「${stage.id}」`);
  return { roleId: member.roleId, childSessionId: member.childSessionId };
}

/** 同一事务里把在跑阶段成员行收口 ended（带 child 守卫；与 interrupt 配对使用） */
function applyStageStop(db: SqlWriter, roomId: string, stop: StageStopPlan | undefined): void {
  if (stop === undefined) return;
  markMemberEnded(db, { roomId, roleId: stop.roleId, childSessionId: stop.childSessionId });
}

/**
 * control 动作之后的派发驱动（M1）：工具路径手里有调用方 live Lead（`input.parent`）时优先
 * 直接用它作 parent 调 `dispatchStage`（与 create 的「无 lead-offline 窗口」同口径，减少
 * `agents.get` 瞬时不可用导致的「ok 但没派发」）；REST 无 exec 上下文时回落 `pipelineKick`
 * （内部 `deps.leadAgentOf`）。两条路径共享同一派发函数与闸门（paused/manual/容量/inflight），
 * 且都永不 reject。manual 模式下 dispatchStage 返回 manual-mode（不派发），与 kick 同口径。
 */
async function kickAfterControl(roomId: string, deps: PipelineDeps, parent: unknown | undefined, taskId?: string): Promise<void> {
  if (parent === undefined) {
    await pipelineKick(roomId, deps);
    return;
  }
  await dispatchStage({ roomId, ...(taskId === undefined ? {} : { taskId }), parent }, deps);
}

/**
 * 把阶段成员行收口 ended（带 child 守卫；**rebuild 必须无条件调用**）。
 * interrupt 可以条件化（只有真在跑才需要停），markMemberEnded 不能条件化：
 * 成员行若仍 idle/error 且保留 child，deliverToMember 的 resident 复用条件成立
 * （dispatch.ts:343-346）→ 重派走 subagents.prompt 继续用旧会话，D58「重派全新子会话」落空。
 * 与 REST rebuildMember 同口径；child 守卫未命中（并发重拉/脏行）时按「读到的 child」兜底置
 * ended（N1 收尾：带 child 条件，不误伤窗口内被重拉的新行）。
 */
function endStageMemberRow(db: SqlWriter, roomId: string, member: DispatchMember): void {
  if (member.memberStatus === 'ended' || member.memberStatus === 'not_started') return;
  if (member.childSessionId === null) {
    db.prepare("UPDATE room_members SET member_status = 'ended' WHERE room_id = ? AND role_id = ?").run(roomId, member.roleId);
    return;
  }
  if (markMemberEnded(db, { roomId, roleId: member.roleId, childSessionId: member.childSessionId })) return;
  db.prepare("UPDATE room_members SET member_status = 'ended' WHERE room_id = ? AND role_id = ? AND child_session_id = ?").run(
    roomId,
    member.roleId,
    member.childSessionId,
  );
}

/**
 * 执行一个 control 动作（设计 §22.7 动作表；工具与 REST 同一入口）。
 * @param input.parent - 仅 advance 用：工具层传 exec.agent（live Lead），REST 走 deps.leadAgentOf
 */
export async function controlPipeline(
  deps: PipelineDeps,
  input: { roomId: string; body: unknown; parent?: unknown },
): Promise<PipelineControlResult> {
  const db = deps.openDb();
  const room = loadDispatchRoom(db, input.roomId);
  if (room === undefined) throw roomNotEnabled(input.roomId);
  const body = controlBodyOf(input.body);
  const action = controlActionOf(body.action);
  const snapshot = loadPipeline(db, input.roomId);
  if (snapshot === undefined) throw roomNotEnabled(input.roomId);
  if (snapshot.definition === null) {
    throw new PipelineApiError(
      'pipeline-not-declared',
      `会话 ${input.roomId} 还没有声明开发流水线`,
      '先用 teamagents_pipeline_create 声明阶段与任务清单，再用 pipeline_control 控制队列。',
      '请求未被处理，流水线状态未改动。',
    );
  }
  const definition = snapshot.definition;
  const roomId = input.roomId;
  const statusNow = (): PipelineStatus => getPipelineStatus(db, roomId) ?? 'running';
  const now = (): string => deps.gen.now();

  switch (action) {
    case 'pause': {
      db.transaction(() => {
        setPipelineStatus(db, roomId, 'paused');
      })();
      return { ok: true, action, pipelineStatus: statusNow() };
    }

    case 'resume': {
      // 前置 paused（设计 §22.7 动作表）：running 时调用 resume 属调用姿势错误，三段式说明
      // 该用什么，而不是静默 kick（避免「resume 失败但看起来成功」）。
      if (snapshot.status !== 'paused') {
        throw new PipelineApiError(
          'not-paused',
          `流水线没有暂停（pipeline_status=${snapshot.status}），resume 无需调用`,
          'resume 只用于从 paused 恢复闸门；running 且任务卡住的：manual 流水线用 advance 驱动，失败任务用 retry 修复当前阶段。',
          '请求未被处理，流水线状态未改动。',
        );
      }
      db.transaction(() => {
        setPipelineStatus(db, roomId, 'running');
      })();
      // kick/dispatch 内部按 paused/manual/Lead 在线/容量逐条闸门校验（manual 模式只恢复闸门不派发）；
      // M1：工具路径优先用调用方 live Lead 作 parent，REST 路径回落 agents.get
      await kickAfterControl(roomId, deps, input.parent);
      return { ok: true, action, pipelineStatus: statusNow() };
    }

    case 'skip': {
      const task = requireTask(db, roomId, action, body.taskId);
      if (task.status === 'passed') {
        throw new PipelineApiError(
          'task-already-passed',
          `任务 #${task.seq}「${task.title}」已通过，不能跳过`,
          '已通过任务不可再改状态；看队列进度用 teamagents_pipeline_status，需要下一个任务直接用 advance/kick（正常情况下会自动推进）。',
          '请求未被处理，数据未改动。',
        );
      }
      if (task.status === 'cancelled') {
        throw new PipelineApiError(
          'task-already-cancelled',
          `任务 #${task.seq}「${task.title}」已被取消，不能重复跳过`,
          '已被取消/跳过的任务不重复处理；用 teamagents_pipeline_status 查看队列当前状态。',
          '请求未被处理，数据未改动。',
        );
      }
      const stage = stageOf(definition, task.stage);
      const stop = planStageStop(room, task, stage, deps);
      const ts = now();
      // M24 / D80：只有「这一轮真的跑过」才谈得上收尾——active（在跑/暂停在当前阶段）与
      // failed（已暂停等裁决、用户选择放弃）属于本轮结束；queued（还没开跑）只是把队尾任务
      // 取消，本轮仍在继续，绝不能收尾（否则本轮内的单任务成员会被清场、上下文丢失）。
      const endsRound = task.status === 'active' || task.status === 'failed';
      db.transaction(() => {
        applyStageStop(db, roomId, stop);
        // 任务 → cancelled 收敛到数据层（M10）：cancelRoomTask 明写「failed 终态 → cancelled」
        // 的唯一例外，passed/cancelled 仍被终态守卫拒绝；queued/active 同样走同一入口。
        if (!cancelRoomTask(db, { roomId, taskId: task.taskId, now: ts })) {
          throw new PipelineApiError('skip-failed', `任务 #${task.seq} 跳过失败：状态已变化`, '刷新 teamagents_pipeline_status 后重试。', '请求未被处理，数据未改动。');
        }
        if (endsRound) {
          const retired = retireTaskMembers(db, roomId);
          if (retired.length > 0) {
            postPipelineSystemMessage(db, {
              roomId,
              content: `流水线 · 本轮任务结束：${retired.join('、')} 已退场（下一轮重新拉起）`,
              meta: { taskId: task.taskId, seq: task.seq, stage: task.stage, round: Math.max(task.attempts, 1) },
              ts,
            });
          }
        }
        // 跳过即恢复：失败暂停的来源正是被跳过的任务（§22.7 末列语义）
        activateNextRoomTask(db, { roomId, now: ts });
        setPipelineStatus(db, roomId, 'running');
      })();
      const after = getRoomTask(db, roomId, task.taskId) ?? task;
      const taskView = controlTaskView(after);
      await kickAfterControl(roomId, deps, input.parent);
      return { ok: true, action, pipelineStatus: statusNow(), task: taskView };
    }

    case 'retry': {
      const task = requireTask(db, roomId, action, body.taskId);
      if (task.status === 'passed') {
        throw new PipelineApiError(
          'task-already-passed',
          `任务 #${task.seq}「${task.title}」已通过，无需重试`,
          '已通过任务不可再改状态；用 teamagents_pipeline_status 查看队列进度。',
          '请求未被处理，数据未改动。',
        );
      }
      if (task.status === 'cancelled') {
        throw new PipelineApiError(
          'task-already-cancelled',
          `任务 #${task.seq}「${task.title}」已取消，无法重试`,
          '已取消任务不能重开；需要它继续执行时重新 pipeline_create（先 teardown）并把它排进任务清单。',
          '请求未被处理，数据未改动。',
        );
      }
      if (task.status === 'queued') {
        throw new PipelineApiError(
          'task-not-started',
          `任务 #${task.seq}「${task.title}」尚未开始，无需重试`,
          '排队中的任务等前一条结算后自动开始；要看队列进度用 teamagents_pipeline_status。',
          '请求未被处理，数据未改动。',
        );
      }
      const ts = now();
      if (task.status === 'failed') {
        // 耗尽失败：重开回首 work 段、attempts=1（T1 reopenFailedRoomTask 已含状态守卫）
        const firstWork = definition.stages.find((stage) => stage.kind === 'work');
        if (firstWork === undefined) {
          throw new PipelineApiError('no-work-stage', '流水线没有 work 段，失败任务无处重开', '检查 stages 定义后 teardown 重建（首段必须是 work）。', '请求未被处理，数据未改动。');
        }
        db.transaction(() => {
          const reopened = reopenFailedRoomTask(db, { roomId, taskId: task.taskId, stage: firstWork.id, now: ts });
          if (!reopened) {
            throw new PipelineApiError('retry-failed', `任务 #${task.seq} 重开失败：状态已变化`, '刷新 teamagents_pipeline_status 后重试。', '请求未被处理，数据未改动。');
          }
          setPipelineStatus(db, roomId, 'running');
        })();
      } else {
        // active：error/aborted/判定缺失 → 当前段回 pending（attempts 不变，D49）；
        // running 卡死（插件重启丢 end 事件，D53）→ 先 interrupt + 行置 ended 再重派。
        if (task.stageStatus === 'passed') {
          throw new PipelineApiError(
            'stage-already-passed',
            `任务 #${task.seq} 的 ${task.stage} 阶段已通过，等待推进即可`,
            '阶段已通过时不需要 retry；auto 模式会自动派发下一阶段，manual 模式用 advance 驱动。',
            '请求未被处理，数据未改动。',
          );
        }
        const stop = planStageStop(room, task, stageOf(definition, task.stage), deps);
        db.transaction(() => {
          applyStageStop(db, roomId, stop);
          resetStageToPending(db, { roomId, taskId: task.taskId, now: ts });
          setPipelineStatus(db, roomId, 'running');
        })();
      }
      const after = getRoomTask(db, roomId, task.taskId) ?? task;
      const taskView = controlTaskView(after);
      await kickAfterControl(roomId, deps, input.parent, task.taskId);
      return { ok: true, action, pipelineStatus: statusNow(), task: taskView };
    }

    case 'rebuild': {
      const task = requireTask(db, roomId, action, body.taskId);
      if (task.status !== 'active') {
        throw new PipelineApiError(
          'task-not-active',
          `只有进行中任务的当前阶段可以重建（任务 #${task.seq} 当前是 ${task.status}）`,
          'rebuild 只换「当前 sticky 阶段」的会话；任务尚未开始/已结束无需重建，failed 任务用 retry 重开。',
          '请求未被处理，数据未改动。',
        );
      }
      const stage = stageOf(definition, task.stage);
      if (stage === undefined) {
        // 定义缺失/脏数据：不能断言「这是 fresh 阶段」——给通用三段式（M9）
        throw new PipelineApiError(
          'stage-unknown',
          `任务 #${task.seq} 当前阶段「${task.stage}」不在流水线定义里`,
          '流水线定义可能已损坏：先 teamagents_pipeline_status 核对 stages；修复定义用 teardown 后重新 create，或对 failed 任务用 retry 回 work 段。',
          '请求未被处理，数据未改动。',
        );
      }
      const member = stageMemberOf(room, stage);
      if (member === undefined) {
        throw new PipelineApiError(
          'member-missing',
          `名册里没有阶段角色「${stage.role}」`,
          '房间名册快照里找不到该角色（角色被删/改名）；换一个阶段角色，或 teardown 后按当前名册重新 create。',
          '请求未被处理，数据未改动。',
        );
      }
      // M24 / D80：单任务成员在本轮内也有可复用的会话，rebuild（换本轮会话）对两种策略都成立。
      const stop = planStageStop(room, task, stage, deps);
      if (stop === undefined && member.memberStatus === 'running' && member.childSessionId !== null) {
        // N1（幽灵 run）：任务阶段不在跑，但该常驻成员正 running 于另一个 child（流水线房间允许
        // ad-hoc dispatch / @，任务阶段可能停在 pending/error 而成员在忙别的）——只把成员行置
        // ended 会留下旧 child 继续跑，其事件因 child 反查不到房间而不进群。先 interrupt 止住旧
        // run 再收口（与在跑阶段同机制；interrupt 失败 → 三段式、台账未改）。
        interruptMemberSession(deps, member, `成员 ${member.name}（ad-hoc 执行）`);
      }
      const ts = now();
      db.transaction(() => {
        if (stop !== undefined) {
          applyStageStop(db, roomId, stop);
        } else {
          // I1（D58）：interrupt 可条件化（只有真在跑才要停），**markMemberEnded 不可条件化**——
          // 否则 idle/error 行的 resident 复用分支会让重派继续用旧会话。这里对非在跑态补
          // 行收口（带 child 守卫，与 REST rebuildMember 同口径），保证重派必然 startActivation。
          endStageMemberRow(db, roomId, member);
        }
        // 原阶段回 pending（attempts 不变），派发时 resident 行已 ended → startActivation 全新子会话
        resetStageToPending(db, { roomId, taskId: task.taskId, now: ts });
        setPipelineStatus(db, roomId, 'running');
      })();
      const after = getRoomTask(db, roomId, task.taskId) ?? task;
      const taskView = controlTaskView(after);
      await kickAfterControl(roomId, deps, input.parent, task.taskId);
      return { ok: true, action, pipelineStatus: statusNow(), task: taskView };
    }

    case 'advance': {
      if (snapshot.status === 'paused') {
        throw new PipelineApiError(
          'pipeline-paused',
          '流水线已暂停，advance 不可用',
          '先 teamagents_pipeline_control({action:"resume"}) 恢复闸门，再 advance 逐段驱动（paused 时 pending 阶段本就不会派发）。',
          '请求未被处理，流水线状态未改动。',
        );
      }
      const active = getActiveRoomTask(db, roomId);
      if (active === undefined || !hasPendingStage(db, roomId)) {
        throw new PipelineApiError(
          'no-pending-stage',
          '当前没有待派发的阶段',
          '只有 active 任务处于 pending 阶段时 advance 才有效；auto 模式下结算会自动派发，manual 模式等上一阶段结算后再 advance。',
          '请求未被处理，流水线状态未改动。',
        );
      }
      // manual:true 跳过 autoAdvance 闸门（advance 就是 manual 模式的驱动键；D48）
      const dispatched = await dispatchStage(
        {
          roomId,
          taskId: active.taskId,
          manual: true,
          ...(input.parent === undefined ? {} : { parent: input.parent }),
        },
        deps,
      );
      // 如实回报派发结果（M2/O10）：lead-offline / subagent-limit / inflight / task-not-pending
      // 时不能只回 ok:true 而无信息（契约 §2 未禁可选诊断键；客户端忽略未知键）。
      return {
        ok: true,
        action,
        pipelineStatus: statusNow(),
        ...(dispatched.dispatched ? {} : { dispatched: false as const, dispatchReason: dispatched.reason }),
      };
    }

    case 'teardown': {
      if (body.confirm !== true) {
        throw new PipelineApiError(
          'confirm-required',
          '拆除流水线需要确认',
          '带上 confirm: true 再调用：teardown 会把在途任务收尾为 cancelled 并删除全部任务行（群聊历史保留）。',
          '请求未被处理，流水线未拆除。',
        );
      }
      const active = getActiveRoomTask(db, roomId);
      if (active !== undefined && active.stageStatus === 'running') {
        throw new PipelineApiError(
          'stage-running',
          `任务 #${active.seq} 的 ${active.stage} 阶段正在执行，不能拆除流水线`,
          '先 teamagents_pipeline_control({action:"pause"}) 暂停并等当前阶段结算，或 skip 跳过该任务后再 teardown。',
          '请求未被处理，流水线未拆除。',
        );
      }
      const ts = now();
      // M24 / D80：拆除流水线 = 本轮结束 → 收尾单任务成员（常驻不动）。三步同事务：
      // 拆除（内部自带事务 → SAVEPOINT 嵌套）、成员收尾、播报，任一失败整体回滚，
      // 不留「已拆掉流水线但成员没退场 / 没播报」的半成品。
      const removed = db.transaction(() => {
        const result = teardownPipeline(db, { roomId, now: ts });
        const retired = retireTaskMembers(db, roomId);
        if (retired.length > 0) {
          postPipelineSystemMessage(db, {
            roomId,
            content: `流水线 · 本轮任务结束：${retired.join('、')} 已退场（下一轮重新拉起）`,
            meta: { taskId: active?.taskId ?? '', seq: active?.seq ?? 0, stage: active?.stage ?? '', round: Math.max(active?.attempts ?? 1, 1) },
            ts,
          });
        }
        return result;
      })();
      // pipelineStatus：teardown 后闸门不复存在，`statusNow()` 回落「未声明缺省 running」这个
      // 哨兵值（契约 §2 未定义 teardown 的该字段；客户端只认 running/paused，给 null 会被
      // parseControlReceipt 判为失败响应）。语义上只在 GET 的 enabled:false 两态里有意义。
      return { ok: true, action, pipelineStatus: statusNow(), removedTasks: removed.deleted };
    }
  }
}

// ---- reset_team（D59；房间级，独立于 control 动作表） --------------------------------

/** reset_team 回执（契约 §4） */
export interface ResetTeamResult {
  ok: true;
  cleared: number;
  interrupted: number;
  systemSeq: number;
}

/**
 * 团队重置（D59，设计 §22.7；M24 / D80：语义 =「结束本轮」）：对**全部 task 生命周期成员**
 * 清理调度簿记（单事务）——running 先 interrupt（fire-and-return）+ markMemberEnded；随后
 * child_session_id/child_name 置 NULL、member_status → not_started、dispatch_count 归零。
 * **resident 一律不动**。
 * - `pipeline_status=running` 且已声明流水线 → 三段式拒绝（A4，先 pause/teardown）；
 * - 收尾 system 播报「本轮结束：N 个单任务成员已收尾（M 个在跑已中断），下一轮 @/派发将拉起全新子代理」。
 */
export function resetTeam(deps: PipelineDeps, roomId: string): ResetTeamResult {
  const db = deps.openDb();
  const room = loadDispatchRoom(db, roomId);
  if (room === undefined) throw roomNotEnabled(roomId);
  const snapshot = loadPipeline(db, roomId);
  if (snapshot !== undefined && snapshot.definition !== null && snapshot.status === 'running') {
    throw new PipelineApiError(
      'pipeline-running',
      '开发流水线正在自动推进（pipeline_status=running），不能重置团队',
      '先 teamagents_pipeline_control({action:"pause"}) 暂停并等当前阶段结算，或 {action:"teardown"} 拆除流水线后重试；典型节奏是流水线跑完 → teardown → reset_team → 贴下一批任务清单。',
      '请求未被处理，团队簿记未改动。',
    );
  }
  const taskMembers = room.members.filter((member) => member.lifecycle === 'task');
  const running = taskMembers.filter((member) => member.memberStatus === 'running' && member.childSessionId !== null);
  // P0：服务对象 + 方法调用（宿主 interrupt 实现读 this.manager；见 interruptMemberSession 注释）
  const subagents = deps.subagents;
  if (running.length > 0 && typeof subagents.interrupt !== 'function') {
    throw new PipelineApiError(
      'interrupt-unavailable',
      '重置团队失败：宿主 subagents 中断通道不可用',
      '当前宿主组合缺少 subagents.interrupt；重启 DSH 或检查插件服务组合后重试（团队簿记未改动）。',
      '请求未被处理，团队簿记未改动。',
    );
  }
  let interrupted = 0;
  for (const member of running) {
    try {
      // 非空断言只是去掉 TS 的窄化丢失（调用形式仍是方法调用 → 宿主 this 绑定不变）
      subagents.interrupt!(member.childSessionId!, { kind: 'user' });
      interrupted += 1;
    } catch (error) {
      throw new PipelineApiError(
        'interrupt-failed',
        `中断在跑成员 ${member.name} 失败：${error instanceof Error ? error.message : String(error)}`,
        '稍后重试；已发出的中断指令不会回滚，刷新名册确认成员状态后再操作。',
        '请求未完成：部分在跑成员可能已收到中断指令，团队簿记未改动。',
      );
    }
  }
  const systemSeq = db.transaction(() => {
    for (const member of taskMembers) {
      if (member.childSessionId !== null) {
        markMemberEnded(db, { roomId, roleId: member.roleId, childSessionId: member.childSessionId });
      }
      db.prepare(
        // M14 / D65：写域声明随簿记一起清空——重拉成员后若保留旧声明会复活上一轮提示。
        "UPDATE room_members SET child_session_id = NULL, child_name = NULL, member_status = 'not_started', dispatch_count = 0, write_scopes = '[]' WHERE room_id = ? AND role_id = ?",
      ).run(roomId, member.roleId);
    }
    return postSystemMessage(
      db,
      roomId,
      `本轮结束：${taskMembers.length} 个单任务成员已收尾（${interrupted} 个在跑已中断），下一轮 @/派发将拉起全新子代理`,
      deps.gen,
    );
  })();
  return { ok: true, cleared: taskMembers.length, interrupted, systemSeq };
}

// ---- rebuild（D58 通用面：给成员换一个新会话） ---------------------------------------

/** rebuild 回执（契约 §3） */
export interface RebuildMemberResult {
  ok: true;
  roleId: string;
  childSessionId: null;
  memberStatus: string;
}

/**
 * 成员重建（D58，零新状态机）：interrupt（如在跑）+ 行收口为 ended；下一次派发/@ 自然走
 * 投递矩阵的 ended → startActivation 新会话。
 * - M24 / D80：单任务成员（task）同样可重建——它的会话在本轮内是复用的，换会话有意义；
 * - not_started：幂等成功（已是「未激活」等价态，不改行）。
 */
export function rebuildMember(deps: PipelineDeps, input: { roomId: string; roleId: string }): RebuildMemberResult {
  const db = deps.openDb();
  const room = loadDispatchRoom(db, input.roomId);
  if (room === undefined) throw roomNotEnabled(input.roomId);
  const member = room.members.find((entry) => entry.roleId === input.roleId);
  if (member === undefined) {
    throw new PipelineApiError(
      'member-not-found',
      `名册里没有成员 roleId「${input.roleId}」`,
      `GET /teamagents/sessions/${input.roomId} 的 roster 取成员的 roleId 后再重建（成员栏重建按钮传的就是它）。`,
      '请求未被处理，成员状态未改动。',
      404,
    );
  }
  // not_started：幂等成功（没有会话可重建，也不写行——名册显示保持「未激活」）
  if (member.memberStatus === 'not_started') {
    return { ok: true, roleId: member.roleId, childSessionId: null, memberStatus: 'not_started' };
  }
  if (member.memberStatus === 'running' && member.childSessionId !== null) {
    // P0：服务对象 + 方法调用（宿主 interrupt 实现读 this.manager；见 interruptMemberSession 注释）
    const subagents = deps.subagents;
    if (typeof subagents.interrupt !== 'function') {
      throw new PipelineApiError(
        'interrupt-unavailable',
        `重建成员 ${member.name} 失败：宿主 subagents 中断通道不可用`,
        '当前宿主组合缺少 subagents.interrupt；重启 DSH 或检查插件服务组合后重试（成员状态未改动）。',
        '请求未被处理，成员状态未改动。',
      );
    }
    try {
      subagents.interrupt(member.childSessionId, { kind: 'user' });
    } catch (error) {
      throw new PipelineApiError(
        'interrupt-failed',
        `重建成员 ${member.name} 失败：${error instanceof Error ? error.message : String(error)}`,
        '稍后重试；若持续失败，等它本轮自然结束后再重建。',
        '请求未被处理，成员状态未改动。',
      );
    }
  }
  db.transaction(() => {
    // 与 control rebuild 同口径的「行收口」：带 child 守卫，未命中按 role 兜底置 ended
    endStageMemberRow(db, room.sessionId, member);
  })();
  return { ok: true, roleId: member.roleId, childSessionId: null, memberStatus: 'ended' };
}
