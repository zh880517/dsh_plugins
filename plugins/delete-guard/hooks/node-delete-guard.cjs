// delete-guard 的 Node 删除钩子：由 Host 通过 NODE_OPTIONS=--require 注入。
//
// 只在“当前工作目录向上能找到 .delete-guard”时生效；没有标记的工程完全不干预。
// 只拦删除/移动源，以及写 .allowlist/.delete-guard 本身；普通写入、git、npm 不受影响。

'use strict';

const fs = require('node:fs');
const path = require('node:path');

const MARKER = '.delete-guard';
const ALLOWLIST = '.allowlist';

function findRoot(start) {
  let directory = path.resolve(start);
  for (;;) {
    if (fs.existsSync(path.join(directory, MARKER))) return directory;
    const parent = path.dirname(directory);
    if (parent === directory) return undefined;
    directory = parent;
  }
}

function readAllowlist(root) {
  try {
    return fs
      .readFileSync(path.join(root, ALLOWLIST), 'utf8')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line !== '' && !line.startsWith('#'))
      .map((line) => (path.isAbsolute(line) ? path.normalize(line) : path.resolve(root, line)));
  } catch {
    return [];
  }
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

const root = findRoot(process.cwd());
if (root !== undefined) {
  const allow = readAllowlist(root);
  const marker = path.join(root, MARKER);
  const allowlist = path.join(root, ALLOWLIST);

  const protectedPath = (target) => {
    const resolved = compare(path.resolve(target));
    return resolved === compare(marker) || resolved === compare(allowlist);
  };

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
