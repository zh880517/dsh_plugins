import { describe, expect, it } from 'vitest';

import { apply } from '../../plugins/delete-guard/src/host.js';
import { APPROVAL_TOOL_NAME, type PreToolDecisionLike } from '../../plugins/delete-guard/src/guard.js';

const RISKY_A = 'C:\\GuardTest\\data\\a';
const RISKY_B = 'C:\\GuardTest\\data\\b';
const APPROVED = 'C:\\GuardTest\\data';

function createCtx(mode: { preset?: string; sandbox?: string } = {}) {
  const permissionPreset = mode.preset ?? 'danger-full-access';
  const sandboxMode = mode.sandbox ?? 'danger-full-access';
  let listener: ((exec: any, next: () => Promise<PreToolDecisionLike>) => Promise<PreToolDecisionLike>) | undefined;
  let listenerOptions: unknown;
  let tool: any;
  const ctx = {
    logger: { warn: () => {} },
    workingDirectory: {
      async ensure() {
        return 'D:\\work';
      },
    },
    permissionPresets: {
      current() {
        return permissionPreset;
      },
    },
    sandboxPolicy: {
      resolve() {
        return { mode: sandboxMode };
      },
    },
    on(event: string, fn: typeof listener, options?: unknown) {
      if (event === 'tools/pre-execute') {
        listener = fn;
        listenerOptions = options;
      }
      return () => {};
    },
    tools: {
      register(definition: unknown) {
        tool = definition;
        return () => {};
      },
    },
    effect(fn: () => unknown) {
      return fn();
    },
  };
  apply(ctx);
  return {
    run: listener!,
    tool: tool as { execute: (args: unknown, exec: unknown) => Promise<any> },
    listenerOptions,
  };
}

function createSession() {
  const events: Array<{ seq: number; type: string; data: { source: { kind: string } } }> = [
    { seq: 0, type: 'user/message', data: { source: { kind: 'user' } } },
  ];
  return {
    snapshotEvents: () => events,
    newTurn() {
      events.push({
        seq: events.length,
        type: 'user/message',
        data: { source: { kind: 'user' } },
      });
    },
  };
}

function execFor(command: string, session: unknown) {
  return {
    name: 'pwsh',
    arguments: { command },
    agent: { session },
    signal: new AbortController().signal,
  };
}

function nextTracker() {
  const tracker = {
    calls: 0,
    async next(): Promise<PreToolDecisionLike> {
      tracker.calls += 1;
      return { kind: 'allow' };
    },
  };
  return tracker;
}

function commandDeleting(path: string): string {
  return `Remove-Item "${path}" -Recurse -Force`;
}

describe('delete-guard host gate', () => {
  it('blocks the first risk without asking and explains the repair', async () => {
    const { run, listenerOptions } = createCtx();
    expect(listenerOptions).toEqual({ prepend: true });
    const session = createSession();
    const next = nextTracker();
    const decision = await run(execFor(commandDeleting(RISKY_A), session), next.next);
    expect(decision.kind).toBe('deny');
    expect(decision.reason).toContain('Blocked before execution');
    expect(decision.reason).toContain(RISKY_A);
    expect(decision.reason).toContain('Fix the operation instead of trying to bypass this check');
    expect(decision.reason).toContain(APPROVAL_TOOL_NAME);
    expect(next.calls).toBe(0);
  });

  it('warns once per user turn, then uses the short reminder, and resets on a new turn', async () => {
    const { run } = createCtx();
    const session = createSession();
    const next = nextTracker();
    const first = await run(execFor(commandDeleting(RISKY_A), session), next.next);
    const second = await run(execFor(commandDeleting(RISKY_B), session), next.next);
    expect(first.kind).toBe('deny');
    expect(second.kind).toBe('deny');
    expect(first.reason).toContain('Fix the operation instead of trying to bypass this check');
    expect(second.reason).not.toContain('Fix the operation instead of trying to bypass this check');
    expect(second.reason).toContain("This turn's repair instruction has already been given");
    session.newTurn();
    const third = await run(execFor(commandDeleting(RISKY_B), session), next.next);
    expect(third.kind).toBe('deny');
    expect(third.reason).toContain('Fix the operation instead of trying to bypass this check');
  });

  it('lets safe commands and other tools pass through', async () => {
    const { run } = createCtx();
    const session = createSession();
    const next = nextTracker();
    const safe = await run(execFor('Remove-Item "C:\\GuardTest\\data\\file.txt" -Force', session), next.next);
    expect(safe.kind).toBe('allow');
    expect(next.calls).toBe(1);
    const other = await run({ name: 'read', arguments: {}, agent: { session } }, next.next);
    expect(other.kind).toBe('allow');
    expect(next.calls).toBe(2);
  });

  it('only grants directories after the approval tool body runs and covers subtrees', async () => {
    const { run, tool } = createCtx();
    const session = createSession();
    const next = nextTracker();
    const approvalExec = {
      name: APPROVAL_TOOL_NAME,
      arguments: { directories: [APPROVED], reason: '清理测试创建的缓存目录' },
      agent: { session },
      signal: new AbortController().signal,
    };
    const ask = await run(approvalExec, next.next);
    expect(ask.kind).toBe('ask');
    expect(ask.displayReason?.en).toContain(APPROVED);
    expect(ask.displayReason?.zh).toContain('清理测试创建的缓存目录');
    expect(next.calls).toBe(0);

    // Asking did not write a grant yet: the risky deletion is still blocked.
    const stillBlocked = await run(execFor(commandDeleting(`${APPROVED}\\cache`), session), next.next);
    expect(stillBlocked.kind).toBe('deny');

    const executed = await tool.execute(approvalExec.arguments, approvalExec);
    expect(executed.ok).toBe(true);
    expect(executed.message).toContain(APPROVED);

    const allowed = await run(execFor(commandDeleting(`${APPROVED}\\cache`), session), next.next);
    expect(allowed.kind).toBe('allow');
    expect(next.calls).toBe(1);

    const outside = await run(execFor(commandDeleting('C:\\GuardTest\\other\\cache'), session), next.next);
    expect(outside.kind).toBe('deny');
  });

  it('keeps a session grant across a new user turn and skips another prompt for the same directory', async () => {
    const { run, tool } = createCtx();
    const session = createSession();
    const next = nextTracker();
    const args = { directories: [APPROVED], reason: 'fixed fixture cleanup' };
    const approvalExec = { name: APPROVAL_TOOL_NAME, arguments: args, agent: { session } };
    const ask = await run(approvalExec, next.next);
    expect(ask.kind).toBe('ask');
    await tool.execute(args, approvalExec);
    session.newTurn();
    const afterTurn = await run(execFor(commandDeleting(APPROVED), session), next.next);
    expect(afterTurn.kind).toBe('allow');
    const repeatAsk = await run(approvalExec, next.next);
    expect(repeatAsk.kind).toBe('allow');
    expect(next.calls).toBe(2);
  });

  it('rejects malformed approval requests and approval without an active session', async () => {
    const { run } = createCtx();
    const session = createSession();
    const next = nextTracker();
    const empty = await run({
      name: APPROVAL_TOOL_NAME,
      arguments: { directories: [], reason: 'x' },
      agent: { session },
    }, next.next);
    expect(empty.kind).toBe('deny');
    expect(empty.reason).toContain('not accepted');
    const noSession = await run({
      name: APPROVAL_TOOL_NAME,
      arguments: { directories: [APPROVED], reason: 'x' },
    }, next.next);
    expect(noSession.kind).toBe('deny');
    expect(noSession.reason).toContain('requires an active agent session');
    expect(next.calls).toBe(0);
  });

  it('does not swallow downstream pre-execute failures as scan errors', async () => {
    const { run } = createCtx();
    const session = createSession();
    await expect(run(execFor('Remove-Item "C:\\GuardTest\\data\\file.txt" -Force', session), async () => {
      throw new Error('downstream failure');
    })).rejects.toThrow('downstream failure');
  });

  it('is disabled outside the full-access file mode', async () => {
    const { run } = createCtx({ preset: 'workspace-write', sandbox: 'workspace-write' });
    const session = createSession();
    const next = nextTracker();
    const decision = await run(execFor(commandDeleting(RISKY_A), session), next.next);
    expect(decision.kind).toBe('allow');
    expect(next.calls).toBe(1);
    const approval = await run({
      name: APPROVAL_TOOL_NAME,
      arguments: { directories: [APPROVED], reason: 'x' },
      agent: { session },
    }, next.next);
    expect(approval.kind).toBe('deny');
    expect(approval.reason).toContain('only available in the full-access permission mode');
  });

  it('excludes the Auto-review preset even though it also runs in the full-access sandbox', async () => {
    const { run } = createCtx({ preset: 'auto', sandbox: 'danger-full-access' });
    const session = createSession();
    const next = nextTracker();
    const decision = await run(execFor(commandDeleting(RISKY_A), session), next.next);
    expect(decision.kind).toBe('allow');
    expect(next.calls).toBe(1);
  });

  it('stays enabled for a custom approval setting on top of the full-access sandbox', async () => {
    const { run } = createCtx({ preset: 'custom', sandbox: 'danger-full-access' });
    const session = createSession();
    const next = nextTracker();
    const decision = await run(execFor(commandDeleting(RISKY_A), session), next.next);
    expect(decision.kind).toBe('deny');
    expect(next.calls).toBe(0);
  });
});
