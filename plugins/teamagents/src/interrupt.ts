// 成员中断（M4-1，POST /teamagents/sessions/:sessionId/interrupt；设计 §13.2 + §4.3 状态机）：
// 用户主动停止「执行任务中 / 出错」的成员。
// - running：`subagents.interrupt(childSessionId, {kind:'user'})`（宿主 fire-and-return，
//   dsh-subagent/src/index.ts:392-394；cancel 在本调用返回前已发出，aborted 的 end 事件随后
//   由 M3-1 状态机收口）；本层同时把成员行置 ended（乐观快路径，与 aborted→ended 同终态且幂等，
//   applySubagentEnd 见 ended 即 ignored，不会重复落消息）。
// - error：没有在跑的执行，interrupt 是 no-op（宿主「absent target is an accepted no-op」），
//   直接置 ended（用户「停掉这个出错成员」的意图 = 回收实例；下次派发会重拉新 childId）。
// - 落一条 system「<名> 已停止」：设计 §5.2/§13.2 的用户可感知提示（状态机 aborted→ended
//   不带消息是给「祖先中断」的安静口径；这里是用户显式动作，值得一条）。
// - idle/not_started/ended → 三段式 400（无可停的执行）；非成员 roleId → 404（路由层）。
import type { IdGen, SqlWriter } from './db.js';
import { loadDispatchRoom, markMemberEnded, postSystemMessage, RoomError, type DispatchMember } from './rooms.js';

/** 可预期中断失败（三段式在本层完整产出；路由 400） */
export type InterruptErrorCode = 'member-not-found' | 'member-not-stoppable' | 'interrupt-failed';

/** 中断失败（summary/hint/state 三段式） */
export class InterruptError extends Error {
  constructor(
    readonly code: InterruptErrorCode,
    readonly summary: string,
    readonly hint: string,
    readonly state: string,
  ) {
    super(summary);
  }
}

/** InterruptError → 三段式（路由错误出口共用） */
export function describeInterruptError(error: InterruptError): { summary: string; hint: string; state: string } {
  return { summary: error.summary, hint: error.hint, state: error.state };
}

/** 可停的成员状态（running=有执行可中断；error=回收出错实例） */
const STOPPABLE_STATUSES: ReadonlySet<string> = new Set(['running', 'error']);

/** 中断能力注入（Host 装配 ctx.subagents；测试给假件） */
export interface InterruptDeps {
  readonly gen: IdGen;
  /** 宿主 subagents.interrupt（缺失时仅做本地状态回收 + 提示，不阻塞用户动作） */
  readonly subagents?: { interrupt?(targetSessionId: string, authority: { kind: 'user' }): void };
}

/** 中断入参（REST body {roleId}） */
export interface InterruptInput {
  readonly sessionId: string;
  readonly roleId: string;
}

/** 中断回执（POST .../interrupt 响应 {ok, member}） */
export interface InterruptResult {
  ok: true;
  member: { name: string; status: string };
}

/**
 * 中断一个成员（设计 §4.3 状态机 + §13.2）。只改成员状态与群消息，不碰会话日志。
 * @throws RoomError（房间未开启）/ InterruptError（成员不存在/不可停/中断调用失败）
 */
export function interruptMember(db: SqlWriter, input: InterruptInput, deps: InterruptDeps): InterruptResult {
  const room = loadDispatchRoom(db, input.sessionId);
  if (room === undefined) {
    throw new RoomError(
      'room-not-enabled',
      input.sessionId,
      `会话 ${input.sessionId} 未开启 TeamAgents 群聊`,
      `只有在房间会话上才能停止成员；GET /teamagents/sessions/${input.sessionId} 确认状态。`,
    );
  }
  const member = room.members.find((entry) => entry.roleId === input.roleId);
  if (member === undefined) {
    throw new InterruptError(
      'member-not-found',
      `名册里没有成员 roleId「${input.roleId}」`,
      `GET /teamagents/sessions/${input.sessionId} 的 roster 里取成员的 roleId 再停止（成员栏停止按钮传的就是它）。`,
      roomState(room),
    );
  }
  if (!STOPPABLE_STATUSES.has(member.memberStatus) || member.childSessionId === null) {
    throw new InterruptError(
      'member-not-stoppable',
      `成员 ${member.name} 当前状态是「${memberStatusText(member.memberStatus, member.lifecycle)}」，不可停止`,
      '只有「工作中」或「出错」的成员可停止；「未激活」成员尚未拉起，空闲成员无需停止。',
      roomState(room),
    );
  }

  if (member.memberStatus === 'running') {
    // M5（审查）：宿主中断通道缺失时不能静默置 ended（假成功）——按中断失败三段式拒绝，
    // 生产组合由 inject=['webServer','tools','agents','subagents'] 保证在位，只影响组合退化。
    if (typeof deps.subagents?.interrupt !== 'function') {
      throw new InterruptError(
        'interrupt-failed',
        `停止成员 ${member.name} 失败：宿主 subagents 中断通道不可用`,
        '当前宿主组合缺少 subagents.interrupt；重启 DSH 或检查插件服务组合后重试。',
        '请求未被处理，成员状态未改动。',
      );
    }
    try {
      deps.subagents.interrupt(member.childSessionId, { kind: 'user' });
    } catch (error) {
      throw new InterruptError(
        'interrupt-failed',
        `停止成员 ${member.name} 失败：${error instanceof Error ? error.message : String(error)}`,
        '稍后重试；若持续失败，等它本轮自然结束后刷新成员状态（宿主中断通道异常）。',
        '请求未被处理，成员状态未改动。',
      );
    }
  }

  // 乐观快路径：running/error 统一收口到 ended，并落用户可感知的 system 提示。
  // running 的 aborted end 事件随后到达时状态机见 ended 即 ignored（M3-1 幂等）。
  db.transaction(() => {
    markMemberEnded(db, {
      roomId: room.sessionId,
      roleId: member.roleId,
      childSessionId: member.childSessionId!,
    });
    postSystemMessage(db, room.sessionId, `${member.name} 已停止`, deps.gen);
  })();
  return { ok: true, member: { name: member.name, status: 'ended' } };
}

/** 三段式 state 段：名册 + 各成员状态（照着改就能过） */
function roomState(room: { members: readonly DispatchMember[] }): string {
  if (room.members.length === 0) return '当前名册为空。';
  const entries = room.members
    .map((member) => `${member.name}（${memberStatusText(member.memberStatus, member.lifecycle)}）`)
    .join('、');
  return `当前名册共 ${room.members.length} 名成员：${entries}。`;
}

/**
 * member_status 的中文标签（state 段可读性；与 dispatch.ts/mention.ts 同口径）。
 * M8/D30；M24/D80：单任务成员（快照 lifecycle='task'）的 `ended` 是「退场」（本轮任务结束，
 * 下一轮可再投递），与常驻成员的「已结束」区分。调用点都从成员快照拿 lifecycle；拿不到
 * lifecycle（如未来新增的弱形态调用）按常驻语义显示「已结束」，不猜测。
 */
function memberStatusText(status: string, lifecycle?: string): string {
  switch (status) {
    case 'not_started':
      return '未激活';
    case 'running':
      return '工作中';
    case 'idle':
      return '空闲';
    case 'ended':
      return lifecycle === 'task' ? '已退场' : '已结束';
    case 'error':
      return '出错';
    default:
      return status;
  }
}
