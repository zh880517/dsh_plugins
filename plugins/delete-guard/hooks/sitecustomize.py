# delete-guard 的 Python 删除钩子：由 Host 通过 PYTHONPATH 注入 sitecustomize。
#
# 只在当前工作目录向上能找到 .delete-guard 时生效；只拦删除/移动源与写保护文件。
# 注意：python -I / -S 会跳过 site 初始化，不在覆盖范围。

import builtins
import io
import os
import shutil
import sys

MARKER = '.delete-guard'
ALLOWLIST = '.allowlist'


def _find_root(start):
    directory = os.path.abspath(start)
    while True:
        if os.path.exists(os.path.join(directory, MARKER)):
            return directory
        parent = os.path.dirname(directory)
        if parent == directory:
            return None
        directory = parent


def _compare(value):
    return value.lower() if os.name == 'nt' else value


def _inside(root, target):
    root = _compare(os.path.abspath(root))
    target = _compare(os.path.abspath(target))
    if root == target:
        return True
    return target.startswith(root + os.sep)


def _read_allowlist(root):
    path = os.path.join(root, ALLOWLIST)
    try:
        with open(path, 'r', encoding='utf-8') as handle:
            lines = handle.read().splitlines()
    except OSError:
        return []
    result = []
    for line in lines:
        line = line.strip()
        if not line or line.startswith('#'):
            continue
        result.append(os.path.normpath(line) if os.path.isabs(line) else os.path.abspath(os.path.join(root, line)))
    return result


_ROOT = _find_root(os.getcwd())
if _ROOT is not None:
    _ALLOW = _read_allowlist(_ROOT)
    _MARKER = os.path.join(_ROOT, MARKER)
    _ALLOWLIST = os.path.join(_ROOT, ALLOWLIST)

    def _protected(target):
        target = _compare(os.path.abspath(target))
        return target == _compare(_MARKER) or target == _compare(_ALLOWLIST)

    def _allowed(target):
        return _inside(_ROOT, target) or any(_inside(entry, target) for entry in _ALLOW)

    def _guard(operation, target):
        if isinstance(target, int):
            return
        target = os.path.abspath(os.fspath(target))
        if _protected(target):
            raise PermissionError(
                'DELETE_GUARD_DENIED: %s targets a delete-guard protected file: %s' % (operation, target)
            )
        if operation in ('delete', 'rename') and not _allowed(target):
            directory = target if os.path.isdir(target) else os.path.dirname(target)
            raise PermissionError(
                'DELETE_GUARD_DENIED: %s "%s" is outside workspace "%s" and not in %s. '
                'Call the delete_guard_approve tool with directory "%s" to request approval, then retry.'
                % (operation, target, _ROOT, ALLOWLIST, directory)
            )

    _remove = os.remove
    _unlink = os.unlink
    _rmdir = os.rmdir
    _rename = os.rename
    _replace = os.replace
    _rmtree = shutil.rmtree
    _move = shutil.move
    _open = builtins.open
    _io_open = io.open

    def _guarded_remove(path, *args, **kwargs):
        _guard('delete', path)
        return _remove(path, *args, **kwargs)

    def _guarded_unlink(path, *args, **kwargs):
        _guard('delete', path)
        return _unlink(path, *args, **kwargs)

    def _guarded_rmdir(path, *args, **kwargs):
        _guard('delete', path)
        return _rmdir(path, *args, **kwargs)

    def _guarded_rename(src, dst, *args, **kwargs):
        _guard('rename', src)
        _guard('write', dst)
        return _rename(src, dst, *args, **kwargs)

    def _guarded_replace(src, dst, *args, **kwargs):
        _guard('rename', src)
        _guard('write', dst)
        return _replace(src, dst, *args, **kwargs)

    def _guarded_rmtree(path, *args, **kwargs):
        _guard('delete', path)
        return _rmtree(path, *args, **kwargs)

    def _guarded_move(src, dst, *args, **kwargs):
        _guard('rename', src)
        _guard('write', dst)
        return _move(src, dst, *args, **kwargs)

    def _guarded_open(file, mode='r', *args, **kwargs):
        if isinstance(file, (str, bytes, os.PathLike)):
            text_mode = mode if isinstance(mode, str) else 'r'
            if any(flag in text_mode for flag in ('w', 'a', 'x', '+')):
                _guard('write', file)
        return _open(file, mode, *args, **kwargs)

    def _guarded_io_open(file, mode='r', *args, **kwargs):
        if isinstance(file, (str, bytes, os.PathLike)):
            text_mode = mode if isinstance(mode, str) else 'r'
            if any(flag in text_mode for flag in ('w', 'a', 'x', '+')):
                _guard('write', file)
        return _io_open(file, mode, *args, **kwargs)

    os.remove = _guarded_remove
    os.unlink = _guarded_unlink
    os.rmdir = _guarded_rmdir
    os.rename = _guarded_rename
    os.replace = _guarded_replace
    shutil.rmtree = _guarded_rmtree
    shutil.move = _guarded_move
    builtins.open = _guarded_open
    io.open = _guarded_io_open
