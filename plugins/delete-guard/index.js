import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import os from "node:os";
//#region
/** 权限菜单里的预设名；与 cordis.patch.yml 中的 key 一致。 */
var PRESET = "delete-guard";
/** 工作区根的守卫标记；脚本钩子靠它判断该目录是否启用删除守卫。 */
var MARKER_FILE = ".delete-guard";
/** 工作区根的目录白名单；审批通过后追加目录。 */
var ALLOWLIST_FILE = ".allowlist";
var DELETE_COMMANDS = /* @__PURE__ */ new Set([
	"remove-item",
	"rm",
	"del",
	"erase",
	"rd",
	"rmdir",
	"move-item",
	"mv",
	"move"
]);
var WRITE_COMMANDS = /* @__PURE__ */ new Set([
	"set-content",
	"sc",
	"add-content",
	"ac",
	"clear-content",
	"clc",
	"out-file",
	"tee-object",
	"tee",
	"new-item",
	"ni",
	"mkdir",
	"md",
	"copy-item",
	"cp",
	"copy",
	"rename-item",
	"ren",
	"set-itemproperty",
	"sp"
]);
var READ_ONLY_COMMANDS = /* @__PURE__ */ new Set([
	"get-childitem",
	"gci",
	"dir",
	"ls",
	"get-content",
	"gc",
	"cat",
	"type",
	"test-path",
	"resolve-path",
	"get-item",
	"gi",
	"get-itemproperty",
	"gp",
	"get-filehash",
	"select-string",
	"sls",
	"findstr",
	"where",
	"which",
	"pwd",
	"get-location"
]);
/** 工作区根下的两个守卫文件路径。 */
function workspacePaths(root) {
	const resolved = path.resolve(root);
	return {
		root: resolved,
		marker: path.join(resolved, MARKER_FILE),
		allowlist: path.join(resolved, ALLOWLIST_FILE)
	};
}
/** 工作区根是否适合放守卫文件；拒绝用户目录本身、盘根、Windows 目录。 */
function isSafeWorkspace(root) {
	const resolved = path.resolve(root);
	const home = path.resolve(os.homedir());
	if (resolved === home) return false;
	if (path.parse(resolved).root === resolved) return false;
	if (resolved === home || isInside(resolved, home)) return false;
	const windows = process.env["WINDIR"] ?? "C:\\Windows";
	if (resolved.toLowerCase() === windows.toLowerCase() || isInside(windows, resolved)) return false;
	return true;
}
/** 读取 .allowlist：一行一个目录，支持 # 注释与相对路径（相对工作区根）。 */
function readAllowlist(root) {
	const { allowlist } = workspacePaths(root);
	let text;
	try {
		text = fs.readFileSync(allowlist, "utf8");
	} catch {
		return [];
	}
	const result = [];
	for (const rawLine of text.split(/\r?\n/)) {
		const line = rawLine.trim();
		if (line === "" || line.startsWith("#")) continue;
		result.push(path.isAbsolute(line) ? path.normalize(line) : path.resolve(root, line));
	}
	return dedupe(result);
}
/** 确保标记与 allowlist 文件存在；不覆盖已有 allowlist。 */
function ensureGuardFiles(root) {
	const { marker, allowlist } = workspacePaths(root);
	fs.mkdirSync(path.dirname(marker), { recursive: true });
	try {
		fs.writeFileSync(marker, "enabled\n", {
			encoding: "utf8",
			flag: "wx"
		});
	} catch {}
	try {
		fs.writeFileSync(allowlist, "# delete-guard allowlist: directories whose deletions outside the workspace are allowed\n", {
			encoding: "utf8",
			flag: "wx"
		});
	} catch {}
}
/** 没有活跃的 delete-guard 会话时移除标记；保留用户维护的 .allowlist。 */
function removeMarkerIfIdle(root) {
	const { marker } = workspacePaths(root);
	try {
		fs.rmSync(marker, { force: true });
	} catch {}
}
/** 把目录追加到 .allowlist（去重、原子替换）；返回实际新增的目录。 */
function appendAllowlist(root, directories) {
	const { allowlist } = workspacePaths(root);
	const existing = readAllowlist(root);
	const known = new Set(existing.map(comparePath));
	const added = [];
	for (const directory of directories) {
		const normalized = path.resolve(directory);
		if (isInside(root, normalized)) continue;
		if (known.has(comparePath(normalized))) continue;
		known.add(comparePath(normalized));
		existing.push(normalized);
		added.push(normalized);
	}
	if (added.length === 0) return [];
	ensureGuardFiles(root);
	const header = "# delete-guard allowlist: directories whose deletions outside the workspace are allowed\n";
	const body = existing.map((entry) => entry.replaceAll("\\", "\\")).join("\n");
	const temp = `${allowlist}.tmp-${process.pid}`;
	fs.writeFileSync(temp, `${header}${body}\n`, "utf8");
	fs.renameSync(temp, allowlist);
	return added;
}
/** 目录是否在根内（含根本身）。 */
function isInside(root, target) {
	const rel = path.relative(comparePath(path.resolve(root)), comparePath(path.resolve(target)));
	return rel === "" || !rel.startsWith("..") && !path.isAbsolute(rel);
}
/** 目标是否是 .allowlist / .delete-guard 本身。 */
function isProtectedPath(root, target) {
	const { marker, allowlist } = workspacePaths(root);
	const normalized = comparePath(path.resolve(target));
	return normalized === comparePath(marker) || normalized === comparePath(allowlist);
}
/** 目标是否允许删除：工作区内，或在 allowlist 的某个目录内。 */
function isDeletionAllowed(root, target, allow) {
	if (isInside(root, target)) return true;
	return allow.some((entry) => isInside(entry, target));
}
/** 删除目标对应要写入 allowlist 的目录：目录本身，或文件的父目录。 */
function directoryOfTarget(target) {
	const resolved = path.resolve(target);
	try {
		return fs.statSync(resolved).isDirectory() ? resolved : path.dirname(resolved);
	} catch {
		return path.dirname(resolved);
	}
}
/**
* 解析一条 shell 命令里的删除目标；只处理删除/移动命令与对保护文件的写操作。
* 脚本宿主（node/python/...）交给运行时钩子；git 整个跳过。
*/
function parseDeleteCommand(command, cwd, root) {
	const outside = [];
	const protectedHits = [];
	const allow = readAllowlist(root);
	const visit = (text, depth) => {
		if (depth > 2) return;
		for (const statement of splitStatements(text)) for (const segment of splitPipeline(statement)) {
			const info = describe(tokenize(segment));
			if (info.command === void 0 || info.command === "git") continue;
			const nested = nestedCommand(info.command, info.args);
			if (nested !== void 0) {
				visit(nested, depth + 1);
				continue;
			}
			const isDelete = DELETE_COMMANDS.has(info.command);
			const isWrite = WRITE_COMMANDS.has(info.command);
			const isReadOnly = READ_ONLY_COMMANDS.has(info.command);
			const targets = isDelete ? deleteTargets(info) : info.args.filter((arg) => isFlagLike(arg));
			for (const target of targets) {
				const resolved = resolveTarget(target, cwd);
				if (resolved === void 0) continue;
				if (isProtectedPath(root, resolved)) {
					if (!isReadOnly || isWrite) protectedHits.push(resolved);
					continue;
				}
				if (isDelete && !isDeletionAllowed(root, resolved, allow)) outside.push(resolved);
			}
			for (const target of redirectionTargets(info.tokens)) {
				const resolved = resolveTarget(target, cwd);
				if (resolved !== void 0 && isProtectedPath(root, resolved)) protectedHits.push(resolved);
			}
			if (!isReadOnly && !isDelete) for (const arg of info.args) {
				const resolved = resolveTarget(arg, cwd);
				if (resolved !== void 0 && isProtectedPath(root, resolved)) protectedHits.push(resolved);
			}
		}
	};
	visit(command, 0);
	return {
		outside: dedupe(outside),
		protectedHits: dedupe(protectedHits)
	};
}
function describe(tokens) {
	let index;
	for (let i = 0; i < tokens.length; i += 1) {
		const token = tokens[i];
		if (token === "" || token === "&" || token === "|") continue;
		if (/^\d+$/.test(token)) continue;
		if (token === ">" || token === ">>") break;
		if (/^\$[^=\s]+=/.test(token)) continue;
		index = i;
		break;
	}
	const raw = index === void 0 ? void 0 : tokens[index];
	return {
		tokens,
		...raw === void 0 ? {} : { command: normalizeCommand(raw) },
		args: index === void 0 ? [] : tokens.slice(index + 1)
	};
}
function deleteTargets(info) {
	const values = info.args.filter((arg) => !isFlagLike(arg) && arg !== ">" && arg !== ">>");
	if (info.command === "move-item" || info.command === "mv" || info.command === "move") {
		const source = values.find((arg) => !isCmdSwitch(arg));
		return source === void 0 ? [] : [source];
	}
	return values;
}
function redirectionTargets(tokens) {
	const targets = [];
	for (let i = 0; i < tokens.length; i += 1) {
		if (tokens[i] !== ">" && tokens[i] !== ">>") continue;
		const next = tokens[i + 1];
		if (next !== void 0 && !next.startsWith("&")) targets.push(next);
	}
	return targets;
}
function nestedCommand(command, args) {
	if (command === "cmd") {
		const index = args.findIndex((arg) => /^\/(c|k)$/i.test(arg));
		return index >= 0 ? args.slice(index + 1).join(" ").trim() : void 0;
	}
	if (command === "powershell" || command === "pwsh") {
		const index = args.findIndex((arg) => /^-(command|c)$/i.test(arg));
		return index >= 0 ? args.slice(index + 1).join(" ").trim() : void 0;
	}
}
function splitStatements(command) {
	const out = [];
	let buffer = "";
	let quote;
	const push = () => {
		const trimmed = buffer.trim();
		if (trimmed !== "") out.push(trimmed);
		buffer = "";
	};
	for (let i = 0; i < command.length; i += 1) {
		const char = command[i];
		if (quote !== void 0) {
			buffer += char;
			if (char === quote) quote = void 0;
			continue;
		}
		if (char === "\"" || char === "'") {
			quote = char;
			buffer += char;
			continue;
		}
		if (char === ";" || char === "\n" || char === "\r") {
			push();
			continue;
		}
		const next = command[i + 1];
		if (char === "&" && next === "&" || char === "|" && next === "|") {
			push();
			i += 1;
			continue;
		}
		buffer += char;
	}
	push();
	return out;
}
function splitPipeline(statement) {
	const out = [];
	let buffer = "";
	let quote;
	for (let i = 0; i < statement.length; i += 1) {
		const char = statement[i];
		if (quote !== void 0) {
			buffer += char;
			if (char === quote) quote = void 0;
			continue;
		}
		if (char === "\"" || char === "'") {
			quote = char;
			buffer += char;
			continue;
		}
		if (char === "|") {
			out.push(buffer);
			buffer = "";
			continue;
		}
		buffer += char;
	}
	out.push(buffer);
	return out.map((segment) => segment.trim()).filter((segment) => segment !== "");
}
function tokenize(segment) {
	const tokens = [];
	let current = "";
	let quote;
	const flush = () => {
		if (current !== "") {
			tokens.push(current);
			current = "";
		}
	};
	for (let i = 0; i < segment.length; i += 1) {
		const char = segment[i];
		if (quote !== void 0) {
			if (char === quote) quote = void 0;
			else current += char;
			continue;
		}
		if (char === "\"" || char === "'") {
			quote = char;
			continue;
		}
		if (/\s/.test(char)) {
			flush();
			continue;
		}
		if (char === ">") {
			flush();
			let operator = ">";
			if (segment[i + 1] === ">") {
				operator = ">>";
				i += 1;
			}
			tokens.push(operator);
			continue;
		}
		current += char;
	}
	flush();
	return tokens;
}
function resolveTarget(raw, cwd) {
	let value = raw.trim().replace(/^"(.*)"$/, "$1").replace(/^'(.*)'$/, "$1");
	if (value === "" || value.startsWith("-")) return void 0;
	value = value.replace(/%([^%]+)%/g, (_match, name) => process.env[name] ?? process.env[name.toUpperCase()] ?? "");
	value = value.replace(/\$env:([A-Za-z_][A-Za-z0-9_]*)/gi, (_match, name) => process.env[name] ?? process.env[name.toUpperCase()] ?? "");
	value = value.replace(/\$\{HOME\}/gi, os.homedir()).replace(/\$HOME\b/gi, os.homedir());
	if (value === "~") value = os.homedir();
	else if (value.startsWith("~/") || value.startsWith("~\\")) value = path.join(os.homedir(), value.slice(2));
	return path.isAbsolute(value) ? path.normalize(value) : path.resolve(cwd, value);
}
function normalizeCommand(token) {
	const slash = Math.max(token.lastIndexOf("/"), token.lastIndexOf("\\"));
	return (slash >= 0 ? token.slice(slash + 1) : token).replace(/\.(exe|com|bat|cmd|ps1)$/i, "").toLowerCase();
}
function isFlagLike(value) {
	return value.startsWith("-") || /^\/[A-Za-z?]$/.test(value) || value === ">";
}
function isCmdSwitch(value) {
	return /^\/[A-Za-z?]$/.test(value);
}
function comparePath(value) {
	return process.platform === "win32" ? value.toLowerCase() : value;
}
function dedupe(values) {
	return [...new Set(values)];
}
//#endregion
//#region
var inject = [
	"tools",
	"approval",
	"permissionPresets",
	"sessions",
	"workingDirectory"
];
function apply(ctx) {
	const state = {
		ctx,
		activeByWorkspace: /* @__PURE__ */ new Map()
	};
	ctx.effect(() => installHooks(), "delete-guard hooks");
	ctx.effect(function* () {
		yield ctx.on("tools/pre-execute", handler(state), { prepend: true });
		yield ctx.on("agent/created", (payload) => {
			const session = ctx.sessions.get(payload.agent.id);
			if (session !== void 0) syncSession(state, session);
		});
		yield ctx.on("session/event", (session, event) => {
			if (event?.type === "permission/preset") syncSession(state, session);
		});
		yield ctx.on("agent/disposed", (payload) => {
			detachSession(state, payload.agent.id);
		});
	}, "delete-guard policy");
	ctx.effect(() => ctx.tools.register(approveTool(state)), "delete-guard approve tool");
	ctx.effect(() => ctx.tools.register(statusTool(state)), "delete-guard status tool");
	for (const session of ctx.sessions.list()) syncSession(state, session);
}
/** 预执行监听：只有当前预设是 delete-guard 时才判定。 */
function handler(state) {
	const ctx = state.ctx;
	return async (exec, next) => {
		try {
			const agent = exec.agent;
			if (agent === void 0) return next();
			const session = ctx.sessions.get(agent.id);
			if (session === void 0) return next();
			syncSession(state, session);
			if (ctx.permissionPresets.current(session) !== "delete-guard") return next();
			const root = workspaceRoot(ctx, session);
			if (root === void 0 || !isSafeWorkspace(root)) return next();
			if (exec.name === "write" || exec.name === "edit") {
				const target = stringArg(exec.arguments?.file_path);
				if (target !== void 0) {
					const resolved = path.resolve(root, target);
					if (isProtectedPath(root, resolved)) return deny(`DELETE_GUARD_PROTECTED: ${path.basename(resolved)} 是 delete-guard 的保护文件，Agent 不能写/改它。`, "DELETE_GUARD_PROTECTED");
				}
				return next();
			}
			if (exec.name !== "pwsh" && exec.name !== "bash") return next();
			const command = stringArg(exec.arguments?.command);
			if (command === void 0 || command.trim() === "") return next();
			const workdir = stringArg(exec.arguments?.workdir);
			const parsed = parseDeleteCommand(command, workdir === void 0 ? root : path.resolve(root, workdir), root);
			if (parsed.protectedHits.length > 0) return deny(`DELETE_GUARD_PROTECTED: 命令试图修改 delete-guard 的保护文件 ${parsed.protectedHits.join(", ")}；不允许。`, "DELETE_GUARD_PROTECTED");
			if (parsed.outside.length === 0) return next();
			const directories = [...new Set(parsed.outside.map(directoryOfTarget))];
			if (!await askApproval(ctx, exec, directories, exec.name)) return deny(`DELETE_GUARD_DENIED: 用户未批准删除工作区外目标（${parsed.outside.join(", ")}）；未执行。`, "DELETE_GUARD_DENIED");
			appendAllowlist(root, directories);
			return next();
		} catch (error) {
			return deny(`DELETE_GUARD_ERROR: 删除守卫内部错误，已保守拒绝：${error instanceof Error ? error.message : String(error)}`, "DELETE_GUARD_ERROR");
		}
	};
}
/** 审批工具：脚本钩子报错后，Agent 用它申请把目录写入 .allowlist。 */
function approveTool(state) {
	const ctx = state.ctx;
	return {
		name: "delete_guard_approve",
		description: "当 delete-guard 的删除钩子返回 DELETE_GUARD_DENIED 时调用：申请把指定目录加入工作区根 .allowlist。批准后该目录下的删除不再需要审批。",
		parameters: {
			type: "object",
			properties: { directory: {
				type: "string",
				description: "要授权的绝对目录，或相对当前会话工作区的路径。"
			} },
			required: ["directory"],
			additionalProperties: false
		},
		output: {
			schema: {
				type: "object",
				additionalProperties: true
			},
			render: (_args, value) => [{
				type: "text",
				text: JSON.stringify(value, null, 2)
			}]
		},
		async execute(args, exec) {
			const directory = typeof args?.directory === "string" ? args.directory.trim() : "";
			if (directory === "") throw new Error("directory 不能为空");
			const session = ctx.sessions.get(exec.agent.id);
			if (session === void 0) throw new Error("delete-guard: 当前会话不可用");
			syncSession(state, session);
			if (ctx.permissionPresets.current(session) !== "delete-guard") throw new Error(`delete-guard: 当前权限预设不是 ${PRESET}，审批工具不可用`);
			const root = workspaceRoot(ctx, session);
			if (root === void 0 || !isSafeWorkspace(root)) throw new Error("delete-guard: 工作区不可用");
			const resolved = path.isAbsolute(directory) ? path.normalize(directory) : path.resolve(root, directory);
			if (isInside(root, resolved) || isDeletionAllowed(root, resolved, readAllowlist(root))) return {
				ok: true,
				alreadyAllowed: true,
				directory: resolved
			};
			if (!await askApproval(ctx, exec, [resolved], "delete_guard_approve")) throw new Error(`delete-guard: 用户未批准目录 ${resolved}`);
			return {
				ok: true,
				added: appendAllowlist(root, [resolved]),
				allowlist: workspacePaths(root).allowlist
			};
		}
	};
}
/** 状态工具：诊断预设是否注入、当前会话与 allowlist。 */
function statusTool(state) {
	const ctx = state.ctx;
	return {
		name: "delete_guard_status",
		description: "查看 delete-guard 状态：当前会话权限预设、权限菜单里可选的预设、工作区根、.allowlist 目录与脚本钩子是否已注入。",
		parameters: {
			type: "object",
			properties: {},
			additionalProperties: false
		},
		output: {
			schema: {
				type: "object",
				additionalProperties: true
			},
			render: (_args, value) => [{
				type: "text",
				text: JSON.stringify(value, null, 2)
			}]
		},
		async execute(_args, exec) {
			const session = ctx.sessions.get(exec.agent.id);
			const root = session === void 0 ? void 0 : workspaceRoot(ctx, session);
			let catalog;
			try {
				catalog = ctx.permissionPresets.catalog();
			} catch (error) {
				catalog = { error: error instanceof Error ? error.message : String(error) };
			}
			return {
				ok: true,
				preset: session === void 0 ? void 0 : currentPreset(ctx, session),
				catalog,
				workspace: root,
				marker: root === void 0 ? void 0 : workspacePaths(root).marker,
				allowlist: root === void 0 ? void 0 : workspacePaths(root).allowlist,
				allowlistEntries: root === void 0 ? [] : readAllowlist(root),
				activeSessions: root === void 0 ? 0 : state.activeByWorkspace.get(root)?.size ?? 0,
				hooks: {
					node: process.env["NODE_OPTIONS"] ?? "",
					python: process.env["PYTHONPATH"] ?? "",
					nodeHookPath: hooksPath("node-delete-guard.cjs"),
					nodeHookUsable: hooksPath("node-delete-guard.cjs") !== void 0 && !hooksPath("node-delete-guard.cjs").includes(" ")
				}
			};
		}
	};
}
/** 调原生审批；只有 allowed-once 算批准。 */
async function askApproval(ctx, exec, directories, toolName) {
	try {
		return await ctx.approval.request({
			agent: exec.agent,
			toolName,
			...exec.callId === void 0 ? {} : { callId: exec.callId },
			reason: `delete-guard: 删除工作区外目录需要审批：${directories.join(", ")}`,
			displayReason: {
				en: `Delete guard: approve deleting outside the workspace and add these directories to ${ALLOWLIST_FILE}? ${directories.join(", ")}`,
				zh: `删除审批：批准删除工作区外目标，并把目录写入 ${ALLOWLIST_FILE}？${directories.join(", ")}`
			},
			signal: exec.signal
		}) === "allowed-once";
	} catch {
		return false;
	}
}
function deny(reason, code) {
	return {
		kind: "deny",
		reason,
		info: {
			name: "DeleteGuardDeniedError",
			code,
			reason
		}
	};
}
/** 当前会话工作区根。 */
function workspaceRoot(ctx, session) {
	try {
		const fromService = ctx.workingDirectory.get(session);
		if (typeof fromService === "string" && fromService !== "") return path.resolve(fromService);
	} catch {}
	const cwd = session?.header?.cwd;
	return typeof cwd === "string" && cwd !== "" ? path.resolve(cwd) : void 0;
}
/** 会话进入/离开 delete-guard 时维护工作区标记。 */
function syncSession(state, session) {
	const root = workspaceRoot(state.ctx, session);
	if (root === void 0 || !isSafeWorkspace(root)) return;
	const preset = currentPreset(state.ctx, session);
	let set = state.activeByWorkspace.get(root);
	if (preset === "delete-guard") {
		if (set === void 0) {
			set = /* @__PURE__ */ new Set();
			state.activeByWorkspace.set(root, set);
		}
		set.add(session.id);
		try {
			ensureGuardFiles(root);
		} catch {}
		return;
	}
	if (set !== void 0) {
		set.delete(session.id);
		if (set.size === 0) {
			state.activeByWorkspace.delete(root);
			removeMarkerIfIdle(root);
		}
	}
}
function detachSession(state, sessionId) {
	for (const [root, set] of state.activeByWorkspace) {
		if (!set.delete(sessionId)) continue;
		if (set.size === 0) {
			state.activeByWorkspace.delete(root);
			removeMarkerIfIdle(root);
		}
	}
}
function currentPreset(ctx, session) {
	try {
		return ctx.permissionPresets.current(session);
	} catch {
		return "custom";
	}
}
/** Node/Python 删除钩子的环境变量注入；没有 .delete-guard 的工作区里钩子自行 no-op。 */
function installHooks() {
	const packageRoot = path.dirname(fileURLToPath(import.meta.url));
	const hooksDir = path.join(packageRoot, "hooks");
	const nodeHook = path.join(hooksDir, "node-delete-guard.cjs");
	const previousNodeOptions = process.env["NODE_OPTIONS"];
	const previousPythonPath = process.env["PYTHONPATH"];
	if (fs.existsSync(nodeHook)) {
		if (!nodeHook.includes(" ")) {
			const addition = `--require ${nodeHook}`;
			process.env["NODE_OPTIONS"] = previousNodeOptions === void 0 || previousNodeOptions === "" ? addition : `${previousNodeOptions} ${addition}`;
		}
	}
	if (fs.existsSync(hooksDir)) process.env["PYTHONPATH"] = previousPythonPath === void 0 || previousPythonPath === "" ? hooksDir : `${hooksDir}${path.delimiter}${previousPythonPath}`;
	return () => {
		if (previousNodeOptions === void 0) delete process.env["NODE_OPTIONS"];
		else process.env["NODE_OPTIONS"] = previousNodeOptions;
		if (previousPythonPath === void 0) delete process.env["PYTHONPATH"];
		else process.env["PYTHONPATH"] = previousPythonPath;
	};
}
function stringArg(value) {
	return typeof value === "string" ? value : void 0;
}
/** 插件目录下的 hooks 文件绝对路径；打包后 index.js 与 hooks/ 同级。 */
function hooksPath(name) {
	const packageRoot = path.dirname(fileURLToPath(import.meta.url));
	const candidate = path.join(packageRoot, "hooks", name);
	return fs.existsSync(candidate) ? candidate : void 0;
}
//#endregion
export { apply, inject };
