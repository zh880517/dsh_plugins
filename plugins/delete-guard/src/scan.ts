/**
 * Heuristic scanner for directory deletions on drive C:.
 *
 * It reads PowerShell command text (and, when a command launches a local
 * script, the script content) and reports operations that could remove a C:
 * directory outside the user's temporary directory. It never executes any of
 * the scanned text and never touches the filesystem except through callbacks
 * supplied by the host.
 */

import path from 'node:path';
import {
  hasWildcard,
  isDriveCPath,
  isInTemporaryRoot,
  normalizeWindowsPath,
  pathKey,
  resolvePathTarget,
} from './paths.js';

export interface ScanOptions {
  readonly home: string;
  readonly tempRoots: readonly string[];
  readonly cwd?: string | undefined;
  readonly env?: Record<string, string | undefined>;
  readonly isDirectory?: (targetPath: string) => boolean;
  readonly readFile?: (scriptPath: string) => string | undefined;
  readonly maxScriptDepth?: number;
}

export interface RiskFinding {
  readonly target: string;
  readonly origin: string;
  readonly source: 'command' | 'script';
  readonly scriptPath?: string;
}

type SourceKind = 'command' | 'script';

interface SourceContext {
  readonly source: SourceKind;
  readonly scriptPath?: string;
  readonly scriptDir?: string;
}

interface Segment {
  text: string;
  expandable: boolean;
  quoted: boolean;
}

interface Token {
  readonly segments: Segment[];
}

interface ScanRun {
  readonly visited: Set<string>;
}

interface PowerShellState {
  readonly vars: Map<string, string>;
  readonly env: Record<string, string | undefined>;
}

interface PowerShellContext {
  readonly options: ScanOptions;
  readonly source: SourceContext;
  readonly run: ScanRun;
}

const GUARDED_TOOLS = new Set(['pwsh', 'powershell']);
const DEFAULT_MAX_SCRIPT_DEPTH = 2;

const DELETE_VERBS = new Set(['remove-item', 'ri', 'rm', 'del', 'erase', 'rd', 'rmdir']);
const RECURSIVE_FLAGS = new Set(['-recurse', '-recursive', '-rec', '-r']);
const FORCE_FLAGS = new Set(['-force', '-fo', '-f']);
const VALUE_PARAMETERS = new Set([
  '-erroraction', '-ea', '-filter', '-include', '-exclude', '-credential',
  '-depth', '-stream', '-attributes',
]);
const AUTOMATIC_VARIABLES = new Set([
  'home', 'pwd', 'profile', 'pshome', 'psscriptroot', 'pscommandpath',
  'myinvocation', 'executioncontext',
]);
const SCRIPT_EXTENSIONS = new Set(['.ps1', '.mjs', '.js', '.cjs', '.py']);
const JS_SCRIPT_EXTENSIONS = new Set(['.mjs', '.js', '.cjs']);
const RUNNERS = new Set(['node', 'python', 'python3', 'py', 'pwsh', 'powershell']);

/** Whether a tool name is a shell tool this guard inspects. */
export function isGuardedToolName(name: string): boolean {
  return GUARDED_TOOLS.has(name.toLowerCase());
}

/**
 * Inspect one tool call for risky C:-drive directory deletions.
 * @param toolName - tool being executed.
 * @param args - parsed tool arguments.
 * @param options - filesystem/session facts used by the scanner.
 * @returns risk findings; an empty list means the call was not recognized as risky.
 */
export function analyzeToolCall(toolName: string, args: unknown, options: ScanOptions): RiskFinding[] {
  if (!isGuardedToolName(toolName)) return [];
  if (typeof args !== 'object' || args === null) return [];
  const command = (args as { readonly command?: unknown }).command;
  if (typeof command !== 'string' || command.trim() === '') return [];
  return analyzePowerShellCommand(command, options);
}

/** Inspect a standalone PowerShell command string. */
export function analyzePowerShellCommand(command: string, options: ScanOptions): RiskFinding[] {
  return analyzePowerShellSource(
    command,
    options,
    { source: 'command' },
    { visited: new Set<string>() },
    0,
  );
}

function makeFinding(target: string, origin: string, source: SourceContext): RiskFinding {
  return {
    target,
    origin,
    source: source.source,
    ...(source.source === 'script' && source.scriptPath !== undefined ? { scriptPath: source.scriptPath } : {}),
  };
}

function maxDepth(options: ScanOptions): number {
  return options.maxScriptDepth ?? DEFAULT_MAX_SCRIPT_DEPTH;
}

function analyzePowerShellSource(
  sourceText: string,
  options: ScanOptions,
  source: SourceContext,
  run: ScanRun,
  depth: number,
): RiskFinding[] {
  const state: PowerShellState = { vars: new Map(), env: { ...(options.env ?? {}) } };
  const findings: RiskFinding[] = [];
  for (const tokens of tokenizePowerShell(sourceText)) {
    if (tokens.length === 0) continue;
    if (applyAssignment(tokens, state, { options, source, run })) continue;
    const commandIndex = commandStartIndex(tokens);
    if (commandIndex >= tokens.length) continue;
    findings.push(...scanRunnerInvocation(tokens, commandIndex, state, { options, source, run }, depth));
    findings.push(...scanDeletionStatement(tokens, commandIndex, state, { options, source, run }));
  }
  return findings;
}

function commandStartIndex(tokens: readonly Token[]): number {
  let index = 0;
  while (index < tokens.length) {
    const token = tokens[index]!;
    if (tokenHasQuoted(token)) break;
    const text = tokenText(token);
    if (text === '&' || text === '.') {
      index += 1;
      continue;
    }
    break;
  }
  return index;
}

function commandVerb(token: Token): string {
  const raw = tokenText(token).trim().toLowerCase();
  const separator = Math.max(raw.lastIndexOf('\\'), raw.lastIndexOf('/'));
  const name = separator === -1 ? raw : raw.slice(separator + 1);
  return name.replace(/\.(?:exe|ps1)$/i, '');
}

function normalizeFlagName(name: string): string {
  return name.toLowerCase();
}

function switchValue(attached: string | undefined): boolean | undefined {
  if (attached === undefined) return true;
  const value = attached.trim().toLowerCase();
  if (value === '$true' || value === 'true' || value === '1') return true;
  if (value === '$false' || value === 'false' || value === '0') return false;
  return undefined;
}

function literalToken(text: string): Token {
  return { segments: [{ text, expandable: true, quoted: false }] };
}

function scanDeletionStatement(
  tokens: readonly Token[],
  commandIndex: number,
  state: PowerShellState,
  context: PowerShellContext,
): RiskFinding[] {
  const commandToken = tokens[commandIndex]!;
  const verb = commandVerb(commandToken);
  if (!DELETE_VERBS.has(verb)) return [];
  const cmdStyle = verb === 'rd' || verb === 'rmdir' || verb === 'del' || verb === 'erase';
  let recursive = false;
  let dry = false;
  const targets: Token[] = [];

  for (let index = commandIndex + 1; index < tokens.length; index += 1) {
    const token = tokens[index]!;
    if (tokenHasQuoted(token)) {
      targets.push(token);
      continue;
    }
    const raw = tokenText(token);
    if (cmdStyle && (raw.toLowerCase() === '/s' || raw.toLowerCase() === '/q')) {
      if (raw.toLowerCase() === '/s') recursive = true;
      continue;
    }
    if (raw.startsWith('-') && raw.length > 1) {
      const colon = raw.indexOf(':');
      const name = normalizeFlagName(colon === -1 ? raw : raw.slice(0, colon));
      const attached = colon === -1 ? undefined : raw.slice(colon + 1);
      if (name === '-whatif' || name === '-dryrun') {
        if (switchValue(attached) !== false) dry = true;
        continue;
      }
      if (RECURSIVE_FLAGS.has(name)) {
        if (switchValue(attached) !== false) recursive = true;
        continue;
      }
      if (FORCE_FLAGS.has(name)) continue;
      if (name === '-path' || name === '-literalpath') {
        if (attached !== undefined && attached !== '') {
          targets.push(literalToken(attached));
        } else {
          const next = tokens[index + 1];
          if (next !== undefined) {
            targets.push(next);
            index += 1;
          }
        }
        continue;
      }
      if (VALUE_PARAMETERS.has(name)) {
        if (attached === undefined) index += 1;
        continue;
      }
      continue;
    }
    targets.push(token);
  }

  if (dry || targets.length === 0) return [];
  const findings: RiskFinding[] = [];
  for (const target of targets) {
    const origin = tokenText(target).trim();
    const expanded = expandToken(target, state, context);
    if (expanded === '' || containsUnresolvedSyntax(expanded)) continue;
    const resolved = resolvePathTarget(expanded, context.options.cwd, true);
    if (resolved === undefined) continue;
    const { path: absolute, wildcard } = resolved;
    if (!isDriveCPath(absolute) || isInTemporaryRoot(absolute, context.options.tempRoots)) continue;
    const directoryCapable = recursive || (wildcard ? false : context.options.isDirectory?.(absolute) === true);
    if (!directoryCapable) continue;
    findings.push(makeFinding(absolute, origin, context.source));
  }
  return findings;
}

function containsUnresolvedSyntax(value: string): boolean {
  return /[$`]/.test(value);
}

function applyAssignment(
  tokens: readonly Token[],
  state: PowerShellState,
  context: PowerShellContext,
): boolean {
  if (tokens.length < 2) return false;
  const first = tokens[0]!;
  const equals = tokens[1]!;
  if (tokenHasQuoted(first) || tokenHasQuoted(equals) || tokenText(equals) !== '=') return false;
  const name = variableNameFromToken(first);
  if (name === undefined) return false;
  const values = tokens.slice(2);
  let value: string | undefined;
  if (values.length === 1) {
    const expanded = expandToken(values[0]!, state, context);
    if (expanded !== '' && !expanded.includes('$') && !expanded.includes('`') && !expanded.startsWith('(')) {
      value = expanded;
    }
  }
  const lower = name.toLowerCase();
  if (lower.startsWith('env:')) {
    if (value !== undefined) state.env[name.slice(4)] = value;
    return true;
  }
  if (AUTOMATIC_VARIABLES.has(lower)) {
    // PowerShell automatic variables are read-only; an assignment does not
    // replace the value used by a later deletion.
    return true;
  }
  if (value !== undefined) state.vars.set(lower, value);
  return true;
}

function variableNameFromToken(token: Token): string | undefined {
  if (tokenHasQuoted(token)) return undefined;
  const text = tokenText(token).trim();
  const match = /^\$(?:\{([^{}]+)\}|([A-Za-z_][A-Za-z0-9_]*(?::[A-Za-z_][A-Za-z0-9_]*)?))$/.exec(text);
  return match?.[1] ?? match?.[2];
}

function lookupEnv(env: Record<string, string | undefined>, name: string): string | undefined {
  const lower = name.toLowerCase();
  for (const key of Object.keys(env)) {
    if (key.toLowerCase() === lower) {
      const value = env[key];
      if (value !== undefined) return value;
    }
  }
  return undefined;
}

function lookupEnvWithFallback(
  env: Record<string, string | undefined>,
  name: string,
  options: ScanOptions,
): string | undefined {
  const found = lookupEnv(env, name);
  if (found !== undefined) return found;
  const upper = name.toUpperCase();
  if (upper === 'USERPROFILE' || upper === 'HOME') return options.home;
  if (upper === 'TEMP' || upper === 'TMP') return options.tempRoots[0];
  return undefined;
}

function autoVariableValue(name: string, context: PowerShellContext): string | undefined {
  if (name === 'home') return context.options.home;
  if (name === 'pwd') return context.options.cwd;
  if (name === 'psscriptroot') return context.source.scriptDir;
  if (name === 'pscommandpath') return context.source.scriptPath;
  return undefined;
}

const VARIABLE_REFERENCE = /\$(?:\{([^{}]+)\}|([A-Za-z_][A-Za-z0-9_]*(?::[A-Za-z_][A-Za-z0-9_]*)?))/g;

function expandVariables(text: string, state: PowerShellState, context: PowerShellContext): string {
  return text.replace(
    VARIABLE_REFERENCE,
    (match: string, braced: string | undefined, bare: string | undefined): string => {
      const rawName = (braced ?? bare ?? '').trim();
      if (rawName === '') return match;
      const envMatch = /^env:([A-Za-z_][A-Za-z0-9_]*)$/i.exec(rawName);
      if (envMatch?.[1] !== undefined) {
        return lookupEnvWithFallback(state.env, envMatch[1], context.options) ?? match;
      }
      const lower = rawName.toLowerCase();
      const auto = autoVariableValue(lower, context);
      if (auto !== undefined) return auto;
      const known = state.vars.get(lower);
      return known ?? match;
    },
  );
}

function expandToken(token: Token, state: PowerShellState, context: PowerShellContext): string {
  let out = '';
  for (const segment of token.segments) {
    out += segment.expandable ? expandVariables(segment.text, state, context) : segment.text;
  }
  if (out === '~') return context.options.home;
  if (out.startsWith('~\\') || out.startsWith('~/')) return context.options.home + out.slice(1);
  return out;
}

function tokenText(token: Token): string {
  let text = '';
  for (const segment of token.segments) text += segment.text;
  return text;
}

function tokenHasQuoted(token: Token): boolean {
  return token.segments.some(segment => segment.quoted);
}

function tokenizePowerShell(source: string): Token[][] {
  const statements: Token[][] = [];
  let tokens: Token[] = [];
  let segments: Segment[] = [];
  let started = false;
  let quote: "'" | '"' | undefined;
  let variableBrace = false;

  const push = (text: string, expandable: boolean, quoted: boolean): void => {
    started = true;
    const last = segments[segments.length - 1];
    if (last !== undefined && last.expandable === expandable && last.quoted === quoted) {
      last.text += text;
    } else {
      segments.push({ text, expandable, quoted });
    }
  };
  const endToken = (): void => {
    if (started) {
      tokens.push({ segments });
      segments = [];
      started = false;
    }
  };
  const endStatement = (): void => {
    endToken();
    if (tokens.length > 0) {
      statements.push(tokens);
      tokens = [];
    }
    variableBrace = false;
  };

  for (let index = 0; index < source.length; index += 1) {
    const char = source[index]!;
    const next = source[index + 1];

    if (quote === "'") {
      if (char === "'") {
        if (next === "'") {
          push("'", false, true);
          index += 1;
        } else {
          quote = undefined;
        }
      } else {
        push(char, false, true);
      }
      continue;
    }
    if (quote === '"') {
      if (char === '`' && next !== undefined) {
        push(next, true, true);
        index += 1;
        continue;
      }
      if (char === '"') {
        if (next === '"') {
          push('"', true, true);
          index += 1;
        } else {
          quote = undefined;
        }
        continue;
      }
      push(char, true, true);
      continue;
    }

    if (variableBrace) {
      push(char, true, false);
      if (char === '}') variableBrace = false;
      continue;
    }
    if (char === '`' && next !== undefined) {
      if (next === '\n') {
        index += 1;
        continue;
      }
      if (next === '\r') {
        index += 1;
        if (source[index + 1] === '\n') index += 1;
        continue;
      }
      push(next, false, false);
      index += 1;
      continue;
    }
    if (char === '$' && next === '{') {
      push('$', true, false);
      push('{', true, false);
      index += 1;
      variableBrace = true;
      continue;
    }
    if (char === '#' && !started) {
      while (index + 1 < source.length && source[index + 1] !== '\n' && source[index + 1] !== '\r') {
        index += 1;
      }
      continue;
    }
    if (char === '<' && next === '#' && !started) {
      const end = source.indexOf('#>', index + 2);
      index = end === -1 ? source.length : end + 1;
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      started = true;
      continue;
    }
    if (char === ' ' || char === '\t') {
      endToken();
      continue;
    }
    if (char === '\n' || char === '\r' || char === ';') {
      endStatement();
      continue;
    }
    if (char === '|') {
      if (next === '|') index += 1;
      endStatement();
      continue;
    }
    if (char === '&' && next === '&') {
      index += 1;
      endStatement();
      continue;
    }
    if (char === '&') {
      push(char, true, false);
      continue;
    }
    if (char === '{' || char === '}') {
      endStatement();
      continue;
    }
    if (char === '(' || char === ')') {
      endToken();
      continue;
    }
    if (char === '=') {
      endToken();
      tokens.push({ segments: [{ text: '=', expandable: false, quoted: false }] });
      continue;
    }
    push(char, true, false);
  }
  endStatement();
  return statements;
}

// ---------------------------------------------------------------------------
// Script discovery and scanning
// ---------------------------------------------------------------------------

function isScriptExtension(file: string): boolean {
  return SCRIPT_EXTENSIONS.has(path.win32.extname(file).toLowerCase());
}

function expandScriptCandidate(
  token: Token,
  state: PowerShellState,
  context: PowerShellContext,
): string | undefined {
  const expanded = expandToken(token, state, context);
  if (expanded.trim() === '' || containsUnresolvedSyntax(expanded)) return undefined;
  if (!isScriptExtension(expanded)) return undefined;
  return normalizeWindowsPath(expanded, context.options.cwd);
}

function scanScriptPath(
  scriptPath: string,
  options: ScanOptions,
  run: ScanRun,
  depth: number,
): RiskFinding[] {
  if (depth > maxDepth(options)) return [];
  const key = pathKey(scriptPath);
  if (run.visited.has(key)) return [];
  run.visited.add(key);
  if (options.readFile === undefined) return [];
  const content = options.readFile(scriptPath);
  if (content === undefined) return [];
  const source: SourceContext = {
    source: 'script',
    scriptPath,
    scriptDir: path.win32.dirname(scriptPath),
  };
  const extension = path.win32.extname(scriptPath).toLowerCase();
  if (extension === '.ps1') {
    return analyzePowerShellSource(content, options, source, run, depth);
  }
  if (JS_SCRIPT_EXTENSIONS.has(extension)) {
    return analyzeJavaScriptSource(content, options, source, run, depth);
  }
  if (extension === '.py') {
    return analyzePythonSource(content, options, source, run, depth);
  }
  return [];
}

function scanRunnerInvocation(
  tokens: readonly Token[],
  commandIndex: number,
  state: PowerShellState,
  context: PowerShellContext,
  depth: number,
): RiskFinding[] {
  const commandToken = tokens[commandIndex]!;
  const directPath = expandScriptCandidate(commandToken, state, context);
  const findings: RiskFinding[] = [];
  if (directPath !== undefined) {
    findings.push(...scanScriptPath(directPath, context.options, context.run, depth + 1));
  }
  const commandName = commandVerb(commandToken);
  if (!RUNNERS.has(commandName)) return findings;
  const args = tokens.slice(commandIndex + 1);

  if (commandName === 'node') {
    for (let index = 0; index < args.length; index += 1) {
      const token = args[index]!;
      const raw = tokenText(token);
      if (!tokenHasQuoted(token) && raw.startsWith('-')) {
        if (raw === '-e' || raw === '--eval' || raw === '-p' || raw === '--print') {
          const codeToken = args[index + 1];
          if (codeToken !== undefined && depth < maxDepth(context.options)) {
            findings.push(...analyzeJavaScriptSource(expandToken(codeToken, state, context), context.options,
              context.source, context.run, depth + 1));
          }
          index += 1;
        }
        continue;
      }
      const scriptPath = expandScriptCandidate(token, state, context);
      if (scriptPath !== undefined) {
        findings.push(...scanScriptPath(scriptPath, context.options, context.run, depth + 1));
      }
    }
    return findings;
  }

  if (commandName === 'python' || commandName === 'python3' || commandName === 'py') {
    for (let index = 0; index < args.length; index += 1) {
      const token = args[index]!;
      const raw = tokenText(token);
      if (!tokenHasQuoted(token) && raw.startsWith('-')) {
        if (raw === '-c') {
          const codeToken = args[index + 1];
          if (codeToken !== undefined && depth < maxDepth(context.options)) {
            findings.push(...analyzePythonSource(expandToken(codeToken, state, context), context.options,
              context.source, context.run, depth + 1));
          }
          index += 1;
        } else if (raw === '-m') {
          index += 1;
        }
        continue;
      }
      const scriptPath = expandScriptCandidate(token, state, context);
      if (scriptPath !== undefined) {
        findings.push(...scanScriptPath(scriptPath, context.options, context.run, depth + 1));
      }
    }
    return findings;
  }

  if (commandName === 'pwsh' || commandName === 'powershell') {
    for (let index = 0; index < args.length; index += 1) {
      const token = args[index]!;
      const raw = tokenText(token);
      if (!tokenHasQuoted(token) && raw.startsWith('-')) {
        const lower = raw.toLowerCase();
        if (lower === '-file') {
          const scriptToken = args[index + 1];
          if (scriptToken !== undefined) {
            const scriptPath = expandScriptCandidate(scriptToken, state, context);
            if (scriptPath !== undefined) {
              findings.push(...scanScriptPath(scriptPath, context.options, context.run, depth + 1));
            }
          }
          index += 1;
        } else if (lower === '-command' || lower === '-c') {
          const code = args.slice(index + 1).map(token => expandToken(token, state, context)).join(' ');
          if (code !== '' && depth < maxDepth(context.options)) {
            findings.push(...analyzePowerShellSource(code, context.options, context.source, context.run, depth + 1));
          }
          break;
        } else if (lower === '-encodedcommand' || lower === '-ec' || lower === '-e') {
          const encoded = args[index + 1];
          if (encoded !== undefined) {
            const code = decodeEncodedPowerShell(expandToken(encoded, state, context));
            if (code !== undefined && depth < maxDepth(context.options)) {
              findings.push(...analyzePowerShellSource(code, context.options, context.source, context.run, depth + 1));
            }
          }
          break;
        }
        continue;
      }
      const scriptPath = expandScriptCandidate(token, state, context);
      if (scriptPath !== undefined) {
        findings.push(...scanScriptPath(scriptPath, context.options, context.run, depth + 1));
      }
    }
    return findings;
  }

  return findings;
}

function decodeEncodedPowerShell(encoded: string): string | undefined {
  try {
    const decoded = Buffer.from(encoded.trim(), 'base64').toString('utf16le');
    return decoded.trim() === '' ? undefined : decoded;
  } catch {
    return undefined;
  }
}

// ---------------------------------------------------------------------------
// JavaScript / Node scanning
// ---------------------------------------------------------------------------

function scanJavaScriptPath(
  source: string,
  options: ScanOptions,
  sourceContext: SourceContext,
  run: ScanRun,
  depth: number,
): RiskFinding[] {
  const findings: RiskFinding[] = [];
  for (const value of collectJavaScriptStrings(source)) {
    if (!mightContainPowerShellDeletion(value)) continue;
    if (depth >= maxDepth(options)) continue;
    findings.push(...analyzePowerShellSource(value, options, sourceContext, run, depth + 1));
  }
  findings.push(...scanNodeRemovals(source, options, sourceContext));
  return findings;
}

function analyzeJavaScriptSource(
  source: string,
  options: ScanOptions,
  sourceContext: SourceContext,
  run: ScanRun,
  depth: number,
): RiskFinding[] {
  return scanJavaScriptPath(source, options, sourceContext, run, depth);
}

function mightContainPowerShellDeletion(value: string): boolean {
  return /remove-item|\$home\b|\$HOME\b|\$env:(?:userprofile|home)\b/i.test(value);
}

function collectJavaScriptStrings(source: string): string[] {
  const strings: string[] = [];
  let index = 0;
  while (index < source.length) {
    const char = source[index]!;
    const next = source[index + 1];
    if (char === '/' && next === '/') {
      index += 2;
      while (index < source.length && source[index] !== '\n' && source[index] !== '\r') index += 1;
      continue;
    }
    if (char === '/' && next === '*') {
      index += 2;
      while (index < source.length && !(source[index] === '*' && source[index + 1] === '/')) index += 1;
      index += 2;
      continue;
    }
    if (char === "'" || char === '"') {
      const result = readQuotedString(source, index + 1, char);
      strings.push(result.value);
      index = result.next;
      continue;
    }
    if (char === '`') {
      const result = readTemplateString(source, index + 1);
      strings.push(result.value);
      index = result.next;
      continue;
    }
    index += 1;
  }
  return strings;
}

function readQuotedString(source: string, start: number, quote: string): { value: string; next: number } {
  let value = '';
  let index = start;
  while (index < source.length) {
    const char = source[index]!;
    if (char === '\\') {
      const decoded = decodeJsEscape(source, index);
      value += decoded.text;
      index = decoded.next;
      continue;
    }
    if (char === quote) return { value, next: index + 1 };
    value += char;
    index += 1;
  }
  return { value, next: source.length };
}

function readTemplateString(source: string, start: number): { value: string; next: number } {
  let value = '';
  let index = start;
  while (index < source.length) {
    const char = source[index]!;
    if (char === '\\') {
      const decoded = decodeJsEscape(source, index);
      value += decoded.text;
      index = decoded.next;
      continue;
    }
    if (char === '`') return { value, next: index + 1 };
    value += char;
    index += 1;
  }
  return { value, next: source.length };
}

function decodeJsEscape(source: string, backslashIndex: number): { text: string; next: number } {
  const nextIndex = backslashIndex + 1;
  const escaped = source[nextIndex];
  if (escaped === undefined) return { text: '', next: source.length };
  switch (escaped) {
    case 'n': return { text: '\n', next: nextIndex + 1 };
    case 'r': return { text: '\r', next: nextIndex + 1 };
    case 't': return { text: '\t', next: nextIndex + 1 };
    case 'b': return { text: '\b', next: nextIndex + 1 };
    case 'f': return { text: '\f', next: nextIndex + 1 };
    case 'v': return { text: '\v', next: nextIndex + 1 };
    case '0': return { text: '\0', next: nextIndex + 1 };
    case '\n': return { text: '', next: nextIndex + 1 };
    case '\r': {
      const following = source[nextIndex + 1];
      return { text: '', next: following === '\n' ? nextIndex + 2 : nextIndex + 1 };
    }
    case 'x': {
      const hex = source.slice(nextIndex + 1, nextIndex + 3);
      if (/^[0-9a-fA-F]{2}$/.test(hex)) return { text: String.fromCharCode(Number.parseInt(hex, 16)), next: nextIndex + 3 };
      return { text: 'x', next: nextIndex + 1 };
    }
    case 'u': {
      if (source[nextIndex + 1] === '{') {
        const end = source.indexOf('}', nextIndex + 2);
        if (end !== -1) {
          const hex = source.slice(nextIndex + 2, end);
          if (/^[0-9a-fA-F]+$/.test(hex) && hex.length <= 6) {
            return { text: String.fromCodePoint(Number.parseInt(hex, 16)), next: end + 1 };
          }
        }
      }
      const hex = source.slice(nextIndex + 1, nextIndex + 5);
      if (/^[0-9a-fA-F]{4}$/.test(hex)) return { text: String.fromCharCode(Number.parseInt(hex, 16)), next: nextIndex + 5 };
      return { text: 'u', next: nextIndex + 1 };
    }
    default:
      return { text: escaped, next: nextIndex + 1 };
  }
}

function scanNodeRemovals(
  source: string,
  options: ScanOptions,
  sourceContext: SourceContext,
): RiskFinding[] {
  const findings: RiskFinding[] = [];
  const pattern = /\b(rmSync|rmdirSync|rimraf(?:\.sync)?|removeSync|emptyDirSync|rmdir|rm)\s*\(/g;
  for (const match of source.matchAll(pattern)) {
    const name = match[1]?.toLowerCase() ?? '';
    const matchIndex = match.index ?? 0;
    const openIndex = matchIndex + match[0].lastIndexOf('(');
    const close = findMatchingParen(source, openIndex);
    const body = source.slice(openIndex + 1, close === -1 ? Math.min(source.length, openIndex + 601) : close);
    const directoryOnly = name === 'rmdir' || name === 'rmdirsync' || name === 'rimraf' || name === 'rimraf.sync'
      || name === 'removesync' || name === 'emptydirsync';
    if (!directoryOnly && !/\brecursive\s*:\s*true\b/.test(body)) continue;
    const args = splitTopLevelJs(body, ',');
    const first = args[0];
    if (first === undefined) continue;
    const raw = evaluateJsPathExpression(first, options);
    if (raw === undefined) continue;
    const target = normalizeWindowsPath(raw, options.cwd);
    if (target === undefined || hasWildcard(target)) continue;
    if (!isDriveCPath(target) || isInTemporaryRoot(target, options.tempRoots)) continue;
    findings.push(makeFinding(target, first.trim(), sourceContext));
  }
  return findings;
}

function findMatchingParen(source: string, openIndex: number): number {
  let depth = 0;
  let quote: string | undefined;
  for (let index = openIndex; index < source.length; index += 1) {
    const char = source[index]!;
    if (quote !== undefined) {
      if (char === '\\') {
        index += 1;
        continue;
      }
      if (char === quote) quote = undefined;
      continue;
    }
    if (char === '"' || char === "'" || char === '`') {
      quote = char;
      continue;
    }
    if (char === '(') depth += 1;
    else if (char === ')') {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

function splitTopLevelJs(text: string, separator: string): string[] {
  const parts: string[] = [];
  let start = 0;
  let depth = 0;
  let quote: string | undefined;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!;
    if (quote !== undefined) {
      if (char === '\\') {
        index += 1;
        continue;
      }
      if (char === quote) quote = undefined;
      continue;
    }
    if (char === '"' || char === "'" || char === '`') {
      quote = char;
      continue;
    }
    if (char === '(' || char === '[' || char === '{') depth += 1;
    else if (char === ')' || char === ']' || char === '}') depth -= 1;
    else if (depth === 0 && char === separator) {
      parts.push(text.slice(start, index));
      start = index + 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

function stripOuterParens(text: string): string {
  let current = text.trim();
  while (current.startsWith('(') && current.endsWith(')')) {
    let depth = 0;
    let quote: string | undefined;
    let closesAtEnd = false;
    for (let index = 0; index < current.length; index += 1) {
      const char = current[index]!;
      if (quote !== undefined) {
        if (char === '\\') index += 1;
        else if (char === quote) quote = undefined;
        continue;
      }
      if (char === '"' || char === "'" || char === '`') {
        quote = char;
        continue;
      }
      if (char === '(') depth += 1;
      else if (char === ')') {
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

function evaluateJsPathExpression(expression: string, options: ScanOptions): string | undefined {
  const text = stripOuterParens(expression);
  if (text === '') return undefined;
  const plusParts = splitTopLevelJs(text, '+');
  if (plusParts.length > 1) {
    const values: string[] = [];
    for (const part of plusParts) {
      const value = evaluateJsPathExpression(part, options);
      if (value === undefined) return undefined;
      values.push(value);
    }
    return values.join('');
  }
  if ((text.startsWith("'") && text.endsWith("'")) || (text.startsWith('"') && text.endsWith('"'))) {
    const quote = text[0]!;
    const literal = readQuotedString(text, 1, quote);
    if (literal.next === text.length) return literal.value;
    return undefined;
  }
  if (text.startsWith('`') && text.endsWith('`')) {
    return evaluateTemplateLiteral(text.slice(1, -1), options);
  }
  if (/^(?:os\.)?homedir\s*\(\s*\)$/.test(text)) return options.home;
  if (/^(?:os\.)?tmpdir\s*\(\s*\)$/.test(text)) return options.tempRoots[0];
  const envMatch = /^process\.env\.([A-Za-z_][A-Za-z0-9_]*)$/.exec(text);
  if (envMatch?.[1] !== undefined) return lookupEnvWithFallback(options.env ?? {}, envMatch[1], options);
  const call = /^(?:path\.)?(join|resolve)\s*\(([\s\S]*)\)$/.exec(text);
  if (call?.[1] !== undefined && call[2] !== undefined) {
    const rawArgs = splitTopLevelJs(call[2], ',');
    const values: string[] = [];
    for (const rawArg of rawArgs) {
      const value = evaluateJsPathExpression(rawArg, options);
      if (value === undefined) return undefined;
      values.push(value);
    }
    if (values.length === 0) return undefined;
    if (call[1] === 'join') return path.win32.join(...values);
    const cwd = options.cwd;
    if (cwd !== undefined && /^[A-Za-z]:[\\/]/.test(cwd)) return path.win32.resolve(cwd, ...values);
    if (/^[A-Za-z]:[\\/]/.test(values[0]!)) return path.win32.resolve(values[0]!, ...values.slice(1));
    return undefined;
  }
  return undefined;
}

function evaluateTemplateLiteral(inner: string, options: ScanOptions): string | undefined {
  let output = '';
  let index = 0;
  while (index < inner.length) {
    const char = inner[index]!;
    if (char === '\\') {
      const decoded = decodeJsEscape(inner, index);
      output += decoded.text;
      index = decoded.next;
      continue;
    }
    if (char === '$' && inner[index + 1] === '{') {
      const end = findMatchingBrace(inner, index + 1);
      if (end === -1) return undefined;
      const expr = inner.slice(index + 2, end);
      const value = evaluateJsPathExpression(expr, options);
      if (value === undefined) return undefined;
      output += value;
      index = end + 1;
      continue;
    }
    output += char;
    index += 1;
  }
  return output;
}

function findMatchingBrace(text: string, openIndex: number): number {
  let depth = 0;
  let quote: string | undefined;
  for (let index = openIndex; index < text.length; index += 1) {
    const char = text[index]!;
    if (quote !== undefined) {
      if (char === '\\') index += 1;
      else if (char === quote) quote = undefined;
      continue;
    }
    if (char === '"' || char === "'" || char === '`') {
      quote = char;
      continue;
    }
    if (char === '{') depth += 1;
    else if (char === '}') {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

function decodeJsString(text: string): string {
  let output = '';
  let index = 0;
  while (index < text.length) {
    if (text[index] === '\\') {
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

// ---------------------------------------------------------------------------
// Python scanning (lightweight heuristics)
// ---------------------------------------------------------------------------

function analyzePythonSource(
  source: string,
  options: ScanOptions,
  sourceContext: SourceContext,
  run: ScanRun,
  depth: number,
): RiskFinding[] {
  const findings: RiskFinding[] = [];
  for (const value of collectPythonStrings(source)) {
    if (!mightContainPowerShellDeletion(value)) continue;
    if (depth >= maxDepth(options)) continue;
    findings.push(...analyzePowerShellSource(value, options, sourceContext, run, depth + 1));
  }
  const pattern = /\b(?:shutil\.rmtree|rmtree|os\.rmdir|os\.removedirs|\.rmdir)\s*\(/g;
  for (const match of source.matchAll(pattern)) {
    const matchIndex = match.index ?? 0;
    const openIndex = matchIndex + match[0].lastIndexOf('(');
    const close = findMatchingParen(source, openIndex);
    const body = source.slice(openIndex + 1, close === -1 ? Math.min(source.length, openIndex + 601) : close);
    const args = splitTopLevelJs(body, ',');
    const first = args[0];
    if (first === undefined) continue;
    for (const target of pythonTargets(first, options)) {
      findings.push(makeFinding(target, first.trim(), sourceContext));
    }
  }
  return findings;
}

function collectPythonStrings(source: string): string[] {
  const strings: string[] = [];
  let index = 0;
  while (index < source.length) {
    const char = source[index]!;
    if (char === '#') {
      while (index < source.length && source[index] !== '\n') index += 1;
      continue;
    }
    if (char === "'" || char === '"') {
      const triple = source.startsWith(char.repeat(3), index);
      const delimiter = triple ? char.repeat(3) : char;
      index += delimiter.length;
      let value = '';
      while (index < source.length) {
        if (source.startsWith(delimiter, index)) {
          index += delimiter.length;
          break;
        }
        if (source[index] === '\\') {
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

function pythonTargets(expression: string, options: ScanOptions): string[] {
  const targets: string[] = [];
  const text = expression.trim();
  if (text === '') return targets;
  if (/\bPath\.home\(\)|\bPath\(\s*['"]~['"]\s*\)\.expanduser\(\)|\bos\.path\.expanduser\(\s*['"]~['"]\s*\)/.test(text)) {
    targets.push(options.home);
  }
  for (const match of text.matchAll(/(['"])((?:\\.|(?!\1)[\s\S])*)\1/g)) {
    const literal = decodeJsString(match[2] ?? '');
    if (/^[A-Za-z]:[\\/]/.test(literal)) {
      const normalized = normalizeWindowsPath(literal, options.cwd);
      if (normalized !== undefined) targets.push(normalized);
    }
  }
  for (const match of text.matchAll(
    /\b(?:os\.environ(?:\.get)?\s*\(\s*|os\.getenv\s*\(\s*|os\.environ\s*\[\s*)(['"])(USERPROFILE|HOME|TEMP|TMP)\1/g,
  )) {
    const name = match[2];
    if (name !== undefined) {
      const value = lookupEnvWithFallback(options.env ?? {}, name, options);
      if (value !== undefined) targets.push(value);
    }
  }
  return targets
    .map(value => normalizeWindowsPath(value, options.cwd))
    .filter((value): value is string => value !== undefined)
    .filter(value => isDriveCPath(value) && !isInTemporaryRoot(value, options.tempRoots));
}
