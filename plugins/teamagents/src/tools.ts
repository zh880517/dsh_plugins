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
import { WRITE_SCOPE_LIMIT, WRITE_SCOPE_MAX_CHARS } from './scopes.js';
import {
  isRoomMemberSession,
  loadMemberRoomByChildSession,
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
 */
function reconcileNotice(result: ReconcileResult): string {
  if (result.status === 'unavailable') {
    return `对账暂不可用：${result.reason}；成员状态按旧记录保持原样（未做任何改动）。`;
  }
  if (result.correctedMembers === 0) {
    return '对账完成：没有发现卡在运行态但实际已结束的成员。';
  }
  return `对账完成：把 ${result.correctedMembers} 名成员（${result.correctedMemberNames.join('、')}）按结束处理。可继续派发。`;
}

function reconcileTool(deps: LeadToolsDeps): LeadToolDefinition {
  return {
    name: 'teamagents_reconcile',
    description:
      '活性对账（怀疑卡死时主动调）：用宿主子会话目录核对成员是否真的还在运行——漏结束事件卡在「工作中」的成员会按结束处理（一律回空闲：会话仍可复用）并播报。用法：无参数。ok=false 表示对账未跑通（状态未变）。',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean', description: 'true=对账已跑通；false=对账未跑通（unavailable，成员状态未变）' },
          status: { type: 'string', enum: ['ok', 'unavailable'], description: 'ok=对账已执行；unavailable=列举不可用（服务缺失/超时/抛错），本次零写入' },
          correctedMembers: { type: 'integer', description: '被纠正的成员行数（置回空闲）' },
          unavailable: { type: 'boolean', description: 'true=对账不可用，成员状态保持原样（未做任何改动）' },
          notice: { type: 'string', description: '人话结论：纠正了什么或为什么不可用；不可用时状态仍按旧记录' },
        },
        required: ['ok', 'status', 'correctedMembers', 'unavailable', 'notice'],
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
