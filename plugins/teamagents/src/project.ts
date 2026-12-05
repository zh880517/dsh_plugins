// 投影器（M2-2，设计 §8.3 矩阵全表）：把一条会话日志事件折叠成 room_messages 行。
// 纯逻辑零 node:：数据库访问只经 SqlWriter；名册/成员快照由入参 room 提供
// （Host 装配时用 rooms.ts 的 loadProjectionRoom 读出）；时钟取事件自身的 time
// （会话日志就是事实源，投影不引入自己的时钟）。M2 只有 Lead 会话真实存在，
// 成员行（agent-message 兜底、成员 assistant）逻辑与测试都就位——M3 子会话落地即生效。
//
// 关键口径（报告已记录）：
// - 去重键 (source_session, source_seq) = (来源会话, 事件 seq)：先查后插，冲突=已投影
//   → 静默跳过（幂等）；live 监听与重放对齐跑同一函数、同键，天然只补缺。
// - 压缩 system 消息的幂等键 = 触发它的 compaction/end 事件本身的 (session, seq)。
//   一次压缩只落一条 system（start/summary/prune 与带 replace surfaceOp 的表面事件
//   纯跳过）；compaction/end 带 error（压缩失败，上下文未变）同样纯跳过。
// - 未知事件类型（含 plugin:* 记录与宿主未来新增的 type）→ 跳过不抛错（前向兼容）。
// - 降噪：tool/*、reasoning、settlement 通知、注入类 user 消息都不进群消息流。
// - M8 产物识别（§19.3 / D34）：user/lead/member 三类投影消息的 meta 并入 artifacts
//   （只认房间临时目录下的路径，识别逻辑在 host-only 的 artifacts.ts——该模块依赖
//   node:path，只准 Host 半引用；Client 半只消费 meta.artifacts，不要 import artifacts.ts；
//   仅非空时并入，与 mentions/to_role 合成一个对象；assistant 投影原本 meta=null，有产物
//   时才写 {artifacts}；system 不加）。
import { USER_MESSAGE_SOURCE_KINDS } from './constants.js';
import { extractArtifacts } from './artifacts.js';
import { parseMentions } from './mentions.js';
import { stripCodeSpans, textOfMessageContent } from './message-text.js';
import type { SqlWriter } from './db.js';
import {
  insertRoomMessage,
  roomExists,
  type ProjectionRoom,
  type RoomMessageInsert,
  type RoomMessageKind,
} from './rooms.js';

/**
 * 会话日志事件的最小结构形状（宿主 SessionEvent 的宽松子集：type/seq/time/data，
 * surface 事件另带 surfaceOp）。live 监听与重放对齐（sessionQuery.readSession 的
 * 快照事件）都是这个形状；未知字段忽略、未知 type 跳过。
 */
export interface FoldEvent {
  readonly type: string;
  readonly seq: number;
  readonly time?: number;
  readonly data?: unknown;
  /** 仅表面事件携带（user/assistant/system/developer/tool-result）；压缩替换为 {op:'replace', …} */
  readonly surfaceOp?: string | { op?: string };
}

/** foldEvent 的输入：事件来自哪个会话、事件本体、目标房间（含成员快照名册） */
export interface FoldInput {
  sessionId: string;
  event: FoldEvent;
  room: ProjectionRoom;
}

/** 折叠结果：projected（落了一条群消息）/ skipped（矩阵决定不投影）/ duplicate（去重键命中） */
export type FoldOutcome =
  | { action: 'projected'; kind: RoomMessageKind; seq: number; sourceSession: string; sourceSeq: number }
  | { action: 'skipped' }
  | { action: 'duplicate' };

/** 矩阵里会投影成 kind=user 的 user/message 来源（真实用户发言：composer/重试；常量与 M4 路由共用） */
const USER_SOURCE_KINDS: ReadonlySet<string> = new Set(USER_MESSAGE_SOURCE_KINDS);

/** 压缩 system 消息文案（Lead 会话用规范原文；成员会话换成成员名，§5.5「成员子会话同理」）。
 *  拼接处刻意留一个空格（M5-2 #15）：「Lead上下文已压缩」在中文里也读不通，成员名是英文
 *  时更需要分隔；两种主体统一 `${subject} ${suffix}`。 */
const COMPACTION_NOTICE_SUFFIX = '上下文已压缩（群聊记录不受影响）';

/**
 * 常驻成员的压缩播报建议句（M12 / D58）：resident 会话全程复用同一子会话，压缩会损失
 * 细节且 preset/技能面在拉起时装配（后续更新不感知）——提示 Lead/用户用 rebuild 换新会话。
 * task 成员每阶段/每轮本就是新会话，不追加（Lead 也不追加，保持既有文案）。
 * 用「；」并入同一行而不是 `\n` 另起一行：system 气泡是居中 pill（.ta-bubble-system 无
 * pre-wrap），`\n` 会塌成空格，且完整后缀里已有「上下文已压缩」不宜重复。
 */
const COMPACTION_REBUILD_HINT = '建议 rebuild 换新会话以重装章程与技能面';

/**
 * 折叠一条会话事件（§8.3 矩阵全表）。不抛错：库约束冲突按 duplicate 归一，事件形态
 * 异常按 skipped 归一——监听方（live/重放）只管喂事件。
 */
export function foldEvent(db: SqlWriter, input: FoldInput): FoldOutcome {
  const { sessionId, room } = input;
  const event = input.event;
  if (typeof event !== 'object' || event === null) return { action: 'skipped' };
  if (typeof event.type !== 'string' || event.type === '') return { action: 'skipped' };
  if (typeof event.seq !== 'number' || !Number.isSafeInteger(event.seq) || event.seq < 0) return { action: 'skipped' };

  // 会话与房间的归属：Lead 本尊，或名册里某个成员的子会话；都不是就不属于本房间
  const isLead = sessionId === room.sessionId;
  const member = isLead ? undefined : room.members.find((entry) => entry.childSessionId === sessionId);
  if (!isLead && member === undefined) return { action: 'skipped' };
  const subject = isLead ? 'Lead' : member!.name;

  // compaction/*：一律不进群消息；end 且无 error（压缩真正完成）→ 一条 system 提示
  if (event.type.startsWith('compaction/')) {
    if (event.type === 'compaction/end' && (event.data as { error?: unknown } | undefined)?.error === undefined) {
      // D58：只有常驻（resident）成员追加「建议 rebuild」；Lead 与 task 成员保持既有文案
      // （旧 fixture 省略 lifecycle 时按 resident 语义处理，与快照默认值同口径）。
      const residentMember = !isLead && member!.lifecycle !== 'task';
      const content = residentMember
        ? `${subject} ${COMPACTION_NOTICE_SUFFIX}；${COMPACTION_REBUILD_HINT}`
        : `${subject} ${COMPACTION_NOTICE_SUFFIX}`;
      return insertProjection(db, room, {
        roomId: room.sessionId,
        kind: 'system',
        authorRoleId: null,
        authorName: 'TeamAgents',
        content,
        ts: eventTime(event),
        sourceSession: sessionId,
        sourceSeq: event.seq,
        meta: null,
      });
    }
    return { action: 'skipped' };
  }

  // 带 replace surfaceOp 的表面事件（压缩摘要替换/剪枝替换）：不是对话内容，跳过
  if (isReplaceSurfaceOp(event.surfaceOp)) return { action: 'skipped' };

  // turn/end(error)：system 消息含错误摘要（成员置 error 的状态机是 M3，随 subagent/start|end 落地）
  if (event.type === 'turn/end') {
    const reason = (event.data as { reason?: { kind?: string; error?: { message?: unknown } } } | undefined)?.reason;
    if (reason?.kind === 'error') {
      const message = typeof reason.error?.message === 'string' && reason.error.message !== '' ? reason.error.message : '未知错误';
      const turn = (event.data as { turn?: unknown }).turn;
      const turnLabel = typeof turn === 'number' ? `回合 ${turn} ` : '';
      return insertProjection(db, room, {
        roomId: room.sessionId,
        kind: 'system',
        authorRoleId: null,
        authorName: 'TeamAgents',
        content: `${subject}${turnLabel}出错：${message}`,
        ts: eventTime(event),
        sourceSession: sessionId,
        sourceSeq: event.seq,
        meta: null,
      });
    }
    return { action: 'skipped' };
  }

  if (event.type === 'user/message') {
    const data = event.data as { content?: unknown; source?: { kind?: unknown; senderSessionId?: unknown } } | undefined;
    const sourceKind = typeof data?.source?.kind === 'string' ? data.source.kind : '';
    const senderSessionId = typeof data?.source?.senderSessionId === 'string' ? data.source.senderSessionId : undefined;

    // 形态守卫（M3-1 折入 M2 延后加固 ①）：content 非数组的事件是畸形（宿主真实事件
    // 恒带数组）——归一 skipped，不落空消息（空 user 消息会误锁房间）。
    if (!Array.isArray(data?.content)) return { action: 'skipped' };

    if (isLead) {
      if (USER_SOURCE_KINDS.has(sourceKind)) {
        // A2：meta.mentions 与路由同口径——先剥围栏/行内代码 span 再解析（展示层不扫描
        // 代码段，这里也不能把代码里的 `@Dev` 记成提及）。content 仍保留原文。
        const text = textOfMessageContent(data?.content);
        // M17 空正文守卫：只有图片/文件等展示层不渲染的块时 text 为空——不落空消息
        // （空 user 消息会误锁房间，也会在群聊里留一个没有正文的气泡）。
        if (text.trim() === '') return { action: 'skipped' };
        const artifacts = artifactsOf(room, text);
        return insertProjection(db, room, {
          roomId: room.sessionId,
          kind: 'user',
          authorRoleId: null,
          authorName: '用户',
          content: text,
          ts: eventTime(event),
          sourceSession: sessionId,
          sourceSeq: event.seq,
          meta: JSON.stringify({
            mentions: parseMentions(stripCodeSpans(text), room.members.map((entry) => entry.name)),
            ...(artifacts.length > 0 ? { artifacts } : {}),
          }),
        });
      }
      if (sourceKind === 'subagent-settled') return { action: 'skipped' }; // 成员产出已投影，降噪去重
      if (sourceKind === 'agent-message') {
        // 兜底：成员原生 send_message 给 Lead → kind=member（剥 relay 前缀）；发送者对不上名册则跳过
        const sender = senderSessionId === undefined ? undefined : room.members.find((entry) => entry.childSessionId === senderSessionId);
        if (sender === undefined) return { action: 'skipped' };
        const content = textOfMessageContent(data?.content, { stripRelayPrefix: true });
        if (content.trim() === '') return { action: 'skipped' }; // M17：空正文不落空气泡
        const artifacts = artifactsOf(room, content);
        return insertProjection(db, room, {
          roomId: room.sessionId,
          kind: 'member',
          authorRoleId: sender.roleId,
          authorName: sender.name,
          content,
          ts: eventTime(event),
          sourceSession: sessionId,
          sourceSeq: event.seq,
          // C2：成员→Lead 是定向投递，补 to_role 让群聊气泡显示「→ @Lead」（与 dispatch lead
          // 气泡、成员子会话 lead 兜底投影同口径；D17 统一用角色名，Lead 即该值）。
          meta: JSON.stringify({ to_role: 'Lead', ...(artifacts.length > 0 ? { artifacts } : {}) }),
        });
      }
      return { action: 'skipped' }; // 其余来源（注入/续轮等）：非用户发言，不投影
    }

    // 成员子会话的 user/message：只有 Lead 的 agent-message（sender=Lead）兜底成 kind=lead
    if (sourceKind === 'agent-message' && senderSessionId === room.sessionId) {
      const content = textOfMessageContent(data?.content, { stripRelayPrefix: true });
      if (content.trim() === '') return { action: 'skipped' }; // M17：空正文不落空气泡
      const artifacts = artifactsOf(room, content);
      return insertProjection(db, room, {
        roomId: room.sessionId,
        kind: 'lead',
        authorRoleId: null,
        authorName: 'Lead',
        content,
        ts: eventTime(event),
        sourceSession: sessionId,
        sourceSeq: event.seq,
        // to_role 用成员名（与 M3-1 dispatch 定向气泡同口径，Lead 拍板）：群聊视图的
        // 「→ @名」小标直接渲染 meta.to_role，roleId 会显示成 uuid 字样。
        meta: JSON.stringify({ to_role: member!.name, ...(artifacts.length > 0 ? { artifacts } : {}) }),
      });
    }
    return { action: 'skipped' }; // 初始 prompt / @注入 / 派发注入：dispatch 落 lead 气泡，已覆盖
  }

  if (event.type === 'assistant/message') {
    // Lead 的模型输出 → kind=lead；成员的模型输出 → kind=member（author=角色快照）。
    // 形态守卫（M3-1 折入加固 ①）：content 非数组 → skipped（同 user/message 分支）。
    const rawContent = (event.data as { message?: { content?: unknown } } | undefined)?.message?.content;
    if (!Array.isArray(rawContent)) return { action: 'skipped' };
    const content = textOfMessageContent(rawContent);
    // M17 空正文守卫（本场空气泡的根因）：一个模型 step 的 content 可以只有 reasoning +
    // tool-call（工具密集的回合里是常态，Lead 用 teamagents_post 说话时更是每一步都如此）。
    // 这类 step 在群里没有可渲染正文——落库就成了「只有署名、没有内容」的空气泡，还会污染
    // room_context 的最近 N 条与 roster.lastMessage。没有正文 = 不是一次发言，直接跳过。
    if (content.trim() === '') return { action: 'skipped' };
    const artifacts = artifactsOf(room, content);
    const meta = artifacts.length > 0 ? JSON.stringify({ artifacts }) : null;
    if (isLead) {
      return insertProjection(db, room, {
        roomId: room.sessionId,
        kind: 'lead',
        authorRoleId: null,
        authorName: 'Lead',
        content,
        ts: eventTime(event),
        sourceSession: sessionId,
        sourceSeq: event.seq,
        meta,
      });
    }
    return insertProjection(db, room, {
      roomId: room.sessionId,
      kind: 'member',
      authorRoleId: member!.roleId,
      authorName: member!.name,
      content,
      ts: eventTime(event),
      sourceSession: sessionId,
      sourceSeq: event.seq,
      meta,
    });
  }

  // 其余（tool/call、tool/result、assistant/attempt、agent/assistant-stream 类、
  // request/*、turn/start、step/*、system/message、plugin:* 记录、未知 type）：跳过
  return { action: 'skipped' };
}

/** 这一条正文命中的产物路径（房间临时目录未就绪 → artifacts.ts 直接返回 []） */
function artifactsOf(room: ProjectionRoom, text: string): string[] {
  return extractArtifacts(text, room.scratchDir, room.sessionId);
}

/** 投影落库：先查去重键（单连接同步段，查后即插无窗口），冲突=已投影；约束错误兜底成 duplicate */
function insertProjection(db: SqlWriter, room: ProjectionRoom, message: RoomMessageInsert): FoldOutcome {
  const existing = db
    .prepare('SELECT 1 AS one FROM room_messages WHERE source_session = ? AND source_seq = ?')
    .get(message.sourceSession, message.sourceSeq);
  if (existing !== undefined) return { action: 'duplicate' };
  try {
    // 事务内复查房间仍在（同 M2-1 enable 的并发复查纪律）：重放对齐的 readSession
    // 是 await 边界，期间房间可能被 disable 删掉——不往已删房间写孤儿行。
    const seq = db.transaction(() => (roomExists(db, message.roomId) ? insertRoomMessage(db, message) : null))();
    if (seq === null) return { action: 'skipped' };
    return { action: 'projected', kind: message.kind, seq, sourceSession: message.sourceSession!, sourceSeq: message.sourceSeq! };
  } catch (error) {
    if (isUniqueViolation(error)) return { action: 'duplicate' }; // 并发兜底：去重键撞了就是已投影
    throw error;
  }
}

/**
 * node:sqlite 的 UNIQUE 约束冲突判定（去重键兜底路径，正常路径走先查后插）。
 * M3-1 折入 M2 延后加固 ②：精确匹配 `SQLITE_CONSTRAINT_UNIQUE`（外加消息文本兜底，
 * 两口径都只认 UNIQUE 冲突）——PK/NOT NULL/外键等其它约束错误不再被吞成 duplicate，
 * 会如实向上抛给监听方兜底（重放对齐）而不是误报幂等命中。
 */
function isUniqueViolation(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code;
  if (code === 'SQLITE_CONSTRAINT_UNIQUE') return true;
  return error instanceof Error && error.message.includes('UNIQUE constraint failed');
}

/** 事件时间 → ISO 文本（room_messages.ts 口径）；拿不到安全整数时退回 epoch（重放/构造异常事件兜底） */
function eventTime(event: FoldEvent): string {
  if (typeof event.time === 'number' && Number.isSafeInteger(event.time) && event.time >= 0) {
    return new Date(event.time).toISOString();
  }
  return new Date(0).toISOString();
}

/** 是否带 replace surfaceOp（压缩摘要/剪枝替换的表面事件；SurfaceOp 的对象分支） */
function isReplaceSurfaceOp(surfaceOp: FoldEvent['surfaceOp']): boolean {
  return typeof surfaceOp === 'object' && surfaceOp !== null && surfaceOp.op === 'replace';
}
