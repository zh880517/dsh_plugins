// 开发循环（M26 / D82–D84，设计 §33）：循环进入/退出、方案审阅批准、循环内派发闸门。
//
// 设计口径（只焊边界，不焊顺序）：
// - 循环 = 一个任务；进入时拉起流程角色（惰性，首次派发才真正 startActivation），循环内
//   Lead 自由派发，顺序由 Lead 按问题决定；本模块**不判断阶段顺序**。
// - 循环外不能派流程角色；循环内只能派「流程角色 + 常驻角色」（闸门在 dispatch 层调用）。
// - 退出循环（loop_end）＝ 把这些角色全部重置（会话作废），下一个任务重新拉起。
// - 方案审阅（可选）：只有「任务规划」能签发批准记录（工具层校验角色），`loop_start` 消费。
//
// 纯逻辑边界：本模块不 import node:，数据库只经 SqlWriter；中断子会话的能力由 deps 注入。
import type { IdGen, SqlWriter } from './db.js';
import {
  loadDispatchRoom,
  loadRoomFlow,
  postSystemMessage,
  type DispatchMember,
  type PlanReview,
  type RoomFlowState,
} from './rooms.js';

/** 循环层的可预期失败（三段式；status 供 REST 用） */
export class LoopError extends Error {
  constructor(
    readonly code: LoopErrorCode,
    readonly summary: string,
    readonly hint: string,
    readonly state: string,
    readonly status = 400,
  ) {
    super(summary);
  }
}

export type LoopErrorCode =
  | 'flow-disabled'
  | 'loop-active'
  | 'loop-idle'
  | 'task-required'
  | 'review-required'
  | 'review-task-missing'
  | 'review-task-consumed'
  | 'role-forbidden'
  | 'interrupt-unavailable'
  | 'interrupt-failed'
  | 'room-not-enabled';

/** 循环外部能力（中断在跑的子会话；测试给假件） */
export interface LoopDeps {
  gen: IdGen;
  subagents?: {
    interrupt?: (childSessionId: string, authority: { kind: 'user' }) => unknown;
  };
}

/** `loop_start` 回执 */
export interface LoopStartResult {
  ok: true;
  task: string;
  roles: string[];
  requireReview: boolean;
}

/** `loop_end` 回执 */
export interface LoopEndResult {
  ok: true;
  verdict: 'done' | 'failed';
  reset: number;
  interrupted: number;
  systemSeq: number;
}

/** `plan_approve` 回执 */
export interface PlanApproveResult {
  ok: true;
  planPath: string;
  tasks: string[];
  approvedAt: string;
}

function roomStateOf(roomId: string, flow: RoomFlowState | undefined): string {
  if (flow === undefined) return `会话 ${roomId} 未开启 TeamAgents 群聊。`;
  if (!flow.enabled) return '本房间未启用流程（未声明流程角色）。';
  const loop = flow.loopState === 'active' ? `循环中：${flow.loopTask}` : '空闲（未进入循环）';
  return `本房间流程角色：${flow.roles.join('、')}；当前状态：${loop}。`;
}

/**
 * 进入循环（Lead 工具 / REST）：校验流程已启用、当前空闲、方案审阅已批准（如需要）。
 * @returns 回执（任务 + 流程角色）
 * @throws LoopError 三段式
 */
export function startLoop(db: SqlWriter, input: { roomId: string; task: string; gen: IdGen }): LoopStartResult {
  const flow = loadRoomFlow(db, input.roomId);
  if (flow === undefined) {
    throw new LoopError('room-not-enabled', `会话 ${input.roomId} 未开启 TeamAgents 群聊`, '先在空白会话上开启群聊（enable）再进入循环。', '请求未被处理，数据未改动。');
  }
  if (!flow.enabled) {
    throw new LoopError(
      'flow-disabled',
      '本房间未启用流程，不能进入循环',
      '先给分组声明流程（teamagents_team action:update 传 flowTemplate），开房时启用；或在房间设置里启用流程。',
      roomStateOf(input.roomId, flow),
    );
  }
  if (flow.loopState === 'active') {
    throw new LoopError(
      'loop-active',
      `本房间已在循环中（任务：${flow.loopTask}）`,
      '先用 teamagents_loop action:end 结束当前循环（会重置流程角色），再开始下一个任务。',
      roomStateOf(input.roomId, flow),
    );
  }
  const task = input.task.trim();
  if (task === '') {
    throw new LoopError('task-required', '开始循环需要任务标识（task）', 'task 传任务标题或编号（例如「T5 Web 控制台」），它用于播报与任务板对齐。', roomStateOf(input.roomId, flow));
  }
  let nextPlanReview: PlanReview | null = flow.planReview;
  if (flow.requireReview) {
    const review = flow.planReview;
    if (review === null) {
      throw new LoopError(
        'review-required',
        '本房间要求「进入循环前有方案审阅批准」，当前没有批准记录',
        '让「任务规划」审阅总方案与任务清单后调用 teamagents_plan_approve（只有任务规划能签发）。',
        roomStateOf(input.roomId, flow),
      );
    }
    if (review.tasks.length > 0 && !review.tasks.some((entry) => entry === task)) {
      throw new LoopError(
        'review-task-missing',
        `方案审阅批准里没有任务「${task}」`,
        `批准覆盖的任务：${review.tasks.join('、')}；让任务规划重新批准并包含该任务。`,
        roomStateOf(input.roomId, flow),
      );
    }
    if (review.consumed.includes(task)) {
      throw new LoopError(
        'review-task-consumed',
        `任务「${task}」已经用掉了方案审阅批准`,
        '同一个任务只能进入一次循环；再开一轮需要任务规划重新审阅批准。',
        roomStateOf(input.roomId, flow),
      );
    }
    nextPlanReview = { ...review, consumed: [...review.consumed, task] };
  }
  const now = input.gen.now();
  db.transaction(() => {
    db.prepare("UPDATE rooms SET loop_state = 'active', loop_task = ?, last_activity = ? WHERE id = ?").run(task, now, input.roomId);
    if (nextPlanReview !== null) {
      db.prepare('UPDATE rooms SET plan_review = ? WHERE id = ?').run(JSON.stringify(nextPlanReview), input.roomId);
    }
    postSystemMessage(db, input.roomId, `任务「${task}」进入开发循环（流程角色：${flow.roles.join('、')}）`, input.gen);
  })();
  return { ok: true, task, roles: flow.roles, requireReview: flow.requireReview };
}

/** 流程角色对应的成员行（按名册顺序；名字大小写不敏感） */
function flowMembersOf(db: SqlWriter, roomId: string, roles: readonly string[]): DispatchMember[] {
  const room = loadDispatchRoom(db, roomId);
  if (room === undefined) return [];
  const wanted = new Set(roles.map((role) => role.toLowerCase()));
  return room.members.filter((member) => wanted.has(member.name.toLowerCase()));
}

/**
 * 退出循环（Lead 工具 / REST）：把这些流程角色重置为「未激活」并清空簿记——
 * 在跑的先 interrupt（不静默丢弃运行），随后 child/状态/计数归零（与 reset_team 单成员同口径）。
 * @throws LoopError 三段式（未在循环 / 中断不可用 / 中断失败）
 */
export function endLoop(
  db: SqlWriter,
  deps: LoopDeps,
  input: { roomId: string; verdict: 'done' | 'failed'; summary?: string },
): LoopEndResult {
  const flow = loadRoomFlow(db, input.roomId);
  if (flow === undefined) {
    throw new LoopError('room-not-enabled', `会话 ${input.roomId} 未开启 TeamAgents 群聊`, '先开启群聊再结束循环。', '请求未被处理，数据未改动。');
  }
  if (!flow.enabled) {
    throw new LoopError('flow-disabled', '本房间未启用流程', '未启用流程的房间没有循环状态，无需结束循环。', roomStateOf(input.roomId, flow));
  }
  if (flow.loopState !== 'active') {
    throw new LoopError('loop-idle', '当前没有进行中的循环', '只有循环中（active）才需要结束；用 teamagents_loop action:status 查看状态。', roomStateOf(input.roomId, flow));
  }
  const members = flowMembersOf(db, input.roomId, flow.roles);
  // 只重置 task 生命周期的流程角色：常驻角色跨轮存在（任务规划/代码阅读），即便被勾进
  // 流程角色也不该在出循环时被清掉。
  const resetTargets = members.filter((member) => member.lifecycle !== 'resident');
  const running = resetTargets.filter((member) => member.memberStatus === 'running' && member.childSessionId !== null);
  const subagents = deps.subagents;
  if (running.length > 0 && (subagents === undefined || typeof subagents.interrupt !== 'function')) {
    throw new LoopError(
      'interrupt-unavailable',
      '结束循环失败：宿主 subagents 中断通道不可用',
      '当前宿主组合缺少 subagents.interrupt；重启 DSH 或检查插件服务组合后重试（循环状态未改动）。',
      roomStateOf(input.roomId, flow),
    );
  }
  let interrupted = 0;
  for (const member of running) {
    try {
      subagents!.interrupt!(member.childSessionId!, { kind: 'user' });
      interrupted += 1;
    } catch (error) {
      throw new LoopError(
        'interrupt-failed',
        `中断成员 ${member.name} 失败：${error instanceof Error ? error.message : String(error)}`,
        '稍后重试；已发出的中断指令不会回滚，刷新名册确认成员状态后再操作。',
        roomStateOf(input.roomId, flow),
      );
    }
  }
  const now = deps.gen.now();
  const systemSeq = db.transaction(() => {
    for (const member of resetTargets) {
      db.prepare(
        "UPDATE room_members SET child_session_id = NULL, child_name = NULL, member_status = 'not_started', dispatch_count = 0, write_scopes = '[]' WHERE room_id = ? AND role_id = ?",
      ).run(input.roomId, member.roleId);
    }
    db.prepare("UPDATE rooms SET loop_state = 'idle', loop_task = '', last_activity = ? WHERE id = ?").run(now, input.roomId);
    const detail = input.summary === undefined || input.summary.trim() === '' ? '' : `：${input.summary.trim()}`;
    return postSystemMessage(
      db,
      input.roomId,
      `循环结束（${input.verdict === 'done' ? '完成' : '未完成'}）${detail}；${resetTargets.length} 个流程角色已重置`,
      deps.gen,
    );
  })();
  return { ok: true, verdict: input.verdict, reset: resetTargets.length, interrupted, systemSeq };
}

/**
 * 方案审阅批准（M26 / D84）：由「任务规划」在房间里签发；Lead 不能代写（工具层校验角色）。
 * 批准覆盖给定的任务清单，`loop_start` 逐个消费。
 * @throws LoopError 三段式（未启用流程 / 方案路径为空 / 任务清单为空）
 */
export function approvePlan(
  db: SqlWriter,
  input: { roomId: string; planPath: string; tasks: readonly string[]; approvedBy: string; gen: IdGen },
): PlanApproveResult {
  const flow = loadRoomFlow(db, input.roomId);
  if (flow === undefined) {
    throw new LoopError('room-not-enabled', `会话 ${input.roomId} 未开启 TeamAgents 群聊`, '只有房间内的流程角色才能签发方案审阅批准。', '请求未被处理，数据未改动。');
  }
  if (!flow.enabled) {
    throw new LoopError('flow-disabled', '本房间未启用流程，方案审阅批准无意义', '先启用流程（分组 flowTemplate / 房间设置），再让任务规划批准方案。', roomStateOf(input.roomId, flow));
  }
  const planPath = input.planPath.trim();
  if (planPath === '') {
    throw new LoopError('task-required', '方案审阅批准需要方案路径（planPath）', 'planPath 传方案文件的绝对路径或仓库相对路径，便于审计。', roomStateOf(input.roomId, flow));
  }
  const tasks = [...new Set(input.tasks.map((task) => task.trim()).filter((task) => task !== ''))];
  if (tasks.length === 0) {
    throw new LoopError(
      'task-required',
      '方案审阅批准需要任务清单（tasks）',
      'tasks 传本批任务标题或编号（与 loop_start 的 task 一致），批准按任务逐个消费。',
      roomStateOf(input.roomId, flow),
    );
  }
  const now = input.gen.now();
  const review: PlanReview = { planPath, tasks, approvedAt: now, approvedBy: input.approvedBy, consumed: [] };
  db.transaction(() => {
    db.prepare('UPDATE rooms SET plan_review = ?, last_activity = ? WHERE id = ?').run(JSON.stringify(review), now, input.roomId);
    postSystemMessage(db, input.roomId, `方案审阅已批准（${input.approvedBy}）：${planPath}，覆盖任务：${tasks.join('、')}`, input.gen);
  })();
  return { ok: true, planPath, tasks, approvedAt: now };
}

/**
 * 循环内派发闸门（供 `dispatch` 工具在投递前调用）：返回拒绝理由；null = 放行。
 * 规则（M26 / D83）：
 * - 未启用流程 → 一律放行（旧行为不变）；
 * - 流程角色 → 必须在 `active` 循环里，否则拒绝；
 * - 非流程角色 → 只有常驻角色放行（任务型非流程角色也拒绝，避免绕过流程）。
 */
export function flowDispatchRejection(
  flow: RoomFlowState,
  member: { name: string; lifecycle: string },
): { summary: string; hint: string } | null {
  if (!flow.enabled) return null;
  // 常驻角色不受循环边界约束：它们跨轮存在（任务规划要签发方案审阅、代码阅读按需取证），
  // 即使同时被勾进流程角色也不该被拦。
  if (member.lifecycle === 'resident') return null;
  const inFlow = flow.roles.some((role) => role.toLowerCase() === member.name.toLowerCase());
  if (inFlow) {
    if (flow.loopState === 'active') return null;
    return {
      summary: `「${member.name}」是本房间的流程角色，但当前没有进行中的循环`,
      hint: '先用 teamagents_loop action:start（task 传任务标识）进入循环，再按问题派发；循环内顺序由你决定。',
    };
  }
  return {
    summary: `「${member.name}」既不是流程角色，也不是常驻角色，本房间不允许手动派发`,
    hint: `本房间流程角色：${flow.roles.join('、')}；只读取证请用常驻角色（如代码阅读），或把该角色加进流程声明。`,
  };
}
