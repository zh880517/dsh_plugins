// delete-guard 的纯逻辑：工作区/allowlist 解析、删除命令解析、目录归一。
// 只关心“删除目标是否在工作区外”，不拦截写入、git、npm 等其它操作。

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** 权限菜单里的预设名；与 cordis.patch.yml 中的 key 一致。 */
export const PRESET = 'delete-guard';
/** 工作区根唯一的守卫文件：既是“已启用”标记，也是允许删除的目录清单。 */
export const ALLOWLIST_FILE = '.allowlist';
/** 0.1.0 用过的独立标记文件；升级后遇到就顺手删掉，避免两个文件并存。 */
const LEGACY_MARKER_FILE = '.delete-guard';

/** 状态行前缀；Host 与脚本钩子都按同一份文件判断守卫是否生效。 */
const STATE_PREFIX = '# delete-guard:';
const STORAGE_NOTE = '# 一行一个目录（绝对路径或相对工作区根）；这些目录下的删除不再需要审批。';

/** 守卫状态：missing=文件不存在；foreign=有同名文件但不是 delete-guard 的。 */
export type GuardState = 'enabled' | 'disabled' | 'missing' | 'foreign';

const DELETE_COMMANDS = new Set([
  'remove-item',
  'rm',
  'del',
  'erase',
  'rd',
  'rmdir',
  'move-item',
  'mv',
  'move',
]);

const WRITE_COMMANDS = new Set([
  'set-content',
  'sc',
  'add-content',
  'ac',
  'clear-content',
  'clc',
  'out-file',
  'tee-object',
  'tee',
  'new-item',
  'ni',
  'mkdir',
  'md',
  'copy-item',
  'cp',
  'copy',
  'rename-item',
  'ren',
  'set-itemproperty',
  'sp',
]);

const READ_ONLY_COMMANDS = new Set([
  'get-childitem',
  'gci',
  'dir',
  'ls',
  'get-content',
  'gc',
  'cat',
  'type',
  'test-path',
  'resolve-path',
  'get-item',
  'gi',
  'get-itemproperty',
  'gp',
  'get-filehash',
  'select-string',
  'sls',
  'findstr',
  'where',
  'which',
  'pwd',
  'get-location',
]);

export interface WorkspacePaths {
  readonly root: string;
  /** 守卫文件（= 启用标记 + 目录白名单），工作区根下只有这一个。 */
  readonly guardFile: string;
}

export interface DeleteParseResult {
  /** 工作区外、且不在 .allowlist 里的删除目标。 */
  readonly outside: string[];
  /** 试图写/删 .allowlist 本身。 */
  readonly protectedHits: string[];
}

/** 工作区根下的守卫文件路径。 */
export function workspacePaths(root: string): WorkspacePaths {
  const resolved = path.resolve(root);
  return { root: resolved, guardFile: path.join(resolved, ALLOWLIST_FILE) };
}

/** 工作区根是否适合放守卫文件；拒绝用户目录本身、盘根、Windows 目录。 */
export function isSafeWorkspace(root: string): boolean {
  const resolved = path.resolve(root);
  const home = path.resolve(os.homedir());
  if (resolved === home) return false;
  if (path.parse(resolved).root === resolved) return false;
  if (resolved === home || isInside(resolved, home)) return false; // 例如 C:\Users
  const windows = process.env['WINDIR'] ?? 'C:\\Windows';
  if (resolved.toLowerCase() === windows.toLowerCase() || isInside(windows, resolved)) return false;
  return true;
}

/** 读取 .allowlist 里的目录：一行一个，支持 # 注释与相对路径（相对工作区根）。 */
export function readAllowlist(root: string): string[] {
  const text = readGuardText(root);
  if (text === undefined) return [];
  const result: string[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line === '' || line.startsWith('#')) continue;
    result.push(path.isAbsolute(line) ? path.normalize(line) : path.resolve(root, line));
  }
  return dedupe(result);
}

/** 从文件内容读状态行；没有状态行说明这文件不是 delete-guard 的。 */
export function guardStateFromText(text: string): 'enabled' | 'disabled' | undefined {
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim().toLowerCase();
    if (!line.startsWith(STATE_PREFIX)) continue;
    const value = line.slice(STATE_PREFIX.length).trim();
    if (value.startsWith('enabled')) return 'enabled';
    if (value.startsWith('disabled')) return 'disabled';
    return undefined;
  }
  return undefined;
}

/** 读守卫状态。 */
export function readGuardState(root: string): GuardState {
  const text = readGuardText(root);
  if (text === undefined) return 'missing';
  return guardStateFromText(text) ?? 'foreign';
}

/** 该工作区的守卫是否生效（脚本钩子用同一份文件、同一口径）。 */
export function isGuardEnabled(root: string): boolean {
  return readGuardState(root) === 'enabled';
}

/**
 * 确保守卫文件存在且状态是 enabled；已启用时不动文件，避免每次工具调用都重写。
 * 顺手清掉 0.1.0 留下的独立标记 `.delete-guard`。
 */
export function ensureGuardEnabled(root: string): void {
  removeLegacyMarker(root);
  if (readGuardState(root) === 'enabled') return;
  writeGuard(root, 'enabled', readAllowlist(root));
}

/**
 * 没有活跃会话时把状态改成 disabled：已批准的目录保留，下次启用直接复用。
 * 一条目录都没有时直接删文件，避免工作区里留一个空壳。
 */
export function disableGuardIfIdle(root: string): void {
  removeLegacyMarker(root);
  if (readGuardState(root) !== 'enabled') return;
  const entries = readAllowlist(root);
  if (entries.length === 0) {
    try {
      fs.rmSync(workspacePaths(root).guardFile, { force: true });
    } catch {
      // 删不掉不影响主流程。
    }
    return;
  }
  writeGuard(root, 'disabled', entries);
}

/** 把目录追加到 .allowlist（去重、原子替换）；返回实际新增的目录。 */
export function appendAllowlist(root: string, directories: readonly string[]): string[] {
  const existing = readAllowlist(root);
  const known = new Set(existing.map(comparePath));
  const added: string[] = [];
  for (const directory of directories) {
    const normalized = path.resolve(directory);
    if (isInside(root, normalized)) continue;
    if (known.has(comparePath(normalized))) continue;
    known.add(comparePath(normalized));
    existing.push(normalized);
    added.push(normalized);
  }
  if (added.length === 0) return [];
  writeGuard(root, 'enabled', existing);
  return added;
}

/** 目录是否在根内（含根本身）。 */
export function isInside(root: string, target: string): boolean {
  const rel = path.relative(comparePath(path.resolve(root)), comparePath(path.resolve(target)));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/** 目标是否是 .allowlist（守卫文件）本身。 */
export function isProtectedPath(root: string, target: string): boolean {
  const { guardFile } = workspacePaths(root);
  return comparePath(path.resolve(target)) === comparePath(guardFile);
}

/** 目标是否允许删除：工作区内，或在 allowlist 的某个目录内。 */
export function isDeletionAllowed(root: string, target: string, allow: readonly string[]): boolean {
  if (isInside(root, target)) return true;
  return allow.some((entry) => isInside(entry, target));
}

/** 删除目标对应要写入 allowlist 的目录：目录本身，或文件的父目录。 */
export function directoryOfTarget(target: string): string {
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
export function parseDeleteCommand(command: string, cwd: string, root: string): DeleteParseResult {
  const outside: string[] = [];
  const protectedHits: string[] = [];
  const allow = readAllowlist(root);

  const visit = (text: string, depth: number): void => {
    if (depth > 2) return;
    for (const statement of splitStatements(text)) {
      for (const segment of splitPipeline(statement)) {
        const tokens = tokenize(segment);
        const info = describe(tokens);
        if (info.command === undefined || info.command === 'git') continue;

        // 嵌套 shell：pwsh -Command "..." / cmd /c ...
        const nested = nestedCommand(info.command, info.args);
        if (nested !== undefined) {
          visit(nested, depth + 1);
          continue;
        }

        const isDelete = DELETE_COMMANDS.has(info.command);
        const isWrite = WRITE_COMMANDS.has(info.command);
        const isReadOnly = READ_ONLY_COMMANDS.has(info.command);

        const targets = isDelete ? deleteTargets(info) : info.args.filter((arg) => isFlagLike(arg));
        for (const target of targets) {
          const resolved = resolveTarget(target, cwd);
          if (resolved === undefined) continue;
          if (isProtectedPath(root, resolved)) {
            if (!isReadOnly || isWrite) protectedHits.push(resolved);
            continue;
          }
          if (isDelete && !isDeletionAllowed(root, resolved, allow)) outside.push(resolved);
        }

        // 写/重定向到保护文件：命令不是只读，或目标是重定向。
        for (const target of redirectionTargets(info.tokens)) {
          const resolved = resolveTarget(target, cwd);
          if (resolved !== undefined && isProtectedPath(root, resolved)) protectedHits.push(resolved);
        }
        if (!isReadOnly && !isDelete) {
          for (const arg of info.args) {
            const resolved = resolveTarget(arg, cwd);
            if (resolved !== undefined && isProtectedPath(root, resolved)) protectedHits.push(resolved);
          }
        }
      }
    }
  };

  visit(command, 0);
  return { outside: dedupe(outside), protectedHits: dedupe(protectedHits) };
}

// ---------------------------------------------------------------------------
// shell token 解析
// ---------------------------------------------------------------------------

interface SegmentInfo {
  readonly tokens: string[];
  readonly command?: string;
  readonly args: string[];
}

function describe(tokens: string[]): SegmentInfo {
  let index: number | undefined;
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]!;
    if (token === '' || token === '&' || token === '|') continue;
    if (/^\d+$/.test(token)) continue;
    if (token === '>' || token === '>>') break;
    if (/^\$[^=\s]+=/.test(token)) continue;
    index = i;
    break;
  }
  const raw = index === undefined ? undefined : tokens[index]!;
  return {
    tokens,
    ...(raw === undefined ? {} : { command: normalizeCommand(raw) }),
    args: index === undefined ? [] : tokens.slice(index + 1),
  };
}

function deleteTargets(info: SegmentInfo): string[] {
  const values = info.args.filter((arg) => !isFlagLike(arg) && arg !== '>' && arg !== '>>');
  if (info.command === 'move-item' || info.command === 'mv' || info.command === 'move') {
    const source = values.find((arg) => !isCmdSwitch(arg));
    return source === undefined ? [] : [source];
  }
  return values;
}

function redirectionTargets(tokens: readonly string[]): string[] {
  const targets: string[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    if (tokens[i] !== '>' && tokens[i] !== '>>') continue;
    const next = tokens[i + 1];
    if (next !== undefined && !next.startsWith('&')) targets.push(next);
  }
  return targets;
}

function nestedCommand(command: string, args: readonly string[]): string | undefined {
  if (command === 'cmd') {
    const index = args.findIndex((arg) => /^\/(c|k)$/i.test(arg));
    return index >= 0 ? args.slice(index + 1).join(' ').trim() : undefined;
  }
  if (command === 'powershell' || command === 'pwsh') {
    const index = args.findIndex((arg) => /^-(command|c)$/i.test(arg));
    return index >= 0 ? args.slice(index + 1).join(' ').trim() : undefined;
  }
  return undefined;
}

function splitStatements(command: string): string[] {
  const out: string[] = [];
  let buffer = '';
  let quote: '"' | "'" | undefined;
  const push = (): void => {
    const trimmed = buffer.trim();
    if (trimmed !== '') out.push(trimmed);
    buffer = '';
  };
  for (let i = 0; i < command.length; i += 1) {
    const char = command[i]!;
    if (quote !== undefined) {
      buffer += char;
      if (char === quote) quote = undefined;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      buffer += char;
      continue;
    }
    if (char === ';' || char === '\n' || char === '\r') {
      push();
      continue;
    }
    const next = command[i + 1];
    if ((char === '&' && next === '&') || (char === '|' && next === '|')) {
      push();
      i += 1;
      continue;
    }
    buffer += char;
  }
  push();
  return out;
}

function splitPipeline(statement: string): string[] {
  const out: string[] = [];
  let buffer = '';
  let quote: '"' | "'" | undefined;
  for (let i = 0; i < statement.length; i += 1) {
    const char = statement[i]!;
    if (quote !== undefined) {
      buffer += char;
      if (char === quote) quote = undefined;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      buffer += char;
      continue;
    }
    if (char === '|') {
      out.push(buffer);
      buffer = '';
      continue;
    }
    buffer += char;
  }
  out.push(buffer);
  return out.map((segment) => segment.trim()).filter((segment) => segment !== '');
}

function tokenize(segment: string): string[] {
  const tokens: string[] = [];
  let current = '';
  let quote: '"' | "'" | undefined;
  const flush = (): void => {
    if (current !== '') {
      tokens.push(current);
      current = '';
    }
  };
  for (let i = 0; i < segment.length; i += 1) {
    const char = segment[i]!;
    if (quote !== undefined) {
      if (char === quote) quote = undefined;
      else current += char;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (/\s/.test(char)) {
      flush();
      continue;
    }
    if (char === '>') {
      flush();
      let operator = '>';
      if (segment[i + 1] === '>') {
        operator = '>>';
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

// ---------------------------------------------------------------------------
// 路径辅助
// ---------------------------------------------------------------------------

function resolveTarget(raw: string, cwd: string): string | undefined {
  let value = raw.trim().replace(/^"(.*)"$/, '$1').replace(/^'(.*)'$/, '$1');
  if (value === '' || value.startsWith('-')) return undefined;
  value = value.replace(/%([^%]+)%/g, (_match, name: string) => process.env[name] ?? process.env[name.toUpperCase()] ?? '');
  value = value.replace(/\$env:([A-Za-z_][A-Za-z0-9_]*)/gi, (_match, name: string) => process.env[name] ?? process.env[name.toUpperCase()] ?? '');
  value = value.replace(/\$\{HOME\}/gi, os.homedir()).replace(/\$HOME\b/gi, os.homedir());
  if (value === '~') value = os.homedir();
  else if (value.startsWith('~/') || value.startsWith('~\\')) value = path.join(os.homedir(), value.slice(2));
  return path.isAbsolute(value) ? path.normalize(value) : path.resolve(cwd, value);
}

function normalizeCommand(token: string): string {
  const slash = Math.max(token.lastIndexOf('/'), token.lastIndexOf('\\'));
  const base = slash >= 0 ? token.slice(slash + 1) : token;
  return base.replace(/\.(exe|com|bat|cmd|ps1)$/i, '').toLowerCase();
}

function isFlagLike(value: string): boolean {
  return value.startsWith('-') || /^\/[A-Za-z?]$/.test(value) || value === '>';
}

function isCmdSwitch(value: string): boolean {
  return /^\/[A-Za-z?]$/.test(value);
}

function comparePath(value: string): string {
  return process.platform === 'win32' ? value.toLowerCase() : value;
}

/** 读守卫文件原文；不存在时 undefined。 */
function readGuardText(root: string): string | undefined {
  try {
    return fs.readFileSync(workspacePaths(root).guardFile, 'utf8');
  } catch {
    return undefined;
  }
}

/** 全量重写守卫文件：状态行 + 说明 + 目录行；临时文件 + rename 保证原子。 */
function writeGuard(root: string, state: 'enabled' | 'disabled', entries: readonly string[]): void {
  const { guardFile } = workspacePaths(root);
  fs.mkdirSync(path.dirname(guardFile), { recursive: true });
  const content = [`${STATE_PREFIX} ${state}`, STORAGE_NOTE, ...entries].join('\n');
  const temp = `${guardFile}.tmp-${process.pid}`;
  fs.writeFileSync(temp, `${content}\n`, 'utf8');
  fs.renameSync(temp, guardFile);
}

/** 清掉 0.1.0 的独立标记文件；不存在时是 no-op。 */
function removeLegacyMarker(root: string): void {
  try {
    fs.rmSync(path.join(path.resolve(root), LEGACY_MARKER_FILE), { force: true });
  } catch {
    // 旧文件删不掉不影响主流程。
  }
}

function dedupe(values: readonly string[]): string[] {
  return [...new Set(values)];
}
