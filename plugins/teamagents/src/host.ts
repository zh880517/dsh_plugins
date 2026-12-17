// Host 半入口：注册 REST 前缀 /teamagents 并分发（M1：state / roles / teams / models；
// M2-1：sessions/:id 房间路由 + enable/disable + Lead 章程挂载与 teamagents_* 工具；
// M2-2：session/event 投影监听 + 启动重放对齐 + sessions/:id/messages 增量轮询；
// M3-1：subagents 服务接入（dispatch 拉起/复用成员）+ subagent/start|end 状态机监听；
// M4-1：pre-step @ 路由挂载（随章程同一 disposer）+ teamagents_mention 工具 +
// POST sessions/:id/interrupt 成员中断）。
// 数据层在 sqlite.ts（懒打开 node:sqlite）与 db.ts/rooms.ts/project.ts/dispatch.ts/
// route.ts/mention.ts/interrupt.ts/member-status.ts（纯 CRUD/房间/投影/投递/路由/交接/
// 中断/状态机）；打开/迁移诊断记进 GET /teamagents/state。错误一律三段式自愈：
// error.{summary, hint, state}。
import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { dirname, resolve } from 'node:path';
import { readTeamStoredShape, readTeamStoredShapes, registerConfigTools, type StoredTeamShape } from './config-tools.js';
import { registerFlowTools } from './flow-tools.js';
import type { FlowIdGen } from './flow-ops.js';
import { registerGuideTools } from './guide-tools.js';
import { ROLE_ID_PREFIX, ROUTE_PREFIX, TEAM_ID_PREFIX } from './constants.js';
import {
  DuplicateRoleNameError,
  FlowGraphInvalidError,
  TeamKindImmutableError,
  UnknownRoleIdsError,
  countRoles,
  countTeams,
  createRole,
  createTeam,
  deleteRole,
  deleteTeam,
  getTeam,
  listRoles,
  listTeams,
  updateRole,
  updateTeam,
  type IdGen,
  type SqlWriter,
  type Team,
} from './db.js';
import { duplicateRole, duplicateTeam } from './duplicate.js';
import { dispatchToMember, type LlmPreflight, type MemberDeliveryDeps, type SubagentsService } from './dispatch.js';
import {
  decideFlow,
  describeFlowError,
  FlowError,
  flowSnapshot,
  onMemberSettled,
  readFlowState,
  retryFlow,
  startFlow,
  stopFlow,
  type FlowDeps,
  type FlowSnapshot,
} from './flow.js';
import { roomConfigWarnings } from './flow-advice.js';
import { describeInterruptError, interruptMember, InterruptError } from './interrupt.js';
import {
  LeadScopeRegistry,
  attachAgentIfRoom,
  type LeadAgent,
} from './lead-scope.js';
import { applySubagentEnd, applySubagentStart } from './member-status.js';
import { foldEvent, type FoldEvent } from './project.js';
import type { PreStepRouteDeps } from './route.js';
import {
  RoomError,
  countActiveRoomsByTeam,
  describeRoomError,
  disableRoom,
  enableRoom,
  getRoomState,
  listRoomIds,
  listRoomMessages,
  loadLeadRoom,
  loadMemberRoomByChildSession,
  loadProjectionRoom,
  postSystemMessage,
  resetTeam,
  resolveRoomForSession,
  roomErrorState,
  roomExists,
  setScratchDir,
} from './rooms.js';
import { ensureScratchDir, scratchDirFor } from './scratch.js';
import { openDatabase, closeDatabase, databasePath, describeOpenError, displayPath, lastMigration } from './sqlite.js';
import { FLOW_REASON_MAX_CHARS, FLOW_TASK_MAX_CHARS, registerLeadTools } from './tools.js';
import { FieldValidationError, readDuplicateInput, readRoomEnableInput } from './validation.js';

// M1 只需要 webServer；M2-1 追加 'tools'（teamagents_* 工具）与 'agents'（拿 live Agent
// 挂章程）；M3-1 追加 'subagents'（成员拉起/派发，设计 §13.1 终态）。缺任一服务的
// 组合里 cordis 不激活本插件（与 M2 同口径）；llm 经 ctx.get 可选（预检 best-effort）。
export const inject = ['webServer', 'tools', 'agents', 'subagents'];

/** apply 时记下的插件上下文：/models 路由用它 best-effort 取 llm 服务（服务可有可无） */
let pluginCtx: any = null;

/** id 与时钟注入（db.ts 是纯逻辑，不 import node:） */
const idGen: IdGen = {
  roleId: () => `${ROLE_ID_PREFIX}${randomUUID()}`,
  teamId: () => `${TEAM_ID_PREFIX}${randomUUID()}`,
  now: () => new Date().toISOString(),
};

/**
 * 流程图内的节点/边 id（§37 / D91）：形状与画布一致（`n_` / `e_` + uuid 前 8 位）。
 * 由 Host 生成，AI 不产出 id；碰撞由 flow-ops 的 freshId 兜底（取新值重试）。
 */
const flowIds: FlowIdGen = {
  nodeId: () => `n_${randomUUID().slice(0, 8)}`,
  edgeId: () => `e_${randomUUID().slice(0, 8)}`,
};

/** 请求本身坏掉（JSON 不合法/过大）：数据未改动，state 固定 */
class BadRequestError extends Error {
  constructor(
    readonly summary: string,
    readonly hint: string,
    /** 第三段（当前状态）；缺省用通用「请求未被处理，数据未改动。」——需要与工具面逐字一致时显式给 */
    readonly state: string = '请求未被处理，数据未改动。',
  ) {
    super(summary);
  }
}

/** 目标实体不存在（路由层转 404 三段式；room = 会话未开启群聊，member = 名册无此 roleId） */
class NotFoundError extends Error {
  constructor(
    readonly kind: 'role' | 'team' | 'room' | 'member',
    readonly id: string,
  ) {
    super(`${kind} ${id} 不存在`);
  }
}

/** 懒打开失败（版本过高/目录坏/被锁）：503，丢弃连接等下一次请求自愈 */
class DatabaseUnavailableError extends Error {
  constructor(readonly cause: unknown) {
    super('数据库不可用');
  }
}

/** 宿主会话只读面不可用（sessionQuery 服务缺失/损坏）：enable 无法核验会话，503 拒绝 */
class SessionCheckUnavailableError extends Error {
  constructor(readonly cause: unknown) {
    super('会话核验服务不可用');
  }
}

/** 打开数据库，失败归一成 DatabaseUnavailableError（503 分支） */
function openDb() {
  try {
    return openDatabase();
  } catch (error) {
    throw new DatabaseUnavailableError(error);
  }
}

/**
 * 会话核验（注入给 enableRoom 的 sessionCheck，M5-2 #13）：宿主官方只读面 sessionQuery 的
 * *一次* listEvents 同时回答「存在」与「空白」——
 * - 未知会话抛 SessionQueryError(SESSION_QUERY_SESSION_NOT_FOUND)（存在性判定的权威口径，
 *   dsh-session-query/src/corpus.ts:317-319）→ { exists:false }；
 * - 存在则检查是否有 user/message 事件（用原始日志而非 surface 快照——日志 append-only，
 *   压缩不会抹掉历史 user 消息，surface replace 会，那里判空白会误报）。
 */
async function sessionCheck(sessionId: string): Promise<{ exists: boolean; blank: boolean }> {
  const sessionQuery = pluginCtx?.get?.('sessionQuery') as
    | { listEvents?: (id: string) => Promise<Array<{ type?: string }>> }
    | undefined;
  if (sessionQuery === undefined || typeof sessionQuery.listEvents !== 'function') {
    throw new SessionCheckUnavailableError(new Error('sessionQuery 服务不可用'));
  }
  let events: Array<{ type?: string }>;
  try {
    events = await sessionQuery.listEvents(sessionId);
  } catch (error) {
    if (isSessionNotFound(error)) return { exists: false, blank: false };
    throw new SessionCheckUnavailableError(error);
  }
  return { exists: true, blank: !events.some((event) => event?.type === 'user/message') };
}

/** SessionQueryError 的 NOT_FOUND 判定（code 是封闭枚举 SESSION_QUERY_SESSION_NOT_FOUND） */
function isSessionNotFound(error: unknown): boolean {
  return (error as { code?: string } | null)?.code === 'SESSION_QUERY_SESSION_NOT_FOUND';
}

/** Lead 章程挂载注册表（双保险：同 sessionId 先 dispose 旧注册再挂新） */
const leadScopes = new LeadScopeRegistry();

/** 装配章程挂载需要的依赖（rooms 表派生；agent 形状按宿主源码核实） */
function loadRoomForCharter(sessionId: string) {
  return loadLeadRoom(openDb(), sessionId);
}

/**
 * pre-step @ 路由依赖（M4；Host 装配）：库、与 dispatch 工具同一组投递能力
 * （ctx.subagents/gen/requestId/llm 预检/Lead 路由读取）与诊断 logger。
 * 每次 attach 重建一份——路由实例的 messageId 幂等记忆按 Lead attach 生命周期（报告口径）。
 */
function leadRouteDeps(): PreStepRouteDeps {
  const llm = pluginCtx?.get?.('llm') as LlmPreflight | undefined;
  const logger = pluginCtx?.logger as { warn?: (message: string) => void } | undefined;
  return {
    openDb,
    delivery: {
      subagents: pluginCtx?.subagents as SubagentsService,
      gen: idGen,
      requestId: () => randomUUID(),
      ...(llm === undefined ? {} : { llm }),
      parentRoute: leadRouteOf,
    } satisfies MemberDeliveryDeps,
    ...(logger === undefined ? {} : { logger }),
  };
}

/**
 * live Agent 的会话工作区（M8 / D32）：`agent.session.header.cwd` 防御式读取——
 * fake ctx / 早期 Agent / 其它宿主组合里都可能没有这段（或不是字符串），一律返回 null。
 */
function sessionCwdOf(agent: LeadAgent | undefined): string | null {
  try {
    const cwd = agent?.session?.header?.cwd;
    // trim 只用于「是否为空」判定；返回值保持宿主给出的原始字符串（不做路径改写）
    if (typeof cwd !== 'string' || cwd.trim() === '') return null;
    return cwd;
  } catch {
    return null;
  }
}

/**
 * 解析并创建房间会话临时目录（M8 / D32，设计 §19.2）：读 live Agent 的会话工作区 →
 * `<cwd>/.teamagents/<roomId>/` → mkdir + `.gitignore`。**绝不抛错**：
 * cwd 读不到/创建失败 → null（原因记诊断），调用方把 scratch_dir 置 NULL，开启照常成功。
 * @returns 临时目录绝对路径；不可用 = null。
 */
function ensureRoomScratch(agent: LeadAgent | undefined, roomId: string): string | null {
  const cwd = sessionCwdOf(agent);
  if (cwd === null) {
    warnDiagnostic(`房间 ${roomId} 的会话工作区未知，跳过临时目录创建`, undefined);
    return null;
  }
  let dir: string;
  try {
    // 防御：roomId 不是单段目录名（空串/./../含分隔符）时 scratchDirFor 抛错 → 按不可用降级
    dir = scratchDirFor(cwd, roomId);
  } catch (error) {
    warnDiagnostic(`房间 ${roomId} 的会话临时目录不可用`, error);
    return null;
  }
  const result = ensureScratchDir(dir);
  if (!result.ok) {
    warnDiagnostic(`房间 ${roomId} 的会话临时目录不可用`, new Error(result.reason));
    return null;
  }
  return dir;
}

/** enable 成功后立即挂章程 + pre-step 路由：拿 live Agent 直接挂；拿不到（未 live）等 agent/created 兜底 */
function attachToLiveAgent(sessionId: string): void {
  try {
    const agent = pluginCtx?.agents?.get?.(sessionId) as LeadAgent | undefined;
    if (agent !== undefined && typeof agent.id === 'string' && agent.ctx !== undefined) {
      attachAgentIfRoom(agent, { loadRoom: loadRoomForCharter, registry: leadScopes, route: leadRouteDeps() });
    }
  } catch {
    // 挂载失败不影响 enable 的结果（房间已落库）；agent/created 监听会兜底重挂
  }
}

/**
 * agent/created 的临时目录兜底（M8 / D32）：enable 时 live Agent 还没起来的房间，等它的
 * Agent 创建公告到了再补一次——
 * - 房间 `scratch_dir` 仍为空：重试解析 + 创建 + `setScratchDir`，成功落一条 system 消息
 *   「本会话临时目录已就绪：<path>」；失败静默（诊断日志已有）；
 * - 已有路径：幂等 `ensureScratchDir` 补齐目录（被用户/系统删掉也能恢复），失败静默。
 * 监听器纪律：**绝不抛错**（宿主 serial 模式，抛错会让 agent 创建公告失败）。
 */
function ensureScratchOnAgentCreated(agent: LeadAgent): void {
  let db: SqlWriter;
  try {
    db = openDb();
  } catch {
    return; // 库暂不可用：等下一次 agent/created 或 enable 重试
  }
  const room = loadLeadRoom(db, agent.id);
  if (room === undefined) return; // 非房间会话：零开销返回
  if (room.scratchDir !== null) {
    // 幂等补齐（目录被删也能恢复）；失败只记诊断，不落 system 消息（用户无感知诉求）
    const result = ensureScratchDir(room.scratchDir);
    if (!result.ok) warnDiagnostic(`房间 ${room.sessionId} 的临时目录幂等补齐失败`, new Error(result.reason));
    return;
  }
  const dir = ensureRoomScratch(agent, room.sessionId);
  if (dir === null) return;
  if (!setScratchDir(db, room.sessionId, dir)) return;
  try {
    postSystemMessage(db, room.sessionId, `本会话临时目录已就绪：${dir}`, idGen);
  } catch (error) {
    warnDiagnostic(`房间 ${room.sessionId} 的临时目录就绪消息未能落库`, error);
  }
}

/**
 * enable 的临时目录降级提示（M8 / D32）：cwd 读不到/创建失败时 scratch_dir 为 NULL，开启照常
 * 成功——落一条 system 消息告诉用户「为什么没有」与「其它功能正常」，稍后 agent/created 会自动
 * 重试。提示落库失败只记诊断，绝不影响 enable 的 200。
 */
function postScratchUnavailableNotice(sessionId: string): void {
  try {
    postSystemMessage(
      openDb(),
      sessionId,
      '本会话临时目录暂不可用（会话工作区未知或目录创建失败）：群聊其它功能不受影响，稍后 Agent 重新加载时会自动重试。',
      idGen,
    );
  } catch (error) {
    warnDiagnostic(`房间 ${sessionId} 的临时目录降级提示未能落库`, error);
  }
}

export function apply(ctx: any): void {
  pluginCtx = ctx;
  ctx.effect(() => {
    const disposeRoute = ctx.webServer.register({
      kind: 'prefix',
      path: ROUTE_PREFIX,
      handler: handleRequest,
    });
    return () => {
      disposeRoute();
      // 卸载顺序：先摘章程挂载（调用各自 disposer），再关库
      leadScopes.detachAll();
      closeDatabase();
    };
  });

  // Lead 四件 + 成员 mention 一件工具（全局注册 + when 条件可见，enable/disable 即时生效）；
  // dispatch/mention 的宿主能力：subagents 服务（inject 保证在位）、requestId 铸造、llm
  // 预检 best-effort、Lead 当前路由读取（effort-only 快照的预检挂靠）、Lead live Agent
  // 读取（成员 @ 另一成员拉起子代理的 parent）。
  ctx.effect(() =>
    registerLeadTools(ctx, {
      openDb,
      gen: idGen,
      subagents: ctx.subagents as SubagentsService,
      requestId: () => randomUUID(),
      resolveLlm: () => pluginCtx?.get?.('llm') as LlmPreflight | undefined,
      parentRoute: leadRouteOf,
      leadAgentOf: (sessionId: string) => pluginCtx?.agents?.get?.(sessionId) as LeadAgent | undefined,
      listPresets: () => listPresetCatalog(),
    }),
  );

  // M7-1：配置管理工具（角色/预分组增删改查）。**全局可见（除房间成员子代理，裁定 D22）**——
  // 不依赖房间状态：普通会话的 Agent 也能改配置；服务层与 REST 同口径（裁定 D21 不绕 HTTP）。
  ctx.effect(() =>
    registerConfigTools(ctx, {
      openDb,
      gen: idGen,
    }),
  );

  // v1.15.0 / §37：流程结构编辑（teamagents_flow）——结构化 op 取代「让模型手写整图 JSON」。
  // 与配置工具同口径：非房间成员子代理可见；写路径复用 updateTeam（同一套 12 条校验）。
  ctx.effect(() =>
    registerFlowTools(ctx, {
      openDb,
      gen: idGen,
      flowIds,
    }),
  );

  // v1.15.0 / §38：AI 说明书（teamagents_guide）——目录常驻、正文按 topic 现取（不预注入上下文）。
  ctx.effect(() =>
    registerGuideTools(ctx, {
      openDb,
    }),
  );

  // agent/created 兜底重挂：宿主重启/会话休眠后打开/上下文压缩清空（SessionStartSource
  // 全集）都会触发；插件根 ctx 监听不受作用域过滤（dsh-scope：无作用域监听收到全部派发）。
  // 监听器绝不抛错——它是 serial 模式，抛错会让宿主的 agent 创建公告失败。
  ctx.effect(() => {
    const disposeListener = ctx.on('agent/created', (payload: { agent?: LeadAgent }) => {
      const agent = payload?.agent;
      if (agent === undefined || typeof agent?.id !== 'string' || agent.ctx === undefined) return;
      // M8 / D32：临时目录兜底**先于**章程挂载——章程（T3）要渲染 room.scratchDir，
      // 这里补出路径后 attachAgentIfRoom 重新读到的 LeadRoom 才带它（顺序反了会渲染出
      // 没有临时目录段的章程，且要等下一次 agent/created 才自愈）。
      try {
        ensureScratchOnAgentCreated(agent);
      } catch {
        // 兜底失败（库异常/路径意外）不影响 agent 创建公告；不落消息
      }
      try {
        attachAgentIfRoom(agent, { loadRoom: loadRoomForCharter, registry: leadScopes, route: leadRouteDeps() });
      } catch {
        // 单次挂载失败（库打不开/旧段同名冲突）跳过；下次 agent/created 或 enable 再挂
      }
    });
    // 插件后装场景：宿主先起、房间 Lead 已 live（agent/created 已错过的），启动时扫一遍
    try {
      const agents = ctx.agents?.list?.() as LeadAgent[] | undefined;
      if (Array.isArray(agents)) {
        for (const agent of agents) {
          if (typeof agent?.id !== 'string' || agent.ctx === undefined) continue;
          // M8 / D32：与 agent/created 完全对称——先补临时目录（既有房间 scratch_dir=NULL 的
          // 升级遗留在这里补齐），再挂章程（章程要渲染 room.scratchDir）。
          try {
            ensureScratchOnAgentCreated(agent);
          } catch {
            // 单个 Agent 的临时目录兜底失败（库异常/路径意外）跳过；不拖垮启动、不落消息
          }
          try {
            attachAgentIfRoom(agent, { loadRoom: loadRoomForCharter, registry: leadScopes, route: leadRouteDeps() });
          } catch {
            // 单个 agent 挂载失败（如插件重载后旧段仍在）跳过，不拖垮启动
          }
        }
      }
    } catch {
      // agents.list 不可用（组合缺服务）时跳过扫描；agent/created 仍兜底
    }
    return disposeListener;
  });

  // session/event 投影监听（M2-2，设计 §8.3）：插件根 ctx 监听收到全部会话的 append
  // 事件（scope 过滤只限制 agent-scoped 监听；构造期种子事件不发布）。emit 模式下
  // 宿主本就包含监听器异常，这里仍整体 try/catch 兜底（与 agent/created 同纪律）——
  // 投影是可重建的旁路缓存，绝不能影响会话日志推进。非房间会话零开销返回。
  ctx.effect(() =>
    ctx.on('session/event', (session: unknown, event: unknown) => {
      try {
        foldLiveSessionEvent(session, event);
      } catch {
        // 单条折叠失败（库异常/事件形态意外）：丢弃该条，重放对齐会补齐
      }
    }),
  );

  // 重放对齐（§8.3 v1 只对齐 Lead 会话）：启动时对每个房间回读原始日志全量重折叠，
  // (source_session, source_seq) 去重键保证只补缺；首条用户消息的锁定随投影自然生效。
  // 失败（sessionQuery 缺失/会话读不出）记诊断不抛错；enable 时无需重放（前置校验
  // 已保证空白）。fire-and-forget：apply 不等待，插件照常服务请求——但必须挂 catch：
  // 共享连接在某个 await 期间被关掉（插件卸载 / 503·500 路径 closeDatabase）会让
  // SQLITE_MISUSE 逃出 promise，成为 unhandled rejection（Node 默认终止宿主进程，A3）。
  void replayAlignRooms().catch((error) => warnDiagnostic('重放对齐异常退出', error));

  // subagent/start|end 状态机监听（M3-1，设计 §8.2）：事件按子代理树根 scoped 派发，
  // 无作用域的插件根监听收到宿主全部子代理活动（含非本插件的——反查未命中零开销）。
  // emit 模式下宿主本就包含监听器异常（lifecycle.ts:52-61 per-listener containment），
  // 这里仍整体 try/catch（与 agent/created、session/event 同纪律）：状态机是旁路
  // 记账，绝不能影响宿主的生命周期发布。
  ctx.effect(() => {
    const disposeStart = ctx.on('subagent/start', (info: unknown) => {
      try {
        foldSubagentEvent(info, (db) => applySubagentStart(db, info as { id?: unknown }));
      } catch {
        // 单次状态机失败（库异常/事件形态意外）跳过；下一次事件或重放口径不受影响
      }
    });
    const disposeEnd = ctx.on('subagent/end', (info: unknown) => {
      try {
        foldSubagentEvent(info, (db) => {
          applySubagentEnd(db, info as { id?: unknown; stopReason?: unknown }, idGen.now());
          // M28-2 / §4.4：状态机收口之后再结算流程节点（顺序不能反——本节点是否完成
          // 取决于成员行状态已落地；钩子自身 try/catch，绝不影响宿主生命周期）。
          settleFlowMember(db, info);
        });
      } catch {
        // 同上：绝不向上传播
      }
    });
    return () => {
      disposeStart();
      disposeEnd();
    };
  });
}

/**
 * 流程结算钩子的能力注入（M28-2 / §4.4）：库 + 时钟 + 派发 + 中断。
 * 派发复用 `teamagents_dispatch` 同一条投递矩阵（dispatchToMember → deliverToMember，
 * 拉起/续投判定与房内消息都走它），parent 取房间 Lead 的 live Agent（宿主 exact-live 校验）；
 * 失败（含 dispatch 同步抛错 / Promise reject）由引擎记为 failed 结算，不卡节点。
 */
function flowDepsOf(db: SqlWriter): FlowDeps {
  return {
    db,
    now: () => idGen.now(),
    dispatch: (input) => {
      const llm = pluginCtx?.get?.('llm') as LlmPreflight | undefined;
      const parent = pluginCtx?.agents?.get?.(input.roomId) as LeadAgent | undefined;
      return dispatchToMember(
        db,
        { sessionId: input.roomId, role: input.roleName, task: input.task, parent },
        {
          subagents: pluginCtx?.subagents as SubagentsService,
          gen: idGen,
          requestId: () => randomUUID(),
          ...(llm === undefined ? {} : { llm }),
          parentRoute: leadRouteOf,
        },
      ).then(() => undefined);
    },
    interrupt: (input) => {
      interruptMember(
        db,
        { sessionId: input.roomId, roleId: input.roleId },
        { gen: idGen, subagents: pluginCtx?.subagents as SubagentsService },
      );
    },
  };
}

/**
 * 流程结算钩子（M28-2 / §4.4）：`subagent/end` 折叠路径在 `applySubagentEnd` **之后**调用——
 * 用 childId 反查 {roomId, roleId}，`stopReason === 'completed'` → ok=true，其余 → ok=false。
 * 反查未命中（非本插件子代理 / 成员刚被重置）零开销返回；整段自捕获（诊断只记 warn），
 * **绝不向上抛**——它是宿主生命周期 emit 路径里的旁路记账。
 */
function settleFlowMember(db: SqlWriter, info: unknown): void {
  const childSessionId = (info as { id?: unknown } | null | undefined)?.id;
  if (typeof childSessionId !== 'string' || childSessionId === '') return;
  const linked = loadMemberRoomByChildSession(db, childSessionId);
  if (linked === undefined) return;
  const rawStopReason = (info as { stopReason?: unknown }).stopReason;
  const stopReason = typeof rawStopReason === 'string' && rawStopReason !== '' ? rawStopReason : 'unknown';
  const ok = stopReason === 'completed';
  try {
    onMemberSettled(flowDepsOf(db), {
      roomId: linked.room.sessionId,
      roleId: linked.member.roleId,
      ok,
      // v1.16 / W2：失败原因至少带 stopReason；宿主 end payload 若在未来提供错误文本则一并带上
      ...(ok ? {} : { reason: failureReasonOfStop(info, stopReason), kind: 'member' as const }),
    });
  } catch (error) {
    warnDiagnostic(`流程结算钩子异常（房间 ${linked.room.sessionId}）`, error);
  }
}

/** 宿主 subagent/end 的失败原因摘要（不伪造错误详情：没有错误文本时只给 stopReason） */
function failureReasonOfStop(info: unknown, stopReason: string): string {
  const record = info !== null && typeof info === 'object' ? (info as Record<string, unknown>) : {};
  let detail = '';
  for (const key of ['error', 'errorMessage', 'message']) {
    const value = record[key];
    if (typeof value === 'string' && value.trim() !== '') {
      detail = value.trim();
      break;
    }
    if (value instanceof Error && value.message.trim() !== '') {
      detail = value.message.trim();
      break;
    }
  }
  return detail === '' ? `stopReason=${stopReason}` : `stopReason=${stopReason}：${detail}`;
}

/**
 * subagent/start|end 的单条状态机处理（live 路径）：开库 → 反查 room_members →
 * 状态机函数。库暂不可用时放弃本条（状态以 dispatch 落库的 running 为底，后续
 * 事件会补上），绝不抛错。
 */
function foldSubagentEvent(info: unknown, apply: (db: SqlWriter) => void): void {
  const childSessionId = (info as { id?: unknown } | null | undefined)?.id;
  if (typeof childSessionId !== 'string' || childSessionId === '') return;
  let db: SqlWriter;
  try {
    db = openDb();
  } catch {
    return; // 库暂不可用：本条放弃
  }
  apply(db);
}

/** leadRouteOf 的宽松读取形状（宿主 Agent 的路由两面：请求头配置 + 创建 options） */
interface LeadRouteAgent {
  options?: { provider?: unknown; model?: unknown };
  session?: { requestHeader?: () => { config?: { provider?: unknown; model?: unknown } } | undefined };
}

/**
 * Lead 当前模型路由读取（dispatch 的 effort-only 快照预检挂靠）：最新请求头优先
 * （request-time 选择胜出），Agent 创建 options 兜底；都拿不到返回 undefined（调用方跳过预检）。
 * 形状按宿主源码：ReactLoopAgent.options（dsh-agent-loop/src/agent.ts:140）与
 * parent.session.requestHeader()?.config（dsh-subagent/src/child-agent.ts:68-70）。
 *
 * 与宿主 parentAgentOptionsForDelegation（child-agent.ts:68-85）的唯一口径偏差（M3-1 审查
 * Minor#20 明示，而非镜像）：宿主在 requestHeader 存在时整体采用请求头的 provider/model
 * （即使只带其一也覆盖）；本函数只在整个路由（provider+model）成对可读时采用，否则回落
 * options。该偏差只影响 effort-only 快照「预检挂靠哪个路由」的忠实度，不影响实际继承合并
 * （宿主 resolveChildAgentOptions 仍按请求头合并），失败也只是预检跳过（best-effort）。
 */
function leadRouteOf(parent: unknown): { provider?: string; model?: string } | undefined {
  const agent = parent as LeadRouteAgent | null | undefined;
  if (agent === null || typeof agent !== 'object') return undefined;
  try {
    const requestConfig = agent.session?.requestHeader?.()?.config;
    if (typeof requestConfig?.provider === 'string' && typeof requestConfig?.model === 'string') {
      return { provider: requestConfig.provider, model: requestConfig.model };
    }
  } catch {
    // requestHeader 读取失败：退回 options
  }
  const options = agent.options;
  const provider = typeof options?.provider === 'string' ? options.provider : undefined;
  const model = typeof options?.model === 'string' ? options.model : undefined;
  if (provider === undefined || model === undefined) return undefined;
  return { provider, model };
}

/**
 * session/event 的单条折叠（live 路径）：按来源会话找房间（Lead 本尊或成员子会话），
 * 找不到零开销返回；库暂不可用时放弃本条（重放对齐兜底），绝不抛错。
 */
function foldLiveSessionEvent(session: unknown, event: unknown): void {
  const sessionId = (session as { id?: unknown } | null | undefined)?.id;
  if (typeof sessionId !== 'string' || sessionId === '') return;
  const record = event as FoldEvent | null | undefined;
  if (record === null || typeof record !== 'object') return;
  if (typeof record.type !== 'string' || record.type === '') return;
  if (typeof record.seq !== 'number' || !Number.isSafeInteger(record.seq) || record.seq < 0) return;
  let db: SqlWriter;
  try {
    db = openDb();
  } catch {
    return; // 库暂不可用：本条放弃，重放对齐兜底
  }
  const room = resolveRoomForSession(db, sessionId);
  if (room === undefined) return; // 非房间会话：零开销返回
  foldEvent(db, { sessionId, event: record, room });
}

/**
 * 启动重放对齐（§8.3，v1 只对齐 Lead 会话=房间本身）：对每个房间用 sessionQuery
 * 回读**原始日志**全量事件走同一 foldEvent——去重键保证只补缺（live 期间已投影的
 * 不会重复，插件离线期间错过的补上）。导出给测试直调；apply 里 fire-and-forget。
 * 说明：回读用 readSession（listEvents 只给轻量记录 {sessionId,seq,type,time,
 * surface}，不含 data——折叠需要事件的 content/source；readSession 返回完整原始
 * 日志事件，正是设计「回读原始日志」的形状，源码核实结论见任务报告）。
 */
export async function replayAlignRooms(): Promise<void> {
  let db: SqlWriter;
  try {
    db = openDb();
  } catch (error) {
    warnDiagnostic('重放对齐跳过：数据库不可用', error);
    return;
  }
  const sessionQuery = pluginCtx?.get?.('sessionQuery') as { readSession?: (id: string) => Promise<unknown> } | undefined;
  if (sessionQuery === undefined || typeof sessionQuery.readSession !== 'function') {
    warnDiagnostic('重放对齐跳过：sessionQuery 服务不可用（缺 readSession）', undefined);
    return;
  }
  for (const roomId of listRoomIds(db)) {
    // A3：循环体整体兜住——每轮之间都有 await（readSession），共享连接可能在 await 期间
    // 被关掉（插件卸载 / 另一请求的 503·500 closeDatabase），随后 loadProjectionRoom 会
    // 抛 SQLITE_MISUSE。坏库时干净停止（记诊断）而不是把 reject 抛给 fire-and-forget 调用方。
    try {
      const room = loadProjectionRoom(db, roomId);
      if (room === undefined) continue;
      let events: readonly unknown[];
      try {
        const snapshot = await sessionQuery.readSession(roomId);
        const raw = (snapshot as { events?: unknown } | null | undefined)?.events;
        events = Array.isArray(raw) ? raw : [];
      } catch (error) {
        // 会话不存在/读失败：记诊断继续下一个房间（对齐是尽力而为，不抛错）
        warnDiagnostic(`重放对齐跳过房间 ${roomId}：原始日志读取失败`, error);
        continue;
      }
      for (const event of events) {
        try {
          foldEvent(db, { sessionId: roomId, event: event as FoldEvent, room });
        } catch {
          // 单条折叠失败不拖垮整个对齐；其余事件继续
        }
      }
    } catch (error) {
      warnDiagnostic('重放对齐提前结束', error);
      return; // 连接级异常（库已关/坏）：后续房间必然同样失败，停止整轮
    }
  }
}

/** 诊断日志（宿主 ctx.logger 可选；测试 fake ctx 没有它时静默）——失败记档不抛错 */
function warnDiagnostic(summary: string, error: unknown): void {
  try {
    const logger = pluginCtx?.logger as { warn?: (message: string) => void } | undefined;
    const detail = error === undefined ? '' : `（${errorText(error)}）`;
    logger?.warn?.(`[teamagents] ${summary}${detail}`);
  } catch {
    // 诊断本身失败：静默（不能让诊断路径反过来抛错）
  }
}

async function handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
  try {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const method = req.method ?? 'GET';

    // A1：CORS 在分发前按 Origin 分层判定（同 stock-push/handoff 范式）——所有出口
    // （含 404/405/500）都拿到同一份判定，不会再出现无条件 `ACAO: *` 覆盖写路由。
    setCorsHeaders(req, res);

    if (method === 'OPTIONS') {
      // 预检：源不在允许名单时 setCorsHeaders 不设 ACAO，浏览器会直接拦下随后的写请求
      res.statusCode = 204;
      res.end();
      return;
    }

    const parts = routeParts(url.pathname);
    const head = parts[0] ?? '';

    if (head === '' || head === 'state') {
      if (parts.length > 1) return sendNotFound(res, url.pathname);
      if (method !== 'GET') return methodNotAllowed(res, 'GET');
      send(res, 200, buildState());
      return;
    }

    if (head === 'models') {
      if (parts.length > 1) return sendNotFound(res, url.pathname);
      if (method !== 'GET') return methodNotAllowed(res, 'GET');
      send(res, 200, await listModelsCatalog());
      return;
    }

    if (head === 'presets') {
      // M9（§20.3 / D38）：Agent preset 列表，供配置页「Agent 组合」下拉；服务可选，
      // 缺失/读取失败一律降级成 available:false（HTTP 仍 200，不阻塞角色编辑）。
      if (parts.length > 1) return sendNotFound(res, url.pathname);
      if (method !== 'GET') return methodNotAllowed(res, 'GET');
      send(res, 200, await listPresetCatalog());
      return;
    }

    if (head === 'roles') {
      if (parts.length === 1) {
        if (method === 'GET') {
          send(res, 200, { roles: listRoles(openDb()) });
          return;
        }
        if (method === 'POST') {
          // C1：先 await 读体再开库——挂起期间连接可能被别的请求关掉（503/500 路径），
          // 提前捕获的 DatabaseSync 会成为陈旧句柄（会话路由已是「先 await 后 openDb」的顺序）。
          const body = await readJsonBody(req);
          send(res, 200, { role: createRole(openDb(), body, idGen) });
          return;
        }
        return methodNotAllowed(res, 'GET, POST');
      }
      if (parts.length === 2) {
        const segment = decodeSegment(parts[1]!);
        // M15（设计 §25.3 / D70）：复制角色——立即创建，body {sourceId, name?}；名字省略自动
        // `<原名>-副本`、显式重名 400 不静默改名、源不存在 404，全部由服务层产出同一份三段式。
        // 角色 id 恒为 `role-<uuid>`，不会与固定段 `duplicate` 冲突。
        if (segment === 'duplicate') {
          if (method !== 'POST') return methodNotAllowed(res, 'POST');
          // C1：先 await 读体再开库（同 roles POST）
          const input = readDuplicateInput(await readJsonBody(req), 'role');
          const role = duplicateRole(openDb(), input, idGen);
          if (role === undefined) throw new NotFoundError('role', input.sourceId);
          send(res, 200, { role });
          return;
        }
        const id = segment;
        if (method === 'PUT') {
          // C1：同 roles POST——await 之后才取库句柄
          const body = await readJsonBody(req);
          const role = updateRole(openDb(), id, body, idGen);
          if (role === undefined) throw new NotFoundError('role', id);
          send(res, 200, { role });
          return;
        }
        if (method === 'DELETE') {
          const result = deleteRole(openDb(), id);
          if (result === undefined) throw new NotFoundError('role', id);
          send(res, 200, { ok: true, removedFromTeams: result.removedFromTeams });
          return;
        }
        return methodNotAllowed(res, 'PUT, DELETE');
      }
      return sendNotFound(res, url.pathname);
    }

    if (head === 'teams') {
      if (parts.length === 1) {
        if (method === 'GET') {
          // M28-3 / §6.3：列表只给卡片信息（kind / memberCount / usedByRooms / 节点与分支数 / roles），
          // **不含 graph**——全图可能几十个节点，列表灌图是纯浪费；编辑器走 GET /teams/:id。
          const db = openDb();
          const used = countActiveRoomsByTeam(db); // 单次查询覆盖全部分组（不做 N+1）
          const stored = readTeamStoredShapes(db); // 同上：一次查询给全部原始形态
          send(res, 200, {
            teams: listTeams(db).map((team) =>
              teamListRow(team, used.get(team.id) ?? 0, stored.get(team.id) ?? storedFallbackOf(team)),
            ),
          });
          return;
        }
        if (method === 'POST') {
          // C1：先 await 读体再开库（同 roles POST）
          const body = await readJsonBody(req);
          send(res, 200, { team: createTeam(openDb(), body, idGen) });
          return;
        }
        return methodNotAllowed(res, 'GET, POST');
      }
      if (parts.length === 2) {
        const segment = decodeSegment(parts[1]!);
        // M15（设计 §25.3 / D70）：复制预分组——立即创建（1 行 + N 成员行同一事务），
        // body {sourceId, name?}；成员顺序、团队约定与流程图（深拷贝 + 重生 id）原样复制。
        if (segment === 'duplicate') {
          if (method !== 'POST') return methodNotAllowed(res, 'POST');
          // C1：先 await 读体再开库（同 teams POST）
          const input = readDuplicateInput(await readJsonBody(req), 'team');
          const team = duplicateTeam(openDb(), input, idGen);
          if (team === undefined) throw new NotFoundError('team', input.sourceId);
          send(res, 200, { team });
          return;
        }
        const id = segment;
        // M28-3 / §6.3：单个分组（编辑器打开时的唯一图数据源）——flow 组带完整 graph；
        // 坏图的 flow 组给 storedKind:'flow' + graphError（kind 仍按降级后的读口径给）供修复
        if (method === 'GET') {
          const db = openDb();
          const team = getTeam(db, id);
          if (team === undefined) throw new NotFoundError('team', id);
          send(res, 200, {
            team: teamDetailRow(
              team,
              countActiveRoomsByTeam(db).get(team.id) ?? 0,
              readTeamStoredShape(db, id) ?? storedFallbackOf(team),
            ),
          });
          return;
        }
        if (method === 'PUT') {
          // C1：同 teams POST——await 之后才取库句柄
          const body = await readJsonBody(req);
          const team = updateTeam(openDb(), id, body, idGen);
          if (team === undefined) throw new NotFoundError('team', id);
          send(res, 200, { team });
          return;
        }
        if (method === 'DELETE') {
          if (!deleteTeam(openDb(), id)) throw new NotFoundError('team', id);
          send(res, 200, { ok: true });
          return;
        }
        return methodNotAllowed(res, 'GET, PUT, DELETE');
      }
      return sendNotFound(res, url.pathname);
    }

    if (head === 'sessions') {
      // /teamagents/sessions/:sessionId[/(enable|disable|messages|flow-run)]——按会话寻址的
      // 房间路由（messages 增量轮询是 M2-2 群聊页签的数据源）。
      if (parts.length === 2) {
        if (method !== 'GET') return methodNotAllowed(res, 'GET');
        const sessionId = decodeSegment(parts[1]!);
        const db = openDb();
        // M28-3 / §6.4：房间状态带 flow 视图（普通组 {kind:'plain'}）；flow 由 flowSnapshot 算好传入，
        // rooms.ts 不 import flow.ts（无运行时循环，见 getRoomState 注释）。
        send(res, 200, getRoomState(db, sessionId, flowSnapshot(db, sessionId)));
        return;
      }
      if (parts.length === 3 && parts[2] === 'flow-run') {
        // M28-3 / §6.3：流程运行（GET 看状态；POST start/decide/stop）。
        // 未开启房间 / 未知会话 → 404 三段式；坏 JSON / 未知 action → 400 三段式。
        const sessionId = decodeSegment(parts[1]!);
        if (method === 'GET') {
          const db = openDb();
          if (!roomExists(db, sessionId)) throw new NotFoundError('room', sessionId);
          const flow = flowSnapshot(db, sessionId);
          const warnings = flow.kind === 'flow' ? await flowWarningList(db, sessionId) : [];
          send(res, 200, warnings.length === 0 ? { flow } : { flow, warnings });
          return;
        }
        if (method !== 'POST') return methodNotAllowed(res, 'GET, POST');
        // 先判房间再读体（404 优先于 400），且读体之前不持有库句柄（C1）
        if (!roomExists(openDb(), sessionId)) throw new NotFoundError('room', sessionId);
        const body = await readJsonBody(req);
        const snapshot = runFlowCommand(openDb(), sessionId, body);
        const { note, ...flow } = snapshot;
        const warnings = flow.kind === 'flow' ? await flowWarningList(openDb(), sessionId) : [];
        send(res, 200, {
          flow,
          ...(note === undefined ? {} : { note }),
          ...(warnings.length === 0 ? {} : { warnings }),
        });
        return;
      }
      if (parts.length === 3 && parts[2] === 'messages') {
        if (method !== 'GET') return methodNotAllowed(res, 'GET');
        const sessionId = decodeSegment(parts[1]!);
        const after = readAfterQuery(url);
        const db = openDb();
        if (!roomExists(db, sessionId)) throw new NotFoundError('room', sessionId); // 未开启 → 404 三段式
        send(res, 200, listRoomMessages(db, sessionId, after));
        return;
      }
      if (parts.length === 3 && parts[2] === 'reset-team') {
        // v1.14：团队重置 = 成员全量重置（空体也走 JSON 解析，坏 JSON 仍是 400 三段式）。
        if (method !== 'POST') return methodNotAllowed(res, 'POST');
        const sessionId = decodeSegment(parts[1]!);
        await readJsonBody(req);
        send(
          res,
          200,
          resetTeam(openDb(), sessionId, { gen: idGen, subagents: pluginCtx?.subagents as SubagentsService | undefined }),
        );
        return;
      }
      if (parts.length === 3 && parts[2] === 'interrupt') {
        // M4-1：用户停止成员（running/error 才可停；状态机 aborted→ended 复用 + 乐观快路径）
        if (method !== 'POST') return methodNotAllowed(res, 'POST');
        const sessionId = decodeSegment(parts[1]!);
        const body = (await readJsonBody(req)) as { roleId?: unknown } | null;
        const roleId = body?.roleId;
        if (typeof roleId !== 'string' || roleId.trim() === '') {
          throw new BadRequestError(
            'roleId 必须是非空字符串',
            `请求体形如 {"roleId":"role-…"}；roleId 取 GET /teamagents/sessions/${sessionId} 的 roster 里的成员 id。`,
          );
        }
        try {
          send(res, 200, interruptMember(openDb(), { sessionId, roleId }, { gen: idGen, subagents: pluginCtx?.subagents as SubagentsService | undefined }));
        } catch (error) {
          // 非名册成员 → 404（brief 口径）；其余（不可停/中断失败/房间未开启）按各自三段式出口
          if (error instanceof InterruptError && error.code === 'member-not-found') throw new NotFoundError('member', roleId);
          throw error;
        }
        return;
      }
      if (parts.length === 3 && (parts[2] === 'enable' || parts[2] === 'disable')) {
        if (method !== 'POST') return methodNotAllowed(res, 'POST');
        const sessionId = decodeSegment(parts[1]!);
        if (parts[2] === 'enable') {
          const input = readRoomEnableInput(await readJsonBody(req));
          // M8 / D32：用 live Agent 的会话工作区建 `<cwd>/.teamagents/<roomId>/`；拿不到或创建
          // 失败 = null（开启照常成功，下面的 system 提示说明降级；agent/created 会再兜底）。
          let liveAgent: LeadAgent | undefined;
          try {
            liveAgent = pluginCtx?.agents?.get?.(sessionId) as LeadAgent | undefined;
          } catch {
            liveAgent = undefined; // Agent 表面读取失败：按「工作区未知」降级，不阻塞开启
          }
          const scratchDir = ensureRoomScratch(liveAgent, sessionId);
          const room = await enableRoom(openDb(), { sessionId, ...input, scratchDir }, {
            sessionCheck,
            gen: idGen,
          });
          attachToLiveAgent(room.sessionId); // enable 成功即挂章程（拿不到 live Agent 时由 agent/created 兜底）
          if (room.scratchDir === null) postScratchUnavailableNotice(room.sessionId); // 降级可见，不阻塞开启
          const warnings = await flowWarningList(openDb(), room.sessionId);
          send(res, 200, {
            room: { sessionId: room.sessionId, teamName: room.teamName, memberCount: room.memberCount },
            ...(warnings.length === 0 ? {} : { warnings }),
          });
          return;
        }
        disableRoom(openDb(), sessionId);
        leadScopes.detach(sessionId); // 取消成功即卸章程
        send(res, 200, { ok: true });
        return;
      }
      return sendNotFound(res, url.pathname);
    }

    sendNotFound(res, url.pathname);
  } catch (error) {
    sendFailure(res, error);
  }
}

/**
 * 分组列表行（M28-3 / §6.3）：卡片够用的字段 + `kind / memberCount / usedByRooms`，
 * **不带 graph**（图走 GET /teams/:id）。`prompt` 保留（旧配置页的「含团队约定」徽标要用）。
 * M28-3 修复轮：补 `storedKind / graphError / nodeCount / edgeCount`——卡片徽标「N 节点 · M 分支」
 * 不再需要 detail，坏图的 flow 组在列表里也能被认出来（`kind` 是降级后的值）。
 */
function teamListRow(team: Team, usedByRooms: number, stored: StoredTeamShape): Record<string, unknown> {
  return {
    id: team.id,
    name: team.name,
    description: team.description,
    prompt: team.prompt,
    kind: team.kind,
    storedKind: stored.storedKind,
    memberCount: team.roles.length,
    usedByRooms,
    nodeCount: stored.graph?.nodes.length ?? 0,
    edgeCount: stored.graph?.edges.length ?? 0,
    graphError: stored.graphError,
    roles: team.roles,
  };
}

/** 单个分组（编辑器唯一图数据源，§6.3）：flow 组带完整 graph；plain 组不带该键 */
function teamDetailRow(team: Team, usedByRooms: number, stored: StoredTeamShape): Record<string, unknown> {
  const row = teamListRow(team, usedByRooms, stored);
  // 用原始形态判定：坏图的 flow 组没有图可给（graphError 说明原因，编辑器走「重传合法 graph」修复）
  if (stored.storedKind === 'flow' && stored.graph !== null) row.graph = stored.graph;
  return row;
}

/** 原始形态的兜底（读不到时按降级后的 team 推定；正常路径不会命中） */
function storedFallbackOf(team: Team): StoredTeamShape {
  return { storedKind: team.kind, graph: team.graph, graphError: null };
}

/**
 * POST /sessions/:id/flow-run 的请求体 → 引擎调用（M28-3 / §6.3）：
 * `{action:'start',task}` / `{action:'decide',branch,reason?}` / `{action:'stop'}`。
 * 参数上限与工具面同口径（共用 tools.ts 的常量）；引擎抛的 FlowError 由 sendFailure 统一
 * 映射 400 三段式。
 */
function runFlowCommand(db: SqlWriter, sessionId: string, body: unknown): FlowSnapshot {
  const input: Record<string, unknown> =
    typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
  const action = input.action;
  if (action === 'start') {
    const task = typeof input.task === 'string' ? input.task.trim() : '';
    if (task.length > FLOW_TASK_MAX_CHARS) {
      throw new BadRequestError(
        `task 过长（${task.length} 字，上限 ${FLOW_TASK_MAX_CHARS}）`,
        `task 传一句话的任务描述（1..${FLOW_TASK_MAX_CHARS} 字，它也是状态条与结束播报里的任务名）；更长的材料落成文件后在 task 里给路径。`,
      );
    }
    return startFlow(flowDepsOf(db), { roomId: sessionId, task });
  }
  if (action === 'decide') {
    const branch = typeof input.branch === 'string' ? input.branch : '';
    const reason = typeof input.reason === 'string' ? input.reason.trim().slice(0, FLOW_REASON_MAX_CHARS) : '';
    return decideFlow(flowDepsOf(db), { roomId: sessionId, branch, reason });
  }
  if (action === 'retry') {
    return retryFlow(flowDepsOf(db), { roomId: sessionId });
  }
  if (action === 'stop') {
    // M28-3 修复轮：只有「run 未结束且还有待结算成员」才需要中断通道——否则交给引擎自然出
    // run-idle / 正常停止（预检过宽会把「本来就没事可停」也说成 interrupt-unavailable）。
    const run = readFlowState(db, sessionId);
    const pending = run === null || run.status === 'ended' ? 0 : run.pending.length;
    if (pending > 0 && typeof pluginCtx?.subagents?.interrupt !== 'function') {
      throw new BadRequestError(
        '停止流程需要中断在跑成员，但当前宿主组合没有 subagents.interrupt',
        '重启 DSH（正常组合由插件 inject 声明保证 subagents 服务在位）；或先等成员自然结束再 stop。',
        // 与 `teamagents_flow_run` 同码同第三段（工具侧见 tools.ts 的 interrupt-unavailable 分支）
        `流程还有 ${pending} 名成员待结算，需要中断通道；请求未被处理，流程状态未改动。`,
      );
    }
    return stopFlow(flowDepsOf(db), { roomId: sessionId });
  }
  throw new BadRequestError(
    `未知 action ${typeof action === 'string' ? `「${action}」` : JSON.stringify(action) ?? '（未传）'}（可用：start、decide、stop、retry）`,
    'start 带 task；decide 带 branch（reason 可选）；stop / retry 无参数；看状态用 GET /teamagents/sessions/:sessionId/flow-run。',
  );
}

/**
 * 房间配置提示（v1.16 / W2）：preset 清单 best-effort + 快照差异；任何失败都不阻塞
 * enable / flow-run 响应（清单读取失败时仍给快照差异提示，preset 存在性检查跳过）。
 */
async function flowWarningList(db: SqlWriter, sessionId: string): Promise<string[]> {
  try {
    let catalog: Awaited<ReturnType<typeof listPresetCatalog>> | undefined;
    try {
      catalog = await listPresetCatalog();
    } catch {
      catalog = undefined;
    }
    return roomConfigWarnings(db, sessionId, catalog);
  } catch {
    return [];
  }
}

/** '/teamagents/roles/x' → ['roles','x']；'/teamagents' 与尾斜杠 → []；空段忽略 */
function routeParts(pathname: string): string[] {
  return pathname.slice(ROUTE_PREFIX.length).split('/').filter((part) => part !== '');
}

/**
 * messages 轮询的 after 查询参数：缺省（或空值）= 0 从头拉取；非负整数（安全整数
 * 范围内）= 已读到的最大房内 seq。其余形态 400 三段式（自愈：怎么改）。
 */
function readAfterQuery(url: URL): number {
  const raw = url.searchParams.get('after');
  if (raw === null || raw === '') return 0;
  if (!/^\d+$/.test(raw)) {
    throw new BadRequestError(
      `查询参数 after 必须是非负整数（收到 ${JSON.stringify(raw)}）`,
      'after 传已读到的最大消息 seq（上一轮响应的 lastSeq）；省略或传 0 从头拉取，例如 ?after=42。',
    );
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value)) {
    throw new BadRequestError('查询参数 after 超出安全整数范围', 'after 传正常的消息 seq 数值即可（上一轮响应的 lastSeq）。');
  }
  return value;
}

function decodeSegment(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

interface StatePayload {
  available: boolean;
  counts: { roles: number; teams: number };
  /**
   * 数据目录诊断（M10 / 设计 §12）：version = schema 版本；home = 数据目录展示路径
   * （家目录下用 `~/...` 缩写）；path = 实际使用的库文件绝对路径（迁移回退时是旧路径）；
   * migratedFrom = 本次启动是否发生过旧库复制迁移；迁移失败回退时附加 migrationError 诊断。
   */
  db: {
    version: number | null;
    home: string;
    path: string;
    migratedFrom: boolean;
    migrationError?: string;
  };
  reason: string | null;
}

/** state 的 db 段：打开成功给版本号，失败给 null；home/path 始终反映实际落点 */
function buildStateDb(db: { userVersion(): number } | null): StatePayload['db'] {
  // 迁移回退时 databasePath() 指向旧库：home/path 都按实际落点展示，不假装在新目录
  const file = resolve(databasePath());
  const migration = lastMigration();
  const segment: StatePayload['db'] = {
    version: db === null ? null : db.userVersion(),
    home: displayPath(dirname(file)),
    path: file,
    migratedFrom: migration !== null && migration.ok,
  };
  // 旧库复制失败但已回退旧路径可用：不冒充故障（available 仍 true），把诊断挂给用户看
  if (migration !== null && !migration.ok) {
    segment.migrationError = migration.reason ?? '旧库复制迁移失败，已回退旧数据目录继续使用。';
  }
  return segment;
}

/** GET /teamagents/state：诊断（available/reason/db）+ 计数 */
function buildState(): StatePayload {
  try {
    // 这里直接开库收原始错误（不走 openDb 包装）：reason 要的是诊断原文
    const db = openDatabase();
    return {
      available: true,
      counts: { roles: countRoles(db), teams: countTeams(db) },
      db: buildStateDb(db),
      reason: null,
    };
  } catch (error) {
    // 打不开（版本过高/目录坏/被锁）：先按失败现场取 db 诊断，再丢弃连接让下次请求重开
    const reason = describeOpenError(error);
    const db = buildStateDb(null);
    closeDatabase();
    return {
      available: false,
      counts: { roles: 0, teams: 0 },
      db,
      reason,
    };
  }
}

interface ModelCatalogEntry {
  provider: string;
  model: string;
  reasoningEfforts: string[];
}

/** GET /teamagents/models：llm 服务 best-effort 枚举；服务不在/枚举失败 → 空列表，不抛错 */
async function listModelsCatalog(): Promise<{ models: ModelCatalogEntry[] }> {
  const llm = pluginCtx?.get?.('llm');
  if (llm === undefined || typeof llm.listProviders !== 'function' || typeof llm.listModels !== 'function') {
    return { models: [] };
  }
  try {
    const providers = (await llm.listProviders()) as Array<{ id?: unknown }>;
    if (!Array.isArray(providers)) return { models: [] };
    const models: ModelCatalogEntry[] = [];
    for (const provider of providers) {
      if (typeof provider?.id !== 'string') continue;
      let listed: unknown;
      try {
        listed = await llm.listModels(provider.id);
      } catch {
        continue; // 单个 provider 失败跳过，不拖垮整张表
      }
      if (!Array.isArray(listed)) continue;
      for (const info of listed) {
        const model = (info as { id?: unknown } | undefined)?.id;
        if (typeof model !== 'string') continue;
        models.push({ provider: provider.id, model, reasoningEfforts: await reasoningEffortsOf(llm, provider.id, model) });
      }
    }
    return { models };
  } catch {
    return { models: [] };
  }
}

/** 单个 provider/model 的可选强度档位（resolveModelInfo 也是 best-effort） */
async function reasoningEffortsOf(llm: any, provider: string, model: string): Promise<string[]> {
  if (typeof llm.resolveModelInfo !== 'function') return [];
  try {
    const resolved = (await llm.resolveModelInfo(provider, model)) as
      | { reasoning?: { efforts?: Array<{ id?: unknown }> } }
      | undefined;
    const efforts = resolved?.reasoning?.efforts;
    if (!Array.isArray(efforts)) return [];
    return efforts.map((effort) => effort?.id).filter((id): id is string => typeof id === 'string');
  } catch {
    return [];
  }
}

/** GET /teamagents/presets 的一条 preset 投影（字段按 agentPresets.list() 实际形状；order 不投影） */
interface PresetCatalogEntry {
  id: string;
  name?: string;
  description?: string;
  /** 该 preset 的激活失败诊断（宿主 AgentPreset.broken：string，仅激活失败时存在） */
  broken?: string;
}

interface PresetCatalog {
  available: boolean;
  presets: PresetCatalogEntry[];
  /** available:false 时的中文诊断（配置页据此显示降级提示） */
  reason?: string;
}

/**
 * GET /teamagents/presets：Agent preset 列表（M9，设计 §20.3 / D38）。
 * `agentPresets` 是**可选**服务（`pluginCtx?.get?.('agentPresets')`，不新增 hard inject）：
 * - 服务缺失 / 服务对象无 `list()` / `list()` 抛错 / 返回非数组 → `{available:false, presets:[], reason}`
 *   （HTTP 200，reason 区分「未提供 agentPresets」「未提供 list()」与读取失败），
 *   配置页降级为「继承 Lead 的组合」+ 当前绑定项（不阻塞其它字段编辑）；
 * - 成功 → `{available:true, presets:[{id, name?, description?, broken?}]}`（`broken` 是 preset
 *   激活失败的中文/英文诊断原文，供配置页提示「该 preset 当前不可部署」）。
 */
async function listPresetCatalog(): Promise<PresetCatalog> {
  const presets = pluginCtx?.get?.('agentPresets') as { list?: () => Promise<unknown> } | undefined;
  if (presets === undefined) {
    return {
      available: false,
      presets: [],
      reason:
        'Agent preset 服务不可用（当前 DSH 组合未提供 agentPresets）：角色先按「继承 Lead 组合」运行；需要 preset 时请确认宿主的 agent-preset 插件已装载后重试。',
    };
  }
  if (typeof presets.list !== 'function') {
    return {
      available: false,
      presets: [],
      reason:
        'Agent preset 服务不可用（未提供 list()）：角色先按「继承 Lead 组合」运行；请确认宿主的 agentPreset 服务版本匹配后重试。',
    };
  }
  let rows: unknown;
  try {
    rows = await presets.list();
  } catch (error) {
    return {
      available: false,
      presets: [],
      reason: `Agent preset 列表读取失败：${errorText(error)}；角色可先按「继承 Lead 组合」运行，修复 preset 声明后重启 DSH 再试。`,
    };
  }
  if (!Array.isArray(rows)) {
    return {
      available: false,
      presets: [],
      reason: 'Agent preset 服务返回了非数组结果：按「继承 Lead 组合」降级；稍后重试或重启 DSH。',
    };
  }
  const list: PresetCatalogEntry[] = [];
  for (const row of rows) {
    const entry = row as { id?: unknown; name?: unknown; description?: unknown; broken?: unknown } | null | undefined;
    if (typeof entry?.id !== 'string' || entry.id === '') continue; // 形状不对的行跳过，不拖垮整包
    list.push({
      id: entry.id,
      ...(typeof entry.name === 'string' ? { name: entry.name } : {}),
      ...(typeof entry.description === 'string' ? { description: entry.description } : {}),
      ...(typeof entry.broken === 'string' ? { broken: entry.broken } : {}),
    });
  }
  return { available: true, presets: list };
}

/** 业务错误的 state 段：库通常健康；读不出来退回静态文案（不让 state 段把 400 变成崩溃） */
function safeLibraryState(): string {
  try {
    const roles = listRoles(openDb());
    const names = roles.map((role) => role.name).join('、');
    return `当前共 ${roles.length} 个角色${names === '' ? '' : `（${names}）`}、${countTeams(openDb())} 个预分组。`;
  } catch {
    return '数据库暂不可读，无法给出当前角色库状态。';
  }
}

/** roleIds 无效时的 state 段：直接给出可用 id，照着改就能过 */
function safeValidRolesState(): string {
  try {
    const roles = listRoles(openDb());
    if (roles.length === 0) return '当前没有任何角色：先 POST /teamagents/roles 创建角色，再在预分组里引用 roleIds。';
    return `当前有效角色：${roles.map((role) => `${role.name}（${role.id}）`).join('、')}。`;
  } catch {
    return '数据库暂不可读，无法列出有效角色 id。';
  }
}

/** 错误统一出口：业务错误 → 400/404 三段式；库故障 → 丢弃连接回 503 三段式 */
function sendFailure(res: ServerResponse, error: unknown): void {
  if (error instanceof BadRequestError) {
    sendError(res, 400, error.summary, error.hint, error.state);
    return;
  }
  if (error instanceof NotFoundError) {
    if (error.kind === 'room') {
      // 会话未开启群聊：messages 轮询口径（未开启 404 三段式，与 state 路由的两态语义并存）
      sendError(
        res,
        404,
        `会话 ${error.id} 未开启 TeamAgents 群聊`,
        `群消息只在已开启的房间会话上可读；GET /teamagents/sessions/${error.id} 确认状态，或 POST /teamagents/sessions/${error.id}/enable 开启后再拉取。`,
        roomErrorState('room-not-enabled', error.id),
      );
      return;
    }
    if (error.kind === 'member') {
      sendError(
        res,
        404,
        `名册里没有成员 roleId「${error.id}」`,
        'GET /teamagents/sessions/:sessionId 的 roster 取成员的 roleId 后再操作（成员栏停止按钮传的就是它）。',
        '请求未被处理，数据未改动；成员 roleId 以 GET /teamagents/sessions/:sessionId 的 roster 为准。',
      );
      return;
    }
    const label = error.kind === 'role' ? '角色' : '预分组';
    const list = error.kind === 'role' ? 'roles' : 'teams';
    sendError(
      res,
      404,
      `${label} ${error.id} 不存在`,
      `它可能已被删除；GET /teamagents/${list} 查看当前列表后再操作。`,
      safeLibraryState(),
    );
    return;
  }
  if (error instanceof FlowGraphInvalidError) {
    // flow 组图校验：第三段用图自身状态（不是库状态）
    sendError(res, 400, error.issue.summary, error.issue.hint, error.graphState);
    return;
  }
  if (error instanceof TeamKindImmutableError) {
    // plain ↔ flow 不可互转（会不可逆丢图）：第三段给组名与当前模式
    sendError(res, 400, error.message, '要换模式请新建或复制一个任务组（复制后可改模式语义仍然成立）；现有分组保持原模式。', error.state());
    return;
  }
  if (error instanceof FieldValidationError) {
    sendError(res, 400, error.issue.summary, error.issue.hint, safeLibraryState());
    return;
  }
  if (error instanceof DuplicateRoleNameError) {
    sendError(
      res,
      400,
      `角色名「${error.requested}」与已有角色「${error.existing}」重名（角色名不区分大小写）`,
      '换一个角色名，或用 PUT /teamagents/roles/<id> 直接修改那个既有角色。',
      safeLibraryState(),
    );
    return;
  }
  if (error instanceof UnknownRoleIdsError) {
    sendError(
      res,
      400,
      error.message,
      '先 GET /teamagents/roles 查看有效角色 id，再按期望的成员顺序提交 roleIds。',
      safeValidRolesState(),
    );
    return;
  }
  if (error instanceof FlowError) {
    // M28-3 / §6.3：流程运行面的可预期失败（引擎三段式原样出 400；缺 action 的坏请求是
    // BadRequestError 的 400 分支，两者互不遮蔽）
    const parts = describeFlowError(error);
    sendError(res, 400, parts.summary, parts.hint, parts.state);
    return;
  }
  if (error instanceof RoomError) {
    // 房间层可预期失败：400 三段式（state 由 describeRoomError 按 code 统一产出）
    const parts = describeRoomError(error);
    sendError(res, 400, parts.summary, parts.hint, parts.state);
    return;
  }
  if (error instanceof InterruptError) {
    // 中断的可预期失败（不可停/中断通道异常）：400 三段式（三段由 interrupt.ts 完整产出）
    const parts = describeInterruptError(error);
    sendError(res, 400, parts.summary, parts.hint, parts.state);
    return;
  }
  if (error instanceof SessionCheckUnavailableError) {
    // 宿主会话核验面不可用：与库故障同级的 503（不是请求姿势问题），重试可自愈
    sendError(
      res,
      503,
      'TeamAgents 无法核验会话状态',
      '稍后重试；若持续失败，说明宿主的 sessionQuery 服务不可用，重启 DSH 后再开启群聊。',
      `原因：${errorText(error.cause)}`,
    );
    return;
  }
  if (error instanceof DatabaseUnavailableError) {
    // 先按失败现场取诊断（回退态要指向旧库路径）再丢弃连接等重开（自愈）
    const diagnosis = describeOpenError(error.cause);
    closeDatabase();
    sendError(
      res,
      503,
      'TeamAgents 数据库暂不可用',
      '稍后重试；若持续失败，检查数据目录权限或升级 TeamAgents 插件后重启 DSH。',
      diagnosis,
    );
    return;
  }
  // 意料之外的错误（读写中途失败/代码缺陷）：同样丢弃连接等重开，带上原始错误便于定位
  closeDatabase();
  sendError(res, 500, 'TeamAgents 路由内部错误', '这是插件缺陷，不是请求姿势问题；重试无效请反馈给插件维护者。', errorText(error));
}

function errorText(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = chunk as Buffer;
    size += buffer.length;
    if (size > 2 * 1024 * 1024) {
      throw new BadRequestError('请求体过大（上限 2 MiB）', '角色/预分组的配置都很小；若贴了超长提示词，拆短后重试。');
    }
    chunks.push(buffer);
  }
  const text = Buffer.concat(chunks).toString('utf8').trim();
  if (text === '') return {}; // 空体按空对象处理（PUT 空体 = 无字段更新）
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new BadRequestError('请求体不是合法 JSON', '请求体必须是一个 JSON 对象，例如 {"name":"Reviewer"}。');
  }
}

function methodNotAllowed(res: ServerResponse, allowed: string): void {
  sendError(res, 405, `不支持的方法（该端点允许：${allowed}）`, `改用 ${allowed} 里的方法访问这个端点。`, '请求未被处理，数据未改动。');
}

function sendNotFound(res: ServerResponse, pathname: string): void {
  sendError(
    res,
    404,
    `未知路由 ${pathname}`,
    '可用路由：/teamagents/state、/teamagents/models、/teamagents/presets、/teamagents/roles[/:id|/duplicate]、/teamagents/teams[/:id|/duplicate]、/teamagents/sessions/:sessionId[/enable|/disable|/messages|/interrupt|/reset-team|/flow-run]。',
    '请求未被处理，数据未改动。',
  );
}

function sendError(res: ServerResponse, status: number, summary: string, hint: string, state: string): void {
  send(res, status, { error: { summary, hint, state } });
}

function send(res: ServerResponse, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  // CORS 头已在 handleRequest 入口按 Origin 设好（A1），这里不再重复设置
  res.end(JSON.stringify(body));
}

/**
 * 跨源放行，规则照抄 stock-push / handoff（按 Origin 分层，绝不再无条件 `ACAO: *`）：
 *
 * - 没有 `Origin`（同源请求 / 非浏览器）→ 不设 ACAO（同源本来不受 CORS 限制）；
 * - `Origin: null`（桌面壳 `file://` 渲染器）→ `ACAO: null`；
 * - `Origin: dsh-app://…`（Desktop 壳页面源）→ 回显该 origin（防御：客户端已走原生协议转发）；
 * - `Origin` 的 host 与 `req.headers.host` 相同（`dsh web` 同源页面）→ 回显该 origin；
 * - 其它（陌生网页）→ 不设 ACAO，浏览器读不到响应体、也发不出带凭据的写请求。
 *
 * 始终带 `Vary: Origin`：响应是否带 ACAO 随 Origin 变化，中间缓存必须按 Origin 分桶。
 * 允许的方法覆盖本插件的全部写路由（角色/预分组 CRUD、enable/disable/interrupt）。
 * @param req - 原生请求（取 Origin 与 Host）。
 * @param res - 原生响应。
 */
function setCorsHeaders(req: IncomingMessage, res: ServerResponse): void {
  res.setHeader('vary', 'Origin');
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
  if (origin === undefined || origin === '') return;

  let allow: string | undefined;
  if (origin === 'null') {
    allow = 'null';
  } else if (origin.startsWith('dsh-app://')) {
    allow = origin;
  } else {
    let originHost: string | undefined;
    try {
      originHost = new URL(origin).host;
    } catch {
      originHost = undefined;
    }
    const requestHost = req.headers.host;
    if (originHost !== undefined && typeof requestHost === 'string' && originHost === requestHost) {
      allow = origin;
    }
  }
  if (allow === undefined) return;

  res.setHeader('access-control-allow-origin', allow);
  res.setHeader('access-control-allow-methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('access-control-allow-headers', 'accept, content-type');
  res.setHeader('access-control-max-age', '600');
}
