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
import { describeMentionError, MentionError, mentionInRoom } from './mention.js';
import { reconcileRoom, type ReconcileResult } from './reconcile.js';
import {
  PipelineApiError,
  buildPipelineStatusPayload,
  controlPipeline,
  createPipelineForRoom,
  describePipelineApiError,
  describePipelineDataError,
  resetTeam,
} from './pipeline-api.js';
import type { PipelineDeps } from './pipeline.js';
import { PipelineDataError, ROOM_TASK_LIMIT } from './pipeline-tasks.js';
import { WRITE_SCOPE_LIMIT, WRITE_SCOPE_MAX_CHARS } from './scopes.js';
import {
  isRoomMemberSession,
  loadMemberRoomByChildSession,
  loadRoomFlow,
  RoomError,
  describeRoomError,
  postLeadMessage,
  roomContext,
  rosterSummary,
  roomExists,
} from './rooms.js';
import { approvePlan, endLoop, LoopError, startLoop } from './loop.js';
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
  /** M12：流水线诊断日志（宿主 ctx.logger；缺省静默） */
  logger?: { warn?: (message: string) => void };
  /**
   * M12：流水线定义变化（create/teardown）后重挂 Lead 章程——章程里的「N 阶段 / M 任务」
   * 摘要在挂载时渲染，不刷新会一直缺失（Host 传 attachToLiveAgent；测试给 spy）。
   */
  refreshCharter?: (sessionId: string) => void;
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
    mentionTool(deps),
    loopTool(deps),
    planApproveTool(deps),
    pipelineCreateTool(deps),
    pipelineStatusTool(deps),
    pipelineControlTool(deps),
    resetTeamTool(deps),
    reconcileTool(deps),
  ].map((definition) =>
    ctx.tools.register(definition, {
      when:
        definition.name === 'teamagents_mention' || definition.name === 'teamagents_plan_approve'
          ? whenMember
          : when,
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
                // M8/D29；M24/D80：成员会话策略（resident 常驻 / task 单任务），房间内按 enable 快照固化
                lifecycle: {
                  type: 'string',
                  enum: ['resident', 'task'],
                  description: '成员会话策略：resident 常驻（跨轮复用会话），task 单任务（本轮任务内复用会话，本轮结束退场）',
                },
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
              required: ['roleId', 'name', 'description', 'color', 'avatar', 'memberStatus', 'lifecycle', 'agentPreset', 'dispatchCount', 'lastMessage'],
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

/**
 * 流水线工具共用的宿主能力组装（T2 状态机 deps；工具层补 Lead 回退、logger 与库不可用诊断）。
 * `openDb` 包一层：Host 的 `DatabaseUnavailableError` 在服务层是普通异常，直接落泛化「插件
 * 内部错误」会误导模型；这里按既有 `openOrExplain` 口径转成可自愈的数据库三段式（M6）。
 */
function pipelineDepsOf(deps: LeadToolsDeps): PipelineDeps {
  return {
    openDb: () => {
      try {
        return deps.openDb();
      } catch (error) {
        throw new PipelineApiError(
          'db-unavailable',
          'TeamAgents 数据库暂不可用。',
          '稍后重试；若持续失败，检查数据目录权限或升级 TeamAgents 插件后重启 DSH。',
          describeOpenError((error as { cause?: unknown } | null)?.cause ?? error),
        );
      }
    },
    gen: deps.gen,
    subagents: deps.subagents,
    requestId: deps.requestId,
    ...(deps.resolveLlm === undefined ? {} : { llm: deps.resolveLlm() }),
    ...(deps.parentRoute === undefined ? {} : { parentRoute: deps.parentRoute }),
    leadAgentOf: deps.leadAgentOf ?? (() => undefined),
    ...(deps.logger === undefined ? {} : { logger: deps.logger }),
  };
}

/**
 * 流水线工具的错误出口：**永不抛未受控异常**（设计 §10 纪律）——可预期失败拼三段式后抛，
 * 未知异常也兜底成三段式（提示先查 status 确认台账），不把原始栈丢给模型。
 */
function adaptPipelineError(error: unknown): never {
  if (error instanceof PipelineApiError) {
    const parts = describePipelineApiError(error);
    toolError(parts.summary, parts.hint, parts.state);
  }
  if (error instanceof PipelineDataError) {
    const parts = describePipelineDataError(error);
    toolError(parts.summary, parts.hint, parts.state);
  }
  if (error instanceof FieldValidationError) {
    toolError(error.issue.summary, error.issue.hint, '请求未被处理，流水线未创建。');
  }
  if (error instanceof RoomError || error instanceof DispatchError) {
    adaptError(error);
  }
  toolError(
    '流水线操作失败：插件内部错误。',
    '这是插件缺陷或宿主服务异常，不是你的调用姿势问题；稍后重试，若持续失败请反馈插件维护者。',
    '请求未完成；台账可能已部分更新，先用 teamagents_pipeline_status 确认当前状态再操作。',
  );
}

/** 阶段定义的模型可见参数（create 的 stages[] 项） */
const PIPELINE_STAGE_PARAMETERS = {
  type: 'object',
  properties: {
    id: { type: 'string', description: '阶段 id：小写字母开头，只能含小写字母/数字/下划线，≤16 字符，例如 dev / review_2' },
    role: { type: 'string', description: '名册里的角色名（不区分大小写）；task 角色每阶段新会话，resident 角色粘滞复用' },
    kind: { type: 'string', enum: ['work', 'gate'], description: 'work=执行段（完成即过）；gate=门禁段（末行写 PIPELINE_VERDICT: pass/fail）' },
    failTo: { type: 'string', description: 'gate 失败回退的 work 段 id（可选；省略=首个 work 段）' },
  },
  required: ['id', 'role', 'kind'],
  additionalProperties: false,
} as const;

/** 阶段行的输出 schema（GET/status 共用） */
const PIPELINE_STAGE_VIEW_SCHEMA = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    role: { type: 'string' },
    kind: { type: 'string', enum: ['work', 'gate'] },
    fresh: { type: 'boolean', description: 'true=该角色下一次派发会拉起新子会话；false=会复用已有会话（由成员行是否还有可复用 child 派生，不是角色属性）' },
    failTo: { oneOf: [{ type: 'string' }, { type: 'null' }] },
  },
  required: ['id', 'role', 'kind', 'fresh', 'failTo'],
  additionalProperties: false,
} as const;

/** 任务行的输出 schema（GET/status 共用） */
const PIPELINE_TASK_VIEW_SCHEMA = {
  type: 'object',
  properties: {
    taskId: { type: 'string' },
    seq: { type: 'integer' },
    title: { type: 'string' },
    stage: { type: 'string' },
    stageStatus: { type: 'string', enum: ['pending', 'running', 'passed', 'failed', 'error', 'aborted'] },
    attempts: { type: 'integer' },
    status: { type: 'string', enum: ['queued', 'active', 'passed', 'failed', 'cancelled'] },
    artifactCount: { type: 'integer' },
    handoffFirstLine: { type: 'string', description: '最近阶段结论首个非空行（≤80 字符；空= ""）' },
    degraded: { type: 'boolean', description: '结算降级：有结论摘要但档案没落盘（结论全文只在群聊可见）' },
    degradedReason: { type: 'string', enum: ['handoff-archive-failed'], description: '仅 degraded=true 时出现：降级原因' },
  },
  // M14-3 修复轮 2：degraded 是每条任务行都有的字段（恒在）→ 进 required；
  // degradedReason 仅 degraded=true 时出现，保持可选。
  required: ['taskId', 'seq', 'title', 'stage', 'stageStatus', 'attempts', 'status', 'artifactCount', 'handoffFirstLine', 'degraded'],
  additionalProperties: false,
} as const;

function pipelineCreateTool(deps: LeadToolsDeps): LeadToolDefinition {
  return {
    name: 'teamagents_pipeline_create',
    description:
      '声明开发流水线并一次建好任务队列（首任务立即开始，autoAdvance=true 时首个阶段在本次调用内派发给对应成员；autoAdvance=false 时首阶段保持 pending 等 pipeline_control advance）。用法：stages 传 1–6 个阶段（首段必须 work），tasks 传 1–50 条任务。',
    parameters: {
      type: 'object',
      properties: {
        stages: {
          type: 'array',
          items: PIPELINE_STAGE_PARAMETERS,
          description: '阶段定义（有序即执行顺序，1–6 段，首段必须 work）',
        },
        tasks: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              title: { type: 'string', description: '任务标题（非空，≤80 字符；进度条与简报里显示）' },
              detail: { type: 'string', description: '任务详情/验收口径（可选，≤4000 字符且 ≤30 行）' },
            },
            required: ['title'],
            additionalProperties: false,
          },
          description: '任务清单（按数组顺序执行，1–50 条；首条立即激活）',
        },
        autoAdvance: { type: 'boolean', description: '是否自动推进（缺省 true；false=manual，由 pipeline_control advance 逐段驱动）' },
        maxAttempts: { type: 'integer', description: '门禁失败回退重做的轮数上限（1–5，缺省 3）' },
      },
      required: ['stages', 'tasks'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          stages: { type: 'integer' },
          tasks: { type: 'integer' },
          pipelineStatus: { type: 'string', enum: ['running', 'paused'] },
          activeTask: {
            type: 'object',
            properties: {
              taskId: { type: 'string' },
              seq: { type: 'integer' },
              title: { type: 'string' },
              stage: { type: 'string' },
              stageStatus: { type: 'string', enum: ['pending', 'running', 'passed', 'failed', 'error', 'aborted'] },
              status: { type: 'string', enum: ['queued', 'active', 'passed', 'failed', 'cancelled'] },
            },
            required: ['taskId', 'seq', 'title', 'stage', 'stageStatus', 'status'],
            additionalProperties: false,
          },
          dispatched: {
            type: 'boolean',
            description: '首阶段是否已在本次调用内派发（autoAdvance=false 的 manual 模式为 false，等 pipeline_control advance；容量满时也为 false）',
          },
          dispatchReason: {
            type: 'string',
            description:
              '未派发时的原因（manual-mode = 等 Lead advance；subagent-limit = 容量满，稍后事件自动重派；task-changed = 派发窗口内任务被取消/推进，子会话已拉起但不计入台账）',
          },
        },
        required: ['ok', 'stages', 'tasks', 'pipelineStatus', 'activeTask'],
        additionalProperties: false,
      },
      render: (_args, value) => textResult(value),
    },
    async execute(args, exec) {
      const sessionId = leadSessionIdOf(exec);
      try {
        const result = await createPipelineForRoom(pipelineDepsOf(deps), {
          roomId: sessionId,
          body: args,
          ...(exec.agent === undefined ? {} : { parent: exec.agent }),
          ...(exec.signal === undefined ? {} : { signal: exec.signal }),
        });
        deps.refreshCharter?.(sessionId);
        return jsonSafe(result);
      } catch (error) {
        adaptPipelineError(error);
      }
    },
  };
}

/**
 * teamagents_pipeline_status 的「已声明流水线」形状（M14-3 修复轮 2）：`taskCount` / `taskLimit` /
 * `tasks[].degraded` 是每条已声明结果都有的字段 → 收进 required（`degradedReason`/`degradedHint`
 * 仍可选）。未声明流水线只有 `{enabled:false}`（M12 契约），故外面套 oneOf 两个互斥分支：
 * 静态 required 无法表达「仅 enabled=true 时这些键恒在」，oneOf 是宿主支持子集内的正解。
 */
const PIPELINE_STATUS_PAYLOAD_SCHEMA = {
  type: 'object',
  properties: {
    enabled: { type: 'boolean', description: '本房间是否已声明流水线（false 时只有这一个键）' },
    pipeline: {
      type: 'object',
      properties: {
        stages: { type: 'array', items: PIPELINE_STAGE_VIEW_SCHEMA },
        autoAdvance: { type: 'boolean' },
        maxAttempts: { type: 'integer' },
      },
      required: ['stages', 'autoAdvance', 'maxAttempts'],
      additionalProperties: false,
    },
    pipelineStatus: { type: 'string', enum: ['running', 'paused'] },
    progress: {
      type: 'object',
      properties: {
        total: { type: 'integer' },
        done: { type: 'integer' },
        activeSeq: { oneOf: [{ type: 'integer' }, { type: 'null' }] },
      },
      required: ['total', 'done', 'activeSeq'],
      additionalProperties: false,
    },
    tasks: { type: 'array', items: PIPELINE_TASK_VIEW_SCHEMA },
    activeHandoff: { type: 'string', description: 'active 任务的交接摘要（handoff 前 ≤10 行；无 active = ""）' },
    taskCount: { type: 'integer', description: '任务板实际行数（含已完成/已取消的历史行；不自动裁剪）' },
    taskLimit: {
      type: 'integer',
      // 审查 M1：从 pipeline-tasks 的 ROOM_TASK_LIMIT 插值，避免「上限双真源」漂移
      description: `任务板行数上限（当前 ${ROOM_TASK_LIMIT}；超限时 pipeline_create 三段式拒绝）`,
    },
    degradedHint: { type: 'string', description: '仅当存在 degraded 任务时出现的一行提示：结论只在群聊可见、档案缺失' },
  },
  required: ['enabled', 'taskCount', 'taskLimit'],
  additionalProperties: false,
} as const;

/** teamagents_pipeline_status 的 output schema：未声明（单键）与已声明（完整形状）两个互斥分支 */
const PIPELINE_STATUS_OUTPUT_SCHEMA = {
  oneOf: [
    {
      type: 'object',
      properties: {
        enabled: { type: 'boolean', enum: [false], description: '本房间未声明流水线（false 时只有这一个键）' },
      },
      required: ['enabled'],
      additionalProperties: false,
    },
    PIPELINE_STATUS_PAYLOAD_SCHEMA,
  ],
} as const;

function pipelineStatusTool(deps: LeadToolsDeps): LeadToolDefinition {
  return {
    name: 'teamagents_pipeline_status',
    description:
      '查看开发流水线台账：阶段定义 + 闸门状态 + 任务表（阶段/状态/轮次/产物数）+ active 任务交接摘要。用法：无参数。',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    output: {
      schema: PIPELINE_STATUS_OUTPUT_SCHEMA,
      render: (_args, value) => textResult(value),
    },
    async execute(_args, exec) {
      const sessionId = leadSessionIdOf(exec);
      // 库不可用由 openOrExplain 直接给出可自愈三段式（落在 try 外，避免被兜底映射覆盖）
      const db = openOrExplain(deps);
      try {
        // execute 二次校验调用者（§10 纪律）：status 读投影对未开启会话返回 {enabled:false}，
        // 「不是房间 Lead」必须走三段式而不是伪装成「未声明流水线」。
        if (!roomExists(db, sessionId)) {
          throw new RoomError(
            'room-not-enabled',
            sessionId,
            `会话 ${sessionId} 未开启 TeamAgents 群聊`,
            `只有已开启 TeamAgents 群聊的房间才有开发流水线；GET /teamagents/sessions/${sessionId} 确认状态，或先 enable 房间。`,
          );
        }
        return jsonSafe(buildPipelineStatusPayload(db, sessionId));
      } catch (error) {
        adaptPipelineError(error);
      }
    },
  };
}

function pipelineControlTool(deps: LeadToolsDeps): LeadToolDefinition {
  return {
    name: 'teamagents_pipeline_control',
    description:
      '控制开发流水线队列：暂停/继续、跳过/重试任务、给 sticky 阶段换新会话、manual 模式推进、拆除流水线。用法：action 传动作，skip/retry/rebuild 还要 taskId。',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['pause', 'resume', 'skip', 'retry', 'rebuild', 'advance', 'teardown'],
          description:
            'pause=暂停（不打断在跑阶段）；resume=继续；skip=取消任务继续下一条；retry=重跑/重开当前阶段；rebuild=sticky 阶段换新会话；advance=manual 模式推进；teardown=拆除流水线（需 confirm）',
        },
        taskId: { type: 'string', description: 'skip/retry/rebuild 必填：pipeline_status 的 tasks[].taskId' },
        confirm: { type: 'boolean', description: 'teardown 必填 true（确认拆除）' },
      },
      required: ['action'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          action: { type: 'string', enum: ['pause', 'resume', 'skip', 'retry', 'rebuild', 'advance', 'teardown'] },
          pipelineStatus: { type: 'string', enum: ['running', 'paused'] },
          task: {
            type: 'object',
            properties: {
              taskId: { type: 'string' },
              seq: { type: 'integer' },
              stage: { type: 'string' },
              stageStatus: { type: 'string', enum: ['pending', 'running', 'passed', 'failed', 'error', 'aborted'] },
              status: { type: 'string', enum: ['queued', 'active', 'passed', 'failed', 'cancelled'] },
            },
            required: ['taskId', 'seq', 'stage', 'stageStatus', 'status'],
            additionalProperties: false,
          },
          removedTasks: { type: 'integer', description: 'teardown 删除的任务行数' },
          dispatched: { type: 'boolean', description: 'advance 专用：本次是否真的派发（Lead 离线/容量满/在飞时为 false）' },
          dispatchReason: {
            type: 'string',
            description:
              'advance 未派发时的原因（lead-offline/subagent-limit/inflight/task-not-pending/task-changed = 派发窗口内任务被取消或推进，子会话已拉起但不计入台账）',
          },
        },
        required: ['ok', 'action', 'pipelineStatus'],
        additionalProperties: false,
      },
      render: (_args, value) => textResult(value),
    },
    async execute(args, exec) {
      const sessionId = leadSessionIdOf(exec);
      try {
        const result = await controlPipeline(pipelineDepsOf(deps), {
          roomId: sessionId,
          body: args,
          ...(exec.agent === undefined ? {} : { parent: exec.agent }),
        });
        // 定义/任务行被拆除后 Lead 章程的流水线段要跟着消失（幂等重挂）
        if (result.action === 'teardown') deps.refreshCharter?.(sessionId);
        return jsonSafe(result);
      } catch (error) {
        adaptPipelineError(error);
      }
    },
  };
}

/**
 * 开发循环工具（M26 / D83）：status / start / end。
 * 循环 = 一个任务；循环内 Lead 自由派发（顺序由 Lead 决定），本工具只管边界与重置。
 */
function loopTool(deps: LeadToolsDeps): LeadToolDefinition {
  return {
    name: 'teamagents_loop',
    description:
      '开发循环（M26）：status 查看流程与循环状态；start 进入循环（一个任务一轮，需流程已启用；要求审阅时须先有任务规划签发的批准）；end 结束循环并重置流程角色（在跑的先中断）。循环内用 teamagents_dispatch 自由派发——谁先谁后、回退给谁由你按问题决定。用法：action 传 status / start（配 task）/ end（可选 verdict 与 summary）。',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['status', 'start', 'end'], description: 'status 查看 / start 进入循环 / end 结束循环' },
        task: { type: 'string', description: 'start 必填：当前循环的任务标识（标题或编号，例如「T5 Web 控制台」）' },
        verdict: { type: 'string', enum: ['done', 'failed'], description: 'end 可选：本轮是否完成（缺省 done）' },
        summary: { type: 'string', description: 'end 可选：一句话结论（进 system 播报，便于事后回溯）' },
      },
      required: ['action'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          action: { type: 'string' },
          flow: {
            type: 'object',
            properties: {
              enabled: { type: 'boolean' },
              roles: { type: 'array', items: { type: 'string' } },
              requireReview: { type: 'boolean' },
              loopState: { type: 'string', enum: ['idle', 'active'] },
              loopTask: { type: 'string' },
              approvedTasks: { type: 'array', items: { type: 'string' } },
              consumedTasks: { type: 'array', items: { type: 'string' } },
            },
            required: ['enabled', 'roles', 'requireReview', 'loopState', 'loopTask', 'approvedTasks', 'consumedTasks'],
            additionalProperties: false,
          },
          task: { type: 'string' },
          reset: { type: 'integer' },
          interrupted: { type: 'integer' },
        },
        required: ['ok', 'action'],
        additionalProperties: false,
      },
      render: (_args, value) => textResult(value),
    },
    async execute(args, exec) {
      const sessionId = leadSessionIdOf(exec);
      const input = argsOf(args);
      const action = input.action;
      if (action !== 'status' && action !== 'start' && action !== 'end') {
        toolError('teamagents_loop 的 action 必须是 status / start / end', 'action 传 status（看状态）、start（进入循环）或 end（结束循环）。', '请求未被处理，数据未改动。');
      }
      const db = openOrExplain(deps);
      try {
        if (action === 'status') {
          const flow = loadRoomFlow(db, sessionId);
          if (flow === undefined) {
            toolError(`会话 ${sessionId} 未开启 TeamAgents 群聊`, '只有已开启的房间才有流程与循环状态。', '请求未被处理，数据未改动。');
          }
          return jsonSafe({
            ok: true,
            action,
            flow: {
              enabled: flow.enabled,
              roles: flow.roles,
              requireReview: flow.requireReview,
              loopState: flow.loopState,
              loopTask: flow.loopTask,
              approvedTasks: flow.planReview?.tasks ?? [],
              consumedTasks: flow.planReview?.consumed ?? [],
            },
          });
        }
        if (action === 'start') {
          const task = typeof input.task === 'string' ? input.task : '';
          const started = startLoop(db, { roomId: sessionId, task, gen: deps.gen });
          return jsonSafe({ ok: true, action, task: started.task, flow: loopFlowView(db, sessionId) });
        }
        const verdict = input.verdict === 'failed' ? 'failed' : 'done';
        const summary = typeof input.summary === 'string' ? input.summary : undefined;
        const ended = endLoop(db, { gen: deps.gen, subagents: deps.subagents }, {
          roomId: sessionId,
          verdict,
          ...(summary === undefined ? {} : { summary }),
        });
        return jsonSafe({ ok: true, action, reset: ended.reset, interrupted: ended.interrupted, flow: loopFlowView(db, sessionId) });
      } catch (error) {
        if (error instanceof LoopError) toolError(error.summary, error.hint, error.state);
        throw error;
      }
    },
  };
}

/** loop 回执里的 flow 视图（集中一处，避免每个分支重复拼） */
function loopFlowView(db: SqlWriter, sessionId: string): Record<string, unknown> {
  const flow = loadRoomFlow(db, sessionId);
  if (flow === undefined) {
    return { enabled: false, roles: [], requireReview: false, loopState: 'idle', loopTask: '', approvedTasks: [], consumedTasks: [] };
  }
  return {
    enabled: flow.enabled,
    roles: flow.roles,
    requireReview: flow.requireReview,
    loopState: flow.loopState,
    loopTask: flow.loopTask,
    approvedTasks: flow.planReview?.tasks ?? [],
    consumedTasks: flow.planReview?.consumed ?? [],
  };
}

/** 方案审阅批准只允许「任务规划」签发（M26 / D84） */
const PLAN_APPROVER_ROLE = '任务规划';

/**
 * 方案审阅批准工具（M26 / D84）：成员可见，但只有「任务规划」能签发；Lead 不能代写。
 * 批准覆盖任务清单，`loop_start` 逐个消费。
 */
function planApproveTool(deps: LeadToolsDeps): LeadToolDefinition {
  return {
    name: 'teamagents_plan_approve',
    description:
      '方案审阅批准（M26）：只有「任务规划」能调用。审阅总方案与任务拆分后，把方案路径与本批任务清单写进房间；Lead 的 teamagents_loop action:start 会消费它。用法：planPath 传方案路径，tasks 传本批任务清单。',
    parameters: {
      type: 'object',
      properties: {
        planPath: { type: 'string', description: '方案文件路径（绝对路径或仓库相对路径），用于审计与回溯' },
        tasks: { type: 'array', items: { type: 'string' }, description: '本批任务清单（标题或编号，与 loop_start 的 task 一致）' },
        note: { type: 'string', description: '可选：一句话审阅结论' },
      },
      required: ['planPath', 'tasks'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          planPath: { type: 'string' },
          tasks: { type: 'array', items: { type: 'string' } },
          approvedAt: { type: 'string' },
        },
        required: ['ok', 'planPath', 'tasks', 'approvedAt'],
        additionalProperties: false,
      },
      render: (_args, value) => textResult(value),
    },
    async execute(args, exec) {
      const callerId = typeof exec.agent?.id === 'string' ? exec.agent.id : '';
      if (callerId === '') toolError('无法识别调用者会话', '本工具只能在房间成员子会话里调用。', '请求未被处理，数据未改动。');
      const db = openOrExplain(deps);
      const found = loadMemberRoomByChildSession(db, callerId);
      if (found === undefined) {
        toolError('只有房间成员能签发方案审阅批准', '在房间群聊里由成员子代理调用；Lead 不能代写批准。', '请求未被处理，数据未改动。');
      }
      if (found.member.name !== PLAN_APPROVER_ROLE) {
        toolError(
          `只有「${PLAN_APPROVER_ROLE}」能签发方案审阅批准（当前调用者是「${found.member.name}」）`,
          '让任务规划审阅方案后自行调用；其他角色把审阅意见报给 Lead，由 Lead 转给任务规划。',
          `房间 ${found.room.sessionId} 的名册与流程状态可用 teamagents_loop action:status 查看。`,
        );
      }
      const input = argsOf(args);
      const planPath = typeof input.planPath === 'string' ? input.planPath : '';
      const tasks = Array.isArray(input.tasks)
        ? input.tasks.filter((task): task is string => typeof task === 'string')
        : [];
      try {
        const result = approvePlan(db, {
          roomId: found.room.sessionId,
          planPath,
          tasks,
          approvedBy: found.member.name,
          gen: deps.gen,
        });
        return jsonSafe({ ok: true, planPath: result.planPath, tasks: result.tasks, approvedAt: result.approvedAt });
      } catch (error) {
        if (error instanceof LoopError) toolError(error.summary, error.hint, error.state);
        throw error;
      }
    },
  };
}

function resetTeamTool(deps: LeadToolsDeps): LeadToolDefinition {
  return {
    name: 'teamagents_reset_team',
    description:
      '结束本轮并重置团队（阶段边界）：收尾全部单任务（task）成员的调度簿记——本轮子会话记录清空、状态回「未激活」、派发计数归零；在跑的会被中断，下一轮 @/派发拉起全新子代理。常驻成员、名册、群聊历史与产物目录不动。用法：无参数。',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          cleared: { type: 'integer', description: '被清成「未激活」的 task 成员数' },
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
        return jsonSafe(resetTeam(pipelineDepsOf(deps), sessionId));
      } catch (error) {
        adaptPipelineError(error);
      }
    },
  };
}

/**
 * 对账工具的一段人话结论（M14 / D63）：ok 说清纠正了什么 / 没有可纠正的；unavailable
 * 说清为什么 + 状态保持原样（不假装成功、也不把不可用升级成工具错误）。
 */
function reconcileNotice(result: ReconcileResult): string {
  if (result.status === 'unavailable') {
    return `对账暂不可用：${result.reason}；成员与流水线状态按旧记录保持原样（未做任何改动）。`;
  }
  if (result.correctedMembers === 0 && result.correctedStages === 0) {
    return '对账完成：没有发现卡在运行态但实际已结束的成员或流水线阶段。';
  }
  const parts: string[] = [];
  if (result.correctedMembers > 0) {
    parts.push(`把 ${result.correctedMembers} 名成员（${result.correctedMemberNames.join('、')}）按结束处理`);
  }
  if (result.correctedStages > 0) {
    parts.push('暂停了 1 条卡在运行态的流水线阶段（只暂停、未判定通过/失败）');
  }
  return `对账完成：${parts.join('；')}。可继续派发；流水线阶段用 teamagents_pipeline_control 的 retry / skip 推进。`;
}

function reconcileTool(deps: LeadToolsDeps): LeadToolDefinition {
  return {
    name: 'teamagents_reconcile',
    description:
      '活性对账（怀疑卡死时主动调）：用宿主子会话目录核对成员与流水线阶段是否真的还在运行——漏结束事件卡在「工作中」的成员会按结束处理（一律回空闲：会话仍可复用，单任务成员的退场只由本轮结束触发）并播报；卡住的流水线阶段只暂停、不猜通过/失败。用法：无参数。ok=false 表示对账未跑通（状态未变）。',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean', description: 'true=对账已跑通；false=对账未跑通（unavailable，成员与流水线状态未变）' },
          status: { type: 'string', enum: ['ok', 'unavailable'], description: 'ok=对账已执行；unavailable=列举不可用（服务缺失/超时/抛错），本次零写入' },
          correctedMembers: { type: 'integer', description: '被纠正的成员行数（置回空闲）' },
          correctedStages: { type: 'integer', description: '被暂停的流水线阶段数（只暂停，不判定通过/失败）' },
          unavailable: { type: 'boolean', description: 'true=对账不可用，成员与流水线状态保持原样（未做任何改动）' },
          notice: { type: 'string', description: '人话结论：纠正了什么或为什么不可用；不可用时状态仍按旧记录' },
        },
        required: ['ok', 'status', 'correctedMembers', 'correctedStages', 'unavailable', 'notice'],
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
          { openDb: () => db, gen: deps.gen, subagents: deps.subagents },
          sessionId,
          { ...(exec.signal === undefined ? {} : { signal: exec.signal }) },
        );
        return jsonSafe({
          // ok 是模型的首要信号（M6 裁决）：对账不可用 = 未跑通 → false，配合 unavailable/notice
          // 说明「状态未变」。宁可保守，避免模型把 ok:true 当成功而忽略 notice。
          ok: result.status === 'ok',
          status: result.status,
          correctedMembers: result.correctedMembers,
          correctedStages: result.correctedStages,
          unavailable: result.status === 'unavailable',
          notice: reconcileNotice(result),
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
