// pre-step @ 路由（M4-1，设计 §5.2 四步 + §9.2 路由语义 + §6.1 注册姿势）：
// 注册在 Lead 的 agent 作用域（lead-scope.ts 与章程段同一 disposer 生命周期）——
// 宿主 `agent/pre-step` 是 agent-scope 过滤的 waterfall（runtime-types.ts:339-351，
// dispatch.ts:94-96/107-118），scope 过滤保证 listener 只收到自己 agent 的 step
// （dsh-scope/src/index.ts:32-38：admission extends UP，agent-scoped 只听自己）。
//
// 四步（§5.2）：
// 1. 解析：对进入 step 的 **真实用户消息**（source.kind ∈ USER_MESSAGE_SOURCE_KINDS）
//    先剥围栏/行内代码 span（message-text.stripCodeSpans，A2）再跑 parseMentions(text, 名册名)；
//    settlement/agent-message/注入等一律放行不解析。
// 2. 投递：每个被 @ 成员走 dispatch.ts 的 deliverToMember（未入群拉起 / idle·error
//    prompt / running 排队——宿主 prompt queue 天然排队下一回合）。@所有人→全体成员（不含 Lead）。
// 3. 过滤：消息含成员 @ 且不含 @Lead → 从 decision.messages 剔除（保留列表为空 → 第 4 步）；
//    @Lead 或无 @ → 保留给 Lead；两者可并存（@Lead @Dev → 双投）。只改 messages，其它字段
//    spread 保留（startsRequestSeries；model-selection.ts:157-173 是官方同款改写姿势）。
// 4. reject：保留列表里只剩 fallback 的运行时上下文段 → `{kind:'reject'}`（宿主语义见下）。
//    **同批 claim 的非用户消息（成员 settlement / agent-message / 注入）必须保留**——一批 claim
//    可同时含 next-step steer 与 next-turn followup（inbox.ts:108-113、agent.ts:184-189），
//    reject 会让整批「ends here」，把成员完成通知一起丢掉。
//
// 宿主语义核实（详见任务报告）：
// - PreStepDecision = `{kind:'reject'}` | `{kind:'enter', messages, startsRequestSeries?}`
//   （dsh-agent/src/runtime-types.ts:138-146）。
// - 被剔除/拒绝消息的 inbox 消费：pre-step 前已 claim（agent-loop/src/agent.ts:293，
//   落库 outcome 非 canceled 的 splice），reject 后「既不 discarded 也不重新进 user/message，
//   turn 结束」（runtime-types.ts:319-322 agent/inbox/claimed 文档 + consumed-work.ts:36-38）；
//   不会重投，本模块的 messageId 记忆只是防御性幂等（pre-step 重入/旧消息防御）。
// - **推论（审查 C1）**：user/message 会话事件只在 step 准入时按 decision.messages 追加
//   （agent-loop/src/agent.ts:469-480），reject 不开 step → 被剔除的用户消息**永远不会成为
//   user/message**，M2-2 投影看不到它。所以本模块必须在剔除时**自己落一条 kind=user 的群聊
//   投影行**（meta.mentions；source 空、不进 (source_session,source_seq) 去重键），否则群聊里
//   看不到该消息、且 isRoomLocked（rooms.ts:339-342 按 kind='user' 判断）永不置真，disable
//   锁定保护与 state.locked 一起失效。
// - 已取消的 turn：`payload.signal.aborted` 时不做任何拉起/落库副作用（官方先例
//   model-selection.ts:162 在 next() 后立即检查 signal）。
// - handler 绝不抛错：宿主 waterfall 里 listener 抛错会 reject 整条 pre-step 链
//   （cordis/src/events.ts:246-261 → agent-loop/src/agent.ts:302-322/408-424 记 agent/error）。
//   本模块所有自身失败都降级放行（消息给 Lead，宁可多看一条也不吞消息）。
import { renderChatHead } from './charter.js';
import { extractArtifacts } from './artifacts.js';
import { USER_MESSAGE_SOURCE_KINDS } from './constants.js';
import type { IdGen, SqlWriter } from './db.js';
import {
  deliverToMember,
  DispatchError,
  type MemberDeliveryDeps,
} from './dispatch.js';
import { parseMentions, type Mention } from './mentions.js';
import { stripCodeSpans, textOfMessageContent } from './message-text.js';
import { insertRoomMessage, loadDispatchRoom, postSystemMessage, type DispatchMember, type DispatchRoom } from './rooms.js';

/** 宿主 UserMessage 的插件侧读取面（id/role/content/source；只用不造） */
export interface PreStepMessage {
  readonly id?: unknown;
  readonly role?: unknown;
  readonly content?: unknown;
  readonly source?: { readonly kind?: unknown };
}

/** 宿主 PreStepDecision 的插件侧形状（dsh-agent/src/runtime-types.ts:138-146） */
export type PreStepDecision =
  | { kind: 'reject' }
  | {
    kind: 'enter';
    messages: readonly PreStepMessage[];
    /** 声明新模型消息序列；改写时必须原样保留（spread） */
    startsRequestSeries?: true;
  };

/** 宿主 agent/pre-step payload 的插件侧形状（runtime-types.ts:339-351；agent 由宿主注入） */
export interface PreStepPayload {
  readonly agent?: { readonly id?: unknown } & Record<string, unknown>;
  readonly messages?: readonly PreStepMessage[];
  readonly signal?: AbortSignal;
}

/** pre-step 路由依赖（Host 装配；纯逻辑，测试给假件——设计 §14「不真拉 Agent」） */
export interface PreStepRouteDeps {
  readonly openDb: () => SqlWriter;
  /** 成员投递矩阵能力（与 dispatch 工具同一组：subagents/gen/requestId/llm/parentRoute） */
  readonly delivery: MemberDeliveryDeps;
  /** 诊断（host.ts 传 ctx.logger；失败降级放行时记一条） */
  readonly logger?: { warn?: (message: string) => void };
}

/** pre-step 监听器签名（lead-scope 注册用） */
export type PreStepHandler = (payload: PreStepPayload, next: () => Promise<PreStepDecision>) => Promise<PreStepDecision>;

/** messageId 幂等记忆上限（正常路径由宿主 claim 保证只进一次；这里只做防御性去重，防无限增长） */
const ROUTED_MEMORY_LIMIT = 512;

/** 宿主运行时上下文消息的 source.kind（terminal fallback 追加的 user 消息；dsh-agent-loop/src/runtime-context.ts:14-20/176-179） */
const RUNTIME_CONTEXT_SOURCE_KIND = 'runtime-context';

/** 安全取消息 id（宿主 MessageId 是 branded string；形态异常当无 id 处理） */
function messageIdOf(message: PreStepMessage | null | undefined): string | undefined {
  const id = message?.id;
  return typeof id === 'string' && id !== '' ? id : undefined;
}

/** 消息 source.kind（形态异常按空串） */
function sourceKindOf(message: PreStepMessage | null | undefined): string {
  const kind = message?.source?.kind;
  return typeof kind === 'string' ? kind : '';
}

/** 是否真实用户发言（settlement/agent-message/注入/工具结果一律不解析——关键） */
function isUserSourceMessage(message: PreStepMessage): boolean {
  return (USER_MESSAGE_SOURCE_KINDS as readonly string[]).includes(sourceKindOf(message));
}

/**
 * 有界幂等记忆（插入序淘汰最旧；messageId 只在同一 Lead attach 生命周期内有效——报告口径）。
 * **超过 {@link ROUTED_MEMORY_LIMIT} 后最早记录被淘汰，不保证跨上限的幂等**（正常路径由宿主
 * claim 保证同一消息只进一次 pre-step，本记忆只做防御；淘汰窗口外重入最多导致一次重复投递）。
 */
class RoutedMessages {
  private readonly seen = new Set<string>();

  has(id: string): boolean {
    return this.seen.has(id);
  }

  add(id: string): void {
    if (this.seen.has(id)) return;
    this.seen.add(id);
    if (this.seen.size > ROUTED_MEMORY_LIMIT) {
      const oldest = this.seen.values().next();
      if (oldest.done !== true) this.seen.delete(oldest.value);
    }
  }
}

/**
 * 建一个 pre-step 路由器（每次 attachLeadScope 一个实例：幂等记忆按 Lead agent 生命周期，
 * agent 重建/compact 重挂后从空集合开始——宿主 claim 语义已保证旧消息不会重进 pre-step）。
 * @returns 宿主 `agent/pre-step` waterfall 监听器；自身绝不抛错（所有失败降级放行）
 */
export function createPreStepRouter(deps: PreStepRouteDeps): PreStepHandler {
  const routed = new RoutedMessages();
  return async (payload, next) => {
    // next() 的失败来自其它 listener 或宿主装配：不属于本模块，原样传播。
    const decision = await next();
    try {
      return await routeDecision(deps, routed, payload, decision);
    } catch (error) {
      // 绝不抛错：路由失败时把决策原样放行（Lead 多看一条，也不得吞掉用户消息）。
      warn(deps, 'pre-step @ 路由失败，降级放行', error);
      return decision;
    }
  };
}

/**
 * 路由 + 过滤 + reject 决策（设计 §5.2 第 1–4 步）。
 * @returns 改写后的决策（无改动时原引用返回）
 */
async function routeDecision(
  deps: PreStepRouteDeps,
  routed: RoutedMessages,
  payload: PreStepPayload,
  decision: PreStepDecision,
): Promise<PreStepDecision> {
  if (decision.kind === 'reject') return decision; // 上游已拒绝：不投递、不改写
  // 已取消的 turn：不做任何拉起/落库副作用（官方先例 model-selection.ts:162 在 next() 后立即检查）。
  if (payload.signal?.aborted === true) return decision;
  const sessionId = typeof payload.agent?.id === 'string' && payload.agent.id !== '' ? payload.agent.id : undefined;
  if (sessionId === undefined) return decision;
  const offered = Array.isArray(payload.messages) ? payload.messages : [];
  if (offered.length === 0) return decision; // 续轮/无新用户输入：没有可路由的消息
  const userMessages = offered.filter((message) => isUserSourceMessage(message));
  if (userMessages.length === 0) return decision; // settlement/注入/工具结果：一律放行

  const db = deps.openDb();
  const room = loadDispatchRoom(db, sessionId);
  if (room === undefined) return decision; // 非房间（理论上只挂在房间 Lead）：不干预
  const rosterNames = room.members.map((member) => member.name);

  const dropIds = new Set<string>();
  for (const message of userMessages) {
    const messageId = messageIdOf(message);
    // 无 id 的畸形消息：无法安全剔除（剔除会连带 Lead 的合法消息），放行不路由。
    if (messageId === undefined) continue;
    const text = textOfMessageContent(message.content);
    if (text === '') continue;
    // A2：先剥围栏/行内代码再解析——展示层不扫描代码段，路由也必须不认（否则代码里的
    // `@Dev` 会被投递却无 chip）。投递正文仍用原文 text（成员应看到完整消息含代码）。
    const mentions = parseMentions(stripCodeSpans(text), rosterNames);
    if (mentions.length === 0) continue;
    // @Lead 优先保留；@所有人 → 全体成员（不含 Lead）；其余按名册名解析（parseMentions 已归一）。
    const keepForLead = mentions.includes('lead');
    const deliverAll = mentions.includes('all');
    const targets: DispatchMember[] = [];
    for (const mention of mentions) {
      if (mention === 'lead' || mention === 'all') continue;
      const member = room.members.find((entry) => entry.name === mention);
      if (member !== undefined && !targets.includes(member)) targets.push(member);
    }
    if (deliverAll) {
      for (const member of room.members) if (!targets.includes(member)) targets.push(member);
    }
    if (targets.length === 0) continue; // 只有 @Lead 或 @ 不存在名：不投递、不剔除

    // 幂等：同一 messageId 只投递/只落投影一次（pre-step 重入的防御；正常路径由宿主 claim 保证）。
    if (!routed.has(messageId)) {
      // C1：被剔除的消息永远不会有 user/message 会话事件（宿主只按 decision.messages 在 step
      // 准入时追加），群聊投影与 locked 只能由这里自己落——先落 user 行（保持气泡先于「已入群」）。
      if (!keepForLead) insertDroppedUserProjection(db, room, text, mentions, deps.delivery.gen);
      for (const target of targets) {
        // payload.agent 即提出 step 的 live Lead Agent——startActivation 的精确 parent。
        await deliverToTarget(deps, db, room, target, text, payload.agent, payload.signal);
      }
      routed.add(messageId);
    }
    if (!keepForLead) dropIds.add(messageId);
  }

  if (dropIds.size === 0) return decision;
  const kept = decision.messages.filter((message) => {
    const id = messageIdOf(message);
    return id === undefined || !dropIds.has(id);
  });
  // §5.2 第 4 步：剔除后只剩 fallback 的运行时上下文段 → reject 该 step（Lead 不跑模型）。
  // I1：同批 claim 里的非用户消息（成员 settlement / agent-message steer / 注入）必须保留——
  // 它们的 source.kind 不是 runtime-context，出现在 kept 里就 enter（否则成员完成通知被永久丢弃）。
  const meaningful = kept.filter((message) => sourceKindOf(message) !== RUNTIME_CONTEXT_SOURCE_KIND);
  if (meaningful.length === 0) return { kind: 'reject' };
  if (kept.length === decision.messages.length) return decision;
  // spread 保 startsRequestSeries 等字段（model-selection.ts:157-173 官方同款姿势）。
  return { ...decision, messages: kept };
}

/**
 * 被剔除用户消息的群聊投影（审查 C1）：kind=user、meta.mentions 与 M2-2 投影同口径；
 * source 空 → 不参与 (source_session, source_seq) 去重键（插件自产行的既有口径）。
 * 只在 route 的 messageId 幂等门内调用，同 id 不会重复落行。
 *
 * M8 / §19.3（D34）：这条消息被剔除后宿主不会再产生 user/message 会话事件，因此 meta
 * 里的 `artifacts` 只能由这里自己算——否则「写产物路径 + @成员」这类主流程会丢产物 chip，
 * 而同句不带 @ 时（走 M2-2 投影）却有。口径与 project.ts 完全一致：仅非空时并入，
 * mentions 语义不变。
 */
function insertDroppedUserProjection(
  db: SqlWriter,
  room: DispatchRoom,
  text: string,
  mentions: readonly Mention[],
  gen: IdGen,
): void {
  const artifacts = extractArtifacts(text, room.scratchDir, room.sessionId);
  db.transaction(() =>
    insertRoomMessage(db, {
      roomId: room.sessionId,
      kind: 'user',
      authorRoleId: null,
      authorName: '用户',
      content: text,
      ts: gen.now(),
      sourceSession: null,
      sourceSeq: null,
      meta: JSON.stringify({ mentions, ...(artifacts.length > 0 ? { artifacts } : {}) }),
    }),
  )();
}

/** 投递一条用户 @ 消息给一个成员（失败落 system 错误消息自愈，消息仍不回退 Lead——§5.2）。 */
async function deliverToTarget(
  deps: PreStepRouteDeps,
  db: SqlWriter,
  room: DispatchRoom,
  target: DispatchMember,
  text: string,
  parent: unknown,
  signal: AbortSignal | undefined,
): Promise<void> {
  const head = renderChatHead(room, '用户', text);
  try {
    await deliverToMember(
      db,
      {
        room,
        member: target,
        spawnTask: head,
        spawnTaskLabel: '群聊消息',
        promptText: head,
        parent, // startActivation 的精确 live parent（宿主 UNAUTHORIZED 校验）
        signal: signal ?? new AbortController().signal,
        // M28-2（§5 末条）：这是真实用户 @ 通道——流程锁定中仍放行，但落一条「用户直呼」note
        channel: 'user',
      },
      deps.delivery,
    );
  } catch (error) {
    const summary = error instanceof DispatchError ? error.summary : error instanceof Error ? error.message : String(error);
    try {
      postSystemMessage(db, room.sessionId, `向 ${target.name} 投递 @ 消息失败：${summary}`, deps.delivery.gen);
    } catch (nested) {
      warn(deps, `投递失败且错误消息落库失败（成员 ${target.name}）`, nested);
    }
  }
}

/** 诊断（logger 可选；诊断自身失败静默，绝不反向抛错） */
function warn(deps: PreStepRouteDeps, summary: string, error: unknown): void {
  try {
    const detail = error instanceof Error ? `（${error.message}）` : '';
    deps.logger?.warn?.(`[teamagents] ${summary}${detail}`);
  } catch {
    // 诊断失败：静默
  }
}
