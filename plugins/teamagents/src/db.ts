// 表结构、迁移与角色/预分组 CRUD（纯逻辑：不 import node:，数据库访问只经
// SqlDatabase/SqlWriter 最小接口；id 与时钟由 IdGen 注入——Host 用 node:crypto/Date
// 实现，测试给确定性假件）。三段式报错的 summary/hint 由本层与校验层产出，
// state 段（当前库状态）由路由层补。
import {
  readRoleInput,
  readRolePatch,
  readTeamInput,
  readTeamPatch,
  type RoleFields,
  type TeamInput,
  type TeamMemberInput,
  type TeamPatch,
} from './validation.js';

/** prepare 出的语句形状（node:sqlite 的 StatementSync 结构兼容） */
export interface SqlStatement {
  all(...params: unknown[]): unknown[];
  get(...params: unknown[]): unknown;
  run(...params: unknown[]): { changes: number | bigint };
}

/** 查询所需的最小数据库能力（列表/详情/计数走它，读路径不碰事务） */
export interface SqlDatabase {
  prepare(sql: string): SqlStatement;
  exec(sql: string): void;
  userVersion(): number;
  setUserVersion(version: number): void;
}

/** 写路径能力：复合写（建组+成员、删角色+引用清理）必须包事务 */
export interface SqlWriter extends SqlDatabase {
  /** 返回可直接调用的事务函数；适配层在嵌套时退化为 SAVEPOINT */
  transaction<T>(fn: () => T): () => T;
}

/** CRUD 的外部能力注入（纯逻辑不 import node:，由 Host 与测试提供） */
export interface IdGen {
  roleId(): string;
  teamId(): string;
  now(): string;
}

/**
 * 成员会话策略（M8 引入，M24 / D80 收口为**纯分组级**设置）：
 * - `resident`（缺省）= 常驻成员：@ / 派发即答，跨任务复用同一子会话保留上下文；
 * - `task` = 单任务成员：生命周期绑定「一轮任务」——这一轮内可被反复派发、始终同一个子会话；
 *   本轮结束（流水线任务结算 / Lead 调 reset_team）才退场，下一轮重新拉起。
 * enable 时固化进房间成员快照（房间内稳定，同 D3 快照语义）。
 */
export type RoleLifecycle = 'resident' | 'task';

/**
 * 分组级会话策略覆盖值（M13 / D60，M24 / D80 起是**唯一**的设置位置）：
 * `''` = 未覆盖（按 `resident` 生效，旧分组升级后的默认值），
 * `'task'` / `'resident'` = 该分组对这个成员的覆盖。
 * 生效值 = `lifecycleOverride || 'resident'`。
 */
export type LifecycleOverride = '' | RoleLifecycle;

/** 角色（REST 契约的 JSON 形态；provider/model/reasoningEffort 为空串 = 跟随 Lead） */
export interface Role {
  id: string;
  name: string;
  description: string;
  prompt: string;
  provider: string;
  model: string;
  reasoningEffort: string;
  color: string;
  /**
   * 内置卡通头像 id（M11，设计 §21 / D41）：`constants.ROLE_AVATARS` 之一，用 color token 染色；
   * 空串 = **自动**（客户端按角色名稳定散列取一个内置头像）。Host 侧只存不选，也不回填老角色。
   */
  avatar: string;
  sort: number;
  enabled: boolean;
  /**
   * 绑定的 Agent preset id（M9，设计 §20 / D36）：承载角色专属技能与工具集（persona/工具/技能），
   * 派发时透传给子会话（`startActivation({agentPreset})`）。空串 = 继承 Lead 的组合（现状）。
   * 本层只存引用与格式（validation.ts）；preset 存在性/可部署性在派发时校验。
   */
  agentPreset: string;
  createdAt: string;
  updatedAt: string;
}

/** 预分组名册里的一条成员投影（按 team_members.sort 排序） */
export interface TeamRoleEntry {
  roleId: string;
  name: string;
  description: string;
  color: string;
  sort: number;
  /**
   * 生效的会话策略（M8 / M13 / D60；M24 / D80 收口）：`lifecycleOverride` 非空取覆盖，
   * 否则 `resident`。选阵容时据此区分常驻 / 单任务成员（名册不是快照，enable 时才固化进房间）。
   */
  lifecycle: RoleLifecycle;
  /**
   * 分组级会话策略覆盖（M13 / D60）：`''` = 未覆盖（按常驻生效），
   * `'task'` / `'resident'` = 本分组对这个成员的覆盖。
   */
  lifecycleOverride: LifecycleOverride;
}

/**
 * 分组流程声明（M26 / D82）：一组「流程角色」+ 进入循环前是否需要方案审阅。
 * 只声明角色集合，**不声明阶段顺序**——循环内顺序由 Lead 按问题编排。
 * `roles` 为空 = 无流程（归一成 `''` 落库）。
 */
export interface FlowTemplate {
  roles: string[];
  requireReview: boolean;
}

/** 预分组（roles 即有序名册；不暴露 roleIds，名册就是排序本身） */
export interface Team {
  id: string;
  name: string;
  description: string;
  /**
   * 分组级团队约定（M16 / D71，设计 §26.2）：`''` = 无约定（旧分组缺省）。开房时快照进
   * `rooms.team_prompt`（D3），此后改分组不影响已开启房间；`duplicateTeam` 一并复制。
   */
  prompt: string;
  /** 分组流程声明（M26 / D82）：null = 无流程（旧分组缺省）；开房时快照进房间 */
  flowTemplate: FlowTemplate | null;
  roles: TeamRoleEntry[];
}

/** 重名（不区分大小写）：@ 解析 token 匹配不区分大小写，重名无法唯一定向 */
export class DuplicateRoleNameError extends Error {
  constructor(
    readonly requested: string,
    readonly existing: string,
  ) {
    super(`角色名「${requested}」与已有角色「${existing}」重名`);
  }
}

/** 预分组引用了不存在的角色 id */
export class UnknownRoleIdsError extends Error {
  constructor(readonly ids: readonly string[]) {
    super(`预分组引用了不存在的角色 id：${ids.join('、')}`);
  }
}

/** 库 schema 版本高于代码支持版本：拒启，避免旧代码写坏新库 */
export class SchemaTooNewError extends Error {
  constructor(
    readonly dbVersion: number,
    readonly codeVersion: number,
  ) {
    super(`数据库 schema 版本 ${dbVersion} 高于当前插件支持的 ${codeVersion}：请升级 TeamAgents 插件后再打开。`);
  }
}

/**
 * 列语义速查（M5-2 #32；**不写进 MIGRATIONS 的历史迁移字符串**——迁移文本只追加不改）：
 * room_members.dispatch_count（v2 建表）= 投递到该成员的**总次数**——Lead 派发
 * （teamagents_dispatch）、用户输入里的 @成员（pre-step 路由）、成员之间的 teamagents_mention
 * 三条通道共用 deliverToMember 累加（rooms.recordDispatchSpawn/Reuse）；不是「Lead 派发次数」。
 * 展示/读取方（teamagents_roster 的 dispatchCount）按「总投递次数」理解。
 */

/** v1：M1 全量建表（roles/teams/team_members + 迁移记录表）。只追加，不改历史。 */
export const MIGRATIONS: readonly string[] = [
  `
  CREATE TABLE IF NOT EXISTS roles (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL COLLATE NOCASE UNIQUE,
    description TEXT NOT NULL DEFAULT '',
    prompt TEXT NOT NULL DEFAULT '',
    provider TEXT NOT NULL DEFAULT '',
    model TEXT NOT NULL DEFAULT '',
    reasoning_effort TEXT NOT NULL DEFAULT '',
    color TEXT NOT NULL DEFAULT 'blue',
    sort INTEGER NOT NULL DEFAULT 0,
    enabled INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS teams (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS team_members (
    team_id TEXT NOT NULL REFERENCES teams(id),
    role_id TEXT NOT NULL REFERENCES roles(id),
    sort INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (team_id, role_id)
  );
  CREATE INDEX IF NOT EXISTS idx_team_members_role ON team_members(role_id);
  CREATE TABLE IF NOT EXISTS ta_migrations (
    version INTEGER PRIMARY KEY,
    applied_at TEXT NOT NULL
  );
  `,
  `
  -- v2（M2-1）：房间三表。rooms.id 即 Lead 会话的 sessionId；room_members.snapshot 是
  -- enable 时的角色配置快照（此后角色库编辑不影响房间）；room_messages 是可重建的投影
  -- 缓存，(source_session, source_seq) 为重放去重键——插件自产消息 source 为 NULL，而
  -- SQLite UNIQUE 里 NULL 互不相等，天然不参与去重（设计 §4.3/§4.4）。
  CREATE TABLE IF NOT EXISTS rooms (
    id TEXT PRIMARY KEY,
    team_id TEXT,
    team_name TEXT,
    status TEXT NOT NULL DEFAULT 'active',
    enabled_at TEXT NOT NULL,
    last_activity TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS room_members (
    room_id TEXT NOT NULL,
    role_id TEXT NOT NULL,
    snapshot TEXT NOT NULL,
    child_session_id TEXT,
    child_name TEXT,
    member_status TEXT NOT NULL DEFAULT 'not_started',
    joined_at TEXT,
    last_active_at TEXT,
    dispatch_count INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (room_id, role_id)
  );
  CREATE TABLE IF NOT EXISTS room_messages (
    room_id TEXT NOT NULL,
    seq INTEGER NOT NULL,
    kind TEXT NOT NULL,
    author_role_id TEXT,
    author_name TEXT NOT NULL,
    content TEXT NOT NULL,
    ts TEXT NOT NULL,
    source_session TEXT,
    source_seq INTEGER,
    meta TEXT,
    PRIMARY KEY (room_id, seq),
    UNIQUE (source_session, source_seq)
  );
  `,
  `
  -- v3（M3-1）：room_members.child_session_id 反查索引——subagent/start|end 状态机的
  -- 成员定位与 resolveRoomForSession 的成员子会话归属查询共用（M2-2 期间无索引全表
  -- 扫描的收口，报告已记录）。只追加，不改历史迁移。
  CREATE INDEX IF NOT EXISTS idx_room_members_child ON room_members(child_session_id);
  `,
  `
  -- v4（M8）：一次性任务成员与会话临时目录（设计 §19 / D29、D32）。只追加，不改历史迁移。
  -- roles.lifecycle：resident（缺省，常驻成员）/ task（一次性任务成员）；旧库升级后既有
  -- 角色由 DEFAULT 回填成 resident。rooms.scratch_dir：<会话 cwd>/.teamagents/<roomSessionId>/
  -- 的绝对路径，可空——cwd 解析不到或创建失败时降级为 NULL（enable 照常成功）。
  ALTER TABLE roles ADD COLUMN lifecycle TEXT NOT NULL DEFAULT 'resident';
  ALTER TABLE rooms ADD COLUMN scratch_dir TEXT;
  `,
  `
  -- v5（M9）：角色绑定 Agent preset（设计 §20 / D36）。只追加，不改历史迁移。
  -- roles.agent_preset：preset id 引用（空串 = 继承 Lead 的组合）；旧库升级后既有角色由
  -- DEFAULT 回填空串。只存引用与格式，preset 存在性/可部署性在派发时校验。
  ALTER TABLE roles ADD COLUMN agent_preset TEXT NOT NULL DEFAULT '';
  `,
  `
  -- v6（M11）：角色内置卡通头像（设计 §21 / D40、D41）。只追加，不改历史迁移。
  -- roles.avatar：内置头像 id（constants.ROLE_AVATARS 之一）；空串 = 自动（客户端按角色名
  -- 稳定散列取头像），旧库升级后既有角色由 DEFAULT 回填空串——老角色自动获得头像，免回填。
  ALTER TABLE roles ADD COLUMN avatar TEXT NOT NULL DEFAULT '';
  `,
  `
  -- v7（M12）：开发流水线任务队列（设计 §22.2 / D44）。只追加，不改历史迁移。
  -- room_tasks：房间级任务台账（一房一流水线；seq 是房内执行顺序，PRIMARY KEY 防重复建）；
  -- idx_room_tasks_one_active 部分唯一索引在 DB 层强制「一房最多一个 active 任务」的队列不变式。
  -- rooms.pipeline：流水线定义 JSON（camelCase 键，NULL = 未声明——非流水线房间零变化）；
  -- rooms.pipeline_status：running|paused（仅 pipeline 非 NULL 有意义，读路径以前者为准）。
  CREATE TABLE IF NOT EXISTS room_tasks (
    room_id TEXT NOT NULL,
    task_id TEXT NOT NULL,
    seq INTEGER NOT NULL,
    title TEXT NOT NULL,
    detail TEXT NOT NULL DEFAULT '',
    stage TEXT NOT NULL DEFAULT '',
    stage_status TEXT NOT NULL DEFAULT 'pending',
    stage_child TEXT,
    attempts INTEGER NOT NULL DEFAULT 0,
    dispatch_no INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'queued',
    artifacts TEXT NOT NULL DEFAULT '[]',
    handoff TEXT NOT NULL DEFAULT '',
    handoff_path TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (room_id, task_id),
    UNIQUE (room_id, seq)
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_room_tasks_one_active ON room_tasks(room_id) WHERE status = 'active';
  CREATE INDEX IF NOT EXISTS idx_room_tasks_queue ON room_tasks(room_id, status, seq);
  ALTER TABLE rooms ADD COLUMN pipeline TEXT;
  ALTER TABLE rooms ADD COLUMN pipeline_status TEXT NOT NULL DEFAULT 'running';
  `,
  `
  -- v8（M13 / D60）：分组级成员生命周期覆盖。只追加，不改历史迁移。
  -- team_members.lifecycle：''（缺省）= 未覆盖，跟随角色库 roles.lifecycle；'task' / 'resident' =
  -- 本分组对这个成员的覆盖。生效值 = lifecycle || roles.lifecycle。旧库升级后既有成员由 DEFAULT
  -- 回填空串——未覆盖，行为与升级前完全一致（分组快照取角色默认）。
  ALTER TABLE team_members ADD COLUMN lifecycle TEXT NOT NULL DEFAULT '';
  `,
  `
  -- v9（M14 / D65）：建议性写域声明（设计 §24.6 / §24.8）。只追加、不改历史迁移。
  -- room_members.write_scopes：该成员最近一次 teamagents_dispatch 声明的工作区相对写域
  -- （JSON 字符串数组，已规范化）；缺省 '[]' = 未声明/不参与重叠比较。旧库升级后既有成员
  -- 行由 DEFAULT 回填 '[]'——行为与 v1.7.0 完全一致，无需回填。**只提示不阻止**：本列只用于
  -- 「与其它 running 成员重叠时在工具结果附一行建议」，不约束任何实际写入。
  ALTER TABLE room_members ADD COLUMN write_scopes TEXT NOT NULL DEFAULT '[]';
  `,
  `
  -- v10（M16 / D71）：分组级团队约定（设计 §26.2）。只追加、不改历史迁移。
  -- teams.prompt：分组级团队约定正文（配置端校验 trim 后 ≤4000 字符）；'' = 无约定，旧分组
  -- 由 DEFAULT 回填空串——章程、工具、Client 全部零变化，无需回填。
  -- rooms.team_prompt：enable 快照（D3）——按 teamId 开启时复制 teams.prompt，手选 roleIds
  -- 开启为 ''；改分组不影响已开启房间（要生效需重开房间）。旧房间由 DEFAULT 回填空串。
  ALTER TABLE teams ADD COLUMN prompt TEXT NOT NULL DEFAULT '';
  ALTER TABLE rooms ADD COLUMN team_prompt TEXT NOT NULL DEFAULT '';
  `,
  `
  -- v11（M24 / D80）：角色库不再有生命周期设置（设计 §31.2）。lifecycle 从「角色属性」降级为
  -- 纯分组级会话策略（team_members.lifecycle）——角色只描述「是谁 / 怎么干活」，常驻还是单任务
  -- 由分组在开房前逐成员决定。roles.lifecycle 已无读写方（v4 增列），直接删列，避免库里留一份
  -- 会误导配置者的僵尸字段。旧分组与已开启房间不受影响：房间生命周期来自 room_members.snapshot。
  ALTER TABLE roles DROP COLUMN lifecycle;
  `,
  `
  -- v12（M26 / D82–D84）：分组流程声明 + 房间循环状态（设计 §33）。只追加，不改历史迁移。
  -- teams.flow_template：{roles:[角色名...], requireReview:boolean} 的 JSON；'' = 无流程，
  --   旧分组由 DEFAULT 回填空串 → 行为与 v1.12.0 完全一致。
  -- rooms.flow_decl：开房快照的流程声明 JSON（{roles:[...], requireReview}）；'' = 未启用流程。
  --   手选角色开启 / flow:false 一律 ''（行为与 v1.12.0 完全一致）。
  -- rooms.loop_state / loop_task：开发循环状态（idle/active + 当前循环的任务标识）。
  -- rooms.plan_review：方案审阅批准记录 JSON（planPath/tasks/approvedAt/approvedBy/consumed）；
  --   '' = 无批准。只有「任务规划」能签发（工具层校验角色）。
  ALTER TABLE teams ADD COLUMN flow_template TEXT NOT NULL DEFAULT '';
  ALTER TABLE rooms ADD COLUMN flow_decl TEXT NOT NULL DEFAULT '';
  ALTER TABLE rooms ADD COLUMN loop_state TEXT NOT NULL DEFAULT 'idle';
  ALTER TABLE rooms ADD COLUMN loop_task TEXT NOT NULL DEFAULT '';
  ALTER TABLE rooms ADD COLUMN plan_review TEXT NOT NULL DEFAULT '';
  `,
];

/**
 * 逐级迁移：PRAGMA user_version 是版本权威（事务内写入），ta_migrations 记录每次
 * 应用的时间，供人工诊断。重开幂等：版本已到顶时不做任何事。
 */
export function migrateSchema(db: SqlWriter): void {
  const version = db.userVersion();
  if (version > MIGRATIONS.length) {
    throw new SchemaTooNewError(version, MIGRATIONS.length);
  }
  for (let v = version; v < MIGRATIONS.length; v++) {
    db.transaction(() => {
      db.exec(MIGRATIONS[v]!);
      db.setUserVersion(v + 1);
      db.prepare('INSERT INTO ta_migrations (version, applied_at) VALUES (?, ?)').run(v + 1, new Date().toISOString());
    })();
  }
}

interface RoleRow {
  id: string;
  name: string;
  description: string;
  prompt: string;
  provider: string;
  model: string;
  reasoning_effort: string;
  color: string;
  sort: number;
  enabled: number;
  agent_preset: string;
  avatar: string;
  created_at: string;
  updated_at: string;
}

const ROLE_COLUMNS =
  'id, name, description, prompt, provider, model, reasoning_effort, color, sort, enabled, created_at, updated_at, agent_preset, avatar';

/** `team_members.lifecycle` 原始值 → 覆盖值：只认两个生命周期字面量，其它（脏数据）按未覆盖 */
function toLifecycleOverride(raw: string): LifecycleOverride {
  return raw === 'task' || raw === 'resident' ? raw : '';
}

interface MemberRow {
  team_id: string;
  role_id: string;
  sort: number;
  name: string;
  description: string;
  color: string;
  /** team_members.lifecycle（M13 覆盖值；'' = 未覆盖） */
  member_lifecycle: string;
}

function toRole(row: RoleRow): Role {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    prompt: row.prompt,
    provider: row.provider,
    model: row.model,
    reasoningEffort: row.reasoning_effort,
    color: row.color,
    avatar: row.avatar,
    sort: row.sort,
    enabled: row.enabled === 1,
    agentPreset: row.agent_preset,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** `teams.flow_template` 原始值 → 模板：空串 / 坏 JSON / roles 空 → null（读路径不崩） */
export function parseFlowTemplate(raw: string): FlowTemplate | null {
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

/** 模板 → 库列：null / 空 roles 一律 `''`（无流程） */
export function serializeFlowTemplate(template: FlowTemplate | null): string {
  if (template === null || template.roles.length === 0) return '';
  return JSON.stringify({ roles: template.roles, requireReview: template.requireReview });
}

function toTeam(
  base: { id: string; name: string; description: string; prompt: string; flow_template: string },
  members: MemberRow[],
): Team {
  return {
    id: base.id,
    name: base.name,
    description: base.description,
    prompt: base.prompt,
    flowTemplate: parseFlowTemplate(base.flow_template),
    roles: members.map((member) => {
      const lifecycleOverride = toLifecycleOverride(member.member_lifecycle);
      return {
        roleId: member.role_id,
        name: member.name,
        description: member.description,
        color: member.color,
        sort: member.sort,
        // 生效值 = 覆盖值 || 缺省常驻（M24 / D80：角色库不再提供生命周期默认值）
        lifecycle: lifecycleOverride === '' ? 'resident' : lifecycleOverride,
        lifecycleOverride,
      };
    }),
  };
}

/** 校验角色名未被占用（NOCASE）；exceptId 用于更新时排除自身 */
function assertNameAvailable(db: SqlDatabase, name: string, exceptId: string | null): void {
  const row =
    exceptId === null
      ? (db.prepare('SELECT name FROM roles WHERE name = ?').get(name) as { name: string } | undefined)
      : (db.prepare('SELECT name FROM roles WHERE name = ? AND id <> ?').get(name, exceptId) as { name: string } | undefined);
  if (row !== undefined) throw new DuplicateRoleNameError(name, row.name);
}

function getRoleRow(db: SqlDatabase, id: string): RoleRow | undefined {
  return db.prepare(`SELECT ${ROLE_COLUMNS} FROM roles WHERE id = ?`).get(id) as RoleRow | undefined;
}

/** 读单条角色（update/delete 的存在性判断与回读共用） */
export function getRole(db: SqlDatabase, id: string): Role | undefined {
  const row = getRoleRow(db, id);
  return row === undefined ? undefined : toRole(row);
}

/** 角色列表：按 sort 升序、再 createdAt（最后 id 兜底保证稳定） */
export function listRoles(db: SqlDatabase): Role[] {
  const rows = db.prepare(`SELECT ${ROLE_COLUMNS} FROM roles ORDER BY sort ASC, created_at ASC, id ASC`).all() as RoleRow[];
  return rows.map(toRole);
}

/** 角色计数（state 路由用） */
export function countRoles(db: SqlDatabase): number {
  const row = db.prepare('SELECT COUNT(*) AS n FROM roles').get() as { n: number };
  return row.n;
}

/** 建角色：字段校验（validation.ts）+ NOCASE 重名检查 + 落库 */
export function createRole(db: SqlWriter, input: unknown, gen: IdGen): Role {
  const fields: RoleFields = readRoleInput(input);
  assertNameAvailable(db, fields.name, null);
  const id = gen.roleId();
  const now = gen.now();
  db.prepare(`INSERT INTO roles (${ROLE_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    id,
    fields.name,
    fields.description,
    fields.prompt,
    fields.provider,
    fields.model,
    fields.reasoningEffort,
    fields.color,
    fields.sort,
    fields.enabled ? 1 : 0,
    now,
    now,
    fields.agentPreset,
    fields.avatar,
  );
  return getRole(db, id)!;
}

/**
 * 部分更新角色：只改 patch 里出现的字段；空 patch 为合法 no-op（不动 updatedAt）。
 * @returns 更新后的角色；id 不存在时 undefined（路由层转 404）
 */
export function updateRole(db: SqlWriter, id: string, input: unknown, gen: IdGen): Role | undefined {
  const patch = readRolePatch(input);
  const current = getRole(db, id);
  if (current === undefined) return undefined;
  if (Object.keys(patch).length === 0) return current;
  if (patch.name !== undefined) assertNameAvailable(db, patch.name, id);
  const next: Role = { ...current, ...patch };
  const now = gen.now();
  db.prepare(
    `UPDATE roles SET name = ?, description = ?, prompt = ?, provider = ?, model = ?, reasoning_effort = ?, color = ?, sort = ?, enabled = ?, updated_at = ?, agent_preset = ?, avatar = ? WHERE id = ?`,
  ).run(
    next.name,
    next.description,
    next.prompt,
    next.provider,
    next.model,
    next.reasoningEffort,
    next.color,
    next.sort,
    next.enabled ? 1 : 0,
    now,
    next.agentPreset,
    next.avatar,
    id,
  );
  return { ...next, updatedAt: now };
}

/**
 * 删角色并级联清理 team_members 引用（先查再删，事务内原子）。
 * @returns 被移出引用的分组 id 列表（按 id 升序，供响应 removedFromTeams）；id 不存在时 undefined
 */
export function deleteRole(db: SqlWriter, id: string): { removedFromTeams: string[] } | undefined {
  if (getRoleRow(db, id) === undefined) return undefined;
  return db.transaction(() => {
    const rows = db.prepare('SELECT team_id FROM team_members WHERE role_id = ? ORDER BY team_id ASC').all(id) as Array<{
      team_id: string;
    }>;
    db.prepare('DELETE FROM team_members WHERE role_id = ?').run(id);
    db.prepare('DELETE FROM roles WHERE id = ?').run(id);
    return { removedFromTeams: rows.map((row) => row.team_id) };
  })();
}

/** 分组列表（按创建顺序），roles 名册按 team_members.sort 排序 */
export function listTeams(db: SqlDatabase): Team[] {
  const bases = db.prepare('SELECT id, name, description, prompt, flow_template FROM teams ORDER BY created_at ASC, id ASC').all() as Array<{
    id: string;
    name: string;
    description: string;
    prompt: string;
    flow_template: string;
  }>;
  if (bases.length === 0) return [];
  const members = db
    .prepare(
      `SELECT m.team_id, m.role_id, m.sort, r.name, r.description, r.color,
              m.lifecycle AS member_lifecycle
       FROM team_members m JOIN roles r ON r.id = m.role_id
       ORDER BY m.sort ASC, m.role_id ASC`,
    )
    .all() as MemberRow[];
  return bases.map((base) =>
    toTeam(
      base,
      members.filter((member) => member.team_id === base.id),
    ),
  );
}

/** 分组计数（state 路由用） */
export function countTeams(db: SqlDatabase): number {
  const row = db.prepare('SELECT COUNT(*) AS n FROM teams').get() as { n: number };
  return row.n;
}

function insertMembers(db: SqlWriter, teamId: string, members: readonly TeamMemberInput[]): void {
  const insert = db.prepare('INSERT INTO team_members (team_id, role_id, sort, lifecycle) VALUES (?, ?, ?, ?)');
  members.forEach((member, index) => insert.run(teamId, member.roleId, index, member.lifecycle));
}

/** 读单条预分组（rooms.ts 的 enable 校验也用它：分组存在性 + 名册） */
export function getTeam(db: SqlDatabase, id: string): Team | undefined {
  const base = db.prepare('SELECT id, name, description, prompt, flow_template FROM teams WHERE id = ?').get(id) as
    | { id: string; name: string; description: string; prompt: string; flow_template: string }
    | undefined;
  if (base === undefined) return undefined;
  const members = db
    .prepare(
      `SELECT m.team_id, m.role_id, m.sort, r.name, r.description, r.color,
              m.lifecycle AS member_lifecycle
       FROM team_members m JOIN roles r ON r.id = m.role_id
       WHERE m.team_id = ?
       ORDER BY m.sort ASC, m.role_id ASC`,
    )
    .all(id) as MemberRow[];
  return toTeam(base, members);
}

/** 校验 roleIds 全部存在（无效 id 汇总成 UnknownRoleIdsError；rooms.ts 手选角色模式复用） */
export function assertRolesExist(db: SqlDatabase, roleIds: readonly string[]): void {
  const unknown = roleIds.filter((roleId) => getRoleRow(db, roleId) === undefined);
  if (unknown.length > 0) throw new UnknownRoleIdsError(unknown);
}

/**
 * 建分组：name 必填可重名；members 有序即成员顺序（重复项由校验层拒绝，
 * 无效 roleId 在这里对照角色库拒绝）。建组+成员同一事务。
 * `members` 可来自请求的 `members`（逐成员生命周期覆盖）或旧 `roleIds`（纯选择，
 * 校验层统一归一带 `lifecycle: ''`）。
 */
export function createTeam(db: SqlWriter, input: unknown, gen: IdGen): Team {
  const fields: TeamInput = readTeamInput(input);
  const members = fields.members;
  assertRolesExist(db, members.map((member) => member.roleId));
  const id = gen.teamId();
  const now = gen.now();
  db.transaction(() => {
    db.prepare(
      'INSERT INTO teams (id, name, description, prompt, flow_template, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).run(id, fields.name, fields.description, fields.prompt, serializeFlowTemplate(fields.flowTemplate), now, now);
    insertMembers(db, id, members);
  })();
  return getTeam(db, id)!;
}

/**
 * 部分更新分组：name/description 只改出现的字段；成员清单出现即全量替换（事务内
 * 先清后插）。空 patch 为合法 no-op。
 * 两条入口的来源由 validation.ts 保留（M13 / D60）：
 * - `patch.roleIds`（旧入口）= 纯选择/排序：**按 roleId 沿用该成员在分组里的既有覆盖**，
 *   被移除的角色连同其覆盖自然丢弃——绝不静默清空既有覆盖；
 * - `patch.members`（新入口）= 显式逐成员覆盖，含 `''` 表示清空该成员覆盖；
 * - 都不出现（仅改名等）= 沿用当前成员与覆盖。
 * @returns 更新后的分组；id 不存在时 undefined（路由层转 404）
 */
export function updateTeam(db: SqlWriter, id: string, input: unknown, gen: IdGen): Team | undefined {
  const patch: TeamPatch = readTeamPatch(input);
  const current = getTeam(db, id);
  if (current === undefined) return undefined;
  if (Object.keys(patch).length === 0) return current;
  const name = patch.name ?? current.name;
  const description = patch.description ?? current.description;
  // M16 / D71：团队约定与其他字段同口径——省略 = 沿用当前值（改成员/改名不会误清约定）
  const prompt = patch.prompt ?? current.prompt;
  // roleIds 路径按 roleId 查旧覆盖；members 路径按显式值；都没给就沿用当前名册
  const previousByRole = new Map(current.roles.map((entry) => [entry.roleId, entry.lifecycleOverride]));
  const members: TeamMemberInput[] =
    patch.members ??
    (patch.roleIds !== undefined
      ? patch.roleIds.map((roleId) => ({ roleId, lifecycle: previousByRole.get(roleId) ?? '' }))
      : current.roles.map((entry) => ({ roleId: entry.roleId, lifecycle: entry.lifecycleOverride })));
  assertRolesExist(db, members.map((member) => member.roleId));
  // M26 / D82：流程模板与其它字段同口径——省略 = 沿用当前值（改成员/改名不会误清流程）
  const flowTemplate = patch.flowTemplate !== undefined ? patch.flowTemplate : current.flowTemplate;
  const now = gen.now();
  db.transaction(() => {
    db.prepare(
      'UPDATE teams SET name = ?, description = ?, prompt = ?, flow_template = ?, updated_at = ? WHERE id = ?',
    ).run(name, description, prompt, serializeFlowTemplate(flowTemplate), now, id);
    db.prepare('DELETE FROM team_members WHERE team_id = ?').run(id);
    insertMembers(db, id, members);
  })();
  return getTeam(db, id)!;
}

/**
 * 删分组（连带成员行，事务内原子）。
 * @returns 是否删除（false = id 不存在，路由层转 404）
 */
export function deleteTeam(db: SqlWriter, id: string): boolean {
  if (db.prepare('SELECT id FROM teams WHERE id = ?').get(id) === undefined) return false;
  db.transaction(() => {
    db.prepare('DELETE FROM team_members WHERE team_id = ?').run(id);
    db.prepare('DELETE FROM teams WHERE id = ?').run(id);
  })();
  return true;
}
