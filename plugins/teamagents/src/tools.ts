// Lead 工具（M2-1 三件 + M3-1 dispatch + M4 mention）：teamagents_post / roster /
// room_context / dispatch（when: isRoomLead）与 teamagents_mention（when: isRoomMember，
// 成员之间 @ 交接）。全局注册 + `when` 条件可见（Agent Teams 插件同款先例，
// dsh-tool-agent-team/src/index.ts:141）；when 每 step 解析，enable/disable 即时生效
// （设计 §6.2）。工具第一步校验调用者身份（exec.agent.id ∈ rooms / room_members）；
// 返回过 jsonSafe；拒绝与失败走三段式自愈（summary/hint/state 一句话串成 Error message——
// 宿主把工具抛错原文回给模型）。dispatch 的矩阵与拉起/复用逻辑在 dispatch.ts，
// mention 的交接/防乒乓在 mention.ts（纯逻辑，subagents/llm 由本层 deps 注入）。
// M14 / D63：追加 teamagents_reconcile（房间级活性对账，数据面与证据口径在 reconcile.ts）。
import { UnknownRoleIdsError, type IdGen, type SqlWriter } from './db.js';
import {
  DispatchError,
  describeDispatchError,
  dispatchToMember,
  type DispatchDeps,
  type LlmPreflight,
  type SubagentsService,
} from './dispatch.js';
import {
  decideFlow,
  describeFlowError,
  FlowError,
  flowSnapshot,
  readFlowState,
  retryFlow,
  startFlow,
  stopFlow,
  type FlowDeps,
  type FlowErrorCode,
  type FlowSnapshot,
  type RoomFlowView,
} from './flow.js';
import { roomConfigWarnings, type RoomPresetCatalog } from './flow-advice.js';
import { interruptMember, InterruptError } from './interrupt.js';
import { describeMentionError, MentionError, mentionInRoom } from './mention.js';
import { reconcileRoom, type ReconcileResult } from './reconcile.js';
import { WRITE_SCOPE_LIMIT, WRITE_SCOPE_MAX_CHARS } from './scopes.js';
import {
  isRoomMemberSession,
  loadMemberRoomByChildSession,
  loadRoomFlowRow,
  resetTeam,
  RoomError,
  describeRoomError,
  postLeadMessage,
  roomContext,
  rosterSummary,
  roomExists,
} from './rooms.js';
import { describeOpenError } from './sqlite.js';
import { FieldValidationError } from './validation.js';

/**
 * 注册时需要的宿主能力（host.ts 装配传入 openDb/idGen/subagents（inject 声明的服务）
 * 与 requestId/llm 解析器，与 REST 共用同一条连接与时钟；测试给假件）。
 */
export interface LeadToolsDeps {
  openDb: () => SqlWriter;
  gen: IdGen;
  /** M3-1：成员拉起/复用通道（宿主 ctx.subagents；dispatch 工具的消费面） */
  subagents: SubagentsService;
  /** M3-1：subagents.prompt 的 requestId 铸造（宿主 node:crypto uuid） */
  requestId: () => string;
  /** M3-1：模型路由预检（llm 服务 best-effort，每步调用时解析；缺省跳过预检） */
  resolveLlm?: () => LlmPreflight | undefined;
  /** M3-1：Lead 当前路由读取（effort-only 快照的预检挂靠；best-effort） */
  parentRoute?: (parent: unknown) => { provider?: string; model?: string } | undefined;
  /** M4：房间 Lead 的 live Agent 读取（成员 @ 另一成员时拉起子代理的 parent；best-effort） */
  leadAgentOf?: (sessionId: string) => unknown | undefined;
  /** v1.16 / W2：Agent preset 清单读取（best-effort；缺省跳过 preset 存在性检查） */
  listPresets?: () => Promise<RoomPresetCatalog>;
}

/** 工具执行上下文的最小形状（宿主 ToolRunContext：exec.agent 即调用者 live Agent——dispatch 需要整个 agent 作 startActivation 的 parent） */
interface ToolExec {
  readonly agent?: { readonly id?: unknown } & Record<string, unknown>;
  readonly signal?: AbortSignal;
}

/** 团队工具的模型可见描述（短句化：一句话 + 用法一行，设计 §10） */
interface LeadToolDefinition {
  readonly name: string;
  readonly description: string;
  readonly parameters: Record<string, unknown>;
  readonly output: {
    readonly schema: Record<string, unknown>;
    readonly render: (args: unknown, value: unknown) => Array<{ type: 'text'; text: string }>;
  };
  execute(args: unknown, exec: ToolExec): Promise<unknown>;
}

/** 注册 Lead/成员工具（配置工具在 config-tools.ts；全局注册 + `when` 条件可见；mention 只对成员子会话可见），返回一次性释放句柄 */
export function registerLeadTools(ctx: { tools: { register(definition: LeadToolDefinition, options: { when: (context: { agent?: { id?: unknown } }) => boolean }): () => void } }, deps: LeadToolsDeps): () => void {
  const when = ({ agent }: { agent?: { id?: unknown } }): boolean => isRoomLead(deps, agent?.id);
  const whenMember = ({ agent }: { agent?: { id?: unknown } }): boolean => isRoomMember(deps, agent?.id);
  const disposers = [
    postTool(deps),
    rosterTool(deps),
    roomContextTool(deps),
    dispatchTool(deps),
    flowRunTool(deps),
    mentionTool(deps),
    resetTeamTool(deps),
    reconcileTool(deps),
  ].map((definition) =>
    ctx.tools.register(definition, {
      when: definition.name === 'teamagents_mention' ? whenMember : when,
    }),
  );
  return () => {
    for (const dispose of disposers.reverse()) {
      try {
        dispose();
      } catch {
        // 重复释放忽略
      }
    }
  };
}

/** Lead 身份判定（房间表派生，enable/disable 即时生效；库不可用时不可见=安全侧） */
function isRoomLead(deps: LeadToolsDeps, agentId: unknown): boolean {
  if (typeof agentId !== 'string' || agentId === '') return false;
  try {
    return roomExists(deps.openDb(), agentId);
  } catch {
    return false;
  }
}

/** 成员身份判定（room_members.child_session_id 反查，M4 mention 的 when；库不可用=不可见） */
function isRoomMember(deps: LeadToolsDeps, agentId: unknown): boolean {
  if (typeof agentId !== 'string' || agentId === '') return false;
  try {
    return isRoomMemberSession(deps.openDb(), agentId);
  } catch {
    return false;
  }
}

function textResult(value: unknown): Array<{ type: 'text'; text: string }> {
  return [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }];
}

/** 工具入参 → 普通对象（宿主保证是对象；防御非对象形态） */
function argsOf(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** 三段式拼接成工具错误 message（宿主把 Error message 原样回给模型）。
 * M5-2 #14：段间用换行分隔而不是直接拼接——长 hint / state 首尾相连时模型与日志都难读；
 * 空段跳过（state 段理论上总有值，防御空串不产生空行）。
 */
function toolError(summary: string, hint: string, state: string): never {
  throw new Error([summary, hint, state].filter((part) => part !== '').join('\n'));
}

/** rooms/dispatch 层错误 → 工具三段式；数据库故障 → 自描述错误；未知错误原样抛 */
function adaptError(error: unknown): never {
  if (error instanceof RoomError) {
    const parts = describeRoomError(error);
    toolError(parts.summary, parts.hint, parts.state);
  }
  if (error instanceof DispatchError) {
    const parts = describeDispatchError(error);
    toolError(parts.summary, parts.hint, parts.state);
  }
  if (error instanceof MentionError) {
    const parts = describeMentionError(error);
    toolError(parts.summary, parts.hint, parts.state);
  }
  if (error instanceof UnknownRoleIdsError) {
    toolError(error.message, '先 GET /teamagents/roles 查看有效角色 id 后重试。', '请求未被处理，数据未改动。');
  }
  throw error;
}

/** 取调用者会话 id（身份锚点：exec.agent.id 即 Lead 会话的 sessionId） */
function leadSessionIdOf(exec: ToolExec): string {
  const id = exec.agent?.id;
  if (typeof id !== 'string' || id === '') {
    toolError(
      '无法识别调用者会话：teamagents_* 工具只能在 TeamAgents 房间的 Lead 会话里调用。',
      '这个调用没有携带会话身份；在已开启群聊的会话里由 Lead 调用。',
      '请求未被处理，数据未改动。',
    );
  }
  return id;
}

function openOrExplain(deps: LeadToolsDeps): SqlWriter {
  try {
    return deps.openDb();
  } catch (error) {
    toolError('TeamAgents 数据库暂不可用。', '稍后重试；若持续失败，检查数据目录权限或升级 TeamAgents 插件后重启 DSH。', describeOpenError((error as { cause?: unknown }).cause ?? error));
  }
}

/** 发言正文上限（防模型把整份文档灌进群消息流；超限三段式自愈） */
const POST_CONTENT_MAX_CHARS = 8000;

function postTool(deps: LeadToolsDeps): LeadToolDefinition {
  return {
    name: 'teamagents_post',
    description: 'Lead 在 TeamAgents 群内发言（进度/澄清/汇总/收尾），以你的名义进群展示给用户。用法：content 传发言正文。',
    parameters: {
      type: 'object',
      properties: {
        content: { type: 'string', description: '发言正文（进度/澄清/汇总/收尾），进群展示给用户' },
      },
      required: ['content'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          seq: { type: 'integer' },
        },
        required: ['ok', 'seq'],
        additionalProperties: false,
      },
      render: (_args, value) => textResult(value),
    },
    async execute(args, exec) {
      const sessionId = leadSessionIdOf(exec);
      const content = (args as { content?: unknown } | undefined)?.content;
      if (typeof content !== 'string' || content.trim() === '') {
        toolError('content 必须是非空字符串。', '把要发的正文放进 content，例如 {"content":"第一步已完成，开始第二步"}。', '请求未被处理，数据未改动。');
      }
      if (content.length > POST_CONTENT_MAX_CHARS) {
        toolError(
          `发言正文过长（${content.length} 字符，上限 ${POST_CONTENT_MAX_CHARS}）。`,
          '群消息流是给用户看的短发言；长内容请落成文件后在群里发摘要与路径。',
          '请求未被处理，数据未改动。',
        );
      }
      try {
        const seq = postLeadMessage(openOrExplain(deps), sessionId, content, deps.gen);
        return jsonSafe({ ok: true, seq });
      } catch (error) {
        adaptError(error);
      }
    },
  };
}

function rosterTool(deps: LeadToolsDeps): LeadToolDefinition {
  return {
    name: 'teamagents_roster',
    description: '查看群成员名册、各成员状态与每人最近一条消息摘要。用法：无参数。',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          room: {
            type: 'object',
            properties: {
              sessionId: { type: 'string' },
              teamName: { oneOf: [{ type: 'string' }, { type: 'null' }] },
              memberCount: { type: 'integer' },
            },
            required: ['sessionId', 'teamName', 'memberCount'],
            additionalProperties: false,
          },
          locked: { type: 'boolean' },
          roster: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                roleId: { type: 'string' },
                name: { type: 'string' },
                description: { type: 'string' },
                color: { type: 'string' },
                // M11/D41：内置头像 id（enable 快照固化）；空串 = 按角色名自动散列（客户端选择）
                avatar: { type: 'string', description: '内置头像 id；空串 = 按角色名自动' },
                memberStatus: { type: 'string' },
                // M9/D36：绑定的 Agent preset id（enable 快照固化）；空串 = 继承 Lead 的 Agent 组合
                agentPreset: { type: 'string', description: '绑定的 Agent preset id；空串 = 继承 Lead 的 Agent 组合' },
                dispatchCount: { type: 'integer' },
                // M14/D65：running 成员最近一次派发声明的工作区相对写域（无声明/非 running 省略该键）
                writeScopes: {
                  type: 'array',
                  items: { type: 'string' },
                  description: 'running 成员最近一次派发声明的写域（工作区相对路径）；省略 = 未声明或已不在运行',
                },
                lastMessage: {
                  oneOf: [
                    {
                      type: 'object',
                      properties: {
                        seq: { type: 'integer' },
                        kind: { type: 'string' },
                        ts: { type: 'string' },
                        content: { type: 'string' },
                      },
                      required: ['seq', 'kind', 'ts', 'content'],
                      additionalProperties: false,
                    },
                    { type: 'null' },
                  ],
                },
              },
              required: ['roleId', 'name', 'description', 'color', 'avatar', 'memberStatus', 'agentPreset', 'dispatchCount', 'lastMessage'],
              additionalProperties: false,
            },
          },
        },
        required: ['ok', 'room', 'locked', 'roster'],
        additionalProperties: false,
      },
      render: (_args, value) => textResult(value),
    },
    async execute(_args, exec) {
      const sessionId = leadSessionIdOf(exec);
      try {
        const summary = rosterSummary(openOrExplain(deps), sessionId);
        return jsonSafe({ ok: true, ...summary });
      } catch (error) {
        adaptError(error);
      }
    },
  };
}

function roomContextTool(deps: LeadToolsDeps): LeadToolDefinition {
  return {
    name: 'teamagents_room_context',
    description: '读取最近 N 条群消息恢复现场（你的上下文被压缩后先调它）。用法：limit 可选（缺省 20，上限 200）。',
    parameters: {
      type: 'object',
      properties: {
        limit: { type: 'integer', description: '返回的最近消息条数（缺省 20，上限 200）' },
      },
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          room: {
            type: 'object',
            properties: {
              sessionId: { type: 'string' },
              teamName: { oneOf: [{ type: 'string' }, { type: 'null' }] },
            },
            required: ['sessionId', 'teamName'],
            additionalProperties: false,
          },
          messages: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                seq: { type: 'integer' },
                kind: { type: 'string' },
                authorRoleId: { oneOf: [{ type: 'string' }, { type: 'null' }] },
                authorName: { type: 'string' },
                content: { type: 'string' },
                ts: { type: 'string' },
              },
              required: ['seq', 'kind', 'authorRoleId', 'authorName', 'content', 'ts'],
              additionalProperties: false,
            },
          },
        },
        required: ['ok', 'room', 'messages'],
        additionalProperties: false,
      },
      render: (_args, value) => textResult(value),
    },
    async execute(args, exec) {
      const sessionId = leadSessionIdOf(exec);
      const limit = (args as { limit?: unknown } | undefined)?.limit;
      if (limit !== undefined && (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > 200)) {
        toolError(
          `limit 必须是 1–200 的整数（收到 ${JSON.stringify(limit)}）。`,
          '省略 limit 用缺省 20；要更多就传 1–200 的整数。',
          '请求未被处理，数据未改动。',
        );
      }
      try {
        const context = roomContext(openOrExplain(deps), sessionId, limit ?? 20);
        return jsonSafe({ ok: true, ...context });
      } catch (error) {
        adaptError(error);
      }
    },
  };
}

/** 派发任务正文上限（防模型把整份文档灌进成员首 prompt；超限三段式自愈——与 post 同口径） */
const DISPATCH_TASK_MAX_CHARS = 8000;

function dispatchTool(deps: LeadToolsDeps): LeadToolDefinition {
  return {
    name: 'teamagents_dispatch',
    description:
      '把任务派发给群成员（首次派发会拉起该成员入群并收到章程+任务；成员空闲/出错时复用其会话追加任务——常驻成员跨轮复用，单任务成员只在本轮内复用、本轮结束退场）。用法：role 传名册角色名，task 传任务正文，context 可选补充上下文，writeScopes 可选声明本次会改的工作区相对写域（与其它 running 成员重叠时会给一行建议性提示，只提示不阻止）。',
    parameters: {
      type: 'object',
      properties: {
        role: { type: 'string', description: '名册里的角色名（不区分大小写，teamagents_roster 可查）' },
        task: { type: 'string', description: '派发的任务正文（拼进成员章程的任务段）' },
        context: { type: 'string', description: '可选补充上下文（拼进成员 prompt 的补充上下文段）' },
        writeScopes: {
          type: 'array',
          items: { type: 'string' },
          // 审查 M1：从 scopes.ts 的常量插值，避免「上限双真源」漂移
          maxItems: WRITE_SCOPE_LIMIT,
          description: `可选：本次派发声明的工作区相对写域（如 ["plugins/teamagents/src/tools.ts"]，≤${WRITE_SCOPE_LIMIT} 条、每条 ≤${WRITE_SCOPE_MAX_CHARS} 字符；拒绝绝对路径与 ..）。只用于与其它 running 成员的重叠建议性提示，不约束实际写入；省略 = 覆盖为空（不参与比较）。`,
        },
      },
      required: ['role', 'task'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          member: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              status: { type: 'string' },
              childSessionId: { type: 'string' },
            },
            required: ['name', 'status', 'childSessionId'],
            additionalProperties: false,
          },
          seq: { type: 'integer' },
          writeScopeNotice: {
            type: 'string',
            description: '可选：与其它 running 成员写域重叠时的建议性提示（只提示不阻止；无重叠/未声明时不带该键）',
          },
        },
        required: ['ok', 'member', 'seq'],
        additionalProperties: false,
      },
      render: (_args, value) => textResult(value),
    },
    async execute(args, exec) {
      const sessionId = leadSessionIdOf(exec);
      const input = (args as { role?: unknown; task?: unknown; context?: unknown; writeScopes?: unknown } | undefined) ?? {};
      const role = input.role;
      const task = input.task;
      const context = input.context;
      // M14 / D65：写域是可选数组，校验/规范化在服务层（直调方共用同一防线），这里原样透传。
      const writeScopes = input.writeScopes;
      if (typeof role !== 'string' || role.trim() === '') {
        toolError('role 必须是非空字符串。', 'role 传名册里的角色名（不区分大小写），例如 {"role":"Dev","task":"…"}；teamagents_roster 查看名册。', '请求未被处理，数据未改动。');
      }
      if (typeof task !== 'string' || task.trim() === '') {
        toolError('task 必须是非空字符串。', 'task 传要派发的任务正文；补充材料放可选的 context。', '请求未被处理，数据未改动。');
      }
      if (context !== undefined && typeof context !== 'string') {
        toolError('context 必须是字符串（可选字段）。', 'context 传补充上下文文本，或直接省略。', '请求未被处理，数据未改动。');
      }
      if (task.length > DISPATCH_TASK_MAX_CHARS) {
        toolError(
          `任务正文过长（${task.length} 字符，上限 ${DISPATCH_TASK_MAX_CHARS}）。`,
          '派发正文保持精炼（成员可自行读取文件）；超长内容落成文件后在 task 里给路径。',
          '请求未被处理，数据未改动。',
        );
      }
      if (context !== undefined && context.length > DISPATCH_TASK_MAX_CHARS) {
        toolError(
          `补充上下文过长（${context.length} 字符，上限 ${DISPATCH_TASK_MAX_CHARS}）。`,
          '补充上下文保持精炼；超长材料落成文件后在 context 里给路径。',
          '请求未被处理，数据未改动。',
        );
      }
      try {
        const result = await dispatchToMember(
          openOrExplain(deps),
          {
            sessionId,
            role,
            task,
            ...(context === undefined ? {} : { context }),
            // 未声明不传键（服务层归一成 []）——保留「省略」语义，便于服务层复用同一防线
            ...(writeScopes === undefined ? {} : { writeScopes: writeScopes as readonly string[] }),
            parent: exec.agent,
            signal: exec.signal,
          },
          dispatchDepsOf(deps),
        );
        return jsonSafe(result);
      } catch (error) {
        // M14 / D65：写域校验走 FieldValidationError（summary/hint 已含，state 在这里补）
        if (error instanceof FieldValidationError) {
          toolError(error.issue.summary, error.issue.hint, '请求未被处理，数据未改动。');
        }
        adaptError(error);
      }
    },
  };
}

/** dispatch/mention 共用的宿主能力组装（llm 每步解析：服务可选、best-effort） */
function dispatchDepsOf(deps: LeadToolsDeps): DispatchDeps {
  return {
    subagents: deps.subagents,
    gen: deps.gen,
    requestId: deps.requestId,
    ...(deps.resolveLlm === undefined ? {} : { llm: deps.resolveLlm() }),
    ...(deps.parentRoute === undefined ? {} : { parentRoute: deps.parentRoute }),
  };
}

// ---- 流程运行面（M28-3 / §6.2 teamagents_flow_run） -------------------------------------

/** 流程工具的五个动作（参数 enum 与 execute 的校验共用同一份；retry = v1.16 / W1） */
const FLOW_ACTIONS = ['status', 'start', 'decide', 'stop', 'retry'] as const;

type FlowAction = (typeof FLOW_ACTIONS)[number];

/**
 * §6.2 的错误码全集（引擎 FlowError 的 10 个码；`interrupt-unavailable` / `interrupt-failed`
 * 由本层预检/兜底产出，其余直接来自 {@link FlowError}）。
 * `branch-unknown` 仍在枚举里（§6.2 全集，schema 对内对外一致），但**实际不产出**：
 * 未知/空分支按契约走默认出口并给 `note`，不报错。
 */
const FLOW_ERROR_CODES: readonly FlowErrorCode[] = [
  'room-not-enabled',
  'not-flow-room',
  'graph-invalid',
  'run-active',
  'run-idle',
  'task-required',
  'run-not-waiting',
  'branch-unknown',
  'retry-unavailable',
  'interrupt-unavailable',
  'interrupt-failed',
];

/** start 的任务描述上限（§6.2：1..500 字；它也是状态条与结束播报里的任务名） */
export const FLOW_TASK_MAX_CHARS = 500;

/** decide 的原因上限（§6.2：≤200 字，只落播报，不进运行态） */
export const FLOW_REASON_MAX_CHARS = 200;

/** 失败回执（三段式；`code` 是 §6.2 错误码，summary/hint/state 三段都非空） */
interface FlowRunFailure {
  ok: false;
  action: FlowAction;
  error: { code: FlowErrorCode; summary: string; hint: string; state: string };
}

/** 成功回执（§6.2：`flow` 恒有；`note` 只在 decide 走了默认出口时出现；warnings = W2 预检提示） */
interface FlowRunSuccess {
  ok: true;
  action: FlowAction;
  flow: RoomFlowView;
  note?: string;
  warnings?: string[];
}

/** 一次中断失败（工具层据 code 决定回执码：通道缺失 = interrupt-unavailable，抛错 = interrupt-failed） */
interface FlowInterruptFailure {
  code: 'interrupt-unavailable' | 'interrupt-failed';
  error: unknown;
}

/**
 * 流程引擎的依赖组装（M28-3 / §6.2）：库 + 时钟 + 派发 + 中断，全部走既有实现——
 * 派发复用 `teamagents_dispatch` 同一条投递矩阵（dispatchToMember → deliverToMember），
 * 中断复用成员栏「停止」同一条通道（interrupt.ts）。
 * @param onInterruptFailure 中断失败（通道缺失 / 同步抛错）的记录点：引擎自己会吞掉这些错误
 *   （只落一条播报、不改控制流），工具层要在动作结束后如实回报 `interrupt-*`，所以留这个钩子。
 */
function flowDepsOf(db: SqlWriter, deps: LeadToolsDeps, onInterruptFailure?: (failure: FlowInterruptFailure) => void): FlowDeps {
  return {
    db,
    now: () => deps.gen.now(),
    dispatch: (input) =>
      dispatchToMember(
        db,
        {
          sessionId: input.roomId,
          role: input.roleName,
          task: input.task,
          parent: deps.leadAgentOf?.(input.roomId),
        },
        dispatchDepsOf(deps),
      ).then(() => undefined),
    interrupt: (input) => {
      // 通道缺失（组合退化）与调用抛错分开记：前者是 interrupt-unavailable、后者是 interrupt-failed
      if (typeof deps.subagents?.interrupt !== 'function') {
        const error = new Error('宿主 subagents 未提供 interrupt（读不到/发不出中断）');
        onInterruptFailure?.({ code: 'interrupt-unavailable', error });
        throw error;
      }
      try {
        interruptMember(db, { sessionId: input.roomId, roleId: input.roleId }, { gen: deps.gen, subagents: deps.subagents });
      } catch (error) {
        // member-not-stoppable / member-not-found 是幂等无害情形（成员本来就没在跑 / 已被重置），
        // 不当成中断失败上报；中断通道异常才是 `interrupt-failed`。
        if (error instanceof InterruptError && error.code !== 'interrupt-failed') return;
        onInterruptFailure?.({ code: 'interrupt-failed', error });
        throw error;
      }
    },
  };
}

/** 当前房间的流程运行态（status 动作；未开启 / 普通组各自三段式回执） */
function flowStatusOf(db: SqlWriter, sessionId: string, action: FlowAction): FlowRunSuccess | FlowRunFailure {
  const row = loadRoomFlowRow(db, sessionId);
  if (row === undefined) {
    return {
      ok: false,
      action,
      error: {
        code: 'room-not-enabled',
        summary: `会话 ${sessionId} 未开启 TeamAgents 群聊`,
        hint: `流程只能在已开启的房间上运行；先开启群聊（流程任务组或手选角色都可以），再 GET /teamagents/sessions/${sessionId} 确认状态。`,
        state: `会话 ${sessionId} 没有房间行（未开启）。`,
      },
    };
  }
  if (row.flowGraph === '') {
    return {
      ok: false,
      action,
      error: {
        code: 'not-flow-room',
        summary: '本房间是普通任务组，没有流程图',
        hint: '流程操作只对流程任务组（按 flow 组开房）可用；普通任务组直接 teamagents_dispatch 派发即可。',
        state: `房间 ${sessionId} 的流程快照为空（普通任务组）。`,
      },
    };
  }
  return { ok: true, action, flow: flowSnapshot(db, sessionId) };
}

/** FlowError → 失败回执（引擎三段式原样搬过来，不改文案） */
function flowFailureOf(action: FlowAction, error: FlowError): FlowRunFailure {
  const parts = describeFlowError(error);
  return { ok: false, action, error: { code: error.code, summary: parts.summary, hint: parts.hint, state: parts.state } };
}

/** 本层预检/兜底的三段式失败回执（code 走 §6.2 的固定枚举） */
function flowFailureCode(
  action: FlowAction,
  code: FlowErrorCode,
  summary: string,
  hint: string,
  state: string,
): FlowRunFailure {
  return { ok: false, action, error: { code, summary, hint, state } };
}

/** 回执成功分支：把引擎快照里的 `note` 提到回执顶层（§6.2：decide 走默认出口时的一句说明） */
function flowRunSuccess(action: FlowAction, snapshot: FlowSnapshot, warnings?: string[]): FlowRunSuccess {
  const { note, ...flow } = snapshot;
  const receipt: FlowRunSuccess = note === undefined ? { ok: true, action, flow } : { ok: true, action, flow, note };
  return warnings === undefined || warnings.length === 0 ? receipt : { ...receipt, warnings };
}

/**
 * 房间配置提示（W2）：preset 清单 best-effort 读取 + 快照差异；任何一步失败都不阻塞流程动作
 * （清单缺失/读取失败时仍给出快照差异提示，preset 存在性检查跳过）。
 */
async function flowWarningsOf(db: SqlWriter, sessionId: string, deps: LeadToolsDeps): Promise<string[]> {
  try {
    let catalog: RoomPresetCatalog | undefined;
    if (deps.listPresets !== undefined) {
      try {
        catalog = await deps.listPresets();
      } catch {
        catalog = undefined;
      }
    }
    return roomConfigWarnings(db, sessionId, catalog);
  } catch {
    return [];
  }
}

/**
 * 流程运行工具（M28-3 / §6.2）：Lead 在流程房间里 status / start / decide / stop。
 * 引擎（src/flow.ts，M28-2 已定稿）负责全部推进规则；本层只做参数归一、错误码三段式与
 * `interrupt-*` 两个工具侧码（引擎不预检宿主通道）。
 */
function flowRunTool(deps: LeadToolsDeps): LeadToolDefinition {
  return {
    name: 'teamagents_flow_run',
    description:
      '流程运行（仅流程任务组房间，Lead 专用）：status 看当前走到第几步/本步提示词/出口/各角色产出；start 开一轮（task = 本轮任务描述，1–500 字）；decide 在「等待分支」时选出口（branch 传出口的分支键或显示文案，未知/空会自动走默认出口并在 note 里说明）；stop 结束这一轮（在跑成员会被中断、未保留的会话被重置）；retry 在成员失败/对账失联导致的暂停后重派失败/未完成角色（不新建 run、不增加步数；结构损坏请 stop 后重新 start）。节点结算由成员完成事件自动推进（出边只有 1 条时自动走）；成员失败会让流程暂停并给出原因，不再静默跳过。用法：action 选 status/start/decide/stop/retry；start 带 task，decide 带 branch（reason 可选，只落群内播报）。',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: [...FLOW_ACTIONS], description: '动作：status 查看 / start 开始 / decide 选分支 / stop 结束 / retry 重派失败或未完成角色' },
        task: {
          type: 'string',
          description: 'start 必填：本轮任务描述（1–500 字，一句话说明这一轮要完成什么）；它也是状态条与结束播报里的任务名',
        },
        branch: {
          type: 'string',
          description:
            'decide 必填：要走的出口（当前节点的分支键或显示文案，status 回执的 branches 里可查）。未知/空 → 自动走默认出口，回执带 note 说明，不报错',
        },
        reason: { type: 'string', description: 'decide 可选：选择这条分支的原因（≤200 字，只落一条群内播报，不进运行态）' },
      },
      required: ['action'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean', description: 'true = 动作已生效；false = 未生效（看 error 的三段式）' },
          action: { type: 'string', enum: [...FLOW_ACTIONS] },
          flow: {
            type: 'object',
            description:
              '房间流程视图（§6.4）：{kind:"plain"} 或 {kind:"flow", groupName, graphOk, graphError, nodeId, nodeTitle, nodeIndex, nodeCount, nodeStatus, nodeStartedAt, startedAt, endedAt, endReason, nodePrompt, roles:[{roleId,name,keepSession,memberStatus}], branches:[{key,label,description,isDefault}], outputs:[{roleName,content,ts}], nodeOrder:[{id,title}], visitCounts, loopCount, pending, task}',
          },
          note: { type: 'string', description: 'decide 走到默认出口时的一句说明（未知/空分支不报错）' },
          warnings: {
            type: 'array',
            items: { type: 'string' },
            description: 'W2 配置预检提示（开房快照与当前角色/流程图不一致、角色绑定的 Agent preset 不存在/不可部署）；不阻塞动作，需要用户决定是否新开房间/修复 preset',
          },
          error: {
            type: 'object',
            properties: {
              code: { type: 'string', enum: [...FLOW_ERROR_CODES], description: '§6.2 错误码' },
              summary: { type: 'string', description: '错在哪' },
              hint: { type: 'string', description: '正确姿势' },
              state: { type: 'string', description: '当前状态（房间/流程/图）' },
            },
            required: ['code', 'summary', 'hint', 'state'],
            additionalProperties: false,
          },
        },
        required: ['ok'],
        additionalProperties: false,
      },
      render: (_args, value) => textResult(value),
    },
    async execute(args, exec) {
      const sessionId = leadSessionIdOf(exec);
      const input = (args as { action?: unknown; task?: unknown; branch?: unknown; reason?: unknown } | undefined) ?? {};
      const action = input.action;
      if (!(FLOW_ACTIONS as readonly unknown[]).includes(action)) {
        toolError(
          `未知 action ${typeof action === 'string' ? `「${action}」` : JSON.stringify(action) ?? '（未传）'}（可用：${FLOW_ACTIONS.join('、')}）。`,
          'action 选 status / start / decide / stop / retry：status 无参数；start 带 task；decide 带 branch（reason 可选）；stop / retry 无参数。',
          `会话 ${sessionId} 的流程状态未改动。`,
        );
      }
      const verb = action as FlowAction;
      const db = openOrExplain(deps);
      try {
        if (verb === 'status') {
          const receipt = flowStatusOf(db, sessionId, verb);
          if (!receipt.ok) return jsonSafe(receipt);
          const warnings = await flowWarningsOf(db, sessionId, deps);
          return jsonSafe(warnings.length === 0 ? receipt : { ...receipt, warnings });
        }
        if (verb === 'start') {
          const task = typeof input.task === 'string' ? input.task.trim() : '';
          if (task.length > FLOW_TASK_MAX_CHARS) {
            return jsonSafe(
              flowFailureCode(
                verb,
                'task-required',
                `task 过长（${task.length} 字，上限 ${FLOW_TASK_MAX_CHARS}）`,
                'task 是一句话的任务描述（它也是状态条与结束播报里的任务名）；更长的材料落成文件后在 task 里给路径。',
                '请求未被处理，流程未开始。',
              ),
            );
          }
          // 空 task 交给引擎（task-required 的三段式由引擎产出，文案不在本层复制）
          const snapshot = startFlow(flowDepsOf(db, deps), { roomId: sessionId, task });
          const warnings = await flowWarningsOf(db, sessionId, deps);
          return jsonSafe(flowRunSuccess(verb, snapshot, warnings));
        }
        if (verb === 'decide') {
          const branch = typeof input.branch === 'string' ? input.branch : '';
          // reason 只落播报：超长截断（不因为一句附注拒掉整个 decide）
          const reason = typeof input.reason === 'string' ? input.reason.trim().slice(0, FLOW_REASON_MAX_CHARS) : '';
          return jsonSafe(
            flowRunSuccess(verb, decideFlow(flowDepsOf(db, deps), { roomId: sessionId, branch, reason })),
          );
        }
        if (verb === 'retry') {
          const snapshot = retryFlow(flowDepsOf(db, deps), { roomId: sessionId });
          const warnings = await flowWarningsOf(db, sessionId, deps);
          return jsonSafe(flowRunSuccess(verb, snapshot, warnings));
        }
        // stop：先按「房间 / 模式」给出三段式（错误优先级与引擎一致）；中断通道只在
        // **确实有在跑成员可中断**时才预检（§6.2 interrupt-unavailable）——run 已结束 / 没有
        // 待结算成员时不该报中断不可用，交给 stopFlow 自然出 run-idle 或正常停止。
        const precheck = flowStatusOf(db, sessionId, verb);
        if (!precheck.ok) return jsonSafe(precheck);
        const run = readFlowState(db, sessionId);
        const pending = run === null || run.status === 'ended' ? 0 : run.pending.length;
        if (pending > 0 && typeof deps.subagents?.interrupt !== 'function') {
          return jsonSafe(
            flowFailureCode(
              verb,
              'interrupt-unavailable',
              '停止流程需要中断在跑成员，但当前宿主组合没有 subagents.interrupt',
              '重启 DSH（正常组合由插件 inject 声明保证 subagents 服务在位）；或先等成员自然结束再 stop。',
              `流程还有 ${pending} 名成员待结算，需要中断通道；请求未被处理，流程状态未改动。`,
            ),
          );
        }
        let interruptFailure: FlowInterruptFailure | undefined;
        const snapshot = stopFlow(
          flowDepsOf(db, deps, (failure) => {
            interruptFailure ??= failure;
          }),
          { roomId: sessionId },
        );
        if (interruptFailure !== undefined) {
          // 流程已收口（ended + 重置簿记），只是中断没证实——如实回报，别让 Lead 以为成员一定停了
          const detail =
            interruptFailure.error instanceof InterruptError
              ? interruptFailure.error.summary
              : interruptFailure.error instanceof Error
                ? interruptFailure.error.message
                : String(interruptFailure.error);
          return jsonSafe(
            flowFailureCode(
              verb,
              interruptFailure.code,
              `流程已停止，但中断成员失败：${detail}`,
              '流程状态已经收口（不会再推进），失败成员的子会话可能仍在运行——用成员栏「停止」逐个结束，或等它自然结束。',
              '流程已结束（endReason=stopped）；中断失败的成员见群内播报。',
            ),
          );
        }
        return jsonSafe(flowRunSuccess(verb, snapshot));
      } catch (error) {
        if (error instanceof FlowError) return jsonSafe(flowFailureOf(verb, error));
        adaptError(error);
      }
    },
  };
}

/** 取成员会话 id（mention 的身份锚点：exec.agent.id = room_members.child_session_id） */
function memberSessionIdOf(exec: ToolExec): string {
  const id = exec.agent?.id;
  if (typeof id !== 'string' || id === '') {
    toolError(
      '无法识别调用者会话：teamagents_mention 只能在 TeamAgents 房间的成员子代理里调用。',
      '这个工具只对房间成员可见；Lead 用 teamagents_dispatch 派发，用户用原生输入框 @ 成员。',
      '请求未被处理，数据未改动。',
    );
  }
  return id;
}

function mentionTool(deps: LeadToolsDeps): LeadToolDefinition {
  return {
    name: 'teamagents_mention',
    description:
      '成员之间交接：按角色名 @ 另一名成员（Host 中转投递，还没入群的会自动拉起），或 @Lead 让 Lead 决定下一步。用法：role 传名册角色名或 Lead，content 传交接正文。',
    parameters: {
      type: 'object',
      properties: {
        role: { type: 'string', description: '目标：名册里的角色名（不区分大小写）或 Lead' },
        content: { type: 'string', description: '交接正文：要交给对方的具体下一步' },
      },
      required: ['role', 'content'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          target: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              kind: { type: 'string' },
            },
            required: ['name', 'kind'],
            additionalProperties: false,
          },
          memberStatus: { oneOf: [{ type: 'string' }, { type: 'null' }] },
          seq: { oneOf: [{ type: 'integer' }, { type: 'null' }] },
        },
        required: ['ok', 'target', 'memberStatus', 'seq'],
        additionalProperties: false,
      },
      render: (_args, value) => textResult(value),
    },
    async execute(args, exec) {
      const callerSessionId = memberSessionIdOf(exec);
      const input = (args as { role?: unknown; content?: unknown } | undefined) ?? {};
      const role = input.role;
      const content = input.content;
      if (typeof role !== 'string' || role.trim() === '') {
        toolError('role 必须是非空字符串。', 'role 传名册里的角色名（不区分大小写）或 Lead，例如 {"role":"Reviewer","content":"请审查这段实现"}；不能 @所有人。', '请求未被处理，数据未改动。');
      }
      if (typeof content !== 'string' || content.trim() === '') {
        toolError('content 必须是非空字符串。', 'content 传要交给对方的具体下一步；只有确知该谁接手时才 @。', '请求未被处理，数据未改动。');
      }
      try {
        const result = await mentionInRoom(
          openOrExplain(deps),
          {
            callerSessionId,
            caller: exec.agent,
            role,
            content,
            ...(exec.signal === undefined ? {} : { signal: exec.signal }),
          },
          {
            delivery: dispatchDepsOf(deps),
            leadAgentOf: deps.leadAgentOf ?? (() => undefined),
          },
        );
        return jsonSafe(result);
      } catch (error) {
        adaptError(error);
      }
    },
  };
}

function resetTeamTool(deps: LeadToolsDeps): LeadToolDefinition {
  return {
    name: 'teamagents_reset_team',
    description:
      '重置团队（阶段边界）：把每个已激活过的成员的子会话簿记清空——状态回「已重置（还未激活）」、下一轮 @/派发拉起全新子代理；在跑的会被中断。名册、群聊历史与产物目录不动。用法：无参数。',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          cleared: { type: 'integer', description: '被重置的成员数（已激活过的成员）' },
          interrupted: { type: 'integer', description: '其中在跑被中断的数量' },
          systemSeq: { type: 'integer', description: '收尾 system 播报的房内 seq' },
        },
        required: ['ok', 'cleared', 'interrupted', 'systemSeq'],
        additionalProperties: false,
      },
      render: (_args, value) => textResult(value),
    },
    async execute(_args, exec) {
      const sessionId = leadSessionIdOf(exec);
      try {
        return jsonSafe(
          resetTeam(openOrExplain(deps), sessionId, { gen: deps.gen, subagents: deps.subagents }),
        );
      } catch (error) {
        adaptError(error);
      }
    },
  };
}

/**
 * 对账工具的一段人话结论（M14 / D63）：ok 说清纠正了什么 / 没有可纠正的；unavailable
 * 说清为什么 + 状态保持原样（不假装成功、也不把不可用升级成工具错误）。
 * M28-3（§6.6）→ v1.16 / W1：流程房间报「按失败处理 N 个成员」——pending 里已 ended / 失联的
 * 成员由引擎记为失败并让流程暂停（不再静默当成功推进），notice 提示 `flow_run retry` 恢复。
 */
function reconcileNotice(result: ReconcileResult, flowPaused: boolean): string {
  const failed = result.failedFlowMembers;
  const flowPart =
    failed === 0
      ? ''
      : flowPaused
        ? `；流程侧把 ${failed} 个失联/已结束成员按失败处理：流程已暂停，可调用 teamagents_flow_run({action:"retry"}) 重派失败/未完成角色`
        : `；流程侧把 ${failed} 个失联/已结束成员按失败处理：还有在跑成员，它们结算后流程会暂停，再用 teamagents_flow_run({action:"retry"}) 重派`;
  if (result.status === 'unavailable') {
    return `对账暂不可用：${result.reason}；成员状态按旧记录保持原样（未做任何改动）。`;
  }
  if (result.correctedMembers === 0) {
    return `对账完成：没有发现卡在运行态但实际已结束的成员${flowPart}。`;
  }
  return `对账完成：把 ${result.correctedMembers} 名成员（${result.correctedMemberNames.join('、')}）按结束处理${flowPart}。${
    failed === 0 ? '可继续派发。' : ''
  }`;
}

function reconcileTool(deps: LeadToolsDeps): LeadToolDefinition {
  return {
    name: 'teamagents_reconcile',
    description:
      '活性对账（怀疑卡死时主动调）：用宿主子会话目录核对成员是否真的还在运行——漏结束事件卡在「工作中」的成员会按结束处理（一律回空闲：会话仍可复用）并播报；流程房间里待结算但已结束/失联的成员按失败处理，流程会暂停（不会静默推进），可再用 teamagents_flow_run({action:"retry"}) 重派。用法：无参数。ok=false 表示对账未跑通（状态未变）。',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean', description: 'true=对账已跑通；false=对账未跑通（unavailable，成员状态未变）' },
          status: { type: 'string', enum: ['ok', 'unavailable'], description: 'ok=对账已执行；unavailable=列举不可用（服务缺失/超时/抛错），本次零写入' },
          correctedMembers: { type: 'integer', description: '被纠正的成员行数（置回空闲）' },
          settledFlowMembers: {
            type: 'integer',
            description: '流程房间里按成功/普通结算处理的成员数（v1.16 起对账不再把 pending 成员当成功结算，保留字段兼容，正常恒 0）',
          },
          failedFlowMembers: {
            type: 'integer',
            description: '流程房间里被对账按失败处理的成员数（flow_run.pending 中已 ended / 失联的成员；0 = 没有卡住的节点）',
          },
          unavailable: { type: 'boolean', description: 'true=对账不可用，成员状态保持原样（未做任何改动）' },
          notice: { type: 'string', description: '人话结论：纠正了什么、按流程结算了几个或为什么不可用；不可用时状态仍按旧记录' },
        },
        required: ['ok', 'status', 'correctedMembers', 'settledFlowMembers', 'failedFlowMembers', 'unavailable', 'notice'],
        additionalProperties: false,
      },
      render: (_args, value) => textResult(value),
    },
    async execute(_args, exec) {
      const sessionId = leadSessionIdOf(exec);
      // 库不可用由 openOrExplain 直接给出可自愈三段式；其余失败走 adaptError
      const db = openOrExplain(deps);
      try {
        // execute 二次校验调用者（§10 纪律）：对账对未开启会话没有意义，必须三段式而不是空结果
        if (!roomExists(db, sessionId)) {
          throw new RoomError(
            'room-not-enabled',
            sessionId,
            `会话 ${sessionId} 未开启 TeamAgents 群聊`,
            `只有已开启 TeamAgents 群聊的房间才有成员可对账；GET /teamagents/sessions/${sessionId} 确认状态，或先 enable 房间。`,
          );
        }
        const result = await reconcileRoom(
          // M28-3（§6.6）：流程结算兜底要能在跑完节点后继续派发，能力与 flow_run 工具同源
          { openDb: () => db, gen: deps.gen, subagents: deps.subagents, flow: flowDepsOf(db, deps) },
          sessionId,
          { ...(exec.signal === undefined ? {} : { signal: exec.signal }) },
        );
        const flow = readFlowState(db, sessionId);
        return jsonSafe({
          // ok 是模型的首要信号（M6 裁决）：对账不可用 = 未跑通 → false，配合 unavailable/notice
          // 说明「状态未变」。宁可保守，避免模型把 ok:true 当成功而忽略 notice。
          ok: result.status === 'ok',
          status: result.status,
          correctedMembers: result.correctedMembers,
          settledFlowMembers: result.settledFlowMembers,
          failedFlowMembers: result.failedFlowMembers,
          unavailable: result.status === 'unavailable',
          notice: reconcileNotice(result, flow?.status === 'paused'),
        });
      } catch (error) {
        adaptError(error);
      }
    },
  };
}

/** 工具返回值必须可无损 JSON 化（undefined 字段会被宿主序列化拒绝，统一过一遍） */
function jsonSafe<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
