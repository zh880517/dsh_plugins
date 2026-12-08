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
function fail$1(field, summary, hint) {
	throw new FieldValidationError({
		field,
		summary,
		hint
	});
}
/** 请求体必须是 JSON 对象（空体已在上游归一成 {}） */
function asObject(body) {
	if (body === null || typeof body !== "object" || Array.isArray(body)) fail$1("body", "请求体不是 JSON 对象", "请求体必须是一个 JSON 对象，例如 {\"name\":\"Reviewer\"}；数组、字符串、数字都会被拒绝。");
	return body;
}
/** 可选文本字段：字符串；null 视为「置空」，归一成 ''（description/prompt/provider 等） */
function readText(object, field) {
	if (!Object.hasOwn(object, field)) return void 0;
	const value = object[field];
	if (value === null) return "";
	if (typeof value !== "string") fail$1(field, `字段 ${field} 必须是字符串`, `把 ${field} 改成字符串；可选字段传 null 或直接省略都表示置空。`);
	return value;
}
/** 角色名：非空、不含任何空白字符（@ 文本解析按空白切段，设计 §4.1/§9.2） */
function readRoleName(object) {
	if (!Object.hasOwn(object, "name")) return void 0;
	const value = object.name;
	if (value === null || typeof value !== "string") fail$1("name", "角色名（name）必须是字符串", "name 传字符串，例如 \"Reviewer\"；不需要改名字就别带这个字段。");
	if (value === "") fail$1("name", "角色名（name）不能为空", "name 必须是非空字符串。");
	if (/\s/.test(value)) fail$1("name", `角色名「${value}」含空白字符（空格/全角空格/Tab/换行等）`, "角色名用于群里 @ 提及，@ 解析按空白切段，含空白的名字无法被精确 @；请改用不含任何空白的名字（中英文、数字、连字符都可以）。");
	return value;
}
/** 颜色 token：必须在 allowlist 内；null = 恢复缺省 */
function readColor(object) {
	if (!Object.hasOwn(object, "color")) return void 0;
	const value = object.color;
	if (value === null) return DEFAULT_ROLE_COLOR;
	if (typeof value !== "string") fail$1("color", "颜色（color）必须是字符串", `color 传 token 字符串（可用值：${ROLE_COLORS.join("、")}）。`);
	if (!isRoleColor(value)) fail$1("color", `颜色 token「${value}」不在允许列表内`, `color 只能取这些 token：${ROLE_COLORS.join("、")}；省略该字段则用缺省 ${DEFAULT_ROLE_COLOR}。`);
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
	if (typeof value !== "string") fail$1("avatar", "头像（avatar）必须是字符串", `avatar 传内置头像 id（可用值：${ROLE_AVATARS.join("、")}）；空串表示自动（按角色名散列），省略 = 创建时自动、更新时不改。`);
	if (value !== "" && !isRoleAvatar(value)) fail$1("avatar", `头像 id「${value}」不在允许列表内`, `avatar 只能取这些内置头像：${ROLE_AVATARS.join("、")}；空串表示自动（客户端按角色名稳定散列取一个头像）。`);
	return value;
}
/** 排序值：整数 */
function readSort(object) {
	if (!Object.hasOwn(object, "sort")) return void 0;
	const value = object.sort;
	if (typeof value !== "number" || !Number.isInteger(value)) fail$1("sort", "排序值（sort）必须是整数", "sort 传整数（缺省 0），例如 10；小数、字符串会被拒绝。");
	return value;
}
/** 停用开关：布尔 */
function readEnabled(object) {
	if (!Object.hasOwn(object, "enabled")) return void 0;
	const value = object.enabled;
	if (typeof value !== "boolean") fail$1("enabled", "开关（enabled）必须是布尔值", "enabled 传 true/false（缺省 true）。");
	return value;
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
	if (typeof value !== "string") fail$1("agentPreset", "字段 agentPreset 必须是字符串", "agentPreset 传 Agent preset id（空串 = 继承 Lead 组合）；创建时省略 = 继承 Lead，更新时省略 = 不改。可用 preset 见 GET /teamagents/presets。");
	if (value !== "" && !AGENT_PRESET_PATTERN.test(value)) fail$1("agentPreset", `Agent preset id「${value}」格式不合法（须小写字母/数字开头，只含 a-z 0-9 . _ -，最长 64 字符）`, "agentPreset 传 preset id 原文（例如 \"cordis\"）；不要带空白、路径分隔符或大写。留空字符串表示继承 Lead 组合；可用值先用 GET /teamagents/presets 查。");
	return value;
}
/**
* POST /teamagents/roles 的请求体 → 全量字段（缺省补默认）。
* name 必填；其余可省略。
*/
function readRoleInput(body) {
	const object = asObject(body);
	const name = readRoleName(object);
	if (name === void 0) fail$1("name", "缺少角色名（name）", "POST /teamagents/roles 的请求体必须带非空 name 字段，例如 {\"name\":\"Reviewer\"}。");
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
	const agentPreset = readAgentPreset(object);
	if (agentPreset !== void 0) patch.agentPreset = agentPreset;
	return patch;
}
/** 分组名：必填非空，但允许空白与重名（分组名不参与 @ 解析） */
function readTeamName(object) {
	if (!Object.hasOwn(object, "name")) return void 0;
	const value = object.name;
	if (value === null || typeof value !== "string") fail$1("name", "分组名（name）必须是字符串", "name 传字符串，例如 \"评审组\"；不需要改名字就别带这个字段。");
	if (value.trim() === "") fail$1("name", "分组名（name）不能为空", "name 必须是非空字符串（分组名可以含空格、可以重名）。");
	return value;
}
/**
* 分组级团队约定上限（M16 / D71，设计 §26.3）：字符数（`trim()` 后计），超限三段式拒绝。
* 这份文本会在开房时快照进房间、注入 Lead 与**每个成员**的章程，直接占上下文预算。
*/
var TEAM_PROMPT_MAX = 4e3;
/**
* 团队约定（M16 / D71）：字符串；`null` = 置空（归一 `''`）；长度按 `trim()` 后计、≤4000。
* 落库值也取 `trim()` 后的文本——上限不能被首尾空白绕过，同时段内换行原样保留
* （只削首尾，不动内部换行）。纯空白因此归一成 `''`（= 无约定，章程零注入）。
*/
function readTeamPrompt(object) {
	if (!Object.hasOwn(object, "prompt")) return void 0;
	const value = object.prompt;
	if (value === null) return "";
	if (typeof value !== "string") fail$1("prompt", "团队约定（prompt）必须是字符串", "prompt 传团队约定全文（多行文本，换行会原样保留）；空串或 null = 无团队约定（不注入任何章程）；创建时省略 = 空约定，更新时省略 = 不改。");
	const text = value.trim();
	if (text.length > 4e3) fail$1("prompt", `团队约定超长（${text.length} 字符 > ${TEAM_PROMPT_MAX}）`, `prompt 控制在 ${TEAM_PROMPT_MAX} 字符以内（开房时会快照进房间、注入 Lead 与每个成员的章程，占上下文预算）；更长的材料放文档或产物文件，在约定里写路径。`);
	return text;
}
/** 成员清单：字符串数组、有序即排序、不得重复；null = 清空成员 */
function readRoleIds(object) {
	if (!Object.hasOwn(object, "roleIds")) return void 0;
	const value = object.roleIds;
	if (value === null) return [];
	if (!Array.isArray(value)) fail$1("roleIds", "roleIds 必须是字符串数组", "roleIds 传角色 id 的有序数组（数组顺序就是成员顺序），例如 [\"role-a\",\"role-b\"]；不需要成员就传 [] 或省略。");
	for (const item of value) if (typeof item !== "string" || item === "") fail$1("roleIds", "roleIds 里混入了非字符串项", "数组每一项都必须是角色 id 字符串；有效 id 先用 GET /teamagents/roles 查。");
	const seen = /* @__PURE__ */ new Set();
	for (const id of value) {
		if (seen.has(id)) fail$1("roleIds", `roleIds 含重复项：${id}`, "同一个角色在一个分组里只能出现一次；去掉重复 id 后按期望顺序重排提交。");
		seen.add(id);
	}
	return [...value];
}
/**
* members 元素（M13 / D60；M24 / D80 起是会话策略的**唯一**入口）：`{ roleId, lifecycle? }` 形状。
* `roleId` 非空字符串、数组内去重保序（数组顺序即成员顺序）；`lifecycle` 省略 = `''`（未覆盖，
* 按常驻生效），出现时只认 `'' | 'task' | 'resident'` 三态，其它值（含 null）一律拒绝。
*/
function readMembers(object) {
	if (!Object.hasOwn(object, "members")) return void 0;
	const value = object.members;
	if (value === null) return [];
	if (!Array.isArray(value)) fail$1("members", "members 必须是对象数组", "members 传 [{roleId, lifecycle?}] 有序数组（数组顺序就是成员顺序），例如 [{\"roleId\":\"role-…\",\"lifecycle\":\"task\"},{\"roleId\":\"role-…\"}]；不需要成员就传 [] 或省略。");
	const seen = /* @__PURE__ */ new Set();
	return value.map((item, index) => {
		const field = `members[${index}]`;
		if (item === null || typeof item !== "object" || Array.isArray(item)) fail$1(field, `members 第 ${index + 1} 项不是对象`, "每一项都必须是 { roleId, lifecycle? } 形状的对象，例如 {\"roleId\":\"role-…\",\"lifecycle\":\"task\"}；只做选择/排序（不改已有会话策略）时用 roleIds 更省事。");
		const entry = item;
		const roleId = entry.roleId;
		if (typeof roleId !== "string" || roleId === "") fail$1(`${field}.roleId`, `members 第 ${index + 1} 项缺少角色 id（roleId）`, "members 每一项都必须带非空的 roleId 字符串（有效 id 先用 GET /teamagents/roles 或 action:list 查）。");
		if (seen.has(roleId)) fail$1(`${field}.roleId`, `members 含重复角色：${roleId}`, "同一个角色在一个分组里只能出现一次；去掉重复项后按期望顺序重排提交。");
		seen.add(roleId);
		let lifecycle = "";
		if (Object.hasOwn(entry, "lifecycle")) {
			const raw = entry.lifecycle;
			if (raw !== "" && raw !== "task" && raw !== "resident") fail$1(`${field}.lifecycle`, `members 第 ${index + 1} 项的 lifecycle 不合法（收到 ${JSON.stringify(raw)}）`, "lifecycle 三态：省略或 \"\" = 常驻（缺省）；\"task\" = 单任务（本轮任务内复用会话，本轮结束退场）；\"resident\" = 常驻（跨轮复用）。");
			lifecycle = raw;
		}
		return {
			roleId,
			lifecycle
		};
	});
}
function readTeamMemberSource(object) {
	const hasMembers = Object.hasOwn(object, "members");
	const hasRoleIds = Object.hasOwn(object, "roleIds");
	if (hasMembers && hasRoleIds) fail$1("members", "members 与 roleIds 不能同时提供", "团队输入二选一：需要显式设置/清空会话策略时用 members（[{\"roleId\":\"role-…\",\"lifecycle\":\"task\"}]），只做选择/排序时用 roleIds（不改已有会话策略）；两者不能同时出现。");
	if (hasMembers) return {
		kind: "members",
		members: readMembers(object) ?? []
	};
	const roleIds = readRoleIds(object);
	return roleIds === void 0 ? void 0 : {
		kind: "roleIds",
		roleIds
	};
}
/**
* 分组流程声明（M26 / D82）：`{ roles: string[], requireReview?: boolean }`。
* - 省略字段 → undefined（不改）；`null` → null（清空流程）；
* - `roles` 必须是 1–8 个**不重复的非空角色名**（角色名本身禁空白，见 readRoleName）；
* - `requireReview` 省略 = false（进入循环不需要方案审阅）。
*/
function readFlowTemplate(object) {
	if (!Object.hasOwn(object, "flowTemplate")) return void 0;
	const value = object.flowTemplate;
	if (value === null) return null;
	if (typeof value !== "object" || Array.isArray(value)) fail$1("flowTemplate", `flowTemplate 必须是对象或 null（收到 ${JSON.stringify(value)}）`, "flowTemplate 传 { roles: [\"方案细化\",\"代码开发\",\"代码审查\",\"测试\"], requireReview: true }；null 或省略表示无流程。");
	const raw = value;
	const rolesValue = raw.roles;
	if (!Array.isArray(rolesValue)) fail$1("flowTemplate.roles", "flowTemplate.roles 必须是角色名数组", "例如 { roles: [\"方案细化\",\"代码开发\",\"代码审查\",\"测试\"] }；空数组 = 无流程。");
	const roles = [];
	for (const entry of rolesValue) {
		if (typeof entry !== "string" || entry === "") fail$1("flowTemplate.roles", `flowTemplate.roles 含非字符串或空串（收到 ${JSON.stringify(entry)}）`, "每个元素必须是名册里的角色名（非空字符串），不要传 role id。");
		if (/\s/.test(entry)) fail$1("flowTemplate.roles", `流程角色名「${entry}」含空白字符`, "角色名不含空白（@ 解析按空白切段）；直接写名册里的角色名。");
		if (roles.includes(entry)) fail$1("flowTemplate.roles", `流程角色「${entry}」重复`, "每个角色只在 roles 里出现一次；循环内同一角色可以承担多步，不需要重复声明。");
		roles.push(entry);
	}
	if (roles.length > 8) fail$1("flowTemplate.roles", `流程角色最多 8 个（收到 ${roles.length} 个）`, "流程只声明「哪些角色在循环里」；阶段顺序由 Lead 编排，不需要把每一步都列成角色。");
	const requireReview = raw.requireReview;
	if (requireReview !== void 0 && typeof requireReview !== "boolean") fail$1("flowTemplate.requireReview", "flowTemplate.requireReview 必须是布尔值", "true = 进入循环前必须有任务规划签发且未消费的方案审阅批准；false / 省略 = 不要求。");
	return roles.length === 0 ? null : {
		roles,
		requireReview: requireReview === true
	};
}
/** POST /teamagents/teams 的请求体 → 全量字段（name 必填，members 缺省 []） */
function readTeamInput(body) {
	const object = asObject(body);
	const name = readTeamName(object);
	if (name === void 0) fail$1("name", "缺少分组名（name）", "POST /teamagents/teams 的请求体必须带非空 name 字段，例如 {\"name\":\"评审组\"}。");
	const source = readTeamMemberSource(object);
	const members = source === void 0 ? [] : source.kind === "members" ? source.members : source.roleIds.map((roleId) => ({
		roleId,
		lifecycle: ""
	}));
	return {
		name,
		description: readText(object, "description") ?? "",
		prompt: readTeamPrompt(object) ?? "",
		flowTemplate: readFlowTemplate(object) ?? null,
		members
	};
}
/**
* PUT /teamagents/teams/:id 的请求体 → 只读出现的键。**保留来源**：`roleIds` 原样留在
* `patch.roleIds`（纯选择，db 层按 roleId 沿用既有覆盖），`members` 留在 `patch.members`
* （显式覆盖，全量替换）。
*/
function readTeamPatch(body) {
	const object = asObject(body);
	const patch = {};
	const name = readTeamName(object);
	if (name !== void 0) patch.name = name;
	const description = readText(object, "description");
	if (description !== void 0) patch.description = description;
	const prompt = readTeamPrompt(object);
	if (prompt !== void 0) patch.prompt = prompt;
	const flowTemplate = readFlowTemplate(object);
	if (flowTemplate !== void 0) patch.flowTemplate = flowTemplate;
	const source = readTeamMemberSource(object);
	if (source?.kind === "members") patch.members = source.members;
	else if (source?.kind === "roleIds") patch.roleIds = source.roleIds;
	return patch;
}
/**
* 复制请求体 → `{ sourceId, name? }`（设计 §25.2 / §25.3）。
* - `sourceId` 必填非空字符串（缺失/空串 → 400 三段式，hint 给取 id 的方式）；
* - `name` 省略 = 自动副本名；出现时按该实体的既有名字校验（角色名禁任何空白、分组名仅需
*   非空）后照办、不静默改名。**占用判定不在这里做**：角色由 roles.name NOCASE UNIQUE
*   在 DB 层兜住（重名 → 三段式拒绝）；分组名本来就不唯一（create/update 都允许重名），
*   复制态与常规 create 对齐——显式重名允许（M15 裁决 R1）。
*/
function readDuplicateInput(body, kind) {
	const object = asObject(body);
	const sourceId = object.sourceId;
	if (typeof sourceId !== "string" || sourceId.trim() === "") {
		const label = kind === "role" ? "角色" : "预分组";
		const example = kind === "role" ? "role-<uuid>" : "team-<uuid>";
		const list = kind === "role" ? "roles" : "teams";
		fail$1("sourceId", `缺少要复制的${label} id（sourceId）`, `请求体必须带 sourceId（源${label} id，形如 ${example}）：先 GET /teamagents/${list} 或 action:list 取 id；name 可选，省略则自动加 -副本 后缀。`);
	}
	const name = kind === "role" ? readRoleName(object) : readTeamName(object);
	return name === void 0 ? { sourceId } : {
		sourceId,
		name
	};
}
/**
* POST /teamagents/sessions/:id/enable 的请求体 → 恰好一种选组方式。
* 手选模式 roleIds 至少一个（空分组无法建群；预分组模式下的空名册由 db 层按「分组无效」拒绝）。
*/
function readRoomEnableInput(body) {
	const object = asObject(body);
	const hasTeamId = Object.hasOwn(object, "teamId");
	const hasRoleIds = Object.hasOwn(object, "roleIds");
	if (hasTeamId && hasRoleIds) fail$1("body", "teamId 与 roleIds 不能同时提供", "开启请求体二选一：{\"teamId\":\"team-…\"} 按预分组开启，或 {\"roleIds\":[\"role-…\", …]} 手选角色开启。");
	if (!hasTeamId && !hasRoleIds) fail$1("body", "缺少选组方式（teamId 或 roleIds）", "开启请求体必须带 teamId（预分组 id，GET /teamagents/teams 查询）或 roleIds（角色 id 有序数组，GET /teamagents/roles 查询），两者恰好其一。");
	if (hasTeamId) {
		const value = object.teamId;
		if (typeof value !== "string" || value.trim() === "") fail$1("teamId", "teamId 必须是非空字符串", "teamId 传预分组 id；可用 id 先用 GET /teamagents/teams 查。");
		const flow = object.flow;
		if (flow !== void 0 && typeof flow !== "boolean") fail$1("flow", "flow 必须是布尔值", "flow=true（缺省）按分组流程声明启用开发循环；flow=false 只建群不启用流程（模板仍留在分组里）。");
		return {
			teamId: value,
			...flow === void 0 ? {} : { flow }
		};
	}
	const roleIds = readRoleIds(object);
	if (roleIds === void 0 || roleIds.length === 0) fail$1("roleIds", "roleIds 必须是非空的角色 id 数组", "手选角色开启至少要选一个角色：GET /teamagents/roles 查看有效 id 后，按期望的成员顺序提交 roleIds。");
	return { roleIds };
}
/** 任务详情字符上限（简报预算：detail ≤ 30 行且 ≤ 4000 字符） */
var PIPELINE_DETAIL_MAX = 4e3;
/** 阶段 id 格式：小写字母开头，后续小写字母/数字/下划线，最长 16 字符 */
var PIPELINE_STAGE_ID_PATTERN = /^[a-z][a-z0-9_]{0,15}$/;
/** 文本行数（空串 = 0 行；末行换行符不算新行） */
function lineCount(text) {
	if (text === "") return 0;
	const lines = text.split(/\r\n|\r|\n/);
	if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
	return lines.length;
}
/** 单个阶段输入 → 归一化阶段（id 正则/唯一在 readPipelineStages 里统一检查） */
function readPipelineStage(object, field) {
	const id = object.id;
	if (typeof id !== "string" || !PIPELINE_STAGE_ID_PATTERN.test(id)) fail$1(`${field}.id`, `阶段 id 不合法（收到 ${JSON.stringify(id)}）`, "阶段 id 必须匹配 ^[a-z][a-z0-9_]{0,15}$：小写字母开头，只能含小写字母/数字/下划线，最长 16 字符（例如 dev、review_2）。");
	const kind = object.kind;
	if (kind !== "work" && kind !== "gate") fail$1(`${field}.kind`, `阶段「${id}」的 kind 必须是 work 或 gate（收到 ${JSON.stringify(kind)}）`, "kind 传 \"work\"（执行段，Agent 完成即过）或 \"gate\"（门禁段，按末行 PIPELINE_VERDICT 判定）。");
	const role = object.role;
	if (typeof role !== "string" || role.trim() === "") fail$1(`${field}.role`, `阶段「${id}」缺少角色名（role）`, "stage.role 传名册里的角色名（不区分大小写）；teamagents_roster 可查看名册。角色的会话策略由其生命周期决定：task＝每阶段新会话、resident＝粘滞复用。");
	let failTo;
	if (Object.hasOwn(object, "failTo") && object.failTo !== null) {
		const value = object.failTo;
		if (typeof value !== "string") fail$1(`${field}.failTo`, `阶段「${id}」的 failTo 必须是字符串`, "failTo 传已声明的 work 段 id（省略 = 回退到首个 work 段）；不要传 null 以外的非字符串值。");
		failTo = value;
	}
	return failTo === void 0 ? {
		id,
		role: role.trim(),
		kind
	} : {
		id,
		role: role.trim(),
		kind,
		failTo
	};
}
/** stages[]：1–6 段、id 正则且唯一、role 必须在名册（大小写不敏感）、首段 work、failTo 指向 work 段 */
function readPipelineStages(object, rosterNames) {
	if (!Object.hasOwn(object, "stages")) fail$1("stages", "缺少 stages（流水线阶段定义）", "stages 传 1–6 段的有序数组，例如 [{id:\"dev\",role:\"开发者\",kind:\"work\"},{id:\"review\",role:\"评审者\",kind:\"gate\",failTo:\"dev\"}]；首段必须是 work。");
	const value = object.stages;
	if (!Array.isArray(value)) fail$1("stages", "stages 必须是数组", "stages 传阶段定义数组（有序即执行顺序），首段必须是 work，共 1–6 段。");
	if (value.length === 0 || value.length > 6) fail$1("stages", `stages 必须包含 1–6 段（收到 ${value.length} 段）`, `把阶段数控制在 1–6 之间；典型流水线 dev → review → test → push → deploy 共 5 段。`);
	const rosterByLower = /* @__PURE__ */ new Map();
	for (const name of rosterNames) rosterByLower.set(name.trim().toLowerCase(), name.trim());
	const stages = [];
	const seen = /* @__PURE__ */ new Set();
	value.forEach((item, index) => {
		const field = `stages[${index}]`;
		if (item === null || typeof item !== "object" || Array.isArray(item)) fail$1(field, `阶段 ${index + 1} 不是 JSON 对象`, "stages 的每一项都必须是 { id, role, kind, failTo? } 形状的对象。");
		const stage = readPipelineStage(item, field);
		if (seen.has(stage.id)) fail$1(`${field}.id`, `阶段 id「${stage.id}」重复`, "同一流水线内阶段 id 必须唯一；给重复的段换一个 id（例如 dev_2）。");
		seen.add(stage.id);
		const canonical = rosterByLower.get(stage.role.toLowerCase());
		if (canonical === void 0) fail$1(`${field}.role`, `名册里没有阶段角色「${stage.role}」`, "把 stages[].role 改成名册里的角色名（不区分大小写）；teamagents_roster 可查看名册。任意生命周期的角色都可以引用：task＝每阶段新会话、resident＝粘滞复用。");
		stages.push({
			...stage,
			role: canonical
		});
	});
	if (stages[0].kind !== "work") fail$1("stages[0].kind", `首段必须是 work（收到 ${stages[0].kind}）`, "把第一个阶段改成 work（执行段）；gate 门禁段只能出现在 work 之后，且 failTo 必须指向已声明的 work 段。");
	stages.forEach((stage, index) => {
		if (stage.failTo === void 0) return;
		const target = stages.find((candidate) => candidate.id === stage.failTo);
		if (target === void 0) fail$1(`stages[${index}].failTo`, `阶段「${stage.id}」的 failTo「${stage.failTo}」未在 stages 中声明`, "failTo 必须指向本流水线已声明的阶段 id；省略 failTo = 回退到首个 work 段。");
		if (target.kind !== "work") fail$1(`stages[${index}].failTo`, `阶段「${stage.id}」的 failTo「${stage.failTo}」不是 work 段（是 ${target.kind}）`, "failTo 只能指向 work 执行段（防 gate→gate 死循环）；把回退目标改成 work 段 id，或省略 failTo 用首个 work 段。");
	});
	return stages;
}
/** tasks[]：1–50 条；title 非空 ≤80 字符；detail ≤4000 字符且 ≤30 行 */
function readPipelineTasks(object) {
	if (!Object.hasOwn(object, "tasks")) fail$1("tasks", "缺少 tasks（任务清单）", "tasks 传 1–50 条任务，例如 [{title:\"实现登录接口\",detail:\"验收口径……\"}]；首条会立即激活。");
	const value = object.tasks;
	if (!Array.isArray(value)) fail$1("tasks", "tasks 必须是数组", "tasks 传任务对象数组，按数组顺序执行（seq 1 起）。");
	if (value.length === 0 || value.length > 50) fail$1("tasks", `tasks 必须包含 1–50 条任务（收到 ${value.length} 条）`, `一次最多声明 50 条任务；任务更多时拆成多批（teardown 后重建）。`);
	return value.map((item, index) => {
		const field = `tasks[${index}]`;
		if (item === null || typeof item !== "object" || Array.isArray(item)) fail$1(field, `任务 ${index + 1} 不是 JSON 对象`, "tasks 的每一项都必须是 { title, detail? } 形状的对象。");
		const task = item;
		const title = task.title;
		if (typeof title !== "string" || title.trim() === "") fail$1(`${field}.title`, `任务 ${index + 1} 的标题（title）不能为空`, "title 传非空字符串（≤80 字符），它是进度条与简报里显示的任务名。");
		if (title.length > 80) fail$1(`${field}.title`, `任务 ${index + 1} 的标题超长（${title.length} 字符 > 80）`, `title 控制在 80 字符以内（它进进度条与阶段简报，只占 1 行）；细节写进 detail。`);
		let detail = "";
		if (Object.hasOwn(task, "detail") && task.detail !== null) {
			if (typeof task.detail !== "string") fail$1(`${field}.detail`, `任务 ${index + 1} 的 detail 必须是字符串`, "detail 传任务详情/验收口径文本；省略或 null = 无详情。");
			detail = task.detail;
		}
		if (detail.length > 4e3) fail$1(`${field}.detail`, `任务 ${index + 1} 的 detail 超长（${detail.length} 字符 > ${PIPELINE_DETAIL_MAX}）`, `detail 控制在 ${PIPELINE_DETAIL_MAX} 字符以内；更长的材料放产物文件，在 detail 里写路径。`);
		const lines = lineCount(detail);
		if (lines > 30) fail$1(`${field}.detail`, `任务 ${index + 1} 的 detail 超行（${lines} 行 > 30 行）`, `detail 控制在 30 行以内（每阶段简报的注入预算）；更长的材料放产物文件，在 detail 里写路径。`);
		return {
			title,
			detail
		};
	});
}
/** autoAdvance：布尔，缺省 true（自动推进；false = manual 模式，Lead 用 advance 驱动） */
function readAutoAdvance(object) {
	if (!Object.hasOwn(object, "autoAdvance") || object.autoAdvance === null) return true;
	const value = object.autoAdvance;
	if (typeof value !== "boolean") fail$1("autoAdvance", "autoAdvance 必须是布尔值", "autoAdvance 传 true（自动推进，缺省）或 false（manual 模式，阶段由 Lead 用 pipeline_control advance 驱动）。");
	return value;
}
/** maxAttempts：整数 1–5，缺省 3（重做轮数上限，设计 §22.7 / D49） */
function readMaxAttempts(object) {
	if (!Object.hasOwn(object, "maxAttempts") || object.maxAttempts === null) return 3;
	const value = object.maxAttempts;
	if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 5) fail$1("maxAttempts", `maxAttempts 必须是 1–5 的整数（收到 ${JSON.stringify(value)}）`, `maxAttempts 传 1–5 的整数（缺省 3）：门禁判 fail 后回退重做的轮数上限。`);
	return value;
}
/**
* `teamagents_pipeline_create` 的请求体 → 收敛后的全量输入（缺省补真值）。
* `rosterNames` = 房间成员快照的角色名清单（大小写不敏感匹配；stages[].role 归一成快照里的
* 规范写法）。D57：**不校验生命周期**——task / resident 角色都可以被阶段引用。
*/
function readPipelineCreateInput(body, rosterNames) {
	const object = asObject(body);
	if (!Array.isArray(rosterNames) || rosterNames.length === 0) fail$1("roster", "房间名册为空，无法校验阶段角色", "流水线只能在已开启且名册非空的 TeamAgents 房间里声明；先 enable 房间并配置角色。");
	return {
		stages: readPipelineStages(object, rosterNames),
		tasks: readPipelineTasks(object),
		autoAdvance: readAutoAdvance(object),
		maxAttempts: readMaxAttempts(object)
	};
}
/**
* rooms.pipeline 列 JSON → 流水线定义（M12 读路径的降级边界）：
* - NULL / 空串 / 坏 JSON / 形态不对 → `null`（按「未声明流水线」处理，读路径不崩）；
* - 缺失字段回填缺省：`autoAdvance=true`、`maxAttempts=3`、`kind` 缺省 `work`；
* - stages 里的畸形项（非对象 / id 或 role 非空串）按条跳过；过滤后为空 → `null`。
* 写路径（create 工具）已由 readPipelineCreateInput 校验，这里的容错只服务历史脏数据。
*/
function parsePipelineDefinition(raw) {
	if (raw === null || raw === void 0 || raw === "") return null;
	let parsed;
	try {
		parsed = JSON.parse(raw);
	} catch {
		return null;
	}
	if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return null;
	const object = parsed;
	if (!Array.isArray(object.stages)) return null;
	const stages = [];
	for (const item of object.stages) {
		if (item === null || typeof item !== "object" || Array.isArray(item)) continue;
		const stage = item;
		const id = typeof stage.id === "string" ? stage.id : "";
		const role = typeof stage.role === "string" ? stage.role : "";
		if (id === "" || role === "") continue;
		const kind = stage.kind === "gate" ? "gate" : "work";
		const failTo = typeof stage.failTo === "string" && stage.failTo !== "" ? stage.failTo : void 0;
		stages.push(failTo === void 0 ? {
			id,
			role,
			kind
		} : {
			id,
			role,
			kind,
			failTo
		});
	}
	if (stages.length === 0) return null;
	const autoAdvance = typeof object.autoAdvance === "boolean" ? object.autoAdvance : true;
	const rawMax = object.maxAttempts;
	return {
		stages,
		autoAdvance,
		maxAttempts: typeof rawMax === "number" && Number.isInteger(rawMax) && rawMax >= 1 && rawMax <= 5 ? rawMax : 3
	};
}
/** 流水线定义 → rooms.pipeline 列 JSON（camelCase 键；failTo 缺省时省略） */
function serializePipelineDefinition(definition) {
	return JSON.stringify({
		stages: definition.stages.map((stage) => stage.failTo === void 0 ? {
			id: stage.id,
			role: stage.role,
			kind: stage.kind
		} : {
			id: stage.id,
			role: stage.role,
			kind: stage.kind,
			failTo: stage.failTo
		}),
		autoAdvance: definition.autoAdvance,
		maxAttempts: definition.maxAttempts
	});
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
var ROLE_COLUMNS = "id, name, description, prompt, provider, model, reasoning_effort, color, sort, enabled, created_at, updated_at, agent_preset, avatar";
/** `team_members.lifecycle` 原始值 → 覆盖值：只认两个生命周期字面量，其它（脏数据）按未覆盖 */
function toLifecycleOverride(raw) {
	return raw === "task" || raw === "resident" ? raw : "";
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
		agentPreset: row.agent_preset,
		createdAt: row.created_at,
		updatedAt: row.updated_at
	};
}
/** `teams.flow_template` 原始值 → 模板：空串 / 坏 JSON / roles 空 → null（读路径不崩） */
function parseFlowTemplate(raw) {
	if (raw === "") return null;
	try {
		const parsed = JSON.parse(raw);
		const roles = Array.isArray(parsed.roles) ? parsed.roles.filter((role) => typeof role === "string" && role !== "") : [];
		if (roles.length === 0) return null;
		return {
			roles,
			requireReview: parsed.requireReview === true
		};
	} catch {
		return null;
	}
}
/** 模板 → 库列：null / 空 roles 一律 `''`（无流程） */
function serializeFlowTemplate(template) {
	if (template === null || template.roles.length === 0) return "";
	return JSON.stringify({
		roles: template.roles,
		requireReview: template.requireReview
	});
}
function toTeam(base, members) {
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
				lifecycle: lifecycleOverride === "" ? "resident" : lifecycleOverride,
				lifecycleOverride
			};
		})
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
	db.prepare(`INSERT INTO roles (${ROLE_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, fields.name, fields.description, fields.prompt, fields.provider, fields.model, fields.reasoningEffort, fields.color, fields.sort, fields.enabled ? 1 : 0, now, now, fields.agentPreset, fields.avatar);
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
	db.prepare(`UPDATE roles SET name = ?, description = ?, prompt = ?, provider = ?, model = ?, reasoning_effort = ?, color = ?, sort = ?, enabled = ?, updated_at = ?, agent_preset = ?, avatar = ? WHERE id = ?`).run(next.name, next.description, next.prompt, next.provider, next.model, next.reasoningEffort, next.color, next.sort, next.enabled ? 1 : 0, now, next.agentPreset, next.avatar, id);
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
	const bases = db.prepare("SELECT id, name, description, prompt, flow_template FROM teams ORDER BY created_at ASC, id ASC").all();
	if (bases.length === 0) return [];
	const members = db.prepare(`SELECT m.team_id, m.role_id, m.sort, r.name, r.description, r.color,
              m.lifecycle AS member_lifecycle
       FROM team_members m JOIN roles r ON r.id = m.role_id
       ORDER BY m.sort ASC, m.role_id ASC`).all();
	return bases.map((base) => toTeam(base, members.filter((member) => member.team_id === base.id)));
}
/** 分组计数（state 路由用） */
function countTeams(db) {
	return db.prepare("SELECT COUNT(*) AS n FROM teams").get().n;
}
function insertMembers(db, teamId, members) {
	const insert = db.prepare("INSERT INTO team_members (team_id, role_id, sort, lifecycle) VALUES (?, ?, ?, ?)");
	members.forEach((member, index) => insert.run(teamId, member.roleId, index, member.lifecycle));
}
/** 读单条预分组（rooms.ts 的 enable 校验也用它：分组存在性 + 名册） */
function getTeam(db, id) {
	const base = db.prepare("SELECT id, name, description, prompt, flow_template FROM teams WHERE id = ?").get(id);
	if (base === void 0) return void 0;
	return toTeam(base, db.prepare(`SELECT m.team_id, m.role_id, m.sort, r.name, r.description, r.color,
              m.lifecycle AS member_lifecycle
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
* 建分组：name 必填可重名；members 有序即成员顺序（重复项由校验层拒绝，
* 无效 roleId 在这里对照角色库拒绝）。建组+成员同一事务。
* `members` 可来自请求的 `members`（逐成员生命周期覆盖）或旧 `roleIds`（纯选择，
* 校验层统一归一带 `lifecycle: ''`）。
*/
function createTeam(db, input, gen) {
	const fields = readTeamInput(input);
	const members = fields.members;
	assertRolesExist(db, members.map((member) => member.roleId));
	const id = gen.teamId();
	const now = gen.now();
	db.transaction(() => {
		db.prepare("INSERT INTO teams (id, name, description, prompt, flow_template, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(id, fields.name, fields.description, fields.prompt, serializeFlowTemplate(fields.flowTemplate), now, now);
		insertMembers(db, id, members);
	})();
	return getTeam(db, id);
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
function updateTeam(db, id, input, gen) {
	const patch = readTeamPatch(input);
	const current = getTeam(db, id);
	if (current === void 0) return void 0;
	if (Object.keys(patch).length === 0) return current;
	const name = patch.name ?? current.name;
	const description = patch.description ?? current.description;
	const prompt = patch.prompt ?? current.prompt;
	const previousByRole = new Map(current.roles.map((entry) => [entry.roleId, entry.lifecycleOverride]));
	const members = patch.members ?? (patch.roleIds !== void 0 ? patch.roleIds.map((roleId) => ({
		roleId,
		lifecycle: previousByRole.get(roleId) ?? ""
	})) : current.roles.map((entry) => ({
		roleId: entry.roleId,
		lifecycle: entry.lifecycleOverride
	})));
	assertRolesExist(db, members.map((member) => member.roleId));
	const flowTemplate = patch.flowTemplate !== void 0 ? patch.flowTemplate : current.flowTemplate;
	const now = gen.now();
	db.transaction(() => {
		db.prepare("UPDATE teams SET name = ?, description = ?, prompt = ?, flow_template = ?, updated_at = ? WHERE id = ?").run(name, description, prompt, serializeFlowTemplate(flowTemplate), now, id);
		db.prepare("DELETE FROM team_members WHERE team_id = ?").run(id);
		insertMembers(db, id, members);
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
/** 副本名后缀（§25.2：角色名不允许任何空白，所以后缀用连字符） */
var COPY_SUFFIX = "-副本";
/**
* 自动名并发竞态的重试上限（修复轮 1，Small fix）：自动名是「读占用 → 取名 → 插入」两步，
* 多进程/多连接同时复制可能同时选中同一候选；第二个插入会撞 `roles.name` NOCASE UNIQUE。
* 自动名路径撞唯一约束时换下一个后缀重试，最多重试 3 次（合计最多 4 次插入尝试）。
*/
var AUTO_NAME_RETRIES = 3;
/**
* 角色名唯一约束冲突判定：两种形态都算「同名被并发抢占」——
* - `DuplicateRoleNameError`：`createRole` 的前置占用检查撞上（并发赢家在同一两步窗口内提交）；
* - SQLite `UNIQUE constraint failed: roles.name`：前置检查通过后、INSERT 前被抢占（node:sqlite
*   的报错原文，`code=ERR_SQLITE_ERROR` / `errcode=2067`，这里按 message 精确到列名匹配）。
* 其它错误（库故障等）一律原样上抛，不吞。
*/
function isRoleNameConflict(error) {
	if (error instanceof DuplicateRoleNameError) return true;
	const message = error instanceof Error ? error.message : String(error);
	return /UNIQUE constraint failed: roles\.name/i.test(message);
}
/**
* 自动名连续撞名耗尽重试后的三段式错误（修复轮 1）：复用既有 `FieldValidationError` 映射
* （REST → 400 三段式、工具 → 三段式 message），不新增错误类/映射代码。
*/
function copyNameExhausted(sourceName, candidate) {
	return new FieldValidationError({
		field: "name",
		summary: `自动生成的副本名重试 ${AUTO_NAME_RETRIES} 次仍与并发创建的角色重名（源角色「${sourceName}」，最后尝试「${candidate}」）`,
		hint: "这是并发复制的极端竞态，本次没有创建任何角色。请手动指定 name 再试一次（例如 {\"action\":\"duplicate\",\"id\":\"<源角色 id>\",\"name\":\"<你想要的副本名>\"}），或稍后重试。"
	});
}
/** 角色名占用判定：roles.name 是 `COLLATE NOCASE UNIQUE`，`=` 比较自带大小写折叠 */
function roleNameTaken(db, name) {
	return db.prepare("SELECT 1 AS taken FROM roles WHERE name = ?").get(name) !== void 0;
}
/**
* 分组名占用判定：teams.name 在数据层允许重名（无唯一约束），自动名路径按 NOCASE 比较——
* 目的不是加约束，而是让 `<原名>-副本` 不撞上既有卡片（§25.1 要避免的正是不好辨识）。
* **只用于自动名递增**：显式 name 不查重（裁决 R1：分组名本就不唯一，复制态与常规 create 对齐）。
*/
function teamNameTaken(db, name) {
	return db.prepare("SELECT 1 AS taken FROM teams WHERE name = ? COLLATE NOCASE").get(name) !== void 0;
}
/** 下一个可用副本名：`<原名>-副本`，被占用则 `-副本2`、`-副本3`…（§25.2） */
function nextCopyName(base, taken) {
	let candidate = `${base}${COPY_SUFFIX}`;
	for (let n = 2; taken(candidate); n += 1) candidate = `${base}${COPY_SUFFIX}${n}`;
	return candidate;
}
/**
* 角色复制体的字段投影：除 `id` / `name` / 创建时间外**逐字段照抄**（§25.1）——
* description / prompt / provider / model / reasoningEffort / color / avatar / sort /
* enabled / agentPreset。空串、`0`、`false` 都原样保留，不做「补默认」。
* （M24 / D80：角色不再有生命周期字段，会话策略只在分组里设置。）
*/
function roleFieldsOf(role) {
	return {
		description: role.description,
		prompt: role.prompt,
		provider: role.provider,
		model: role.model,
		reasoningEffort: role.reasoningEffort,
		color: role.color,
		avatar: role.avatar,
		sort: role.sort,
		enabled: role.enabled,
		agentPreset: role.agentPreset
	};
}
/**
* 复制角色（§25.1 / §25.3）：读源角色 → 逐字段照抄 + 新 id / 新名字 / 新时间戳。
* 自动名路径对「并发抢注同一候选」做有限重试（修复轮 1）；显式 name 不重试、不静默改名。
* @param input - 已由 validation.readDuplicateInput 归一：`{ sourceId, name? }`。
* @returns 新角色；`sourceId` 不存在时 undefined（REST 转 404，工具转「未找到角色」三段式）。
* @throws DuplicateRoleNameError 显式 name 与既有角色重名（roles.name NOCASE UNIQUE；不静默改名）。
* @throws FieldValidationError 自动名连续重试耗尽（并发极端竞态；hint 引导手动指定 name）。
*/
function duplicateRole(db, input, gen) {
	const source = getRole(db, input.sourceId);
	if (source === void 0) return void 0;
	if (input.name !== void 0) return createRole(db, {
		...roleFieldsOf(source),
		name: input.name
	}, gen);
	let candidate = "";
	for (let attempt = 0; attempt <= AUTO_NAME_RETRIES; attempt += 1) {
		candidate = nextCopyName(source.name, (name) => roleNameTaken(db, name));
		try {
			return createRole(db, {
				...roleFieldsOf(source),
				name: candidate
			}, gen);
		} catch (error) {
			if (!isRoleNameConflict(error)) throw error;
		}
	}
	throw copyNameExhausted(source.name, candidate);
}
/**
* 复制预分组（§25.1 / §25.3）：复制 description + **团队约定 `prompt`（M16 / D71）** +
* **成员顺序 + 逐成员会话策略覆盖**（`team_members.lifecycle`，`''` = 未覆盖原样保留）；
* 新 id / 新名字，建组 + N 成员行同一事务。
* 自动名不重试：分组名没有唯一约束（`teams.name` 允许重名），并发自动名最坏只是两张同名卡片，
* 不会撞唯一约束（与角色不同）。
* @param input - 已由 validation.readDuplicateInput 归一：`{ sourceId, name? }`。
* @returns 新分组；`sourceId` 不存在时 undefined（REST 转 404，工具转「未找到预分组」三段式）。
*/
function duplicateTeam(db, input, gen) {
	const source = getTeam(db, input.sourceId);
	if (source === void 0) return void 0;
	return createTeam(db, {
		name: input.name ?? nextCopyName(source.name, (candidate) => teamNameTaken(db, candidate)),
		description: source.description,
		prompt: source.prompt,
		flowTemplate: source.flowTemplate,
		members: source.roles.map((entry) => ({
			roleId: entry.roleId,
			lifecycle: entry.lifecycleOverride
		}))
	}, gen);
}
//#endregion
//#region
/** `rooms.flow_decl` 原始值 → 流程声明：'' / 坏 JSON / roles 空 → null（读路径不崩） */
function parseFlowDecl(raw) {
	if (raw === "") return null;
	try {
		const parsed = JSON.parse(raw);
		const roles = Array.isArray(parsed.roles) ? parsed.roles.filter((role) => typeof role === "string" && role !== "") : [];
		if (roles.length === 0) return null;
		return {
			roles,
			requireReview: parsed.requireReview === true
		};
	} catch {
		return null;
	}
}
/** 流程声明 → 库列（null / 空 roles 一律 `''`） */
function serializeFlowDecl(decl) {
	if (decl === null || decl.roles.length === 0) return "";
	return JSON.stringify({
		roles: decl.roles,
		requireReview: decl.requireReview
	});
}
/** `rooms.plan_review` 原始值 → 批准记录：'' / 坏 JSON → null */
function parsePlanReview(raw) {
	if (raw === "") return null;
	try {
		const parsed = JSON.parse(raw);
		if (typeof parsed.planPath !== "string") return null;
		const tasks = Array.isArray(parsed.tasks) ? parsed.tasks.filter((task) => typeof task === "string" && task !== "") : [];
		const consumed = Array.isArray(parsed.consumed) ? parsed.consumed.filter((task) => typeof task === "string" && task !== "") : [];
		return {
			planPath: parsed.planPath,
			tasks,
			consumed,
			approvedAt: typeof parsed.approvedAt === "string" ? parsed.approvedAt : "",
			approvedBy: typeof parsed.approvedBy === "string" ? parsed.approvedBy : ""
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
function updateRoomFlow(db, input) {
	const row = getRoomRow(db, input.roomId);
	if (row === void 0) throw new RoomError("room-not-enabled", input.roomId, `会话 ${input.roomId} 未开启 TeamAgents 群聊`, "流程是房间级设置；先在空白会话上开启群聊（enable）再配置。");
	if (row.loop_state === "active") throw new RoomError("loop-active", input.roomId, "循环进行中，不能修改流程设置", "先结束循环（teamagents_loop action:end 或页签上的「结束循环」），再改流程角色 / 开关。");
	let decl = null;
	if (input.enabled) {
		const roles = [...new Set(input.roles.map((role) => role.trim()).filter((role) => role !== ""))];
		if (roles.length === 0) throw new RoomError("roles-empty", input.roomId, "启用流程至少要选一个流程角色", "roles 传名册里的角色名（例如 [\"方案细化\",\"代码开发\",\"代码审查\",\"测试\"]）；不想启用就传 enabled:false。");
		const names = new Set(listRoomMemberRows(db, row.id).map((member) => parseMemberSnapshot(member).name.toLowerCase()));
		const missing = roles.filter((role) => !names.has(role.toLowerCase()));
		if (missing.length > 0) throw new RoomError("flow-role-missing", input.roomId, `流程角色不在房间名册里：${missing.join("、")}`, "只选名册里的角色（GET /teamagents/sessions/:id 的 roster 可查）；要加角色请重新开房（房间名册是开启时的快照）。");
		decl = {
			roles,
			requireReview: input.requireReview
		};
	}
	db.prepare("UPDATE rooms SET flow_decl = ?, loop_state = 'idle', loop_task = '' WHERE id = ?").run(serializeFlowDecl(decl), row.id);
	return loadRoomFlow(db, row.id);
}
/** 读房间流程状态（房间不存在 → undefined；未启用流程 → enabled=false 的零值） */
function loadRoomFlow(db, sessionId) {
	const row = getRoomRow(db, sessionId);
	if (row === void 0) return void 0;
	const decl = parseFlowDecl(row.flow_decl);
	return {
		enabled: decl !== null,
		roles: decl?.roles ?? [],
		requireReview: decl?.requireReview ?? false,
		loopState: row.loop_state === "active" ? "active" : "idle",
		loopTask: row.loop_task,
		planReview: parsePlanReview(row.plan_review)
	};
}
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
/**
* 快照列的 json 键序与 Role 字段一一对应（camelCase 出接口，设计 §4.3）。
* `lifecycle`（M13 / D60；M24 / D80 收口）：按分组开启时传**分组生效值**，手选角色开启时
* 取缺省 `resident`——房间快照始终固化生效值，房间内语义稳定（D3）。
*/
function snapshotOfRole(role, lifecycle = "resident") {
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
/**
* `room_members.write_scopes`（M14 / D65）→ 字符串数组：坏 JSON / 非数组 / 含非字符串项一律
* 退回 `[]`（与 parseMemberSnapshot 同口径：历史脏数据不让读路径崩溃）。
*/
function parseWriteScopes(raw) {
	let parsed;
	try {
		parsed = JSON.parse(raw);
	} catch {
		return [];
	}
	if (!Array.isArray(parsed)) return [];
	return parsed.filter((entry) => typeof entry === "string");
}
function getRoomRow(db, sessionId) {
	return db.prepare("SELECT id, team_id, team_name, status, enabled_at, last_activity, scratch_dir, pipeline, team_prompt, flow_decl, loop_state, loop_task, plan_review FROM rooms WHERE id = ?").get(sessionId);
}
function listRoomMemberRows(db, roomId) {
	return db.prepare("SELECT room_id, role_id, snapshot, child_session_id, child_name, member_status, joined_at, last_active_at, dispatch_count, write_scopes FROM room_members WHERE room_id = ? ORDER BY role_id ASC").all(roomId);
}
/** 房间是否存在（工具 when 条件每 step 派生 Lead 集合用，设计 §6.2） */
function roomExists(db, sessionId) {
	return getRoomRow(db, sessionId) !== void 0;
}
/** 读章程所需的房间（rooms + 成员快照投影 + 流水线摘要）；未开启返回 undefined */
function loadLeadRoom(db, sessionId) {
	const row = getRoomRow(db, sessionId);
	if (row === void 0) return void 0;
	return {
		sessionId: row.id,
		teamName: row.team_name,
		scratchDir: row.scratch_dir,
		teamPrompt: typeof row.team_prompt === "string" ? row.team_prompt : "",
		members: listRoomMemberRows(db, row.id).map((member) => ({
			roleId: member.role_id,
			...parseMemberSnapshot(member)
		})),
		pipeline: leadRoomPipelineOf(db, row.id, row.pipeline),
		flow: loadRoomFlow(db, row.id) ?? null
	};
}
/**
* rooms.pipeline 列 → 章程用的摘要（M12 / T3）：未声明（NULL/坏 JSON）→ null；
* 任务数直接数 room_tasks 行（章程只需「M 任务」的展示值，不解析任务内容）。
*/
function leadRoomPipelineOf(db, roomId, raw) {
	const definition = parsePipelineDefinition(raw);
	if (definition === null) return null;
	const count = db.prepare("SELECT COUNT(*) AS n FROM room_tasks WHERE room_id = ?").get(roomId);
	return {
		stages: definition.stages.length,
		tasks: count.n,
		autoAdvance: definition.autoAdvance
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
* M13 / D60；M24 / D80 收口：按分组开启时 `lifecycle` 固化**分组生效值**（覆盖 ?? 常驻）；
* 手选 roleIds 开启没有分组会话策略可继承，一律 `resident`。成员快照结构与语义不变。
* M16 / D71：按分组开启时同时快照 `teams.prompt` 到 `rooms.team_prompt`（手选 roleIds → `''`）；
* 此后改分组不影响已开启房间（D3），章程注入读的是快照。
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
	/**
	* 按分组开启时的生效会话策略（M13 / D60；M24 / D80）：`member.lifecycleOverride || 'resident'`
	* 由 db 层派生进 `TeamRoleEntry.lifecycle`。手选 roleIds 路径保持 null —— 快照取缺省常驻。
	*/
	let lifecycleByRole = null;
	/**
	* 团队约定快照（M16 / D71）：按 teamId 开启复制 `teams.prompt`；手选 roleIds 开启为 `''`
	* （手选没有分组级约定可快照）。与成员快照同事务落库，房间内此后改分组不再生效（D3）。
	*/
	let teamPrompt = "";
	/** M26 / D82：流程声明快照（按分组开启且模板非空、且未显式 flow:false 时写入） */
	let flowDecl = null;
	if (input.teamId !== void 0) {
		const team = getTeam(db, input.teamId);
		if (team === void 0) throw new RoomError("team-not-found", sessionId, `预分组 ${input.teamId} 不存在`, "它可能已被删除；GET /teamagents/teams 查看当前列表后换一个分组。");
		if (team.roles.length === 0) throw new RoomError("team-empty", sessionId, `预分组「${team.name}」名册为空`, "空分组无法建群；先 PUT /teamagents/teams/" + team.id + " 给它配置 roleIds，或改用手选角色方式开启。");
		teamId = team.id;
		teamName = team.name;
		lifecycleByRole = new Map(team.roles.map((entry) => [entry.roleId, entry.lifecycle]));
		teamPrompt = team.prompt;
		const teamRoleIds = team.roles.map((entry) => entry.roleId);
		const disabledIds = new Set(disabledRolesOf(db, teamRoleIds).map((role) => role.id));
		roleIds = teamRoleIds.filter((roleId) => !disabledIds.has(roleId));
		if (roleIds.length === 0) throw new RoomError("team-no-enabled-members", sessionId, `预分组「${team.name}」没有启用的成员`, "该分组的角色都处于停用状态；在 TeamAgents 配置页启用至少一个角色，或改用手选角色方式开启。");
		if (team.flowTemplate !== null && input.flow !== false) {
			const enabledNames = new Set(team.roles.filter((entry) => !disabledIds.has(entry.roleId)).map((entry) => entry.name.toLowerCase()));
			const missing = team.flowTemplate.roles.filter((role) => !enabledNames.has(role.toLowerCase()));
			if (missing.length > 0) throw new RoomError("flow-role-missing", sessionId, `分组「${team.name}」的流程声明引用了不在名册里的角色：${missing.join("、")}`, "把这些角色加进分组并启用，或修改分组的流程声明（teamagents_team action:update 传 flowTemplate）后再开启房间。");
			flowDecl = {
				roles: [...team.flowTemplate.roles],
				requireReview: team.flowTemplate.requireReview
			};
		}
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
		db.prepare("INSERT INTO rooms (id, team_id, team_name, status, enabled_at, last_activity, scratch_dir, team_prompt, flow_decl) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(sessionId, teamId, teamName, "active", now, now, scratchDir, teamPrompt, serializeFlowDecl(flowDecl));
		const insertMember = db.prepare("INSERT INTO room_members (room_id, role_id, snapshot, child_session_id, child_name, member_status, joined_at, last_active_at, dispatch_count) VALUES (?, ?, ?, NULL, NULL, ?, NULL, NULL, 0)");
		for (const roleId of roleIds) {
			const role = getRole(db, roleId);
			insertMember.run(sessionId, roleId, snapshotOfRole(role, lifecycleByRole?.get(roleId) ?? "resident"), "not_started");
		}
		insertRoomMessage(db, {
			roomId: sessionId,
			kind: "system",
			authorRoleId: null,
			authorName: "TeamAgents",
			content: flowDecl === null ? `群聊已开启，共 ${roleIds.length} 名成员` : `群聊已开启，共 ${roleIds.length} 名成员；流程已启用：${flowDecl.roles.join(" → ")}（循环外不可派这些角色${flowDecl.requireReview ? "；进入循环前需方案审阅批准" : ""}）`,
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
		teamPrompt: typeof row.team_prompt === "string" ? row.team_prompt : "",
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
/**
* 覆盖成员行的工作区相对写域声明（M14 / D65，设计 §24.6）：**所有投递通道都刷新本列**
* （`teamagents_dispatch` 传声明、流水线阶段 / 用户 @ 路由 / 成员 mention 未声明 = `[]`），
* 语义是「每次派发覆盖为本次声明，省略 = 覆盖 `[]`」——不清空上一轮声明会留下跨成员假阳性
* 提示与 roster 陈旧展示。由 dispatch.ts 在投递成功的同一事务里调用（成员行状态/计数与写域
* 要么一起落、要么都不落）。
*/
function setMemberWriteScopes(db, input) {
	db.prepare("UPDATE room_members SET write_scopes = ? WHERE room_id = ? AND role_id = ?").run(JSON.stringify(input.scopes), input.roomId, input.roleId);
}
/**
* 读「其它 running 且声明了写域」的成员（M14 / D65 重叠比较的唯一输入面，设计 §24.6）：
* 只读一次小表查询；排除目标成员自身（同一成员自身多次派发不告警），`write_scopes='[]'`
* 的行不参与（旧房间/未声明 = 行为与 v1.7.0 一致）。稳定按 role_id 升序（提示文案稳定）。
*/
function listRunningMemberWriteScopes(db, roomId, excludeRoleId) {
	return db.prepare("SELECT role_id, snapshot, write_scopes FROM room_members WHERE room_id = ? AND member_status = 'running' AND role_id <> ? ORDER BY role_id ASC").all(roomId, excludeRoleId).flatMap((row) => {
		const scopes = parseWriteScopes(row.write_scopes);
		if (scopes.length === 0) return [];
		return [{
			roleId: row.role_id,
			name: parseMemberSnapshot({ snapshot: row.snapshot }).name,
			scopes
		}];
	});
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
				childSessionId: member.child_session_id,
				lifecycle: snapshot.lifecycle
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
* 插一条流水线 system 播报（meta.pipeline 供客户端渲染徽标 chip；M12 的 6 个播报点与
* M14 对账暂停播报共用本函数，meta 形状一字不差）。ts 由调用方注入时钟（既有调用点
* 复用结算时刻的 `now`，不另取时钟）；返回房内 seq。
*/
function postPipelineSystemMessage(db, input) {
	return insertRoomMessage(db, {
		roomId: input.roomId,
		kind: "system",
		authorRoleId: null,
		authorName: "TeamAgents",
		content: input.content,
		ts: input.ts,
		sourceSession: null,
		sourceSeq: null,
		meta: JSON.stringify({ pipeline: input.meta })
	});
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
function markMemberInactive(db, input) {
	const result = db.prepare("UPDATE room_members SET member_status = 'idle' WHERE room_id = ? AND role_id = ? AND child_session_id = ? AND member_status = 'running'").run(input.roomId, input.roleId, input.childSessionId);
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
function retireTaskMembers(db, roomId) {
	const rows = db.prepare("SELECT role_id, snapshot, member_status FROM room_members WHERE room_id = ? ORDER BY rowid ASC").all(roomId);
	const retired = [];
	for (const row of rows) {
		const snapshot = parseMemberSnapshot(row);
		if (snapshot.lifecycle !== "task") continue;
		if (row.member_status === "not_started" || row.member_status === "ended" || row.member_status === "running") continue;
		db.prepare("UPDATE room_members SET member_status = 'ended' WHERE room_id = ? AND role_id = ?").run(roomId, row.role_id);
		retired.push(snapshot.name);
	}
	return retired;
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
var MEMBER_DISPLAY_STATUSES = /* @__PURE__ */ new Set([
	"not_started",
	"reset",
	"running",
	"idle",
	"ended",
	"error"
]);
/** 底层状态 + 入群历史 → 展示态（joined_at 非空的 not_started = 被 reset_team 清理过） */
function displayStatusOf(memberStatus, joinedAt) {
	if (memberStatus === "not_started") return joinedAt === null ? "not_started" : "reset";
	return MEMBER_DISPLAY_STATUSES.has(memberStatus) ? memberStatus : "error";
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
				statusKind: displayStatusOf(member.member_status, member.joined_at),
				lifecycle: snapshot.lifecycle,
				agentPreset: snapshot.agentPreset,
				model: modelBadgeOf(snapshot)
			};
		}),
		locked: isRoomLocked(db, row.id),
		counts: { messages: countRoomMessages(db, row.id) },
		flow: loadRoomFlow(db, row.id) ?? {
			enabled: false,
			roles: [],
			requireReview: false,
			loopState: "idle",
			loopTask: "",
			planReview: null
		}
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
	for (const message of messages) {
		if (message.author_role_id === null || message.content.trim() === "") continue;
		lastByRole.set(message.author_role_id, message);
	}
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
			const writeScopes = member.member_status === "running" ? parseWriteScopes(member.write_scopes) : [];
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
				...writeScopes.length === 0 ? {} : { writeScopes },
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
	const rows = db.prepare("SELECT room_id, seq, kind, author_role_id, author_name, content, ts, source_session, source_seq, meta FROM room_messages WHERE room_id = ? AND trim(content, ' ' || char(9) || char(10) || char(13)) <> '' ORDER BY seq DESC LIMIT ?").all(sessionId, limit);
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
		case "flow-role-missing": return "请求未被处理，房间未开启；分组的流程声明与名册不一致。";
		case "loop-active": return "请求未被处理，房间仍处于循环中；先结束循环（teamagents_loop action:end）。";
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
/** 角色/预分组工具的动作（list/create/update/delete + M15 复制；enum 与 description 共用同一份定义） */
var ACTIONS = [
	"list",
	"create",
	"update",
	"delete",
	"duplicate"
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
	"agentPreset"
];
/** 预分组输入字段（members 有序即成员顺序；roleIds 为旧纯选择入口，二者互斥；prompt = 团队约定） */
var TEAM_INPUT_FIELDS = [
	"name",
	"description",
	"prompt",
	"flowTemplate",
	"roleIds",
	"members"
];
/** action 的统一说明（两个工具共用：必填项随动作变化） */
var ACTION_DESCRIPTION = "动作：list 查看（无其它必填）、create 新建（name 必填）、update 修改（id 必填）、delete 删除（id 与 confirm: true 必填）、duplicate 复制（id 必填；name 可选，省略则自动 `<原名>-副本`，被占用时递增 -副本2/-副本3…）";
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
		"agentPreset",
		"provider",
		"modelId",
		"reasoningEffort",
		"model",
		"teams"
	],
	additionalProperties: false
};
/** 预分组视图 schema（成员顺序即群内顺序；团队约定全文仅 list+includePrompt / 写回执时返回） */
var TEAM_VIEW_SCHEMA = {
	type: "object",
	properties: {
		id: { type: "string" },
		name: { type: "string" },
		description: { type: "string" },
		hasPrompt: {
			type: "boolean",
			description: "是否配置了团队约定（M16 / D71）：true = 开房时会注入 Lead 与每个成员的章程。list 默认只看这个布尔值（不返回全文，省上下文）；要读全文加 includePrompt:true"
		},
		prompt: {
			type: "string",
			description: "团队约定全文（M16 / D71；≤4000 字符，换行原样）：**仅 list + includePrompt:true 或 create/update/duplicate 回执时返回**；list 默认省略该键（用 hasPrompt 判断有无）"
		},
		memberCount: { type: "integer" },
		hasFlow: {
			type: "boolean",
			description: "是否声明了开发循环流程（M26 / D82）：true = 开房时快照进房间，循环内只能派 roles 里的角色。list 默认只给这个布尔值，要读全文加 includePrompt:true"
		},
		flowTemplate: {
			oneOf: [{
				type: "object",
				properties: {
					roles: {
						type: "array",
						items: { type: "string" },
						description: "循环内可被派发的角色名（顺序无意义）"
					},
					requireReview: {
						type: "boolean",
						description: "进入循环前是否必须有任务规划签发的方案审阅批准"
					}
				},
				required: ["roles", "requireReview"],
				additionalProperties: false
			}, { type: "null" }],
			description: "流程声明全文（M26 / D82）：**仅 list + includePrompt:true 或 create/update/duplicate 回执时返回**；null = 无流程"
		},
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
						description: "成员的**生效**会话策略（展示用）：resident 常驻 / task 单任务（本轮任务内复用会话，本轮结束退场）"
					},
					lifecycleOverride: {
						type: "string",
						enum: [
							"",
							"resident",
							"task"
						],
						description: "分组级覆盖值：\"\" = 未覆盖（按常驻生效），task / resident = 本分组对该成员的覆盖（M13 / D60；M24 起是唯一设置位置）"
					}
				},
				required: [
					"id",
					"name",
					"color",
					"enabled",
					"lifecycle",
					"lifecycleOverride"
				],
				additionalProperties: false
			}
		}
	},
	required: [
		"id",
		"name",
		"description",
		"hasPrompt",
		"hasFlow",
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
function argsOf$1(args) {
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
/** 校验 action（未知/缺失 → 400 三段式，hint 说明各动作必填什么；白名单取 ACTIONS，不手写第二份） */
function actionOf(deps, input) {
	const action = input.action;
	if (!ACTIONS.includes(action)) toolError$1(`未知 action ${typeof action === "string" ? `「${action}」` : JSON.stringify(action) ?? "（未传）"}（可用：${ACTIONS.join("、")}）。`, `${ACTION_DESCRIPTION}。`, libraryState(deps));
	return action;
}
/** update/delete/duplicate 的 id 必填校验（list/create 返回空串） */
function requiredIdOf(deps, input, action, kind) {
	if (action !== "update" && action !== "delete" && action !== "duplicate") return "";
	const raw = input.id;
	if (typeof raw !== "string" || raw.trim() === "") {
		const label = kind === "role" ? "角色" : "预分组";
		toolError$1(`action:${action} 必须传 id（${label} id，形如 ${kind === "role" ? "role-<uuid>" : "team-<uuid>"}）。`, `先 action:list 取 ${label} id 再调用；name 不是 id，不能当 id 用。`, libraryState(deps));
	}
	return raw;
}
/**
* duplicate 动作的 REST 同形请求体（M15 / §25.3）：`sourceId` 取工具 `id`，`name` 出现才带过。
* 复用 validation.readDuplicateInput——REST 与工具对「缺 sourceId / 名字含空白 / 名字为空」
* 是同一份三段式文案（不复制校验逻辑）。
*/
function duplicateBodyOf(input, id) {
	const body = { sourceId: id };
	if (Object.hasOwn(input, "name")) body.name = input.name;
	return body;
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
	if (error instanceof UnknownRoleIdsError) toolError$1(error.message, "roleIds / members[].roleId 里只能放已存在的角色 id（先 action:list 查），数组顺序即成员顺序；不确定成员时就省略。", validRolesState(deps, db));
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
/**
* 预分组视图（成员顺序即 team.roles 顺序，不排序；lifecycle 为生效值，lifecycleOverride 为覆盖值）。
* M16 / D71：团队约定全文只在 `withPrompt` 时返回——list 默认只给 `hasPrompt` 布尔
* （工具结果进模型上下文，N 个分组 × 4000 字符是固定开销）；create/update/duplicate 回执
* 与 `list + includePrompt:true` 才带全文。REST `GET /teams` 不受影响，恒返回全文。
*/
function teamView(team, roles, withPrompt) {
	const members = team.roles.map((entry) => ({
		id: entry.roleId,
		name: entry.name,
		color: entry.color,
		enabled: roles.get(entry.roleId)?.enabled ?? false,
		lifecycle: entry.lifecycle,
		lifecycleOverride: entry.lifecycleOverride
	}));
	const view = {
		id: team.id,
		name: team.name,
		description: team.description,
		hasPrompt: team.prompt !== "",
		hasFlow: team.flowTemplate !== null,
		memberCount: members.length,
		members
	};
	if (withPrompt) {
		view.prompt = team.prompt;
		view.flowTemplate = team.flowTemplate;
	}
	return view;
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
/** 字段比较：数组按元素逐个比（order 也算改动），对象按结构比（M26 的 flowTemplate），其余按值比 */
function sameFieldValue(before, after) {
	if (Array.isArray(before) && Array.isArray(after)) return before.length === after.length && before.every((value, index) => value === after[index]);
	if (before !== null && typeof before === "object" || after !== null && typeof after === "object") return JSON.stringify(before) === JSON.stringify(after);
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
		agentPreset: role.agentPreset
	};
}
/** 预分组 update 的前后比较投影（roleIds 顺序即成员顺序，顺序变化算改动） */
function teamFields(team) {
	return {
		name: team.name,
		description: team.description,
		prompt: team.prompt,
		flowTemplate: team.flowTemplate,
		roleIds: team.roles.map((entry) => entry.roleId)
	};
}
/**
* 成员行差异（M13，F1 收尾）：
* - `sequence`：roleId+override **序列逐位比较**（含仅重排顺序——sort 确实变了）；
* - `set`：集合比较（忽略顺序），只看成员集合或任一覆盖值是否变化。
* `members` 路径用 sequence（重排也是实际改动）；`roleIds` 路径重排已由 `roleIds` 自身表达，
* 用 set 只补报「成员集合/覆盖」变化，避免重复。
*/
function memberRowDiff(before, after) {
	const sequence = before.roles.length !== after.roles.length || before.roles.some((entry, index) => {
		const other = after.roles[index];
		return entry.roleId !== other.roleId || entry.lifecycleOverride !== other.lifecycleOverride;
	});
	if (sequence) {
		const beforeOverrides = new Map(before.roles.map((entry) => [entry.roleId, entry.lifecycleOverride]));
		const afterOverrides = new Map(after.roles.map((entry) => [entry.roleId, entry.lifecycleOverride]));
		if (beforeOverrides.size !== afterOverrides.size) return {
			sequence,
			set: true
		};
		for (const [roleId, override] of beforeOverrides) if (afterOverrides.get(roleId) !== override) return {
			sequence,
			set: true
		};
		return {
			sequence,
			set: false
		};
	}
	return {
		sequence,
		set: false
	};
}
function roleTool(deps) {
	return {
		name: "teamagents_role",
		description: "管理角色库（新建/修改/删除/查看/复制角色）。角色=成员的职责提示词与默认模型；可绑定 Agent preset（该 preset 的 persona/工具/技能集，空=继承 Lead 组合）；删除会从所有预分组移除。用法：action 选 list/create/update/delete/duplicate；update/delete/duplicate 传 id，delete 还要 confirm: true。duplicate 以源角色为模板逐字段复制（除 id/name/创建时间），省略 name 时自动叫 `<原名>-副本`。",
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
					description: "角色 id（role-<uuid>）；update/delete/duplicate 必填，用 action:list 取（name 不是 id）"
				},
				name: {
					type: "string",
					description: "角色名（create 必填；duplicate 可选）：不区分大小写唯一、不能含任何空白字符（@ 提及按空白切段）；duplicate 省略时自动 `<原名>-副本`（被占用则 -副本2…），显式给出时重名会拒绝而不是改名"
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
						description: "写回执：create/update/duplicate 为角色视图；delete 为被删角色的 { id, name }"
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
						description: "update 时实际改动的字段名（只统计补丁里出现的字段；角色没有成员维度，不会出现 members）；空数组 = 补丁值与库中原值相同（无实际改动）"
					}
				},
				required: ["ok"],
				additionalProperties: false
			},
			render: (_args, value) => textResult$1(value)
		},
		async execute(args, exec) {
			rejectRoomMemberCaller(deps, exec);
			const input = argsOf$1(args);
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
				if (action === "duplicate") {
					const role = duplicateRole(db, readDuplicateInput(duplicateBodyOf(input, id), "role"), deps.gen);
					if (role === void 0) throwNotFound(deps, db, "role", id);
					return jsonSafe$1({
						ok: true,
						role: roleView(role, true, [])
					});
				}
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
		description: "管理预分组（新建/修改/删除/查看/复制）。预分组=开房时选用的角色阵容，成员顺序即群内顺序。可带分组级团队约定（prompt：≤4000 字符，开房时快照进房间、注入 Lead 与每个成员的章程；空=不注入，改它不影响已开启房间）。list 默认只给 hasPrompt（省上下文），要读约定全文加 includePrompt:true；create/update/duplicate 回执恒带全文。成员可逐人设置会话策略（members[].lifecycle：省略或 \"\" = 常驻（缺省），task = 单任务（本轮任务内复用同一子会话，本轮结束退场），resident = 常驻（跨轮复用））。用法：action 选 list/create/update/delete/duplicate；update/delete/duplicate 传 id，delete 还要 confirm: true。duplicate 复制说明、团队约定、成员顺序与逐成员会话策略覆盖，不碰既有房间（快照语义不变）。",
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
					description: "预分组 id（team-<uuid>）；update/delete/duplicate 必填，用 action:list 取（name 不是 id）"
				},
				name: {
					type: "string",
					description: "预分组名（create 必填；duplicate 可选；可含空格、可重名）：duplicate 省略时自动 `<原名>-副本`（被占用则 -副本2…）；显式给出时按该名创建（允许与既有分组重名，与 create 对齐）"
				},
				description: {
					type: "string",
					description: "预分组说明（可选，展示用）"
				},
				prompt: {
					type: "string",
					description: "团队约定（分组级，可选，≤4000 字符）：整条流程的公共约定（每轮流程/交接规矩/产物落点/术语与门禁口径），开房时快照进房间并注入 Lead 与**每个成员**的章程；空串 = 无约定（零注入）；创建时省略 = 空约定，更新时省略 = 不改（传 \"\" 清空）。改它不影响已开启房间（要生效需重开房间）"
				},
				flowTemplate: {
					oneOf: [{
						type: "object",
						properties: {
							roles: {
								type: "array",
								items: { type: "string" },
								description: "循环内可被派发的角色名（1–8 个、不重复、不含空白；顺序无意义）"
							},
							requireReview: {
								type: "boolean",
								description: "进入循环前是否必须有任务规划签发的方案审阅批准（缺省 false）"
							}
						},
						required: ["roles"],
						additionalProperties: false
					}, { type: "null" }],
					description: "开发循环声明（M26）：只声明「哪些角色在循环里」，不声明阶段顺序；开房时快照进房间，循环内 Lead 只能派这些角色（+ 常驻角色），出循环重置。null / 省略（更新时）= 无流程 / 不改；改它不影响已开启房间"
				},
				roleIds: {
					type: "array",
					items: { type: "string" },
					description: "成员角色 id 的**有序**数组（顺序即群内成员顺序，不要排序）；只做选择/排序，**不改变已有会话策略**（保留成员的既有覆盖，被移除角色的覆盖随之丢弃）；update 传了就全量替换。需要设置/清空会话策略请改用 members。先 action:list 查有效 id"
				},
				members: {
					type: "array",
					description: "成员数组（与 roleIds 二选一，不能同时给）：每项 { roleId, lifecycle? }；lifecycle 省略或 \"\" = 常驻（缺省），task = 单任务（本轮任务内复用会话，本轮结束退场），resident = 常驻（跨轮复用）。数组顺序即群内成员顺序",
					items: {
						type: "object",
						properties: {
							roleId: {
								type: "string",
								description: "角色 id（role-<uuid>）；先 action:list 查有效 id"
							},
							lifecycle: {
								type: "string",
								enum: [
									"",
									"resident",
									"task"
								],
								description: "该成员在本分组里的会话策略：\"\" 或省略 = 常驻（缺省）；task = 单任务（本轮任务内复用同一子会话，本轮结束退场）；resident = 常驻（跨轮复用）"
							}
						},
						required: ["roleId"],
						additionalProperties: false
					}
				},
				includePrompt: {
					type: "boolean",
					description: "list 时是否返回每个分组的团队约定与流程声明全文（缺省 false：只给 hasPrompt / hasFlow 布尔值，省上下文；要读原文时传 true）。create/update/duplicate 回执不受此开关影响，恒带全文"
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
						description: "写回执：create/update/duplicate 为预分组视图；delete 为被删分组的 { id, name }"
					},
					deleted: { type: "boolean" },
					changed: {
						type: "array",
						items: { type: "string" },
						description: "update 时实际改动的字段名；成员集合/顺序/会话策略（lifecycle override）有实际差异时也会报 members（members 路径含仅重排顺序；roleIds 路径重排由 roleIds 自身表达、成员增删或覆盖变化才补报 members）；prompt（团队约定）有实际差异时同样报出；空数组 = 无实际改动"
					}
				},
				required: ["ok"],
				additionalProperties: false
			},
			render: (_args, value) => textResult$1(value)
		},
		async execute(args, exec) {
			rejectRoomMemberCaller(deps, exec);
			const input = argsOf$1(args);
			const action = actionOf(deps, input);
			const id = requiredIdOf(deps, input, action, "team");
			const db = openOrExplain$1(deps);
			try {
				if (action === "list") {
					const roles = roleIndex(db);
					const withPrompt = input.includePrompt === true;
					return jsonSafe$1({
						ok: true,
						teams: listTeams(db).map((team) => teamView(team, roles, withPrompt))
					});
				}
				if (action === "create") return jsonSafe$1({
					ok: true,
					team: teamView(createTeam(db, pickFields(input, TEAM_INPUT_FIELDS), deps.gen), roleIndex(db), true)
				});
				if (action === "duplicate") {
					const team = duplicateTeam(db, readDuplicateInput(duplicateBodyOf(input, id), "team"), deps.gen);
					if (team === void 0) throwNotFound(deps, db, "team", id);
					return jsonSafe$1({
						ok: true,
						team: teamView(team, roleIndex(db), true)
					});
				}
				if (action === "update") {
					const before = getTeam(db, id);
					if (before === void 0) throwNotFound(deps, db, "team", id);
					const patch = pickFields(input, TEAM_INPUT_FIELDS);
					const team = updateTeam(db, id, patch, deps.gen);
					if (team === void 0) throwNotFound(deps, db, "team", id);
					const changed = changedFields(teamFields(before), teamFields(team), patch);
					const rows = memberRowDiff(before, team);
					if ((Object.hasOwn(patch, "members") ? rows.sequence : rows.set) && !changed.includes("members")) changed.push("members");
					return jsonSafe$1({
						ok: true,
						team: teamView(team, roleIndex(db), true),
						changed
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
	if (!STOPPABLE_STATUSES.has(member.memberStatus) || member.childSessionId === null) throw new InterruptError("member-not-stoppable", `成员 ${member.name} 当前状态是「${memberStatusText$2(member.memberStatus, member.lifecycle)}」，不可停止`, "只有「工作中」或「出错」的成员可停止；「未激活」成员尚未拉起，空闲成员无需停止。", roomState$1(room));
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
* M8/D30；M24/D80：单任务成员（快照 lifecycle='task'）的 `ended` 是「退场」（本轮任务结束，
* 下一轮可再投递），与常驻成员的「已结束」区分。调用点都从成员快照拿 lifecycle；拿不到
* lifecycle（如未来新增的弱形态调用）按常驻语义显示「已结束」，不猜测。
*/
function memberStatusText$2(status, lifecycle) {
	switch (status) {
		case "not_started": return "未激活";
		case "running": return "工作中";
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
/** 名册段：每成员一行「名：一行描述」，单任务（task）成员行尾标「（单任务）」（D29/§19.1） */
function rosterLines(members) {
	if (members.length === 0) return ["（名册为空）"];
	return members.map((member) => {
		const oneOff = member.lifecycle === "task" ? "（单任务）" : "";
		return `- ${member.name}：${member.description === "" ? "（无描述）" : member.description}${oneOff}`;
	});
}
/** 房间会话临时目录是否就绪（非空字符串；旧 fixture 省略字段按未就绪处理，不渲染该段） */
function scratchDirOf(room) {
	return typeof room.scratchDir === "string" && room.scratchDir !== "" ? room.scratchDir : null;
}
/**
* 团队约定快照（M16 / D71，设计 §26.3）：非空才注入；`''`/缺字段（旧 fixture、旧房间）一律
* **零注入**——升级前后章程逐字一致。硬性边界：只拼进章程文本，不另开 system 段位（D72）。
*/
function teamPromptOf(room) {
	return typeof room.teamPrompt === "string" && room.teamPrompt !== "" ? room.teamPrompt : null;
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
		`（共 ${members.length} 名成员；成员在首次被派发或首次被 @ 时才入群——未入群前成员栏显示「未激活」，reset_team 清理后显示「已重置（还未激活）」；期间用户消息由你正常应答。）`
	];
	if (scratchDir !== null) lines.push("", `本会话临时目录（全群共享，产物与中间文件都放这里）：${scratchDir}`, "- 单任务成员（名册里标「（单任务）」）在本轮任务内复用同一会话：同一任务可以反复派给它（修问题、补测），上下文不丢；本轮任务结束（流水线结算或你调 teamagents_reset_team）后它才退场，下一轮重新拉起。");
	const teamPrompt = teamPromptOf(room);
	if (teamPrompt !== null) lines.push("", "团队约定（分组级 · Host 注入）：", teamPrompt);
	lines.push("", "派发协议：", "- 收到用户任务先判断「自己答」还是「派成员」：直接对话的问题就自己答；需要角色专属视角、并行推进或大量独立工作时派给成员。", "- 用 teamagents_dispatch({role, task, context?}) 派发或追加任务；首次派发会把该成员拉起入群（惰性创建，不占闲余量）。", "- 派发后在群里用 teamagents_post({content}) 汇报进度、澄清、汇总或收尾；成员完成会以原生结算通知回到你这里，由你决定下一步。", "- 用户 @成员 的消息会直接转投给该成员处理，不需要你中转；无 @ 与 @Lead 的消息由你应答。", "", "状态恢复通道（你的外部记忆，比你的上下文更持久）：", "- teamagents_roster：名册 + 各成员状态 + 每人最近一条消息摘要。", "- teamagents_room_context({limit?})：最近 N 条群消息。", "- 你的上下文被压缩后，先调 teamagents_room_context 恢复现场，再继续编排。", "", "你仍有全部原生能力：subagent、send_message、工具调用、文件读写照旧可用；TeamAgents 的派发协议是引导不是约束。");
	const pipeline = room.pipeline;
	if (pipeline !== void 0 && pipeline !== null) lines.push("", `本房间已声明开发流水线（${pipeline.stages} 阶段 / ${pipeline.tasks} 任务，自动推进 ${pipeline.autoAdvance ? "开" : "关"}）：自动推进中的成员结算通知是播报，无需你转发或派发；用户问进度用 teamagents_pipeline_status；暂停/跳过/重试/重建用 teamagents_pipeline_control（sticky 阶段上下文劣化时用 rebuild 换新会话）。`);
	const flow = room.flow;
	if (flow !== void 0 && flow !== null && flow.enabled) {
		const loop = flow.loopState === "active" ? `循环中：${flow.loopTask}` : "当前空闲（未进入循环）";
		lines.push("", `本房间已启用开发循环（流程角色：${flow.roles.join("、")}；${loop}）：`, "- 未进入循环时不能派这些角色（teamagents_dispatch 会被拒绝）；用 teamagents_loop({action:\"start\", task}) 进入循环，action:\"end\" 结束并把它们重置。", "- 循环内顺序由你决定：谁先谁后、回退给谁按问题派发即可；角色只负责自己那份分工，发现问题报给你，由你决定派谁。", ...flow.requireReview ? ["- 进入循环前需要「任务规划」签发方案审阅批准（teamagents_plan_approve）；没有批准时 start 会被拒绝。"] : []);
	}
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
		`你的职责章程：${duty}`
	];
	const teamPrompt = teamPromptOf(room);
	if (teamPrompt !== null) lines.push("", "团队约定（分组级 · Host 注入）：", teamPrompt);
	lines.push("工作方式：独立上下文完成任务；你的最终回复会以你的名义进群展示给用户；", "需要澄清时给出具体问题而不是猜测。");
	if (oneOff) lines.push("你是单任务成员：本轮任务内会一直复用本会话（可被反复派发，上下文保留）；本轮任务结束时退场，下一轮重新拉起。");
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
var TRAILING_PUNCT$1 = /[.,;:!?…]+$/;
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
	let token = text.slice(start, end).replace(TRAILING_PUNCT$1, "");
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
/** 终态集合：进入后 stage/stage_status 冻结，任何更新被拒绝（设计 §22.3 终态冻结） */
var TERMINAL_ROOM_TASK_STATUSES = [
	"passed",
	"failed",
	"cancelled"
];
var ROOM_TASK_STATUSES = [
	"queued",
	"active",
	"passed",
	"failed",
	"cancelled"
];
var STAGE_STATUSES = [
	"pending",
	"running",
	"passed",
	"failed",
	"error",
	"aborted"
];
/** 流水线数据层拒绝：可预期、不崩；message 即「错在哪」 */
var PipelineDataError = class extends Error {
	code;
	constructor(code, message) {
		super(message);
		this.code = code;
	}
};
/**
* node:sqlite 的约束冲突（PK / UNIQUE / partial unique）：写路径捕获后映射成
* PipelineDataError('task-conflict')，避免原始 SQLITE_CONSTRAINT 穿透到工具层（F3）。
* 不按 errcode 硬编码——不同约束（19/1555/2067…）都以 errstr/message 的 "constraint" 标识。
*/
function isConstraintViolation(error) {
	const candidate = error;
	if ((typeof candidate?.errstr === "string" ? candidate.errstr : "").toLowerCase().includes("constraint")) return true;
	const message = typeof candidate?.message === "string" ? candidate.message : "";
	return /constraint failed|UNIQUE constraint/i.test(message);
}
var ROOM_TASK_COLUMNS = "room_id, task_id, seq, title, detail, stage, stage_status, stage_child, attempts, dispatch_no, status, artifacts, handoff, handoff_path, created_at, updated_at";
/** 库列 → status：未知历史脏值退回 queued（读路径不崩；写路径只写合法值） */
function toTaskStatus(raw) {
	return ROOM_TASK_STATUSES.includes(raw) ? raw : "queued";
}
/** 库列 → stage_status：未知历史脏值退回 pending */
function toStageStatus(raw) {
	return STAGE_STATUSES.includes(raw) ? raw : "pending";
}
/** 库列 → pipeline_status：只有 paused 是另一态，其余（含 NULL/脏值）按 running */
function toPipelineStatus(raw) {
	return raw === "paused" ? "paused" : "running";
}
/** 是否终态（passed/failed/cancelled） */
function isTerminalRoomTaskStatus(status) {
	return TERMINAL_ROOM_TASK_STATUSES.includes(status);
}
/** artifacts 列 JSON → 字符串数组：坏 JSON / 非数组 → []，数组里的非字符串项按条丢弃 */
function parseArtifacts(raw) {
	let parsed;
	try {
		parsed = JSON.parse(raw);
	} catch {
		return [];
	}
	if (!Array.isArray(parsed)) return [];
	return parsed.filter((item) => typeof item === "string");
}
/** 字符串数组 → artifacts 列 JSON（空数组 = '[]'；调用方负责去重/上限） */
function serializeArtifacts(artifacts) {
	return JSON.stringify(artifacts);
}
/** 库行 → 台账行（artifacts 反序列化；缺字段回填缺省） */
function rowToTask(row) {
	return {
		roomId: row.room_id,
		taskId: row.task_id,
		seq: row.seq,
		title: row.title,
		detail: row.detail,
		stage: row.stage,
		stageStatus: toStageStatus(row.stage_status),
		stageChild: row.stage_child,
		attempts: row.attempts,
		dispatchNo: row.dispatch_no,
		status: toTaskStatus(row.status),
		artifacts: parseArtifacts(row.artifacts),
		handoff: typeof row.handoff === "string" ? row.handoff : "",
		handoffPath: row.handoff_path,
		createdAt: row.created_at,
		updatedAt: row.updated_at
	};
}
/**
* 结算降级判定——**全仓唯一真源**（审查 M2 收敛）：`handoff` 非空（有结论摘要）而
* `handoff_path` 为 NULL（档案没落盘）→ `'handoff-archive-failed'`；否则 null
* （`handoff` 空 = 无结论，不算降级；路径有值 = 档案可读全文）。
*
* 两个消费方：
* - `pipeline.ts` 结算时判定落盘是否失败（失败要清旧路径，M2 口径）；
* - `pipeline-api.ts` 的 status 投影（由 room_tasks 两列派生 `tasks[].degraded`）。
* 两边共用同一条件，避免枚举/判断各写一份后漂移。
*/
function handoffDegraded(input) {
	if (input.handoff.trim() === "" || input.handoffPath !== null) return null;
	return "handoff-archive-failed";
}
/**
* 读房间流水线（rooms.pipeline + rooms.pipeline_status）。
* @returns 房间不存在 → undefined；房间存在但未声明流水线 → {definition:null,status:'running'}
*/
function loadPipeline(db, roomId) {
	const row = db.prepare("SELECT pipeline, pipeline_status FROM rooms WHERE id = ?").get(roomId);
	if (row === void 0) return void 0;
	return {
		definition: parsePipelineDefinition(row.pipeline),
		status: toPipelineStatus(row.pipeline_status)
	};
}
/** 读闸门状态（房间不存在 → undefined；未声明流水线的房间也返回缺省 running） */
function getPipelineStatus(db, roomId) {
	return loadPipeline(db, roomId)?.status;
}
/**
* 写流水线定义（rooms.pipeline JSON，camelCase 键；room 不存在返回 false）。
* 不覆盖 pipeline_status——闸门状态由 setPipelineStatus / create 流程单独管理。
*/
function writePipelineDefinition(db, roomId, definition) {
	const result = db.prepare("UPDATE rooms SET pipeline = ? WHERE id = ?").run(serializePipelineDefinition(definition), roomId);
	return Number(result.changes) > 0;
}
/** 写闸门状态（running|paused；room 不存在返回 false） */
function setPipelineStatus(db, roomId, status) {
	const result = db.prepare("UPDATE rooms SET pipeline_status = ? WHERE id = ?").run(status, roomId);
	return Number(result.changes) > 0;
}
/** 房间任务表（按 seq 升序 = 执行顺序） */
function listRoomTasks(db, roomId) {
	return db.prepare(`SELECT ${ROOM_TASK_COLUMNS} FROM room_tasks WHERE room_id = ? ORDER BY seq ASC`).all(roomId).map(rowToTask);
}
/** 按 (room_id, task_id) 取单条；不存在返回 undefined */
function getRoomTask(db, roomId, taskId) {
	const row = db.prepare(`SELECT ${ROOM_TASK_COLUMNS} FROM room_tasks WHERE room_id = ? AND task_id = ?`).get(roomId, taskId);
	return row === void 0 ? void 0 : rowToTask(row);
}
/** 取房间当前 active 任务（partial unique 索引保证每房最多一条）；无则 undefined */
function getActiveRoomTask(db, roomId) {
	const row = db.prepare(`SELECT ${ROOM_TASK_COLUMNS} FROM room_tasks WHERE room_id = ? AND status = 'active' LIMIT 1`).get(roomId);
	return row === void 0 ? void 0 : rowToTask(row);
}
/**
* 按 stage_child（当前阶段派发的子会话 id）反查任务行；未命中 undefined（迟到/无关事件守卫用）。
* **只匹配 active 行**：sticky 阶段的 `stage_child` 在全流程恒为同一 childId，而终态任务冻结时
* 不清空它（设计 §22.3）——同房间可能同时存在「旧终态行 + 新 active 行」持有同一 childId，
* 不限定 active 会依赖未定义的扫描顺序，可能把合法结算当迟到事件吞掉。
*/
function findRoomTaskByStageChild(db, roomId, stageChild) {
	const row = db.prepare(`SELECT ${ROOM_TASK_COLUMNS} FROM room_tasks WHERE room_id = ? AND stage_child = ? AND status = 'active' LIMIT 1`).get(roomId, stageChild);
	return row === void 0 ? void 0 : rowToTask(row);
}
/** 房间任务数（state/REST 摘要用） */
function countRoomTasks(db, roomId) {
	return db.prepare("SELECT COUNT(*) AS n FROM room_tasks WHERE room_id = ?").get(roomId).n;
}
/** 首个 work 段（队列激活/回退缺省目标）；定义里没有 work 段 → undefined */
function firstWorkStage(definition) {
	return definition.stages.find((stage) => stage.kind === "work");
}
/**
* 批量建任务（依赖已声明的流水线定义确定首段）：
* - task_id 由 gen.taskId() 生成（Host = `task-<uuid>`）；seq 从房内 MAX(seq)+1 连续递增；
* - **首条 active + stage=首 work 段 + stage_status=pending**，其余 queued（stage=''、pending）；
* - 一房一 active 不变式：已有 active 任务 → PipelineDataError('active-task-exists')。
* 整批同一事务（任一插入失败整批回滚）。
*
* @returns 新任务行（按 seq 升序）
*/
function createRoomTasks(db, input) {
	const snapshot = loadPipeline(db, input.roomId);
	if (snapshot === void 0) throw new PipelineDataError("room-not-found", `会话 ${input.roomId} 未开启 TeamAgents 群聊`);
	if (snapshot.definition === null) throw new PipelineDataError("pipeline-not-declared", `会话 ${input.roomId} 未声明流水线`);
	const firstWork = firstWorkStage(snapshot.definition);
	if (firstWork === void 0) throw new PipelineDataError("pipeline-no-work-stage", `会话 ${input.roomId} 的流水线没有 work 段`);
	if (input.tasks.length === 0) throw new PipelineDataError("empty-task-list", "任务清单为空");
	return db.transaction(() => {
		if (getActiveRoomTask(db, input.roomId) !== void 0) throw new PipelineDataError("active-task-exists", `会话 ${input.roomId} 已有 active 任务（一房最多一个）`);
		const max = db.prepare("SELECT COALESCE(MAX(seq), 0) AS max FROM room_tasks WHERE room_id = ?").get(input.roomId);
		const now = input.gen.now();
		const insert = db.prepare("INSERT INTO room_tasks (room_id, task_id, seq, title, detail, stage, stage_status, stage_child, attempts, dispatch_no, status, artifacts, handoff, handoff_path, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 0, 0, ?, ?, ?, NULL, ?, ?)");
		try {
			input.tasks.forEach((task, index) => {
				const active = index === 0;
				insert.run(input.roomId, input.gen.taskId(), max.max + index + 1, task.title, task.detail ?? "", active ? firstWork.id : "", "pending", active ? "active" : "queued", "[]", "", now, now);
			});
		} catch (error) {
			if (isConstraintViolation(error)) throw new PipelineDataError("task-conflict", `会话 ${input.roomId} 建任务冲突（task_id 或 seq 重复）：整批已回滚；请重试或 teardown 后重建流水线`);
			throw error;
		}
		return listRoomTasks(db, input.roomId).filter((task) => task.seq > max.max);
	})();
}
/**
* 声明流水线并建任务（原子）：已声明流水线的房间拒绝（D44「一房一流水线」，先 teardown），
* 任务板容量不足拒绝（§24.5 / D64：计数 = 全部历史行含终态 + 本次新建条数，**严格上限**，
* 拒绝时给准确数字），随后写 rooms.pipeline + rooms.pipeline_status='running' 并批量建任务
* （首条激活）。
*/
function createPipeline(db, input) {
	return db.transaction(() => {
		const snapshot = loadPipeline(db, input.roomId);
		if (snapshot === void 0) throw new PipelineDataError("room-not-found", `会话 ${input.roomId} 未开启 TeamAgents 群聊`);
		if (snapshot.definition !== null) throw new PipelineDataError("pipeline-already-declared", `会话 ${input.roomId} 已声明流水线（先 teardown 再重建）`);
		const existing = countRoomTasks(db, input.roomId);
		const incoming = input.tasks.length;
		if (existing + incoming > 200) throw new PipelineDataError("room-task-limit", `会话 ${input.roomId} 的任务板容量不足（当前 ${existing} 行 + 本次 ${incoming} 条 / 上限 200 行，含已完成/已取消的历史任务）`);
		writePipelineDefinition(db, input.roomId, input.definition);
		setPipelineStatus(db, input.roomId, "running");
		return createRoomTasks(db, {
			roomId: input.roomId,
			tasks: input.tasks,
			gen: input.gen
		});
	})();
}
/** RoomTaskPatch → SET 片段（只拼出现过的键；artifacts 走 JSON 序列化；undefined = 不动，null = 清空） */
function patchAssignments(patch) {
	const columns = [];
	const values = [];
	if (patch.stage !== void 0) {
		columns.push("stage = ?");
		values.push(patch.stage);
	}
	if (patch.stageStatus !== void 0) {
		columns.push("stage_status = ?");
		values.push(patch.stageStatus);
	}
	if (patch.stageChild !== void 0) {
		columns.push("stage_child = ?");
		values.push(patch.stageChild);
	}
	if (patch.attempts !== void 0) {
		columns.push("attempts = ?");
		values.push(patch.attempts);
	}
	if (patch.dispatchNo !== void 0) {
		columns.push("dispatch_no = ?");
		values.push(patch.dispatchNo);
	}
	if (patch.artifacts !== void 0) {
		columns.push("artifacts = ?");
		values.push(serializeArtifacts(patch.artifacts));
	}
	if (patch.handoff !== void 0) {
		columns.push("handoff = ?");
		values.push(patch.handoff);
	}
	if (patch.handoffPath !== void 0) {
		columns.push("handoff_path = ?");
		values.push(patch.handoffPath);
	}
	return {
		columns,
		values
	};
}
/**
* 更新任务行（当前阶段/状态/计数/产物/handoff）：
* - 行不存在或已是终态 → false（终态冻结：passed/failed/cancelled 行不再被任何事件改写；
*   读侧预检 + SQL `status NOT IN (...)` 前置双保险，与 finishRoomTask 同口径）；
* - 空 patch 是合法 no-op（返回 true，不碰 updated_at）；
* - 成功时写 updated_at=now。
* @returns 是否落库（被终态挡住也是 false）
*/
function updateRoomTask(db, input) {
	const current = getRoomTask(db, input.roomId, input.taskId);
	if (current === void 0 || isTerminalRoomTaskStatus(current.status)) return false;
	const assignment = patchAssignments(input.patch);
	if (assignment.columns.length === 0) return true;
	const result = db.prepare(`UPDATE room_tasks SET ${assignment.columns.join(", ")}, updated_at = ? WHERE room_id = ? AND task_id = ? AND status NOT IN ('passed', 'failed', 'cancelled')`).run(...assignment.values, input.now, input.roomId, input.taskId);
	return Number(result.changes) > 0;
}
/**
* 终态写入（passed/failed/cancelled）：与 patch 同一 UPDATE 落库。
* - 行不存在或已是终态 → false（终态行不可再被更新，含重复迟到结算）；
* - stage/stage_status 的冻结值由调用方通过 patch 传入（本层不臆断），status 即本次终态。
* @returns 是否落库
*/
function finishRoomTask(db, input) {
	const current = getRoomTask(db, input.roomId, input.taskId);
	if (current === void 0 || isTerminalRoomTaskStatus(current.status)) return false;
	const assignment = patchAssignments(input.patch ?? {});
	const result = db.prepare(`UPDATE room_tasks SET ${assignment.columns.length > 0 ? `${assignment.columns.join(", ")}, ` : ""}status = ?, updated_at = ? WHERE room_id = ? AND task_id = ? AND status NOT IN ('passed', 'failed', 'cancelled')`).run(...assignment.values, input.status, input.now, input.roomId, input.taskId);
	return Number(result.changes) > 0;
}
/**
* 激活下一条排队任务（上一任务 passed 的同一结算事务里调用）：
* - 取 seq 最小的 queued 行 → status=active、stage=首 work 段、stage_status=pending、stage_child=NULL；
* - 已有 active 任务 / 没有 queued 行 / 未声明流水线 / 无 work 段 → undefined（幂等 no-op，不抛）；
* @returns 激活后的任务行
*/
function activateNextRoomTask(db, input) {
	const snapshot = loadPipeline(db, input.roomId);
	if (snapshot === void 0 || snapshot.definition === null) return void 0;
	const firstWork = firstWorkStage(snapshot.definition);
	if (firstWork === void 0) return void 0;
	if (getActiveRoomTask(db, input.roomId) !== void 0) return void 0;
	const next = db.prepare("SELECT task_id FROM room_tasks WHERE room_id = ? AND status = 'queued' ORDER BY seq ASC LIMIT 1").get(input.roomId);
	if (next === void 0) return void 0;
	const result = db.prepare("UPDATE room_tasks SET status = 'active', stage = ?, stage_status = 'pending', stage_child = NULL, updated_at = ? WHERE room_id = ? AND task_id = ? AND status = 'queued'").run(firstWork.id, input.now, input.roomId, next.task_id);
	if (Number(result.changes) === 0) return void 0;
	return getRoomTask(db, input.roomId, next.task_id);
}
/**
* 重开 failed 任务（`pipeline_control retry` 的失败恢复路径，设计 §22.3 图一）：
* failed → active、回首 work 段 pending、stage_child 清空、**attempts 重置为 1**（新预算）。
* 只有 failed 行可重开（passed/cancelled 是冻结终态，不在此列）；房间已有别的 active 任务或
* 行不是 failed → false（受控拒绝）。
* `stage` 必须是该房间流水线里已声明的 **work** 段（F5）；不合法抛 `PipelineDataError`
* (`invalid-work-stage`)，防止调用方传错阶段导致从错误阶段重开。
* @returns 是否重开
*/
function reopenFailedRoomTask(db, input) {
	const current = getRoomTask(db, input.roomId, input.taskId);
	if (current === void 0 || current.status !== "failed") return false;
	if (getActiveRoomTask(db, input.roomId) !== void 0) return false;
	const snapshot = loadPipeline(db, input.roomId);
	if (snapshot === void 0 || snapshot.definition === null) throw new PipelineDataError("pipeline-not-declared", `会话 ${input.roomId} 未声明流水线，failed 任务无处重开`);
	const target = snapshot.definition.stages.find((stage) => stage.id === input.stage);
	if (target === void 0 || target.kind !== "work") throw new PipelineDataError("invalid-work-stage", `重开目标阶段「${input.stage}」不是已声明的 work 段（会话 ${input.roomId}）：retry failed 必须回 work 执行段`);
	const result = db.prepare("UPDATE room_tasks SET status = 'active', stage = ?, stage_status = 'pending', stage_child = NULL, attempts = 1, updated_at = ? WHERE room_id = ? AND task_id = ? AND status = 'failed'").run(input.stage, input.now, input.roomId, input.taskId);
	return Number(result.changes) > 0;
}
/**
* 任务 → cancelled（`pipeline_control skip` 的数据面；M12 / T3c 审查 M10：服务层不再直写
* room_tasks，所有台账写都收敛到本层）。
*
* 这是「failed → cancelled」唯一允许的显式例外：failed 虽是终态冻结，但「跳过这条耗尽失败的
* 任务、让队列继续」是 §22.7 明写的队列动作；passed / cancelled 仍按终态守卫拒绝（cancelled
* 本身就是终态，不可再改）。queued / active 同样可取消（active 的「先停阶段」由调用方做）。
*
* @returns 是否落库（行不存在 / passed / cancelled / 并发状态变化 → false）
*/
function cancelRoomTask(db, input) {
	const current = getRoomTask(db, input.roomId, input.taskId);
	if (current === void 0) return false;
	if (current.status === "passed" || current.status === "cancelled") return false;
	const result = db.prepare("UPDATE room_tasks SET status = 'cancelled', updated_at = ? WHERE room_id = ? AND task_id = ? AND status IN ('queued', 'active', 'failed')").run(input.now, input.roomId, input.taskId);
	return Number(result.changes) > 0;
}
/**
* 删除房间全部任务行（teardown 的第二步；不碰 rooms.pipeline，定义清理走 teardownPipeline）。
* @returns 删除行数
*/
function deleteRoomTasks(db, roomId) {
	const result = db.prepare("DELETE FROM room_tasks WHERE room_id = ?").run(roomId);
	return Number(result.changes);
}
/**
* 拆除流水线（`teamagents_pipeline_control teardown` 的数据面，单事务）：
* 1. 在途（非终态）任务先收尾为 cancelled（设计 §22.3 teardown 收尾口径）；
* 2. 删除 room_tasks 整表（房间内全部任务行）；
* 3. 清 rooms.pipeline=NULL、rooms.pipeline_status='running'（闸门不复存在，回到未声明缺省）。
* room_messages 播报历史不在此列（保留）。
* @returns cancelled = 收尾任务数，deleted = 删除任务数
*/
function teardownPipeline(db, input) {
	return db.transaction(() => {
		const cancelled = db.prepare("UPDATE room_tasks SET status = 'cancelled', updated_at = ? WHERE room_id = ? AND status NOT IN ('passed', 'failed', 'cancelled')").run(input.now, input.roomId);
		const deleted = deleteRoomTasks(db, input.roomId);
		db.prepare("UPDATE rooms SET pipeline = NULL, pipeline_status = 'running' WHERE id = ?").run(input.roomId);
		return {
			cancelled: Number(cancelled.changes),
			deleted
		};
	})();
}
/** 零写入的不可用结论 */
function unavailable(reason) {
	return {
		status: "unavailable",
		correctedMembers: 0,
		correctedStages: 0,
		correctedMemberNames: [],
		reason
	};
}
/** 零改动的成功结论（对账跑通、没有需要纠正的行） */
function nothingToDo() {
	return {
		status: "ok",
		correctedMembers: 0,
		correctedStages: 0,
		correctedMemberNames: [],
		reason: ""
	};
}
/**
* 宿主列举行 → childId → activity 索引：
* - 只收 `kind === 'child'` 的行（`diagnostic` 是坏分支诊断，不是活性证据）；
* - `id` 非空字符串、`activity` 是 `running|inactive` 才进索引（未知形态不猜）。
*/
function activityIndex(entries) {
	const index = /* @__PURE__ */ new Map();
	for (const entry of entries) {
		if (entry === null || typeof entry !== "object") continue;
		const row = entry;
		if (row.kind !== "child") continue;
		if (typeof row.id !== "string" || row.id === "") continue;
		if (row.activity !== "running" && row.activity !== "inactive") continue;
		index.set(row.id, row.activity);
	}
	return index;
}
/** 错误摘要（与 dispatch.ts 的 errorText 同风格：typed 错误附带 code 便于定位） */
function errorText$4(error) {
	if (error instanceof Error) {
		const code = error.code;
		return typeof code === "string" && code !== "" ? `${error.message}（${code}）` : error.message;
	}
	return String(error);
}
/** 调用方信号是否已取消（包一层：避免同一函数里两处直接比较被 TS 窄化掉） */
function isAborted(signal) {
	return signal !== void 0 && signal.aborted;
}
/**
* 列举的子会话活性：成功给出索引，失败给出不可用原因（绝不抛错、绝不写库）。
*
* **P0 纪律（修复轮 3）**：接收 subagents **服务对象**而不是解构出来的裸函数，并且必须
* **方法调用** `subagents.listDescendants(...)`。宿主 `ctx.subagents` 是 Cordis traceable
* service proxy，其方法实现（dsh-subagent 运行时 `listDescendants(rootSessionId, signal)`)
* 内部读 `this.ctx`——只有方法调用才绑定 `this`；解构后裸调用在生产会
* `TypeError: Cannot read properties of undefined (reading 'ctx')`，被本文件的 catch 吞成
* 永久 `unavailable`（测试假件若是 arrow function 则永远发现不了）。测试假件已改为依赖
* `this` 的对象方法，把这一条钉成回归闸门。
*/
async function readActivities(subagents, roomId, opts) {
	const callerSignal = opts.signal;
	if (isAborted(callerSignal)) return {
		ok: false,
		reason: "调用已取消，未做任何改动"
	};
	if (typeof subagents.listDescendants !== "function") return {
		ok: false,
		reason: "宿主 subagents 服务未提供 listDescendants（读不到子会话活性）"
	};
	const timeoutMs = opts.timeoutMs ?? 5e3;
	const controller = new AbortController();
	let cancelledByCaller = false;
	const onCallerAbort = () => {
		cancelledByCaller = true;
		controller.abort();
	};
	callerSignal?.addEventListener("abort", onCallerAbort, { once: true });
	let timer;
	let timedOut = false;
	try {
		const timeout = new Promise((_resolve, reject) => {
			timer = setTimeout(() => {
				timedOut = true;
				controller.abort();
				reject(/* @__PURE__ */ new Error(`listDescendants 超时（${timeoutMs}ms）`));
			}, timeoutMs);
		});
		const entries = await Promise.race([subagents.listDescendants(roomId, controller.signal), timeout]);
		if (isAborted(callerSignal)) return {
			ok: false,
			reason: "调用已取消，未做任何改动"
		};
		return {
			ok: true,
			activities: activityIndex(entries)
		};
	} catch (error) {
		return {
			ok: false,
			reason: timedOut ? `宿主列举子会话超时（${timeoutMs}ms）` : cancelledByCaller ? "调用已取消，未做任何改动" : `宿主列举子会话失败：${errorText$4(error)}`
		};
	} finally {
		if (timer !== void 0) clearTimeout(timer);
		callerSignal?.removeEventListener("abort", onCallerAbort);
	}
}
/**
* 房间活性对账（M14 / D63，设计 §24.4）：一次 `listDescendants(roomId)` 后按强证据纠正
* 成员行与流水线闸门；不可用（服务缺失 / 超时 / 列举抛错 / 调用取消）返回 `unavailable`
* 且**零写入**。可重复调用（幂等）：非 running 行、已被纠正过的行、已暂停的流水线都不再动作。
*
* 房间不存在抛 `RoomError('room-not-enabled')`（与 dispatch 同口径；工具层映射三段式）。
*/
async function reconcileRoom(deps, roomId, opts = {}) {
	const db = deps.openDb();
	const room = loadDispatchRoom(db, roomId);
	if (room === void 0) throw new RoomError("room-not-enabled", roomId, `会话 ${roomId} 未开启 TeamAgents 群聊`, "活性对账只对已开启群聊的房间有意义；先在该会话上开启群聊，或确认会话 id 无误。");
	const subagents = deps.subagents;
	if (typeof subagents?.listDescendants !== "function") return unavailable("宿主 subagents 服务未提供 listDescendants（读不到子会话活性）");
	const read = await readActivities(subagents, roomId, opts);
	if (!read.ok) return unavailable(read.reason);
	const activities = read.activities;
	const lostMembers = room.members.filter((member) => member.memberStatus === "running" && member.childSessionId !== null && activities.get(member.childSessionId) === "inactive");
	const activeTask = getActiveRoomTask(db, roomId);
	const lostStage = activeTask !== void 0 && activeTask.stageStatus === "running" && activeTask.stageChild !== null && activities.get(activeTask.stageChild) === "inactive" ? activeTask : void 0;
	const shouldPause = lostStage !== void 0 && getPipelineStatus(db, roomId) !== "paused";
	if (lostMembers.length === 0 && !shouldPause) return nothingToDo();
	return {
		status: "ok",
		...db.transaction(() => {
			let correctedMembers = 0;
			const correctedMemberNames = [];
			for (const member of lostMembers) {
				if (!markMemberInactive(db, {
					roomId,
					roleId: member.roleId,
					childSessionId: member.childSessionId
				})) continue;
				correctedMembers += 1;
				correctedMemberNames.push(member.name);
				postSystemMessage(db, roomId, `${member.name} 已失联（对账纠正）：按结束处理`, deps.gen);
			}
			let correctedStages = 0;
			if (shouldPause && lostStage !== void 0) {
				if (setPipelineStatus(db, roomId, "paused")) {
					correctedStages = 1;
					postPipelineSystemMessage(db, {
						roomId,
						content: `${lostStage.stage} 阶段的子会话已不在运行（对账纠正），流水线已暂停`,
						meta: {
							taskId: lostStage.taskId,
							seq: lostStage.seq,
							stage: lostStage.stage,
							round: Math.max(lostStage.attempts, 1)
						},
						ts: deps.gen.now()
					});
				}
			}
			return {
				correctedMembers,
				correctedStages,
				correctedMemberNames
			};
		})(),
		reason: ""
	};
}
//#endregion
//#region
/** 循环层的可预期失败（三段式；status 供 REST 用） */
var LoopError = class extends Error {
	code;
	summary;
	hint;
	state;
	status;
	constructor(code, summary, hint, state, status = 400) {
		super(summary);
		this.code = code;
		this.summary = summary;
		this.hint = hint;
		this.state = state;
		this.status = status;
	}
};
function roomStateOf(roomId, flow) {
	if (flow === void 0) return `会话 ${roomId} 未开启 TeamAgents 群聊。`;
	if (!flow.enabled) return "本房间未启用流程（未声明流程角色）。";
	const loop = flow.loopState === "active" ? `循环中：${flow.loopTask}` : "空闲（未进入循环）";
	return `本房间流程角色：${flow.roles.join("、")}；当前状态：${loop}。`;
}
/**
* 进入循环（Lead 工具 / REST）：校验流程已启用、当前空闲、方案审阅已批准（如需要）。
* @returns 回执（任务 + 流程角色）
* @throws LoopError 三段式
*/
function startLoop(db, input) {
	const flow = loadRoomFlow(db, input.roomId);
	if (flow === void 0) throw new LoopError("room-not-enabled", `会话 ${input.roomId} 未开启 TeamAgents 群聊`, "先在空白会话上开启群聊（enable）再进入循环。", "请求未被处理，数据未改动。");
	if (!flow.enabled) throw new LoopError("flow-disabled", "本房间未启用流程，不能进入循环", "先给分组声明流程（teamagents_team action:update 传 flowTemplate），开房时启用；或在房间设置里启用流程。", roomStateOf(input.roomId, flow));
	if (flow.loopState === "active") throw new LoopError("loop-active", `本房间已在循环中（任务：${flow.loopTask}）`, "先用 teamagents_loop action:end 结束当前循环（会重置流程角色），再开始下一个任务。", roomStateOf(input.roomId, flow));
	const task = input.task.trim();
	if (task === "") throw new LoopError("task-required", "开始循环需要任务标识（task）", "task 传任务标题或编号（例如「T5 Web 控制台」），它用于播报与任务板对齐。", roomStateOf(input.roomId, flow));
	let nextPlanReview = flow.planReview;
	if (flow.requireReview) {
		const review = flow.planReview;
		if (review === null) throw new LoopError("review-required", "本房间要求「进入循环前有方案审阅批准」，当前没有批准记录", "让「任务规划」审阅总方案与任务清单后调用 teamagents_plan_approve（只有任务规划能签发）。", roomStateOf(input.roomId, flow));
		if (review.tasks.length > 0 && !review.tasks.some((entry) => entry === task)) throw new LoopError("review-task-missing", `方案审阅批准里没有任务「${task}」`, `批准覆盖的任务：${review.tasks.join("、")}；让任务规划重新批准并包含该任务。`, roomStateOf(input.roomId, flow));
		if (review.consumed.includes(task)) throw new LoopError("review-task-consumed", `任务「${task}」已经用掉了方案审阅批准`, "同一个任务只能进入一次循环；再开一轮需要任务规划重新审阅批准。", roomStateOf(input.roomId, flow));
		nextPlanReview = {
			...review,
			consumed: [...review.consumed, task]
		};
	}
	const now = input.gen.now();
	db.transaction(() => {
		db.prepare("UPDATE rooms SET loop_state = 'active', loop_task = ?, last_activity = ? WHERE id = ?").run(task, now, input.roomId);
		if (nextPlanReview !== null) db.prepare("UPDATE rooms SET plan_review = ? WHERE id = ?").run(JSON.stringify(nextPlanReview), input.roomId);
		postSystemMessage(db, input.roomId, `任务「${task}」进入开发循环（流程角色：${flow.roles.join("、")}）`, input.gen);
	})();
	return {
		ok: true,
		task,
		roles: flow.roles,
		requireReview: flow.requireReview
	};
}
/** 流程角色对应的成员行（按名册顺序；名字大小写不敏感） */
function flowMembersOf(db, roomId, roles) {
	const room = loadDispatchRoom(db, roomId);
	if (room === void 0) return [];
	const wanted = new Set(roles.map((role) => role.toLowerCase()));
	return room.members.filter((member) => wanted.has(member.name.toLowerCase()));
}
/**
* 退出循环（Lead 工具 / REST）：把这些流程角色重置为「未激活」并清空簿记——
* 在跑的先 interrupt（不静默丢弃运行），随后 child/状态/计数归零（与 reset_team 单成员同口径）。
* @throws LoopError 三段式（未在循环 / 中断不可用 / 中断失败）
*/
function endLoop(db, deps, input) {
	const flow = loadRoomFlow(db, input.roomId);
	if (flow === void 0) throw new LoopError("room-not-enabled", `会话 ${input.roomId} 未开启 TeamAgents 群聊`, "先开启群聊再结束循环。", "请求未被处理，数据未改动。");
	if (!flow.enabled) throw new LoopError("flow-disabled", "本房间未启用流程", "未启用流程的房间没有循环状态，无需结束循环。", roomStateOf(input.roomId, flow));
	if (flow.loopState !== "active") throw new LoopError("loop-idle", "当前没有进行中的循环", "只有循环中（active）才需要结束；用 teamagents_loop action:status 查看状态。", roomStateOf(input.roomId, flow));
	const resetTargets = flowMembersOf(db, input.roomId, flow.roles).filter((member) => member.lifecycle !== "resident");
	const running = resetTargets.filter((member) => member.memberStatus === "running" && member.childSessionId !== null);
	const subagents = deps.subagents;
	if (running.length > 0 && (subagents === void 0 || typeof subagents.interrupt !== "function")) throw new LoopError("interrupt-unavailable", "结束循环失败：宿主 subagents 中断通道不可用", "当前宿主组合缺少 subagents.interrupt；重启 DSH 或检查插件服务组合后重试（循环状态未改动）。", roomStateOf(input.roomId, flow));
	let interrupted = 0;
	for (const member of running) try {
		subagents.interrupt(member.childSessionId, { kind: "user" });
		interrupted += 1;
	} catch (error) {
		throw new LoopError("interrupt-failed", `中断成员 ${member.name} 失败：${error instanceof Error ? error.message : String(error)}`, "稍后重试；已发出的中断指令不会回滚，刷新名册确认成员状态后再操作。", roomStateOf(input.roomId, flow));
	}
	const now = deps.gen.now();
	const systemSeq = db.transaction(() => {
		for (const member of resetTargets) db.prepare("UPDATE room_members SET child_session_id = NULL, child_name = NULL, member_status = 'not_started', dispatch_count = 0, write_scopes = '[]' WHERE room_id = ? AND role_id = ?").run(input.roomId, member.roleId);
		db.prepare("UPDATE rooms SET loop_state = 'idle', loop_task = '', last_activity = ? WHERE id = ?").run(now, input.roomId);
		const detail = input.summary === void 0 || input.summary.trim() === "" ? "" : `：${input.summary.trim()}`;
		return postSystemMessage(db, input.roomId, `循环结束（${input.verdict === "done" ? "完成" : "未完成"}）${detail}；${resetTargets.length} 个流程角色已重置`, deps.gen);
	})();
	return {
		ok: true,
		verdict: input.verdict,
		reset: resetTargets.length,
		interrupted,
		systemSeq
	};
}
/**
* 方案审阅批准（M26 / D84）：由「任务规划」在房间里签发；Lead 不能代写（工具层校验角色）。
* 批准覆盖给定的任务清单，`loop_start` 逐个消费。
* @throws LoopError 三段式（未启用流程 / 方案路径为空 / 任务清单为空）
*/
function approvePlan(db, input) {
	const flow = loadRoomFlow(db, input.roomId);
	if (flow === void 0) throw new LoopError("room-not-enabled", `会话 ${input.roomId} 未开启 TeamAgents 群聊`, "只有房间内的流程角色才能签发方案审阅批准。", "请求未被处理，数据未改动。");
	if (!flow.enabled) throw new LoopError("flow-disabled", "本房间未启用流程，方案审阅批准无意义", "先启用流程（分组 flowTemplate / 房间设置），再让任务规划批准方案。", roomStateOf(input.roomId, flow));
	const planPath = input.planPath.trim();
	if (planPath === "") throw new LoopError("task-required", "方案审阅批准需要方案路径（planPath）", "planPath 传方案文件的绝对路径或仓库相对路径，便于审计。", roomStateOf(input.roomId, flow));
	const tasks = [...new Set(input.tasks.map((task) => task.trim()).filter((task) => task !== ""))];
	if (tasks.length === 0) throw new LoopError("task-required", "方案审阅批准需要任务清单（tasks）", "tasks 传本批任务标题或编号（与 loop_start 的 task 一致），批准按任务逐个消费。", roomStateOf(input.roomId, flow));
	const now = input.gen.now();
	const review = {
		planPath,
		tasks,
		approvedAt: now,
		approvedBy: input.approvedBy,
		consumed: []
	};
	db.transaction(() => {
		db.prepare("UPDATE rooms SET plan_review = ?, last_activity = ? WHERE id = ?").run(JSON.stringify(review), now, input.roomId);
		postSystemMessage(db, input.roomId, `方案审阅已批准（${input.approvedBy}）：${planPath}，覆盖任务：${tasks.join("、")}`, input.gen);
	})();
	return {
		ok: true,
		planPath,
		tasks,
		approvedAt: now
	};
}
/**
* 循环内派发闸门（供 `dispatch` 工具在投递前调用）：返回拒绝理由；null = 放行。
* 规则（M26 / D83）：
* - 未启用流程 → 一律放行（旧行为不变）；
* - 流程角色 → 必须在 `active` 循环里，否则拒绝；
* - 非流程角色 → 只有常驻角色放行（任务型非流程角色也拒绝，避免绕过流程）。
*/
function flowDispatchRejection(flow, member) {
	if (!flow.enabled) return null;
	if (member.lifecycle === "resident") return null;
	if (flow.roles.some((role) => role.toLowerCase() === member.name.toLowerCase())) {
		if (flow.loopState === "active") return null;
		return {
			summary: `「${member.name}」是本房间的流程角色，但当前没有进行中的循环`,
			hint: "先用 teamagents_loop action:start（task 传任务标识）进入循环，再按问题派发；循环内顺序由你决定。"
		};
	}
	return {
		summary: `「${member.name}」既不是流程角色，也不是常驻角色，本房间不允许手动派发`,
		hint: `本房间流程角色：${flow.roles.join("、")}；只读取证请用常驻角色（如代码阅读），或把该角色加进流程声明。`
	};
}
function fail(summary, hint) {
	throw new FieldValidationError({
		field: "writeScopes",
		summary,
		hint
	});
}
/**
* 校验 + 规范化写域声明（设计 §24.6）：
* - `undefined` / 空数组 → `[]`（= 不参与比较）；
* - 每项按**路径等价**归一：trim → `\` → `/` → 按 `/` 切段丢弃空段与 `.` 段（合并重复 `/`、
*   去前导 `./`、去尾 `/` 都是它的推论）→ 拼回；
* - **拒绝**绝对路径（`/` 开头或盘符开头）与任何 `..` 段（写域必须落在工作区内）；
* - 拒绝非数组 / 含非字符串 / 归一后为空项；≤20 条、每条 ≤200 字符；最后去重（保序）。
*/
function normalizeWriteScopes(raw) {
	if (raw === void 0) return [];
	if (!Array.isArray(raw)) fail("writeScopes 必须是字符串数组（工作区相对路径）", "传字符串数组，例如 [\"plugins/teamagents/src/tools.ts\"]；不声明就省略该参数或传 []。");
	if (raw.length > 20) fail(`writeScopes 最多 20 条（收到 ${raw.length} 条）`, "只声明本次真正会改的目录/文件（到目录层级即可）；写得越粗，重叠提示越容易命中。");
	const normalized = raw.map((entry, index) => {
		if (typeof entry !== "string") fail(`writeScopes 第 ${index + 1} 项不是字符串（收到 ${JSON.stringify(entry)}）`, "writeScopes 是字符串数组，每项传工作区相对路径，例如 \"src/scopes.ts\"。");
		return normalizeOne(entry, index);
	});
	return [...new Set(normalized)];
}
/**
* 单项归一（M14-3 修复轮 1 口径：按路径等价归一，不再只做字面处理）：
* trim → `\`→`/` → 判绝对路径 → 按 `/` 切段丢弃空段与 `.` 段 → 判 `..` 段 → 拼回 →
* 空项拒绝 → 长度上限。
* `..` 段在**归一之前**判定（先判后拼）：`a/../b`、`../x` 都是拒绝而非静默解析成上级引用。
* 绝对路径也在切段之前判定：`/abs` 丢空段后会变成 `abs`，不能等到拼回再判。
*/
function normalizeOne(raw, index) {
	const where = `writeScopes 第 ${index + 1} 项`;
	const value = raw.trim().replace(/\\/g, "/");
	const failAbsolute = () => fail(`${where}「${raw.trim()}」是绝对路径`, "写域是**工作区相对路径**（如 plugins/teamagents/src/tools.ts），不要用 / 开头或盘符开头；无法表达成相对路径的写域就不要声明。");
	if (value.startsWith("/")) failAbsolute();
	const segments = value.split("/").filter((segment) => segment !== "" && segment !== ".");
	if (segments.includes("..")) fail(`${where}「${raw.trim()}」含 .. 段`, "写域必须落在工作区内：用工作区相对路径，不要用 .. 向上跳出；越界路径不参与重叠比较。");
	const normalized = segments.join("/");
	if (normalized === "") fail(`${where}「${raw.trim()}」归一后为空`, "写域要有具体的目录或文件名（例如 src）；空项没有意义，直接省略。");
	if (/^[A-Za-z]:/.test(normalized)) failAbsolute();
	if (normalized.length > 200) fail(`${where}过长（${normalized.length} 字符，上限 200）`, "写域只到目录或文件层级，别把整段路径说明塞进来；超出范围的改动写在 task 正文里。");
	return normalized;
}
/**
* 两个规范化写域是否重叠（设计 §24.6）：相等，或一方是另一方以 `/` 为边界的目录前缀。
* `src` vs `src/a.ts` 重叠；`srcx` vs `src/a` 不重叠。空串（validate 已拒绝，防御性处理）不重叠。
*/
function overlaps(a, b) {
	if (a === "" || b === "") return false;
	if (a === b) return true;
	const [shorter, longer] = a.length < b.length ? [a, b] : [b, a];
	return longer.startsWith(`${shorter}/`);
}
/**
* 本次声明与「其它 running 成员」的逐对重叠（设计 §24.6）：按 others 顺序、其声明顺序、
* 本次声明顺序产出；同一 (成员, mine, theirs) 只出现一次（稳定顺序，便于提示文案稳定）。
* 调用方负责只传入「其它」成员（目标成员自身不比较）且只传 running 行。
*/
function findScopeConflicts(mine, others) {
	const conflicts = [];
	const seen = /* @__PURE__ */ new Set();
	for (const other of others) for (const theirs of other.scopes) for (const myScope of mine) {
		if (!overlaps(myScope, theirs)) continue;
		const key = `${other.name}\u0000${myScope}\u0000${theirs}`;
		if (seen.has(key)) continue;
		seen.add(key);
		conflicts.push({
			name: other.name,
			mine: myScope,
			theirs
		});
	}
	return conflicts;
}
/**
* 重叠提示的一行文案（附在 teamagents_dispatch 工具结果 `writeScopeNotice` 里，不写群消息）：
* 按成员分组列出「本次声明 ↔ 对方声明」的重叠对，并明确「只提示不阻止」与「最终 diff 由 Lead 复核」。
* 空冲突返回空串（调用方据此不带该键）。
*/
function formatWriteScopeNotice(conflicts) {
	if (conflicts.length === 0) return "";
	const byName = /* @__PURE__ */ new Map();
	for (const conflict of conflicts) {
		const pairs = byName.get(conflict.name) ?? [];
		pairs.push(`${conflict.mine} ↔ ${conflict.theirs}`);
		byName.set(conflict.name, pairs);
	}
	return `写域重叠（建议性提示，不阻止派发）：${[...byName].map(([name, pairs]) => `${name}（${pairs.join("、")}）`).join("；")}。只提示不阻止，最终 diff 仍由 Lead 复核。`;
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
	const loaded = loadDispatchRoom(db, input.sessionId);
	if (loaded === void 0) throw new RoomError("room-not-enabled", input.sessionId, `会话 ${input.sessionId} 未开启 TeamAgents 群聊`, "只有房间的 Lead 能派发任务；先在该会话上开启群聊。");
	let room = loaded;
	if (typeof input.task !== "string" || input.task.trim() === "") throw new DispatchError("task-invalid", input.sessionId, "task 必须是非空字符串", "把要派发的任务正文放进 task；补充材料放可选的 context。", "请求未被处理，数据未改动。");
	if (input.context !== void 0 && typeof input.context !== "string") throw new DispatchError("task-invalid", input.sessionId, "context 必须是字符串（可选字段）", "context 传补充上下文文本，或直接省略。", "请求未被处理，数据未改动。");
	const writeScopes = normalizeWriteScopes(input.writeScopes);
	const found = room.members.find((entry) => entry.name.toLowerCase() === input.role.toLowerCase());
	if (found === void 0) throw new DispatchError("member-not-found", input.sessionId, `名册里没有角色「${input.role}」`, "role 传名册里的角色名（不区分大小写）；先用 teamagents_roster 查看当前名册。", rosterState(room));
	let member = found;
	const roomFlow = loadRoomFlow(db, room.sessionId);
	if (roomFlow !== void 0) {
		const rejection = flowDispatchRejection(roomFlow, found);
		if (rejection !== null) throw new DispatchError("flow-locked", input.sessionId, rejection.summary, rejection.hint, rosterState(room));
	}
	if (member.memberStatus === "running") {
		const refreshed = await refreshRunningMember(db, input.sessionId, member, deliveryDepsOf$1(deps), input.signal);
		if (refreshed.memberStatus === "running") {
			const oneShot = member.lifecycle === "task";
			throw new DispatchError("member-running", input.sessionId, oneShot ? `成员 ${member.name} 正在执行本轮任务` : `成员 ${member.name} 当前正在执行任务`, oneShot ? "等它这一轮结束（完成通知会发到群里）后再派；它的会话在本轮内保持不变，不等它退场——退场只发生在本轮任务结束时。" : "等待它的完成通知（任务结束后状态回空闲并在群里提示）或稍后重试；期间可先派发其他成员或自己推进。", rosterState(room));
		}
		member = refreshed;
		const reloaded = loadDispatchRoom(db, input.sessionId);
		if (reloaded !== void 0) {
			room = reloaded;
			const replacement = room.members.find((entry) => entry.roleId === member.roleId);
			if (replacement !== void 0) member = replacement;
		}
	}
	const signal = input.signal ?? new AbortController().signal;
	const context = input.context !== void 0 && input.context !== "" ? input.context : void 0;
	const bubbleArtifacts = extractArtifacts(`${input.task}\n${context ?? ""}`, room.scratchDir, room.sessionId);
	const scopeConflicts = writeScopes.length === 0 ? [] : findScopeConflicts(writeScopes, listRunningMemberWriteScopes(db, room.sessionId, member.roleId));
	const writeScopeNotice = scopeConflicts.length === 0 ? void 0 : formatWriteScopeNotice(scopeConflicts);
	const receipt = await deliverToMember(db, {
		room,
		member,
		spawnTask: input.task,
		...context === void 0 ? {} : { spawnContext: context },
		promptText: renderChatHead(room, "Lead", input.task) + (context === void 0 ? "" : `\n\n[补充上下文]\n${context}`),
		parent: input.parent,
		signal,
		writeScopes,
		appendBubble: (writer) => postLeadMessage(writer, room.sessionId, `@${member.name} ${input.task}`, deps.gen, JSON.stringify({
			to_role: member.name,
			...bubbleArtifacts.length > 0 ? { artifacts: bubbleArtifacts } : {}
		}))
	}, deliveryDepsOf$1(deps));
	return {
		ok: true,
		member: {
			name: member.name,
			status: "running",
			childSessionId: receipt.childSessionId
		},
		seq: receipt.seq ?? 0,
		...writeScopeNotice === void 0 ? {} : { writeScopeNotice }
	};
}
/** DispatchDeps → 投递能力（去 undefined 字段，便于 spread 语义清晰） */
function deliveryDepsOf$1(deps) {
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
* - resident（缺省）与 task（单任务）共用同一条复用规则（M24 / D80 收口）：子会话在群且状态
*   可续投（idle / running / error）→ 复用 `subagents.prompt`（delivery:'queue'；running 成员
*   本轮忙，queue 天然排到它下一回合；error 可重试→running）；not_started / ended →
*   `startActivation` 拉起（ended 重拉 = 新 childId 覆盖），首 prompt = 成员章程 + 任务。
*   两者差别只在**退场时机**：resident 跨轮一直复用；task 的本轮任务结束（流水线任务结算 /
*   reset_team）时被置 `ended`，于是下一轮自然拉起全新子会话——任务内仍可反复派发、上下文不丢。
* dispatch 工具在调用本函数前先拦 running（M14 / D63 起先对账再拦：真 running 才三段式
* 「等完成通知或稍后重试」）——那是「派任务」的编排语义；用户 @ 与成员 @ 走同一矩阵的 queue
* 语义（设计 §9.2「忙碌排队下一回合」）。
* 成员行落库与 caller 追加的房内消息（appendBubble）在同一事务里提交；失败映射三段式
* DispatchError（调用方按场景转 system 消息或直接抛给模型）。
*
* M14 / D63：进入复用判定前，若目标成员行是 running，先对账一次房间活性（设计 §24.4
* 触发点①，reconcile.ts）再按纠正后的状态走原矩阵；对账不可用/异常时沿用旧矩阵。
*/
async function deliverToMember(db, delivery, deps) {
	const { room, signal } = delivery;
	const member = await refreshRunningMember(db, room.sessionId, delivery.member, deps, signal);
	if (member.childSessionId !== null && member.memberStatus !== "not_started" && member.memberStatus !== "ended") {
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
				setMemberWriteScopes(db, {
					roomId: room.sessionId,
					roleId: member.roleId,
					scopes: delivery.writeScopes ?? []
				});
				return delivery.appendBubble?.(db, {
					mode: "prompt",
					childSessionId
				}) ?? null;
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
	const taken = await collectTakenChildNames(room, deps, signal);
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
			setMemberWriteScopes(db, {
				roomId: room.sessionId,
				roleId: member.roleId,
				scopes: delivery.writeScopes ?? []
			});
			if (delivery.quiet !== true) insertRoomMessage(db, {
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
			return delivery.appendBubble?.(db, {
				mode: "spawn",
				childSessionId: activation.childId
			}) ?? null;
		})();
		return {
			mode: "spawn",
			childSessionId: activation.childId,
			seq
		};
	}
}
/**
* running 行的活性对账助手（M14 / D63，设计 §24.4 触发点①②）：**只在目标成员行 running
* 时**触发一次房间对账（内部 ≤1 次 `listDescendants`，5s 超时），把「漏 subagent/end →
* 卡 running」的行按强证据纠正后重新读该成员行；调用方按返回行继续判定/投递
* （completed / 对账都回 idle → 复用 prompt；只有 ended 才拉起新子会话——本轮结束 / 停止 / rebuild）。
*
* 两个调用方共用这一份实现：`deliverToMember`（@ 路由 / 成员 mention 的复用判定前）与
* `dispatchToMember`（Lead 重派前的 running 拦截）。成本与保守边界：非 running 行零开销
* （不列举）；对账 `unavailable`（服务缺失 / 超时 / 列举抛错 / 调用取消）或对账自身异常 →
* 返回原行，沿用 v1.7.0 行为一字不变。对账是兜底增强、不是投递的一部分——绝不把它的失败
* 升级成投递失败。
*/
async function refreshRunningMember(db, sessionId, member, deps, signal) {
	if (member.memberStatus !== "running") return member;
	try {
		if ((await reconcileRoom({
			openDb: () => db,
			gen: deps.gen,
			subagents: deps.subagents
		}, sessionId, signal === void 0 ? {} : { signal })).status !== "ok") return member;
		return loadDispatchRoom(db, sessionId)?.members.find((entry) => entry.roleId === member.roleId) ?? member;
	} catch {
		return member;
	}
}
/**
* 拉起前收集「已被占用的子代理名」（M21 / D77）：房间名册里的**当前** child_name
* 只是有损快照（每个成员只存最新一个），而宿主 subagent catalog 是**持久**的——
* 单任务成员本轮退场、reset_team 清空名册后，旧名字仍留在 catalog 里。只按名册判重会让
* slug 从 `<base>`/`member-1` 重新开始，连续撞满 5 次后抛 DUPLICATE_AGENT_NAME。
* 这里把 `listDescendants`（可选服务）里的全部 child 名并入 taken，首次分配即避开历史名。
* 目录不可用（旧宿主 / 缺 sessionQuery / 取消 / 列举失败）→ 退回名册口径，不把列举
* 失败升级成派发失败（与对账同一条「兜底增强不参与投递成败」纪律）。
*/
async function collectTakenChildNames(room, deps, signal) {
	const names = room.members.map((entry) => entry.childName).filter((name) => name !== null);
	if (typeof deps.subagents.listDescendants !== "function") return names;
	try {
		const rows = await deps.subagents.listDescendants(room.sessionId, signal);
		for (const row of rows) {
			const entry = row;
			if (entry.kind === "child" && typeof entry.name === "string" && entry.name !== "") names.push(entry.name);
		}
	} catch {}
	return names;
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
		throw new DispatchError("model-preflight", sessionId, `角色「${member.name}」的模型路由预检失败：${errorText$3(error)}`, "修正角色配置（PUT /teamagents/roles/<id> 的 provider/model/reasoningEffort）或清空留为跟随 Lead；GET /teamagents/models 查看可用模型。", "请求未被处理，成员未拉起。");
	}
}
/** 拉起失败 → 三段式映射（preset 先判：其自愈路径与容量/撞名全然不同；限值含 §7.3 指引） */
function dispatchSpawnFailure(error, room, member) {
	const code = errorCodeOf(error);
	if (code === "agent-preset/not-found") return new DispatchError("agent-preset", room.sessionId, `角色「${member.name}」绑定的 Agent preset「${member.agentPreset}」不存在`, "在 TeamAgents 配置页重新选择该角色的 Agent 组合，或清空为「继承 Lead」（GET /teamagents/presets 查可用列表）；preset 在 DSH 启动时装载，新建/修好该 preset 后需重启 DSH 再重派——房间名册是开启时的快照，改角色库只影响之后开启的房间，未锁定的房间也可 disable 后再 enable 重建名册。", presetState(room, member));
	if (code === "PRESET_UNAVAILABLE") return new DispatchError("agent-preset", room.sessionId, `角色「${member.name}」的 Agent preset 不可用`, "当前 DSH 组合没有提供 agentPresets 服务，无法按 preset 拉起子代理：在配置页把该角色改回「继承 Lead」，或确认宿主的 agent-preset 插件已装载后重启 DSH（GET /teamagents/presets 查看服务是否可用）。", presetState(room, member));
	if (code === "agent-preset/invalid") return new DispatchError("agent-preset", room.sessionId, `角色「${member.name}」的 Agent preset 不可用`, "该 preset 的声明不可部署（例如缺服务或技能目录，激活失败）：修好 preset 后重启 DSH 再重派，或在配置页把该角色改回「继承 Lead」（GET /teamagents/presets 的 broken 字段可查原因）。", presetState(room, member));
	if (code === "ACTIVATION_LIMIT_REACHED") return new DispatchError("subagent-limit", room.sessionId, `并发子代理容量已满，无法拉起成员 ${member.name}`, "等待在跑成员结束（空闲成员不占槽，先跑完的会自动释放容量）后重试；或在 DSH 设置调高 maxActiveSubagents（默认 8）；或分批派发 / 改 @单人。", "请求未被处理，成员未拉起。");
	if (isDepthError(error)) return new DispatchError("subagent-limit", room.sessionId, `派发深度超限，无法拉起成员 ${member.name}（${errorText$3(error)}）`, "在 DSH 设置调高 maxDepth（默认 1），或换用顶层的普通会话做 Lead 房间。", "请求未被处理，成员未拉起。");
	if (code === "DUPLICATE_AGENT_NAME") return new DispatchError("name-conflict", room.sessionId, `成员 ${member.name} 的子代理名反复撞名（Lead 会话已有多名同名子代理）`, "用 teamagents_roster 查看已拉起的成员；或重命名角色（PUT /teamagents/roles/<id> 的 name）后重新派发。", "请求未被处理，成员未拉起。");
	return new DispatchError("subagent-failed", room.sessionId, `拉起成员 ${member.name} 失败：${errorText$3(error)}`, "稍后重试；若持续失败，检查角色配置与宿主 subagents 服务状态后重试。", "请求未被处理，成员未拉起。");
}
/** 投递失败 → 三段式映射（prompt 通道：冷恢复不可达/权限/容量等 RemoteError 家族） */
function dispatchFailure(error, sessionId, member) {
	const oneShot = member.lifecycle === "task";
	return new DispatchError("subagent-failed", sessionId, `向成员 ${member.name} 投递任务失败：${errorText$3(error)}`, oneShot ? "稍后重试；若持续失败，用 teamagents_roster 查看成员状态。单任务成员的会话在本轮内可复用：等它回空闲后重新派发即可；确需换新会话就等本轮结束（reset_team）或对它用 rebuild。房间尚未锁定时也可 disable 后重新 enable 重建名册。" : "稍后重试；若持续失败，用 teamagents_roster 查看成员状态。子会话可能已失效：在群里 @ 该成员触发重新拉起，或等其置「已结束」后重新派发（ended 会重拉新子会话）；房间尚未锁定时也可 disable 后重新 enable 重建名册。", "请求未被处理，成员状态未改动。");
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
* member_status 的中文标签（state 段可读性）。M8/D30；M24/D80：单任务成员的 `ended` 是
* 「退场」（本轮任务结束，可在下一轮再投递），与常驻成员的「已结束」区分为不同措辞。
*/
function memberStatusText$1(status, lifecycle) {
	switch (status) {
		case "not_started": return "未激活";
		case "running": return "工作中";
		case "idle": return "空闲";
		case "ended": return lifecycle === "task" ? "已退场" : "已结束";
		case "error": return "出错";
		default: return status;
	}
}
/** 错误摘要：宿主 typed 错误（SubagentError/RemoteError）附带 code 便于定位 */
function errorText$3(error) {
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
			warn$1(deps, "pre-step @ 路由失败，降级放行", error);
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
			warn$1(deps, `投递失败且错误消息落库失败（成员 ${target.name}）`, nested);
		}
	}
}
/** 诊断（logger 可选；诊断自身失败静默，绝不反向抛错） */
function warn$1(deps, summary, error) {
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
function stopReasonLabel$1(stopReason) {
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
*
* M24 / D80：`ended` 是终态（本轮退场 / 用户停止 / rebuild），同一 child 迟到或排队的 start
* 一律 ignored——否则行会翻回 running，让下一次派发命中复用条件、复活本应作废的旧会话。
* @returns updated / ignored（反查未命中=非本插件子代理，或事件形态异常）
*/
function applySubagentStart(db, info) {
	const childSessionId = typeof info?.id === "string" && info.id !== "" ? info.id : void 0;
	if (childSessionId === void 0) return "ignored";
	const member = findMemberByChild(db, childSessionId);
	if (member === void 0) return "ignored";
	if (member.memberStatus === "running" || member.memberStatus === "ended") return "ignored";
	db.prepare("UPDATE room_members SET member_status = 'running' WHERE room_id = ? AND role_id = ? AND child_session_id = ?").run(member.roomId, member.roleId, childSessionId);
	return "updated";
}
/**
* subagent/end → 状态机收口（§4.3）：completed → **idle** + system（两种会话策略同口径；
* 播报按策略区分措辞）；aborted → ended（M4 复用，无系统消息）；error/max-tokens/refusal/未知 →
* error + system（含结束原因标签；详细错误摘要由 M2-2 的 turn/end(error) 投影消息承载）。
*
* 幂等与终态守卫：`idle` 重复 end 只认第一次；**`ended` 是「本轮已退场」的终态**——同一 child
* 迟到/重复的 completed 一律 ignored，绝不把已退场成员翻回 idle（否则下一轮会复用旧会话，
* 与该 child 的 `fresh` 派生相矛盾）。
* @returns updated / ignored（反查未命中=非本插件子代理、形态异常、状态未变或已退场）
*/
function applySubagentEnd(db, info, ts) {
	const childSessionId = typeof info?.id === "string" && info.id !== "" ? info.id : void 0;
	if (childSessionId === void 0) return "ignored";
	const stopReason = typeof info?.stopReason === "string" && info.stopReason !== "" ? info.stopReason : "unknown";
	const member = findMemberByChild(db, childSessionId);
	if (member === void 0) return "ignored";
	if (stopReason === "completed") {
		if (member.memberStatus === "idle" || member.memberStatus === "ended") return "ignored";
		db.prepare("UPDATE room_members SET member_status = 'idle' WHERE room_id = ? AND role_id = ? AND child_session_id = ?").run(member.roomId, member.roleId, childSessionId);
		insertSystemMessage(db, member.roomId, member.lifecycle === "task" ? `${member.name} 已完成本轮这一步（会话保留到本轮结束）` : `${member.name} 已完成当前任务`, ts);
		return "updated";
	}
	if (stopReason === "aborted") {
		if (member.memberStatus === "ended") return "ignored";
		db.prepare("UPDATE room_members SET member_status = 'ended' WHERE room_id = ? AND role_id = ? AND child_session_id = ?").run(member.roomId, member.roleId, childSessionId);
		return "updated";
	}
	if (member.memberStatus === "ended") return "ignored";
	if (member.memberStatus === "error") return "ignored";
	db.prepare("UPDATE room_members SET member_status = 'error' WHERE room_id = ? AND role_id = ? AND child_session_id = ?").run(member.roomId, member.roleId, childSessionId);
	insertSystemMessage(db, member.roomId, `${member.name} 执行出错：${stopReasonLabel$1(stopReason)}`, ts);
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
* 常驻成员的压缩播报建议句（M12 / D58）：resident 会话全程复用同一子会话，压缩会损失
* 细节且 preset/技能面在拉起时装配（后续更新不感知）——提示 Lead/用户用 rebuild 换新会话。
* task 成员每阶段/每轮本就是新会话，不追加（Lead 也不追加，保持既有文案）。
* 用「；」并入同一行而不是 `\n` 另起一行：system 气泡是居中 pill（.ta-bubble-system 无
* pre-wrap），`\n` 会塌成空格，且完整后缀里已有「上下文已压缩」不宜重复。
*/
var COMPACTION_REBUILD_HINT = "建议 rebuild 换新会话以重装章程与技能面";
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
		if (event.type === "compaction/end" && event.data?.error === void 0) {
			const content = !isLead ? `${subject} ${COMPACTION_NOTICE_SUFFIX}；${COMPACTION_REBUILD_HINT}` : `${subject} ${COMPACTION_NOTICE_SUFFIX}`;
			return insertProjection(db, room, {
				roomId: room.sessionId,
				kind: "system",
				authorRoleId: null,
				authorName: "TeamAgents",
				content,
				ts: eventTime(event),
				sourceSession: sessionId,
				sourceSeq: event.seq,
				meta: null
			});
		}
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
				if (text.trim() === "") return { action: "skipped" };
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
				if (content.trim() === "") return { action: "skipped" };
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
			if (content.trim() === "") return { action: "skipped" };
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
		if (content.trim() === "") return { action: "skipped" };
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
/** gate 阶段最终回复末行的判定标记（大小写/空白容差；Host 只认标记，不做语义判定） */
var VERDICT_PATTERN = /^PIPELINE_VERDICT\s*:\s*(pass|fail)$/i;
/** 结算档案落盘目录名（`<scratch>/pipeline/<taskId>/<dispatch_no>-<round>-<stage>.md`） */
var ARCHIVE_DIR = "pipeline";
/** handoff 摘要行数预算（≤40 行；超出截断并标注全文档案路径） */
var HANDOFF_MAX_LINES = 40;
/** 简报里 [重做原因] 引用的上一轮 gate 结论摘要行数 */
var REDO_REASON_LINES = 10;
/** 任务累计产物路径上限 */
var ARTIFACT_LIMIT = 20;
/** 阶段要求段：work（执行段）——完成即过，收尾列产物路径 */
var WORK_REQUIREMENT_LINES = ["你是本阶段执行角色：按任务详情完成本阶段工作，把结果写进最终回复。", "收尾时在回复末尾列出产物路径（每行一个绝对路径），Host 会把它们交给下游阶段。"];
/** 阶段要求段：gate（门禁段）——判定协议 3 行（设计 §22.4 注入预算） */
var GATE_PROTOCOL_LINES = [
	"你是本阶段门禁：对照任务详情与上游交接审查/验证，正文逐条给出发现（带 文件:行号）。",
	"回复的最后一行必须精确写判定标记（仅此一行）：PIPELINE_VERDICT: pass 或 PIPELINE_VERDICT: fail",
	"不写标记或写成其它形态会被判为解析失败并暂停队列（不要用「通过」「不通过」等措辞代替标记）。"
];
/**
* 容量满派发失败的 system 播报提示（阶段保持 pending）。
* 注意（总审 N2）：capacity 场景下闸门仍是 running，T3 修复轮后 `pipeline_control resume`
* 在 running 下会被三段式拒绝（400）——这里不能给「resume 手动 kick」的陈旧指引，
* 正解是「等事件自动重派」（容量释放必伴随 subagent/end）+「manual 模式用 advance」。
*/
var LIMIT_BROADCAST_HINT = "阶段保持 pending，容量释放后会随下一个子代理事件（start/end）自动重派；manual 模式下由 Lead 用 pipeline_control advance 重派。";
/** 错误文本摘要（非 Error 也给出可读形态） */
function errorText$2(error) {
	if (error instanceof Error) return error.message;
	return String(error);
}
/** 诊断日志：绝不抛错（监听器纪律） */
function warn(deps, summary, error) {
	try {
		const detail = error === void 0 ? "" : `（${errorText$2(error)}）`;
		deps.logger?.warn?.(`[teamagents] ${summary}${detail}`);
	} catch {}
}
/** 文本行（去掉末尾空行，用于预算/截断）；空串 → [] */
function textLines(text) {
	if (text === "") return [];
	const lines = text.split(/\r\n|\r|\n/);
	while (lines.length > 0 && lines[lines.length - 1].trim() === "") lines.pop();
	return lines;
}
/** stopReason → 中文标签（与 member-status.ts 的文案同口径，供 error 族播报） */
function stopReasonLabel(stopReason) {
	switch (stopReason) {
		case "error": return "模型或传输失败";
		case "max-tokens": return "达到输出上限";
		case "refusal": return "拒绝了任务";
		default: return `未知结束原因（${stopReason}）`;
	}
}
/** 阶段角色名解析（名册快照，大小写不敏感；与 dispatch 的 role 解析同口径） */
function findMember(room, role) {
	const needle = role.trim().toLowerCase();
	return room.members.find((member) => member.name.trim().toLowerCase() === needle);
}
/** 阶段定义查找（坏定义里可能查不到；调用方按 error 收口） */
function stageOf$1(definition, stageId) {
	return definition.stages.find((stage) => stage.id === stageId);
}
/** 下一阶段（数组序；已末段 → undefined） */
function nextStageOf(definition, stageId) {
	const index = definition.stages.findIndex((stage) => stage.id === stageId);
	if (index < 0) return void 0;
	return definition.stages[index + 1];
}
/** 上一阶段（数组序；首段 / 未找到 → undefined；M8 用于判定 handoff 来源是否为紧邻上一阶段） */
function previousStageOf(definition, stageId) {
	const index = definition.stages.findIndex((stage) => stage.id === stageId);
	if (index <= 0) return void 0;
	return definition.stages[index - 1];
}
/**
* 回退目标：stage.failTo → 首个 work 段。
* create 校验已保证 failTo 指向 work；这里对**绕过 create 的脏数据**（failTo 指向 gate/未知段）
* 显式回落首个 work 段（审查修复 M3），避免回退落到 gate 形成未声明的重入。
*/
function failToStageOf(definition, stage) {
	if (stage.failTo !== void 0) {
		const target = stageOf$1(definition, stage.failTo);
		if (target !== void 0 && target.kind === "work") return target;
	}
	return firstWorkStage(definition);
}
/**
* 从上一阶段结算档案的文件名反解来源（`<dispatch_no>-<round>-<stage_id>.md`）。
* `handoff_path` 指向「上一阶段结算」的档案（成功/失败都归档），文件名里的 round 是那个阶段的
* **实际轮次**——多 failTo 环下靠 attempts±1 猜轮次会错标（审查修复 M10），读档案名是唯一
* 能确定「上一阶段是谁、在第几轮」的事实源。无档案（scratch 降级 / 无回复内容）或形态不认
* → null（调用方降级：轮次取 attempts、不附「重做原因」，宁可少一句也不编造失败）。
*/
function parseHandoffArchiveSource(handoffPath) {
	if (typeof handoffPath !== "string" || handoffPath === "") return null;
	const match = /^(\d+)-(\d+)-(.+)\.md$/.exec(path.basename(handoffPath));
	if (match === null) return null;
	const round = Number.parseInt(match[2], 10);
	if (!Number.isSafeInteger(round) || round < 1) return null;
	return {
		round,
		stageId: match[3]
	};
}
/**
* 解析 gate 阶段的判定标记：取 `lastAssistantMessage` 的**最后一个非空行**，匹配
* `^PIPELINE_VERDICT\s*:\s*(pass|fail)$`（忽略首尾空白与大小写）。
* `lastAssistantMessage` 缺失/非字符串/无标记/形态异常 → null（调用方按 error + 暂停收口，
* D47：不默认通过、不默认失败、不猜）。
*/
function parsePipelineVerdict(lastAssistantMessage) {
	if (typeof lastAssistantMessage !== "string") return null;
	const lines = textLines(lastAssistantMessage);
	for (let index = lines.length - 1; index >= 0; index -= 1) {
		const line = lines[index];
		if (line.trim() === "") continue;
		const match = VERDICT_PATTERN.exec(line.trim());
		if (match === null) return null;
		return match[1].toLowerCase() === "pass" ? "pass" : "fail";
	}
	return null;
}
/** 整行路径的列表前缀（`- ` / `* `，可重复出现） */
var LIST_MARKER = /^[-*]\s+/;
/** 整行路径尾部可能被写成的标点（`.`,`,`,`:` 等出现在路径内部是合法的，只剥尾部） */
var TRAILING_PUNCT = /[.,;:!?。，；：！？…]+$/;
/** Windows 盘符绝对路径（`C:\...` / `C:/...`） */
var DRIVE_ABSOLUTE = /^[A-Za-z]:[\\/].+$/;
/** UNC 绝对路径（`\\server\share\...`） */
var UNC_ABSOLUTE = /^\\\\[^\\/]+[\\/][^\\/]+/;
/** POSIX 绝对路径（`/...`；排除 `//` 开头的 UNC 变体） */
var POSIX_ABSOLUTE = /^\/(?!\/).+$/;
/** 去掉可选的列表前缀与首尾空白，剥尾部标点；剩余正文 */
function normalizeWholeLine(line) {
	let value = line.trim();
	while (LIST_MARKER.test(value)) value = value.replace(LIST_MARKER, "").trim();
	value = value.replace(TRAILING_PUNCT, "");
	while (value.endsWith("/") || value.endsWith("\\")) value = value.slice(0, -1);
	return value;
}
/** 修正 `.teamagents/<roomId>/` 相对路径为临时目录绝对路径（逃出临时目录 → null） */
function normalizeRelativeArtifact(value, scratchDir, roomId) {
	const base = scratchDir.replace(/[\\/]+$/, "");
	if (base === "") return null;
	const normalized = value.replace(/\\/g, "/");
	const prefix = `.teamagents/${roomId}/`.replace(/\\/g, "/");
	if (!normalized.startsWith(prefix)) return null;
	const rest = normalized.slice(prefix.length).replace(/^\/+/, "");
	if (rest === "") return null;
	const segments = rest.split("/").filter((segment) => segment !== "");
	if (segments.length === 0) return null;
	const joined = path.join(base, ...segments);
	const root = base.replace(/\\/g, "/");
	const candidate = joined.replace(/\\/g, "/");
	if (candidate.length <= root.length || !candidate.startsWith(`${root}/`)) return null;
	return joined;
}
/**
* 整行路径识别（设计 §22.5 新口径，比自由 token 识别严格）：
* 先 `stripCodeSpans`（代码块/行内代码内不识别，与 @ 解析同边界），逐行剥可选 `- ` / `* `
* 列表前缀与首尾空白，**整行**匹配 Windows 盘符 / UNC / POSIX 绝对路径或
* `.teamagents/<roomId>/` 相对前缀。返回 null = 该行不是一条纯路径。
*/
function parseWholeLineArtifact(line, scratchDir, roomId) {
	const value = normalizeWholeLine(line);
	if (value === "") return null;
	if (typeof scratchDir === "string" && scratchDir !== "") {
		const relative = normalizeRelativeArtifact(value, scratchDir, roomId);
		if (relative !== null) return relative;
	}
	if (DRIVE_ABSOLUTE.test(value) || UNC_ABSOLUTE.test(value) || POSIX_ABSOLUTE.test(value)) return value;
	return null;
}
/**
* 结算内容里的产物路径：extractArtifacts（scratch 前缀，D34 口径）∪ 整行路径识别。
* 去重保序：顺序 = 正文出现顺序（逐行扫描，行内先整行路径再 scratch 前缀 token）。
* 上限由调用方（{@link mergeArtifacts}）统一截断。
*/
function extractPipelineArtifacts(text, scratchDir, roomId) {
	const stripped = stripCodeSpans(text);
	if (stripped === "") return [];
	const out = [];
	const seen = /* @__PURE__ */ new Set();
	const push = (value) => {
		const key = value.replace(/\\/g, "/");
		if (seen.has(key)) return;
		seen.add(key);
		out.push(value);
	};
	for (const line of stripped.split(/\r\n|\r|\n/)) {
		const whole = parseWholeLineArtifact(line, scratchDir, roomId);
		if (whole !== null) {
			push(whole);
			continue;
		}
		for (const hit of extractArtifacts(line, scratchDir, roomId)) push(hit);
	}
	return out;
}
/**
* 任务累计产物合并：existing 在前、incoming 去重追加；上限 20（超出截断并标记）。
* 去重键 = 分隔符归一（`/` 与 `\` 视为同一路径），保留首次出现的原样形态。
*/
function mergeArtifacts(existing, incoming) {
	const seen = /* @__PURE__ */ new Set();
	const merged = [];
	const push = (value) => {
		const key = value.replace(/\\/g, "/");
		if (seen.has(key)) return false;
		if (merged.length >= ARTIFACT_LIMIT) return false;
		seen.add(key);
		merged.push(value);
		return true;
	};
	for (const value of existing) push(value);
	let truncated = false;
	for (const value of incoming) {
		const key = value.replace(/\\/g, "/");
		if (seen.has(key)) continue;
		if (!push(value)) truncated = true;
	}
	return {
		artifacts: merged,
		truncated
	};
}
/** 文件名安全化（task_id / stage_id 正常都在安全字符集内；防御脏数据） */
function safeFileSegment(value) {
	const normalized = value.replace(/[^A-Za-z0-9._-]/g, "_");
	return normalized === "" ? "_" : normalized;
}
/** 档案内容里的判定/结束原因行 */
function describeSettlement(verdict, stopReason) {
	if (verdict !== null) return verdict;
	return `（无判定；stopReason=${stopReason}）`;
}
/**
* 结算档案落盘：`<scratch_dir>/pipeline/<task_id>/<dispatch_no>-<round>-<stage>.md`
* （设计 §22.4：全文归档，台账 handoff 只存 ≤40 行摘要）。
* **绝不抛错**：scratch 不可用 / 写失败 → 返回 null（调用方降级：只存摘要 + system 警告）。
*/
function archiveSettlement(input) {
	if (typeof input.scratchDir !== "string" || input.scratchDir === "") return null;
	const dir = path.join(input.scratchDir, ARCHIVE_DIR, safeFileSegment(input.task.taskId));
	const round = Math.max(input.task.attempts, 1);
	const file = path.join(dir, `${input.task.dispatchNo}-${round}-${safeFileSegment(input.stageId)}.md`);
	const header = [
		"# 流水线阶段结算档案",
		"",
		`- 任务：#${input.task.seq}「${input.task.title}」`,
		`- 阶段：${input.stageId}`,
		`- 轮次：${round} / 上限 ${input.maxAttempts}`,
		`- 派发序号：${input.task.dispatchNo}`,
		`- 结束原因：${input.stopReason}`,
		`- 判定：${describeSettlement(input.verdict, input.stopReason)}`,
		"- 产物：",
		...input.artifacts.length === 0 ? ["  （无）"] : input.artifacts.map((artifact) => `  - ${artifact}`),
		"",
		"---",
		""
	].join("\n");
	try {
		mkdirSync(dir, { recursive: true });
		writeFileSync(file, `${header}${input.content === "" ? "（本阶段无最终回复内容）" : input.content}\n`, "utf8");
		return file;
	} catch {
		return null;
	}
}
/**
* handoff 摘要（≤40 行预算，设计 §22.4）：超预算时保留前 39 行 + 一行「全文见档案」；
* 档案不可用（null）时保留前 39 行 + 「已截断」。
*/
function truncateHandoff(content, archivePath) {
	if (content.trim() === "") return "";
	const lines = textLines(content);
	if (lines.length <= HANDOFF_MAX_LINES) return lines.join("\n");
	const kept = lines.slice(0, 39);
	const note = archivePath !== null ? `…（全文见 ${archivePath}）` : "…（已截断：会话临时目录不可用，全文未归档）";
	return [...kept, note].join("\n");
}
/** 任务段正文：标题 + 详情 + 本阶段要求段（gate 含 3 行判定协议） */
function buildTaskBody(task, stage) {
	const lines = ["[流水线任务]", task.title];
	if (task.detail !== "") lines.push("", "[任务详情]", task.detail);
	lines.push("", "[本阶段要求]");
	lines.push(...stage.kind === "gate" ? GATE_PROTOCOL_LINES : WORK_REQUIREMENT_LINES);
	return lines.join("\n");
}
/**
* 上游交接包：结论摘要 + 产物路径 + 重做原因（设计 §22.5 简报示例）。
*
* **轮次口径（审查修复 M1 + M10）**：摘要抬头与重做原因引用「上一阶段**实际**轮次」，来源从
* `handoff_path` 档案文件名反解（`<dispatch_no>-<round>-<stage_id>.md`），不再用 attempts±1 猜：
* - 来源是 gate 且其 failTo 目标正是当前 work 段 → fail 驱动的回退：N=来源轮次，并附
*   「上一轮判定不通过（第 N 轮）」；
* - 其它（正常前进 / error 重跑 / 无档案）→ 轮次按来源或 attempts，**不附**「判定不通过」
*   ——宁可少一句，也不编造没发生的失败。
* 为什么不再用 attempts±1（M10）：设计允许多个 gate 各自 failTo 不同 work 段；「正常前进经过
* 的 work 段」可能恰是**另一 gate** 的回退目标，且 attempts>1，±1 推导会把同轮通过结论标成
* 上一轮并挂虚假失败行。读档案名可同时确定「上一阶段是谁、在第几轮」，多环下依然正确。
*
* **空回复/降级时不冒充「上一轮」（审查修复 M8）**：DB 列语义是「最近一次阶段结论摘要」——
* 某阶段空回复时 settlement 不覆盖 handoff，于是下一次派发看到的是**更早阶段**的结论。抬头
* 因此在以下情形改为诚实文案，不再写「上一轮（第 N 轮）」：
* - 来源档案阶段既不是紧邻的上一阶段、也不是当前阶段自身的重跑（`handoffIsPrevious` 为 false）
*   → 「上一阶段未产出结论；最近一次归档见 <path>（<来源阶段> 阶段第 N 轮）」；
* - 无档案（scratch 降级 / 无回复内容）→ 「最近一次阶段结论（未归档，来源轮次不可知）」。
* 残余边界：无档案时无法判断是否紧邻上一阶段，一律按「来源不可知」诚实降级（只影响文案）。
*/
function buildHandoffContext(definition, task, stage) {
	const sections = [];
	const round = Math.max(task.attempts, 1);
	const source = parseHandoffArchiveSource(task.handoffPath);
	const previousStage = previousStageOf(definition, stage.id);
	const defaultTarget = firstWorkStage(definition)?.id;
	const redoSource = source !== null && stage.kind === "work" ? definition.stages.find((candidate) => candidate.id === source.stageId && candidate.kind === "gate" && (candidate.failTo ?? defaultTarget) === stage.id) : void 0;
	const handoffIsPrevious = source !== null && (redoSource !== void 0 || source.stageId === stage.id || previousStage !== void 0 && source.stageId === previousStage.id);
	const handoffRound = source !== null ? source.round : round;
	if (task.handoff !== "") {
		const summary = task.handoff;
		if (handoffIsPrevious) sections.push(`[上游交接] 上一轮（第 ${handoffRound} 轮）的结论摘要：`, summary);
		else if (source !== null && task.handoffPath !== null) sections.push(`[上游交接] 上一阶段未产出结论；最近一次归档见 ${task.handoffPath}（${source.stageId} 阶段第 ${source.round} 轮）：`, summary);
		else sections.push("[上游交接] 最近一次阶段结论（未归档，来源轮次不可知）：", summary);
	}
	if (task.artifacts.length > 0) sections.push("[上游产物路径]", ...task.artifacts.map((artifact) => `- ${artifact}`));
	if (redoSource !== void 0 && task.handoff !== "") {
		const reasonLines = textLines(task.handoff).slice(0, REDO_REASON_LINES);
		sections.push(`[重做原因] 上一轮判定不通过（第 ${handoffRound} 轮）：`, ...reasonLines);
	}
	return sections.join("\n");
}
/**
* 组装阶段派发简报（fresh / sticky 双路径共用同一份源文本，路径差异只在注入位置）：
* - fresh：spawnTaskLabel/taskBody/spawnContext 交给成员章程；
* - sticky：promptText = 正文头 + taskBody + 交接包（gate 判定协议段在 taskBody 里重复声明，
*   续派不走章程，末行标记约定不在该会话的既有上下文里——D57 / §22.5）。
*/
function buildStageBriefing(room, definition, task, stage) {
	const round = Math.max(task.attempts, 1);
	const taskLabel = `流水线任务 #${task.seq}「${task.title}」· ${stage.id} 阶段（第 ${round} 轮）`;
	const taskBody = buildTaskBody(task, stage);
	const context = buildHandoffContext(definition, task, stage);
	const promptParts = [
		renderChatHead(room, "Lead", taskLabel),
		"",
		taskBody
	];
	if (context !== "") promptParts.push("", context);
	return {
		taskLabel,
		taskBody,
		context,
		promptText: promptParts.join("\n"),
		artifacts: [...task.artifacts]
	};
}
/**
* 把任务当前阶段置回 pending（`pipeline_control retry / rebuild / advance` 的状态修复面）。
* 只对非终态、非 queued 的任务行生效；`stage` 缺省 = 当前段。**不改 attempts**（error 族
* retry 不耗 attempts，D49）。返回是否落库。
*/
function resetStageToPending(db, input) {
	const task = getRoomTask(db, input.roomId, input.taskId);
	if (task === void 0 || isTerminalRoomTaskStatus(task.status) || task.status !== "active") return false;
	const patch = {
		stageStatus: "pending",
		stageChild: null
	};
	if (input.stage !== void 0) patch.stage = input.stage;
	return updateRoomTask(db, {
		roomId: input.roomId,
		taskId: input.taskId,
		patch,
		now: input.now
	});
}
/**
* 同房间「至多一个在飞派发」的内存闸门（顺序流水线不变式：单 active 任务 × 单 running
* 阶段）。kick 是事件驱动的异步 fire-and-forget，多个事件可能在 `deliverToMember` 的 await
* 窗口内交错；**入队/查闸在函数同步段内完成**，因此两个并发 kick 只有一个能派发。
* 宿主单连接、插件半单进程：模块级 Set 即可（测试串行复用同一模块也安全：finally 清理）。
*/
var inflightDispatches = /* @__PURE__ */ new Set();
/** 读 live Lead（agents.get 可能抛错/不存在：一律按不在线处理） */
function readLeadParent(deps, roomId) {
	try {
		const agent = deps.leadAgentOf(roomId);
		return agent === void 0 || agent === null ? void 0 : agent;
	} catch {
		return;
	}
}
/** 派发失败落库：阶段 error + 队列暂停 + system 播报（单事务；自身也不抛错） */
function markStageError(db, input) {
	const { roomId, task, stageId } = input;
	const round = Math.max(task.attempts, 1);
	try {
		db.transaction(() => {
			const now = input.deps.gen.now();
			if (!updateRoomTask(db, {
				roomId,
				taskId: task.taskId,
				patch: {
					stageStatus: "error",
					stageChild: null
				},
				now
			})) return;
			setPipelineStatus(db, roomId, "paused");
			postPipelineSystemMessage(db, {
				roomId,
				content: `流水线 · 任务 #${task.seq}「${task.title}」：${stageId} 阶段派发失败（${input.reason}），队列已暂停；修复配置/容量后 pipeline_control retry 重跑该阶段。`,
				meta: {
					taskId: task.taskId,
					seq: task.seq,
					stage: stageId,
					round
				},
				ts: now
			});
		})();
	} catch (error) {
		warn(input.deps, `房间 ${roomId} 的任务 ${task.taskId} 派发失败收口未能落库`, error);
	}
}
/** 容量满的派发失败：阶段保持 pending（从未写成 running）+ 播报 + 等事件 kick */
function broadcastDispatchLimited(db, input) {
	const round = Math.max(input.task.attempts, 1);
	try {
		db.transaction(() => {
			postPipelineSystemMessage(db, {
				roomId: input.roomId,
				content: `流水线 · 任务 #${input.task.seq}「${input.task.title}」：${input.stageId} 阶段派发失败（并发子代理容量已满），${LIMIT_BROADCAST_HINT}`,
				meta: {
					taskId: input.task.taskId,
					seq: input.task.seq,
					stage: input.stageId,
					round
				},
				ts: input.deps.gen.now()
			});
		})();
	} catch (error) {
		warn(input.deps, `房间 ${input.roomId} 的容量满播报未能落库`, error);
	}
}
/** dispatchStage 的宿主能力组装（deliverToMember 需要的那一半） */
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
* 阶段派发（唯一派发函数，设计 §22.5 / D57）：把 active 任务当前 pending 阶段派给阶段角色。
*
* 双路径由 deliverToMember 的既有投递矩阵决定（本函数只组装两条正文）：
* - fresh（该成员在本轮内还没有可复用会话）：`spawnTaskLabel/spawnTask/spawnContext` 走成员章程；
* - sticky（resident 非首次）：`promptText` 紧凑续派（正文头 + 简报 + 交接包；gate 判定协议
*   段在 taskBody 里重复声明）。两条路径同时提供，由成员行状态裁决，避免本层重复实现矩阵。
*
* 落库（appendBubble 与成员行同事务）：stage_status=running、stage_child、dispatch_no+1、
* attempts（仅首次派发 0→1；轮次由 fail 推进，见文件头注释）。
*
* 失败映射（设计 §22.7）：`subagent-limit` → 阶段保持 pending + 播报 + 等事件 kick；
* 其余 DispatchError → 阶段 error + 队列暂停（配置类错误重试无意义）。
*/
/**
* 阶段派发对外入口（**永不 reject**）：未预期异常（DB 读写意外 / 服务形状异常）归一为
* `dispatch-error` 诊断后返回，绝不把 reject 抛给事件监听器或工具层（状态机纪律，T1 F3）。
*/
async function dispatchStage(input, deps) {
	try {
		return await dispatchStageUnchecked(input, deps);
	} catch (error) {
		warn(deps, `房间 ${input.roomId} 的阶段派发异常退出（已归一为 dispatch-error）`, error);
		return {
			dispatched: false,
			reason: "dispatch-error"
		};
	}
}
async function dispatchStageUnchecked(input, deps) {
	const roomId = input.roomId;
	let db;
	try {
		db = deps.openDb();
	} catch (error) {
		warn(deps, `房间 ${roomId} 的阶段派发跳过：数据库不可用`, error);
		return {
			dispatched: false,
			reason: "db-unavailable"
		};
	}
	let snapshot;
	try {
		snapshot = loadPipeline(db, roomId);
	} catch (error) {
		warn(deps, `房间 ${roomId} 的阶段派发跳过：流水线定义读取失败`, error);
		return {
			dispatched: false,
			reason: "db-unavailable"
		};
	}
	if (snapshot === void 0 || snapshot.definition === null) return {
		dispatched: false,
		reason: "no-pipeline"
	};
	const definition = snapshot.definition;
	if (!input.manual) {
		if (snapshot.status !== "running") return {
			dispatched: false,
			reason: "paused"
		};
		if (!definition.autoAdvance) return {
			dispatched: false,
			reason: "manual-mode"
		};
	}
	const task = input.taskId !== void 0 ? getRoomTask(db, roomId, input.taskId) : getActiveRoomTask(db, roomId);
	if (task === void 0) return {
		dispatched: false,
		reason: "no-active-task"
	};
	if (task.status !== "active") return {
		dispatched: false,
		reason: "no-active-task"
	};
	const stage = stageOf$1(definition, task.stage);
	if (stage === void 0) {
		markStageError(db, {
			roomId,
			task,
			stageId: task.stage,
			reason: "阶段定义缺失",
			deps
		});
		return {
			dispatched: false,
			reason: "stage-unknown",
			taskId: task.taskId,
			seq: task.seq,
			stage: task.stage
		};
	}
	if (task.stageStatus !== "pending") return {
		dispatched: false,
		reason: "task-not-pending",
		taskId: task.taskId,
		seq: task.seq,
		stage: stage.id,
		round: Math.max(task.attempts, 1)
	};
	if (inflightDispatches.has(roomId)) return {
		dispatched: false,
		reason: "inflight",
		taskId: task.taskId,
		seq: task.seq,
		stage: stage.id,
		round: Math.max(task.attempts, 1)
	};
	const room = loadDispatchRoom(db, roomId);
	if (room === void 0) return {
		dispatched: false,
		reason: "no-active-task",
		taskId: task.taskId,
		seq: task.seq
	};
	const member = findMember(room, stage.role);
	if (member === void 0) {
		markStageError(db, {
			roomId,
			task,
			stageId: stage.id,
			reason: `名册里没有角色「${stage.role}」`,
			deps
		});
		return {
			dispatched: false,
			reason: "member-missing",
			taskId: task.taskId,
			seq: task.seq,
			stage: stage.id,
			round: Math.max(task.attempts, 1)
		};
	}
	const parent = input.parent !== void 0 ? input.parent : readLeadParent(deps, roomId);
	if (parent === void 0 || parent === null) return {
		dispatched: false,
		reason: "lead-offline",
		taskId: task.taskId,
		seq: task.seq,
		stage: stage.id,
		round: Math.max(task.attempts, 1)
	};
	const round = Math.max(task.attempts, 1);
	const briefing = buildStageBriefing(room, definition, task, stage);
	const dispatchNo = task.dispatchNo + 1;
	inflightDispatches.add(roomId);
	let updateApplied = false;
	try {
		const receipt = await deliverToMember(db, {
			room,
			member,
			spawnTask: briefing.taskBody,
			...briefing.context === "" ? {} : { spawnContext: briefing.context },
			spawnTaskLabel: briefing.taskLabel,
			promptText: briefing.promptText,
			parent,
			signal: input.signal ?? new AbortController().signal,
			quiet: true,
			appendBubble: (writer, posted) => {
				const now = deps.gen.now();
				if (!updateRoomTask(writer, {
					roomId,
					taskId: task.taskId,
					patch: {
						stageStatus: "running",
						stageChild: posted.childSessionId,
						dispatchNo,
						attempts: task.attempts === 0 ? 1 : task.attempts
					},
					now
				})) return null;
				updateApplied = true;
				postPipelineSystemMessage(writer, {
					roomId,
					content: `流水线 · 任务 #${task.seq}「${task.title}」：${stage.id} 阶段开始（第 ${round} 轮 / 上限 ${definition.maxAttempts} 轮，派发给 ${member.name}）`,
					meta: {
						taskId: task.taskId,
						seq: task.seq,
						stage: stage.id,
						round
					},
					ts: now
				});
				const bubbleMeta = {
					to_role: member.name,
					task_id: task.taskId,
					stage: stage.id,
					round,
					dispatch_no: dispatchNo,
					...briefing.artifacts.length === 0 ? {} : { artifacts: briefing.artifacts }
				};
				return postLeadMessage(writer, roomId, `@${member.name} ${briefing.taskLabel}`, deps.gen, JSON.stringify(bubbleMeta));
			}
		}, deliveryDepsOf(deps));
		if (!updateApplied) {
			warn(deps, `房间 ${roomId} 的任务 ${task.taskId} 在派发窗口内已不可写；本次派发未被台账记录（task-changed）`);
			return {
				dispatched: false,
				reason: "task-changed",
				taskId: task.taskId,
				seq: task.seq,
				stage: stage.id,
				round,
				mode: receipt.mode,
				childSessionId: receipt.childSessionId
			};
		}
		return {
			dispatched: true,
			reason: "dispatched",
			taskId: task.taskId,
			seq: task.seq,
			stage: stage.id,
			round,
			mode: receipt.mode,
			childSessionId: receipt.childSessionId
		};
	} catch (error) {
		if (error instanceof DispatchError && error.code === "subagent-limit") {
			broadcastDispatchLimited(db, {
				roomId,
				task,
				stageId: stage.id,
				deps
			});
			return {
				dispatched: false,
				reason: "subagent-limit",
				taskId: task.taskId,
				seq: task.seq,
				stage: stage.id,
				round
			};
		}
		const reason = error instanceof DispatchError ? `${error.summary}（${error.code}）` : errorText$2(error);
		markStageError(db, {
			roomId,
			task,
			stageId: stage.id,
			reason,
			deps
		});
		return {
			dispatched: false,
			reason: "dispatch-error",
			taskId: task.taskId,
			seq: task.seq,
			stage: stage.id,
			round
		};
	} finally {
		inflightDispatches.delete(roomId);
	}
}
/** 从 subagent/end payload 读子会话 id（形态异常 → undefined） */
function readChildId(info) {
	const id = info?.id;
	return typeof id === "string" && id !== "" ? id : void 0;
}
/**
* 按 stage_child 反查任务行与所属房间。**只认 `status='active'` 的行**（迟到事件在 SQL 层挡掉）。
* 房间反查用一条窄 SQL（finder 需要 roomId），行判定本身委托 T1 的 `findRoomTaskByStageChild`
* ——「只认 active」的语义只有一个事实源，避免两处各自演化（审查修复 M6）。
*/
function locateTaskByStageChild(db, childSessionId) {
	const row = db.prepare("SELECT room_id FROM room_tasks WHERE stage_child = ? AND status = 'active' LIMIT 1").get(childSessionId);
	if (row === void 0) return void 0;
	const task = findRoomTaskByStageChild(db, row.room_id, childSessionId);
	if (task === void 0) return void 0;
	return {
		roomId: row.room_id,
		task
	};
}
/** 阶段动作的结果（阶段通过/失败）之后是否还需要额外提示 */
function passBroadcast(task, stage, next, maxAttempts) {
	const round = Math.max(task.attempts, 1);
	if (next !== void 0) return `流水线 · 任务 #${task.seq}「${task.title}」：${stage.id} 阶段通过，进入 ${next.id} 阶段（第 ${round} 轮 / 上限 ${maxAttempts} 轮）`;
	return `流水线 · 任务 #${task.seq}「${task.title}」：${stage.id} 阶段通过，全部阶段完成，任务通过`;
}
/**
* 结算处置计划：判定解析 + 失败策略（设计 §22.3 分支①–⑥ / §22.7 表）。
* 只做纯计算（档案落盘在调用方、DB 写入在事务里）。
*/
function planSettlement(input) {
	const { definition, task, stage, stopReason, lastAssistantMessage, room } = input;
	const round = Math.max(task.attempts, 1);
	const { artifacts, truncated } = mergeArtifacts(task.artifacts, room === void 0 ? [] : extractPipelineArtifacts(lastAssistantMessage, room.scratchDir, room.sessionId));
	const verdict = stage !== void 0 && stage.kind === "gate" ? parsePipelineVerdict(lastAssistantMessage) : null;
	if (stage === void 0) return {
		outcome: "error",
		stageStatus: "error",
		pause: true,
		verdict: null,
		round,
		handoff: "",
		handoffPath: null,
		clearHandoffPath: false,
		artifacts,
		artifactsTruncated: truncated,
		broadcasts: [`流水线 · 任务 #${task.seq}「${task.title}」：当前阶段「${task.stage}」在流水线定义里不存在，队列已暂停；修正流水线定义后 teardown 重建（或人工 retry）。`]
	};
	const archivePath = lastAssistantMessage.trim() === "" ? null : archiveSettlement({
		scratchDir: room?.scratchDir ?? null,
		task,
		stageId: stage.id,
		verdict,
		stopReason,
		artifacts,
		content: lastAssistantMessage,
		maxAttempts: definition.maxAttempts
	});
	const handoff = truncateHandoff(lastAssistantMessage, archivePath);
	const degraded = handoffDegraded({
		handoff,
		handoffPath: archivePath
	}) !== null;
	const withDegradedHint = (content) => degraded ? `${content}；结论全文未能归档（会话临时目录不可用或写入失败），仅保留摘要。` : content;
	/**
	* 公共字段：档案可用的 handoff/handoffPath（handoff 为空则不覆盖旧值）。
	* 有内容但落盘失败（degraded）→ clearHandoffPath=true，事务里把旧路径清 NULL（M2）。
	*/
	const settlementFields = () => ({
		handoff,
		handoffPath: archivePath,
		clearHandoffPath: degraded,
		artifacts,
		artifactsTruncated: truncated
	});
	const artifactNote = truncated ? "（产物路径已超过 20 条，仅保留前 20 条）" : "";
	if (stopReason !== "completed" && stopReason !== "aborted") return {
		outcome: "error",
		stageStatus: "error",
		pause: true,
		verdict: null,
		round,
		...settlementFields(),
		broadcasts: [withDegradedHint(`流水线 · 任务 #${task.seq}「${task.title}」：${stage.id} 阶段执行出错（${stopReasonLabel(stopReason)}），队列已暂停；修复后 pipeline_control retry 重跑该阶段（不消耗重做轮次）${artifactNote}`)]
	};
	if (stopReason === "aborted") return {
		outcome: "aborted",
		stageStatus: "aborted",
		pause: true,
		verdict: null,
		round,
		...settlementFields(),
		broadcasts: [withDegradedHint(`流水线 · 任务 #${task.seq}「${task.title}」：${stage.id} 阶段被中断，队列已暂停；pipeline_control retry 重跑该阶段或 skip 跳过${artifactNote}`)]
	};
	if (stage.kind === "work" || verdict === "pass") {
		const next = nextStageOf(definition, stage.id);
		if (next !== void 0) return {
			outcome: "passed",
			stageStatus: "passed",
			next: {
				stage: next.id,
				attempts: task.attempts
			},
			pause: false,
			verdict,
			round,
			...settlementFields(),
			broadcasts: [withDegradedHint(passBroadcast(task, stage, next, definition.maxAttempts) + artifactNote)]
		};
		return {
			outcome: "passed",
			stageStatus: "passed",
			finish: "passed",
			pause: false,
			verdict,
			round,
			...settlementFields(),
			broadcasts: [withDegradedHint(passBroadcast(task, stage, void 0, definition.maxAttempts) + artifactNote)]
		};
	}
	if (verdict === "fail") {
		if (task.attempts < definition.maxAttempts) {
			const failTo = failToStageOf(definition, stage);
			if (failTo === void 0) return {
				outcome: "error",
				stageStatus: "error",
				pause: true,
				verdict,
				round,
				...settlementFields(),
				broadcasts: [withDegradedHint(`流水线 · 任务 #${task.seq}「${task.title}」：${stage.id} 阶段判定不通过，但流水线没有可回退的 work 段，队列已暂停；修正流水线定义后 teardown 重建${artifactNote}`)]
			};
			const nextRound = task.attempts + 1;
			return {
				outcome: "redo",
				stageStatus: "failed",
				next: {
					stage: failTo.id,
					attempts: nextRound
				},
				pause: false,
				verdict,
				round: nextRound,
				...settlementFields(),
				broadcasts: [withDegradedHint(`流水线 · 任务 #${task.seq}「${task.title}」：${stage.id} 阶段判定不通过，回退 ${failTo.id} 重做（第 ${nextRound} 轮 / 上限 ${definition.maxAttempts} 轮）${artifactNote}`)]
			};
		}
		return {
			outcome: "exhausted",
			stageStatus: "failed",
			finish: "failed",
			pause: true,
			verdict,
			round,
			...settlementFields(),
			broadcasts: [withDegradedHint(`流水线 · 任务 #${task.seq}「${task.title}」：${stage.id} 阶段判定不通过，重做轮数已达上限（${definition.maxAttempts} 轮），任务失败，队列已暂停；用 pipeline_control skip 跳下一条或 retry 重开任务${artifactNote}`)]
		};
	}
	return {
		outcome: "error",
		stageStatus: "error",
		pause: true,
		verdict: null,
		round,
		...settlementFields(),
		broadcasts: [withDegradedHint(`流水线 · 任务 #${task.seq}「${task.title}」：${stage.id} 阶段回复未包含判定标记（PIPELINE_VERDICT），队列已暂停；重跑该阶段用 pipeline_control retry，或读结论档案人工裁决${artifactNote}`)]
	};
}
/**
* 结算收口（设计 §22.5 / §22.6）：`subagent/end` 之后由 Host 调用（applySubagentEnd 之后，
* 成员行状态机照常先行收口）。
*
* 守卫（设计 §22.6）：
* - 匹配键 = `room_tasks.stage_child`；不匹配（迟到/无关/ad-hoc 复用）→ ignored（成员行
*   状态机不受影响，互不干扰）；
* - 任务非 active / 阶段非 running / 终态 → ignored（重复 end 幂等；终态冻结）；
* - 单事务：先写阶段级 stage_status，再走任务级转移；system 播报含 meta.pipeline；
*   档案文件在事务外落盘（写失败降级）。
* - paused / manual 模式：台账照常推进（保真），只是不自动派发。
*
* **绝不抛错**（监听器纪律）；auto 模式下结算后 await pipelineKick 完成自动派发（Host 侧
* fire-and-forget，不等本函数返回）。
*/
async function pipelineOnSettlement(db, info, deps) {
	let matchedRoomId;
	let matchedTaskId;
	try {
		const childSessionId = readChildId(info);
		if (childSessionId === void 0) return { outcome: "ignored" };
		const located = locateTaskByStageChild(db, childSessionId);
		if (located === void 0) return { outcome: "ignored" };
		const roomId = located.roomId;
		const task = located.task;
		const taskId = task.taskId;
		matchedRoomId = roomId;
		matchedTaskId = taskId;
		if (task.status !== "active" || task.stageStatus !== "running" || task.stageChild !== childSessionId) return { outcome: "ignored" };
		const snapshot = loadPipeline(db, roomId);
		if (snapshot === void 0 || snapshot.definition === null) return { outcome: "ignored" };
		const definition = snapshot.definition;
		const room = loadDispatchRoom(db, roomId);
		const stopReason = typeof info.stopReason === "string" && info.stopReason !== "" ? info.stopReason : "unknown";
		const rawMessage = info.lastAssistantMessage;
		const lastAssistantMessage = typeof rawMessage === "string" ? rawMessage : "";
		const plan = planSettlement({
			definition,
			task,
			stage: stageOf$1(definition, task.stage),
			stopReason,
			lastAssistantMessage,
			room
		});
		const now = deps.gen.now();
		db.transaction(() => {
			const stagePatch = {
				stageStatus: plan.stageStatus,
				stageChild: null,
				...plan.handoff === "" ? {} : { handoff: plan.handoff },
				...plan.handoffPath !== null ? { handoffPath: plan.handoffPath } : plan.clearHandoffPath ? { handoffPath: null } : {},
				...plan.artifacts.length > 0 ? { artifacts: plan.artifacts } : {}
			};
			if (!updateRoomTask(db, {
				roomId,
				taskId,
				patch: stagePatch,
				now
			})) return;
			const ensureWritten = (ok, what) => {
				if (!ok) throw new Error(`结算事务内「${what}」未落库（任务 ${taskId} 可能已被终态冻结）`);
			};
			if (plan.finish !== void 0) ensureWritten(finishRoomTask(db, {
				roomId,
				taskId,
				status: plan.finish,
				now
			}), `终态写入 ${plan.finish}`);
			else if (plan.next !== void 0) {
				const nextPatch = {
					stage: plan.next.stage,
					stageStatus: "pending"
				};
				if (plan.next.attempts !== task.attempts) nextPatch.attempts = plan.next.attempts;
				ensureWritten(updateRoomTask(db, {
					roomId,
					taskId,
					patch: nextPatch,
					now
				}), `换段到 ${plan.next.stage}`);
			}
			if (plan.pause) setPipelineStatus(db, roomId, "paused");
			for (const content of plan.broadcasts) postPipelineSystemMessage(db, {
				roomId,
				content,
				meta: {
					taskId,
					seq: task.seq,
					stage: task.stage,
					round: plan.round
				},
				ts: now
			});
			if (plan.finish === "passed") {
				const retired = retireTaskMembers(db, roomId);
				if (retired.length > 0) postPipelineSystemMessage(db, {
					roomId,
					content: `流水线 · 本轮任务结束：${retired.join("、")} 已退场（下一轮重新拉起）`,
					meta: {
						taskId,
						seq: task.seq,
						stage: task.stage,
						round: plan.round
					},
					ts: now
				});
			}
			if (plan.finish === "passed") {
				const activated = activateNextRoomTask(db, {
					roomId,
					now
				});
				if (activated !== void 0) postPipelineSystemMessage(db, {
					roomId,
					content: `流水线 · 任务 #${activated.seq}「${activated.title}」：开始（${activated.stage} 阶段，第 1 轮 / 上限 ${definition.maxAttempts} 轮）`,
					meta: {
						taskId: activated.taskId,
						seq: activated.seq,
						stage: activated.stage,
						round: 1
					},
					ts: now
				});
			}
		})();
		const result = {
			outcome: plan.outcome,
			taskId,
			seq: task.seq,
			stage: task.stage,
			round: plan.round
		};
		if (plan.outcome !== "ignored") await pipelineKick(roomId, deps);
		return result;
	} catch (error) {
		warn(deps, `房间 ${matchedRoomId ?? "?"} 的任务 ${matchedTaskId ?? "?"} 结算收口失败（本条已忽略）`, error);
		try {
			const noticeRoomId = matchedRoomId;
			const noticeTaskId = matchedTaskId;
			if (noticeRoomId !== void 0) {
				let noticeSeq = 0;
				let noticeStage = "";
				let noticeRound = 1;
				try {
					const noticeTask = noticeTaskId === void 0 ? void 0 : getRoomTask(db, noticeRoomId, noticeTaskId);
					noticeSeq = noticeTask?.seq ?? 0;
					noticeStage = noticeTask?.stage ?? "";
					noticeRound = Math.max(noticeTask?.attempts ?? 0, 1);
				} catch {}
				db.transaction(() => {
					setPipelineStatus(db, noticeRoomId, "paused");
					postPipelineSystemMessage(db, {
						roomId: noticeRoomId,
						content: "流水线 · 本次阶段结算处理失败（内部错误），队列已暂停；台账保持结算前状态，请检查诊断日志后用 pipeline_control retry 重跑当前阶段。",
						meta: {
							taskId: noticeTaskId ?? "",
							seq: noticeSeq,
							stage: noticeStage,
							round: noticeRound
						},
						ts: deps.gen.now()
					});
				})();
			}
		} catch (noticeError) {
			warn(deps, "流水线结算失败播报未能落库", noticeError);
		}
		return { outcome: "ignored" };
	}
}
/**
* 房间级 kick（幂等：仅当「有 pending 阶段 + 闸门 running + autoAdvance + Lead 在线 +
* 无在飞派发」时才真的派发）。**绝不抛错**——监听器与 fire-and-forget 调用方直接 `void`。
*/
async function pipelineKick(roomId, deps) {
	try {
		if (inflightDispatches.has(roomId)) return;
		const db = deps.openDb();
		const snapshot = loadPipeline(db, roomId);
		if (snapshot === void 0 || snapshot.definition === null) return;
		if (snapshot.status !== "running") return;
		if (!snapshot.definition.autoAdvance) return;
		const task = getActiveRoomTask(db, roomId);
		if (task === void 0 || task.stageStatus !== "pending") return;
		await dispatchStage({
			roomId,
			taskId: task.taskId
		}, deps);
	} catch (error) {
		warn(deps, `房间 ${roomId} 的流水线 kick 失败`, error);
	}
}
/**
* 全房间 kick（容量释放是全局事件：别的房间某个成员结束也可能解开本房间的容量等待，
* D52「容量释放必然伴随 end 事件」）。按房间顺序串行，避免同时拉起多个阶段。
* **绝不抛错**。
*/
async function pipelineKickAll(deps) {
	let roomIds;
	try {
		roomIds = deps.openDb().prepare("SELECT id FROM rooms WHERE pipeline IS NOT NULL ORDER BY id ASC").all().map((row) => row.id);
	} catch (error) {
		warn(deps, "流水线 kick 扫描跳过：数据库不可用", error);
		return;
	}
	for (const roomId of roomIds) await pipelineKick(roomId, deps);
}
/** 房间当前是否还有 pending 阶段可派发（诊断/工具层判断用；不写库） */
function hasPendingStage(db, roomId) {
	const snapshot = loadPipeline(db, roomId);
	if (snapshot === void 0 || snapshot.definition === null) return false;
	const task = getActiveRoomTask(db, roomId);
	return task !== void 0 && task.stageStatus === "pending";
}
//#endregion
//#region
/** 流水线 API 的可预期失败（summary=错在哪 / hint=正确姿势 / state=当前状态；status 供 REST 用） */
var PipelineApiError = class extends Error {
	code;
	summary;
	hint;
	state;
	status;
	constructor(code, summary, hint, state, status = 400) {
		super(summary);
		this.code = code;
		this.summary = summary;
		this.hint = hint;
		this.state = state;
		this.status = status;
	}
};
/** PipelineApiError → 三段式（工具拒绝与路由 400/404 共用） */
function describePipelineApiError(error) {
	return {
		summary: error.summary,
		hint: error.hint,
		state: error.state
	};
}
/**
* T1 数据层受控失败 → 三段式提示（数据层只给 message=错在哪；正确姿势按 code 补齐）。
* create 走事务回滚、control 的 reopen 也是单事务，故 state 统一「数据未改动」；唯一例外是
* 任务板满（§24.5 / D64）——create 场景的当前状态更值得说清「流水线未创建、任务板行数保持原样」。
*/
function describePipelineDataError(error) {
	const hint = (() => {
		switch (error.code) {
			case "room-not-found": return "该会话还没有开启 TeamAgents 群聊；先 enable 房间（空会话）再声明流水线。";
			case "pipeline-already-declared": return "一个房间只能有一条开发流水线；先 teamagents_pipeline_control({action:\"teardown\"}) 拆除当前流水线后再重建。";
			case "pipeline-not-declared": return "先 teamagents_pipeline_create 声明流水线与任务清单，再操作队列。";
			case "pipeline-no-work-stage":
			case "invalid-work-stage": return "流水线的阶段定义里必须有 work 执行段；retry failed 只能回到 work 段。检查 stages 定义后重建流水线。";
			case "active-task-exists": return "一房最多一个 active 任务：等当前任务通过/跳过，或 teardown 后重建。";
			case "empty-task-list": return "tasks 至少传 1 条任务；任务更多时拆成多批（teardown 后重建）。";
			case "task-conflict": return "任务 id 或房内序号冲突（整批已回滚）：重试一次；持续冲突则 teardown 后重建流水线。";
			case "room-task-limit": return `先 teamagents_pipeline_control({action:"teardown"}) 清空本房历史任务行（群聊历史保留），或换一个新会话重新 enable + 声明流水线；任务板上限 200 行（按「当前行数 + 本次新建条数」计），历史终态行也计入，插件不会自动删除它们。`;
		}
	})();
	const state = error.code === "room-task-limit" ? "请求未被处理：流水线未创建，任务板行数保持原样（不自动裁剪）。" : "请求未被处理，数据未改动。";
	return {
		summary: error.message,
		hint,
		state
	};
}
/** 房间未开启的三段式（与 rooms 既有口径一致，工具/REST 共用） */
function roomNotEnabled(roomId) {
	return new RoomError("room-not-enabled", roomId, `会话 ${roomId} 未开启 TeamAgents 群聊`, `只有已开启 TeamAgents 群聊的房间才能使用开发流水线；GET /teamagents/sessions/${roomId} 确认状态，或先 enable 房间。`);
}
/** 任务 handoff 首个非空行（去首尾空白后截断 80 字符） */
function handoffFirstLine(handoff) {
	return (handoff.split(/\r\n|\r|\n/).find((entry) => entry.trim() !== "") ?? "").trim().slice(0, 80);
}
/** 文本前 max 行（≤max 时原样返回；超出只取前 max 行，不加省略行以守住行数预算） */
function firstLines(text, max) {
	if (text === "") return "";
	const lines = text.split(/\r\n|\r|\n/);
	return lines.length <= max ? text : lines.slice(0, max).join("\n");
}
/**
* 名册角色名（大小写不敏感）→ 成员行（create 已把 role 归一成快照写法，这里再兜一层容错）。
* M24 / D80：`fresh` 不再由角色生命周期派生，改由**成员行是否还有可复用会话**派生——
* not_started / ended（或无 child）→ 下一次派发会拉起新会话（fresh）；idle / running / error
* → 会走 prompt 复用的 sticky 路径。
*/
function memberOf(room, roleName) {
	const target = roleName.trim().toLowerCase();
	return room.members.find((member) => member.name.trim().toLowerCase() === target);
}
/** 成员行是否会在下一次派发时拉起新会话（= fresh；查不到名册按 fresh 降级，与客户端缺省一致） */
function freshNextDispatch(member) {
	if (member === void 0) return true;
	return member.childSessionId === null || member.memberStatus === "not_started" || member.memberStatus === "ended";
}
/** 阶段行（fresh = 该阶段角色下一次派发是否新开会话） */
function stageViews(definition, room) {
	return definition.stages.map((stage) => ({
		id: stage.id,
		role: stage.role,
		kind: stage.kind,
		fresh: room === void 0 ? true : freshNextDispatch(memberOf(room, stage.role)),
		failTo: stage.failTo ?? null
	}));
}
/**
* 结算降级判定（M14 / §24.7 / D66）：**只由 room_tasks 两列派生**，条件本身复用
* `pipeline-tasks.handoffDegraded`（全仓唯一真源，pipeline.ts 结算判定用同一个函数）——
* `handoff` 非空 = 有结论摘要，而 `handoff_path` 为 NULL = 档案没落盘（pipeline.ts 的
* degraded 分支在落盘失败时显式把 handoff_path 清 NULL，M2 口径；本次结算清过路径的
* 场景同样落成「handoff 有值 + path NULL」）。handoff 为空（无结论）不算降级。
*/
function taskDegradedOf(task) {
	const reason = handoffDegraded({
		handoff: task.handoff,
		handoffPath: task.handoffPath
	});
	return reason === null ? { degraded: false } : {
		degraded: true,
		degradedReason: reason
	};
}
/** 任务行投影 */
function taskView(task) {
	return {
		taskId: task.taskId,
		seq: task.seq,
		title: task.title,
		stage: task.stage,
		stageStatus: task.stageStatus,
		attempts: task.attempts,
		status: task.status,
		artifactCount: task.artifacts.length,
		handoffFirstLine: handoffFirstLine(task.handoff),
		...taskDegradedOf(task)
	};
}
function controlTaskView(task) {
	return {
		taskId: task.taskId,
		seq: task.seq,
		stage: task.stage,
		stageStatus: task.stageStatus,
		status: task.status
	};
}
/** 任务表 → 进度（与 pipelineProgress 同口径，直接由已读任务表派生避免二次查询） */
function progressOf(tasks) {
	const active = tasks.find((task) => task.status === "active");
	return {
		total: tasks.length,
		done: tasks.filter((task) => task.status === "passed").length,
		activeSeq: active === void 0 ? null : active.seq
	};
}
/**
* 组装 GET /pipeline 的响应（房间不存在/未声明流水线一律 `{enabled:false}`，恒 200——
* 契约 §1.1；客户端只在房间页签里轮询，不会拿不到 404）。
*/
function buildPipelineSnapshot(db, roomId) {
	const snapshot = loadPipeline(db, roomId);
	if (snapshot === void 0 || snapshot.definition === null) return { enabled: false };
	const room = loadDispatchRoom(db, roomId);
	const tasks = listRoomTasks(db, roomId);
	return {
		enabled: true,
		pipeline: {
			stages: stageViews(snapshot.definition, room),
			autoAdvance: snapshot.definition.autoAdvance,
			maxAttempts: snapshot.definition.maxAttempts
		},
		pipelineStatus: snapshot.status,
		progress: progressOf(tasks),
		tasks: tasks.map(taskView),
		taskCount: tasks.length,
		taskLimit: 200
	};
}
/** 降级任务提示里最多列出的任务序号数（防 200 行全降级时把提示行拉爆） */
var DEGRADED_HINT_MAX_SEQS = 10;
/**
* 有 degraded 任务时的一行提示（M14 / §24.7 / D66；三段式：错在哪 / 正确姿势 / 当前状态）。
* 无 degraded 任务 → undefined（调用方不带该键，避免空串噪声）。
*/
function degradedHintOf(tasks) {
	const degraded = tasks.filter((task) => task.degraded);
	if (degraded.length === 0) return void 0;
	const seqs = degraded.slice(0, DEGRADED_HINT_MAX_SEQS).map((task) => `#${task.seq}`);
	const seqText = degraded.length > DEGRADED_HINT_MAX_SEQS ? `${seqs.join("、")} 等 ${degraded.length} 个` : seqs.join("、");
	return `有 ${degraded.length} 个任务的结论档案未能落盘（${seqText}）：这些任务的结论全文只在群聊消息里，需要时直接读群消息；台账状态未受影响（降级只影响交接档案能否读全文，不改变本轮通过/失败判定；该失败时仍按失败策略处理）。`;
}
/** 组装 teamagents_pipeline_status 的响应（GET 同构 + activeHandoff ≤10 行；无 active → ""） */
function buildPipelineStatusPayload(db, roomId) {
	const snapshot = buildPipelineSnapshot(db, roomId);
	if (!snapshot.enabled) return { enabled: false };
	const active = getActiveRoomTask(db, roomId);
	const degradedHint = degradedHintOf(snapshot.tasks);
	return {
		...snapshot,
		activeHandoff: active === void 0 ? "" : firstLines(active.handoff, 10),
		...degradedHint === void 0 ? {} : { degradedHint }
	};
}
/**
* 声明流水线 + 建任务 + 在本次调用内派发首阶段（设计 §22.8）：
* - 已声明流水线的房间三段式拒绝（先 teardown，D44）；
* - create 校验矩阵全复用 T1 的 readPipelineCreateInput（roster 名册来自房间快照）；
* - 首阶段派发传 `parent`（工具层 = exec.agent，live Lead；无「Lead 不在线」窗口）。
* manual 模式（autoAdvance=false）下 dispatchStage 按 T2 语义返回 manual-mode（首段保持
* pending，等 Lead advance）——create 不绕过模式闸门。
*/
async function createPipelineForRoom(deps, input) {
	const db = deps.openDb();
	const room = loadDispatchRoom(db, input.roomId);
	if (room === void 0) throw roomNotEnabled(input.roomId);
	const snapshot = loadPipeline(db, input.roomId);
	if (snapshot === void 0) throw roomNotEnabled(input.roomId);
	if (snapshot.definition !== null) throw new PipelineApiError("pipeline-already-declared", `会话 ${input.roomId} 已声明开发流水线`, "一个房间只能有一条开发流水线：先 teamagents_pipeline_control({action:\"teardown\"}) 拆除当前流水线（群聊历史保留），再重新 create。", "请求未被处理，流水线未创建。");
	const parsed = readPipelineCreateInput(input.body, room.members.map((member) => member.name));
	const definition = {
		stages: parsed.stages,
		autoAdvance: parsed.autoAdvance,
		maxAttempts: parsed.maxAttempts
	};
	const created = createPipeline(db, {
		roomId: input.roomId,
		definition,
		tasks: parsed.tasks,
		gen: {
			taskId: () => `task-${deps.requestId()}`,
			now: () => deps.gen.now()
		}
	});
	const dispatch = await dispatchStage({
		roomId: input.roomId,
		...input.parent === void 0 ? {} : { parent: input.parent },
		...input.signal === void 0 ? {} : { signal: input.signal }
	}, deps);
	const active = getActiveRoomTask(db, input.roomId) ?? created[0];
	if (active === void 0) throw new PipelineApiError("create-empty", "流水线任务创建结果为空（内部错误）", "这是插件缺陷，不是调用姿势问题；稍后重试或反馈维护者。", "请求未完成，请用 teamagents_pipeline_status 确认当前台账。");
	return {
		ok: true,
		...dispatch.dispatched ? {} : {
			dispatched: false,
			dispatchReason: dispatch.reason
		},
		stages: parsed.stages.length,
		tasks: created.length,
		pipelineStatus: getPipelineStatus(db, input.roomId) ?? "running",
		activeTask: {
			taskId: active.taskId,
			seq: active.seq,
			title: active.title,
			stage: active.stage,
			stageStatus: active.stageStatus,
			status: active.status
		}
	};
}
/** control 动作词表（设计 §22.7 动作表；顺序即 UI/契约词表） */
var PIPELINE_CONTROL_ACTIONS = [
	"pause",
	"resume",
	"skip",
	"retry",
	"rebuild",
	"advance",
	"teardown"
];
/** 读请求体（非 JSON 对象 → 三段式） */
function controlBodyOf(body) {
	if (body === null || typeof body !== "object" || Array.isArray(body)) throw new PipelineApiError("body-invalid", "请求体必须是一个 JSON 对象", "请求体形如 {\"action\":\"pause\"}；action 取 pause/resume/skip/retry/rebuild/advance/teardown，skip/retry/rebuild 还需 taskId。", "请求未被处理，流水线状态未改动。");
	return body;
}
/** 读 action（词表外 → 三段式） */
function controlActionOf(raw) {
	if (typeof raw !== "string" || !PIPELINE_CONTROL_ACTIONS.includes(raw)) throw new PipelineApiError("action-invalid", `action 不合法（收到 ${JSON.stringify(raw)}）`, `action 必须是 ${PIPELINE_CONTROL_ACTIONS.join("|")} 之一；例如 {"action":"pause"}。`, "请求未被处理，流水线状态未改动。");
	return raw;
}
/** 任务定位（skip/retry/rebuild 必需；缺 taskId / 任务不存在 → 三段式） */
function requireTask(db, roomId, action, rawTaskId) {
	if (typeof rawTaskId !== "string" || rawTaskId.trim() === "") throw new PipelineApiError("task-id-required", `动作 ${action} 需要 taskId`, `taskId 取 teamagents_pipeline_status 输出里 tasks[].taskId；例如 {"action":"${action}","taskId":"task-…"}。`, "请求未被处理，数据未改动。");
	const task = getRoomTask(db, roomId, rawTaskId);
	if (task === void 0) throw new PipelineApiError("task-not-found", `任务 ${rawTaskId} 不存在（可能已被 teardown 或跳过）`, "流水线任务 id 以 teamagents_pipeline_status 输出的 tasks[].taskId 为准；队列被拆除后用 pipeline_create 重建。", "请求未被处理，数据未改动。");
	return task;
}
/** 阶段定义（按任务当前 stage id 查；坏定义 → undefined） */
function stageOf(definition, stageId) {
	return definition.stages.find((stage) => stage.id === stageId);
}
/** 名册里的阶段成员（大小写不敏感；create 已归一角色名） */
function stageMemberOf(room, stage) {
	if (stage === void 0) return void 0;
	const target = stage.role.trim().toLowerCase();
	return room.members.find((member) => member.name.trim().toLowerCase() === target);
}
/**
* 对在跑成员会话发 fire-and-return interrupt（D53 机制；authority=user）。
* 中断通道缺失/调用异常 → 三段式（防假成功：成员还在跑却把台账改成没在跑）。
* @param label 错误文案里的主体（「阶段「dev」」/「成员 Dev（ad-hoc 执行）」）
*/
function interruptMemberSession(deps, member, label) {
	if (member.childSessionId === null) return;
	const subagents = deps.subagents;
	if (typeof subagents.interrupt !== "function") throw new PipelineApiError("interrupt-unavailable", `停止${label}的执行失败：宿主 subagents 中断通道不可用`, "当前宿主组合缺少 subagents.interrupt；重启 DSH 或检查插件服务组合后重试（流水线状态未改动）。", "请求未被处理，流水线状态未改动。");
	try {
		subagents.interrupt(member.childSessionId, { kind: "user" });
	} catch (error) {
		throw new PipelineApiError("interrupt-failed", `停止${label}的执行失败：${error instanceof Error ? error.message : String(error)}`, "稍后重试；若持续失败，等该成员本轮自然结束后再操作（那时阶段已结算，可直接 retry）。", "请求未被处理，流水线状态未改动。");
	}
}
/**
* 停掉在跑阶段的执行（D53 机制）：interrupt（fire-and-return）+ 返回待在同一事务里
* markMemberEnded 的成员行定位。只有「任务阶段 running + 成员行仍是这个 child + running」
* 才需要中断（换段/终态后的旧 child 迟到事件本就由 stage_child 守卫忽略）。
*/
function planStageStop(room, task, stage, deps) {
	if (stage === void 0 || task.stageStatus !== "running" || task.stageChild === null) return void 0;
	const member = stageMemberOf(room, stage);
	if (member === void 0 || member.childSessionId !== task.stageChild || member.memberStatus !== "running") return void 0;
	interruptMemberSession(deps, member, `阶段「${stage.id}」`);
	return {
		roleId: member.roleId,
		childSessionId: member.childSessionId
	};
}
/** 同一事务里把在跑阶段成员行收口 ended（带 child 守卫；与 interrupt 配对使用） */
function applyStageStop(db, roomId, stop) {
	if (stop === void 0) return;
	markMemberEnded(db, {
		roomId,
		roleId: stop.roleId,
		childSessionId: stop.childSessionId
	});
}
/**
* control 动作之后的派发驱动（M1）：工具路径手里有调用方 live Lead（`input.parent`）时优先
* 直接用它作 parent 调 `dispatchStage`（与 create 的「无 lead-offline 窗口」同口径，减少
* `agents.get` 瞬时不可用导致的「ok 但没派发」）；REST 无 exec 上下文时回落 `pipelineKick`
* （内部 `deps.leadAgentOf`）。两条路径共享同一派发函数与闸门（paused/manual/容量/inflight），
* 且都永不 reject。manual 模式下 dispatchStage 返回 manual-mode（不派发），与 kick 同口径。
*/
async function kickAfterControl(roomId, deps, parent, taskId) {
	if (parent === void 0) {
		await pipelineKick(roomId, deps);
		return;
	}
	await dispatchStage({
		roomId,
		...taskId === void 0 ? {} : { taskId },
		parent
	}, deps);
}
/**
* 把阶段成员行收口 ended（带 child 守卫；**rebuild 必须无条件调用**）。
* interrupt 可以条件化（只有真在跑才需要停），markMemberEnded 不能条件化：
* 成员行若仍 idle/error 且保留 child，deliverToMember 的 resident 复用条件成立
* （dispatch.ts:343-346）→ 重派走 subagents.prompt 继续用旧会话，D58「重派全新子会话」落空。
* 与 REST rebuildMember 同口径；child 守卫未命中（并发重拉/脏行）时按「读到的 child」兜底置
* ended（N1 收尾：带 child 条件，不误伤窗口内被重拉的新行）。
*/
function endStageMemberRow(db, roomId, member) {
	if (member.memberStatus === "ended" || member.memberStatus === "not_started") return;
	if (member.childSessionId === null) {
		db.prepare("UPDATE room_members SET member_status = 'ended' WHERE room_id = ? AND role_id = ?").run(roomId, member.roleId);
		return;
	}
	if (markMemberEnded(db, {
		roomId,
		roleId: member.roleId,
		childSessionId: member.childSessionId
	})) return;
	db.prepare("UPDATE room_members SET member_status = 'ended' WHERE room_id = ? AND role_id = ? AND child_session_id = ?").run(roomId, member.roleId, member.childSessionId);
}
/**
* 执行一个 control 动作（设计 §22.7 动作表；工具与 REST 同一入口）。
* @param input.parent - 仅 advance 用：工具层传 exec.agent（live Lead），REST 走 deps.leadAgentOf
*/
async function controlPipeline(deps, input) {
	const db = deps.openDb();
	const room = loadDispatchRoom(db, input.roomId);
	if (room === void 0) throw roomNotEnabled(input.roomId);
	const body = controlBodyOf(input.body);
	const action = controlActionOf(body.action);
	const snapshot = loadPipeline(db, input.roomId);
	if (snapshot === void 0) throw roomNotEnabled(input.roomId);
	if (snapshot.definition === null) throw new PipelineApiError("pipeline-not-declared", `会话 ${input.roomId} 还没有声明开发流水线`, "先用 teamagents_pipeline_create 声明阶段与任务清单，再用 pipeline_control 控制队列。", "请求未被处理，流水线状态未改动。");
	const definition = snapshot.definition;
	const roomId = input.roomId;
	const statusNow = () => getPipelineStatus(db, roomId) ?? "running";
	const now = () => deps.gen.now();
	switch (action) {
		case "pause":
			db.transaction(() => {
				setPipelineStatus(db, roomId, "paused");
			})();
			return {
				ok: true,
				action,
				pipelineStatus: statusNow()
			};
		case "resume":
			if (snapshot.status !== "paused") throw new PipelineApiError("not-paused", `流水线没有暂停（pipeline_status=${snapshot.status}），resume 无需调用`, "resume 只用于从 paused 恢复闸门；running 且任务卡住的：manual 流水线用 advance 驱动，失败任务用 retry 修复当前阶段。", "请求未被处理，流水线状态未改动。");
			db.transaction(() => {
				setPipelineStatus(db, roomId, "running");
			})();
			await kickAfterControl(roomId, deps, input.parent);
			return {
				ok: true,
				action,
				pipelineStatus: statusNow()
			};
		case "skip": {
			const task = requireTask(db, roomId, action, body.taskId);
			if (task.status === "passed") throw new PipelineApiError("task-already-passed", `任务 #${task.seq}「${task.title}」已通过，不能跳过`, "已通过任务不可再改状态；看队列进度用 teamagents_pipeline_status，需要下一个任务直接用 advance/kick（正常情况下会自动推进）。", "请求未被处理，数据未改动。");
			if (task.status === "cancelled") throw new PipelineApiError("task-already-cancelled", `任务 #${task.seq}「${task.title}」已被取消，不能重复跳过`, "已被取消/跳过的任务不重复处理；用 teamagents_pipeline_status 查看队列当前状态。", "请求未被处理，数据未改动。");
			const stop = planStageStop(room, task, stageOf(definition, task.stage), deps);
			const ts = now();
			const endsRound = task.status === "active" || task.status === "failed";
			db.transaction(() => {
				applyStageStop(db, roomId, stop);
				if (!cancelRoomTask(db, {
					roomId,
					taskId: task.taskId,
					now: ts
				})) throw new PipelineApiError("skip-failed", `任务 #${task.seq} 跳过失败：状态已变化`, "刷新 teamagents_pipeline_status 后重试。", "请求未被处理，数据未改动。");
				if (endsRound) {
					const retired = retireTaskMembers(db, roomId);
					if (retired.length > 0) postPipelineSystemMessage(db, {
						roomId,
						content: `流水线 · 本轮任务结束：${retired.join("、")} 已退场（下一轮重新拉起）`,
						meta: {
							taskId: task.taskId,
							seq: task.seq,
							stage: task.stage,
							round: Math.max(task.attempts, 1)
						},
						ts
					});
				}
				activateNextRoomTask(db, {
					roomId,
					now: ts
				});
				setPipelineStatus(db, roomId, "running");
			})();
			const taskView = controlTaskView(getRoomTask(db, roomId, task.taskId) ?? task);
			await kickAfterControl(roomId, deps, input.parent);
			return {
				ok: true,
				action,
				pipelineStatus: statusNow(),
				task: taskView
			};
		}
		case "retry": {
			const task = requireTask(db, roomId, action, body.taskId);
			if (task.status === "passed") throw new PipelineApiError("task-already-passed", `任务 #${task.seq}「${task.title}」已通过，无需重试`, "已通过任务不可再改状态；用 teamagents_pipeline_status 查看队列进度。", "请求未被处理，数据未改动。");
			if (task.status === "cancelled") throw new PipelineApiError("task-already-cancelled", `任务 #${task.seq}「${task.title}」已取消，无法重试`, "已取消任务不能重开；需要它继续执行时重新 pipeline_create（先 teardown）并把它排进任务清单。", "请求未被处理，数据未改动。");
			if (task.status === "queued") throw new PipelineApiError("task-not-started", `任务 #${task.seq}「${task.title}」尚未开始，无需重试`, "排队中的任务等前一条结算后自动开始；要看队列进度用 teamagents_pipeline_status。", "请求未被处理，数据未改动。");
			const ts = now();
			if (task.status === "failed") {
				const firstWork = definition.stages.find((stage) => stage.kind === "work");
				if (firstWork === void 0) throw new PipelineApiError("no-work-stage", "流水线没有 work 段，失败任务无处重开", "检查 stages 定义后 teardown 重建（首段必须是 work）。", "请求未被处理，数据未改动。");
				db.transaction(() => {
					if (!reopenFailedRoomTask(db, {
						roomId,
						taskId: task.taskId,
						stage: firstWork.id,
						now: ts
					})) throw new PipelineApiError("retry-failed", `任务 #${task.seq} 重开失败：状态已变化`, "刷新 teamagents_pipeline_status 后重试。", "请求未被处理，数据未改动。");
					setPipelineStatus(db, roomId, "running");
				})();
			} else {
				if (task.stageStatus === "passed") throw new PipelineApiError("stage-already-passed", `任务 #${task.seq} 的 ${task.stage} 阶段已通过，等待推进即可`, "阶段已通过时不需要 retry；auto 模式会自动派发下一阶段，manual 模式用 advance 驱动。", "请求未被处理，数据未改动。");
				const stop = planStageStop(room, task, stageOf(definition, task.stage), deps);
				db.transaction(() => {
					applyStageStop(db, roomId, stop);
					resetStageToPending(db, {
						roomId,
						taskId: task.taskId,
						now: ts
					});
					setPipelineStatus(db, roomId, "running");
				})();
			}
			const taskView = controlTaskView(getRoomTask(db, roomId, task.taskId) ?? task);
			await kickAfterControl(roomId, deps, input.parent, task.taskId);
			return {
				ok: true,
				action,
				pipelineStatus: statusNow(),
				task: taskView
			};
		}
		case "rebuild": {
			const task = requireTask(db, roomId, action, body.taskId);
			if (task.status !== "active") throw new PipelineApiError("task-not-active", `只有进行中任务的当前阶段可以重建（任务 #${task.seq} 当前是 ${task.status}）`, "rebuild 只换「当前 sticky 阶段」的会话；任务尚未开始/已结束无需重建，failed 任务用 retry 重开。", "请求未被处理，数据未改动。");
			const stage = stageOf(definition, task.stage);
			if (stage === void 0) throw new PipelineApiError("stage-unknown", `任务 #${task.seq} 当前阶段「${task.stage}」不在流水线定义里`, "流水线定义可能已损坏：先 teamagents_pipeline_status 核对 stages；修复定义用 teardown 后重新 create，或对 failed 任务用 retry 回 work 段。", "请求未被处理，数据未改动。");
			const member = stageMemberOf(room, stage);
			if (member === void 0) throw new PipelineApiError("member-missing", `名册里没有阶段角色「${stage.role}」`, "房间名册快照里找不到该角色（角色被删/改名）；换一个阶段角色，或 teardown 后按当前名册重新 create。", "请求未被处理，数据未改动。");
			const stop = planStageStop(room, task, stage, deps);
			if (stop === void 0 && member.memberStatus === "running" && member.childSessionId !== null) interruptMemberSession(deps, member, `成员 ${member.name}（ad-hoc 执行）`);
			const ts = now();
			db.transaction(() => {
				if (stop !== void 0) applyStageStop(db, roomId, stop);
				else endStageMemberRow(db, roomId, member);
				resetStageToPending(db, {
					roomId,
					taskId: task.taskId,
					now: ts
				});
				setPipelineStatus(db, roomId, "running");
			})();
			const taskView = controlTaskView(getRoomTask(db, roomId, task.taskId) ?? task);
			await kickAfterControl(roomId, deps, input.parent, task.taskId);
			return {
				ok: true,
				action,
				pipelineStatus: statusNow(),
				task: taskView
			};
		}
		case "advance": {
			if (snapshot.status === "paused") throw new PipelineApiError("pipeline-paused", "流水线已暂停，advance 不可用", "先 teamagents_pipeline_control({action:\"resume\"}) 恢复闸门，再 advance 逐段驱动（paused 时 pending 阶段本就不会派发）。", "请求未被处理，流水线状态未改动。");
			const active = getActiveRoomTask(db, roomId);
			if (active === void 0 || !hasPendingStage(db, roomId)) throw new PipelineApiError("no-pending-stage", "当前没有待派发的阶段", "只有 active 任务处于 pending 阶段时 advance 才有效；auto 模式下结算会自动派发，manual 模式等上一阶段结算后再 advance。", "请求未被处理，流水线状态未改动。");
			const dispatched = await dispatchStage({
				roomId,
				taskId: active.taskId,
				manual: true,
				...input.parent === void 0 ? {} : { parent: input.parent }
			}, deps);
			return {
				ok: true,
				action,
				pipelineStatus: statusNow(),
				...dispatched.dispatched ? {} : {
					dispatched: false,
					dispatchReason: dispatched.reason
				}
			};
		}
		case "teardown": {
			if (body.confirm !== true) throw new PipelineApiError("confirm-required", "拆除流水线需要确认", "带上 confirm: true 再调用：teardown 会把在途任务收尾为 cancelled 并删除全部任务行（群聊历史保留）。", "请求未被处理，流水线未拆除。");
			const active = getActiveRoomTask(db, roomId);
			if (active !== void 0 && active.stageStatus === "running") throw new PipelineApiError("stage-running", `任务 #${active.seq} 的 ${active.stage} 阶段正在执行，不能拆除流水线`, "先 teamagents_pipeline_control({action:\"pause\"}) 暂停并等当前阶段结算，或 skip 跳过该任务后再 teardown。", "请求未被处理，流水线未拆除。");
			const ts = now();
			const removed = db.transaction(() => {
				const result = teardownPipeline(db, {
					roomId,
					now: ts
				});
				const retired = retireTaskMembers(db, roomId);
				if (retired.length > 0) postPipelineSystemMessage(db, {
					roomId,
					content: `流水线 · 本轮任务结束：${retired.join("、")} 已退场（下一轮重新拉起）`,
					meta: {
						taskId: active?.taskId ?? "",
						seq: active?.seq ?? 0,
						stage: active?.stage ?? "",
						round: Math.max(active?.attempts ?? 1, 1)
					},
					ts
				});
				return result;
			})();
			return {
				ok: true,
				action,
				pipelineStatus: statusNow(),
				removedTasks: removed.deleted
			};
		}
	}
}
/**
* 团队重置（D59，设计 §22.7；M24 / D80：语义 =「结束本轮」）：对**全部 task 生命周期成员**
* 清理调度簿记（单事务）——running 先 interrupt（fire-and-return）+ markMemberEnded；随后
* child_session_id/child_name 置 NULL、member_status → not_started、dispatch_count 归零。
* **resident 一律不动**。
* - `pipeline_status=running` 且已声明流水线 → 三段式拒绝（A4，先 pause/teardown）；
* - 收尾 system 播报「本轮结束：N 个单任务成员已收尾（M 个在跑已中断），下一轮 @/派发将拉起全新子代理」。
*/
function resetTeam(deps, roomId) {
	const db = deps.openDb();
	const room = loadDispatchRoom(db, roomId);
	if (room === void 0) throw roomNotEnabled(roomId);
	const snapshot = loadPipeline(db, roomId);
	if (snapshot !== void 0 && snapshot.definition !== null && snapshot.status === "running") throw new PipelineApiError("pipeline-running", "开发流水线正在自动推进（pipeline_status=running），不能重置团队", "先 teamagents_pipeline_control({action:\"pause\"}) 暂停并等当前阶段结算，或 {action:\"teardown\"} 拆除流水线后重试；典型节奏是流水线跑完 → teardown → reset_team → 贴下一批任务清单。", "请求未被处理，团队簿记未改动。");
	const taskMembers = room.members.filter((member) => member.lifecycle === "task");
	const running = taskMembers.filter((member) => member.memberStatus === "running" && member.childSessionId !== null);
	const subagents = deps.subagents;
	if (running.length > 0 && typeof subagents.interrupt !== "function") throw new PipelineApiError("interrupt-unavailable", "重置团队失败：宿主 subagents 中断通道不可用", "当前宿主组合缺少 subagents.interrupt；重启 DSH 或检查插件服务组合后重试（团队簿记未改动）。", "请求未被处理，团队簿记未改动。");
	let interrupted = 0;
	for (const member of running) try {
		subagents.interrupt(member.childSessionId, { kind: "user" });
		interrupted += 1;
	} catch (error) {
		throw new PipelineApiError("interrupt-failed", `中断在跑成员 ${member.name} 失败：${error instanceof Error ? error.message : String(error)}`, "稍后重试；已发出的中断指令不会回滚，刷新名册确认成员状态后再操作。", "请求未完成：部分在跑成员可能已收到中断指令，团队簿记未改动。");
	}
	const systemSeq = db.transaction(() => {
		for (const member of taskMembers) {
			if (member.childSessionId !== null) markMemberEnded(db, {
				roomId,
				roleId: member.roleId,
				childSessionId: member.childSessionId
			});
			db.prepare("UPDATE room_members SET child_session_id = NULL, child_name = NULL, member_status = 'not_started', dispatch_count = 0, write_scopes = '[]' WHERE room_id = ? AND role_id = ?").run(roomId, member.roleId);
		}
		return postSystemMessage(db, roomId, `本轮结束：${taskMembers.length} 个单任务成员已收尾（${interrupted} 个在跑已中断），下一轮 @/派发将拉起全新子代理`, deps.gen);
	})();
	return {
		ok: true,
		cleared: taskMembers.length,
		interrupted,
		systemSeq
	};
}
/**
* 成员重建（D58，零新状态机）：interrupt（如在跑）+ 行收口为 ended；下一次派发/@ 自然走
* 投递矩阵的 ended → startActivation 新会话。
* - M24 / D80：单任务成员（task）同样可重建——它的会话在本轮内是复用的，换会话有意义；
* - not_started：幂等成功（已是「未激活」等价态，不改行）。
*/
function rebuildMember(deps, input) {
	const db = deps.openDb();
	const room = loadDispatchRoom(db, input.roomId);
	if (room === void 0) throw roomNotEnabled(input.roomId);
	const member = room.members.find((entry) => entry.roleId === input.roleId);
	if (member === void 0) throw new PipelineApiError("member-not-found", `名册里没有成员 roleId「${input.roleId}」`, `GET /teamagents/sessions/${input.roomId} 的 roster 取成员的 roleId 后再重建（成员栏重建按钮传的就是它）。`, "请求未被处理，成员状态未改动。", 404);
	if (member.memberStatus === "not_started") return {
		ok: true,
		roleId: member.roleId,
		childSessionId: null,
		memberStatus: "not_started"
	};
	if (member.memberStatus === "running" && member.childSessionId !== null) {
		const subagents = deps.subagents;
		if (typeof subagents.interrupt !== "function") throw new PipelineApiError("interrupt-unavailable", `重建成员 ${member.name} 失败：宿主 subagents 中断通道不可用`, "当前宿主组合缺少 subagents.interrupt；重启 DSH 或检查插件服务组合后重试（成员状态未改动）。", "请求未被处理，成员状态未改动。");
		try {
			subagents.interrupt(member.childSessionId, { kind: "user" });
		} catch (error) {
			throw new PipelineApiError("interrupt-failed", `重建成员 ${member.name} 失败：${error instanceof Error ? error.message : String(error)}`, "稍后重试；若持续失败，等它本轮自然结束后再重建。", "请求未被处理，成员状态未改动。");
		}
	}
	db.transaction(() => {
		endStageMemberRow(db, room.sessionId, member);
	})();
	return {
		ok: true,
		roleId: member.roleId,
		childSessionId: null,
		memberStatus: "ended"
	};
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
	const subagents = deps.delivery.subagents;
	if (typeof subagents.sendMessage !== "function") throw new MentionError("lead-unavailable", "当前宿主组合不支持成员 → Lead 的原生消息通道（subagents.sendMessage 缺失）。", "直接结束本轮，把结论写进最终回复（宿主会把成员最终回复以完成通知交给 Lead）。", state);
	try {
		await subagents.sendMessage(input.caller, room.sessionId, [{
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
* M8/D30；M24/D80：单任务成员的 `ended` 是「退场」（本轮结束，可再投递），常驻成员是「已结束」。
* 拿不到 lifecycle 时按常驻语义显示「已结束」，不猜测。
*/
function memberStatusText(status, lifecycle) {
	switch (status) {
		case "not_started": return "未激活";
		case "running": return "工作中";
		case "idle": return "空闲";
		case "ended": return lifecycle === "task" ? "已退场" : "已结束";
		case "error": return "出错";
		default: return status;
	}
}
//#endregion
//#region
/** 注册 Lead/成员工具（配置工具在 config-tools.ts；全局注册 + `when` 条件可见；mention 只对成员子会话可见），返回一次性释放句柄 */
function registerLeadTools(ctx, deps) {
	const when = ({ agent }) => isRoomLead(deps, agent?.id);
	const whenMember = ({ agent }) => isRoomMember(deps, agent?.id);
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
		reconcileTool(deps)
	].map((definition) => ctx.tools.register(definition, { when: definition.name === "teamagents_mention" || definition.name === "teamagents_plan_approve" ? whenMember : when }));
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
/** 工具入参 → 普通对象（宿主保证是对象；防御非对象形态） */
function argsOf(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value) ? value : {};
}
/** 三段式拼接成工具错误 message（宿主把 Error message 原样回给模型）。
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
									description: "成员会话策略：resident 常驻（跨轮复用会话），task 单任务（本轮任务内复用会话，本轮结束退场）"
								},
								agentPreset: {
									type: "string",
									description: "绑定的 Agent preset id；空串 = 继承 Lead 的 Agent 组合"
								},
								dispatchCount: { type: "integer" },
								writeScopes: {
									type: "array",
									items: { type: "string" },
									description: "running 成员最近一次派发声明的写域（工作区相对路径）；省略 = 未声明或已不在运行"
								},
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
		description: "把任务派发给群成员（首次派发会拉起该成员入群并收到章程+任务；成员空闲/出错时复用其会话追加任务——常驻成员跨轮复用，单任务成员只在本轮内复用、本轮结束退场）。用法：role 传名册角色名，task 传任务正文，context 可选补充上下文，writeScopes 可选声明本次会改的工作区相对写域（与其它 running 成员重叠时会给一行建议性提示，只提示不阻止）。",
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
				},
				writeScopes: {
					type: "array",
					items: { type: "string" },
					maxItems: 20,
					description: `可选：本次派发声明的工作区相对写域（如 ["plugins/teamagents/src/tools.ts"]，≤20 条、每条 ≤200 字符；拒绝绝对路径与 ..）。只用于与其它 running 成员的重叠建议性提示，不约束实际写入；省略 = 覆盖为空（不参与比较）。`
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
					seq: { type: "integer" },
					writeScopeNotice: {
						type: "string",
						description: "可选：与其它 running 成员写域重叠时的建议性提示（只提示不阻止；无重叠/未声明时不带该键）"
					}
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
			const writeScopes = input.writeScopes;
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
					...writeScopes === void 0 ? {} : { writeScopes },
					parent: exec.agent,
					signal: exec.signal
				}, dispatchDepsOf(deps)));
			} catch (error) {
				if (error instanceof FieldValidationError) toolError(error.issue.summary, error.issue.hint, "请求未被处理，数据未改动。");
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
		description: "成员之间交接：按角色名 @ 另一名成员（Host 中转投递，还没入群的会自动拉起），或 @Lead 让 Lead 决定下一步。用法：role 传名册角色名或 Lead，content 传交接正文。",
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
/**
* 流水线工具共用的宿主能力组装（T2 状态机 deps；工具层补 Lead 回退、logger 与库不可用诊断）。
* `openDb` 包一层：Host 的 `DatabaseUnavailableError` 在服务层是普通异常，直接落泛化「插件
* 内部错误」会误导模型；这里按既有 `openOrExplain` 口径转成可自愈的数据库三段式（M6）。
*/
function pipelineDepsOf(deps) {
	return {
		openDb: () => {
			try {
				return deps.openDb();
			} catch (error) {
				throw new PipelineApiError("db-unavailable", "TeamAgents 数据库暂不可用。", "稍后重试；若持续失败，检查数据目录权限或升级 TeamAgents 插件后重启 DSH。", describeOpenError(error?.cause ?? error));
			}
		},
		gen: deps.gen,
		subagents: deps.subagents,
		requestId: deps.requestId,
		...deps.resolveLlm === void 0 ? {} : { llm: deps.resolveLlm() },
		...deps.parentRoute === void 0 ? {} : { parentRoute: deps.parentRoute },
		leadAgentOf: deps.leadAgentOf ?? (() => void 0),
		...deps.logger === void 0 ? {} : { logger: deps.logger }
	};
}
/**
* 流水线工具的错误出口：**永不抛未受控异常**（设计 §10 纪律）——可预期失败拼三段式后抛，
* 未知异常也兜底成三段式（提示先查 status 确认台账），不把原始栈丢给模型。
*/
function adaptPipelineError(error) {
	if (error instanceof PipelineApiError) {
		const parts = describePipelineApiError(error);
		toolError(parts.summary, parts.hint, parts.state);
	}
	if (error instanceof PipelineDataError) {
		const parts = describePipelineDataError(error);
		toolError(parts.summary, parts.hint, parts.state);
	}
	if (error instanceof FieldValidationError) toolError(error.issue.summary, error.issue.hint, "请求未被处理，流水线未创建。");
	if (error instanceof RoomError || error instanceof DispatchError) adaptError(error);
	toolError("流水线操作失败：插件内部错误。", "这是插件缺陷或宿主服务异常，不是你的调用姿势问题；稍后重试，若持续失败请反馈插件维护者。", "请求未完成；台账可能已部分更新，先用 teamagents_pipeline_status 确认当前状态再操作。");
}
/** 阶段定义的模型可见参数（create 的 stages[] 项） */
var PIPELINE_STAGE_PARAMETERS = {
	type: "object",
	properties: {
		id: {
			type: "string",
			description: "阶段 id：小写字母开头，只能含小写字母/数字/下划线，≤16 字符，例如 dev / review_2"
		},
		role: {
			type: "string",
			description: "名册里的角色名（不区分大小写）；task 角色每阶段新会话，resident 角色粘滞复用"
		},
		kind: {
			type: "string",
			enum: ["work", "gate"],
			description: "work=执行段（完成即过）；gate=门禁段（末行写 PIPELINE_VERDICT: pass/fail）"
		},
		failTo: {
			type: "string",
			description: "gate 失败回退的 work 段 id（可选；省略=首个 work 段）"
		}
	},
	required: [
		"id",
		"role",
		"kind"
	],
	additionalProperties: false
};
/** 阶段行的输出 schema（GET/status 共用） */
var PIPELINE_STAGE_VIEW_SCHEMA = {
	type: "object",
	properties: {
		id: { type: "string" },
		role: { type: "string" },
		kind: {
			type: "string",
			enum: ["work", "gate"]
		},
		fresh: {
			type: "boolean",
			description: "true=该角色下一次派发会拉起新子会话；false=会复用已有会话（由成员行是否还有可复用 child 派生，不是角色属性）"
		},
		failTo: { oneOf: [{ type: "string" }, { type: "null" }] }
	},
	required: [
		"id",
		"role",
		"kind",
		"fresh",
		"failTo"
	],
	additionalProperties: false
};
/** 任务行的输出 schema（GET/status 共用） */
var PIPELINE_TASK_VIEW_SCHEMA = {
	type: "object",
	properties: {
		taskId: { type: "string" },
		seq: { type: "integer" },
		title: { type: "string" },
		stage: { type: "string" },
		stageStatus: {
			type: "string",
			enum: [
				"pending",
				"running",
				"passed",
				"failed",
				"error",
				"aborted"
			]
		},
		attempts: { type: "integer" },
		status: {
			type: "string",
			enum: [
				"queued",
				"active",
				"passed",
				"failed",
				"cancelled"
			]
		},
		artifactCount: { type: "integer" },
		handoffFirstLine: {
			type: "string",
			description: "最近阶段结论首个非空行（≤80 字符；空= \"\"）"
		},
		degraded: {
			type: "boolean",
			description: "结算降级：有结论摘要但档案没落盘（结论全文只在群聊可见）"
		},
		degradedReason: {
			type: "string",
			enum: ["handoff-archive-failed"],
			description: "仅 degraded=true 时出现：降级原因"
		}
	},
	required: [
		"taskId",
		"seq",
		"title",
		"stage",
		"stageStatus",
		"attempts",
		"status",
		"artifactCount",
		"handoffFirstLine",
		"degraded"
	],
	additionalProperties: false
};
function pipelineCreateTool(deps) {
	return {
		name: "teamagents_pipeline_create",
		description: "声明开发流水线并一次建好任务队列（首任务立即开始，autoAdvance=true 时首个阶段在本次调用内派发给对应成员；autoAdvance=false 时首阶段保持 pending 等 pipeline_control advance）。用法：stages 传 1–6 个阶段（首段必须 work），tasks 传 1–50 条任务。",
		parameters: {
			type: "object",
			properties: {
				stages: {
					type: "array",
					items: PIPELINE_STAGE_PARAMETERS,
					description: "阶段定义（有序即执行顺序，1–6 段，首段必须 work）"
				},
				tasks: {
					type: "array",
					items: {
						type: "object",
						properties: {
							title: {
								type: "string",
								description: "任务标题（非空，≤80 字符；进度条与简报里显示）"
							},
							detail: {
								type: "string",
								description: "任务详情/验收口径（可选，≤4000 字符且 ≤30 行）"
							}
						},
						required: ["title"],
						additionalProperties: false
					},
					description: "任务清单（按数组顺序执行，1–50 条；首条立即激活）"
				},
				autoAdvance: {
					type: "boolean",
					description: "是否自动推进（缺省 true；false=manual，由 pipeline_control advance 逐段驱动）"
				},
				maxAttempts: {
					type: "integer",
					description: "门禁失败回退重做的轮数上限（1–5，缺省 3）"
				}
			},
			required: ["stages", "tasks"],
			additionalProperties: false
		},
		output: {
			schema: {
				type: "object",
				properties: {
					ok: { type: "boolean" },
					stages: { type: "integer" },
					tasks: { type: "integer" },
					pipelineStatus: {
						type: "string",
						enum: ["running", "paused"]
					},
					activeTask: {
						type: "object",
						properties: {
							taskId: { type: "string" },
							seq: { type: "integer" },
							title: { type: "string" },
							stage: { type: "string" },
							stageStatus: {
								type: "string",
								enum: [
									"pending",
									"running",
									"passed",
									"failed",
									"error",
									"aborted"
								]
							},
							status: {
								type: "string",
								enum: [
									"queued",
									"active",
									"passed",
									"failed",
									"cancelled"
								]
							}
						},
						required: [
							"taskId",
							"seq",
							"title",
							"stage",
							"stageStatus",
							"status"
						],
						additionalProperties: false
					},
					dispatched: {
						type: "boolean",
						description: "首阶段是否已在本次调用内派发（autoAdvance=false 的 manual 模式为 false，等 pipeline_control advance；容量满时也为 false）"
					},
					dispatchReason: {
						type: "string",
						description: "未派发时的原因（manual-mode = 等 Lead advance；subagent-limit = 容量满，稍后事件自动重派；task-changed = 派发窗口内任务被取消/推进，子会话已拉起但不计入台账）"
					}
				},
				required: [
					"ok",
					"stages",
					"tasks",
					"pipelineStatus",
					"activeTask"
				],
				additionalProperties: false
			},
			render: (_args, value) => textResult(value)
		},
		async execute(args, exec) {
			const sessionId = leadSessionIdOf(exec);
			try {
				const result = await createPipelineForRoom(pipelineDepsOf(deps), {
					roomId: sessionId,
					body: args,
					...exec.agent === void 0 ? {} : { parent: exec.agent },
					...exec.signal === void 0 ? {} : { signal: exec.signal }
				});
				deps.refreshCharter?.(sessionId);
				return jsonSafe(result);
			} catch (error) {
				adaptPipelineError(error);
			}
		}
	};
}
/** teamagents_pipeline_status 的 output schema：未声明（单键）与已声明（完整形状）两个互斥分支 */
var PIPELINE_STATUS_OUTPUT_SCHEMA = { oneOf: [{
	type: "object",
	properties: { enabled: {
		type: "boolean",
		enum: [false],
		description: "本房间未声明流水线（false 时只有这一个键）"
	} },
	required: ["enabled"],
	additionalProperties: false
}, {
	type: "object",
	properties: {
		enabled: {
			type: "boolean",
			description: "本房间是否已声明流水线（false 时只有这一个键）"
		},
		pipeline: {
			type: "object",
			properties: {
				stages: {
					type: "array",
					items: PIPELINE_STAGE_VIEW_SCHEMA
				},
				autoAdvance: { type: "boolean" },
				maxAttempts: { type: "integer" }
			},
			required: [
				"stages",
				"autoAdvance",
				"maxAttempts"
			],
			additionalProperties: false
		},
		pipelineStatus: {
			type: "string",
			enum: ["running", "paused"]
		},
		progress: {
			type: "object",
			properties: {
				total: { type: "integer" },
				done: { type: "integer" },
				activeSeq: { oneOf: [{ type: "integer" }, { type: "null" }] }
			},
			required: [
				"total",
				"done",
				"activeSeq"
			],
			additionalProperties: false
		},
		tasks: {
			type: "array",
			items: PIPELINE_TASK_VIEW_SCHEMA
		},
		activeHandoff: {
			type: "string",
			description: "active 任务的交接摘要（handoff 前 ≤10 行；无 active = \"\"）"
		},
		taskCount: {
			type: "integer",
			description: "任务板实际行数（含已完成/已取消的历史行；不自动裁剪）"
		},
		taskLimit: {
			type: "integer",
			description: `任务板行数上限（当前 200；超限时 pipeline_create 三段式拒绝）`
		},
		degradedHint: {
			type: "string",
			description: "仅当存在 degraded 任务时出现的一行提示：结论只在群聊可见、档案缺失"
		}
	},
	required: [
		"enabled",
		"taskCount",
		"taskLimit"
	],
	additionalProperties: false
}] };
function pipelineStatusTool(deps) {
	return {
		name: "teamagents_pipeline_status",
		description: "查看开发流水线台账：阶段定义 + 闸门状态 + 任务表（阶段/状态/轮次/产物数）+ active 任务交接摘要。用法：无参数。",
		parameters: {
			type: "object",
			properties: {},
			additionalProperties: false
		},
		output: {
			schema: PIPELINE_STATUS_OUTPUT_SCHEMA,
			render: (_args, value) => textResult(value)
		},
		async execute(_args, exec) {
			const sessionId = leadSessionIdOf(exec);
			const db = openOrExplain(deps);
			try {
				if (!roomExists(db, sessionId)) throw new RoomError("room-not-enabled", sessionId, `会话 ${sessionId} 未开启 TeamAgents 群聊`, `只有已开启 TeamAgents 群聊的房间才有开发流水线；GET /teamagents/sessions/${sessionId} 确认状态，或先 enable 房间。`);
				return jsonSafe(buildPipelineStatusPayload(db, sessionId));
			} catch (error) {
				adaptPipelineError(error);
			}
		}
	};
}
function pipelineControlTool(deps) {
	return {
		name: "teamagents_pipeline_control",
		description: "控制开发流水线队列：暂停/继续、跳过/重试任务、给 sticky 阶段换新会话、manual 模式推进、拆除流水线。用法：action 传动作，skip/retry/rebuild 还要 taskId。",
		parameters: {
			type: "object",
			properties: {
				action: {
					type: "string",
					enum: [
						"pause",
						"resume",
						"skip",
						"retry",
						"rebuild",
						"advance",
						"teardown"
					],
					description: "pause=暂停（不打断在跑阶段）；resume=继续；skip=取消任务继续下一条；retry=重跑/重开当前阶段；rebuild=sticky 阶段换新会话；advance=manual 模式推进；teardown=拆除流水线（需 confirm）"
				},
				taskId: {
					type: "string",
					description: "skip/retry/rebuild 必填：pipeline_status 的 tasks[].taskId"
				},
				confirm: {
					type: "boolean",
					description: "teardown 必填 true（确认拆除）"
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
					action: {
						type: "string",
						enum: [
							"pause",
							"resume",
							"skip",
							"retry",
							"rebuild",
							"advance",
							"teardown"
						]
					},
					pipelineStatus: {
						type: "string",
						enum: ["running", "paused"]
					},
					task: {
						type: "object",
						properties: {
							taskId: { type: "string" },
							seq: { type: "integer" },
							stage: { type: "string" },
							stageStatus: {
								type: "string",
								enum: [
									"pending",
									"running",
									"passed",
									"failed",
									"error",
									"aborted"
								]
							},
							status: {
								type: "string",
								enum: [
									"queued",
									"active",
									"passed",
									"failed",
									"cancelled"
								]
							}
						},
						required: [
							"taskId",
							"seq",
							"stage",
							"stageStatus",
							"status"
						],
						additionalProperties: false
					},
					removedTasks: {
						type: "integer",
						description: "teardown 删除的任务行数"
					},
					dispatched: {
						type: "boolean",
						description: "advance 专用：本次是否真的派发（Lead 离线/容量满/在飞时为 false）"
					},
					dispatchReason: {
						type: "string",
						description: "advance 未派发时的原因（lead-offline/subagent-limit/inflight/task-not-pending/task-changed = 派发窗口内任务被取消或推进，子会话已拉起但不计入台账）"
					}
				},
				required: [
					"ok",
					"action",
					"pipelineStatus"
				],
				additionalProperties: false
			},
			render: (_args, value) => textResult(value)
		},
		async execute(args, exec) {
			const sessionId = leadSessionIdOf(exec);
			try {
				const result = await controlPipeline(pipelineDepsOf(deps), {
					roomId: sessionId,
					body: args,
					...exec.agent === void 0 ? {} : { parent: exec.agent }
				});
				if (result.action === "teardown") deps.refreshCharter?.(sessionId);
				return jsonSafe(result);
			} catch (error) {
				adaptPipelineError(error);
			}
		}
	};
}
/**
* 开发循环工具（M26 / D83）：status / start / end。
* 循环 = 一个任务；循环内 Lead 自由派发（顺序由 Lead 决定），本工具只管边界与重置。
*/
function loopTool(deps) {
	return {
		name: "teamagents_loop",
		description: "开发循环（M26）：status 查看流程与循环状态；start 进入循环（一个任务一轮，需流程已启用；要求审阅时须先有任务规划签发的批准）；end 结束循环并重置流程角色（在跑的先中断）。循环内用 teamagents_dispatch 自由派发——谁先谁后、回退给谁由你按问题决定。用法：action 传 status / start（配 task）/ end（可选 verdict 与 summary）。",
		parameters: {
			type: "object",
			properties: {
				action: {
					type: "string",
					enum: [
						"status",
						"start",
						"end"
					],
					description: "status 查看 / start 进入循环 / end 结束循环"
				},
				task: {
					type: "string",
					description: "start 必填：当前循环的任务标识（标题或编号，例如「T5 Web 控制台」）"
				},
				verdict: {
					type: "string",
					enum: ["done", "failed"],
					description: "end 可选：本轮是否完成（缺省 done）"
				},
				summary: {
					type: "string",
					description: "end 可选：一句话结论（进 system 播报，便于事后回溯）"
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
					action: { type: "string" },
					flow: {
						type: "object",
						properties: {
							enabled: { type: "boolean" },
							roles: {
								type: "array",
								items: { type: "string" }
							},
							requireReview: { type: "boolean" },
							loopState: {
								type: "string",
								enum: ["idle", "active"]
							},
							loopTask: { type: "string" },
							approvedTasks: {
								type: "array",
								items: { type: "string" }
							},
							consumedTasks: {
								type: "array",
								items: { type: "string" }
							}
						},
						required: [
							"enabled",
							"roles",
							"requireReview",
							"loopState",
							"loopTask",
							"approvedTasks",
							"consumedTasks"
						],
						additionalProperties: false
					},
					task: { type: "string" },
					reset: { type: "integer" },
					interrupted: { type: "integer" }
				},
				required: ["ok", "action"],
				additionalProperties: false
			},
			render: (_args, value) => textResult(value)
		},
		async execute(args, exec) {
			const sessionId = leadSessionIdOf(exec);
			const input = argsOf(args);
			const action = input.action;
			if (action !== "status" && action !== "start" && action !== "end") toolError("teamagents_loop 的 action 必须是 status / start / end", "action 传 status（看状态）、start（进入循环）或 end（结束循环）。", "请求未被处理，数据未改动。");
			const db = openOrExplain(deps);
			try {
				if (action === "status") {
					const flow = loadRoomFlow(db, sessionId);
					if (flow === void 0) toolError(`会话 ${sessionId} 未开启 TeamAgents 群聊`, "只有已开启的房间才有流程与循环状态。", "请求未被处理，数据未改动。");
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
							consumedTasks: flow.planReview?.consumed ?? []
						}
					});
				}
				if (action === "start") return jsonSafe({
					ok: true,
					action,
					task: startLoop(db, {
						roomId: sessionId,
						task: typeof input.task === "string" ? input.task : "",
						gen: deps.gen
					}).task,
					flow: loopFlowView(db, sessionId)
				});
				const verdict = input.verdict === "failed" ? "failed" : "done";
				const summary = typeof input.summary === "string" ? input.summary : void 0;
				const ended = endLoop(db, {
					gen: deps.gen,
					subagents: deps.subagents
				}, {
					roomId: sessionId,
					verdict,
					...summary === void 0 ? {} : { summary }
				});
				return jsonSafe({
					ok: true,
					action,
					reset: ended.reset,
					interrupted: ended.interrupted,
					flow: loopFlowView(db, sessionId)
				});
			} catch (error) {
				if (error instanceof LoopError) toolError(error.summary, error.hint, error.state);
				throw error;
			}
		}
	};
}
/** loop 回执里的 flow 视图（集中一处，避免每个分支重复拼） */
function loopFlowView(db, sessionId) {
	const flow = loadRoomFlow(db, sessionId);
	if (flow === void 0) return {
		enabled: false,
		roles: [],
		requireReview: false,
		loopState: "idle",
		loopTask: "",
		approvedTasks: [],
		consumedTasks: []
	};
	return {
		enabled: flow.enabled,
		roles: flow.roles,
		requireReview: flow.requireReview,
		loopState: flow.loopState,
		loopTask: flow.loopTask,
		approvedTasks: flow.planReview?.tasks ?? [],
		consumedTasks: flow.planReview?.consumed ?? []
	};
}
/** 方案审阅批准只允许「任务规划」签发（M26 / D84） */
var PLAN_APPROVER_ROLE = "任务规划";
/**
* 方案审阅批准工具（M26 / D84）：成员可见，但只有「任务规划」能签发；Lead 不能代写。
* 批准覆盖任务清单，`loop_start` 逐个消费。
*/
function planApproveTool(deps) {
	return {
		name: "teamagents_plan_approve",
		description: "方案审阅批准（M26）：只有「任务规划」能调用。审阅总方案与任务拆分后，把方案路径与本批任务清单写进房间；Lead 的 teamagents_loop action:start 会消费它。用法：planPath 传方案路径，tasks 传本批任务清单。",
		parameters: {
			type: "object",
			properties: {
				planPath: {
					type: "string",
					description: "方案文件路径（绝对路径或仓库相对路径），用于审计与回溯"
				},
				tasks: {
					type: "array",
					items: { type: "string" },
					description: "本批任务清单（标题或编号，与 loop_start 的 task 一致）"
				},
				note: {
					type: "string",
					description: "可选：一句话审阅结论"
				}
			},
			required: ["planPath", "tasks"],
			additionalProperties: false
		},
		output: {
			schema: {
				type: "object",
				properties: {
					ok: { type: "boolean" },
					planPath: { type: "string" },
					tasks: {
						type: "array",
						items: { type: "string" }
					},
					approvedAt: { type: "string" }
				},
				required: [
					"ok",
					"planPath",
					"tasks",
					"approvedAt"
				],
				additionalProperties: false
			},
			render: (_args, value) => textResult(value)
		},
		async execute(args, exec) {
			const callerId = typeof exec.agent?.id === "string" ? exec.agent.id : "";
			if (callerId === "") toolError("无法识别调用者会话", "本工具只能在房间成员子会话里调用。", "请求未被处理，数据未改动。");
			const db = openOrExplain(deps);
			const found = loadMemberRoomByChildSession(db, callerId);
			if (found === void 0) toolError("只有房间成员能签发方案审阅批准", "在房间群聊里由成员子代理调用；Lead 不能代写批准。", "请求未被处理，数据未改动。");
			if (found.member.name !== PLAN_APPROVER_ROLE) toolError(`只有「${PLAN_APPROVER_ROLE}」能签发方案审阅批准（当前调用者是「${found.member.name}」）`, "让任务规划审阅方案后自行调用；其他角色把审阅意见报给 Lead，由 Lead 转给任务规划。", `房间 ${found.room.sessionId} 的名册与流程状态可用 teamagents_loop action:status 查看。`);
			const input = argsOf(args);
			const planPath = typeof input.planPath === "string" ? input.planPath : "";
			const tasks = Array.isArray(input.tasks) ? input.tasks.filter((task) => typeof task === "string") : [];
			try {
				const result = approvePlan(db, {
					roomId: found.room.sessionId,
					planPath,
					tasks,
					approvedBy: found.member.name,
					gen: deps.gen
				});
				return jsonSafe({
					ok: true,
					planPath: result.planPath,
					tasks: result.tasks,
					approvedAt: result.approvedAt
				});
			} catch (error) {
				if (error instanceof LoopError) toolError(error.summary, error.hint, error.state);
				throw error;
			}
		}
	};
}
function resetTeamTool(deps) {
	return {
		name: "teamagents_reset_team",
		description: "结束本轮并重置团队（阶段边界）：收尾全部单任务（task）成员的调度簿记——本轮子会话记录清空、状态回「未激活」、派发计数归零；在跑的会被中断，下一轮 @/派发拉起全新子代理。常驻成员、名册、群聊历史与产物目录不动。用法：无参数。",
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
					cleared: {
						type: "integer",
						description: "被清成「未激活」的 task 成员数"
					},
					interrupted: {
						type: "integer",
						description: "其中在跑被中断的数量"
					},
					systemSeq: {
						type: "integer",
						description: "收尾 system 播报的房内 seq"
					}
				},
				required: [
					"ok",
					"cleared",
					"interrupted",
					"systemSeq"
				],
				additionalProperties: false
			},
			render: (_args, value) => textResult(value)
		},
		async execute(_args, exec) {
			const sessionId = leadSessionIdOf(exec);
			try {
				return jsonSafe(resetTeam(pipelineDepsOf(deps), sessionId));
			} catch (error) {
				adaptPipelineError(error);
			}
		}
	};
}
/**
* 对账工具的一段人话结论（M14 / D63）：ok 说清纠正了什么 / 没有可纠正的；unavailable
* 说清为什么 + 状态保持原样（不假装成功、也不把不可用升级成工具错误）。
*/
function reconcileNotice(result) {
	if (result.status === "unavailable") return `对账暂不可用：${result.reason}；成员与流水线状态按旧记录保持原样（未做任何改动）。`;
	if (result.correctedMembers === 0 && result.correctedStages === 0) return "对账完成：没有发现卡在运行态但实际已结束的成员或流水线阶段。";
	const parts = [];
	if (result.correctedMembers > 0) parts.push(`把 ${result.correctedMembers} 名成员（${result.correctedMemberNames.join("、")}）按结束处理`);
	if (result.correctedStages > 0) parts.push("暂停了 1 条卡在运行态的流水线阶段（只暂停、未判定通过/失败）");
	return `对账完成：${parts.join("；")}。可继续派发；流水线阶段用 teamagents_pipeline_control 的 retry / skip 推进。`;
}
function reconcileTool(deps) {
	return {
		name: "teamagents_reconcile",
		description: "活性对账（怀疑卡死时主动调）：用宿主子会话目录核对成员与流水线阶段是否真的还在运行——漏结束事件卡在「工作中」的成员会按结束处理（一律回空闲：会话仍可复用，单任务成员的退场只由本轮结束触发）并播报；卡住的流水线阶段只暂停、不猜通过/失败。用法：无参数。ok=false 表示对账未跑通（状态未变）。",
		parameters: {
			type: "object",
			properties: {},
			additionalProperties: false
		},
		output: {
			schema: {
				type: "object",
				properties: {
					ok: {
						type: "boolean",
						description: "true=对账已跑通；false=对账未跑通（unavailable，成员与流水线状态未变）"
					},
					status: {
						type: "string",
						enum: ["ok", "unavailable"],
						description: "ok=对账已执行；unavailable=列举不可用（服务缺失/超时/抛错），本次零写入"
					},
					correctedMembers: {
						type: "integer",
						description: "被纠正的成员行数（置回空闲）"
					},
					correctedStages: {
						type: "integer",
						description: "被暂停的流水线阶段数（只暂停，不判定通过/失败）"
					},
					unavailable: {
						type: "boolean",
						description: "true=对账不可用，成员与流水线状态保持原样（未做任何改动）"
					},
					notice: {
						type: "string",
						description: "人话结论：纠正了什么或为什么不可用；不可用时状态仍按旧记录"
					}
				},
				required: [
					"ok",
					"status",
					"correctedMembers",
					"correctedStages",
					"unavailable",
					"notice"
				],
				additionalProperties: false
			},
			render: (_args, value) => textResult(value)
		},
		async execute(_args, exec) {
			const sessionId = leadSessionIdOf(exec);
			const db = openOrExplain(deps);
			try {
				if (!roomExists(db, sessionId)) throw new RoomError("room-not-enabled", sessionId, `会话 ${sessionId} 未开启 TeamAgents 群聊`, `只有已开启 TeamAgents 群聊的房间才有成员可对账；GET /teamagents/sessions/${sessionId} 确认状态，或先 enable 房间。`);
				const result = await reconcileRoom({
					openDb: () => db,
					gen: deps.gen,
					subagents: deps.subagents
				}, sessionId, { ...exec.signal === void 0 ? {} : { signal: exec.signal } });
				return jsonSafe({
					ok: result.status === "ok",
					status: result.status,
					correctedMembers: result.correctedMembers,
					correctedStages: result.correctedStages,
					unavailable: result.status === "unavailable",
					notice: reconcileNotice(result)
				});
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
* 流水线状态机依赖（M12 / T2；Host 装配）：与 dispatch 工具同一组投递能力 + Lead live Agent
* 读取（派发闸门：拿不到 = Lead 不在线，只推进台账不派发）+ 可选诊断 logger。
* 每次事件现组一份（llm 服务可选，插件运行期才解析）。
*/
function pipelineDeps() {
	const llm = pluginCtx?.get?.("llm");
	const logger = pluginCtx?.logger;
	return {
		openDb,
		gen: idGen,
		subagents: pluginCtx?.subagents,
		requestId: () => randomUUID(),
		...llm === void 0 ? {} : { llm },
		parentRoute: leadRouteOf,
		leadAgentOf: (roomId) => {
			try {
				return pluginCtx?.agents?.get?.(roomId);
			} catch {
				return;
			}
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
		leadAgentOf: (sessionId) => pluginCtx?.agents?.get?.(sessionId),
		...pluginCtx?.logger === void 0 ? {} : { logger: pluginCtx.logger },
		refreshCharter: (sessionId) => attachToLiveAgent(sessionId)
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
				pipelineKick(agent.id, pipelineDeps()).catch((error) => warnDiagnostic("流水线 kick 异常退出", error));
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
					pipelineKick(agent.id, pipelineDeps()).catch((error) => warnDiagnostic("流水线 kick 异常退出", error));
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
			pipelineKickAll(pipelineDeps()).catch((error) => warnDiagnostic("流水线 kick 异常退出", error));
		});
		const disposeEnd = ctx.on("subagent/end", (info) => {
			try {
				foldSubagentEvent(info, (db) => {
					applySubagentEnd(db, info, idGen.now());
					pipelineOnSettlement(db, info, pipelineDeps()).catch((error) => warnDiagnostic("流水线结算收口异常退出", error));
				});
			} catch {}
			pipelineKickAll(pipelineDeps()).catch((error) => warnDiagnostic("流水线 kick 异常退出", error));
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
				const segment = decodeSegment(parts[1]);
				if (segment === "duplicate") {
					if (method !== "POST") return methodNotAllowed(res, "POST");
					const input = readDuplicateInput(await readJsonBody(req), "role");
					const role = duplicateRole(openDb(), input, idGen);
					if (role === void 0) throw new NotFoundError("role", input.sourceId);
					send(res, 200, { role });
					return;
				}
				const id = segment;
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
				const segment = decodeSegment(parts[1]);
				if (segment === "duplicate") {
					if (method !== "POST") return methodNotAllowed(res, "POST");
					const input = readDuplicateInput(await readJsonBody(req), "team");
					const team = duplicateTeam(openDb(), input, idGen);
					if (team === void 0) throw new NotFoundError("team", input.sourceId);
					send(res, 200, { team });
					return;
				}
				const id = segment;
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
			if (parts.length === 3 && parts[2] === "pipeline") {
				if (method !== "GET") return methodNotAllowed(res, "GET");
				send(res, 200, buildPipelineSnapshot(openDb(), decodeSegment(parts[1])));
				return;
			}
			if (parts.length === 4 && parts[2] === "pipeline" && parts[3] === "control") {
				if (method !== "POST") return methodNotAllowed(res, "POST");
				const sessionId = decodeSegment(parts[1]);
				const body = await readJsonBody(req);
				const result = await controlPipeline(pipelineDeps(), {
					roomId: sessionId,
					body
				});
				if (result.action === "teardown") attachToLiveAgent(sessionId);
				send(res, 200, result);
				return;
			}
			if (parts.length === 3 && parts[2] === "rebuild") {
				if (method !== "POST") return methodNotAllowed(res, "POST");
				const sessionId = decodeSegment(parts[1]);
				const roleId = (await readJsonBody(req))?.roleId;
				if (typeof roleId !== "string" || roleId.trim() === "") throw new BadRequestError("roleId 必须是非空字符串", `请求体形如 {"roleId":"role-…"}；roleId 取 GET /teamagents/sessions/${sessionId} 的 roster 里的成员 id。`);
				send(res, 200, rebuildMember(pipelineDeps(), {
					roomId: sessionId,
					roleId
				}));
				return;
			}
			if (parts.length === 3 && parts[2] === "reset-team") {
				if (method !== "POST") return methodNotAllowed(res, "POST");
				const sessionId = decodeSegment(parts[1]);
				await readJsonBody(req);
				send(res, 200, resetTeam(pipelineDeps(), sessionId));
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
			if (parts.length === 3 && parts[2] === "flow") {
				const sessionId = decodeSegment(parts[1]);
				const db = openDb();
				if (method === "GET") {
					const flow = loadRoomFlow(db, sessionId);
					send(res, 200, { flow: flow === void 0 ? {
						enabled: false,
						roles: [],
						requireReview: false,
						loopState: "idle",
						loopTask: "",
						planReview: null
					} : flow });
					return;
				}
				if (method !== "PUT") return methodNotAllowed(res, "GET, PUT");
				const body = await readJsonBody(req);
				send(res, 200, { flow: updateRoomFlow(db, {
					roomId: sessionId,
					enabled: body?.enabled === true,
					roles: Array.isArray(body?.roles) ? body.roles.filter((role) => typeof role === "string") : [],
					requireReview: body?.requireReview === true
				}) });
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
		sendError(res, 400, error.message, "先 GET /teamagents/roles 查看有效角色 id，再按期望的成员顺序提交 roleIds（或 members[].roleId）。", safeValidRolesState());
		return;
	}
	if (error instanceof PipelineApiError) {
		const parts = describePipelineApiError(error);
		sendError(res, error.status, parts.summary, parts.hint, parts.state);
		return;
	}
	if (error instanceof PipelineDataError) {
		const parts = describePipelineDataError(error);
		sendError(res, 400, parts.summary, parts.hint, parts.state);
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
	sendError(res, 404, `未知路由 ${pathname}`, "可用路由：/teamagents/state、/teamagents/models、/teamagents/presets、/teamagents/roles[/:id|/duplicate]、/teamagents/teams[/:id|/duplicate]、/teamagents/sessions/:sessionId[/enable|/disable|/messages|/interrupt|/pipeline|/pipeline/control|/rebuild|/reset-team]。", "请求未被处理，数据未改动。");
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
