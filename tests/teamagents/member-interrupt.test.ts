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
  interruptBlocked,
  optimisticMemberStatus,
  parseInterruptResult,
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

describe('可停状态与乐观 ended', () => {
  it('只有 running / error 可停（与 Host interrupt.ts 同口径）', () => {
    expect(stoppableStatus('running')).toBe(true);
    expect(stoppableStatus('error')).toBe(true);
    for (const status of ['not_started', 'idle', 'ended'] as const) expect(stoppableStatus(status), status).toBe(false);
  });

  it('乐观 ended 只在实际仍是 running/error 时生效（轮询对齐/重新拉起后自动失效）', () => {
    expect(optimisticMemberStatus('running', true)).toBe('ended');
    expect(optimisticMemberStatus('error', true)).toBe('ended');
    expect(optimisticMemberStatus('ended', true)).toBe('ended');
    expect(optimisticMemberStatus('idle', true)).toBe('idle');
    expect(optimisticMemberStatus('not_started', true)).toBe('not_started');
    expect(optimisticMemberStatus('running', false)).toBe('running');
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

  it('400 三段式（成员不可停）→ 行内用服务端 summary 原文', async () => {
    const triple = new TaHttpError(400, {
      summary: '成员 Dev 当前状态是「空闲」，不可停止',
      hint: '只有「执行任务中」或「出错」的成员可停止。',
      state: '请求未被处理，成员状态未改动。',
    });
    const outcome = await requestMemberInterrupt(failingApi(triple), 'session-1', 'role-a', t);
    expect(outcome).toEqual({ kind: 'failed', message: '成员 Dev 当前状态是「空闲」，不可停止' });
  });

  it('404（roleId 不在名册）同样按三段式 summary 提示', async () => {
    const error = new TaHttpError(404, { summary: '名册里没有成员 roleId「role-x」', hint: '取 roleId 再试', state: '未改动' });
    const outcome = await requestMemberInterrupt(failingApi(error), 'session-1', 'role-x', t);
    expect(outcome).toEqual({ kind: 'failed', message: '名册里没有成员 roleId「role-x」' });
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
