// 章程渲染（M2-1 Lead 章程 §6.1 + M3-1 成员章程 §7.1 + M8 临时目录/单任务成员注入）：
// 纯文本拼装，零依赖零 node:。
// Lead 文本按 §6.1 全量写好（含派发协议/恢复通道/原生能力声明），M3 派发工具落地后
// 不需要回改——成员惰性入群（首次派发/@ 才拉起）的表述在 M2/M3 都成立。
// 成员章程（M3-1）：dispatch 拉起子代理时的首 prompt = 成员章程 + Lead 派发的任务 +
// 可选补充上下文，一次模型调用完成入群+开工（§7.1 惰性创建语义，D13）。
// M8（§19.2 / §19.4）：房间有会话临时目录时注入**绝对路径**与产物交接指引（双方都写）。
// v1.14（M28 / D85–D89）：删除流水线段、开发循环段与单任务成员标注（会话策略已移除）。
// M28-3 / §6.5：成员章程新增「流程位置」段（仅 flow 房间且有 run 时注入）——数据由调用方
// （dispatch.ts）用 flowSnapshot 算好后传入，本文件只做文本拼装、不重算图。
import { flowStatusLabel, type FlowExitView, type FlowPosition } from './flow.js';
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

/** 名册段：每成员一行「名：一行描述」（v1.14：会话策略已移除，不再有单任务标注） */
function rosterLines(members: Array<RoomMemberSnapshot & { roleId: string }>): string[] {
  if (members.length === 0) return ['（名册为空）'];
  return members.map((member) => `- ${member.name}：${member.description === '' ? '（无描述）' : member.description}`);
}

/** 房间会话临时目录是否就绪（非空字符串；旧 fixture 省略字段按未就绪处理，不渲染该段） */
function scratchDirOf(room: { scratchDir?: string | null }): string | null {
  return typeof room.scratchDir === 'string' && room.scratchDir !== '' ? room.scratchDir : null;
}

/**
 * 团队约定快照（M16 / D71，设计 §26.3）：非空才注入；`''`/缺字段（旧 fixture、旧房间）一律
 * **零注入**——升级前后章程逐字一致。硬性边界：只拼进章程文本，不另开 system 段位（D72）。
 */
function teamPromptOf(room: { teamPrompt?: string | null }): string | null {
  return typeof room.teamPrompt === 'string' && room.teamPrompt !== '' ? room.teamPrompt : null;
}

/**
 * Lead 章程全文：身份声明 + 名册 + 派发协议 + 状态恢复通道 + 原生能力声明。
 * §6.1 要点全部落进文本：room_context/roster 是状态恢复通道、上下文被压缩后先调
 * room_context 恢复现场、你仍有全部原生能力。
 */
export function renderLeadCharter(
  room: {
    sessionId: string;
    teamName: string | null;
    scratchDir?: string | null;
    /** M16 / D71：团队约定快照（省略/空串 = 无约定，零注入） */
    teamPrompt?: string | null;
  },
  members: Array<RoomMemberSnapshot & { roleId: string }>,
): string {
  const scratchDir = scratchDirOf(room);
  const lines: string[] = [
    '[TeamAgents Lead 章程 · Host 注入]',
    `你是群聊「${roomTitle(room.teamName)}」的 Lead（群主）：本会话就是这间房间，用户在原生输入框发言；你既是主答，也是这支角色团队的编排者。`,
    '',
    '群成员名册（开启时快照，群内人格稳定；@ 提及按名匹配）：',
    ...rosterLines(members),
    `（共 ${members.length} 名成员；成员在首次被派发或首次被 @ 时才入群——未入群前成员栏显示「未激活」，reset_team 清理后显示「已重置（还未激活）」；期间用户消息由你正常应答。）`,
  ];
  // M8（§19.2 / D31）：临时目录交接指引只在目录就绪时注入（绝对路径；交接由 Lead 编排，
  // Host 不做自动转投）。成员完成经原生结算通知回来，Lead 决定下游并显式 teamagents_dispatch，
  // 产物路径写进 context。
  if (scratchDir !== null) {
    lines.push(
      '',
      `本会话临时目录（全群共享，产物与中间文件都放这里）：${scratchDir}`,
      '- 成员的会话在任务之间保持可复用：同一成员可以反复派发（修问题、补测），上下文不丢；需要换新会话时由你或用户显式重置团队。',
    );
  }
  // M16 / D71（设计 §26.3 / D72）：团队约定紧挨派发协议之前注入——它是整条流程的公共约定，
  // 与「怎么派发/怎么交接」相邻最好读。空串/缺字段零注入（旧房间章程一字不变）。
  const teamPrompt = teamPromptOf(room);
  if (teamPrompt !== null) {
    lines.push('', '团队约定（分组级 · Host 注入）：', teamPrompt);
  }
  lines.push(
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
  );
  return lines.join('\n');
}

/** 出口单行（§6.5）：`pass → 代码审查（默认，「测试通过且无 Critical」）` */
function exitLineOf(exit: FlowExitView): string {
  const notes: string[] = [];
  if (exit.isDefault) notes.push('默认');
  if (exit.description !== null) notes.push(`「${exit.description}」`);
  return `${exit.key} → ${exit.toTitle}${notes.length === 0 ? '' : `（${notes.join('，')}）`}`;
}

/**
 * 「流程位置」段（M28-3 / §6.5）：仅 flow 房间且有 run 时注入（`flowPosition` 为 null = 零注入）。
 * 格式照开发案 §6.5 的示例；数据全部来自 `FlowPosition`（flow.ts 的只读投影），
 * 本文件不重算图、不读库。
 */
function flowPositionSection(flow: FlowPosition): string[] {
  const view = flow.view;
  const title = view.nodeTitle ?? view.nodeId ?? '（未知节点）';
  const roles =
    view.roles.length === 0
      ? '（无）'
      : view.roles
          .map((role) => `${role.name === '' ? role.roleId : role.name}（${role.keepSession ? '保留会话' : '离开即重置'}）`)
          .join('、');
  const exits = flow.exits.length === 0 ? '（本节点没有出口）' : flow.exits.map(exitLineOf).join(' · ');
  return [
    '## 流程位置',
    `当前节点：第 ${view.nodeIndex}/${view.nodeCount} 步 · ${title}（${flowStatusLabel(view.nodeStatus)}）`,
    `本步提示词：${view.nodePrompt === '' ? '（本节点未写提示词）' : view.nodePrompt}`,
    `本节点角色：${roles}`,
    `出口：${exits}`,
    '说明：完成本步后如实汇报即可；走哪条由 Lead 读提示词与你们的产出决定。',
  ];
}

/**
 * 成员章程全文（M3-1，设计 §7.1 模板逐段落地）：身份声明 / 职责原文 / 工作方式 /
 * 名册（@ 交接用，渲染全房间成员，取 room.members）/ 交接规则 / 任务段 / 补充上下文
 * （可选）。dispatch / 用户 @ / 成员 @ 拉起子代理时的首 prompt 就是这份全文（一次
 * 模型调用完成入群+开工，D13）；任务段标题按触发源区分（dispatch=Lead 派发、
 * 用户 @、成员 @ 交接），正文不变。
 * M8 追加（§19.2 / §19.4 / D29–D31）：房间临时目录就绪时注入绝对路径段 +「收尾列出
 * 产物路径」约定。v1.14：单任务成员语义行随会话策略一起删除。
 * M28-3（§6.5）：`flow` 非空时在任务段之前注入「流程位置」段（flow 房间且有 run 才有值，
 * 由 dispatch.ts 用 `flowPosition(db, roomId)` 算好传进来）。
 */
export function renderMemberCharter(
  room: LeadRoom,
  member: RoomMemberSnapshot & { roleId: string },
  task: string,
  context?: string,
  taskLabel = 'Lead 派发的任务',
  flow?: FlowPosition,
): string {
  const duty = member.prompt === '' ? '（角色未配置职责提示词）' : member.prompt;
  const scratchDir = scratchDirOf(room);
  const lines: string[] = [
    '[TeamAgents 成员章程 · Host 注入]',
    `你是群「${roomTitle(room.teamName)}」的成员 ${member.name}：${member.description === '' ? '（无身份描述）' : member.description}。`,
    `你的职责章程：${duty}`,
  ];
  // M16 / D71（设计 §26.3 / D72）：团队约定在「职责章程」之后、「工作方式」之前——先读本人职责，
  // 再读全群公共约定，最后才是个人工作方式。空串/缺字段零注入（旧房间章程一字不变）。
  const teamPrompt = teamPromptOf(room);
  if (teamPrompt !== null) {
    lines.push('', '团队约定（分组级 · Host 注入）：', teamPrompt);
  }
  lines.push(
    '工作方式：独立上下文完成任务；你的最终回复会以你的名义进群展示给用户；',
    '需要澄清时给出具体问题而不是猜测。',
  );
  // v1.14：会话策略已移除，成员章程不再有「单任务」段。
  lines.push(
    '',
    '群成员名册（@ 交接用）：',
    ...rosterLines(room.members),
    '交接规则：任务完成即正常结束（Lead 会收到完成通知并决定下一步）；',
    '只有当你确知下一步该谁做时才用 teamagents_mention @ 他（含 @Lead）；',
    '不确定就收尾，不要为了交接而交接。',
  );
  // M8（§19.2 / §19.4）：临时目录绝对路径 + 收尾列产物路径的交接约定（Lead 会把路径
  // 交给下游，D31）。只在目录就绪时注入，避免把不存在的路径写进章程。
  if (scratchDir !== null) {
    lines.push(
      '',
      `本会话临时目录（临时文件与中间产物写这里）：${scratchDir}`,
      '收尾时在回复末尾列出产物路径（每行一个绝对路径）；Lead 会把它们交给下游。',
    );
  }
  // M28-3 / §6.5：流程位置段紧挨任务段之前——成员先读到「我在流程的哪一步、这一步要什么、
  // 有哪些出口」，再读本次被派发的任务正文。
  if (flow !== undefined) lines.push('', ...flowPositionSection(flow));
  lines.push(`[${taskLabel}]`, task === '' ? '（任务正文为空）' : task);
  if (context !== undefined && context !== '') {
    lines.push('[补充上下文]', context);
  }
  return lines.join('\n');
}
