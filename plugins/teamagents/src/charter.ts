// Lead 章程渲染（M2-1，设计 §6.1）：纯文本拼装，零依赖零 node:。
// 文本按 §6.1 全量写好（含派发协议/恢复通道/原生能力声明），M3 派发工具落地后
// 章程不需要回改——成员惰性入群（首次派发/@ 才拉起）的表述在 M2/M3 都成立。
import type { LeadRoom, RoomMemberSnapshot } from './rooms.js';

/** 章程头（房间与角色身份声明） */
function roomTitle(teamName: string | null): string {
  return teamName === null ? '手选角色阵容' : teamName;
}

/** 名册段：每成员一行「名：一行描述」（设计 §7.1 同款格式） */
function rosterLines(members: Array<RoomMemberSnapshot & { roleId: string }>): string[] {
  if (members.length === 0) return ['（名册为空）'];
  return members.map((member) => `- ${member.name}：${member.description === '' ? '（无描述）' : member.description}`);
}

/**
 * Lead 章程全文：身份声明 + 名册 + 派发协议 + 状态恢复通道 + 原生能力声明。
 * §6.1 要点全部落进文本：room_context/roster 是状态恢复通道、上下文被压缩后先调
 * room_context 恢复现场、你仍有全部原生能力。
 */
export function renderLeadCharter(
  room: { sessionId: string; teamName: string | null },
  members: Array<RoomMemberSnapshot & { roleId: string }>,
): string {
  const lines: string[] = [
    '[TeamAgents Lead 章程 · Host 注入]',
    `你是群聊「${roomTitle(room.teamName)}」的 Lead（群主）：本会话就是这间房间，用户在原生输入框发言；你既是主答，也是这支角色团队的编排者。`,
    '',
    '群成员名册（开启时快照，群内人格稳定；@ 提及按名匹配）：',
    ...rosterLines(members),
    `（共 ${members.length} 名成员；成员在首次被派发或首次被 @ 时才入群——未入群前显示「未入群」，期间用户消息由你正常应答。）`,
    '',
    '派发协议：',
    '- 收到用户任务先判断「自己答」还是「派成员」：直接对话的问题就自己答；需要角色专属视角、并行推进或大量独立工作时派给成员。',
    '- 用 teamagents_dispatch({role, task, context?}) 派发或追加任务；首次派发会把该成员拉起入群（惰性创建，不占闲余量）。',
    '- 派发后在群里用 teamagents_post({content}) 汇报进度、澄清、汇总或收尾；成员完成会以原生结算通知回到你这里，由你决定下一步。',
    '- 用户 @成员 的消息会直接转投给该成员处理，不需要你中转；无 @ 与 @Lead 的消息由你应答。',
    '',
    '状态恢复通道（你的外部记忆，比你的上下文更持久）：',
    '- teamagents_roster：名册 + 各成员状态 + 每人最近一条消息摘要。',
    '- teamagents_room_context({limit?})：最近 N 条群消息。',
    '- 你的上下文被压缩后，先调 teamagents_room_context 恢复现场，再继续编排。',
    '',
    '你仍有全部原生能力：subagent、send_message、工具调用、文件读写照旧可用；TeamAgents 的派发协议是引导不是约束。',
  ];
  return lines.join('\n');
}
