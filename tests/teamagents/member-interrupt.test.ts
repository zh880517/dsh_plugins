// 成员中断的纯逻辑（M4-2，room-logic.ts）：interrupt 响应防御解析、可停状态、乐观 ended 语义、
// 成员栏交互态状态机（busy 防双击 / 成功后乐观 ended / 失败行内错误）、请求折叠（绝不抛错）。
// 不碰 DOM / fetch，测试直测。
import { describe, expect, it } from 'vitest';

import { TEXTS, interpolate } from '../../plugins/teamagents/src/ui/i18n.js';
import { TaHttpError } from '../../plugins/teamagents/src/ui/ta-fetch.js';
import {
  EMPTY_MEMBER_INTERACTIONS,
  applyInterruptOutcome,
  beginInterrupt,
  clearMemberError,
  interruptBlocked,
  interruptFailureText,
  interruptOutcomeApplies,
  optimisticMemberStatus,
  parseInterruptResult,
  pruneSettledEnded,
  requestMemberInterrupt,
  stoppableStatus,
  type MemberInterruptApi,
} from '../../plugins/teamagents/src/ui/room-logic.js';

const t = (key: string, params?: Record<string, string | number>): string => interpolate(TEXTS.zh[key] ?? key, params);

describe('parseInterruptResult：interrupt 响应防御解析', () => {
  it('契约形状 {ok:true, member:{name,status}} → 回执', () => {
    expect(parseInterruptResult({ ok: true, member: { name: 'Dev', status: 'ended' } })).toEqual({ name: 'Dev', status: 'ended' });
  });

  it('ok 非 true / member 缺失 / name 空 / status 非字符串 → null（按拿不到契约体处理）', () => {
    expect(parseInterruptResult({ member: { name: 'Dev', status: 'ended' } })).toBeNull();
    expect(parseInterruptResult({ ok: false, member: { name: 'Dev', status: 'ended' } })).toBeNull();
    expect(parseInterruptResult({ ok: true })).toBeNull();
    expect(parseInterruptResult({ ok: true, member: null })).toBeNull();
    expect(parseInterruptResult({ ok: true, member: { name: '', status: 'ended' } })).toBeNull();
    expect(parseInterruptResult({ ok: true, member: { name: 'Dev' } })).toBeNull();
    expect(parseInterruptResult({ ok: true, member: { name: 'Dev', status: 3 } })).toBeNull();
    expect(parseInterruptResult(null)).toBeNull();
    expect(parseInterruptResult('ok')).toBeNull();
  });
});

describe('可停状态与乐观 ended 窗口', () => {
  it('只有 running / error 可停（与 Host interrupt.ts 同口径）', () => {
    expect(stoppableStatus('running')).toBe(true);
    expect(stoppableStatus('error')).toBe(true);
    for (const status of ['not_started', 'idle', 'ended'] as const) expect(stoppableStatus(status), status).toBe(false);
  });

  it('乐观窗口内：实际 running/error + 未失效的标记 → 显示 ended；实际已离开可停态用实际值', () => {
    expect(optimisticMemberStatus('running', true)).toBe('ended');
    expect(optimisticMemberStatus('error', true)).toBe('ended');
    expect(optimisticMemberStatus('ended', true)).toBe('ended');
    expect(optimisticMemberStatus('idle', true)).toBe('idle');
    expect(optimisticMemberStatus('not_started', true)).toBe('not_started');
    expect(optimisticMemberStatus('running', false)).toBe('running');
  });
});

describe('pruneSettledEnded：乐观标记在对齐轮失效（M4-2 审查 I1）', () => {
  it('停止成功 → 对齐轮看到实际 ended：标记被剪掉，之后重新拉起（running）如实显示', () => {
    // 1) 停止成功：乐观标记在窗口内生效（实际仍是 running）
    let state = applyInterruptOutcome(beginInterrupt(EMPTY_MEMBER_INTERACTIONS, 'role-a'), 'role-a', { kind: 'stopped', name: 'Dev' });
    expect(optimisticMemberStatus('running', state.ended.has('role-a'))).toBe('ended');
    // 2) 对齐轮：名册实际状态变 ended → 剪掉
    state = pruneSettledEnded(state, [{ roleId: 'role-a', memberStatus: 'ended' }]);
    expect(state.ended.has('role-a')).toBe(false);
    // 3) 重新 @ 拉起：实际 running → 如实显示 running（停止按钮按 stoppableStatus 重新出现）
    expect(optimisticMemberStatus('running', state.ended.has('role-a'))).toBe('running');
  });

  it('实际 idle / not_started / 成员不在名册里 → 同样剪掉；实际仍 running/error（未对齐）→ 保留', () => {
    const ended = new Set(['role-a', 'role-b', 'role-c', 'role-d']);
    const state = { ...EMPTY_MEMBER_INTERACTIONS, ended };
    const pruned = pruneSettledEnded(state, [
      { roleId: 'role-a', memberStatus: 'idle' },
      { roleId: 'role-b', memberStatus: 'not_started' },
      { roleId: 'role-c', memberStatus: 'running' },
      { roleId: 'role-d', memberStatus: 'error' },
    ]);
    expect([...pruned.ended].sort()).toEqual(['role-c', 'role-d']); // running/error 保留（对齐窗口内）
    // role-c 不在名册 → 剪掉
    expect(pruneSettledEnded(state, [{ roleId: 'role-a', memberStatus: 'running' }]).ended.has('role-c')).toBe(false);
  });

  it('无标记 / 无需修剪时返回原引用（effect 里不触发无谓重渲染）', () => {
    expect(pruneSettledEnded(EMPTY_MEMBER_INTERACTIONS, [])).toBe(EMPTY_MEMBER_INTERACTIONS);
    const state = { ...EMPTY_MEMBER_INTERACTIONS, ended: new Set(['role-a']) };
    expect(pruneSettledEnded(state, [{ roleId: 'role-a', memberStatus: 'running' }])).toBe(state);
  });
});

describe('interruptOutcomeApplies：迟到 resolve 的会话守卫（M4-2 审查 M2）', () => {
  it('同一会话才落地；切会话后返回 false（roleId 全局唯一，不能写进新房间）', () => {
    expect(interruptOutcomeApplies('s1', 's1')).toBe(true);
    expect(interruptOutcomeApplies('s2', 's1')).toBe(false);
    expect(interruptOutcomeApplies(undefined, 's1')).toBe(false);
  });
});

describe('成员栏交互态（busy / 乐观 ended / 行内错误）', () => {
  it('beginInterrupt 置 busy 并清旧错误；重复发起返回同一引用（幂等）', () => {
    const withError = { ...EMPTY_MEMBER_INTERACTIONS, errors: new Map([['role-a', '旧错误']]) };
    const busy = beginInterrupt(withError, 'role-a');
    expect(busy.busy.has('role-a')).toBe(true);
    expect(busy.errors.has('role-a')).toBe(false);
    expect(beginInterrupt(busy, 'role-a')).toBe(busy);
    // 原状态不被改写（不可变更新）
    expect(withError.busy.has('role-a')).toBe(false);
    expect(withError.errors.get('role-a')).toBe('旧错误');
  });

  it('interruptBlocked：busy 期间为真（容器据此防双击）；清 busy 后为假', () => {
    const busy = beginInterrupt(EMPTY_MEMBER_INTERACTIONS, 'role-a');
    expect(interruptBlocked(busy, 'role-a')).toBe(true);
    expect(interruptBlocked(busy, 'role-b')).toBe(false);
    const settled = applyInterruptOutcome(busy, 'role-a', { kind: 'stopped', name: 'Dev' });
    expect(interruptBlocked(settled, 'role-a')).toBe(false);
  });

  it('成功 → 乐观 ended + 清 busy；失败 → 行内错误 + 清 busy', () => {
    const busy = beginInterrupt(EMPTY_MEMBER_INTERACTIONS, 'role-a');
    const stopped = applyInterruptOutcome(busy, 'role-a', { kind: 'stopped', name: 'Dev' });
    expect(stopped.busy.has('role-a')).toBe(false);
    expect(stopped.ended.has('role-a')).toBe(true);
    expect(stopped.errors.has('role-a')).toBe(false);

    const failed = applyInterruptOutcome(busy, 'role-a', { kind: 'failed', message: '成员不可停止' });
    expect(failed.busy.has('role-a')).toBe(false);
    expect(failed.ended.has('role-a')).toBe(false);
    expect(failed.errors.get('role-a')).toBe('成员不可停止');
  });
});

describe('requestMemberInterrupt：请求折叠（绝不抛错）', () => {
  function apiOf(result: unknown): { api: MemberInterruptApi; calls: Array<{ sessionId: string; roleId: string }> } {
    const calls: Array<{ sessionId: string; roleId: string }> = [];
    return {
      calls,
      api: {
        interrupt: async (sessionId, roleId) => {
          calls.push({ sessionId, roleId });
          return result;
        },
      },
    };
  }

  /** 抛错的假 api（async 抛出 = rejected promise，无提前未处理拒绝） */
  function failingApi(error: unknown): MemberInterruptApi {
    return {
      interrupt: async () => {
        throw error;
      },
    };
  }

  it('成功：调 /interrupt（sessionId + roleId）并给 stopped + 服务端规范名', async () => {
    const { api, calls } = apiOf({ ok: true, member: { name: 'Dev', status: 'ended' } });
    await expect(requestMemberInterrupt(api, 'session-1', 'role-a', t)).resolves.toEqual({ kind: 'stopped', name: 'Dev' });
    expect(calls).toEqual([{ sessionId: 'session-1', roleId: 'role-a' }]);
  });

  it('契约形状不对（200 + 垃圾体）→ failed + locale 兜底文案', async () => {
    const { api } = apiOf({ ok: true });
    const outcome = await requestMemberInterrupt(api, 'session-1', 'role-a', t);
    expect(outcome.kind).toBe('failed');
    expect(outcome.kind === 'failed' ? outcome.message : '').toBe(TEXTS.zh['members.stopFailed']);
  });

  it('400 三段式（成员不可停）→ 行内 summary + hint 两行（M5-2：不只 summary，告诉用户下一步）', async () => {
    const triple = new TaHttpError(400, {
      summary: '成员 Dev 当前状态是「空闲」，不可停止',
      hint: '只有「执行任务中」或「出错」的成员可停止。',
      state: '请求未被处理，成员状态未改动。',
    });
    const outcome = await requestMemberInterrupt(failingApi(triple), 'session-1', 'role-a', t);
    expect(outcome).toEqual({
      kind: 'failed',
      message: '成员 Dev 当前状态是「空闲」，不可停止\n只有「执行任务中」或「出错」的成员可停止。',
    });
  });

  it('404（roleId 不在名册）同样按三段式 summary + hint 两行提示', async () => {
    const error = new TaHttpError(404, { summary: '名册里没有成员 roleId「role-x」', hint: '取 roleId 再试', state: '未改动' });
    const outcome = await requestMemberInterrupt(failingApi(error), 'session-1', 'role-x', t);
    expect(outcome).toEqual({ kind: 'failed', message: '名册里没有成员 roleId「role-x」\n取 roleId 再试' });
  });

  it('interruptFailureText：hint 为空只给 summary（不留尾随空行）；非三段式走 locale 兜底', () => {
    const base = { summary: '', hint: '', state: '', status: 0 };
    expect(interruptFailureText({ ...base, kind: 'triple', summary: 'S', hint: '' }, t)).toBe('S');
    expect(interruptFailureText({ ...base, kind: 'triple', summary: 'S', hint: 'H' }, t)).toBe('S\nH');
    expect(interruptFailureText({ ...base, kind: 'network' }, t)).toBe(TEXTS.zh['error.network']);
    expect(interruptFailureText({ ...base, kind: 'unrecognized', status: 503 }, t)).toBe(
      interpolate(TEXTS.zh['error.unrecognized']!, { status: 503 }),
    );
    expect(interruptFailureText({ ...base, kind: 'unknown' }, t)).toBe(TEXTS.zh['error.unknown']);
  });

  it('clearMemberError：清掉该行错误、其余行保留；无该行错误返回原引用（M5-2「下次操作清除」）', () => {
    const state = applyInterruptOutcome(
      applyInterruptOutcome(EMPTY_MEMBER_INTERACTIONS, 'role-a', { kind: 'failed', message: 'A 错' }),
      'role-b',
      { kind: 'failed', message: 'B 错' },
    );
    const cleared = clearMemberError(state, 'role-a');
    expect(cleared.errors.has('role-a')).toBe(false);
    expect(cleared.errors.get('role-b')).toBe('B 错');
    expect(clearMemberError(cleared, 'role-a')).toBe(cleared); // 无变化 → 原引用
  });

  it('网络失败 / 未知异常 → locale 兜底文案；api 抛错不外抛', async () => {
    const networkOutcome = await requestMemberInterrupt(
      failingApi(new TaHttpError(0, { summary: null, hint: null, state: null })),
      'session-1',
      'role-a',
      t,
    );
    expect(networkOutcome).toEqual({ kind: 'failed', message: TEXTS.zh['error.network'] });

    const unknownOutcome = await requestMemberInterrupt(failingApi(new Error('boom')), 'session-1', 'role-a', t);
    expect(unknownOutcome).toEqual({ kind: 'failed', message: TEXTS.zh['error.unknown'] });
  });
});
