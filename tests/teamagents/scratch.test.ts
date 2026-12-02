// 会话临时目录（M8 / D32，设计 §19.2）纯逻辑守门：`<cwd>/.teamagents/<roomSessionId>/`
// 路径拼接、目录 + `.teamagents/.gitignore`（内容 `*`）、重复调用幂等、失败降级**绝不抛错**。
// 全部在 os.tmpdir() 下造临时工作区，用完删；不碰真实 home、不碰宿主。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ensureScratchDir, scratchDirFor } from '../../plugins/teamagents/src/scratch.js';

let workspace: string;

beforeEach(() => {
  workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'teamagents-scratch-'));
});

afterEach(() => {
  fs.rmSync(workspace, { recursive: true, force: true });
});

/** `<workspace>/.teamagents/.gitignore` 的绝对路径 */
function gitignorePath(): string {
  return path.join(workspace, '.teamagents', '.gitignore');
}

describe('scratchDirFor', () => {
  it('拼出 <cwd>/.teamagents/<roomSessionId>（绝对路径）', () => {
    expect(scratchDirFor(workspace, 'sess-abc')).toBe(path.join(workspace, '.teamagents', 'sess-abc'));
  });

  it('cwd 带尾分隔符也归一（join 语义，不产生重复分隔符）', () => {
    const withSeparator = workspace.endsWith(path.sep) ? workspace : `${workspace}${path.sep}`;
    expect(scratchDirFor(withSeparator, 'sess-abc')).toBe(path.join(workspace, '.teamagents', 'sess-abc'));
  });

  it('非法 roomSessionId（空串 / . / .. / 含路径分隔符）一律抛错，不生成逃逸路径', () => {
    const bad = ['', '.', '..', 'a/b', 'a\\b', '../..', 'x/../y', '..\\x'];
    for (const roomSessionId of bad) {
      expect(() => scratchDirFor(workspace, roomSessionId), `roomSessionId=${JSON.stringify(roomSessionId)}`).toThrow(
        /会话 id/,
      );
    }
    // 正常会话 id（单段）不受影响
    expect(scratchDirFor(workspace, 'sess-ok_01')).toBe(path.join(workspace, '.teamagents', 'sess-ok_01'));
  });
});

describe('ensureScratchDir', () => {
  it('建目录（含缺失父级）+ 在 .teamagents 下写 .gitignore（内容 *）', () => {
    const dir = scratchDirFor(workspace, 'sess-1');
    expect(ensureScratchDir(dir)).toEqual({ ok: true });

    expect(fs.statSync(dir).isDirectory()).toBe(true);
    expect(fs.readFileSync(gitignorePath(), 'utf8')).toBe('*\n'); // 整个 .teamagents 不进 git status
    // .gitignore 在 .teamagents 这一层，不在房间目录里
    expect(fs.existsSync(path.join(dir, '.gitignore'))).toBe(false);
  });

  it('不创建、也不改写用户仓库根的 .gitignore（只写 .teamagents 下的那份）', () => {
    const rootIgnore = path.join(workspace, '.gitignore');
    expect(fs.existsSync(rootIgnore)).toBe(false);
    expect(ensureScratchDir(scratchDirFor(workspace, 'sess-root-1'))).toEqual({ ok: true });
    expect(fs.existsSync(rootIgnore)).toBe(false);

    // 已存在的根 .gitignore：内容原样保留（不追加、不覆盖）
    fs.writeFileSync(rootIgnore, 'node_modules/\n');
    expect(ensureScratchDir(scratchDirFor(workspace, 'sess-root-2'))).toEqual({ ok: true });
    expect(fs.readFileSync(rootIgnore, 'utf8')).toBe('node_modules/\n');
  });

  it('幂等：已有目录与用户文件保留，.gitignore 被覆盖回固定内容', () => {
    const dir = scratchDirFor(workspace, 'sess-2');
    expect(ensureScratchDir(dir)).toEqual({ ok: true });
    const artifact = path.join(dir, 'report.md');
    fs.writeFileSync(artifact, '产物内容');

    expect(ensureScratchDir(dir)).toEqual({ ok: true });
    expect(fs.readFileSync(artifact, 'utf8')).toBe('产物内容'); // 不清理用户文件
    expect(fs.readFileSync(gitignorePath(), 'utf8')).toBe('*\n');

    // 用户/别处改过 .gitignore：再调用时覆盖回固定内容（内容固定、可重复写）
    fs.writeFileSync(gitignorePath(), '# edited\n');
    expect(ensureScratchDir(dir)).toEqual({ ok: true });
    expect(fs.readFileSync(gitignorePath(), 'utf8')).toBe('*\n');
  });

  it('目录已存在（但 .gitignore 缺失）也视为成功并补齐', () => {
    const dir = scratchDirFor(workspace, 'sess-3');
    fs.mkdirSync(dir, { recursive: true });
    expect(fs.existsSync(gitignorePath())).toBe(false);

    expect(ensureScratchDir(dir)).toEqual({ ok: true });
    expect(fs.readFileSync(gitignorePath(), 'utf8')).toBe('*\n');
  });

  it('失败降级：父级路径是文件 → {ok:false, reason}，绝不抛错', () => {
    const blocker = path.join(workspace, 'blocker');
    fs.writeFileSync(blocker, 'not a directory');
    const dir = scratchDirFor(blocker, 'sess-4'); // <file>/.teamagents/sess-4

    let result: ReturnType<typeof ensureScratchDir> | undefined;
    expect(() => {
      result = ensureScratchDir(dir);
    }).not.toThrow();
    expect(result?.ok).toBe(false);
    if (result === undefined || result.ok) throw new Error('预期创建失败');
    expect(typeof result.reason).toBe('string');
    expect(result.reason.length).toBeGreaterThan(0);
    expect(result.reason).toContain('会话临时目录');
  });

  it('失败降级：.teamagents 是文件 → 目录创建失败，reason 带错误摘要', () => {
    fs.writeFileSync(path.join(workspace, '.teamagents'), 'occupied');
    const dir = scratchDirFor(workspace, 'sess-5');

    const result = ensureScratchDir(dir);
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('预期创建失败');
    expect(result.reason).toContain('会话临时目录创建失败');
    expect(result.reason.length).toBeGreaterThan('会话临时目录创建失败'.length);
  });

  it('失败降级：.gitignore 位置被目录占用 → 写失败也不抛错，reason 指明 .gitignore', () => {
    const dir = scratchDirFor(workspace, 'sess-6');
    fs.mkdirSync(gitignorePath(), { recursive: true }); // .gitignore 是目录 → writeFileSync 失败

    let result: ReturnType<typeof ensureScratchDir> | undefined;
    expect(() => {
      result = ensureScratchDir(dir);
    }).not.toThrow();
    expect(result?.ok).toBe(false);
    if (result === undefined || result.ok) throw new Error('预期写 .gitignore 失败');
    expect(result.reason).toContain('.gitignore');
  });
});
