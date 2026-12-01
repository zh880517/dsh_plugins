import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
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
/** 实体 id 前缀：Host 生成 id 时拼接；Client 仅用于展示与格式校验 */
var ROLE_ID_PREFIX = "role-";
var TEAM_ID_PREFIX = "team-";
/** Host REST 路由前缀（不以 `/` 结尾，宿主按前缀路由匹配）；Client fetch 也用它拼路径 */
var ROUTE_PREFIX = "/teamagents";
/** 颜色 token 是否在 allowlist 内 */
function isRoleColor(value) {
	return ROLE_COLORS.includes(value);
}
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
		sort: readSort(object) ?? 0,
		enabled: readEnabled(object) ?? true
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
	const sort = readSort(object);
	if (sort !== void 0) patch.sort = sort;
	const enabled = readEnabled(object);
	if (enabled !== void 0) patch.enabled = enabled;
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
/** v1：M1 全量建表（roles/teams/team_members + 迁移记录表）。只追加，不改历史。 */
var MIGRATIONS = [`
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
  `];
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
var ROLE_COLUMNS = "id, name, description, prompt, provider, model, reasoning_effort, color, sort, enabled, created_at, updated_at";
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
		sort: row.sort,
		enabled: row.enabled === 1,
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
			sort: member.sort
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
	db.prepare(`INSERT INTO roles (${ROLE_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, fields.name, fields.description, fields.prompt, fields.provider, fields.model, fields.reasoningEffort, fields.color, fields.sort, fields.enabled ? 1 : 0, now, now);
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
	db.prepare(`UPDATE roles SET name = ?, description = ?, prompt = ?, provider = ?, model = ?, reasoning_effort = ?, color = ?, sort = ?, enabled = ?, updated_at = ? WHERE id = ?`).run(next.name, next.description, next.prompt, next.provider, next.model, next.reasoningEffort, next.color, next.sort, next.enabled ? 1 : 0, now, id);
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
	const members = db.prepare(`SELECT m.team_id, m.role_id, m.sort, r.name, r.description, r.color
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
function getTeam(db, id) {
	const base = db.prepare("SELECT id, name, description FROM teams WHERE id = ?").get(id);
	if (base === void 0) return void 0;
	return toTeam(base, db.prepare(`SELECT m.team_id, m.role_id, m.sort, r.name, r.description, r.color
       FROM team_members m JOIN roles r ON r.id = m.role_id
       WHERE m.team_id = ?
       ORDER BY m.sort ASC, m.role_id ASC`).all(id));
}
/** 校验 roleIds 全部存在（无效 id 汇总成 UnknownRoleIdsError） */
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
/** 数据目录（测试用 TEAMAGENTS_HOME 重定向；设计 §12） */
function teamagentsHome() {
	return process.env.TEAMAGENTS_HOME ?? join(homedir(), ".teamagents");
}
/** 数据库文件路径 */
function databasePath() {
	return join(teamagentsHome(), "teamagents.db");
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
* 懒打开数据库（唯一连接）：库不存在时自动建目录建表。HTTP 路由与 Agent 工具
* 共用这一条连接；路径变化（测试切 TEAMAGENTS_HOME）时先关旧连接再开新的。
* 打开/迁移失败：关掉半开连接后抛出，诊断文案用 describeOpenError。
*/
function openDatabase() {
	const file = databasePath();
	if (opened !== null && opened.path === file) return opened.db;
	closeDatabase();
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
	if (code === "SQLITE_CANTOPEN" || code === "EACCES" || code === "EPERM" || code === "EROFS") return `无法打开数据库 ${file}（${code}）：检查 ${teamagentsHome()} 目录权限后重试。`;
	return `打开数据库 ${file} 失败：${errorText$1(error)}`;
}
function errorText$1(error) {
	if (error instanceof Error) return error.message;
	return String(error);
}
//#endregion
//#region
var inject = ["webServer"];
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
/** 目标实体不存在（路由层转 404 三段式） */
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
/** 打开数据库，失败归一成 DatabaseUnavailableError（503 分支） */
function openDb() {
	try {
		return openDatabase();
	} catch (error) {
		throw new DatabaseUnavailableError(error);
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
			closeDatabase();
		};
	});
}
async function handleRequest(req, res) {
	try {
		const url = new URL(req.url ?? "/", "http://127.0.0.1");
		const method = req.method ?? "GET";
		if (method === "OPTIONS") {
			res.statusCode = 204;
			setCorsHeaders(res);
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
		if (head === "roles") {
			if (parts.length === 1) {
				if (method === "GET") {
					send(res, 200, { roles: listRoles(openDb()) });
					return;
				}
				if (method === "POST") {
					send(res, 200, { role: createRole(openDb(), await readJsonBody(req), idGen) });
					return;
				}
				return methodNotAllowed(res, "GET, POST");
			}
			if (parts.length === 2) {
				const id = decodeSegment(parts[1]);
				if (method === "PUT") {
					const role = updateRole(openDb(), id, await readJsonBody(req), idGen);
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
					send(res, 200, { team: createTeam(openDb(), await readJsonBody(req), idGen) });
					return;
				}
				return methodNotAllowed(res, "GET, POST");
			}
			if (parts.length === 2) {
				const id = decodeSegment(parts[1]);
				if (method === "PUT") {
					const team = updateTeam(openDb(), id, await readJsonBody(req), idGen);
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
		sendNotFound(res, url.pathname);
	} catch (error) {
		sendFailure(res, error);
	}
}
/** '/teamagents/roles/x' → ['roles','x']；'/teamagents' 与尾斜杠 → []；空段忽略 */
function routeParts(pathname) {
	return pathname.slice(ROUTE_PREFIX.length).split("/").filter((part) => part !== "");
}
function decodeSegment(raw) {
	try {
		return decodeURIComponent(raw);
	} catch {
		return raw;
	}
}
/** GET /teamagents/state：诊断（available/reason/db.version）+ 计数 */
function buildState() {
	try {
		const db = openDatabase();
		return {
			available: true,
			counts: {
				roles: countRoles(db),
				teams: countTeams(db)
			},
			db: { version: db.userVersion() },
			reason: null
		};
	} catch (error) {
		closeDatabase();
		return {
			available: false,
			counts: {
				roles: 0,
				teams: 0
			},
			db: { version: null },
			reason: describeOpenError(error)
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
	if (error instanceof DatabaseUnavailableError) {
		closeDatabase();
		sendError(res, 503, "TeamAgents 数据库暂不可用", "稍后重试；若持续失败，检查数据目录权限或升级 TeamAgents 插件后重启 DSH。", describeOpenError(error.cause));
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
	sendError(res, 404, `未知路由 ${pathname}`, "可用路由：/teamagents/state、/teamagents/models、/teamagents/roles[/:id]、/teamagents/teams[/:id]。", "请求未被处理，数据未改动。");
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
	setCorsHeaders(res);
	res.end(JSON.stringify(body));
}
/**
* 只读本地配置数据的跨源放行：页面可能来自 `dsh web`（同源，无需 CORS），也可能来自
* 桌面壳的 file:// 渲染器（源为 null），后者必须显式允许（与 aiworkflow/kinemesh 同款）。
*/
function setCorsHeaders(res) {
	res.setHeader("access-control-allow-origin", "*");
	res.setHeader("access-control-allow-methods", "GET, POST, PUT, DELETE, OPTIONS");
	res.setHeader("access-control-allow-headers", "accept, content-type");
	res.setHeader("access-control-max-age", "600");
}
//#endregion
export { apply, inject };
