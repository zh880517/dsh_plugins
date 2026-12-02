// 章程渲染（M2-1 Lead 章程 §6.1 + M3-1 成员章程 §7.1）：纯文本拼装，零依赖零 node:。
// Lead 文本按 §6.1 全量写好（含派发协议/恢复通道/原生能力声明），M3 派发工具落地后
// 不需要回改——成员惰性入群（首次派发/@ 才拉起）的表述在 M2/M3 都成立。
// 成员章程（M3-1）：dispatch 拉起子代理时的首 prompt = 成员章程 + Lead 派发的任务 +
// 可选补充上下文，一次模型调用完成入群+开工（§7.1 惰性创建语义，D13）。
import type { LeadRoom, RoomMemberSnapshot } from './rooms.js';

/** 章程头（房间与角色身份声明） */
export function roomTitle(teamName: string | null): string {
  return teamName === null ? '手选角色阵容' : teamName;
}

/**
 * 群聊消息正文头（§5.2/§9.2/§9.3 的统一下发口径）：`[群聊] <房间名> · <发送者> @<收件称呼>：<正文>`。
 * 用户 @ 路由与成员 mention 中转共用（成员/Lead 收到的正文头一致，便于模型识别来源）。
 * @param room 房间（teamName 缺省时用「手选角色阵容」）
 * @param sender 发送者显示名（「用户」或角色名）
 * @param content 正文
 * @param addressee 收件称呼（缺省「你」；@Lead 用「Lead」）
 */
export function renderChatHead(
  room: { teamName: string | null },
  sender: string,
  content: string,
  addressee = '你',
): string {
  return `[群聊] ${roomTitle(room.teamName)} · ${sender} @${addressee}：${content}`;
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

/**
 * 成员章程全文（M3-1，设计 §7.1 模板逐段落地）：身份声明 / 职责原文 / 工作方式 /
 * 名册（@ 交接用，渲染全房间成员，取 room.members）/ 交接规则 / 任务段 / 补充上下文
 * （可选）。dispatch / 用户 @ / 成员 @ 拉起子代理时的首 prompt 就是这份全文（一次
 * 模型调用完成入群+开工，D13）；任务段标题按触发源区分（dispatch=Lead 派发、
 * 用户 @、成员 @ 交接），正文不变。
 */
export function renderMemberCharter(
  room: LeadRoom,
  member: RoomMemberSnapshot & { roleId: string },
  task: string,
  context?: string,
  taskLabel = 'Lead 派发的任务',
): string {
  const duty = member.prompt === '' ? '（角色未配置职责提示词）' : member.prompt;
  const lines: string[] = [
    '[TeamAgents 成员章程 · Host 注入]',
    `你是群「${roomTitle(room.teamName)}」的成员 ${member.name}：${member.description === '' ? '（无身份描述）' : member.description}。`,
    `你的职责章程：${duty}`,
    '工作方式：独立上下文完成任务；你的最终回复会以你的名义进群展示给用户；',
    '需要澄清时给出具体问题而不是猜测。',
    '',
    '群成员名册（@ 交接用）：',
    ...rosterLines(room.members),
    '交接规则：任务完成即正常结束（Lead 会收到完成通知并决定下一步）；',
    '只有当你确知下一步该谁做时才用 teamagents_mention @ 他（含 @Lead）；',
    '不确定就收尾，不要为了交接而交接。',
    `[${taskLabel}]`,
    task === '' ? '（任务正文为空）' : task,
  ];
  if (context !== undefined && context !== '') {
    lines.push('[补充上下文]', context);
  }
  return lines.join('\n');
}
