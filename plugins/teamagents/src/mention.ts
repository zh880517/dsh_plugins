// 成员间 @（M4-1，teamagents_mention；设计 §9.3 + §9.4 投递矩阵 + §10 契约）：
// 只有房间成员子代理（room_members.child_session_id 反查）能调用；Host 中转：
// - @成员 → 与用户通道同一张投递矩阵（deliverToMember：未入群由 Lead 作 parent 拉起 /
//   idle|error prompt queue / running 天然排队下一回合），成功后群内落 **member 定向气泡**
//   （author=调用者角色名，meta.to_role=目标名，与 dispatch 的 lead 定向气泡同口径）；
// - @Lead → 原生 `subagents.sendMessage`（父↔子合法；宿主 createAgentMessage 带
//   source.kind='agent-message'，M2-2 投影兜底映射成 member 气泡并剥 relay 前缀，
//   project.ts 已实现）——这里不自己落气泡，避免双投影；
// - @所有人 → 按 §9.3 只支持 @成员与 @Lead：三段式拒绝（提示逐个 @ 或 @Lead 统筹）。
// 防 ping-pong：同向 pair（A→B）在**无用户/Lead 介入**的最近消息窗口里连续 4 次后，
// 第 5 次三段式拒绝（用房间最近消息窗口判定，无共享内存状态：重启/多实例一致；system
// 消息与第三人气泡不打断计数，user/lead 消息清零——设计口径「无用户/Lead 介入」）。
// 跨房间隔离：只能 @ 本房间成员（反查到的房间名册）。
import { renderChatHead } from './charter.js';
import { extractArtifacts } from './artifacts.js';
import type { SqlWriter } from './db.js';
import {
  deliverToMember,
  DispatchError,
  type MemberDeliveryDeps,
} from './dispatch.js';
import {
  insertRoomMessage,
  loadMemberRoomByChildSession,
  type DispatchMember,
  type DispatchRoom,
} from './rooms.js';

/** ping-pong 阈值：同向 pair 已有 4 条连续 member 气泡（无用户/Lead 介入）→ 第 5 次拒绝 */
export const MENTION_PINGPONG_LIMIT = 4;

/** mention 正文上限（与 post/dispatch 同口径：群消息是短交接，不是文档搬运） */
export const MENTION_CONTENT_MAX_CHARS = 8000;

/** 成员 mention 的可预期失败：code 供工具三段式与路由选用 */
export type MentionErrorCode =
  | 'not-member'
  | 'member-not-found'
  | 'self-mention'
  | 'mention-all'
  | 'content-invalid'
  | 'ping-pong'
  | 'lead-unavailable'
  | 'lead-delivery-failed';

/** 成员 mention 失败（三段式在本层完整产出：工具层直接拼接抛出） */
export class MentionError extends Error {
  constructor(
    readonly code: MentionErrorCode,
    readonly summary: string,
    readonly hint: string,
    readonly state: string,
  ) {
    super(summary);
  }
}

/** MentionError → 三段式（工具层拒绝共用） */
export function describeMentionError(error: MentionError): { summary: string; hint: string; state: string } {
  return { summary: error.summary, hint: error.hint, state: error.state };
}

/** mention 的外部能力注入（Host 装配；测试给假件） */
export interface MentionDeps {
  /** subagents 投递 + sendMessage（@Lead 原生通道）；sendMessage 缺失时 @Lead 三段式拒绝 */
  readonly delivery: MemberDeliveryDeps;
  /** Lead live Agent 读取（成员 @ 另一成员时拉起用的 parent；Host 用 ctx.agents.get） */
  readonly leadAgentOf: (sessionId: string) => unknown | undefined;
}

/** mention 入参（工具层把 exec.agent 与 exec.signal 传进来） */
export interface MentionInput {
  /** 调用者会话 id（= 成员子会话；exec.agent.id） */
  readonly callerSessionId: string;
  /** 调用者 live Agent（sendMessage 的 sender） */
  readonly caller: unknown;
  /** 目标：名册角色名（不区分大小写）或 `Lead` */
  readonly role: string;
  /** 交接正文 */
  readonly content: string;
  readonly signal?: AbortSignal;
}

/** mention 成功回执（teamagents_mention 输出契约） */
export interface MentionResult {
  ok: true;
  target: { name: string; kind: 'member' | 'lead' };
  /** 目标成员投递后的状态；@Lead 恒 null（Lead 的运行态不由成员工具表达） */
  memberStatus: string | null;
  /** 群内定向气泡的房内 seq；@Lead 走原生 relay 投影，恒 null */
  seq: number | null;
}

/**
 * 成员 @ 交接入口（设计 §9.3）。房间/成员身份由 child_session_id 反查，跨房间不可达。
 * @throws MentionError（三段式可预期失败）/ RoomError（房间未开启）/ DispatchError（投递矩阵失败）
 */
export async function mentionInRoom(db: SqlWriter, input: MentionInput, deps: MentionDeps): Promise<MentionResult> {
  const role = input.role.trim();
  const content = input.content.trim();
  if (role === '' || content === '') {
    throw new MentionError(
      'content-invalid',
      'role 与 content 都必须是非空字符串。',
      'role 传名册里的角色名（不区分大小写）或 Lead；content 传交接正文。',
      '请求未被处理，数据未改动。',
    );
  }
  const caller = loadMemberRoomByChildSession(db, input.callerSessionId);
  if (caller === undefined) {
    throw new MentionError(
      'not-member',
      '无法识别调用者：teamagents_mention 只能在 TeamAgents 房间的成员子代理里调用。',
      '这个工具由 Host 以 `when` 条件只对房间成员可见；若你刚被拉起，稍等本轮结束再试。',
      '请求未被处理，数据未改动。',
    );
  }
  const { room, member: callerMember } = caller;
  const state = roomState(room);
  const target = room.members.find((member) => member.name.toLowerCase() === role.toLowerCase());

  // @所有人：成员侧不支持（§9.3 只支持 @成员与 @Lead）。
  if (target === undefined && (role.toLowerCase() === 'all' || role === '所有人')) {
    throw new MentionError(
      'mention-all',
      '成员之间不支持 @所有人（只能 @ 具体成员或 @Lead）。',
      '逐个 @ 需要接手的成员；需要 Lead 统筹时 @Lead 汇报进展与建议的下一步。',
      state,
    );
  }
  if (target === undefined) {
    if (role.toLowerCase() !== 'lead') {
      throw new MentionError(
        'member-not-found',
        `名册里没有角色「${input.role}」`,
        'role 传本房间名册里的角色名（不区分大小写）；需要 Lead 介入时传 Lead。',
        state,
      );
    }
    return mentionLead(db, room, callerMember, content, input, deps, state);
  }
  if (target.roleId === callerMember.roleId) {
    throw new MentionError(
      'self-mention',
      '不能 @ 自己：交接需要一个不同的接手人。',
      '确知下一步该谁做再 @ 他；不确定就收尾等 Lead/用户决定，不要为了交接而交接。',
      state,
    );
  }
  if (content.length > MENTION_CONTENT_MAX_CHARS) {
    throw new MentionError(
      'content-invalid',
      `mention 正文过长（${content.length} 字符，上限 ${MENTION_CONTENT_MAX_CHARS}）。`,
      '交接正文保持精炼；长材料落成文件后在 content 里给路径。',
      '请求未被处理，数据未改动。',
    );
  }

  const pairCount = consecutivePairCount(db, room.sessionId, callerMember.roleId, target.name);
  if (pairCount >= MENTION_PINGPONG_LIMIT) {
    throw new MentionError(
      'ping-pong',
      `与 ${target.name} 的同向 @ 已连续 ${pairCount} 次（无用户/Lead 介入），触发防乒乓上限。`,
      `不要再 @ ${target.name}：把进展与建议的下一步 @Lead 汇报，让 Lead 决定；或直接收尾等用户/Lead 介入。`,
      state,
    );
  }

  const head = renderChatHead(room, callerMember.name, content);
  // 交接正文里的产物路径也进 member 气泡 meta（§19.3 / D34；与本文件同层引用 artifacts.ts）。
  // 仅当命中房间临时目录才并入，其余保持 meta 只有 to_role 的既有语义。
  const artifacts = extractArtifacts(content, room.scratchDir, room.sessionId);
  // 成员 @ 另一成员的拉起 parent 必须是房间 Lead 的 live Agent（宿主 exact-live 校验；
  // 成员自己的深度是 Lead+1，直接作 parent 会触发 SubagentDepthError）。
  const leadAgent = deps.leadAgentOf(room.sessionId);
  try {
    const receipt = await deliverToMember(
      db,
      {
        room,
        member: target,
        spawnTask: head,
        spawnTaskLabel: '群内 @ 交接',
        promptText: head,
        parent: leadAgent,
        signal: input.signal ?? new AbortController().signal,
        // member 定向气泡（author=调用者角色名；meta.to_role=目标名，与 dispatch lead 气泡同口径）
        appendBubble: (writer) =>
          insertRoomMessage(writer, {
            roomId: room.sessionId,
            kind: 'member',
            authorRoleId: callerMember.roleId,
            authorName: callerMember.name,
            content: `@${target.name} ${content}`,
            ts: deps.delivery.gen.now(),
            sourceSession: null,
            sourceSeq: null,
            meta: JSON.stringify({ to_role: target.name, ...(artifacts.length > 0 ? { artifacts } : {}) }),
          }),
      },
      deps.delivery,
    );
    return {
      ok: true,
      target: { name: target.name, kind: 'member' },
      memberStatus: 'running',
      seq: receipt.seq,
    };
  } catch (error) {
    if (error instanceof DispatchError) throw error; // 工具层统一转三段式
    throw new MentionError(
      'member-not-found', // 兜底自愈口径：投递链异常（形态意外）不吞，明确告诉模型重试
      `向 ${target.name} 投递 @ 消息失败：${error instanceof Error ? error.message : String(error)}`,
      '稍后重试；若持续失败，@Lead 汇报让 Lead 用 teamagents_dispatch 派发。',
      '请求未被处理，成员状态可能已改动。',
    );
  }
}

/** @Lead 路径：原生 sendMessage（父↔子 relay；投影由 M2-2 agent-message 兜底映射落 member 气泡） */
async function mentionLead(
  db: SqlWriter,
  room: DispatchRoom,
  callerMember: DispatchMember,
  content: string,
  input: MentionInput,
  deps: MentionDeps,
  state: string,
): Promise<MentionResult> {
  if (content.length > MENTION_CONTENT_MAX_CHARS) {
    throw new MentionError(
      'content-invalid',
      `mention 正文过长（${content.length} 字符，上限 ${MENTION_CONTENT_MAX_CHARS}）。`,
      '交接正文保持精炼；长材料落成文件后在 content 里给路径。',
      '请求未被处理，数据未改动。',
    );
  }
  // P0 纪律（修复轮 3）：不要解构 `sendMessage` 裸调用——宿主 `subagents.sendMessage` 实现
  // 内部读 `this.requireManager()`，只有服务对象的方法调用才绑定 `this`。保留服务对象、
  // 只做存在性判断，然后以方法调用消费。
  const subagents = deps.delivery.subagents;
  if (typeof subagents.sendMessage !== 'function') {
    throw new MentionError(
      'lead-unavailable',
      '当前宿主组合不支持成员 → Lead 的原生消息通道（subagents.sendMessage 缺失）。',
      '直接结束本轮，把结论写进最终回复（宿主会把成员最终回复以完成通知交给 Lead）。',
      state,
    );
  }
  try {
    await subagents.sendMessage(
      input.caller,
      room.sessionId,
      [{ type: 'text', text: renderChatHead(room, callerMember.name, content, 'Lead') }],
      { signal: input.signal ?? new AbortController().signal },
    );
  } catch (error) {
    throw new MentionError(
      'lead-delivery-failed',
      `向 Lead 投递消息失败：${error instanceof Error ? error.message : String(error)}`,
      '稍后重试；若持续失败，把结论写进最终回复（成员结束会以原生完成通知回到 Lead）。',
      '请求未被处理，数据未改动。',
    );
  }
  return { ok: true, target: { name: 'Lead', kind: 'lead' }, memberStatus: null, seq: null };
}

/**
 * 同向 pair 的连续计数（M5-2 #31 改法）：「自最近一条 user/lead 消息（按 seq）起全量扫描」——
 * 查询只取**用户/Lead 最后一次介入之后**的消息，扫描范围的**上限 = 最近一次 user/lead 之后
 * 的消息数**（不是旧实现的固定 200 条窗口）；若全房只有开场那条 user 消息，范围就等于全房
 * （语义上正确：那之后的所有消息都属于当前连续链）。
 * 旧实现回看固定窗口（PINGPONG_WINDOW=200）：若最近 200 条里有大量 system/旁人气泡把
 * 同向 pair 挤出窗口，计数会从 0 重来——阈值形同虚设（窗口耗尽风险）。
 * system 消息与第三人气泡不打断计数（设计「无用户/Lead 介入」口径）。
 */
function consecutivePairCount(db: SqlWriter, roomId: string, callerRoleId: string, targetName: string): number {
  const rows = db
    .prepare(
      `SELECT kind, author_role_id, meta FROM room_messages
       WHERE room_id = ? AND seq > COALESCE((
         SELECT MAX(seq) FROM room_messages WHERE room_id = ? AND kind IN ('user','lead')
       ), 0) ORDER BY seq DESC`,
    )
    .all(roomId, roomId) as Array<{ kind: string; author_role_id: string | null; meta: string | null }>;
  let count = 0;
  for (const row of rows) {
    if (row.kind !== 'member' || row.author_role_id !== callerRoleId) continue; // system/第三人：不计数不打断
    if (toRoleOf(row.meta) === targetName) count += 1;
  }
  return count;
}

/** meta.to_role 读取（坏 JSON/缺字段当无定向标记） */
function toRoleOf(meta: string | null): string | undefined {
  if (meta === null) return undefined;
  try {
    const parsed = JSON.parse(meta) as { to_role?: unknown };
    return typeof parsed.to_role === 'string' ? parsed.to_role : undefined;
  } catch {
    return undefined;
  }
}

/** 三段式 state 段：名册 + 各成员状态（照着改就能过） */
function roomState(room: DispatchRoom): string {
  if (room.members.length === 0) return '当前名册为空。';
  const entries = room.members
    .map((member) => `${member.name}（${memberStatusText(member.memberStatus, member.lifecycle)}）`)
    .join('、');
  return `当前名册共 ${room.members.length} 名成员：${entries}。`;
}

/**
 * member_status 的中文标签（state 段可读性；与 dispatch.ts/interrupt.ts 同口径）。
 * M8/D30；M24/D80：单任务成员的 `ended` 是「退场」（本轮结束，可再投递），常驻成员是「已结束」。
 * 拿不到 lifecycle 时按常驻语义显示「已结束」，不猜测。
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
