// Client 半房间契约与纯逻辑（M2-3 + M3-2）：REST 响应的防御解析（服务端返回什么都不崩，
// 形状不对按「拿不到契约体」处理）、轮询节奏决策（§8.4：页签打开 2s / 关闭 6s / 暂停）、
// 消息游标与合并规则、成员栏视图模型（M3-2：Lead 行状态推导）。不碰 DOM / fetch，测试直测。
//
// 类型形状对齐 Host 半 rooms.ts 的 REST 契约（§13.2）：
// - GET  /teamagents/sessions/:id              → {enabled:false} | {enabled:true, teamName(=null 手选), roster, locked, counts}
// - GET  /teamagents/sessions/:id/messages?after → {messages, lastSeq, dropped?}（dropped 条件字段 ?? 0）
// - POST /teamagents/sessions/:id/enable       → {room:{sessionId, teamName, memberCount}}
import type { RoomMessageKind } from '../rooms.js';

/**
 * 成员状态五态（REST 契约 memberStatus 词表 = 设计 §4.3 状态机的五个落点；
 * 名册行解析按此白名单收敛，越界值按「拿不到契约体」拒绝）。
 */
export type MemberStatus = 'not_started' | 'running' | 'idle' | 'ended' | 'error';

const MEMBER_STATUSES: ReadonlySet<string> = new Set(['not_started', 'running', 'idle', 'ended', 'error']);

/**
 * 成员栏名册行（M3-2 消费的 roster 契约形状）：M2 五字段 + `model`（M3-1 起 REST 独有
 * 扩展——`provider/model` 合成行，空串=跟随 Lead）；memberStatus 收敛到五态联合。
 */
export interface MemberBarEntry {
  roleId: string;
  name: string;
  description: string;
  color: string;
  memberStatus: MemberStatus;
  /** `provider/model` 合成显示行；空串 = 跟随 Lead（显示文案在客户端） */
  model: string;
}

/** Lead 置顶行的两态（会话运行态：执行任务中 / 空闲） */
export type LeadRowStatus = 'running' | 'idle';

/** 群消息（轮询响应条目；meta 形状 {mentions?:string[], to_role?:string}） */
export interface RoomMessage {
  seq: number;
  kind: RoomMessageKind;
  authorName: string;
  authorColor: string | null;
  content: string;
  ts: string;
  meta: RoomMessageMeta | null;
}

export interface RoomMessageMeta {
  mentions?: string[];
  to_role?: string;
}

/** 房间状态两态（hero chip 与页签条件注册的数据源） */
export type RoomState = { enabled: false } | RoomStateEnabled;

export interface RoomStateEnabled {
  enabled: true;
  teamName: string | null;
  roster: MemberBarEntry[];
  locked: boolean;
  counts: { messages: number };
}

/** messages 轮询一页（dropped 仅截断时出现，客户端 `?? 0`） */
export interface MessagesPage {
  messages: RoomMessage[];
  lastSeq: number;
  dropped: number;
}

/** enable 提交体（Host validation：teamId 与 roleIds 恰好其一，roleIds 非空有序） */
export type RoomEnableBody = { teamId: string } | { roleIds: string[] };

/** enable 成功响应（{room:{sessionId, teamName(=null 手选), memberCount}}） */
export interface EnableResult {
  room: { sessionId: string; teamName: string | null; memberCount: number };
}

// ———————— 防御解析（拿到契约体才采信；形状不对返回 null，由轮询按失败处理） ————————

const MESSAGE_KINDS: ReadonlySet<string> = new Set(['user', 'lead', 'member', 'system']);

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function parseRoomMessage(raw: unknown): RoomMessage | null {
  if (!isObject(raw)) return null;
  if (typeof raw.seq !== 'number' || !Number.isSafeInteger(raw.seq) || raw.seq < 0) return null;
  if (typeof raw.kind !== 'string' || !MESSAGE_KINDS.has(raw.kind)) return null;
  const authorName = readString(raw.authorName);
  if (authorName === null) return null;
  const content = readString(raw.content);
  if (content === null) return null;
  const ts = readString(raw.ts);
  if (ts === null) return null;
  const authorColor = typeof raw.authorColor === 'string' ? raw.authorColor : null;
  const meta = readMeta(raw.meta);
  if (meta === undefined) return null; // meta 出现但形状不对：整条消息按非契约拒绝
  return { seq: raw.seq, kind: raw.kind as RoomMessageKind, authorName, authorColor, content, ts, meta };
}

/**
 * meta 列的严格读取：undefined = 出现但形状不合法（mentions 非字符串数组 / to_role 非字符串，
 * 上层据此拒绝整条消息）；null = 没有 meta；对象 = 合法 meta。
 */
function readMeta(raw: unknown): RoomMessageMeta | null | undefined {
  if (raw === null || raw === undefined) return null;
  if (!isObject(raw)) return undefined;
  let mentions: string[] | undefined;
  if (raw.mentions !== undefined) {
    if (!Array.isArray(raw.mentions)) return undefined;
    const names: string[] = [];
    for (const item of raw.mentions) {
      if (typeof item !== 'string') return undefined;
      names.push(item);
    }
    mentions = names;
  }
  let toRole: string | undefined;
  if (raw.to_role !== undefined) {
    if (typeof raw.to_role !== 'string') return undefined;
    toRole = raw.to_role;
  }
  return mentions === undefined && toRole === undefined ? {} : { ...(mentions === undefined ? {} : { mentions }), ...(toRole === undefined ? {} : { to_role: toRole }) };
}

function parseRosterEntry(raw: unknown): MemberBarEntry | null {
  if (!isObject(raw)) return null;
  const roleId = readString(raw.roleId);
  if (roleId === null) return null;
  const name = readString(raw.name);
  if (name === null) return null;
  const description = readString(raw.description);
  if (description === null) return null;
  const color = readString(raw.color);
  if (color === null) return null;
  const memberStatus = readString(raw.memberStatus);
  // 五态白名单：越界（旧版/未来词表）按契约不符拒绝，视图层不需要 unknown 兜底态
  if (memberStatus === null || !MEMBER_STATUSES.has(memberStatus)) return null;
  const model = readString(raw.model);
  if (model === null) return null;
  return { roleId, name, description, color, memberStatus: memberStatus as MemberStatus, model };
}

/** GET /sessions/:id 响应体 → RoomState；非契约形状（含非对象/缺字段/类型不对）→ null */
export function parseRoomState(body: unknown): RoomState | null {
  if (!isObject(body)) return null;
  if (body.enabled === false) return { enabled: false };
  if (body.enabled !== true) return null;
  if (!Object.hasOwn(body, 'teamName')) return null; // 字段必须出现（null = 手选模式）
  if (body.teamName !== null && typeof body.teamName !== 'string') return null;
  const teamName = body.teamName as string | null;
  if (!Array.isArray(body.roster)) return null;
  const roster: MemberBarEntry[] = [];
  for (const entry of body.roster) {
    const parsed = parseRosterEntry(entry);
    if (parsed === null) return null;
    roster.push(parsed);
  }
  if (typeof body.locked !== 'boolean') return null;
  const counts = body.counts;
  if (!isObject(counts) || typeof counts.messages !== 'number') return null;
  return { enabled: true, teamName, roster, locked: body.locked, counts: { messages: counts.messages } };
}

/** GET /sessions/:id/messages 响应体 → MessagesPage（dropped `?? 0`）；非契约形状 → null */
export function parseMessagesPage(body: unknown): MessagesPage | null {
  if (!isObject(body)) return null;
  if (!Array.isArray(body.messages)) return null;
  const messages: RoomMessage[] = [];
  for (const raw of body.messages) {
    const parsed = parseRoomMessage(raw);
    if (parsed === null) return null;
    messages.push(parsed);
  }
  if (typeof body.lastSeq !== 'number' || !Number.isSafeInteger(body.lastSeq) || body.lastSeq < 0) return null;
  const dropped = body.dropped === undefined ? 0 : body.dropped;
  if (typeof dropped !== 'number' || !Number.isSafeInteger(dropped) || dropped < 0) return null;
  return { messages, lastSeq: body.lastSeq, dropped };
}

/** enable 成功响应 → EnableResult；非契约形状 → null */
export function parseEnableResult(body: unknown): EnableResult | null {
  if (!isObject(body) || !isObject(body.room)) return null;
  const sessionId = readString(body.room.sessionId);
  if (sessionId === null) return null;
  if (!Object.hasOwn(body.room, 'teamName')) return null; // 字段必须出现（null = 手选模式）
  if (body.room.teamName !== null && typeof body.room.teamName !== 'string') return null;
  const teamName = body.room.teamName as string | null;
  if (typeof body.room.memberCount !== 'number') return null;
  return { room: { sessionId, teamName, memberCount: body.room.memberCount } };
}

/** disable 成功响应（{ok:true}）→ true；非契约形状（含 200 + 垃圾体）→ false */
export function parseDisableResult(body: unknown): boolean {
  return isObject(body) && body.ok === true;
}

// ———————— 轮询节奏（§8.4 + aiworkflow store.ts 同款：打开 2s / 关闭 6s / 隐藏暂停） ————————

/** 页签打开且会话可见 */
export const POLL_OPEN_MS = 2000;
/** 页签未选（房间仍开启）或状态探测（房间未开启） */
export const POLL_CLOSED_MS = 6000;
/** 连续失败多少轮后向视图暴露 ErrorBanner（成功即复位） */
export const POLL_FAILURE_THRESHOLD = 3;

export type PollRhythm = 'open' | 'closed' | 'paused';

/**
 * 节奏决策：窗口隐藏或没有会话 → paused（不发请求）；房间未开启 → closed（6s 状态探测）；
 * 房间开启 + 页签打开 → open（2s 消息轮询）；房间开启 + 页签未选 → closed（6s 保持游标新鲜）。
 */
export function pollRhythm(inputs: { hasSession: boolean; enabled: boolean; viewOpen: boolean; hidden: boolean }): PollRhythm {
  if (inputs.hidden || !inputs.hasSession) return 'paused';
  if (!inputs.enabled) return 'closed';
  return inputs.viewOpen ? 'open' : 'closed';
}

/** 节奏 → 定时间长（paused 返回 null：清掉定时器，靠驱动事件唤醒） */
export function pollDelayOf(rhythm: PollRhythm): number | null {
  if (rhythm === 'open') return POLL_OPEN_MS;
  if (rhythm === 'closed') return POLL_CLOSED_MS;
  return null;
}

/** 连续失败是否已到展示阈值（失败计数 ≥ POLL_FAILURE_THRESHOLD） */
export function pollErrorVisible(failureCount: number): boolean {
  return failureCount >= POLL_FAILURE_THRESHOLD;
}

// ———————— 消息合并（游标推进 + 客户端缓冲上限） ————————

/** 客户端保留的最大消息条数（超出截最旧；轮询游标不受影响） */
export const MESSAGE_BUFFER_LIMIT = 500;

/**
 * 合并一轮增量：按 seq 去重（服务端重放/游标回退自愈路径下不重复渲染）、升序排序；
 * 超过 MESSAGE_BUFFER_LIMIT 丢最旧。返回新数组；没有新增时返回原引用（避免无谓重渲染）。
 */
export function mergeMessages(existing: readonly RoomMessage[], incoming: readonly RoomMessage[]): RoomMessage[] {
  if (incoming.length === 0) return existing as RoomMessage[];
  const bySeq = new Map<number, RoomMessage>();
  for (const message of existing) bySeq.set(message.seq, message);
  for (const message of incoming) bySeq.set(message.seq, message);
  const merged = [...bySeq.values()].sort((left, right) => left.seq - right.seq);
  const capped = merged.length > MESSAGE_BUFFER_LIMIT ? merged.slice(merged.length - MESSAGE_BUFFER_LIMIT) : merged;
  if (capped.length === existing.length && capped.every((message, index) => message === existing[index])) {
    return existing as RoomMessage[];
  }
  return capped;
}

// ———————— Lead 置顶行状态（M3-2 成员栏） ————————

/**
 * Lead 行降级方案的活跃窗口：最近一条 lead 消息 ts 距 now < 15s → 「执行任务中」。
 * 主方案（conversation.view standardProps 的 useSession 桥 → SessionSnapshot.running）
 * 源码核实结论见任务报告；本函数只在桥不可用（缺席 / 读不到布尔）时兜底。
 */
export const LEAD_ACTIVE_WINDOW_MS = 15000;

/**
 * Lead 行状态推导（降级方案）：倒序找最近一条 lead 消息——距今 < 15s → running；
 * 否则 idle。无 lead 消息、或 ts 不是可解析时间（畸形数据防御）→ idle。
 */
export function leadStatusFromMessages(messages: readonly RoomMessage[], nowMs: number): LeadRowStatus {
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]!;
    if (message.kind !== 'lead') continue;
    const ts = Date.parse(message.ts);
    if (Number.isNaN(ts)) return 'idle';
    return nowMs - ts < LEAD_ACTIVE_WINDOW_MS ? 'running' : 'idle';
  }
  return 'idle';
}
