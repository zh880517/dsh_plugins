// Lead 工具（M2-1 三件 + M3-1 dispatch + M4 mention）：teamagents_post / roster /
// room_context / dispatch（when: isRoomLead）与 teamagents_mention（when: isRoomMember，
// 成员之间 @ 交接）。全局注册 + `when` 条件可见（Agent Teams 插件同款先例，
// dsh-tool-agent-team/src/index.ts:141）；when 每 step 解析，enable/disable 即时生效
// （设计 §6.2）。工具第一步校验调用者身份（exec.agent.id ∈ rooms / room_members）；
// 返回过 jsonSafe；拒绝与失败走三段式自愈（summary/hint/state 一句话串成 Error message——
// 宿主把工具抛错原文回给模型）。dispatch 的矩阵与拉起/复用逻辑在 dispatch.ts，
// mention 的交接/防乒乓在 mention.ts（纯逻辑，subagents/llm 由本层 deps 注入）。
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
import { PipelineDataError } from './pipeline-tasks.js';
import {
  isRoomMemberSession,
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

/** 注册 Lead 四件 + 成员 mention 一件工具（全局 + when），返回一次性释放句柄 */
export function registerLeadTools(ctx: { tools: { register(definition: LeadToolDefinition, options: { when: (context: { agent?: { id?: unknown } }) => boolean }): () => void } }, deps: LeadToolsDeps): () => void {
  const when = ({ agent }: { agent?: { id?: unknown } }): boolean => isRoomLead(deps, agent?.id);
  const whenMember = ({ agent }: { agent?: { id?: unknown } }): boolean => isRoomMember(deps, agent?.id);
  const disposers = [
    postTool(deps),
    rosterTool(deps),
    roomContextTool(deps),
    dispatchTool(deps),
    mentionTool(deps),
    pipelineCreateTool(deps),
    pipelineStatusTool(deps),
    pipelineControlTool(deps),
    resetTeamTool(deps),
  ].map((definition) =>
    ctx.tools.register(definition, { when: definition.name === 'teamagents_mention' ? whenMember : when }),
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

/**
 * 三段式拼接成工具错误 message（宿主把 Error message 原样回给模型）。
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
                // M8/D29：角色生命周期（resident 常驻 / task 一次性任务成员），房间内按 enable 快照固化
                lifecycle: { type: 'string', enum: ['resident', 'task'], description: '角色生命周期：resident 常驻成员，task 一次性任务成员（完成即退场，可再派）' },
                // M9/D36：绑定的 Agent preset id（enable 快照固化）；空串 = 继承 Lead 的 Agent 组合
                agentPreset: { type: 'string', description: '绑定的 Agent preset id；空串 = 继承 Lead 的 Agent 组合' },
                dispatchCount: { type: 'integer' },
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
      '把任务派发给群成员（首次派发会拉起该成员入群并收到章程+任务；常驻成员空闲/出错时复用其会话追加任务，一次性任务成员每次派发都是新的子会话、完成即退场）。用法：role 传名册角色名，task 传任务正文，context 可选补充上下文。',
    parameters: {
      type: 'object',
      properties: {
        role: { type: 'string', description: '名册里的角色名（不区分大小写，teamagents_roster 可查）' },
        task: { type: 'string', description: '派发的任务正文（拼进成员章程的任务段）' },
        context: { type: 'string', description: '可选补充上下文（拼进成员 prompt 的补充上下文段）' },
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
        },
        required: ['ok', 'member', 'seq'],
        additionalProperties: false,
      },
      render: (_args, value) => textResult(value),
    },
    async execute(args, exec) {
      const sessionId = leadSessionIdOf(exec);
      const input = (args as { role?: unknown; task?: unknown; context?: unknown } | undefined) ?? {};
      const role = input.role;
      const task = input.task;
      const context = input.context;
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
          { sessionId, role, task, ...(context === undefined ? {} : { context }), parent: exec.agent, signal: exec.signal },
          dispatchDepsOf(deps),
        );
        return jsonSafe(result);
      } catch (error) {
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
      '成员之间交接：按角色名 @ 另一名成员（Host 中转投递，未入群的会自动入群），或 @Lead 让 Lead 决定下一步。用法：role 传名册角色名或 Lead，content 传交接正文。',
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
    fresh: { type: 'boolean', description: 'true=task 角色（每阶段新会话）；false=resident 粘滞' },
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
  },
  required: ['taskId', 'seq', 'title', 'stage', 'stageStatus', 'attempts', 'status', 'artifactCount', 'handoffFirstLine'],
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

function pipelineStatusTool(deps: LeadToolsDeps): LeadToolDefinition {
  return {
    name: 'teamagents_pipeline_status',
    description:
      '查看开发流水线台账：阶段定义 + 闸门状态 + 任务表（阶段/状态/轮次/产物数）+ active 任务交接摘要。用法：无参数。',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    output: {
      schema: {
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
        },
        required: ['enabled'],
        additionalProperties: false,
      },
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

function resetTeamTool(deps: LeadToolsDeps): LeadToolDefinition {
  return {
    name: 'teamagents_reset_team',
    description:
      '重置团队（阶段边界）：清理全部一次性（task）成员的调度簿记——子会话记录清空、状态回「未入群」、派发计数归零；在跑的会被中断。常驻成员、名册、群聊历史与产物目录不动。用法：无参数。',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          cleared: { type: 'integer', description: '被清成「未入群」的 task 成员数' },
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

/** 工具返回值必须可无损 JSON 化（undefined 字段会被宿主序列化拒绝，统一过一遍） */
function jsonSafe<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
