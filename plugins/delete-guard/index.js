import fs from "node:fs";
import os from "node:os";
import path from "node:path";
//#region
/** Windows path helpers for the C:-drive directory-deletion policy. */
var WINDOWS_ABSOLUTE = /^[A-Za-z]:[\\/]/;
var WINDOWS_DRIVE_PREFIX = /^[A-Za-z]:/;
var EXTENDED_UNC_PREFIX = /^\\\\\?\\UNC\\/i;
var EXTENDED_PREFIX = /^\\\\\?\\/;
/** Remove a `\\?\` prefix that may wrap an otherwise normal Windows path. */
function stripExtendedPrefix(value) {
	if (EXTENDED_UNC_PREFIX.test(value)) return `\\\\${value.slice(8)}`;
	if (EXTENDED_PREFIX.test(value)) return value.slice(4);
	return value;
}
/** Drop trailing separators except for a drive root such as `C:\`. */
function trimTrailingSeparators(value) {
	if (/^[A-Za-z]:\\$/.test(value)) return value;
	if (/^\\\\[^\\]+\\[^\\]+\\?$/.test(value)) return value.replace(/\\$/, "");
	return value.replace(/\\+$/, "");
}
/**
* Normalize a Windows path. Relative paths are resolved only when the session
* cwd is itself a Windows drive path; non-Windows paths are left unresolved.
* @param raw - path text after PowerShell variable expansion.
* @param cwd - current session/command working directory.
* @returns normalized absolute Windows path, or undefined when not resolvable.
*/
function normalizeWindowsPath(raw, cwd) {
	let value = raw.trim();
	if (value === "") return void 0;
	value = stripExtendedPrefix(value);
	if (WINDOWS_DRIVE_PREFIX.test(value) || value.startsWith("\\\\") || value.startsWith("//")) {
		const normalized = path.win32.normalize(value);
		if (/^[A-Za-z]:$/.test(normalized)) return void 0;
		return trimTrailingSeparators(normalized);
	}
	if (cwd !== void 0 && WINDOWS_ABSOLUTE.test(cwd)) return trimTrailingSeparators(path.win32.resolve(cwd, value));
}
/** Whether a raw operand contains a wildcard. */
function hasWildcard(value) {
	return /[*?]/.test(value);
}
/**
* The directory a wildcard operand removes. `C:\a\*` and `C:\a\b*` both yield
* `C:\a`; `C:\a\b\*` yields `C:\a\b`.
* @param raw - operand text, before cwd resolution.
* @returns the non-wildcard directory prefix to normalize.
*/
function wildcardBase(raw) {
	const index = raw.search(/[*?]/);
	if (index === -1) return raw;
	const prefix = raw.slice(0, index);
	if (prefix === "") return ".";
	if (/[\\/]$/.test(prefix)) {
		const trimmed = prefix.replace(/[\\/]+$/, "");
		if (/^[A-Za-z]:$/.test(trimmed)) return `${trimmed}\\`;
		return trimmed === "" ? "\\" : trimmed;
	}
	const directory = path.win32.dirname(prefix);
	return directory === "" ? "." : directory;
}
/** Resolve a deletion operand to a normalized directory path. */
function resolvePathTarget(raw, cwd, wildcardAware) {
	const wildcard = wildcardAware && hasWildcard(raw);
	const resolved = normalizeWindowsPath(wildcard ? wildcardBase(raw) : raw, cwd);
	if (resolved === void 0) return void 0;
	return {
		path: resolved,
		wildcard
	};
}
/** Whether a normalized path is on drive C:. */
function isDriveCPath(value) {
	return /^c:\\/i.test(value);
}
/** Case-insensitive comparison form used for containment checks. */
function comparisonForm(value) {
	const lower = value.toLowerCase().replace(/\//g, "\\");
	if (/^[a-z]:\\$/.test(lower)) return lower;
	return lower.replace(/\\+$/, "");
}
/** Whether `target` is `root` or lies beneath it (Windows semantics). */
function isUnderOrEqual(target, root) {
	const t = comparisonForm(target);
	const r = comparisonForm(root);
	if (t === r) return true;
	const prefix = r.endsWith("\\") ? r : `${r}\\`;
	return t.startsWith(prefix);
}
/** Whether a target lies inside any allowed temporary root. */
function isInTemporaryRoot(target, tempRoots) {
	return tempRoots.some((root) => isUnderOrEqual(target, root));
}
/** Stable key for de-duplicating paths inside one scan. */
function pathKey(value) {
	return comparisonForm(value);
}
//#endregion
//#region
/**
* Heuristic scanner for directory deletions on drive C:.
*
* It reads PowerShell command text (and, when a command launches a local
* script, the script content) and reports operations that could remove a C:
* directory outside the user's temporary directory. It never executes any of
* the scanned text and never touches the filesystem except through callbacks
* supplied by the host.
*/
var GUARDED_TOOLS = /* @__PURE__ */ new Set(["pwsh", "powershell"]);
var DEFAULT_MAX_SCRIPT_DEPTH = 2;
var DELETE_VERBS = /* @__PURE__ */ new Set([
	"remove-item",
	"ri",
	"rm",
	"del",
	"erase",
	"rd",
	"rmdir"
]);
var RECURSIVE_FLAGS = /* @__PURE__ */ new Set([
	"-recurse",
	"-recursive",
	"-rec",
	"-r"
]);
var FORCE_FLAGS = /* @__PURE__ */ new Set([
	"-force",
	"-fo",
	"-f"
]);
var VALUE_PARAMETERS = /* @__PURE__ */ new Set([
	"-erroraction",
	"-ea",
	"-filter",
	"-include",
	"-exclude",
	"-credential",
	"-depth",
	"-stream",
	"-attributes"
]);
var AUTOMATIC_VARIABLES = /* @__PURE__ */ new Set([
	"home",
	"pwd",
	"profile",
	"pshome",
	"psscriptroot",
	"pscommandpath",
	"myinvocation",
	"executioncontext"
]);
var SCRIPT_EXTENSIONS = /* @__PURE__ */ new Set([
	".ps1",
	".mjs",
	".js",
	".cjs",
	".py"
]);
var JS_SCRIPT_EXTENSIONS = /* @__PURE__ */ new Set([
	".mjs",
	".js",
	".cjs"
]);
var RUNNERS = /* @__PURE__ */ new Set([
	"node",
	"python",
	"python3",
	"py",
	"pwsh",
	"powershell"
]);
/** Whether a tool name is a shell tool this guard inspects. */
function isGuardedToolName(name) {
	return GUARDED_TOOLS.has(name.toLowerCase());
}
/**
* Inspect one tool call for risky C:-drive directory deletions.
* @param toolName - tool being executed.
* @param args - parsed tool arguments.
* @param options - filesystem/session facts used by the scanner.
* @returns risk findings; an empty list means the call was not recognized as risky.
*/
function analyzeToolCall(toolName, args, options) {
	if (!isGuardedToolName(toolName)) return [];
	if (typeof args !== "object" || args === null) return [];
	const command = args.command;
	if (typeof command !== "string" || command.trim() === "") return [];
	return analyzePowerShellCommand(command, options);
}
/** Inspect a standalone PowerShell command string. */
function analyzePowerShellCommand(command, options) {
	return analyzePowerShellSource(command, options, { source: "command" }, { visited: /* @__PURE__ */ new Set() }, 0);
}
function makeFinding(target, origin, source) {
	return {
		target,
		origin,
		source: source.source,
		...source.source === "script" && source.scriptPath !== void 0 ? { scriptPath: source.scriptPath } : {}
	};
}
function maxDepth(options) {
	return options.maxScriptDepth ?? DEFAULT_MAX_SCRIPT_DEPTH;
}
function analyzePowerShellSource(sourceText, options, source, run, depth) {
	const state = {
		vars: /* @__PURE__ */ new Map(),
		env: { ...options.env ?? {} }
	};
	const findings = [];
	for (const tokens of tokenizePowerShell(sourceText)) {
		if (tokens.length === 0) continue;
		if (applyAssignment(tokens, state, {
			options,
			source,
			run
		})) continue;
		const commandIndex = commandStartIndex(tokens);
		if (commandIndex >= tokens.length) continue;
		findings.push(...scanRunnerInvocation(tokens, commandIndex, state, {
			options,
			source,
			run
		}, depth));
		findings.push(...scanDeletionStatement(tokens, commandIndex, state, {
			options,
			source,
			run
		}));
	}
	return findings;
}
function commandStartIndex(tokens) {
	let index = 0;
	while (index < tokens.length) {
		const token = tokens[index];
		if (tokenHasQuoted(token)) break;
		const text = tokenText(token);
		if (text === "&" || text === ".") {
			index += 1;
			continue;
		}
		break;
	}
	return index;
}
function commandVerb(token) {
	const raw = tokenText(token).trim().toLowerCase();
	const separator = Math.max(raw.lastIndexOf("\\"), raw.lastIndexOf("/"));
	return (separator === -1 ? raw : raw.slice(separator + 1)).replace(/\.(?:exe|ps1)$/i, "");
}
function normalizeFlagName(name) {
	return name.toLowerCase();
}
function switchValue(attached) {
	if (attached === void 0) return true;
	const value = attached.trim().toLowerCase();
	if (value === "$true" || value === "true" || value === "1") return true;
	if (value === "$false" || value === "false" || value === "0") return false;
}
function literalToken(text) {
	return { segments: [{
		text,
		expandable: true,
		quoted: false
	}] };
}
function scanDeletionStatement(tokens, commandIndex, state, context) {
	const commandToken = tokens[commandIndex];
	const verb = commandVerb(commandToken);
	if (!DELETE_VERBS.has(verb)) return [];
	const cmdStyle = verb === "rd" || verb === "rmdir" || verb === "del" || verb === "erase";
	let recursive = false;
	let dry = false;
	const targets = [];
	for (let index = commandIndex + 1; index < tokens.length; index += 1) {
		const token = tokens[index];
		if (tokenHasQuoted(token)) {
			targets.push(token);
			continue;
		}
		const raw = tokenText(token);
		if (cmdStyle && (raw.toLowerCase() === "/s" || raw.toLowerCase() === "/q")) {
			if (raw.toLowerCase() === "/s") recursive = true;
			continue;
		}
		if (raw.startsWith("-") && raw.length > 1) {
			const colon = raw.indexOf(":");
			const name = normalizeFlagName(colon === -1 ? raw : raw.slice(0, colon));
			const attached = colon === -1 ? void 0 : raw.slice(colon + 1);
			if (name === "-whatif" || name === "-dryrun") {
				if (switchValue(attached) !== false) dry = true;
				continue;
			}
			if (RECURSIVE_FLAGS.has(name)) {
				if (switchValue(attached) !== false) recursive = true;
				continue;
			}
			if (FORCE_FLAGS.has(name)) continue;
			if (name === "-path" || name === "-literalpath") {
				if (attached !== void 0 && attached !== "") targets.push(literalToken(attached));
				else {
					const next = tokens[index + 1];
					if (next !== void 0) {
						targets.push(next);
						index += 1;
					}
				}
				continue;
			}
			if (VALUE_PARAMETERS.has(name)) {
				if (attached === void 0) index += 1;
				continue;
			}
			continue;
		}
		targets.push(token);
	}
	if (dry || targets.length === 0) return [];
	const findings = [];
	for (const target of targets) {
		const origin = tokenText(target).trim();
		const expanded = expandToken(target, state, context);
		if (expanded === "" || containsUnresolvedSyntax(expanded)) continue;
		const resolved = resolvePathTarget(expanded, context.options.cwd, true);
		if (resolved === void 0) continue;
		const { path: absolute, wildcard } = resolved;
		if (!isDriveCPath(absolute) || isInTemporaryRoot(absolute, context.options.tempRoots)) continue;
		if (!(recursive || (wildcard ? false : context.options.isDirectory?.(absolute) === true))) continue;
		findings.push(makeFinding(absolute, origin, context.source));
	}
	return findings;
}
function containsUnresolvedSyntax(value) {
	return /[$`]/.test(value);
}
function applyAssignment(tokens, state, context) {
	if (tokens.length < 2) return false;
	const first = tokens[0];
	const equals = tokens[1];
	if (tokenHasQuoted(first) || tokenHasQuoted(equals) || tokenText(equals) !== "=") return false;
	const name = variableNameFromToken(first);
	if (name === void 0) return false;
	const values = tokens.slice(2);
	let value;
	if (values.length === 1) {
		const expanded = expandToken(values[0], state, context);
		if (expanded !== "" && !expanded.includes("$") && !expanded.includes("`") && !expanded.startsWith("(")) value = expanded;
	}
	const lower = name.toLowerCase();
	if (lower.startsWith("env:")) {
		if (value !== void 0) state.env[name.slice(4)] = value;
		return true;
	}
	if (AUTOMATIC_VARIABLES.has(lower)) return true;
	if (value !== void 0) state.vars.set(lower, value);
	return true;
}
function variableNameFromToken(token) {
	if (tokenHasQuoted(token)) return void 0;
	const text = tokenText(token).trim();
	const match = /^\$(?:\{([^{}]+)\}|([A-Za-z_][A-Za-z0-9_]*(?::[A-Za-z_][A-Za-z0-9_]*)?))$/.exec(text);
	return match?.[1] ?? match?.[2];
}
function lookupEnv(env, name) {
	const lower = name.toLowerCase();
	for (const key of Object.keys(env)) if (key.toLowerCase() === lower) {
		const value = env[key];
		if (value !== void 0) return value;
	}
}
function lookupEnvWithFallback(env, name, options) {
	const found = lookupEnv(env, name);
	if (found !== void 0) return found;
	const upper = name.toUpperCase();
	if (upper === "USERPROFILE" || upper === "HOME") return options.home;
	if (upper === "TEMP" || upper === "TMP") return options.tempRoots[0];
}
function autoVariableValue(name, context) {
	if (name === "home") return context.options.home;
	if (name === "pwd") return context.options.cwd;
	if (name === "psscriptroot") return context.source.scriptDir;
	if (name === "pscommandpath") return context.source.scriptPath;
}
var VARIABLE_REFERENCE = /\$(?:\{([^{}]+)\}|([A-Za-z_][A-Za-z0-9_]*(?::[A-Za-z_][A-Za-z0-9_]*)?))/g;
function expandVariables(text, state, context) {
	return text.replace(VARIABLE_REFERENCE, (match, braced, bare) => {
		const rawName = (braced ?? bare ?? "").trim();
		if (rawName === "") return match;
		const envMatch = /^env:([A-Za-z_][A-Za-z0-9_]*)$/i.exec(rawName);
		if (envMatch?.[1] !== void 0) return lookupEnvWithFallback(state.env, envMatch[1], context.options) ?? match;
		const lower = rawName.toLowerCase();
		const auto = autoVariableValue(lower, context);
		if (auto !== void 0) return auto;
		return state.vars.get(lower) ?? match;
	});
}
function expandToken(token, state, context) {
	let out = "";
	for (const segment of token.segments) out += segment.expandable ? expandVariables(segment.text, state, context) : segment.text;
	if (out === "~") return context.options.home;
	if (out.startsWith("~\\") || out.startsWith("~/")) return context.options.home + out.slice(1);
	return out;
}
function tokenText(token) {
	let text = "";
	for (const segment of token.segments) text += segment.text;
	return text;
}
function tokenHasQuoted(token) {
	return token.segments.some((segment) => segment.quoted);
}
function tokenizePowerShell(source) {
	const statements = [];
	let tokens = [];
	let segments = [];
	let started = false;
	let quote;
	let variableBrace = false;
	const push = (text, expandable, quoted) => {
		started = true;
		const last = segments[segments.length - 1];
		if (last !== void 0 && last.expandable === expandable && last.quoted === quoted) last.text += text;
		else segments.push({
			text,
			expandable,
			quoted
		});
	};
	const endToken = () => {
		if (started) {
			tokens.push({ segments });
			segments = [];
			started = false;
		}
	};
	const endStatement = () => {
		endToken();
		if (tokens.length > 0) {
			statements.push(tokens);
			tokens = [];
		}
		variableBrace = false;
	};
	for (let index = 0; index < source.length; index += 1) {
		const char = source[index];
		const next = source[index + 1];
		if (quote === "'") {
			if (char === "'") {
				if (next === "'") {
					push("'", false, true);
					index += 1;
				} else quote = void 0;
			} else push(char, false, true);
			continue;
		}
		if (quote === "\"") {
			if (char === "`" && next !== void 0) {
				push(next, true, true);
				index += 1;
				continue;
			}
			if (char === "\"") {
				if (next === "\"") {
					push("\"", true, true);
					index += 1;
				} else quote = void 0;
				continue;
			}
			push(char, true, true);
			continue;
		}
		if (variableBrace) {
			push(char, true, false);
			if (char === "}") variableBrace = false;
			continue;
		}
		if (char === "`" && next !== void 0) {
			if (next === "\n") {
				index += 1;
				continue;
			}
			if (next === "\r") {
				index += 1;
				if (source[index + 1] === "\n") index += 1;
				continue;
			}
			push(next, false, false);
			index += 1;
			continue;
		}
		if (char === "$" && next === "{") {
			push("$", true, false);
			push("{", true, false);
			index += 1;
			variableBrace = true;
			continue;
		}
		if (char === "#" && !started) {
			while (index + 1 < source.length && source[index + 1] !== "\n" && source[index + 1] !== "\r") index += 1;
			continue;
		}
		if (char === "<" && next === "#" && !started) {
			const end = source.indexOf("#>", index + 2);
			index = end === -1 ? source.length : end + 1;
			continue;
		}
		if (char === "'" || char === "\"") {
			quote = char;
			started = true;
			continue;
		}
		if (char === " " || char === "	") {
			endToken();
			continue;
		}
		if (char === "\n" || char === "\r" || char === ";") {
			endStatement();
			continue;
		}
		if (char === "|") {
			if (next === "|") index += 1;
			endStatement();
			continue;
		}
		if (char === "&" && next === "&") {
			index += 1;
			endStatement();
			continue;
		}
		if (char === "&") {
			push(char, true, false);
			continue;
		}
		if (char === "{" || char === "}") {
			endStatement();
			continue;
		}
		if (char === "(" || char === ")") {
			endToken();
			continue;
		}
		if (char === "=") {
			endToken();
			tokens.push({ segments: [{
				text: "=",
				expandable: false,
				quoted: false
			}] });
			continue;
		}
		push(char, true, false);
	}
	endStatement();
	return statements;
}
function isScriptExtension(file) {
	return SCRIPT_EXTENSIONS.has(path.win32.extname(file).toLowerCase());
}
function expandScriptCandidate(token, state, context) {
	const expanded = expandToken(token, state, context);
	if (expanded.trim() === "" || containsUnresolvedSyntax(expanded)) return void 0;
	if (!isScriptExtension(expanded)) return void 0;
	return normalizeWindowsPath(expanded, context.options.cwd);
}
function scanScriptPath(scriptPath, options, run, depth) {
	if (depth > maxDepth(options)) return [];
	const key = pathKey(scriptPath);
	if (run.visited.has(key)) return [];
	run.visited.add(key);
	if (options.readFile === void 0) return [];
	const content = options.readFile(scriptPath);
	if (content === void 0) return [];
	const source = {
		source: "script",
		scriptPath,
		scriptDir: path.win32.dirname(scriptPath)
	};
	const extension = path.win32.extname(scriptPath).toLowerCase();
	if (extension === ".ps1") return analyzePowerShellSource(content, options, source, run, depth);
	if (JS_SCRIPT_EXTENSIONS.has(extension)) return analyzeJavaScriptSource(content, options, source, run, depth);
	if (extension === ".py") return analyzePythonSource(content, options, source, run, depth);
	return [];
}
function scanRunnerInvocation(tokens, commandIndex, state, context, depth) {
	const commandToken = tokens[commandIndex];
	const directPath = expandScriptCandidate(commandToken, state, context);
	const findings = [];
	if (directPath !== void 0) findings.push(...scanScriptPath(directPath, context.options, context.run, depth + 1));
	const commandName = commandVerb(commandToken);
	if (!RUNNERS.has(commandName)) return findings;
	const args = tokens.slice(commandIndex + 1);
	if (commandName === "node") {
		for (let index = 0; index < args.length; index += 1) {
			const token = args[index];
			const raw = tokenText(token);
			if (!tokenHasQuoted(token) && raw.startsWith("-")) {
				if (raw === "-e" || raw === "--eval" || raw === "-p" || raw === "--print") {
					const codeToken = args[index + 1];
					if (codeToken !== void 0 && depth < maxDepth(context.options)) findings.push(...analyzeJavaScriptSource(expandToken(codeToken, state, context), context.options, context.source, context.run, depth + 1));
					index += 1;
				}
				continue;
			}
			const scriptPath = expandScriptCandidate(token, state, context);
			if (scriptPath !== void 0) findings.push(...scanScriptPath(scriptPath, context.options, context.run, depth + 1));
		}
		return findings;
	}
	if (commandName === "python" || commandName === "python3" || commandName === "py") {
		for (let index = 0; index < args.length; index += 1) {
			const token = args[index];
			const raw = tokenText(token);
			if (!tokenHasQuoted(token) && raw.startsWith("-")) {
				if (raw === "-c") {
					const codeToken = args[index + 1];
					if (codeToken !== void 0 && depth < maxDepth(context.options)) findings.push(...analyzePythonSource(expandToken(codeToken, state, context), context.options, context.source, context.run, depth + 1));
					index += 1;
				} else if (raw === "-m") index += 1;
				continue;
			}
			const scriptPath = expandScriptCandidate(token, state, context);
			if (scriptPath !== void 0) findings.push(...scanScriptPath(scriptPath, context.options, context.run, depth + 1));
		}
		return findings;
	}
	if (commandName === "pwsh" || commandName === "powershell") {
		for (let index = 0; index < args.length; index += 1) {
			const token = args[index];
			const raw = tokenText(token);
			if (!tokenHasQuoted(token) && raw.startsWith("-")) {
				const lower = raw.toLowerCase();
				if (lower === "-file") {
					const scriptToken = args[index + 1];
					if (scriptToken !== void 0) {
						const scriptPath = expandScriptCandidate(scriptToken, state, context);
						if (scriptPath !== void 0) findings.push(...scanScriptPath(scriptPath, context.options, context.run, depth + 1));
					}
					index += 1;
				} else if (lower === "-command" || lower === "-c") {
					const code = args.slice(index + 1).map((token) => expandToken(token, state, context)).join(" ");
					if (code !== "" && depth < maxDepth(context.options)) findings.push(...analyzePowerShellSource(code, context.options, context.source, context.run, depth + 1));
					break;
				} else if (lower === "-encodedcommand" || lower === "-ec" || lower === "-e") {
					const encoded = args[index + 1];
					if (encoded !== void 0) {
						const code = decodeEncodedPowerShell(expandToken(encoded, state, context));
						if (code !== void 0 && depth < maxDepth(context.options)) findings.push(...analyzePowerShellSource(code, context.options, context.source, context.run, depth + 1));
					}
					break;
				}
				continue;
			}
			const scriptPath = expandScriptCandidate(token, state, context);
			if (scriptPath !== void 0) findings.push(...scanScriptPath(scriptPath, context.options, context.run, depth + 1));
		}
		return findings;
	}
	return findings;
}
function decodeEncodedPowerShell(encoded) {
	try {
		const decoded = Buffer.from(encoded.trim(), "base64").toString("utf16le");
		return decoded.trim() === "" ? void 0 : decoded;
	} catch {
		return;
	}
}
function scanJavaScriptPath(source, options, sourceContext, run, depth) {
	const findings = [];
	for (const value of collectJavaScriptStrings(source)) {
		if (!mightContainPowerShellDeletion(value)) continue;
		if (depth >= maxDepth(options)) continue;
		findings.push(...analyzePowerShellSource(value, options, sourceContext, run, depth + 1));
	}
	findings.push(...scanNodeRemovals(source, options, sourceContext));
	return findings;
}
function analyzeJavaScriptSource(source, options, sourceContext, run, depth) {
	return scanJavaScriptPath(source, options, sourceContext, run, depth);
}
function mightContainPowerShellDeletion(value) {
	return /remove-item|\$home\b|\$HOME\b|\$env:(?:userprofile|home)\b/i.test(value);
}
function collectJavaScriptStrings(source) {
	const strings = [];
	let index = 0;
	while (index < source.length) {
		const char = source[index];
		const next = source[index + 1];
		if (char === "/" && next === "/") {
			index += 2;
			while (index < source.length && source[index] !== "\n" && source[index] !== "\r") index += 1;
			continue;
		}
		if (char === "/" && next === "*") {
			index += 2;
			while (index < source.length && !(source[index] === "*" && source[index + 1] === "/")) index += 1;
			index += 2;
			continue;
		}
		if (char === "'" || char === "\"") {
			const result = readQuotedString(source, index + 1, char);
			strings.push(result.value);
			index = result.next;
			continue;
		}
		if (char === "`") {
			const result = readTemplateString(source, index + 1);
			strings.push(result.value);
			index = result.next;
			continue;
		}
		index += 1;
	}
	return strings;
}
function readQuotedString(source, start, quote) {
	let value = "";
	let index = start;
	while (index < source.length) {
		const char = source[index];
		if (char === "\\") {
			const decoded = decodeJsEscape(source, index);
			value += decoded.text;
			index = decoded.next;
			continue;
		}
		if (char === quote) return {
			value,
			next: index + 1
		};
		value += char;
		index += 1;
	}
	return {
		value,
		next: source.length
	};
}
function readTemplateString(source, start) {
	let value = "";
	let index = start;
	while (index < source.length) {
		const char = source[index];
		if (char === "\\") {
			const decoded = decodeJsEscape(source, index);
			value += decoded.text;
			index = decoded.next;
			continue;
		}
		if (char === "`") return {
			value,
			next: index + 1
		};
		value += char;
		index += 1;
	}
	return {
		value,
		next: source.length
	};
}
function decodeJsEscape(source, backslashIndex) {
	const nextIndex = backslashIndex + 1;
	const escaped = source[nextIndex];
	if (escaped === void 0) return {
		text: "",
		next: source.length
	};
	switch (escaped) {
		case "n": return {
			text: "\n",
			next: nextIndex + 1
		};
		case "r": return {
			text: "\r",
			next: nextIndex + 1
		};
		case "t": return {
			text: "	",
			next: nextIndex + 1
		};
		case "b": return {
			text: "\b",
			next: nextIndex + 1
		};
		case "f": return {
			text: "\f",
			next: nextIndex + 1
		};
		case "v": return {
			text: "\v",
			next: nextIndex + 1
		};
		case "0": return {
			text: "\0",
			next: nextIndex + 1
		};
		case "\n": return {
			text: "",
			next: nextIndex + 1
		};
		case "\r": return {
			text: "",
			next: source[nextIndex + 1] === "\n" ? nextIndex + 2 : nextIndex + 1
		};
		case "x": {
			const hex = source.slice(nextIndex + 1, nextIndex + 3);
			if (/^[0-9a-fA-F]{2}$/.test(hex)) return {
				text: String.fromCharCode(Number.parseInt(hex, 16)),
				next: nextIndex + 3
			};
			return {
				text: "x",
				next: nextIndex + 1
			};
		}
		case "u": {
			if (source[nextIndex + 1] === "{") {
				const end = source.indexOf("}", nextIndex + 2);
				if (end !== -1) {
					const hex = source.slice(nextIndex + 2, end);
					if (/^[0-9a-fA-F]+$/.test(hex) && hex.length <= 6) return {
						text: String.fromCodePoint(Number.parseInt(hex, 16)),
						next: end + 1
					};
				}
			}
			const hex = source.slice(nextIndex + 1, nextIndex + 5);
			if (/^[0-9a-fA-F]{4}$/.test(hex)) return {
				text: String.fromCharCode(Number.parseInt(hex, 16)),
				next: nextIndex + 5
			};
			return {
				text: "u",
				next: nextIndex + 1
			};
		}
		default: return {
			text: escaped,
			next: nextIndex + 1
		};
	}
}
function scanNodeRemovals(source, options, sourceContext) {
	const findings = [];
	for (const match of source.matchAll(/\b(rmSync|rmdirSync|rimraf(?:\.sync)?|removeSync|emptyDirSync|rmdir|rm)\s*\(/g)) {
		const name = match[1]?.toLowerCase() ?? "";
		const openIndex = (match.index ?? 0) + match[0].lastIndexOf("(");
		const close = findMatchingParen(source, openIndex);
		const body = source.slice(openIndex + 1, close === -1 ? Math.min(source.length, openIndex + 601) : close);
		if (!(name === "rmdir" || name === "rmdirsync" || name === "rimraf" || name === "rimraf.sync" || name === "removesync" || name === "emptydirsync") && !/\brecursive\s*:\s*true\b/.test(body)) continue;
		const first = splitTopLevelJs(body, ",")[0];
		if (first === void 0) continue;
		const raw = evaluateJsPathExpression(first, options);
		if (raw === void 0) continue;
		const target = normalizeWindowsPath(raw, options.cwd);
		if (target === void 0 || hasWildcard(target)) continue;
		if (!isDriveCPath(target) || isInTemporaryRoot(target, options.tempRoots)) continue;
		findings.push(makeFinding(target, first.trim(), sourceContext));
	}
	return findings;
}
function findMatchingParen(source, openIndex) {
	let depth = 0;
	let quote;
	for (let index = openIndex; index < source.length; index += 1) {
		const char = source[index];
		if (quote !== void 0) {
			if (char === "\\") {
				index += 1;
				continue;
			}
			if (char === quote) quote = void 0;
			continue;
		}
		if (char === "\"" || char === "'" || char === "`") {
			quote = char;
			continue;
		}
		if (char === "(") depth += 1;
		else if (char === ")") {
			depth -= 1;
			if (depth === 0) return index;
		}
	}
	return -1;
}
function splitTopLevelJs(text, separator) {
	const parts = [];
	let start = 0;
	let depth = 0;
	let quote;
	for (let index = 0; index < text.length; index += 1) {
		const char = text[index];
		if (quote !== void 0) {
			if (char === "\\") {
				index += 1;
				continue;
			}
			if (char === quote) quote = void 0;
			continue;
		}
		if (char === "\"" || char === "'" || char === "`") {
			quote = char;
			continue;
		}
		if (char === "(" || char === "[" || char === "{") depth += 1;
		else if (char === ")" || char === "]" || char === "}") depth -= 1;
		else if (depth === 0 && char === separator) {
			parts.push(text.slice(start, index));
			start = index + 1;
		}
	}
	parts.push(text.slice(start));
	return parts;
}
function stripOuterParens(text) {
	let current = text.trim();
	while (current.startsWith("(") && current.endsWith(")")) {
		let depth = 0;
		let quote;
		let closesAtEnd = false;
		for (let index = 0; index < current.length; index += 1) {
			const char = current[index];
			if (quote !== void 0) {
				if (char === "\\") index += 1;
				else if (char === quote) quote = void 0;
				continue;
			}
			if (char === "\"" || char === "'" || char === "`") {
				quote = char;
				continue;
			}
			if (char === "(") depth += 1;
			else if (char === ")") {
				depth -= 1;
				if (depth === 0) {
					closesAtEnd = index === current.length - 1;
					break;
				}
			}
		}
		if (!closesAtEnd) break;
		current = current.slice(1, -1).trim();
	}
	return current;
}
function evaluateJsPathExpression(expression, options) {
	const text = stripOuterParens(expression);
	if (text === "") return void 0;
	const plusParts = splitTopLevelJs(text, "+");
	if (plusParts.length > 1) {
		const values = [];
		for (const part of plusParts) {
			const value = evaluateJsPathExpression(part, options);
			if (value === void 0) return void 0;
			values.push(value);
		}
		return values.join("");
	}
	if (text.startsWith("'") && text.endsWith("'") || text.startsWith("\"") && text.endsWith("\"")) {
		const quote = text[0];
		const literal = readQuotedString(text, 1, quote);
		if (literal.next === text.length) return literal.value;
		return;
	}
	if (text.startsWith("`") && text.endsWith("`")) return evaluateTemplateLiteral(text.slice(1, -1), options);
	if (/^(?:os\.)?homedir\s*\(\s*\)$/.test(text)) return options.home;
	if (/^(?:os\.)?tmpdir\s*\(\s*\)$/.test(text)) return options.tempRoots[0];
	const envMatch = /^process\.env\.([A-Za-z_][A-Za-z0-9_]*)$/.exec(text);
	if (envMatch?.[1] !== void 0) return lookupEnvWithFallback(options.env ?? {}, envMatch[1], options);
	const call = /^(?:path\.)?(join|resolve)\s*\(([\s\S]*)\)$/.exec(text);
	if (call?.[1] !== void 0 && call[2] !== void 0) {
		const rawArgs = splitTopLevelJs(call[2], ",");
		const values = [];
		for (const rawArg of rawArgs) {
			const value = evaluateJsPathExpression(rawArg, options);
			if (value === void 0) return void 0;
			values.push(value);
		}
		if (values.length === 0) return void 0;
		if (call[1] === "join") return path.win32.join(...values);
		const cwd = options.cwd;
		if (cwd !== void 0 && /^[A-Za-z]:[\\/]/.test(cwd)) return path.win32.resolve(cwd, ...values);
		if (/^[A-Za-z]:[\\/]/.test(values[0])) return path.win32.resolve(values[0], ...values.slice(1));
		return;
	}
}
function evaluateTemplateLiteral(inner, options) {
	let output = "";
	let index = 0;
	while (index < inner.length) {
		const char = inner[index];
		if (char === "\\") {
			const decoded = decodeJsEscape(inner, index);
			output += decoded.text;
			index = decoded.next;
			continue;
		}
		if (char === "$" && inner[index + 1] === "{") {
			const end = findMatchingBrace(inner, index + 1);
			if (end === -1) return void 0;
			const value = evaluateJsPathExpression(inner.slice(index + 2, end), options);
			if (value === void 0) return void 0;
			output += value;
			index = end + 1;
			continue;
		}
		output += char;
		index += 1;
	}
	return output;
}
function findMatchingBrace(text, openIndex) {
	let depth = 0;
	let quote;
	for (let index = openIndex; index < text.length; index += 1) {
		const char = text[index];
		if (quote !== void 0) {
			if (char === "\\") index += 1;
			else if (char === quote) quote = void 0;
			continue;
		}
		if (char === "\"" || char === "'" || char === "`") {
			quote = char;
			continue;
		}
		if (char === "{") depth += 1;
		else if (char === "}") {
			depth -= 1;
			if (depth === 0) return index;
		}
	}
	return -1;
}
function decodeJsString(text) {
	let output = "";
	let index = 0;
	while (index < text.length) {
		if (text[index] === "\\") {
			const decoded = decodeJsEscape(text, index);
			output += decoded.text;
			index = decoded.next;
			continue;
		}
		output += text[index];
		index += 1;
	}
	return output;
}
function analyzePythonSource(source, options, sourceContext, run, depth) {
	const findings = [];
	for (const value of collectPythonStrings(source)) {
		if (!mightContainPowerShellDeletion(value)) continue;
		if (depth >= maxDepth(options)) continue;
		findings.push(...analyzePowerShellSource(value, options, sourceContext, run, depth + 1));
	}
	for (const match of source.matchAll(/\b(?:shutil\.rmtree|rmtree|os\.rmdir|os\.removedirs|\.rmdir)\s*\(/g)) {
		const openIndex = (match.index ?? 0) + match[0].lastIndexOf("(");
		const close = findMatchingParen(source, openIndex);
		const first = splitTopLevelJs(source.slice(openIndex + 1, close === -1 ? Math.min(source.length, openIndex + 601) : close), ",")[0];
		if (first === void 0) continue;
		for (const target of pythonTargets(first, options)) findings.push(makeFinding(target, first.trim(), sourceContext));
	}
	return findings;
}
function collectPythonStrings(source) {
	const strings = [];
	let index = 0;
	while (index < source.length) {
		const char = source[index];
		if (char === "#") {
			while (index < source.length && source[index] !== "\n") index += 1;
			continue;
		}
		if (char === "'" || char === "\"") {
			const delimiter = source.startsWith(char.repeat(3), index) ? char.repeat(3) : char;
			index += delimiter.length;
			let value = "";
			while (index < source.length) {
				if (source.startsWith(delimiter, index)) {
					index += delimiter.length;
					break;
				}
				if (source[index] === "\\") {
					const decoded = decodeJsEscape(source, index);
					value += decoded.text;
					index = decoded.next;
					continue;
				}
				value += source[index];
				index += 1;
			}
			strings.push(value);
			continue;
		}
		index += 1;
	}
	return strings;
}
function pythonTargets(expression, options) {
	const targets = [];
	const text = expression.trim();
	if (text === "") return targets;
	if (/\bPath\.home\(\)|\bPath\(\s*['"]~['"]\s*\)\.expanduser\(\)|\bos\.path\.expanduser\(\s*['"]~['"]\s*\)/.test(text)) targets.push(options.home);
	for (const match of text.matchAll(/(['"])((?:\\.|(?!\1)[\s\S])*)\1/g)) {
		const literal = decodeJsString(match[2] ?? "");
		if (/^[A-Za-z]:[\\/]/.test(literal)) {
			const normalized = normalizeWindowsPath(literal, options.cwd);
			if (normalized !== void 0) targets.push(normalized);
		}
	}
	for (const match of text.matchAll(/\b(?:os\.environ(?:\.get)?\s*\(\s*|os\.getenv\s*\(\s*|os\.environ\s*\[\s*)(['"])(USERPROFILE|HOME|TEMP|TMP)\1/g)) {
		const name = match[2];
		if (name !== void 0) {
			const value = lookupEnvWithFallback(options.env ?? {}, name, options);
			if (value !== void 0) targets.push(value);
		}
	}
	return targets.map((value) => normalizeWindowsPath(value, options.cwd)).filter((value) => value !== void 0).filter((value) => isDriveCPath(value) && !isInTemporaryRoot(value, options.tempRoots));
}
//#endregion
//#region
/** The two-stage delete guard: warn once per turn, then require an approval grant. */
/** Tool the agent must call to turn a repeated risk into a user approval prompt. */
var APPROVAL_TOOL_NAME = "request_directory_delete_approval";
var MAX_APPROVAL_DIRECTORIES = 20;
var MAX_LISTED_FINDINGS = 12;
var MAX_REASON_CHARS = 6e3;
var MAX_SHORT_TEXT = 300;
var MAX_APPROVAL_REASON_TEXT = 2e3;
function describeError(error) {
	return error instanceof Error ? error.message : String(error);
}
function clip(value, limit) {
	if (value.length <= limit) return value;
	if (limit <= 1) return "…".slice(0, Math.max(0, limit));
	return `${value.slice(0, limit - 1)}…`;
}
function oneLine(value, limit) {
	return clip(value.replace(/[\r\n\t]+/g, " ").trim(), limit);
}
function isObject(value) {
	return value !== null && typeof value === "object";
}
function sessionOf(exec) {
	if (!isObject(exec)) return void 0;
	const agent = exec["agent"];
	if (!isObject(agent)) return void 0;
	const session = agent["session"];
	return isObject(session) ? session : void 0;
}
function turnKeyOf(session) {
	try {
		const events = session?.snapshotEvents;
		if (typeof events !== "function") return "untracked";
		const list = events.call(session);
		if (!Array.isArray(list)) return "untracked";
		for (let index = list.length - 1; index >= 0; index -= 1) {
			const event = list[index];
			if (!isObject(event)) continue;
			if (event["type"] !== "user/message") continue;
			const data = event["data"];
			if (!isObject(data)) continue;
			const source = data["source"];
			if (!isObject(source) || source["kind"] !== "user") continue;
			return `seq:${String(event["seq"] ?? "")}`;
		}
	} catch {}
	return "untracked";
}
function dedupeFindings(findings) {
	const seen = /* @__PURE__ */ new Set();
	const unique = [];
	for (const finding of findings) {
		const key = pathKey(finding.target);
		if (seen.has(key)) continue;
		seen.add(key);
		unique.push(finding);
	}
	return unique;
}
function isCovered(target, state) {
	for (const grant of state.grants) if (isUnderOrEqual(target, grant)) return true;
	return false;
}
/** Add a grant unless an existing one already covers it; prune redundant descendants. */
function addGrant(state, target) {
	for (const grant of state.grants) if (isUnderOrEqual(target, grant)) return false;
	for (const grant of [...state.grants]) if (isUnderOrEqual(grant, target)) state.grants.delete(grant);
	state.grants.add(target);
	return true;
}
function describeFindings(findings) {
	const lines = [];
	for (const finding of findings.slice(0, MAX_LISTED_FINDINGS)) {
		const origin = finding.origin.trim();
		const originPart = origin !== "" && origin !== finding.target ? ` (via ${oneLine(origin, 140)})` : "";
		const scriptPart = finding.scriptPath !== void 0 ? ` (in ${oneLine(finding.scriptPath, 180)})` : "";
		lines.push(`- ${clip(finding.target, MAX_SHORT_TEXT)}${originPart}${scriptPart}`);
	}
	if (findings.length > MAX_LISTED_FINDINGS) lines.push(`- ... and ${findings.length - MAX_LISTED_FINDINGS} more target(s)`);
	return lines.join("\n");
}
function renderRiskDenial(findings, firstThisTurn) {
	const header = "Blocked before execution: this operation could delete directories on drive C: outside the user's temporary directory:";
	const list = describeFindings(findings);
	const nothing = "Nothing was executed.";
	const fix = "Fix the operation instead of trying to bypass this check. Do not rename or re-express variables while keeping the dangerous target, switch to another shell, command, or API, encode or obfuscate the command, spawn a subprocess, or move the deletion into a script to evade this check. Use an explicit path that you have verified is inside the user's temporary directory (or another safe location), then retry the corrected operation.";
	const approval = `If the deletion is genuinely required, call ${APPROVAL_TOOL_NAME} with directories (the exact directories you intend to delete) and reason (why it is necessary). After the user approves, those directories and their subdirectories are allowed for the rest of this session.`;
	if (firstThisTurn) return clip(`${header}\n${list}\n\n${nothing}\n\n${fix}\n\n${approval}`, MAX_REASON_CHARS);
	return clip(`${header}\n${list}\n\n${nothing}\n\nThis turn's repair instruction has already been given. Either fix the target or call ${APPROVAL_TOOL_NAME} with directories and reason; direct retries of this risky deletion will not execute.`, MAX_REASON_CHARS);
}
function buildApprovalAuditReason(directories, reason) {
	return clip(`Directory deletion approval requested. Directories: ${directories.join(", ")}. Agent reason: ${reason}`, MAX_REASON_CHARS);
}
function buildApprovalDisplayReason(directories, reason) {
	const bullets = directories.map((directory) => `- ${directory}`).join("\n");
	const shownReason = clip(reason, MAX_APPROVAL_REASON_TEXT);
	return {
		en: `The agent requests session-wide approval to delete these directories on drive C: outside your temporary directory:\n${bullets}\n\nAgent reason: ${shownReason}\n\nApproving allows deleting these directories and their subdirectories for the rest of this session.`,
		zh: `AI 请求在本会话内获准删除以下 C 盘目录（不在用户临时目录内）：\n${bullets}\n\nAI 给出的理由：${shownReason}\n\n批准后，本会话内删除这些目录及其子目录将直接通过。`
	};
}
function approvalToolDescription() {
	return [
		"Request the user's approval to delete directories on drive C: outside the user's temporary directory.",
		"Call this only when a directory deletion was blocked and you have checked that the directories and the reason are correct.",
		"`directories` must list the exact directories you intend to delete (absolute paths, or paths relative to the current working directory).",
		"`reason` is shown to the user and must explain concretely why the deletion is necessary.",
		"When the user approves, those directories and their subdirectories are allowed for the rest of this session; then retry the actual deletion.",
		"This tool does not delete anything itself and cannot substitute for the actual operation."
	].join(" ");
}
function approvalToolOutputSchema() {
	return {
		type: "object",
		properties: {
			ok: { type: "boolean" },
			directories: {
				type: "array",
				items: { type: "string" }
			},
			message: { type: "string" }
		},
		required: [
			"ok",
			"directories",
			"message"
		],
		additionalProperties: false
	};
}
function approvalToolRender(_args, value) {
	if (isObject(value) && typeof value["message"] === "string") return [{
		type: "text",
		text: value["message"]
	}];
	return [{
		type: "text",
		text: JSON.stringify(value, null, 2)
	}];
}
/**
* Create one guard instance. State is per instance, keyed by live Session.
* @param runtime - host filesystem and session helpers.
* @returns pre-execute handler and the approval tool definition.
*/
function createGuard(runtime) {
	const states = /* @__PURE__ */ new WeakMap();
	const fallbackState = {
		warnedTurn: void 0,
		grants: /* @__PURE__ */ new Set()
	};
	const stateOf = (session) => {
		if (session === void 0) return fallbackState;
		const key = session;
		const existing = states.get(key);
		if (existing !== void 0) return existing;
		const created = {
			warnedTurn: void 0,
			grants: /* @__PURE__ */ new Set()
		};
		states.set(key, created);
		return created;
	};
	const scanOptions = async (exec) => ({
		home: runtime.home,
		tempRoots: runtime.tempRoots,
		cwd: await runtime.getCwd(exec),
		env: runtime.env,
		isDirectory: runtime.isDirectory,
		readFile: runtime.readFile
	});
	const resolveApprovalArguments = async (rawArgs, exec) => {
		if (!isObject(rawArgs)) return {
			ok: false,
			message: "arguments must be an object with directories and reason"
		};
		const directories = rawArgs["directories"];
		const reason = rawArgs["reason"];
		if (!Array.isArray(directories) || directories.length === 0 || directories.length > MAX_APPROVAL_DIRECTORIES) return {
			ok: false,
			message: `directories must be a non-empty array of at most ${MAX_APPROVAL_DIRECTORIES} directory paths`
		};
		if (typeof reason !== "string" || reason.trim() === "") return {
			ok: false,
			message: "reason must be a non-empty string"
		};
		const cwd = await runtime.getCwd(exec);
		const normalized = [];
		const seen = /* @__PURE__ */ new Set();
		for (const item of directories) {
			if (typeof item !== "string" || item.trim() === "" || item.length > 1024) return {
				ok: false,
				message: "each directories entry must be a non-empty string under 1024 characters"
			};
			const directory = normalizeWindowsPath(item.trim(), cwd);
			if (directory === void 0) return {
				ok: false,
				message: `directory path cannot be resolved to an absolute Windows path: ${oneLine(item, 160)}`
			};
			const key = pathKey(directory);
			if (seen.has(key)) continue;
			seen.add(key);
			normalized.push(directory);
		}
		return {
			ok: true,
			value: {
				directories: normalized,
				reason: reason.trim()
			}
		};
	};
	const handleApprovalRequest = async (exec, next) => {
		const session = sessionOf(exec);
		if (session === void 0) return {
			kind: "deny",
			reason: `${APPROVAL_TOOL_NAME} requires an active agent session; nothing was executed.`
		};
		let parsed;
		try {
			parsed = await resolveApprovalArguments(exec.arguments, exec);
		} catch (error) {
			runtime.log?.(`delete-guard: approval argument check failed: ${describeError(error)}`);
			return {
				kind: "deny",
				reason: `${APPROVAL_TOOL_NAME} could not validate its arguments; nothing was executed or approved.`
			};
		}
		if (!parsed.ok) return {
			kind: "deny",
			reason: `${APPROVAL_TOOL_NAME} was not accepted: ${parsed.message}. Nothing was executed.`
		};
		const { directories, reason } = parsed.value;
		const state = stateOf(session);
		if (directories.filter((directory) => !isCovered(directory, state)).length === 0) return next();
		return {
			kind: "ask",
			reason: buildApprovalAuditReason(directories, reason),
			displayReason: buildApprovalDisplayReason(directories, reason)
		};
	};
	const handle = async (exec, next) => {
		const name = isObject(exec) && typeof exec["name"] === "string" ? exec["name"] : "";
		const session = sessionOf(exec);
		if (name === "request_directory_delete_approval") {
			if (session !== void 0 && !runtime.isEnabled(session)) return {
				kind: "deny",
				reason: `${APPROVAL_TOOL_NAME} is only available in the full-access permission mode; nothing was approved.`
			};
			return handleApprovalRequest(exec, next);
		}
		if (!isGuardedToolName(name)) return next();
		if (!runtime.isEnabled(session)) return next();
		let findings;
		try {
			const options = await scanOptions(exec);
			findings = dedupeFindings(analyzeToolCall(name, isObject(exec) ? exec["arguments"] : void 0, options));
		} catch (error) {
			runtime.log?.(`delete-guard: scan failed, allowing the call: ${describeError(error)}`);
			return next();
		}
		if (findings.length === 0) return next();
		const state = stateOf(session);
		const unapproved = findings.filter((finding) => !isCovered(finding.target, state));
		if (unapproved.length === 0) return next();
		const turnKey = turnKeyOf(session);
		const firstThisTurn = state.warnedTurn !== turnKey;
		if (firstThisTurn) state.warnedTurn = turnKey;
		return {
			kind: "deny",
			reason: renderRiskDenial(unapproved, firstThisTurn)
		};
	};
	return {
		handle,
		approvalTool: {
			name: APPROVAL_TOOL_NAME,
			description: approvalToolDescription(),
			parameters: {
				type: "object",
				properties: {
					directories: {
						type: "array",
						items: { type: "string" },
						description: `Exact directory paths to delete (absolute, or relative to the current working directory); at most ${MAX_APPROVAL_DIRECTORIES}.`
					},
					reason: {
						type: "string",
						description: "Concrete explanation for the user of why these directories must be deleted."
					}
				},
				required: ["directories", "reason"],
				additionalProperties: false
			},
			output: {
				schema: approvalToolOutputSchema(),
				render: approvalToolRender
			},
			async execute(rawArgs, exec) {
				const session = sessionOf(exec);
				if (session === void 0) throw new Error("delete-guard: approval requires an active agent session");
				if (!runtime.isEnabled(session)) return {
					ok: false,
					directories: [],
					message: "delete-guard is not active in the current permission mode; no approval was recorded."
				};
				const parsed = await resolveApprovalArguments(rawArgs, exec);
				if (!parsed.ok) throw new Error(`delete-guard: ${parsed.message}`);
				const state = stateOf(session);
				const newlyApproved = [];
				for (const directory of parsed.value.directories) if (addGrant(state, directory)) newlyApproved.push(directory);
				const message = newlyApproved.length > 0 ? `Approved for the rest of this session: ${newlyApproved.join(", ")}. Retry the deletion now; targets inside those directories (including subdirectories) will pass without another prompt.` : `These directories are already approved for this session: ${parsed.value.directories.join(", ")}. Retry the deletion now.`;
				return {
					ok: true,
					directories: parsed.value.directories,
					message
				};
			}
		}
	};
}
//#endregion
//#region
/** Host half: install the pre-execute gate and its directory-delete approval tool. */
var inject = [
	"tools",
	"workingDirectory",
	"permissionPresets",
	"sandboxPolicy"
];
var MAX_SCRIPT_BYTES = 524288;
var AUTO_REVIEW_PRESET = "auto";
var FULL_ACCESS_SANDBOX_MODE = "danger-full-access";
function normalizeRoot(root) {
	if (root.trim() === "") return void 0;
	const windows = normalizeWindowsPath(root);
	if (windows !== void 0) return windows;
	return path.resolve(root).replace(/[\\/]+$/, "") || path.sep;
}
function temporaryRoots() {
	const roots = [os.tmpdir(), path.join(os.homedir(), "AppData", "Local", "Temp")];
	const unique = [];
	const seen = /* @__PURE__ */ new Set();
	for (const root of roots) {
		const normalized = normalizeRoot(root);
		if (normalized === void 0) continue;
		const key = normalized.toLowerCase();
		if (seen.has(key)) continue;
		seen.add(key);
		unique.push(normalized);
	}
	return unique;
}
function isDirectory(targetPath) {
	try {
		return fs.statSync(targetPath).isDirectory();
	} catch {
		return false;
	}
}
function readScriptFile(scriptPath) {
	try {
		const stat = fs.statSync(scriptPath);
		if (!stat.isFile() || stat.size > MAX_SCRIPT_BYTES) return void 0;
		return fs.readFileSync(scriptPath, "utf8");
	} catch {
		return;
	}
}
/**
* Enable this guard only while the session is in the full-access file mode,
* excluding the experimental Auto-review preset (which shares the full-access
* sandbox but already runs its own model review).
* @param ctx - Cordis host context.
* @param session - live session whose permission mode is checked.
* @returns true when the guard should observe and gate tool calls.
*/
function isGuardEnabled(ctx, session) {
	if (session === null || typeof session !== "object") return false;
	try {
		if (ctx.permissionPresets.current(session) === AUTO_REVIEW_PRESET) return false;
		return ctx.sandboxPolicy.resolve({ session }).mode === FULL_ACCESS_SANDBOX_MODE;
	} catch {
		return false;
	}
}
async function resolveCwd(ctx, exec) {
	let base;
	const agent = exec?.agent;
	if (agent !== void 0 && ctx.workingDirectory !== void 0 && typeof ctx.workingDirectory.ensure === "function") try {
		const value = await ctx.workingDirectory.ensure(agent, exec?.signal);
		if (typeof value === "string" && value.trim() !== "") base = value;
	} catch {
		base = void 0;
	}
	if (base === void 0) base = process.cwd();
	const args = exec?.arguments;
	const workdir = args !== null && typeof args === "object" && typeof args.workdir === "string" ? args.workdir.trim() : "";
	if (workdir === "") return base;
	if (/^[A-Za-z]:[\\/]/.test(workdir)) return path.win32.normalize(workdir);
	if (/^[A-Za-z]:[\\/]/.test(base)) return path.win32.resolve(base, workdir);
	if (path.isAbsolute(workdir)) return path.normalize(workdir);
	return path.resolve(base, workdir);
}
/**
* Install the guard. The listener is prepended so no other policy listener can
* let a risky deletion slip through before this check sees it.
* @param ctx - Cordis host context with `tools` and `workingDirectory`.
*/
function apply(ctx) {
	const guard = createGuard({
		home: os.homedir(),
		tempRoots: temporaryRoots(),
		env: process.env,
		isDirectory,
		readFile: readScriptFile,
		getCwd: (exec) => resolveCwd(ctx, exec),
		isEnabled: (session) => isGuardEnabled(ctx, session),
		log: (message) => {
			try {
				ctx.logger?.warn?.(message);
			} catch {}
		}
	});
	ctx.effect(() => {
		const stopListener = ctx.on("tools/pre-execute", (exec, next) => guard.handle(exec, next), { prepend: true });
		const stopTool = ctx.tools.register(guard.approvalTool);
		return () => {
			try {
				stopListener?.();
			} catch {}
			try {
				stopTool?.();
			} catch {}
		};
	}, "delete-guard lifecycle");
}
//#endregion
export { apply, inject };
