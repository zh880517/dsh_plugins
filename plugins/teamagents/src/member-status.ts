// 成员状态机（M3-1，设计 §4.3/§8.2）：subagent/start|end 事件驱动 room_members.member_status。
// 纯逻辑（零 node:）：数据库访问只经 SqlWriter；系统消息落库走 rooms.ts 的
// insertRoomMessage（房内 seq 单调的唯一口径）。宿主侧由 host.ts 的根监听器喂事件
// （emit 模式，监听器整体 try/catch 绝不抛错——本模块自身也不抛：事件形态异常按
// ignored 归一）。
//
// 源码核实口径（dsh-subagent/src/types.ts:95-124）：
// - start payload = SubagentRunInfo {runId, provider, parentSessionId, id, local}——
//   子会话 id 在 `id` 字段（设计假设的 childId/sessionId 即它，语义一一对应）。
// - end payload = SubagentRunEndInfo = 上者 + {stopReason, lastAssistantMessage?}；
//   stopReason 词表 'completed'|'aborted'|'error'|'max-tokens'|'refusal'（设计引用的
//   "interrupted" 不存在——中断路径的值是 'aborted'，lifecycle.ts:86-88）。
// - 详细错误摘要不在 end payload 里（无 diagnostic 字段）：由 M2-2 的 turn/end(error)
//   投影消息承载；本模块的 system 文案给出结束原因的语义标签。
//
// 状态映射（Lead 已批准；M8/D30 引入分叉，M24/D80 收敛）：
// - completed → idle + system「<名> 已完成当前任务」（resident）/「<名> 已完成本轮这一步（会话保留到本轮结束）」（task）
//   ——两种策略都不在这里退场；退场只由「本轮结束」触发（流水线任务结算 / reset_team 置 ended）。
// - aborted   → ended（M4 interrupt 接线时复用；不发系统消息）
// - error / max-tokens / refusal / 未知 → error + system「<名> 执行出错：<标签>」
// 策略从成员快照读（parseMemberSnapshot：v4 前旧快照回填 resident）。
import { insertRoomMessage, parseMemberSnapshot } from './rooms.js';
import type { SqlWriter } from './db.js';

/** subagent/start|end 事件 payload 的宽松子集（宿主 SubagentRunInfo/SubagentRunEndInfo） */
export interface SubagentRunEventInfo {
  readonly id?: unknown;
  readonly stopReason?: unknown;
}

/** 状态机处理结果：updated（落了状态/消息）/ ignored（非本插件子代理或形态异常，零开销） */
export type MemberStatusOutcome = 'updated' | 'ignored';

/** stopReason → 人类可读的结束原因标签（error 态的 system 文案用） */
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

/** 按 child_session_id 定位成员行（状态机唯一入口；未命中 = 非本插件子代理） */
function findMemberByChild(
  db: SqlWriter,
  childSessionId: string,
): { roomId: string; roleId: string; name: string; lifecycle: string; memberStatus: string } | undefined {
  const row = db
    .prepare('SELECT room_id, role_id, member_status, snapshot FROM room_members WHERE child_session_id = ? LIMIT 1')
    .get(childSessionId) as { room_id: string; role_id: string; member_status: string; snapshot: string } | undefined;
  if (row === undefined) return undefined;
  const snapshot = parseMemberSnapshot(row);
  return { roomId: row.room_id, roleId: row.role_id, name: snapshot.name, lifecycle: snapshot.lifecycle, memberStatus: row.member_status };
}

/**
 * subagent/start → running。幂等：行已是 running（dispatch 拉起时已置）时不再写。
 *
 * M24 / D80：`ended` 是终态（本轮退场 / 用户停止 / rebuild），同一 child 迟到或排队的 start
 * 一律 ignored——否则行会翻回 running，让下一次派发命中复用条件、复活本应作废的旧会话。
 * @returns updated / ignored（反查未命中=非本插件子代理，或事件形态异常）
 */
export function applySubagentStart(db: SqlWriter, info: SubagentRunEventInfo): MemberStatusOutcome {
  const childSessionId = typeof info?.id === 'string' && info.id !== '' ? info.id : undefined;
  if (childSessionId === undefined) return 'ignored';
  const member = findMemberByChild(db, childSessionId);
  if (member === undefined) return 'ignored';
  if (member.memberStatus === 'running' || member.memberStatus === 'ended') return 'ignored';
  db.prepare(
    "UPDATE room_members SET member_status = 'running' WHERE room_id = ? AND role_id = ? AND child_session_id = ?",
  ).run(member.roomId, member.roleId, childSessionId);
  return 'updated';
}

/**
 * subagent/end → 状态机收口（§4.3）：completed → **idle** + system（两种会话策略同口径；
 * 播报按策略区分措辞）；aborted → ended（M4 复用，无系统消息）；error/max-tokens/refusal/未知 →
 * error + system（含结束原因标签；详细错误摘要由 M2-2 的 turn/end(error) 投影消息承载）。
 *
 * 幂等与终态守卫：`idle` 重复 end 只认第一次；**`ended` 是「本轮已退场」的终态**——同一 child
 * 迟到/重复的 completed 一律 ignored，绝不把已退场成员翻回 idle（否则下一轮会复用旧会话，
 * 与该 child 的 `fresh` 派生相矛盾）。
 * @returns updated / ignored（反查未命中=非本插件子代理、形态异常、状态未变或已退场）
 */
export function applySubagentEnd(db: SqlWriter, info: SubagentRunEventInfo, ts: string): MemberStatusOutcome {
  const childSessionId = typeof info?.id === 'string' && info.id !== '' ? info.id : undefined;
  if (childSessionId === undefined) return 'ignored';
  const stopReason = typeof info?.stopReason === 'string' && info.stopReason !== '' ? info.stopReason : 'unknown';
  const member = findMemberByChild(db, childSessionId);
  if (member === undefined) return 'ignored';

  if (stopReason === 'completed') {
    // M24 / D80：两种会话策略在这里都**回 idle**——单任务成员的会话在本轮任务内保持可续投
    // （本轮可被反复派发，上下文不丢）；它的退场由「本轮结束」触发（流水线任务结算 / reset_team
    // 置 ended），不是每跑完一次就退场。播报按策略区分措辞，成员栏状态一致。
    if (member.memberStatus === 'idle' || member.memberStatus === 'ended') return 'ignored';
    db.prepare(
      "UPDATE room_members SET member_status = 'idle' WHERE room_id = ? AND role_id = ? AND child_session_id = ?",
    ).run(member.roomId, member.roleId, childSessionId);
    insertSystemMessage(
      db,
      member.roomId,
      member.lifecycle === 'task'
        ? `${member.name} 已完成本轮这一步（会话保留到本轮结束）`
        : `${member.name} 已完成当前任务`,
      ts,
    );
    return 'updated';
  }
  if (stopReason === 'aborted') {
    // 中断（M4 interrupt 接线时复用）：置 ended，不发系统消息（设计 §4.3 状态图）。
    if (member.memberStatus === 'ended') return 'ignored';
    db.prepare(
      "UPDATE room_members SET member_status = 'ended' WHERE room_id = ? AND role_id = ? AND child_session_id = ?",
    ).run(member.roomId, member.roleId, childSessionId);
    return 'updated';
  }
  // M24 / D80：`ended` 是终态——错误族事件（含迟到 / 排队的 run）不得把已退场、已停止或
  // 刚 rebuild 过的成员翻成 error：error + child 会被投递矩阵判为「可复用」，从而复活旧会话。
  if (member.memberStatus === 'ended') return 'ignored';
  if (member.memberStatus === 'error') return 'ignored';
  db.prepare(
    "UPDATE room_members SET member_status = 'error' WHERE room_id = ? AND role_id = ? AND child_session_id = ?",
  ).run(member.roomId, member.roleId, childSessionId);
  insertSystemMessage(db, member.roomId, `${member.name} 执行出错：${stopReasonLabel(stopReason)}`, ts);
  return 'updated';
}

/** 状态机的 system 消息（插件自产：source 空、无去重键；ts 由调用方注入时钟） */
function insertSystemMessage(db: SqlWriter, roomId: string, content: string, ts: string): void {
  insertRoomMessage(db, {
    roomId,
    kind: 'system',
    authorRoleId: null,
    authorName: 'TeamAgents',
    content,
    ts,
    sourceSession: null,
    sourceSeq: null,
    meta: null,
  });
}
