import { randomUUID } from "node:crypto";
import path, { dirname, join, resolve, sep } from "node:path";
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { DatabaseSync } from "node:sqlite";
//#region
/** 角色头像/气泡颜色 token allowlist（值即主题静态色族名） */
var ROLE_COLORS = [
	"blue",
	"violet",
	"green",
	"amber",
	"red",
	"deepseek"
];
/** 新建角色未指定 color 时的缺省 token */
var DEFAULT_ROLE_COLOR = "blue";
/**
* 内置卡通**人头像** id allowlist（M11，设计 §21 / D40）：头像不是图片文件，而是随 client bundle
* 内联发布的单色线稿 SVG（Host/Client 共用这份 id 表）；空串 = **自动**——由客户端按角色名稳定
* 散列取一个内置头像，Host 侧不做自动选择，也不为老角色回填。
* 造型全部是「卡通人头/半身像」（短发 / 长发 / 丸子头 / 卷发 / 鸭舌帽 / 眼镜 / 胡子 / 耳机），
* 按用户反馈不使用动物造型；v1.5.0 尚未推送，id 集合直接整体替换（旧值不兼容，DB 里若残留旧 id
* 由客户端 normalizeRoleAvatar / resolveAvatar 归一成「自动」）。
*/
var ROLE_AVATARS = [
	"short",
	"long",
	"bun",
	"curly",
	"cap",
	"glasses",
	"beard",
	"headset"
];
/** 头像 id 是否在 allowlist 内（空串不在此列：「自动」由校验层单独放行，这里只认 8 个 id） */
function isRoleAvatar(value) {
	return ROLE_AVATARS.includes(value);
}
/** 实体 id 前缀：Host 生成 id 时拼接；Client 仅用于展示与格式校验 */
var ROLE_ID_PREFIX = "role-";
var TEAM_ID_PREFIX = "team-";
/** Host REST 路由前缀（不以 `/` 结尾，宿主按前缀路由匹配）；Client fetch 也用它拼路径 */
var ROUTE_PREFIX = "/teamagents";
/** 颜色 token 是否在 allowlist 内 */
function isRoleColor(value) {
	return ROLE_COLORS.includes(value);
}
/**
* 真实用户发言的 source.kind 集合（设计 §8.3/§9.2 的既有口径，M2-2 投影与 M4 pre-step
* 路由共用）：只有这三类进 @ 解析与路由；subagent-settled / agent-message / 注入等一律
* 放行给 Lead（投影路径同样只把它们当用户气泡）。
*/
var USER_MESSAGE_SOURCE_KINDS = [
	"user",
	"user-rpc",
	"retry-rpc"
];
//#endregion
//#region
/** 校验失败：CRUD 抛出，路由层映射成 400 三段式 */
var FieldValidationError = class extends Error {
	issue;
	constructor(issue) {
		super(issue.summary);
		this.issue = issue;
	}
};
function fail(field, summary, hint) {
	throw new FieldValidationError({
		field,
		summary,
		hint
	});
}
/** 请求体必须是 JSON 对象（空体已在上游归一成 {}） */
function asObject(body) {
	if (body === null || typeof body !== "object" || Array.isArray(body)) fail("body", "请求体不是 JSON 对象", "请求体必须是一个 JSON 对象，例如 {\"name\":\"Reviewer\"}；数组、字符串、数字都会被拒绝。");
	return body;
}
/** 可选文本字段：字符串；null 视为「置空」，归一成 ''（description/prompt/provider 等） */
function readText(object, field) {
	if (!Object.hasOwn(object, field)) return void 0;
	const value = object[field];
	if (value === null) return "";
	if (typeof value !== "string") fail(field, `字段 ${field} 必须是字符串`, `把 ${field} 改成字符串；可选字段传 null 或直接省略都表示置空。`);
	return value;
}
/** 角色名：非空、不含任何空白字符（@ 文本解析按空白切段，设计 §4.1/§9.2） */
function readRoleName(object) {
	if (!Object.hasOwn(object, "name")) return void 0;
	const value = object.name;
	if (value === null || typeof value !== "string") fail("name", "角色名（name）必须是字符串", "name 传字符串，例如 \"Reviewer\"；不需要改名字就别带这个字段。");
	if (value === "") fail("name", "角色名（name）不能为空", "name 必须是非空字符串。");
	if (/\s/.test(value)) fail("name", `角色名「${value}」含空白字符（空格/全角空格/Tab/换行等）`, "角色名用于群里 @ 提及，@ 解析按空白切段，含空白的名字无法被精确 @；请改用不含任何空白的名字（中英文、数字、连字符都可以）。");
	return value;
}
/** 颜色 token：必须在 allowlist 内；null = 恢复缺省 */
function readColor(object) {
	if (!Object.hasOwn(object, "color")) return void 0;
	const value = object.color;
	if (value === null) return DEFAULT_ROLE_COLOR;
	if (typeof value !== "string") fail("color", "颜色（color）必须是字符串", `color 传 token 字符串（可用值：${ROLE_COLORS.join("、")}）。`);
	if (!isRoleColor(value)) fail("color", `颜色 token「${value}」不在允许列表内`, `color 只能取这些 token：${ROLE_COLORS.join("、")}；省略该字段则用缺省 ${DEFAULT_ROLE_COLOR}。`);
	return value;
}
/**
* 内置卡通头像（M11，D41）：空串/null = **自动**（客户端按角色名稳定散列取头像，Host 不做选择）；
* 非空必须是 `ROLE_AVATARS` 里的 id。REST 与 `teamagents_role` 工具同口径。
*/
function readAvatar(object) {
	if (!Object.hasOwn(object, "avatar")) return void 0;
	const value = object.avatar;
	if (value === null) return "";
	if (typeof value !== "string") fail("avatar", "头像（avatar）必须是字符串", `avatar 传内置头像 id（可用值：${ROLE_AVATARS.join("、")}）；空串表示自动（按角色名散列），省略 = 创建时自动、更新时不改。`);
	if (value !== "" && !isRoleAvatar(value)) fail("avatar", `头像 id「${value}」不在允许列表内`, `avatar 只能取这些内置头像：${ROLE_AVATARS.join("、")}；空串表示自动（客户端按角色名稳定散列取一个头像）。`);
	return value;
}
/** 排序值：整数 */
function readSort(object) {
	if (!Object.hasOwn(object, "sort")) return void 0;
	const value = object.sort;
	if (typeof value !== "number" || !Number.isInteger(value)) fail("sort", "排序值（sort）必须是整数", "sort 传整数（缺省 0），例如 10；小数、字符串会被拒绝。");
	return value;
}
/** 停用开关：布尔 */
function readEnabled(object) {
	if (!Object.hasOwn(object, "enabled")) return void 0;
	const value = object.enabled;
	if (typeof value !== "boolean") fail("enabled", "开关（enabled）必须是布尔值", "enabled 传 true/false（缺省 true）。");
	return value;
}
/**
* 角色生命周期（M8，D29）：只接受 `resident` / `task` 两个字面量；省略 = 调用方按缺省
* resident 处理（readRoleInput 补默认、readRolePatch 不改原值）。
*/
function readLifecycle(object) {
	if (!Object.hasOwn(object, "lifecycle")) return void 0;
	const value = object.lifecycle;
	if (value === "resident" || value === "task") return value;
	fail("lifecycle", `lifecycle 必须是 resident 或 task 之一（收到 ${JSON.stringify(value)}）`, "lifecycle 传 \"resident\"（常驻成员：跨任务复用同一子会话、保留上下文）或 \"task\"（一次性任务成员：每次投递新开子会话，任务完成即退场）；省略该字段 = resident。");
}
/**
* Agent preset id 的格式（M9，D36）：空串合法（继承 Lead 组合）；非空必须是小写字母/数字
* 开头、后续可含 `a-z0-9._-`、最长 64 字符（preset id 是 YAML 里的键，禁止空白与路径分隔符）。
* 这里**只校验格式**——preset 是否存在/可部署由派发时的宿主服务校验（preset 启动期装载，
* 可能晚于角色创建）。
*/
var AGENT_PRESET_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/;
/**
* 角色绑定的 Agent preset（M9，D36）：null 视为「置空」（继承 Lead），空串合法；
* 非空必须是合法 preset id。
*/
function readAgentPreset(object) {
	if (!Object.hasOwn(object, "agentPreset")) return void 0;
	const value = object.agentPreset;
	if (value === null) return "";
	if (typeof value !== "string") fail("agentPreset", "字段 agentPreset 必须是字符串", "agentPreset 传 Agent preset id（空串 = 继承 Lead 组合）；创建时省略 = 继承 Lead，更新时省略 = 不改。可用 preset 见 GET /teamagents/presets。");
	if (value !== "" && !AGENT_PRESET_PATTERN.test(value)) fail("agentPreset", `Agent preset id「${value}」格式不合法（须小写字母/数字开头，只含 a-z 0-9 . _ -，最长 64 字符）`, "agentPreset 传 preset id 原文（例如 \"cordis\"）；不要带空白、路径分隔符或大写。留空字符串表示继承 Lead 组合；可用值先用 GET /teamagents/presets 查。");
	return value;
}
/**
* POST /teamagents/roles 的请求体 → 全量字段（缺省补默认）。
* name 必填；其余可省略。
*/
function readRoleInput(body) {
	const object = asObject(body);
	const name = readRoleName(object);
	if (name === void 0) fail("name", "缺少角色名（name）", "POST /teamagents/roles 的请求体必须带非空 name 字段，例如 {\"name\":\"Reviewer\"}。");
	return {
		name,
		description: readText(object, "description") ?? "",
		prompt: readText(object, "prompt") ?? "",
		provider: readText(object, "provider") ?? "",
		model: readText(object, "model") ?? "",
		reasoningEffort: readText(object, "reasoningEffort") ?? "",
		color: readColor(object) ?? "blue",
		avatar: readAvatar(object) ?? "",
		sort: readSort(object) ?? 0,
		enabled: readEnabled(object) ?? true,
		lifecycle: readLifecycle(object) ?? "resident",
		agentPreset: readAgentPreset(object) ?? ""
	};
}
/**
* PUT /teamagents/roles/:id 的请求体 → 只读出现的键（未出现的键由 db 层保持原值）。
*/
function readRolePatch(body) {
	const object = asObject(body);
	const patch = {};
	const name = readRoleName(object);
	if (name !== void 0) patch.name = name;
	const description = readText(object, "description");
	if (description !== void 0) patch.description = description;
	const prompt = readText(object, "prompt");
	if (prompt !== void 0) patch.prompt = prompt;
	const provider = readText(object, "provider");
	if (provider !== void 0) patch.provider = provider;
	const model = readText(object, "model");
	if (model !== void 0) patch.model = model;
	const reasoningEffort = readText(object, "reasoningEffort");
	if (reasoningEffort !== void 0) patch.reasoningEffort = reasoningEffort;
	const color = readColor(object);
	if (color !== void 0) patch.color = color;
	const avatar = readAvatar(object);
	if (avatar !== void 0) patch.avatar = avatar;
	const sort = readSort(object);
	if (sort !== void 0) patch.sort = sort;
	const enabled = readEnabled(object);
	if (enabled !== void 0) patch.enabled = enabled;
	const lifecycle = readLifecycle(object);
	if (lifecycle !== void 0) patch.lifecycle = lifecycle;
	const agentPreset = readAgentPreset(object);
	if (agentPreset !== void 0) patch.agentPreset = agentPreset;
	return patch;
}
/** 分组名：必填非空，但允许空白与重名（分组名不参与 @ 解析） */
function readTeamName(object) {
	if (!Object.hasOwn(object, "name")) return void 0;
	const value = object.name;
	if (value === null || typeof value !== "string") fail("name", "分组名（name）必须是字符串", "name 传字符串，例如 \"评审组\"；不需要改名字就别带这个字段。");
	if (value.trim() === "") fail("name", "分组名（name）不能为空", "name 必须是非空字符串（分组名可以含空格、可以重名）。");
	return value;
}
/** 成员清单：字符串数组、有序即排序、不得重复；null = 清空成员 */
function readRoleIds(object) {
	if (!Object.hasOwn(object, "roleIds")) return void 0;
	const value = object.roleIds;
	if (value === null) return [];
	if (!Array.isArray(value)) fail("roleIds", "roleIds 必须是字符串数组", "roleIds 传角色 id 的有序数组（数组顺序就是成员顺序），例如 [\"role-a\",\"role-b\"]；不需要成员就传 [] 或省略。");
	for (const item of value) if (typeof item !== "string" || item === "") fail("roleIds", "roleIds 里混入了非字符串项", "数组每一项都必须是角色 id 字符串；有效 id 先用 GET /teamagents/roles 查。");
	const seen = /* @__PURE__ */ new Set();
	for (const id of value) {
		if (seen.has(id)) fail("roleIds", `roleIds 含重复项：${id}`, "同一个角色在一个分组里只能出现一次；去掉重复 id 后按期望顺序重排提交。");
		seen.add(id);
	}
	return [...value];
}
/** POST /teamagents/teams 的请求体 → 全量字段（name 必填，roleIds 缺省 []） */
function readTeamInput(body) {
	const object = asObject(body);
	const name = readTeamName(object);
	if (name === void 0) fail("name", "缺少分组名（name）", "POST /teamagents/teams 的请求体必须带非空 name 字段，例如 {\"name\":\"评审组\"}。");
	return {
		name,
		description: readText(object, "description") ?? "",
		roleIds: readRoleIds(object) ?? []
	};
}
/** PUT /teamagents/teams/:id 的请求体 → 只读出现的键（roleIds 出现即全量替换） */
function readTeamPatch(body) {
	const object = asObject(body);
	const patch = {};
	const name = readTeamName(object);
	if (name !== void 0) patch.name = name;
	const description = readText(object, "description");
	if (description !== void 0) patch.description = description;
	const roleIds = readRoleIds(object);
	if (roleIds !== void 0) patch.roleIds = roleIds;
	return patch;
}
/**
* POST /teamagents/sessions/:id/enable 的请求体 → 恰好一种选组方式。
* 手选模式 roleIds 至少一个（空分组无法建群；预分组模式下的空名册由 db 层按「分组无效」拒绝）。
*/
function readRoomEnableInput(body) {
	const object = asObject(body);
	const hasTeamId = Object.hasOwn(object, "teamId");
	const hasRoleIds = Object.hasOwn(object, "roleIds");
	if (hasTeamId && hasRoleIds) fail("body", "teamId 与 roleIds 不能同时提供", "开启请求体二选一：{\"teamId\":\"team-…\"} 按预分组开启，或 {\"roleIds\":[\"role-…\", …]} 手选角色开启。");
	if (!hasTeamId && !hasRoleIds) fail("body", "缺少选组方式（teamId 或 roleIds）", "开启请求体必须带 teamId（预分组 id，GET /teamagents/teams 查询）或 roleIds（角色 id 有序数组，GET /teamagents/roles 查询），两者恰好其一。");
	if (hasTeamId) {
		const value = object.teamId;
		if (typeof value !== "string" || value.trim() === "") fail("teamId", "teamId 必须是非空字符串", "teamId 传预分组 id；可用 id 先用 GET /teamagents/teams 查。");
		return { teamId: value };
	}
	const roleIds = readRoleIds(object);
	if (roleIds === void 0 || roleIds.length === 0) fail("roleIds", "roleIds 必须是非空的角色 id 数组", "手选角色开启至少要选一个角色：GET /teamagents/roles 查看有效 id 后，按期望的成员顺序提交 roleIds。");
	return { roleIds };
}
//#endregion
//#region
/** 重名（不区分大小写）：@ 解析 token 匹配不区分大小写，重名无法唯一定向 */
var DuplicateRoleNameError = class extends Error {
	requested;
	existing;
	constructor(requested, existing) {
		super(`角色名「${requested}」与已有角色「${existing}」重名`);
		this.requested = requested;
		this.existing = existing;
	}
};
/** 预分组引用了不存在的角色 id */
var UnknownRoleIdsError = class extends Error {
	ids;
	constructor(ids) {
		super(`预分组引用了不存在的角色 id：${ids.join("、")}`);
		this.ids = ids;
	}
};
/** 库 schema 版本高于代码支持版本：拒启，避免旧代码写坏新库 */
var SchemaTooNewError = class extends Error {
	dbVersion;
	codeVersion;
	constructor(dbVersion, codeVersion) {
		super(`数据库 schema 版本 ${dbVersion} 高于当前插件支持的 ${codeVersion}：请升级 TeamAgents 插件后再打开。`);
		this.dbVersion = dbVersion;
		this.codeVersion = codeVersion;
	}
};
/**
* 列语义速查（M5-2 #32；**不写进 MIGRATIONS 的历史迁移字符串**——迁移文本只追加不改）：
* room_members.dispatch_count（v2 建表）= 投递到该成员的**总次数**——Lead 派发
* （teamagents_dispatch）、用户输入里的 @成员（pre-step 路由）、成员之间的 teamagents_mention
* 三条通道共用 deliverToMember 累加（rooms.recordDispatchSpawn/Reuse）；不是「Lead 派发次数」。
* 展示/读取方（teamagents_roster 的 dispatchCount）按「总投递次数」理解。
*/
/** v1：M1 全量建表（roles/teams/team_members + 迁移记录表）。只追加，不改历史。 */
var MIGRATIONS = [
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
  `
];
/**
* 逐级迁移：PRAGMA user_version 是版本权威（事务内写入），ta_migrations 记录每次
* 应用的时间，供人工诊断。重开幂等：版本已到顶时不做任何事。
*/
function migrateSchema(db) {
	const version = db.userVersion();
	if (version > MIGRATIONS.length) throw new SchemaTooNewError(version, MIGRATIONS.length);
	for (let v = version; v < MIGRATIONS.length; v++) db.transaction(() => {
		db.exec(MIGRATIONS[v]);
		db.setUserVersion(v + 1);
		db.prepare("INSERT INTO ta_migrations (version, applied_at) VALUES (?, ?)").run(v + 1, (/* @__PURE__ */ new Date()).toISOString());
	})();
}
var ROLE_COLUMNS = "id, name, description, prompt, provider, model, reasoning_effort, color, sort, enabled, created_at, updated_at, lifecycle, agent_preset, avatar";
/** 库列 → lifecycle：只认两个字面量，其它值（历史脏数据）退回缺省 resident，读路径不崩 */
function toLifecycle(raw) {
	return raw === "task" ? "task" : "resident";
}
function toRole(row) {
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
		lifecycle: toLifecycle(row.lifecycle),
		agentPreset: row.agent_preset,
		createdAt: row.created_at,
		updatedAt: row.updated_at
	};
}
function toTeam(base, members) {
	return {
		id: base.id,
		name: base.name,
		description: base.description,
		roles: members.map((member) => ({
			roleId: member.role_id,
			name: member.name,
			description: member.description,
			color: member.color,
			sort: member.sort,
			lifecycle: toLifecycle(member.lifecycle)
		}))
	};
}
/** 校验角色名未被占用（NOCASE）；exceptId 用于更新时排除自身 */
function assertNameAvailable(db, name, exceptId) {
	const row = exceptId === null ? db.prepare("SELECT name FROM roles WHERE name = ?").get(name) : db.prepare("SELECT name FROM roles WHERE name = ? AND id <> ?").get(name, exceptId);
	if (row !== void 0) throw new DuplicateRoleNameError(name, row.name);
}
function getRoleRow(db, id) {
	return db.prepare(`SELECT ${ROLE_COLUMNS} FROM roles WHERE id = ?`).get(id);
}
/** 读单条角色（update/delete 的存在性判断与回读共用） */
function getRole(db, id) {
	const row = getRoleRow(db, id);
	return row === void 0 ? void 0 : toRole(row);
}
/** 角色列表：按 sort 升序、再 createdAt（最后 id 兜底保证稳定） */
function listRoles(db) {
	return db.prepare(`SELECT ${ROLE_COLUMNS} FROM roles ORDER BY sort ASC, created_at ASC, id ASC`).all().map(toRole);
}
/** 角色计数（state 路由用） */
function countRoles(db) {
	return db.prepare("SELECT COUNT(*) AS n FROM roles").get().n;
}
/** 建角色：字段校验（validation.ts）+ NOCASE 重名检查 + 落库 */
function createRole(db, input, gen) {
	const fields = readRoleInput(input);
	assertNameAvailable(db, fields.name, null);
	const id = gen.roleId();
	const now = gen.now();
	db.prepare(`INSERT INTO roles (${ROLE_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, fields.name, fields.description, fields.prompt, fields.provider, fields.model, fields.reasoningEffort, fields.color, fields.sort, fields.enabled ? 1 : 0, now, now, fields.lifecycle, fields.agentPreset, fields.avatar);
	return getRole(db, id);
}
/**
* 部分更新角色：只改 patch 里出现的字段；空 patch 为合法 no-op（不动 updatedAt）。
* @returns 更新后的角色；id 不存在时 undefined（路由层转 404）
*/
function updateRole(db, id, input, gen) {
	const patch = readRolePatch(input);
	const current = getRole(db, id);
	if (current === void 0) return void 0;
	if (Object.keys(patch).length === 0) return current;
	if (patch.name !== void 0) assertNameAvailable(db, patch.name, id);
	const next = {
		...current,
		...patch
	};
	const now = gen.now();
	db.prepare(`UPDATE roles SET name = ?, description = ?, prompt = ?, provider = ?, model = ?, reasoning_effort = ?, color = ?, sort = ?, enabled = ?, updated_at = ?, lifecycle = ?, agent_preset = ?, avatar = ? WHERE id = ?`).run(next.name, next.description, next.prompt, next.provider, next.model, next.reasoningEffort, next.color, next.sort, next.enabled ? 1 : 0, now, next.lifecycle, next.agentPreset, next.avatar, id);
	return {
		...next,
		updatedAt: now
	};
}
/**
* 删角色并级联清理 team_members 引用（先查再删，事务内原子）。
* @returns 被移出引用的分组 id 列表（按 id 升序，供响应 removedFromTeams）；id 不存在时 undefined
*/
function deleteRole(db, id) {
	if (getRoleRow(db, id) === void 0) return void 0;
	return db.transaction(() => {
		const rows = db.prepare("SELECT team_id FROM team_members WHERE role_id = ? ORDER BY team_id ASC").all(id);
		db.prepare("DELETE FROM team_members WHERE role_id = ?").run(id);
		db.prepare("DELETE FROM roles WHERE id = ?").run(id);
		return { removedFromTeams: rows.map((row) => row.team_id) };
	})();
}
/** 分组列表（按创建顺序），roles 名册按 team_members.sort 排序 */
function listTeams(db) {
	const bases = db.prepare("SELECT id, name, description FROM teams ORDER BY created_at ASC, id ASC").all();
	if (bases.length === 0) return [];
	const members = db.prepare(`SELECT m.team_id, m.role_id, m.sort, r.name, r.description, r.color, r.lifecycle
       FROM team_members m JOIN roles r ON r.id = m.role_id
       ORDER BY m.sort ASC, m.role_id ASC`).all();
	return bases.map((base) => toTeam(base, members.filter((member) => member.team_id === base.id)));
}
/** 分组计数（state 路由用） */
function countTeams(db) {
	return db.prepare("SELECT COUNT(*) AS n FROM teams").get().n;
}
function insertMembers(db, teamId, roleIds) {
	const insert = db.prepare("INSERT INTO team_members (team_id, role_id, sort) VALUES (?, ?, ?)");
	roleIds.forEach((roleId, index) => insert.run(teamId, roleId, index));
}
/** 读单条预分组（rooms.ts 的 enable 校验也用它：分组存在性 + 名册） */
function getTeam(db, id) {
	const base = db.prepare("SELECT id, name, description FROM teams WHERE id = ?").get(id);
	if (base === void 0) return void 0;
	return toTeam(base, db.prepare(`SELECT m.team_id, m.role_id, m.sort, r.name, r.description, r.color, r.lifecycle
       FROM team_members m JOIN roles r ON r.id = m.role_id
       WHERE m.team_id = ?
       ORDER BY m.sort ASC, m.role_id ASC`).all(id));
}
/** 校验 roleIds 全部存在（无效 id 汇总成 UnknownRoleIdsError；rooms.ts 手选角色模式复用） */
function assertRolesExist(db, roleIds) {
	const unknown = roleIds.filter((roleId) => getRoleRow(db, roleId) === void 0);
	if (unknown.length > 0) throw new UnknownRoleIdsError(unknown);
}
/**
* 建分组：name 必填可重名；roleIds 有序即成员顺序（重复项由校验层拒绝，
* 无效 id 在这里对照角色库拒绝）。建组+成员同一事务。
*/
function createTeam(db, input, gen) {
	const fields = readTeamInput(input);
	assertRolesExist(db, fields.roleIds);
	const id = gen.teamId();
	const now = gen.now();
	db.transaction(() => {
		db.prepare("INSERT INTO teams (id, name, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run(id, fields.name, fields.description, now, now);
		insertMembers(db, id, fields.roleIds);
	})();
	return getTeam(db, id);
}
/**
* 部分更新分组：name/description 只改出现的字段；roleIds 出现即全量替换（事务内
* 先清后插）。空 patch 为合法 no-op。
* @returns 更新后的分组；id 不存在时 undefined（路由层转 404）
*/
function updateTeam(db, id, input, gen) {
	const patch = readTeamPatch(input);
	const current = getTeam(db, id);
	if (current === void 0) return void 0;
	if (Object.keys(patch).length === 0) return current;
	const name = patch.name ?? current.name;
	const description = patch.description ?? current.description;
	const roleIds = patch.roleIds ?? current.roles.map((entry) => entry.roleId);
	assertRolesExist(db, roleIds);
	const now = gen.now();
	db.transaction(() => {
		db.prepare("UPDATE teams SET name = ?, description = ?, updated_at = ? WHERE id = ?").run(name, description, now, id);
		db.prepare("DELETE FROM team_members WHERE team_id = ?").run(id);
		insertMembers(db, id, roleIds);
	})();
	return getTeam(db, id);
}
/**
* 删分组（连带成员行，事务内原子）。
* @returns 是否删除（false = id 不存在，路由层转 404）
*/
function deleteTeam(db, id) {
	if (db.prepare("SELECT id FROM teams WHERE id = ?").get(id) === void 0) return false;
	db.transaction(() => {
		db.prepare("DELETE FROM team_members WHERE team_id = ?").run(id);
		db.prepare("DELETE FROM teams WHERE id = ?").run(id);
	})();
	return true;
}
//#endregion
//#region
/** 房间层错误（summary/hint 在本层，state 由 describeRoomError 按 code + sessionId 补） */
var RoomError = class extends Error {
	code;
	sessionId;
	summary;
	hint;
	constructor(code, sessionId, summary, hint) {
		super(summary);
		this.code = code;
		this.sessionId = sessionId;
		this.summary = summary;
		this.hint = hint;
	}
};
/** 快照列的 json 键序与 Role 字段一一对应（camelCase 出接口，设计 §4.3） */
function snapshotOfRole(role) {
	return JSON.stringify({
		name: role.name,
		description: role.description,
		prompt: role.prompt,
		provider: role.provider,
		model: role.model,
		reasoningEffort: role.reasoningEffort,
		color: role.color,
		avatar: role.avatar,
		lifecycle: role.lifecycle,
		agentPreset: role.agentPreset
	});
}
/**
* 快照 json → 成员视图（坏 json 不抛：缺字段退回空值，名册不崩）；导出给 member-status.ts 复用。
* `lifecycle` 对 v4 之前写入的旧快照（没有该字段）回填 `resident`——旧房间语义就是常驻成员，
* 升级后不需要迁移历史快照（M8 / D29）；`agentPreset` 对 v5 之前的旧快照回填空串（M9 / D36，
* 空 = 继承 Lead 组合，与旧房间语义一致）；`avatar` 对 v6 之前的旧快照回填空串（M11 / D41，
* 空 = 自动头像，客户端按角色名散列——旧房间同样不需要迁移快照）。
*/
function parseMemberSnapshot(row) {
	let parsed = {};
	try {
		parsed = JSON.parse(row.snapshot);
	} catch {}
	return {
		name: typeof parsed.name === "string" ? parsed.name : "",
		description: typeof parsed.description === "string" ? parsed.description : "",
		prompt: typeof parsed.prompt === "string" ? parsed.prompt : "",
		provider: typeof parsed.provider === "string" ? parsed.provider : "",
		model: typeof parsed.model === "string" ? parsed.model : "",
		reasoningEffort: typeof parsed.reasoningEffort === "string" ? parsed.reasoningEffort : "",
		color: typeof parsed.color === "string" ? parsed.color : "",
		avatar: typeof parsed.avatar === "string" ? parsed.avatar : "",
		lifecycle: parsed.lifecycle === "task" ? "task" : "resident",
		agentPreset: typeof parsed.agentPreset === "string" ? parsed.agentPreset : ""
	};
}
function getRoomRow(db, sessionId) {
	return db.prepare("SELECT id, team_id, team_name, status, enabled_at, last_activity, scratch_dir FROM rooms WHERE id = ?").get(sessionId);
}
function listRoomMemberRows(db, roomId) {
	return db.prepare("SELECT room_id, role_id, snapshot, child_session_id, child_name, member_status, joined_at, last_active_at, dispatch_count FROM room_members WHERE room_id = ? ORDER BY role_id ASC").all(roomId);
}
/** 房间是否存在（工具 when 条件每 step 派生 Lead 集合用，设计 §6.2） */
function roomExists(db, sessionId) {
	return getRoomRow(db, sessionId) !== void 0;
}
/** 读章程所需的房间（rooms + 成员快照投影）；未开启返回 undefined */
function loadLeadRoom(db, sessionId) {
	const row = getRoomRow(db, sessionId);
	if (row === void 0) return void 0;
	return {
		sessionId: row.id,
		teamName: row.team_name,
		scratchDir: row.scratch_dir,
		members: listRoomMemberRows(db, row.id).map((member) => ({
			roleId: member.role_id,
			...parseMemberSnapshot(member)
		}))
	};
}
/**
* 落房间会话临时目录（M8 / D32；T2 的 enable 接线与 agent/created 兜底重试共用）。
* 本层只负责存绝对路径——目录创建/`.gitignore` 由 Host 侧 src/scratch.ts 完成（rooms.ts 不 import node:）。
* @returns 是否命中房间（false = 该会话没开启过 TeamAgents，调用方按需降级）
*/
function setScratchDir(db, sessionId, dir) {
	const result = db.prepare("UPDATE rooms SET scratch_dir = ? WHERE id = ?").run(dir, sessionId);
	return Number(result.changes) > 0;
}
/**
* roleIds 里已停用的角色（M5 P1-6：Lead 裁定「enabled 真生效」）。
* 保持入参顺序；不存在的 id 跳过——存在性另由 assertRolesExist 判定（错误优先级不变）。
*/
function disabledRolesOf(db, roleIds) {
	const disabled = [];
	for (const roleId of roleIds) {
		const role = getRole(db, roleId);
		if (role !== void 0 && !role.enabled) disabled.push(role);
	}
	return disabled;
}
/** 已开启过的统一拒绝文案（外层检查与事务内并发复查共用，避免两份漂移） */
function raiseAlreadyEnabled(sessionId) {
	throw new RoomError("already-enabled", sessionId, `会话 ${sessionId} 已开启过 TeamAgents 群聊`, "先 POST /teamagents/sessions/" + sessionId + "/disable 取消当前房间（仅首条用户消息前可取消），再重新开启。");
}
/**
* 开启房间（校验链全 400 三段式，顺序固定：会话存在 → 空白 → 未开启过 → 分组/角色有效）。
* M5 P1-6：角色的「启用」开关真生效——roleIds 含停用角色 → 400；按分组开启时跳过停用成员
* （全停用 → 400）。已开启房间仍按快照运行（不受角色库后续改动影响）。
* M8：成员快照同时固化角色的 `lifecycle`（D29，房间内稳定）；`scratchDir` 由 Host 解析并传入
* （D32，本层只落库；未传/创建失败 = NULL，开启照常成功）。
* M9：快照同时固化角色的 `agentPreset`（D36，房间内稳定）；空串照原样落库 = 继承 Lead 组合。
* 动作（单事务）：插 rooms 行 + room_members 快照（全员 not_started，**不拉起任何子代理**，
* D13 惰性）+ 落一条 system 消息「群聊已开启，共 N 名成员」。
*/
async function enableRoom(db, input, deps) {
	const sessionId = input.sessionId;
	const scratchDir = input.scratchDir ?? null;
	const session = await deps.sessionCheck(sessionId);
	if (!session.exists) throw new RoomError("session-not-found", sessionId, `会话 ${sessionId} 不存在`, "确认会话 id 无误（它必须是一个已存在的 DSH 会话）后再开启。");
	if (!session.blank) throw new RoomError("session-not-blank", sessionId, `会话 ${sessionId} 不是空白会话（已有用户消息）`, "TeamAgents 只能在新建的空白会话上开启；请换一个新建会话操作。");
	if (getRoomRow(db, sessionId) !== void 0) raiseAlreadyEnabled(sessionId);
	let teamId;
	let teamName;
	let roleIds;
	if (input.teamId !== void 0) {
		const team = getTeam(db, input.teamId);
		if (team === void 0) throw new RoomError("team-not-found", sessionId, `预分组 ${input.teamId} 不存在`, "它可能已被删除；GET /teamagents/teams 查看当前列表后换一个分组。");
		if (team.roles.length === 0) throw new RoomError("team-empty", sessionId, `预分组「${team.name}」名册为空`, "空分组无法建群；先 PUT /teamagents/teams/" + team.id + " 给它配置 roleIds，或改用手选角色方式开启。");
		teamId = team.id;
		teamName = team.name;
		const teamRoleIds = team.roles.map((entry) => entry.roleId);
		const disabledIds = new Set(disabledRolesOf(db, teamRoleIds).map((role) => role.id));
		roleIds = teamRoleIds.filter((roleId) => !disabledIds.has(roleId));
		if (roleIds.length === 0) throw new RoomError("team-no-enabled-members", sessionId, `预分组「${team.name}」没有启用的成员`, "该分组的角色都处于停用状态；在 TeamAgents 配置页启用至少一个角色，或改用手选角色方式开启。");
	} else {
		teamId = null;
		teamName = null;
		roleIds = input.roleIds ?? [];
		if (roleIds.length === 0) throw new RoomError("roles-empty", sessionId, "手选角色清单（roleIds）为空", "开启房间至少要选一个角色；GET /teamagents/roles 查看有效 id 后按期望顺序提交。");
		const seen = /* @__PURE__ */ new Set();
		for (const roleId of roleIds) {
			if (seen.has(roleId)) throw new RoomError("roles-duplicate", sessionId, `roleIds 含重复项：${roleId}`, "同一角色在一个房间里只能出现一次；去掉重复 id 后按期望顺序重排提交。");
			seen.add(roleId);
		}
		assertRolesExist(db, roleIds);
		const disabled = disabledRolesOf(db, roleIds);
		if (disabled.length > 0) throw new RoomError("role-disabled", sessionId, `角色${disabled.map((role) => `「${role.name}」`).join("、")}已停用`, "停用的角色不能编入房间；在 TeamAgents 配置页启用它，或从清单中移除后重试。");
	}
	const now = deps.gen.now();
	return db.transaction(() => {
		if (getRoomRow(db, sessionId) !== void 0) raiseAlreadyEnabled(sessionId);
		db.prepare("INSERT INTO rooms (id, team_id, team_name, status, enabled_at, last_activity, scratch_dir) VALUES (?, ?, ?, ?, ?, ?, ?)").run(sessionId, teamId, teamName, "active", now, now, scratchDir);
		const insertMember = db.prepare("INSERT INTO room_members (room_id, role_id, snapshot, child_session_id, child_name, member_status, joined_at, last_active_at, dispatch_count) VALUES (?, ?, ?, NULL, NULL, ?, NULL, NULL, 0)");
		for (const roleId of roleIds) insertMember.run(sessionId, roleId, snapshotOfRole(getRole(db, roleId)), "not_started");
		insertRoomMessage(db, {
			roomId: sessionId,
			kind: "system",
			authorRoleId: null,
			authorName: "TeamAgents",
			content: `群聊已开启，共 ${roleIds.length} 名成员`,
			ts: now,
			sourceSession: null,
			sourceSeq: null,
			meta: null
		});
		return {
			sessionId,
			teamName,
			memberCount: roleIds.length,
			scratchDir
		};
	})();
}
/**
* 取消房间（仅未锁定时）：删 rooms + room_members + room_messages（未锁定的房间没有
* 有价值的投影，全删）；已锁定（存在 kind=user 的消息行）→ 400 三段式。
*/
function disableRoom(db, sessionId) {
	if (getRoomRow(db, sessionId) === void 0) throw new RoomError("room-not-enabled", sessionId, `会话 ${sessionId} 未开启 TeamAgents 群聊`, "没有可取消的房间；GET /teamagents/sessions/" + sessionId + " 确认当前状态。");
	if (isRoomLocked(db, sessionId)) throw new RoomError("room-locked", sessionId, `房间 ${sessionId} 已锁定（已有用户消息）`, "首条用户消息后名册锁定，不能再取消分组；房间会随会话自然归档。");
	db.transaction(() => {
		db.prepare("DELETE FROM room_messages WHERE room_id = ?").run(sessionId);
		db.prepare("DELETE FROM room_members WHERE room_id = ?").run(sessionId);
		db.prepare("DELETE FROM rooms WHERE id = ?").run(sessionId);
	})();
}
/** 锁定判定：存在 kind=user 的 room_messages 行（M2-2 投影落地后由用户消息置真；本函数是唯一判定口径） */
function isRoomLocked(db, sessionId) {
	return db.prepare("SELECT 1 AS one FROM room_messages WHERE room_id = ? AND kind = ? LIMIT 1").get(sessionId, "user") !== void 0;
}
/** 读 dispatch 房间（rooms 行 + 成员快照 + 生命周期列）；房间不存在返回 undefined */
function loadDispatchRoom(db, sessionId) {
	const row = getRoomRow(db, sessionId);
	if (row === void 0) return void 0;
	return {
		sessionId: row.id,
		teamName: row.team_name,
		scratchDir: row.scratch_dir,
		members: listRoomMemberRows(db, row.id).map((member) => ({
			roleId: member.role_id,
			...parseMemberSnapshot(member),
			childSessionId: member.child_session_id,
			childName: member.child_name,
			memberStatus: member.member_status,
			dispatchCount: member.dispatch_count
		}))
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
function recordDispatchSpawn(db, input) {
	db.prepare("UPDATE room_members SET child_session_id = ?, child_name = ?, member_status = 'running', dispatch_count = dispatch_count + 1, joined_at = COALESCE(joined_at, ?) WHERE room_id = ? AND role_id = ?").run(input.childSessionId, input.childName, input.ts, input.roomId, input.roleId);
}
/**
* 复用派发（idle 成员 subagents.prompt 成功）的成员行落库：running + dispatch_count+1。
* dispatch_count 语义同 recordDispatchSpawn：三条投递通道（Lead 派发 / 用户 @ / 成员 @）的总次数。
*/
function recordDispatchReuse(db, input) {
	db.prepare("UPDATE room_members SET member_status = 'running', dispatch_count = dispatch_count + 1 WHERE room_id = ? AND role_id = ?").run(input.roomId, input.roleId);
}
/** 房间消息总数（state 路由的 counts.messages） */
function countRoomMessages(db, sessionId) {
	return db.prepare("SELECT COUNT(*) AS n FROM room_messages WHERE room_id = ?").get(sessionId).n;
}
/** 读投影房间（rooms 行 + 成员快照名册）；房间不存在返回 undefined */
function loadProjectionRoom(db, sessionId) {
	const row = getRoomRow(db, sessionId);
	if (row === void 0) return void 0;
	return {
		sessionId: row.id,
		scratchDir: row.scratch_dir,
		members: listRoomMemberRows(db, row.id).map((member) => {
			const snapshot = parseMemberSnapshot(member);
			return {
				roleId: member.role_id,
				name: snapshot.name,
				color: snapshot.color,
				childSessionId: member.child_session_id
			};
		})
	};
}
/**
* 事件来源会话 → 所属投影房间：先按 Lead 会话查（rooms 主键），再按成员子会话查
* （room_members.child_session_id；v3 起由 idx_room_members_child 反查，M2-1 审查
* Minor#19 修正：旧注释「v2 无该列索引」已过时）。都不是返回 undefined（监听方零开销返回）。
*/
function resolveRoomForSession(db, sessionId) {
	const lead = loadProjectionRoom(db, sessionId);
	if (lead !== void 0) return lead;
	const member = db.prepare("SELECT room_id FROM room_members WHERE child_session_id = ? LIMIT 1").get(sessionId);
	if (member === void 0) return void 0;
	return loadProjectionRoom(db, member.room_id);
}
/** M4 mention/interrupt 的身份反查：成员子会话 → 所属房间 + 成员行（未命中=非本插件成员，零开销） */
function loadMemberRoomByChildSession(db, childSessionId) {
	const row = db.prepare("SELECT room_id, role_id FROM room_members WHERE child_session_id = ? LIMIT 1").get(childSessionId);
	if (row === void 0) return void 0;
	const room = loadDispatchRoom(db, row.room_id);
	if (room === void 0) return void 0;
	const member = room.members.find((entry) => entry.roleId === row.role_id);
	if (member === void 0) return void 0;
	return {
		room,
		member
	};
}
/** 会话是否是某房间的成员子会话（M4 teamagents_mention 的 `when` 条件可见；库异常=false 安全侧） */
function isRoomMemberSession(db, sessionId) {
	return db.prepare("SELECT 1 AS one FROM room_members WHERE child_session_id = ? LIMIT 1").get(sessionId) !== void 0;
}
/**
* 插件自产的 system 群消息（M4 投递失败自愈 / 中断提示共用）：source 空、无去重键；
* ts 由调用方注入时钟；返回房内 seq。
*/
function postSystemMessage(db, roomId, content, gen) {
	return db.transaction(() => insertRoomMessage(db, {
		roomId,
		kind: "system",
		authorRoleId: null,
		authorName: "TeamAgents",
		content,
		ts: gen.now(),
		sourceSession: null,
		sourceSeq: null,
		meta: null
	}))();
}
/**
* 成员行状态直接迁移到 ended（M4 用户主动中断）：带 child_session_id 守卫——
* 成员重拉后旧 child 的迟到事件/旧请求不覆盖新行。
* @returns 是否命中并迁移（未命中=false）
*/
function markMemberEnded(db, input) {
	const result = db.prepare("UPDATE room_members SET member_status = 'ended' WHERE room_id = ? AND role_id = ? AND child_session_id = ?").run(input.roomId, input.roleId, input.childSessionId);
	return Number(result.changes) > 0;
}
/** 全部房间 id（重放对齐遍历用，按 id 升序稳定） */
function listRoomIds(db) {
	return db.prepare("SELECT id FROM rooms ORDER BY id ASC").all().map((row) => row.id);
}
/**
* 增量消息读取（群聊页签轮询的数据面，设计 §13.2）：seq > after 升序，上限
* MESSAGES_PAGE_LIMIT 条（取最旧的一段——客户端顺着 lastSeq 翻页不丢消息）；
* 超出时附 dropped（剩余条数=拉取节奏跟不上的信号）。lastSeq = 本批最后一条的
* seq（空批时为房内当前最大 seq）。authorColor 仅 member 消息（快照 color，按
* author_role_id 对 room_members 取），其余 null；meta 原样透传（mentions/to_role）。
* 调用方（路由）须先确认房间存在（未开启走 404 三段式）。
*/
function listRoomMessages(db, sessionId, after) {
	const total = db.prepare("SELECT COUNT(*) AS n FROM room_messages WHERE room_id = ? AND seq > ?").get(sessionId, after).n;
	const rows = db.prepare("SELECT room_id, seq, kind, author_role_id, author_name, content, ts, source_session, source_seq, meta FROM room_messages WHERE room_id = ? AND seq > ? ORDER BY seq ASC LIMIT ?").all(sessionId, after, 200);
	const colors = /* @__PURE__ */ new Map();
	for (const member of loadProjectionRoom(db, sessionId)?.members ?? []) colors.set(member.roleId, member.color);
	const messages = rows.map((row) => ({
		seq: row.seq,
		kind: row.kind,
		authorName: row.author_name,
		authorColor: row.kind === "member" && row.author_role_id !== null ? colors.get(row.author_role_id) ?? null : null,
		content: row.content,
		ts: row.ts,
		meta: parseMeta(row.meta)
	}));
	const lastSeq = rows.length > 0 ? rows[rows.length - 1].seq : db.prepare("SELECT COALESCE(MAX(seq), 0) AS max FROM room_messages WHERE room_id = ?").get(sessionId).max;
	const dropped = total - rows.length;
	return dropped > 0 ? {
		messages,
		lastSeq,
		dropped
	} : {
		messages,
		lastSeq
	};
}
/** meta 列 JSON → 对象（坏 JSON 退 null，读路径不崩） */
function parseMeta(raw) {
	if (raw === null) return null;
	try {
		return JSON.parse(raw);
	} catch {
		return null;
	}
}
/** 快照模型字段的合成显示行：`provider/model` 或空串（跟随 Lead） */
function modelBadgeOf(snapshot) {
	return snapshot.provider !== "" && snapshot.model !== "" ? `${snapshot.provider}/${snapshot.model}` : "";
}
/** 房间状态（页签 sync 与成员栏数据源，设计 §13.2） */
function getRoomState(db, sessionId) {
	const row = getRoomRow(db, sessionId);
	if (row === void 0) return { enabled: false };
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
				lifecycle: snapshot.lifecycle,
				agentPreset: snapshot.agentPreset,
				model: modelBadgeOf(snapshot)
			};
		}),
		locked: isRoomLocked(db, row.id),
		counts: { messages: countRoomMessages(db, row.id) }
	};
}
/**
* 插一条房间消息：seq 取房内 MAX(seq)+1（单连接 Host 半，无并发竞争），顺带刷
* rooms.last_activity。enable 的 system 消息、Lead 工具发言（postLeadMessage）与
* M2-2 的投影落库（project.ts）共用这一个入口——房内 seq 单调的唯一口径。
* @returns 新消息的房内 seq
*/
function insertRoomMessage(db, message) {
	const seq = db.prepare("SELECT COALESCE(MAX(seq), 0) AS max FROM room_messages WHERE room_id = ?").get(message.roomId).max + 1;
	db.prepare("INSERT INTO room_messages (room_id, seq, kind, author_role_id, author_name, content, ts, source_session, source_seq, meta) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(message.roomId, seq, message.kind, message.authorRoleId, message.authorName, message.content, message.ts, message.sourceSession, message.sourceSeq, message.meta);
	db.prepare("UPDATE rooms SET last_activity = ? WHERE id = ?").run(message.ts, message.roomId);
	return seq;
}
/**
* Lead 群内发言（teamagents_post 与 M3-1 dispatch 的 lead 定向气泡共用数据面）：落
* lead 气泡，source 空、meta 缺省无（dispatch 传 {to_role} 的 JSON 串——定向标记，
* 群聊视图据此渲染「→ @名」），返回房内 seq。
*/
function postLeadMessage(db, sessionId, content, gen, meta = null) {
	if (getRoomRow(db, sessionId) === void 0) throw new RoomError("room-not-enabled", sessionId, `会话 ${sessionId} 未开启 TeamAgents 群聊`, "只有房间的 Lead 能在群里发言；先在该会话上开启群聊。");
	return db.transaction(() => insertRoomMessage(db, {
		roomId: sessionId,
		kind: "lead",
		authorRoleId: null,
		authorName: "Lead",
		content,
		ts: gen.now(),
		sourceSession: null,
		sourceSeq: null,
		meta
	}))();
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
function rosterSummary(db, sessionId) {
	const row = getRoomRow(db, sessionId);
	if (row === void 0) throw new RoomError("room-not-enabled", sessionId, `会话 ${sessionId} 未开启 TeamAgents 群聊`, "只有房间的 Lead 能查看名册；先在该会话上开启群聊。");
	const lastByRole = /* @__PURE__ */ new Map();
	const messages = db.prepare("SELECT room_id, seq, kind, author_role_id, author_name, content, ts, source_session, source_seq, meta FROM room_messages WHERE room_id = ? ORDER BY seq ASC").all(sessionId);
	for (const message of messages) if (message.author_role_id !== null) lastByRole.set(message.author_role_id, message);
	const members = listRoomMemberRows(db, row.id);
	return {
		room: {
			sessionId: row.id,
			teamName: row.team_name,
			memberCount: members.length
		},
		locked: isRoomLocked(db, row.id),
		roster: members.map((member) => {
			const snapshot = parseMemberSnapshot(member);
			const last = lastByRole.get(member.role_id);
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
				lastMessage: last === void 0 ? null : {
					seq: last.seq,
					kind: last.kind,
					ts: last.ts,
					content: digest(last.content)
				}
			};
		})
	};
}
/** teamagents_room_context 的数据面：最近 N 条群消息（倒序取、正序返），带房间头 */
function roomContext(db, sessionId, limit) {
	const row = getRoomRow(db, sessionId);
	if (row === void 0) throw new RoomError("room-not-enabled", sessionId, `会话 ${sessionId} 未开启 TeamAgents 群聊`, "只有房间的 Lead 能读取群上下文；先在该会话上开启群聊。");
	const rows = db.prepare("SELECT room_id, seq, kind, author_role_id, author_name, content, ts, source_session, source_seq, meta FROM room_messages WHERE room_id = ? ORDER BY seq DESC LIMIT ?").all(sessionId, limit);
	return {
		room: {
			sessionId: row.id,
			teamName: row.team_name
		},
		messages: rows.reverse().map((message) => ({
			seq: message.seq,
			kind: message.kind,
			authorRoleId: message.author_role_id,
			authorName: message.author_name,
			content: message.content,
			ts: message.ts
		}))
	};
}
/** 名册摘要里每条消息的内容截断（摘要语义，不搬全文） */
var ROSTER_DIGEST_CHARS = 160;
function digest(content) {
	return content.length <= ROSTER_DIGEST_CHARS ? content : `${content.slice(0, 159)}…`;
}
/** 三段式的 state 段（路由 400 与工具自愈共用同一份文案，按 code 选用） */
function roomErrorState(code, sessionId) {
	switch (code) {
		case "session-not-found": return `请求未被处理，数据未改动；宿主里没有会话 ${sessionId}。`;
		case "session-not-blank": return "请求未被处理，数据未改动；该会话已有用户消息，不再空白。";
		case "already-enabled": return `该会话已是 TeamAgents 房间（GET /teamagents/sessions/${sessionId} 可查看名册）。`;
		case "team-not-found":
		case "team-empty": return "请求未被处理，数据未改动；分组校验未通过。";
		case "team-no-enabled-members": return "请求未被处理，数据未改动；该分组的成员全部处于停用状态。";
		case "roles-empty":
		case "roles-duplicate": return "请求未被处理，数据未改动；手选角色清单校验未通过。";
		case "role-disabled": return "请求未被处理，数据未改动；清单里有已停用的角色。";
		case "room-not-enabled": return `该会话尚未开启 TeamAgents 群聊（GET /teamagents/sessions/${sessionId} 返回 enabled:false）。`;
		case "room-locked": return `该房间已有用户消息（锁定），无法取消；GET /teamagents/sessions/${sessionId} 可查看当前状态。`;
	}
}
/** RoomError → 完整三段式 {summary, hint, state}（路由错误出口与工具拒绝共用） */
function describeRoomError(error) {
	return {
		summary: error.summary,
		hint: error.hint,
		state: roomErrorState(error.code, error.sessionId)
	};
}
//#endregion
//#region
/** 角色/预分组工具的四种动作（enum 与 description 共用同一份定义） */
var ACTIONS = [
	"list",
	"create",
	"update",
	"delete"
];
/** 角色输入字段（action/id/includePrompt/confirm 是工具控制面，不进 CRUD 请求体） */
var ROLE_INPUT_FIELDS = [
	"name",
	"description",
	"prompt",
	"provider",
	"model",
	"reasoningEffort",
	"color",
	"avatar",
	"sort",
	"enabled",
	"lifecycle",
	"agentPreset"
];
/** 预分组输入字段（roleIds 有序即成员顺序） */
var TEAM_INPUT_FIELDS = [
	"name",
	"description",
	"roleIds"
];
/** action 的统一说明（两个工具共用：必填项随动作变化） */
var ACTION_DESCRIPTION = "动作：list 查看（无其它必填）、create 新建（name 必填）、update 修改（id 必填）、delete 删除（id 与 confirm: true 必填）";
/** 角色视图 schema（list 摘要与写回执共用；prompt 只在 includePrompt/写回执时出现） */
var ROLE_VIEW_SCHEMA = {
	type: "object",
	properties: {
		id: { type: "string" },
		name: { type: "string" },
		description: { type: "string" },
		color: { type: "string" },
		avatar: {
			type: "string",
			description: `内置卡通头像 id（用角色 color token 染色）；空串 = 自动（客户端按角色名稳定散列取一个头像，可选 id：${ROLE_AVATARS.join("/")}）`
		},
		sort: { type: "integer" },
		enabled: { type: "boolean" },
		lifecycle: {
			type: "string",
			enum: ["resident", "task"],
			description: "角色生命周期：resident 常驻成员（跨任务保留上下文）/ task 一次性任务成员（每次投递新开子会话，完成即退场）"
		},
		agentPreset: {
			type: "string",
			description: "绑定的 Agent preset id（该 preset 的 persona/工具/技能集）；空串 = 继承 Lead 组合"
		},
		provider: {
			type: "string",
			description: "provider 原始值；空串 = 跟随 Lead"
		},
		modelId: {
			type: "string",
			description: "模型 id 原始值（不含 provider）；空串 = 跟随 Lead"
		},
		reasoningEffort: {
			type: "string",
			description: "推理强度原始值；空串 = 跟随 Lead"
		},
		model: {
			type: "string",
			description: "仅展示用的 provider/model 合成串：provider 与 modelId 都非空时才有值，半配置或空 = 空串（跟随 Lead）"
		},
		teams: {
			type: "array",
			items: { type: "string" },
			description: "该角色所在的预分组名（按预分组创建顺序）；空数组 = 不在任何预分组里"
		},
		prompt: {
			type: "string",
			description: "职责提示词全文（仅 includePrompt 或写回执时返回）"
		}
	},
	required: [
		"id",
		"name",
		"description",
		"color",
		"avatar",
		"sort",
		"enabled",
		"lifecycle",
		"agentPreset",
		"provider",
		"modelId",
		"reasoningEffort",
		"model",
		"teams"
	],
	additionalProperties: false
};
/** 预分组视图 schema（成员顺序即群内顺序） */
var TEAM_VIEW_SCHEMA = {
	type: "object",
	properties: {
		id: { type: "string" },
		name: { type: "string" },
		description: { type: "string" },
		memberCount: { type: "integer" },
		members: {
			type: "array",
			items: {
				type: "object",
				properties: {
					id: { type: "string" },
					name: { type: "string" },
					color: { type: "string" },
					enabled: { type: "boolean" },
					lifecycle: {
						type: "string",
						enum: ["resident", "task"],
						description: "成员生命周期：resident 常驻成员 / task 一次性任务成员（选阵容时区分）"
					}
				},
				required: [
					"id",
					"name",
					"color",
					"enabled",
					"lifecycle"
				],
				additionalProperties: false
			}
		}
	},
	required: [
		"id",
		"name",
		"description",
		"memberCount",
		"members"
	],
	additionalProperties: false
};
/** delete 回执的身份投影（D28：role/team 共用，只给 id/name，完整视图由 create/update 返回） */
var IDENTITY_SCHEMA = {
	type: "object",
	properties: {
		id: { type: "string" },
		name: { type: "string" }
	},
	required: ["id", "name"],
	additionalProperties: false
};
/**
* 注册配置管理两件工具（teamagents_role / teamagents_team），返回一次性释放句柄。
* 全局注册 + `when` 条件可见（D26）：非房间成员子代理可见。
*/
function registerConfigTools(ctx, deps) {
	const when = ({ agent }) => !isRoomMemberAgent(deps, agent?.id);
	const disposers = [roleTool(deps), teamTool(deps)].map((definition) => ctx.tools.register(definition, { when }));
	return () => {
		for (const dispose of disposers.reverse()) try {
			dispose();
		} catch {}
	};
}
/** 房间成员子代理判定（D26）：库不可用时按「不是成员」→ 工具可见（不静默隐藏） */
function isRoomMemberAgent(deps, agentId) {
	if (typeof agentId !== "string" || agentId === "") return false;
	try {
		return isRoomMemberSession(deps.openDb(), agentId);
	} catch {
		return false;
	}
}
/**
* execute 阶段的调用者二次兜底（D26）：`when` 已挡住房间成员，但存在「子代理刚被拉起、
* `room_members.child_session_id` 尚未落库」的窗口（dispatch.ts:338 先 await startActivation、
* :358 才写库）——窗口内 `when` 判不出来，成员照样会拿到工具。这里再查一次（同 mention.ts
* 的二次校验纪律），命中即三段式拒绝且不读写任何配置。
*/
function rejectRoomMemberCaller(deps, exec) {
	const agentId = exec.agent?.id;
	if (typeof agentId !== "string" || agentId === "") return;
	if (!isRoomMemberAgent(deps, agentId)) return;
	toolError$1("房间成员（子代理）不能管理全局角色/预分组配置。", "这两件工具只对非房间成员可见：请让房间 Lead 或用户来改配置；你只需完成本轮被派发的成员任务。", `调用者「${agentId}」是某个 TeamAgents 房间的成员；本次调用没有读写任何配置。`);
}
function textResult$1(value) {
	return [{
		type: "text",
		text: typeof value === "string" ? value : JSON.stringify(value, null, 2)
	}];
}
/** 三段式拼接成工具错误 message（宿主把 Error message 原样回给模型；空段跳过） */
function toolError$1(summary, hint, state) {
	throw new Error([
		summary,
		hint,
		state
	].filter((part) => part !== "").join("\n"));
}
/** 工具返回值必须可无损 JSON 化（undefined 字段会被宿主序列化拒绝，统一过一遍） */
function jsonSafe$1(value) {
	return JSON.parse(JSON.stringify(value));
}
/** args 归一成对象（宿主按 schema 校验，这里只防御非对象形态） */
function argsOf(args) {
	return args !== null && typeof args === "object" && !Array.isArray(args) ? args : {};
}
/** 只取出现的字段（未出现的键由 db 层保持原值/补默认值） */
function pickFields(input, fields) {
	const picked = {};
	for (const field of fields) if (Object.hasOwn(input, field)) picked[field] = input[field];
	return picked;
}
/** 打开数据库；失败转三段式（提示检查数据文件权限/占用） */
function openOrExplain$1(deps) {
	try {
		return deps.openDb();
	} catch (error) {
		const cause = error?.cause ?? error;
		toolError$1("TeamAgents 数据库暂不可用，配置未读写。", "稍后重试；若持续失败，检查 `<DSH_HOME>/teamagents/`（默认 `~/.dsh/teamagents/`）的权限，或是否有别的进程占用 teamagents.db（重启 DSH 也会重新打开）。", `打开数据库失败：${cause instanceof Error ? cause.message : String(cause)}`);
	}
}
/** 校验 action（未知/缺失 → 400 三段式，hint 说明各动作必填什么） */
function actionOf(deps, input) {
	const action = input.action;
	if (action !== "list" && action !== "create" && action !== "update" && action !== "delete") toolError$1(`未知 action ${typeof action === "string" ? `「${action}」` : JSON.stringify(action) ?? "（未传）"}（可用：${ACTIONS.join("、")}）。`, `${ACTION_DESCRIPTION}。`, libraryState(deps));
	return action;
}
/** update/delete 的 id 必填校验（list/create 返回空串） */
function requiredIdOf(deps, input, action, kind) {
	if (action !== "update" && action !== "delete") return "";
	const raw = input.id;
	if (typeof raw !== "string" || raw.trim() === "") {
		const label = kind === "role" ? "角色" : "预分组";
		toolError$1(`action:${action} 必须传 id（${label} id，形如 ${kind === "role" ? "role-<uuid>" : "team-<uuid>"}）。`, `先 action:list 取 ${label} id 再调用；name 不是 id，不能当 id 用。`, libraryState(deps));
	}
	return raw;
}
/** 当前角色/预分组清单（state 段：名字 + id，照着改就能过） */
function libraryState(deps, db) {
	try {
		const conn = db ?? deps.openDb();
		const roles = listRoles(conn);
		const teams = listTeams(conn);
		return `${roles.length === 0 ? "当前没有任何角色" : `当前有角色 ${roles.length} 个：${roles.map((role) => `${role.name}（${role.id}）`).join("、")}`}；${teams.length === 0 ? "没有任何预分组" : `预分组 ${teams.length} 个：${teams.map((team) => `${team.name}（${team.id}）`).join("、")}`}。`;
	} catch {
		return "数据库暂不可读，无法给出当前角色/预分组状态。";
	}
}
/** roleIds 无效时的 state 段（只列角色：照着填就能过） */
function validRolesState(deps, db) {
	try {
		const roles = listRoles(db ?? deps.openDb());
		if (roles.length === 0) return "当前没有任何角色：先用 action:create 创建角色，再在预分组里引用 roleIds。";
		return `当前有效角色：${roles.map((role) => `${role.name}（${role.id}）`).join("、")}。`;
	} catch {
		return "数据库暂不可读，无法列出有效角色 id。";
	}
}
/** 类型化错误 → 三段式（透传校验层的 summary/hint，state 段补当前库状态）；未知错误原样抛 */
function adaptConfigError(deps, error, db) {
	if (error instanceof FieldValidationError) toolError$1(error.issue.summary, error.issue.hint, libraryState(deps, db));
	if (error instanceof DuplicateRoleNameError) toolError$1(`角色名「${error.requested}」与已有角色「${error.existing}」重名（角色名不区分大小写）。`, "换一个角色名（名字里不能有任何空白字符）；要改既有角色请用 action:update + id。", libraryState(deps, db));
	if (error instanceof UnknownRoleIdsError) toolError$1(error.message, "roleIds 里只能放已存在的角色 id（先 action:list 查），数组顺序即成员顺序；不确定成员时就省略 roleIds。", validRolesState(deps, db));
	throw error;
}
/** id 不存在 → 三段式（hint 明确先 list 取 id） */
function throwNotFound(deps, db, kind, id) {
	const label = kind === "role" ? "角色" : "预分组";
	const example = kind === "role" ? "role-<uuid>" : "team-<uuid>";
	toolError$1(`未找到${label}「${id}」（可能已被删除）。`, `先 action:list 查看当前${label}的 id（形如 ${example}），再用返回的 id 重试；不要把 name 当 id。`, libraryState(deps, db));
}
/** 删角色缺 confirm:true → 拒绝（不删任何东西），state 段列出会受影响的预分组名 */
function rejectRoleDelete(deps, db, id) {
	const role = getRole(db, id);
	if (role === void 0) throwNotFound(deps, db, "role", id);
	const teams = listTeams(db).filter((team) => team.roles.some((member) => member.roleId === id));
	const cascade = teams.length === 0 ? "它当前不在任何预分组里" : `它当前在 ${teams.length} 个预分组里（${teams.map((team) => team.name).join("、")}），删除后会从这些预分组移除`;
	toolError$1(`删除角色「${role.name}」（${id}）需要显式确认：请带 confirm: true。`, "本次调用没有删除任何东西。确认要删除才传 confirm: true；角色删除不可恢复，且会从所有预分组移除。", `${cascade}。`);
}
/** 删预分组缺 confirm:true → 拒绝（不删任何东西），state 段列出成员影响 */
function rejectTeamDelete(deps, db, id) {
	const team = getTeam(db, id);
	if (team === void 0) throwNotFound(deps, db, "team", id);
	const members = team.roles.length === 0 ? "该分组当前没有成员" : `该分组当前有 ${team.roles.length} 名成员（${team.roles.map((role) => role.name).join("、")}）`;
	toolError$1(`删除预分组「${team.name}」（${id}）需要显式确认：请带 confirm: true。`, "本次调用没有删除任何东西。确认要删除才传 confirm: true；只删分组定义，不影响角色库。", `${members}。`);
}
/**
* 角色的模型标签：`provider/model` 合成串；与名册口径（rooms.ts `modelBadgeOf`）一致——
* **两侧都非空才合成**，半配置/空 = 空串（跟随 Lead）。原始值在 provider / modelId 字段另给。
*/
function modelLabel(role) {
	return role.provider !== "" && role.model !== "" ? `${role.provider}/${role.model}` : "";
}
/** 角色视图（withPrompt=false 时省掉 prompt 全文——列表默认不灌上下文；teams=所在预分组名） */
function roleView(role, withPrompt, teams) {
	const view = {
		id: role.id,
		name: role.name,
		description: role.description,
		color: role.color,
		avatar: role.avatar,
		sort: role.sort,
		enabled: role.enabled,
		lifecycle: role.lifecycle,
		agentPreset: role.agentPreset,
		provider: role.provider,
		modelId: role.model,
		reasoningEffort: role.reasoningEffort,
		model: modelLabel(role),
		teams: [...teams]
	};
	if (withPrompt) view.prompt = role.prompt;
	return view;
}
/** 角色 id → 角色（预分组视图的 enabled 来自角色库） */
function roleIndex(db) {
	return new Map(listRoles(db).map((role) => [role.id, role]));
}
/** 预分组视图（成员顺序即 team.roles 顺序，不排序；lifecycle 来自角色库实时值） */
function teamView(team, roles) {
	const members = team.roles.map((entry) => ({
		id: entry.roleId,
		name: entry.name,
		color: entry.color,
		enabled: roles.get(entry.roleId)?.enabled ?? false,
		lifecycle: entry.lifecycle
	}));
	return {
		id: team.id,
		name: team.name,
		description: team.description,
		memberCount: members.length,
		members
	};
}
/** 删角色回执的级联影响：team id → team name（团队仍存在，删角色不删分组） */
function teamNamesOf(db, ids) {
	const names = new Map(listTeams(db).map((team) => [team.id, team.name]));
	return ids.map((id) => names.get(id) ?? id);
}
/**
* 角色 id → 所在预分组名（D28）：**单次 join 查询**覆盖全部角色，`list` 不做 N+1。
* 预分组顺序与 `listTeams` 同口径（创建顺序）；同一角色在多个分组里按此顺序排列。
*/
function teamNamesByRole(db) {
	const rows = db.prepare(`SELECT m.role_id AS role_id, t.name AS name
       FROM team_members m JOIN teams t ON t.id = m.team_id
       ORDER BY t.created_at ASC, t.id ASC`).all();
	const names = /* @__PURE__ */ new Map();
	for (const row of rows) {
		const list = names.get(row.role_id);
		if (list === void 0) names.set(row.role_id, [row.name]);
		else list.push(row.name);
	}
	return names;
}
/** 字段比较：数组按元素逐个比（order 也算改动），其余按值比——`changed` 判定用 */
function sameFieldValue(before, after) {
	if (Array.isArray(before) && Array.isArray(after)) return before.length === after.length && before.every((value, index) => value === after[index]);
	return before === after;
}
/** update 回执的 changed：只统计补丁里出现的字段，且值确实变了（空数组=补丁与库中原值相同） */
function changedFields(before, after, patch) {
	return Object.keys(patch).filter((field) => !sameFieldValue(before[field], after[field]));
}
/** 角色 update 的前后比较投影（键 = 工具输入字段名） */
function roleFields(role) {
	return {
		name: role.name,
		description: role.description,
		prompt: role.prompt,
		provider: role.provider,
		model: role.model,
		reasoningEffort: role.reasoningEffort,
		color: role.color,
		avatar: role.avatar,
		sort: role.sort,
		enabled: role.enabled,
		lifecycle: role.lifecycle,
		agentPreset: role.agentPreset
	};
}
/** 预分组 update 的前后比较投影（roleIds 顺序即成员顺序，顺序变化算改动） */
function teamFields(team) {
	return {
		name: team.name,
		description: team.description,
		roleIds: team.roles.map((entry) => entry.roleId)
	};
}
function roleTool(deps) {
	return {
		name: "teamagents_role",
		description: "管理角色库（新建/修改/删除/查看角色）。角色=成员的职责提示词与默认模型；可绑定 Agent preset（该 preset 的 persona/工具/技能集，空=继承 Lead 组合）；删除会从所有预分组移除。用法：action 选 list/create/update/delete；update/delete 传 id，delete 还要 confirm: true。",
		parameters: {
			type: "object",
			properties: {
				action: {
					type: "string",
					enum: [...ACTIONS],
					description: ACTION_DESCRIPTION
				},
				id: {
					type: "string",
					description: "角色 id（role-<uuid>）；update/delete 必填，用 action:list 取（name 不是 id）"
				},
				name: {
					type: "string",
					description: "角色名（create 必填）：不区分大小写唯一、不能含任何空白字符（@ 提及按空白切段）"
				},
				description: {
					type: "string",
					description: "一句话身份描述（谁/负责什么，展示用）"
				},
				prompt: {
					type: "string",
					description: "职责提示词全文（成员被拉起时作为其职责段；可省略）"
				},
				provider: {
					type: "string",
					description: "默认模型 provider；空串 = 跟随 Lead。与 model 分开传，不要把返回的 model 合成串塞回来"
				},
				model: {
					type: "string",
					description: "默认模型 id（不含 provider）；空串 = 跟随 Lead。注意返回的 model 是展示用合成串，不要塞回来"
				},
				reasoningEffort: {
					type: "string",
					description: "默认推理强度 id；空串 = 跟随 Lead"
				},
				color: {
					type: "string",
					enum: [...ROLE_COLORS],
					description: "头像/气泡颜色 token（省略用缺省 blue）"
				},
				avatar: {
					type: "string",
					enum: [...ROLE_AVATARS, ""],
					description: "内置卡通头像 id（用角色 color token 染色）；空串 = 自动（客户端按角色名稳定散列取一个头像）；省略 = 创建时自动、更新时不改"
				},
				sort: {
					type: "integer",
					description: "列表排序值（小的在前，缺省 0）"
				},
				enabled: {
					type: "boolean",
					description: "停用后不出现在选择器、不能编入新房间（已开启房间不受影响）"
				},
				lifecycle: {
					type: "string",
					enum: ["resident", "task"],
					description: "角色生命周期：resident（常驻成员，缺省；跨任务复用同一子会话、保留上下文）/ task（一次性任务成员；每次投递新开子会话，任务完成即退场）"
				},
				agentPreset: {
					type: "string",
					description: "Agent preset id（该 preset 的 persona/工具/技能集；角色专属技能与工具走 preset 作用域）；空串或省略 = 继承 Lead 组合。可用值见 GET /teamagents/presets"
				},
				includePrompt: {
					type: "boolean",
					description: "list 时是否返回每个角色的 prompt 全文（缺省 false：prompt 通常很长）"
				},
				confirm: {
					type: "boolean",
					description: "删除确认：delete 必须为 true，否则拒绝且不删除"
				}
			},
			required: ["action"],
			additionalProperties: false
		},
		output: {
			schema: {
				type: "object",
				properties: {
					ok: { type: "boolean" },
					roles: {
						type: "array",
						items: ROLE_VIEW_SCHEMA
					},
					role: {
						oneOf: [ROLE_VIEW_SCHEMA, IDENTITY_SCHEMA],
						description: "写回执：create/update 为角色视图；delete 为被删角色的 { id, name }"
					},
					deleted: { type: "boolean" },
					removedFromTeams: {
						type: "array",
						items: { type: "string" },
						description: "被级联移除该角色的预分组名"
					},
					changed: {
						type: "array",
						items: { type: "string" },
						description: "update 时实际改动的字段名（只统计补丁里出现的字段）；空数组 = 补丁值与库中原值相同（无实际改动）"
					}
				},
				required: ["ok"],
				additionalProperties: false
			},
			render: (_args, value) => textResult$1(value)
		},
		async execute(args, exec) {
			rejectRoomMemberCaller(deps, exec);
			const input = argsOf(args);
			const action = actionOf(deps, input);
			const id = requiredIdOf(deps, input, action, "role");
			const db = openOrExplain$1(deps);
			try {
				if (action === "list") {
					const includePrompt = input.includePrompt === true;
					const teamsByRole = teamNamesByRole(db);
					return jsonSafe$1({
						ok: true,
						roles: listRoles(db).map((role) => roleView(role, includePrompt, teamsByRole.get(role.id) ?? []))
					});
				}
				if (action === "create") return jsonSafe$1({
					ok: true,
					role: roleView(createRole(db, pickFields(input, ROLE_INPUT_FIELDS), deps.gen), true, [])
				});
				if (action === "update") {
					const before = getRole(db, id);
					if (before === void 0) throwNotFound(deps, db, "role", id);
					const patch = pickFields(input, ROLE_INPUT_FIELDS);
					const role = updateRole(db, id, patch, deps.gen);
					if (role === void 0) throwNotFound(deps, db, "role", id);
					return jsonSafe$1({
						ok: true,
						role: roleView(role, true, teamNamesByRole(db).get(role.id) ?? []),
						changed: changedFields(roleFields(before), roleFields(role), patch)
					});
				}
				if (input.confirm !== true) rejectRoleDelete(deps, db, id);
				const role = getRole(db, id);
				if (role === void 0) throwNotFound(deps, db, "role", id);
				const result = deleteRole(db, id);
				if (result === void 0) throwNotFound(deps, db, "role", id);
				return jsonSafe$1({
					ok: true,
					deleted: true,
					role: {
						id: role.id,
						name: role.name
					},
					removedFromTeams: teamNamesOf(db, result.removedFromTeams)
				});
			} catch (error) {
				adaptConfigError(deps, error, db);
			}
		}
	};
}
function teamTool(deps) {
	return {
		name: "teamagents_team",
		description: "管理预分组（新建/修改/删除/查看）。预分组=开房时选用的角色阵容，成员顺序即群内顺序。用法：action 选 list/create/update/delete；update/delete 传 id，delete 还要 confirm: true。",
		parameters: {
			type: "object",
			properties: {
				action: {
					type: "string",
					enum: [...ACTIONS],
					description: ACTION_DESCRIPTION
				},
				id: {
					type: "string",
					description: "预分组 id（team-<uuid>）；update/delete 必填，用 action:list 取（name 不是 id）"
				},
				name: {
					type: "string",
					description: "预分组名（create 必填；可含空格、可重名）"
				},
				description: {
					type: "string",
					description: "预分组说明（可选，展示用）"
				},
				roleIds: {
					type: "array",
					items: { type: "string" },
					description: "成员角色 id 的**有序**数组（顺序即群内成员顺序，不要排序）；update 传了就全量替换。先 action:list 查有效 id"
				},
				confirm: {
					type: "boolean",
					description: "删除确认：delete 必须为 true，否则拒绝且不删除"
				}
			},
			required: ["action"],
			additionalProperties: false
		},
		output: {
			schema: {
				type: "object",
				properties: {
					ok: { type: "boolean" },
					teams: {
						type: "array",
						items: TEAM_VIEW_SCHEMA
					},
					team: {
						oneOf: [TEAM_VIEW_SCHEMA, IDENTITY_SCHEMA],
						description: "写回执：create/update 为预分组视图；delete 为被删分组的 { id, name }"
					},
					deleted: { type: "boolean" },
					changed: {
						type: "array",
						items: { type: "string" },
						description: "update 时实际改动的字段名（只统计补丁里出现的字段）；空数组 = 补丁值与库中原值相同（无实际改动）"
					}
				},
				required: ["ok"],
				additionalProperties: false
			},
			render: (_args, value) => textResult$1(value)
		},
		async execute(args, exec) {
			rejectRoomMemberCaller(deps, exec);
			const input = argsOf(args);
			const action = actionOf(deps, input);
			const id = requiredIdOf(deps, input, action, "team");
			const db = openOrExplain$1(deps);
			try {
				if (action === "list") {
					const roles = roleIndex(db);
					return jsonSafe$1({
						ok: true,
						teams: listTeams(db).map((team) => teamView(team, roles))
					});
				}
				if (action === "create") return jsonSafe$1({
					ok: true,
					team: teamView(createTeam(db, pickFields(input, TEAM_INPUT_FIELDS), deps.gen), roleIndex(db))
				});
				if (action === "update") {
					const before = getTeam(db, id);
					if (before === void 0) throwNotFound(deps, db, "team", id);
					const patch = pickFields(input, TEAM_INPUT_FIELDS);
					const team = updateTeam(db, id, patch, deps.gen);
					if (team === void 0) throwNotFound(deps, db, "team", id);
					return jsonSafe$1({
						ok: true,
						team: teamView(team, roleIndex(db)),
						changed: changedFields(teamFields(before), teamFields(team), patch)
					});
				}
				if (input.confirm !== true) rejectTeamDelete(deps, db, id);
				const team = getTeam(db, id);
				if (team === void 0) throwNotFound(deps, db, "team", id);
				if (!deleteTeam(db, id)) throwNotFound(deps, db, "team", id);
				return jsonSafe$1({
					ok: true,
					deleted: true,
					team: {
						id: team.id,
						name: team.name
					}
				});
			} catch (error) {
				adaptConfigError(deps, error, db);
			}
		}
	};
}
//#endregion
//#region
/** 中断失败（summary/hint/state 三段式） */
var InterruptError = class extends Error {
	code;
	summary;
	hint;
	state;
	constructor(code, summary, hint, state) {
		super(summary);
		this.code = code;
		this.summary = summary;
		this.hint = hint;
		this.state = state;
	}
};
/** InterruptError → 三段式（路由错误出口共用） */
function describeInterruptError(error) {
	return {
		summary: error.summary,
		hint: error.hint,
		state: error.state
	};
}
/** 可停的成员状态（running=有执行可中断；error=回收出错实例） */
var STOPPABLE_STATUSES = /* @__PURE__ */ new Set(["running", "error"]);
/**
* 中断一个成员（设计 §4.3 状态机 + §13.2）。只改成员状态与群消息，不碰会话日志。
* @throws RoomError（房间未开启）/ InterruptError（成员不存在/不可停/中断调用失败）
*/
function interruptMember(db, input, deps) {
	const room = loadDispatchRoom(db, input.sessionId);
	if (room === void 0) throw new RoomError("room-not-enabled", input.sessionId, `会话 ${input.sessionId} 未开启 TeamAgents 群聊`, `只有在房间会话上才能停止成员；GET /teamagents/sessions/${input.sessionId} 确认状态。`);
	const member = room.members.find((entry) => entry.roleId === input.roleId);
	if (member === void 0) throw new InterruptError("member-not-found", `名册里没有成员 roleId「${input.roleId}」`, `GET /teamagents/sessions/${input.sessionId} 的 roster 里取成员的 roleId 再停止（成员栏停止按钮传的就是它）。`, roomState$1(room));
	if (!STOPPABLE_STATUSES.has(member.memberStatus) || member.childSessionId === null) throw new InterruptError("member-not-stoppable", `成员 ${member.name} 当前状态是「${memberStatusText$2(member.memberStatus, member.lifecycle)}」，不可停止`, "只有「执行任务中」或「出错」的成员可停止；未入群成员尚未拉起，空闲成员无需停止。", roomState$1(room));
	if (member.memberStatus === "running") {
		if (typeof deps.subagents?.interrupt !== "function") throw new InterruptError("interrupt-failed", `停止成员 ${member.name} 失败：宿主 subagents 中断通道不可用`, "当前宿主组合缺少 subagents.interrupt；重启 DSH 或检查插件服务组合后重试。", "请求未被处理，成员状态未改动。");
		try {
			deps.subagents.interrupt(member.childSessionId, { kind: "user" });
		} catch (error) {
			throw new InterruptError("interrupt-failed", `停止成员 ${member.name} 失败：${error instanceof Error ? error.message : String(error)}`, "稍后重试；若持续失败，等它本轮自然结束后刷新成员状态（宿主中断通道异常）。", "请求未被处理，成员状态未改动。");
		}
	}
	db.transaction(() => {
		markMemberEnded(db, {
			roomId: room.sessionId,
			roleId: member.roleId,
			childSessionId: member.childSessionId
		});
		postSystemMessage(db, room.sessionId, `${member.name} 已停止`, deps.gen);
	})();
	return {
		ok: true,
		member: {
			name: member.name,
			status: "ended"
		}
	};
}
/** 三段式 state 段：名册 + 各成员状态（照着改就能过） */
function roomState$1(room) {
	if (room.members.length === 0) return "当前名册为空。";
	const entries = room.members.map((member) => `${member.name}（${memberStatusText$2(member.memberStatus, member.lifecycle)}）`).join("、");
	return `当前名册共 ${room.members.length} 名成员：${entries}。`;
}
/**
* member_status 的中文标签（state 段可读性；与 dispatch.ts/mention.ts 同口径）。
* M8/D30：一次性任务成员（快照 lifecycle='task'）的 `ended` 是「退场」——它还能再投递
* （下一轮新子会话），与常驻成员的停止语义不同。调用点都从成员快照拿 lifecycle；拿不到
* lifecycle（如未来新增的弱形态调用）按常驻语义显示「已结束」，不猜测。
*/
function memberStatusText$2(status, lifecycle) {
	switch (status) {
		case "not_started": return "未入群";
		case "running": return "执行任务中";
		case "idle": return "空闲";
		case "ended": return lifecycle === "task" ? "已退场" : "已结束";
		case "error": return "出错";
		default: return status;
	}
}
//#endregion
//#region
/** 章程头（房间与角色身份声明） */
function roomTitle(teamName) {
	return teamName === null ? "手选角色阵容" : teamName;
}
/**
* 群聊消息正文头（§5.2/§9.2/§9.3 的统一下发口径）：`[群聊] <房间名> · <发送者> @<收件称呼>：<正文>`。
* 用户 @ 路由与成员 mention 中转共用（成员/Lead 收到的正文头一致，便于模型识别来源）。
* @param room 房间（teamName 缺省时用「手选角色阵容」）
* @param sender 发送者显示名（「用户」或角色名）
* @param content 正文
* @param addressee 收件称呼（缺省「你」；@Lead 用「Lead」）
*/
function renderChatHead(room, sender, content, addressee = "你") {
	return `[群聊] ${roomTitle(room.teamName)} · ${sender} @${addressee}：${content}`;
}
/** 名册段：每成员一行「名：一行描述」，一次性（task）成员行尾标「（一次性）」（D29/§19.1） */
function rosterLines(members) {
	if (members.length === 0) return ["（名册为空）"];
	return members.map((member) => {
		const oneOff = member.lifecycle === "task" ? "（一次性）" : "";
		return `- ${member.name}：${member.description === "" ? "（无描述）" : member.description}${oneOff}`;
	});
}
/** 房间会话临时目录是否就绪（非空字符串；旧 fixture 省略字段按未就绪处理，不渲染该段） */
function scratchDirOf(room) {
	return typeof room.scratchDir === "string" && room.scratchDir !== "" ? room.scratchDir : null;
}
/**
* Lead 章程全文：身份声明 + 名册 + 派发协议 + 状态恢复通道 + 原生能力声明。
* §6.1 要点全部落进文本：room_context/roster 是状态恢复通道、上下文被压缩后先调
* room_context 恢复现场、你仍有全部原生能力。
*/
function renderLeadCharter(room, members) {
	const scratchDir = scratchDirOf(room);
	const lines = [
		"[TeamAgents Lead 章程 · Host 注入]",
		`你是群聊「${roomTitle(room.teamName)}」的 Lead（群主）：本会话就是这间房间，用户在原生输入框发言；你既是主答，也是这支角色团队的编排者。`,
		"",
		"群成员名册（开启时快照，群内人格稳定；@ 提及按名匹配）：",
		...rosterLines(members),
		`（共 ${members.length} 名成员；成员在首次被派发或首次被 @ 时才入群——未入群前显示「未入群」，期间用户消息由你正常应答。）`
	];
	if (scratchDir !== null) lines.push("", `本会话临时目录（全群共享，产物与中间文件都放这里）：${scratchDir}`, "- 一次性成员（名册里标「（一次性）」）完成即退场：收到它的结算通知后，由你决定下游并 teamagents_dispatch，把产物路径写进 context；不要重复派发已退场的任务。");
	lines.push("", "派发协议：", "- 收到用户任务先判断「自己答」还是「派成员」：直接对话的问题就自己答；需要角色专属视角、并行推进或大量独立工作时派给成员。", "- 用 teamagents_dispatch({role, task, context?}) 派发或追加任务；首次派发会把该成员拉起入群（惰性创建，不占闲余量）。", "- 派发后在群里用 teamagents_post({content}) 汇报进度、澄清、汇总或收尾；成员完成会以原生结算通知回到你这里，由你决定下一步。", "- 用户 @成员 的消息会直接转投给该成员处理，不需要你中转；无 @ 与 @Lead 的消息由你应答。", "", "状态恢复通道（你的外部记忆，比你的上下文更持久）：", "- teamagents_roster：名册 + 各成员状态 + 每人最近一条消息摘要。", "- teamagents_room_context({limit?})：最近 N 条群消息。", "- 你的上下文被压缩后，先调 teamagents_room_context 恢复现场，再继续编排。", "", "你仍有全部原生能力：subagent、send_message、工具调用、文件读写照旧可用；TeamAgents 的派发协议是引导不是约束。");
	return lines.join("\n");
}
/**
* 成员章程全文（M3-1，设计 §7.1 模板逐段落地）：身份声明 / 职责原文 / 工作方式 /
* 名册（@ 交接用，渲染全房间成员，取 room.members）/ 交接规则 / 任务段 / 补充上下文
* （可选）。dispatch / 用户 @ / 成员 @ 拉起子代理时的首 prompt 就是这份全文（一次
* 模型调用完成入群+开工，D13）；任务段标题按触发源区分（dispatch=Lead 派发、
* 用户 @、成员 @ 交接），正文不变。
* M8 追加（§19.2 / §19.4 / D29–D31）：房间临时目录就绪时注入绝对路径段 +「收尾列出
* 产物路径」约定；本人是 task 成员时注入退场语义行。
*/
function renderMemberCharter(room, member, task, context, taskLabel = "Lead 派发的任务") {
	const duty = member.prompt === "" ? "（角色未配置职责提示词）" : member.prompt;
	const scratchDir = scratchDirOf(room);
	const oneOff = member.lifecycle === "task";
	const lines = [
		"[TeamAgents 成员章程 · Host 注入]",
		`你是群「${roomTitle(room.teamName)}」的成员 ${member.name}：${member.description === "" ? "（无身份描述）" : member.description}。`,
		`你的职责章程：${duty}`,
		"工作方式：独立上下文完成任务；你的最终回复会以你的名义进群展示给用户；",
		"需要澄清时给出具体问题而不是猜测。"
	];
	if (oneOff) lines.push("你是一次性任务成员：本次任务完成即退场，上下文不跨任务保留。");
	lines.push("", "群成员名册（@ 交接用）：", ...rosterLines(room.members), "交接规则：任务完成即正常结束（Lead 会收到完成通知并决定下一步）；", "只有当你确知下一步该谁做时才用 teamagents_mention @ 他（含 @Lead）；", "不确定就收尾，不要为了交接而交接。");
	if (scratchDir !== null) lines.push("", `本会话临时目录（临时文件与中间产物写这里）：${scratchDir}`, "收尾时在回复末尾列出产物路径（每行一个绝对路径）；Lead 会把它们交给下游。");
	lines.push(`[${taskLabel}]`, task === "" ? "（任务正文为空）" : task);
	if (context !== void 0 && context !== "") lines.push("[补充上下文]", context);
	return lines.join("\n");
}
//#endregion
//#region
/** relay 前缀（宿主 createAgentMessage 拼的首块：`Agent <名> sent a message: `） */
var RELAY_PREFIX_PATTERN = /^Agent .+ sent a message: $/;
var FENCE_OPEN = /^```[ \t]*([^\n`]*)[ \t]*$/;
var FENCE_CLOSE = /^```[ \t]*$/;
var INLINE_CODE = /`[^`\n]+`/g;
/**
* 剥掉一段正文里的围栏代码块与行内代码 span（@ 解析专用；不是通用 markdown 清理）。
*
* 只用于「是否 @ 了谁」的判定：展示层（ui/markdown.ts 的块/行内解析）天然不扫描代码段，
* 路由若直接解析原文就会把代码里的 `@Dev` 当成提及投递出去（并 reject Lead step）——
* 用户看不到 chip 却已被路由，是 A2 定义的边界不一致。剥完再 parseMentions 即与展示同边界；
* 粗体不需要剥（token 以 `**` 开头，两侧天然都不认）。
*
* 被剥掉的片段替换为空格/空行（不删空），避免前后文字粘成一个 token。
* @param text 消息纯文本（textOfMessageContent 的产物）
* @returns 去掉代码 span 的文本（无代码时原样返回）
*/
function stripCodeSpans(text) {
	if (!text.includes("`")) return text;
	const lines = text.split("\n");
	const kept = [];
	let index = 0;
	while (index < lines.length) {
		const line = lines[index];
		if (FENCE_OPEN.test(line)) {
			let close = index + 1;
			while (close < lines.length && !FENCE_CLOSE.test(lines[close])) close += 1;
			kept.push("");
			index = close < lines.length ? close + 1 : lines.length;
			continue;
		}
		kept.push(line.replace(INLINE_CODE, " "));
		index += 1;
	}
	return kept.join("\n");
}
/**
* 从消息 content 块里抽纯文本。
* @param content 宿主 UserMessage.content（unknown：投影/路由拿到的是事件原文）
* @param options.stripRelayPrefix 是否剥掉首块 relay 前缀（agent-message 兜底映射用）
* @returns text 块按 '\n' 拼接的正文；非数组/无 text 块返回 ''
*/
function textOfMessageContent(content, options = {}) {
	if (!Array.isArray(content)) return "";
	const blocks = [];
	for (const block of content) {
		const record = block;
		if (record === null || typeof record !== "object") continue;
		if (record.type !== "text" || typeof record.text !== "string") continue;
		blocks.push(record.text);
	}
	if (options.stripRelayPrefix && blocks.length > 0 && RELAY_PREFIX_PATTERN.test(blocks[0])) blocks.shift();
	return blocks.join("\n");
}
//#endregion
//#region
/**
* token 终止字符：空白、引号（含全角引号/角引号「」『』）、中文标点、全角/半角括号类与
* glob/表格符号。刻意**不含** `.`、`:`、`,`、`;`、`!`、`?`——Windows 路径里 `.`/`:` 是合法
* 字符（`C:\`、`v1.2.md`），只可能在 token 尾部当标点剥掉（见 TRAILING_PUNCT）。
*/
var TOKEN_STOP = /[\s"'`“”‘’（）()\[\]{}<>【】《》〈〉「」『』〔〕》，。；：、！？…*|]/;
/** token 尾部要剥掉的 ASCII 标点（`.`/`,`/`:` 等出现在路径内部是合法的，只可能在尾部当标点剥） */
var TRAILING_PUNCT = /[.,;:!?…]+$/;
/** 路径 token 的延续字符：前缀必须处在 token 起点（前面不能再接路径字符，防 `foo/x` 误认） */
var PATH_CHAR = /[A-Za-z0-9_\-./\\]/;
/** 路径分隔符（Windows 反斜杠 / POSIX 斜杠都算） */
var SEPARATOR = /[\\/]/;
/** 盘符前缀（`C:`）判定：Windows 盘符大小写不敏感，其余字符仍按原样比较 */
var DRIVE_PREFIX = /^[A-Za-z]:/;
/** 从一个 token 起点读到 token 结尾，并剥掉尾部标点与尾部路径分隔符 */
function readToken(text, start) {
	let end = start;
	while (end < text.length && !TOKEN_STOP.test(text[end])) end += 1;
	let token = text.slice(start, end).replace(TRAILING_PUNCT, "");
	while (token.length > 0 && SEPARATOR.test(token[token.length - 1])) token = token.slice(0, -1);
	return token;
}
/** 去重键：分隔符归一成 `/`（同一条路径被写成反斜杠/斜杠两种形态时只留第一次出现的原样值） */
function dedupeKey(value) {
	return value.replace(/\\/g, "/");
}
/** 相对路径归一后是否仍在临时目录内（`base` 已去尾分隔符；candidate 是 path.join 的产物） */
function isWithinBase(base, candidate) {
	const root = dedupeKey(base);
	const value = dedupeKey(candidate);
	return value.length > root.length && value.startsWith(`${root}/`);
}
/**
* `text` 在 `at` 处是否以 `prefix` 开头：分隔符归一（`/` ↔ `\`）、盘符大小写不敏感
* （其余字符区分大小写）。逐个字符比较，避免把 prefix 当正则拼（临时目录名可能含元字符）。
*/
function matchesPrefixAt(text, at, prefix) {
	if (at + prefix.length > text.length) return false;
	const drivePrefix = DRIVE_PREFIX.test(prefix);
	for (let index = 0; index < prefix.length; index += 1) {
		let actual = text[at + index];
		let expected = prefix[index];
		if (actual === "\\") actual = "/";
		if (expected === "\\") expected = "/";
		if (index === 0 && drivePrefix) {
			if (actual.toLowerCase() !== expected.toLowerCase()) return false;
		} else if (actual !== expected) return false;
	}
	return true;
}
/**
* 扫描正文里所有「以绝对前缀 base 开头」的 token 起点（分隔符归一 + 盘符大小写不敏感）。
* token 起点须满足：prefix 前一个字符不是路径延续字符（更长的 token 中间不算）。
*/
function scanAbsolutePrefix(stripped, base, onHit) {
	for (let at = 0; at + base.length <= stripped.length; at += 1) {
		if (!matchesPrefixAt(stripped, at, base)) continue;
		const before = at === 0 ? "" : stripped[at - 1];
		if (before !== "" && PATH_CHAR.test(before)) continue;
		onHit(at);
	}
}
/**
* 扫描一段正文里所有「以 prefix 开头的 token 起点」并交给 onHit（相对前缀用：字面匹配，
* 两种分隔符变体由调用方分别给出）。
*/
function scanPrefix(stripped, prefix, onHit) {
	if (prefix === "") return;
	let from = 0;
	while (from <= stripped.length) {
		const at = stripped.indexOf(prefix, from);
		if (at < 0) return;
		from = at + 1;
		const before = at === 0 ? "" : stripped[at - 1];
		if (before !== "" && PATH_CHAR.test(before)) continue;
		onHit(at, readToken(stripped, at));
	}
}
/**
* 从消息正文里提取「本会话临时目录下的产物路径」（设计 §19.3 / D34）。
* @param text 消息正文（textOfMessageContent 的产物；代码段在内部剥掉）
* @param scratchDir 房间会话临时目录绝对路径（rooms.scratch_dir；NULL = 未就绪 → []）
* @param roomSessionId 房间 Lead 会话 id（相对前缀 `.teamagents/<id>/` 的判别依据）
* @returns 绝对形态、去重保序的产物路径（绝对写法保持原文 token，相对写法归一成绝对路径）；无命中 []
*/
function extractArtifacts(text, scratchDir, roomSessionId) {
	if (typeof scratchDir !== "string" || scratchDir === "") return [];
	const stripped = stripCodeSpans(text);
	if (stripped === "") return [];
	const base = scratchDir.replace(/[\\/]+$/, "");
	if (base === "") return [];
	/** 命中项：按正文出现位置排序后去重，保证「顺序 = 正文出现顺序」 */
	const hits = [];
	scanAbsolutePrefix(stripped, base, (at) => {
		const token = readToken(stripped, at);
		if (token.length > base.length && SEPARATOR.test(token[base.length])) hits.push({
			at,
			value: token
		});
	});
	const relativePrefixes = [`.teamagents/${roomSessionId}`, `.teamagents\\${roomSessionId}`];
	for (const prefix of relativePrefixes) scanPrefix(stripped, prefix, (at, token) => {
		if (!SEPARATOR.test(token[prefix.length] ?? "")) return;
		const segments = token.slice(prefix.length).replace(/^[\\/]+/, "").split(/[\\/]+/).filter((segment) => segment !== "");
		if (segments.length === 0) return;
		const value = path.join(base, ...segments);
		if (!isWithinBase(base, value)) return;
		hits.push({
			at,
			value
		});
	});
	hits.sort((left, right) => left.at - right.at);
	const seen = /* @__PURE__ */ new Set();
	const out = [];
	for (const hit of hits) {
		const key = dedupeKey(hit.value);
		if (seen.has(key) || key === dedupeKey(base)) continue;
		seen.add(key);
		out.push(hit.value);
	}
	return out;
}
//#endregion
//#region
var DispatchError = class extends Error {
	code;
	sessionId;
	summary;
	hint;
	state;
	constructor(code, sessionId, summary, hint, state) {
		super(summary);
		this.code = code;
		this.sessionId = sessionId;
		this.summary = summary;
		this.hint = hint;
		this.state = state;
	}
};
/** DispatchError → 完整三段式（工具层拒绝共用；REST 不暴露 dispatch 路径） */
function describeDispatchError(error) {
	return {
		summary: error.summary,
		hint: error.hint,
		state: error.state
	};
}
/**
* 派发矩阵入口（§5.3）：房间 Lead 把任务派给名册成员。房间未开启抛 RoomError
* （room-not-enabled，路由/工具层已有映射）；成员名不区分大小写解析名册快照名。
*/
async function dispatchToMember(db, input, deps) {
	const room = loadDispatchRoom(db, input.sessionId);
	if (room === void 0) throw new RoomError("room-not-enabled", input.sessionId, `会话 ${input.sessionId} 未开启 TeamAgents 群聊`, "只有房间的 Lead 能派发任务；先在该会话上开启群聊。");
	if (typeof input.task !== "string" || input.task.trim() === "") throw new DispatchError("task-invalid", input.sessionId, "task 必须是非空字符串", "把要派发的任务正文放进 task；补充材料放可选的 context。", "请求未被处理，数据未改动。");
	if (input.context !== void 0 && typeof input.context !== "string") throw new DispatchError("task-invalid", input.sessionId, "context 必须是字符串（可选字段）", "context 传补充上下文文本，或直接省略。", "请求未被处理，数据未改动。");
	const member = room.members.find((entry) => entry.name.toLowerCase() === input.role.toLowerCase());
	if (member === void 0) throw new DispatchError("member-not-found", input.sessionId, `名册里没有角色「${input.role}」`, "role 传名册里的角色名（不区分大小写）；先用 teamagents_roster 查看当前名册。", rosterState(room));
	if (member.memberStatus === "running") {
		const oneShot = member.lifecycle === "task";
		throw new DispatchError("member-running", input.sessionId, oneShot ? `成员 ${member.name} 正在执行上一个一次性任务` : `成员 ${member.name} 当前正在执行任务`, oneShot ? "等它退场（完成通知会发到群里）后再派，或先派发其他成员；一次性成员每次派发都是新的子会话，不要重复派同一个任务。" : "等待它的完成通知（任务结束后状态回空闲并在群里提示）或稍后重试；期间可先派发其他成员或自己推进。", rosterState(room));
	}
	const signal = input.signal ?? new AbortController().signal;
	const context = input.context !== void 0 && input.context !== "" ? input.context : void 0;
	const bubbleArtifacts = extractArtifacts(`${input.task}\n${context ?? ""}`, room.scratchDir, room.sessionId);
	const receipt = await deliverToMember(db, {
		room,
		member,
		spawnTask: input.task,
		...context === void 0 ? {} : { spawnContext: context },
		promptText: renderChatHead(room, "Lead", input.task) + (context === void 0 ? "" : `\n\n[补充上下文]\n${context}`),
		parent: input.parent,
		signal,
		appendBubble: (writer) => postLeadMessage(writer, room.sessionId, `@${member.name} ${input.task}`, deps.gen, JSON.stringify({
			to_role: member.name,
			...bubbleArtifacts.length > 0 ? { artifacts: bubbleArtifacts } : {}
		}))
	}, deliveryDepsOf(deps));
	return {
		ok: true,
		member: {
			name: member.name,
			status: "running",
			childSessionId: receipt.childSessionId
		},
		seq: receipt.seq ?? 0
	};
}
/** DispatchDeps → 投递能力（去 undefined 字段，便于 spread 语义清晰） */
function deliveryDepsOf(deps) {
	return {
		subagents: deps.subagents,
		gen: deps.gen,
		requestId: deps.requestId,
		...deps.llm === void 0 ? {} : { llm: deps.llm },
		...deps.parentRoute === void 0 ? {} : { parentRoute: deps.parentRoute }
	};
}
/**
* 成员投递矩阵（M4 三处共用；§9.4 统一视图 + M8/D30 生命周期分支）：
* - resident（缺省）：子会话在群且状态可续投（idle / running / error）→ 复用 `subagents.prompt`
*   （delivery:'queue'；running 成员本轮忙，queue 天然排到它下一回合；error 可重试→running）；
*   not_started / ended（及 child 缺失的自愈兜底）→ `startActivation` 拉起（ended 重拉 =
*   新 childId 覆盖），首 prompt = 成员章程 + 任务；拉起成功落「已入群」system 消息。
* - task（一次性任务成员）：**只有 running 复用** prompt（同一 run 内追加）；其余任何状态
*   （not_started / ended / error / 残留 idle）都 `startActivation` 新开子会话——上下文不跨
*   任务，`ended` 是对外可见的「已退场」终态，再投递即下一轮任务。
* dispatch 工具在调用本函数前先拦 running（三段式：等完成通知或稍后重试）——那是「派任务」
* 的编排语义；用户 @ 与成员 @ 走同一矩阵的 queue 语义（设计 §9.2「忙碌排队下一回合」）。
* 成员行落库与 caller 追加的房内消息（appendBubble）在同一事务里提交；失败映射三段式
* DispatchError（调用方按场景转 system 消息或直接抛给模型）。
*/
async function deliverToMember(db, delivery, deps) {
	const { room, member, signal } = delivery;
	if (member.lifecycle === "task" ? member.memberStatus === "running" && member.childSessionId !== null : member.childSessionId !== null && member.memberStatus !== "not_started" && member.memberStatus !== "ended") {
		const childSessionId = member.childSessionId;
		try {
			await deps.subagents.prompt({
				requestId: deps.requestId(),
				childSessionId,
				delivery: "queue",
				content: [{
					type: "text",
					text: delivery.promptText
				}]
			}, signal);
		} catch (error) {
			throw dispatchFailure(error, room.sessionId, member);
		}
		return {
			mode: "prompt",
			childSessionId,
			seq: db.transaction(() => {
				recordDispatchReuse(db, {
					roomId: room.sessionId,
					roleId: member.roleId
				});
				return delivery.appendBubble?.(db) ?? null;
			})()
		};
	}
	const agentOptions = assembleAgentOptions(room.sessionId, member);
	await preflightRoute(deps, room.sessionId, member, agentOptions, delivery.parent, signal);
	const prompt = [{
		type: "text",
		text: renderMemberCharter(room, member, delivery.spawnTask, delivery.spawnContext, delivery.spawnTaskLabel)
	}];
	const label = member.description === "" ? member.name : member.description;
	const taken = room.members.map((entry) => entry.childName).filter((name) => name !== null);
	let slug = childSlug(member.name, taken);
	for (let attempt = 0;; attempt += 1) {
		let activation;
		try {
			activation = await deps.subagents.startActivation({
				provider: "spawn",
				label,
				name: slug,
				prompt,
				parent: delivery.parent,
				signal,
				delivery: "parent",
				...agentOptions === void 0 ? {} : { agentOptions },
				...member.agentPreset === "" ? {} : { agentPreset: member.agentPreset }
			});
		} catch (error) {
			if (errorCodeOf(error) === "DUPLICATE_AGENT_NAME" && attempt < 4) {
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
				ts
			});
			insertRoomMessage(db, {
				roomId: room.sessionId,
				kind: "system",
				authorRoleId: null,
				authorName: "TeamAgents",
				content: `${member.name} 已入群`,
				ts,
				sourceSession: null,
				sourceSeq: null,
				meta: null
			});
			return delivery.appendBubble?.(db) ?? null;
		})();
		return {
			mode: "spawn",
			childSessionId: activation.childId,
			seq
		};
	}
}
/**
* 子代理名 slug（§7.1）：宿主规则 `^[a-z][a-z0-9-]{0,31}$` 且 ≠ lead
* （names.ts:16-24）；角色名小写化、非法字符转 `-`；归一后非法（空/首字符非字母/
* =lead）→ `member-<n>`；撞名 → `<slug>-2`、`<slug>-3`…（截断保 32 上限）。
* 群内显示名永远用角色快照 name，slug 只做子代理 catalog 名。
*/
function childSlug(roleName, taken) {
	const normalized = roleName.toLowerCase().replace(/[^a-z0-9]/g, "-").slice(0, 32);
	if (!(/^[a-z][a-z0-9-]{0,31}$/.test(normalized) && normalized !== "lead")) return ordinalName("member", taken);
	if (!taken.includes(normalized)) return normalized;
	for (let n = 2;; n += 1) {
		const suffix = `-${n}`;
		const candidate = `${normalized.slice(0, 32 - suffix.length)}${suffix}`;
		if (!taken.includes(candidate)) return candidate;
	}
}
/** `<prefix>-<n>` 序号名：从 1 起找第一个未占用 */
function ordinalName(prefix, taken) {
	for (let n = 1;; n += 1) {
		const candidate = `${prefix}-${n}`;
		if (!taken.includes(candidate)) return candidate;
	}
}
/** 角色快照模型字段 → agentOptions（空=继承 Lead 当前路由；provider/model 需成对） */
function assembleAgentOptions(sessionId, member) {
	const hasRoute = member.provider !== "" || member.model !== "";
	if (!hasRoute && member.reasoningEffort === "") return void 0;
	if (hasRoute) {
		if (member.provider === "" || member.model === "") throw new DispatchError("model-config", sessionId, `角色「${member.name}」的快照模型配置不完整（provider 与 model 需成对非空）`, "编辑角色配置：PUT /teamagents/roles/<id> 同时给出 provider 与 model，或都留空跟随 Lead（GET /teamagents/models 查可用模型）。", "请求未被处理，成员未拉起。");
		return {
			provider: member.provider,
			model: member.model,
			...member.reasoningEffort === "" ? {} : { reasoningEffort: member.reasoningEffort }
		};
	}
	return { reasoningEffort: member.reasoningEffort };
}
/** 模型路由预检（llm 可用时；agentOptions 为空=全继承则无需预检，Lead 正跑在该路由上） */
async function preflightRoute(deps, sessionId, member, agentOptions, parent, signal) {
	const llm = deps.llm;
	if (llm === void 0 || agentOptions === void 0) return;
	let route;
	if (agentOptions.provider !== void 0 && agentOptions.model !== void 0) route = {
		provider: agentOptions.provider,
		model: agentOptions.model
	};
	else {
		const parentRoute = deps.parentRoute?.(parent);
		if (parentRoute?.provider === void 0 || parentRoute?.model === void 0) return;
		route = {
			provider: parentRoute.provider,
			model: parentRoute.model
		};
	}
	const config = {
		provider: route.provider,
		model: route.model,
		...agentOptions.reasoningEffort === void 0 ? {} : { reasoningEffort: agentOptions.reasoningEffort }
	};
	try {
		await llm.resolveCallConfig(config, signal);
	} catch (error) {
		throw new DispatchError("model-preflight", sessionId, `角色「${member.name}」的模型路由预检失败：${errorText$2(error)}`, "修正角色配置（PUT /teamagents/roles/<id> 的 provider/model/reasoningEffort）或清空留为跟随 Lead；GET /teamagents/models 查看可用模型。", "请求未被处理，成员未拉起。");
	}
}
/** 拉起失败 → 三段式映射（preset 先判：其自愈路径与容量/撞名全然不同；限值含 §7.3 指引） */
function dispatchSpawnFailure(error, room, member) {
	const code = errorCodeOf(error);
	if (code === "agent-preset/not-found") return new DispatchError("agent-preset", room.sessionId, `角色「${member.name}」绑定的 Agent preset「${member.agentPreset}」不存在`, "在 TeamAgents 配置页重新选择该角色的 Agent 组合，或清空为「继承 Lead」（GET /teamagents/presets 查可用列表）；preset 在 DSH 启动时装载，新建/修好该 preset 后需重启 DSH 再重派——房间名册是开启时的快照，改角色库只影响之后开启的房间，未锁定的房间也可 disable 后再 enable 重建名册。", presetState(room, member));
	if (code === "PRESET_UNAVAILABLE") return new DispatchError("agent-preset", room.sessionId, `角色「${member.name}」的 Agent preset 不可用`, "当前 DSH 组合没有提供 agentPresets 服务，无法按 preset 拉起子代理：在配置页把该角色改回「继承 Lead」，或确认宿主的 agent-preset 插件已装载后重启 DSH（GET /teamagents/presets 查看服务是否可用）。", presetState(room, member));
	if (code === "agent-preset/invalid") return new DispatchError("agent-preset", room.sessionId, `角色「${member.name}」的 Agent preset 不可用`, "该 preset 的声明不可部署（例如缺服务或技能目录，激活失败）：修好 preset 后重启 DSH 再重派，或在配置页把该角色改回「继承 Lead」（GET /teamagents/presets 的 broken 字段可查原因）。", presetState(room, member));
	if (code === "ACTIVATION_LIMIT_REACHED") return new DispatchError("subagent-limit", room.sessionId, `并发子代理容量已满，无法拉起成员 ${member.name}`, "等待在跑成员结束（空闲成员不占槽，先跑完的会自动释放容量）后重试；或在 DSH 设置调高 maxActiveSubagents（默认 8）；或分批派发 / 改 @单人。", "请求未被处理，成员未拉起。");
	if (isDepthError(error)) return new DispatchError("subagent-limit", room.sessionId, `派发深度超限，无法拉起成员 ${member.name}（${errorText$2(error)}）`, "在 DSH 设置调高 maxDepth（默认 1），或换用顶层的普通会话做 Lead 房间。", "请求未被处理，成员未拉起。");
	if (code === "DUPLICATE_AGENT_NAME") return new DispatchError("name-conflict", room.sessionId, `成员 ${member.name} 的子代理名反复撞名（Lead 会话已有多名同名子代理）`, "用 teamagents_roster 查看已拉起的成员；或重命名角色（PUT /teamagents/roles/<id> 的 name）后重新派发。", "请求未被处理，成员未拉起。");
	return new DispatchError("subagent-failed", room.sessionId, `拉起成员 ${member.name} 失败：${errorText$2(error)}`, "稍后重试；若持续失败，检查角色配置与宿主 subagents 服务状态后重试。", "请求未被处理，成员未拉起。");
}
/** 投递失败 → 三段式映射（prompt 通道：冷恢复不可达/权限/容量等 RemoteError 家族） */
function dispatchFailure(error, sessionId, member) {
	const oneShot = member.lifecycle === "task";
	return new DispatchError("subagent-failed", sessionId, `向成员 ${member.name} 投递任务失败：${errorText$2(error)}`, oneShot ? "稍后重试；若持续失败，等它退场（完成通知）后用 teamagents_dispatch 重新派发（一次性成员会新开子会话），或用 teamagents_roster 查看成员状态；房间尚未锁定时也可 disable 后重新 enable 重建名册。" : "稍后重试；若持续失败，用 teamagents_roster 查看成员状态。子会话可能已失效：在群里 @ 该成员触发重新拉起，或等其置「已结束」后重新派发（ended 会重拉新子会话）；房间尚未锁定时也可 disable 后重新 enable 重建名册。", "请求未被处理，成员状态未改动。");
}
/** 宿主 SubagentError 的 code 读取（typed 错误判定；非 typed 返回 undefined） */
function errorCodeOf(error) {
	const code = error?.code;
	return typeof code === "string" && code !== "" ? code : void 0;
}
/** SubagentDepthError 判定（name 标识 + 消息文本兜底，child-agent.ts:32-37） */
function isDepthError(error) {
	if (error instanceof Error && error.name === "SubagentDepthError") return true;
	return error instanceof Error && error.message.includes("exceeds maxDepth");
}
/** 三段式的 state 段：名册 + 各成员状态（照着改就能过） */
function rosterState(room) {
	if (room.members.length === 0) return "当前名册为空。";
	const entries = room.members.map((member) => `${member.name}（${memberStatusText$1(member.memberStatus, member.lifecycle)}）`).join("、");
	return `当前名册共 ${room.members.length} 名成员：${entries}。`;
}
/**
* preset 失败的三段式 state：名册 + 该成员当前绑定（M9 / D36）。房间名册是 enable 快照，
* 所以这里展示的是房间内**生效中**的绑定而不是角色库当前值。绑定为空串时是「继承 Lead」
* （正常不会走到 preset 错误，防御性展示）。
*/
function presetState(room, member) {
	const binding = member.agentPreset === "" ? `角色「${member.name}」未绑定 Agent preset（继承 Lead 组合）。` : `角色「${member.name}」当前绑定的 agentPreset=${member.agentPreset}。`;
	return rosterState(room) + binding;
}
/**
* member_status 的中文标签（state 段可读性）。M8/D30：一次性成员的 `ended` 是「退场」
* 而不是「已结束」——它还能再投递（下一轮新子会话），与常驻成员的停止语义不同。
*/
function memberStatusText$1(status, lifecycle) {
	switch (status) {
		case "not_started": return "未入群";
		case "running": return "执行任务中";
		case "idle": return "空闲";
		case "ended": return lifecycle === "task" ? "已退场" : "已结束";
		case "error": return "出错";
		default: return status;
	}
}
/** 错误摘要：宿主 typed 错误（SubagentError/RemoteError）附带 code 便于定位 */
function errorText$2(error) {
	if (error instanceof Error) {
		const code = error.code;
		return typeof code === "string" && code !== "" ? `${error.message}（${code}）` : error.message;
	}
	return String(error);
}
//#endregion
//#region
/**
* 解析一段消息文本里的 @ 提及。
* @param text 消息正文（空白切段：空格/Tab/换行/全角空格等 `\s` 全算分隔）
* @param rosterNames 名册成员名（房间成员快照名或 M4 路由传的当前名册；大小写不敏感匹配）
* @returns 去重保序的提及列表（名册规范名 + 归一后的 `all`/`lead`）；无提及时为 []
*/
function parseMentions(text, rosterNames) {
	if (typeof text !== "string" || text === "") return [];
	const roster = /* @__PURE__ */ new Map();
	for (const name of rosterNames) {
		if (typeof name !== "string" || name === "") continue;
		const key = name.toLowerCase();
		if (!roster.has(key)) roster.set(key, name);
	}
	const seen = /* @__PURE__ */ new Set();
	const mentions = [];
	for (const token of text.split(/\s+/)) {
		if (!token.startsWith("@")) continue;
		const candidate = token.slice(1);
		if (candidate === "") continue;
		const key = candidate.toLowerCase();
		let resolved;
		const rosterName = roster.get(key);
		if (rosterName !== void 0) resolved = rosterName;
		else if (key === "all" || candidate === "所有人") resolved = "all";
		else if (key === "lead") resolved = "lead";
		if (resolved === void 0) continue;
		if (!seen.has(resolved)) {
			seen.add(resolved);
			mentions.push(resolved);
		}
	}
	return mentions;
}
//#endregion
//#region
/** messageId 幂等记忆上限（正常路径由宿主 claim 保证只进一次；这里只做防御性去重，防无限增长） */
var ROUTED_MEMORY_LIMIT = 512;
/** 宿主运行时上下文消息的 source.kind（terminal fallback 追加的 user 消息；dsh-agent-loop/src/runtime-context.ts:14-20/176-179） */
var RUNTIME_CONTEXT_SOURCE_KIND = "runtime-context";
/** 安全取消息 id（宿主 MessageId 是 branded string；形态异常当无 id 处理） */
function messageIdOf(message) {
	const id = message?.id;
	return typeof id === "string" && id !== "" ? id : void 0;
}
/** 消息 source.kind（形态异常按空串） */
function sourceKindOf(message) {
	const kind = message?.source?.kind;
	return typeof kind === "string" ? kind : "";
}
/** 是否真实用户发言（settlement/agent-message/注入/工具结果一律不解析——关键） */
function isUserSourceMessage(message) {
	return USER_MESSAGE_SOURCE_KINDS.includes(sourceKindOf(message));
}
/**
* 有界幂等记忆（插入序淘汰最旧；messageId 只在同一 Lead attach 生命周期内有效——报告口径）。
* **超过 {@link ROUTED_MEMORY_LIMIT} 后最早记录被淘汰，不保证跨上限的幂等**（正常路径由宿主
* claim 保证同一消息只进一次 pre-step，本记忆只做防御；淘汰窗口外重入最多导致一次重复投递）。
*/
var RoutedMessages = class {
	seen = /* @__PURE__ */ new Set();
	has(id) {
		return this.seen.has(id);
	}
	add(id) {
		if (this.seen.has(id)) return;
		this.seen.add(id);
		if (this.seen.size > ROUTED_MEMORY_LIMIT) {
			const oldest = this.seen.values().next();
			if (oldest.done !== true) this.seen.delete(oldest.value);
		}
	}
};
/**
* 建一个 pre-step 路由器（每次 attachLeadScope 一个实例：幂等记忆按 Lead agent 生命周期，
* agent 重建/compact 重挂后从空集合开始——宿主 claim 语义已保证旧消息不会重进 pre-step）。
* @returns 宿主 `agent/pre-step` waterfall 监听器；自身绝不抛错（所有失败降级放行）
*/
function createPreStepRouter(deps) {
	const routed = new RoutedMessages();
	return async (payload, next) => {
		const decision = await next();
		try {
			return await routeDecision(deps, routed, payload, decision);
		} catch (error) {
			warn(deps, "pre-step @ 路由失败，降级放行", error);
			return decision;
		}
	};
}
/**
* 路由 + 过滤 + reject 决策（设计 §5.2 第 1–4 步）。
* @returns 改写后的决策（无改动时原引用返回）
*/
async function routeDecision(deps, routed, payload, decision) {
	if (decision.kind === "reject") return decision;
	if (payload.signal?.aborted === true) return decision;
	const sessionId = typeof payload.agent?.id === "string" && payload.agent.id !== "" ? payload.agent.id : void 0;
	if (sessionId === void 0) return decision;
	const offered = Array.isArray(payload.messages) ? payload.messages : [];
	if (offered.length === 0) return decision;
	const userMessages = offered.filter((message) => isUserSourceMessage(message));
	if (userMessages.length === 0) return decision;
	const db = deps.openDb();
	const room = loadDispatchRoom(db, sessionId);
	if (room === void 0) return decision;
	const rosterNames = room.members.map((member) => member.name);
	const dropIds = /* @__PURE__ */ new Set();
	for (const message of userMessages) {
		const messageId = messageIdOf(message);
		if (messageId === void 0) continue;
		const text = textOfMessageContent(message.content);
		if (text === "") continue;
		const mentions = parseMentions(stripCodeSpans(text), rosterNames);
		if (mentions.length === 0) continue;
		const keepForLead = mentions.includes("lead");
		const deliverAll = mentions.includes("all");
		const targets = [];
		for (const mention of mentions) {
			if (mention === "lead" || mention === "all") continue;
			const member = room.members.find((entry) => entry.name === mention);
			if (member !== void 0 && !targets.includes(member)) targets.push(member);
		}
		if (deliverAll) {
			for (const member of room.members) if (!targets.includes(member)) targets.push(member);
		}
		if (targets.length === 0) continue;
		if (!routed.has(messageId)) {
			if (!keepForLead) insertDroppedUserProjection(db, room, text, mentions, deps.delivery.gen);
			for (const target of targets) await deliverToTarget(deps, db, room, target, text, payload.agent, payload.signal);
			routed.add(messageId);
		}
		if (!keepForLead) dropIds.add(messageId);
	}
	if (dropIds.size === 0) return decision;
	const kept = decision.messages.filter((message) => {
		const id = messageIdOf(message);
		return id === void 0 || !dropIds.has(id);
	});
	if (kept.filter((message) => sourceKindOf(message) !== RUNTIME_CONTEXT_SOURCE_KIND).length === 0) return { kind: "reject" };
	if (kept.length === decision.messages.length) return decision;
	return {
		...decision,
		messages: kept
	};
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
function insertDroppedUserProjection(db, room, text, mentions, gen) {
	const artifacts = extractArtifacts(text, room.scratchDir, room.sessionId);
	db.transaction(() => insertRoomMessage(db, {
		roomId: room.sessionId,
		kind: "user",
		authorRoleId: null,
		authorName: "用户",
		content: text,
		ts: gen.now(),
		sourceSession: null,
		sourceSeq: null,
		meta: JSON.stringify({
			mentions,
			...artifacts.length > 0 ? { artifacts } : {}
		})
	}))();
}
/** 投递一条用户 @ 消息给一个成员（失败落 system 错误消息自愈，消息仍不回退 Lead——§5.2）。 */
async function deliverToTarget(deps, db, room, target, text, parent, signal) {
	const head = renderChatHead(room, "用户", text);
	try {
		await deliverToMember(db, {
			room,
			member: target,
			spawnTask: head,
			spawnTaskLabel: "群聊消息",
			promptText: head,
			parent,
			signal: signal ?? new AbortController().signal
		}, deps.delivery);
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
function warn(deps, summary, error) {
	try {
		const detail = error instanceof Error ? `（${error.message}）` : "";
		deps.logger?.warn?.(`[teamagents] ${summary}${detail}`);
	} catch {}
}
//#endregion
//#region
/** 章程段名（agent scope 内注册；与其它段以 name 区分，同名重复注册会抛错——幂等由 registry 保证） */
var CHARTER_SECTION_NAME = "teamagents:lead-charter";
/**
* 把章程段与 pre-step @ 路由挂到 live Agent（设计 §6.1：同 disposer 生命周期）。
* @returns disposer（dispose 章程段 + 摘 pre-step 监听器）
*/
function attachLeadScope(agent, room, deps) {
	const router = createPreStepRouter(deps.route);
	const disposeSection = agent.ctx.effect(() => agent.ctx.systemPrompt.section({
		name: CHARTER_SECTION_NAME,
		order: agent.ctx.systemPrompt.getSectionOrder("TEAM_POLICY"),
		text: renderLeadCharter(room, room.members)
	}));
	const disposePreStep = agent.ctx.on("agent/pre-step", router);
	return () => {
		disposeSection();
		disposePreStep();
	};
}
/** 按 roomId 持有 disposer 的双保险注册表（Host 装配用；幂等 attach） */
var LeadScopeRegistry = class {
	disposers = /* @__PURE__ */ new Map();
	/** 幂等挂载：同 sessionId 先 dispose 旧注册再挂新 */
	attach(agent, room, deps) {
		this.detach(room.sessionId);
		this.disposers.set(room.sessionId, attachLeadScope(agent, room, deps));
	}
	/** dispose 并移除该房间的挂载（未挂载时是 no-op） */
	detach(sessionId) {
		const dispose = this.disposers.get(sessionId);
		if (dispose === void 0) return;
		this.disposers.delete(sessionId);
		try {
			dispose();
		} catch {}
	}
	/** 全部卸载（插件停用） */
	detachAll() {
		for (const sessionId of [...this.disposers.keys()]) this.detach(sessionId);
	}
};
/**
* agent/created 的过滤逻辑：会话是房间才（幂等）重挂章程与 pre-step 路由，不是房间直接
* 放行不管。触发源覆盖 SessionStartSource 全集（'startup'|'resume'|'clear'|'compact'）。
*/
function attachAgentIfRoom(agent, deps) {
	const room = deps.loadRoom(agent.id);
	if (room === void 0) return;
	deps.registry.attach(agent, room, { route: deps.route });
}
//#endregion
//#region
/** stopReason → 人类可读的结束原因标签（error 态的 system 文案用） */
function stopReasonLabel(stopReason) {
	switch (stopReason) {
		case "error": return "模型或传输失败";
		case "max-tokens": return "达到输出上限";
		case "refusal": return "拒绝了任务";
		default: return `未知结束原因（${stopReason}）`;
	}
}
/** 按 child_session_id 定位成员行（状态机唯一入口；未命中 = 非本插件子代理） */
function findMemberByChild(db, childSessionId) {
	const row = db.prepare("SELECT room_id, role_id, member_status, snapshot FROM room_members WHERE child_session_id = ? LIMIT 1").get(childSessionId);
	if (row === void 0) return void 0;
	const snapshot = parseMemberSnapshot(row);
	return {
		roomId: row.room_id,
		roleId: row.role_id,
		name: snapshot.name,
		lifecycle: snapshot.lifecycle,
		memberStatus: row.member_status
	};
}
/**
* subagent/start → running。幂等：行已是 running（dispatch 拉起时已置）时不再写。
* @returns updated / ignored（反查未命中=非本插件子代理，或事件形态异常）
*/
function applySubagentStart(db, info) {
	const childSessionId = typeof info?.id === "string" && info.id !== "" ? info.id : void 0;
	if (childSessionId === void 0) return "ignored";
	const member = findMemberByChild(db, childSessionId);
	if (member === void 0) return "ignored";
	if (member.memberStatus === "running") return "ignored";
	db.prepare("UPDATE room_members SET member_status = 'running' WHERE room_id = ? AND role_id = ? AND child_session_id = ?").run(member.roomId, member.roleId, childSessionId);
	return "updated";
}
/**
* subagent/end → 状态机收口（§4.3）：completed→resident 回 idle + system / task 置 ended
* （退场）+ system；aborted→ended（M4 复用，无系统消息）；error/max-tokens/refusal/未知→error
* +system（含结束原因标签；详细错误摘要由 M2-2 的 turn/end(error) 投影消息承载）。幂等：
* 状态已是目标值时只认第一次（task completed 后同 child 再来 end → 已是 ended → ignored）。
* @returns updated / ignored（反查未命中=非本插件子代理、形态异常或状态未变）
*/
function applySubagentEnd(db, info, ts) {
	const childSessionId = typeof info?.id === "string" && info.id !== "" ? info.id : void 0;
	if (childSessionId === void 0) return "ignored";
	const stopReason = typeof info?.stopReason === "string" && info.stopReason !== "" ? info.stopReason : "unknown";
	const member = findMemberByChild(db, childSessionId);
	if (member === void 0) return "ignored";
	if (stopReason === "completed") {
		if (member.lifecycle === "task") {
			if (member.memberStatus === "ended") return "ignored";
			db.prepare("UPDATE room_members SET member_status = 'ended' WHERE room_id = ? AND role_id = ? AND child_session_id = ?").run(member.roomId, member.roleId, childSessionId);
			insertSystemMessage(db, member.roomId, `${member.name} 已完成任务并退场`, ts);
			return "updated";
		}
		if (member.memberStatus === "idle") return "ignored";
		db.prepare("UPDATE room_members SET member_status = 'idle' WHERE room_id = ? AND role_id = ? AND child_session_id = ?").run(member.roomId, member.roleId, childSessionId);
		insertSystemMessage(db, member.roomId, `${member.name} 已完成当前任务`, ts);
		return "updated";
	}
	if (stopReason === "aborted") {
		if (member.memberStatus === "ended") return "ignored";
		db.prepare("UPDATE room_members SET member_status = 'ended' WHERE room_id = ? AND role_id = ? AND child_session_id = ?").run(member.roomId, member.roleId, childSessionId);
		return "updated";
	}
	if (member.memberStatus === "error") return "ignored";
	db.prepare("UPDATE room_members SET member_status = 'error' WHERE room_id = ? AND role_id = ? AND child_session_id = ?").run(member.roomId, member.roleId, childSessionId);
	insertSystemMessage(db, member.roomId, `${member.name} 执行出错：${stopReasonLabel(stopReason)}`, ts);
	return "updated";
}
/** 状态机的 system 消息（插件自产：source 空、无去重键；ts 由调用方注入时钟） */
function insertSystemMessage(db, roomId, content, ts) {
	insertRoomMessage(db, {
		roomId,
		kind: "system",
		authorRoleId: null,
		authorName: "TeamAgents",
		content,
		ts,
		sourceSession: null,
		sourceSeq: null,
		meta: null
	});
}
//#endregion
//#region
/** 矩阵里会投影成 kind=user 的 user/message 来源（真实用户发言：composer/重试；常量与 M4 路由共用） */
var USER_SOURCE_KINDS = new Set(USER_MESSAGE_SOURCE_KINDS);
/** 压缩 system 消息文案（Lead 会话用规范原文；成员会话换成成员名，§5.5「成员子会话同理」）。
*  拼接处刻意留一个空格（M5-2 #15）：「Lead上下文已压缩」在中文里也读不通，成员名是英文
*  时更需要分隔；两种主体统一 `${subject} ${suffix}`。 */
var COMPACTION_NOTICE_SUFFIX = "上下文已压缩（群聊记录不受影响）";
/**
* 折叠一条会话事件（§8.3 矩阵全表）。不抛错：库约束冲突按 duplicate 归一，事件形态
* 异常按 skipped 归一——监听方（live/重放）只管喂事件。
*/
function foldEvent(db, input) {
	const { sessionId, room } = input;
	const event = input.event;
	if (typeof event !== "object" || event === null) return { action: "skipped" };
	if (typeof event.type !== "string" || event.type === "") return { action: "skipped" };
	if (typeof event.seq !== "number" || !Number.isSafeInteger(event.seq) || event.seq < 0) return { action: "skipped" };
	const isLead = sessionId === room.sessionId;
	const member = isLead ? void 0 : room.members.find((entry) => entry.childSessionId === sessionId);
	if (!isLead && member === void 0) return { action: "skipped" };
	const subject = isLead ? "Lead" : member.name;
	if (event.type.startsWith("compaction/")) {
		if (event.type === "compaction/end" && event.data?.error === void 0) return insertProjection(db, room, {
			roomId: room.sessionId,
			kind: "system",
			authorRoleId: null,
			authorName: "TeamAgents",
			content: `${subject} ${COMPACTION_NOTICE_SUFFIX}`,
			ts: eventTime(event),
			sourceSession: sessionId,
			sourceSeq: event.seq,
			meta: null
		});
		return { action: "skipped" };
	}
	if (isReplaceSurfaceOp(event.surfaceOp)) return { action: "skipped" };
	if (event.type === "turn/end") {
		const reason = event.data?.reason;
		if (reason?.kind === "error") {
			const message = typeof reason.error?.message === "string" && reason.error.message !== "" ? reason.error.message : "未知错误";
			const turn = event.data.turn;
			const turnLabel = typeof turn === "number" ? `回合 ${turn} ` : "";
			return insertProjection(db, room, {
				roomId: room.sessionId,
				kind: "system",
				authorRoleId: null,
				authorName: "TeamAgents",
				content: `${subject}${turnLabel}出错：${message}`,
				ts: eventTime(event),
				sourceSession: sessionId,
				sourceSeq: event.seq,
				meta: null
			});
		}
		return { action: "skipped" };
	}
	if (event.type === "user/message") {
		const data = event.data;
		const sourceKind = typeof data?.source?.kind === "string" ? data.source.kind : "";
		const senderSessionId = typeof data?.source?.senderSessionId === "string" ? data.source.senderSessionId : void 0;
		if (!Array.isArray(data?.content)) return { action: "skipped" };
		if (isLead) {
			if (USER_SOURCE_KINDS.has(sourceKind)) {
				const text = textOfMessageContent(data?.content);
				const artifacts = artifactsOf(room, text);
				return insertProjection(db, room, {
					roomId: room.sessionId,
					kind: "user",
					authorRoleId: null,
					authorName: "用户",
					content: text,
					ts: eventTime(event),
					sourceSession: sessionId,
					sourceSeq: event.seq,
					meta: JSON.stringify({
						mentions: parseMentions(stripCodeSpans(text), room.members.map((entry) => entry.name)),
						...artifacts.length > 0 ? { artifacts } : {}
					})
				});
			}
			if (sourceKind === "subagent-settled") return { action: "skipped" };
			if (sourceKind === "agent-message") {
				const sender = senderSessionId === void 0 ? void 0 : room.members.find((entry) => entry.childSessionId === senderSessionId);
				if (sender === void 0) return { action: "skipped" };
				const content = textOfMessageContent(data?.content, { stripRelayPrefix: true });
				const artifacts = artifactsOf(room, content);
				return insertProjection(db, room, {
					roomId: room.sessionId,
					kind: "member",
					authorRoleId: sender.roleId,
					authorName: sender.name,
					content,
					ts: eventTime(event),
					sourceSession: sessionId,
					sourceSeq: event.seq,
					meta: JSON.stringify({
						to_role: "Lead",
						...artifacts.length > 0 ? { artifacts } : {}
					})
				});
			}
			return { action: "skipped" };
		}
		if (sourceKind === "agent-message" && senderSessionId === room.sessionId) {
			const content = textOfMessageContent(data?.content, { stripRelayPrefix: true });
			const artifacts = artifactsOf(room, content);
			return insertProjection(db, room, {
				roomId: room.sessionId,
				kind: "lead",
				authorRoleId: null,
				authorName: "Lead",
				content,
				ts: eventTime(event),
				sourceSession: sessionId,
				sourceSeq: event.seq,
				meta: JSON.stringify({
					to_role: member.name,
					...artifacts.length > 0 ? { artifacts } : {}
				})
			});
		}
		return { action: "skipped" };
	}
	if (event.type === "assistant/message") {
		const rawContent = event.data?.message?.content;
		if (!Array.isArray(rawContent)) return { action: "skipped" };
		const content = textOfMessageContent(rawContent);
		const artifacts = artifactsOf(room, content);
		const meta = artifacts.length > 0 ? JSON.stringify({ artifacts }) : null;
		if (isLead) return insertProjection(db, room, {
			roomId: room.sessionId,
			kind: "lead",
			authorRoleId: null,
			authorName: "Lead",
			content,
			ts: eventTime(event),
			sourceSession: sessionId,
			sourceSeq: event.seq,
			meta
		});
		return insertProjection(db, room, {
			roomId: room.sessionId,
			kind: "member",
			authorRoleId: member.roleId,
			authorName: member.name,
			content,
			ts: eventTime(event),
			sourceSession: sessionId,
			sourceSeq: event.seq,
			meta
		});
	}
	return { action: "skipped" };
}
/** 这一条正文命中的产物路径（房间临时目录未就绪 → artifacts.ts 直接返回 []） */
function artifactsOf(room, text) {
	return extractArtifacts(text, room.scratchDir, room.sessionId);
}
/** 投影落库：先查去重键（单连接同步段，查后即插无窗口），冲突=已投影；约束错误兜底成 duplicate */
function insertProjection(db, room, message) {
	if (db.prepare("SELECT 1 AS one FROM room_messages WHERE source_session = ? AND source_seq = ?").get(message.sourceSession, message.sourceSeq) !== void 0) return { action: "duplicate" };
	try {
		const seq = db.transaction(() => roomExists(db, message.roomId) ? insertRoomMessage(db, message) : null)();
		if (seq === null) return { action: "skipped" };
		return {
			action: "projected",
			kind: message.kind,
			seq,
			sourceSession: message.sourceSession,
			sourceSeq: message.sourceSeq
		};
	} catch (error) {
		if (isUniqueViolation(error)) return { action: "duplicate" };
		throw error;
	}
}
/**
* node:sqlite 的 UNIQUE 约束冲突判定（去重键兜底路径，正常路径走先查后插）。
* M3-1 折入 M2 延后加固 ②：精确匹配 `SQLITE_CONSTRAINT_UNIQUE`（外加消息文本兜底，
* 两口径都只认 UNIQUE 冲突）——PK/NOT NULL/外键等其它约束错误不再被吞成 duplicate，
* 会如实向上抛给监听方兜底（重放对齐）而不是误报幂等命中。
*/
function isUniqueViolation(error) {
	if (error?.code === "SQLITE_CONSTRAINT_UNIQUE") return true;
	return error instanceof Error && error.message.includes("UNIQUE constraint failed");
}
/** 事件时间 → ISO 文本（room_messages.ts 口径）；拿不到安全整数时退回 epoch（重放/构造异常事件兜底） */
function eventTime(event) {
	if (typeof event.time === "number" && Number.isSafeInteger(event.time) && event.time >= 0) return new Date(event.time).toISOString();
	return (/* @__PURE__ */ new Date(0)).toISOString();
}
/** 是否带 replace surfaceOp（压缩摘要/剪枝替换的表面事件；SurfaceOp 的对象分支） */
function isReplaceSurfaceOp(surfaceOp) {
	return typeof surfaceOp === "object" && surfaceOp !== null && surfaceOp.op === "replace";
}
//#endregion
//#region
/**
* 会话临时目录的绝对路径：`<cwd>/.teamagents/<roomSessionId>`（设计 §19.2）。
* `roomSessionId` 必须是**单段** id（同时用作目录名与路径片段）：空串、`.`、`..`、含
* `/` 或 `\` 的形态会让目录逃出 `.teamagents/` 或指向父级，一律抛错——调用方
* （host.ts 的 `ensureRoomScratch`）捕获后按「临时目录不可用」降级。
*/
function scratchDirFor(cwd, roomSessionId) {
	if (roomSessionId === "" || roomSessionId === "." || roomSessionId === "..") throw new Error(`会话 id 不能用作临时目录名（收到 ${JSON.stringify(roomSessionId)}）`);
	if (roomSessionId.includes("/") || roomSessionId.includes("\\")) throw new Error(`会话 id 不能含路径分隔符（收到 ${JSON.stringify(roomSessionId)}）`);
	return join(cwd, ".teamagents", roomSessionId);
}
/**
* 确保临时目录与其 `.teamagents/.gitignore` 就位（幂等：已存在视为成功并补齐 .gitignore）。
* 失败只返回 `{ ok:false, reason }`——reason 含原始错误摘要，便于诊断日志与降级提示。
* @param dir - `scratchDirFor` 产出的绝对路径。
*/
function ensureScratchDir(dir) {
	try {
		mkdirSync(dir, { recursive: true });
	} catch (error) {
		return {
			ok: false,
			reason: `会话临时目录创建失败（${dir}）：${describeError(error)}`
		};
	}
	const ignoreDir = dirname(dir);
	try {
		writeFileSync(join(ignoreDir, ".gitignore"), "*\n");
	} catch (error) {
		return {
			ok: false,
			reason: `会话临时目录的 .gitignore 写入失败（${ignoreDir}）：${describeError(error)}`
		};
	}
	return { ok: true };
}
/** 错误文本摘要（非 Error 也给出可读形态） */
function describeError(error) {
	if (error instanceof Error) return error.message;
	return String(error);
}
//#endregion
//#region
/** 环境变量路径：未定义或去空白后为空都算没设（与 dsh-home-paths 的 $DSH_HOME 口径一致） */
function envPath(name) {
	const raw = process.env[name];
	if (raw === void 0) return null;
	const trimmed = raw.trim();
	return trimmed === "" ? null : trimmed;
}
/** DSH 数据根：$DSH_HOME（去空白非空）→ ~/.dsh（与 dsh-home-paths 的默认规则一致） */
function dshHome() {
	return envPath("DSH_HOME") ?? join(homedir(), ".dsh");
}
/** 本插件数据目录：$TEAMAGENTS_HOME（最优先，测试/开发重定向）→ <dshHome>/teamagents */
function teamagentsHome() {
	return envPath("TEAMAGENTS_HOME") ?? join(dshHome(), "teamagents");
}
/**
* 旧位置（M10 之前）的数据库文件路径：$TEAMAGENTS_LEGACY_HOME（仅测试用来重定向旧目录）
* → ~/.teamagents/teamagents.db。生产环境不设这个变量。
*/
function legacyDatabasePath() {
	const legacyHome = envPath("TEAMAGENTS_LEGACY_HOME") ?? join(homedir(), ".teamagents");
	return join(legacyHome, "teamagents.db");
}
/** 按当前配置计算出的正式目标库文件路径（不含迁移解析：回退态的实际路径见 databasePath） */
function plannedDatabasePath() {
	return join(teamagentsHome(), "teamagents.db");
}
/**
* 展示路径：家目录下缩写为 `~/<相对路径>`（分隔符统一成 `/`，即 §12 的 `~/.dsh/teamagents`），
* 其余返回绝对路径。只做展示，不参与读写路径解析。
*/
function displayPath(file) {
	const home = resolve(homedir());
	const target = resolve(file);
	const windows = process.platform === "win32";
	if (windows ? target.toLowerCase() === home.toLowerCase() : target === home) return "~";
	const prefix = home.endsWith(sep) ? home : `${home}${sep}`;
	if (!(windows ? target.toLowerCase().startsWith(prefix.toLowerCase()) : target.startsWith(prefix))) return target;
	return `~/${target.slice(prefix.length).split(sep).join("/")}`;
}
/** 当前连接解析出的路径（closeDatabase 清空 → 下次打开按当时的 home 重新解析） */
var resolved = null;
/** 迁移诊断：挂在它所属的目标路径上，环境变量（数据根）变了即失效 */
var migration = null;
/**
* 当前实际使用的数据库文件路径：正常 = <当前数据目录>/teamagents.db；迁移失败回退时
* 指向旧库。还没打开过（或刚关闭）时返回目标路径，不触发迁移。
*/
function databasePath() {
	const planned = plannedDatabasePath();
	if (resolved !== null && resolved.planned === planned) return resolved.actual;
	return planned;
}
/**
* 启动时旧库迁移的诊断：没发生迁移 / 数据根（环境变量）已变化 → null。
* 连接关闭不清诊断：它描述的是本进程这一次启动的迁移结果，直到数据根换了才失效。
*/
function lastMigration() {
	const planned = plannedDatabasePath();
	if (migration === null || migration.planned !== planned) return null;
	return migration.info;
}
var NodeSqliteDb = class {
	raw;
	depth = 0;
	constructor(file) {
		this.raw = new DatabaseSync(file);
	}
	prepare(sql) {
		return this.raw.prepare(sql);
	}
	exec(sql) {
		this.raw.exec(sql);
	}
	userVersion() {
		const row = this.raw.prepare("PRAGMA user_version").get();
		return Number(row?.user_version ?? 0);
	}
	setUserVersion(version) {
		this.raw.exec(`PRAGMA user_version = ${version}`);
	}
	/** transaction 语义：返回可调用函数，嵌套时退化为 SAVEPOINT（ta_sp_ 前缀） */
	transaction(fn) {
		return () => {
			const depth = this.depth + 1;
			const savepoint = `ta_sp_${depth}`;
			this.raw.exec(depth === 1 ? "BEGIN" : `SAVEPOINT ${savepoint}`);
			this.depth = depth;
			try {
				const value = fn();
				this.raw.exec(depth === 1 ? "COMMIT" : `RELEASE ${savepoint}`);
				return value;
			} catch (error) {
				try {
					if (depth === 1) this.raw.exec("ROLLBACK");
					else {
						this.raw.exec(`ROLLBACK TO ${savepoint}`);
						this.raw.exec(`RELEASE ${savepoint}`);
					}
				} catch {}
				throw error;
			} finally {
				this.depth = depth - 1;
			}
		};
	}
	close() {
		this.raw.close();
	}
};
var opened = null;
/**
* 只有默认数据目录才做旧库迁移：TEAMAGENTS_HOME 是测试/开发重定向，设置时绝不碰
* 真实 ~/.teamagents（否则单测会把开发者自己的旧库复制进临时目录）。
*/
function legacyMigrationAllowed() {
	return envPath("TEAMAGENTS_HOME") === null;
}
/** SQL 字符串字面量：单引号按 SQLite 规则双写转义 */
function sqlStringLiteral(value) {
	return `'${value.replace(/'/g, "''")}'`;
}
/** 删除文件（best-effort：不存在/占用都不影响主流程） */
function removeQuietly(file) {
	try {
		rmSync(file, {
			recursive: true,
			force: true
		});
	} catch {}
}
/** 迁移临时文件后缀：先写它、校验后再原子改名到正式目标，中断也不会污染正式路径 */
var MIGRATING_SUFFIX = ".migrating";
/**
* 用 VACUUM INTO 把旧库复制到新路径：源库先 checkpoint（WAL 里的数据也落进去），
* 复制不删源文件（旧文件保留作备份）。先写 `<target>.migrating` 并校验（能打开、能读
* sqlite_master）后才 renameSync 发布——中断/失败绝不会在正式路径留下半成品。
*/
function migrateLegacyDb(from, to) {
	const staging = `${to}${MIGRATING_SUFFIX}`;
	let source = null;
	let staged = null;
	try {
		mkdirSync(dirname(to), { recursive: true });
		removeQuietly(staging);
		source = new DatabaseSync(from);
		source.exec("PRAGMA wal_checkpoint(TRUNCATE)");
		source.exec(`VACUUM INTO ${sqlStringLiteral(staging)}`);
		source.close();
		source = null;
		staged = new DatabaseSync(staging);
		staged.prepare("PRAGMA user_version").get();
		staged.prepare("SELECT count(*) AS tables FROM sqlite_master").get();
		staged.close();
		staged = null;
		renameSync(staging, to);
		return {
			from,
			to,
			ok: true
		};
	} catch (error) {
		try {
			source?.close();
		} catch {}
		try {
			staged?.close();
		} catch {}
		removeQuietly(staging);
		return {
			from,
			to: null,
			ok: false,
			reason: errorText$1(error)
		};
	}
}
/** 是否为「文件不是数据库 / 库损坏」类错误（SQLITE_NOTADB=26、SQLITE_CORRUPT=11） */
function isCorruptDatabaseError(error) {
	const candidate = error;
	if (candidate?.errcode === 26 || candidate?.errcode === 11) return true;
	const message = candidate?.message;
	return typeof message === "string" && /not a database|database disk image is malformed/i.test(message);
}
/**
* 正式目标里是打不开的损坏文件时：有旧库可回退就把坏文件改名留存（`*.corrupt-<ts>`），
* 让后续重试迁移；TEAMAGENTS_HOME 重定向 / 没有旧库时不擅自处理，按打开失败上报。
*/
function quarantineCorruptTarget(file) {
	if (file !== plannedDatabasePath()) return false;
	if (!legacyMigrationAllowed()) return false;
	if (!existsSync(legacyDatabasePath())) return false;
	try {
		renameSync(file, `${file}.corrupt-${Date.now()}`);
		return true;
	} catch {
		return false;
	}
}
/** 解析本次要打开的库路径（必要时先做旧库迁移；失败回退旧路径） */
function resolveDatabase() {
	const planned = plannedDatabasePath();
	if (resolved !== null && resolved.planned === planned) return resolved;
	if (migration !== null && migration.planned !== planned) migration = null;
	const legacy = legacyDatabasePath();
	let actual = planned;
	if (legacyMigrationAllowed() && !existsSync(planned) && existsSync(legacy)) {
		const info = migrateLegacyDb(legacy, planned);
		migration = {
			planned,
			info
		};
		if (!info.ok) actual = legacy;
	}
	resolved = {
		planned,
		actual
	};
	return resolved;
}
/**
* 懒打开数据库（唯一连接）：库不存在时自动建目录建表；新库缺失且旧库存在时先复制迁移。
* HTTP 路由与 Agent 工具共用这一条连接；路径变化（测试切 home 环境变量）时先关旧连接
* 再开新的。打开/迁移失败：关掉半开连接后抛出，诊断文案用 describeOpenError。
* 正式目标里若是损坏/半成品文件（NOTADB 类）且有旧库：改名留存后按迁移流程重试一次。
*/
function openDatabase() {
	const file = resolveDatabase().actual;
	if (opened !== null && opened.path === file) return opened.db;
	closeOpened();
	mkdirSync(dirname(file), { recursive: true });
	const db = new NodeSqliteDb(file);
	try {
		db.exec("PRAGMA journal_mode = WAL");
		db.exec("PRAGMA foreign_keys = ON");
		migrateSchema(db);
	} catch (error) {
		try {
			db.close();
		} catch {}
		if (isCorruptDatabaseError(error) && quarantineCorruptTarget(file)) {
			resolved = null;
			migration = null;
			return openDatabase();
		}
		throw error;
	}
	opened = {
		path: file,
		db
	};
	return db;
}
/** 关闭连接（插件卸载 / 库故障后自愈重开）；失败不阻塞 */
function closeDatabase() {
	closeOpened();
	resolved = null;
}
function closeOpened() {
	if (opened === null) return;
	try {
		opened.db.close();
	} catch {}
	opened = null;
}
/** 打开/迁移失败的诊断文案（state 路由的 reason 与 503 的 state 段共用） */
function describeOpenError(error) {
	const file = databasePath();
	if (error instanceof SchemaTooNewError) return error.message;
	const code = error?.code;
	if (code === "SQLITE_CANTOPEN" || code === "EACCES" || code === "EPERM" || code === "EROFS") return `无法打开数据库 ${displayPath(file)}（${code}）：检查 ${displayPath(dirname(file))} 目录权限后重试。`;
	return `打开数据库 ${displayPath(file)} 失败：${errorText$1(error)}`;
}
function errorText$1(error) {
	if (error instanceof Error) return error.message;
	return String(error);
}
/** mention 正文上限（与 post/dispatch 同口径：群消息是短交接，不是文档搬运） */
var MENTION_CONTENT_MAX_CHARS = 8e3;
/** 成员 mention 失败（三段式在本层完整产出：工具层直接拼接抛出） */
var MentionError = class extends Error {
	code;
	summary;
	hint;
	state;
	constructor(code, summary, hint, state) {
		super(summary);
		this.code = code;
		this.summary = summary;
		this.hint = hint;
		this.state = state;
	}
};
/** MentionError → 三段式（工具层拒绝共用） */
function describeMentionError(error) {
	return {
		summary: error.summary,
		hint: error.hint,
		state: error.state
	};
}
/**
* 成员 @ 交接入口（设计 §9.3）。房间/成员身份由 child_session_id 反查，跨房间不可达。
* @throws MentionError（三段式可预期失败）/ RoomError（房间未开启）/ DispatchError（投递矩阵失败）
*/
async function mentionInRoom(db, input, deps) {
	const role = input.role.trim();
	const content = input.content.trim();
	if (role === "" || content === "") throw new MentionError("content-invalid", "role 与 content 都必须是非空字符串。", "role 传名册里的角色名（不区分大小写）或 Lead；content 传交接正文。", "请求未被处理，数据未改动。");
	const caller = loadMemberRoomByChildSession(db, input.callerSessionId);
	if (caller === void 0) throw new MentionError("not-member", "无法识别调用者：teamagents_mention 只能在 TeamAgents 房间的成员子代理里调用。", "这个工具由 Host 以 `when` 条件只对房间成员可见；若你刚被拉起，稍等本轮结束再试。", "请求未被处理，数据未改动。");
	const { room, member: callerMember } = caller;
	const state = roomState(room);
	const target = room.members.find((member) => member.name.toLowerCase() === role.toLowerCase());
	if (target === void 0 && (role.toLowerCase() === "all" || role === "所有人")) throw new MentionError("mention-all", "成员之间不支持 @所有人（只能 @ 具体成员或 @Lead）。", "逐个 @ 需要接手的成员；需要 Lead 统筹时 @Lead 汇报进展与建议的下一步。", state);
	if (target === void 0) {
		if (role.toLowerCase() !== "lead") throw new MentionError("member-not-found", `名册里没有角色「${input.role}」`, "role 传本房间名册里的角色名（不区分大小写）；需要 Lead 介入时传 Lead。", state);
		return mentionLead(db, room, callerMember, content, input, deps, state);
	}
	if (target.roleId === callerMember.roleId) throw new MentionError("self-mention", "不能 @ 自己：交接需要一个不同的接手人。", "确知下一步该谁做再 @ 他；不确定就收尾等 Lead/用户决定，不要为了交接而交接。", state);
	if (content.length > 8e3) throw new MentionError("content-invalid", `mention 正文过长（${content.length} 字符，上限 ${MENTION_CONTENT_MAX_CHARS}）。`, "交接正文保持精炼；长材料落成文件后在 content 里给路径。", "请求未被处理，数据未改动。");
	const pairCount = consecutivePairCount(db, room.sessionId, callerMember.roleId, target.name);
	if (pairCount >= 4) throw new MentionError("ping-pong", `与 ${target.name} 的同向 @ 已连续 ${pairCount} 次（无用户/Lead 介入），触发防乒乓上限。`, `不要再 @ ${target.name}：把进展与建议的下一步 @Lead 汇报，让 Lead 决定；或直接收尾等用户/Lead 介入。`, state);
	const head = renderChatHead(room, callerMember.name, content);
	const artifacts = extractArtifacts(content, room.scratchDir, room.sessionId);
	const leadAgent = deps.leadAgentOf(room.sessionId);
	try {
		const receipt = await deliverToMember(db, {
			room,
			member: target,
			spawnTask: head,
			spawnTaskLabel: "群内 @ 交接",
			promptText: head,
			parent: leadAgent,
			signal: input.signal ?? new AbortController().signal,
			appendBubble: (writer) => insertRoomMessage(writer, {
				roomId: room.sessionId,
				kind: "member",
				authorRoleId: callerMember.roleId,
				authorName: callerMember.name,
				content: `@${target.name} ${content}`,
				ts: deps.delivery.gen.now(),
				sourceSession: null,
				sourceSeq: null,
				meta: JSON.stringify({
					to_role: target.name,
					...artifacts.length > 0 ? { artifacts } : {}
				})
			})
		}, deps.delivery);
		return {
			ok: true,
			target: {
				name: target.name,
				kind: "member"
			},
			memberStatus: "running",
			seq: receipt.seq
		};
	} catch (error) {
		if (error instanceof DispatchError) throw error;
		throw new MentionError("member-not-found", `向 ${target.name} 投递 @ 消息失败：${error instanceof Error ? error.message : String(error)}`, "稍后重试；若持续失败，@Lead 汇报让 Lead 用 teamagents_dispatch 派发。", "请求未被处理，成员状态可能已改动。");
	}
}
/** @Lead 路径：原生 sendMessage（父↔子 relay；投影由 M2-2 agent-message 兜底映射落 member 气泡） */
async function mentionLead(db, room, callerMember, content, input, deps, state) {
	if (content.length > 8e3) throw new MentionError("content-invalid", `mention 正文过长（${content.length} 字符，上限 ${MENTION_CONTENT_MAX_CHARS}）。`, "交接正文保持精炼；长材料落成文件后在 content 里给路径。", "请求未被处理，数据未改动。");
	const sendMessage = deps.delivery.subagents.sendMessage;
	if (typeof sendMessage !== "function") throw new MentionError("lead-unavailable", "当前宿主组合不支持成员 → Lead 的原生消息通道（subagents.sendMessage 缺失）。", "直接结束本轮，把结论写进最终回复（宿主会把成员最终回复以完成通知交给 Lead）。", state);
	try {
		await sendMessage(input.caller, room.sessionId, [{
			type: "text",
			text: renderChatHead(room, callerMember.name, content, "Lead")
		}], { signal: input.signal ?? new AbortController().signal });
	} catch (error) {
		throw new MentionError("lead-delivery-failed", `向 Lead 投递消息失败：${error instanceof Error ? error.message : String(error)}`, "稍后重试；若持续失败，把结论写进最终回复（成员结束会以原生完成通知回到 Lead）。", "请求未被处理，数据未改动。");
	}
	return {
		ok: true,
		target: {
			name: "Lead",
			kind: "lead"
		},
		memberStatus: null,
		seq: null
	};
}
/**
* 同向 pair 的连续计数（M5-2 #31 改法）：「自最近一条 user/lead 消息（按 seq）起全量扫描」——
* 查询只取**用户/Lead 最后一次介入之后**的消息，扫描范围的**上限 = 最近一次 user/lead 之后
* 的消息数**（不是旧实现的固定 200 条窗口）；若全房只有开场那条 user 消息，范围就等于全房
* （语义上正确：那之后的所有消息都属于当前连续链）。
* 旧实现回看固定窗口（PINGPONG_WINDOW=200）：若最近 200 条里有大量 system/旁人气泡把
* 同向 pair 挤出窗口，计数会从 0 重来——阈值形同虚设（窗口耗尽风险）。
* system 消息与第三人气泡不打断计数（设计「无用户/Lead 介入」口径）。
*/
function consecutivePairCount(db, roomId, callerRoleId, targetName) {
	const rows = db.prepare(`SELECT kind, author_role_id, meta FROM room_messages
       WHERE room_id = ? AND seq > COALESCE((
         SELECT MAX(seq) FROM room_messages WHERE room_id = ? AND kind IN ('user','lead')
       ), 0) ORDER BY seq DESC`).all(roomId, roomId);
	let count = 0;
	for (const row of rows) {
		if (row.kind !== "member" || row.author_role_id !== callerRoleId) continue;
		if (toRoleOf(row.meta) === targetName) count += 1;
	}
	return count;
}
/** meta.to_role 读取（坏 JSON/缺字段当无定向标记） */
function toRoleOf(meta) {
	if (meta === null) return void 0;
	try {
		const parsed = JSON.parse(meta);
		return typeof parsed.to_role === "string" ? parsed.to_role : void 0;
	} catch {
		return;
	}
}
/** 三段式 state 段：名册 + 各成员状态（照着改就能过） */
function roomState(room) {
	if (room.members.length === 0) return "当前名册为空。";
	const entries = room.members.map((member) => `${member.name}（${memberStatusText(member.memberStatus, member.lifecycle)}）`).join("、");
	return `当前名册共 ${room.members.length} 名成员：${entries}。`;
}
/**
* member_status 的中文标签（state 段可读性；与 dispatch.ts/interrupt.ts 同口径）。
* M8/D30：一次性任务成员的 `ended` 是「退场」（可再投递），常驻成员仍是「已结束」。
* 拿不到 lifecycle 时按常驻语义显示「已结束」，不猜测。
*/
function memberStatusText(status, lifecycle) {
	switch (status) {
		case "not_started": return "未入群";
		case "running": return "执行任务中";
		case "idle": return "空闲";
		case "ended": return lifecycle === "task" ? "已退场" : "已结束";
		case "error": return "出错";
		default: return status;
	}
}
//#endregion
//#region
/** 注册 Lead 四件 + 成员 mention 一件工具（全局 + when），返回一次性释放句柄 */
function registerLeadTools(ctx, deps) {
	const when = ({ agent }) => isRoomLead(deps, agent?.id);
	const whenMember = ({ agent }) => isRoomMember(deps, agent?.id);
	const disposers = [
		postTool(deps),
		rosterTool(deps),
		roomContextTool(deps),
		dispatchTool(deps),
		mentionTool(deps)
	].map((definition) => ctx.tools.register(definition, { when: definition.name === "teamagents_mention" ? whenMember : when }));
	return () => {
		for (const dispose of disposers.reverse()) try {
			dispose();
		} catch {}
	};
}
/** Lead 身份判定（房间表派生，enable/disable 即时生效；库不可用时不可见=安全侧） */
function isRoomLead(deps, agentId) {
	if (typeof agentId !== "string" || agentId === "") return false;
	try {
		return roomExists(deps.openDb(), agentId);
	} catch {
		return false;
	}
}
/** 成员身份判定（room_members.child_session_id 反查，M4 mention 的 when；库不可用=不可见） */
function isRoomMember(deps, agentId) {
	if (typeof agentId !== "string" || agentId === "") return false;
	try {
		return isRoomMemberSession(deps.openDb(), agentId);
	} catch {
		return false;
	}
}
function textResult(value) {
	return [{
		type: "text",
		text: typeof value === "string" ? value : JSON.stringify(value, null, 2)
	}];
}
/**
* 三段式拼接成工具错误 message（宿主把 Error message 原样回给模型）。
* M5-2 #14：段间用换行分隔而不是直接拼接——长 hint / state 首尾相连时模型与日志都难读；
* 空段跳过（state 段理论上总有值，防御空串不产生空行）。
*/
function toolError(summary, hint, state) {
	throw new Error([
		summary,
		hint,
		state
	].filter((part) => part !== "").join("\n"));
}
/** rooms/dispatch 层错误 → 工具三段式；数据库故障 → 自描述错误；未知错误原样抛 */
function adaptError(error) {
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
	if (error instanceof UnknownRoleIdsError) toolError(error.message, "先 GET /teamagents/roles 查看有效角色 id 后重试。", "请求未被处理，数据未改动。");
	throw error;
}
/** 取调用者会话 id（身份锚点：exec.agent.id 即 Lead 会话的 sessionId） */
function leadSessionIdOf(exec) {
	const id = exec.agent?.id;
	if (typeof id !== "string" || id === "") toolError("无法识别调用者会话：teamagents_* 工具只能在 TeamAgents 房间的 Lead 会话里调用。", "这个调用没有携带会话身份；在已开启群聊的会话里由 Lead 调用。", "请求未被处理，数据未改动。");
	return id;
}
function openOrExplain(deps) {
	try {
		return deps.openDb();
	} catch (error) {
		toolError("TeamAgents 数据库暂不可用。", "稍后重试；若持续失败，检查数据目录权限或升级 TeamAgents 插件后重启 DSH。", describeOpenError(error.cause ?? error));
	}
}
/** 发言正文上限（防模型把整份文档灌进群消息流；超限三段式自愈） */
var POST_CONTENT_MAX_CHARS = 8e3;
function postTool(deps) {
	return {
		name: "teamagents_post",
		description: "Lead 在 TeamAgents 群内发言（进度/澄清/汇总/收尾），以你的名义进群展示给用户。用法：content 传发言正文。",
		parameters: {
			type: "object",
			properties: { content: {
				type: "string",
				description: "发言正文（进度/澄清/汇总/收尾），进群展示给用户"
			} },
			required: ["content"],
			additionalProperties: false
		},
		output: {
			schema: {
				type: "object",
				properties: {
					ok: { type: "boolean" },
					seq: { type: "integer" }
				},
				required: ["ok", "seq"],
				additionalProperties: false
			},
			render: (_args, value) => textResult(value)
		},
		async execute(args, exec) {
			const sessionId = leadSessionIdOf(exec);
			const content = args?.content;
			if (typeof content !== "string" || content.trim() === "") toolError("content 必须是非空字符串。", "把要发的正文放进 content，例如 {\"content\":\"第一步已完成，开始第二步\"}。", "请求未被处理，数据未改动。");
			if (content.length > POST_CONTENT_MAX_CHARS) toolError(`发言正文过长（${content.length} 字符，上限 ${POST_CONTENT_MAX_CHARS}）。`, "群消息流是给用户看的短发言；长内容请落成文件后在群里发摘要与路径。", "请求未被处理，数据未改动。");
			try {
				return jsonSafe({
					ok: true,
					seq: postLeadMessage(openOrExplain(deps), sessionId, content, deps.gen)
				});
			} catch (error) {
				adaptError(error);
			}
		}
	};
}
function rosterTool(deps) {
	return {
		name: "teamagents_roster",
		description: "查看群成员名册、各成员状态与每人最近一条消息摘要。用法：无参数。",
		parameters: {
			type: "object",
			properties: {},
			additionalProperties: false
		},
		output: {
			schema: {
				type: "object",
				properties: {
					ok: { type: "boolean" },
					room: {
						type: "object",
						properties: {
							sessionId: { type: "string" },
							teamName: { oneOf: [{ type: "string" }, { type: "null" }] },
							memberCount: { type: "integer" }
						},
						required: [
							"sessionId",
							"teamName",
							"memberCount"
						],
						additionalProperties: false
					},
					locked: { type: "boolean" },
					roster: {
						type: "array",
						items: {
							type: "object",
							properties: {
								roleId: { type: "string" },
								name: { type: "string" },
								description: { type: "string" },
								color: { type: "string" },
								avatar: {
									type: "string",
									description: "内置头像 id；空串 = 按角色名自动"
								},
								memberStatus: { type: "string" },
								lifecycle: {
									type: "string",
									enum: ["resident", "task"],
									description: "角色生命周期：resident 常驻成员，task 一次性任务成员（完成即退场，可再派）"
								},
								agentPreset: {
									type: "string",
									description: "绑定的 Agent preset id；空串 = 继承 Lead 的 Agent 组合"
								},
								dispatchCount: { type: "integer" },
								lastMessage: { oneOf: [{
									type: "object",
									properties: {
										seq: { type: "integer" },
										kind: { type: "string" },
										ts: { type: "string" },
										content: { type: "string" }
									},
									required: [
										"seq",
										"kind",
										"ts",
										"content"
									],
									additionalProperties: false
								}, { type: "null" }] }
							},
							required: [
								"roleId",
								"name",
								"description",
								"color",
								"avatar",
								"memberStatus",
								"lifecycle",
								"agentPreset",
								"dispatchCount",
								"lastMessage"
							],
							additionalProperties: false
						}
					}
				},
				required: [
					"ok",
					"room",
					"locked",
					"roster"
				],
				additionalProperties: false
			},
			render: (_args, value) => textResult(value)
		},
		async execute(_args, exec) {
			const sessionId = leadSessionIdOf(exec);
			try {
				return jsonSafe({
					ok: true,
					...rosterSummary(openOrExplain(deps), sessionId)
				});
			} catch (error) {
				adaptError(error);
			}
		}
	};
}
function roomContextTool(deps) {
	return {
		name: "teamagents_room_context",
		description: "读取最近 N 条群消息恢复现场（你的上下文被压缩后先调它）。用法：limit 可选（缺省 20，上限 200）。",
		parameters: {
			type: "object",
			properties: { limit: {
				type: "integer",
				description: "返回的最近消息条数（缺省 20，上限 200）"
			} },
			additionalProperties: false
		},
		output: {
			schema: {
				type: "object",
				properties: {
					ok: { type: "boolean" },
					room: {
						type: "object",
						properties: {
							sessionId: { type: "string" },
							teamName: { oneOf: [{ type: "string" }, { type: "null" }] }
						},
						required: ["sessionId", "teamName"],
						additionalProperties: false
					},
					messages: {
						type: "array",
						items: {
							type: "object",
							properties: {
								seq: { type: "integer" },
								kind: { type: "string" },
								authorRoleId: { oneOf: [{ type: "string" }, { type: "null" }] },
								authorName: { type: "string" },
								content: { type: "string" },
								ts: { type: "string" }
							},
							required: [
								"seq",
								"kind",
								"authorRoleId",
								"authorName",
								"content",
								"ts"
							],
							additionalProperties: false
						}
					}
				},
				required: [
					"ok",
					"room",
					"messages"
				],
				additionalProperties: false
			},
			render: (_args, value) => textResult(value)
		},
		async execute(args, exec) {
			const sessionId = leadSessionIdOf(exec);
			const limit = args?.limit;
			if (limit !== void 0 && (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > 200)) toolError(`limit 必须是 1–200 的整数（收到 ${JSON.stringify(limit)}）。`, "省略 limit 用缺省 20；要更多就传 1–200 的整数。", "请求未被处理，数据未改动。");
			try {
				return jsonSafe({
					ok: true,
					...roomContext(openOrExplain(deps), sessionId, limit ?? 20)
				});
			} catch (error) {
				adaptError(error);
			}
		}
	};
}
/** 派发任务正文上限（防模型把整份文档灌进成员首 prompt；超限三段式自愈——与 post 同口径） */
var DISPATCH_TASK_MAX_CHARS = 8e3;
function dispatchTool(deps) {
	return {
		name: "teamagents_dispatch",
		description: "把任务派发给群成员（首次派发会拉起该成员入群并收到章程+任务；常驻成员空闲/出错时复用其会话追加任务，一次性任务成员每次派发都是新的子会话、完成即退场）。用法：role 传名册角色名，task 传任务正文，context 可选补充上下文。",
		parameters: {
			type: "object",
			properties: {
				role: {
					type: "string",
					description: "名册里的角色名（不区分大小写，teamagents_roster 可查）"
				},
				task: {
					type: "string",
					description: "派发的任务正文（拼进成员章程的任务段）"
				},
				context: {
					type: "string",
					description: "可选补充上下文（拼进成员 prompt 的补充上下文段）"
				}
			},
			required: ["role", "task"],
			additionalProperties: false
		},
		output: {
			schema: {
				type: "object",
				properties: {
					ok: { type: "boolean" },
					member: {
						type: "object",
						properties: {
							name: { type: "string" },
							status: { type: "string" },
							childSessionId: { type: "string" }
						},
						required: [
							"name",
							"status",
							"childSessionId"
						],
						additionalProperties: false
					},
					seq: { type: "integer" }
				},
				required: [
					"ok",
					"member",
					"seq"
				],
				additionalProperties: false
			},
			render: (_args, value) => textResult(value)
		},
		async execute(args, exec) {
			const sessionId = leadSessionIdOf(exec);
			const input = args ?? {};
			const role = input.role;
			const task = input.task;
			const context = input.context;
			if (typeof role !== "string" || role.trim() === "") toolError("role 必须是非空字符串。", "role 传名册里的角色名（不区分大小写），例如 {\"role\":\"Dev\",\"task\":\"…\"}；teamagents_roster 查看名册。", "请求未被处理，数据未改动。");
			if (typeof task !== "string" || task.trim() === "") toolError("task 必须是非空字符串。", "task 传要派发的任务正文；补充材料放可选的 context。", "请求未被处理，数据未改动。");
			if (context !== void 0 && typeof context !== "string") toolError("context 必须是字符串（可选字段）。", "context 传补充上下文文本，或直接省略。", "请求未被处理，数据未改动。");
			if (task.length > DISPATCH_TASK_MAX_CHARS) toolError(`任务正文过长（${task.length} 字符，上限 ${DISPATCH_TASK_MAX_CHARS}）。`, "派发正文保持精炼（成员可自行读取文件）；超长内容落成文件后在 task 里给路径。", "请求未被处理，数据未改动。");
			if (context !== void 0 && context.length > DISPATCH_TASK_MAX_CHARS) toolError(`补充上下文过长（${context.length} 字符，上限 ${DISPATCH_TASK_MAX_CHARS}）。`, "补充上下文保持精炼；超长材料落成文件后在 context 里给路径。", "请求未被处理，数据未改动。");
			try {
				return jsonSafe(await dispatchToMember(openOrExplain(deps), {
					sessionId,
					role,
					task,
					...context === void 0 ? {} : { context },
					parent: exec.agent,
					signal: exec.signal
				}, dispatchDepsOf(deps)));
			} catch (error) {
				adaptError(error);
			}
		}
	};
}
/** dispatch/mention 共用的宿主能力组装（llm 每步解析：服务可选、best-effort） */
function dispatchDepsOf(deps) {
	return {
		subagents: deps.subagents,
		gen: deps.gen,
		requestId: deps.requestId,
		...deps.resolveLlm === void 0 ? {} : { llm: deps.resolveLlm() },
		...deps.parentRoute === void 0 ? {} : { parentRoute: deps.parentRoute }
	};
}
/** 取成员会话 id（mention 的身份锚点：exec.agent.id = room_members.child_session_id） */
function memberSessionIdOf(exec) {
	const id = exec.agent?.id;
	if (typeof id !== "string" || id === "") toolError("无法识别调用者会话：teamagents_mention 只能在 TeamAgents 房间的成员子代理里调用。", "这个工具只对房间成员可见；Lead 用 teamagents_dispatch 派发，用户用原生输入框 @ 成员。", "请求未被处理，数据未改动。");
	return id;
}
function mentionTool(deps) {
	return {
		name: "teamagents_mention",
		description: "成员之间交接：按角色名 @ 另一名成员（Host 中转投递，未入群的会自动入群），或 @Lead 让 Lead 决定下一步。用法：role 传名册角色名或 Lead，content 传交接正文。",
		parameters: {
			type: "object",
			properties: {
				role: {
					type: "string",
					description: "目标：名册里的角色名（不区分大小写）或 Lead"
				},
				content: {
					type: "string",
					description: "交接正文：要交给对方的具体下一步"
				}
			},
			required: ["role", "content"],
			additionalProperties: false
		},
		output: {
			schema: {
				type: "object",
				properties: {
					ok: { type: "boolean" },
					target: {
						type: "object",
						properties: {
							name: { type: "string" },
							kind: { type: "string" }
						},
						required: ["name", "kind"],
						additionalProperties: false
					},
					memberStatus: { oneOf: [{ type: "string" }, { type: "null" }] },
					seq: { oneOf: [{ type: "integer" }, { type: "null" }] }
				},
				required: [
					"ok",
					"target",
					"memberStatus",
					"seq"
				],
				additionalProperties: false
			},
			render: (_args, value) => textResult(value)
		},
		async execute(args, exec) {
			const callerSessionId = memberSessionIdOf(exec);
			const input = args ?? {};
			const role = input.role;
			const content = input.content;
			if (typeof role !== "string" || role.trim() === "") toolError("role 必须是非空字符串。", "role 传名册里的角色名（不区分大小写）或 Lead，例如 {\"role\":\"Reviewer\",\"content\":\"请审查这段实现\"}；不能 @所有人。", "请求未被处理，数据未改动。");
			if (typeof content !== "string" || content.trim() === "") toolError("content 必须是非空字符串。", "content 传要交给对方的具体下一步；只有确知该谁接手时才 @。", "请求未被处理，数据未改动。");
			try {
				return jsonSafe(await mentionInRoom(openOrExplain(deps), {
					callerSessionId,
					caller: exec.agent,
					role,
					content,
					...exec.signal === void 0 ? {} : { signal: exec.signal }
				}, {
					delivery: dispatchDepsOf(deps),
					leadAgentOf: deps.leadAgentOf ?? (() => void 0)
				}));
			} catch (error) {
				adaptError(error);
			}
		}
	};
}
/** 工具返回值必须可无损 JSON 化（undefined 字段会被宿主序列化拒绝，统一过一遍） */
function jsonSafe(value) {
	return JSON.parse(JSON.stringify(value));
}
//#endregion
//#region
var inject = [
	"webServer",
	"tools",
	"agents",
	"subagents"
];
/** apply 时记下的插件上下文：/models 路由用它 best-effort 取 llm 服务（服务可有可无） */
var pluginCtx = null;
/** id 与时钟注入（db.ts 是纯逻辑，不 import node:） */
var idGen = {
	roleId: () => `${ROLE_ID_PREFIX}${randomUUID()}`,
	teamId: () => `${TEAM_ID_PREFIX}${randomUUID()}`,
	now: () => (/* @__PURE__ */ new Date()).toISOString()
};
/** 请求本身坏掉（JSON 不合法/过大）：数据未改动，state 固定 */
var BadRequestError = class extends Error {
	summary;
	hint;
	constructor(summary, hint) {
		super(summary);
		this.summary = summary;
		this.hint = hint;
	}
};
/** 目标实体不存在（路由层转 404 三段式；room = 会话未开启群聊，member = 名册无此 roleId） */
var NotFoundError = class extends Error {
	kind;
	id;
	constructor(kind, id) {
		super(`${kind} ${id} 不存在`);
		this.kind = kind;
		this.id = id;
	}
};
/** 懒打开失败（版本过高/目录坏/被锁）：503，丢弃连接等下一次请求自愈 */
var DatabaseUnavailableError = class extends Error {
	cause;
	constructor(cause) {
		super("数据库不可用");
		this.cause = cause;
	}
};
/** 宿主会话只读面不可用（sessionQuery 服务缺失/损坏）：enable 无法核验会话，503 拒绝 */
var SessionCheckUnavailableError = class extends Error {
	cause;
	constructor(cause) {
		super("会话核验服务不可用");
		this.cause = cause;
	}
};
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
async function sessionCheck(sessionId) {
	const sessionQuery = pluginCtx?.get?.("sessionQuery");
	if (sessionQuery === void 0 || typeof sessionQuery.listEvents !== "function") throw new SessionCheckUnavailableError(/* @__PURE__ */ new Error("sessionQuery 服务不可用"));
	let events;
	try {
		events = await sessionQuery.listEvents(sessionId);
	} catch (error) {
		if (isSessionNotFound(error)) return {
			exists: false,
			blank: false
		};
		throw new SessionCheckUnavailableError(error);
	}
	return {
		exists: true,
		blank: !events.some((event) => event?.type === "user/message")
	};
}
/** SessionQueryError 的 NOT_FOUND 判定（code 是封闭枚举 SESSION_QUERY_SESSION_NOT_FOUND） */
function isSessionNotFound(error) {
	return error?.code === "SESSION_QUERY_SESSION_NOT_FOUND";
}
/** Lead 章程挂载注册表（双保险：同 sessionId 先 dispose 旧注册再挂新） */
var leadScopes = new LeadScopeRegistry();
/** 装配章程挂载需要的依赖（rooms 表派生；agent 形状按宿主源码核实） */
function loadRoomForCharter(sessionId) {
	return loadLeadRoom(openDb(), sessionId);
}
/**
* pre-step @ 路由依赖（M4；Host 装配）：库、与 dispatch 工具同一组投递能力
* （ctx.subagents/gen/requestId/llm 预检/Lead 路由读取）与诊断 logger。
* 每次 attach 重建一份——路由实例的 messageId 幂等记忆按 Lead attach 生命周期（报告口径）。
*/
function leadRouteDeps() {
	const llm = pluginCtx?.get?.("llm");
	const logger = pluginCtx?.logger;
	return {
		openDb,
		delivery: {
			subagents: pluginCtx?.subagents,
			gen: idGen,
			requestId: () => randomUUID(),
			...llm === void 0 ? {} : { llm },
			parentRoute: leadRouteOf
		},
		...logger === void 0 ? {} : { logger }
	};
}
/**
* live Agent 的会话工作区（M8 / D32）：`agent.session.header.cwd` 防御式读取——
* fake ctx / 早期 Agent / 其它宿主组合里都可能没有这段（或不是字符串），一律返回 null。
*/
function sessionCwdOf(agent) {
	try {
		const cwd = agent?.session?.header?.cwd;
		if (typeof cwd !== "string" || cwd.trim() === "") return null;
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
function ensureRoomScratch(agent, roomId) {
	const cwd = sessionCwdOf(agent);
	if (cwd === null) {
		warnDiagnostic(`房间 ${roomId} 的会话工作区未知，跳过临时目录创建`, void 0);
		return null;
	}
	let dir;
	try {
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
function attachToLiveAgent(sessionId) {
	try {
		const agent = pluginCtx?.agents?.get?.(sessionId);
		if (agent !== void 0 && typeof agent.id === "string" && agent.ctx !== void 0) attachAgentIfRoom(agent, {
			loadRoom: loadRoomForCharter,
			registry: leadScopes,
			route: leadRouteDeps()
		});
	} catch {}
}
/**
* agent/created 的临时目录兜底（M8 / D32）：enable 时 live Agent 还没起来的房间，等它的
* Agent 创建公告到了再补一次——
* - 房间 `scratch_dir` 仍为空：重试解析 + 创建 + `setScratchDir`，成功落一条 system 消息
*   「本会话临时目录已就绪：<path>」；失败静默（诊断日志已有）；
* - 已有路径：幂等 `ensureScratchDir` 补齐目录（被用户/系统删掉也能恢复），失败静默。
* 监听器纪律：**绝不抛错**（宿主 serial 模式，抛错会让 agent 创建公告失败）。
*/
function ensureScratchOnAgentCreated(agent) {
	let db;
	try {
		db = openDb();
	} catch {
		return;
	}
	const room = loadLeadRoom(db, agent.id);
	if (room === void 0) return;
	if (room.scratchDir !== null) {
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
function postScratchUnavailableNotice(sessionId) {
	try {
		postSystemMessage(openDb(), sessionId, "本会话临时目录暂不可用（会话工作区未知或目录创建失败）：群聊其它功能不受影响，稍后 Agent 重新加载时会自动重试。", idGen);
	} catch (error) {
		warnDiagnostic(`房间 ${sessionId} 的临时目录降级提示未能落库`, error);
	}
}
function apply(ctx) {
	pluginCtx = ctx;
	ctx.effect(() => {
		const disposeRoute = ctx.webServer.register({
			kind: "prefix",
			path: ROUTE_PREFIX,
			handler: handleRequest
		});
		return () => {
			disposeRoute();
			leadScopes.detachAll();
			closeDatabase();
		};
	});
	ctx.effect(() => registerLeadTools(ctx, {
		openDb,
		gen: idGen,
		subagents: ctx.subagents,
		requestId: () => randomUUID(),
		resolveLlm: () => pluginCtx?.get?.("llm"),
		parentRoute: leadRouteOf,
		leadAgentOf: (sessionId) => pluginCtx?.agents?.get?.(sessionId)
	}));
	ctx.effect(() => registerConfigTools(ctx, {
		openDb,
		gen: idGen
	}));
	ctx.effect(() => {
		const disposeListener = ctx.on("agent/created", (payload) => {
			const agent = payload?.agent;
			if (agent === void 0 || typeof agent?.id !== "string" || agent.ctx === void 0) return;
			try {
				ensureScratchOnAgentCreated(agent);
			} catch {}
			try {
				attachAgentIfRoom(agent, {
					loadRoom: loadRoomForCharter,
					registry: leadScopes,
					route: leadRouteDeps()
				});
			} catch {}
		});
		try {
			const agents = ctx.agents?.list?.();
			if (Array.isArray(agents)) for (const agent of agents) {
				if (typeof agent?.id !== "string" || agent.ctx === void 0) continue;
				try {
					ensureScratchOnAgentCreated(agent);
				} catch {}
				try {
					attachAgentIfRoom(agent, {
						loadRoom: loadRoomForCharter,
						registry: leadScopes,
						route: leadRouteDeps()
					});
				} catch {}
			}
		} catch {}
		return disposeListener;
	});
	ctx.effect(() => ctx.on("session/event", (session, event) => {
		try {
			foldLiveSessionEvent(session, event);
		} catch {}
	}));
	replayAlignRooms().catch((error) => warnDiagnostic("重放对齐异常退出", error));
	ctx.effect(() => {
		const disposeStart = ctx.on("subagent/start", (info) => {
			try {
				foldSubagentEvent(info, (db) => applySubagentStart(db, info));
			} catch {}
		});
		const disposeEnd = ctx.on("subagent/end", (info) => {
			try {
				foldSubagentEvent(info, (db) => applySubagentEnd(db, info, idGen.now()));
			} catch {}
		});
		return () => {
			disposeStart();
			disposeEnd();
		};
	});
}
/**
* subagent/start|end 的单条状态机处理（live 路径）：开库 → 反查 room_members →
* 状态机函数。库暂不可用时放弃本条（状态以 dispatch 落库的 running 为底，后续
* 事件会补上），绝不抛错。
*/
function foldSubagentEvent(info, apply) {
	const childSessionId = info?.id;
	if (typeof childSessionId !== "string" || childSessionId === "") return;
	let db;
	try {
		db = openDb();
	} catch {
		return;
	}
	apply(db);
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
function leadRouteOf(parent) {
	const agent = parent;
	if (agent === null || typeof agent !== "object") return void 0;
	try {
		const requestConfig = agent.session?.requestHeader?.()?.config;
		if (typeof requestConfig?.provider === "string" && typeof requestConfig?.model === "string") return {
			provider: requestConfig.provider,
			model: requestConfig.model
		};
	} catch {}
	const options = agent.options;
	const provider = typeof options?.provider === "string" ? options.provider : void 0;
	const model = typeof options?.model === "string" ? options.model : void 0;
	if (provider === void 0 || model === void 0) return void 0;
	return {
		provider,
		model
	};
}
/**
* session/event 的单条折叠（live 路径）：按来源会话找房间（Lead 本尊或成员子会话），
* 找不到零开销返回；库暂不可用时放弃本条（重放对齐兜底），绝不抛错。
*/
function foldLiveSessionEvent(session, event) {
	const sessionId = session?.id;
	if (typeof sessionId !== "string" || sessionId === "") return;
	const record = event;
	if (record === null || typeof record !== "object") return;
	if (typeof record.type !== "string" || record.type === "") return;
	if (typeof record.seq !== "number" || !Number.isSafeInteger(record.seq) || record.seq < 0) return;
	let db;
	try {
		db = openDb();
	} catch {
		return;
	}
	const room = resolveRoomForSession(db, sessionId);
	if (room === void 0) return;
	foldEvent(db, {
		sessionId,
		event: record,
		room
	});
}
/**
* 启动重放对齐（§8.3，v1 只对齐 Lead 会话=房间本身）：对每个房间用 sessionQuery
* 回读**原始日志**全量事件走同一 foldEvent——去重键保证只补缺（live 期间已投影的
* 不会重复，插件离线期间错过的补上）。导出给测试直调；apply 里 fire-and-forget。
* 说明：回读用 readSession（listEvents 只给轻量记录 {sessionId,seq,type,time,
* surface}，不含 data——折叠需要事件的 content/source；readSession 返回完整原始
* 日志事件，正是设计「回读原始日志」的形状，源码核实结论见任务报告）。
*/
async function replayAlignRooms() {
	let db;
	try {
		db = openDb();
	} catch (error) {
		warnDiagnostic("重放对齐跳过：数据库不可用", error);
		return;
	}
	const sessionQuery = pluginCtx?.get?.("sessionQuery");
	if (sessionQuery === void 0 || typeof sessionQuery.readSession !== "function") {
		warnDiagnostic("重放对齐跳过：sessionQuery 服务不可用（缺 readSession）", void 0);
		return;
	}
	for (const roomId of listRoomIds(db)) try {
		const room = loadProjectionRoom(db, roomId);
		if (room === void 0) continue;
		let events;
		try {
			const raw = (await sessionQuery.readSession(roomId))?.events;
			events = Array.isArray(raw) ? raw : [];
		} catch (error) {
			warnDiagnostic(`重放对齐跳过房间 ${roomId}：原始日志读取失败`, error);
			continue;
		}
		for (const event of events) try {
			foldEvent(db, {
				sessionId: roomId,
				event,
				room
			});
		} catch {}
	} catch (error) {
		warnDiagnostic("重放对齐提前结束", error);
		return;
	}
}
/** 诊断日志（宿主 ctx.logger 可选；测试 fake ctx 没有它时静默）——失败记档不抛错 */
function warnDiagnostic(summary, error) {
	try {
		const logger = pluginCtx?.logger;
		const detail = error === void 0 ? "" : `（${errorText(error)}）`;
		logger?.warn?.(`[teamagents] ${summary}${detail}`);
	} catch {}
}
async function handleRequest(req, res) {
	try {
		const url = new URL(req.url ?? "/", "http://127.0.0.1");
		const method = req.method ?? "GET";
		setCorsHeaders(req, res);
		if (method === "OPTIONS") {
			res.statusCode = 204;
			res.end();
			return;
		}
		const parts = routeParts(url.pathname);
		const head = parts[0] ?? "";
		if (head === "" || head === "state") {
			if (parts.length > 1) return sendNotFound(res, url.pathname);
			if (method !== "GET") return methodNotAllowed(res, "GET");
			send(res, 200, buildState());
			return;
		}
		if (head === "models") {
			if (parts.length > 1) return sendNotFound(res, url.pathname);
			if (method !== "GET") return methodNotAllowed(res, "GET");
			send(res, 200, await listModelsCatalog());
			return;
		}
		if (head === "presets") {
			if (parts.length > 1) return sendNotFound(res, url.pathname);
			if (method !== "GET") return methodNotAllowed(res, "GET");
			send(res, 200, await listPresetCatalog());
			return;
		}
		if (head === "roles") {
			if (parts.length === 1) {
				if (method === "GET") {
					send(res, 200, { roles: listRoles(openDb()) });
					return;
				}
				if (method === "POST") {
					const body = await readJsonBody(req);
					send(res, 200, { role: createRole(openDb(), body, idGen) });
					return;
				}
				return methodNotAllowed(res, "GET, POST");
			}
			if (parts.length === 2) {
				const id = decodeSegment(parts[1]);
				if (method === "PUT") {
					const body = await readJsonBody(req);
					const role = updateRole(openDb(), id, body, idGen);
					if (role === void 0) throw new NotFoundError("role", id);
					send(res, 200, { role });
					return;
				}
				if (method === "DELETE") {
					const result = deleteRole(openDb(), id);
					if (result === void 0) throw new NotFoundError("role", id);
					send(res, 200, {
						ok: true,
						removedFromTeams: result.removedFromTeams
					});
					return;
				}
				return methodNotAllowed(res, "PUT, DELETE");
			}
			return sendNotFound(res, url.pathname);
		}
		if (head === "teams") {
			if (parts.length === 1) {
				if (method === "GET") {
					send(res, 200, { teams: listTeams(openDb()) });
					return;
				}
				if (method === "POST") {
					const body = await readJsonBody(req);
					send(res, 200, { team: createTeam(openDb(), body, idGen) });
					return;
				}
				return methodNotAllowed(res, "GET, POST");
			}
			if (parts.length === 2) {
				const id = decodeSegment(parts[1]);
				if (method === "PUT") {
					const body = await readJsonBody(req);
					const team = updateTeam(openDb(), id, body, idGen);
					if (team === void 0) throw new NotFoundError("team", id);
					send(res, 200, { team });
					return;
				}
				if (method === "DELETE") {
					if (!deleteTeam(openDb(), id)) throw new NotFoundError("team", id);
					send(res, 200, { ok: true });
					return;
				}
				return methodNotAllowed(res, "PUT, DELETE");
			}
			return sendNotFound(res, url.pathname);
		}
		if (head === "sessions") {
			if (parts.length === 2) {
				if (method !== "GET") return methodNotAllowed(res, "GET");
				send(res, 200, getRoomState(openDb(), decodeSegment(parts[1])));
				return;
			}
			if (parts.length === 3 && parts[2] === "messages") {
				if (method !== "GET") return methodNotAllowed(res, "GET");
				const sessionId = decodeSegment(parts[1]);
				const after = readAfterQuery(url);
				const db = openDb();
				if (!roomExists(db, sessionId)) throw new NotFoundError("room", sessionId);
				send(res, 200, listRoomMessages(db, sessionId, after));
				return;
			}
			if (parts.length === 3 && parts[2] === "interrupt") {
				if (method !== "POST") return methodNotAllowed(res, "POST");
				const sessionId = decodeSegment(parts[1]);
				const roleId = (await readJsonBody(req))?.roleId;
				if (typeof roleId !== "string" || roleId.trim() === "") throw new BadRequestError("roleId 必须是非空字符串", `请求体形如 {"roleId":"role-…"}；roleId 取 GET /teamagents/sessions/${sessionId} 的 roster 里的成员 id。`);
				try {
					send(res, 200, interruptMember(openDb(), {
						sessionId,
						roleId
					}, {
						gen: idGen,
						subagents: pluginCtx?.subagents
					}));
				} catch (error) {
					if (error instanceof InterruptError && error.code === "member-not-found") throw new NotFoundError("member", roleId);
					throw error;
				}
				return;
			}
			if (parts.length === 3 && (parts[2] === "enable" || parts[2] === "disable")) {
				if (method !== "POST") return methodNotAllowed(res, "POST");
				const sessionId = decodeSegment(parts[1]);
				if (parts[2] === "enable") {
					const input = readRoomEnableInput(await readJsonBody(req));
					let liveAgent;
					try {
						liveAgent = pluginCtx?.agents?.get?.(sessionId);
					} catch {
						liveAgent = void 0;
					}
					const scratchDir = ensureRoomScratch(liveAgent, sessionId);
					const room = await enableRoom(openDb(), {
						sessionId,
						...input,
						scratchDir
					}, {
						sessionCheck,
						gen: idGen
					});
					attachToLiveAgent(room.sessionId);
					if (room.scratchDir === null) postScratchUnavailableNotice(room.sessionId);
					send(res, 200, { room: {
						sessionId: room.sessionId,
						teamName: room.teamName,
						memberCount: room.memberCount
					} });
					return;
				}
				disableRoom(openDb(), sessionId);
				leadScopes.detach(sessionId);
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
/** '/teamagents/roles/x' → ['roles','x']；'/teamagents' 与尾斜杠 → []；空段忽略 */
function routeParts(pathname) {
	return pathname.slice(ROUTE_PREFIX.length).split("/").filter((part) => part !== "");
}
/**
* messages 轮询的 after 查询参数：缺省（或空值）= 0 从头拉取；非负整数（安全整数
* 范围内）= 已读到的最大房内 seq。其余形态 400 三段式（自愈：怎么改）。
*/
function readAfterQuery(url) {
	const raw = url.searchParams.get("after");
	if (raw === null || raw === "") return 0;
	if (!/^\d+$/.test(raw)) throw new BadRequestError(`查询参数 after 必须是非负整数（收到 ${JSON.stringify(raw)}）`, "after 传已读到的最大消息 seq（上一轮响应的 lastSeq）；省略或传 0 从头拉取，例如 ?after=42。");
	const value = Number(raw);
	if (!Number.isSafeInteger(value)) throw new BadRequestError("查询参数 after 超出安全整数范围", "after 传正常的消息 seq 数值即可（上一轮响应的 lastSeq）。");
	return value;
}
function decodeSegment(raw) {
	try {
		return decodeURIComponent(raw);
	} catch {
		return raw;
	}
}
/** state 的 db 段：打开成功给版本号，失败给 null；home/path 始终反映实际落点 */
function buildStateDb(db) {
	const file = resolve(databasePath());
	const migration = lastMigration();
	const segment = {
		version: db === null ? null : db.userVersion(),
		home: displayPath(dirname(file)),
		path: file,
		migratedFrom: migration !== null && migration.ok
	};
	if (migration !== null && !migration.ok) segment.migrationError = migration.reason ?? "旧库复制迁移失败，已回退旧数据目录继续使用。";
	return segment;
}
/** GET /teamagents/state：诊断（available/reason/db）+ 计数 */
function buildState() {
	try {
		const db = openDatabase();
		return {
			available: true,
			counts: {
				roles: countRoles(db),
				teams: countTeams(db)
			},
			db: buildStateDb(db),
			reason: null
		};
	} catch (error) {
		const reason = describeOpenError(error);
		const db = buildStateDb(null);
		closeDatabase();
		return {
			available: false,
			counts: {
				roles: 0,
				teams: 0
			},
			db,
			reason
		};
	}
}
/** GET /teamagents/models：llm 服务 best-effort 枚举；服务不在/枚举失败 → 空列表，不抛错 */
async function listModelsCatalog() {
	const llm = pluginCtx?.get?.("llm");
	if (llm === void 0 || typeof llm.listProviders !== "function" || typeof llm.listModels !== "function") return { models: [] };
	try {
		const providers = await llm.listProviders();
		if (!Array.isArray(providers)) return { models: [] };
		const models = [];
		for (const provider of providers) {
			if (typeof provider?.id !== "string") continue;
			let listed;
			try {
				listed = await llm.listModels(provider.id);
			} catch {
				continue;
			}
			if (!Array.isArray(listed)) continue;
			for (const info of listed) {
				const model = info?.id;
				if (typeof model !== "string") continue;
				models.push({
					provider: provider.id,
					model,
					reasoningEfforts: await reasoningEffortsOf(llm, provider.id, model)
				});
			}
		}
		return { models };
	} catch {
		return { models: [] };
	}
}
/** 单个 provider/model 的可选强度档位（resolveModelInfo 也是 best-effort） */
async function reasoningEffortsOf(llm, provider, model) {
	if (typeof llm.resolveModelInfo !== "function") return [];
	try {
		const efforts = (await llm.resolveModelInfo(provider, model))?.reasoning?.efforts;
		if (!Array.isArray(efforts)) return [];
		return efforts.map((effort) => effort?.id).filter((id) => typeof id === "string");
	} catch {
		return [];
	}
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
async function listPresetCatalog() {
	const presets = pluginCtx?.get?.("agentPresets");
	if (presets === void 0) return {
		available: false,
		presets: [],
		reason: "Agent preset 服务不可用（当前 DSH 组合未提供 agentPresets）：角色先按「继承 Lead 组合」运行；需要 preset 时请确认宿主的 agent-preset 插件已装载后重试。"
	};
	if (typeof presets.list !== "function") return {
		available: false,
		presets: [],
		reason: "Agent preset 服务不可用（未提供 list()）：角色先按「继承 Lead 组合」运行；请确认宿主的 agentPreset 服务版本匹配后重试。"
	};
	let rows;
	try {
		rows = await presets.list();
	} catch (error) {
		return {
			available: false,
			presets: [],
			reason: `Agent preset 列表读取失败：${errorText(error)}；角色可先按「继承 Lead 组合」运行，修复 preset 声明后重启 DSH 再试。`
		};
	}
	if (!Array.isArray(rows)) return {
		available: false,
		presets: [],
		reason: "Agent preset 服务返回了非数组结果：按「继承 Lead 组合」降级；稍后重试或重启 DSH。"
	};
	const list = [];
	for (const row of rows) {
		const entry = row;
		if (typeof entry?.id !== "string" || entry.id === "") continue;
		list.push({
			id: entry.id,
			...typeof entry.name === "string" ? { name: entry.name } : {},
			...typeof entry.description === "string" ? { description: entry.description } : {},
			...typeof entry.broken === "string" ? { broken: entry.broken } : {}
		});
	}
	return {
		available: true,
		presets: list
	};
}
/** 业务错误的 state 段：库通常健康；读不出来退回静态文案（不让 state 段把 400 变成崩溃） */
function safeLibraryState() {
	try {
		const roles = listRoles(openDb());
		const names = roles.map((role) => role.name).join("、");
		return `当前共 ${roles.length} 个角色${names === "" ? "" : `（${names}）`}、${countTeams(openDb())} 个预分组。`;
	} catch {
		return "数据库暂不可读，无法给出当前角色库状态。";
	}
}
/** roleIds 无效时的 state 段：直接给出可用 id，照着改就能过 */
function safeValidRolesState() {
	try {
		const roles = listRoles(openDb());
		if (roles.length === 0) return "当前没有任何角色：先 POST /teamagents/roles 创建角色，再在预分组里引用 roleIds。";
		return `当前有效角色：${roles.map((role) => `${role.name}（${role.id}）`).join("、")}。`;
	} catch {
		return "数据库暂不可读，无法列出有效角色 id。";
	}
}
/** 错误统一出口：业务错误 → 400/404 三段式；库故障 → 丢弃连接回 503 三段式 */
function sendFailure(res, error) {
	if (error instanceof BadRequestError) {
		sendError(res, 400, error.summary, error.hint, "请求未被处理，数据未改动。");
		return;
	}
	if (error instanceof NotFoundError) {
		if (error.kind === "room") {
			sendError(res, 404, `会话 ${error.id} 未开启 TeamAgents 群聊`, `群消息只在已开启的房间会话上可读；GET /teamagents/sessions/${error.id} 确认状态，或 POST /teamagents/sessions/${error.id}/enable 开启后再拉取。`, roomErrorState("room-not-enabled", error.id));
			return;
		}
		if (error.kind === "member") {
			sendError(res, 404, `名册里没有成员 roleId「${error.id}」`, "GET /teamagents/sessions/:sessionId 的 roster 取成员的 roleId 后再操作（成员栏停止按钮传的就是它）。", "请求未被处理，数据未改动；成员 roleId 以 GET /teamagents/sessions/:sessionId 的 roster 为准。");
			return;
		}
		const label = error.kind === "role" ? "角色" : "预分组";
		const list = error.kind === "role" ? "roles" : "teams";
		sendError(res, 404, `${label} ${error.id} 不存在`, `它可能已被删除；GET /teamagents/${list} 查看当前列表后再操作。`, safeLibraryState());
		return;
	}
	if (error instanceof FieldValidationError) {
		sendError(res, 400, error.issue.summary, error.issue.hint, safeLibraryState());
		return;
	}
	if (error instanceof DuplicateRoleNameError) {
		sendError(res, 400, `角色名「${error.requested}」与已有角色「${error.existing}」重名（角色名不区分大小写）`, "换一个角色名，或用 PUT /teamagents/roles/<id> 直接修改那个既有角色。", safeLibraryState());
		return;
	}
	if (error instanceof UnknownRoleIdsError) {
		sendError(res, 400, error.message, "先 GET /teamagents/roles 查看有效角色 id，再按期望的成员顺序提交 roleIds。", safeValidRolesState());
		return;
	}
	if (error instanceof RoomError) {
		const parts = describeRoomError(error);
		sendError(res, 400, parts.summary, parts.hint, parts.state);
		return;
	}
	if (error instanceof InterruptError) {
		const parts = describeInterruptError(error);
		sendError(res, 400, parts.summary, parts.hint, parts.state);
		return;
	}
	if (error instanceof SessionCheckUnavailableError) {
		sendError(res, 503, "TeamAgents 无法核验会话状态", "稍后重试；若持续失败，说明宿主的 sessionQuery 服务不可用，重启 DSH 后再开启群聊。", `原因：${errorText(error.cause)}`);
		return;
	}
	if (error instanceof DatabaseUnavailableError) {
		const diagnosis = describeOpenError(error.cause);
		closeDatabase();
		sendError(res, 503, "TeamAgents 数据库暂不可用", "稍后重试；若持续失败，检查数据目录权限或升级 TeamAgents 插件后重启 DSH。", diagnosis);
		return;
	}
	closeDatabase();
	sendError(res, 500, "TeamAgents 路由内部错误", "这是插件缺陷，不是请求姿势问题；重试无效请反馈给插件维护者。", errorText(error));
}
function errorText(error) {
	if (error instanceof Error) return error.message;
	return String(error);
}
async function readJsonBody(req) {
	const chunks = [];
	let size = 0;
	for await (const chunk of req) {
		const buffer = chunk;
		size += buffer.length;
		if (size > 2097152) throw new BadRequestError("请求体过大（上限 2 MiB）", "角色/预分组的配置都很小；若贴了超长提示词，拆短后重试。");
		chunks.push(buffer);
	}
	const text = Buffer.concat(chunks).toString("utf8").trim();
	if (text === "") return {};
	try {
		return JSON.parse(text);
	} catch {
		throw new BadRequestError("请求体不是合法 JSON", "请求体必须是一个 JSON 对象，例如 {\"name\":\"Reviewer\"}。");
	}
}
function methodNotAllowed(res, allowed) {
	sendError(res, 405, `不支持的方法（该端点允许：${allowed}）`, `改用 ${allowed} 里的方法访问这个端点。`, "请求未被处理，数据未改动。");
}
function sendNotFound(res, pathname) {
	sendError(res, 404, `未知路由 ${pathname}`, "可用路由：/teamagents/state、/teamagents/models、/teamagents/presets、/teamagents/roles[/:id]、/teamagents/teams[/:id]、/teamagents/sessions/:sessionId[/enable|/disable|/messages|/interrupt]。", "请求未被处理，数据未改动。");
}
function sendError(res, status, summary, hint, state) {
	send(res, status, { error: {
		summary,
		hint,
		state
	} });
}
function send(res, status, body) {
	res.statusCode = status;
	res.setHeader("content-type", "application/json; charset=utf-8");
	res.setHeader("cache-control", "no-store");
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
function setCorsHeaders(req, res) {
	res.setHeader("vary", "Origin");
	const origin = typeof req.headers.origin === "string" ? req.headers.origin : void 0;
	if (origin === void 0 || origin === "") return;
	let allow;
	if (origin === "null") allow = "null";
	else if (origin.startsWith("dsh-app://")) allow = origin;
	else {
		let originHost;
		try {
			originHost = new URL(origin).host;
		} catch {
			originHost = void 0;
		}
		const requestHost = req.headers.host;
		if (originHost !== void 0 && typeof requestHost === "string" && originHost === requestHost) allow = origin;
	}
	if (allow === void 0) return;
	res.setHeader("access-control-allow-origin", allow);
	res.setHeader("access-control-allow-methods", "GET, POST, PUT, DELETE, OPTIONS");
	res.setHeader("access-control-allow-headers", "accept, content-type");
	res.setHeader("access-control-max-age", "600");
}
//#endregion
export { apply, inject, replayAlignRooms };
