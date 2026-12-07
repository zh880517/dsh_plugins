// delete-guard 纯逻辑 + Node/Python 删除钩子测试。
// 所有目标都在仓库 tmp/delete-guard-tests 下；不使用/不触碰用户目录。

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { afterAll, describe, expect, it } from 'vitest';

import {
  ALLOWLIST_FILE,
  appendAllowlist,
  directoryOfTarget,
  disableGuardIfIdle,
  ensureGuardEnabled,
  guardStateFromText,
  isDeletionAllowed,
  isGuardEnabled,
  isSafeWorkspace,
  parseDeleteCommand,
  readAllowlist,
  readGuardState,
  workspacePaths,
} from '../../plugins/delete-guard/src/policy.js';

const repo = path.resolve(import.meta.dirname, '..', '..');
const testRoot = path.join(repo, 'tmp', 'delete-guard-tests');
fs.mkdirSync(testRoot, { recursive: true });
const runRoot = fs.mkdtempSync(path.join(testRoot, 'run-'));
const workspace = path.join(runRoot, 'workspace');
const outside = path.join(runRoot, 'outside');
const granted = path.join(runRoot, 'granted');
fs.mkdirSync(path.join(workspace, 'sub'), { recursive: true });
fs.mkdirSync(outside, { recursive: true });
fs.mkdirSync(granted, { recursive: true });

const hooksDir = path.join(repo, 'plugins', 'delete-guard', 'hooks');
const nodeHook = path.join(hooksDir, 'node-delete-guard.cjs');

function write(file: string, text = 'x'): string {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, 'utf8');
  return file;
}

/** 守卫文件只有一个 .allowlist：首行状态行，下面才是目录。 */
function resetGuardFiles(state: 'enabled' | 'disabled' = 'enabled'): void {
  fs.writeFileSync(workspacePaths(workspace).guardFile, `# delete-guard: ${state}\n# test\n`, 'utf8');
}

afterAll(() => {
  if (runRoot.startsWith(path.join(repo, 'tmp') + path.sep)) {
    fs.rmSync(runRoot, { recursive: true, force: true });
  }
});

describe('删除命令解析', () => {
  it('工作区外的删除被识别，工作区内放行', () => {
    resetGuardFiles();
    const inside = write(path.join(workspace, 'sub', 'inside.txt'));
    const outsideFile = write(path.join(outside, 'outside.txt'));
    const result = parseDeleteCommand(`Remove-Item -Force "${inside}"; Remove-Item -Force "${outsideFile}"`, workspace, workspace);
    expect(result.outside).toContain(path.resolve(outsideFile));
    expect(result.outside).not.toContain(path.resolve(inside));
    expect(result.protectedHits).toEqual([]);
  });

  it('git 命令整个跳过', () => {
    resetGuardFiles();
    expect(parseDeleteCommand(`git clean -fdx`, workspace, workspace).outside).toEqual([]);
  });

  it('move 只检查源目录', () => {
    resetGuardFiles();
    const src = write(path.join(outside, 'src.txt'));
    const dst = path.join(workspace, 'dst.txt');
    const result = parseDeleteCommand(`Move-Item -Force "${src}" "${dst}"`, workspace, workspace);
    expect(result.outside).toContain(path.resolve(src));
  });

  it('写/删 .allowlist 会被识别为保护文件命中', () => {
    resetGuardFiles();
    expect(parseDeleteCommand(`Set-Content -Path .allowlist -Value x`, workspace, workspace).protectedHits.length).toBe(1);
    expect(parseDeleteCommand(`Remove-Item .allowlist -Force`, workspace, workspace).protectedHits.length).toBe(1);
    expect(parseDeleteCommand(`echo x > .allowlist`, workspace, workspace).protectedHits.length).toBe(1);
    expect(parseDeleteCommand(`Get-Content .allowlist`, workspace, workspace).protectedHits).toEqual([]);
    // 合并后 .delete-guard 不再是守卫文件，删它不算命中保护。
    expect(parseDeleteCommand(`Remove-Item .delete-guard -Force`, workspace, workspace).protectedHits).toEqual([]);
  });

  it('嵌套 pwsh -Command 会被递归解析', () => {
    resetGuardFiles();
    const file = write(path.join(outside, 'nested.txt'));
    const command = `pwsh -NoProfile -Command "Remove-Item -Force '${file}'"`;
    expect(parseDeleteCommand(command, workspace, workspace).outside).toContain(path.resolve(file));
  });

  it('allowlist 解析与追加去重', () => {
    resetGuardFiles();
    const dir = path.join(outside, 'allowed');
    fs.mkdirSync(dir, { recursive: true });
    expect(appendAllowlist(workspace, [dir])).toContain(path.resolve(dir));
    expect(appendAllowlist(workspace, [dir])).toEqual([]);
    expect(readAllowlist(workspace)).toContain(path.resolve(dir));
    expect(isDeletionAllowed(workspace, path.join(dir, 'x'), readAllowlist(workspace))).toBe(true);
  });

  it('目录归一：目录本身或文件父目录', () => {
    const dir = path.join(outside, 'dir');
    fs.mkdirSync(dir, { recursive: true });
    const file = write(path.join(outside, 'file.txt'));
    expect(directoryOfTarget(dir)).toBe(path.resolve(dir));
    expect(directoryOfTarget(file)).toBe(path.resolve(outside));
  });

  it('拒绝把用户目录/盘根本身作为工作区', () => {
    expect(isSafeWorkspace(process.env['USERPROFILE'] ?? 'C:\\Users\\noop')).toBe(false);
    expect(isSafeWorkspace(path.parse(workspace).root)).toBe(false);
    expect(isSafeWorkspace(workspace)).toBe(true);
  });
});

describe('单一守卫文件（.allowlist）', () => {
  it('工作区根只有 .allowlist 一个文件，状态行表示启用/停用', () => {
    const { guardFile } = workspacePaths(workspace);
    expect(path.basename(guardFile)).toBe(ALLOWLIST_FILE);
    fs.rmSync(guardFile, { force: true });
    expect(readGuardState(workspace)).toBe('missing');

    ensureGuardEnabled(workspace);
    expect(readGuardState(workspace)).toBe('enabled');
    expect(isGuardEnabled(workspace)).toBe(true);
    const guardFiles = fs
      .readdirSync(workspace)
      .filter((name) => name.includes('allowlist') || name.includes('delete-guard'));
    expect(guardFiles).toEqual([ALLOWLIST_FILE]);
  });

  it('停用只改状态行，已批准目录保留；再启用直接复用', () => {
    fs.rmSync(workspacePaths(workspace).guardFile, { force: true });
    fs.mkdirSync(granted, { recursive: true });
    appendAllowlist(workspace, [granted]);
    expect(readGuardState(workspace)).toBe('enabled');

    disableGuardIfIdle(workspace);
    expect(readGuardState(workspace)).toBe('disabled');
    expect(readAllowlist(workspace)).toContain(path.resolve(granted));

    ensureGuardEnabled(workspace);
    expect(readGuardState(workspace)).toBe('enabled');
    expect(readAllowlist(workspace)).toContain(path.resolve(granted));
  });

  it('没有条目时停用直接删文件，不留空壳', () => {
    const { guardFile } = workspacePaths(workspace);
    fs.writeFileSync(guardFile, '# delete-guard: enabled\n', 'utf8');
    disableGuardIfIdle(workspace);
    expect(fs.existsSync(guardFile)).toBe(false);
  });

  it('兼容 0.1.0：旧的 .delete-guard 标记会被清掉', () => {
    const legacy = path.join(workspace, '.delete-guard');
    fs.writeFileSync(legacy, 'enabled\n', 'utf8');
    fs.rmSync(workspacePaths(workspace).guardFile, { force: true });
    ensureGuardEnabled(workspace);
    expect(fs.existsSync(legacy)).toBe(false);
    expect(readGuardState(workspace)).toBe('enabled');
  });

  it('同名的外来 .allowlist（没有状态行）不被当成守卫文件', () => {
    fs.writeFileSync(workspacePaths(workspace).guardFile, '# other tool\nD:\\x\n', 'utf8');
    expect(readGuardState(workspace)).toBe('foreign');
    expect(isGuardEnabled(workspace)).toBe(false);
    expect(guardStateFromText('# delete-guard: disabled\n')).toBe('disabled');
    expect(guardStateFromText('nothing here\n')).toBeUndefined();
  });
});

describe('Node 删除钩子', () => {
  it('工作区内删除放行、工作区外删除被拒、allowlist 目录放行', () => {
    resetGuardFiles();
    appendAllowlist(workspace, [granted]);
    const insideFile = write(path.join(workspace, 'node-inside.txt'));
    const outsideFile = write(path.join(outside, 'node-outside.txt'));
    const grantedFile = write(path.join(granted, 'node-granted.txt'));

    const run = (target: string) =>
      spawnSync(process.execPath, ['-e', "const fs=require('node:fs'); try { fs.rmSync(process.argv[1], {force:true}); console.log('OK'); } catch (e) { console.log('ERR:'+e.code); process.exitCode=2; }", target], {
        cwd: workspace,
        env: { ...process.env, NODE_OPTIONS: `--require ${nodeHook}` },
        encoding: 'utf8',
      });

    expect(run(insideFile).stdout.trim()).toBe('OK');
    expect(fs.existsSync(insideFile)).toBe(false);

    const denied = run(outsideFile);
    expect(denied.status).toBe(2);
    expect(denied.stdout).toContain('DELETE_GUARD_DENIED');
    expect(fs.existsSync(outsideFile)).toBe(true);

    expect(run(grantedFile).stdout.trim()).toBe('OK');
    expect(fs.existsSync(grantedFile)).toBe(false);
  });

  it('状态 disabled 时完全放行', () => {
    resetGuardFiles('disabled');
    const outsideFile = write(path.join(outside, 'node-disabled.txt'));
    const run = spawnSync(
      process.execPath,
      ['-e', "const fs=require('node:fs'); fs.rmSync(process.argv[1], {force:true}); console.log('OK');", outsideFile],
      { cwd: workspace, env: { ...process.env, NODE_OPTIONS: `--require ${nodeHook}` }, encoding: 'utf8' },
    );
    expect(run.stdout.trim()).toBe('OK');
    expect(fs.existsSync(outsideFile)).toBe(false);
  });

  it('写 .allowlist 被拒，写工作区普通文件放行', () => {
    resetGuardFiles();
    const run = (code: string) =>
      spawnSync(process.execPath, ['-e', code], { cwd: workspace, env: { ...process.env, NODE_OPTIONS: `--require ${nodeHook}` }, encoding: 'utf8' });
    const blocked = run("const fs=require('node:fs'); try { fs.writeFileSync('.allowlist','x'); console.log('OK'); } catch (e) { console.log('ERR:'+e.code); }");
    expect(blocked.stdout).toContain('ERR:');
    const blockedOpen = run("const fs=require('node:fs'); try { fs.openSync('.allowlist','w'); console.log('OK'); } catch (e) { console.log('ERR:'+e.code); }");
    expect(blockedOpen.stdout).toContain('ERR:');
    const allowed = run("const fs=require('node:fs'); fs.writeFileSync('normal.txt','x'); console.log('OK');");
    expect(allowed.stdout.trim()).toBe('OK');
  });
});

const hasPython = spawnSync('python', ['--version'], { encoding: 'utf8' }).status === 0;

describe.skipIf(!hasPython)('Python 删除钩子', () => {
  it('工作区内放行、工作区外拒绝、写 allowlist 拒绝、disabled 放行', () => {
    resetGuardFiles();
    const insideFile = write(path.join(workspace, 'py-inside.txt'));
    const outsideFile = write(path.join(outside, 'py-outside.txt'));
    const code = [
      'import os, sys',
      'try:',
      '    os.remove(sys.argv[1])',
      "    print('OK')",
      'except PermissionError as error:',
      "    print('ERR:' + str(error))",
    ].join('\n');
    const run = (target: string) =>
      spawnSync('python', ['-c', code, target], { cwd: workspace, env: { ...process.env, PYTHONPATH: hooksDir }, encoding: 'utf8' });

    expect(run(insideFile).stdout.trim()).toBe('OK');
    expect(fs.existsSync(insideFile)).toBe(false);
    const denied = run(outsideFile);
    expect(denied.stdout).toContain('DELETE_GUARD_DENIED');
    expect(fs.existsSync(outsideFile)).toBe(true);

    const writeCode = "open('.allowlist','w').write('x')";
    const writeResult = spawnSync('python', ['-c', writeCode], { cwd: workspace, env: { ...process.env, PYTHONPATH: hooksDir }, encoding: 'utf8' });
    expect(writeResult.status).not.toBe(0);
    expect(writeResult.stderr).toContain('DELETE_GUARD_DENIED');

    resetGuardFiles('disabled');
    const afterDisable = run(outsideFile);
    expect(afterDisable.stdout.trim()).toBe('OK');
    expect(fs.existsSync(outsideFile)).toBe(false);
  });
});
