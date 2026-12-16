// room-logic 纯逻辑直测（M2-3 + M3-2）：REST 契约防御解析（两态 state / messages 分页 /
// enable 响应，形状不对一律 null；M3-2 roster 条目含 model + memberStatus 六态白名单）、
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
  parseResetTeamReceipt,
  parseRoomFlowView,
  parseRoomState,
  pollDelayOf,
  pollErrorVisible,
  pollRhythm,
  requestResetTeam,
  resetTeamNoticeText,
  stoppableStatus,
  type ResetTeamApi,
  type RoomMessage,
} from '../../plugins/teamagents/src/ui/room-logic.js';
import { TEXTS, interpolate, type Translate } from '../../plugins/teamagents/src/ui/i18n.js';

function tr(locale: 'zh' | 'en' = 'zh'): Translate {
  return (key, params) => interpolate(TEXTS[locale][key] ?? key, params);
}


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
    expect(parseRoomState(body)).toEqual({ ...body, flow: { kind: 'plain' } });
  });

  it('roster 条目（M3-2 契约）：model 必须是字符串（空串=跟随 Lead 合法）；memberStatus 六态白名单', () => {
    const base = { enabled: true, teamName: 'x', locked: false, counts: { messages: 0 } } as const;
    const entry = { roleId: 'r', name: 'N', description: '', color: 'blue' };
    // M5-2 #25：model 缺失（M2 形状）/非字符串 → 该**行**跳过，但整包仍合法（页签照常注册）
    expect(parseRoomState({ ...base, roster: [{ ...entry, memberStatus: 'idle' }] })).toEqual({
      enabled: true,
      teamName: 'x',
      roster: [],
      locked: false,
      counts: { messages: 0 },
      flow: { kind: 'plain' },
    });
    expect(parseRoomState({ ...base, roster: [{ ...entry, memberStatus: 'idle', model: 3 }] })).toEqual({
      enabled: true,
      teamName: 'x',
      roster: [],
      locked: false,
      counts: { messages: 0 },
      flow: { kind: 'plain' },
    });
    // M5-2 #25：memberStatus 越界（未来/旧词表）→ 映射为 error 展示（不再丢整行/整包）
    for (const status of ['paused', '']) {
      const parsed = parseRoomState({ ...base, roster: [{ ...entry, memberStatus: status, model: '' }] });
      expect(parsed?.enabled).toBe(true);
      expect(parsed?.enabled === true ? parsed.roster[0]?.memberStatus : undefined).toBe('error');
    }
    // 六态各一全过（v1.14：Host 团队重置会写 member_status='reset'）；model 空串 = 跟随 Lead 是合法值
    for (const memberStatus of ['not_started', 'reset', 'running', 'idle', 'ended', 'error'] as const) {
      const parsed = parseRoomState({ ...base, roster: [{ ...entry, memberStatus, model: '' }] });
      expect(parsed?.enabled).toBe(true);
      expect(parsed?.enabled === true ? parsed.roster[0]?.memberStatus : undefined).toBe(memberStatus);
      expect(parsed?.enabled === true ? parsed.roster[0]?.model : undefined).toBe('');
    }
    // reset 不是可停态：成员栏不会出现停止按钮（stoppableStatus 只认 running/error）
    expect(stoppableStatus('reset')).toBe(false);
    expect(stoppableStatus('running')).toBe(true);
    expect(stoppableStatus('error')).toBe(true);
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
    expect(allBad).toEqual({ enabled: true, teamName: 'x', roster: [], locked: false, counts: { messages: 2 }, flow: { kind: 'plain' } });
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
    ).toEqual({ enabled: true, teamName: 'x', roster: [], locked: false, counts: { messages: 0 }, flow: { kind: 'plain' } });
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

// ———————————————— M28-6：房间 flow 视图解析（状态条数据源） ————————————————

/** 合法的 §6.4 flow 视图（够状态条渲染的最小形状） */
function flowView(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    kind: 'flow',
    groupName: '标准开发循环',
    graphOk: true,
    graphError: null,
    nodeId: 'n2',
    nodeTitle: '代码开发',
    nodeIndex: 2,
    nodeCount: 3,
    nodeStatus: 'running',
    nodeStartedAt: '2026-12-10T00:00:00.000Z',
    startedAt: '2026-12-10T00:00:00.000Z',
    endedAt: null,
    endReason: null,
    nodePrompt: '实现状态条',
    roles: [
      { roleId: 'r1', name: '代码开发', keepSession: true, memberStatus: 'running' },
      { roleId: 'r2', name: '代码审查', keepSession: false, memberStatus: 'not_started' },
    ],
    branches: [{ key: 'pass', label: '通过', description: '测试通过', isDefault: false }],
    outputs: [{ roleName: '代码开发', content: '完成', ts: '2026-12-10T00:00:05.000Z' }],
    nodeOrder: [
      { id: 'n1', title: '开始' },
      { id: 'n2', title: '代码开发' },
      { id: 'n3', title: '结束' },
    ],
    visitCounts: { n1: 1, n2: 1 },
    loopCount: 0,
    pending: false,
    task: 'T1',
    ...overrides,
  };
}

describe('parseRoomFlowView：契约容错（M28-6 / §6.4）', () => {
  it('合法 flow 视图逐字段采信（含可空字段与行数组）', () => {
    const parsed = parseRoomFlowView(flowView());
    expect(parsed.kind).toBe('flow');
    if (parsed.kind !== 'flow') return;
    expect(parsed.groupName).toBe('标准开发循环');
    expect(parsed.graphOk).toBe(true);
    expect(parsed.nodeIndex).toBe(2);
    expect(parsed.nodeCount).toBe(3);
    expect(parsed.nodeStatus).toBe('running');
    expect(parsed.nodeTitle).toBe('代码开发');
    expect(parsed.roles).toHaveLength(2);
    expect(parsed.roles[0]).toEqual({ roleId: 'r1', name: '代码开发', keepSession: true, memberStatus: 'running' });
    expect(parsed.branches).toEqual([{ key: 'pass', label: '通过', description: '测试通过', isDefault: false }]);
    expect(parsed.nodeOrder.map((node) => node.id)).toEqual(['n1', 'n2', 'n3']);
    expect(parsed.visitCounts).toEqual({ n1: 1, n2: 1 });
    expect(parsed.outputs).toHaveLength(1);
    expect(parsed.pending).toBe(false);
    expect(parsed.endReason).toBeNull();
  });

  it('startNodeId（v1.15.4）作为展示字段透传：字符串保留，缺失/坏值归一 null（v1.15.5）', () => {
    const kept = parseRoomFlowView({ ...flowView(), startNodeId: 'n1' });
    expect(kept.kind).toBe('flow');
    if (kept.kind !== 'flow') return;
    expect(kept.startNodeId).toBe('n1');

    const missing = parseRoomFlowView(flowView());
    expect(missing.kind).toBe('flow');
    if (missing.kind !== 'flow') return;
    expect(missing.startNodeId).toBeNull();

    const broken = parseRoomFlowView({ ...flowView(), startNodeId: 7 });
    expect(broken.kind).toBe('flow');
    if (broken.kind !== 'flow') return;
    expect(broken.startNodeId).toBeNull();
  });

  it('kind 不是 flow / 非对象 / null / undefined → plain（普通房间与旧 Host 同一条路）', () => {
    for (const raw of [undefined, null, {}, { kind: 'plain' }, { kind: 'loop' }, 'flow', 3, []]) {
      expect(parseRoomFlowView(raw), JSON.stringify(raw)).toEqual({ kind: 'plain' });
    }
  });

  it('核心字段缺失或类型不对 → plain（宁可整块不渲染，也不拿半截数据画轨道）', () => {
    const bad: Array<Record<string, unknown>> = [
      { kind: 'flow' },
      flowView({ groupName: 1 }),
      flowView({ graphOk: 'yes' }),
      flowView({ nodeId: 2 }),
      flowView({ nodeIndex: -1 }),
      flowView({ nodeCount: '3' }),
      flowView({ nodeStatus: 'paused-ish' }),
      flowView({ nodeOrder: 'nope' }),
      flowView({ visitCounts: [] }),
      flowView({ roles: null }),
      flowView({ branches: {} }),
      flowView({ pending: 'no' }),
      flowView({ loopCount: 1.5 }),
    ];
    for (const body of bad) {
      expect(parseRoomFlowView(body), JSON.stringify(body).slice(0, 80)).toEqual({ kind: 'plain' });
    }
  });

  it('展示型字段缺失/畸形按空值归一（不影响推进正确性，也不整包降级）', () => {
    const parsed = parseRoomFlowView({ ...flowView(), nodeTitle: 3, graphError: 5, endReason: 'weird', task: null, nodePrompt: null, outputs: 'x' });
    expect(parsed.kind).toBe('flow');
    if (parsed.kind !== 'flow') return;
    expect(parsed.nodeTitle).toBeNull();
    expect(parsed.graphError).toBeNull();
    expect(parsed.endReason).toBeNull();
    expect(parsed.task).toBe('');
    expect(parsed.nodePrompt).toBe('');
    expect(parsed.outputs).toEqual([]);
  });

  // M28-7：pauseReason / failedNodes 是契约新增字段，旧快照没有 → 按 null / [] 归一（不整包降级）
  it('M28-7 新增字段容错：pauseReason 缺失/坏值 → null，failedNodes 缺失/坏行 → []', () => {
    const missing = parseRoomFlowView({ ...flowView(), pauseReason: undefined, failedNodes: undefined });
    expect(missing.kind).toBe('flow');
    if (missing.kind !== 'flow') return;
    expect(missing.pauseReason).toBeNull();
    expect(missing.failedNodes).toEqual([]);

    const kept = parseRoomFlowView(
      flowView({ pauseReason: '节点「代码开发」没有可用出口', failedNodes: ['n1', 3, '', null, 'n2'] }),
    );
    expect(kept.kind).toBe('flow');
    if (kept.kind !== 'flow') return;
    expect(kept.pauseReason).toBe('节点「代码开发」没有可用出口');
    expect(kept.failedNodes).toEqual(['n1', 'n2']);

    const brokenShape = parseRoomFlowView(flowView({ pauseReason: 7, failedNodes: { n1: 1 } }));
    expect(brokenShape.kind).toBe('flow');
    if (brokenShape.kind !== 'flow') return;
    expect(brokenShape.pauseReason).toBeNull();
    expect(brokenShape.failedNodes).toEqual([]);
  });

  it('行数组与计数按条容错：坏行/坏计数跳过，整包仍是 flow', () => {
    const parsed = parseRoomFlowView(
      flowView({
        roles: [
          { roleId: 'r1', name: 'Dev', keepSession: true, memberStatus: 'running' },
          null,
          { name: '没有 id' },
          { roleId: 'r3', name: 5 },
          { roleId: 'r2', name: 'QA' }, // 缺 keepSession / memberStatus → false / not_started
        ],
        branches: [{ key: 'pass' }, { key: '' }, null, { key: 'fail', label: 3, isDefault: 'yes' }],
        nodeOrder: [{ id: 'n1', title: '开始' }, { id: 2, title: '坏' }, null, { id: 'n2' }],
        visitCounts: { n1: 1, n2: 'two', n3: -1, n4: 2.5 },
        outputs: [null, { roleName: 'Dev' }, { roleName: 'Dev', content: 'ok', ts: '2026-12-10T00:00:01.000Z' }],
      }),
    );
    expect(parsed.kind).toBe('flow');
    if (parsed.kind !== 'flow') return;
    // 缺 keepSession / memberStatus 的行照样保留（默认关 + 未激活），缺身份字段的行丢掉
    expect(parsed.roles).toEqual([
      { roleId: 'r1', name: 'Dev', keepSession: true, memberStatus: 'running' },
      { roleId: 'r2', name: 'QA', keepSession: false, memberStatus: 'not_started' },
    ]);
    expect(parsed.branches.map((branch) => branch.key)).toEqual(['pass', 'fail']);
    expect(parsed.branches[1]).toEqual({ key: 'fail', label: null, description: null, isDefault: false });
    expect(parsed.nodeOrder.map((node) => node.id)).toEqual(['n1']);
    expect(parsed.visitCounts).toEqual({ n1: 1 });
    expect(parsed.outputs).toHaveLength(1);
  });

  it('parseRoomState 把 flow 带上；flow 畸形时整包仍成功（房间面不受影响）', () => {
    const ok = parseRoomState({
      enabled: true,
      teamName: 'G',
      roster: [],
      locked: false,
      counts: { messages: 0 },
      flow: flowView(),
    });
    expect(ok?.enabled).toBe(true);
    expect(ok?.enabled === true ? ok.flow.kind : null).toBe('flow');

    const broken = parseRoomState({
      enabled: true,
      teamName: 'G',
      roster: [],
      locked: false,
      counts: { messages: 0 },
      flow: { kind: 'flow', nodeOrder: 'nope' },
    });
    expect(broken?.enabled).toBe(true);
    expect(broken?.enabled === true ? broken.flow : null).toEqual({ kind: 'plain' });
  });
});

// ———————————————— M28-6：团队重置回执与请求（成员栏头部按钮） ————————————————

describe('reset-team 回执与请求（M28-6 / §4）', () => {
  it('parseResetTeamReceipt：ok + 两个非负计数才采信；其余 null', () => {
    expect(parseResetTeamReceipt({ ok: true, cleared: 3, interrupted: 1, systemSeq: 9 })).toEqual({ cleared: 3, interrupted: 1 });
    expect(parseResetTeamReceipt({ ok: true, cleared: 0, interrupted: 0 })).toEqual({ cleared: 0, interrupted: 0 });
    for (const bad of [
      null,
      'ok',
      { ok: false, cleared: 1, interrupted: 0 },
      { ok: true, cleared: 1 },
      { ok: true, cleared: -1, interrupted: 0 },
      { ok: true, cleared: 1.5, interrupted: 0 },
      { ok: true, cleared: '3', interrupted: 0 },
    ]) {
      expect(parseResetTeamReceipt(bad), JSON.stringify(bad)).toBeNull();
    }
  });

  it('requestResetTeam：成功折叠成 ok + 回执；非契约体 / 抛错折叠成 failed（绝不抛）', async () => {
    const okApi: ResetTeamApi = { resetTeam: async () => ({ ok: true, cleared: 2, interrupted: 1, systemSeq: 4 }) };
    expect(await requestResetTeam(okApi, 's1', tr())).toEqual({ kind: 'ok', receipt: { cleared: 2, interrupted: 1 } });

    const garbage: ResetTeamApi = { resetTeam: async () => ({ ok: true }) };
    const garbageOutcome = await requestResetTeam(garbage, 's1', tr());
    expect(garbageOutcome.kind).toBe('failed');
    expect(garbageOutcome.kind === 'failed' ? garbageOutcome.message : '').toBe(TEXTS.zh['members.resetTeam.failed']);

    const failing: ResetTeamApi = {
      resetTeam: async () => {
        throw new Error('boom');
      },
    };
    const failedOutcome = await requestResetTeam(failing, 's1', tr());
    expect(failedOutcome.kind).toBe('failed');
    expect(failedOutcome.kind === 'failed' ? failedOutcome.message : '').toBe(TEXTS.zh['error.unknown']);
  });

  it('resetTeamNoticeText：带服务端计数（cleared / interrupted）', () => {
    expect(resetTeamNoticeText({ cleared: 3, interrupted: 1 }, tr())).toBe('团队已重置：3 名成员已重置（1 个在跑已中断）');
  });
});
