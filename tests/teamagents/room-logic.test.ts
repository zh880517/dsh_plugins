// room-logic 纯逻辑直测（M2-3 + M3-2）：REST 契约防御解析（两态 state / messages 分页 /
// enable 响应，形状不对一律 null；M3-2 roster 条目含 model + memberStatus 五态白名单）、
// 轮询节奏三档（open 2s / closed 6s / paused）、失败阈值、消息合并（seq 去重 + 排序 +
// 缓冲上限）、Lead 行状态推导（降级方案两分支）。对齐 client-logic.test.ts 的隔离纪律。
import { describe, expect, it } from 'vitest';

import {
  LEAD_ACTIVE_WINDOW_MS,
  MESSAGE_BUFFER_LIMIT,
  POLL_CLOSED_MS,
  POLL_FAILURE_THRESHOLD,
  POLL_OPEN_MS,
  leadStatusFromMessages,
  mergeMessages,
  parseDisableResult,
  parseEnableResult,
  parseMessagesPage,
  parseRoomFlow,
  parseRoomState,
  pollDelayOf,
  pollErrorVisible,
  pollRhythm,
  type RoomFlow,
  type RoomMessage,
} from '../../plugins/teamagents/src/ui/room-logic.js';

/** M26：旧 Host 没有 flow 字段时客户端零值（未启用流程 + 空闲） */
const ZERO_FLOW: RoomFlow = { enabled: false, roles: [], requireReview: false, loopState: 'idle', loopTask: '' };

function message(overrides: Partial<RoomMessage> = {}): RoomMessage {
  return {
    seq: 1,
    kind: 'user',
    authorName: '用户',
    authorColor: null,
    content: '你好',
    ts: '2026-12-02T00:00:00.000Z',
    meta: null,
    ...overrides,
  };
}

describe('parseRoomState：两态契约', () => {
  it('未开启 → {enabled:false}（这是合法形状，不是失败）', () => {
    expect(parseRoomState({ enabled: false })).toEqual({ enabled: false });
  });

  it('开启态全字段采信：teamName null=手选、roster（M3-2 起含 model）、locked、counts', () => {
    const body = {
      enabled: true,
      teamName: null,
      roster: [
        { roleId: 'role-a', name: 'Reviewer', description: '审查', color: 'blue', memberStatus: 'not_started', statusKind: 'not_started', model: 'deepseek/glm-5' },
      ],
      locked: false,
      counts: { messages: 3 },
    };
    // M26：旧 Host 不带 flow → 解析成未启用零值（不是缺键，客户端可无条件读）
    expect(parseRoomState(body)).toEqual({ ...body, flow: ZERO_FLOW });
  });

  // M26 / D82–D84：房间流程与循环状态（Client 视角无 planReview——批准全文只在 Host 侧用）
  it('flow 字段（M26）：采信 enabled/roles/requireReview/loopState/loopTask；旧 Host 缺字段 → 零值', () => {
    const base = { enabled: true, teamName: 'x', roster: [], locked: false, counts: { messages: 0 } };
    const parsed = parseRoomState({
      ...base,
      flow: { enabled: true, roles: ['流程开发', '测试'], requireReview: true, loopState: 'active', loopTask: 'T5 Web 控制台' },
    });
    expect(parsed?.enabled === true ? parsed.flow : undefined).toEqual({
      enabled: true,
      roles: ['流程开发', '测试'],
      requireReview: true,
      loopState: 'active',
      loopTask: 'T5 Web 控制台',
    });
    // 缺字段 / 非对象 / 字段类型不对 → 零值兜底（不让整包失败）
    expect(parseRoomState(base)?.enabled === true ? parseRoomState(base)!.flow : undefined).toEqual(ZERO_FLOW);
    for (const flow of [null, 'x', 42, [], { enabled: 'yes', roles: 'x', loopState: 'weird', loopTask: 3 }]) {
      expect(parseRoomFlow(flow)).toEqual(ZERO_FLOW);
    }
    // roles 只留非空字符串；loopState 只认 'active'，其余一律 idle
    expect(parseRoomFlow({ enabled: true, roles: ['A', '', 3, null, 'B'], loopState: 'active', loopTask: 'T1' })).toEqual({
      enabled: true,
      roles: ['A', 'B'],
      requireReview: false,
      loopState: 'active',
      loopTask: 'T1',
    });
    expect(parseRoomFlow({ loopState: 'running' })).toMatchObject({ loopState: 'idle' });
  });

  it('roster 条目（M3-2 契约）：model 必须是字符串（空串=跟随 Lead 合法）；memberStatus 五态白名单', () => {
    const base = { enabled: true, teamName: 'x', locked: false, counts: { messages: 0 } } as const;
    const entry = { roleId: 'r', name: 'N', description: '', color: 'blue' };
    // M5-2 #25：model 缺失（M2 形状）/非字符串 → 该**行**跳过，但整包仍合法（页签照常注册）
    expect(parseRoomState({ ...base, roster: [{ ...entry, memberStatus: 'idle' }] })).toEqual({
      enabled: true,
      teamName: 'x',
      roster: [],
      locked: false,
      counts: { messages: 0 },
      flow: ZERO_FLOW,
    });
    expect(parseRoomState({ ...base, roster: [{ ...entry, memberStatus: 'idle', model: 3 }] })).toEqual({
      enabled: true,
      teamName: 'x',
      roster: [],
      locked: false,
      counts: { messages: 0 },
      flow: ZERO_FLOW,
    });
    // M5-2 #25：memberStatus 越界（未来/旧词表）→ 映射为 error 展示（不再丢整行/整包）
    for (const status of ['paused', '']) {
      const parsed = parseRoomState({ ...base, roster: [{ ...entry, memberStatus: status, model: '' }] });
      expect(parsed?.enabled).toBe(true);
      expect(parsed?.enabled === true ? parsed.roster[0]?.memberStatus : undefined).toBe('error');
    }
    // 五态各一全过；model 空串 = 跟随 Lead 是合法值
    for (const memberStatus of ['not_started', 'running', 'idle', 'ended', 'error'] as const) {
      const parsed = parseRoomState({ ...base, roster: [{ ...entry, memberStatus, model: '' }] });
      expect(parsed?.enabled).toBe(true);
      expect(parsed?.enabled === true ? parsed.roster[0]?.memberStatus : undefined).toBe(memberStatus);
      expect(parsed?.enabled === true ? parsed.roster[0]?.model : undefined).toBe('');
    }
  });

  it('M23：statusKind 六态白名单；缺失/越界 → 用 memberStatus 兜底（旧 Host 不误显示 reset）', () => {
    const base = { enabled: true, teamName: 'x', locked: false, counts: { messages: 0 } } as const;
    const entry = { roleId: 'r', name: 'N', description: '', color: 'blue', model: '' };
    const kindOf = (rosterEntry: Record<string, unknown>): unknown => {
      const parsed = parseRoomState({ ...base, roster: [rosterEntry] });
      return parsed?.enabled === true ? parsed.roster[0]?.statusKind : undefined;
    };
    expect(kindOf({ ...entry, memberStatus: 'not_started', statusKind: 'reset' })).toBe('reset');
    // 旧 Host 缺 statusKind → 沿用 memberStatus
    expect(kindOf({ ...entry, memberStatus: 'idle' })).toBe('idle');
    // 越界词表 → 沿用 memberStatus（不是 error，也不是 reset）
    expect(kindOf({ ...entry, memberStatus: 'running', statusKind: 'paused' })).toBe('running');
  });

  it('M5-2 #25：坏条目按条跳过（不整包失败）；好坏混排时只丢坏行', () => {
    const base = { enabled: true, teamName: 'x', locked: false, counts: { messages: 2 } } as const;
    const good = { roleId: 'r-good', name: 'Good', description: '', color: 'blue', memberStatus: 'idle', model: '' };
    const missingName = { roleId: 'r-1', description: '', color: 'blue', memberStatus: 'idle', model: '' };
    const missingModel = { roleId: 'r-2', name: 'NoModel', description: '', color: 'blue', memberStatus: 'idle' };
    const nullEntry = null;
    const parsed = parseRoomState({ ...base, roster: [good, missingName, missingModel, nullEntry] });
    expect(parsed?.enabled).toBe(true);
    expect(parsed?.enabled === true ? parsed.roster.map((entry) => entry.roleId) : undefined).toEqual(['r-good']);
    // 全是坏行 → roster 空数组仍返回开启态（enabled 能读到，页签/@按钮才会注册）
    const allBad = parseRoomState({ ...base, roster: [missingName, missingModel] });
    expect(allBad).toEqual({ enabled: true, teamName: 'x', roster: [], locked: false, counts: { messages: 2 }, flow: ZERO_FLOW });
  });

  it('非契约形状一律 null：非对象 / enabled 缺失或异值 / teamName 缺字段 / roster 非数组 / locked 非 bool / counts 坏', () => {
    expect(parseRoomState(null)).toBeNull();
    expect(parseRoomState('str')).toBeNull();
    expect(parseRoomState({})).toBeNull();
    expect(parseRoomState({ enabled: 'yes' })).toBeNull();
    // teamName 字段缺失（≠ null=手选）：不能误判成手选
    expect(parseRoomState({ enabled: true, roster: [], locked: false, counts: { messages: 0 } })).toBeNull();
    expect(parseRoomState({ enabled: true, teamName: 'x', roster: 'no', locked: false, counts: { messages: 0 } })).toBeNull();
    expect(
      parseRoomState({ enabled: true, teamName: 'x', roster: [{ roleId: 'r', name: 1, description: '', color: '', memberStatus: '' }], locked: false, counts: { messages: 0 } }),
    ).toEqual({ enabled: true, teamName: 'x', roster: [], locked: false, counts: { messages: 0 }, flow: ZERO_FLOW });
    expect(parseRoomState({ enabled: true, teamName: 'x', roster: [], locked: 1, counts: { messages: 0 } })).toBeNull();
    expect(parseRoomState({ enabled: true, teamName: 'x', roster: [], locked: false, counts: {} })).toBeNull();
  });
});

describe('parseMessagesPage：分页契约（dropped 条件字段 ?? 0）', () => {
  it('常规页：messages + lastSeq；dropped 缺省补 0', () => {
    const page = parseMessagesPage({ messages: [message(), message({ seq: 2, kind: 'lead' })], lastSeq: 2 });
    expect(page).toEqual({ messages: [message(), message({ seq: 2, kind: 'lead' })], lastSeq: 2, dropped: 0 });
  });

  it('dropped 出现时采信（积压追赶信号）', () => {
    expect(parseMessagesPage({ messages: [], lastSeq: 7, dropped: 13 })?.dropped).toBe(13);
  });

  it('消息条目逐字段校验：kind 白名单 / seq 非负整数 / 字符串字段 / authorColor null / meta 形状', () => {
    expect(parseMessagesPage({ messages: [message({ kind: 'hacker' })], lastSeq: 1 })).toBeNull();
    expect(parseMessagesPage({ messages: [message({ seq: -1 })], lastSeq: 1 })).toBeNull();
    expect(parseMessagesPage({ messages: [message({ seq: 1.5 })], lastSeq: 1 })).toBeNull();
    expect(parseMessagesPage({ messages: [message({ content: undefined })], lastSeq: 1 })).toBeNull();
    expect(parseMessagesPage({ messages: [message({ ts: 123 })], lastSeq: 1 })).toBeNull();
    // authorColor 允许 null（非 member 消息恒 null）
    expect(parseMessagesPage({ messages: [message({ authorColor: null })], lastSeq: 1 })).not.toBeNull();
    // meta：mentions 数组全字符串 / to_role 字符串；坏形状整页拒绝
    expect(parseMessagesPage({ messages: [message({ meta: { mentions: ['Lead'] } })], lastSeq: 1 })).not.toBeNull();
    expect(parseMessagesPage({ messages: [message({ meta: { to_role: 'Dev' } })], lastSeq: 1 })).not.toBeNull();
    expect(parseMessagesPage({ messages: [message({ meta: { mentions: 'Lead' } })], lastSeq: 1 })).toBeNull();
    expect(parseMessagesPage({ messages: [message({ meta: { to_role: 3 } })], lastSeq: 1 })).toBeNull();
  });

  it('整体形状不对 → null：缺 messages/lastSeq、lastSeq 负数、dropped 非数', () => {
    expect(parseMessagesPage(null)).toBeNull();
    expect(parseMessagesPage({ messages: [] })).toBeNull();
    expect(parseMessagesPage({ lastSeq: 0 })).toBeNull();
    expect(parseMessagesPage({ messages: [], lastSeq: -1 })).toBeNull();
    expect(parseMessagesPage({ messages: [], lastSeq: 0, dropped: -2 })).toBeNull();
    expect(parseMessagesPage({ messages: [], lastSeq: 0, dropped: 'x' })).toBeNull();
  });
});

describe('parseEnableResult', () => {
  it('enable 成功响应形状：{room:{sessionId, teamName(可 null), memberCount}}', () => {
    expect(parseEnableResult({ room: { sessionId: 's1', teamName: '评审组', memberCount: 3 } })).toEqual({
      room: { sessionId: 's1', teamName: '评审组', memberCount: 3 },
    });
    expect(parseEnableResult({ room: { sessionId: 's1', teamName: null, memberCount: 2 } })?.room.teamName).toBeNull();
  });

  it('非契约形状 → null（缺 room / 缺字段 / teamName 缺失不等于 null）', () => {
    expect(parseEnableResult({})).toBeNull();
    expect(parseEnableResult({ room: {} })).toBeNull();
    expect(parseEnableResult({ room: { sessionId: 's1', memberCount: 2 } })).toBeNull();
    expect(parseEnableResult({ room: { sessionId: 's1', teamName: 'x', memberCount: 'n' } })).toBeNull();
  });
});

describe('parseDisableResult（disable 成功响应 {ok:true} 的防御解析）', () => {
  it('契约形状 → true（ok 恰为布尔 true）', () => {
    expect(parseDisableResult({ ok: true })).toBe(true);
  });

  it('非契约形状 → false：非对象 / ok 非 true（字符串/数字/缺字段/200+垃圾体）', () => {
    expect(parseDisableResult(null)).toBe(false);
    expect(parseDisableResult('ok')).toBe(false);
    expect(parseDisableResult({})).toBe(false);
    expect(parseDisableResult({ ok: 'true' })).toBe(false);
    expect(parseDisableResult({ ok: 1 })).toBe(false);
    expect(parseDisableResult({ ok: false })).toBe(false);
    expect(parseDisableResult([{ ok: true }])).toBe(false);
  });
});

describe('轮询节奏（§8.4：打开 2s / 关闭 6s / 隐藏或无会话暂停）', () => {
  it('页签打开且房间开启 → open(2000ms)；页签未选 → closed(6000ms)', () => {
    expect(pollRhythm({ hasSession: true, enabled: true, viewOpen: true, hidden: false })).toBe('open');
    expect(pollRhythm({ hasSession: true, enabled: true, viewOpen: false, hidden: false })).toBe('closed');
    expect(pollDelayOf('open')).toBe(POLL_OPEN_MS);
    expect(pollDelayOf('closed')).toBe(POLL_CLOSED_MS);
  });

  it('房间未开启 → closed（6s 状态探测）；窗口隐藏 / 无会话 → paused（定时器清空）', () => {
    expect(pollRhythm({ hasSession: true, enabled: false, viewOpen: false, hidden: false })).toBe('closed');
    expect(pollRhythm({ hasSession: true, enabled: false, viewOpen: true, hidden: false })).toBe('closed');
    expect(pollRhythm({ hasSession: true, enabled: true, viewOpen: true, hidden: true })).toBe('paused');
    expect(pollRhythm({ hasSession: false, enabled: true, viewOpen: true, hidden: false })).toBe('paused');
    expect(pollDelayOf('paused')).toBeNull();
  });

  it('失败阈值：连续 3 轮才展示（成功即复位由 tracker 测试覆盖）', () => {
    expect(POLL_FAILURE_THRESHOLD).toBe(3);
    expect(pollErrorVisible(2)).toBe(false);
    expect(pollErrorVisible(3)).toBe(true);
    expect(pollErrorVisible(7)).toBe(true);
  });
});

describe('mergeMessages：去重 + 升序 + 缓冲上限', () => {
  it('增量追加按 seq 升序合并；空增量返回原引用（不触发无谓重渲染）', () => {
    const a = [message({ seq: 1 }), message({ seq: 2, kind: 'system' })];
    const merged = mergeMessages(a, []);
    expect(merged).toBe(a);
    const next = mergeMessages(a, [message({ seq: 4, kind: 'lead' }), message({ seq: 3, kind: 'member' })]);
    expect(next.map((m) => m.seq)).toEqual([1, 2, 3, 4]);
  });

  it('同 seq 重发去重（游标回退自愈路径不重复渲染），后到覆盖', () => {
    const a = [message({ seq: 1, content: '旧' })];
    const next = mergeMessages(a, [message({ seq: 1, content: '新' }), message({ seq: 2 })]);
    expect(next).toHaveLength(2);
    expect(next[0]?.content).toBe('新');
  });

  it('乱序输入也按 seq 排序；超过缓冲上限丢最旧', () => {
    const existing = Array.from({ length: MESSAGE_BUFFER_LIMIT - 2 }, (_, i) => message({ seq: i + 1 }));
    const next = mergeMessages(existing, [message({ seq: MESSAGE_BUFFER_LIMIT - 1 }), message({ seq: MESSAGE_BUFFER_LIMIT }), message({ seq: 1 })]);
    expect(next).toHaveLength(MESSAGE_BUFFER_LIMIT);
    expect(next[0]?.seq).toBe(1);
    expect(next.at(-1)?.seq).toBe(MESSAGE_BUFFER_LIMIT);
    const overflow = mergeMessages(next, [message({ seq: MESSAGE_BUFFER_LIMIT + 1 })]);
    expect(overflow).toHaveLength(MESSAGE_BUFFER_LIMIT);
    expect(overflow[0]?.seq).toBe(2);
  });
});

describe('leadStatusFromMessages（Lead 置顶行降级方案）', () => {
  const NOW = Date.parse('2026-12-02T12:00:00.000Z');

  function lead(overrides: Partial<RoomMessage> = {}): RoomMessage {
    return message({ kind: 'lead', authorName: 'Lead', ts: '2026-12-02T11:59:52.000Z', ...overrides });
  }

  it('两分支：最近一条 lead 消息 < 15s → running；≥ 15s → idle', () => {
    expect(LEAD_ACTIVE_WINDOW_MS).toBe(15000);
    expect(leadStatusFromMessages([lead()], NOW)).toBe('running'); // 8s 前
    expect(leadStatusFromMessages([lead({ ts: '2026-12-02T11:59:45.000Z' })], NOW)).toBe('idle'); // 15s 边界
    expect(leadStatusFromMessages([lead({ ts: '2026-12-02T11:59:44.000Z' })], NOW)).toBe('idle'); // 16s 前
  });

  it('只看最近一条 lead：更晚的非 lead 消息不影响；更早的 lead 被更晚的覆盖', () => {
    expect(leadStatusFromMessages([lead({ ts: '2026-12-02T11:00:00.000Z' }), message({ kind: 'user', ts: '2026-12-02T11:59:59.000Z' })], NOW)).toBe('idle');
    expect(leadStatusFromMessages([lead({ ts: '2026-12-02T11:00:00.000Z' }), lead({ ts: '2026-12-02T11:59:55.000Z' })], NOW)).toBe('running');
  });

  it('无 lead 消息 / 畸形 ts → idle（防御：不猜不崩）', () => {
    expect(leadStatusFromMessages([], NOW)).toBe('idle');
    expect(leadStatusFromMessages([message({ kind: 'user' }), message({ kind: 'system' })], NOW)).toBe('idle');
    expect(leadStatusFromMessages([lead({ ts: 'not-a-date' })], NOW)).toBe('idle');
  });
});
