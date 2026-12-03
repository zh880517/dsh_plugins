// 开发流水线数据层（M12 / 设计 §22.2）：room_tasks 任务台账 CRUD + rooms.pipeline 定义读写。
//
// 纯逻辑：不 import node:；数据库访问只经 SqlDatabase/SqlWriter 最小接口；task id 与时钟由
// PipelineTaskIdGen 注入（Host 用 node:crypto/Date，测试给确定性假件）。本层**不含状态机**
// （阶段流转、判定解析、派发都在 pipeline 状态机/Host 侧）：这里只做台账读写、终态冻结、
// 队列激活与 JSON 边界，供状态机与 teamagents_pipeline_* 工具复用。
//
// 词汇表（DB 列 snake_case，出接口 camelCase；设计 §22.2）：
// - status: queued|active|passed|failed|cancelled
// - stageStatus: pending|running|passed|failed|error|aborted
// - pipelineStatus: running|paused
import type { SqlDatabase, SqlWriter } from './db.js';
import {
  parsePipelineDefinition,
  serializePipelineDefinition,
  type PipelineDefinition,
  type PipelineStage,
  type PipelineTaskInput,
} from './validation.js';

/** 任务级状态（设计 §22.3 图一） */
export type RoomTaskStatus = 'queued' | 'active' | 'passed' | 'failed' | 'cancelled';

/** 阶段级状态（active 任务的当前阶段；设计 §22.3 图二） */
export type RoomTaskStageStatus = 'pending' | 'running' | 'passed' | 'failed' | 'error' | 'aborted';

/** 房间流水线闸门状态（只有声明了流水线的房间才有意义） */
export type PipelineStatus = 'running' | 'paused';

/** 终态集合：进入后 stage/stage_status 冻结，任何更新被拒绝（设计 §22.3 终态冻结） */
export const TERMINAL_ROOM_TASK_STATUSES: readonly RoomTaskStatus[] = ['passed', 'failed', 'cancelled'];

/**
 * 房间任务板上限（M14 / 设计 §24.5 / D64）：
 * **计数口径 = `room_tasks` 全部行**（含 passed/failed/cancelled 终态；teardown 才清空）；
 * `createPipeline` 按「当前行数 + 本次新建条数」做**严格上限**判定，超限明确失败（三段式拒绝），
 * **不自动裁剪任何行**——用户数据不静默删除。上限是部署值（对齐宿主「上限是部署值、明确失败」口径）。
 */
export const ROOM_TASK_LIMIT = 200;

const ROOM_TASK_STATUSES: readonly RoomTaskStatus[] = ['queued', 'active', 'passed', 'failed', 'cancelled'];
const STAGE_STATUSES: readonly RoomTaskStageStatus[] = ['pending', 'running', 'passed', 'failed', 'error', 'aborted'];

/** 数据层受控失败（工具层映射成三段式；state 段由工具层补） */
export type PipelineDataErrorCode =
  | 'room-not-found'
  | 'pipeline-not-declared'
  | 'pipeline-already-declared'
  | 'pipeline-no-work-stage'
  | 'active-task-exists'
  | 'empty-task-list'
  | 'task-conflict'
  | 'invalid-work-stage'
  | 'room-task-limit';

/** 流水线数据层拒绝：可预期、不崩；message 即「错在哪」 */
export class PipelineDataError extends Error {
  constructor(
    readonly code: PipelineDataErrorCode,
    message: string,
  ) {
    super(message);
  }
}

/**
 * node:sqlite 的约束冲突（PK / UNIQUE / partial unique）：写路径捕获后映射成
 * PipelineDataError('task-conflict')，避免原始 SQLITE_CONSTRAINT 穿透到工具层（F3）。
 * 不按 errcode 硬编码——不同约束（19/1555/2067…）都以 errstr/message 的 "constraint" 标识。
 */
function isConstraintViolation(error: unknown): boolean {
  const candidate = error as { errstr?: unknown; message?: unknown } | null;
  const errstr = typeof candidate?.errstr === 'string' ? candidate.errstr : '';
  if (errstr.toLowerCase().includes('constraint')) return true;
  const message = typeof candidate?.message === 'string' ? candidate.message : '';
  return /constraint failed|UNIQUE constraint/i.test(message);
}

/** 建任务需要的 id/时钟注入（与 db.ts 的 IdGen 同风格：Host 用 randomUUID + Date 装配） */
export interface PipelineTaskIdGen {
  taskId(): string;
  now(): string;
}

/** 台账行（工具/REST 输出形态；artifacts 已反序列化成数组，handoffPath 可空） */
export interface RoomTask {
  roomId: string;
  taskId: string;
  /** 房内任务序（1 起 = 执行顺序） */
  seq: number;
  title: string;
  detail: string;
  /** 当前阶段 id（queued/终态保留语义见 rowToTask 注释） */
  stage: string;
  stageStatus: RoomTaskStageStatus;
  /** 当前阶段派发的子会话 id（结算匹配 + 迟到事件守卫；无 = null） */
  stageChild: string | null;
  /** 已派发的重做轮数（0 = 未开始） */
  attempts: number;
  /** 阶段派发单调计数（档案文件命名） */
  dispatchNo: number;
  status: RoomTaskStatus;
  /** 任务累计产物路径（DB 里是 JSON 数组；坏 JSON 降级 []） */
  artifacts: string[];
  /** 最近一次阶段结论摘要（≤40 行，文本） */
  handoff: string;
  /** 结论全文档案文件绝对路径（NULL = 降级只留摘要） */
  handoffPath: string | null;
  createdAt: string;
  updatedAt: string;
}

interface RoomTaskRow {
  room_id: string;
  task_id: string;
  seq: number;
  title: string;
  detail: string;
  stage: string;
  stage_status: string;
  stage_child: string | null;
  attempts: number;
  dispatch_no: number;
  status: string;
  artifacts: string;
  handoff: string;
  handoff_path: string | null;
  created_at: string;
  updated_at: string;
}

const ROOM_TASK_COLUMNS =
  'room_id, task_id, seq, title, detail, stage, stage_status, stage_child, attempts, dispatch_no, status, artifacts, handoff, handoff_path, created_at, updated_at';

/** 库列 → status：未知历史脏值退回 queued（读路径不崩；写路径只写合法值） */
function toTaskStatus(raw: string): RoomTaskStatus {
  return ROOM_TASK_STATUSES.includes(raw as RoomTaskStatus) ? (raw as RoomTaskStatus) : 'queued';
}

/** 库列 → stage_status：未知历史脏值退回 pending */
function toStageStatus(raw: string): RoomTaskStageStatus {
  return STAGE_STATUSES.includes(raw as RoomTaskStageStatus) ? (raw as RoomTaskStageStatus) : 'pending';
}

/** 库列 → pipeline_status：只有 paused 是另一态，其余（含 NULL/脏值）按 running */
function toPipelineStatus(raw: string | null): PipelineStatus {
  return raw === 'paused' ? 'paused' : 'running';
}

/** 是否终态（passed/failed/cancelled） */
export function isTerminalRoomTaskStatus(status: RoomTaskStatus): boolean {
  return TERMINAL_ROOM_TASK_STATUSES.includes(status);
}

/** artifacts 列 JSON → 字符串数组：坏 JSON / 非数组 → []，数组里的非字符串项按条丢弃 */
export function parseArtifacts(raw: string): string[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  return parsed.filter((item): item is string => typeof item === 'string');
}

/** 字符串数组 → artifacts 列 JSON（空数组 = '[]'；调用方负责去重/上限） */
export function serializeArtifacts(artifacts: readonly string[]): string {
  return JSON.stringify(artifacts);
}

/** 库行 → 台账行（artifacts 反序列化；缺字段回填缺省） */
function rowToTask(row: RoomTaskRow): RoomTask {
  return {
    roomId: row.room_id,
    taskId: row.task_id,
    seq: row.seq,
    title: row.title,
    detail: row.detail,
    stage: row.stage,
    stageStatus: toStageStatus(row.stage_status),
    stageChild: row.stage_child,
    attempts: row.attempts,
    dispatchNo: row.dispatch_no,
    status: toTaskStatus(row.status),
    artifacts: parseArtifacts(row.artifacts),
    handoff: typeof row.handoff === 'string' ? row.handoff : '',
    handoffPath: row.handoff_path,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** 交接档案缺失导致的结算降级原因（M14 / §24.7 / D66） */
export type HandoffDegradedReason = 'handoff-archive-failed';

/**
 * 结算降级判定——**全仓唯一真源**（审查 M2 收敛）：`handoff` 非空（有结论摘要）而
 * `handoff_path` 为 NULL（档案没落盘）→ `'handoff-archive-failed'`；否则 null
 * （`handoff` 空 = 无结论，不算降级；路径有值 = 档案可读全文）。
 *
 * 两个消费方：
 * - `pipeline.ts` 结算时判定落盘是否失败（失败要清旧路径，M2 口径）；
 * - `pipeline-api.ts` 的 status 投影（由 room_tasks 两列派生 `tasks[].degraded`）。
 * 两边共用同一条件，避免枚举/判断各写一份后漂移。
 */
export function handoffDegraded(input: { handoff: string; handoffPath: string | null }): HandoffDegradedReason | null {
  if (input.handoff.trim() === '' || input.handoffPath !== null) return null;
  return 'handoff-archive-failed';
}

/** 流水线定义 + 闸门状态（rooms 行的两列投影） */
export interface PipelineSnapshot {
  /** 解析后的定义；null = 未声明流水线（非流水线房间零变化） */
  definition: PipelineDefinition | null;
  status: PipelineStatus;
}

/**
 * 读房间流水线（rooms.pipeline + rooms.pipeline_status）。
 * @returns 房间不存在 → undefined；房间存在但未声明流水线 → {definition:null,status:'running'}
 */
export function loadPipeline(db: SqlDatabase, roomId: string): PipelineSnapshot | undefined {
  const row = db.prepare('SELECT pipeline, pipeline_status FROM rooms WHERE id = ?').get(roomId) as
    | { pipeline: string | null; pipeline_status: string | null }
    | undefined;
  if (row === undefined) return undefined;
  return { definition: parsePipelineDefinition(row.pipeline), status: toPipelineStatus(row.pipeline_status) };
}

/** 读流水线定义（undefined = 房间不存在；null = 未声明；坏 JSON 也降级 null） */
export function getPipelineDefinition(db: SqlDatabase, roomId: string): PipelineDefinition | null | undefined {
  return loadPipeline(db, roomId)?.definition;
}

/** 读闸门状态（房间不存在 → undefined；未声明流水线的房间也返回缺省 running） */
export function getPipelineStatus(db: SqlDatabase, roomId: string): PipelineStatus | undefined {
  return loadPipeline(db, roomId)?.status;
}

/**
 * 写流水线定义（rooms.pipeline JSON，camelCase 键；room 不存在返回 false）。
 * 不覆盖 pipeline_status——闸门状态由 setPipelineStatus / create 流程单独管理。
 */
export function writePipelineDefinition(db: SqlWriter, roomId: string, definition: PipelineDefinition): boolean {
  const result = db.prepare('UPDATE rooms SET pipeline = ? WHERE id = ?').run(serializePipelineDefinition(definition), roomId);
  return Number(result.changes) > 0;
}

/** 写闸门状态（running|paused；room 不存在返回 false） */
export function setPipelineStatus(db: SqlWriter, roomId: string, status: PipelineStatus): boolean {
  const result = db.prepare('UPDATE rooms SET pipeline_status = ? WHERE id = ?').run(status, roomId);
  return Number(result.changes) > 0;
}

/** 房间任务表（按 seq 升序 = 执行顺序） */
export function listRoomTasks(db: SqlDatabase, roomId: string): RoomTask[] {
  const rows = db
    .prepare(`SELECT ${ROOM_TASK_COLUMNS} FROM room_tasks WHERE room_id = ? ORDER BY seq ASC`)
    .all(roomId) as RoomTaskRow[];
  return rows.map(rowToTask);
}

/** 按 (room_id, task_id) 取单条；不存在返回 undefined */
export function getRoomTask(db: SqlDatabase, roomId: string, taskId: string): RoomTask | undefined {
  const row = db
    .prepare(`SELECT ${ROOM_TASK_COLUMNS} FROM room_tasks WHERE room_id = ? AND task_id = ?`)
    .get(roomId, taskId) as RoomTaskRow | undefined;
  return row === undefined ? undefined : rowToTask(row);
}

/** 取房间当前 active 任务（partial unique 索引保证每房最多一条）；无则 undefined */
export function getActiveRoomTask(db: SqlDatabase, roomId: string): RoomTask | undefined {
  const row = db
    .prepare(`SELECT ${ROOM_TASK_COLUMNS} FROM room_tasks WHERE room_id = ? AND status = 'active' LIMIT 1`)
    .get(roomId) as RoomTaskRow | undefined;
  return row === undefined ? undefined : rowToTask(row);
}

/**
 * 按 stage_child（当前阶段派发的子会话 id）反查任务行；未命中 undefined（迟到/无关事件守卫用）。
 * **只匹配 active 行**：sticky 阶段的 `stage_child` 在全流程恒为同一 childId，而终态任务冻结时
 * 不清空它（设计 §22.3）——同房间可能同时存在「旧终态行 + 新 active 行」持有同一 childId，
 * 不限定 active 会依赖未定义的扫描顺序，可能把合法结算当迟到事件吞掉。
 */
export function findRoomTaskByStageChild(db: SqlDatabase, roomId: string, stageChild: string): RoomTask | undefined {
  const row = db
    .prepare(`SELECT ${ROOM_TASK_COLUMNS} FROM room_tasks WHERE room_id = ? AND stage_child = ? AND status = 'active' LIMIT 1`)
    .get(roomId, stageChild) as RoomTaskRow | undefined;
  return row === undefined ? undefined : rowToTask(row);
}

/** 房间任务数（state/REST 摘要用） */
export function countRoomTasks(db: SqlDatabase, roomId: string): number {
  const row = db.prepare('SELECT COUNT(*) AS n FROM room_tasks WHERE room_id = ?').get(roomId) as { n: number };
  return row.n;
}

/** 首个 work 段（队列激活/回退缺省目标）；定义里没有 work 段 → undefined */
export function firstWorkStage(definition: PipelineDefinition): PipelineStage | undefined {
  return definition.stages.find((stage) => stage.kind === 'work');
}

/** 批量建任务的入参 */
export interface CreateRoomTasksInput {
  roomId: string;
  tasks: readonly PipelineTaskInput[];
  gen: PipelineTaskIdGen;
}

/**
 * 批量建任务（依赖已声明的流水线定义确定首段）：
 * - task_id 由 gen.taskId() 生成（Host = `task-<uuid>`）；seq 从房内 MAX(seq)+1 连续递增；
 * - **首条 active + stage=首 work 段 + stage_status=pending**，其余 queued（stage=''、pending）；
 * - 一房一 active 不变式：已有 active 任务 → PipelineDataError('active-task-exists')。
 * 整批同一事务（任一插入失败整批回滚）。
 *
 * @returns 新任务行（按 seq 升序）
 */
export function createRoomTasks(db: SqlWriter, input: CreateRoomTasksInput): RoomTask[] {
  const snapshot = loadPipeline(db, input.roomId);
  if (snapshot === undefined) {
    throw new PipelineDataError('room-not-found', `会话 ${input.roomId} 未开启 TeamAgents 群聊`);
  }
  if (snapshot.definition === null) {
    throw new PipelineDataError('pipeline-not-declared', `会话 ${input.roomId} 未声明流水线`);
  }
  const firstWork = firstWorkStage(snapshot.definition);
  if (firstWork === undefined) {
    throw new PipelineDataError('pipeline-no-work-stage', `会话 ${input.roomId} 的流水线没有 work 段`);
  }
  if (input.tasks.length === 0) {
    throw new PipelineDataError('empty-task-list', '任务清单为空');
  }
  return db.transaction(() => {
    // active 预检放在事务内复查（rooms.ts 的同款惯例，F3）：直接调用方在检查与写之间有窗口时，
    // 由 partial unique 兜底也会在下面映射成受控错误，而不是原始 SQLITE_CONSTRAINT。
    if (getActiveRoomTask(db, input.roomId) !== undefined) {
      throw new PipelineDataError('active-task-exists', `会话 ${input.roomId} 已有 active 任务（一房最多一个）`);
    }
    const max = db.prepare('SELECT COALESCE(MAX(seq), 0) AS max FROM room_tasks WHERE room_id = ?').get(input.roomId) as {
      max: number;
    };
    const now = input.gen.now();
    const insert = db.prepare(
      'INSERT INTO room_tasks (room_id, task_id, seq, title, detail, stage, stage_status, stage_child, attempts, dispatch_no, status, artifacts, handoff, handoff_path, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 0, 0, ?, ?, ?, NULL, ?, ?)',
    );
    try {
      input.tasks.forEach((task, index) => {
        const active = index === 0;
        insert.run(
          input.roomId,
          input.gen.taskId(),
          max.max + index + 1,
          task.title,
          task.detail ?? '',
          active ? firstWork.id : '',
          'pending',
          active ? 'active' : 'queued',
          '[]',
          '',
          now,
          now,
        );
      });
    } catch (error) {
      // PK(task_id) / UNIQUE(room_id, seq) / partial unique 冲突：事务回滚后给出受控错误
      if (isConstraintViolation(error)) {
        throw new PipelineDataError(
          'task-conflict',
          `会话 ${input.roomId} 建任务冲突（task_id 或 seq 重复）：整批已回滚；请重试或 teardown 后重建流水线`,
        );
      }
      throw error;
    }
    return listRoomTasks(db, input.roomId).filter((task) => task.seq > max.max);
  })();
}

/** 声明流水线 + 批量建任务（`teamagents_pipeline_create` 的数据面，单事务） */
export interface CreatePipelineInput {
  roomId: string;
  definition: PipelineDefinition;
  tasks: readonly PipelineTaskInput[];
  gen: PipelineTaskIdGen;
}

/**
 * 声明流水线并建任务（原子）：已声明流水线的房间拒绝（D44「一房一流水线」，先 teardown），
 * 任务板容量不足拒绝（§24.5 / D64：计数 = 全部历史行含终态 + 本次新建条数，**严格上限**，
 * 拒绝时给准确数字），随后写 rooms.pipeline + rooms.pipeline_status='running' 并批量建任务
 * （首条激活）。
 */
export function createPipeline(db: SqlWriter, input: CreatePipelineInput): RoomTask[] {
  return db.transaction(() => {
    const snapshot = loadPipeline(db, input.roomId);
    if (snapshot === undefined) {
      throw new PipelineDataError('room-not-found', `会话 ${input.roomId} 未开启 TeamAgents 群聊`);
    }
    if (snapshot.definition !== null) {
      throw new PipelineDataError('pipeline-already-declared', `会话 ${input.roomId} 已声明流水线（先 teardown 再重建）`);
    }
    // M14 / D64（修复轮 1 拍板：严格上限）：容量按「当前行数 + 本次新建条数」判定，
    // 否则软上限会允许 199 + 50 = 249 行、上限形同虚设。**不裁剪、不静默丢历史**：超了就
    // 明确失败，由调用方决定 teardown 清历史还是换新会话。countRoomTasks 是既有读接口。
    const existing = countRoomTasks(db, input.roomId);
    const incoming = input.tasks.length;
    if (existing + incoming > ROOM_TASK_LIMIT) {
      throw new PipelineDataError(
        'room-task-limit',
        `会话 ${input.roomId} 的任务板容量不足（当前 ${existing} 行 + 本次 ${incoming} 条 / 上限 ${ROOM_TASK_LIMIT} 行，含已完成/已取消的历史任务）`,
      );
    }
    writePipelineDefinition(db, input.roomId, input.definition);
    setPipelineStatus(db, input.roomId, 'running');
    return createRoomTasks(db, { roomId: input.roomId, tasks: input.tasks, gen: input.gen });
  })();
}

/** 台账行可更新字段（camelCase；缺省字段不动，null 可显式清空 stage_child/handoff_path） */
export interface RoomTaskPatch {
  stage?: string;
  stageStatus?: RoomTaskStageStatus;
  stageChild?: string | null;
  attempts?: number;
  dispatchNo?: number;
  artifacts?: readonly string[];
  handoff?: string;
  handoffPath?: string | null;
}

interface Assignment {
  columns: string[];
  values: unknown[];
}

/** RoomTaskPatch → SET 片段（只拼出现过的键；artifacts 走 JSON 序列化；undefined = 不动，null = 清空） */
function patchAssignments(patch: RoomTaskPatch): Assignment {
  const columns: string[] = [];
  const values: unknown[] = [];
  if (patch.stage !== undefined) {
    columns.push('stage = ?');
    values.push(patch.stage);
  }
  if (patch.stageStatus !== undefined) {
    columns.push('stage_status = ?');
    values.push(patch.stageStatus);
  }
  if (patch.stageChild !== undefined) {
    columns.push('stage_child = ?');
    values.push(patch.stageChild);
  }
  if (patch.attempts !== undefined) {
    columns.push('attempts = ?');
    values.push(patch.attempts);
  }
  if (patch.dispatchNo !== undefined) {
    columns.push('dispatch_no = ?');
    values.push(patch.dispatchNo);
  }
  if (patch.artifacts !== undefined) {
    columns.push('artifacts = ?');
    values.push(serializeArtifacts(patch.artifacts));
  }
  if (patch.handoff !== undefined) {
    columns.push('handoff = ?');
    values.push(patch.handoff);
  }
  if (patch.handoffPath !== undefined) {
    columns.push('handoff_path = ?');
    values.push(patch.handoffPath);
  }
  return { columns, values };
}

/**
 * 更新任务行（当前阶段/状态/计数/产物/handoff）：
 * - 行不存在或已是终态 → false（终态冻结：passed/failed/cancelled 行不再被任何事件改写；
 *   读侧预检 + SQL `status NOT IN (...)` 前置双保险，与 finishRoomTask 同口径）；
 * - 空 patch 是合法 no-op（返回 true，不碰 updated_at）；
 * - 成功时写 updated_at=now。
 * @returns 是否落库（被终态挡住也是 false）
 */
export function updateRoomTask(db: SqlWriter, input: { roomId: string; taskId: string; patch: RoomTaskPatch; now: string }): boolean {
  const current = getRoomTask(db, input.roomId, input.taskId);
  if (current === undefined || isTerminalRoomTaskStatus(current.status)) return false;
  const assignment = patchAssignments(input.patch);
  if (assignment.columns.length === 0) return true;
  const result = db
    .prepare(
      `UPDATE room_tasks SET ${assignment.columns.join(', ')}, updated_at = ? WHERE room_id = ? AND task_id = ? AND status NOT IN ('passed', 'failed', 'cancelled')`,
    )
    .run(...assignment.values, input.now, input.roomId, input.taskId);
  return Number(result.changes) > 0;
}

/** 任务终态写入的入参 */
export interface FinishRoomTaskInput {
  roomId: string;
  taskId: string;
  status: 'passed' | 'failed' | 'cancelled';
  now: string;
  /** 收口同事务要落的字段（handoff/artifacts/stageStatus 等；stage 冻结值可在此一并写） */
  patch?: RoomTaskPatch;
}

/**
 * 终态写入（passed/failed/cancelled）：与 patch 同一 UPDATE 落库。
 * - 行不存在或已是终态 → false（终态行不可再被更新，含重复迟到结算）；
 * - stage/stage_status 的冻结值由调用方通过 patch 传入（本层不臆断），status 即本次终态。
 * @returns 是否落库
 */
export function finishRoomTask(db: SqlWriter, input: FinishRoomTaskInput): boolean {
  const current = getRoomTask(db, input.roomId, input.taskId);
  if (current === undefined || isTerminalRoomTaskStatus(current.status)) return false;
  const assignment = patchAssignments(input.patch ?? {});
  const result = db
    .prepare(
      `UPDATE room_tasks SET ${assignment.columns.length > 0 ? `${assignment.columns.join(', ')}, ` : ''}status = ?, updated_at = ? WHERE room_id = ? AND task_id = ? AND status NOT IN ('passed', 'failed', 'cancelled')`,
    )
    .run(...assignment.values, input.status, input.now, input.roomId, input.taskId);
  return Number(result.changes) > 0;
}

/**
 * 激活下一条排队任务（上一任务 passed 的同一结算事务里调用）：
 * - 取 seq 最小的 queued 行 → status=active、stage=首 work 段、stage_status=pending、stage_child=NULL；
 * - 已有 active 任务 / 没有 queued 行 / 未声明流水线 / 无 work 段 → undefined（幂等 no-op，不抛）；
 * @returns 激活后的任务行
 */
export function activateNextRoomTask(db: SqlWriter, input: { roomId: string; now: string }): RoomTask | undefined {
  const snapshot = loadPipeline(db, input.roomId);
  if (snapshot === undefined || snapshot.definition === null) return undefined;
  const firstWork = firstWorkStage(snapshot.definition);
  if (firstWork === undefined) return undefined;
  if (getActiveRoomTask(db, input.roomId) !== undefined) return undefined;
  const next = db
    .prepare("SELECT task_id FROM room_tasks WHERE room_id = ? AND status = 'queued' ORDER BY seq ASC LIMIT 1")
    .get(input.roomId) as { task_id: string } | undefined;
  if (next === undefined) return undefined;
  const result = db
    .prepare(
      "UPDATE room_tasks SET status = 'active', stage = ?, stage_status = 'pending', stage_child = NULL, updated_at = ? WHERE room_id = ? AND task_id = ? AND status = 'queued'",
    )
    .run(firstWork.id, input.now, input.roomId, next.task_id);
  if (Number(result.changes) === 0) return undefined;
  return getRoomTask(db, input.roomId, next.task_id);
}

/**
 * 重开 failed 任务（`pipeline_control retry` 的失败恢复路径，设计 §22.3 图一）：
 * failed → active、回首 work 段 pending、stage_child 清空、**attempts 重置为 1**（新预算）。
 * 只有 failed 行可重开（passed/cancelled 是冻结终态，不在此列）；房间已有别的 active 任务或
 * 行不是 failed → false（受控拒绝）。
 * `stage` 必须是该房间流水线里已声明的 **work** 段（F5）；不合法抛 `PipelineDataError`
 * (`invalid-work-stage`)，防止调用方传错阶段导致从错误阶段重开。
 * @returns 是否重开
 */
export function reopenFailedRoomTask(
  db: SqlWriter,
  input: { roomId: string; taskId: string; stage: string; now: string },
): boolean {
  const current = getRoomTask(db, input.roomId, input.taskId);
  if (current === undefined || current.status !== 'failed') return false;
  if (getActiveRoomTask(db, input.roomId) !== undefined) return false;
  const snapshot = loadPipeline(db, input.roomId);
  if (snapshot === undefined || snapshot.definition === null) {
    throw new PipelineDataError('pipeline-not-declared', `会话 ${input.roomId} 未声明流水线，failed 任务无处重开`);
  }
  const target = snapshot.definition.stages.find((stage) => stage.id === input.stage);
  if (target === undefined || target.kind !== 'work') {
    throw new PipelineDataError(
      'invalid-work-stage',
      `重开目标阶段「${input.stage}」不是已声明的 work 段（会话 ${input.roomId}）：retry failed 必须回 work 执行段`,
    );
  }
  const result = db
    .prepare(
      "UPDATE room_tasks SET status = 'active', stage = ?, stage_status = 'pending', stage_child = NULL, attempts = 1, updated_at = ? WHERE room_id = ? AND task_id = ? AND status = 'failed'",
    )
    .run(input.stage, input.now, input.roomId, input.taskId);
  return Number(result.changes) > 0;
}

/**
 * 任务 → cancelled（`pipeline_control skip` 的数据面；M12 / T3c 审查 M10：服务层不再直写
 * room_tasks，所有台账写都收敛到本层）。
 *
 * 这是「failed → cancelled」唯一允许的显式例外：failed 虽是终态冻结，但「跳过这条耗尽失败的
 * 任务、让队列继续」是 §22.7 明写的队列动作；passed / cancelled 仍按终态守卫拒绝（cancelled
 * 本身就是终态，不可再改）。queued / active 同样可取消（active 的「先停阶段」由调用方做）。
 *
 * @returns 是否落库（行不存在 / passed / cancelled / 并发状态变化 → false）
 */
export function cancelRoomTask(db: SqlWriter, input: { roomId: string; taskId: string; now: string }): boolean {
  const current = getRoomTask(db, input.roomId, input.taskId);
  if (current === undefined) return false;
  if (current.status === 'passed' || current.status === 'cancelled') return false;
  const result = db
    .prepare(
      "UPDATE room_tasks SET status = 'cancelled', updated_at = ? WHERE room_id = ? AND task_id = ? AND status IN ('queued', 'active', 'failed')",
    )
    .run(input.now, input.roomId, input.taskId);
  return Number(result.changes) > 0;
}

/**
 * 删除房间全部任务行（teardown 的第二步；不碰 rooms.pipeline，定义清理走 teardownPipeline）。
 * @returns 删除行数
 */
export function deleteRoomTasks(db: SqlWriter, roomId: string): number {
  const result = db.prepare('DELETE FROM room_tasks WHERE room_id = ?').run(roomId);
  return Number(result.changes);
}

/**
 * 拆除流水线（`teamagents_pipeline_control teardown` 的数据面，单事务）：
 * 1. 在途（非终态）任务先收尾为 cancelled（设计 §22.3 teardown 收尾口径）；
 * 2. 删除 room_tasks 整表（房间内全部任务行）；
 * 3. 清 rooms.pipeline=NULL、rooms.pipeline_status='running'（闸门不复存在，回到未声明缺省）。
 * room_messages 播报历史不在此列（保留）。
 * @returns cancelled = 收尾任务数，deleted = 删除任务数
 */
export function teardownPipeline(db: SqlWriter, input: { roomId: string; now: string }): { cancelled: number; deleted: number } {
  return db.transaction(() => {
    const cancelled = db
      .prepare(
        "UPDATE room_tasks SET status = 'cancelled', updated_at = ? WHERE room_id = ? AND status NOT IN ('passed', 'failed', 'cancelled')",
      )
      .run(input.now, input.roomId);
    const deleted = deleteRoomTasks(db, input.roomId);
    db.prepare("UPDATE rooms SET pipeline = NULL, pipeline_status = 'running' WHERE id = ?").run(input.roomId);
    return { cancelled: Number(cancelled.changes), deleted };
  })();
}
