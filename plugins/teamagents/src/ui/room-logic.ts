// Client 半房间契约与纯逻辑（M2-3 + M3-2）：REST 响应的防御解析（服务端返回什么都不崩，
// 形状不对按「拿不到契约体」处理）、轮询节奏决策（§8.4：页签打开 2s / 关闭 6s / 暂停）、
// 消息游标与合并规则、成员栏视图模型（M3-2：Lead 行状态推导）。不碰 DOM / fetch，测试直测。
//
// 类型形状对齐 Host 半 rooms.ts 的 REST 契约（§13.2）：
// - GET  /teamagents/sessions/:id              → {enabled:false} | {enabled:true, teamName(=null 手选), roster, locked, counts}
// - GET  /teamagents/sessions/:id/messages?after → {messages, lastSeq, dropped?}（dropped 条件字段 ?? 0）
// - POST /teamagents/sessions/:id/enable       → {room:{sessionId, teamName, memberCount}}
import type {
  FlowEndReason,
  NodeStatus,
  RoomFlowBranch,
  RoomFlowNode,
  RoomFlowOutput,
  RoomFlowRole,
  RoomFlowView,
} from '../flow.js';
import type { RoomMessageKind } from '../rooms.js';
import { classifyTaError, type ErrorView } from './logic.js';

/**
 * 成员状态六态（REST 契约 memberStatus 词表 = 设计 §4.3 状态机的五个落点 + v1.14 的 `reset`；
 * 名册行解析按此白名单收敛，越界值按「拿不到契约体」拒绝）。
 * `reset` = 团队重置后会话簿记已清、尚未重新拉起（Host `clearMemberSession` 写入）——
 * 它**不是可停态**（stoppableStatus 只认 running/error），成员栏不显示停止按钮。
 */
export type MemberStatus = 'not_started' | 'reset' | 'running' | 'idle' | 'ended' | 'error';

const MEMBER_STATUSES: ReadonlySet<string> = new Set(['not_started', 'reset', 'running', 'idle', 'ended', 'error']);

/**
 * 名册展示态（M23 / D79）：五态之外多一个 `reset`（reset_team 清理后尚未重新拉起）。
 * 只做徽标文案；停止等动作仍按底层 memberStatus 判定。
 */
export type MemberDisplayStatus = MemberStatus | 'reset';

const MEMBER_DISPLAY_STATUSES: ReadonlySet<string> = new Set(['not_started', 'reset', 'running', 'idle', 'ended', 'error']);

/**
 * 成员栏名册行（M3-2 消费的 roster 契约形状）：M2 五字段 + `model`（M3-1 起 REST 独有
 * 扩展——`provider/model` 合成行，空串=跟随 Lead）；memberStatus 收敛到五态联合。
 * v1.14：会话策略（lifecycle）已移除——旧服务端多给的字段不再读取。
 */
export interface MemberBarEntry {
  roleId: string;
  name: string;
  description: string;
  color: string;
  /**
   * 内置卡通头像 id（M11 / D41，enable 时固化进快照）：空串/缺省 = 自动——客户端按角色名稳定
   * 散列取头像；旧快照（无该字段）同样按自动展示。只做展示增强，非法值也不丢整行。
   */
  avatar?: string;
  memberStatus: MemberStatus;
  /**
   * 展示态（M23 / D79）：Host 在 not_started 上按 joined_at 区分「未激活」与「已重置」；
   * 旧 Host 缺该字段时由 memberStatus 兜底（不丢行、不误显示 reset）。
   */
  statusKind?: MemberDisplayStatus;
  /** `provider/model` 合成显示行；空串 = 跟随 Lead（显示文案在客户端） */
  model: string;
  /**
   * 角色绑定的 Agent preset id 快照（M9 / D36，房间内稳定）；undefined / 空串 = 继承 Lead 组合
   * （客户端只在非空时展示「Agent 组合」一行）。
   */
  agentPreset?: string;
}

/** Lead 置顶行的两态（会话运行态：执行任务中 / 空闲） */
export type LeadRowStatus = 'running' | 'idle';

/** 群消息（轮询响应条目；meta 形状 {mentions?, to_role?, artifacts?}） */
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
  /**
   * M8（设计 §19.3 / D34）：消息里识别到的产物路径（本会话临时目录下的文件，绝对路径形态）。
   * Host 只在非空时下发；客户端按数组顺序展示为气泡下方的产物 chip。
   */
  artifacts?: string[];
}

/** 房间状态两态（hero chip 与页签条件注册的数据源） */
export type RoomState = { enabled: false } | RoomStateEnabled;

export interface RoomStateEnabled {
  enabled: true;
  teamName: string | null;
  roster: MemberBarEntry[];
  locked: boolean;
  counts: { messages: number };
  /**
   * 房间流程视图（M28-6 / §6.4，顶部状态条唯一数据源）：普通任务组恒 `{kind:'plain'}`。
   * 形状容错见 parseRoomFlowView——坏字段按 plain 降级（房间照常可用，只是不显示状态条），
   * 绝不因为状态条数据畸形让整个 state 解析失败（那会让群聊页签永不注册）。
   */
  flow: RoomFlowView;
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
 * meta 列的严格读取：undefined = 出现但形状不合法（mentions / artifacts 非字符串数组、
 * to_role 非字符串，上层据此拒绝整条消息）；null = 没有 meta；对象 = 合法 meta。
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
  // M8：artifacts 与 mentions 同口径——必须是字符串数组，任一元素非字符串即视为契约不符。
  let artifacts: string[] | undefined;
  if (raw.artifacts !== undefined) {
    if (!Array.isArray(raw.artifacts)) return undefined;
    const paths: string[] = [];
    for (const item of raw.artifacts) {
      if (typeof item !== 'string') return undefined;
      paths.push(item);
    }
    artifacts = paths;
  }
  const meta: RoomMessageMeta = {};
  if (mentions !== undefined) meta.mentions = mentions;
  if (toRole !== undefined) meta.to_role = toRole;
  if (artifacts !== undefined) meta.artifacts = artifacts;
  return meta;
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
  // M5-2 #25：memberStatus 未知（旧版/未来词表/缺失）不再丢整行——映射为 error 如实展示
  // 「出错」，用户至少能看到这一行并知道它没在正常工作。
  const rawStatus = readString(raw.memberStatus);
  const memberStatus: MemberStatus = rawStatus !== null && MEMBER_STATUSES.has(rawStatus) ? (rawStatus as MemberStatus) : 'error';
  // M23：statusKind 只做展示增强；未知/缺失（旧 Host）→ 用 memberStatus 兜底。
  const rawStatusKind = readString(raw.statusKind);
  const statusKind: MemberDisplayStatus = rawStatusKind !== null && MEMBER_DISPLAY_STATUSES.has(rawStatusKind)
    ? (rawStatusKind as MemberDisplayStatus)
    : memberStatus;
  const model = readString(raw.model);
  // 行数据契约不符（缺 model / 类型不对）：这一行没法如实渲染（不能假装「跟随 Lead」），跳过。
  if (model === null) return null;
  // M9：agentPreset 同口径只做展示增强——旧房间/旧服务端缺字段或空串 = 继承 Lead（不展示），
  // 形状不对也不丢整行。
  const rawAgentPreset = readString(raw.agentPreset);
  const agentPreset = rawAgentPreset === null || rawAgentPreset === '' ? undefined : rawAgentPreset;
  // M11：avatar 同样只做展示增强——缺字段/空串 = 自动头像（客户端按角色名散列），不丢整行；
  // 非字符串/未知 id 也交给 resolveAvatar 退回自动，这里只保形状（字符串）不做 allowlist 判定。
  const rawAvatar = readString(raw.avatar);
  const avatar = rawAvatar === null || rawAvatar === '' ? undefined : rawAvatar;
  const entry: MemberBarEntry = { roleId, name, description, color, memberStatus, statusKind, model };
  if (avatar !== undefined) entry.avatar = avatar;
  if (agentPreset !== undefined) entry.agentPreset = agentPreset;
  return entry;
}

/** 八态词表（§6.4 `nodeStatus`；越界/缺失按契约不符拒绝——状态条没有「未知态」可画） */
const NODE_STATUSES: ReadonlySet<string> = new Set([
  'idle',
  'waiting_dispatch',
  'running',
  'waiting_branch',
  'done',
  'retrying',
  'paused',
  'ended',
]);

/** 结束原因词表（§6.4 `endReason`；越界值按 null——只影响折叠文案，不值得整包降级） */
const END_REASONS: ReadonlySet<string> = new Set(['end-node', 'stopped', 'broken-graph']);

/** 非负安全整数（nodeIndex / nodeCount / loopCount 用；坏值 → null 由调用方拒绝整包） */
function readCount(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

/**
 * 房间 `flow` 视图的防御解析（M28-6 / §6.4，**新增替代 M26 的 parseRoomFlow**）：
 * - `kind !== 'flow'`（普通任务组 / 旧房间 / 字段缺失）→ `{kind:'plain'}`；
 * - **核心字段**缺失或类型不对（groupName/graphOk/nodeId/nodeIndex/nodeCount/nodeStatus/
 *   nodeOrder/visitCounts/roles/branches/pending/loopCount）→ `{kind:'plain'}`：状态条宁可
 *   整块不渲染，也不拿半截数据画轨道（节点推进会错位、进度会撒谎）；
 * - **展示型字段**（nodeTitle/graphError/三个时间戳/endReason/nodePrompt/task/outputs/
 *   startNodeId）缺失或
 *   类型不对按空值归一——它们不影响推进的正确性；
 * - M28-7 新增的 `pauseReason` / `failedNodes` 同样按展示型容错：缺失 → `null` / `[]`，
 *   **不**整包降级（v1.13 快照 / 旧 Host 仍能画状态条，只是暂停 tooltip 与 `!` 退化）；
 * - 行数组（nodeOrder/roles/branches/outputs）与 visitCounts **按行容错**：坏行/坏计数跳过，
 *   与 roster 同口径（一行畸形不该让状态条整块消失）。
 */
export function parseRoomFlowView(raw: unknown): RoomFlowView {
  const plain: RoomFlowView = { kind: 'plain' };
  if (!isObject(raw) || raw.kind !== 'flow') return plain;
  const groupName = readString(raw.groupName);
  if (groupName === null) return plain;
  if (typeof raw.graphOk !== 'boolean') return plain;
  if (!Object.hasOwn(raw, 'nodeId')) return plain; // 字段必须出现（null = 还没进入节点）
  if (raw.nodeId !== null && typeof raw.nodeId !== 'string') return plain;
  const nodeId = raw.nodeId as string | null;
  const nodeIndex = readCount(raw.nodeIndex);
  if (nodeIndex === null) return plain;
  const nodeCount = readCount(raw.nodeCount);
  if (nodeCount === null) return plain;
  const nodeStatus = readString(raw.nodeStatus);
  if (nodeStatus === null || !NODE_STATUSES.has(nodeStatus)) return plain;
  if (!Array.isArray(raw.nodeOrder)) return plain;
  if (!isObject(raw.visitCounts) || Array.isArray(raw.visitCounts)) return plain;
  if (!Array.isArray(raw.roles)) return plain;
  if (!Array.isArray(raw.branches)) return plain;
  if (typeof raw.pending !== 'boolean') return plain;
  const loopCount = readCount(raw.loopCount);
  if (loopCount === null) return plain;

  // —— 行数组（坏行跳过） ——
  const nodeOrder: RoomFlowNode[] = [];
  for (const row of raw.nodeOrder) {
    if (!isObject(row)) continue;
    const id = readString(row.id);
    const title = readString(row.title);
    if (id === null || title === null) continue;
    nodeOrder.push({ id, title });
  }
  const visitCounts: Record<string, number> = {};
  for (const [id, value] of Object.entries(raw.visitCounts)) {
    const count = readCount(value);
    if (count === null) continue;
    visitCounts[id] = count;
  }
  const roles: RoomFlowRole[] = [];
  for (const row of raw.roles) {
    if (!isObject(row)) continue;
    const roleId = readString(row.roleId);
    const name = readString(row.name);
    if (roleId === null || name === null) continue;
    // 成员状态只做展示（chips 点色）；未知/缺失归一成 not_started，不丢整行
    const memberStatus = readString(row.memberStatus) ?? 'not_started';
    roles.push({ roleId, name, keepSession: row.keepSession === true, memberStatus });
  }
  const branches: RoomFlowBranch[] = [];
  for (const row of raw.branches) {
    if (!isObject(row)) continue;
    const key = readString(row.key);
    if (key === null || key === '') continue;
    branches.push({
      key,
      label: readString(row.label),
      description: readString(row.description),
      isDefault: row.isDefault === true,
    });
  }
  const outputs: RoomFlowOutput[] = [];
  if (Array.isArray(raw.outputs)) {
    for (const row of raw.outputs) {
      if (!isObject(row)) continue;
      const roleName = readString(row.roleName);
      const content = readString(row.content);
      const ts = readString(row.ts);
      if (roleName === null || content === null || ts === null) continue;
      outputs.push({ roleName, content, ts });
    }
  }

  const endReason = readString(raw.endReason);
  // M28-7：暂停原因摘要 + 历史失败节点（缺失/非字符串 → null / []，不整包降级）
  const failedNodes: string[] = [];
  if (Array.isArray(raw.failedNodes)) {
    for (const item of raw.failedNodes) {
      if (typeof item === 'string' && item !== '') failedNodes.push(item);
    }
  }
  return {
    kind: 'flow',
    groupName,
    graphOk: raw.graphOk,
    graphError: readString(raw.graphError),
    nodeId,
    nodeTitle: readString(raw.nodeTitle),
    nodeIndex,
    nodeCount,
    nodeStatus: nodeStatus as NodeStatus,
    nodeStartedAt: readString(raw.nodeStartedAt),
    startedAt: readString(raw.startedAt),
    endedAt: readString(raw.endedAt),
    endReason: endReason !== null && END_REASONS.has(endReason) ? (endReason as FlowEndReason) : null,
    nodePrompt: readString(raw.nodePrompt) ?? '',
    roles,
    branches,
    outputs,
    nodeOrder,
    // v1.15.4 / §41：开始节点 id 是轨道展示字段；这里必须透传，否则 Host 已下发也会被
    // 客户端解析器丢掉，导致流程启动后开始节点仍画 ○（v1.15.5 修正）。旧 Host 缺字段 → null。
    startNodeId: readString(raw.startNodeId),
    visitCounts,
    loopCount,
    pending: raw.pending,
    task: readString(raw.task) ?? '',
    pauseReason: readString(raw.pauseReason),
    failedNodes,
  };
}

/**
 * GET /sessions/:id 响应体 → RoomState；非契约形状（含非对象/缺字段/类型不对）→ null。
 * M5-2 #25：**roster 按单条容错**——坏行（缺身份字段 / 缺 model）跳过，不再让整个 state 解析
 * 失败。否则一行畸形会让 enabled 永远读不到 → 群聊页签/@按钮永不注册（整房间不可用）。
 * 一条都解析不出来时 roster 为空数组，enabled/locked/counts/消息流照常工作。
 * M28-6：`flow` 同口径——解析不出来按 `{kind:'plain'}` 降级（状态条整块不渲染），
 * 不让它拖垮房间面。
 */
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
    if (parsed === null) continue; // 坏条目跳过（不整包失败）
    roster.push(parsed);
  }
  if (typeof body.locked !== 'boolean') return null;
  const counts = body.counts;
  if (!isObject(counts) || typeof counts.messages !== 'number') return null;
  return {
    enabled: true,
    teamName,
    roster,
    locked: body.locked,
    counts: { messages: counts.messages },
    // 状态条数据源：解析不出来 = 普通任务组（整块不渲染），不影响房间其余能力
    flow: parseRoomFlowView(body.flow),
  };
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

// ———————— M4-2 成员中断（POST /sessions/:id/interrupt） ————————

/** 中断 IO 面（默认实现 room-api.createTaMemberApi；组件测试注入假件） */
export interface MemberInterruptApi {
  interrupt(sessionId: string, roleId: string): Promise<unknown>;
}

/** 中断回执（Host interrupt.ts:122 → {ok:true, member:{name, status:'ended'}}） */
export interface InterruptReceipt {
  name: string;
  status: string;
}

// ———————— M28-6 团队重置（POST /sessions/:id/reset-team，成员栏头部按钮） ————————

/**
 * 团队重置 IO 面（默认实现 room-api.createTaResetTeamApi；组件测试注入假件）。
 * v1.14 语义 = **成员全量重置**（与前 pipeline 无关）：清 child 会话 + 成员状态回落「已重置」。
 */
export interface ResetTeamApi {
  resetTeam(sessionId: string): Promise<unknown>;
}

/** 重置回执（Host rooms.ts resetTeam → {ok:true, cleared, interrupted, systemSeq}） */
export interface ResetTeamReceipt {
  cleared: number;
  interrupted: number;
}

/**
 * reset-team 响应 → 回执；非契约形状（ok 非 true / 计数缺失或为负 / 非整数）→ null
 * （调用方按「拿不到契约体」当失败提示，与 parseInterruptResult 同口径）。
 * `systemSeq` 不消费：群内播报随下一拍消息轮询落地。
 */
export function parseResetTeamReceipt(body: unknown): ResetTeamReceipt | null {
  if (!isObject(body) || body.ok !== true) return null;
  const cleared = readNonNegativeInt(body.cleared);
  const interrupted = readNonNegativeInt(body.interrupted);
  if (cleared === null || interrupted === null) return null;
  return { cleared, interrupted };
}

/** 非负安全整数读取（回执计数用；坏值 → null） */
function readNonNegativeInt(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

/** 重置团队结果（ok 带计数；failed 带行内一句话） */
export type ResetTeamOutcome = { kind: 'ok'; receipt: ResetTeamReceipt } | { kind: 'failed'; message: string };

/**
 * 调 reset-team REST 并把结果折叠成 outcome——**绝不抛错**（行内三段式提示，不弹窗）。
 * 失败文案复用与成员停止按钮同一套 `interruptFailureText`（summary + hint 两行）。
 */
export async function requestResetTeam(
  api: ResetTeamApi,
  sessionId: string,
  t: (key: string, params?: Record<string, string | number>) => string,
): Promise<ResetTeamOutcome> {
  try {
    const receipt = parseResetTeamReceipt(await api.resetTeam(sessionId));
    if (receipt === null) return { kind: 'failed', message: t('members.resetTeam.failed') };
    return { kind: 'ok', receipt };
  } catch (error) {
    return { kind: 'failed', message: interruptFailureText(classifyTaError(error), t) };
  }
}

/** 重置成功提示（带服务端计数） */
export function resetTeamNoticeText(receipt: ResetTeamReceipt, t: (key: string, params?: Record<string, string | number>) => string): string {
  return t('members.resetTeam.done', { cleared: receipt.cleared, interrupted: receipt.interrupted });
}

/**
 * 中断响应 → 回执；非契约形状（ok 非 true / member 缺失 / name 非字符串）→ null
 * （调用方按「拿不到契约体」当失败提示，与 M2-3/M3-2 的防御口径一致）。
 * status 只做字符串校验不锁值：契约当前恒为 'ended'，但客户端不需要用它（乐观显示自己置 ended）。
 */
export function parseInterruptResult(body: unknown): InterruptReceipt | null {
  if (!isObject(body) || body.ok !== true) return null;
  if (!isObject(body.member)) return null;
  const name = readString(body.member.name);
  if (name === null || name === '') return null;
  const status = readString(body.member.status);
  if (status === null) return null;
  return { name, status };
}

/** 可停状态（Host interrupt.ts:36 同口径）：running=有执行可中断；error=回收出错实例 */
export function stoppableStatus(status: MemberStatus): boolean {
  return status === 'running' || status === 'error';
}

/**
 * 成员行的展示状态：停止请求成功后的乐观 ended 只在成员实际状态仍是 running/error
 * （轮询尚未对齐）时生效；实际状态离开这两态就用实际值。
 * **注意**：本函数只做「乐观窗口内」的显示投影；窗口何时结束由 pruneSettledEnded 决定
 * （对齐轮观察到实际离开可停态时把 flag 剪掉），否则成员被重新 @ 拉起后 flag 残留会把
 * running 误显示成 ended、并让停止按钮永久消失（M4-2 审查 I1）。
 */
export function optimisticMemberStatus(actual: MemberStatus, optimisticEnded: boolean): MemberStatus {
  if (!optimisticEnded) return actual;
  return stoppableStatus(actual) ? 'ended' : actual;
}

/**
 * 修剪乐观 ended 集合（M4-2 审查 I1）：名册里该 roleId 的实际状态已离开可停态
 * （ended/idle/not_started）→ 删掉乐观标记。既保留「停止成功 → 轮询对齐」窗口内的乐观显示，
 * 又保证之后重新 @ 拉起（实际 running）如实显示、停止按钮重新出现。
 * 名册里暂时没有该 roleId（成员被移出名册/房间复位）同样删掉——行都不在了，标记没有意义。
 * 无变化返回原引用（避免 effect 里无谓重渲染）。
 */
export function pruneSettledEnded(
  state: MemberInteractions,
  roster: readonly { roleId: string; memberStatus: MemberStatus }[],
): MemberInteractions {
  if (state.ended.size === 0) return state;
  const statusById = new Map<string, MemberStatus>();
  for (const entry of roster) statusById.set(entry.roleId, entry.memberStatus);
  const ended = new Set(state.ended);
  for (const roleId of state.ended) {
    const status = statusById.get(roleId);
    if (status === undefined || !stoppableStatus(status)) ended.delete(roleId);
  }
  if (ended.size === state.ended.size) return state;
  return { busy: state.busy, ended, errors: state.errors };
}

/**
 * 成员栏交互态（M4-2）：停止请求在飞 / 乐观已停止 / 行内错误。三张表不可变更新，
 * 供 TeamMemberBar 用 useState 持有；纯函数便于直测状态机。
 */
export interface MemberInteractions {
  /** 停止请求在飞的 roleId（busy 防双击） */
  busy: ReadonlySet<string>;
  /** 乐观已停止的 roleId（对齐轮由 pruneSettledEnded 剪掉；见该函数） */
  ended: ReadonlySet<string>;
  /** 行内错误文案（roleId → 一句话；成功后清除） */
  errors: ReadonlyMap<string, string>;
}

export const EMPTY_MEMBER_INTERACTIONS: MemberInteractions = { busy: new Set(), ended: new Set(), errors: new Map() };

/** busy 判定（容器防双击；与同步 inFlight ref 双保险） */
export function interruptBlocked(state: MemberInteractions, roleId: string): boolean {
  return state.busy.has(roleId);
}

/**
 * 停止请求的异步续体是否还该落地（M4-2 审查 M2）：切会话后迟到的 resolve 必须丢弃——
 * roleId 是全局 id，把旧房间的 ended 写进新房间会让新会话的成员徽标撒谎。
 * 容器在 await 之后用它对比「发起时的 sessionId」与「当前 sessionId」。
 */
export function interruptOutcomeApplies(currentSessionId: string | undefined, interruptedSessionId: string): boolean {
  return currentSessionId === interruptedSessionId;
}

/**
 * 清掉某行的行内错误（M5-2 P2「停止失败…永不清除」）：对该行的下一次操作（再点停止 / 点行
 * 插入 @）都调用本函数——旧错误不长期占位。无该行错误时返回原引用（避免无谓重渲染）。
 */
export function clearMemberError(state: MemberInteractions, roleId: string): MemberInteractions {
  if (!state.errors.has(roleId)) return state;
  const errors = new Map(state.errors);
  errors.delete(roleId);
  return { busy: state.busy, ended: state.ended, errors };
}

/**
 * 发起停止请求的占位：busy 置位、清掉该行旧错误。重复调用返回同一引用
 * （幂等；容器另外用 interruptBlocked 挡住双击）。
 */
export function beginInterrupt(state: MemberInteractions, roleId: string): MemberInteractions {
  if (state.busy.has(roleId)) return state;
  const busy = new Set(state.busy);
  busy.add(roleId);
  const errors = new Map(state.errors);
  errors.delete(roleId);
  return { busy, ended: state.ended, errors };
}

/** 停止请求结果（stopped=服务端已收口到 ended；failed 带行内一句话） */
export type InterruptOutcome = { kind: 'stopped'; name: string } | { kind: 'failed'; message: string };

/**
 * 停止失败的行内文案（M5-2 P2「停止失败只显示 summary 且永不清除」）：
 * - triple：summary + hint 两行（行内样式 `.ta-memberbar-row-error{white-space:pre-wrap}`）——
 *   只说「成员 Dev 当前状态是「空闲」，不可停止」是残缺的，用户不知道下一步该做什么；
 * - network / unrecognized / unknown：locale 兜底一句话（无服务端 hint 可给）。
 * hint 为空串时只给 summary（不产生尾随空行）。
 */
export function interruptFailureText(view: ErrorView, t: (key: string, params?: Record<string, string | number>) => string): string {
  if (view.kind === 'triple') return view.hint === '' ? view.summary : `${view.summary}\n${view.hint}`;
  if (view.kind === 'network') return t('error.network');
  if (view.kind === 'unrecognized') return t('error.unrecognized', { status: view.status });
  return t('error.unknown');
}

/**
 * 调中断 REST 并把结果折叠成 InterruptOutcome——**绝不抛错**（行内错误提示，不阻塞其余行）。
 * 失败文案优先服务端三段式（summary + hint 两行）；网络/非契约体走 locale 兜底。
 */
export async function requestMemberInterrupt(
  api: MemberInterruptApi,
  sessionId: string,
  roleId: string,
  t: (key: string, params?: Record<string, string | number>) => string,
): Promise<InterruptOutcome> {
  try {
    const receipt = parseInterruptResult(await api.interrupt(sessionId, roleId));
    if (receipt === null) return { kind: 'failed', message: t('members.stopFailed') };
    return { kind: 'stopped', name: receipt.name };
  } catch (error) {
    return { kind: 'failed', message: interruptFailureText(classifyTaError(error), t) };
  }
}

/** 结果落进交互态：stopped → 乐观 ended + 清 busy；failed → 行内错误 + 清 busy */
export function applyInterruptOutcome(state: MemberInteractions, roleId: string, outcome: InterruptOutcome): MemberInteractions {
  const busy = new Set(state.busy);
  busy.delete(roleId);
  const ended = new Set(state.ended);
  const errors = new Map(state.errors);
  if (outcome.kind === 'stopped') ended.add(roleId);
  else errors.set(roleId, outcome.message);
  return { busy, ended, errors };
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
