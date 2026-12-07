// delete-guard Host 接线测试：预设门控、审批、allowlist 写入、保护文件拒绝。
// 全部在仓库 tmp 下；不执行真实命令，只调用 pre-execute 监听。

import fs from 'node:fs';
import path from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';

import { apply } from '../../plugins/delete-guard/src/host.js';

const repo = path.resolve(import.meta.dirname, '..', '..');
const testRoot = path.join(repo, 'tmp', 'delete-guard-host-tests');
fs.mkdirSync(testRoot, { recursive: true });
const runRoot = fs.mkdtempSync(path.join(testRoot, 'run-'));
const workspace = path.join(runRoot, 'workspace');
const outside = path.join(runRoot, 'outside');
fs.mkdirSync(workspace, { recursive: true });
fs.mkdirSync(outside, { recursive: true });

const savedNodeOptions = process.env['NODE_OPTIONS'];
const savedPythonPath = process.env['PYTHONPATH'];

beforeEach(() => {
  fs.rmSync(path.join(workspace, '.allowlist'), { force: true });
  fs.rmSync(path.join(workspace, '.delete-guard'), { force: true });
});

afterEach(() => {
  if (savedNodeOptions === undefined) delete process.env['NODE_OPTIONS'];
  else process.env['NODE_OPTIONS'] = savedNodeOptions;
  if (savedPythonPath === undefined) delete process.env['PYTHONPATH'];
  else process.env['PYTHONPATH'] = savedPythonPath;
});

afterAll(() => {
  if (runRoot.startsWith(path.join(repo, 'tmp') + path.sep)) {
    fs.rmSync(runRoot, { recursive: true, force: true });
  }
});

interface Harness {
  readonly ctx: any;
  readonly handler: (exec: any, next: () => Promise<any>) => Promise<any>;
  readonly approvalCalls: Array<Record<string, unknown>>;
  readonly tools: Map<string, any>;
  setPreset(preset: string): void;
}

function harness(preset: string, approvalOutcome: string): Harness {
  const session = { id: 'session-test', header: { cwd: workspace } };
  const approvalCalls: Array<Record<string, unknown>> = [];
  const tools = new Map<string, any>();
  let current = preset;
  let preExecute: any;
  const ctx: any = {
    sessions: { get: () => session, list: () => [session] },
    workingDirectory: { get: () => workspace },
    permissionPresets: { current: () => current },
    approval: {
      async request(request: Record<string, unknown>) {
        approvalCalls.push(request);
        return approvalOutcome;
      },
    },
    tools: {
      register(definition: any) {
        tools.set(definition.name, definition);
        return () => {};
      },
    },
    on(event: string, handler: any) {
      if (event === 'tools/pre-execute') preExecute = handler;
      return () => {};
    },
    effect(effect: any) {
      if (typeof effect === 'function') {
        const result = effect();
        if (result !== null && typeof result === 'object' && typeof result.next === 'function') {
          result.next();
          return () => {};
        }
        return result;
      }
      const iterator = effect();
      iterator.next();
      return () => {};
    },
    get: () => undefined,
  };
  apply(ctx);
  if (preExecute === undefined) throw new Error('pre-execute listener not registered');
  return {
    ctx,
    handler: preExecute,
    approvalCalls,
    tools,
    setPreset(next: string) {
      current = next;
    },
  };
}

const nextAllow = async (): Promise<unknown> => ({ kind: 'allow' });

function pwshDelete(file: string): any {
  return {
    agent: { id: 'session-test' },
    name: 'pwsh',
    arguments: { command: `Remove-Item -Force "${file}"` },
    callId: 'call-x',
    signal: undefined,
  };
}

describe('Host 删除审批接线', () => {
  it('delete-guard 预设下，工作区外删除获批后写入 allowlist 并放行', async () => {
    const h = harness('delete-guard', 'allowed-once');
    const outsideFile = path.join(outside, 'a.txt');
    fs.writeFileSync(outsideFile, 'x');
    const result = await h.handler(pwshDelete(outsideFile), nextAllow);
    expect(result).toEqual({ kind: 'allow' });
    expect(h.approvalCalls.length).toBe(1);
    const text = fs.readFileSync(path.join(workspace, '.allowlist'), 'utf8');
    expect(text).toContain('# delete-guard: enabled');
    expect(text).toContain(path.resolve(outside));
  });

  it('拒绝审批时返回 deny，不执行', async () => {
    const h = harness('delete-guard', 'rejected');
    const outsideFile = path.join(outside, 'b.txt');
    fs.writeFileSync(outsideFile, 'x');
    let nextCalled = false;
    const result = await h.handler(pwshDelete(outsideFile), async () => {
      nextCalled = true;
      return { kind: 'allow' };
    });
    expect(result.kind).toBe('deny');
    expect(nextCalled).toBe(false);
  });

  it('非 delete-guard 预设完全放行', async () => {
    const h = harness('danger-full-access', 'rejected');
    const outsideFile = path.join(outside, 'c.txt');
    fs.writeFileSync(outsideFile, 'x');
    const result = await h.handler(pwshDelete(outsideFile), nextAllow);
    expect(result).toEqual({ kind: 'allow' });
    expect(h.approvalCalls.length).toBe(0);
  });

  it('write 工具写 .allowlist 被拒绝', async () => {
    const h = harness('delete-guard', 'allowed-once');
    const result = await h.handler(
      {
        agent: { id: 'session-test' },
        name: 'write',
        arguments: { file_path: path.join(workspace, '.allowlist'), content: 'x' },
        callId: 'call-4',
        signal: undefined,
      },
      nextAllow,
    );
    expect(result.kind).toBe('deny');
    expect(result.info.code).toBe('DELETE_GUARD_PROTECTED');
  });

  it('批准工具存在，且能写 allowlist', async () => {
    const h = harness('delete-guard', 'allowed-once');
    const tool = h.tools.get('delete_guard_approve');
    expect(tool).toBeDefined();
    const result = await tool.execute({ directory: outside }, { agent: { id: 'session-test' }, signal: undefined });
    expect(result.ok).toBe(true);
    expect(fs.readFileSync(path.join(workspace, '.allowlist'), 'utf8')).toContain(path.resolve(outside));
  });

  it('切回其它预设：同一个文件改成 disabled，已批准目录保留', async () => {
    const h = harness('delete-guard', 'allowed-once');
    const outsideFile = path.join(outside, 'd.txt');
    fs.writeFileSync(outsideFile, 'x');
    await h.handler(pwshDelete(outsideFile), nextAllow);

    h.setPreset('danger-full-access');
    const result = await h.handler(pwshDelete(outsideFile), nextAllow);
    expect(result).toEqual({ kind: 'allow' });

    const text = fs.readFileSync(path.join(workspace, '.allowlist'), 'utf8');
    expect(text).toContain('# delete-guard: disabled');
    expect(text).toContain(path.resolve(outside));
    expect(fs.existsSync(path.join(workspace, '.delete-guard'))).toBe(false);
  });
});
