// Lead 派发服务（M3-1，设计 §5.3 时序 + §7 拉起/投递 + §10 契约）。
// 纯逻辑（零 node:）：subagents 服务与 llm 预检由外部注入（host.ts 用 ctx.subagents /
// ctx.get('llm') 装配，测试给假件——设计 §14「不真拉 Agent」）。矩阵：
// - running → 三段式自愈拒绝（等完成通知或稍后重试）；
// - idle / error（子会话仍在）→ 复用 subagents.prompt（delivery:'queue'）；
// - not_started / ended（及 child 缺失的自愈）→ startActivation 拉起（新 childId 覆盖）。
// 成功统一落：成员行（child/状态/计数）+ 拉起时的「已入群」system 消息 + lead 定向
// 气泡（meta.to_role，正文 @<名> <task>）。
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
import { renderMemberCharter, roomTitle } from './charter.js';
import type { IdGen, SqlWriter } from './db.js';
import {
  insertRoomMessage,
  loadDispatchRoom,
  postLeadMessage,
  recordDispatchReuse,
  recordDispatchSpawn,
  RoomError,
  type DispatchMember,
  type DispatchRoom,
} from './rooms.js';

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
  | 'model-config'
  | 'model-preflight'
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
  /** Lead 的 live Agent（startActivation 的 parent；宿主校验精确 live） */
  readonly parent: unknown;
  readonly signal?: AbortSignal;
}

/** dispatch 成功回执（teamagents_dispatch 的输出契约，设计 §10） */
export interface DispatchResult {
  ok: true;
  member: { name: string; status: string; childSessionId: string };
  seq: number;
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
  const room = loadDispatchRoom(db, input.sessionId);
  if (room === undefined) {
    throw new RoomError(
      'room-not-enabled',
      input.sessionId,
      `会话 ${input.sessionId} 未开启 TeamAgents 群聊`,
      '只有房间的 Lead 能派发任务；先在该会话上开启群聊。',
    );
  }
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

  const member = room.members.find((entry) => entry.name.toLowerCase() === input.role.toLowerCase());
  if (member === undefined) {
    throw new DispatchError(
      'member-not-found',
      input.sessionId,
      `名册里没有角色「${input.role}」`,
      'role 传名册里的角色名（不区分大小写）；先用 teamagents_roster 查看当前名册。',
      rosterState(room),
    );
  }
  if (member.memberStatus === 'running') {
    throw new DispatchError(
      'member-running',
      input.sessionId,
      `成员 ${member.name} 当前正在执行任务`,
      '等待它的完成通知（任务结束后状态回空闲并在群里提示）或稍后重试；期间可先派发其他成员或自己推进。',
      rosterState(room),
    );
  }

  const signal = input.signal ?? new AbortController().signal;
  const context = input.context !== undefined && input.context !== '' ? input.context : undefined;
  // idle / error 且子会话仍在 → 复用（error 可重试→running，§4.3；冷恢复由宿主 prompt 处理）；
  // not_started / ended（及 child 缺失的自愈兜底）→ 拉起（ended 重拉 = 新 childId 覆盖）。
  const reusable = member.childSessionId !== null && (member.memberStatus === 'idle' || member.memberStatus === 'error');
  return reusable ? reuseMember(db, room, member, input, deps, signal, context) : spawnMember(db, room, member, input, deps, signal, context);
}

/** 复用派发（§7.2）：subagents.prompt 投递「人→子代理」官方通道（queue 开新回合）。 */
async function reuseMember(
  db: SqlWriter,
  room: DispatchRoom,
  member: DispatchMember,
  input: DispatchInput,
  deps: DispatchDeps,
  signal: AbortSignal,
  context: string | undefined,
): Promise<DispatchResult> {
  const text =
    `[群聊] ${roomTitle(room.teamName)} · Lead @你：${input.task}`
    + (context === undefined ? '' : `\n\n[补充上下文]\n${context}`);
  try {
    await deps.subagents.prompt(
      {
        requestId: deps.requestId(),
        childSessionId: member.childSessionId!,
        delivery: 'queue',
        content: [{ type: 'text', text }],
      },
      signal,
    );
  } catch (error) {
    throw dispatchFailure(error, input.sessionId, member);
  }
  const seq = db.transaction(() => {
    recordDispatchReuse(db, { roomId: room.sessionId, roleId: member.roleId });
    return postLeadMessage(db, room.sessionId, `@${member.name} ${input.task}`, deps.gen, JSON.stringify({ to_role: member.name }));
  })();
  return { ok: true, member: { name: member.name, status: 'running', childSessionId: member.childSessionId! }, seq };
}

/** 拉起派发（§7.1）：成员章程+任务+补充上下文一次调用入群开工（D13 惰性创建）。 */
async function spawnMember(
  db: SqlWriter,
  room: DispatchRoom,
  member: DispatchMember,
  input: DispatchInput,
  deps: DispatchDeps,
  signal: AbortSignal,
  context: string | undefined,
): Promise<DispatchResult> {
  const agentOptions = assembleAgentOptions(input.sessionId, member);
  await preflightRoute(deps, input.sessionId, member, agentOptions, input.parent, signal);

  const prompt: ReadonlyArray<{ type: 'text'; text: string }> = [
    { type: 'text', text: renderMemberCharter(room, member, input.task, context) },
  ];
  const label = member.description === '' ? member.name : member.description;
  const taken = room.members
    .map((entry) => entry.childName)
    .filter((name): name is string => name !== null);

  // slug 预生成避开房间名册已知名；宿主侧撞名域还含 Lead 原生子代理（名册外）——
  // DUPLICATE_AGENT_NAME 有界重试（<slug>-2/-3…），耗尽才三段式拒绝。
  let slug = childSlug(member.name, taken);
  for (let attempt = 0; ; attempt += 1) {
    let activation: SubagentActivationLike;
    try {
      activation = await deps.subagents.startActivation({
        provider: 'spawn',
        label,
        name: slug,
        prompt,
        parent: input.parent,
        signal,
        delivery: 'parent',
        ...(agentOptions === undefined ? {} : { agentOptions }),
      });
    } catch (error) {
      if (errorCodeOf(error) === 'DUPLICATE_AGENT_NAME' && attempt < 4) {
        taken.push(slug);
        slug = childSlug(member.name, taken);
        continue;
      }
      throw dispatchSpawnFailure(error, input.sessionId, member);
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
      return postLeadMessage(db, room.sessionId, `@${member.name} ${input.task}`, deps.gen, JSON.stringify({ to_role: member.name }));
    })();
    return { ok: true, member: { name: member.name, status: 'running', childSessionId: activation.childId }, seq };
  }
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

/** 拉起失败 → 三段式映射（限值含 §7.3 指引；其余带原始错误摘要） */
function dispatchSpawnFailure(error: unknown, sessionId: string, member: DispatchMember): DispatchError {
  const code = errorCodeOf(error);
  if (code === 'ACTIVATION_LIMIT_REACHED') {
    return new DispatchError(
      'subagent-limit',
      sessionId,
      `并发子代理容量已满，无法拉起成员 ${member.name}`,
      '等待在跑成员结束释放容量后重试；或在 DSH 设置调高 maxActiveSubagents（默认 8，已拉起成员常驻即占槽）；或停用未用成员后重试。',
      '请求未被处理，成员未拉起。',
    );
  }
  if (isDepthError(error)) {
    return new DispatchError(
      'subagent-limit',
      sessionId,
      `派发深度超限，无法拉起成员 ${member.name}（${errorText(error)}）`,
      '在 DSH 设置调高 maxDepth（默认 1），或换用顶层的普通会话做 Lead 房间。',
      '请求未被处理，成员未拉起。',
    );
  }
  if (code === 'DUPLICATE_AGENT_NAME') {
    return new DispatchError(
      'name-conflict',
      sessionId,
      `成员 ${member.name} 的子代理名反复撞名（Lead 会话已有多名同名子代理）`,
      '用 teamagents_roster 查看已拉起的成员；或重命名角色（PUT /teamagents/roles/<id> 的 name）后重新派发。',
      '请求未被处理，成员未拉起。',
    );
  }
  return new DispatchError(
    'subagent-failed',
    sessionId,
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
    '稍后重试；若持续失败，用 teamagents_roster 查看成员状态（子会话可能已失效，可等待其置 ended 后重拉）。',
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

/** member_status 的中文标签（state 段可读性） */
function memberStatusText(status: string): string {
  switch (status) {
    case 'not_started':
      return '未入群';
    case 'running':
      return '执行任务中';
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
