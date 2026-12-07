# delete-guard 的 Python 删除钩子：由 Host 通过 PYTHONPATH 注入 sitecustomize。
#
# 工作区根只有一个 .allowlist：`# delete-guard: enabled|disabled` 是启用标记，下面一行一个允许目录。
# 向上找不到这个文件、或状态是 disabled 时不干预；只拦删除/移动源与写该文件。
# 注意：python -I / -S 会跳过 site 初始化，不在覆盖范围。

import builtins
import io
import os
import shutil
import sys

ALLOWLIST = '.allowlist'
STATE_PREFIX = '# delete-guard:'


def _read_guard(directory):
    path = os.path.join(directory, ALLOWLIST)
    try:
        with open(path, 'r', encoding='utf-8') as handle:
            text = handle.read()
    except OSError:
        return None
    for line in text.splitlines():
        line = line.strip().lower()
        if not line.startswith(STATE_PREFIX):
            continue
        value = line[len(STATE_PREFIX):].strip()
        return {'file': path, 'text': text, 'enabled': value.startswith('enabled')}
    return None


def _find_guard(start):
    directory = os.path.abspath(start)
    while True:
        guard = _read_guard(directory)
        if guard is not None:
            if not guard['enabled']:
                return None
            guard['root'] = directory
            return guard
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


def _read_allowlist(root, text):
    result = []
    for line in text.splitlines():
        line = line.strip()
        if not line or line.startswith('#'):
            continue
        result.append(os.path.normpath(line) if os.path.isabs(line) else os.path.abspath(os.path.join(root, line)))
    return result


_GUARD = _find_guard(os.getcwd())
if _GUARD is not None:
    _ROOT = _GUARD['root']
    _ALLOW = _read_allowlist(_ROOT, _GUARD['text'])
    _ALLOWLIST = _GUARD['file']

    def _protected(target):
        return _compare(os.path.abspath(target)) == _compare(_ALLOWLIST)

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
