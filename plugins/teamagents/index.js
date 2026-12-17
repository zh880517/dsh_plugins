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
var FLOW_NODE_TYPES = /* @__PURE__ */ new Set([
	"start",
	"end",
	"agent",
	"decision"
]);
/** 节点形状：id/type/title/prompt/roles/position 齐备且类型正确 */
function isFlowNodeShape(value) {
	if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
	const node = value;
	if (typeof node.id !== "string" || node.id === "") return false;
	if (typeof node.type !== "string" || !FLOW_NODE_TYPES.has(node.type)) return false;
	if (typeof node.title !== "string" || typeof node.prompt !== "string") return false;
	if (!Array.isArray(node.roles)) return false;
	for (const entry of node.roles) {
		if (entry === null || typeof entry !== "object" || Array.isArray(entry)) return false;
		const role = entry;
		if (typeof role.roleId !== "string" || role.roleId === "") return false;
		if (typeof role.keepSession !== "boolean") return false;
	}
	if (node.position === null || typeof node.position !== "object" || Array.isArray(node.position)) return false;
	const position = node.position;
	if (typeof position.x !== "number" || !Number.isFinite(position.x)) return false;
	if (typeof position.y !== "number" || !Number.isFinite(position.y)) return false;
	if (node.maxParallel !== void 0 && !isValidFlowMaxParallel(node.maxParallel)) return false;
	return true;
}
/** 节点 `maxParallel` 是否合法（形状层与校验器共用） */
function isValidFlowMaxParallel(value) {
	return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 20;
}
/** 边形状：id/from/to/branchKey 必填；label/description 出现时必须是字符串、isDefault 必须是布尔 */
function isFlowEdgeShape(value) {
	if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
	const edge = value;
	if (typeof edge.id !== "string" || edge.id === "") return false;
	if (typeof edge.from !== "string" || edge.from === "") return false;
	if (typeof edge.to !== "string" || edge.to === "") return false;
	if (typeof edge.branchKey !== "string" || edge.branchKey === "") return false;
	if (edge.label !== void 0 && typeof edge.label !== "string") return false;
	if (edge.description !== void 0 && typeof edge.description !== "string") return false;
	if (edge.isDefault !== void 0 && typeof edge.isDefault !== "boolean") return false;
	return true;
}
/**
* 分支键格式（§8.11）：1–24 个字母 / 数字 / 下划线 / 连字符；默认出口固定 `default`。
* 这是形状层兜底（Host 权威），编辑器的输入框校验与它同口径。
*/
var FLOW_BRANCH_KEY_PATTERN = /^[A-Za-z0-9_-]{1,24}$/;
/** graph 入参 → 图（形状不合法 → 400 三段式；节点/边按数组顺序保留） */
function readFlowGraphObject(value) {
	if (value === null || typeof value !== "object" || Array.isArray(value)) fail$1("graph", `graph 必须是对象（收到 ${JSON.stringify(value)}）`, "graph 传 { nodes: [...], edges: [...] }：节点形如 {id,type,title,prompt,roles,position:{x,y}}，边形如 {id,from,to,branchKey,isDefault?}。");
	const raw = value;
	if (!Array.isArray(raw.nodes) || !Array.isArray(raw.edges)) fail$1("graph", "graph 必须带 nodes 与 edges 两个数组", "graph 传 { nodes: [...], edges: [...] }；新建流程至少要有 1 个 start 节点与 1 个 end 节点。");
	const nodes = [];
	const nodeIds = /* @__PURE__ */ new Set();
	raw.nodes.forEach((node, index) => {
		if (node !== null && typeof node === "object" && !Array.isArray(node)) {
			const candidate = node;
			if (candidate.maxParallel !== void 0 && !isValidFlowMaxParallel(candidate.maxParallel)) fail$1(`graph.nodes[${index}].maxParallel`, `节点「${typeof candidate.title === "string" && candidate.title.trim() !== "" ? candidate.title : candidate.id ?? index + 1}」的 maxParallel 不合法（收到 ${JSON.stringify(candidate.maxParallel)}；必须是 1..20 的整数）`, `maxParallel 控制同一节点同时派发的角色数，缺省 2；传 1..20 的整数，省略 = 缺省。`);
		}
		if (!isFlowNodeShape(node)) fail$1(`graph.nodes[${index}]`, `graph.nodes 第 ${index + 1} 个节点形状不合法`, "节点必须是 { id, type: start|end|agent|decision, title, prompt, roles: [{roleId, keepSession}], position: {x,y}, maxParallel? }；roles 对 start/end/decision 恒为空数组。");
		if (nodeIds.has(node.id)) fail$1(`graph.nodes[${index}].id`, `节点 id「${node.id}」在图中重复`, "图内节点 id 必须唯一；复制/导入节点时重新生成 id（编辑器会自动发新 id）。");
		nodeIds.add(node.id);
		nodes.push(node);
	});
	const edges = [];
	const edgeIds = /* @__PURE__ */ new Set();
	raw.edges.forEach((edge, index) => {
		if (!isFlowEdgeShape(edge)) fail$1(`graph.edges[${index}]`, `graph.edges 第 ${index + 1} 条边形状不合法`, "边必须是 { id, from, to, branchKey, label?, description?, isDefault? }；默认出口固定 branchKey=\"default\" 且 isDefault=true。");
		if (edgeIds.has(edge.id)) fail$1(`graph.edges[${index}].id`, `连线 id「${edge.id}」在图中重复`, "图内连线 id 必须唯一；复制/导入连线时重新生成 id。");
		if (!nodeIds.has(edge.from)) fail$1(`graph.edges[${index}].from`, `连线引用了不存在的源节点「${edge.from}」`, "连线的 from 必须是 graph.nodes 里的节点 id；先删掉这条悬空边，或先补上对应节点。");
		if (!nodeIds.has(edge.to)) fail$1(`graph.edges[${index}].to`, `连线引用了不存在的目标节点「${edge.to}」`, "连线的 to 必须是 graph.nodes 里的节点 id；先删掉这条悬空边，或先补上对应节点。");
		if (!FLOW_BRANCH_KEY_PATTERN.test(edge.branchKey)) fail$1(`graph.edges[${index}].branchKey`, `分支键「${edge.branchKey}」格式不合法`, "branchKey 只允许 1–24 个字母、数字、下划线或连字符（例如 pass / fail / rework_2 / branch-3）；默认出口固定 \"default\"。");
		if (edge.isDefault === true && edge.branchKey !== "default") fail$1(`graph.edges[${index}].isDefault`, `默认出口的分支键必须是 "default"（当前「${edge.branchKey}」）`, "默认出口固定 branchKey=\"default\" 且 isDefault=true；其余分支用唯一键并取消 isDefault。");
		edgeIds.add(edge.id);
		edges.push(edge);
	});
	return {
		nodes,
		edges
	};
}
/** kind 入参：只认 plain / flow（省略 = undefined，由调用方补缺省/沿用当前） */
function readTeamKind(object) {
	if (!Object.hasOwn(object, "kind")) return void 0;
	const value = object.kind;
	if (value !== "plain" && value !== "flow") fail$1("kind", `kind 必须是 plain 或 flow（收到 ${JSON.stringify(value)}）`, "kind 传 \"plain\"（普通任务组，手选成员）或 \"flow\"（流程任务组，成员由图推导）；创建时省略 = plain，更新时省略 = 不改。");
	return value;
}
/** graph 入参：undefined = 未出现；null = 显式清空；对象 = 形状校验后的图 */
function readTeamGraph(object) {
	if (!Object.hasOwn(object, "graph")) return void 0;
	const value = object.graph;
	if (value === null) return null;
	return readFlowGraphObject(value);
}
/** POST /teamagents/teams 的请求体 → 全量字段（name 必填；kind 缺省 plain；roleIds 缺省 []） */
function readTeamInput(body) {
	const object = asObject(body);
	const name = readTeamName(object);
	if (name === void 0) fail$1("name", "缺少分组名（name）", "POST /teamagents/teams 的请求体必须带非空 name 字段，例如 {\"name\":\"评审组\"}。");
	const kind = readTeamKind(object) ?? "plain";
	const graph = readTeamGraph(object);
	const roleIds = readRoleIds(object);
	if (kind === "flow") {
		if (graph === void 0 || graph === null) fail$1("graph", "流程任务组必须带流程图（graph）", "flow 组传 graph: {nodes:[…],edges:[…]}（至少一个开始节点与一个结束节点）；只想手选成员请用 kind:\"plain\"。");
		if (graph.nodes.length === 0) fail$1("graph", "流程图不能为空（至少一个开始节点与一个结束节点）", "先在编辑器里加开始/结束节点与角色节点，再保存；或者改用 kind:\"plain\" 手选成员。");
		if (roleIds !== void 0) fail$1("roleIds", "流程任务组的成员由流程图推导，不能传 roleIds", "从图的 agent 节点 roles 里维护成员（节点顺序即名册顺序）；要手选成员请改用 kind:\"plain\"。");
	} else if (graph !== void 0 && graph !== null) fail$1("graph", "普通任务组不能带流程图", "要建流程任务组请传 kind:\"flow\" 与 graph；普通组只维护 roleIds 名册。");
	return {
		name,
		description: readText(object, "description") ?? "",
		prompt: readTeamPrompt(object) ?? "",
		kind,
		graph: kind === "flow" ? graph : null,
		...roleIds === void 0 ? {} : { roleIds }
	};
}
/**
* PUT /teamagents/teams/:id 的请求体 → 只读出现的键。kind 与当前值的一致性在 db.updateTeam
* 判定（模式不可互转）；这里只挡「kind 已明确为 plain 却带图」这种自相矛盾。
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
	const kind = readTeamKind(object);
	if (kind !== void 0) patch.kind = kind;
	const graph = readTeamGraph(object);
	if (graph !== void 0) patch.graph = graph;
	if (kind === "plain" && graph !== void 0 && graph !== null) fail$1("graph", "普通任务组不能带流程图", "要改成流程任务组请同时传 kind:\"flow\" 与 graph；普通组只维护 roleIds 名册。");
	const roleIds = readRoleIds(object);
	if (roleIds !== void 0) patch.roleIds = roleIds;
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
		return { teamId: value };
	}
	const roleIds = readRoleIds(object);
	if (roleIds === void 0 || roleIds.length === 0) fail$1("roleIds", "roleIds 必须是非空的角色 id 数组", "手选角色开启至少要选一个角色：GET /teamagents/roles 查看有效 id 后，按期望的成员顺序提交 roleIds。");
	return { roleIds };
}
/** 节点提示词上限（I9） */
var FLOW_PROMPT_MAX = 2e3;
/** state 段里每类问题的计数标签（三段式第三段 = 当前图状态） */
var FLOW_ISSUE_STATE_LABEL = {
	"start-count": "开始节点异常",
	"start-inlet": "开始节点有入边",
	"end-outlet": "结束节点有出边",
	"start-outlet": "开始节点出口过多",
	"agent-outlet": "Agent 节点出口过多",
	"no-outlet": "缺少出口",
	"no-inlet": "缺少入口",
	"branch-duplicate": "分支键重复",
	"default-count": "默认出口异常",
	"role-empty": "缺少角色",
	"role-invalid": "角色无效",
	"role-forbidden": "多余角色",
	"max-parallel-invalid": "并发上限非法",
	unreachable: "不可达",
	"dead-end": "无法到达结束节点",
	"too-large": "超出规模",
	"self-loop": "自连",
	"prompt-empty": "缺少提示词",
	"prompt-forbidden": "多余提示词",
	"branch-desc-missing": "缺少分支说明"
};
Object.keys(FLOW_ISSUE_STATE_LABEL);
/** 节点展示名（标题空 = 用 id；标题不参与校验，只影响文案） */
function nodeLabel$1(node) {
	const title = node.title.trim();
	return title === "" ? node.id : title;
}
/**
* 图校验（Host 权威，纯函数）：按 §3.2 的 code 表顺序产出问题，同 code 内按 `nodes` 顺序
* （自连/重复分支键等带边的再按出边数组顺序）。空数组 = 合法。
*
* 规则覆盖（§2.2 I1–I11 / §34.4）：
* - I1 起止：`start-count`（恰好 1 个；end ≥1 由 `dead-end` 兜底——无 end 时所有节点都到不了结束）；
* - I2 起止连接：`start-inlet` / `end-outlet`；
* - I3 出口与默认边：`start-outlet`（开始节点恰 1 条出口）/ `no-outlet` / `default-count`（含默认边键必须为 `default`）；
* - I4 入口：`no-inlet`；
* - I5/I6 分支键：`branch-duplicate`；
* - I7 自连：`self-loop`；
* - I8 角色：`role-empty` / `role-invalid` / `role-forbidden`；
* - I9 提示词：`prompt-empty`（含超长）/ `prompt-forbidden`；
* - I10 分支说明：`branch-desc-missing`（含超长）；
* - I11 规模与可达性：`too-large` / `unreachable` / `dead-end`。
* 环与回边不受限（不产生问题）；`position` 不参与校验。
*/
function validateFlowGraph(graph, rolesById) {
	const nodes = graph.nodes;
	const edges = graph.edges;
	const outgoing = /* @__PURE__ */ new Map();
	const incoming = /* @__PURE__ */ new Map();
	for (const node of nodes) {
		outgoing.set(node.id, []);
		incoming.set(node.id, []);
	}
	for (const edge of edges) {
		outgoing.get(edge.from)?.push(edge);
		incoming.get(edge.to)?.push(edge);
	}
	const outOf = (nodeId) => outgoing.get(nodeId) ?? [];
	const inOf = (nodeId) => incoming.get(nodeId) ?? [];
	const issues = [];
	const push = (code, summary, hint, extra = {}) => {
		const issue = {
			code,
			summary,
			hint
		};
		if (extra.nodeId !== void 0) issue.nodeId = extra.nodeId;
		if (extra.edgeId !== void 0) issue.edgeId = extra.edgeId;
		issues.push(issue);
	};
	const starts = nodes.filter((node) => node.type === "start");
	if (starts.length !== 1) push("start-count", `流程必须有且只有一个开始节点（当前 ${starts.length} 个）`, "删掉多余的开始节点，或把它的类型改成 Agent/判断节点");
	for (const node of nodes) {
		if (node.type !== "start" || inOf(node.id).length === 0) continue;
		push("start-inlet", "开始节点不能有入边", "删掉指向「开始」的连线；分支只能指向 Agent/判断/结束节点", { nodeId: node.id });
	}
	for (const node of nodes) {
		if (node.type !== "end" || outOf(node.id).length === 0) continue;
		push("end-outlet", "结束节点不能有出边", "删掉从「结束」出发的连线", { nodeId: node.id });
	}
	for (const node of nodes) {
		if (node.type !== "start" || outOf(node.id).length <= 1) continue;
		push("start-outlet", `开始节点只能有 1 条出口（当前 ${outOf(node.id).length} 条）`, "删掉多余的连线；要按分支走，请把分支挂到判断节点上", { nodeId: node.id });
	}
	for (const node of nodes) {
		if (node.type !== "agent" || outOf(node.id).length <= 1) continue;
		push("agent-outlet", `Agent 节点只能有 1 条出口（当前 ${outOf(node.id).length} 条）`, "删掉多余的连线；要按条件走分支，请在它后面加一个判断节点，由判断节点分叉", { nodeId: node.id });
	}
	for (const node of nodes) {
		if (node.type === "end" || outOf(node.id).length > 0) continue;
		push("no-outlet", `节点「${nodeLabel$1(node)}」缺少出口`, "给它加一条出边，并把其中一条设为默认出口", { nodeId: node.id });
	}
	for (const node of nodes) {
		if (node.type === "start" || inOf(node.id).length > 0) continue;
		push("no-inlet", `节点「${nodeLabel$1(node)}」没有入口`, "从上游节点连一条边进来", { nodeId: node.id });
	}
	for (const node of nodes) {
		const groups = /* @__PURE__ */ new Map();
		for (const edge of outOf(node.id)) {
			const bucket = groups.get(edge.branchKey);
			if (bucket === void 0) groups.set(edge.branchKey, [edge]);
			else bucket.push(edge);
		}
		for (const [branchKey, bucket] of groups) {
			if (bucket.length < 2) continue;
			push("branch-duplicate", `节点「${nodeLabel$1(node)}」的分支键「${branchKey}」重复（${bucket.length} 条）`, "改成 fail / rework 等唯一键", {
				nodeId: node.id,
				edgeId: bucket[1].id
			});
		}
	}
	for (const node of nodes) {
		if (node.type === "end") continue;
		const defaults = outOf(node.id).filter((edge) => edge.isDefault === true);
		if (defaults.length !== 1) push("default-count", defaults.length === 0 ? `节点「${nodeLabel$1(node)}」缺少默认出口` : `节点「${nodeLabel$1(node)}」有 ${defaults.length} 条默认出口`, "把其中一条边的「默认出口」勾上（其余取消）", { nodeId: node.id });
		else if (defaults[0].branchKey !== "default") push("default-count", `节点「${nodeLabel$1(node)}」的默认出口分支键必须是 default（当前「${defaults[0].branchKey}」）`, "默认出口的键固定为 default，其余分支用 pass / fail / branch-N 等唯一键", {
			nodeId: node.id,
			edgeId: defaults[0].id
		});
	}
	for (const node of nodes) {
		if (node.type !== "agent") continue;
		if (node.roles.length === 0) {
			push("role-empty", `节点「${nodeLabel$1(node)}」没有绑定角色`, "在右侧属性面板添加角色", { nodeId: node.id });
			continue;
		}
		for (const role of node.roles) {
			const info = rolesById.get(role.roleId);
			if (info !== void 0 && info.enabled) continue;
			push("role-invalid", `角色「${info?.name ?? role.roleId}」不存在或已停用`, "换一个启用的角色", { nodeId: node.id });
		}
	}
	for (const node of nodes) {
		if (node.type === "agent" || node.roles.length === 0) continue;
		push("role-forbidden", `${node.type === "decision" ? "判断节点" : node.type === "start" ? "开始节点" : "结束节点"}不能绑定角色`, node.type === "decision" ? "清空该节点的角色（判断由 Lead 选择分支）" : "清空该节点的角色", { nodeId: node.id });
	}
	for (const node of nodes) {
		if (node.maxParallel === void 0 || isValidFlowMaxParallel(node.maxParallel)) continue;
		push("max-parallel-invalid", `节点「${nodeLabel$1(node)}」的 maxParallel 不合法（收到 ${JSON.stringify(node.maxParallel)}；必须是 1..20 的整数）`, `maxParallel 控制同一节点同时派发的角色数，缺省 2；省略或传 1..20 的整数。`, { nodeId: node.id });
	}
	const reachable = /* @__PURE__ */ new Set();
	const forward = starts.map((node) => node.id);
	while (forward.length > 0) {
		const id = forward.shift();
		if (reachable.has(id)) continue;
		reachable.add(id);
		for (const edge of outOf(id)) forward.push(edge.to);
	}
	for (const node of nodes) {
		if (reachable.has(node.id)) continue;
		push("unreachable", `节点「${nodeLabel$1(node)}」从开始节点不可达`, "补一条从上游进入的边", { nodeId: node.id });
	}
	const ends = nodes.filter((node) => node.type === "end");
	const reachesEnd = /* @__PURE__ */ new Set();
	const backward = ends.map((node) => node.id);
	while (backward.length > 0) {
		const id = backward.shift();
		if (reachesEnd.has(id)) continue;
		reachesEnd.add(id);
		for (const edge of inOf(id)) backward.push(edge.from);
	}
	for (const node of nodes) {
		if (reachesEnd.has(node.id)) continue;
		push("dead-end", `节点「${nodeLabel$1(node)}」无法到达结束节点`, "从它连一条边到某个结束节点", { nodeId: node.id });
	}
	if (nodes.length > 40) push("too-large", `流程过大（${nodes.length} 节点 > 40）`, "拆成多个流程任务组");
	if (edges.length > 80) push("too-large", `流程过大（${edges.length} 边 > 80）`, "拆成多个流程任务组");
	for (const node of nodes) for (const edge of outOf(node.id)) {
		if (edge.to !== node.id) continue;
		push("self-loop", `节点「${nodeLabel$1(node)}」不能连到自己`, "选择其它目标", {
			nodeId: node.id,
			edgeId: edge.id
		});
	}
	for (const node of nodes) if (node.type === "agent" || node.type === "decision") {
		if (node.prompt.trim() === "") push("prompt-empty", `节点「${nodeLabel$1(node)}」缺少提示词（进入时没有内容注入）`, "在右侧属性面板写清这一步要做什么、产出什么", { nodeId: node.id });
		else if (node.prompt.length > 2e3) push("prompt-empty", `节点「${nodeLabel$1(node)}」的提示词超长（${node.prompt.length} 字符 > ${FLOW_PROMPT_MAX}）`, "把提示词压缩到上限内；更长的材料放文档或产物文件，在提示词里写路径", { nodeId: node.id });
	} else if (node.prompt !== "") push("prompt-forbidden", node.type === "start" ? "开始节点不需要提示词" : "结束节点不需要提示词", "清空提示词", { nodeId: node.id });
	for (const node of nodes) {
		const out = outOf(node.id);
		if (out.length <= 1) continue;
		for (const edge of out) {
			if (edge.isDefault === true) continue;
			const description = edge.description ?? "";
			if (description.trim() === "") push("branch-desc-missing", `节点「${nodeLabel$1(node)}」的分支「${edge.branchKey}」缺少说明`, "写一句「什么情况走这条」，Lead 才能判断", {
				nodeId: node.id,
				edgeId: edge.id
			});
			else if (description.length > 200) push("branch-desc-missing", `节点「${nodeLabel$1(node)}」的分支「${edge.branchKey}」说明超长（${description.length} 字符 > 200）`, "把分支说明压缩成一句话（≤200 字符）", {
				nodeId: node.id,
				edgeId: edge.id
			});
		}
	}
	const counts = /* @__PURE__ */ new Map();
	for (const issue of issues) counts.set(issue.code, (counts.get(issue.code) ?? 0) + 1);
	return issues.map((issue) => ({
		...issue,
		state: `当前 ${nodes.length} 节点 · ${edges.length} 边 · ${FLOW_ISSUE_STATE_LABEL[issue.code]} ${counts.get(issue.code) ?? 0} 处`
	}));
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
* 分组模式不可变（v1.14 / M28 / flow-dev-plan §0 口径#1、§1「不做模式转化」）：
* plain ↔ flow 互转会不可逆丢失图/名册语义，update 时一律 400 三段式。
* 继承 `FieldValidationError`（同库既有 400 风格）：summary/hint 在这里产出，
* 第三段（state）由 `state()` 统一给出——组名 + 当前模式，方便调用方直接照抄。
*/
var TeamKindImmutableError = class extends FieldValidationError {
	teamId;
	teamName;
	kind;
	constructor(teamId, teamName, kind) {
		super({
			field: "kind",
			summary: "两种模式不能互相转化",
			hint: "要换模式请新建或复制一个任务组（现有分组保持原模式，模式创建后不可更改）。"
		});
		this.teamId = teamId;
		this.teamName = teamName;
		this.kind = kind;
	}
	/** 三段式的 state 段（当前组名与 kind） */
	state() {
		const label = this.kind === "flow" ? "流程任务组" : "普通任务组";
		return `分组「${this.teamName}」（${this.teamId}）当前是${label}（kind=${this.kind}），模式创建后不可更改。`;
	}
};
/**
* flow 组图校验失败（400 三段式）：summary/hint 由问题清单汇总，**state 用图自身状态**
* （`当前 N 节点 · M 边 · 不合法 K 处（首个：…）`），不再借用库状态文案。
* 继承 `FieldValidationError`：既有路由/工具错误出口与测试的 `instanceof` 判定保持兼容。
*/
var FlowGraphInvalidError = class extends FieldValidationError {
	graphIssues;
	graphState;
	constructor(graphIssues, graphState) {
		const summaries = graphIssues.slice(0, 5).map((issue) => issue.summary);
		const more = graphIssues.length > 5 ? `；还有 ${graphIssues.length - 5} 条` : "";
		super({
			field: "graph",
			summary: `流程图不合法（${graphIssues.length} 处）：${summaries.join("；")}${more}`,
			hint: graphIssues.slice(0, 3).map((issue) => issue.hint).join("；")
		});
		this.graphIssues = graphIssues;
		this.graphState = graphState;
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
  `,
	`
  -- v13（M28 / D85–D89）：普通任务组 / 流程任务组二分；删除 loop 与 pipeline。只追加，不改历史。
  ALTER TABLE teams ADD COLUMN kind TEXT NOT NULL DEFAULT 'plain';
  ALTER TABLE teams ADD COLUMN graph TEXT NOT NULL DEFAULT '';
  ALTER TABLE teams DROP COLUMN flow_template;

  ALTER TABLE team_members DROP COLUMN lifecycle;

  ALTER TABLE rooms ADD COLUMN flow_graph TEXT NOT NULL DEFAULT '';
  ALTER TABLE rooms ADD COLUMN flow_run TEXT NOT NULL DEFAULT '';
  ALTER TABLE rooms DROP COLUMN flow_decl;
  ALTER TABLE rooms DROP COLUMN loop_state;
  ALTER TABLE rooms DROP COLUMN loop_task;
  ALTER TABLE rooms DROP COLUMN plan_review;
  ALTER TABLE rooms DROP COLUMN pipeline;
  ALTER TABLE rooms DROP COLUMN pipeline_status;

  DROP TABLE IF EXISTS room_tasks;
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
/**
* `teams.graph` 原始值 → 图：`''` / 坏 JSON / 形状不符 → null（**读路径不崩**）。
* 调用方（toTeam）对 null 一律按 plain 降级——旧库里的脏数据不会让配置页/开房炸掉。
* 形状判定与写路径共用 validation.ts 的 isFlowNodeShape/isFlowEdgeShape（同一份口径）。
*/
function parseFlowGraph(raw) {
	if (raw === "") return null;
	let parsed;
	try {
		parsed = JSON.parse(raw);
	} catch {
		return null;
	}
	if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return null;
	const candidate = parsed;
	if (!Array.isArray(candidate.nodes) || !Array.isArray(candidate.edges)) return null;
	if (!candidate.nodes.every(isFlowNodeShape) || !candidate.edges.every(isFlowEdgeShape)) return null;
	return {
		nodes: candidate.nodes,
		edges: candidate.edges
	};
}
/** 图 → 库列：null / 空图一律 `''`（plain 组；flow 组的空图在校验层已被拒绝） */
function serializeFlowGraph(graph) {
	if (graph === null || graph.nodes.length === 0) return "";
	return JSON.stringify({
		nodes: graph.nodes,
		edges: graph.edges
	});
}
/**
* 成员推导（§2.4）：按 `nodes` 顺序、节点内 `roles` 顺序首次出现去重 → roleId[]。
* flow 组保存时按本结果**重写** `team_members`（顺序即名册顺序；只读）。
*/
function deriveMembersFromGraph(graph) {
	if (graph === null) return [];
	const seen = /* @__PURE__ */ new Set();
	const roleIds = [];
	for (const node of graph.nodes) for (const role of node.roles) {
		if (seen.has(role.roleId)) continue;
		seen.add(role.roleId);
		roleIds.push(role.roleId);
	}
	return roleIds;
}
/**
* 清掉一个成员的子会话簿记（「已重置（还未激活）」）：`child_session_id = NULL`、
* `member_status = 'reset'`。下一次 @/派发自然拉起全新子代理（投递矩阵见 dispatch.ts）。
* @returns 是否命中该成员行（未命中 = 房间/成员不存在，false）
*/
function clearMemberSession(db, roomId, roleId) {
	const result = db.prepare("UPDATE room_members SET child_session_id = NULL, member_status = 'reset' WHERE room_id = ? AND role_id = ?").run(roomId, roleId);
	return Number(result.changes) > 0;
}
function toTeam(base, members) {
	const graph = parseFlowGraph(base.graph);
	const kind = base.kind === "flow" && graph !== null ? "flow" : "plain";
	return {
		id: base.id,
		name: base.name,
		description: base.description,
		prompt: base.prompt,
		kind,
		graph: kind === "flow" ? graph : null,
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
	const bases = db.prepare("SELECT id, name, description, prompt, kind, graph FROM teams ORDER BY created_at ASC, id ASC").all();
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
/** 名册行写入：数组顺序即 `team_members.sort`（flow 组按图推导的顺序；plain 组按手选顺序） */
function insertMembers(db, teamId, roleIds) {
	const insert = db.prepare("INSERT INTO team_members (team_id, role_id, sort) VALUES (?, ?, ?)");
	roleIds.forEach((roleId, index) => insert.run(teamId, roleId, index));
}
/** 读单条预分组（rooms.ts 的 enable 校验也用它：分组存在性 + 名册） */
function getTeam(db, id) {
	const base = db.prepare("SELECT id, name, description, prompt, kind, graph FROM teams WHERE id = ?").get(id);
	if (base === void 0) return void 0;
	return toTeam(base, db.prepare(`SELECT m.team_id, m.role_id, m.sort, r.name, r.description, r.color
       FROM team_members m JOIN roles r ON r.id = m.role_id
       WHERE m.team_id = ?
       ORDER BY m.sort ASC, m.role_id ASC`).all(id));
}
/** 读 `teams.kind` 原始列（**不降级**）：未命中 → undefined；脏值按 plain（升级后缺省值） */
function storedTeamKind(db, id) {
	const row = db.prepare("SELECT kind FROM teams WHERE id = ?").get(id);
	if (row === void 0) return void 0;
	return row.kind === "flow" ? "flow" : "plain";
}
/** 校验 roleIds 全部存在（无效 id 汇总成 UnknownRoleIdsError；rooms.ts 手选角色模式复用） */
function assertRolesExist(db, roleIds) {
	const unknown = roleIds.filter((roleId) => getRoleRow(db, roleId) === void 0);
	if (unknown.length > 0) throw new UnknownRoleIdsError(unknown);
}
/**
* 保存 flow 组前的图校验（§3.1 Host 权威）：`validateFlowGraph` 非空 → 400 三段式。
* 角色存在性/启用态由校验器的 `role-invalid` 一并覆盖（rolesById 来自角色库）。
*/
function assertFlowGraphValid(db, graph) {
	const issues = validateFlowGraph(graph, new Map(listRoles(db).map((role) => [role.id, role])));
	if (issues.length === 0) return;
	throw new FlowGraphInvalidError(issues, `当前 ${graph.nodes.length} 节点 · ${graph.edges.length} 边 · 不合法 ${issues.length} 处（首个：${issues[0].state}）`);
}
/** flow 组保存前的公共前置：空图/手选名册一律 400（流程的名册只能由图推导） */
function assertFlowSaveShape(kind, graph, hasRoleIds) {
	if (kind !== "flow") return;
	if (graph === null || graph.nodes.length === 0) throw new FieldValidationError({
		field: "graph",
		summary: "流程任务组必须带非空流程图",
		hint: "传 graph: {nodes:[…],edges:[…]}（至少一个开始节点与一个结束节点）；只想手选成员请用 kind:\"plain\"。"
	});
	if (hasRoleIds) throw new FieldValidationError({
		field: "roleIds",
		summary: "流程任务组的成员由流程图推导，不能手选 roleIds",
		hint: "从图的 agent 节点 roles 里维护成员（节点顺序即名册顺序）；要手选成员请改用 kind:\"plain\"。"
	});
}
/**
* 建分组：name 必填可重名；建组 + 成员行同一事务。
* - plain：`roleIds` 有序即成员顺序（无效 roleId 在这里对照角色库拒绝）；
* - flow：先 `validateFlowGraph`，再按 `deriveMembersFromGraph` 重写名册（只读名册）。
*/
function createTeam(db, input, gen) {
	const fields = readTeamInput(input);
	const kind = fields.kind;
	assertFlowSaveShape(kind, fields.graph, fields.roleIds !== void 0);
	const graph = kind === "flow" ? fields.graph : null;
	let roleIds;
	if (kind === "flow") {
		assertFlowGraphValid(db, graph);
		roleIds = deriveMembersFromGraph(graph);
	} else {
		roleIds = fields.roleIds ?? [];
		assertRolesExist(db, roleIds);
	}
	const id = gen.teamId();
	const now = gen.now();
	db.transaction(() => {
		db.prepare("INSERT INTO teams (id, name, description, prompt, kind, graph, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(id, fields.name, fields.description, fields.prompt, kind, serializeFlowGraph(graph), now, now);
		insertMembers(db, id, roleIds);
	})();
	return getTeam(db, id);
}
/**
* 部分更新分组：name/description/prompt/graph/roleIds 只改出现的字段；名册出现即全量替换
* （事务内先清后插）。空 patch 为合法 no-op。
* - plain：`roleIds` 有序即成员顺序（省略 = 沿用当前名册）；
* - flow：名册恒由 `graph` 推导（省略 graph = 沿用当前图；`roleIds` 一律 400）；
* - **kind 不可变**（flow-dev-plan §0 口径#1 / §1）：判定对比的是**库里 `teams.kind` 原始值**
*   （`storedKind`），不是读取路径降级后的有效 kind——`graph` 坏掉的 flow 组读取时虽按 plain
*   暴露，但原始 kind 仍是 flow：允许重传 `kind:'flow'` + 新 `graph` 修复，不允许改成 plain。
* - 「plain 组不许带 graph」同样按 `storedKind` 判定。
* @returns 更新后的分组；id 不存在时 undefined（路由层转 404）
*/
function updateTeam(db, id, input, gen) {
	const patch = readTeamPatch(input);
	const current = getTeam(db, id);
	if (current === void 0) return void 0;
	if (Object.keys(patch).length === 0) return current;
	const storedKind = storedTeamKind(db, id) ?? current.kind;
	if (patch.kind !== void 0 && patch.kind !== storedKind) throw new TeamKindImmutableError(current.id, current.name, storedKind);
	const name = patch.name ?? current.name;
	const description = patch.description ?? current.description;
	const prompt = patch.prompt ?? current.prompt;
	const kind = storedKind;
	assertFlowSaveShape(kind, kind === "flow" ? patch.graph !== void 0 ? patch.graph : current.graph : null, patch.roleIds !== void 0);
	let roleIds;
	let graph;
	if (kind === "flow") {
		graph = patch.graph !== void 0 ? patch.graph : current.graph;
		assertFlowGraphValid(db, graph);
		roleIds = deriveMembersFromGraph(graph);
	} else {
		if (patch.graph !== void 0 && patch.graph !== null) throw new FieldValidationError({
			field: "graph",
			summary: "普通任务组不能带流程图",
			hint: "要改成流程任务组请同时传 kind:\"flow\" 与 graph；普通组只维护 roleIds 名册。"
		});
		graph = null;
		roleIds = patch.roleIds ?? current.roles.map((entry) => entry.roleId);
		assertRolesExist(db, roleIds);
	}
	const now = gen.now();
	db.transaction(() => {
		db.prepare("UPDATE teams SET name = ?, description = ?, prompt = ?, kind = ?, graph = ?, updated_at = ? WHERE id = ?").run(name, description, prompt, kind, serializeFlowGraph(graph), now, id);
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
/**
* 流程图深拷贝 + 节点/边 id 重生（v1.14 / §2.4「复制组：graph 深拷贝 + 新 id」）。
* id 只要求图内唯一：按数组序号重发 `n_<i>` / `e_<i>`（确定性，便于测试断言），
* 边的 from/to 同步映射到新节点 id；roles/position 逐项拷贝，不共享可变引用。
*/
function duplicateFlowGraph(graph) {
	const nodeIds = /* @__PURE__ */ new Map();
	return {
		nodes: graph.nodes.map((node, index) => {
			const id = `n_${index + 1}`;
			nodeIds.set(node.id, id);
			return {
				id,
				type: node.type,
				title: node.title,
				prompt: node.prompt,
				roles: node.roles.map((role) => ({
					roleId: role.roleId,
					keepSession: role.keepSession
				})),
				position: {
					x: node.position.x,
					y: node.position.y
				}
			};
		}),
		edges: graph.edges.map((edge, index) => ({
			id: `e_${index + 1}`,
			from: nodeIds.get(edge.from) ?? edge.from,
			to: nodeIds.get(edge.to) ?? edge.to,
			branchKey: edge.branchKey,
			...edge.label === void 0 ? {} : { label: edge.label },
			...edge.description === void 0 ? {} : { description: edge.description },
			...edge.isDefault === void 0 ? {} : { isDefault: edge.isDefault }
		}))
	};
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
* **成员顺序**（plain 的 roleIds / flow 的图）；新 id / 新名字，建组 + N 成员行同一事务。
* v1.14（M28 / §2.4）：flow 组的 `graph` 深拷贝 + 节点/边 id 重新生成（`duplicateFlowGraph`），
* 名册由 createTeam 按新图重新推导。
* 自动名不重试：分组名没有唯一约束（`teams.name` 允许重名），并发自动名最坏只是两张同名卡片，
* 不会撞唯一约束（与角色不同）。
* @param input - 已由 validation.readDuplicateInput 归一：`{ sourceId, name? }`。
* @returns 新分组；`sourceId` 不存在时 undefined（REST 转 404，工具转「未找到预分组」三段式）。
*/
function duplicateTeam(db, input, gen) {
	const source = getTeam(db, input.sourceId);
	if (source === void 0) return void 0;
	const name = input.name ?? nextCopyName(source.name, (candidate) => teamNameTaken(db, candidate));
	const graph = source.kind === "flow" && source.graph !== null ? duplicateFlowGraph(source.graph) : null;
	return createTeam(db, {
		name,
		description: source.description,
		prompt: source.prompt,
		kind: source.kind,
		...graph === null ? {} : { graph },
		...source.kind === "flow" ? {} : { roleIds: source.roles.map((entry) => entry.roleId) }
	}, gen);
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
/**
* 快照列的 json 键序与 Role 字段一一对应（camelCase 出接口，设计 §4.3）。
* v1.14 / D85–D89：会话策略（lifecycle）彻底移除——快照不再写该键（旧快照里残留的键读路径忽略）。
*/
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
		agentPreset: role.agentPreset
	});
}
/**
* 快照 json → 成员视图（坏 json 不抛：缺字段退回空值，名册不崩）；导出给 member-status.ts 复用。
* `agentPreset` 对 v5 之前的旧快照回填空串（M9 / D36，空 = 继承 Lead 组合，与旧房间语义一致）；
* `avatar` 对 v6 之前的旧快照回填空串（M11 / D41，空 = 自动头像，客户端按角色名散列）。
* v1.14：旧快照里的 `lifecycle` 键一律忽略（不读、不回填——字段本身已无任何语义）。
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
	return db.prepare("SELECT id, team_id, team_name, status, enabled_at, last_activity, scratch_dir, team_prompt, flow_graph, flow_run FROM rooms WHERE id = ?").get(sessionId);
}
function listRoomMemberRows(db, roomId) {
	return db.prepare("SELECT room_id, role_id, snapshot, child_session_id, child_name, member_status, joined_at, last_active_at, dispatch_count, write_scopes FROM room_members WHERE room_id = ? ORDER BY role_id ASC").all(roomId);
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
		flowGraph: typeof row.flow_graph === "string" ? row.flow_graph : "",
		teamPrompt: typeof row.team_prompt === "string" ? row.team_prompt : "",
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
* M8：`scratchDir` 由 Host 解析并传入（D32，本层只落库；未传/创建失败 = NULL，开启照常成功）。
* M9：快照同时固化角色的 `agentPreset`（D36，房间内稳定）；空串照原样落库 = 继承 Lead 组合。
* M16 / D71：按分组开启时同时快照 `teams.prompt` 到 `rooms.team_prompt`（手选 roleIds → `''`）；
* 此后改分组不影响已开启房间（D3），章程注入读的是快照。
* v1.14 / M28：按 `team.kind` 快照 `rooms.flow_graph`（flow 组写整图 JSON，plain 与手选写 `''`）；
* `flow_run` 恒 `''`（引擎写入留给 M28-2），旧房间缺省 `''` → 行为等同普通任务组。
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
	* 团队约定快照（M16 / D71）：按 teamId 开启复制 `teams.prompt`；手选 roleIds 开启为 `''`
	* （手选没有分组级约定可快照）。与成员快照同事务落库，房间内此后改分组不再生效（D3）。
	*/
	let teamPrompt = "";
	/** v1.14：分组二分 + 图快照（手选角色开启恒 plain/空图，行为与旧版完全一致） */
	let teamKind = "plain";
	let flowGraph = "";
	if (input.teamId !== void 0) {
		const team = getTeam(db, input.teamId);
		if (team === void 0) throw new RoomError("team-not-found", sessionId, `预分组 ${input.teamId} 不存在`, "它可能已被删除；GET /teamagents/teams 查看当前列表后换一个分组。");
		if (team.roles.length === 0) throw new RoomError("team-empty", sessionId, `预分组「${team.name}」名册为空`, "空分组无法建群；先 PUT /teamagents/teams/" + team.id + " 给它配置 roleIds，或改用手选角色方式开启。");
		teamId = team.id;
		teamName = team.name;
		teamKind = team.kind;
		teamPrompt = team.prompt;
		const teamRoleIds = team.roles.map((entry) => entry.roleId);
		const disabledIds = new Set(disabledRolesOf(db, teamRoleIds).map((role) => role.id));
		roleIds = teamRoleIds.filter((roleId) => !disabledIds.has(roleId));
		if (roleIds.length === 0) throw new RoomError("team-no-enabled-members", sessionId, `预分组「${team.name}」没有启用的成员`, "该分组的角色都处于停用状态；在 TeamAgents 配置页启用至少一个角色，或改用手选角色方式开启。");
		if (teamKind === "flow") flowGraph = serializeFlowGraph(team.graph);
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
		db.prepare("INSERT INTO rooms (id, team_id, team_name, status, enabled_at, last_activity, scratch_dir, team_prompt, flow_graph, flow_run) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(sessionId, teamId, teamName, "active", now, now, scratchDir, teamPrompt, flowGraph, "");
		const insertMember = db.prepare("INSERT INTO room_members (room_id, role_id, snapshot, child_session_id, child_name, member_status, joined_at, last_active_at, dispatch_count) VALUES (?, ?, ?, NULL, NULL, ?, NULL, NULL, 0)");
		for (const roleId of roleIds) {
			const role = getRole(db, roleId);
			insertMember.run(sessionId, roleId, snapshotOfRole(role), "not_started");
		}
		insertRoomMessage(db, {
			roomId: sessionId,
			kind: "system",
			authorRoleId: null,
			authorName: "TeamAgents",
			content: teamKind === "flow" ? `群聊已开启，共 ${roleIds.length} 名成员；流程任务组已启用（图快照 ${flowGraph === "" ? "缺失" : "已固化"}）` : `群聊已开启，共 ${roleIds.length} 名成员`,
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
/** 读 dispatch 房间（rooms 行 + 成员快照 + 派发簿记列）；房间不存在返回 undefined */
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
/** 读 rooms 的流程三列；房间不存在返回 undefined（与 loadDispatchRoom 同口径） */
function loadRoomFlowRow(db, sessionId) {
	const row = getRoomRow(db, sessionId);
	if (row === void 0) return void 0;
	return {
		sessionId: row.id,
		teamId: row.team_id,
		teamName: row.team_name,
		flowGraph: typeof row.flow_graph === "string" ? row.flow_graph : "",
		flowRun: typeof row.flow_run === "string" ? row.flow_run : ""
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
/**
* 活性对账的成员行收口（M14 / D63，设计 §24.4）：把「running 但其实已不在运行」的行迁移到
* **可复用态 `idle`**——M24 / D80 起 resident 与 task 同口径：对账不是用户动作，不能替用户做
* 「本轮结束」的裁决，所以任何成员都不在这里退场（退场只由用户停止 / 重置团队触发）。
*
* 与 {@link markMemberEnded} 的差别：那是用户主动中断（一律 ended）；对账只纠正「假 running」。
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
* 团队重置（`teamagents_reset_team`；v1.14 起语义 = **成员全量重置**，与会话策略无关）：
* - 在跑的成员先 `subagents.interrupt`（fire-and-return；缺失/失败 → 400 三段式，簿记未改动），
*   同一事务内先 `markMemberEnded` 收口（沿用旧实现：带 child 守卫）；
* - 随后单事务把**每个已激活过**的成员清成「已重置（还未激活）」：
*   `child_session_id = NULL` + `member_status = 'reset'`（`clearMemberSession`，db.ts 唯一写入点），
*   并清理调度簿记——`child_name = NULL`、`dispatch_count = 0`、`write_scopes = '[]'`
*   （D59：重拉前旧会话/计数/写域声明都不复活）；
* - `not_started` 的成员本来就没有会话，保持「未激活」不动；
* - 落一条 system 播报「本轮结束：N 名成员已重置（M 个在跑已中断）」。
*
* 名册、群聊历史与产物目录都不动；下一次 @/派发走投递矩阵的拉起分支（新子会话）。
* @throws RoomError 三段式（未开启 / 中断通道不可用 / 中断失败）
*/
function resetTeam(db, roomId, deps) {
	const room = loadDispatchRoom(db, roomId);
	if (room === void 0) throw new RoomError("room-not-enabled", roomId, `会话 ${roomId} 未开启 TeamAgents 群聊`, "只有在房间会话上才能重置团队；GET /teamagents/sessions/:id 确认房间状态。");
	const targets = room.members.filter((member) => member.memberStatus !== "not_started");
	const running = targets.filter((member) => member.memberStatus === "running" && member.childSessionId !== null);
	let interrupted = 0;
	if (running.length > 0) {
		const subagents = deps.subagents;
		if (typeof subagents?.interrupt !== "function") throw new RoomError("interrupt-unavailable", roomId, "重置团队失败：宿主 subagents 中断通道不可用", "当前宿主组合缺少 subagents.interrupt；重启 DSH 或检查插件服务组合后重试（团队簿记未改动）。");
		for (const member of running) try {
			subagents.interrupt(member.childSessionId, { kind: "user" });
			interrupted += 1;
		} catch (error) {
			throw new RoomError("interrupt-failed", roomId, `中断在跑成员 ${member.name} 失败：${error instanceof Error ? error.message : String(error)}`, "稍后重试；已发出的中断指令不会回滚，刷新名册确认成员状态后再操作。");
		}
	}
	const systemSeq = db.transaction(() => {
		for (const member of running) if (member.childSessionId !== null) markMemberEnded(db, {
			roomId,
			roleId: member.roleId,
			childSessionId: member.childSessionId
		});
		const clearBookkeeping = db.prepare("UPDATE room_members SET child_name = NULL, dispatch_count = 0, write_scopes = '[]' WHERE room_id = ? AND role_id = ?");
		for (const member of targets) {
			clearMemberSession(db, roomId, member.roleId);
			clearBookkeeping.run(roomId, member.roleId);
		}
		return postSystemMessage(db, roomId, `本轮结束：${targets.length} 名成员已重置（${interrupted} 个在跑已中断），下一轮 @/派发将拉起全新子代理`, deps.gen);
	})();
	return {
		ok: true,
		cleared: targets.length,
		interrupted,
		systemSeq
	};
}
/** 全部房间 id（重放对齐遍历用，按 id 升序稳定） */
function listRoomIds(db) {
	return db.prepare("SELECT id FROM rooms ORDER BY id ASC").all().map((row) => row.id);
}
/**
* 分组被多少**在用**房间占用（M28-3 / §6.1 `usedByRooms`）：按 `rooms.team_id` 分组
* 统计 `status='active'` 的行、一次查询覆盖全部分组（配置页与工具 list 都不做 N+1）。
* 手选角色开启的房间 `team_id IS NULL`，不参与；`disableRoom` 会删行，所以通常等于「当前
* 开着且按该分组开启的房间数」——保留 status 过滤是为了不把将来的归档态算进去。
*/
function countActiveRoomsByTeam(db) {
	const rows = db.prepare("SELECT team_id, COUNT(*) AS n FROM rooms WHERE team_id IS NOT NULL AND status = 'active' GROUP BY team_id").all();
	return new Map(rows.map((row) => [row.team_id, row.n]));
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
/**
* 房间状态（页签 sync 与成员栏数据源，设计 §13.2）。
*
* M28-3 / §6.4：`flow` **由调用方传入**（host.ts 路由与 REST/工具共用同一口径：
* `flowSnapshot(db, sessionId)`）。这是刻意的无环设计——flow.ts 运行期 import 本文件，
* 本文件若反过来 import flow.ts 就是运行时循环；类型用 `import type` 擦除即可。
* 省略第三参（直调本函数的旧代码/测试）按普通任务组返回 `{kind:'plain'}`——路由层
* **必须**传，否则流程房间会被显示成普通房间。
*/
function getRoomState(db, sessionId, flow) {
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
				agentPreset: snapshot.agentPreset,
				model: modelBadgeOf(snapshot)
			};
		}),
		locked: isRoomLocked(db, row.id),
		counts: { messages: countRoomMessages(db, row.id) },
		flow: flow ?? { kind: "plain" }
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
*   的房间 scratch_dir 占用）。为一次低频工具调用的观感开 schema 迁移不划算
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
				agentPreset: snapshot.agentPreset,
				dispatchCount: member.dispatch_count,
				...writeScopes.length === 0 ? {} : { writeScopes },
				lastMessage: last === void 0 ? null : {
					seq: last.seq,
					kind: last.kind,
					ts: last.ts,
					content: digest$1(last.content)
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
function digest$1(content) {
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
		case "interrupt-unavailable": return "请求未被处理，团队簿记未改动；宿主 subagents 中断通道不可用。";
		case "interrupt-failed": return "请求未完成：部分在跑成员可能已收到中断指令，团队簿记未改动。";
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
var ACTIONS$2 = [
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
/**
* 预分组输入字段（roleIds 有序即成员顺序；prompt = 团队约定）。
* v1.14 / M28-3：`kind`（plain/flow，缺省 plain；update 省略 = 不改）与 `graph`（仅 flow；
* plain 带图 → 服务层 400）也走工具面——与 REST POST/PUT /teams 完全同一条服务层实现。
*/
var TEAM_INPUT_FIELDS = [
	"name",
	"description",
	"prompt",
	"roleIds",
	"kind",
	"graph"
];
/** action 的统一说明（两个工具共用：必填项随动作变化） */
var ACTION_DESCRIPTION$1 = "动作：list 查看（无其它必填）、create 新建（name 必填）、update 修改（id 必填）、delete 删除（id 与 confirm: true 必填）、duplicate 复制（id 必填；name 可选，省略则自动 `<原名>-副本`，被占用时递增 -副本2/-副本3…）";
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
		kind: {
			type: "string",
			enum: ["plain", "flow"],
			description: "分组二分（v1.14）：plain = 普通任务组（手选名册）；flow = 流程任务组（名册由图推导、只读）。**注意**：flow 组的图坏掉时这里按读路径降级成 plain（读不炸），原始模式看 storedKind"
		},
		storedKind: {
			type: "string",
			enum: ["plain", "flow"],
			description: "库里的原始模式（不降级）：storedKind=flow 且 graphError 非空 = 这个流程组图坏了，可用 update 传 kind:\"flow\" + 合法 graph 修复（模式不可互转，别传 plain）"
		},
		hasGraph: {
			type: "boolean",
			description: "是否带可用的流程图（true = flow 组且图可解析）；list 默认只看这个布尔值，要读全图加 includeGraph:true"
		},
		graphError: {
			oneOf: [{ type: "string" }, { type: "null" }],
			description: "flow 组图不可用时的原因摘要（一行）；普通组 / 图正常 = null"
		},
		nodeCount: {
			type: "integer",
			description: "流程节点数（卡片徽标「N 节点 · M 分支」；plain 组与坏图恒 0）"
		},
		edgeCount: {
			type: "integer",
			description: "流程连线数（plain 组与坏图恒 0）"
		},
		usedByRooms: {
			type: "integer",
			description: "当前有多少个在用房间（status=active）是按这个分组开启的；开房时快照，改组不影响已开启房间"
		},
		graph: {
			type: "object",
			description: "流程图全量（{nodes:[…],edges:[…]}）：**仅 list + includeGraph:true 或 create/update/duplicate 回执时返回**；plain 组恒不带该键"
		},
		hasPrompt: {
			type: "boolean",
			description: "是否配置了团队约定（M16 / D71）：true = 开房时会注入 Lead 与每个成员的章程。list 默认只看这个布尔值（不返回全文，省上下文）；要读全文加 includePrompt:true"
		},
		prompt: {
			type: "string",
			description: "团队约定全文（M16 / D71；≤4000 字符，换行原样）：**仅 list + includePrompt:true 或 create/update/duplicate 回执时返回**；list 默认省略该键（用 hasPrompt 判断有无）"
		},
		memberCount: { type: "integer" },
		members: {
			type: "array",
			items: {
				type: "object",
				properties: {
					id: { type: "string" },
					name: { type: "string" },
					color: { type: "string" },
					enabled: { type: "boolean" }
				},
				required: [
					"id",
					"name",
					"color",
					"enabled"
				],
				additionalProperties: false
			}
		}
	},
	required: [
		"id",
		"name",
		"description",
		"kind",
		"storedKind",
		"hasGraph",
		"graphError",
		"nodeCount",
		"edgeCount",
		"usedByRooms",
		"hasPrompt",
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
function rejectRoomMemberCaller$1(deps, exec) {
	const agentId = exec.agent?.id;
	if (typeof agentId !== "string" || agentId === "") return;
	if (!isRoomMemberAgent(deps, agentId)) return;
	toolError$1("房间成员（子代理）不能管理全局角色/预分组配置。", "这两件工具只对非房间成员可见：请让房间 Lead 或用户来改配置；你只需完成本轮被派发的成员任务。", `调用者「${agentId}」是某个 TeamAgents 房间的成员；本次调用没有读写任何配置。`);
}
function textResult$2(value) {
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
function jsonSafe$2(value) {
	return JSON.parse(JSON.stringify(value));
}
/** args 归一成对象（宿主按 schema 校验，这里只防御非对象形态） */
function argsOf$2(args) {
	return args !== null && typeof args === "object" && !Array.isArray(args) ? args : {};
}
/** 只取出现的字段（未出现的键由 db 层保持原值/补默认值） */
function pickFields(input, fields) {
	const picked = {};
	for (const field of fields) if (Object.hasOwn(input, field)) picked[field] = input[field];
	return picked;
}
/** 打开数据库；失败转三段式（提示检查数据文件权限/占用） */
function openOrExplain$2(deps) {
	try {
		return deps.openDb();
	} catch (error) {
		const cause = error?.cause ?? error;
		toolError$1("TeamAgents 数据库暂不可用，配置未读写。", "稍后重试；若持续失败，检查 `<DSH_HOME>/teamagents/`（默认 `~/.dsh/teamagents/`）的权限，或是否有别的进程占用 teamagents.db（重启 DSH 也会重新打开）。", `打开数据库失败：${cause instanceof Error ? cause.message : String(cause)}`);
	}
}
/** 校验 action（未知/缺失 → 400 三段式，hint 说明各动作必填什么；白名单取 ACTIONS，不手写第二份） */
function actionOf$1(deps, input) {
	const action = input.action;
	if (!ACTIONS$2.includes(action)) toolError$1(`未知 action ${typeof action === "string" ? `「${action}」` : JSON.stringify(action) ?? "（未传）"}（可用：${ACTIONS$2.join("、")}）。`, `${ACTION_DESCRIPTION$1}。`, libraryState(deps));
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
	if (error instanceof FlowGraphInvalidError) toolError$1(error.issue.summary, error.issue.hint, error.graphState);
	if (error instanceof TeamKindImmutableError) toolError$1(error.message, "要换模式请新建或复制一个任务组（duplicate 可先复制再重建）；现有分组保持原模式。", error.state());
	if (error instanceof FieldValidationError) toolError$1(error.issue.summary, error.issue.hint, libraryState(deps, db));
	if (error instanceof DuplicateRoleNameError) toolError$1(`角色名「${error.requested}」与已有角色「${error.existing}」重名（角色名不区分大小写）。`, "换一个角色名（名字里不能有任何空白字符）；要改既有角色请用 action:update + id。", libraryState(deps, db));
	if (error instanceof UnknownRoleIdsError) toolError$1(error.message, "roleIds 里只能放已存在的角色 id（先 action:list 查），数组顺序即成员顺序；不确定成员时就省略。", validRolesState(deps, db));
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
/** 图列为空的原因（kind=flow 但 graph='' 是数据不一致，不是「空图」——空图在校验层已被拒） */
var STORED_GRAPH_EMPTY = "库里 kind=flow 但流程图列为空（数据不一致）";
/** 图解析失败的原因（形状口径与 db.parseFlowGraph 一致） */
var STORED_GRAPH_BROKEN = "流程图数据无法解析（不是合法 JSON，或节点/边的形状不符）";
/** 原始列 → 形态投影（普通组恒 graph=null / graphError=null） */
function storedShapeOf(kind, raw) {
	const storedKind = kind === "flow" ? "flow" : "plain";
	if (storedKind !== "flow") return {
		storedKind,
		graph: null,
		graphError: null
	};
	const graph = parseFlowGraph(raw);
	if (graph !== null) return {
		storedKind,
		graph,
		graphError: null
	};
	return {
		storedKind,
		graph: null,
		graphError: raw === "" ? STORED_GRAPH_EMPTY : STORED_GRAPH_BROKEN
	};
}
/**
* 单个分组的原始形态（不存在 → undefined）。REST `GET /teams/:id` 与工具视图共用同一份口径：
* 降级后的 `kind` 仍照旧给，`storedKind / graphError` 让编辑器知道「这是坏图的 flow 组」。
*/
function readTeamStoredShape(db, teamId) {
	const row = db.prepare("SELECT kind, graph FROM teams WHERE id = ?").get(teamId);
	return row === void 0 ? void 0 : storedShapeOf(row.kind, row.graph);
}
/** 全部分组的原始形态（REST 列表 / 工具 list 一次查询，不做 N+1） */
function readTeamStoredShapes(db) {
	const rows = db.prepare("SELECT id, kind, graph FROM teams").all();
	return new Map(rows.map((row) => [row.id, storedShapeOf(row.kind, row.graph)]));
}
/**
* 预分组视图（成员顺序即 team.roles 顺序，不排序）。
* M16 / D71：团队约定全文只在 `withPrompt` 时返回——list 默认只给 `hasPrompt` 布尔
* （工具结果进模型上下文，N 个分组 × 4000 字符是固定开销）。
* v1.14 / M28-3：`kind / hasGraph / usedByRooms` 恒给；`graph` 只在 `withGraph` 且确有图时给
* （plain 组不带该键）——图可能有几十个节点，列表里灌全图是纯浪费。
* M28-3 修复轮：`storedKind / graphError / nodeCount / edgeCount` 恒给——
* 坏图的 flow 组在 Agent 侧也能认出来（`kind` 是降级后的值，`storedKind` 是原始列），
* 卡片徽标「N 节点 · M 分支」与一次 includeGraph 用一个字段就能算出来。
*/
function teamView(team, roles, options) {
	const members = team.roles.map((entry) => ({
		id: entry.roleId,
		name: entry.name,
		color: entry.color,
		enabled: roles.get(entry.roleId)?.enabled ?? false
	}));
	const view = {
		id: team.id,
		name: team.name,
		description: team.description,
		kind: team.kind,
		storedKind: options.stored.storedKind,
		hasGraph: team.graph !== null,
		graphError: options.stored.graphError,
		nodeCount: options.stored.graph?.nodes.length ?? 0,
		edgeCount: options.stored.graph?.edges.length ?? 0,
		usedByRooms: options.usedByRooms,
		hasPrompt: team.prompt !== "",
		memberCount: members.length,
		members
	};
	if (options.withPrompt) view.prompt = team.prompt;
	if (options.withGraph && team.graph !== null) view.graph = team.graph;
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
/** 对象（非数组、非 null）判定：结构化比较的递归入口 */
function isRecordValue(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
/**
* 结构化比较（M28-3 / §6.1 `changed` 的 `graph` 用）：递归比数组与普通对象的**内容**，
* 不比较键顺序、不比引用身份。`JSON.stringify` 的字符串比较在「同一份图、对象键顺序不同」
* 时会误报改动，所以这里逐键递归（图只有 nodes/edges 与少量原始值，成本可忽略）。
*/
function deepValueEqual(before, after) {
	if (before === after) return true;
	if (Array.isArray(before) && Array.isArray(after)) return before.length === after.length && before.every((value, index) => deepValueEqual(value, after[index]));
	if (isRecordValue(before) && isRecordValue(after)) {
		const beforeKeys = Object.keys(before);
		const afterKeys = Object.keys(after);
		if (beforeKeys.length !== afterKeys.length) return false;
		return beforeKeys.every((key) => Object.hasOwn(after, key) && deepValueEqual(before[key], after[key]));
	}
	return false;
}
/** 字段比较：数组按元素逐个递归比（order 也算改动），对象按结构比，其余按值比 */
function sameFieldValue(before, after) {
	if (Array.isArray(before) && Array.isArray(after)) return before.length === after.length && before.every((value, index) => deepValueEqual(value, after[index]));
	if (isRecordValue(before) || isRecordValue(after)) return deepValueEqual(before, after);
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
/**
* 预分组 update 的前后比较投影（roleIds 顺序即成员顺序，顺序变化算改动）。
* M28-3：`kind` 与 `graph` 也参与比较——`graph` 按结构比（同一份图重传不算改动）。
* M28-3 修复轮：`kind` 用**库里原始列**（`storedKind`）而不是降级后的 `team.kind`——坏图的
* flow 组重传 `kind:'flow'` + 新图时库里的 kind 根本没变，不该报 `changed:['kind']`。
*/
function teamFields(team, storedKind) {
	return {
		name: team.name,
		description: team.description,
		prompt: team.prompt,
		roleIds: team.roles.map((entry) => entry.roleId),
		kind: storedKind,
		graph: team.graph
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
					enum: [...ACTIONS$2],
					description: ACTION_DESCRIPTION$1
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
			render: (_args, value) => textResult$2(value)
		},
		async execute(args, exec) {
			rejectRoomMemberCaller$1(deps, exec);
			const input = argsOf$2(args);
			const action = actionOf$1(deps, input);
			const id = requiredIdOf(deps, input, action, "role");
			const db = openOrExplain$2(deps);
			try {
				if (action === "list") {
					const includePrompt = input.includePrompt === true;
					const teamsByRole = teamNamesByRole(db);
					return jsonSafe$2({
						ok: true,
						roles: listRoles(db).map((role) => roleView(role, includePrompt, teamsByRole.get(role.id) ?? []))
					});
				}
				if (action === "create") return jsonSafe$2({
					ok: true,
					role: roleView(createRole(db, pickFields(input, ROLE_INPUT_FIELDS), deps.gen), true, [])
				});
				if (action === "duplicate") {
					const role = duplicateRole(db, readDuplicateInput(duplicateBodyOf(input, id), "role"), deps.gen);
					if (role === void 0) throwNotFound(deps, db, "role", id);
					return jsonSafe$2({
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
					return jsonSafe$2({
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
				return jsonSafe$2({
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
		description: "管理预分组（新建/修改/删除/查看/复制）。分组二分（v1.14）：plain 普通任务组 = 手选角色阵容；flow 流程任务组 = 用流程图编排每一步的角色与分支（名册由图推导、只读）。成员顺序即群内顺序。可带分组级团队约定（prompt：≤4000 字符，开房时快照进房间、注入 Lead 与每个成员的章程；空=不注入，改它不影响已开启房间）。list 默认只给 kind/hasGraph/usedByRooms/hasPrompt（省上下文），要读约定全文加 includePrompt:true、要读流程图加 includeGraph:true；create/update/duplicate 回执恒带约定全文与图。用法：action 选 list/create/update/delete/duplicate；update/delete/duplicate 传 id，delete 还要 confirm: true。duplicate 复制说明、团队约定、成员顺序与流程图（深拷贝 + 重生节点/边 id），不碰既有房间（快照语义不变）。",
		parameters: {
			type: "object",
			properties: {
				action: {
					type: "string",
					enum: [...ACTIONS$2],
					description: ACTION_DESCRIPTION$1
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
				kind: {
					type: "string",
					enum: ["plain", "flow"],
					description: "分组二分（create 缺省 plain；update 省略 = 不改）：plain = 普通任务组（手选 roleIds）；flow = 流程任务组（必须带 graph，成员由图推导，不能传 roleIds）。**模式不可互转**（会不可逆丢图）——要换模式请 duplicate 复制后新建"
				},
				graph: {
					type: "object",
					description: "流程图（仅 flow 组）：{nodes:[{id,type,title,prompt,roles:[{roleId,keepSession}],position:{x,y}}],edges:[{id,from,to,branchKey,label?,description?,isDefault?}]}；flow 组必须非空且过校验（恰好 1 个 start、≥1 个 end、非 end 节点恰 1 条默认出口、agent 节点 ≥1 启用角色、agent/decision 节点要有提示词、多出口的非默认边要有分支说明）。plain 组带 graph → 400。update 省略 = 沿用当前图"
				},
				prompt: {
					type: "string",
					description: "团队约定（分组级，可选，≤4000 字符）：整条流程的公共约定（每轮流程/交接规矩/产物落点/术语与门禁口径），开房时快照进房间并注入 Lead 与**每个成员**的章程；空串 = 无约定（零注入）；创建时省略 = 空约定，更新时省略 = 不改（传 \"\" 清空）。改它不影响已开启房间（要生效需重开房间）"
				},
				roleIds: {
					type: "array",
					items: { type: "string" },
					description: "成员角色 id 的**有序**数组（顺序即群内成员顺序，不要排序）；update 传了就全量替换，省略 = 沿用当前名册。仅 plain 组可传（flow 组的成员由图推导，传了 → 400）。先 action:list 查有效 id"
				},
				includePrompt: {
					type: "boolean",
					description: "list 时是否返回每个分组的团队约定全文（缺省 false：只给 hasPrompt 布尔值，省上下文；要读原文时传 true）。create/update/duplicate 回执不受此开关影响，恒带全文"
				},
				includeGraph: {
					type: "boolean",
					description: "list 时是否返回每个流程任务组的完整流程图（缺省 false：只给 hasGraph 布尔值；图可能有几十个节点，列表里灌全图是纯浪费）。create/update/duplicate 回执不受此开关影响，恒带图（plain 组不带）"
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
						description: "update 时实际改动的字段名；roleIds（成员集合/顺序）/ prompt（团队约定）/ kind / graph（按结构比较，同一份图重传不算改动）有实际差异时也会报出；空数组 = 无实际改动"
					}
				},
				required: ["ok"],
				additionalProperties: false
			},
			render: (_args, value) => textResult$2(value)
		},
		async execute(args, exec) {
			rejectRoomMemberCaller$1(deps, exec);
			const input = argsOf$2(args);
			const action = actionOf$1(deps, input);
			const id = requiredIdOf(deps, input, action, "team");
			const db = openOrExplain$2(deps);
			try {
				if (action === "list") {
					const roles = roleIndex(db);
					const withPrompt = input.includePrompt === true;
					const withGraph = input.includeGraph === true;
					const used = countActiveRoomsByTeam(db);
					const stored = readTeamStoredShapes(db);
					return jsonSafe$2({
						ok: true,
						teams: listTeams(db).map((team) => teamView(team, roles, {
							withPrompt,
							withGraph,
							usedByRooms: used.get(team.id) ?? 0,
							stored: stored.get(team.id) ?? {
								storedKind: team.kind,
								graph: team.graph,
								graphError: null
							}
						}))
					});
				}
				if (action === "create") {
					const team = createTeam(db, pickFields(input, TEAM_INPUT_FIELDS), deps.gen);
					return jsonSafe$2({
						ok: true,
						team: teamView(team, roleIndex(db), {
							withPrompt: true,
							withGraph: true,
							usedByRooms: 0,
							stored: readTeamStoredShape(db, team.id) ?? {
								storedKind: team.kind,
								graph: team.graph,
								graphError: null
							}
						})
					});
				}
				if (action === "duplicate") {
					const team = duplicateTeam(db, readDuplicateInput(duplicateBodyOf(input, id), "team"), deps.gen);
					if (team === void 0) throwNotFound(deps, db, "team", id);
					return jsonSafe$2({
						ok: true,
						team: teamView(team, roleIndex(db), {
							withPrompt: true,
							withGraph: true,
							usedByRooms: 0,
							stored: readTeamStoredShape(db, team.id) ?? {
								storedKind: team.kind,
								graph: team.graph,
								graphError: null
							}
						})
					});
				}
				if (action === "update") {
					const before = getTeam(db, id);
					if (before === void 0) throwNotFound(deps, db, "team", id);
					const storedKind = readTeamStoredShape(db, id)?.storedKind ?? before.kind;
					const patch = pickFields(input, TEAM_INPUT_FIELDS);
					const team = updateTeam(db, id, patch, deps.gen);
					if (team === void 0) throwNotFound(deps, db, "team", id);
					const used = countActiveRoomsByTeam(db).get(team.id) ?? 0;
					return jsonSafe$2({
						ok: true,
						team: teamView(team, roleIndex(db), {
							withPrompt: true,
							withGraph: true,
							usedByRooms: used,
							stored: readTeamStoredShape(db, team.id) ?? {
								storedKind: team.kind,
								graph: team.graph,
								graphError: null
							}
						}),
						changed: changedFields(teamFields(before, storedKind), teamFields(team, storedKind), patch)
					});
				}
				if (input.confirm !== true) rejectTeamDelete(deps, db, id);
				const team = getTeam(db, id);
				if (team === void 0) throwNotFound(deps, db, "team", id);
				if (!deleteTeam(db, id)) throwNotFound(deps, db, "team", id);
				return jsonSafe$2({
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
/** op 拒绝（三段式的第一、二段；第三段由图状态补齐） */
var FlowOpReject = class extends Error {
	summary;
	hint;
	constructor(summary, hint) {
		super(summary);
		this.summary = summary;
		this.hint = hint;
		this.name = "FlowOpReject";
	}
};
var NODE_TITLE = {
	start: "开始",
	end: "结束",
	agent: "Agent 节点",
	decision: "判断节点"
};
function cloneNode(node) {
	return {
		...node,
		roles: node.roles.map((role) => ({ ...role })),
		position: { ...node.position }
	};
}
function cloneEdge$1(edge) {
	return { ...edge };
}
function cloneGraph(graph) {
	return {
		nodes: graph.nodes.map(cloneNode),
		edges: graph.edges.map(cloneEdge$1)
	};
}
function requireNode(graph, id, field) {
	const node = graph.nodes.find((entry) => entry.id === id);
	if (node === void 0) throw new FlowOpReject(`${field} 指向的节点「${id}」不存在。`, "先 action:get 取当前节点 id（形如 n_1a2b3c4d），不要用标题或序号当 id。");
	return node;
}
function requireEdge(graph, id) {
	const edge = graph.edges.find((entry) => entry.id === id);
	if (edge === void 0) throw new FlowOpReject(`边「${id}」不存在。`, "先 action:get 取当前边 id（形如 e_1a2b3c4d）；节点出口的 id 在 nodes[].exits 里。");
	return edge;
}
function outEdges(graph, nodeId) {
	return graph.edges.filter((edge) => edge.from === nodeId);
}
function defaultEdgeOf(graph, nodeId) {
	return outEdges(graph, nodeId).find((edge) => edge.isDefault === true);
}
function freshId(taken, gen, what) {
	for (let attempt = 0; attempt < 100; attempt += 1) {
		const id = gen();
		if (!taken.has(id)) return id;
	}
	throw new FlowOpReject(`${what} id 连续 100 次与既有 id 撞号。`, "重试一次；若仍失败说明 id 生成器异常。");
}
/** 默认出口转移时给被降级的旧默认边挑一个不撞车的键（不撞同源既有键） */
function uniqueBranchKey(taken, base) {
	if (!taken.has(base)) return base;
	for (let index = 2; index < 1e3; index += 1) {
		const key = `${base}-${index}`;
		if (!taken.has(key)) return key;
	}
	throw new FlowOpReject("无法为被降级的默认出口生成唯一分支键。", "手动传一个唯一的 branchKey 再试。");
}
function nodeIdSet(graph) {
	return new Set(graph.nodes.map((node) => node.id));
}
function edgeIdSet(graph) {
	return new Set(graph.edges.map((edge) => edge.id));
}
/** 标题缺省值：按类型（校验不查标题，但画布与状态条会显示，空标题很难看） */
function titleOf(type, title) {
	const trimmed = title?.trim() ?? "";
	return trimmed === "" ? NODE_TITLE[type] : trimmed;
}
/** agent 节点的角色绑定：roleIds 不能为空；keepSession 缺省 false（与画布新建一致） */
function rolesOf(input) {
	const roleIds = input.roleIds ?? [];
	if (roleIds.length === 0) throw new FlowOpReject("agent 节点至少要绑 1 个角色。", "传 roleIds（先 teamagents_role {action:\"list\"} 取启用角色的 id）；只想做判断点就用 type:\"decision\"。");
	const seen = /* @__PURE__ */ new Set();
	const roles = [];
	for (const roleId of roleIds) {
		const id = roleId.trim();
		if (id === "") throw new FlowOpReject("roleIds 里有空串。", "roleIds 只放角色 id（role-<uuid>），不要放名字或空值。");
		if (seen.has(id)) continue;
		seen.add(id);
		roles.push({
			roleId: id,
			keepSession: input.keepSession === true
		});
	}
	return roles;
}
/** 判断节点/agent 的提示词：校验要求非空；空串在这里就拒绝，错误更早更准 */
function promptOf(node, prompt) {
	if (prompt === void 0) return node.prompt;
	if (prompt.trim() === "" && node.type !== "start" && node.type !== "end") throw new FlowOpReject(`节点「${node.title}」的提示词不能为空。`, "agent/decision 节点必须有提示词（进入节点时注入角色）；删掉该节点请用 action:remove-node。");
	return prompt;
}
/** 节点并发上限（v1.16 / W3）：只接受 1..20 的整数；未提供时返回 undefined（引擎按缺省 2） */
function maxParallelOf$1(value) {
	if (value === void 0) return void 0;
	if (!isValidFlowMaxParallel(value)) throw new FlowOpReject(`maxParallel 不合法（收到 ${JSON.stringify(value)}；必须是 1..20 的整数）`, `maxParallel 控制同一节点同时派发的角色数，缺省 2；省略该字段或传 1..20 的整数。`);
	return value;
}
/**
* 插入节点并**拼接**：把 `anchor` 的默认出口 `anchor→原目标` 拆成 `anchor→new→原目标`。
* 新边成为 anchor 的默认出口，原边保持 id/键/说明、只把 `from` 改到新节点——图始终合法。
*/
function addNode(source, input, gen) {
	if (input.type !== "agent" && input.type !== "decision") throw new FlowOpReject(`add-node 只支持 agent / decision（收到「${String(input.type)}」）。`, "end 节点由 create 建立；需要多个结束节点时用整图 PUT（teamagents_team {graph}）。");
	const graph = cloneGraph(source);
	const endNode = graph.nodes.find((node) => node.type === "end");
	const anchor = input.after !== void 0 ? requireNode(graph, input.after, "after") : graph.nodes.find((node) => defaultEdgeOf(graph, node.id)?.to === endNode?.id) ?? graph.nodes.find((node) => node.type === "start");
	if (anchor === void 0) throw new FlowOpReject("图里没有可插入的位置。", "流程至少要有 start 与 end；图异常时用 validate 查看问题。");
	if (anchor.type === "end") throw new FlowOpReject("不能插到 end 节点之后。", "after 传上一个 agent/decision 节点 id，或省略（插在默认链末端）。");
	const anchorDefault = defaultEdgeOf(graph, anchor.id);
	if (anchorDefault === void 0) throw new FlowOpReject(`节点「${anchor.title}」没有默认出口，无法插入。`, "先用 add-edge 给它建一条出边并设为默认，再插节点。");
	if (input.type === "decision" && (input.roleIds?.length ?? 0) > 0) throw new FlowOpReject("判断节点不能绑角色。", "decision 由 Lead 运行时按提示词选分支；要派发角色请用 type:\"agent\"。");
	const id = freshId(nodeIdSet(graph), gen.nodeId, "节点");
	const maxParallel = maxParallelOf$1(input.maxParallel);
	const node = {
		id,
		type: input.type,
		title: titleOf(input.type, input.title),
		prompt: input.prompt ?? "",
		roles: input.type === "agent" ? rolesOf(input) : [],
		position: {
			x: 0,
			y: 0
		},
		...maxParallel === void 0 ? {} : { maxParallel }
	};
	const edge = {
		id: freshId(edgeIdSet(graph), gen.edgeId, "边"),
		from: anchor.id,
		to: node.id,
		branchKey: "default",
		isDefault: true
	};
	anchorDefault.from = node.id;
	graph.nodes.push(node);
	graph.edges.push(edge);
	return {
		graph,
		node
	};
}
/** 改节点：`type` 不可变（换类型 = remove-node + add-node，避免角色与边半改） */
function updateNode(source, input) {
	const graph = cloneGraph(source);
	const node = requireNode(graph, input.nodeId, "nodeId");
	if (input.title !== void 0) node.title = titleOf(node.type, input.title);
	if (input.prompt !== void 0) {
		if (node.type === "start" || node.type === "end") throw new FlowOpReject(`${node.type} 节点不需要提示词。`, "start/end 的提示词恒为空；要写流程说明请写团队约定（teams.prompt）。");
		node.prompt = promptOf(node, input.prompt);
	}
	if (input.roleIds !== void 0) {
		if (node.type !== "agent") throw new FlowOpReject(`${node.type} 节点不能绑角色。`, "角色只属于 agent 节点；判断节点由 Lead 运行时选分支，不需要角色。");
		node.roles = rolesOf({
			roleIds: input.roleIds,
			keepSession: input.keepSession
		});
	} else if (input.keepSession !== void 0) node.roles = node.roles.map((role) => ({
		roleId: role.roleId,
		keepSession: input.keepSession === true
	}));
	if (input.maxParallel !== void 0) {
		const maxParallel = maxParallelOf$1(input.maxParallel);
		if (maxParallel !== void 0) node.maxParallel = maxParallel;
	}
	return {
		graph,
		node
	};
}
/** 删节点并**拼接**：唯一入边直接改指到唯一出边的目标；start / 最后一个 end 拒绝 */
function removeNode(source, nodeId) {
	const graph = cloneGraph(source);
	const node = requireNode(graph, nodeId, "nodeId");
	if (node.type === "start") throw new FlowOpReject("不能删除开始节点。", "流程必须恰有一个 start；要重画请新建流程组或用整图 PUT。");
	if (node.type === "end") {
		if (graph.nodes.filter((entry) => entry.type === "end").length <= 1) throw new FlowOpReject("不能删除最后一个结束节点。", "流程至少要有 1 个 end；先加一个 end 再删这个。");
		graph.edges = graph.edges.filter((edge) => edge.to !== node.id);
		graph.nodes = graph.nodes.filter((entry) => entry.id !== node.id);
		return {
			graph,
			removed: node
		};
	}
	const incoming = graph.edges.filter((edge) => edge.to === node.id);
	const outgoing = outEdges(graph, node.id);
	if (incoming.length !== 1 || outgoing.length !== 1) throw new FlowOpReject(`节点「${node.title}」有 ${incoming.length} 条入边 / ${outgoing.length} 条出边，无法自动拼接。`, "先把多余的分支删掉或改接到别的节点（update-edge / remove-edge），再删它；保留一进一出才能自动续接。");
	const inbound = incoming[0];
	const outbound = outgoing[0];
	if (inbound.from === outbound.to) throw new FlowOpReject(`删除「${node.title}」会让「${inbound.from}」连到自己。`, "先把其中一条边改接到别的节点，再删。");
	inbound.to = outbound.to;
	graph.edges = graph.edges.filter((edge) => edge.id !== outbound.id);
	graph.nodes = graph.nodes.filter((entry) => entry.id !== node.id);
	return {
		graph,
		removed: node
	};
}
/**
* 加边：源节点还没有默认出口时，新边**自动成为默认**；否则按非默认处理，
* 且多出口的非默认边必须带 `description`（12 条校验要求，这里提前拦住）。
*/
function addEdge(source, input, gen) {
	const graph = cloneGraph(source);
	const from = requireNode(graph, input.from, "from");
	const to = requireNode(graph, input.to, "to");
	if (from.type === "end") throw new FlowOpReject("end 节点不能有出边。", "改 from 为上游的 agent/decision 节点。");
	if (to.type === "start") throw new FlowOpReject("不能连到 start 节点。", "分支只能指向 agent / decision / end 节点（回边除外：回到上游 agent 是允许的）。");
	if (from.id === to.id) throw new FlowOpReject("节点不能连到自己。", "改 to 为其它节点。");
	const existing = outEdges(graph, from.id);
	const hasDefault = existing.some((edge) => edge.isDefault === true);
	const wantDefault = input.isDefault === true || !hasDefault;
	const description = input.description?.trim() ?? "";
	if (!wantDefault && description === "") throw new FlowOpReject(`节点「${from.title}」已有默认出口，新边必须写分支说明。`, "description 写一句「什么情况走这条」（Lead 运行时靠它选分支）；或将 isDefault 设为 true 让新边接管默认出口。");
	const branchKey = wantDefault ? "default" : input.branchKey?.trim() || `branch-${existing.length + 1}`;
	if (wantDefault) {
		const taken = new Set(existing.filter((entry) => entry.isDefault !== true).map((entry) => entry.branchKey));
		taken.add("default");
		for (const other of existing) {
			if (other.isDefault !== true) continue;
			other.isDefault = false;
			other.branchKey = uniqueBranchKey(taken, "branch");
			taken.add(other.branchKey);
		}
	} else if (existing.some((edge) => edge.branchKey === branchKey)) throw new FlowOpReject(`节点「${from.title}」的分支键「${branchKey}」已被占用。`, "换一个唯一键（如 pass / fail / rework），或省略 branchKey 让 Host 生成 branch-N。");
	const edge = {
		id: freshId(edgeIdSet(graph), gen.edgeId, "边"),
		from: from.id,
		to: to.id,
		branchKey,
		isDefault: wantDefault
	};
	if (input.label !== void 0 && input.label.trim() !== "") edge.label = input.label.trim();
	if (description !== "") edge.description = description;
	graph.edges.push(edge);
	return {
		graph,
		edge
	};
}
/** 改边：`isDefault:true` = **原子转移默认出口**（同时把原默认边降级并让出 default 键） */
function updateEdge(source, input) {
	const graph = cloneGraph(source);
	const edge = requireEdge(graph, input.edgeId);
	const siblings = outEdges(graph, edge.from).filter((entry) => entry.id !== edge.id);
	if (input.isDefault === true) {
		edge.branchKey = "default";
		const taken = new Set(siblings.map((entry) => entry.branchKey));
		taken.add("default");
		for (const other of siblings) {
			if (other.isDefault !== true) continue;
			other.isDefault = false;
			taken.delete(other.branchKey);
			other.branchKey = uniqueBranchKey(taken, "branch");
			taken.add(other.branchKey);
		}
		edge.isDefault = true;
	} else if (input.isDefault === false) {
		if (edge.isDefault === true && !siblings.some((entry) => entry.isDefault === true)) throw new FlowOpReject("这条是唯一默认出口，不能取消默认。", "先把另一条边设为默认（update-edge {isDefault:true}），再取消这条。");
		edge.isDefault = false;
	}
	if (input.branchKey !== void 0) {
		const key = input.branchKey.trim();
		if (key === "") throw new FlowOpReject("branchKey 不能是空串。", "默认出口固定 default；其它分支用 pass / fail 这类唯一键。");
		if (edge.isDefault === true && key !== "default") throw new FlowOpReject("默认出口的分支键必须是 default。", "要换键请先把默认出口转移到另一条边。");
		if (siblings.some((entry) => entry.branchKey === key)) throw new FlowOpReject(`分支键「${key}」在源节点已被占用。`, "换一个唯一键。");
		edge.branchKey = key;
	}
	if (input.label !== void 0) {
		const label = input.label.trim();
		if (label === "") delete edge.label;
		else edge.label = label;
	}
	if (input.description !== void 0) {
		const description = input.description.trim();
		if (description === "") delete edge.description;
		else edge.description = description;
	}
	if (edge.isDefault !== true && siblings.length > 0 && (edge.description?.trim() ?? "") === "") throw new FlowOpReject("多出口的非默认边必须有分支说明。", "description 写一句「什么情况走这条」，否则 Lead 无法判断该走哪条。");
	return {
		graph,
		edge
	};
}
/** 删边：会留下「无出口」或「没有默认出口」的节点时拒绝（提示先改接/设默认） */
function removeEdge(source, edgeId) {
	const graph = cloneGraph(source);
	const edge = requireEdge(graph, edgeId);
	const node = requireNode(graph, edge.from, "edge.from");
	const siblings = outEdges(graph, node.id).filter((entry) => entry.id !== edge.id);
	if (node.type !== "end" && siblings.length === 0) throw new FlowOpReject(`删这条边会让「${node.title}」没有出口。`, "先 add-edge 建一条替代出边，再删这条；或直接 remove-node 把节点一起摘掉。");
	if (edge.isDefault === true && !siblings.some((entry) => entry.isDefault === true)) throw new FlowOpReject(`删这条边会让「${node.title}」没有默认出口。`, `先把另一条边设为默认（update-edge {isDefault:true, edgeId}），再删它。`);
	graph.edges = graph.edges.filter((entry) => entry.id !== edge.id);
	return {
		graph,
		removed: edge
	};
}
//#endregion
//#region
function cloneEdge(edge) {
	const copy = {
		id: edge.id,
		from: edge.from,
		to: edge.to,
		branchKey: edge.branchKey
	};
	if (edge.label !== void 0) copy.label = edge.label;
	if (edge.description !== void 0) copy.description = edge.description;
	if (edge.isDefault !== void 0) copy.isDefault = edge.isDefault;
	return copy;
}
function outgoingOf(graph, nodeId) {
	return graph.edges.filter((edge) => edge.from === nodeId);
}
/**
* 自动布局（§8.16）：从所有 start 做 BFS 求最短层号；环上未被访问的节点追加到
* `maxDepth+1` 列（同为 nodes 数组顺序）。列内顺序 = `nodes` 数组顺序，坐标
* `x = 40 + depth*260`、`y = 40 + i*110`。**确定性**：同一图两次结果逐字段相同；
* 只改 `position`，节点/边对象其余字段原样（返回新图）。
*/
function autoLayout(graph) {
	const depths = /* @__PURE__ */ new Map();
	const queue = [];
	for (const node of graph.nodes) {
		if (node.type !== "start") continue;
		depths.set(node.id, 0);
		queue.push(node.id);
	}
	while (queue.length > 0) {
		const id = queue.shift();
		const depth = depths.get(id);
		for (const edge of outgoingOf(graph, id)) {
			if (depths.has(edge.to)) continue;
			depths.set(edge.to, depth + 1);
			queue.push(edge.to);
		}
	}
	let maxDepth = 0;
	for (const depth of depths.values()) maxDepth = Math.max(maxDepth, depth);
	const fallbackDepth = depths.size === 0 ? 1 : maxDepth + 1;
	const columns = /* @__PURE__ */ new Map();
	for (const node of graph.nodes) {
		const depth = depths.get(node.id) ?? fallbackDepth;
		const column = columns.get(depth);
		if (column === void 0) columns.set(depth, [node]);
		else column.push(node);
	}
	const positions = /* @__PURE__ */ new Map();
	for (const [depth, column] of columns) column.forEach((node, index) => {
		positions.set(node.id, {
			x: 40 + depth * 260,
			y: 40 + index * 110
		});
	});
	return {
		nodes: graph.nodes.map((node) => {
			const position = positions.get(node.id) ?? node.position;
			return {
				...node,
				roles: node.roles.map((role) => ({ ...role })),
				position: {
					x: position.x,
					y: position.y
				}
			};
		}),
		edges: graph.edges.map((edge) => cloneEdge(edge))
	};
}
/**
* 分支说明是否缺失（§8.11 / I10）：多出口节点的**非默认边**必填。
* 返回 null = 合规；否则返回面板要展示的红字（界面直接内联判定，未导出为公共 API）。
*/
//#endregion
//#region
var ACTIONS$1 = [
	"create",
	"get",
	"add-node",
	"update-node",
	"remove-node",
	"add-edge",
	"update-edge",
	"remove-edge",
	"layout",
	"validate"
];
var ACTION_DESCRIPTION = "动作：create 新建流程组（只传 name，Host 建 start→end 最小图）；get 读图摘要；add-node / update-node / remove-node 改节点；add-edge / update-edge / remove-edge 改连线；layout 自动布局；validate 只校验不写。所有写动作成功后返回最新图摘要，不需要再 get。";
/**
* 注册 teamagents_flow（§37）。与配置工具同口径：非房间成员子代理可见（D26），
* 库不可用时按「不是成员」→ 可见（不静默隐藏）。
*/
function registerFlowTools(ctx, deps) {
	const when = ({ agent }) => {
		if (typeof agent?.id !== "string" || agent.id === "") return true;
		try {
			return !isRoomMemberSession(deps.openDb(), agent.id);
		} catch {
			return true;
		}
	};
	const dispose = ctx.tools.register(flowTool(deps), { when });
	return () => {
		try {
			dispose();
		} catch {}
	};
}
function flowTool(deps) {
	return {
		name: "teamagents_flow",
		description: "流程任务组的结构化编辑接口（不要手写整图 JSON）：一次改一个节点/一条边，Host 管 id、默认出口与坐标。create 建组 → add-node 加步骤 → add-edge 加分支 → layout 布局；每次返回最新图摘要与 issues。流程的语义、12 条校验与示例见 teamagents_guide（topic: \"flow-ops\"）。",
		parameters: {
			type: "object",
			properties: {
				action: {
					type: "string",
					enum: [...ACTIONS$1],
					description: ACTION_DESCRIPTION
				},
				teamId: {
					type: "string",
					description: "流程组 id（team-<uuid>）；除 create 外都必填。先 teamagents_team {action:\"list\"} 取"
				},
				name: {
					type: "string",
					description: "create：流程组名（必填）"
				},
				description: {
					type: "string",
					description: "create：分组说明（可选，展示用）"
				},
				prompt: {
					type: "string",
					description: "create：团队约定（可选，≤4000；开房时注入 Lead 与每个成员章程）"
				},
				includePrompt: {
					type: "boolean",
					description: "get：是否带每个节点的提示词全文（缺省 false，只给 promptLength）"
				},
				type: {
					type: "string",
					enum: ["agent", "decision"],
					description: "add-node：节点类型（agent 派发角色 / decision 由 Lead 选分支）；end 由 create 建"
				},
				nodeId: {
					type: "string",
					description: "update-node / remove-node：节点 id（n_<8hex>，从 get 取）"
				},
				nodeTitle: {
					type: "string",
					description: "add-node / update-node：节点标题（缺省按类型给「Agent 节点 / 判断节点」）"
				},
				nodePrompt: {
					type: "string",
					description: "add-node / update-node：节点提示词（agent/decision 必填；进入节点时注入角色）"
				},
				roleIds: {
					type: "array",
					items: { type: "string" },
					description: "add-node / update-node：agent 节点绑定的角色 id（≥1，先 teamagents_role {action:\"list\"}）"
				},
				keepSession: {
					type: "boolean",
					description: "add-node / update-node：这些角色离开本节点后是否保留会话（缺省 false）"
				},
				maxParallel: {
					type: "integer",
					minimum: 1,
					maximum: 20,
					description: "add-node / update-node：同一节点最多同时派发的角色数（1..20，缺省 2）；超出的角色排队，前面的角色成功结算后按顺序补位"
				},
				after: {
					type: "string",
					description: "add-node：插到哪个节点之后（缺省 = 默认链末端）；Host 把 after→原目标 拆成 after→新节点→原目标"
				},
				edgeId: {
					type: "string",
					description: "update-edge / remove-edge：边 id（e_<8hex>，从 get 取）"
				},
				from: {
					type: "string",
					description: "add-edge：源节点 id（不能是 end）"
				},
				to: {
					type: "string",
					description: "add-edge：目标节点 id（不能是 start）"
				},
				branchKey: {
					type: "string",
					description: "add-edge / update-edge：分支键（同源唯一；默认出口恒为 default，其余如 pass/fail）"
				},
				label: {
					type: "string",
					description: "add-edge / update-edge：画布与状态条短文案"
				},
				branchDescription: {
					type: "string",
					description: "add-edge / update-edge：分支说明（多出口的非默认边必填：什么情况走这条）"
				},
				isDefault: {
					type: "boolean",
					description: "add-edge / update-edge：是否设为默认出口（源节点还没有默认出口时自动成为默认）"
				},
				graph: {
					type: "object",
					description: "validate：直接校验一份图（不读库、不写库）；省略则校验 teamId 指向的图"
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
					teamId: { type: "string" },
					changed: {
						type: "array",
						items: { type: "string" }
					},
					node: {
						type: "object",
						additionalProperties: true
					},
					edge: {
						type: "object",
						additionalProperties: true
					},
					issues: {
						type: "array",
						items: {
							type: "object",
							additionalProperties: true
						}
					},
					graph: {
						type: "object",
						additionalProperties: true
					}
				},
				required: ["ok", "action"],
				additionalProperties: true
			},
			render: (_args, value) => textResult$1(value)
		},
		async execute(args, exec) {
			rejectRoomMemberCaller(deps, exec);
			const input = argsOf$1(args);
			const action = actionOf(input);
			const db = openOrExplain$1(deps);
			try {
				if (action === "create") return createFlow(deps, db, input);
				if (action === "validate") return validateOnly(deps, db, input);
				const teamId = requiredTeamId(input);
				const loaded = loadFlow(db, teamId);
				if (action === "get") return jsonSafe$1({
					ok: true,
					action,
					teamId,
					graph: digest(db, loaded.team, loaded.graph, input.includePrompt === true),
					issues: issuesOf(db, loaded.graph)
				});
				if (action === "layout") return ok(deps, db, action, teamId, commitGraph(db, teamId, loaded.graph, deps.gen, true), { changed: ["layout"] });
				if (action === "add-node") {
					const result = addNode(loaded.graph, nodeInputOf(input), deps.flowIds);
					const next = commitGraph(db, teamId, result.graph, deps.gen, true);
					return ok(deps, db, action, teamId, next, {
						changed: ["add-node"],
						node: nodeView(next, result.node.id)
					});
				}
				if (action === "update-node") {
					const result = updateNode(loaded.graph, nodeInputOfUpdate(input));
					const next = commitGraph(db, teamId, result.graph, deps.gen);
					return ok(deps, db, action, teamId, next, {
						changed: ["update-node"],
						node: nodeView(next, result.node.id)
					});
				}
				if (action === "remove-node") {
					const result = removeNode(loaded.graph, requiredNodeId(input));
					return ok(deps, db, action, teamId, commitGraph(db, teamId, result.graph, deps.gen, true), {
						changed: ["remove-node"],
						node: {
							id: result.removed.id,
							title: result.removed.title
						}
					});
				}
				if (action === "add-edge") {
					const result = addEdge(loaded.graph, edgeInputOf(input), deps.flowIds);
					return ok(deps, db, action, teamId, commitGraph(db, teamId, result.graph, deps.gen), {
						changed: ["add-edge"],
						edge: {
							id: result.edge.id,
							from: result.edge.from,
							to: result.edge.to
						}
					});
				}
				if (action === "update-edge") {
					const result = updateEdge(loaded.graph, edgeInputOfUpdate(input));
					return ok(deps, db, action, teamId, commitGraph(db, teamId, result.graph, deps.gen), {
						changed: ["update-edge"],
						edge: {
							id: result.edge.id,
							from: result.edge.from,
							to: result.edge.to
						}
					});
				}
				const result = removeEdge(loaded.graph, requiredEdgeId(input));
				return ok(deps, db, action, teamId, commitGraph(db, teamId, result.graph, deps.gen), {
					changed: ["remove-edge"],
					edge: { id: result.removed.id }
				});
			} catch (error) {
				adaptFlowError(error, db);
			}
		}
	};
}
function createFlow(deps, db, input) {
	const name = typeof input.name === "string" ? input.name.trim() : "";
	if (name === "") throw new FlowOpReject("create 需要 name（流程组名）。", "传一个名字，例如 {\"action\":\"create\",\"name\":\"我的流程\"}；建好后再用 add-node 逐步加步骤。");
	const startId = deps.flowIds.nodeId();
	const endId = deps.flowIds.nodeId();
	const graph = {
		nodes: [{
			id: startId,
			type: "start",
			title: "开始",
			prompt: "",
			roles: [],
			position: {
				x: 60,
				y: 140
			}
		}, {
			id: endId,
			type: "end",
			title: "结束",
			prompt: "",
			roles: [],
			position: {
				x: 310,
				y: 140
			}
		}],
		edges: [{
			id: deps.flowIds.edgeId(),
			from: startId,
			to: endId,
			branchKey: "default",
			isDefault: true
		}]
	};
	const team = createTeam(db, {
		name,
		kind: "flow",
		graph,
		...typeof input.description === "string" ? { description: input.description } : {},
		...typeof input.prompt === "string" ? { prompt: input.prompt } : {}
	}, deps.gen);
	return jsonSafe$1({
		ok: true,
		action: "create",
		teamId: team.id,
		changed: ["create"],
		graph: digest(db, team, graph, false),
		issues: []
	});
}
function validateOnly(deps, db, input) {
	const raw = input.graph;
	if (raw !== void 0) {
		const graph = parseGraphInput(raw);
		return jsonSafe$1({
			ok: true,
			action: "validate",
			changed: [],
			issues: issuesOf(db, graph),
			graph: digest(db, void 0, graph, false)
		});
	}
	const teamId = requiredTeamId(input);
	const loaded = loadFlow(db, teamId);
	return jsonSafe$1({
		ok: true,
		action: "validate",
		teamId,
		changed: [],
		issues: issuesOf(db, loaded.graph),
		graph: digest(db, loaded.team, loaded.graph, false)
	});
}
/**
* 提交：整图写回（updateTeam 内部跑同一套 12 条校验）。
* `layout=true` 时先自动布局——只有**结构变更**（create / add-node / remove-node / layout）才重排坐标，
* 改提示词或分支说明不碰画布上用户拖好的位置。
* 布局复用画布那一份 `ui/flow-logic.autoLayout`（纯函数、确定性）——不另写一套坐标算法。
*/
function commitGraph(db, teamId, graph, gen, layout = false) {
	return updateTeam(db, teamId, { graph: layout ? autoLayout(graph) : graph }, gen)?.graph ?? graph;
}
function ok(deps, db, action, teamId, graph, extra) {
	const team = getTeam(db, teamId);
	if (team === void 0) throw new FlowOpReject(`流程组「${teamId}」写回后读不到了。`, "先 teamagents_team {action:\"list\"} 确认分组还在。");
	return jsonSafe$1({
		ok: true,
		action,
		teamId,
		changed: extra.changed,
		...extra.node !== void 0 ? { node: extra.node } : {},
		...extra.edge !== void 0 ? { edge: extra.edge } : {},
		graph: digest(db, team, graph, false),
		issues: []
	});
}
function loadFlow(db, teamId) {
	const team = getTeam(db, teamId);
	if (team === void 0) throw new FlowOpReject(`未找到流程组「${teamId}」。`, "先 teamagents_team {action:\"list\"} 取分组 id（team-<uuid>）；新建用 teamagents_flow {action:\"create\"}。");
	const stored = readTeamStoredShape(db, teamId);
	if ((stored?.storedKind ?? team.kind) !== "flow") throw new FlowOpReject(`「${team.name}」是普通任务组，没有流程图。`, "普通任务组改成员用 teamagents_team {roleIds}；要流程图请用 teamagents_flow {action:\"create\"} 新建一个流程组（模式不可互转）。");
	if (stored?.graph === null || stored?.graph === void 0) throw new FlowOpReject(`「${team.name}」的流程图数据无法读取。`, `原因：${stored?.graphError ?? "图列为空或解析失败"}。用 teamagents_team {action:"update", graph} 重传一份合法图修复，或删了重建。`);
	return {
		team,
		graph: stored.graph
	};
}
function issuesOf(db, graph) {
	return validateFlowGraph(graph, new Map(listRoles(db).map((role) => [role.id, role])));
}
function nodeView(graph, nodeId) {
	const node = graph.nodes.find((entry) => entry.id === nodeId);
	if (node === void 0) return { id: nodeId };
	return {
		id: node.id,
		type: node.type,
		title: node.title,
		promptLength: node.prompt.length,
		roleIds: node.roles.map((role) => role.roleId),
		...node.maxParallel === void 0 ? {} : { maxParallel: node.maxParallel }
	};
}
/** 图摘要（§37.3：每次返回都带，AI 不用再 get；默认不带提示词全文） */
function digest(db, team, graph, includePrompt) {
	const names = new Map(listRoles(db).map((role) => [role.id, role.name]));
	return {
		...team !== void 0 ? {
			teamId: team.id,
			name: team.name
		} : {},
		nodeCount: graph.nodes.length,
		edgeCount: graph.edges.length,
		nodes: graph.nodes.map((node) => ({
			id: node.id,
			type: node.type,
			title: node.title,
			roles: node.roles.map((role) => names.get(role.roleId) ?? role.roleId),
			keepSession: node.roles.map((role) => role.keepSession),
			...node.maxParallel === void 0 ? {} : { maxParallel: node.maxParallel },
			...includePrompt ? { prompt: node.prompt } : { promptLength: node.prompt.length },
			position: node.position
		})),
		edges: graph.edges.map((edge) => ({
			id: edge.id,
			from: edge.from,
			to: edge.to,
			branchKey: edge.branchKey,
			isDefault: edge.isDefault === true,
			...edge.label !== void 0 ? { label: edge.label } : {},
			...edge.description !== void 0 ? { description: edge.description } : {}
		})),
		members: deriveMembersFromGraph(graph).map((roleId) => names.get(roleId) ?? roleId)
	};
}
function argsOf$1(args) {
	if (args !== null && typeof args === "object" && !Array.isArray(args)) return args;
	return {};
}
function actionOf(input) {
	const action = input.action;
	if (typeof action === "string" && ACTIONS$1.includes(action)) return action;
	if (action === void 0) throw new FlowOpReject("缺少 action。", `action 必填，可选：${ACTIONS$1.join(" / ")}。`);
	throw new FlowOpReject(`未知 action「${String(action)}」。`, `action 只能是 ${ACTIONS$1.join(" / ")} 之一；新建流程组从 create 开始。`);
}
function requiredTeamId(input) {
	const teamId = typeof input.teamId === "string" ? input.teamId.trim() : "";
	if (teamId === "") throw new FlowOpReject("该动作需要 teamId。", "teamId 形如 team-<uuid>；先 teamagents_team {action:\"list\"} 或 teamagents_flow {action:\"create\"}。");
	return teamId;
}
function requiredNodeId(input) {
	const nodeId = typeof input.nodeId === "string" ? input.nodeId.trim() : "";
	if (nodeId === "") throw new FlowOpReject("该动作需要 nodeId。", "nodeId 形如 n_1a2b3c4d；先 action:get 看当前节点。");
	return nodeId;
}
function requiredEdgeId(input) {
	const edgeId = typeof input.edgeId === "string" ? input.edgeId.trim() : "";
	if (edgeId === "") throw new FlowOpReject("该动作需要 edgeId。", "edgeId 形如 e_1a2b3c4d；先 action:get 看当前连线。");
	return edgeId;
}
function stringArrayOf$1(value) {
	if (!Array.isArray(value)) return void 0;
	return value.filter((entry) => typeof entry === "string");
}
/** maxParallel 入参归一：非数字交给调用方拒绝（范围由 flow-ops 统一校验） */
function maxParallelInputOf(input) {
	const value = input.maxParallel;
	if (value === void 0) return void 0;
	if (typeof value !== "number") throw new FlowOpReject("maxParallel 必须是 1..20 的整数。", "maxParallel 传 1..20 的整数（缺省 2）；不要传字符串或布尔值。");
	return value;
}
function nodeInputOf(input) {
	const maxParallel = maxParallelInputOf(input);
	return {
		type: input.type === "decision" ? "decision" : "agent",
		...typeof input.nodeTitle === "string" ? { title: input.nodeTitle } : {},
		...typeof input.nodePrompt === "string" ? { prompt: input.nodePrompt } : {},
		...stringArrayOf$1(input.roleIds) !== void 0 ? { roleIds: stringArrayOf$1(input.roleIds) } : {},
		...typeof input.keepSession === "boolean" ? { keepSession: input.keepSession } : {},
		...maxParallel === void 0 ? {} : { maxParallel },
		...typeof input.after === "string" ? { after: input.after } : {}
	};
}
function nodeInputOfUpdate(input) {
	const maxParallel = maxParallelInputOf(input);
	return {
		nodeId: requiredNodeId(input),
		...typeof input.nodeTitle === "string" ? { title: input.nodeTitle } : {},
		...typeof input.nodePrompt === "string" ? { prompt: input.nodePrompt } : {},
		...stringArrayOf$1(input.roleIds) !== void 0 ? { roleIds: stringArrayOf$1(input.roleIds) } : {},
		...typeof input.keepSession === "boolean" ? { keepSession: input.keepSession } : {},
		...maxParallel === void 0 ? {} : { maxParallel }
	};
}
function edgeInputOf(input) {
	const from = typeof input.from === "string" ? input.from.trim() : "";
	const to = typeof input.to === "string" ? input.to.trim() : "";
	if (from === "" || to === "") throw new FlowOpReject("add-edge 需要 from 与 to（节点 id）。", "两个 id 都从 action:get 的 nodes 里取。");
	return {
		from,
		to,
		...typeof input.branchKey === "string" ? { branchKey: input.branchKey } : {},
		...typeof input.label === "string" ? { label: input.label } : {},
		...typeof input.branchDescription === "string" ? { description: input.branchDescription } : {},
		...typeof input.isDefault === "boolean" ? { isDefault: input.isDefault } : {}
	};
}
function edgeInputOfUpdate(input) {
	return {
		edgeId: requiredEdgeId(input),
		...typeof input.branchKey === "string" ? { branchKey: input.branchKey } : {},
		...typeof input.label === "string" ? { label: input.label } : {},
		...typeof input.branchDescription === "string" ? { description: input.branchDescription } : {},
		...typeof input.isDefault === "boolean" ? { isDefault: input.isDefault } : {}
	};
}
/** validate 的直传图：只认 {nodes, edges} 形状（结构细节交给 validateFlowGraph 判） */
function parseGraphInput(raw) {
	if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw new FlowOpReject("graph 必须是对象。", "形状 {nodes:[…], edges:[…]}；不写图时用 teamId 校验库里那份。");
	const candidate = raw;
	if (!Array.isArray(candidate.nodes) || !Array.isArray(candidate.edges)) throw new FlowOpReject("graph 缺少 nodes / edges 数组。", "形状 {nodes:[{id,type,title,prompt,roles,position}], edges:[{id,from,to,branchKey,isDefault}]}。");
	return candidate;
}
function textResult$1(value) {
	return [{
		type: "text",
		text: JSON.stringify(value, null, 2)
	}];
}
function jsonSafe$1(value) {
	return JSON.parse(JSON.stringify(value));
}
function openOrExplain$1(deps) {
	try {
		return deps.openDb();
	} catch {
		throw new FlowOpReject("TeamAgents 数据库不可用（打开失败）。", "先 GET /teamagents/state 看 available / reason；修复后重试。请求未被处理，数据未改动。");
	}
}
function rejectRoomMemberCaller(deps, exec) {
	const agentId = exec.agent?.id;
	if (typeof agentId !== "string" || agentId === "") return;
	try {
		if (isRoomMemberSession(deps.openDb(), agentId)) throw new FlowOpReject("房间成员子代理不能改流程配置。", "让 Lead（房间主会话）或普通会话调用 teamagents_flow；成员只处理被派发的任务。");
	} catch (error) {
		if (error instanceof FlowOpReject) throw error;
	}
}
/**
* 错误 → 三段式。图校验错误优先（第三段用图自身状态），其次是 FlowOpReject，
* 再是字段校验（第三段用库状态）。
*/
function adaptFlowError(error, db) {
	if (error instanceof FlowGraphInvalidError) throw new Error([
		error.issue.summary,
		error.issue.hint,
		error.graphState
	].join("\n"));
	if (error instanceof FlowOpReject) {
		const state = graphStateOf$1(db);
		throw new Error([
			error.summary,
			error.hint,
			state
		].join("\n"));
	}
	if (error instanceof FieldValidationError) throw new Error([
		error.issue.summary,
		error.issue.hint,
		"请求未被处理，数据未改动。"
	].join("\n"));
	throw error;
}
function graphStateOf$1(db) {
	return `当前 ${db.prepare("SELECT COUNT(*) AS n FROM teams").get().n} 个分组；请求未被处理，数据未改动。`;
}
//#endregion
//#region
var GUIDE_SECTIONS = [
	{
		id: "overview",
		title: "总览：两种任务组与四个工具的职责",
		whenToUse: "第一次配置、不确定该用哪个工具时",
		body: [
			"TeamAgents 把会话变成 IM 群房间：Lead 是主 Agent，成员是它派生的真实子代理。配置有四个工具：",
			"- teamagents_role：角色库（人格 + 职责提示词 + 默认模型）。角色是全局的，被分组引用。",
			"- teamagents_team：预分组（普通组 / 流程组），以及分组级团队约定。",
			"- teamagents_flow：流程组的结构化编辑（加节点、加边、布局、校验）。**画流程只用它，不要手写整图 JSON**。",
			"- teamagents_guide：本说明书（你现在读的这一份）。",
			"",
			"两种任务组（模式不可互转，只能新建或复制）：",
			"- 普通任务组 plain：手选角色阵容 + 团队约定；Lead 自由派发，没有节点与闸门。",
			"- 流程任务组 flow：一张流程图（节点 + 连线），成员名册由图里节点绑定的角色推导（只读）。",
			"",
			"推荐顺序：",
			"1. teamagents_role {action:\"list\"} 看现有角色（很多时候不用新建）。",
			"2. 按需要 create / update 角色（见 topic roles）。",
			"3. 建组：普通组用 teamagents_team {kind:\"plain\", roleIds}；流程组用 teamagents_flow {action:\"create\"} 再逐步加节点。",
			"4. 写团队约定（teams.prompt），把你对流程的共同规矩写进去（见 topic prompts）。",
			"5. 在 DSH 新建会话时选择该任务组，会话即成为房间。",
			"",
			"边界：配置工具在**普通会话与房间 Lead** 可见；房间成员子代理不能改配置。改分组不影响已开启的房间（开房时快照）。"
		].join("\n")
	},
	{
		id: "roles",
		title: "角色：字段语义与命名规则",
		whenToUse: "新建或修改角色时",
		body: [
			"字段（teamagents_role）：",
			"- name：必填，**不能含任何空白字符**，不区分大小写唯一（重名会被拒）。改名不影响既有房间（快照）。",
			"- description：一句话身份（展示用，会出现在名册与成员卡）。",
			"- prompt：职责提示词全文，注入成员章程。写清边界与产出格式，别写成愿望清单。",
			"- provider / model / reasoningEffort：留空 = 跟随 Lead；填了就是该成员的默认模型。",
			"- color：blue / violet / green / amber / red / deepseek（头像与气泡染色）。",
			"- avatar：short / long / bun / curly / cap / glasses / beard / headset；留空 = 按名字稳定散列。",
			"- sort：列表顺序（小的在前）。enabled：停用后不能进新房间的候选，已开房间按快照不受影响。",
			"- agentPreset：绑一个 DSH Agent preset，该角色会拿到 preset 的 persona / 工具 / 技能集；留空 = 继承 Lead 组合。",
			"",
			"list 默认**不返回 prompt 全文**（省上下文）；要读加 includePrompt:true。",
			"改角色用 update + id（id 形如 role-<uuid>），不要用 name 当 id；删除要 confirm:true。",
			"",
			"写提示词的三条经验：",
			"1. 只写这个角色该做的事，别把整条流程的规则抄进来（那是团队约定的职责）。",
			"2. 产物要可判定：给文件路径 + 结论 + 阻塞项，而不是「我大致看了一下」。",
			"3. 只读角色（取证、审查）明确写「只读、不改文件、不提交」，否则它真的会动手改。"
		].join("\n")
	},
	{
		id: "teams-plain",
		title: "普通任务组：成员与团队约定",
		whenToUse: "建普通组、改成员顺序、写团队约定时",
		body: [
			"teamagents_team 的字段：",
			"- name：分组名（可重名，允许空格）；description：展示用说明。",
			"- kind：\"plain\" 或缺省；\"flow\" 必须走 teamagents_flow。**kind 不可互转**：要换模式只能新建或 duplicate。",
			"- roleIds：角色 id 的**有序**数组（顺序 = 群内成员顺序，不要排序）。update 传了就全量替换，省略 = 沿用。",
			"- prompt：团队约定（≤4000 字符），开房时快照进房间，注入 Lead 章程与**每个成员**章程；空串 = 不注入。",
			"",
			"典型：",
			"teamagents_team {action:\"create\", name:\"我的开发组\", kind:\"plain\",",
			"  roleIds:[\"role-…\",\"role-…\"], prompt:\"本组跑…\" }",
			"",
			"团队约定写什么（普通组尤其重要，因为没有流程节点帮你分工）：",
			"- 一轮的范围与结束条件；",
			"- 谁产出什么、放在哪个目录；",
			"- 缺陷派给谁修、谁来验收；",
			"- 提交与推送的规矩（谁提交、什么情况下不提交）。",
			"",
			"duplicate 会连说明、团队约定、成员顺序一起复制；它不碰既有房间。"
		].join("\n")
	},
	{
		id: "teams-flow",
		title: "流程组：节点、出口与 12 条校验",
		whenToUse: "理解流程图怎么才合法、规划节点与分支时",
		body: [
			"图 = nodes + edges。节点四种类型：",
			"- start：恰好 1 个，不能有入边，恰好 1 条出边。",
			"- end：至少 1 个，不能有出边。",
			"- agent：绑 1..N 个启用角色（每个角色声明 keepSession = 离开本节点后是否保留会话）；进入节点时按 maxParallel（1..20，缺省 2）**同批派发**，其余排队，全部成功回报后节点才完成。必须有提示词（≤2000 字符）。",
			"- decision：不绑角色，进入即等 Lead 选分支；必须有提示词（写清判断依据）。",
			"",
			"出口规则：",
			"- 每个非 end 节点**恰好一条默认出口**，默认出口的分支键固定为 \"default\"。",
			"- 多出口节点里，**非默认边必须写 branchDescription**（一句话：什么情况走这条）。",
			"- 同源的分支键唯一；回边（连回上游）不限次数。",
			"",
			"12 条校验（违反任何一条都写不进去）：唯一 start；start 无入边；end 无出边；start 恰 1 出边；agent 恰 1 出边；非 end 必有出口；非 start 必有入口；同源分支键唯一；非 end 恰 1 默认出口且键为 default；agent ≥1 启用角色（decision/start/end 不绑角色）；可达性与「能到 end」；规模 ≤40 节点 / 80 边；另有：agent/decision 提示词非空、多出口非默认边有说明、不能自连。",
			"",
			"运行时：单出边节点成功结算后**自动前进**；多出口进入「等待分支」，由 Lead 读提示词 + 成员产出 + 分支说明后 decide。手动 dispatch 只能派当前节点绑定的角色（@ 不受限）。",
			"并发与失败：超过 maxParallel 的角色排队（queued）；任何角色失败后不再派发排队角色，等在跑成员结束后流程暂停并给出 pauseReason（不会静默跳过）。修根因后用 teamagents_flow_run({action:\"retry\"}) 只重派失败/未完成角色（不新建 run、不增加步数）；结构损坏（pauseKind=graph）只能 stop 后重新 start。",
			"房间里的流程由 Lead（主 Agent）启动：teamagents_flow_run({action:\"start\", task})；未启动时状态条显示「未开始」。Lead 章程要求收到执行任务先 start，运行中不要自己实现任务。",
			"开房快照：flow_graph 与成员名册在开房时固化；修改团队流程图或角色库不会回溯已开房间（需要新开房间），start/status 会给出快照差异 warning。",
			"",
			"坐标 position 只是画布位置，不参与校验；用 layout 自动排。"
		].join("\n")
	},
	{
		id: "flow-ops",
		title: "用 teamagents_flow 画图：动作与完整示例",
		whenToUse: "要新建或修改流程组时（默认走这一章）",
		body: [
			"不要手写整图 JSON：一次改一个节点或一条边，Host 负责 id、默认出口与坐标，并保证写进去的图始终合法。",
			"",
			"动作一览：",
			"- create {name, description?, prompt?}：建组，Host 建 start→end 最小图。",
			"- get {teamId, includePrompt?}：读摘要（节点/边/名册/issues），默认不给提示词全文。",
			"- add-node {teamId, type:\"agent\"|\"decision\", nodeTitle?, nodePrompt?, roleIds?, keepSession?, maxParallel?, after?}：插到 after 之后（缺省 = 默认链末端），Host 把 after→原目标 拆成 after→新节点→原目标。",
			"- update-node {teamId, nodeId, nodeTitle?, nodePrompt?, roleIds?, keepSession?, maxParallel?}：type 不可变。",
			"- remove-node {teamId, nodeId}：自动拼接入边到出边（要求一进一出）；start 与最后一个 end 不能删。",
			"- add-edge {teamId, from, to, branchKey?, label?, branchDescription?, isDefault?}：源节点还没有默认出口时自动成为默认；否则非默认边必须写 branchDescription。",
			"- update-edge {teamId, edgeId, branchKey?, label?, branchDescription?, isDefault?}：isDefault:true = 原子转移默认出口。",
			"- remove-edge {teamId, edgeId}：会造成「无出口」或「没有默认出口」时被拒。",
			"- layout {teamId}：重算坐标。",
			"- validate {teamId} 或 {graph}：只校验不写。",
			"",
			"完整示例（三步流程：任务 → 开发五角色 → 结束）：",
			"1. {action:\"create\", name:\"我的流程\"}",
			"2. {action:\"add-node\", teamId, type:\"agent\", nodeTitle:\"① 生成任务\", nodePrompt:\"…\", roleIds:[\"role-…\"]}",
			"3. {action:\"add-node\", teamId, type:\"agent\", nodeTitle:\"② 开发\", nodePrompt:\"…\", roleIds:[\"role-…\",\"role-…\"]}",
			"4. {action:\"add-node\", teamId, type:\"decision\", nodeTitle:\"③ 检查\", nodePrompt:\"…\"}",
			"5. {action:\"add-edge\", teamId, from:检查节点id, to:开发节点id, branchKey:\"continue\", label:\"继续开发\", branchDescription:\"还有未完成项或验收未过\"}",
			"（判断节点此时有两条出口：默认那条指向 end，continue 这条回开发——默认出口已存在，所以新边必须带说明。）",
			"",
			"返回：每次写动作都带最新图摘要（nodes/edges/members）+ issues，不需要再 get。",
			"并发与重试：maxParallel 控制同一节点同时派发的角色数（1..20，缺省 2），省略 = 缺省；成员失败/失联导致流程暂停时，用 teamagents_flow_run({action:\"retry\"}) 重派当前节点失败/未完成角色（见 teams-flow 章）。",
			"",
			"常见拒绝与对策：",
			"- 「节点没有默认出口」：先 add-edge 并 isDefault:true。",
			"- 「多出口的非默认边必须有分支说明」：补 branchDescription。",
			"- 「删这条边会让节点没有出口/没有默认出口」：先建替代边或把另一条设为默认。",
			"- 「节点有 N 条入边 / M 条出边，无法自动拼接」：先 remove-edge/update-edge 精简到一进一出。"
		].join("\n")
	},
	{
		id: "prompts",
		title: "怎么写角色提示词与团队约定",
		whenToUse: "写文案、拆分工、设计交接时",
		body: [
			"原则：**每一步只装它需要的材料**。上下文越长、无关材料越多，注意力越散——所以提示词要写「这个角色需要什么、产出什么」，不要把全量规则抄进每个人的提示词。",
			"",
			"拆分判据（什么时候该给专门角色）：",
			"- 值得拆：读多写少、输出可判定（路径:行号 / 通过 / 必改项 / 命令结果）——取证、审查、测试。",
			"- 不该拆：需要全局视野、需要来回商量、产出是一段连贯判断——设计主笔、汇总。",
			"",
			"团队约定（teams.prompt）应包含：",
			"1. 流程与角色分工（谁在哪一步做什么）；",
			"2. 交接物：路径、内容最小集、什么时候清理；",
			"3. 协作语义：同节点 @ 是**异步投递**（发完这一轮就结束，等不到答复）；要「等对方做完」靠节点次序；",
			"4. 提交与验收：谁提交、什么情况下不提交、最小验收命令怎么找（以仓库自己的文件为准）；",
			"5. 终止条件：什么算完成、什么时候回上一步。",
			"",
			"交接物写法：只写「下游做决定所需的最小集 + 可回查指针（路径:行号 / commit sha）」；不要写「详见 git diff」「参考上面的讨论」——那等于把重建上下文的工作退给下游。",
			"",
			"仓库事实（命令、目录、文档结构）不要写死在提示词里：写「以仓库的 AGENTS.md / README / package.json / CI 配置为准」，换仓库就不用改。"
		].join("\n")
	},
	{
		id: "troubleshooting",
		title: "报错怎么读：三段式与 12 个校验码",
		whenToUse: "工具报错、图写不进去时",
		body: [
			"所有拒绝都是三段式：第一段「错在哪」、第二段「正确姿势」、第三段「当前状态」。按第二段改，不要猜。",
			"",
			"常见非校验类错误：",
			"- 未找到流程组 / 角色：先 list 取 id（team-<uuid> / role-<uuid>），不要把 name 当 id。",
			"- 该分组是普通任务组：普通组没有图，改成员用 teamagents_team {roleIds}；要图请新建流程组（模式不可互转）。",
			"- 流程图数据无法读取：库里那张图解析失败，用 teamagents_team {action:\"update\", graph} 重传合法图，或删了重建。",
			"- 房间成员子代理不能改配置：让 Lead 或普通会话调用。",
			"- 流程暂停在成员失败/失联：看 pauseReason；修根因（preset/限流等）后用 teamagents_flow_run({action:\"retry\"}) 重派，结构问题则 stop 后重新 start。",
			"- 改角色/流程图后已开房间没变化：开房使用快照，不回溯；需要新开房间重建快照。",
			"",
			"12 个校验码 → 处置：",
			"- start-count / start-inlet / start-outlet：开始节点必须唯一、无入边、恰 1 条出边。",
			"- end-outlet：结束节点不能有出边。",
			"- no-outlet / no-inlet：每个非 end 要有出口、每个非 start 要有入口。",
			"- branch-duplicate：同一节点的分支键重复，换成唯一键。",
			"- default-count：每个非 end 节点恰好一条默认出口，且键必须是 default。",
			"- agent-outlet：agent 节点也只能有 1 条出边（多出口请用 decision 节点）。",
			"- role-empty / role-invalid / role-forbidden：agent 必须绑启用的角色；decision/start/end 不能绑角色。",
			"- max-parallel-invalid：节点 maxParallel 必须是 1..20 的整数（缺省 2）。",
			"- prompt-empty / prompt-forbidden：agent/decision 必须有提示词（≤2000）；start/end 不能有。",
			"- branch-desc-missing：多出口节点的非默认边必须写分支说明（≤200 字符）。",
			"- unreachable / dead-end：每个节点都要从 start 可达、并且能到 end。",
			"- self-loop：节点不能连自己。",
			"- too-large：最多 40 节点 / 80 边，超了拆成多个流程组。"
		].join("\n")
	}
];
/** topic → 章节（list 与 get 共用同一份索引） */
var GUIDE_BY_ID = new Map(GUIDE_SECTIONS.map((section) => [section.id, section]));
//#endregion
//#region
var ACTIONS = ["list", "get"];
/**
* 注册 teamagents_guide。可见性与配置工具同口径（非房间成员子代理）：
* 普通会话与房间 Lead 能查，成员子代理不需要（它们不改配置）。
*/
function registerGuideTools(ctx, deps) {
	const when = ({ agent }) => {
		if (typeof agent?.id !== "string" || agent.id === "") return true;
		try {
			return !isRoomMemberSession(deps.openDb(), agent.id);
		} catch {
			return true;
		}
	};
	const dispose = ctx.tools.register(guideTool(), { when });
	return () => {
		try {
			dispose();
		} catch {}
	};
}
function guideTool() {
	return {
		name: "teamagents_guide",
		description: "TeamAgents 配置说明书（按需取，不占默认上下文）：list 看章节目录，get {topic} 取正文。第一次配置先 get overview；画流程用 flow-ops；报错看 troubleshooting。",
		parameters: {
			type: "object",
			properties: {
				action: {
					type: "string",
					enum: [...ACTIONS],
					description: "list：章节目录（id + 一句话 + 何时用）；get：取正文（需 topic）"
				},
				topic: {
					type: "string",
					description: "get：章节 id（overview / roles / teams-plain / teams-flow / flow-ops / prompts / troubleshooting），用 list 取全量"
				},
				section: {
					type: "string",
					description: "get（可选）：只返回包含该关键字的段落（省上下文；省略 = 整章）"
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
					sections: {
						type: "array",
						items: {
							type: "object",
							properties: {
								id: { type: "string" },
								title: { type: "string" },
								whenToUse: { type: "string" },
								size: { type: "integer" }
							},
							required: [
								"id",
								"title",
								"whenToUse"
							],
							additionalProperties: false
						}
					},
					topic: { type: "string" },
					title: { type: "string" },
					body: { type: "string" }
				},
				required: ["ok"],
				additionalProperties: false
			},
			render: (_args, value) => [{
				type: "text",
				text: JSON.stringify(value, null, 2)
			}]
		},
		async execute(args) {
			const input = argsOf(args);
			const action = input.action;
			if (action === "list") return {
				ok: true,
				sections: GUIDE_SECTIONS.map((section) => ({
					id: section.id,
					title: section.title,
					whenToUse: section.whenToUse,
					size: section.body.length
				}))
			};
			if (action !== "get") throw new Error([
				action === void 0 ? "缺少 action。" : `未知 action「${String(action)}」。`,
				"action 只能是 list / get；先 list 看章节目录，再 get {topic} 取正文。",
				`当前说明书共 ${GUIDE_SECTIONS.length} 章。`
			].join("\n"));
			const topic = typeof input.topic === "string" ? input.topic.trim() : "";
			if (topic === "") throw new Error([
				"get 需要 topic（章节 id）。",
				`topic 取 ${GUIDE_SECTIONS.map((section) => section.id).join(" / ")} 之一；不确定就先 action:list。`,
				`当前说明书共 ${GUIDE_SECTIONS.length} 章。`
			].join("\n"));
			const section = GUIDE_BY_ID.get(topic);
			if (section === void 0) throw new Error([
				`没有章节「${topic}」。`,
				`可用 topic：${GUIDE_SECTIONS.map((entry) => entry.id).join(" / ")}；先用 action:list 看目录与「何时用」。`,
				`当前说明书共 ${GUIDE_SECTIONS.length} 章。`
			].join("\n"));
			const body = filterBody(section.body, typeof input.section === "string" ? input.section.trim() : "");
			return {
				ok: true,
				topic: section.id,
				title: section.title,
				body
			};
		}
	};
}
/**
* `section` 过滤：按空行切段，保留含关键字的段（含首段说明），命中为空时回整章并在末尾说明。
* 目的是让模型可以「只取我关心的那几段」，而不是为了分页。
*/
function filterBody(body, keyword) {
	if (keyword === "") return body;
	const lower = keyword.toLowerCase();
	const kept = body.split(/\n{2,}/).filter((block, index) => index === 0 || block.toLowerCase().includes(lower));
	if (kept.length === 1) return `${body}\n\n（section「${keyword}」未命中任何段落，已返回整章）`;
	return kept.join("\n\n");
}
function argsOf(args) {
	if (args !== null && typeof args === "object" && !Array.isArray(args)) return args;
	return {};
}
//#endregion
//#region
/** 八态词表（读路径归一用；未知值按 idle 处理，不炸读） */
var NODE_STATUSES = /* @__PURE__ */ new Set([
	"idle",
	"waiting_dispatch",
	"running",
	"waiting_branch",
	"done",
	"retrying",
	"paused",
	"ended"
]);
/** 流程引擎失败：三段式在本层完整产出（summary/hint/state 都齐，工具层直接拼接） */
var FlowError = class extends Error {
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
		this.name = "FlowError";
	}
};
/** FlowError → 完整三段式（工具/REST 错误出口共用） */
function describeFlowError(error) {
	return {
		summary: error.summary,
		hint: error.hint,
		state: error.state
	};
}
/** 某节点的出边（保持 `graph.edges` 顺序：默认边的判定与循环展示都依赖它） */
function outEdgesOf(graph, nodeId) {
	return graph.edges.filter((edge) => edge.from === nodeId);
}
/** 节点的显示名（标题空 = 用 id；与校验层的 nodeLabel 同口径） */
function nodeLabel(node) {
	const title = node.title.trim();
	return title === "" ? node.id : title;
}
/**
* 分支解析（纯函数，§4.5 表）：
* - 空 / `'default'` → 默认出口（`isDefault===true`，退化取 `branchKey==='default'`）；
* - 命中 `branchKey` → 走该边；再命中 `label` → 走该边（label 不参与流程语义，只是别名）；
* - 未知 key → 走默认出口（`fallback-default`，不报错、不暂停）+ 回执 note；
* - 没有默认边 → `edge=null`（坏图）。
* 匹配**只做精确等值**（key 先、label 后），不忽略大小写：同源 `pass` / `PASS` 可共存时
* 行为必须确定且可预期（Lead 传什么就走什么，不猜）。
*/
function resolveBranch(graph, nodeId, branch) {
	const edges = outEdgesOf(graph, nodeId);
	const defaultEdge = edges.find((edge) => edge.isDefault === true) ?? edges.find((edge) => edge.branchKey === "default") ?? null;
	const wanted = typeof branch === "string" ? branch.trim() : "";
	if (wanted === "" || wanted === "default") return {
		edge: defaultEdge,
		matched: "default"
	};
	const byKey = edges.find((edge) => edge.branchKey === wanted);
	if (byKey !== void 0) return {
		edge: byKey,
		matched: "key"
	};
	const byLabel = edges.find((edge) => (edge.label ?? "").trim() === wanted);
	if (byLabel !== void 0) return {
		edge: byLabel,
		matched: "label"
	};
	return {
		edge: defaultEdge,
		matched: defaultEdge === null ? "none" : "fallback-default"
	};
}
/**
* 从 `nodeId` 沿分支前进（纯函数）：
* - 传分支键 = decide 语义（未知 key 走默认，§4.5）；
* - 不传 = 自动前进语义（`start` 的后继、单出边自动推进）：优先默认出口，
*   没有默认出口但有唯一出边时退化走它（正常图由 I3 保证有默认边，这里是脏图兜底）。
*/
function nextNode(graph, nodeId, branch) {
	if (graph.nodes.find((node) => node.id === nodeId) === void 0) return {
		ok: false,
		reason: "node-not-found"
	};
	const explicit = branch !== void 0 && branch !== null;
	let edge = resolveBranch(graph, nodeId, branch ?? null).edge;
	if (edge === null && !explicit) {
		const edges = outEdgesOf(graph, nodeId);
		edge = edges.length === 1 ? edges[0] : null;
	}
	if (edge === null) return {
		ok: false,
		reason: "no-edge"
	};
	const target = graph.nodes.find((node) => node.id === edge.to);
	if (target === void 0) return {
		ok: false,
		reason: "dangling-edge"
	};
	return {
		ok: true,
		node: target,
		edge
	};
}
/**
* 状态推导（纯函数）：把「存储态 + 图」归一成状态条的八态。
* - 无 run → `idle`；`ended` 是终态（记录保留到 disable / 新 start，坏图也不改）；
* - 图快照解析不出来 / 当前节点已不在图里 → `paused`（坏图降级，§4.2 末两行）；
* - 存储态 `running` 且当前节点 `visitCounts > 1` → **`retrying`**（回边重跑，§9.2 八态里
*   唯一「由引擎派生而不落库」的状态：存储态仍写 `running`，状态条/回执看到的是 `retrying`）；
* - 其余原样返回。
*/
function deriveStatus(run, graph) {
	if (run === null) return "idle";
	if (run.status === "ended") return "ended";
	if (graph === null) return "paused";
	if (run.nodeId === null) return run.status === "idle" ? "idle" : "paused";
	if (!graph.nodes.some((node) => node.id === run.nodeId)) return "paused";
	if (run.status === "running" && (run.visitCounts[run.nodeId] ?? 0) > 1) return "retrying";
	return run.status;
}
/** 八态的中文标签（三段式 state 段 / 播报可读性；与 §9.2 文案同口径） */
var NODE_STATUS_TEXT = {
	idle: "未开始",
	waiting_dispatch: "等待派发",
	running: "执行中",
	waiting_branch: "等待分支",
	done: "已完成",
	retrying: "重试中",
	paused: "已暂停",
	ended: "已结束"
};
/** 状态中文标签（未知值原样返回） */
function statusText(status) {
	return NODE_STATUS_TEXT[status] ?? status;
}
/**
* 状态中文标签的公开只读出口（M28-3 / §6.5）：成员章程的「流程位置」段要用同一个词表，
* 在这里导出而不是在 charter.ts 再抄一份——避免「未开始 / 空闲」这类双真源漂移。
*/
function flowStatusLabel(status) {
	return statusText(status);
}
/** 字符串数组归一（坏 JSON 里的脏值一律丢弃，不炸读） */
function stringArrayOf(value) {
	return Array.isArray(value) ? value.filter((item) => typeof item === "string") : [];
}
/** 暂停分类归一（未知值按 null = 旧 run / 不可 retry） */
function pauseKindOf(value) {
	return value === "member-failure" || value === "lost-members" || value === "graph" ? value : null;
}
/** 失败详情归一（只收形状完整的条目；旧 run 缺失 → []） */
function failuresOf(value) {
	if (!Array.isArray(value)) return [];
	const out = [];
	for (const item of value) {
		if (item === null || typeof item !== "object" || Array.isArray(item)) continue;
		const row = item;
		if (typeof row.nodeId !== "string" || typeof row.roleId !== "string" || typeof row.roleName !== "string") continue;
		if (row.kind !== "dispatch" && row.kind !== "member" && row.kind !== "lost") continue;
		if (typeof row.message !== "string" || typeof row.ts !== "string") continue;
		out.push({
			nodeId: row.nodeId,
			roleId: row.roleId,
			roleName: row.roleName,
			kind: row.kind,
			message: row.message,
			ts: row.ts
		});
	}
	return out;
}
/** `Record<string, number>` 归一 */
function countRecordOrEmpty(value) {
	const out = {};
	if (value === null || typeof value !== "object" || Array.isArray(value)) return out;
	for (const [key, count] of Object.entries(value)) if (typeof count === "number" && Number.isFinite(count)) out[key] = count;
	return out;
}
/** `Record<string, string>` 归一 */
function textRecordOrEmpty(value) {
	const out = {};
	if (value === null || typeof value !== "object" || Array.isArray(value)) return out;
	for (const [key, text] of Object.entries(value)) if (typeof text === "string") out[key] = text;
	return out;
}
/**
* `rooms.flow_run` 原始值 → FlowRun（`''` / 坏 JSON / 形状不符 → null，读路径不崩）。
* 缺字段按空值补齐（升级前写入的旧记录也能读）。
*/
function parseFlowRun(raw) {
	if (raw === "") return null;
	let parsed;
	try {
		parsed = JSON.parse(raw);
	} catch {
		return null;
	}
	if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return null;
	const row = parsed;
	const status = typeof row.status === "string" && NODE_STATUSES.has(row.status) ? row.status : "idle";
	const endReason = row.endReason === "end-node" || row.endReason === "stopped" || row.endReason === "broken-graph" ? row.endReason : null;
	return {
		version: 1,
		task: typeof row.task === "string" ? row.task : "",
		status,
		nodeId: typeof row.nodeId === "string" ? row.nodeId : null,
		nodeStartedAt: typeof row.nodeStartedAt === "string" ? row.nodeStartedAt : null,
		startedAt: typeof row.startedAt === "string" ? row.startedAt : "",
		endedAt: typeof row.endedAt === "string" ? row.endedAt : null,
		endReason,
		tasks: textRecordOrEmpty(row.tasks),
		queued: stringArrayOf(row.queued),
		pending: stringArrayOf(row.pending),
		settled: stringArrayOf(row.settled),
		failed: stringArrayOf(row.failed),
		visitCounts: countRecordOrEmpty(row.visitCounts),
		visitOrder: stringArrayOf(row.visitOrder),
		loopCount: typeof row.loopCount === "number" && Number.isFinite(row.loopCount) ? row.loopCount : 0,
		branchKeys: Array.isArray(row.branchKeys) ? stringArrayOf(row.branchKeys) : null,
		branch: typeof row.branch === "string" ? row.branch : null,
		pauseReason: typeof row.pauseReason === "string" && row.pauseReason !== "" ? row.pauseReason : null,
		pauseKind: pauseKindOf(row.pauseKind),
		failures: failuresOf(row.failures),
		failedNodes: stringArrayOf(row.failedNodes)
	};
}
/** 读房间运行态（`''` / 坏 JSON = null = 未开始）；房间不存在也返回 null */
function readFlowState(db, roomId) {
	const row = loadRoomFlowRow(db, roomId);
	if (row === void 0) return null;
	return parseFlowRun(row.flowRun);
}
/** 写回运行态（调用方负责事务；`''` 不会被写——ended 记录要保留给状态条） */
function writeFlowRun(db, roomId, run) {
	db.prepare("UPDATE rooms SET flow_run = ? WHERE id = ?").run(JSON.stringify(run), roomId);
}
/** 角色库 → 校验/文案用的最小信息表（每次读图都现取：角色停用/删除立刻反映到 graphOk） */
function roleInfoMap(db) {
	const map = /* @__PURE__ */ new Map();
	for (const role of listRoles(db)) map.set(role.id, {
		name: role.name,
		enabled: role.enabled
	});
	return map;
}
/** 读 `rooms.flow_graph` 并跑一遍校验（≤40 节点，成本可忽略；§6.4 每次读取都重跑） */
function checkGraph(db, raw) {
	const graph = parseFlowGraph(raw);
	if (graph === null) return {
		graph: null,
		issues: []
	};
	return {
		graph,
		issues: validateFlowGraph(graph, roleInfoMap(db))
	};
}
/** graphError 摘要（§6.4：graphOk=false 时的原因摘要，不长于一行） */
function graphErrorOf(check) {
	if (check.graph === null) return "流程快照无法解析（按普通任务组运行）";
	if (check.issues.length === 0) return null;
	const head = check.issues.slice(0, 3).map((issue) => issue.summary).join("；");
	const rest = check.issues.length > 3 ? `；还有 ${check.issues.length - 3} 处` : "";
	return `流程还有 ${check.issues.length} 处不合法：${head}${rest}`;
}
/** 图状态串（三段式 state 段用） */
function graphStateOf(graph, issues) {
	if (graph === null) return "流程图快照无法解析。";
	const base = `当前 ${graph.nodes.length} 节点 · ${graph.edges.length} 边`;
	if (issues.length === 0) return `${base}，校验通过。`;
	return `${base} · ${issues.length} 处不合法：${issues.slice(0, 3).map((issue) => issue.summary).join("；")}${issues.length > 3 ? "…" : ""}`;
}
/** 本节点内每个角色最后一条 member 消息的截断上限（§4.5：避免 Lead 翻整段群聊） */
var FLOW_OUTPUT_MAX_CHARS = 2e3;
/** 房间成员行 → 快照角色行（`memberStatus` 原样透出，含 'reset'） */
function roleRowsOf(node, room) {
	if (node === null) return [];
	return node.roles.map((role) => {
		const member = room?.members.find((entry) => entry.roleId === role.roleId);
		return {
			roleId: role.roleId,
			name: member?.name ?? "",
			keepSession: role.keepSession === true,
			memberStatus: member?.memberStatus ?? "not_started"
		};
	});
}
/** 当前节点出边 → 快照分支行（key/label/description/isDefault） */
function branchRowsOf(node, graph) {
	if (node === null || graph === null) return [];
	return outEdgesOf(graph, node.id).map((edge) => ({
		key: edge.branchKey,
		label: typeof edge.label === "string" && edge.label.trim() !== "" ? edge.label.trim() : null,
		description: typeof edge.description === "string" && edge.description.trim() !== "" ? edge.description.trim() : null,
		isDefault: edge.isDefault === true
	}));
}
/**
* 本节点开始后的成员产出（§4.5）：`room_messages` 里 `kind='member'` 且 `ts >= nodeStartedAt`，
* 每个角色只取最后一条（按 roleId，退化按角色名），正文截断 2000 字，按 ts 升序返回。
* 用 `>=`（不是 `>`）：进入节点与成员消息可能落在同一毫秒。
*/
function outputsOf(db, roomId, startedAt) {
	if (startedAt === null) return [];
	const rows = db.prepare("SELECT author_role_id, author_name, content, ts FROM room_messages WHERE room_id = ? AND kind = 'member' AND ts >= ? ORDER BY seq ASC").all(roomId, startedAt);
	const lastByRole = /* @__PURE__ */ new Map();
	for (const row of rows) {
		const key = row.author_role_id ?? row.author_name;
		lastByRole.set(key, {
			roleName: row.author_name,
			content: row.content.length > 2e3 ? row.content.slice(0, FLOW_OUTPUT_MAX_CHARS) : row.content,
			ts: row.ts
		});
	}
	return [...lastByRole.values()].sort((left, right) => left.ts < right.ts ? -1 : left.ts > right.ts ? 1 : 0);
}
/**
* 房间流程视图（Host → Client 的唯一数据源，§6.4 逐字段）：
* - `kind`：`rooms.flow_graph === ''` → plain（普通组与旧房间）；
* - `graphOk`：**每次读取**都用快照图重跑 `validateFlowGraph`（≤40 节点，成本可忽略）；
* - `nodeIndex` 是 `graph.nodes` 下标 + 1（不是进度百分比），`nodeId===null → 0`；
* - `pending` 布尔 = `nodeStatus === 'waiting_branch'`；
* - `outputs` 只给本节点开始后的消息（每角色最后一条）。
*/
function flowSnapshot(db, roomId) {
	const row = loadRoomFlowRow(db, roomId);
	if (row === void 0 || row.flowGraph === "") return { kind: "plain" };
	const check = checkGraph(db, row.flowGraph);
	const graph = check.graph;
	const run = parseFlowRun(row.flowRun);
	const graphOk = graph !== null && check.issues.length === 0;
	const nodeOrder = (graph?.nodes ?? []).map((entry) => ({
		id: entry.id,
		title: nodeLabel(entry)
	}));
	const node = run === null || graph === null ? null : currentNodeOf(graph, run);
	const nodeId = node?.id ?? run?.nodeId ?? null;
	const nodeIndex = nodeId === null || graph === null ? 0 : graph.nodes.findIndex((entry) => entry.id === nodeId) + 1;
	const nodeStatus = deriveStatus(run, graph);
	const room = loadDispatchRoom(db, roomId);
	return {
		kind: "flow",
		groupName: row.teamName ?? "",
		graphOk,
		graphError: graphErrorOf(check),
		nodeId,
		nodeTitle: node === null ? null : nodeLabel(node),
		nodeIndex,
		nodeCount: graph?.nodes.length ?? 0,
		nodeStatus,
		nodeStartedAt: run?.nodeStartedAt ?? null,
		startedAt: run?.startedAt ?? null,
		endedAt: run?.endedAt ?? null,
		endReason: run?.endReason ?? null,
		nodePrompt: node?.prompt ?? "",
		roles: roleRowsOf(node, room),
		branches: branchRowsOf(node, graph),
		outputs: outputsOf(db, roomId, run?.nodeStartedAt ?? null),
		nodeOrder,
		startNodeId: graph?.nodes.find((node) => node.type === "start")?.id ?? null,
		visitCounts: run?.visitCounts ?? {},
		loopCount: run?.loopCount ?? 0,
		pending: nodeStatus === "waiting_branch",
		task: run?.task ?? "",
		pauseReason: run?.pauseReason ?? null,
		failedNodes: run?.failedNodes ?? []
	};
}
/**
* 成员章程「流程位置」段的数据源（M28-3 / §6.5，**只读**）：`flowSnapshot` + 当前节点出边的
* 目标标题。§6.4 的 `branches` 只有 key/label/description/isDefault（客户端不需要目标节点），
* 章程文案却要写「pass → 代码审查」，所以在同一份快照图上补一次（不新增存储、不改 §6.4 契约）。
* 普通组 / 还没进入节点 / 图解析不出来 → null（章程零注入，与「仅 flow 房间且有 run」同口径）。
*/
function flowPosition(db, roomId) {
	const view = flowSnapshot(db, roomId);
	if (view.kind !== "flow" || view.nodeId === null) return null;
	const row = loadRoomFlowRow(db, roomId);
	const graph = row === void 0 ? null : parseFlowGraph(row.flowGraph);
	if (graph === null) return null;
	const node = graph.nodes.find((entry) => entry.id === view.nodeId) ?? null;
	if (node === null) return null;
	const titles = new Map(graph.nodes.map((entry) => [entry.id, nodeLabel(entry)]));
	const edges = outEdgesOf(graph, node.id);
	return {
		view,
		exits: branchRowsOf(node, graph).map((branch, index) => {
			const to = edges[index]?.to ?? "";
			return {
				...branch,
				toTitle: titles.get(to) ?? to
			};
		})
	};
}
/** 进入节点的推进次数上限（脏图 / 全失败自环的护栏：超过即 paused，绝不死循环） */
var MAX_FLOW_ENTRIES = 64;
/** 失败消息摘要上限（写入 FlowRun.failures / pauseReason 的长度护栏） */
var FAILURE_MESSAGE_MAX = 500;
/** 节点并发上限（W3）：缺省 2，范围 1..20；脏值（绕过了形状校验的旧数据）回退缺省 */
function maxParallelOf(node) {
	const value = node.maxParallel;
	if (typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 20) return value;
	return 2;
}
/** 节点角色去重（保持声明顺序；同一角色在一个节点里只派发一次） */
function nodeRoleIds(node) {
	return node.roles.map((role) => role.roleId).filter((roleId, index, all) => all.indexOf(roleId) === index);
}
/** 旧 run 可能没有 queued 字段：统一按数组访问（不原地写坏读取路径） */
function queuedOf(run) {
	if (!Array.isArray(run.queued)) run.queued = [];
	return run.queued;
}
/** 旧 run 可能没有 failures 字段：统一按数组访问 */
function failureListOf(run) {
	if (!Array.isArray(run.failures)) run.failures = [];
	return run.failures;
}
/** 失败来源的短标签（pauseReason 混排时用） */
var FAILURE_KIND_LABEL = {
	dispatch: "派发失败",
	member: "执行失败",
	lost: "失联/已结束"
};
/** 无错误摘要时的保守占位（不伪造具体原因） */
function defaultFailureMessage(kind) {
	if (kind === "dispatch") return "派发失败（未返回错误详情）";
	if (kind === "lost") return "对账：成员失联/已结束";
	return "成员执行失败（未返回错误原因）";
}
/** 暂停原因里的一条失败明细 */
function failureDetailText(failure, mixed) {
	const message = failure.message.trim() === "" ? defaultFailureMessage(failure.kind) : failure.message;
	return mixed ? `${failure.roleName}（${FAILURE_KIND_LABEL[failure.kind]}：${message}）` : `${failure.roleName}（${message}）`;
}
/**
* 失败暂停原因摘要（W1/W2）：角色名 + 最强可得的错误摘要；同一种来源合并措辞，
* 混合来源逐条标注来源。queued 中尚未派发的角色也会说明，提示 retry 会一并重派。
*/
function failurePauseReason(node, failures, queuedCount) {
	const count = failures.length;
	const uniform = new Set(failures.map((failure) => failure.kind)).size === 1 ? failures[0].kind : null;
	return `${uniform === "lost" ? `节点「${nodeLabel(node)}」对账发现 ${count} 个成员失联/已结束` : uniform === "dispatch" ? `节点「${nodeLabel(node)}」有 ${count} 个角色派发失败` : uniform === "member" ? `节点「${nodeLabel(node)}」有 ${count} 个角色执行失败` : `节点「${nodeLabel(node)}」有 ${count} 个角色失败`}：${failures.map((failure) => failureDetailText(failure, uniform === null)).join("；")}${queuedCount === 0 ? "" : `；另有 ${queuedCount} 个角色排队未派发，retry 会一并重派`}`;
}
/** 建一次操作的上下文（名册读一次，供角色名/成员状态/keepSession 用） */
function createCtx(deps, roomId, graph) {
	return {
		deps,
		roomId,
		graph,
		room: loadDispatchRoom(deps.db, roomId),
		dispatches: [],
		entered: 0,
		interruptFailures: [],
		flushed: false,
		post(content) {
			insertRoomMessage(deps.db, {
				roomId,
				kind: "system",
				authorRoleId: null,
				authorName: "TeamAgents",
				content,
				ts: deps.now(),
				sourceSession: null,
				sourceSeq: null,
				meta: null
			});
		}
	};
}
/**
* 中断失败播报的落点（修复轮 F6-a）：事务未结束 → 入队；已 flush（异步 reject 晚到）→
* 直接安全落库。两条路径共用 `postSystemMessageSafe`，文案与 `stopFlow` 一致。
*/
function reportInterruptFailure(ctx, text) {
	if (ctx.flushed) {
		postSystemMessageSafe(ctx.deps, ctx.roomId, text);
		return;
	}
	ctx.interruptFailures.push(text);
}
/** 事务结束后统一落中断失败播报（提交/回滚都一样：中断副作用已经发生，播报不能丢） */
function flushInterruptFailures(ctx) {
	for (const text of ctx.interruptFailures.splice(0)) postSystemMessageSafe(ctx.deps, ctx.roomId, text);
	ctx.flushed = true;
}
/** 名册成员行（角色不在名册 = undefined；引擎不因脏角色 id 抛错） */
function memberOf(ctx, roleId) {
	return ctx.room?.members.find((member) => member.roleId === roleId);
}
/** 已进入节点的总次数（「进入第 N 步」的 N：执行步数，不是图中序号） */
function stepsOf(run) {
	return Object.values(run.visitCounts).reduce((sum, count) => sum + count, 0);
}
/** 分支单行文案：`pass · 通过（「测试全绿」）（默认）`（播报与派发任务共用） */
function branchLine(edges) {
	if (edges.length === 0) return "（无出口）";
	return edges.map((edge) => {
		const label = typeof edge.label === "string" && edge.label.trim() !== "" ? ` · ${edge.label.trim()}` : "";
		const description = typeof edge.description === "string" && edge.description.trim() !== "" ? `（${edge.description.trim()}）` : "";
		const flag = edge.isDefault === true ? "（默认）" : "";
		return `${edge.branchKey}${label}${description}${flag}`;
	}).join(" / ");
}
/**
* 进入节点时写给角色的任务文本（§4.3-2）：节点 `prompt` + 节点标题 + 出口说明
* （`key` + label + description + 默认标记）。同时落 `flow_run.tasks[nodeId]`，
* 并通过 `flowSnapshot().nodePrompt / branches` 回给 Lead。
*/
function buildNodeTask(node, edges) {
	const prompt = node.prompt.trim();
	return [
		prompt === "" ? "（本节点未写提示词）" : prompt,
		"",
		`节点：${nodeLabel(node)}`,
		node.type === "decision" ? `本步不派发角色（判断节点），有 ${edges.length} 条出口：${branchLine(edges)}` : `本步有 ${edges.length} 条出口：${branchLine(edges)}`,
		"完成后如实汇报本步产出与结论；走哪条出口由 Lead 判断，不要自行推进流程。"
	].join("\n");
}
/**
* 坏图/不可推进 → 暂停（§4.2：endReason 留空，播报一次「流程不可用」；原因摘要落 `pauseReason`）。
* v1.16（W1）：结构类暂停写 `pauseKind='graph'`——不可 retry，需要修正后 stop 再 start。
*/
function pauseFlow(ctx, run, reason) {
	const first = run.status !== "paused";
	run.status = "paused";
	run.branchKeys = null;
	run.pauseReason = reason;
	run.pauseKind = "graph";
	if (first) safePost(ctx, `流程不可用：${reason}；流程已暂停，不会再推进。`);
}
/**
* 失败暂停（v1.16 / W1）：成员派发/执行失败或对账失联导致的暂停。
* - 保留 `queued`（未派发角色）与 `failed`（失败角色），等 retry 一并重派；
* - 进入 `paused` + `pauseKind=member-failure|lost-members`，原因为角色名 + 错误摘要；
* - 群内 system 播报说明可用 `flow_run retry` 恢复（与 Lead 注入、status、tooltip 同源）。
*/
function pauseForFailures(ctx, run, node) {
	const recorded = failureListOf(run).filter((failure) => failure.nodeId === node.id);
	const persisted = recorded.length > 0 ? recorded : (run.failed ?? []).map((roleId) => ({
		nodeId: node.id,
		roleId,
		roleName: memberOf(ctx, roleId)?.name ?? roleId,
		kind: "member",
		message: defaultFailureMessage("member"),
		ts: ctx.deps.now()
	}));
	const kind = persisted.some((failure) => failure.kind === "lost") ? "lost-members" : "member-failure";
	const reason = failurePauseReason(node, persisted, queuedOf(run).length);
	const first = run.status !== "paused";
	run.status = "paused";
	run.branchKeys = null;
	run.pauseKind = kind;
	run.pauseReason = reason;
	if (first) safePost(ctx, `流程已暂停：${reason}；修复根因后可调用 teamagents_flow_run({action:"retry"}) 重派失败/未完成角色。`);
}
/** 错误文本（中断失败播报用；非 Error 也给出可读串） */
function errorText$4(error) {
	return error instanceof Error ? error.message : String(error);
}
/**
* 中断失败的播报文案（M28-2 修复轮 / F6）：引擎层**无法确认**中断是否真正生效——只保证
* 簿记按 reset/ended 收口。`interrupt-unavailable` 之类的预检留给工具层（M28-3）。
*/
function interruptFailureText(nameOrId, error) {
	return `中断成员「${nameOrId}」失败：${errorText$4(error)}；已按重置处理，但该子会话可能仍在运行。`;
}
/** system 播报的**尽力而为**版本：播报失败绝不影响控制流（状态推进优先） */
function safePost(ctx, content) {
	try {
		ctx.post(content);
	} catch {}
}
/**
* 把一个中断调用收敛成「同步抛错会汇报、异步 reject 也会汇报」：
* 中断失败**不改控制流**——调用方照样清簿记/推进；异步分支用同样的安全播报兜底。
*/
function runInterrupt(interrupt, input, report) {
	try {
		const pending = interrupt({
			roomId: input.roomId,
			roleId: input.roleId
		});
		if (pending !== void 0 && typeof pending.catch === "function") pending.catch((error) => report(interruptFailureText(input.name, error)));
	} catch (error) {
		report(interruptFailureText(input.name, error));
	}
}
/**
* 离开节点（§4.6）：对该节点 `roles` 逐个处理——
* `keepSession=true` 保留 `child_session_id`（下次派发走 resume）；
* `false` 的在跑先 `deps.interrupt`（尽力而为；失败落一条播报但**不改控制流**），
* 再 `clearMemberSession`（child=NULL + reset）。
* 未绑定本节点的角色一概不动；从未激活过的角色没有会话可清，跳过（不把「未激活」写成「已重置」）。
*/
function leaveNode(ctx, node) {
	for (const role of node.roles) {
		if (role.keepSession === true) continue;
		const member = memberOf(ctx, role.roleId);
		if (member !== void 0 && member.childSessionId !== null && member.memberStatus === "running" && ctx.deps.interrupt !== void 0) runInterrupt(ctx.deps.interrupt, {
			roomId: ctx.roomId,
			roleId: role.roleId,
			name: member.name
		}, (text) => reportInterruptFailure(ctx, text));
		if (member !== void 0 && member.childSessionId === null && member.memberStatus === "not_started") continue;
		clearMemberSession(ctx.deps.db, ctx.roomId, role.roleId);
	}
}
/**
* 沿一条边前进：离开当前节点（keepSession）→ 记分支 → 回边计数（`loopCount`，只展示）→ 进入下一节点。
* 目标节点不存在（悬空边）= 坏图 → paused。
*/
function advanceTo(ctx, run, from, edge) {
	if (edge === void 0) {
		pauseFlow(ctx, run, `节点「${nodeLabel(from)}」没有可用出口`);
		return;
	}
	const target = ctx.graph.nodes.find((node) => node.id === edge.to);
	if (target === void 0) {
		pauseFlow(ctx, run, `连线指向的节点不存在（${edge.to}）`);
		return;
	}
	leaveNode(ctx, from);
	run.branch = edge.branchKey;
	const fromIndex = run.visitOrder.indexOf(from.id);
	const toIndex = run.visitOrder.indexOf(target.id);
	if (toIndex >= 0 && toIndex <= fromIndex) run.loopCount += 1;
	enterNode(ctx, run, target);
}
/**
* 节点全部结算（§4.2/§4.5）：
* - 出边 = 1 → 瞬时 `done` 后自动前进（不需要 Lead 操作）；
* - 出边 > 1 → `waiting_branch` + 播报「等待 Lead 选择分支：…」；
* - 出边 = 0 / 边不可解析 → paused。
*/
function completeNode(ctx, run, node) {
	const edges = outEdgesOf(ctx.graph, node.id);
	if (edges.length === 0) {
		pauseFlow(ctx, run, `节点「${nodeLabel(node)}」没有出口`);
		return;
	}
	if (edges.length === 1) {
		run.status = "done";
		advanceTo(ctx, run, node, edges[0]);
		return;
	}
	run.status = "waiting_branch";
	run.branchKeys = edges.map((edge) => edge.branchKey);
	ctx.post(`等待 Lead 选择分支：${branchLine(edges)}`);
}
/**
* 进入节点（§4.3）：写 nodeId/nodeStartedAt/状态/结算集合与任务文本，然后按类型分流——
* - `end`：`ended` + `end-node` + 播报「流程结束 · 经过 N 个节点」；
* - `decision`：不派发，直接 `waiting_branch` + 播报可选分支；
* - `agent`：`pending=roles`，把派发请求压入队列（事务提交后并行触发），状态 `running`；
* - `start`：正常不可能被进入（I2），防御式按单出边前进。
*/
function enterNode(ctx, run, node) {
	ctx.entered += 1;
	if (ctx.entered > MAX_FLOW_ENTRIES) {
		pauseFlow(ctx, run, `单次推进超过 ${MAX_FLOW_ENTRIES} 个节点（疑似回边与派发失败叠加）`);
		return;
	}
	const now = ctx.deps.now();
	run.nodeId = node.id;
	run.nodeStartedAt = now;
	run.queued = [];
	run.pending = [];
	run.settled = [];
	run.failed = [];
	run.failures = [];
	run.branchKeys = null;
	run.pauseKind = null;
	run.pauseReason = null;
	run.visitCounts[node.id] = (run.visitCounts[node.id] ?? 0) + 1;
	if (!run.visitOrder.includes(node.id)) run.visitOrder.push(node.id);
	const edges = outEdgesOf(ctx.graph, node.id);
	if (node.type === "agent" || node.type === "decision") run.tasks[node.id] = buildNodeTask(node, edges);
	const step = stepsOf(run);
	if (node.type === "end") {
		run.status = "ended";
		run.endReason = "end-node";
		run.endedAt = now;
		ctx.post(`流程结束 · 经过 ${run.visitOrder.length} 个节点`);
		return;
	}
	if (node.type === "decision") {
		run.status = "waiting_branch";
		run.branchKeys = edges.map((edge) => edge.branchKey);
		ctx.post(`进入第 ${step} 步 · ${nodeLabel(node)} · 判断节点（不派发角色）；等待 Lead 选择分支：${branchLine(edges)}`);
		return;
	}
	if (node.type === "agent") {
		ctx.post(`进入第 ${step} 步 · ${nodeLabel(node)}`);
		run.status = "running";
		const roleIds = nodeRoleIds(node);
		const limit = maxParallelOf(node);
		run.pending = roleIds.slice(0, limit);
		run.queued = roleIds.slice(limit);
		for (const roleId of run.pending) ctx.dispatches.push({
			roleId,
			roleName: memberOf(ctx, roleId)?.name ?? roleId,
			task: run.tasks[node.id] ?? ""
		});
		if (run.pending.length === 0 && run.queued.length === 0) completeNode(ctx, run, node);
		return;
	}
	advanceTo(ctx, run, node, edges[0]);
}
/**
* 触发本次操作收集的派发（§4.3-3：**并行**、不等待）。
* - 没有注入 `dispatch`（退化组合）→ 直接按派发失败结算，节点不会永久卡死；
* - 同步抛错 → 按失败结算并记录错误文本（W2：进入 failures/pauseReason）；
* - 返回 Promise → 挂 `.catch` 记为失败结算（成功结算由宿主 subagent/end 事件驱动）。
* - 失败结算会等其它在跑成员结束后让节点进入失败暂停（W1），不会静默推进。
*/
function fireDispatches(ctx) {
	const requests = ctx.dispatches;
	ctx.dispatches = [];
	for (const request of requests) {
		const dispatch = ctx.deps.dispatch;
		if (dispatch === void 0) {
			settleFailed(ctx.deps, ctx.roomId, request.roleId, "流程引擎未注入派发通道");
			continue;
		}
		try {
			const pending = dispatch({
				roomId: ctx.roomId,
				...request
			});
			if (pending !== void 0 && typeof pending.catch === "function") pending.catch((error) => settleFailed(ctx.deps, ctx.roomId, request.roleId, errorText$4(error)));
		} catch (error) {
			settleFailed(ctx.deps, ctx.roomId, request.roleId, errorText$4(error));
		}
	}
}
/** 派发失败 = 一次失败结算（带错误文本；幂等：`pending` 不含该角色时 onMemberSettled 自行忽略） */
function settleFailed(deps, roomId, roleId, reason) {
	onMemberSettled(deps, {
		roomId,
		roleId,
		ok: false,
		reason,
		kind: "dispatch"
	});
}
/** 新建 run（每次 start 覆盖旧记录；§4.2：ended 记录也会被新 start 覆盖） */
function newRun(task, now) {
	return {
		version: 1,
		task,
		status: "waiting_dispatch",
		nodeId: null,
		nodeStartedAt: null,
		startedAt: now,
		endedAt: null,
		endReason: null,
		tasks: {},
		queued: [],
		pending: [],
		settled: [],
		failed: [],
		failedNodes: [],
		visitCounts: {},
		visitOrder: [],
		loopCount: 0,
		branchKeys: null,
		branch: null,
		pauseReason: null,
		pauseKind: null,
		failures: []
	};
}
/** 读房间并体检图；普通组 / 坏图各自抛三段式（§6.2） */
function requireFlowRoom(deps, roomId, requirement) {
	const db = deps.db;
	const row = loadRoomFlowRow(db, roomId);
	if (row === void 0) throw new FlowError("room-not-enabled", `会话 ${roomId} 未开启 TeamAgents 群聊`, "流程只能在已开启的房间上运行；先开启群聊（Flow 组或手选角色都可以）。", `会话 ${roomId} 没有房间行。`);
	if (row.flowGraph === "") throw new FlowError("not-flow-room", "本房间是普通任务组，没有流程图", "流程操作只对流程任务组（开启时按 flow 组开房）可用；普通任务组直接派发即可。", `房间 ${roomId} 的流程快照为空（普通任务组）。`);
	const check = checkGraph(db, row.flowGraph);
	if (check.graph === null) throw new FlowError("graph-invalid", "本房间的流程快照无法解析", "让用户在 TeamAgents 配置页修好流程图并重新开房（图在开房时快照进房间，改组不影响已开房间）。", graphStateOf(check.graph, check.issues));
	if (requirement === "valid" && check.issues.length > 0) throw new FlowError("graph-invalid", `本房间的流程图有 ${check.issues.length} 处不合法`, "让用户在 TeamAgents 配置页修好流程图并重新开房（图在开房时快照进房间，改组不影响已开房间）。", graphStateOf(check.graph, check.issues));
	return {
		row,
		check
	};
}
/** 当前节点定位（读视图用；节点不存在 = null，由调用方按坏图处理） */
function currentNodeOf(graph, run) {
	if (run.nodeId === null) return null;
	return graph.nodes.find((node) => node.id === run.nodeId) ?? null;
}
/**
* 开始流程（§4.2 start 行）：
* 无 run / 已 ended 才允许；建 FlowRun → 进入 `start` 节点的**后继**（多条出边走默认边）→
* `visitOrder=[节点]` → 播报「进入第 1 步 · X」→ 返回运行态快照。
* 图必须存在且 `validateFlowGraph` 通过（这里不给「图变坏也能开」的口子）。
* @throws FlowError room-not-enabled / not-flow-room / task-required / graph-invalid / run-active
*/
function startFlow(deps, input) {
	const roomId = input.roomId;
	const { check } = requireFlowRoom(deps, roomId, "valid");
	const graph = check.graph;
	const task = typeof input.task === "string" ? input.task.trim() : "";
	if (task === "") throw new FlowError("task-required", "start 需要非空 task（本次任务描述）", "task 传一句话说明这一轮要完成什么（≤500 字）；它也是状态条与结束播报里的任务名。", "请求未被处理，流程未开始。");
	const ctx = createCtx(deps, roomId, graph);
	try {
		deps.db.transaction(() => {
			const existing = readFlowState(deps.db, roomId);
			if (existing !== null && existing.status !== "ended") throw new FlowError("run-active", `流程已在运行中（第 ${nodeStepText(graph, existing)}），不能重复开始`, "先等当前节点结算、用 teamagents_flow_run decide 推进；成员失败暂停时先 action:retry 重派，或 action:stop 结束这一轮再 start（结构问题不能 retry）。", runStateText(graph, existing));
			const fresh = newRun(task, deps.now());
			const startNode = graph.nodes.find((node) => node.type === "start");
			if (startNode === void 0) pauseFlow(ctx, fresh, "缺少开始节点");
			else {
				const next = nextNode(graph, startNode.id, null);
				if (!next.ok) pauseFlow(ctx, fresh, `开始节点没有可用的后继（${next.reason}）`);
				else enterNode(ctx, fresh, next.node);
			}
			writeFlowRun(deps.db, roomId, fresh);
		})();
	} finally {
		flushInterruptFailures(ctx);
	}
	fireDispatches(ctx);
	return flowSnapshot(deps.db, roomId);
}
/** 「第 i/N 步 · 节点」文案（三段式 state 段片段；nodeId 不在图里时给 id） */
function nodeStepText(graph, run) {
	if (run.nodeId === null) return "未进入节点";
	const index = graph.nodes.findIndex((node) => node.id === run.nodeId);
	const node = index >= 0 ? graph.nodes[index] : void 0;
	const title = node === void 0 ? run.nodeId : nodeLabel(node);
	return `${index >= 0 ? index + 1 : 0}/${graph.nodes.length} 步 · ${title}`;
}
/** 运行态 → 三段式 state 段（decide/start 的误调提示用） */
function runStateText(graph, run) {
	return `当前${nodeStepText(graph, run)} · ${statusText(run.status)}（任务：${run.task === "" ? "未命名" : run.task}）。`;
}
/**
* 选择分支（§4.5 decide 行）：
* 命中 `branchKey` 或 `label` → 走该边；`reason` 落 system 播报；
* 未知 / 空 / `'default'` → 走**默认出口** + 回执 `note`（不报错、不暂停）。
* 图只要求**可解析**（不跑 `validateFlowGraph`）：图在运行中变坏（角色被停用等）仍能推进。
* @throws FlowError room-not-enabled / not-flow-room / graph-invalid（解析不出）/ run-idle / run-not-waiting
*/
function decideFlow(deps, input) {
	const roomId = input.roomId;
	const { check } = requireFlowRoom(deps, roomId, "parsable");
	const graph = check.graph;
	const state = readFlowState(deps.db, roomId);
	if (state === null) throw new FlowError("run-idle", "当前没有进行中的流程（还没 start）", "先 teamagents_flow_run action:start（task 传任务描述）开始这一轮流程。", "房间的 flow_run 为空（未开始）。");
	if (state.status !== "waiting_branch") throw new FlowError("run-not-waiting", `当前流程不在等待分支（状态：${statusText(state.status)}）`, "只有节点全部结算（或判断节点）进入「等待分支」后才需要 decide；成员失败暂停时先 action:retry 重派，结构问题或收尾用 action:stop。", runStateText(graph, state));
	const ctx = createCtx(deps, roomId, graph);
	const branch = typeof input.branch === "string" ? input.branch.trim() : "";
	const reason = typeof input.reason === "string" ? input.reason.trim() : "";
	let note;
	try {
		deps.db.transaction(() => {
			const run = readFlowState(deps.db, roomId);
			if (run === null) return;
			if (run.status !== "waiting_branch") return;
			const node = currentNodeOf(graph, run);
			if (node === null) {
				pauseFlow(ctx, run, "当前节点不在流程图里");
				writeFlowRun(deps.db, roomId, run);
				return;
			}
			const resolution = resolveBranch(graph, node.id, branch);
			const chosenEdge = resolution.edge;
			if (chosenEdge === null) {
				pauseFlow(ctx, run, `节点「${nodeLabel(node)}」没有默认出口，分支「${branch === "" ? "（空）" : branch}」无法解析`);
				writeFlowRun(deps.db, roomId, run);
				return;
			}
			const chosen = chosenEdge.branchKey;
			if (resolution.matched === "default") note = `未指定有效分支${branch === "" ? "（空）" : `（${branch}）`}，已走默认出口「${chosen}」`;
			else if (resolution.matched === "fallback-default") note = `分支「${branch}」不在当前节点的出口里，已走默认出口「${chosen}」`;
			const target = graph.nodes.find((entry) => entry.id === chosenEdge.to);
			ctx.post(`Lead 选择分支：${chosen}${target === void 0 ? "" : ` → ${nodeLabel(target)}`}${reason === "" ? "" : ` · 原因：${reason}`}${note === void 0 ? "" : ` · ${note}`}`);
			advanceTo(ctx, run, node, chosenEdge);
			writeFlowRun(deps.db, roomId, run);
		})();
	} finally {
		flushInterruptFailures(ctx);
	}
	fireDispatches(ctx);
	const snapshot = flowSnapshot(deps.db, roomId);
	return note === void 0 ? snapshot : {
		...snapshot,
		note
	};
}
/** retry 不可用（三段式；state 段尽量给出当前运行态） */
function retryUnavailableError(graph, run, summary) {
	return new FlowError("retry-unavailable", summary, "flow_run retry 只用于成员派发/执行失败或对账失联造成的暂停；修正根因后重试。结构损坏（pauseKind=graph）或旧 run 请先 action:stop 结束，再 action:start 开新一轮。", graph !== null && run !== null ? runStateText(graph, run) : "当前没有可重试的流程运行。");
}
/**
* 重试失败暂停的流程（v1.16 / W1-W3）：只重派**当前节点尚未成功结算**的角色（失败 + 排队），
* 不新建 run、不增加 `visitCounts` / 不改 `visitOrder`、保留已成功角色；清空本次失败详情与
* 暂停原因，从 `failedNodes` 去掉当前节点；按节点 `maxParallel` 重新并发派发。
* 前置：`status='paused'` 且 `pauseKind` 为 `member-failure` / `lost-members`，有 failed 或 queued。
* @throws FlowError room-not-enabled / not-flow-room / graph-invalid / retry-unavailable
*/
function retryFlow(deps, input) {
	const roomId = input.roomId;
	const { check } = requireFlowRoom(deps, roomId, "parsable");
	const graph = check.graph;
	const state = readFlowState(deps.db, roomId);
	if (state === null) throw retryUnavailableError(graph, null, "当前没有可重试的流程（还没 start）");
	if (state.status !== "paused") throw retryUnavailableError(graph, state, `当前流程不在暂停态（状态：${statusText(state.status)}），没有可重试的失败`);
	if (state.pauseKind !== "member-failure" && state.pauseKind !== "lost-members") throw retryUnavailableError(graph, state, state.pauseKind === "graph" ? "当前暂停是流程图/结构问题导致的，不能 retry；修正后 stop 再 start" : "当前暂停来自旧版本或未知原因（pauseKind 缺失），不能 retry；stop 后重新 start");
	if ((state.failed?.length ?? 0) === 0 && (state.queued?.length ?? 0) === 0) throw retryUnavailableError(graph, state, "当前暂停没有失败或未派发的角色，无需 retry");
	const ctx = createCtx(deps, roomId, graph);
	try {
		deps.db.transaction(() => {
			const run = readFlowState(deps.db, roomId);
			if (run === null) throw retryUnavailableError(graph, null, "当前没有可重试的流程（还没 start）");
			if (run.status !== "paused") throw retryUnavailableError(graph, run, `当前流程不在暂停态（状态：${statusText(run.status)}），没有可重试的失败`);
			if (run.pauseKind !== "member-failure" && run.pauseKind !== "lost-members") throw retryUnavailableError(graph, run, "当前暂停不是成员失败/失联导致的，不能 retry");
			if ((run.failed?.length ?? 0) === 0 && (run.queued?.length ?? 0) === 0) throw retryUnavailableError(graph, run, "当前暂停没有失败或未派发的角色，无需 retry");
			const node = currentNodeOf(graph, run);
			if (node === null || node.type !== "agent") throw retryUnavailableError(graph, run, "当前节点不在流程图里或不是可派发角色的 Agent 节点，不能 retry");
			const alreadySettled = new Set(run.settled);
			const requeue = nodeRoleIds(node).filter((roleId) => !alreadySettled.has(roleId));
			if (requeue.length === 0) throw retryUnavailableError(graph, run, "当前节点没有失败或未完成的角色，无需 retry");
			run.failed = [];
			run.failures = [];
			run.pending = [];
			run.queued = [];
			run.branchKeys = null;
			run.pauseKind = null;
			run.pauseReason = null;
			run.failedNodes = run.failedNodes.filter((nodeId) => nodeId !== node.id);
			run.status = "running";
			if (typeof run.tasks[node.id] !== "string") run.tasks[node.id] = buildNodeTask(node, outEdgesOf(graph, node.id));
			const limit = maxParallelOf(node);
			run.pending = requeue.slice(0, limit);
			run.queued = requeue.slice(limit);
			for (const roleId of run.pending) ctx.dispatches.push({
				roleId,
				roleName: memberOf(ctx, roleId)?.name ?? roleId,
				task: run.tasks[node.id] ?? ""
			});
			ctx.post(`流程重试 · 节点「${nodeLabel(node)}」重派 ${requeue.length} 个角色（已成功角色不重派）：${requeue.map((roleId) => memberOf(ctx, roleId)?.name ?? roleId).join("、")}`);
			writeFlowRun(deps.db, roomId, run);
		})();
	} finally {
		flushInterruptFailures(ctx);
	}
	fireDispatches(ctx);
	return flowSnapshot(deps.db, roomId);
}
/**
* 停止流程（§4.2 stop 行 / §4.6）：
* `status='ended'` + `endReason='stopped'` + `endedAt`；`pending` 里的角色**一律**
* 中断 + `clearMemberSession`（`keepSession=true` 也一样——run 已结束）。
* 图只要求**可解析**（不跑校验）：图在运行中变坏也要能收尾。
* @throws FlowError room-not-enabled / not-flow-room / graph-invalid（解析不出）/ run-idle
*/
function stopFlow(deps, input) {
	const roomId = input.roomId;
	requireFlowRoom(deps, roomId, "parsable");
	const state = readFlowState(deps.db, roomId);
	if (state === null || state.status === "ended") throw new FlowError("run-idle", state === null ? "当前没有进行中的流程（还没 start）" : "流程已经结束，没有可停止的运行", "start 之后才能 stop；要再跑一轮请先 action:start（会覆盖上一轮记录）。", state === null ? "房间的 flow_run 为空（未开始）。" : `上一轮结束原因：${state.endReason ?? "未知"}。`);
	const room = loadDispatchRoom(deps.db, roomId);
	const nameOf = (roleId) => room?.members.find((member) => member.roleId === roleId)?.name ?? roleId;
	const report = (text) => {
		postSystemMessageSafe(deps, roomId, text);
	};
	for (const roleId of state.pending) {
		const interrupt = deps.interrupt;
		if (interrupt === void 0) continue;
		runInterrupt(interrupt, {
			roomId,
			roleId,
			name: nameOf(roleId)
		}, report);
	}
	deps.db.transaction(() => {
		const run = readFlowState(deps.db, roomId);
		if (run === null || run.status === "ended") return;
		const now = deps.now();
		for (const roleId of run.pending) clearMemberSession(deps.db, roomId, roleId);
		run.pending = [];
		run.queued = [];
		run.branchKeys = null;
		run.status = "ended";
		run.endReason = "stopped";
		run.endedAt = now;
		writeFlowRun(deps.db, roomId, run);
		insertRoomMessage(deps.db, {
			roomId,
			kind: "system",
			authorRoleId: null,
			authorName: "TeamAgents",
			content: `流程已停止 · 经过 ${run.visitOrder.length} 个节点`,
			ts: now,
			sourceSession: null,
			sourceSeq: null,
			meta: null
		});
	})();
	return flowSnapshot(deps.db, roomId);
}
/** system 播报的独立安全版（事务外/异步分支用）：失败绝不外抛 */
function postSystemMessageSafe(deps, roomId, content) {
	try {
		insertRoomMessage(deps.db, {
			roomId,
			kind: "system",
			authorRoleId: null,
			authorName: "TeamAgents",
			content,
			ts: deps.now(),
			sourceSession: null,
			sourceSeq: null,
			meta: null
		});
	} catch {}
}
/** 同步结算链的最大嵌套深度（见 onMemberSettled 的护栏说明） */
var MAX_SETTLE_DEPTH = 32;
/** 当前同步结算链深度（引擎全同步，等价于这条链的调用栈深度） */
var settleDepth = 0;
/**
* 成员结算钩子（§4.4；宿主 subagent/end 折叠路径在 `applySubagentEnd` **之后**调用）：
* - `pending` 不含该 roleId → 忽略（旧节点迟到事件 / 重复事件；天然幂等）；
* - 成功：移除并记入 `settled`，按 W3 从 `queued` 补位；`pending`/`queued` 都空才完成节点；
* - 失败（v1.16 / W1）：移除并记入 `failed` + `failures`，不再从 `queued` 补位；
*   等 `pending` 里的在跑成员结算完，再进入 `paused`（可 retry），绝不静默推进；
* - `reason` / `kind` 由派发失败（dispatch）、宿主成员结算（member）、对账失联（lost）传入。
* 引擎同步、绝不向上抛（派发/中断的失败只影响簿记）。
*/
function onMemberSettled(deps, input) {
	if (settleDepth >= MAX_SETTLE_DEPTH) {
		try {
			forcePauseRun(deps, input.roomId, "同步推进次数异常（派发失败与回边叠加）");
		} catch {}
		return;
	}
	settleDepth += 1;
	try {
		settleOnce(deps, input);
	} finally {
		settleDepth -= 1;
	}
}
/** 兜底暂停（护栏触发时用：不经引擎推进，只把 run 收口成 paused + 一条播报） */
function forcePauseRun(deps, roomId, reason) {
	const row = loadRoomFlowRow(deps.db, roomId);
	if (row === void 0 || row.flowGraph === "") return;
	deps.db.transaction(() => {
		const run = readFlowState(deps.db, roomId);
		if (run === null || run.status === "ended" || run.status === "paused") return;
		const now = deps.now();
		run.status = "paused";
		run.branchKeys = null;
		run.pauseReason = reason;
		run.pauseKind = "graph";
		run.pending = [];
		run.queued = [];
		writeFlowRun(deps.db, roomId, run);
		insertRoomMessage(deps.db, {
			roomId,
			kind: "system",
			authorRoleId: null,
			authorName: "TeamAgents",
			content: `流程不可用：${reason}；流程已暂停，不会再推进。`,
			ts: now,
			sourceSession: null,
			sourceSeq: null,
			meta: null
		});
	})();
}
/**
* 从 `queued` 按顺序补位到 `pending`（并发不超过节点 `maxParallel`），并为新派发角色登记
* 事务提交后的派发请求（W3）。只在没有失败角色时调用——有失败时不再派发新角色。
*/
function refillQueue(ctx, run, node) {
	const limit = maxParallelOf(node);
	const queued = queuedOf(run);
	while (run.pending.length < limit && queued.length > 0) {
		const roleId = queued.shift();
		if (run.pending.includes(roleId) || run.settled.includes(roleId) || run.failed.includes(roleId)) continue;
		run.pending.push(roleId);
		ctx.dispatches.push({
			roleId,
			roleName: memberOf(ctx, roleId)?.name ?? roleId,
			task: run.tasks[node.id] ?? ""
		});
	}
}
/** 单次结算处理（onMemberSettled 的主体；护栏与测试用外层壳保证深度可回收） */
function settleOnce(deps, input) {
	const roomId = input.roomId;
	const row = loadRoomFlowRow(deps.db, roomId);
	if (row === void 0 || row.flowGraph === "") return;
	const state = readFlowState(deps.db, roomId);
	if (state === null || state.status === "paused" || state.status === "ended" || !state.pending.includes(input.roleId)) return;
	const graph = checkGraph(deps.db, row.flowGraph).graph;
	const ctx = createCtx(deps, roomId, graph ?? {
		nodes: [],
		edges: []
	});
	try {
		deps.db.transaction(() => {
			const run = readFlowState(deps.db, roomId);
			if (run === null || run.status === "paused" || run.status === "ended") return;
			if (!run.pending.includes(input.roleId)) return;
			run.pending = run.pending.filter((roleId) => roleId !== input.roleId);
			if (input.ok) {
				if (!run.settled.includes(input.roleId)) run.settled.push(input.roleId);
			} else {
				if (!run.failed.includes(input.roleId)) run.failed.push(input.roleId);
				if (run.nodeId !== null && !run.failedNodes.includes(run.nodeId)) run.failedNodes.push(run.nodeId);
				const kind = input.kind ?? "member";
				const rawReason = typeof input.reason === "string" ? input.reason.trim() : "";
				const message = (rawReason === "" ? defaultFailureMessage(kind) : rawReason).slice(0, FAILURE_MESSAGE_MAX);
				failureListOf(run).push({
					nodeId: run.nodeId ?? "",
					roleId: input.roleId,
					roleName: memberOf(ctx, input.roleId)?.name ?? input.roleId,
					kind,
					message,
					ts: deps.now()
				});
			}
			const node = graph === null ? null : currentNodeOf(graph, run);
			if (input.ok && run.failed.length === 0 && node !== null) refillQueue(ctx, run, node);
			if (run.pending.length > 0) {
				writeFlowRun(deps.db, roomId, run);
				return;
			}
			if (graph === null || node === null) {
				pauseFlow(ctx, run, graph === null ? "流程快照无法解析" : "当前节点不在流程图里");
				writeFlowRun(deps.db, roomId, run);
				return;
			}
			if (run.failed.length > 0) {
				pauseForFailures(ctx, run, node);
				writeFlowRun(deps.db, roomId, run);
				return;
			}
			completeNode(ctx, run, node);
			writeFlowRun(deps.db, roomId, run);
		})();
	} finally {
		flushInterruptFailures(ctx);
	}
	fireDispatches(ctx);
}
/** 坏图放行时的播报文案（§5：进程内每个房间只播一次） */
var BROKEN_GRAPH_ANNOUNCE = "流程不可用，按普通组继续：本房间的流程图快照解析/校验未通过，派发不受流程节点限制。";
/**
* 图合法但运行态指着一个图里没有的节点（防御态，正常不会出现）的播报文案（修复轮 F4）：
* 与「快照解析/校验失败」区分开——这句说明的是**状态与图不一致**，不是图坏了。
*/
var RUN_GRAPH_MISMATCH_ANNOUNCE = "流程状态与流程图不一致（当前节点已不在图中），按普通组继续：派发不受流程节点限制。";
/** 已播报过流程异常的房间（进程内去重；插件重载后重置，最多再播一条） */
var announcedBrokenRooms = /* @__PURE__ */ new Set();
/**
* 流程派发闸门（§5 的五段判定，顺序不可换）：
* 1. `flow_graph === ''` → 放行（普通组 / 旧房间）；
* 2. 图解析/校验失败 → 放行 + 一次性播报「流程不可用，按普通组继续」（进程内 Set 去重）；
* 3. 无 run 或 run 已 `ended` → 放行（未开始 / 已结束，Lead 可自由派发）；
* 4. 当前节点的 `roles` 含该 roleId → 放行；
* 5. 否则拒绝 `flow-locked`（三段式见 §5 示例）。
*
* 只读（播报由调用方用返回的 `announce` 落库）；**只作用于 `teamagents_dispatch`**——
* 用户 @（pre-step 路由）与成员 @（mention）走 `deliverToMember`，不受闸门限制（§5 末两条）。
*/
function flowDispatchGate(db, roomId, roleId) {
	const evaluation = evaluateGate(db, roomId, roleId);
	if (!evaluation.allowed) return evaluation;
	if (evaluation.announce === void 0) return { allowed: true };
	if (announcedBrokenRooms.has(roomId)) return { allowed: true };
	announcedBrokenRooms.add(roomId);
	return evaluation;
}
/** 闸门判定本体（不碰去重集合；`flowBypassNote` 与 `flowDispatchGate` 共用） */
function evaluateGate(db, roomId, roleId) {
	const row = loadRoomFlowRow(db, roomId);
	if (row === void 0 || row.flowGraph === "") return { allowed: true };
	const check = checkGraph(db, row.flowGraph);
	if (check.graph === null || check.issues.length > 0) return {
		allowed: true,
		announce: BROKEN_GRAPH_ANNOUNCE
	};
	const graph = check.graph;
	const run = parseFlowRun(row.flowRun);
	if (run === null || run.status === "ended") return { allowed: true };
	const node = currentNodeOf(graph, run);
	if (node === null) return {
		allowed: true,
		announce: RUN_GRAPH_MISMATCH_ANNOUNCE
	};
	if (node.roles.some((role) => role.roleId === roleId)) return { allowed: true };
	const room = loadDispatchRoom(db, roomId);
	const nameOf = (id) => room?.members.find((member) => member.roleId === id)?.name ?? id;
	const allowedNames = node.roles.map((role) => nameOf(role.roleId)).join("/");
	const index = graph.nodes.findIndex((entry) => entry.id === node.id);
	const groupName = row.teamName === null || row.teamName.trim() === "" ? "未命名任务组" : row.teamName.trim();
	return {
		allowed: false,
		reason: "flow-locked",
		summary: `流程锁定：当前节点「${nodeLabel(node)}」只派发 ${allowedNames === "" ? "（无角色）" : allowedNames}`,
		hint: "等本节点结算，或让 Lead 用 teamagents_flow_run decide/stop 推进流程；要自由派发先结束流程。",
		state: `当前第 ${index + 1}/${graph.nodes.length} 步 · ${nodeLabel(node)} · ${statusText(run.status)}；房间：${groupName}（流程任务组）`
	};
}
/**
* 用户/成员 **@ 直达** 的流程锁定提示（§5 末条 / 设计 §34.5-9）：@ 不受闸门限制，但
* 当闸门**本会拒绝**时落一条 system note，便于回溯「这条消息绕过了流程节点」。
* 只读、无去重（每次 @ 都值得记一笔）；放行时返回 null。
*/
function flowBypassNote(db, roomId, roleId) {
	const evaluation = evaluateGate(db, roomId, roleId);
	if (evaluation.allowed) return null;
	return `用户直呼（流程锁定中）：${evaluation.summary.replace(/^流程锁定：/, "")}；本次按用户消息直接投递，不推进流程。`;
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
/** 名册段：每成员一行「名：一行描述」（v1.14：会话策略已移除，不再有单任务标注） */
function rosterLines(members) {
	if (members.length === 0) return ["（名册为空）"];
	return members.map((member) => `- ${member.name}：${member.description === "" ? "（无描述）" : member.description}`);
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
/** 流程结束原因的中文标签（Lead 流程段用；未知值原样返回） */
function endReasonLabel(reason) {
	switch (reason) {
		case "end-node": return "到达结束节点";
		case "stopped": return "手动停止";
		case "broken-graph": return "流程图损坏";
		default: return reason ?? "未知";
	}
}
/**
* 流程任务组的 Lead 编排协议（静态段，§40）：替代普通组的「自己答还是派成员」——
* 流程组的执行必须走流程节点，Lead 负责 start / 等待结算 / decide，不允许自己实现任务绕过流程。
*/
function flowLeadProtocol(flow) {
	const view = flow.view;
	const nodeList = view.nodeOrder.length === 0 ? "（空）" : view.nodeOrder.map((node, index) => `${index + 1}. ${node.title}`).join(" → ");
	const lines = [
		"流程任务组 · 编排协议：",
		`- 本房间是流程任务组${view.groupName === "" ? "" : `「${view.groupName}」`}（${view.nodeCount} 节点）：${nodeList}`,
		"- 流程由你启动：收到需要执行的任务后，第一件事是调用 teamagents_flow_run({action:'start', task})（task 用 1–500 字描述这一轮目标，不必先读完仓库）；启动前不要自己设计/实现，也不要用原生 subagent 绕过流程。",
		"- 流程启动后，当前节点绑定的角色由 Host 按并发上限自动派发开工：你负责编排与验收——等待成员结算通知；需要时用 teamagents_flow_run({action:\"status\"}) 看本步提示词与成员产出；多出口节点用 teamagents_flow_run({action:\"decide\", branch}) 选分支。",
		"- 成员派发/执行失败或对账发现失联时，流程会暂停并给出原因（不再静默跳过节点）；先看清 pauseReason 与失败角色，修正根因后可用 teamagents_flow_run({action:\"retry\"}) 只重派失败/未完成角色（不新建 run、不增加步数）；结构损坏（pauseKind=graph）只能 stop 后重新 start。",
		"- 流程运行中不要自己实现任务，不要用原生 subagent / 直接改文件替代节点角色，也不要用 teamagents_dispatch 绕过节点自由派发（流程锁只允许当前节点角色）。",
		"- 流程故障 / 角色配置错误时：停止并报告，请求用户决定；不要为修流程自动修改共享角色、分组或流程图配置（已开房间使用开房快照，改共享配置不会回溯本房间，需要新开房间）。",
		"- 只有纯对话问题（状态/配置/闲聊）可以直接回答；需要动手执行的任务必须走流程节点。需要汇报进展或澄清用 teamagents_post({content})；成员完成会以原生结算通知回到你这里；用户 @成员 的消息会直接转投给该成员处理，不需要你中转。"
	];
	if (!view.graphOk) lines.push(`- 注意：流程图当前不合法（${view.graphError ?? "校验未通过"}）；先修图（teamagents_flow validate）再 start，不要绕开流程自己实现任务。`);
	return lines;
}
/**
* 流程运行态段（动态段，§40）：lead-scope 以 systemPrompt.section 的 text provider 注册，
* 每次装配 system prompt 时重算——流程未开始时明确要求先 flow_run start，运行中给出当前
* 节点与下一步（等结算 / decide），已结束时提示下一轮再 start。
*/
function renderLeadFlowSection(flow) {
	const view = flow.view;
	const lines = ["[流程运行态 · Host 注入]"];
	if (!view.graphOk) {
		lines.push(`流程图当前不合法：${view.graphError ?? "校验未通过"}`);
		lines.push("下一步：先用 teamagents_flow validate / 编辑修好图，再调用 teamagents_flow_run({action:\"start\", task}) 启动；不要绕过流程自己实现任务。");
		return lines.join("\n");
	}
	if (view.startedAt === null) {
		lines.push("流程状态：未开始（当前没有进行中的 run）。");
		lines.push("下一步：收到需要执行的任务时，先调用 teamagents_flow_run({action:\"start\", task}) 启动这一轮；启动前不要自己实现任务，也不要用 subagent 或 teamagents_dispatch 绕过流程。");
		return lines.join("\n");
	}
	if (view.nodeStatus === "ended" || view.endReason !== null) {
		lines.push(`流程状态：已结束（${endReasonLabel(view.endReason)}）；上一轮任务：${view.task === "" ? "未命名" : view.task}。`);
		lines.push("下一步：需要跑下一轮时先调用 teamagents_flow_run({action:\"start\", task})；本轮结果可直接向用户汇报。");
		return lines.join("\n");
	}
	const title = view.nodeTitle ?? view.nodeId ?? "（未进入节点）";
	lines.push(`当前节点：第 ${view.nodeIndex}/${view.nodeCount} 步 · ${title}（${flowStatusLabel(view.nodeStatus)}）`);
	if (view.task !== "") lines.push(`本轮任务：${view.task}`);
	if (view.pauseReason !== null) lines.push(`暂停原因：${view.pauseReason}`);
	if (view.nodeStatus === "waiting_branch") {
		const exits = flow.exits.length === 0 ? "（无）" : flow.exits.map(exitLineOf).join(" · ");
		lines.push(`出口：${exits}`);
		lines.push("下一步：读本步提示词、成员产出与各出口说明，调用 teamagents_flow_run({action:\"decide\", branch, reason?}) 选择分支；不要自己实现任务。");
	} else if (view.nodeStatus === "paused") lines.push(flow.retryable ? "下一步：流程因成员失败/失联已暂停（看上面的暂停原因）；先修根因（如角色 preset、限流），再调用 teamagents_flow_run({action:\"retry\"}) 重派失败/未完成角色；不要为修流程自动修改共享角色/分组/流程图配置。也可 stop 收尾。" : "下一步：流程已暂停（看上面的暂停原因）；修正或结束后用 teamagents_flow_run({action:\"stop\"}) 收尾再 start。");
	else lines.push("下一步：等待节点成员结算（完成通知会回到你这里）；需要本步提示词/成员产出/出口时用 teamagents_flow_run({action:\"status\"}) 查看；不要自己实现任务、不要绕过节点派发。");
	return lines.join("\n");
}
/**
* Lead 章程全文：身份声明 + 名册 + 派发协议 + 状态恢复通道 + 原生能力声明。
* §6.1 要点全部落进文本：room_context/roster 是状态恢复通道、上下文被压缩后先调
* room_context 恢复现场、你仍有全部原生能力。
* §40（v1.15.3）：传入 `flow`（流程任务组）时用「流程任务组 · 编排协议」替代普通组的
* 「自己答还是派成员」派发协议，并把结尾的「引导不是约束」改为流程任务的硬约束；
* 不传 `flow` 时输出与升级前逐字一致（普通组/旧房间零变化）。
*/
function renderLeadCharter(room, members, flow) {
	const scratchDir = scratchDirOf(room);
	const lines = [
		"[TeamAgents Lead 章程 · Host 注入]",
		`你是群聊「${roomTitle(room.teamName)}」的 Lead（群主）：本会话就是这间房间，用户在原生输入框发言；你既是主答，也是这支角色团队的编排者。`,
		"",
		"群成员名册（开启时快照，群内人格稳定；@ 提及按名匹配）：",
		...rosterLines(members),
		`（共 ${members.length} 名成员；成员在首次被派发或首次被 @ 时才入群——未入群前成员栏显示「未激活」，reset_team 清理后显示「已重置（还未激活）」；期间用户消息由你正常应答。）`
	];
	if (scratchDir !== null) lines.push("", `本会话临时目录（全群共享，产物与中间文件都放这里）：${scratchDir}`, "- 成员的会话在任务之间保持可复用：同一成员可以反复派发（修问题、补测），上下文不丢；需要换新会话时由你或用户显式重置团队。");
	const teamPrompt = teamPromptOf(room);
	if (teamPrompt !== null) lines.push("", "团队约定（分组级 · Host 注入）：", teamPrompt);
	lines.push("");
	if (flow === void 0) lines.push("派发协议：", "- 收到用户任务先判断「自己答」还是「派成员」：直接对话的问题就自己答；需要角色专属视角、并行推进或大量独立工作时派给成员。", "- 用 teamagents_dispatch({role, task, context?}) 派发或追加任务；首次派发会把该成员拉起入群（惰性创建，不占闲余量）。", "- 派发后在群里用 teamagents_post({content}) 汇报进度、澄清、汇总或收尾；成员完成会以原生结算通知回到你这里，由你决定下一步。", "- 用户 @成员 的消息会直接转投给该成员处理，不需要你中转；无 @ 与 @Lead 的消息由你应答。");
	else lines.push(...flowLeadProtocol(flow));
	lines.push("", "状态恢复通道（你的外部记忆，比你的上下文更持久）：", "- teamagents_roster：名册 + 各成员状态 + 每人最近一条消息摘要。", "- teamagents_room_context({limit?})：最近 N 条群消息。", "- 你的上下文被压缩后，先调 teamagents_room_context 恢复现场，再继续编排。", "");
	if (flow === void 0) lines.push("你仍有全部原生能力：subagent、send_message、工具调用、文件读写照旧可用；TeamAgents 的派发协议是引导不是约束。");
	else lines.push("你仍有全部原生能力：subagent、send_message、工具调用、文件读写照旧可用；但在流程任务组里，执行类任务必须通过流程节点角色完成（先 start 流程），不要把「派发是引导不是约束」当作绕过流程自己干的理由。");
	return lines.join("\n");
}
/** 出口单行（§6.5）：`pass → 代码审查（默认，「测试通过且无 Critical」）` */
function exitLineOf(exit) {
	const notes = [];
	if (exit.isDefault) notes.push("默认");
	if (exit.description !== null) notes.push(`「${exit.description}」`);
	return `${exit.key} → ${exit.toTitle}${notes.length === 0 ? "" : `（${notes.join("，")}）`}`;
}
/**
* 「流程位置」段（M28-3 / §6.5）：仅 flow 房间且有 run 时注入（`flowPosition` 为 null = 零注入）。
* 格式照开发案 §6.5 的示例；数据全部来自 `FlowPosition`（flow.ts 的只读投影），
* 本文件不重算图、不读库。
*/
function flowPositionSection(flow) {
	const view = flow.view;
	const title = view.nodeTitle ?? view.nodeId ?? "（未知节点）";
	const roles = view.roles.length === 0 ? "（无）" : view.roles.map((role) => `${role.name === "" ? role.roleId : role.name}（${role.keepSession ? "保留会话" : "离开即重置"}）`).join("、");
	const exits = flow.exits.length === 0 ? "（本节点没有出口）" : flow.exits.map(exitLineOf).join(" · ");
	return [
		"## 流程位置",
		`当前节点：第 ${view.nodeIndex}/${view.nodeCount} 步 · ${title}（${flowStatusLabel(view.nodeStatus)}）`,
		`本步提示词：${view.nodePrompt === "" ? "（本节点未写提示词）" : view.nodePrompt}`,
		`本节点角色：${roles}`,
		`出口：${exits}`,
		"说明：完成本步后如实汇报即可；走哪条由 Lead 读提示词与你们的产出决定。"
	];
}
/**
* 成员章程全文（M3-1，设计 §7.1 模板逐段落地）：身份声明 / 职责原文 / 工作方式 /
* 名册（@ 交接用，渲染全房间成员，取 room.members）/ 交接规则 / 任务段 / 补充上下文
* （可选）。dispatch / 用户 @ / 成员 @ 拉起子代理时的首 prompt 就是这份全文（一次
* 模型调用完成入群+开工，D13）；任务段标题按触发源区分（dispatch=Lead 派发、
* 用户 @、成员 @ 交接），正文不变。
* M8 追加（§19.2 / §19.4 / D29–D31）：房间临时目录就绪时注入绝对路径段 +「收尾列出
* 产物路径」约定。v1.14：单任务成员语义行随会话策略一起删除。
* M28-3（§6.5）：`flow` 非空时在任务段之前注入「流程位置」段（flow 房间且有 run 才有值，
* 由 dispatch.ts 用 `flowPosition(db, roomId)` 算好传进来）。
*/
function renderMemberCharter(room, member, task, context, taskLabel = "Lead 派发的任务", flow) {
	const duty = member.prompt === "" ? "（角色未配置职责提示词）" : member.prompt;
	const scratchDir = scratchDirOf(room);
	const lines = [
		"[TeamAgents 成员章程 · Host 注入]",
		`你是群「${roomTitle(room.teamName)}」的成员 ${member.name}：${member.description === "" ? "（无身份描述）" : member.description}。`,
		`你的职责章程：${duty}`
	];
	const teamPrompt = teamPromptOf(room);
	if (teamPrompt !== null) lines.push("", "团队约定（分组级 · Host 注入）：", teamPrompt);
	lines.push("工作方式：独立上下文完成任务；你的最终回复会以你的名义进群展示给用户；", "需要澄清时给出具体问题而不是猜测。");
	lines.push("", "群成员名册（@ 交接用）：", ...rosterLines(room.members), "交接规则：任务完成即正常结束（Lead 会收到完成通知并决定下一步）；", "只有当你确知下一步该谁做时才用 teamagents_mention @ 他（含 @Lead）；", "不确定就收尾，不要为了交接而交接。");
	if (scratchDir !== null) lines.push("", `本会话临时目录（临时文件与中间产物写这里）：${scratchDir}`, "收尾时在回复末尾列出产物路径（每行一个绝对路径）；Lead 会把它们交给下游。");
	if (flow !== void 0) lines.push("", ...flowPositionSection(flow));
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
/** 零写入的不可用结论 */
function unavailable(reason) {
	return {
		status: "unavailable",
		correctedMembers: 0,
		correctedMemberNames: [],
		settledFlowMembers: 0,
		failedFlowMembers: 0,
		reason
	};
}
/** 零改动的成功结论（对账跑通、没有需要纠正的行） */
function nothingToDo() {
	return {
		status: "ok",
		correctedMembers: 0,
		correctedMemberNames: [],
		settledFlowMembers: 0,
		failedFlowMembers: 0,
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
function errorText$3(error) {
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
			reason: timedOut ? `宿主列举子会话超时（${timeoutMs}ms）` : cancelledByCaller ? "调用已取消，未做任何改动" : `宿主列举子会话失败：${errorText$3(error)}`
		};
	} finally {
		if (timer !== void 0) clearTimeout(timer);
		callerSignal?.removeEventListener("abort", onCallerAbort);
	}
}
/**
* 流程失败兜底（M28-3 / §6.6 → v1.16 / W1）：flow 房间 `flow_run.pending` 里**已经不再运行**
* （`ended` / 本次失联纠正为 `idle` / 其它非 running、非 not_started 状态）的成员按失败结算
* （`onMemberSettled(ok=false, kind='lost')`）——成员被外部中断 / 漏 `subagent/end` 事件时，
* 节点会永远等一个不会再来事件的成员；对账是这类卡死的唯一人工出口，且绝不把失败当成功推进。
* - `pending` 里没有可结算的成员 → 0（幂等，可重复调用）；
* - 调用方没注入推进能力（`ReconcileDeps.flow`）→ 0（不做半残推进，见该字段注释）；
* - 单条结算抛错只影响该条（引擎事务回滚），不拖垮同一房间的其它对账工作；
* - 还有其它 running 成员时，引擎只记录失败、不立即暂停；它们结算后按 W1 进入暂停。
* @returns `{ settled, failed }`（settled 保留为 0；failed 如实回报给工具的 failedFlowMembers）
*/
function settleFlowPending(deps, room, lostRoleIds) {
	const capability = deps.flow;
	if (capability === void 0) return {
		settled: 0,
		failed: 0
	};
	const db = deps.openDb();
	const run = readFlowState(db, room.sessionId);
	if (run === null || run.pending.length === 0) return {
		settled: 0,
		failed: 0
	};
	const settleable = new Set(room.members.filter((member) => member.memberStatus !== "running" && member.memberStatus !== "not_started").map((member) => member.roleId));
	const targets = run.pending.filter((roleId) => lostRoleIds.has(roleId) || settleable.has(roleId));
	if (targets.length === 0) return {
		settled: 0,
		failed: 0
	};
	const flowDeps = {
		db,
		now: () => deps.gen.now(),
		...capability
	};
	let failed = 0;
	for (const roleId of targets) try {
		onMemberSettled(flowDeps, {
			roomId: room.sessionId,
			roleId,
			ok: false,
			reason: "对账：成员失联/已结束",
			kind: "lost"
		});
		failed += 1;
	} catch {}
	return {
		settled: 0,
		failed
	};
}
/**
* 房间活性对账（M14 / D63，设计 §24.4）：一次 `listDescendants(roomId)` 后按强证据纠正
* 成员行与流水线闸门；不可用（服务缺失 / 超时 / 列举抛错 / 调用取消）返回 `unavailable`
* 且**零写入**。可重复调用（幂等）：非 running 行、已被纠正过的行、已暂停的流水线都不再动作。
*
* M28-3（§6.6）：成员行收口之后再做一次流程结算兜底（只读 `flow_run` + 引擎的结算钩子），
* 两者互不影响；都只在本次对账调用里发生。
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
	if (lostMembers.length === 0) {
		const flow = settleFlowPending(deps, room, /* @__PURE__ */ new Set());
		return {
			...nothingToDo(),
			settledFlowMembers: flow.settled,
			failedFlowMembers: flow.failed
		};
	}
	const outcome = db.transaction(() => {
		let correctedMembers = 0;
		const correctedMemberNames = [];
		const correctedRoleIds = [];
		for (const member of lostMembers) {
			if (!markMemberInactive(db, {
				roomId,
				roleId: member.roleId,
				childSessionId: member.childSessionId
			})) continue;
			correctedMembers += 1;
			correctedMemberNames.push(member.name);
			correctedRoleIds.push(member.roleId);
			postSystemMessage(db, roomId, `${member.name} 已失联（对账纠正）：按结束处理`, deps.gen);
		}
		return {
			correctedMembers,
			correctedMemberNames,
			correctedRoleIds
		};
	})();
	const flow = settleFlowPending(deps, loadDispatchRoom(db, roomId) ?? room, new Set(outcome.correctedRoleIds));
	return {
		status: "ok",
		correctedMembers: outcome.correctedMembers,
		correctedMemberNames: outcome.correctedMemberNames,
		settledFlowMembers: flow.settled,
		failedFlowMembers: flow.failed,
		reason: ""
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
	const gate = flowDispatchGate(db, room.sessionId, member.roleId);
	if (!gate.allowed) throw new DispatchError("flow-locked", input.sessionId, gate.summary, gate.hint, gate.state);
	if (gate.announce !== void 0) try {
		postSystemMessage(db, room.sessionId, gate.announce, deps.gen);
	} catch {}
	if (member.memberStatus === "running") {
		const refreshed = await refreshRunningMember(db, input.sessionId, member, deliveryDepsOf(deps), input.signal);
		if (refreshed.memberStatus === "running") throw new DispatchError("member-running", input.sessionId, `成员 ${member.name} 当前正在执行任务`, "等待它的完成通知（任务结束后状态回空闲并在群里提示）或稍后重试；期间可先派发其他成员或自己推进。", rosterState(room));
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
		channel: "internal",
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
		seq: receipt.seq ?? 0,
		...writeScopeNotice === void 0 ? {} : { writeScopeNotice }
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
* 成员投递矩阵（M4 三处共用；§9.4 统一视图）：
* - 会话跨任务复用（v1.14 会话策略已移除）：子会话在群且状态可续投（idle / running / error）→
*   复用 `subagents.prompt`（delivery:'queue'；running 成员本轮忙，queue 天然排到它下一回合；
*   error 可重试→running）；not_started / reset / ended → `startActivation` 拉起
*   （ended/reset 重拉 = 新 childId 覆盖），首 prompt = 成员章程 + 任务。
* - 退场只由用户动作触发（停止 / 重置团队），届时 child 被清；下一次派发自然新开会话。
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
	if (delivery.channel === "user") try {
		const note = flowBypassNote(db, room.sessionId, member.roleId);
		if (note !== null) postSystemMessage(db, room.sessionId, note, deps.gen);
	} catch {}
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
		text: renderMemberCharter(room, member, delivery.spawnTask, delivery.spawnContext, delivery.spawnTaskLabel, flowPosition(db, room.sessionId) ?? void 0)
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
* （completed / 对账都回 idle → 复用 prompt；只有 ended/reset 才拉起新子会话——停止 / 重置团队）。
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
* 成员停止/重置团队清空名册后，旧名字仍留在 catalog 里。只按名册判重会让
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
	return new DispatchError("subagent-failed", sessionId, `向成员 ${member.name} 投递任务失败：${errorText$2(error)}`, "稍后重试；若持续失败，用 teamagents_roster 查看成员状态。子会话可能已失效：在群里 @ 该成员触发重新拉起，或等其置「已结束」后重新派发（ended 会重拉新子会话）；房间尚未锁定时也可 disable 后重新 enable 重建名册。", "请求未被处理，成员状态未改动。");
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
	const entries = room.members.map((member) => `${member.name}（${memberStatusText$2(member.memberStatus)}）`).join("、");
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
* member_status 的中文标签（state 段可读性；与 interrupt.ts/mention.ts 同口径）。
* v1.14 / D80 收口：会话策略已移除，`ended` 统一叫「已结束」。
*/
function memberStatusText$2(status) {
	switch (status) {
		case "not_started": return "未激活";
		case "reset": return "已重置（还未激活）";
		case "running": return "工作中";
		case "idle": return "空闲";
		case "ended": return "已结束";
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
/** preset 展示文案（空串 = 继承 Lead，避免输出中留下难以理解的空值） */
function presetLabel(value) {
	return value === "" ? "（继承 Lead）" : value;
}
/** 递归键排序的稳定 JSON（快照图与实时图语义比较；键顺序不同不算改动） */
function stableJson(value) {
	if (Array.isArray(value)) return `[${value.map((entry) => stableJson(entry)).join(",")}]`;
	if (value !== null && typeof value === "object") {
		const record = value;
		return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`).join(",")}}`;
	}
	return JSON.stringify(value) ?? "null";
}
/**
* 房间配置提示（W2，只读、best-effort）：
* 1. 名册快照 `agentPreset` 与角色库当前值不一致 → 说明修改不回溯本房间、需新开房间；
* 2. 流程快照与团队当前流程图不一致 → 同上；
* 3. 宿主暴露了 preset 清单时，对名册快照里的 `agentPreset` 做存在性/可部署性检查。
* 不抛错之外的副作用；调用方可再包一层容错（提示失败不应阻塞 enable/start/status）。
*/
function roomConfigWarnings(db, roomId, catalog) {
	const row = loadRoomFlowRow(db, roomId);
	if (row === void 0) return [];
	const room = loadDispatchRoom(db, roomId);
	if (room === void 0) return [];
	const liveRoles = new Map(listRoles(db).map((role) => [role.id, role]));
	const warnings = [];
	for (const member of room.members) {
		const live = liveRoles.get(member.roleId);
		if (live === void 0) {
			warnings.push(`本房间名册使用开房快照：角色「${member.name}」在角色库中已不存在；修改角色库不会影响本房间，需要新开房间重建名册快照。`);
			continue;
		}
		if (member.agentPreset !== live.agentPreset) warnings.push(`本房间名册使用开房快照：角色「${member.name}」的快照 agentPreset=${presetLabel(member.agentPreset)} 与角色库当前值 agentPreset=${presetLabel(live.agentPreset)} 不一致；修改角色库不会影响本房间，需要新开房间（disable 后再 enable 会重建名册快照）。`);
	}
	if (row.flowGraph !== "") {
		const snapshot = parseFlowGraph(row.flowGraph);
		if (row.teamId === null) warnings.push("本房间带流程快照但没有所属任务组记录；修改团队配置不会影响本房间，需要新开房间重建快照。");
		else {
			const team = getTeam(db, row.teamId);
			if (team === void 0) warnings.push(`本房间流程图使用开房快照，但所属任务组 ${row.teamId} 已不存在；修改/重建团队不会影响本房间，需要新开房间重建快照。`);
			else if (team.kind !== "flow" || team.graph === null) warnings.push(`本房间流程图使用开房快照，但团队「${team.name}」当前没有可用的流程图；修改流程图不会影响本房间，需要新开房间重建快照。`);
			else if (snapshot !== null && stableJson(snapshot) !== stableJson(team.graph)) warnings.push(`本房间流程图使用开房快照，与团队「${team.name}」当前流程图不一致；修改流程图不会影响本房间，需要新开房间重建快照。`);
		}
	}
	if (catalog !== null && catalog !== void 0 && catalog.available === true) {
		const byId = new Map(catalog.presets.map((entry) => [entry.id, entry]));
		for (const member of room.members) {
			if (member.agentPreset === "") continue;
			const entry = byId.get(member.agentPreset);
			if (entry === void 0) {
				warnings.push(`角色「${member.name}」绑定的 Agent preset「${member.agentPreset}」在当前 DSH 中不存在；该角色派发会失败。请修正角色配置后新开房间（修改角色库不影响本房间），或修复 preset 后重启 DSH 再试。`);
				continue;
			}
			if (typeof entry.broken === "string" && entry.broken.trim() !== "") warnings.push(`角色「${member.name}」绑定的 Agent preset「${member.agentPreset}」当前不可部署（${entry.broken.trim()}）；该角色派发会失败。请修复 preset 后重启 DSH，并在配置页确认后新开房间。`);
		}
	}
	return warnings;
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
	if (!STOPPABLE_STATUSES.has(member.memberStatus) || member.childSessionId === null) throw new InterruptError("member-not-stoppable", `成员 ${member.name} 当前状态是「${memberStatusText$1(member.memberStatus)}」，不可停止`, "只有「工作中」或「出错」的成员可停止；「未激活」成员尚未拉起，空闲成员无需停止。", roomState$1(room));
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
	const entries = room.members.map((member) => `${member.name}（${memberStatusText$1(member.memberStatus)}）`).join("、");
	return `当前名册共 ${room.members.length} 名成员：${entries}。`;
}
/**
* member_status 的中文标签（state 段可读性；与 dispatch.ts/mention.ts 同口径）。
* v1.14 / D80 收口：会话策略已移除，`ended` 统一叫「已结束」。
*/
function memberStatusText$1(status) {
	switch (status) {
		case "not_started": return "未激活";
		case "reset": return "已重置（还未激活）";
		case "running": return "工作中";
		case "idle": return "空闲";
		case "ended": return "已结束";
		case "error": return "出错";
		default: return status;
	}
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
			signal: signal ?? new AbortController().signal,
			channel: "user"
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
/** 流程运行态段名（仅流程任务组；`text` 是 provider，每次装配重算） */
var LEAD_FLOW_SECTION_NAME = "teamagents:lead-flow";
/**
* 读房间最新流程态（§40；每次装配 system prompt 时调用）：普通组、DB 异常、图快照读不出
* 一律返回 undefined（章程渲染绝不能让 prompt 装配失败）。运行态类型由 flowSnapshot 的
* flow 分支保证；exits 由 flowPosition 补目标节点标题（未进入节点时为空）。
*/
function readLeadFlow(sessionId, deps) {
	try {
		const db = deps.route.openDb();
		const view = flowSnapshot(db, sessionId);
		if (view.kind !== "flow") return void 0;
		const position = flowPosition(db, sessionId);
		const run = readFlowState(db, sessionId);
		return {
			view,
			exits: position?.exits ?? [],
			retryable: run?.pauseKind === "member-failure" || run?.pauseKind === "lost-members"
		};
	} catch {
		return;
	}
}
/**
* 把章程段与 pre-step @ 路由挂到 live Agent（设计 §6.1：同 disposer 生命周期）。
* @returns disposer（dispose 章程段 + 摘 pre-step 监听器）
*/
function attachLeadScope(agent, room, deps) {
	const router = createPreStepRouter(deps.route);
	const flowAtAttach = readLeadFlow(room.sessionId, deps);
	const sectionOrder = agent.ctx.systemPrompt.getSectionOrder("TEAM_POLICY");
	const disposeSection = agent.ctx.effect(() => agent.ctx.systemPrompt.section({
		name: CHARTER_SECTION_NAME,
		order: sectionOrder,
		text: renderLeadCharter(room, room.members, flowAtAttach)
	}));
	let disposeFlowSection;
	if (typeof room.flowGraph === "string" && room.flowGraph !== "") disposeFlowSection = agent.ctx.effect(() => agent.ctx.systemPrompt.section({
		name: LEAD_FLOW_SECTION_NAME,
		order: sectionOrder + 1,
		text: () => {
			const flow = readLeadFlow(room.sessionId, deps);
			return flow === void 0 ? "[流程运行态 · Host 注入]\n流程状态暂时读不到；先调用 teamagents_flow_run({action:\"status\"}) 确认当前节点再行动。" : renderLeadFlowSection(flow);
		}
	}));
	const disposePreStep = agent.ctx.on("agent/pre-step", router);
	return () => {
		disposeSection();
		disposeFlowSection?.();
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
* subagent/end → 状态机收口（§4.3）：completed → **idle** + system（会话保留，可继续复用）；
* aborted → ended（M4 复用，无系统消息）；error/max-tokens/refusal/未知 →
* error + system（含结束原因标签；详细错误摘要由 M2-2 的 turn/end(error) 投影消息承载）。
*
* 幂等与终态守卫：`idle` 重复 end 只认第一次；**`ended` 是「已停止 / 已结束」的终态**——同一
* child 迟到/重复的 completed 一律 ignored，绝不把已结束成员翻回 idle（否则下一次派发会复用
* 本应作废的旧会话）。
* @returns updated / ignored（反查未命中=非本插件子代理、形态异常、状态未变或已结束）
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
		insertSystemMessage(db, member.roomId, `${member.name} 已完成当前任务`, ts);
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
* 成员的压缩播报建议句（M12 / D58）：成员会话跨任务复用，压缩会损失细节且 preset/技能面
* 在拉起时装配（后续更新不感知）——提示 Lead/用户用团队重置（teamagents_reset_team）换新会话。
* 该提示对全体成员成立（v1.14 会话策略已移除）；Lead 不追加（它没有成员会话）。
* 用「；」并入同一行而不是 `\n` 另起一行：system 气泡是居中 pill（.ta-bubble-system 无
* pre-wrap），`\n` 会塌成空格，且完整后缀里已有「上下文已压缩」不宜重复。
*/
var COMPACTION_REBUILD_HINT = "建议重置团队（teamagents_reset_team）换新会话以重装章程与技能面";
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
			channel: "member",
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
	const entries = room.members.map((member) => `${member.name}（${memberStatusText(member.memberStatus)}）`).join("、");
	return `当前名册共 ${room.members.length} 名成员：${entries}。`;
}
/**
* member_status 的中文标签（state 段可读性；与 dispatch.ts/interrupt.ts 同口径）。
* v1.14 / D80 收口：会话策略已移除，`ended` 统一叫「已结束」。
*/
function memberStatusText(status) {
	switch (status) {
		case "not_started": return "未激活";
		case "reset": return "已重置（还未激活）";
		case "running": return "工作中";
		case "idle": return "空闲";
		case "ended": return "已结束";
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
		flowRunTool(deps),
		mentionTool(deps),
		resetTeamTool(deps),
		reconcileTool(deps)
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
/** 流程工具的五个动作（参数 enum 与 execute 的校验共用同一份；retry = v1.16 / W1） */
var FLOW_ACTIONS = [
	"status",
	"start",
	"decide",
	"stop",
	"retry"
];
/**
* §6.2 的错误码全集（引擎 FlowError 的 10 个码；`interrupt-unavailable` / `interrupt-failed`
* 由本层预检/兜底产出，其余直接来自 {@link FlowError}）。
* `branch-unknown` 仍在枚举里（§6.2 全集，schema 对内对外一致），但**实际不产出**：
* 未知/空分支按契约走默认出口并给 `note`，不报错。
*/
var FLOW_ERROR_CODES = [
	"room-not-enabled",
	"not-flow-room",
	"graph-invalid",
	"run-active",
	"run-idle",
	"task-required",
	"run-not-waiting",
	"branch-unknown",
	"retry-unavailable",
	"interrupt-unavailable",
	"interrupt-failed"
];
/**
* 流程引擎的依赖组装（M28-3 / §6.2）：库 + 时钟 + 派发 + 中断，全部走既有实现——
* 派发复用 `teamagents_dispatch` 同一条投递矩阵（dispatchToMember → deliverToMember），
* 中断复用成员栏「停止」同一条通道（interrupt.ts）。
* @param onInterruptFailure 中断失败（通道缺失 / 同步抛错）的记录点：引擎自己会吞掉这些错误
*   （只落一条播报、不改控制流），工具层要在动作结束后如实回报 `interrupt-*`，所以留这个钩子。
*/
function flowDepsOf$1(db, deps, onInterruptFailure) {
	return {
		db,
		now: () => deps.gen.now(),
		dispatch: (input) => dispatchToMember(db, {
			sessionId: input.roomId,
			role: input.roleName,
			task: input.task,
			parent: deps.leadAgentOf?.(input.roomId)
		}, dispatchDepsOf(deps)).then(() => void 0),
		interrupt: (input) => {
			if (typeof deps.subagents?.interrupt !== "function") {
				const error = /* @__PURE__ */ new Error("宿主 subagents 未提供 interrupt（读不到/发不出中断）");
				onInterruptFailure?.({
					code: "interrupt-unavailable",
					error
				});
				throw error;
			}
			try {
				interruptMember(db, {
					sessionId: input.roomId,
					roleId: input.roleId
				}, {
					gen: deps.gen,
					subagents: deps.subagents
				});
			} catch (error) {
				if (error instanceof InterruptError && error.code !== "interrupt-failed") return;
				onInterruptFailure?.({
					code: "interrupt-failed",
					error
				});
				throw error;
			}
		}
	};
}
/** 当前房间的流程运行态（status 动作；未开启 / 普通组各自三段式回执） */
function flowStatusOf(db, sessionId, action) {
	const row = loadRoomFlowRow(db, sessionId);
	if (row === void 0) return {
		ok: false,
		action,
		error: {
			code: "room-not-enabled",
			summary: `会话 ${sessionId} 未开启 TeamAgents 群聊`,
			hint: `流程只能在已开启的房间上运行；先开启群聊（流程任务组或手选角色都可以），再 GET /teamagents/sessions/${sessionId} 确认状态。`,
			state: `会话 ${sessionId} 没有房间行（未开启）。`
		}
	};
	if (row.flowGraph === "") return {
		ok: false,
		action,
		error: {
			code: "not-flow-room",
			summary: "本房间是普通任务组，没有流程图",
			hint: "流程操作只对流程任务组（按 flow 组开房）可用；普通任务组直接 teamagents_dispatch 派发即可。",
			state: `房间 ${sessionId} 的流程快照为空（普通任务组）。`
		}
	};
	return {
		ok: true,
		action,
		flow: flowSnapshot(db, sessionId)
	};
}
/** FlowError → 失败回执（引擎三段式原样搬过来，不改文案） */
function flowFailureOf(action, error) {
	const parts = describeFlowError(error);
	return {
		ok: false,
		action,
		error: {
			code: error.code,
			summary: parts.summary,
			hint: parts.hint,
			state: parts.state
		}
	};
}
/** 本层预检/兜底的三段式失败回执（code 走 §6.2 的固定枚举） */
function flowFailureCode(action, code, summary, hint, state) {
	return {
		ok: false,
		action,
		error: {
			code,
			summary,
			hint,
			state
		}
	};
}
/** 回执成功分支：把引擎快照里的 `note` 提到回执顶层（§6.2：decide 走默认出口时的一句说明） */
function flowRunSuccess(action, snapshot, warnings) {
	const { note, ...flow } = snapshot;
	const receipt = note === void 0 ? {
		ok: true,
		action,
		flow
	} : {
		ok: true,
		action,
		flow,
		note
	};
	return warnings === void 0 || warnings.length === 0 ? receipt : {
		...receipt,
		warnings
	};
}
/**
* 房间配置提示（W2）：preset 清单 best-effort 读取 + 快照差异；任何一步失败都不阻塞流程动作
* （清单缺失/读取失败时仍给出快照差异提示，preset 存在性检查跳过）。
*/
async function flowWarningsOf(db, sessionId, deps) {
	try {
		let catalog;
		if (deps.listPresets !== void 0) try {
			catalog = await deps.listPresets();
		} catch {
			catalog = void 0;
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
function flowRunTool(deps) {
	return {
		name: "teamagents_flow_run",
		description: "流程运行（仅流程任务组房间，Lead 专用）：status 看当前走到第几步/本步提示词/出口/各角色产出；start 开一轮（task = 本轮任务描述，1–500 字）；decide 在「等待分支」时选出口（branch 传出口的分支键或显示文案，未知/空会自动走默认出口并在 note 里说明）；stop 结束这一轮（在跑成员会被中断、未保留的会话被重置）；retry 在成员失败/对账失联导致的暂停后重派失败/未完成角色（不新建 run、不增加步数；结构损坏请 stop 后重新 start）。节点结算由成员完成事件自动推进（出边只有 1 条时自动走）；成员失败会让流程暂停并给出原因，不再静默跳过。用法：action 选 status/start/decide/stop/retry；start 带 task，decide 带 branch（reason 可选，只落群内播报）。",
		parameters: {
			type: "object",
			properties: {
				action: {
					type: "string",
					enum: [...FLOW_ACTIONS],
					description: "动作：status 查看 / start 开始 / decide 选分支 / stop 结束 / retry 重派失败或未完成角色"
				},
				task: {
					type: "string",
					description: "start 必填：本轮任务描述（1–500 字，一句话说明这一轮要完成什么）；它也是状态条与结束播报里的任务名"
				},
				branch: {
					type: "string",
					description: "decide 必填：要走的出口（当前节点的分支键或显示文案，status 回执的 branches 里可查）。未知/空 → 自动走默认出口，回执带 note 说明，不报错"
				},
				reason: {
					type: "string",
					description: "decide 可选：选择这条分支的原因（≤200 字，只落一条群内播报，不进运行态）"
				}
			},
			required: ["action"],
			additionalProperties: false
		},
		output: {
			schema: {
				type: "object",
				properties: {
					ok: {
						type: "boolean",
						description: "true = 动作已生效；false = 未生效（看 error 的三段式）"
					},
					action: {
						type: "string",
						enum: [...FLOW_ACTIONS]
					},
					flow: {
						type: "object",
						description: "房间流程视图（§6.4）：{kind:\"plain\"} 或 {kind:\"flow\", groupName, graphOk, graphError, nodeId, nodeTitle, nodeIndex, nodeCount, nodeStatus, nodeStartedAt, startedAt, endedAt, endReason, nodePrompt, roles:[{roleId,name,keepSession,memberStatus}], branches:[{key,label,description,isDefault}], outputs:[{roleName,content,ts}], nodeOrder:[{id,title}], visitCounts, loopCount, pending, task}"
					},
					note: {
						type: "string",
						description: "decide 走到默认出口时的一句说明（未知/空分支不报错）"
					},
					warnings: {
						type: "array",
						items: { type: "string" },
						description: "W2 配置预检提示（开房快照与当前角色/流程图不一致、角色绑定的 Agent preset 不存在/不可部署）；不阻塞动作，需要用户决定是否新开房间/修复 preset"
					},
					error: {
						type: "object",
						properties: {
							code: {
								type: "string",
								enum: [...FLOW_ERROR_CODES],
								description: "§6.2 错误码"
							},
							summary: {
								type: "string",
								description: "错在哪"
							},
							hint: {
								type: "string",
								description: "正确姿势"
							},
							state: {
								type: "string",
								description: "当前状态（房间/流程/图）"
							}
						},
						required: [
							"code",
							"summary",
							"hint",
							"state"
						],
						additionalProperties: false
					}
				},
				required: ["ok"],
				additionalProperties: false
			},
			render: (_args, value) => textResult(value)
		},
		async execute(args, exec) {
			const sessionId = leadSessionIdOf(exec);
			const input = args ?? {};
			const action = input.action;
			if (!FLOW_ACTIONS.includes(action)) toolError(`未知 action ${typeof action === "string" ? `「${action}」` : JSON.stringify(action) ?? "（未传）"}（可用：${FLOW_ACTIONS.join("、")}）。`, "action 选 status / start / decide / stop / retry：status 无参数；start 带 task；decide 带 branch（reason 可选）；stop / retry 无参数。", `会话 ${sessionId} 的流程状态未改动。`);
			const verb = action;
			const db = openOrExplain(deps);
			try {
				if (verb === "status") {
					const receipt = flowStatusOf(db, sessionId, verb);
					if (!receipt.ok) return jsonSafe(receipt);
					const warnings = await flowWarningsOf(db, sessionId, deps);
					return jsonSafe(warnings.length === 0 ? receipt : {
						...receipt,
						warnings
					});
				}
				if (verb === "start") {
					const task = typeof input.task === "string" ? input.task.trim() : "";
					if (task.length > 500) return jsonSafe(flowFailureCode(verb, "task-required", `task 过长（${task.length} 字，上限 500）`, "task 是一句话的任务描述（它也是状态条与结束播报里的任务名）；更长的材料落成文件后在 task 里给路径。", "请求未被处理，流程未开始。"));
					return jsonSafe(flowRunSuccess(verb, startFlow(flowDepsOf$1(db, deps), {
						roomId: sessionId,
						task
					}), await flowWarningsOf(db, sessionId, deps)));
				}
				if (verb === "decide") {
					const branch = typeof input.branch === "string" ? input.branch : "";
					const reason = typeof input.reason === "string" ? input.reason.trim().slice(0, 200) : "";
					return jsonSafe(flowRunSuccess(verb, decideFlow(flowDepsOf$1(db, deps), {
						roomId: sessionId,
						branch,
						reason
					})));
				}
				if (verb === "retry") return jsonSafe(flowRunSuccess(verb, retryFlow(flowDepsOf$1(db, deps), { roomId: sessionId }), await flowWarningsOf(db, sessionId, deps)));
				const precheck = flowStatusOf(db, sessionId, verb);
				if (!precheck.ok) return jsonSafe(precheck);
				const run = readFlowState(db, sessionId);
				const pending = run === null || run.status === "ended" ? 0 : run.pending.length;
				if (pending > 0 && typeof deps.subagents?.interrupt !== "function") return jsonSafe(flowFailureCode(verb, "interrupt-unavailable", "停止流程需要中断在跑成员，但当前宿主组合没有 subagents.interrupt", "重启 DSH（正常组合由插件 inject 声明保证 subagents 服务在位）；或先等成员自然结束再 stop。", `流程还有 ${pending} 名成员待结算，需要中断通道；请求未被处理，流程状态未改动。`));
				let interruptFailure;
				const snapshot = stopFlow(flowDepsOf$1(db, deps, (failure) => {
					interruptFailure ??= failure;
				}), { roomId: sessionId });
				if (interruptFailure !== void 0) {
					const detail = interruptFailure.error instanceof InterruptError ? interruptFailure.error.summary : interruptFailure.error instanceof Error ? interruptFailure.error.message : String(interruptFailure.error);
					return jsonSafe(flowFailureCode(verb, interruptFailure.code, `流程已停止，但中断成员失败：${detail}`, "流程状态已经收口（不会再推进），失败成员的子会话可能仍在运行——用成员栏「停止」逐个结束，或等它自然结束。", "流程已结束（endReason=stopped）；中断失败的成员见群内播报。"));
				}
				return jsonSafe(flowRunSuccess(verb, snapshot));
			} catch (error) {
				if (error instanceof FlowError) return jsonSafe(flowFailureOf(verb, error));
				adaptError(error);
			}
		}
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
function resetTeamTool(deps) {
	return {
		name: "teamagents_reset_team",
		description: "重置团队（阶段边界）：把每个已激活过的成员的子会话簿记清空——状态回「已重置（还未激活）」、下一轮 @/派发拉起全新子代理；在跑的会被中断。名册、群聊历史与产物目录不动。用法：无参数。",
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
						description: "被重置的成员数（已激活过的成员）"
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
				return jsonSafe(resetTeam(openOrExplain(deps), sessionId, {
					gen: deps.gen,
					subagents: deps.subagents
				}));
			} catch (error) {
				adaptError(error);
			}
		}
	};
}
/**
* 对账工具的一段人话结论（M14 / D63）：ok 说清纠正了什么 / 没有可纠正的；unavailable
* 说清为什么 + 状态保持原样（不假装成功、也不把不可用升级成工具错误）。
* M28-3（§6.6）→ v1.16 / W1：流程房间报「按失败处理 N 个成员」——pending 里已 ended / 失联的
* 成员由引擎记为失败并让流程暂停（不再静默当成功推进），notice 提示 `flow_run retry` 恢复。
*/
function reconcileNotice(result, flowPaused) {
	const failed = result.failedFlowMembers;
	const flowPart = failed === 0 ? "" : flowPaused ? `；流程侧把 ${failed} 个失联/已结束成员按失败处理：流程已暂停，可调用 teamagents_flow_run({action:"retry"}) 重派失败/未完成角色` : `；流程侧把 ${failed} 个失联/已结束成员按失败处理：还有在跑成员，它们结算后流程会暂停，再用 teamagents_flow_run({action:"retry"}) 重派`;
	if (result.status === "unavailable") return `对账暂不可用：${result.reason}；成员状态按旧记录保持原样（未做任何改动）。`;
	if (result.correctedMembers === 0) return `对账完成：没有发现卡在运行态但实际已结束的成员${flowPart}。`;
	return `对账完成：把 ${result.correctedMembers} 名成员（${result.correctedMemberNames.join("、")}）按结束处理${flowPart}。${failed === 0 ? "可继续派发。" : ""}`;
}
function reconcileTool(deps) {
	return {
		name: "teamagents_reconcile",
		description: "活性对账（怀疑卡死时主动调）：用宿主子会话目录核对成员是否真的还在运行——漏结束事件卡在「工作中」的成员会按结束处理（一律回空闲：会话仍可复用）并播报；流程房间里待结算但已结束/失联的成员按失败处理，流程会暂停（不会静默推进），可再用 teamagents_flow_run({action:\"retry\"}) 重派。用法：无参数。ok=false 表示对账未跑通（状态未变）。",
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
						description: "true=对账已跑通；false=对账未跑通（unavailable，成员状态未变）"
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
					settledFlowMembers: {
						type: "integer",
						description: "流程房间里按成功/普通结算处理的成员数（v1.16 起对账不再把 pending 成员当成功结算，保留字段兼容，正常恒 0）"
					},
					failedFlowMembers: {
						type: "integer",
						description: "流程房间里被对账按失败处理的成员数（flow_run.pending 中已 ended / 失联的成员；0 = 没有卡住的节点）"
					},
					unavailable: {
						type: "boolean",
						description: "true=对账不可用，成员状态保持原样（未做任何改动）"
					},
					notice: {
						type: "string",
						description: "人话结论：纠正了什么、按流程结算了几个或为什么不可用；不可用时状态仍按旧记录"
					}
				},
				required: [
					"ok",
					"status",
					"correctedMembers",
					"settledFlowMembers",
					"failedFlowMembers",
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
					subagents: deps.subagents,
					flow: flowDepsOf$1(db, deps)
				}, sessionId, { ...exec.signal === void 0 ? {} : { signal: exec.signal } });
				const flow = readFlowState(db, sessionId);
				return jsonSafe({
					ok: result.status === "ok",
					status: result.status,
					correctedMembers: result.correctedMembers,
					settledFlowMembers: result.settledFlowMembers,
					failedFlowMembers: result.failedFlowMembers,
					unavailable: result.status === "unavailable",
					notice: reconcileNotice(result, flow?.status === "paused")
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
/**
* 流程图内的节点/边 id（§37 / D91）：形状与画布一致（`n_` / `e_` + uuid 前 8 位）。
* 由 Host 生成，AI 不产出 id；碰撞由 flow-ops 的 freshId 兜底（取新值重试）。
*/
var flowIds = {
	nodeId: () => `n_${randomUUID().slice(0, 8)}`,
	edgeId: () => `e_${randomUUID().slice(0, 8)}`
};
/** 请求本身坏掉（JSON 不合法/过大）：数据未改动，state 固定 */
var BadRequestError = class extends Error {
	summary;
	hint;
	state;
	constructor(summary, hint, state = "请求未被处理，数据未改动。") {
		super(summary);
		this.summary = summary;
		this.hint = hint;
		this.state = state;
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
		leadAgentOf: (sessionId) => pluginCtx?.agents?.get?.(sessionId),
		listPresets: () => listPresetCatalog()
	}));
	ctx.effect(() => registerConfigTools(ctx, {
		openDb,
		gen: idGen
	}));
	ctx.effect(() => registerFlowTools(ctx, {
		openDb,
		gen: idGen,
		flowIds
	}));
	ctx.effect(() => registerGuideTools(ctx, { openDb }));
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
				foldSubagentEvent(info, (db) => {
					applySubagentEnd(db, info, idGen.now());
					settleFlowMember(db, info);
				});
			} catch {}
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
function flowDepsOf(db) {
	return {
		db,
		now: () => idGen.now(),
		dispatch: (input) => {
			const llm = pluginCtx?.get?.("llm");
			const parent = pluginCtx?.agents?.get?.(input.roomId);
			return dispatchToMember(db, {
				sessionId: input.roomId,
				role: input.roleName,
				task: input.task,
				parent
			}, {
				subagents: pluginCtx?.subagents,
				gen: idGen,
				requestId: () => randomUUID(),
				...llm === void 0 ? {} : { llm },
				parentRoute: leadRouteOf
			}).then(() => void 0);
		},
		interrupt: (input) => {
			interruptMember(db, {
				sessionId: input.roomId,
				roleId: input.roleId
			}, {
				gen: idGen,
				subagents: pluginCtx?.subagents
			});
		}
	};
}
/**
* 流程结算钩子（M28-2 / §4.4）：`subagent/end` 折叠路径在 `applySubagentEnd` **之后**调用——
* 用 childId 反查 {roomId, roleId}，`stopReason === 'completed'` → ok=true，其余 → ok=false。
* 反查未命中（非本插件子代理 / 成员刚被重置）零开销返回；整段自捕获（诊断只记 warn），
* **绝不向上抛**——它是宿主生命周期 emit 路径里的旁路记账。
*/
function settleFlowMember(db, info) {
	const childSessionId = info?.id;
	if (typeof childSessionId !== "string" || childSessionId === "") return;
	const linked = loadMemberRoomByChildSession(db, childSessionId);
	if (linked === void 0) return;
	const rawStopReason = info.stopReason;
	const stopReason = typeof rawStopReason === "string" && rawStopReason !== "" ? rawStopReason : "unknown";
	const ok = stopReason === "completed";
	try {
		onMemberSettled(flowDepsOf(db), {
			roomId: linked.room.sessionId,
			roleId: linked.member.roleId,
			ok,
			...ok ? {} : {
				reason: failureReasonOfStop(info, stopReason),
				kind: "member"
			}
		});
	} catch (error) {
		warnDiagnostic(`流程结算钩子异常（房间 ${linked.room.sessionId}）`, error);
	}
}
/** 宿主 subagent/end 的失败原因摘要（不伪造错误详情：没有错误文本时只给 stopReason） */
function failureReasonOfStop(info, stopReason) {
	const record = info !== null && typeof info === "object" ? info : {};
	let detail = "";
	for (const key of [
		"error",
		"errorMessage",
		"message"
	]) {
		const value = record[key];
		if (typeof value === "string" && value.trim() !== "") {
			detail = value.trim();
			break;
		}
		if (value instanceof Error && value.message.trim() !== "") {
			detail = value.message.trim();
			break;
		}
	}
	return detail === "" ? `stopReason=${stopReason}` : `stopReason=${stopReason}：${detail}`;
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
					const db = openDb();
					const used = countActiveRoomsByTeam(db);
					const stored = readTeamStoredShapes(db);
					send(res, 200, { teams: listTeams(db).map((team) => teamListRow(team, used.get(team.id) ?? 0, stored.get(team.id) ?? storedFallbackOf(team))) });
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
				if (method === "GET") {
					const db = openDb();
					const team = getTeam(db, id);
					if (team === void 0) throw new NotFoundError("team", id);
					send(res, 200, { team: teamDetailRow(team, countActiveRoomsByTeam(db).get(team.id) ?? 0, readTeamStoredShape(db, id) ?? storedFallbackOf(team)) });
					return;
				}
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
				return methodNotAllowed(res, "GET, PUT, DELETE");
			}
			return sendNotFound(res, url.pathname);
		}
		if (head === "sessions") {
			if (parts.length === 2) {
				if (method !== "GET") return methodNotAllowed(res, "GET");
				const sessionId = decodeSegment(parts[1]);
				const db = openDb();
				send(res, 200, getRoomState(db, sessionId, flowSnapshot(db, sessionId)));
				return;
			}
			if (parts.length === 3 && parts[2] === "flow-run") {
				const sessionId = decodeSegment(parts[1]);
				if (method === "GET") {
					const db = openDb();
					if (!roomExists(db, sessionId)) throw new NotFoundError("room", sessionId);
					const flow = flowSnapshot(db, sessionId);
					const warnings = flow.kind === "flow" ? await flowWarningList(db, sessionId) : [];
					send(res, 200, warnings.length === 0 ? { flow } : {
						flow,
						warnings
					});
					return;
				}
				if (method !== "POST") return methodNotAllowed(res, "GET, POST");
				if (!roomExists(openDb(), sessionId)) throw new NotFoundError("room", sessionId);
				const body = await readJsonBody(req);
				const { note, ...flow } = runFlowCommand(openDb(), sessionId, body);
				const warnings = flow.kind === "flow" ? await flowWarningList(openDb(), sessionId) : [];
				send(res, 200, {
					flow,
					...note === void 0 ? {} : { note },
					...warnings.length === 0 ? {} : { warnings }
				});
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
			if (parts.length === 3 && parts[2] === "reset-team") {
				if (method !== "POST") return methodNotAllowed(res, "POST");
				const sessionId = decodeSegment(parts[1]);
				await readJsonBody(req);
				send(res, 200, resetTeam(openDb(), sessionId, {
					gen: idGen,
					subagents: pluginCtx?.subagents
				}));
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
					const warnings = await flowWarningList(openDb(), room.sessionId);
					send(res, 200, {
						room: {
							sessionId: room.sessionId,
							teamName: room.teamName,
							memberCount: room.memberCount
						},
						...warnings.length === 0 ? {} : { warnings }
					});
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
/**
* 分组列表行（M28-3 / §6.3）：卡片够用的字段 + `kind / memberCount / usedByRooms`，
* **不带 graph**（图走 GET /teams/:id）。`prompt` 保留（旧配置页的「含团队约定」徽标要用）。
* M28-3 修复轮：补 `storedKind / graphError / nodeCount / edgeCount`——卡片徽标「N 节点 · M 分支」
* 不再需要 detail，坏图的 flow 组在列表里也能被认出来（`kind` 是降级后的值）。
*/
function teamListRow(team, usedByRooms, stored) {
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
		roles: team.roles
	};
}
/** 单个分组（编辑器唯一图数据源，§6.3）：flow 组带完整 graph；plain 组不带该键 */
function teamDetailRow(team, usedByRooms, stored) {
	const row = teamListRow(team, usedByRooms, stored);
	if (stored.storedKind === "flow" && stored.graph !== null) row.graph = stored.graph;
	return row;
}
/** 原始形态的兜底（读不到时按降级后的 team 推定；正常路径不会命中） */
function storedFallbackOf(team) {
	return {
		storedKind: team.kind,
		graph: team.graph,
		graphError: null
	};
}
/**
* POST /sessions/:id/flow-run 的请求体 → 引擎调用（M28-3 / §6.3）：
* `{action:'start',task}` / `{action:'decide',branch,reason?}` / `{action:'stop'}`。
* 参数上限与工具面同口径（共用 tools.ts 的常量）；引擎抛的 FlowError 由 sendFailure 统一
* 映射 400 三段式。
*/
function runFlowCommand(db, sessionId, body) {
	const input = typeof body === "object" && body !== null && !Array.isArray(body) ? body : {};
	const action = input.action;
	if (action === "start") {
		const task = typeof input.task === "string" ? input.task.trim() : "";
		if (task.length > 500) throw new BadRequestError(`task 过长（${task.length} 字，上限 500）`, `task 传一句话的任务描述（1..500 字，它也是状态条与结束播报里的任务名）；更长的材料落成文件后在 task 里给路径。`);
		return startFlow(flowDepsOf(db), {
			roomId: sessionId,
			task
		});
	}
	if (action === "decide") {
		const branch = typeof input.branch === "string" ? input.branch : "";
		const reason = typeof input.reason === "string" ? input.reason.trim().slice(0, 200) : "";
		return decideFlow(flowDepsOf(db), {
			roomId: sessionId,
			branch,
			reason
		});
	}
	if (action === "retry") return retryFlow(flowDepsOf(db), { roomId: sessionId });
	if (action === "stop") {
		const run = readFlowState(db, sessionId);
		const pending = run === null || run.status === "ended" ? 0 : run.pending.length;
		if (pending > 0 && typeof pluginCtx?.subagents?.interrupt !== "function") throw new BadRequestError("停止流程需要中断在跑成员，但当前宿主组合没有 subagents.interrupt", "重启 DSH（正常组合由插件 inject 声明保证 subagents 服务在位）；或先等成员自然结束再 stop。", `流程还有 ${pending} 名成员待结算，需要中断通道；请求未被处理，流程状态未改动。`);
		return stopFlow(flowDepsOf(db), { roomId: sessionId });
	}
	throw new BadRequestError(`未知 action ${typeof action === "string" ? `「${action}」` : JSON.stringify(action) ?? "（未传）"}（可用：start、decide、stop、retry）`, "start 带 task；decide 带 branch（reason 可选）；stop / retry 无参数；看状态用 GET /teamagents/sessions/:sessionId/flow-run。");
}
/**
* 房间配置提示（v1.16 / W2）：preset 清单 best-effort + 快照差异；任何失败都不阻塞
* enable / flow-run 响应（清单读取失败时仍给快照差异提示，preset 存在性检查跳过）。
*/
async function flowWarningList(db, sessionId) {
	try {
		let catalog;
		try {
			catalog = await listPresetCatalog();
		} catch {
			catalog = void 0;
		}
		return roomConfigWarnings(db, sessionId, catalog);
	} catch {
		return [];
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
		sendError(res, 400, error.summary, error.hint, error.state);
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
	if (error instanceof FlowGraphInvalidError) {
		sendError(res, 400, error.issue.summary, error.issue.hint, error.graphState);
		return;
	}
	if (error instanceof TeamKindImmutableError) {
		sendError(res, 400, error.message, "要换模式请新建或复制一个任务组（复制后可改模式语义仍然成立）；现有分组保持原模式。", error.state());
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
	if (error instanceof FlowError) {
		const parts = describeFlowError(error);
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
	sendError(res, 404, `未知路由 ${pathname}`, "可用路由：/teamagents/state、/teamagents/models、/teamagents/presets、/teamagents/roles[/:id|/duplicate]、/teamagents/teams[/:id|/duplicate]、/teamagents/sessions/:sessionId[/enable|/disable|/messages|/interrupt|/reset-team|/flow-run]。", "请求未被处理，数据未改动。");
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
