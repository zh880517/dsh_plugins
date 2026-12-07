// 开发流水线状态机（M12 / 设计 §22.3–§22.6）：结算收口 + 阶段派发 + 自动推进挂点。
//
// 职责边界（T2，Design §22）：
// - 数据层（room_tasks CRUD / 队列激活 / 终态冻结 / rooms.pipeline 两列）在 pipeline-tasks.ts，
//   本文件只做状态流转决策、判定解析、简报组装、档案归档与派发编排；不新增表、不改数据层签名。
// - **本文件不直接写 room_tasks**（总审 M10 的不变式）：所有行写入都经 T1 数据层 API
//   （updateRoomTask / finishRoomTask / setPipelineStatus / activateNextRoomTask / reopenFailedRoomTask），
//   唯一原生 SQL 是 locateTaskByStageChild 的只读反查与 kick 的 rooms 扫描。新增写路径必须走数据层。
// - 派发唯一收口仍是 dispatch.ts 的 deliverToMember（D57 双路径共用同一张投递矩阵）：
//   M24 / D80 起 resident 与 task 共用同一张复用规则——首派走章程（fresh），本轮内后续派发走
//   prompt 复用（sticky）；差别只在退场时机（task 在本轮任务结算时收尾）。
// - 监听器纪律（host.ts 同口径）：对外入口 pipelineOnSettlement / pipelineKick /
//   pipelineKickAll 绝不抛错（顶层 try/catch 归一 + 诊断 warn）；派发是 fire-and-forget。
//
// Host 专用（import node:fs/node:path 落档案文件）：client 半不引用本模块（设计 §22.4 档案去向）。
//
// 源码核实口径：
// - subagent/end payload（SubagentRunEndInfo）= {id, stopReason, lastAssistantMessage?}
//   （member-status.ts 头注已核实：dsh-subagent/src/types.ts:95-124）。
// - deliverToMember 的 appendBubble 与成员行落库在同一事务里执行（dispatch.ts:349/395）：
//   本模块借它把 room_tasks 的阶段落库（stage_status=running / stage_child / dispatch_no /
//   attempts）与成员行、定向气泡放进同一事务（设计 §22.5「派发与落库同事务」）。
//
// 状态机口径（设计 §22.3；实现细节见各函数注释）：
// - 任务级 status: queued → active → passed|failed；cancelled 是 teardown/skip 落点。
// - 阶段级 stage_status: pending → running → passed|failed|error|aborted。
// - **先写阶段级、再走任务级转移**：结算事务里第一条 UPDATE 只落 stage_status，随后才做
//   「换段 / 置终态」；任务行进终态后由数据层冻结（updateRoomTask/finishRoomTask 拒绝）。
// - **attempts 语义（与 §22.2 / §22.7 / §22.3 图一对齐）** = 当前尝试轮次（1 起）：
//   首次派发 0→1；gate 判 fail 且未耗尽时 +1（下一轮）；error/aborted/rebuild/control retry
//   不增不减（error 族 retry 不耗 attempts，D49）。**不是每次派发都 +1**——一条 dev→review→test
//   的多阶段流水线每轮每个阶段各派发一次，若逐次 +1，首轮就会把 maxAttempts 预算耗尽，
//   与 §22.2「attempts 语义 = 重做轮数」及 §22.5 示例档案名 `4-2-dev.md`（dispatch_no=4 /
//   round=2）冲突。maxAttempts = 总轮数上限（缺省 3 = 首做 + 2 次重做，D49 / A1）。
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { extractArtifacts } from './artifacts.js';
import { renderChatHead } from './charter.js';
import type { IdGen, SqlWriter } from './db.js';
import {
  deliverToMember,
  DispatchError,
  type LlmPreflight,
  type MemberDeliveryDeps,
  type SubagentsService,
} from './dispatch.js';
import { stripCodeSpans } from './message-text.js';
import {
  activateNextRoomTask,
  finishRoomTask,
  findRoomTaskByStageChild,
  firstWorkStage,
  getActiveRoomTask,
  getRoomTask,
  handoffDegraded,
  isTerminalRoomTaskStatus,
  listRoomTasks,
  loadPipeline,
  setPipelineStatus,
  updateRoomTask,
  type PipelineSnapshot,
  type PipelineStatus,
  type RoomTask,
  type RoomTaskPatch,
  type RoomTaskStageStatus,
} from './pipeline-tasks.js';
import {
  loadDispatchRoom,
  postLeadMessage,
  postPipelineSystemMessage,
  retireTaskMembers,
  type DispatchMember,
  type DispatchRoom,
} from './rooms.js';
import type { PipelineDefinition, PipelineStage } from './validation.js';

// failTo 缺省口径（首个 work 段）与任务级查询在数据层；这里显式再导出，供 T3 的工具层
// 组装 create 校验/control 动作时复用，不需要跨模块猜实现位置。
export { firstWorkStage } from './pipeline-tasks.js';
export type { PipelineDefinition, PipelineStage } from './validation.js';

// ---- 常量（设计 §22.4 / §22.5 预算） ------------------------------------------------

/** gate 阶段最终回复末行的判定标记（大小写/空白容差；Host 只认标记，不做语义判定） */
const VERDICT_PATTERN = /^PIPELINE_VERDICT\s*:\s*(pass|fail)$/i;

/** 结算档案落盘目录名（`<scratch>/pipeline/<taskId>/<dispatch_no>-<round>-<stage>.md`） */
const ARCHIVE_DIR = 'pipeline';

/** handoff 摘要行数预算（≤40 行；超出截断并标注全文档案路径） */
const HANDOFF_MAX_LINES = 40;

/** 简报里 [重做原因] 引用的上一轮 gate 结论摘要行数 */
const REDO_REASON_LINES = 10;

/** 任务累计产物路径上限 */
const ARTIFACT_LIMIT = 20;

/** 阶段要求段：work（执行段）——完成即过，收尾列产物路径 */
const WORK_REQUIREMENT_LINES: readonly string[] = [
  '你是本阶段执行角色：按任务详情完成本阶段工作，把结果写进最终回复。',
  '收尾时在回复末尾列出产物路径（每行一个绝对路径），Host 会把它们交给下游阶段。',
];

/** 阶段要求段：gate（门禁段）——判定协议 3 行（设计 §22.4 注入预算） */
const GATE_PROTOCOL_LINES: readonly string[] = [
  '你是本阶段门禁：对照任务详情与上游交接审查/验证，正文逐条给出发现（带 文件:行号）。',
  '回复的最后一行必须精确写判定标记（仅此一行）：PIPELINE_VERDICT: pass 或 PIPELINE_VERDICT: fail',
  '不写标记或写成其它形态会被判为解析失败并暂停队列（不要用「通过」「不通过」等措辞代替标记）。',
];

/**
 * 容量满派发失败的 system 播报提示（阶段保持 pending）。
 * 注意（总审 N2）：capacity 场景下闸门仍是 running，T3 修复轮后 `pipeline_control resume`
 * 在 running 下会被三段式拒绝（400）——这里不能给「resume 手动 kick」的陈旧指引，
 * 正解是「等事件自动重派」（容量释放必伴随 subagent/end）+「manual 模式用 advance」。
 */
const LIMIT_BROADCAST_HINT =
  '阶段保持 pending，容量释放后会随下一个子代理事件（start/end）自动重派；manual 模式下由 Lead 用 pipeline_control advance 重派。';

// ---- 对外类型 ----------------------------------------------------------------------

/** 状态机 / 派发 / kick 的宿主能力注入（Host 装配；测试给内存库 + 假 subagents） */
export interface PipelineDeps {
  /** 懒打开数据库（Host 用 sqlite.ts 的 openDatabase；测试给内存库） */
  readonly openDb: () => SqlWriter;
  /** 时钟（复用 db.ts 的 IdGen：now() 是唯一用到的面） */
  readonly gen: IdGen;
  /** 成员拉起/复用通道（宿主 ctx.subagents） */
  readonly subagents: SubagentsService;
  /** subagents.prompt 的 requestId 铸造（宿主 crypto uuid） */
  readonly requestId: () => string;
  /** 模型路由预检（llm 服务 best-effort；缺省跳过） */
  readonly llm?: LlmPreflight;
  /** Lead 当前路由读取（effort-only 快照的预检挂靠；best-effort） */
  readonly parentRoute?: (parent: unknown) => { provider?: string; model?: string } | undefined;
  /** roomId → live Lead Agent（派发闸门 + startActivation 的 parent；取不到 = Lead 不在线） */
  readonly leadAgentOf: (roomId: string) => unknown | undefined;
  /** 诊断日志（宿主 ctx.logger；缺省静默） */
  readonly logger?: { warn?: (message: string) => void };
}

/** 结算收口的结果（测试与诊断用；台账是本函数的唯一事实源） */
export type PipelineSettlementOutcome = 'ignored' | 'passed' | 'redo' | 'exhausted' | 'error' | 'aborted';

export interface PipelineSettlementResult {
  readonly outcome: PipelineSettlementOutcome;
  readonly taskId?: string;
  readonly seq?: number;
  /** 刚结算的阶段 id（广播 meta 的 stage） */
  readonly stage?: string;
  /** 结算后的当前轮次（1 起） */
  readonly round?: number;
}

/** 阶段派发结果（T3 的 pipeline_control / create 首阶段派发直接消费） */
export type DispatchStageReason =
  | 'dispatched'
  | 'db-unavailable'
  | 'no-pipeline'
  | 'paused'
  | 'manual-mode'
  | 'no-active-task'
  | 'task-not-pending'
  | 'stage-unknown'
  | 'member-missing'
  | 'lead-offline'
  | 'inflight'
  | 'subagent-limit'
  /**
   * 子会话已拉起（宿主已创建 child），但任务行在派发 await 窗口内被取消/推进，阶段落库
   * 未生效——**不假装成功**（审查修复 M7）：T3 不得据此播报「阶段已派发」，迟到 end 事件
   * 也会被 stage_child 守卫忽略；降级为 warn + 等人工/下一事件。
   */
  | 'task-changed'
  | 'dispatch-error';

export interface DispatchStageResult {
  readonly dispatched: boolean;
  readonly reason: DispatchStageReason;
  readonly taskId?: string;
  readonly seq?: number;
  readonly stage?: string;
  readonly round?: number;
  /** 实际走的投递通道（spawn = 拉起新子会话；prompt = sticky 复用） */
  readonly mode?: 'spawn' | 'prompt';
  readonly childSessionId?: string;
}

export interface DispatchStageInput {
  readonly roomId: string;
  /** 缺省 = 房间当前 active 任务 */
  readonly taskId?: string;
  readonly signal?: AbortSignal;
  /**
   * 显式 parent（`teamagents_pipeline_create` 的首阶段派发传 `exec.agent`——调用者即 live
   * Lead，无「Lead 不在线」窗口）；缺省走 deps.leadAgentOf。
   */
  readonly parent?: unknown;
  /**
   * 手动驱动（`pipeline_control advance`）：跳过 autoAdvance 闸门。manual 模式的 settlement
   * 只记账不派发，Lead 用 advance 触发同一个 dispatchStage（D48）。
   * **T3 注意（审查 M9 / O2）**：`autoAdvance=false` 的流水线在建好后直接派发首阶段会返回
   * `manual-mode`（不会派发）——create 工具要么首派传 `manual:true`，要么明确「建好待 advance」；
   * 本参数同时跳过 paused 闸门，paused 下 advance 的三段式拒绝必须由 T3 前置校验（§22.7）。
   */
  readonly manual?: boolean;
}

// ---- 通用小工具 --------------------------------------------------------------------

/** 错误文本摘要（非 Error 也给出可读形态） */
function errorText(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

/** 诊断日志：绝不抛错（监听器纪律） */
function warn(deps: PipelineDeps, summary: string, error?: unknown): void {
  try {
    const detail = error === undefined ? '' : `（${errorText(error)}）`;
    deps.logger?.warn?.(`[teamagents] ${summary}${detail}`);
  } catch {
    // 诊断自身失败：静默
  }
}

/** 文本行（去掉末尾空行，用于预算/截断）；空串 → [] */
function textLines(text: string): string[] {
  if (text === '') return [];
  const lines = text.split(/\r\n|\r|\n/);
  while (lines.length > 0 && lines[lines.length - 1]!.trim() === '') lines.pop();
  return lines;
}

/** stopReason → 中文标签（与 member-status.ts 的文案同口径，供 error 族播报） */
function stopReasonLabel(stopReason: string): string {
  switch (stopReason) {
    case 'error':
      return '模型或传输失败';
    case 'max-tokens':
      return '达到输出上限';
    case 'refusal':
      return '拒绝了任务';
    default:
      return `未知结束原因（${stopReason}）`;
  }
}

/** 阶段角色名解析（名册快照，大小写不敏感；与 dispatch 的 role 解析同口径） */
function findMember(room: DispatchRoom, role: string): DispatchMember | undefined {
  const needle = role.trim().toLowerCase();
  return room.members.find((member) => member.name.trim().toLowerCase() === needle);
}

/** 阶段定义查找（坏定义里可能查不到；调用方按 error 收口） */
function stageOf(definition: PipelineDefinition, stageId: string): PipelineStage | undefined {
  return definition.stages.find((stage) => stage.id === stageId);
}

/** 下一阶段（数组序；已末段 → undefined） */
function nextStageOf(definition: PipelineDefinition, stageId: string): PipelineStage | undefined {
  const index = definition.stages.findIndex((stage) => stage.id === stageId);
  if (index < 0) return undefined;
  return definition.stages[index + 1];
}

/** 上一阶段（数组序；首段 / 未找到 → undefined；M8 用于判定 handoff 来源是否为紧邻上一阶段） */
function previousStageOf(definition: PipelineDefinition, stageId: string): PipelineStage | undefined {
  const index = definition.stages.findIndex((stage) => stage.id === stageId);
  if (index <= 0) return undefined;
  return definition.stages[index - 1];
}

/**
 * 回退目标：stage.failTo → 首个 work 段。
 * create 校验已保证 failTo 指向 work；这里对**绕过 create 的脏数据**（failTo 指向 gate/未知段）
 * 显式回落首个 work 段（审查修复 M3），避免回退落到 gate 形成未声明的重入。
 */
function failToStageOf(definition: PipelineDefinition, stage: PipelineStage): PipelineStage | undefined {
  if (stage.failTo !== undefined) {
    const target = stageOf(definition, stage.failTo);
    if (target !== undefined && target.kind === 'work') return target;
  }
  return firstWorkStage(definition);
}

/**
 * 从上一阶段结算档案的文件名反解来源（`<dispatch_no>-<round>-<stage_id>.md`）。
 * `handoff_path` 指向「上一阶段结算」的档案（成功/失败都归档），文件名里的 round 是那个阶段的
 * **实际轮次**——多 failTo 环下靠 attempts±1 猜轮次会错标（审查修复 M10），读档案名是唯一
 * 能确定「上一阶段是谁、在第几轮」的事实源。无档案（scratch 降级 / 无回复内容）或形态不认
 * → null（调用方降级：轮次取 attempts、不附「重做原因」，宁可少一句也不编造失败）。
 */
function parseHandoffArchiveSource(handoffPath: string | null): { round: number; stageId: string } | null {
  if (typeof handoffPath !== 'string' || handoffPath === '') return null;
  const match = /^(\d+)-(\d+)-(.+)\.md$/.exec(path.basename(handoffPath));
  if (match === null) return null;
  const round = Number.parseInt(match[2]!, 10);
  if (!Number.isSafeInteger(round) || round < 1) return null;
  return { round, stageId: match[3]! };
}

// ---- 判定协议解析（设计 §22.5 / D47） ----------------------------------------------

/**
 * 解析 gate 阶段的判定标记：取 `lastAssistantMessage` 的**最后一个非空行**，匹配
 * `^PIPELINE_VERDICT\s*:\s*(pass|fail)$`（忽略首尾空白与大小写）。
 * `lastAssistantMessage` 缺失/非字符串/无标记/形态异常 → null（调用方按 error + 暂停收口，
 * D47：不默认通过、不默认失败、不猜）。
 */
export function parsePipelineVerdict(lastAssistantMessage: unknown): 'pass' | 'fail' | null {
  if (typeof lastAssistantMessage !== 'string') return null;
  const lines = textLines(lastAssistantMessage);
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index]!;
    if (line.trim() === '') continue;
    const match = VERDICT_PATTERN.exec(line.trim());
    if (match === null) return null;
    return match[1]!.toLowerCase() === 'pass' ? 'pass' : 'fail';
  }
  return null;
}

// ---- 产物识别（设计 §22.5：extractArtifacts + 整行路径识别） -------------------------

/** 整行路径的列表前缀（`- ` / `* `，可重复出现） */
const LIST_MARKER = /^[-*]\s+/;

/** 整行路径尾部可能被写成的标点（`.`,`,`,`:` 等出现在路径内部是合法的，只剥尾部） */
const TRAILING_PUNCT = /[.,;:!?。，；：！？…]+$/;

/** Windows 盘符绝对路径（`C:\...` / `C:/...`） */
const DRIVE_ABSOLUTE = /^[A-Za-z]:[\\/].+$/;

/** UNC 绝对路径（`\\server\share\...`） */
const UNC_ABSOLUTE = /^\\\\[^\\/]+[\\/][^\\/]+/;

/** POSIX 绝对路径（`/...`；排除 `//` 开头的 UNC 变体） */
const POSIX_ABSOLUTE = /^\/(?!\/).+$/;

/** 去掉可选的列表前缀与首尾空白，剥尾部标点；剩余正文 */
function normalizeWholeLine(line: string): string {
  let value = line.trim();
  // 列表前缀可能被写成 `- ` / `* `（可叠多级，如 `  - ` 已经由 trim 处理首部空白）
  while (LIST_MARKER.test(value)) value = value.replace(LIST_MARKER, '').trim();
  value = value.replace(TRAILING_PUNCT, '');
  while (value.endsWith('/') || value.endsWith('\\')) value = value.slice(0, -1);
  return value;
}

/** 修正 `.teamagents/<roomId>/` 相对路径为临时目录绝对路径（逃出临时目录 → null） */
function normalizeRelativeArtifact(value: string, scratchDir: string, roomId: string): string | null {
  const base = scratchDir.replace(/[\\/]+$/, '');
  if (base === '') return null;
  const normalized = value.replace(/\\/g, '/');
  const prefix = `.teamagents/${roomId}/`.replace(/\\/g, '/');
  if (!normalized.startsWith(prefix)) return null;
  const rest = normalized.slice(prefix.length).replace(/^\/+/, '');
  if (rest === '') return null;
  const segments = rest.split('/').filter((segment) => segment !== '');
  if (segments.length === 0) return null;
  const joined = path.join(base, ...segments);
  const root = base.replace(/\\/g, '/');
  const candidate = joined.replace(/\\/g, '/');
  if (candidate.length <= root.length || !candidate.startsWith(`${root}/`)) return null;
  return joined;
}

/**
 * 整行路径识别（设计 §22.5 新口径，比自由 token 识别严格）：
 * 先 `stripCodeSpans`（代码块/行内代码内不识别，与 @ 解析同边界），逐行剥可选 `- ` / `* `
 * 列表前缀与首尾空白，**整行**匹配 Windows 盘符 / UNC / POSIX 绝对路径或
 * `.teamagents/<roomId>/` 相对前缀。返回 null = 该行不是一条纯路径。
 */
export function parseWholeLineArtifact(
  line: string,
  scratchDir: string | null,
  roomId: string,
): string | null {
  const value = normalizeWholeLine(line);
  if (value === '') return null;
  if (typeof scratchDir === 'string' && scratchDir !== '') {
    const relative = normalizeRelativeArtifact(value, scratchDir, roomId);
    if (relative !== null) return relative;
  }
  if (DRIVE_ABSOLUTE.test(value) || UNC_ABSOLUTE.test(value) || POSIX_ABSOLUTE.test(value)) {
    return value;
  }
  return null;
}

/**
 * 结算内容里的产物路径：extractArtifacts（scratch 前缀，D34 口径）∪ 整行路径识别。
 * 去重保序：顺序 = 正文出现顺序（逐行扫描，行内先整行路径再 scratch 前缀 token）。
 * 上限由调用方（{@link mergeArtifacts}）统一截断。
 */
export function extractPipelineArtifacts(
  text: string,
  scratchDir: string | null,
  roomId: string,
): string[] {
  const stripped = stripCodeSpans(text);
  if (stripped === '') return [];
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (value: string): void => {
    const key = value.replace(/\\/g, '/');
    if (seen.has(key)) return;
    seen.add(key);
    out.push(value);
  };
  for (const line of stripped.split(/\r\n|\r|\n/)) {
    const whole = parseWholeLineArtifact(line, scratchDir, roomId);
    if (whole !== null) {
      push(whole);
      continue;
    }
    for (const hit of extractArtifacts(line, scratchDir, roomId)) push(hit);
  }
  return out;
}

/** 产物合并结果：truncated = 有新增路径因超 20 条被丢弃（播报提示） */
export interface MergedArtifacts {
  readonly artifacts: string[];
  readonly truncated: boolean;
}

/**
 * 任务累计产物合并：existing 在前、incoming 去重追加；上限 20（超出截断并标记）。
 * 去重键 = 分隔符归一（`/` 与 `\` 视为同一路径），保留首次出现的原样形态。
 */
export function mergeArtifacts(existing: readonly string[], incoming: readonly string[]): MergedArtifacts {
  const seen = new Set<string>();
  const merged: string[] = [];
  const push = (value: string): boolean => {
    const key = value.replace(/\\/g, '/');
    if (seen.has(key)) return false;
    if (merged.length >= ARTIFACT_LIMIT) return false;
    seen.add(key);
    merged.push(value);
    return true;
  };
  for (const value of existing) push(value);
  let truncated = false;
  for (const value of incoming) {
    const key = value.replace(/\\/g, '/');
    if (seen.has(key)) continue; // 已收录（含 existing 里的）
    if (!push(value)) truncated = true;
  }
  return { artifacts: merged, truncated };
}

// ---- 档案归档与 handoff 摘要（设计 §22.4） ------------------------------------------

/** 文件名安全化（task_id / stage_id 正常都在安全字符集内；防御脏数据） */
function safeFileSegment(value: string): string {
  const normalized = value.replace(/[^A-Za-z0-9._-]/g, '_');
  return normalized === '' ? '_' : normalized;
}

/** 档案内容里的判定/结束原因行 */
function describeSettlement(verdict: 'pass' | 'fail' | null, stopReason: string): string {
  if (verdict !== null) return verdict;
  return `（无判定；stopReason=${stopReason}）`;
}

/**
 * 结算档案落盘：`<scratch_dir>/pipeline/<task_id>/<dispatch_no>-<round>-<stage>.md`
 * （设计 §22.4：全文归档，台账 handoff 只存 ≤40 行摘要）。
 * **绝不抛错**：scratch 不可用 / 写失败 → 返回 null（调用方降级：只存摘要 + system 警告）。
 */
export function archiveSettlement(input: {
  scratchDir: string | null;
  task: RoomTask;
  stageId: string;
  verdict: 'pass' | 'fail' | null;
  stopReason: string;
  artifacts: readonly string[];
  content: string;
  maxAttempts: number;
}): string | null {
  if (typeof input.scratchDir !== 'string' || input.scratchDir === '') return null;
  const dir = path.join(
    input.scratchDir,
    ARCHIVE_DIR,
    safeFileSegment(input.task.taskId),
  );
  const round = Math.max(input.task.attempts, 1);
  const file = path.join(dir, `${input.task.dispatchNo}-${round}-${safeFileSegment(input.stageId)}.md`);
  const header = [
    '# 流水线阶段结算档案',
    '',
    `- 任务：#${input.task.seq}「${input.task.title}」`,
    `- 阶段：${input.stageId}`,
    `- 轮次：${round} / 上限 ${input.maxAttempts}`,
    `- 派发序号：${input.task.dispatchNo}`,
    `- 结束原因：${input.stopReason}`,
    `- 判定：${describeSettlement(input.verdict, input.stopReason)}`,
    '- 产物：',
    ...(input.artifacts.length === 0 ? ['  （无）'] : input.artifacts.map((artifact) => `  - ${artifact}`)),
    '',
    '---',
    '',
  ].join('\n');
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, `${header}${input.content === '' ? '（本阶段无最终回复内容）' : input.content}\n`, 'utf8');
    return file;
  } catch {
    return null;
  }
}

/**
 * handoff 摘要（≤40 行预算，设计 §22.4）：超预算时保留前 39 行 + 一行「全文见档案」；
 * 档案不可用（null）时保留前 39 行 + 「已截断」。
 */
export function truncateHandoff(content: string, archivePath: string | null): string {
  if (content.trim() === '') return '';
  const lines = textLines(content);
  if (lines.length <= HANDOFF_MAX_LINES) return lines.join('\n');
  const kept = lines.slice(0, HANDOFF_MAX_LINES - 1);
  const note = archivePath !== null ? `…（全文见 ${archivePath}）` : '…（已截断：会话临时目录不可用，全文未归档）';
  return [...kept, note].join('\n');
}

// ---- 简报组装（设计 §22.4 / §22.5） -------------------------------------------------

export interface StageBriefing {
  /** spawn 路径的任务段标题（`流水线任务 #3「…」· review 阶段（第 2 轮）`） */
  readonly taskLabel: string;
  /** spawn 路径的任务正文（title + detail + 本阶段要求段） */
  readonly taskBody: string;
  /** 上游交接包（结论摘要 ≤40 行 + 产物 ≤20 行 + 重做原因）；空串 = 无上游 */
  readonly context: string;
  /** sticky 复用路径的紧凑续派 prompt（正文头 + 简报 + 交接包；不含章程） */
  readonly promptText: string;
  /** 上游产物清单（定向气泡 meta.artifacts 用） */
  readonly artifacts: string[];
}

/** 任务段正文：标题 + 详情 + 本阶段要求段（gate 含 3 行判定协议） */
function buildTaskBody(task: RoomTask, stage: PipelineStage): string {
  const lines: string[] = ['[流水线任务]', task.title];
  if (task.detail !== '') {
    lines.push('', '[任务详情]', task.detail);
  }
  lines.push('', '[本阶段要求]');
  lines.push(...(stage.kind === 'gate' ? GATE_PROTOCOL_LINES : WORK_REQUIREMENT_LINES));
  return lines.join('\n');
}

/**
 * 上游交接包：结论摘要 + 产物路径 + 重做原因（设计 §22.5 简报示例）。
 *
 * **轮次口径（审查修复 M1 + M10）**：摘要抬头与重做原因引用「上一阶段**实际**轮次」，来源从
 * `handoff_path` 档案文件名反解（`<dispatch_no>-<round>-<stage_id>.md`），不再用 attempts±1 猜：
 * - 来源是 gate 且其 failTo 目标正是当前 work 段 → fail 驱动的回退：N=来源轮次，并附
 *   「上一轮判定不通过（第 N 轮）」；
 * - 其它（正常前进 / error 重跑 / 无档案）→ 轮次按来源或 attempts，**不附**「判定不通过」
 *   ——宁可少一句，也不编造没发生的失败。
 * 为什么不再用 attempts±1（M10）：设计允许多个 gate 各自 failTo 不同 work 段；「正常前进经过
 * 的 work 段」可能恰是**另一 gate** 的回退目标，且 attempts>1，±1 推导会把同轮通过结论标成
 * 上一轮并挂虚假失败行。读档案名可同时确定「上一阶段是谁、在第几轮」，多环下依然正确。
 *
 * **空回复/降级时不冒充「上一轮」（审查修复 M8）**：DB 列语义是「最近一次阶段结论摘要」——
 * 某阶段空回复时 settlement 不覆盖 handoff，于是下一次派发看到的是**更早阶段**的结论。抬头
 * 因此在以下情形改为诚实文案，不再写「上一轮（第 N 轮）」：
 * - 来源档案阶段既不是紧邻的上一阶段、也不是当前阶段自身的重跑（`handoffIsPrevious` 为 false）
 *   → 「上一阶段未产出结论；最近一次归档见 <path>（<来源阶段> 阶段第 N 轮）」；
 * - 无档案（scratch 降级 / 无回复内容）→ 「最近一次阶段结论（未归档，来源轮次不可知）」。
 * 残余边界：无档案时无法判断是否紧邻上一阶段，一律按「来源不可知」诚实降级（只影响文案）。
 */
function buildHandoffContext(
  definition: PipelineDefinition,
  task: RoomTask,
  stage: PipelineStage,
): string {
  const sections: string[] = [];
  const round = Math.max(task.attempts, 1);
  const source = parseHandoffArchiveSource(task.handoffPath);
  const previousStage = previousStageOf(definition, stage.id);
  const defaultTarget = firstWorkStage(definition)?.id;
  // 上一阶段是「失败后回退到当前段」的 gate 吗？——来源阶段 + 它的 failTo 目标双重校验。
  const redoSource =
    source !== null && stage.kind === 'work'
      ? definition.stages.find(
          (candidate) =>
            candidate.id === source.stageId &&
            candidate.kind === 'gate' &&
            (candidate.failTo ?? defaultTarget) === stage.id,
        )
      : undefined;
  // 保留的 handoff 是否来自「紧邻的上一阶段」或「当前阶段自己的上一轮重跑」？
  // - 同段重跑（error retry）：来源 = 当前段自身，内容就是本段上一轮结论；
  // - redo：来源 = 紧邻的 gate（数组序上一段）；
  // - 正常前进：来源 = previousStage；
  // 其余（来源更早）说明上一阶段空回复、handoff 未被覆盖 —— 不能写「上一轮」（M8）。
  const handoffIsPrevious =
    source !== null &&
    (redoSource !== undefined ||
      source.stageId === stage.id ||
      (previousStage !== undefined && source.stageId === previousStage.id));
  const handoffRound = source !== null ? source.round : round;
  if (task.handoff !== '') {
    const summary = task.handoff;
    if (handoffIsPrevious) {
      sections.push(`[上游交接] 上一轮（第 ${handoffRound} 轮）的结论摘要：`, summary);
    } else if (source !== null && task.handoffPath !== null) {
      sections.push(
        `[上游交接] 上一阶段未产出结论；最近一次归档见 ${task.handoffPath}（${source.stageId} 阶段第 ${source.round} 轮）：`,
        summary,
      );
    } else {
      sections.push('[上游交接] 最近一次阶段结论（未归档，来源轮次不可知）：', summary);
    }
  }
  if (task.artifacts.length > 0) {
    sections.push('[上游产物路径]', ...task.artifacts.map((artifact) => `- ${artifact}`));
  }
  // 重做原因：只有「上一阶段确实是判 fail 并回退到本段的 gate」才追加（正常前进段/多环歧义一律
  // 不标）；轮次与摘要抬头同源（handoffRound），保证同一份简报只有一个「上一轮」口径。
  if (redoSource !== undefined && task.handoff !== '') {
    const reasonLines = textLines(task.handoff).slice(0, REDO_REASON_LINES);
    sections.push(`[重做原因] 上一轮判定不通过（第 ${handoffRound} 轮）：`, ...reasonLines);
  }
  return sections.join('\n');
}

/**
 * 组装阶段派发简报（fresh / sticky 双路径共用同一份源文本，路径差异只在注入位置）：
 * - fresh：spawnTaskLabel/taskBody/spawnContext 交给成员章程；
 * - sticky：promptText = 正文头 + taskBody + 交接包（gate 判定协议段在 taskBody 里重复声明，
 *   续派不走章程，末行标记约定不在该会话的既有上下文里——D57 / §22.5）。
 */
export function buildStageBriefing(
  room: DispatchRoom,
  definition: PipelineDefinition,
  task: RoomTask,
  stage: PipelineStage,
): StageBriefing {
  const round = Math.max(task.attempts, 1);
  const taskLabel = `流水线任务 #${task.seq}「${task.title}」· ${stage.id} 阶段（第 ${round} 轮）`;
  const taskBody = buildTaskBody(task, stage);
  const context = buildHandoffContext(definition, task, stage);
  const promptParts = [renderChatHead(room, 'Lead', taskLabel), '', taskBody];
  if (context !== '') promptParts.push('', context);
  return {
    taskLabel,
    taskBody,
    context,
    promptText: promptParts.join('\n'),
    artifacts: [...task.artifacts],
  };
}

// ---- 群聊播报（meta.pipeline；T4 消费） --------------------------------------------
// M14 / D63 修复轮：播报落库助手与 meta 类型已下沉到 rooms.ts 的 postPipelineSystemMessage
// （活性对账 reconcile.ts 复用同一形状，不必 import 本文件——依赖方向保持 pipeline → rooms）。
export type { PipelineBroadcastMeta } from './rooms.js';

/** 派发定向气泡的 meta（snake_case，与既有 to_role 同层；D54 原文口径） */
interface DispatchBubbleMeta {
  to_role: string;
  task_id: string;
  stage: string;
  round: number;
  dispatch_no: number;
  artifacts?: string[];
}

// ---- 阶段级状态辅助（T3 的 control 动作用） ----------------------------------------

/**
 * 把任务当前阶段置回 pending（`pipeline_control retry / rebuild / advance` 的状态修复面）。
 * 只对非终态、非 queued 的任务行生效；`stage` 缺省 = 当前段。**不改 attempts**（error 族
 * retry 不耗 attempts，D49）。返回是否落库。
 */
export function resetStageToPending(
  db: SqlWriter,
  input: { roomId: string; taskId: string; now: string; stage?: string },
): boolean {
  const task = getRoomTask(db, input.roomId, input.taskId);
  if (task === undefined || isTerminalRoomTaskStatus(task.status) || task.status !== 'active') return false;
  const patch: RoomTaskPatch = { stageStatus: 'pending', stageChild: null };
  if (input.stage !== undefined) patch.stage = input.stage;
  return updateRoomTask(db, { roomId: input.roomId, taskId: input.taskId, patch, now: input.now });
}

// ---- 派发（设计 §22.5 / §22.6，D57 双路径） -----------------------------------------

/**
 * 同房间「至多一个在飞派发」的内存闸门（顺序流水线不变式：单 active 任务 × 单 running
 * 阶段）。kick 是事件驱动的异步 fire-and-forget，多个事件可能在 `deliverToMember` 的 await
 * 窗口内交错；**入队/查闸在函数同步段内完成**，因此两个并发 kick 只有一个能派发。
 * 宿主单连接、插件半单进程：模块级 Set 即可（测试串行复用同一模块也安全：finally 清理）。
 */
const inflightDispatches = new Set<string>();

/** 是否已有在飞派发（诊断/测试可读；不参与决策） */
export function isDispatchInFlight(roomId: string): boolean {
  return inflightDispatches.has(roomId);
}

/** 读 live Lead（agents.get 可能抛错/不存在：一律按不在线处理） */
function readLeadParent(deps: PipelineDeps, roomId: string): unknown | undefined {
  try {
    const agent = deps.leadAgentOf(roomId);
    return agent === undefined || agent === null ? undefined : agent;
  } catch {
    return undefined;
  }
}

/** 派发失败落库：阶段 error + 队列暂停 + system 播报（单事务；自身也不抛错） */
function markStageError(
  db: SqlWriter,
  input: {
    roomId: string;
    task: RoomTask;
    stageId: string;
    reason: string;
    deps: PipelineDeps;
  },
): void {
  const { roomId, task, stageId } = input;
  const round = Math.max(task.attempts, 1);
  try {
    db.transaction(() => {
      const now = input.deps.gen.now();
      const updated = updateRoomTask(db, {
        roomId,
        taskId: task.taskId,
        patch: { stageStatus: 'error', stageChild: null },
        now,
      });
      if (!updated) return;
      setPipelineStatus(db, roomId, 'paused');
      postPipelineSystemMessage(db, {
        roomId,
        content: `流水线 · 任务 #${task.seq}「${task.title}」：${stageId} 阶段派发失败（${input.reason}），队列已暂停；修复配置/容量后 pipeline_control retry 重跑该阶段。`,
        meta: { taskId: task.taskId, seq: task.seq, stage: stageId, round },
        ts: now,
      });
    })();
  } catch (error) {
    // 状态机纪律：落库失败只记诊断，绝不把异常抛回宿主监听器/工具层
    warn(input.deps, `房间 ${roomId} 的任务 ${task.taskId} 派发失败收口未能落库`, error);
  }
}

/** 容量满的派发失败：阶段保持 pending（从未写成 running）+ 播报 + 等事件 kick */
function broadcastDispatchLimited(
  db: SqlWriter,
  input: { roomId: string; task: RoomTask; stageId: string; deps: PipelineDeps },
): void {
  const round = Math.max(input.task.attempts, 1);
  try {
    db.transaction(() => {
      postPipelineSystemMessage(db, {
        roomId: input.roomId,
        content: `流水线 · 任务 #${input.task.seq}「${input.task.title}」：${input.stageId} 阶段派发失败（并发子代理容量已满），${LIMIT_BROADCAST_HINT}`,
        meta: { taskId: input.task.taskId, seq: input.task.seq, stage: input.stageId, round },
        ts: input.deps.gen.now(),
      });
    })();
  } catch (error) {
    warn(input.deps, `房间 ${input.roomId} 的容量满播报未能落库`, error);
  }
}

/** dispatchStage 的宿主能力组装（deliverToMember 需要的那一半） */
function deliveryDepsOf(deps: PipelineDeps): MemberDeliveryDeps {
  return {
    subagents: deps.subagents,
    gen: deps.gen,
    requestId: deps.requestId,
    ...(deps.llm === undefined ? {} : { llm: deps.llm }),
    ...(deps.parentRoute === undefined ? {} : { parentRoute: deps.parentRoute }),
  };
}

/**
 * 阶段派发（唯一派发函数，设计 §22.5 / D57）：把 active 任务当前 pending 阶段派给阶段角色。
 *
 * 双路径由 deliverToMember 的既有投递矩阵决定（本函数只组装两条正文）：
 * - fresh（该成员在本轮内还没有可复用会话）：`spawnTaskLabel/spawnTask/spawnContext` 走成员章程；
 * - sticky（resident 非首次）：`promptText` 紧凑续派（正文头 + 简报 + 交接包；gate 判定协议
 *   段在 taskBody 里重复声明）。两条路径同时提供，由成员行状态裁决，避免本层重复实现矩阵。
 *
 * 落库（appendBubble 与成员行同事务）：stage_status=running、stage_child、dispatch_no+1、
 * attempts（仅首次派发 0→1；轮次由 fail 推进，见文件头注释）。
 *
 * 失败映射（设计 §22.7）：`subagent-limit` → 阶段保持 pending + 播报 + 等事件 kick；
 * 其余 DispatchError → 阶段 error + 队列暂停（配置类错误重试无意义）。
 */
/**
 * 阶段派发对外入口（**永不 reject**）：未预期异常（DB 读写意外 / 服务形状异常）归一为
 * `dispatch-error` 诊断后返回，绝不把 reject 抛给事件监听器或工具层（状态机纪律，T1 F3）。
 */
export async function dispatchStage(input: DispatchStageInput, deps: PipelineDeps): Promise<DispatchStageResult> {
  try {
    return await dispatchStageUnchecked(input, deps);
  } catch (error) {
    warn(deps, `房间 ${input.roomId} 的阶段派发异常退出（已归一为 dispatch-error）`, error);
    return { dispatched: false, reason: 'dispatch-error' };
  }
}

async function dispatchStageUnchecked(input: DispatchStageInput, deps: PipelineDeps): Promise<DispatchStageResult> {
  const roomId = input.roomId;
  let db: SqlWriter;
  try {
    db = deps.openDb();
  } catch (error) {
    warn(deps, `房间 ${roomId} 的阶段派发跳过：数据库不可用`, error);
    return { dispatched: false, reason: 'db-unavailable' };
  }

  let snapshot: PipelineSnapshot | undefined;
  try {
    snapshot = loadPipeline(db, roomId);
  } catch (error) {
    warn(deps, `房间 ${roomId} 的阶段派发跳过：流水线定义读取失败`, error);
    return { dispatched: false, reason: 'db-unavailable' };
  }
  if (snapshot === undefined || snapshot.definition === null) {
    return { dispatched: false, reason: 'no-pipeline' };
  }
  const definition = snapshot.definition;
  if (!input.manual) {
    if (snapshot.status !== 'running') return { dispatched: false, reason: 'paused' };
    if (!definition.autoAdvance) return { dispatched: false, reason: 'manual-mode' };
  }

  const task = input.taskId !== undefined ? getRoomTask(db, roomId, input.taskId) : getActiveRoomTask(db, roomId);
  if (task === undefined) return { dispatched: false, reason: 'no-active-task' };
  if (task.status !== 'active') return { dispatched: false, reason: 'no-active-task' };
  const stage = stageOf(definition, task.stage);
  if (stage === undefined) {
    markStageError(db, { roomId, task, stageId: task.stage, reason: '阶段定义缺失', deps });
    return { dispatched: false, reason: 'stage-unknown', taskId: task.taskId, seq: task.seq, stage: task.stage };
  }
  if (task.stageStatus !== 'pending') {
    return {
      dispatched: false,
      reason: 'task-not-pending',
      taskId: task.taskId,
      seq: task.seq,
      stage: stage.id,
      round: Math.max(task.attempts, 1),
    };
  }
  if (inflightDispatches.has(roomId)) {
    return {
      dispatched: false,
      reason: 'inflight',
      taskId: task.taskId,
      seq: task.seq,
      stage: stage.id,
      round: Math.max(task.attempts, 1),
    };
  }

  const room = loadDispatchRoom(db, roomId);
  if (room === undefined) return { dispatched: false, reason: 'no-active-task', taskId: task.taskId, seq: task.seq };
  const member = findMember(room, stage.role);
  if (member === undefined) {
    markStageError(db, { roomId, task, stageId: stage.id, reason: `名册里没有角色「${stage.role}」`, deps });
    return {
      dispatched: false,
      reason: 'member-missing',
      taskId: task.taskId,
      seq: task.seq,
      stage: stage.id,
      round: Math.max(task.attempts, 1),
    };
  }
  const parent = input.parent !== undefined ? input.parent : readLeadParent(deps, roomId);
  if (parent === undefined || parent === null) {
    // Lead 不在线（startActivation 的 parent 必须是精确 live Lead）：只推进台账不派发；
    // 恢复挂点 = agent/created → pipelineKick（设计 §22.6）。
    return {
      dispatched: false,
      reason: 'lead-offline',
      taskId: task.taskId,
      seq: task.seq,
      stage: stage.id,
      round: Math.max(task.attempts, 1),
    };
  }

  const round = Math.max(task.attempts, 1);
  const briefing = buildStageBriefing(room, definition, task, stage);
  const dispatchNo = task.dispatchNo + 1;
  inflightDispatches.add(roomId);
  let updateApplied = false;
  try {
    const receipt = await deliverToMember(
      db,
      {
        room,
        member,
        spawnTask: briefing.taskBody,
        ...(briefing.context === '' ? {} : { spawnContext: briefing.context }),
        spawnTaskLabel: briefing.taskLabel,
        promptText: briefing.promptText,
        parent,
        signal: input.signal ?? new AbortController().signal,
        // D55：pipeline 派发不落「已入群」（长队列会刷屏；「阶段开始」播报已含成员名）。
        quiet: true,
        appendBubble: (writer, posted) => {
          const now = deps.gen.now();
          // 派发成功与阶段落库同事务（成员行 + 定向气泡已在 deliverToMember 的同一事务里）。
          const updated = updateRoomTask(writer, {
            roomId,
            taskId: task.taskId,
            patch: {
              stageStatus: 'running',
              stageChild: posted.childSessionId,
              dispatchNo,
              attempts: task.attempts === 0 ? 1 : task.attempts,
            },
            now,
          });
          if (!updated) {
            // 任务行在 await 窗口里被取消/推进（罕见并发）：成员行照实记账，任务行不再改写；
            // 本次派发的 child 不会被任何 room_tasks.stage_child 指向，迟到事件天然被忽略。
            return null;
          }
          updateApplied = true;
          postPipelineSystemMessage(writer, {
            roomId,
            content: `流水线 · 任务 #${task.seq}「${task.title}」：${stage.id} 阶段开始（第 ${round} 轮 / 上限 ${definition.maxAttempts} 轮，派发给 ${member.name}）`,
            meta: { taskId: task.taskId, seq: task.seq, stage: stage.id, round },
            ts: now,
          });
          const bubbleMeta: DispatchBubbleMeta = {
            to_role: member.name,
            task_id: task.taskId,
            stage: stage.id,
            round,
            dispatch_no: dispatchNo,
            ...(briefing.artifacts.length === 0 ? {} : { artifacts: briefing.artifacts }),
          };
          return postLeadMessage(
            writer,
            roomId,
            `@${member.name} ${briefing.taskLabel}`,
            deps.gen,
            JSON.stringify(bubbleMeta),
          );
        },
      },
      deliveryDepsOf(deps),
    );
    if (!updateApplied) {
      // 审查修复 M7：子会话已拉起、但任务行在 await 窗口内被取消/推进（teardown/skip），
      // 阶段落库未生效——不能返回 dispatched:true（T3 会据此播报「阶段已派发」）。
      // 本次派发的 child 不被任何 stage_child 指向，迟到事件天然被忽略（O6 已披露，
      // 派发无取消信号、无法中止宿主拉起；P2 可考虑在派发前抢一层租约）。
      warn(deps, `房间 ${roomId} 的任务 ${task.taskId} 在派发窗口内已不可写；本次派发未被台账记录（task-changed）`);
      return {
        dispatched: false,
        reason: 'task-changed',
        taskId: task.taskId,
        seq: task.seq,
        stage: stage.id,
        round,
        mode: receipt.mode,
        childSessionId: receipt.childSessionId,
      };
    }
    return {
      dispatched: true,
      reason: 'dispatched',
      taskId: task.taskId,
      seq: task.seq,
      stage: stage.id,
      round,
      mode: receipt.mode,
      childSessionId: receipt.childSessionId,
    };
  } catch (error) {
    if (error instanceof DispatchError && error.code === 'subagent-limit') {
      broadcastDispatchLimited(db, { roomId, task, stageId: stage.id, deps });
      return { dispatched: false, reason: 'subagent-limit', taskId: task.taskId, seq: task.seq, stage: stage.id, round };
    }
    const reason = error instanceof DispatchError ? `${error.summary}（${error.code}）` : errorText(error);
    markStageError(db, { roomId, task, stageId: stage.id, reason, deps });
    return { dispatched: false, reason: 'dispatch-error', taskId: task.taskId, seq: task.seq, stage: stage.id, round };
  } finally {
    inflightDispatches.delete(roomId);
  }
}

// ---- 结算收口（设计 §22.5 / §22.6） ------------------------------------------------

/** 从 subagent/end payload 读子会话 id（形态异常 → undefined） */
function readChildId(info: unknown): string | undefined {
  const id = (info as { id?: unknown } | null | undefined)?.id;
  return typeof id === 'string' && id !== '' ? id : undefined;
}

/**
 * 按 stage_child 反查任务行与所属房间。**只认 `status='active'` 的行**（迟到事件在 SQL 层挡掉）。
 * 房间反查用一条窄 SQL（finder 需要 roomId），行判定本身委托 T1 的 `findRoomTaskByStageChild`
 * ——「只认 active」的语义只有一个事实源，避免两处各自演化（审查修复 M6）。
 */
function locateTaskByStageChild(
  db: SqlWriter,
  childSessionId: string,
): { roomId: string; task: RoomTask } | undefined {
  const row = db
    .prepare("SELECT room_id FROM room_tasks WHERE stage_child = ? AND status = 'active' LIMIT 1")
    .get(childSessionId) as { room_id: string } | undefined;
  if (row === undefined) return undefined;
  const task = findRoomTaskByStageChild(db, row.room_id, childSessionId);
  if (task === undefined) return undefined;
  return { roomId: row.room_id, task };
}

/** 一次结算的处置计划（事务外算清，事务内只落库） */
interface SettlementPlan {
  readonly outcome: PipelineSettlementOutcome;
  /** 先写的阶段级终值 */
  readonly stageStatus: RoomTaskStageStatus;
  /** 换段（前进/回退）：目标段 + 轮次 */
  readonly next?: { stage: string; attempts: number };
  /** 任务级终态（末段通过 / 耗尽失败） */
  readonly finish?: 'passed' | 'failed';
  /** 是否自动暂停队列（③耗尽/④/⑤/⑥） */
  readonly pause: boolean;
  readonly verdict: 'pass' | 'fail' | null;
  /** 结算后的轮次（广播 meta 用） */
  readonly round: number;
  readonly handoff: string;
  readonly handoffPath: string | null;
  /**
   * 本次结算有内容但档案落盘失败（降级）：必须显式把 handoff_path 清 NULL，否则会留下
   * **上一阶段**的旧档案路径（审查修复 M2：Lead/下游会打开错文件）。
   */
  readonly clearHandoffPath: boolean;
  readonly artifacts: string[];
  readonly artifactsTruncated: boolean;
  readonly broadcasts: string[];
}

/** 阶段动作的结果（阶段通过/失败）之后是否还需要额外提示 */
function passBroadcast(task: RoomTask, stage: PipelineStage, next: PipelineStage | undefined, maxAttempts: number): string {
  const round = Math.max(task.attempts, 1);
  if (next !== undefined) {
    return `流水线 · 任务 #${task.seq}「${task.title}」：${stage.id} 阶段通过，进入 ${next.id} 阶段（第 ${round} 轮 / 上限 ${maxAttempts} 轮）`;
  }
  return `流水线 · 任务 #${task.seq}「${task.title}」：${stage.id} 阶段通过，全部阶段完成，任务通过`;
}

/**
 * 结算处置计划：判定解析 + 失败策略（设计 §22.3 分支①–⑥ / §22.7 表）。
 * 只做纯计算（档案落盘在调用方、DB 写入在事务里）。
 */
function planSettlement(input: {
  definition: PipelineDefinition;
  task: RoomTask;
  stage: PipelineStage | undefined;
  stopReason: string;
  lastAssistantMessage: string;
  room: DispatchRoom | undefined;
}): SettlementPlan {
  const { definition, task, stage, stopReason, lastAssistantMessage, room } = input;
  const round = Math.max(task.attempts, 1);
  const { artifacts, truncated } = mergeArtifacts(
    task.artifacts,
    room === undefined ? [] : extractPipelineArtifacts(lastAssistantMessage, room.scratchDir, room.sessionId),
  );
  const verdict = stage !== undefined && stage.kind === 'gate' ? parsePipelineVerdict(lastAssistantMessage) : null;

  // 阶段定义缺失（坏定义/历史脏数据）：按 error + 暂停收口，不猜。
  if (stage === undefined) {
    return {
      outcome: 'error',
      stageStatus: 'error',
      pause: true,
      verdict: null,
      round,
      handoff: '',
      handoffPath: null,
      clearHandoffPath: false,
      artifacts,
      artifactsTruncated: truncated,
      broadcasts: [
        `流水线 · 任务 #${task.seq}「${task.title}」：当前阶段「${task.stage}」在流水线定义里不存在，队列已暂停；修正流水线定义后 teardown 重建（或人工 retry）。`,
      ],
    };
  }

  // 档案全文归档（设计 §22.4；落盘失败降级只留摘要，不阻塞 D32 风格）。
  // 本次结算没有最终回复内容 → 不落空档案（handoff/handoff_path 都不动，避免指向空文件）。
  const archivePath =
    lastAssistantMessage.trim() === ''
      ? null
      : archiveSettlement({
          scratchDir: room?.scratchDir ?? null,
          task,
          stageId: stage.id,
          verdict,
          stopReason,
          artifacts,
          content: lastAssistantMessage,
          maxAttempts: definition.maxAttempts,
        });
  const handoff = truncateHandoff(lastAssistantMessage, archivePath);
  // 审查 M2：降级判定收敛到 pipeline-tasks.handoffDegraded（全仓唯一真源，status 投影用同一个函数）。
  // 等价于「有最终回复内容 且 落盘失败」：无内容时 truncateHandoff 返回 ''，路径可读时 path 非 NULL。
  const degraded = handoffDegraded({ handoff, handoffPath: archivePath }) !== null;

  const withDegradedHint = (content: string): string =>
    degraded
      ? `${content}；结论全文未能归档（会话临时目录不可用或写入失败），仅保留摘要。`
      : content;

  /**
   * 公共字段：档案可用的 handoff/handoffPath（handoff 为空则不覆盖旧值）。
   * 有内容但落盘失败（degraded）→ clearHandoffPath=true，事务里把旧路径清 NULL（M2）。
   */
  const settlementFields = (): Pick<
    SettlementPlan,
    'handoff' | 'handoffPath' | 'clearHandoffPath' | 'artifacts' | 'artifactsTruncated'
  > => ({
    handoff,
    handoffPath: archivePath,
    clearHandoffPath: degraded,
    artifacts,
    artifactsTruncated: truncated,
  });

  const artifactNote = truncated ? '（产物路径已超过 20 条，仅保留前 20 条）' : '';

  // ④ stopReason=error / max-tokens / refusal / 未知 → stage=error + 暂停（不耗 attempts）
  if (stopReason !== 'completed' && stopReason !== 'aborted') {
    return {
      outcome: 'error',
      stageStatus: 'error',
      pause: true,
      verdict: null,
      round,
      ...settlementFields(),
      broadcasts: [
        withDegradedHint(
          `流水线 · 任务 #${task.seq}「${task.title}」：${stage.id} 阶段执行出错（${stopReasonLabel(stopReason)}），队列已暂停；修复后 pipeline_control retry 重跑该阶段（不消耗重做轮次）${artifactNote}`,
        ),
      ],
    };
  }

  // ⑤ stopReason=aborted（用户中断，sticky 会话随中断失效）→ stage=aborted + 暂停
  if (stopReason === 'aborted') {
    return {
      outcome: 'aborted',
      stageStatus: 'aborted',
      pause: true,
      verdict: null,
      round,
      ...settlementFields(),
      broadcasts: [
        withDegradedHint(
          `流水线 · 任务 #${task.seq}「${task.title}」：${stage.id} 阶段被中断，队列已暂停；pipeline_control retry 重跑该阶段或 skip 跳过${artifactNote}`,
        ),
      ],
    };
  }

  // ① work 段 completed（无判定，视同通过）/ ② gate 判定 pass → 阶段 passed
  if (stage.kind === 'work' || verdict === 'pass') {
    const next = nextStageOf(definition, stage.id);
    if (next !== undefined) {
      return {
        outcome: 'passed',
        stageStatus: 'passed',
        next: { stage: next.id, attempts: task.attempts },
        pause: false,
        verdict,
        round,
        ...settlementFields(),
        broadcasts: [withDegradedHint(passBroadcast(task, stage, next, definition.maxAttempts) + artifactNote)],
      };
    }
    // 末段通过 → 任务 passed（同一结算事务里激活下一条）
    return {
      outcome: 'passed',
      stageStatus: 'passed',
      finish: 'passed',
      pause: false,
      verdict,
      round,
      ...settlementFields(),
      broadcasts: [withDegradedHint(passBroadcast(task, stage, undefined, definition.maxAttempts) + artifactNote)],
    };
  }

  // ③ gate 判定 fail：未耗尽 → 回 failTo 重做（轮次 +1）；耗尽 → 任务 failed + 暂停
  if (verdict === 'fail') {
    if (task.attempts < definition.maxAttempts) {
      const failTo = failToStageOf(definition, stage);
      if (failTo === undefined) {
        return {
          outcome: 'error',
          stageStatus: 'error',
          pause: true,
          verdict,
          round,
          ...settlementFields(),
          broadcasts: [
            withDegradedHint(
              `流水线 · 任务 #${task.seq}「${task.title}」：${stage.id} 阶段判定不通过，但流水线没有可回退的 work 段，队列已暂停；修正流水线定义后 teardown 重建${artifactNote}`,
            ),
          ],
        };
      }
      const nextRound = task.attempts + 1;
      return {
        outcome: 'redo',
        stageStatus: 'failed',
        next: { stage: failTo.id, attempts: nextRound },
        pause: false,
        verdict,
        round: nextRound,
        ...settlementFields(),
        broadcasts: [
          withDegradedHint(
            `流水线 · 任务 #${task.seq}「${task.title}」：${stage.id} 阶段判定不通过，回退 ${failTo.id} 重做（第 ${nextRound} 轮 / 上限 ${definition.maxAttempts} 轮）${artifactNote}`,
          ),
        ],
      };
    }
    return {
      outcome: 'exhausted',
      stageStatus: 'failed',
      finish: 'failed',
      pause: true,
      verdict,
      round,
      ...settlementFields(),
      broadcasts: [
        withDegradedHint(
          `流水线 · 任务 #${task.seq}「${task.title}」：${stage.id} 阶段判定不通过，重做轮数已达上限（${definition.maxAttempts} 轮），任务失败，队列已暂停；用 pipeline_control skip 跳下一条或 retry 重开任务${artifactNote}`,
        ),
      ],
    };
  }

  // ⑥ gate 判定标记缺失/无法解析 → stage=error + 暂停（D47 / A2：不猜）
  return {
    outcome: 'error',
    stageStatus: 'error',
    pause: true,
    verdict: null,
    round,
    ...settlementFields(),
    broadcasts: [
      withDegradedHint(
        `流水线 · 任务 #${task.seq}「${task.title}」：${stage.id} 阶段回复未包含判定标记（PIPELINE_VERDICT），队列已暂停；重跑该阶段用 pipeline_control retry，或读结论档案人工裁决${artifactNote}`,
      ),
    ],
  };
}

/**
 * 结算收口（设计 §22.5 / §22.6）：`subagent/end` 之后由 Host 调用（applySubagentEnd 之后，
 * 成员行状态机照常先行收口）。
 *
 * 守卫（设计 §22.6）：
 * - 匹配键 = `room_tasks.stage_child`；不匹配（迟到/无关/ad-hoc 复用）→ ignored（成员行
 *   状态机不受影响，互不干扰）；
 * - 任务非 active / 阶段非 running / 终态 → ignored（重复 end 幂等；终态冻结）；
 * - 单事务：先写阶段级 stage_status，再走任务级转移；system 播报含 meta.pipeline；
 *   档案文件在事务外落盘（写失败降级）。
 * - paused / manual 模式：台账照常推进（保真），只是不自动派发。
 *
 * **绝不抛错**（监听器纪律）；auto 模式下结算后 await pipelineKick 完成自动派发（Host 侧
 * fire-and-forget，不等本函数返回）。
 */
export async function pipelineOnSettlement(
  db: SqlWriter,
  info: unknown,
  deps: PipelineDeps,
): Promise<PipelineSettlementResult> {
  let matchedRoomId: string | undefined;
  let matchedTaskId: string | undefined;
  try {
    const childSessionId = readChildId(info);
    if (childSessionId === undefined) return { outcome: 'ignored' };
    const located = locateTaskByStageChild(db, childSessionId);
    if (located === undefined) return { outcome: 'ignored' };
    const roomId = located.roomId;
    const task = located.task;
    const taskId = task.taskId;
    matchedRoomId = roomId;
    matchedTaskId = taskId;
    // 迟到/重复事件守卫：只有「当前 active 任务的 running 阶段 + 同一 child」才收口
    if (task.status !== 'active' || task.stageStatus !== 'running' || task.stageChild !== childSessionId) {
      return { outcome: 'ignored' };
    }
    const snapshot = loadPipeline(db, roomId);
    if (snapshot === undefined || snapshot.definition === null) return { outcome: 'ignored' };
    const definition = snapshot.definition;
    const room = loadDispatchRoom(db, roomId);
    const stopReason =
      typeof (info as { stopReason?: unknown }).stopReason === 'string' &&
      (info as { stopReason?: string }).stopReason !== ''
        ? (info as { stopReason: string }).stopReason
        : 'unknown';
    const rawMessage = (info as { lastAssistantMessage?: unknown }).lastAssistantMessage;
    const lastAssistantMessage = typeof rawMessage === 'string' ? rawMessage : '';
    const stage = stageOf(definition, task.stage);

    const plan = planSettlement({ definition, task, stage, stopReason, lastAssistantMessage, room });
    const now = deps.gen.now();

    // 单事务：先写阶段级（passed/failed/error/aborted），再走任务级转移（换段 / 置终态 / 激活下一条）。
    db.transaction(() => {
      const stagePatch: RoomTaskPatch = {
        stageStatus: plan.stageStatus,
        stageChild: null,
        ...(plan.handoff === '' ? {} : { handoff: plan.handoff }),
        ...(plan.handoffPath !== null
          ? { handoffPath: plan.handoffPath }
          : plan.clearHandoffPath
            ? { handoffPath: null }
            : {}),
        ...(plan.artifacts.length > 0 ? { artifacts: plan.artifacts } : {}),
      };
      const applied = updateRoomTask(db, { roomId, taskId, patch: stagePatch, now });
      if (!applied) return; // 终态冻结（并发）：零动作（入口已复核 active/running，正常不可达）
      // 任务级转移的返回值必须检查（总审 M11）：同步事务内若被终态守卫拒绝（false），说明台账
      // 与刚才的阶段级写入已不一致——抛出由外层 catch 统一「回滚 + 诊断播报 + 暂停」，绝不静默
      // 当成功继续播报/激活下一条。
      const ensureWritten = (ok: boolean, what: string): void => {
        if (!ok) throw new Error(`结算事务内「${what}」未落库（任务 ${taskId} 可能已被终态冻结）`);
      };
      if (plan.finish !== undefined) {
        ensureWritten(finishRoomTask(db, { roomId, taskId, status: plan.finish, now }), `终态写入 ${plan.finish}`);
      } else if (plan.next !== undefined) {
        // 任务级转移：换段以 pending 起步（旧段的 passed/failed 值在此被覆盖，设计 §22.3）
        const nextPatch: RoomTaskPatch = { stage: plan.next.stage, stageStatus: 'pending' };
        if (plan.next.attempts !== task.attempts) nextPatch.attempts = plan.next.attempts;
        ensureWritten(
          updateRoomTask(db, { roomId, taskId, patch: nextPatch, now }),
          `换段到 ${plan.next.stage}`,
        );
      }
      if (plan.pause) setPipelineStatus(db, roomId, 'paused');
      for (const content of plan.broadcasts) {
        postPipelineSystemMessage(db, {
          roomId,
          content,
          meta: { taskId, seq: task.seq, stage: task.stage, round: plan.round },
          ts: now,
        });
      }
      // M24 / D80：本轮任务**成功**结束才收尾单任务成员（失败留给 retry 继续用同一批会话，
      // 见 §31.4）。收尾必须在「下一条任务开始」之前落库并播报：先结束上一轮，再宣布新一轮。
      // 常驻成员与正在跑的成员都不动（后者等它回 idle 后由下个任务开头的收尾补上）。
      if (plan.finish === 'passed') {
        const retired = retireTaskMembers(db, roomId);
        if (retired.length > 0) {
          postPipelineSystemMessage(db, {
            roomId,
            content: `流水线 · 本轮任务结束：${retired.join('、')} 已退场（下一轮重新拉起）`,
            meta: { taskId, seq: task.seq, stage: task.stage, round: plan.round },
            ts: now,
          });
        }
      }
      // 末段通过：同一结算事务里激活下一条（队列不变式：一房最多一个 active）
      if (plan.finish === 'passed') {
        const activated = activateNextRoomTask(db, { roomId, now });
        if (activated !== undefined) {
          postPipelineSystemMessage(db, {
            roomId,
            content: `流水线 · 任务 #${activated.seq}「${activated.title}」：开始（${activated.stage} 阶段，第 1 轮 / 上限 ${definition.maxAttempts} 轮）`,
            meta: { taskId: activated.taskId, seq: activated.seq, stage: activated.stage, round: 1 },
            ts: now,
          });
        }
      }
    })();

    const result: PipelineSettlementResult = {
      outcome: plan.outcome,
      taskId,
      seq: task.seq,
      stage: task.stage,
      round: plan.round,
    };

    // 自动推进（autoAdvance + running + pending + Lead 在线；kick 内部逐条闸门校验）。
    // 总审 N2：容量满时闸门仍是 running，`pipeline_control resume` 会被 T3 三段式拒绝（400）——
    // 恢复通道是「等下一个 start|end 事件自动重派」（manual 模式由 Lead 用 advance）。
    // paused 由 resume/agent/created 恢复；Lead 离线由 agent/created 恢复。台账保持 pending。
    if (plan.outcome !== 'ignored') {
      await pipelineKick(roomId, deps);
    }
    return result;
  } catch (error) {
    // 状态机纪律（T1 F3 / 监听器纪律）：未知 SQLite 约束等异常不穿透宿主监听器——
    // 记诊断 + best-effort 把「结算处理失败」播报出来并暂停队列（台账保持原值，人工可恢复）。
    warn(deps, `房间 ${matchedRoomId ?? '?'} 的任务 ${matchedTaskId ?? '?'} 结算收口失败（本条已忽略）`, error);
    try {
      const noticeRoomId = matchedRoomId;
      const noticeTaskId = matchedTaskId;
      if (noticeRoomId !== undefined) {
        // 播报 meta 尽量带真实任务定位（读不到就用占位，绝不因诊断路径再抛错）
        let noticeSeq = 0;
        let noticeStage = '';
        let noticeRound = 1;
        try {
          const noticeTask = noticeTaskId === undefined ? undefined : getRoomTask(db, noticeRoomId, noticeTaskId);
          noticeSeq = noticeTask?.seq ?? 0;
          noticeStage = noticeTask?.stage ?? '';
          noticeRound = Math.max(noticeTask?.attempts ?? 0, 1);
        } catch {
          // 库不可读：保留占位
        }
        db.transaction(() => {
          setPipelineStatus(db, noticeRoomId, 'paused');
          postPipelineSystemMessage(db, {
            roomId: noticeRoomId,
            content: '流水线 · 本次阶段结算处理失败（内部错误），队列已暂停；台账保持结算前状态，请检查诊断日志后用 pipeline_control retry 重跑当前阶段。',
            meta: { taskId: noticeTaskId ?? '', seq: noticeSeq, stage: noticeStage, round: noticeRound },
            ts: deps.gen.now(),
          });
        })();
      }
    } catch (noticeError) {
      warn(deps, '流水线结算失败播报未能落库', noticeError);
    }
    return { outcome: 'ignored' };
  }
}

// ---- kick（设计 §22.6：三链事件驱动的挂起恢复） ------------------------------------

/**
 * 房间级 kick（幂等：仅当「有 pending 阶段 + 闸门 running + autoAdvance + Lead 在线 +
 * 无在飞派发」时才真的派发）。**绝不抛错**——监听器与 fire-and-forget 调用方直接 `void`。
 */
export async function pipelineKick(roomId: string, deps: PipelineDeps): Promise<void> {
  try {
    if (inflightDispatches.has(roomId)) return;
    const db = deps.openDb();
    const snapshot = loadPipeline(db, roomId);
    if (snapshot === undefined || snapshot.definition === null) return;
    if (snapshot.status !== 'running') return;
    if (!snapshot.definition.autoAdvance) return;
    const task = getActiveRoomTask(db, roomId);
    if (task === undefined || task.stageStatus !== 'pending') return;
    await dispatchStage({ roomId, taskId: task.taskId }, deps);
  } catch (error) {
    warn(deps, `房间 ${roomId} 的流水线 kick 失败`, error);
  }
}

/**
 * 全房间 kick（容量释放是全局事件：别的房间某个成员结束也可能解开本房间的容量等待，
 * D52「容量释放必然伴随 end 事件」）。按房间顺序串行，避免同时拉起多个阶段。
 * **绝不抛错**。
 */
export async function pipelineKickAll(deps: PipelineDeps): Promise<void> {
  let roomIds: string[];
  try {
    const db = deps.openDb();
    roomIds = (
      db.prepare('SELECT id FROM rooms WHERE pipeline IS NOT NULL ORDER BY id ASC').all() as Array<{ id: string }>
    ).map((row) => row.id);
  } catch (error) {
    warn(deps, '流水线 kick 扫描跳过：数据库不可用', error);
    return;
  }
  for (const roomId of roomIds) {
    await pipelineKick(roomId, deps);
  }
}

// ---- 供工具层/测试的只读投影（避免 T3 重复实现队列不变式） --------------------------

/** 房间当前是否还有 pending 阶段可派发（诊断/工具层判断用；不写库） */
export function hasPendingStage(db: SqlWriter, roomId: string): boolean {
  const snapshot = loadPipeline(db, roomId);
  if (snapshot === undefined || snapshot.definition === null) return false;
  const task = getActiveRoomTask(db, roomId);
  return task !== undefined && task.stageStatus === 'pending';
}

/** 任务总数/已通过数/active 序号（T3 的 GET /pipeline progress 组装直接复用） */
export function pipelineProgress(db: SqlWriter, roomId: string): {
  total: number;
  done: number;
  activeSeq: number | null;
} {
  const tasks = listRoomTasks(db, roomId);
  const active = tasks.find((task) => task.status === 'active');
  return {
    total: tasks.length,
    done: tasks.filter((task) => task.status === 'passed').length,
    activeSeq: active === undefined ? null : active.seq,
  };
}

/** 当前闸门状态（房间不存在/未声明也返回缺省 running；T3 的 REST 投影用） */
export function pipelineGateStatus(db: SqlWriter, roomId: string): PipelineStatus {
  return loadPipeline(db, roomId)?.status ?? 'running';
}
