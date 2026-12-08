// 房间服务（M2-1 + M2-2）：enable/disable 校验链、房间行 + 成员快照落库、Lead 三件
// 工具的数据面；M2-2 追加投影数据面（loadProjectionRoom/resolveRoomForSession 给
// project.ts 的 foldEvent 喂房间与名册）与消息轮询读取（listRoomMessages）。
// 纯逻辑：不 import node:；数据库访问只经 SqlWriter 接口；时钟由 IdGen 注入；
// 会话存在/空白判定由 Host 注入一次读取回调（sessionCheck）——宿主的官方
// 只读面（sessionQuery）不进本层，测试给确定性假件。三段式报错的 summary/hint 在本层产出，
// state 段由 describeRoomError 统一补齐（路由与 Agent 工具共用一份文案）。
import {
  assertRolesExist,
  getRole,
  getTeam,
  type IdGen,
  type Role,
  type RoleLifecycle,
  type SqlDatabase,
  type SqlWriter,
  type Team,
} from './db.js';
import { parsePipelineDefinition } from './validation.js';

/** 房间成员快照（enable 时从角色库复制；此后角色库编辑不影响房间，设计 §4.3） */
export interface RoomMemberSnapshot {
  name: string;
  description: string;
  prompt: string;
  provider: string;
  model: string;
  reasoningEffort: string;
  color: string;
  /**
   * 内置卡通头像 id（M11，D41）：enable 时随角色一起固化进快照；空串 = 自动（客户端按
   * 角色名稳定散列取头像）。旧快照缺字段由 parseMemberSnapshot 回填空串。
   */
  avatar: string;
  /** 角色生命周期（M8，D29）：enable 时固化；旧快照缺字段由 parseMemberSnapshot 回填 resident */
  lifecycle: RoleLifecycle;
  /**
   * 绑定的 Agent preset id（M9，D36）：enable 时固化进快照（房间内稳定）；
   * 旧快照缺字段由 parseMemberSnapshot 回填空串（= 继承 Lead 组合）。
   */
  agentPreset: string;
}

/** REST/工具输出的名册行（GET /teamagents/sessions/:id 的 roster 契约形状） */
export interface RoomRosterEntry {
  roleId: string;
  name: string;
  description: string;
  color: string;
  /** 内置卡通头像 id（M11，D41）：空串照原样输出，客户端按角色名散列显示「自动」头像 */
  avatar: RoomMemberSnapshot['avatar'];
  memberStatus: string;
  lifecycle: RoomMemberSnapshot['lifecycle'];
  /** 绑定的 Agent preset id（M9）：空串照原样输出，客户端显示「继承」 */
  agentPreset: RoomMemberSnapshot['agentPreset'];
}

/** enable 成功后回给路由的房间摘要 */
export interface EnabledRoom {
  sessionId: string;
  teamName: string | null;
  memberCount: number;
  /** 会话临时目录绝对路径（M8，D32）；未传/创建失败 = null（降级不阻塞开启） */
  scratchDir: string | null;
}

/** 章程渲染所需的流水线摘要（M12 / T3：`rooms.pipeline` 非 NULL 时才注入 Lead 章程段） */
export interface LeadRoomPipeline {
  /** 阶段数（stages 声明数） */
  stages: number;
  /** 当前任务行数（进度条/章程里的「M 任务」） */
  tasks: number;
  /** 自动推进开关（autoAdvance=false 时 Lead 用 advance 驱动） */
  autoAdvance: boolean;
}

/** 章程渲染所需的房间输入（lead-scope.ts / charter.ts 消费） */
export interface LeadRoom {
  sessionId: string;
  teamName: string | null;
  scratchDir: string | null;
  /**
   * 分组级团队约定快照（M16 / D71，设计 §26.2）：enable 按 teamId 开启时复制 `teams.prompt`，
   * 手选 roleIds 开启为 `''`；旧房间由迁移 v10 回填空串。`''` = 无约定（章程零注入）。
   */
  teamPrompt: string;
  members: Array<RoomMemberSnapshot & { roleId: string }>;
  /** M12：已声明流水线时的摘要；未声明 = null/省略（charter 不渲染流水线段） */
  pipeline?: LeadRoomPipeline | null;
  /** M26 / D82–D84：房间流程与循环状态；未启用流程 = null/省略（charter 不渲染流程段） */
  flow?: RoomFlowState | null;
}

/** 房间流程快照（M26 / D82）：`rooms.flow_decl` 的解析形态；null = 本房间未启用流程 */
export interface RoomFlowDecl {
  /** 循环内可被派发的角色名（顺序无意义） */
  roles: string[];
  /** 进入循环前是否必须有任务规划签发的方案审阅批准 */
  requireReview: boolean;
}

/** 方案审阅批准记录（M26 / D84）：只有「任务规划」能签发 */
export interface PlanReview {
  planPath: string;
  /** 本批任务清单（标题或编号）；`loop_start` 的 task 必须在清单内 */
  tasks: string[];
  approvedAt: string;
  approvedBy: string;
  /** 已被消费的任务（每个任务只能进一次循环） */
  consumed: string[];
}

/** 房间流程运行时状态（Host 工具 / REST / Client 共用） */
export interface RoomFlowState {
  enabled: boolean;
  roles: string[];
  requireReview: boolean;
  loopState: 'idle' | 'active';
  loopTask: string;
  planReview: PlanReview | null;
}

/** `rooms.flow_decl` 原始值 → 流程声明：'' / 坏 JSON / roles 空 → null（读路径不崩） */
export function parseFlowDecl(raw: string): RoomFlowDecl | null {
  if (raw === '') return null;
  try {
    const parsed = JSON.parse(raw) as { roles?: unknown; requireReview?: unknown };
    const roles = Array.isArray(parsed.roles)
      ? parsed.roles.filter((role): role is string => typeof role === 'string' && role !== '')
      : [];
    if (roles.length === 0) return null;
    return { roles, requireReview: parsed.requireReview === true };
  } catch {
    return null;
  }
}

/** 流程声明 → 库列（null / 空 roles 一律 `''`） */
export function serializeFlowDecl(decl: RoomFlowDecl | null): string {
  if (decl === null || decl.roles.length === 0) return '';
  return JSON.stringify({ roles: decl.roles, requireReview: decl.requireReview });
}

/** `rooms.plan_review` 原始值 → 批准记录：'' / 坏 JSON → null */
export function parsePlanReview(raw: string): PlanReview | null {
  if (raw === '') return null;
  try {
    const parsed = JSON.parse(raw) as Partial<PlanReview>;
    if (typeof parsed.planPath !== 'string') return null;
    const tasks = Array.isArray(parsed.tasks)
      ? parsed.tasks.filter((task): task is string => typeof task === 'string' && task !== '')
      : [];
    const consumed = Array.isArray(parsed.consumed)
      ? parsed.consumed.filter((task): task is string => typeof task === 'string' && task !== '')
      : [];
    return {
      planPath: parsed.planPath,
      tasks,
      consumed,
      approvedAt: typeof parsed.approvedAt === 'string' ? parsed.approvedAt : '',
      approvedBy: typeof parsed.approvedBy === 'string' ? parsed.approvedBy : '',
    };
  } catch {
    return null;
  }
}

/**
 * 房间级流程设置（M26 / D82）：启用/关闭/改角色集合。循环进行中一律拒绝（先 end）。
 * 角色名必须在**房间名册**里（否则循环里派不出去）。
 * @throws RoomError 三段式（未开启 / 循环中 / 角色缺失 / 角色为空）
 */
export function updateRoomFlow(
  db: SqlWriter,
  input: { roomId: string; enabled: boolean; roles: readonly string[]; requireReview: boolean },
): RoomFlowState {
  const row = getRoomRow(db, input.roomId);
  if (row === undefined) {
    throw new RoomError(
      'room-not-enabled',
      input.roomId,
      `会话 ${input.roomId} 未开启 TeamAgents 群聊`,
      '流程是房间级设置；先在空白会话上开启群聊（enable）再配置。',
    );
  }
  if (row.loop_state === 'active') {
    throw new RoomError(
      'loop-active',
      input.roomId,
      '循环进行中，不能修改流程设置',
      '先结束循环（teamagents_loop action:end 或页签上的「结束循环」），再改流程角色 / 开关。',
    );
  }
  let decl: RoomFlowDecl | null = null;
  if (input.enabled) {
    const roles = [...new Set(input.roles.map((role) => role.trim()).filter((role) => role !== ''))];
    if (roles.length === 0) {
      throw new RoomError(
        'roles-empty',
        input.roomId,
        '启用流程至少要选一个流程角色',
        'roles 传名册里的角色名（例如 ["方案细化","代码开发","代码审查","测试"]）；不想启用就传 enabled:false。',
      );
    }
    const names = new Set(listRoomMemberRows(db, row.id).map((member) => parseMemberSnapshot(member).name.toLowerCase()));
    const missing = roles.filter((role) => !names.has(role.toLowerCase()));
    if (missing.length > 0) {
      throw new RoomError(
        'flow-role-missing',
        input.roomId,
        `流程角色不在房间名册里：${missing.join('、')}`,
        '只选名册里的角色（GET /teamagents/sessions/:id 的 roster 可查）；要加角色请重新开房（房间名册是开启时的快照）。',
      );
    }
    decl = { roles, requireReview: input.requireReview };
  }
  db.prepare("UPDATE rooms SET flow_decl = ?, loop_state = 'idle', loop_task = '' WHERE id = ?").run(
    serializeFlowDecl(decl),
    row.id,
  );
  return loadRoomFlow(db, row.id)!;
}

/** 读房间流程状态（房间不存在 → undefined；未启用流程 → enabled=false 的零值） */
export function loadRoomFlow(db: SqlDatabase, sessionId: string): RoomFlowState | undefined {
  const row = getRoomRow(db, sessionId);
  if (row === undefined) return undefined;
  const decl = parseFlowDecl(row.flow_decl);
  return {
    enabled: decl !== null,
    roles: decl?.roles ?? [],
    requireReview: decl?.requireReview ?? false,
    loopState: row.loop_state === 'active' ? 'active' : 'idle',
    loopTask: row.loop_task,
    planReview: parsePlanReview(row.plan_review),
  };
}

/** 房间操作的可预期失败：400 三段式；code 供路由与工具选 state 文案 */
export type RoomErrorCode =
  | 'session-not-found'
  | 'session-not-blank'
  | 'already-enabled'
  | 'team-not-found'
  | 'team-empty'
  | 'team-no-enabled-members'
  | 'roles-empty'
  | 'roles-duplicate'
  | 'role-disabled'
  | 'flow-role-missing'
  | 'loop-active'
  | 'room-not-enabled'
  | 'room-locked';

/** 房间层错误（summary/hint 在本层，state 由 describeRoomError 按 code + sessionId 补） */
export class RoomError extends Error {
  constructor(
    readonly code: RoomErrorCode,
    readonly sessionId: string,
    readonly summary: string,
    readonly hint: string,
  ) {
    super(summary);
  }
}

/** enable 的外部能力注入（Host 装配用 sessionQuery 实现，测试给假件） */
export interface RoomEnableDeps {
  /**
   * 会话核验（M5-2 #13）：**一次**会话日志读取同时回答「存在」与「空白」两问——
   * 此前存在性/空白各读一次 listEvents，enable 一次请求读两遍同一份日志。
   * @returns exists=false = 宿主里没有该会话；exists=true 时 blank = 尚无任何 user/message 事件
   */
  sessionCheck: (sessionId: string) => Promise<{ exists: boolean; blank: boolean }>;
  /** 时钟（IdGen.now） */
  gen: IdGen;
}

interface RoomRow {
  id: string;
  team_id: string | null;
  team_name: string | null;
  status: string;
  enabled_at: string;
  last_activity: string;
  scratch_dir: string | null;
  /** M12：流水线定义 JSON（NULL = 未声明；只有 loadLeadRoom 的章程摘要会读它） */
  pipeline: string | null;
  /** M16 / D71：分组级团队约定快照（'' = 无约定；手选角色开启与旧房间均为 ''） */
  team_prompt: string;
  /** M26 / D82：流程声明快照 JSON（'' = 未启用流程；手选角色开启与旧房间均为 ''） */
  flow_decl: string;
  /** M26 / D83：开发循环状态（'idle' / 'active'） */
  loop_state: string;
  /** M26 / D83：当前循环的任务标识（idle 时 ''） */
  loop_task: string;
  /** M26 / D84：方案审阅批准记录 JSON（'' = 无） */
  plan_review: string;
}

interface RoomMemberRow {
  room_id: string;
  role_id: string;
  snapshot: string;
  child_session_id: string | null;
  child_name: string | null;
  member_status: string;
  joined_at: string | null;
  last_active_at: string | null;
  dispatch_count: number;
  /** M14 / D65：最近一次派发声明的工作区相对写域（JSON 字符串数组；缺省 '[]'） */
  write_scopes: string;
}

interface RoomMessageRow {
  room_id: string;
  seq: number;
  kind: string;
  author_role_id: string | null;
  author_name: string;
  content: string;
  ts: string;
  source_session: string | null;
  source_seq: number | null;
  meta: string | null;
}

/**
 * 快照列的 json 键序与 Role 字段一一对应（camelCase 出接口，设计 §4.3）。
 * `lifecycle`（M13 / D60；M24 / D80 收口）：按分组开启时传**分组生效值**，手选角色开启时
 * 取缺省 `resident`——房间快照始终固化生效值，房间内语义稳定（D3）。
 */
function snapshotOfRole(role: Role, lifecycle: RoleLifecycle = 'resident'): string {
  return JSON.stringify({
    name: role.name,
    description: role.description,
    prompt: role.prompt,
    provider: role.provider,
    model: role.model,
    reasoningEffort: role.reasoningEffort,
    color: role.color,
    avatar: role.avatar,
    lifecycle,
    agentPreset: role.agentPreset,
  });
}

/**
 * 快照 json → 成员视图（坏 json 不抛：缺字段退回空值，名册不崩）；导出给 member-status.ts 复用。
 * `lifecycle` 对 v4 之前写入的旧快照（没有该字段）回填 `resident`——旧房间语义就是常驻成员，
 * 升级后不需要迁移历史快照（M8 / D29）；`agentPreset` 对 v5 之前的旧快照回填空串（M9 / D36，
 * 空 = 继承 Lead 组合，与旧房间语义一致）；`avatar` 对 v6 之前的旧快照回填空串（M11 / D41，
 * 空 = 自动头像，客户端按角色名散列——旧房间同样不需要迁移快照）。
 */
export function parseMemberSnapshot(row: { snapshot: string }): RoomMemberSnapshot {
  let parsed: Partial<RoomMemberSnapshot> = {};
  try {
    parsed = JSON.parse(row.snapshot) as Partial<RoomMemberSnapshot>;
  } catch {
    // 历史坏数据退回空快照，读路径不因此崩溃
  }
  return {
    name: typeof parsed.name === 'string' ? parsed.name : '',
    description: typeof parsed.description === 'string' ? parsed.description : '',
    prompt: typeof parsed.prompt === 'string' ? parsed.prompt : '',
    provider: typeof parsed.provider === 'string' ? parsed.provider : '',
    model: typeof parsed.model === 'string' ? parsed.model : '',
    reasoningEffort: typeof parsed.reasoningEffort === 'string' ? parsed.reasoningEffort : '',
    color: typeof parsed.color === 'string' ? parsed.color : '',
    avatar: typeof parsed.avatar === 'string' ? parsed.avatar : '',
    lifecycle: parsed.lifecycle === 'task' ? 'task' : 'resident',
    agentPreset: typeof parsed.agentPreset === 'string' ? parsed.agentPreset : '',
  };
}

/**
 * `room_members.write_scopes`（M14 / D65）→ 字符串数组：坏 JSON / 非数组 / 含非字符串项一律
 * 退回 `[]`（与 parseMemberSnapshot 同口径：历史脏数据不让读路径崩溃）。
 */
export function parseWriteScopes(raw: string): string[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  return parsed.filter((entry): entry is string => typeof entry === 'string');
}

function getRoomRow(db: SqlDatabase, sessionId: string): RoomRow | undefined {
  return db
    .prepare(
      'SELECT id, team_id, team_name, status, enabled_at, last_activity, scratch_dir, pipeline, team_prompt, flow_decl, loop_state, loop_task, plan_review FROM rooms WHERE id = ?',
    )
    .get(sessionId) as RoomRow | undefined;
}

function listRoomMemberRows(db: SqlDatabase, roomId: string): RoomMemberRow[] {
  return db
    .prepare('SELECT room_id, role_id, snapshot, child_session_id, child_name, member_status, joined_at, last_active_at, dispatch_count, write_scopes FROM room_members WHERE room_id = ? ORDER BY role_id ASC')
    .all(roomId) as RoomMemberRow[];
}

/** 房间是否存在（工具 when 条件每 step 派生 Lead 集合用，设计 §6.2） */
export function roomExists(db: SqlDatabase, sessionId: string): boolean {
  return getRoomRow(db, sessionId) !== undefined;
}

/** 读章程所需的房间（rooms + 成员快照投影 + 流水线摘要）；未开启返回 undefined */
export function loadLeadRoom(db: SqlDatabase, sessionId: string): LeadRoom | undefined {
  const row = getRoomRow(db, sessionId);
  if (row === undefined) return undefined;
  return {
    sessionId: row.id,
    teamName: row.team_name,
    scratchDir: row.scratch_dir,
    // M16 / D71：NOT NULL DEFAULT '' 列；防御式归一，旧 fixture/旧库都不会读到 undefined
    teamPrompt: typeof row.team_prompt === 'string' ? row.team_prompt : '',
    members: listRoomMemberRows(db, row.id).map((member) => ({
      roleId: member.role_id,
      ...parseMemberSnapshot(member),
    })),
    pipeline: leadRoomPipelineOf(db, row.id, row.pipeline),
    flow: loadRoomFlow(db, row.id) ?? null,
  };
}

/**
 * rooms.pipeline 列 → 章程用的摘要（M12 / T3）：未声明（NULL/坏 JSON）→ null；
 * 任务数直接数 room_tasks 行（章程只需「M 任务」的展示值，不解析任务内容）。
 */
function leadRoomPipelineOf(db: SqlDatabase, roomId: string, raw: string | null): LeadRoomPipeline | null {
  const definition = parsePipelineDefinition(raw);
  if (definition === null) return null;
  const count = db.prepare('SELECT COUNT(*) AS n FROM room_tasks WHERE room_id = ?').get(roomId) as { n: number };
  return { stages: definition.stages.length, tasks: count.n, autoAdvance: definition.autoAdvance };
}

/**
 * 落房间会话临时目录（M8 / D32；T2 的 enable 接线与 agent/created 兜底重试共用）。
 * 本层只负责存绝对路径——目录创建/`.gitignore` 由 Host 侧 src/scratch.ts 完成（rooms.ts 不 import node:）。
 * @returns 是否命中房间（false = 该会话没开启过 TeamAgents，调用方按需降级）
 */
export function setScratchDir(db: SqlDatabase, sessionId: string, dir: string): boolean {
  const result = db.prepare('UPDATE rooms SET scratch_dir = ? WHERE id = ?').run(dir, sessionId);
  return Number(result.changes) > 0;
}

/**
 * roleIds 里已停用的角色（M5 P1-6：Lead 裁定「enabled 真生效」）。
 * 保持入参顺序；不存在的 id 跳过——存在性另由 assertRolesExist 判定（错误优先级不变）。
 */
function disabledRolesOf(db: SqlDatabase, roleIds: readonly string[]): Role[] {
  const disabled: Role[] = [];
  for (const roleId of roleIds) {
    const role = getRole(db, roleId);
    if (role !== undefined && !role.enabled) disabled.push(role);
  }
  return disabled;
}

/** 已开启过的统一拒绝文案（外层检查与事务内并发复查共用，避免两份漂移） */
function raiseAlreadyEnabled(sessionId: string): never {
  throw new RoomError(
    'already-enabled',
    sessionId,
    `会话 ${sessionId} 已开启过 TeamAgents 群聊`,
    '先 POST /teamagents/sessions/' + sessionId + '/disable 取消当前房间（仅首条用户消息前可取消），再重新开启。',
  );
}

/**
 * 开启房间（校验链全 400 三段式，顺序固定：会话存在 → 空白 → 未开启过 → 分组/角色有效）。
 * M5 P1-6：角色的「启用」开关真生效——roleIds 含停用角色 → 400；按分组开启时跳过停用成员
 * （全停用 → 400）。已开启房间仍按快照运行（不受角色库后续改动影响）。
 * M8：成员快照同时固化角色的 `lifecycle`（D29，房间内稳定）；`scratchDir` 由 Host 解析并传入
 * （D32，本层只落库；未传/创建失败 = NULL，开启照常成功）。
 * M9：快照同时固化角色的 `agentPreset`（D36，房间内稳定）；空串照原样落库 = 继承 Lead 组合。
 * M13 / D60；M24 / D80 收口：按分组开启时 `lifecycle` 固化**分组生效值**（覆盖 ?? 常驻）；
 * 手选 roleIds 开启没有分组会话策略可继承，一律 `resident`。成员快照结构与语义不变。
 * M16 / D71：按分组开启时同时快照 `teams.prompt` 到 `rooms.team_prompt`（手选 roleIds → `''`）；
 * 此后改分组不影响已开启房间（D3），章程注入读的是快照。
 * 动作（单事务）：插 rooms 行 + room_members 快照（全员 not_started，**不拉起任何子代理**，
 * D13 惰性）+ 落一条 system 消息「群聊已开启，共 N 名成员」。
 */
export async function enableRoom(
  db: SqlWriter,
  input: {
    sessionId: string;
    teamId?: string;
    roleIds?: string[];
    scratchDir?: string | null;
    /** M26 / D82：按分组开启时是否启用分组流程（缺省 true）；手选角色开启忽略此字段 */
    flow?: boolean;
  },
  deps: RoomEnableDeps,
): Promise<EnabledRoom> {
  const sessionId = input.sessionId;
  const scratchDir = input.scratchDir ?? null;
  // M5-2 #13：一次日志读取同时拿到「存在 / 空白」两个结论（Host 的 sessionCheck 只调一次
  // listEvents）；两条 400 的错误优先级与三段式文案不变（存在 > 空白 > 已开启 > 分组/角色）。
  const session = await deps.sessionCheck(sessionId);
  if (!session.exists) {
    throw new RoomError(
      'session-not-found',
      sessionId,
      `会话 ${sessionId} 不存在`,
      '确认会话 id 无误（它必须是一个已存在的 DSH 会话）后再开启。',
    );
  }
  if (!session.blank) {
    throw new RoomError(
      'session-not-blank',
      sessionId,
      `会话 ${sessionId} 不是空白会话（已有用户消息）`,
      'TeamAgents 只能在新建的空白会话上开启；请换一个新建会话操作。',
    );
  }
  if (getRoomRow(db, sessionId) !== undefined) raiseAlreadyEnabled(sessionId);

  let teamId: string | null;
  let teamName: string | null;
  let roleIds: readonly string[];
  /**
   * 按分组开启时的生效会话策略（M13 / D60；M24 / D80）：`member.lifecycleOverride || 'resident'`
   * 由 db 层派生进 `TeamRoleEntry.lifecycle`。手选 roleIds 路径保持 null —— 快照取缺省常驻。
   */
  let lifecycleByRole: Map<string, RoleLifecycle> | null = null;
  /**
   * 团队约定快照（M16 / D71）：按 teamId 开启复制 `teams.prompt`；手选 roleIds 开启为 `''`
   * （手选没有分组级约定可快照）。与成员快照同事务落库，房间内此后改分组不再生效（D3）。
   */
  let teamPrompt = '';
  /** M26 / D82：流程声明快照（按分组开启且模板非空、且未显式 flow:false 时写入） */
  let flowDecl: RoomFlowDecl | null = null;
  if (input.teamId !== undefined) {
    const team: Team | undefined = getTeam(db, input.teamId);
    if (team === undefined) {
      throw new RoomError(
        'team-not-found',
        sessionId,
        `预分组 ${input.teamId} 不存在`,
        '它可能已被删除；GET /teamagents/teams 查看当前列表后换一个分组。',
      );
    }
    if (team.roles.length === 0) {
      throw new RoomError(
        'team-empty',
        sessionId,
        `预分组「${team.name}」名册为空`,
        '空分组无法建群；先 PUT /teamagents/teams/' + team.id + ' 给它配置 roleIds，或改用手选角色方式开启。',
      );
    }
    teamId = team.id;
    teamName = team.name;
    // M13 / D60：分组级生命周期覆盖——快照固化生效值（覆盖 ?? 角色默认），不是覆盖值本身。
    lifecycleByRole = new Map(team.roles.map((entry) => [entry.roleId, entry.lifecycle]));
    // M16 / D71：团队约定按分组快照（空串 = 无约定，章程零注入）
    teamPrompt = team.prompt;
    // M5 P1-6：按预分组开启时跳过停用成员（名册只含启用角色）；一个都不剩 → 400 三段式。
    const teamRoleIds = team.roles.map((entry) => entry.roleId);
    const disabledIds = new Set(disabledRolesOf(db, teamRoleIds).map((role) => role.id));
    roleIds = teamRoleIds.filter((roleId) => !disabledIds.has(roleId));
    if (roleIds.length === 0) {
      throw new RoomError(
        'team-no-enabled-members',
        sessionId,
        `预分组「${team.name}」没有启用的成员`,
        '该分组的角色都处于停用状态；在 TeamAgents 配置页启用至少一个角色，或改用手选角色方式开启。',
      );
    }
    // M26 / D82：流程声明快照——角色必须都在「启用后的名册」里，否则循环里派不出去。
    if (team.flowTemplate !== null && input.flow !== false) {
      const enabledNames = new Set(
        team.roles.filter((entry) => !disabledIds.has(entry.roleId)).map((entry) => entry.name.toLowerCase()),
      );
      const missing = team.flowTemplate.roles.filter((role) => !enabledNames.has(role.toLowerCase()));
      if (missing.length > 0) {
        throw new RoomError(
          'flow-role-missing',
          sessionId,
          `分组「${team.name}」的流程声明引用了不在名册里的角色：${missing.join('、')}`,
          '把这些角色加进分组并启用，或修改分组的流程声明（teamagents_team action:update 传 flowTemplate）后再开启房间。',
        );
      }
      flowDecl = { roles: [...team.flowTemplate.roles], requireReview: team.flowTemplate.requireReview };
    }
  } else {
    teamId = null;
    teamName = null;
    roleIds = input.roleIds ?? [];
    // 服务层防线：REST 层的 readRoomEnableInput 只挡得住走路由的请求；直调本函数
    // （M3 工具/内部装配）也得满足校验链的「roleIds 非空且全部存在」——空名单会建出
    // 0 成员房间，重复项会撞 PK(room_id, role_id) 裸 500。
    if (roleIds.length === 0) {
      throw new RoomError(
        'roles-empty',
        sessionId,
        '手选角色清单（roleIds）为空',
        '开启房间至少要选一个角色；GET /teamagents/roles 查看有效 id 后按期望顺序提交。',
      );
    }
    const seen = new Set<string>();
    for (const roleId of roleIds) {
      if (seen.has(roleId)) {
        throw new RoomError(
          'roles-duplicate',
          sessionId,
          `roleIds 含重复项：${roleId}`,
          '同一角色在一个房间里只能出现一次；去掉重复 id 后按期望顺序重排提交。',
        );
      }
      seen.add(roleId);
    }
    assertRolesExist(db, roleIds); // 无效 id → UnknownRoleIdsError（路由已有 400 映射）
    // M5 P1-6：停用角色不能被编进房间（存在性判过之后才看 enabled，错误优先级：无效 id > 停用）。
    const disabled = disabledRolesOf(db, roleIds);
    if (disabled.length > 0) {
      const names = disabled.map((role) => `「${role.name}」`).join('、');
      throw new RoomError(
        'role-disabled',
        sessionId,
        `角色${names}已停用`,
        '停用的角色不能编入房间；在 TeamAgents 配置页启用它，或从清单中移除后重试。',
      );
    }
  }

  const now = deps.gen.now();
  return db.transaction(() => {
    // 并发兜底复查：两个 enable 在 await 边界交错、都通过外层检查时（未来在检查与
    // 事务之间插入 await 即可出现），输家在这里得到 400 三段式，而不是撞 PRIMARY KEY。
    if (getRoomRow(db, sessionId) !== undefined) raiseAlreadyEnabled(sessionId);
    db.prepare(
      'INSERT INTO rooms (id, team_id, team_name, status, enabled_at, last_activity, scratch_dir, team_prompt, flow_decl) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(sessionId, teamId, teamName, 'active', now, now, scratchDir, teamPrompt, serializeFlowDecl(flowDecl));
    const insertMember = db.prepare(
      'INSERT INTO room_members (room_id, role_id, snapshot, child_session_id, child_name, member_status, joined_at, last_active_at, dispatch_count) VALUES (?, ?, ?, NULL, NULL, ?, NULL, NULL, 0)',
    );
    for (const roleId of roleIds) {
      const role = getRole(db, roleId)!;
      // 按分组开启：取该成员在分组里的生效值（含覆盖）；手选开启：lifecycleByRole 为 null → 常驻
      insertMember.run(sessionId, roleId, snapshotOfRole(role, lifecycleByRole?.get(roleId) ?? 'resident'), 'not_started');
    }
    insertRoomMessage(db, {
      roomId: sessionId,
      kind: 'system',
      authorRoleId: null,
      authorName: 'TeamAgents',
      content:
        flowDecl === null
          ? `群聊已开启，共 ${roleIds.length} 名成员`
          : `群聊已开启，共 ${roleIds.length} 名成员；流程已启用：${flowDecl.roles.join(' → ')}（循环外不可派这些角色${flowDecl.requireReview ? '；进入循环前需方案审阅批准' : ''}）`,
      ts: now,
      sourceSession: null,
      sourceSeq: null,
      meta: null,
    });
    return { sessionId, teamName, memberCount: roleIds.length, scratchDir };
  })();
}

/**
 * 取消房间（仅未锁定时）：删 rooms + room_members + room_messages（未锁定的房间没有
 * 有价值的投影，全删）；已锁定（存在 kind=user 的消息行）→ 400 三段式。
 */
export function disableRoom(db: SqlWriter, sessionId: string): void {
  if (getRoomRow(db, sessionId) === undefined) {
    throw new RoomError(
      'room-not-enabled',
      sessionId,
      `会话 ${sessionId} 未开启 TeamAgents 群聊`,
      '没有可取消的房间；GET /teamagents/sessions/' + sessionId + ' 确认当前状态。',
    );
  }
  if (isRoomLocked(db, sessionId)) {
    throw new RoomError(
      'room-locked',
      sessionId,
      `房间 ${sessionId} 已锁定（已有用户消息）`,
      '首条用户消息后名册锁定，不能再取消分组；房间会随会话自然归档。',
    );
  }
  db.transaction(() => {
    db.prepare('DELETE FROM room_messages WHERE room_id = ?').run(sessionId);
    db.prepare('DELETE FROM room_members WHERE room_id = ?').run(sessionId);
    db.prepare('DELETE FROM rooms WHERE id = ?').run(sessionId);
  })();
}

/** 锁定判定：存在 kind=user 的 room_messages 行（M2-2 投影落地后由用户消息置真；本函数是唯一判定口径） */
export function isRoomLocked(db: SqlDatabase, sessionId: string): boolean {
  return db.prepare('SELECT 1 AS one FROM room_messages WHERE room_id = ? AND kind = ? LIMIT 1').get(sessionId, 'user') !== undefined;
}

// ---- dispatch 数据面（M3-1） ------------------------------------------------------------
// Lead 派发工具（tools.ts → dispatch.ts）的房间读写：成员行带生命周期列（child 会话/
// 状态/派发计数），拉起成功后的落库由这里统一（dispatch.ts 只做决策与宿主调用）。

/** dispatch 视角的成员行：角色快照 + 生命周期列（child_session_id 即 startActivation 返回的 childId） */
export interface DispatchMember extends RoomMemberSnapshot {
  roleId: string;
  childSessionId: string | null;
  childName: string | null;
  memberStatus: string;
  dispatchCount: number;
}

/** dispatch 视角的房间（名册角色名解析与 slug 撞名检查都从这里读） */
export interface DispatchRoom {
  sessionId: string;
  teamName: string | null;
  /** 会话临时目录绝对路径（M8 / D32；null = 未就绪/降级，产物识别按无临时目录处理） */
  scratchDir: string | null;
  /**
   * 团队约定快照（M16 / D71）：派发时随成员章程一起注入（`''` = 无约定，零注入）。
   * 与 rooms.team_prompt 同源，房间内稳定（enable 时固化，D3）。
   */
  teamPrompt: string;
  members: DispatchMember[];
}

/** 读 dispatch 房间（rooms 行 + 成员快照 + 生命周期列）；房间不存在返回 undefined */
export function loadDispatchRoom(db: SqlDatabase, sessionId: string): DispatchRoom | undefined {
  const row = getRoomRow(db, sessionId);
  if (row === undefined) return undefined;
  return {
    sessionId: row.id,
    teamName: row.team_name,
    scratchDir: row.scratch_dir,
    teamPrompt: typeof row.team_prompt === 'string' ? row.team_prompt : '',
    members: listRoomMemberRows(db, row.id).map((member) => ({
      roleId: member.role_id,
      ...parseMemberSnapshot(member),
      childSessionId: member.child_session_id,
      childName: member.child_name,
      memberStatus: member.member_status,
      dispatchCount: member.dispatch_count,
    })),
  };
}

/**
 * 拉起成功的成员行落库：child_session_id/child_name 覆盖（ended 重拉 = 新 childId
 * 覆盖，旧会话留投影历史，§5.4）、member_status=running、dispatch_count+1；
 * joined_at 仅首次入群（NULL → now）时落，重拉保留原入群时间。
 *
 * dispatch_count 语义（M5-2 #32）：**投递到该成员的总次数**，不是「Lead 派发了多少次」。
 * 三条通道共用 deliverToMember → 本函数/recordDispatchReuse：Lead 的 teamagents_dispatch、
 * 用户输入里的 @成员（pre-step 路由）、以及成员之间的 teamagents_mention。展示/读取方
 * （teamagents_roster 的 dispatchCount）按「总投递次数」理解，别当「Lead 派发数」用。
 */
export function recordDispatchSpawn(db: SqlWriter, input: {
  roomId: string;
  roleId: string;
  childSessionId: string;
  childName: string;
  ts: string;
}): void {
  db.prepare(
    "UPDATE room_members SET child_session_id = ?, child_name = ?, member_status = 'running', dispatch_count = dispatch_count + 1, joined_at = COALESCE(joined_at, ?) WHERE room_id = ? AND role_id = ?",
  ).run(input.childSessionId, input.childName, input.ts, input.roomId, input.roleId);
}

/**
 * 复用派发（idle 成员 subagents.prompt 成功）的成员行落库：running + dispatch_count+1。
 * dispatch_count 语义同 recordDispatchSpawn：三条投递通道（Lead 派发 / 用户 @ / 成员 @）的总次数。
 */
export function recordDispatchReuse(db: SqlWriter, input: { roomId: string; roleId: string }): void {
  db.prepare(
    "UPDATE room_members SET member_status = 'running', dispatch_count = dispatch_count + 1 WHERE room_id = ? AND role_id = ?",
  ).run(input.roomId, input.roleId);
}

/**
 * 覆盖成员行的工作区相对写域声明（M14 / D65，设计 §24.6）：**所有投递通道都刷新本列**
 * （`teamagents_dispatch` 传声明、流水线阶段 / 用户 @ 路由 / 成员 mention 未声明 = `[]`），
 * 语义是「每次派发覆盖为本次声明，省略 = 覆盖 `[]`」——不清空上一轮声明会留下跨成员假阳性
 * 提示与 roster 陈旧展示。由 dispatch.ts 在投递成功的同一事务里调用（成员行状态/计数与写域
 * 要么一起落、要么都不落）。
 */
export function setMemberWriteScopes(db: SqlWriter, input: { roomId: string; roleId: string; scopes: readonly string[] }): void {
  db.prepare('UPDATE room_members SET write_scopes = ? WHERE room_id = ? AND role_id = ?').run(
    JSON.stringify(input.scopes),
    input.roomId,
    input.roleId,
  );
}

/** 写域重叠比较的只读输入：一个其它 running 成员的声明 */
export interface RunningWriteScopeHolder {
  roleId: string;
  name: string;
  scopes: string[];
}

/**
 * 读「其它 running 且声明了写域」的成员（M14 / D65 重叠比较的唯一输入面，设计 §24.6）：
 * 只读一次小表查询；排除目标成员自身（同一成员自身多次派发不告警），`write_scopes='[]'`
 * 的行不参与（旧房间/未声明 = 行为与 v1.7.0 一致）。稳定按 role_id 升序（提示文案稳定）。
 */
export function listRunningMemberWriteScopes(db: SqlDatabase, roomId: string, excludeRoleId: string): RunningWriteScopeHolder[] {
  const rows = db
    .prepare(
      "SELECT role_id, snapshot, write_scopes FROM room_members WHERE room_id = ? AND member_status = 'running' AND role_id <> ? ORDER BY role_id ASC",
    )
    .all(roomId, excludeRoleId) as Array<{ role_id: string; snapshot: string; write_scopes: string }>;
  return rows.flatMap((row) => {
    const scopes = parseWriteScopes(row.write_scopes);
    if (scopes.length === 0) return [];
    return [{ roleId: row.role_id, name: parseMemberSnapshot({ snapshot: row.snapshot }).name, scopes }];
  });
}

/** 房间消息总数（state 路由的 counts.messages） */
export function countRoomMessages(db: SqlDatabase, sessionId: string): number {
  const row = db.prepare('SELECT COUNT(*) AS n FROM room_messages WHERE room_id = ?').get(sessionId) as { n: number };
  return row.n;
}

// ---- 投影数据面（M2-2） ---------------------------------------------------------------
// 投影器（project.ts）需要的房间形状与查询：成员快照名册（@ 解析与 author 归属）+
// 子会话归属（child_session_id）。REST 消息轮询（listRoomMessages）也在这里。

/** 投影用的成员行：角色快照名/色 + 子会话 id（M3 拉起后非空；M2 期间恒 NULL） */
export interface ProjectionMember {
  roleId: string;
  name: string;
  color: string;
  childSessionId: string | null;
  /**
   * 角色生命周期快照（M12 / D58 压缩播报用：resident 成员被压缩时追加「建议 rebuild」，
   * task 成员每派本就是新会话、不提示）。旧 fixture/旧调用可省略——省略按 resident 语义处理
   * （与 parseMemberSnapshot 对旧快照回填 resident 同口径）。
   */
  lifecycle?: RoleLifecycle;
}

/** 投影用的房间：Lead 会话 id + 成员名册（foldEvent 的 room 入参，设计 §8.3） */
export interface ProjectionRoom {
  sessionId: string;
  /** 会话临时目录绝对路径（M8 / D32；产物识别 T3 消费） */
  scratchDir: string | null;
  members: readonly ProjectionMember[];
}

/** 读投影房间（rooms 行 + 成员快照名册）；房间不存在返回 undefined */
export function loadProjectionRoom(db: SqlDatabase, sessionId: string): ProjectionRoom | undefined {
  const row = getRoomRow(db, sessionId);
  if (row === undefined) return undefined;
  return {
    sessionId: row.id,
    scratchDir: row.scratch_dir,
    members: listRoomMemberRows(db, row.id).map((member) => {
      const snapshot = parseMemberSnapshot(member);
      return { roleId: member.role_id, name: snapshot.name, color: snapshot.color, childSessionId: member.child_session_id, lifecycle: snapshot.lifecycle };
    }),
  };
}

/**
 * 事件来源会话 → 所属投影房间：先按 Lead 会话查（rooms 主键），再按成员子会话查
 * （room_members.child_session_id；v3 起由 idx_room_members_child 反查，M2-1 审查
 * Minor#19 修正：旧注释「v2 无该列索引」已过时）。都不是返回 undefined（监听方零开销返回）。
 */
export function resolveRoomForSession(db: SqlDatabase, sessionId: string): ProjectionRoom | undefined {
  const lead = loadProjectionRoom(db, sessionId);
  if (lead !== undefined) return lead;
  const member = db.prepare('SELECT room_id FROM room_members WHERE child_session_id = ? LIMIT 1').get(sessionId) as
    | { room_id: string }
    | undefined;
  if (member === undefined) return undefined;
  return loadProjectionRoom(db, member.room_id);
}

/** M4 mention/interrupt 的身份反查：成员子会话 → 所属房间 + 成员行（未命中=非本插件成员，零开销） */
export function loadMemberRoomByChildSession(
  db: SqlDatabase,
  childSessionId: string,
): { room: DispatchRoom; member: DispatchMember } | undefined {
  const row = db.prepare('SELECT room_id, role_id FROM room_members WHERE child_session_id = ? LIMIT 1').get(childSessionId) as
    | { room_id: string; role_id: string }
    | undefined;
  if (row === undefined) return undefined;
  const room = loadDispatchRoom(db, row.room_id);
  if (room === undefined) return undefined;
  const member = room.members.find((entry) => entry.roleId === row.role_id);
  if (member === undefined) return undefined;
  return { room, member };
}

/** 会话是否是某房间的成员子会话（M4 teamagents_mention 的 `when` 条件可见；库异常=false 安全侧） */
export function isRoomMemberSession(db: SqlDatabase, sessionId: string): boolean {
  return db.prepare('SELECT 1 AS one FROM room_members WHERE child_session_id = ? LIMIT 1').get(sessionId) !== undefined;
}

/**
 * 插件自产的 system 群消息（M4 投递失败自愈 / 中断提示共用）：source 空、无去重键；
 * ts 由调用方注入时钟；返回房内 seq。
 */
export function postSystemMessage(db: SqlWriter, roomId: string, content: string, gen: IdGen): number {
  return db.transaction(() =>
    insertRoomMessage(db, {
      roomId,
      kind: 'system',
      authorRoleId: null,
      authorName: 'TeamAgents',
      content,
      ts: gen.now(),
      sourceSession: null,
      sourceSeq: null,
      meta: null,
    }),
  )();
}

/**
 * 流水线播报 meta（契约 §5：`{ pipeline: { taskId, seq, stage, round } }`）。
 * M14 / D63 修复轮：从 pipeline.ts 下沉到本层，让活性对账（reconcile.ts）也能落带徽标的
 * 流水线播报而**不 import pipeline.ts**（依赖方向保持 reconcile → rooms、pipeline → rooms）。
 */
export interface PipelineBroadcastMeta {
  readonly taskId: string;
  readonly seq: number;
  readonly stage: string;
  readonly round: number;
}

/**
 * 插一条流水线 system 播报（meta.pipeline 供客户端渲染徽标 chip；M12 的 6 个播报点与
 * M14 对账暂停播报共用本函数，meta 形状一字不差）。ts 由调用方注入时钟（既有调用点
 * 复用结算时刻的 `now`，不另取时钟）；返回房内 seq。
 */
export function postPipelineSystemMessage(
  db: SqlWriter,
  input: { roomId: string; content: string; meta: PipelineBroadcastMeta; ts: string },
): number {
  return insertRoomMessage(db, {
    roomId: input.roomId,
    kind: 'system',
    authorRoleId: null,
    authorName: 'TeamAgents',
    content: input.content,
    ts: input.ts,
    sourceSession: null,
    sourceSeq: null,
    meta: JSON.stringify({ pipeline: input.meta }),
  });
}

/**
 * 成员行状态直接迁移到 ended（M4 用户主动中断）：带 child_session_id 守卫——
 * 成员重拉后旧 child 的迟到事件/旧请求不覆盖新行。
 * @returns 是否命中并迁移（未命中=false）
 */
export function markMemberEnded(
  db: SqlWriter,
  input: { roomId: string; roleId: string; childSessionId: string },
): boolean {
  const result = db
    .prepare(
      "UPDATE room_members SET member_status = 'ended' WHERE room_id = ? AND role_id = ? AND child_session_id = ?",
    )
    .run(input.roomId, input.roleId, input.childSessionId);
  return Number(result.changes) > 0;
}

/**
 * 活性对账的成员行收口（M14 / D63，设计 §24.4）：把「running 但其实已不在运行」的行迁移到
 * **可复用态 `idle`**——M24 / D80 起 resident 与 task 同口径：对账不是用户动作，不能替用户做
 * 「本轮结束」的裁决，所以单任务成员也不在这里退场（退场只由流水线任务结算 / reset_team 触发）。
 *
 * 与 {@link markMemberEnded} 的差别：那是用户主动中断（一律 ended）且无生命周期分叉。
 *
 * 守卫口径：`child_session_id` + `member_status='running'` 双条件——成员重拉后旧 child 的
 * 迟到事件/并发状态变化不会覆盖新行；对账可重复调用（第二次 changes=0）。
 * @returns 是否命中并迁移（未命中=false）
 */
export function markMemberInactive(
  db: SqlWriter,
  input: { roomId: string; roleId: string; childSessionId: string },
): boolean {
  const result = db
    .prepare(
      "UPDATE room_members SET member_status = 'idle' WHERE room_id = ? AND role_id = ? AND child_session_id = ? AND member_status = 'running'",
    )
    .run(input.roomId, input.roleId, input.childSessionId);
  return Number(result.changes) > 0;
}

/**
 * 本轮任务结束的成员收尾（M24 / D80，设计 §31.3）：把房间内**单任务**成员置 `ended`，
 * 下一轮派发自然拉起全新子会话；常驻成员一律不动。
 *
 * 收尾口径（只改成员行，**不中断任何在跑的会话**）：
 * - `not_started` / `ended`：本就是未激活 / 已退场，跳过（幂等，重复调用零动作）；
 * - `running`：跳过——它可能在做本轮之外的临时工作（流水线房间允许 ad-hoc 派发），替用户中断
 *   会吞掉正在产出的结果；这一行等它自己结束（回 idle）后，由**下一轮结束时的收尾**统一处理
 *   （本轮内可能被短暂复用，属已知边界，见设计 §31.4）。
 * - `idle` / `error`：置 `ended`（退场），并返回名字供调用方播报。
 *
 * @returns 本次被收尾的成员名（按名册 rowid 顺序；空数组 = 没有可收尾的单任务成员）
 */
export function retireTaskMembers(db: SqlWriter, roomId: string): string[] {
  const rows = db
    .prepare('SELECT role_id, snapshot, member_status FROM room_members WHERE room_id = ? ORDER BY rowid ASC')
    .all(roomId) as Array<{ role_id: string; snapshot: string; member_status: string }>;
  const retired: string[] = [];
  for (const row of rows) {
    const snapshot = parseMemberSnapshot(row);
    if (snapshot.lifecycle !== 'task') continue;
    if (row.member_status === 'not_started' || row.member_status === 'ended' || row.member_status === 'running') continue;
    db.prepare("UPDATE room_members SET member_status = 'ended' WHERE room_id = ? AND role_id = ?").run(roomId, row.role_id);
    retired.push(snapshot.name);
  }
  return retired;
}

/** 全部房间 id（重放对齐遍历用，按 id 升序稳定） */
export function listRoomIds(db: SqlDatabase): string[] {
  return (db.prepare('SELECT id FROM rooms ORDER BY id ASC').all() as Array<{ id: string }>).map((row) => row.id);
}

/** 消息轮询单页上限（设计 §8.4 轮询节奏的防爆闸：超出提示拉取节奏并给 dropped 计数） */
export const MESSAGES_PAGE_LIMIT = 200;

/** GET /teamagents/sessions/:id/messages 的消息行（REST 契约字段一字不差） */
export interface RoomMessageView {
  seq: number;
  kind: string;
  authorName: string;
  authorColor: string | null;
  content: string;
  ts: string;
  meta: unknown;
}

/**
 * 增量消息读取（群聊页签轮询的数据面，设计 §13.2）：seq > after 升序，上限
 * MESSAGES_PAGE_LIMIT 条（取最旧的一段——客户端顺着 lastSeq 翻页不丢消息）；
 * 超出时附 dropped（剩余条数=拉取节奏跟不上的信号）。lastSeq = 本批最后一条的
 * seq（空批时为房内当前最大 seq）。authorColor 仅 member 消息（快照 color，按
 * author_role_id 对 room_members 取），其余 null；meta 原样透传（mentions/to_role）。
 * 调用方（路由）须先确认房间存在（未开启走 404 三段式）。
 */
export function listRoomMessages(
  db: SqlDatabase,
  sessionId: string,
  after: number,
): { messages: RoomMessageView[]; lastSeq: number; dropped?: number } {
  const total = (db.prepare('SELECT COUNT(*) AS n FROM room_messages WHERE room_id = ? AND seq > ?').get(sessionId, after) as { n: number }).n;
  const rows = db
    .prepare(
      'SELECT room_id, seq, kind, author_role_id, author_name, content, ts, source_session, source_seq, meta FROM room_messages WHERE room_id = ? AND seq > ? ORDER BY seq ASC LIMIT ?',
    )
    .all(sessionId, after, MESSAGES_PAGE_LIMIT) as RoomMessageRow[];
  const colors = new Map<string, string>();
  for (const member of loadProjectionRoom(db, sessionId)?.members ?? []) colors.set(member.roleId, member.color);
  const messages: RoomMessageView[] = rows.map((row) => ({
    seq: row.seq,
    kind: row.kind,
    authorName: row.author_name,
    authorColor: row.kind === 'member' && row.author_role_id !== null ? (colors.get(row.author_role_id) ?? null) : null,
    content: row.content,
    ts: row.ts,
    meta: parseMeta(row.meta),
  }));
  const lastSeq =
    rows.length > 0
      ? rows[rows.length - 1]!.seq
      : (db.prepare('SELECT COALESCE(MAX(seq), 0) AS max FROM room_messages WHERE room_id = ?').get(sessionId) as { max: number }).max;
  const dropped = total - rows.length;
  return dropped > 0 ? { messages, lastSeq, dropped } : { messages, lastSeq };
}

/** meta 列 JSON → 对象（坏 JSON 退 null，读路径不崩） */
function parseMeta(raw: string | null): unknown {
  if (raw === null) return null;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

/** GET /teamagents/sessions/:id 的两态契约：未开启 {enabled:false}；已开启见 RoomStateEnabled */
export type RoomState = { enabled: false } | RoomStateEnabled;

/**
 * 名册显示态（M23 / D79）：状态机五态之外多一个 `reset`——`not_started` 再按 `joined_at`
 * 区分「从未激活」与「reset_team 清理后、尚未重新拉起」。**只用于展示**，不参与状态机/派发
 * 判定（底层仍是 `room_members.member_status`）。
 */
export type MemberDisplayStatus = 'not_started' | 'reset' | 'running' | 'idle' | 'ended' | 'error';

const MEMBER_DISPLAY_STATUSES: ReadonlySet<string> = new Set(['not_started', 'reset', 'running', 'idle', 'ended', 'error']);

/** 底层状态 + 入群历史 → 展示态（joined_at 非空的 not_started = 被 reset_team 清理过） */
export function displayStatusOf(memberStatus: string, joinedAt: string | null): MemberDisplayStatus {
  if (memberStatus === 'not_started') return joinedAt === null ? 'not_started' : 'reset';
  return (MEMBER_DISPLAY_STATUSES.has(memberStatus) ? memberStatus : 'error') as MemberDisplayStatus;
}

/**
 * REST 名册行（M3-1 起多一个 `model` 合成显示行）：快照 provider/model 均非空时
 * `provider/model`，否则空串（「跟随 Lead」语义，显示文案留给客户端）。字段名固定
 * `model`（string，空=跟随）；其余字段与 M2 契约一字不差。teamagents_roster 工具的
 * RosterSummaryEntry 仍用 RoomRosterEntry（不带 model）——REST 契约独有扩展。
 * M23：再加 `statusKind`（展示态，含 `reset`）。
 */
export interface RoomStateRosterEntry extends RoomRosterEntry {
  model: string;
  statusKind: MemberDisplayStatus;
}

export interface RoomStateEnabled {
  enabled: true;
  teamName: string | null;
  /** 会话临时目录绝对路径（M8 / D32；null = 未就绪/降级） */
  scratchDir: string | null;
  roster: RoomStateRosterEntry[];
  locked: boolean;
  counts: { messages: number };
  /** M26 / D82–D84：房间流程与循环状态（未启用流程时为 enabled=false 的零值） */
  flow: RoomFlowState;
}

/** 快照模型字段的合成显示行：`provider/model` 或空串（跟随 Lead） */
function modelBadgeOf(snapshot: RoomMemberSnapshot): string {
  return snapshot.provider !== '' && snapshot.model !== '' ? `${snapshot.provider}/${snapshot.model}` : '';
}

/** 房间状态（页签 sync 与成员栏数据源，设计 §13.2） */
export function getRoomState(db: SqlDatabase, sessionId: string): RoomState {
  const row = getRoomRow(db, sessionId);
  if (row === undefined) return { enabled: false };
  const members = listRoomMemberRows(db, row.id);
  return {
    enabled: true,
    teamName: row.team_name,
    scratchDir: row.scratch_dir,
    roster: members.map((member) => {
      const snapshot = parseMemberSnapshot(member);
      return {
        roleId: member.role_id,
        name: snapshot.name,
        description: snapshot.description,
        color: snapshot.color,
        avatar: snapshot.avatar,
        memberStatus: member.member_status,
        statusKind: displayStatusOf(member.member_status, member.joined_at),
        lifecycle: snapshot.lifecycle,
        agentPreset: snapshot.agentPreset,
        model: modelBadgeOf(snapshot),
      };
    }),
    locked: isRoomLocked(db, row.id),
    counts: { messages: countRoomMessages(db, row.id) },
    flow: loadRoomFlow(db, row.id) ?? {
      enabled: false,
      roles: [],
      requireReview: false,
      loopState: 'idle',
      loopTask: '',
      planReview: null,
    },
  };
}

/** 插入一条房间消息的入参（insertRoomMessage 的口径；project.ts 投影落库共用） */
export interface RoomMessageInsert {
  roomId: string;
  kind: RoomMessageKind;
  authorRoleId: string | null;
  authorName: string;
  content: string;
  ts: string;
  sourceSession: string | null;
  sourceSeq: number | null;
  meta: string | null;
}

/** 群消息种类（设计 §4.4：user=用户、lead=Lead、member=成员、system=系统事件） */
export type RoomMessageKind = 'user' | 'lead' | 'member' | 'system';

/**
 * 插一条房间消息：seq 取房内 MAX(seq)+1（单连接 Host 半，无并发竞争），顺带刷
 * rooms.last_activity。enable 的 system 消息、Lead 工具发言（postLeadMessage）与
 * M2-2 的投影落库（project.ts）共用这一个入口——房内 seq 单调的唯一口径。
 * @returns 新消息的房内 seq
 */
export function insertRoomMessage(db: SqlWriter, message: RoomMessageInsert): number {
  const max = db.prepare('SELECT COALESCE(MAX(seq), 0) AS max FROM room_messages WHERE room_id = ?').get(
    message.roomId,
  ) as { max: number };
  const seq = max.max + 1;
  db.prepare(
    'INSERT INTO room_messages (room_id, seq, kind, author_role_id, author_name, content, ts, source_session, source_seq, meta) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(
    message.roomId,
    seq,
    message.kind,
    message.authorRoleId,
    message.authorName,
    message.content,
    message.ts,
    message.sourceSession,
    message.sourceSeq,
    message.meta,
  );
  db.prepare('UPDATE rooms SET last_activity = ? WHERE id = ?').run(message.ts, message.roomId);
  return seq;
}

/**
 * Lead 群内发言（teamagents_post 与 M3-1 dispatch 的 lead 定向气泡共用数据面）：落
 * lead 气泡，source 空、meta 缺省无（dispatch 传 {to_role} 的 JSON 串——定向标记，
 * 群聊视图据此渲染「→ @名」），返回房内 seq。
 */
export function postLeadMessage(db: SqlWriter, sessionId: string, content: string, gen: IdGen, meta: string | null = null): number {
  if (getRoomRow(db, sessionId) === undefined) {
    throw new RoomError(
      'room-not-enabled',
      sessionId,
      `会话 ${sessionId} 未开启 TeamAgents 群聊`,
      '只有房间的 Lead 能在群里发言；先在该会话上开启群聊。',
    );
  }
  return db.transaction(() =>
    insertRoomMessage(db, {
      roomId: sessionId,
      kind: 'lead',
      authorRoleId: null,
      authorName: 'Lead',
      content,
      ts: gen.now(),
      sourceSession: null,
      sourceSeq: null,
      meta,
    }),
  )();
}

/** rosterSummary 输出的名册行（teamagents_roster 契约） */
export interface RosterSummaryEntry extends RoomRosterEntry {
  dispatchCount: number;
  lastMessage: { seq: number; kind: string; ts: string; content: string } | null;
  /**
   * 该成员最近一次派发声明的工作区相对写域（M14 / D65，设计 §24.6）：只在 running 且非空时
   * 带出（Lead 想确认谁占着哪块写域时看得到）；未声明/已结束的成员省略该键。
   */
  writeScopes?: string[];
}

/**
 * teamagents_roster 的数据面：名册 + 状态 + 每人最近一条消息摘要（内容截断到摘要长度）。
 *
 * 量级说明（M5-2 #12，刻意不加索引、不开迁移）：下面按 seq 升序全量扫一个房间的
 * room_messages，复杂度 O(房间消息数)——房间消息随历史增长，没有硬上限（客户端只渲染
 * 最近 MESSAGE_BUFFER_LIMIT 条，但 Host 表保留全部投影）。这是可接受的：
 * - 本函数只服务 Lead 的 teamagents_roster 工具（按需调用，不在轮询热路径：REST state
 *   轮询走 getRoomState，只读 room_members；群聊页签轮询走 listRoomMessages，带游标）；
 * - 一次扫描是一张房间的小表 + 每行一次 Map set，千级消息仍是毫秒级；
 * - 要压成 O(名册) 需要 `(room_id, author_role_id, seq)` 索引（留待下一次迁移，v4 已被 M8
 *   的角色 lifecycle / 房间 scratch_dir 占用）。为一次低频工具调用的观感开 schema 迁移不划算
 *   （Task 14 brief 明确选注释方案），量级变化时再迁移。
 */
export function rosterSummary(db: SqlDatabase, sessionId: string): {
  room: { sessionId: string; teamName: string | null; memberCount: number };
  locked: boolean;
  roster: RosterSummaryEntry[];
} {
  const row = getRoomRow(db, sessionId);
  if (row === undefined) {
    throw new RoomError(
      'room-not-enabled',
      sessionId,
      `会话 ${sessionId} 未开启 TeamAgents 群聊`,
      '只有房间的 Lead 能查看名册；先在该会话上开启群聊。',
    );
  }
  const lastByRole = new Map<string, RoomMessageRow>();
  const messages = db
    .prepare('SELECT room_id, seq, kind, author_role_id, author_name, content, ts, source_session, source_seq, meta FROM room_messages WHERE room_id = ? ORDER BY seq ASC')
    .all(sessionId) as RoomMessageRow[];
  for (const message of messages) {
    // M17：空正文行（老版本投影出的空气泡）不参与「最近一条」——否则名册里成员的
    // lastMessage 是空串，Lead 读不到它真正说过什么。
    if (message.author_role_id === null || message.content.trim() === '') continue;
    lastByRole.set(message.author_role_id, message);
  }
  const members = listRoomMemberRows(db, row.id);
  return {
    room: { sessionId: row.id, teamName: row.team_name, memberCount: members.length },
    locked: isRoomLocked(db, row.id),
    roster: members.map((member) => {
      const snapshot = parseMemberSnapshot(member);
      const last = lastByRole.get(member.role_id);
      const writeScopes = member.member_status === 'running' ? parseWriteScopes(member.write_scopes) : [];
      return {
        roleId: member.role_id,
        name: snapshot.name,
        description: snapshot.description,
        color: snapshot.color,
        avatar: snapshot.avatar,
        memberStatus: member.member_status,
        lifecycle: snapshot.lifecycle,
        agentPreset: snapshot.agentPreset,
        dispatchCount: member.dispatch_count,
        // 只在 running 且声明非空时带出（M14 / D65）：省略键 = 没占用写域，名册不因此变吵
        ...(writeScopes.length === 0 ? {} : { writeScopes }),
        lastMessage:
          last === undefined
            ? null
            : { seq: last.seq, kind: last.kind, ts: last.ts, content: digest(last.content) },
      };
    }),
  };
}

/** roomContext 输出的消息行（teamagents_room_context 契约） */
export interface RoomContextMessage {
  seq: number;
  kind: string;
  authorRoleId: string | null;
  authorName: string;
  content: string;
  ts: string;
}

/** teamagents_room_context 的数据面：最近 N 条群消息（倒序取、正序返），带房间头 */
export function roomContext(
  db: SqlDatabase,
  sessionId: string,
  limit: number,
): { room: { sessionId: string; teamName: string | null }; messages: RoomContextMessage[] } {
  const row = getRoomRow(db, sessionId);
  if (row === undefined) {
    throw new RoomError(
      'room-not-enabled',
      sessionId,
      `会话 ${sessionId} 未开启 TeamAgents 群聊`,
      '只有房间的 Lead 能读取群上下文；先在该会话上开启群聊。',
    );
  }
  // M17（审查 A1）：空白判定必须与 JS 侧 `content.trim() === ''` 同口径。SQLite 的
  // `trim(X)` 只去 U+0020，旧投影可能写过 '\n' / '\t' / '\r'（多个 text 块用 '\n'
  // 拼接，单块就是换行时内容即为换行）——只写 trim(content) 会让这类行漏进
  // 「最近 N 条」，还会占掉 limit 名额；显式给全 ASCII 空白集合。
  const rows = db
    .prepare(
      "SELECT room_id, seq, kind, author_role_id, author_name, content, ts, source_session, source_seq, meta FROM room_messages WHERE room_id = ? AND trim(content, ' ' || char(9) || char(10) || char(13)) <> '' ORDER BY seq DESC LIMIT ?",
    )
    .all(sessionId, limit) as RoomMessageRow[];
  return {
    room: { sessionId: row.id, teamName: row.team_name },
    messages: rows.reverse().map((message) => ({
      seq: message.seq,
      kind: message.kind,
      authorRoleId: message.author_role_id,
      authorName: message.author_name,
      content: message.content,
      ts: message.ts,
    })),
  };
}

/** 名册摘要里每条消息的内容截断（摘要语义，不搬全文） */
const ROSTER_DIGEST_CHARS = 160;

function digest(content: string): string {
  return content.length <= ROSTER_DIGEST_CHARS ? content : `${content.slice(0, ROSTER_DIGEST_CHARS - 1)}…`;
}

/** 三段式的 state 段（路由 400 与工具自愈共用同一份文案，按 code 选用） */
export function roomErrorState(code: RoomErrorCode, sessionId: string): string {
  switch (code) {
    case 'session-not-found':
      return `请求未被处理，数据未改动；宿主里没有会话 ${sessionId}。`;
    case 'session-not-blank':
      return '请求未被处理，数据未改动；该会话已有用户消息，不再空白。';
    case 'already-enabled':
      return `该会话已是 TeamAgents 房间（GET /teamagents/sessions/${sessionId} 可查看名册）。`;
    case 'team-not-found':
    case 'team-empty':
      return '请求未被处理，数据未改动；分组校验未通过。';
    case 'team-no-enabled-members':
      return '请求未被处理，数据未改动；该分组的成员全部处于停用状态。';
    case 'roles-empty':
    case 'roles-duplicate':
      return '请求未被处理，数据未改动；手选角色清单校验未通过。';
    case 'role-disabled':
      return '请求未被处理，数据未改动；清单里有已停用的角色。';
    case 'flow-role-missing':
      return '请求未被处理，房间未开启；分组的流程声明与名册不一致。';
    case 'loop-active':
      return '请求未被处理，房间仍处于循环中；先结束循环（teamagents_loop action:end）。';
    case 'room-not-enabled':
      return `该会话尚未开启 TeamAgents 群聊（GET /teamagents/sessions/${sessionId} 返回 enabled:false）。`;
    case 'room-locked':
      return `该房间已有用户消息（锁定），无法取消；GET /teamagents/sessions/${sessionId} 可查看当前状态。`;
  }
}

/** RoomError → 完整三段式 {summary, hint, state}（路由错误出口与工具拒绝共用） */
export function describeRoomError(error: RoomError): { summary: string; hint: string; state: string } {
  return { summary: error.summary, hint: error.hint, state: roomErrorState(error.code, error.sessionId) };
}
