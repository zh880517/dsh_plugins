// delete-guard 的 Node 删除钩子：由 Host 通过 NODE_OPTIONS=--require 注入。
//
// 工作区根只有一个 .allowlist：`# delete-guard: enabled|disabled` 是启用标记，下面一行一个允许目录。
// 向上找不到这个文件、或状态是 disabled 时完全不干预。
// 只拦删除/移动源，以及写 .allowlist 本身；普通写入、git、npm 不受影响。

'use strict';

const fs = require('node:fs');
const path = require('node:path');

const ALLOWLIST = '.allowlist';
const STATE_PREFIX = '# delete-guard:';

/** 读某个目录下的守卫文件；没有状态行说明不是 delete-guard 的文件。 */
function readGuard(directory) {
  const file = path.join(directory, ALLOWLIST);
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return undefined;
  }
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim().toLowerCase();
    if (!line.startsWith(STATE_PREFIX)) continue;
    const value = line.slice(STATE_PREFIX.length).trim();
    return { file, text, enabled: value.startsWith('enabled') };
  }
  return undefined;
}

/** 向上找最近的守卫文件；找到了但状态是 disabled 时视为未启用。 */
function findGuard(start) {
  let directory = path.resolve(start);
  for (;;) {
    const guard = readGuard(directory);
    if (guard !== undefined) return guard.enabled ? Object.assign(guard, { root: directory }) : undefined;
    const parent = path.dirname(directory);
    if (parent === directory) return undefined;
    directory = parent;
  }
}

function readAllowlist(root, text) {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#'))
    .map((line) => (path.isAbsolute(line) ? path.normalize(line) : path.resolve(root, line)));
}

function compare(value) {
  return process.platform === 'win32' ? value.toLowerCase() : value;
}

function inside(root, target) {
  const rel = path.relative(compare(path.resolve(root)), compare(path.resolve(target)));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function toPath(value) {
  if (typeof value === 'string') return value;
  if (value instanceof URL) return value;
  if (Buffer.isBuffer(value)) return value.toString();
  return undefined;
}

const found = findGuard(process.cwd());
if (found !== undefined) {
  const root = found.root;
  const allow = readAllowlist(root, found.text);
  const guardFile = path.join(root, ALLOWLIST);

  const protectedPath = (target) => compare(path.resolve(target)) === compare(guardFile);

  const allowed = (target) => inside(root, target) || allow.some((entry) => inside(entry, target));

  const guard = (operation, value) => {
    const raw = toPath(value);
    if (raw === undefined) return;
    const target = path.resolve(raw);
    if (protectedPath(target)) {
      throw new Error(`DELETE_GUARD_DENIED: ${operation} "${target}" targets a delete-guard protected file.`);
    }
    if ((operation === 'delete' || operation === 'rename') && !allowed(target)) {
      const directory = (() => {
        try {
          return fs.statSync(target).isDirectory() ? target : path.dirname(target);
        } catch {
          return path.dirname(target);
        }
      })();
      const error = new Error(
        `DELETE_GUARD_DENIED: ${operation} "${target}" is outside workspace "${root}" and not in ${ALLOWLIST}. ` +
          `Call the delete_guard_approve tool with directory "${directory}" to request approval, then retry.`,
      );
      error.code = 'DELETE_GUARD_DENIED';
      throw error;
    }
  };

  const patch = (object, name, operation, sourceOnly) => {
    const original = object && object[name];
    if (typeof original !== 'function') return;
    object[name] = function patched(...args) {
      guard(operation, args[0]);
      if (sourceOnly && args[1] !== undefined) guard('write', args[1]);
      return original.apply(this, args);
    };
  };

  for (const name of ['rmSync', 'rmdirSync', 'unlinkSync']) patch(fs, name, 'delete', false);
  for (const name of ['rm', 'rmdir', 'unlink']) patch(fs, name, 'delete', false);
  patch(fs, 'renameSync', 'rename', true);
  patch(fs, 'rename', 'rename', true);
  for (const name of ['writeFileSync', 'appendFileSync', 'createWriteStream']) patch(fs, name, 'write', false);
  for (const name of ['copyFileSync', 'cpSync']) patch(fs, name, 'write', true);
  for (const name of ['copyFile', 'cp']) patch(fs, name, 'write', true);

  const patchOpen = (object, name) => {
    const original = object && object[name];
    if (typeof original !== 'function') return;
    object[name] = function patchedOpen(file, flags, ...rest) {
      const writes = typeof flags === 'string' ? /[wa+]/.test(flags) : typeof flags === 'number' && (flags & (fs.constants.O_WRONLY | fs.constants.O_RDWR | fs.constants.O_CREAT | fs.constants.O_APPEND | fs.constants.O_TRUNC)) !== 0;
      if (writes) guard('write', file);
      return original.call(this, file, flags, ...rest);
    };
  };
  patchOpen(fs, 'openSync');
  patchOpen(fs, 'open');
  patchOpen(fs.promises, 'open');

  const promises = fs.promises;
  if (promises !== undefined) {
    for (const name of ['rm', 'rmdir', 'unlink']) patch(promises, name, 'delete', false);
    for (const name of ['rename', 'writeFile', 'appendFile']) patch(promises, name, name === 'rename' ? 'rename' : 'write', name === 'rename');
  }
}
