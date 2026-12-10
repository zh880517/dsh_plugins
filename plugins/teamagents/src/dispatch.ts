// 成员投递与 Lead 派发服务（M3-1 派发矩阵 + M4 三处共用投递出口，设计 §5.3 时序 +
// §7 拉起/投递 + §9.4 投递矩阵 + §10 契约）。纯逻辑（零 node:）：subagents 服务与 llm
// 预检由外部注入（host.ts 用 ctx.subagents / ctx.get('llm') 装配，测试给假件——设计 §14
// 「不真拉 Agent」）。矩阵（deliverToMember，dispatch / pre-step @ 路由 / mention 共用）：
// - 成员会话跨任务复用（v1.14 会话策略已移除）：idle / running / error（子会话仍在）→ 复用
//   subagents.prompt（delivery:'queue'）；not_started / reset / ended（及 child 缺失的自愈）→
//   startActivation 拉起（新 childId 覆盖）。
// - 退场只由用户动作触发（停止成员 / 重置团队置 reset），届时 child 被清、下次派发自然新开会话；
//   平时同一成员可反复派发、上下文不丢。
// dispatch 额外先拦 running（三段式：等完成通知或稍后重试）。
// dispatch 成功统一落：成员行（child/状态/计数）+ 拉起时的「已入群」system 消息 + lead
// 定向气泡（meta.to_role，正文 @<名> <task>），后两者与成员行同事务。
// M9 / D36：拉起路径把角色快照的 `agentPreset` 透传给 `startActivation`（宿主写进子会话
// header 并按该组合激活，persona/工具/技能都换）；空串不传键 = 继承 Lead 组合。preset 的
// 存在性/可部署性只在派发时由宿主校验，失败映射三段式 `agent-preset`（配置页重新选择或
// 修好 preset 后重启 DSH）。
//
// 源码核实口径（结论进任务报告）：
// - startActivation 返回 {childId, name, messageId?, result, dispose}（SubagentActivation，
//   dsh-subagent/src/types.ts:49-66）；UNAUTHORIZED：parent 必须是精确 live Agent
//   （index.ts:275-277）——工具层传 exec.agent 即满足。
// - agentOptions 字段名 provider/model/reasoningEffort（AgentOptions，dsh-agent/src/
//   runtime-types.ts:32-41）；空=继承（resolveChildAgentOptions，child-agent.ts:98-119）。
// - prompt 请求 {requestId, childSessionId, delivery:'queue'|'steer', content}（control-types.ts:77-91）；
//   requestId 是调用方铸造的幂等身份（Branded 'session-request-id'，运行时即字符串）。
// - 限值错误：ACTIVATION_LIMIT_REACHED（activation.ts:23-29）/ SubagentDepthError
//   （child-agent.ts:32-37，name 判定）；撞名 DUPLICATE_AGENT_NAME（names.ts:94-99，
//   宿主抛错不自动 -2）→ 插件侧预生成唯一 slug + 有界重试。
// - M4：subagents.sendMessage / interrupt 的形状见 M3-1 任务报告与 subagents 服务源码
//   （dsh-subagent/src/index.ts:368-375 与 :392-394；authority {kind:'user'}）。
import { renderChatHead, renderMemberCharter } from './charter.js';
import { extractArtifacts } from './artifacts.js';
import type { IdGen, SqlWriter } from './db.js';
import { flowBypassNote, flowDispatchGate, flowPosition } from './flow.js';
import { reconcileRoom } from './reconcile.js';
import {
  insertRoomMessage,
  listRunningMemberWriteScopes,
  loadDispatchRoom,
  postLeadMessage,
  postSystemMessage,
  recordDispatchReuse,
  recordDispatchSpawn,
  RoomError,
  setMemberWriteScopes,
  type DispatchMember,
  type DispatchRoom,
} from './rooms.js';
import { findScopeConflicts, formatWriteScopeNotice, normalizeWriteScopes } from './scopes.js';

/** 拉起子代理的模型覆盖（宿主 AgentOptions 的插件侧子集；空=继承 Lead 当前路由） */
export interface AgentOptionsLike {
  readonly provider?: string;
  readonly model?: string;
  readonly reasoningEffort?: string;
}

/** startActivation 的请求形状（宿主 SubagentActivationSpec 的插件侧子集） */
export interface SubagentStartSpec {
  readonly provider: string;
  readonly label: string;
  readonly name?: string;
  readonly prompt: ReadonlyArray<{ type: 'text'; text: string }>;
  readonly parent: unknown;
  readonly signal: AbortSignal;
  readonly delivery: 'parent' | 'caller';
  readonly agentOptions?: AgentOptionsLike;
  /**
   * 角色绑定的 Agent preset id（M9 / D36）：宿主把它写进子会话 header（`agent-preset/selected`）
   * 并按该 preset 的常驻组合激活（persona/工具/技能）。缺省或空串 = 继承 Lead 组合——空串
   * 不传键（宿主不得把「选了空 preset」当成一次选择）。
   */
  readonly agentPreset?: string;
}

/** startActivation 的返回（宿主 SubagentActivation；result/dispose 插件不消费） */
export interface SubagentActivationLike {
  readonly childId: string;
  readonly name: string;
  readonly messageId?: unknown;
}

/** subagents.prompt 的请求形状（宿主 SubagentPromptRequest 的插件侧子集） */
export interface SubagentPromptRequestLike {
  readonly requestId: string;
  readonly childSessionId: string;
  readonly delivery: 'queue' | 'steer';
  readonly content: ReadonlyArray<{ type: 'text'; text: string }>;
}

/** 宿主 subagents 服务的插件侧消费面（Host 装配传 ctx.subagents，测试给假件） */
export interface SubagentsService {
  startActivation(spec: SubagentStartSpec): Promise<SubagentActivationLike>;
  prompt(request: SubagentPromptRequestLike, signal: AbortSignal): Promise<{ messageId?: unknown }>;
  /**
   * 成员 → 另一名成员 / Lead 的原生消息中转（M4 mention：宿主 subagents.sendMessage，
   * dsh-subagent/src/index.ts:368-375「同 subagent 树内 steer 一条模型消息」）。
   * 宿主 inject 保证在位；测试假件可不实现（mention 走三段式拒绝）。
   */
  sendMessage?(
    sender: unknown,
    targetId: string,
    content: ReadonlyArray<{ type: 'text'; text: string }>,
    options: { signal: AbortSignal },
  ): Promise<unknown>;
  /**
   * 用户侧中断（M4 interrupt 路由：宿主 subagents.interrupt 的 fire-and-return 面，
   * dsh-subagent/src/index.ts:392-394；authority `{kind:'user'}` 是可信用户操作）。
   */
  interrupt?(targetSessionId: string, authority: { kind: 'user' }): void;
  /**
   * 子会话活性列举（M14 / D63 活性对账的**唯一**证据源）：宿主
   * `listDescendants(rootSessionId, signal?)` 返回 `SubagentDescendantListEntry[]`，本插件
   * 只窄化 `kind/id/activity` 三键（reconcile.ts 负责）。声明为**可选成员**（测试假件可
   * 省略）：缺失时对账按 `unavailable` 处理、零写入，派发沿用 v1.7.0 的旧矩阵。
   */
  listDescendants?(rootSessionId: string, signal?: AbortSignal): Promise<readonly unknown[]>;
}

/**
 * 成员投递的通用输入（M4 三处共用同一张 §9.4 投递矩阵）：dispatch 工具（Lead→成员）、
 * pre-step @ 路由（用户→成员）、teamagents_mention（成员→成员）。拉起/复用判定、slug
 * 铸造、预检、成员行落库、入群 system 消息都在 {@link deliverToMember} 一处收口。
 */
export interface MemberDelivery {
  readonly room: DispatchRoom;
  readonly member: DispatchMember;
  /** 拉起路径：拼进成员章程任务段的正文 */
  readonly spawnTask: string;
  /** 拉起路径：拼进成员章程的补充上下文（可选） */
  readonly spawnContext?: string;
  /** 拉起路径：任务段标题（缺省「Lead 派发的任务」） */
  readonly spawnTaskLabel?: string;
  /** 复用路径（idle/error）：subagents.prompt 的正文 */
  readonly promptText: string;
  /** startActivation 的 parent（宿主校验精确 live Agent；成员 @ 由 Host 中转传 Lead） */
  readonly parent: unknown;
  readonly signal: AbortSignal;
  /**
   * 投递成功后在同一事务里追加的房内消息（dispatch 的 lead 气泡 / mention 的 member 气泡）。
   * 第二个参数是本次实际走的通道与目标子会话 id（需要把投递结果与房内消息同事务落库的
   * 调用方用它；既有调用方只写第一个参数）。
   */
  readonly appendBubble?: (db: SqlWriter, posted: MemberDeliveryContext) => number | null;
  /**
   * 本次投递声明的工作区相对写域（M14 / D65，设计 §24.6）；省略（路由/mention 等通道）= `[]`。
   * **所有投递通道都刷新** `room_members.write_scopes`（契约：每次派发覆盖为本次声明，
   * 省略 = 覆盖 `[]`）——所以不传本字段的通道也会把上一轮声明清空，避免跨成员
   * 假阳性提示与 roster 陈旧展示。只用于重叠提示——本字段不约束任何实际写入。
   */
  readonly writeScopes?: readonly string[];
  /**
   * 投递通道（M28-2 / §5 末条，**必填**）：`'user'` = 用户 @ 直达（pre-step 路由）、
   * `'member'` = 成员 → 成员 @ 交接（mention）、`'internal'` = Lead 派发（dispatchToMember，
   * 已过闸门）。调用点必须显式声明——流程锁定提示只按 `'user'` 落 note，不做「谁没传字段」
   * 的兜底推断（那会让新调用点静默继承错误语义）。
   */
  readonly channel: MemberDeliveryChannel;
}

/** 投递通道（流程锁定提示的措辞选择用；不影响投递矩阵本身） */
export type MemberDeliveryChannel = 'user' | 'member' | 'internal';

/** 本次投递实际走的通道（appendBubble 的第二参数） */
export interface MemberDeliveryContext {
  readonly mode: 'spawn' | 'prompt';
  readonly childSessionId: string;
}

/** 成员投递回执：走了哪条通道、目标子会话、追加消息的房内 seq（无则 null） */
export interface MemberDeliveryReceipt extends MemberDeliveryContext {
  readonly seq: number | null;
}

/** 模型预检面（llm 可用时注入；缺省跳过预检，§2 原则 5 的确定性注入仍由宿主合并保证） */
export interface LlmPreflight {
  resolveCallConfig(config: { provider: string; model: string; reasoningEffort?: string }, signal?: AbortSignal): Promise<unknown>;
}

/** dispatch 的可预期失败：三段式（summary/hint/state 本层产出；工具层直接拼接抛出） */
export type DispatchErrorCode =
  | 'task-invalid'
  | 'member-not-found'
  | 'member-running'
  | 'flow-locked'
  | 'model-config'
  | 'model-preflight'
  | 'agent-preset'
  | 'subagent-limit'
  | 'name-conflict'
  | 'subagent-failed';

export class DispatchError extends Error {
  constructor(
    readonly code: DispatchErrorCode,
    readonly sessionId: string,
    readonly summary: string,
    readonly hint: string,
    readonly state: string,
  ) {
    super(summary);
  }
}

/** DispatchError → 完整三段式（工具层拒绝共用；REST 不暴露 dispatch 路径） */
export function describeDispatchError(error: DispatchError): { summary: string; hint: string; state: string } {
  return { summary: error.summary, hint: error.hint, state: error.state };
}

/** dispatch 入参（tools.ts 的工具层传 exec.agent 作 parent / exec.signal 作取消） */
export interface DispatchInput {
  readonly sessionId: string;
  readonly role: string;
  readonly task: string;
  readonly context?: string;
  /**
   * 建议性写域（M14 / D65，设计 §24.6）：工作区相对路径数组（≤20 条、每条 ≤200 字符）。
   * 服务层会再校验/规范化一次（直调方与工具层共用同一防线）；**只提示不阻止**。
   */
  readonly writeScopes?: readonly string[];
  /** Lead 的 live Agent（startActivation 的 parent；宿主校验精确 live） */
  readonly parent: unknown;
  readonly signal?: AbortSignal;
}

/** dispatch 成功回执（teamagents_dispatch 的输出契约，设计 §10） */
export interface DispatchResult {
  ok: true;
  member: { name: string; status: string; childSessionId: string };
  seq: number;
  /**
   * 与其它 running 成员写域重叠时的**建议性**提示（M14 / D65，设计 §24.6）：一行文案，
   * 列对方成员与重叠路径；不写群消息、不阻塞派发。无重叠/未声明时**不带该键**。
   */
  writeScopeNotice?: string;
}

/** dispatch 的外部能力注入 */
export interface DispatchDeps {
  readonly subagents: SubagentsService;
  readonly gen: IdGen;
  /** subagents.prompt 的 requestId 铸造（宿主用 crypto uuid；测试确定性假件） */
  readonly requestId: () => string;
  /** 模型路由预检（llm 可用时注入；缺省跳过） */
  readonly llm?: LlmPreflight;
  /** Lead 当前路由读取（effort-only 快照的预检挂靠；best-effort，读不到跳过） */
  readonly parentRoute?: (parent: unknown) => { provider?: string; model?: string } | undefined;
}

/**
 * 派发矩阵入口（§5.3）：房间 Lead 把任务派给名册成员。房间未开启抛 RoomError
 * （room-not-enabled，路由/工具层已有映射）；成员名不区分大小写解析名册快照名。
 */
export async function dispatchToMember(db: SqlWriter, input: DispatchInput, deps: DispatchDeps): Promise<DispatchResult> {
  const loaded = loadDispatchRoom(db, input.sessionId);
  if (loaded === undefined) {
    throw new RoomError(
      'room-not-enabled',
      input.sessionId,
      `会话 ${input.sessionId} 未开启 TeamAgents 群聊`,
      '只有房间的 Lead 能派发任务；先在该会话上开启群聊。',
    );
  }
  let room: DispatchRoom = loaded;
  // 服务层参数防线（直调方与工具层共用，同 M2-1 roleIds 服务层校验纪律）
  if (typeof input.task !== 'string' || input.task.trim() === '') {
    throw new DispatchError(
      'task-invalid',
      input.sessionId,
      'task 必须是非空字符串',
      '把要派发的任务正文放进 task；补充材料放可选的 context。',
      '请求未被处理，数据未改动。',
    );
  }
  if (input.context !== undefined && typeof input.context !== 'string') {
    throw new DispatchError(
      'task-invalid',
      input.sessionId,
      'context 必须是字符串（可选字段）',
      'context 传补充上下文文本，或直接省略。',
      '请求未被处理，数据未改动。',
    );
  }
  // 建议性写域（M14 / D65）：服务层校验/规范化（FieldValidationError 三段式由工具层补 state）。
  // 只提示不阻止——本值只参与重叠比较与落库声明，不拦任何派发/写入。
  const writeScopes = normalizeWriteScopes(input.writeScopes);

  const found = room.members.find((entry) => entry.name.toLowerCase() === input.role.toLowerCase());
  if (found === undefined) {
    throw new DispatchError(
      'member-not-found',
      input.sessionId,
      `名册里没有角色「${input.role}」`,
      'role 传名册里的角色名（不区分大小写）；先用 teamagents_roster 查看当前名册。',
      rosterState(room),
    );
  }
  let member: DispatchMember = found;
  // v1.14 / M28-2：流程派发闸门（开发案 §5）——位置固定在成员解析之后、member-running 判定之前。
  // 只作用于 Lead 的手动派发；用户 @（pre-step 路由）与成员 @（mention）走 deliverToMember，
  // 不经过这里。普通组 / 未开始 / 已结束 / 坏图一律放行（坏图首次附一条播报）。
  const gate = flowDispatchGate(db, room.sessionId, member.roleId);
  if (!gate.allowed) {
    throw new DispatchError('flow-locked', input.sessionId, gate.summary, gate.hint, gate.state);
  }
  if (gate.announce !== undefined) {
    try {
      postSystemMessage(db, room.sessionId, gate.announce, deps.gen);
    } catch {
      // 播报失败不影响派发（闸门本来放行，这是提示不是约束）
    }
  }
  if (member.memberStatus === 'running') {
    // M14 / D63 修复轮：卡 running 最常被触发的场景就是「Lead 重派同一成员」——先做一次
    // 活性对账（与 deliverToMember 共用同一助手，≤1 次 listDescendants）。行被强证据纠正
    // 后按**新行**继续派发（真 running / 对账不可用时仍抛与 v1.7.0 逐字相同的三段式，
    // code/summary/hint/rosterState 都不改）。
    const refreshed = await refreshRunningMember(db, input.sessionId, member, deliveryDepsOf(deps), input.signal);
    if (refreshed.memberStatus === 'running') {
      throw new DispatchError(
        'member-running',
        input.sessionId,
        `成员 ${member.name} 当前正在执行任务`,
        '等待它的完成通知（任务结束后状态回空闲并在群里提示）或稍后重试；期间可先派发其他成员或自己推进。',
        rosterState(room),
      );
    }
    // 已按证据纠正：先换行（绝不带着 running 行继续），再尽量重读房间同步快照——保证
    // 后续判定与投递拿到同一份新状态，不出现「判定用新行、投递用旧行」。
    member = refreshed;
    const reloaded = loadDispatchRoom(db, input.sessionId);
    if (reloaded !== undefined) {
      room = reloaded;
      const replacement = room.members.find((entry) => entry.roleId === member.roleId);
      if (replacement !== undefined) member = replacement;
    }
  }

  const signal = input.signal ?? new AbortController().signal;
  const context = input.context !== undefined && input.context !== '' ? input.context : undefined;
  // 定向气泡顺带带出 task/context 里的产物路径（§19.3 / D34）：Lead 派下游时常把上游产物
  // 路径写进 task/context，群里气泡应能直接看到 chip；仅非空时并入，不改变 to_role 语义。
  const bubbleArtifacts = extractArtifacts(`${input.task}\n${context ?? ''}`, room.scratchDir, room.sessionId);
  // 写域重叠提示（M14 / D65，设计 §24.6）：投递**前**与「其它 running 且声明非空」的成员比较
  // （排除目标成员自身：同一成员自身的多次派发不告警）。命中只附一行建议性提示——
  // **不写群消息、不阻塞派发**；空声明/无重叠零额外成本（单条小表查询都不发）。
  const scopeConflicts =
    writeScopes.length === 0
      ? []
      : findScopeConflicts(writeScopes, listRunningMemberWriteScopes(db, room.sessionId, member.roleId));
  const writeScopeNotice = scopeConflicts.length === 0 ? undefined : formatWriteScopeNotice(scopeConflicts);
  const receipt = await deliverToMember(
    db,
    {
      room,
      member,
      spawnTask: input.task,
      ...(context === undefined ? {} : { spawnContext: context }),
      // 复用正文与 M3-1 逐字一致（报告口径不变）：`[群聊] <名> · Lead @你：<task>` + 可选补充上下文
      promptText: renderChatHead(room, 'Lead', input.task) + (context === undefined ? '' : `\n\n[补充上下文]\n${context}`),
      parent: input.parent,
      signal,
      // 本次声明（含省略 = []）覆盖成员行写域；与成员行落库同事务（见 deliverToMember）
      writeScopes,
      // Lead 派发已过流程闸门（flow-locked 在上面就抛了）：这里不需要「@ 绕过流程」提示
      channel: 'internal',
      // 定向气泡与成员行落库同事务（M3-1 口径）；appendBubble 恒提供，seq 必非 null
      appendBubble: (writer) =>
        postLeadMessage(
          writer,
          room.sessionId,
          `@${member.name} ${input.task}`,
          deps.gen,
          JSON.stringify({ to_role: member.name, ...(bubbleArtifacts.length > 0 ? { artifacts: bubbleArtifacts } : {}) }),
        ),
    },
    deliveryDepsOf(deps),
  );
  return {
    ok: true,
    member: { name: member.name, status: 'running', childSessionId: receipt.childSessionId },
    seq: receipt.seq ?? 0,
    ...(writeScopeNotice === undefined ? {} : { writeScopeNotice }),
  };
}

/** DispatchDeps → 投递能力（去 undefined 字段，便于 spread 语义清晰） */
function deliveryDepsOf(deps: DispatchDeps): MemberDeliveryDeps {
  return {
    subagents: deps.subagents,
    gen: deps.gen,
    requestId: deps.requestId,
    ...(deps.llm === undefined ? {} : { llm: deps.llm }),
    ...(deps.parentRoute === undefined ? {} : { parentRoute: deps.parentRoute }),
  };
}

/** 投递矩阵的外部能力（DispatchDeps 的子集；route/mention 与 dispatch 共用） */
export type MemberDeliveryDeps = Pick<DispatchDeps, 'subagents' | 'gen' | 'requestId'> &
  Pick<Partial<DispatchDeps>, 'llm' | 'parentRoute'>;

/**
 * 成员投递矩阵（M4 三处共用；§9.4 统一视图）：
 * - 会话跨任务复用（v1.14 会话策略已移除）：子会话在群且状态可续投（idle / running / error）→
 *   复用 `subagents.prompt`（delivery:'queue'；running 成员本轮忙，queue 天然排到它下一回合；
 *   error 可重试→running）；not_started / reset / ended → `startActivation` 拉起
 *   （ended/reset 重拉 = 新 childId 覆盖），首 prompt = 成员章程 + 任务。
 * - 退场只由用户动作触发（停止 / 重置团队），届时 child 被清；下一次派发自然新开会话。
 * dispatch 工具在调用本函数前先拦 running（M14 / D63 起先对账再拦：真 running 才三段式
 * 「等完成通知或稍后重试」）——那是「派任务」的编排语义；用户 @ 与成员 @ 走同一矩阵的 queue
 * 语义（设计 §9.2「忙碌排队下一回合」）。
 * 成员行落库与 caller 追加的房内消息（appendBubble）在同一事务里提交；失败映射三段式
 * DispatchError（调用方按场景转 system 消息或直接抛给模型）。
 *
 * M14 / D63：进入复用判定前，若目标成员行是 running，先对账一次房间活性（设计 §24.4
 * 触发点①，reconcile.ts）再按纠正后的状态走原矩阵；对账不可用/异常时沿用旧矩阵。
 */
export async function deliverToMember(
  db: SqlWriter,
  delivery: MemberDelivery,
  deps: MemberDeliveryDeps,
): Promise<MemberDeliveryReceipt> {
  const { room, signal } = delivery;
  const member = await refreshRunningMember(db, room.sessionId, delivery.member, deps, signal);
  // v1.14 / M28-2（§5 末条 / 设计 §34.5-9）：@ 直达不受流程闸门限制，但闸门**本会拒绝**时
  // 落一条 system note，便于回溯「这条消息绕过了流程节点」。只有用户 @ 通道落 note。
  if (delivery.channel === 'user') {
    try {
      const note = flowBypassNote(db, room.sessionId, member.roleId);
      if (note !== null) postSystemMessage(db, room.sessionId, note, deps.gen);
    } catch {
      // 提示落库失败不影响投递（@ 直达本来就是放行口径）
    }
  }
  const reusable = member.childSessionId !== null && member.memberStatus !== 'not_started' && member.memberStatus !== 'ended';
  if (reusable) {
    const childSessionId = member.childSessionId!;
    try {
      await deps.subagents.prompt(
        {
          requestId: deps.requestId(),
          childSessionId,
          delivery: 'queue',
          content: [{ type: 'text', text: delivery.promptText }],
        },
        signal,
      );
    } catch (error) {
      throw dispatchFailure(error, room.sessionId, member);
    }
    const seq = db.transaction(() => {
      recordDispatchReuse(db, { roomId: room.sessionId, roleId: member.roleId });
      // M14 / D65：**所有投递通道**都刷新写域（未声明 = 覆盖 []，见 MemberDelivery.writeScopes）。
      setMemberWriteScopes(db, { roomId: room.sessionId, roleId: member.roleId, scopes: delivery.writeScopes ?? [] });
      return delivery.appendBubble?.(db, { mode: 'prompt', childSessionId }) ?? null;
    })();
    return { mode: 'prompt', childSessionId, seq };
  }

  const agentOptions = assembleAgentOptions(room.sessionId, member);
  await preflightRoute(deps, room.sessionId, member, agentOptions, delivery.parent, signal);

  const prompt: ReadonlyArray<{ type: 'text'; text: string }> = [
    {
      type: 'text',
      // M28-3 / §6.5：成员章程带「流程位置」段（仅 flow 房间且有 run 时非空；普通房间零注入）
      text: renderMemberCharter(
        room,
        member,
        delivery.spawnTask,
        delivery.spawnContext,
        delivery.spawnTaskLabel,
        flowPosition(db, room.sessionId) ?? undefined,
      ),
    },
  ];
  const label = member.description === '' ? member.name : member.description;
  // M21（D77）：撞名域 = 房间名册的当前 child_name ∪ 宿主 subagent catalog 的**全部**子代理名。
  // 只按名册判重会漏掉两类名字：① 成员停止/重置后旧 child_name 被下一次派发覆盖；
  // ② reset_team 把 child_name 全清空——而宿主 catalog 是持久的（实测重置后仍有
  // member-1…member-8），于是 slug 从 member-1 重新开始，连续撞 5 次后硬失败。
  const taken = await collectTakenChildNames(room, deps, signal);

  // 宿主侧撞名域还含 Lead 原生子代理（名册外）——DUPLICATE_AGENT_NAME 有界重试
  // （<slug>-2/-3…），耗尽才三段式拒绝；正常情况下 catalog 已把名字纳入 taken，首次即成功。
  let slug = childSlug(member.name, taken);
  for (let attempt = 0; ; attempt += 1) {
    let activation: SubagentActivationLike;
    try {
      activation = await deps.subagents.startActivation({
        provider: 'spawn',
        label,
        name: slug,
        prompt,
        parent: delivery.parent,
        signal,
        delivery: 'parent',
        ...(agentOptions === undefined ? {} : { agentOptions }),
        // M9 / D36：绑定 preset 的角色按该组合拉起；未绑定（''）不传键，空串会被宿主当成
        // 「选择了一个叫空串的 preset」。成员每次新开子会话走同一分支，装备稳定。
        ...(member.agentPreset === '' ? {} : { agentPreset: member.agentPreset }),
      });
    } catch (error) {
      if (errorCodeOf(error) === 'DUPLICATE_AGENT_NAME' && attempt < 4) {
        taken.push(slug);
        slug = childSlug(member.name, taken);
        continue;
      }
      throw dispatchSpawnFailure(error, room, member);
    }
    const ts = deps.gen.now();
    const seq = db.transaction(() => {
      recordDispatchSpawn(db, {
        roomId: room.sessionId,
        roleId: member.roleId,
        childSessionId: activation.childId,
        childName: activation.name,
        ts,
      });
      // M14 / D65：拉起/复用两条通道、以及所有调用方（dispatch/@/mention）都在同一
      // 事务里刷新写域——未声明 = 覆盖 []，不留上一轮声明。
      setMemberWriteScopes(db, { roomId: room.sessionId, roleId: member.roleId, scopes: delivery.writeScopes ?? [] });
      insertRoomMessage(db, {
        roomId: room.sessionId,
        kind: 'system',
        authorRoleId: null,
        authorName: 'TeamAgents',
        content: `${member.name} 已入群`,
        ts,
        sourceSession: null,
        sourceSeq: null,
        meta: null,
      });
      return delivery.appendBubble?.(db, { mode: 'spawn', childSessionId: activation.childId }) ?? null;
    })();
    return { mode: 'spawn', childSessionId: activation.childId, seq };
  }
}

/**
 * running 行的活性对账助手（M14 / D63，设计 §24.4 触发点①②）：**只在目标成员行 running
 * 时**触发一次房间对账（内部 ≤1 次 `listDescendants`，5s 超时），把「漏 subagent/end →
 * 卡 running」的行按强证据纠正后重新读该成员行；调用方按返回行继续判定/投递
 * （completed / 对账都回 idle → 复用 prompt；只有 ended/reset 才拉起新子会话——停止 / 重置团队）。
 *
 * 两个调用方共用这一份实现：`deliverToMember`（@ 路由 / 成员 mention 的复用判定前）与
 * `dispatchToMember`（Lead 重派前的 running 拦截）。成本与保守边界：非 running 行零开销
 * （不列举）；对账 `unavailable`（服务缺失 / 超时 / 列举抛错 / 调用取消）或对账自身异常 →
 * 返回原行，沿用 v1.7.0 行为一字不变。对账是兜底增强、不是投递的一部分——绝不把它的失败
 * 升级成投递失败。
 */
async function refreshRunningMember(
  db: SqlWriter,
  sessionId: string,
  member: DispatchMember,
  deps: MemberDeliveryDeps,
  signal?: AbortSignal,
): Promise<DispatchMember> {
  if (member.memberStatus !== 'running') return member;
  try {
    const reconciled = await reconcileRoom(
      { openDb: () => db, gen: deps.gen, subagents: deps.subagents },
      sessionId,
      signal === undefined ? {} : { signal },
    );
    if (reconciled.status !== 'ok') return member;
    const refreshed = loadDispatchRoom(db, sessionId)?.members.find((entry) => entry.roleId === member.roleId);
    return refreshed ?? member;
  } catch {
    // 对账是兜底增强、不是投递的一部分：任何异常都退回旧矩阵（调用方按原状态走）。
    return member;
  }
}

/**
 * 拉起前收集「已被占用的子代理名」（M21 / D77）：房间名册里的**当前** child_name
 * 只是有损快照（每个成员只存最新一个），而宿主 subagent catalog 是**持久**的——
 * 成员停止/重置团队清空名册后，旧名字仍留在 catalog 里。只按名册判重会让
 * slug 从 `<base>`/`member-1` 重新开始，连续撞满 5 次后抛 DUPLICATE_AGENT_NAME。
 * 这里把 `listDescendants`（可选服务）里的全部 child 名并入 taken，首次分配即避开历史名。
 * 目录不可用（旧宿主 / 缺 sessionQuery / 取消 / 列举失败）→ 退回名册口径，不把列举
 * 失败升级成派发失败（与对账同一条「兜底增强不参与投递成败」纪律）。
 */
async function collectTakenChildNames(
  room: DispatchRoom,
  deps: MemberDeliveryDeps,
  signal: AbortSignal,
): Promise<string[]> {
  const names = room.members
    .map((entry) => entry.childName)
    .filter((name): name is string => name !== null);
  if (typeof deps.subagents.listDescendants !== 'function') return names;
  try {
    // 宿主 service 方法必须方法调用（实现依赖 this）
    const rows = await deps.subagents.listDescendants(room.sessionId, signal);
    for (const row of rows) {
      const entry = row as { kind?: unknown; name?: unknown };
      if (entry.kind === 'child' && typeof entry.name === 'string' && entry.name !== '') names.push(entry.name);
    }
  } catch {
    // 目录不可用：保留名册口径（旧行为），不阻塞本次派发
  }
  return names;
}

/**
 * 子代理名 slug（§7.1）：宿主规则 `^[a-z][a-z0-9-]{0,31}$` 且 ≠ lead
 * （names.ts:16-24）；角色名小写化、非法字符转 `-`；归一后非法（空/首字符非字母/
 * =lead）→ `member-<n>`；撞名 → `<slug>-2`、`<slug>-3`…（截断保 32 上限）。
 * 群内显示名永远用角色快照 name，slug 只做子代理 catalog 名。
 */
export function childSlug(roleName: string, taken: readonly string[]): string {
  const normalized = roleName.toLowerCase().replace(/[^a-z0-9]/g, '-').slice(0, 32);
  const valid = /^[a-z][a-z0-9-]{0,31}$/.test(normalized) && normalized !== 'lead';
  if (!valid) return ordinalName('member', taken);
  if (!taken.includes(normalized)) return normalized;
  for (let n = 2; ; n += 1) {
    const suffix = `-${n}`;
    const candidate = `${normalized.slice(0, 32 - suffix.length)}${suffix}`;
    if (!taken.includes(candidate)) return candidate;
  }
}

/** `<prefix>-<n>` 序号名：从 1 起找第一个未占用 */
function ordinalName(prefix: string, taken: readonly string[]): string {
  for (let n = 1; ; n += 1) {
    const candidate = `${prefix}-${n}`;
    if (!taken.includes(candidate)) return candidate;
  }
}

/** 角色快照模型字段 → agentOptions（空=继承 Lead 当前路由；provider/model 需成对） */
function assembleAgentOptions(sessionId: string, member: DispatchMember): AgentOptionsLike | undefined {
  const hasRoute = member.provider !== '' || member.model !== '';
  if (!hasRoute && member.reasoningEffort === '') return undefined;
  if (hasRoute) {
    if (member.provider === '' || member.model === '') {
      throw new DispatchError(
        'model-config',
        sessionId,
        `角色「${member.name}」的快照模型配置不完整（provider 与 model 需成对非空）`,
        '编辑角色配置：PUT /teamagents/roles/<id> 同时给出 provider 与 model，或都留空跟随 Lead（GET /teamagents/models 查可用模型）。',
        '请求未被处理，成员未拉起。',
      );
    }
    return { provider: member.provider, model: member.model, ...(member.reasoningEffort === '' ? {} : { reasoningEffort: member.reasoningEffort }) };
  }
  return { reasoningEffort: member.reasoningEffort };
}

/** 模型路由预检（llm 可用时；agentOptions 为空=全继承则无需预检，Lead 正跑在该路由上） */
async function preflightRoute(
  deps: DispatchDeps,
  sessionId: string,
  member: DispatchMember,
  agentOptions: AgentOptionsLike | undefined,
  parent: unknown,
  signal: AbortSignal,
): Promise<void> {
  const llm = deps.llm;
  if (llm === undefined || agentOptions === undefined) return;
  let route: { provider: string; model: string } | undefined;
  if (agentOptions.provider !== undefined && agentOptions.model !== undefined) {
    route = { provider: agentOptions.provider, model: agentOptions.model };
  } else {
    // effort-only：预检挂靠 Lead 当前路由（requestHeader 优先，options 兜底）；
    // 读不到就跳过（继承语义由宿主 resolveChildAgentOptions 合并保证，§2 原则 5）。
    const parentRoute = deps.parentRoute?.(parent);
    if (parentRoute?.provider === undefined || parentRoute?.model === undefined) return;
    route = { provider: parentRoute.provider, model: parentRoute.model };
  }
  const config = {
    provider: route.provider,
    model: route.model,
    ...(agentOptions.reasoningEffort === undefined ? {} : { reasoningEffort: agentOptions.reasoningEffort }),
  };
  try {
    await llm.resolveCallConfig(config, signal);
  } catch (error) {
    throw new DispatchError(
      'model-preflight',
      sessionId,
      `角色「${member.name}」的模型路由预检失败：${errorText(error)}`,
      '修正角色配置（PUT /teamagents/roles/<id> 的 provider/model/reasoningEffort）或清空留为跟随 Lead；GET /teamagents/models 查看可用模型。',
      '请求未被处理，成员未拉起。',
    );
  }
}

/** 拉起失败 → 三段式映射（preset 先判：其自愈路径与容量/撞名全然不同；限值含 §7.3 指引） */
function dispatchSpawnFailure(error: unknown, room: DispatchRoom, member: DispatchMember): DispatchError {
  const code = errorCodeOf(error);
  // M9 / D36：preset 的存在性与可部署性只在派发时校验（保存只校验格式）——主机报
  // `agent-preset/not-found`（agentPresets.resolve 查不到该 id）、`PRESET_UNAVAILABLE`
  // （宿主组合没有 agentPresets 服务）或 `agent-preset/invalid`（preset 声明激活失败）。
  // 房间名册是 enable 时快照：改角色库只影响之后开启的房间，已开启房间靠「让该 preset
  // 可用后重启 DSH 重派」或「未锁定时 disable 再 enable 重建名册」。
  if (code === 'agent-preset/not-found') {
    return new DispatchError(
      'agent-preset',
      room.sessionId,
      `角色「${member.name}」绑定的 Agent preset「${member.agentPreset}」不存在`,
      '在 TeamAgents 配置页重新选择该角色的 Agent 组合，或清空为「继承 Lead」（GET /teamagents/presets 查可用列表）；preset 在 DSH 启动时装载，新建/修好该 preset 后需重启 DSH 再重派——房间名册是开启时的快照，改角色库只影响之后开启的房间，未锁定的房间也可 disable 后再 enable 重建名册。',
      presetState(room, member),
    );
  }
  if (code === 'PRESET_UNAVAILABLE') {
    return new DispatchError(
      'agent-preset',
      room.sessionId,
      `角色「${member.name}」的 Agent preset 不可用`,
      '当前 DSH 组合没有提供 agentPresets 服务，无法按 preset 拉起子代理：在配置页把该角色改回「继承 Lead」，或确认宿主的 agent-preset 插件已装载后重启 DSH（GET /teamagents/presets 查看服务是否可用）。',
      presetState(room, member),
    );
  }
  if (code === 'agent-preset/invalid') {
    return new DispatchError(
      'agent-preset',
      room.sessionId,
      `角色「${member.name}」的 Agent preset 不可用`,
      '该 preset 的声明不可部署（例如缺服务或技能目录，激活失败）：修好 preset 后重启 DSH 再重派，或在配置页把该角色改回「继承 Lead」（GET /teamagents/presets 的 broken 字段可查原因）。',
      presetState(room, member),
    );
  }
  if (code === 'ACTIVATION_LIMIT_REACHED') {
    return new DispatchError(
      'subagent-limit',
      room.sessionId,
      `并发子代理容量已满，无法拉起成员 ${member.name}`,
      // §19.5 / D33 容量口径（已按宿主源码核实）：容量池 = **并发 activation 数**，成员回合
      // 结束即 releaseSlot——空闲成员不占槽。旧文案「已拉起成员常驻即占槽」既传错误模型、
      // 又给了「停用未用成员」这个无效逃生口，已改正。
      '等待在跑成员结束（空闲成员不占槽，先跑完的会自动释放容量）后重试；或在 DSH 设置调高 maxActiveSubagents（默认 8）；或分批派发 / 改 @单人。',
      '请求未被处理，成员未拉起。',
    );
  }
  if (isDepthError(error)) {
    return new DispatchError(
      'subagent-limit',
      room.sessionId,
      `派发深度超限，无法拉起成员 ${member.name}（${errorText(error)}）`,
      '在 DSH 设置调高 maxDepth（默认 1），或换用顶层的普通会话做 Lead 房间。',
      '请求未被处理，成员未拉起。',
    );
  }
  if (code === 'DUPLICATE_AGENT_NAME') {
    return new DispatchError(
      'name-conflict',
      room.sessionId,
      `成员 ${member.name} 的子代理名反复撞名（Lead 会话已有多名同名子代理）`,
      '用 teamagents_roster 查看已拉起的成员；或重命名角色（PUT /teamagents/roles/<id> 的 name）后重新派发。',
      '请求未被处理，成员未拉起。',
    );
  }
  return new DispatchError(
    'subagent-failed',
    room.sessionId,
    `拉起成员 ${member.name} 失败：${errorText(error)}`,
    '稍后重试；若持续失败，检查角色配置与宿主 subagents 服务状态后重试。',
    '请求未被处理，成员未拉起。',
  );
}

/** 投递失败 → 三段式映射（prompt 通道：冷恢复不可达/权限/容量等 RemoteError 家族） */
function dispatchFailure(error: unknown, sessionId: string, member: DispatchMember): DispatchError {
  return new DispatchError(
    'subagent-failed',
    sessionId,
    `向成员 ${member.name} 投递任务失败：${errorText(error)}`,
    // M3-1 审查 Minor#21：旧指引「先 disable 再 enable」对已锁定房间是死路（disableRoom 对
    // locked 返回 400）——改为不依赖 disable 的逃生口，并注明 disable 仅未锁定时可用。
    '稍后重试；若持续失败，用 teamagents_roster 查看成员状态。子会话可能已失效：在群里 @ 该成员触发重新拉起，或等其置「已结束」后重新派发（ended 会重拉新子会话）；房间尚未锁定时也可 disable 后重新 enable 重建名册。',
    '请求未被处理，成员状态未改动。',
  );
}

/** 宿主 SubagentError 的 code 读取（typed 错误判定；非 typed 返回 undefined） */
function errorCodeOf(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | null | undefined)?.code;
  return typeof code === 'string' && code !== '' ? code : undefined;
}

/** SubagentDepthError 判定（name 标识 + 消息文本兜底，child-agent.ts:32-37） */
function isDepthError(error: unknown): boolean {
  if (error instanceof Error && error.name === 'SubagentDepthError') return true;
  return error instanceof Error && error.message.includes('exceeds maxDepth');
}

/** 三段式的 state 段：名册 + 各成员状态（照着改就能过） */
function rosterState(room: DispatchRoom): string {
  if (room.members.length === 0) return '当前名册为空。';
  const entries = room.members.map((member) => `${member.name}（${memberStatusText(member.memberStatus)}）`).join('、');
  return `当前名册共 ${room.members.length} 名成员：${entries}。`;
}

/**
 * preset 失败的三段式 state：名册 + 该成员当前绑定（M9 / D36）。房间名册是 enable 快照，
 * 所以这里展示的是房间内**生效中**的绑定而不是角色库当前值。绑定为空串时是「继承 Lead」
 * （正常不会走到 preset 错误，防御性展示）。
 */
function presetState(room: DispatchRoom, member: DispatchMember): string {
  const binding =
    member.agentPreset === ''
      ? `角色「${member.name}」未绑定 Agent preset（继承 Lead 组合）。`
      : `角色「${member.name}」当前绑定的 agentPreset=${member.agentPreset}。`;
  return rosterState(room) + binding;
}

/**
 * member_status 的中文标签（state 段可读性；与 interrupt.ts/mention.ts 同口径）。
 * v1.14 / D80 收口：会话策略已移除，`ended` 统一叫「已结束」。
 */
function memberStatusText(status: string): string {
  switch (status) {
    case 'not_started':
      return '未激活';
    case 'reset':
      return '已重置（还未激活）';
    case 'running':
      return '工作中';
    case 'idle':
      return '空闲';
    case 'ended':
      return '已结束';
    case 'error':
      return '出错';
    default:
      return status;
  }
}

/** 错误摘要：宿主 typed 错误（SubagentError/RemoteError）附带 code 便于定位 */
function errorText(error: unknown): string {
  if (error instanceof Error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === 'string' && code !== '' ? `${error.message}（${code}）` : error.message;
  }
  return String(error);
}
