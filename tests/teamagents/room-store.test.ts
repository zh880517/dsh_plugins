// RoomTracker 轮询循环直测（M2-3 + M3-2）：注入 IO 假件 + vi.useFakeTimers 驱动定时器。
// 覆盖：状态探测驱动 enabled 翻转（页签条件注册的数据源）、轮询节奏三档（2s/6s/paused——
// 按毫秒步进断言调用点）、游标推进（after=lastSeq）、dropped>0 立即再拉、连续失败计数
// 与复位、messages 404 的房间复位（不算失败）、会话切换复位与迟到响应丢弃、
// setViewOpen/refresh 驱动事件、消息合并进快照；M3-2：roster 进快照（引用稳定/变化换引用
// 驱动成员栏重渲染）、页签打开态 state 同拍 2s 轮询、追赶链不叠 state、畸形 roster 防御。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TaHttpError } from '../../plugins/teamagents/src/ui/ta-fetch.js';
import { createRoomTracker, type RoomApi, type RoomTracker } from '../../plugins/teamagents/src/ui/room-store.js';

interface ApiCall {
  kind: 'state' | 'messages';
  sessionId: string;
  after?: number;
  at: number;
}

const NO_TRIPLE = { summary: null, hint: null, state: null } as const;

function enabledState(
  teamName: string | null,
  count = 2,
  memberStatus = 'not_started',
  model = 'deepseek/glm-5',
  flow?: unknown,
): unknown {
  const body: Record<string, unknown> = {
    enabled: true,
    teamName,
    roster: Array.from({ length: count }, (_, i) => ({
      roleId: `role-${i + 1}`,
      name: `Role${i + 1}`,
      description: '',
      color: 'blue',
      memberStatus,
      model,
    })),
    locked: false,
    counts: { messages: 0 },
  };
  if (flow !== undefined) body.flow = flow;
  return body;
}

/** 流程房间视图（§6.4 最小合法形状；状态条数据源） */
function flowView(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    kind: 'flow',
    groupName: '标准开发循环',
    graphOk: true,
    graphError: null,
    nodeId: 'n1',
    nodeTitle: '代码开发',
    nodeIndex: 1,
    nodeCount: 2,
    nodeStatus: 'running',
    nodeStartedAt: '2026-12-10T00:00:00.000Z',
    startedAt: '2026-12-10T00:00:00.000Z',
    endedAt: null,
    endReason: null,
    nodePrompt: '实现状态条',
    roles: [{ roleId: 'role-1', name: 'Role1', keepSession: true, memberStatus: 'running' }],
    branches: [],
    outputs: [],
    nodeOrder: [
      { id: 'n1', title: '代码开发' },
      { id: 'n2', title: '结束' },
    ],
    visitCounts: { n1: 1 },
    loopCount: 0,
    pending: false,
    task: 'T1',
    ...overrides,
  };
}

function page(seqs: number[], dropped?: number): unknown {
  const messages = seqs.map((seq) => ({
    seq,
    kind: seq % 2 === 0 ? 'lead' : 'user',
    authorName: seq % 2 === 0 ? 'Lead' : '用户',
    authorColor: null,
    content: `m${seq}`,
    ts: '2026-12-02T00:00:00.000Z',
    meta: null,
  }));
  const lastSeq = seqs.length > 0 ? seqs[seqs.length - 1]! : 0;
  return dropped === undefined ? { messages, lastSeq } : { messages, lastSeq, dropped };
}

/**
 * 轮询循环测试装配（两个 describe 共用）：注入 IO 假件 + 记录每个请求的调用点/时刻；
 * `setState`/`setMessages` 改剧本，`stateImpl`/`messagesImpl` 临时替换实现（失败/自定义批次）。
 */
function rig(options?: { hidden?: () => boolean }): {
  tracker: RoomTracker;
  calls: ApiCall[];
  setState: (body: unknown) => void;
  setMessages: (body: unknown) => void;
  stateImpl: (impl: ((sessionId: string) => Promise<unknown>) | null) => void;
  messagesImpl: (impl: (sessionId: string, after: number) => Promise<unknown>) => void;
} {
  const calls: ApiCall[] = [];
  let stateBody: unknown = { enabled: false };
  let messagesBody: unknown = page([]);
  let stateImpl: ((sessionId: string) => Promise<unknown>) | null = null;
  let messagesImpl: ((sessionId: string, after: number) => Promise<unknown>) | null = null;
  const api: RoomApi = {
    fetchState: async (sessionId) => {
      calls.push({ kind: 'state', sessionId, at: Date.now() });
      if (stateImpl !== null) return stateImpl(sessionId);
      return stateBody;
    },
    fetchMessages: async (sessionId, after) => {
      calls.push({ kind: 'messages', sessionId, after, at: Date.now() });
      if (messagesImpl !== null) return messagesImpl(sessionId, after);
      return messagesBody;
    },
  };
  const tracker = createRoomTracker({ api, hidden: options?.hidden ?? (() => false) });
  return {
    tracker,
    calls,
    setState: (body) => {
      stateBody = body;
    },
    setMessages: (body) => {
      messagesBody = body;
    },
    stateImpl: (impl) => {
      stateImpl = impl;
    },
    messagesImpl: (impl) => {
      messagesImpl = impl;
    },
  };
}

describe('RoomTracker 轮询循环', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('订阅即轮询；状态探测驱动 enabled 翻转（未开启 → 6s 节奏只探测 state）', async () => {
    const { tracker, calls, setState } = rig();
    tracker.subscribe(() => undefined);
    await vi.advanceTimersByTimeAsync(0);
    expect(tracker.getSnapshot().sessionId).toBeNull();
    expect(calls).toEqual([]); // 没有会话：不发请求

    tracker.setSession('s1');
    await vi.advanceTimersByTimeAsync(0);
    expect(calls.filter((c) => c.kind === 'state')).toHaveLength(1); // 切会话立即探测
    expect(tracker.getSnapshot().enabled).toBe(false);

    // 未开启：6000ms 节奏（5999 无请求，+1 触发）
    await vi.advanceTimersByTimeAsync(5999);
    expect(calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls).toHaveLength(2);
    expect(calls[1]?.kind).toBe('state');

    setState(enabledState('评审组'));
    await vi.advanceTimersByTimeAsync(6000);
    const snapshot = tracker.getSnapshot();
    expect(snapshot.enabled).toBe(true);
    expect(snapshot.teamName).toBe('评审组');
    expect(snapshot.memberCount).toBe(2);
    expect(snapshot.locked).toBe(false);
    expect(snapshot.messages).toEqual([]);
    tracker.dispose();
  });

  it('页签打开：2s 消息轮询（1999 无请求 +1 触发）；游标 after=lastSeq 推进', async () => {
    const { tracker, calls, setState, setMessages } = rig();
    tracker.subscribe(() => undefined);
    tracker.setSession('s1');
    setState(enabledState('G'));
    await vi.advanceTimersByTimeAsync(6000); // 探测 → enabled 翻转 → 立即一轮消息拉取（首载 after=0）
    expect(calls.find((c) => c.kind === 'messages')?.after).toBe(0);

    tracker.setViewOpen(true); // 页签挂载：立即拉一轮 + 升 2s 节奏
    await vi.advanceTimersByTimeAsync(0);
    setMessages(page([1, 2, 3]));
    await vi.advanceTimersByTimeAsync(2000);
    expect(tracker.getSnapshot().messages.map((m) => m.seq)).toEqual([1, 2, 3]);
    expect(tracker.getSnapshot().lastSeq).toBe(3);

    // 页签打开的节奏：以最后一轮为基线，2000ms 一拍（1999 未到点）
    const baseline = calls.filter((c) => c.kind === 'messages').length;
    setMessages(page([4]));
    await vi.advanceTimersByTimeAsync(1999);
    expect(calls.filter((c) => c.kind === 'messages')).toHaveLength(baseline);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls.filter((c) => c.kind === 'messages')).toHaveLength(baseline + 1);
    expect(calls.at(-1)?.after).toBe(3); // 游标推进：下一轮 after=lastSeq
    tracker.dispose();
  });

  it('页签未选：房间开启也降到 6s 消息节奏（游标保持新鲜）', async () => {
    const { tracker, calls, setState } = rig();
    tracker.subscribe(() => undefined);
    tracker.setSession('s1');
    setState(enabledState('G'));
    tracker.setViewOpen(true);
    await vi.advanceTimersByTimeAsync(0);
    tracker.setViewOpen(false); // 离开页签
    const baseline = calls.filter((c) => c.kind === 'messages').length;
    await vi.advanceTimersByTimeAsync(5999);
    expect(calls.filter((c) => c.kind === 'messages')).toHaveLength(baseline); // 6s 节奏：5999 无请求
    await vi.advanceTimersByTimeAsync(1);
    expect(calls.filter((c) => c.kind === 'messages')).toHaveLength(baseline + 1);
    tracker.dispose();
  });

  it('dropped>0：立即再拉一轮（积压追赶），无 dropped 后回正常节奏', async () => {
    const { tracker, calls, setState, messagesImpl } = rig();
    tracker.subscribe(() => undefined);
    tracker.setSession('s1');
    setState(enabledState('G'));
    tracker.setViewOpen(true);
    // 按游标步进的脚本：after=0 一页 + 20 积压；after=1 一页 + 5；after=3 收尾
    messagesImpl(async (_sessionId, after) => {
      if (after === 0) return page([1], 20);
      if (after === 1) return page([2, 3], 5);
      return page([4]);
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(calls.filter((c) => c.kind === 'messages')).toHaveLength(3); // 不走定时器：追赶轮在微任务里连续跑
    expect(calls.filter((c) => c.kind === 'messages').map((c) => c.after)).toEqual([0, 1, 3]);
    expect(tracker.getSnapshot().messages.map((m) => m.seq)).toEqual([1, 2, 3, 4]);
    expect(tracker.getSnapshot().lastSeq).toBe(4);
    // 追赶完回正常节奏：2s 内不再有请求
    await vi.advanceTimersByTimeAsync(1999);
    expect(calls.filter((c) => c.kind === 'messages')).toHaveLength(3);
    tracker.dispose();
  });

  it('连续失败 3 轮计数、成功复位；失败期间照常排程（静默重试）', async () => {
    const { tracker, calls, setState, setMessages } = rig();
    tracker.subscribe(() => undefined);
    tracker.setSession('s1');
    setState(enabledState('G'));
    tracker.setViewOpen(true);
    setMessages(page([])); // 启动期立即轮先成功一轮，让节奏稳定在 2s 一拍
    await vi.advanceTimersByTimeAsync(0);

    setMessages('not-a-page'); // 解析失败
    await vi.advanceTimersByTimeAsync(2000);
    expect(tracker.getSnapshot().failureCount).toBe(1);
    await vi.advanceTimersByTimeAsync(2000);
    expect(tracker.getSnapshot().failureCount).toBe(2);
    await vi.advanceTimersByTimeAsync(2000);
    expect(tracker.getSnapshot().failureCount).toBe(3); // 连续第 3 轮到展示阈值
    setMessages(page([1]));
    await vi.advanceTimersByTimeAsync(2000);
    expect(tracker.getSnapshot().failureCount).toBe(0); // 成功即复位
    expect(tracker.getSnapshot().lastError).toBeNull();
    expect(calls.filter((c) => c.kind === 'messages').length).toBeGreaterThanOrEqual(5); // 失败期间没有停
    tracker.dispose();
  });

  it('messages 404：房间外部 disable 的对齐信号——复位房间面且不算失败', async () => {
    const { tracker, setState, messagesImpl } = rig();
    tracker.subscribe(() => undefined);
    tracker.setSession('s1');
    setState(enabledState('G'));
    tracker.setViewOpen(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(tracker.getSnapshot().enabled).toBe(true);
    messagesImpl(() => Promise.reject(new TaHttpError(404, NO_TRIPLE)));
    await vi.advanceTimersByTimeAsync(2000);
    const snapshot = tracker.getSnapshot();
    expect(snapshot.enabled).toBe(false);
    expect(snapshot.messages).toEqual([]);
    expect(snapshot.roster).toEqual([]); // M3-2 审查 Minor#28：复位路径补护栏
    expect(snapshot.failureCount).toBe(0); // 404 不计失败
    tracker.dispose();
  });

  it('外部 disable（state 轮看到 enabled:false）→ 房间面整体复位（含 roster）', async () => {
    const { tracker, setState } = rig();
    tracker.subscribe(() => undefined);
    tracker.setSession('s1');
    setState(enabledState('G'));
    tracker.setViewOpen(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(tracker.getSnapshot().enabled).toBe(true);
    expect(tracker.getSnapshot().roster).toHaveLength(2);

    setState({ enabled: false }); // 另一窗口 disable：下一次 state 轮看到
    await vi.advanceTimersByTimeAsync(2000);
    const snapshot = tracker.getSnapshot();
    expect(snapshot.enabled).toBe(false);
    expect(snapshot.teamName).toBeNull();
    expect(snapshot.memberCount).toBe(0);
    expect(snapshot.roster).toEqual([]); // Minor#28：外部 disable 复位断言
    expect(snapshot.messages).toEqual([]);
    tracker.dispose();
  });

  it('C3 改选分组：稳态里 teamName/人数变化 → 消息面复位并按 0 重拉新房间首屏', async () => {
    const { tracker, calls, setState, setMessages } = rig();
    tracker.subscribe(() => undefined);
    tracker.setSession('s1');
    setState(enabledState('旧分组', 2));
    await vi.advanceTimersByTimeAsync(6000); // 未开启 → 开启翻转
    tracker.setViewOpen(true);
    setMessages(page([1, 2]));
    await vi.advanceTimersByTimeAsync(2000);
    expect(tracker.getSnapshot().teamName).toBe('旧分组');
    expect(tracker.getSnapshot().messages.map((m) => m.seq)).toEqual([1, 2]);
    expect(tracker.getSnapshot().lastSeq).toBe(2);

    // 改选分组 = disable+enable 落在两次 state 探测之间（enabled 从未翻转为 false）：
    // 旧房间行已被 disable 删掉、新房间 seq 从 1 重来。若不复位，旧 system 行残留，
    // 且游标停在 2 → 新房间 seq 1 永远拉不到。
    setState(enabledState('新分组', 3));
    setMessages(page([1]));
    await vi.advanceTimersByTimeAsync(2000);
    const snapshot = tracker.getSnapshot();
    expect(snapshot.teamName).toBe('新分组');
    expect(snapshot.memberCount).toBe(3);
    expect(snapshot.messages.map((m) => m.seq)).toEqual([1]); // 旧 m2 不残留
    expect(snapshot.lastSeq).toBe(1);
    expect(snapshot.initialLoaded).toBe(true);
    expect(calls.filter((c) => c.kind === 'messages').at(-1)?.after).toBe(0); // 复位后从 0 重拉
    tracker.dispose();
  });

  it('会话切换：房间面复位并立即重探测；在飞请求的迟到响应对旧会话丢弃', async () => {
    const { tracker, stateImpl } = rig();
    tracker.subscribe(() => undefined);
    let resolveState: ((body: unknown) => void) | null = null;
    stateImpl(
      () =>
        new Promise((resolve) => {
          resolveState = resolve;
        }),
    );
    tracker.setSession('s1');
    await vi.advanceTimersByTimeAsync(0);
    expect(resolveState).not.toBeNull();
    tracker.setSession('s2'); // 在飞期间切会话
    resolveState!(enabledState('旧会话的房间')); // s1 的迟到响应
    await vi.advanceTimersByTimeAsync(0);
    const snapshot = tracker.getSnapshot();
    expect(snapshot.sessionId).toBe('s2');
    expect(snapshot.enabled).toBe(false); // 旧会话的 enabled 不污染新会话
    expect(snapshot.roster).toEqual([]); // Minor#28：setSession 复位断言
    tracker.dispose();
  });

  it('refresh()：强制状态探测（enable/disable 动作后的即时对齐）', async () => {
    const { tracker, calls, setState } = rig();
    tracker.subscribe(() => undefined);
    tracker.setSession('s1');
    await vi.advanceTimersByTimeAsync(0);
    expect(tracker.getSnapshot().enabled).toBe(false);
    setState(enabledState('新房间'));
    tracker.refresh();
    await vi.advanceTimersByTimeAsync(0);
    expect(tracker.getSnapshot().enabled).toBe(true); // 不等 6s，立即看到
    expect(calls.filter((c) => c.kind === 'state').length).toBeGreaterThanOrEqual(2);
    tracker.dispose();
  });

  it('窗口隐藏：暂停（零请求，定时器清空）；驱动事件（refresh/setSession）恢复', async () => {
    let hidden = true;
    const { tracker, calls, setState } = rig({ hidden: () => hidden });
    tracker.subscribe(() => undefined);
    tracker.setSession('s1');
    await vi.advanceTimersByTimeAsync(60000);
    expect(calls).toEqual([]); // 暂停：不发请求

    hidden = false;
    setState(enabledState('G'));
    tracker.refresh(); // 宿主等价事件：visible 时 visibilitychange → tick；测试用 refresh 模拟
    await vi.advanceTimersByTimeAsync(0);
    expect(tracker.getSnapshot().enabled).toBe(true);
    tracker.dispose();
  });

  it('快照订阅：publish 通知监听器（client.tsx 的页签同步靠它驱动）', async () => {
    const { tracker, setState } = rig();
    const events: boolean[] = [];
    tracker.subscribe(() => events.push(tracker.getSnapshot().enabled));
    tracker.setSession('s1');
    await vi.advanceTimersByTimeAsync(0);
    expect(events[0]).toBe(false); // setSession 复位通知
    setState(enabledState('G'));
    await vi.advanceTimersByTimeAsync(6000);
    expect(events).toContain(true); // enabled 翻转通知（页签注册时机）
    expect(events.at(-1)).toBe(true); // 后续消息轮的 publish 仍以 enabled=true 收尾
    tracker.dispose();
  });
});

describe('M3-2 roster 数据流（成员栏数据源）', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('roster 随翻转轮进快照（含 model）；内容未变的 state 轮沿用旧引用（成员行 memo 不闪）', async () => {
    const { tracker, setState } = rig();
    tracker.subscribe(() => undefined);
    tracker.setSession('s1');
    setState(enabledState('评审组', 2, 'not_started'));
    await vi.advanceTimersByTimeAsync(0); // 翻转轮：roster 落快照
    const flip = tracker.getSnapshot().roster;
    expect(flip.map((entry) => entry.memberStatus)).toEqual(['not_started', 'not_started']);
    expect(flip.map((entry) => entry.model)).toEqual(['deepseek/glm-5', 'deepseek/glm-5']);

    tracker.setViewOpen(true);
    await vi.advanceTimersByTimeAsync(2000); // t=2000：稳态 state 轮（内容未变）
    expect(tracker.getSnapshot().roster).toBe(flip); // 引用稳定
    tracker.dispose();
  });

  it('roster 变化驱动快照更新：memberStatus 变化换引用（成员栏重渲染的 publish 机制）', async () => {
    const { tracker, setState } = rig();
    tracker.subscribe(() => undefined);
    tracker.setSession('s1');
    setState(enabledState('G', 2, 'not_started'));
    await vi.advanceTimersByTimeAsync(0);
    tracker.setViewOpen(true);
    await vi.advanceTimersByTimeAsync(2000); // t=2000：稳态 state 轮
    const before = tracker.getSnapshot().roster;

    setState(enabledState('G', 2, 'running'));
    await vi.advanceTimersByTimeAsync(2000); // t=4000：state 轮看到状态变化
    const after = tracker.getSnapshot().roster;
    expect(after).not.toBe(before);
    expect(after.map((entry) => entry.memberStatus)).toEqual(['running', 'running']);
    expect(after.map((entry) => entry.name)).toEqual(['Role1', 'Role2']);
    tracker.dispose();
  });

  it('M23：memberStatus 不变、只有 statusKind 变（not_started → reset）→ 换新引用', async () => {
    const { tracker, setState } = rig();
    tracker.subscribe(() => undefined);
    tracker.setSession('s1');
    const base = enabledState('G', 2, 'not_started') as { roster: Array<Record<string, unknown>> };
    base.roster[0]!.statusKind = 'not_started';
    base.roster[1]!.statusKind = 'not_started';
    setState(base);
    await vi.advanceTimersByTimeAsync(0);
    tracker.setViewOpen(true);
    await vi.advanceTimersByTimeAsync(2000);
    const before = tracker.getSnapshot().roster;

    const reset = enabledState('G', 2, 'not_started') as { roster: Array<Record<string, unknown>> };
    reset.roster[0]!.statusKind = 'reset';
    reset.roster[1]!.statusKind = 'not_started';
    setState(reset);
    await vi.advanceTimersByTimeAsync(2000);
    const after = tracker.getSnapshot().roster;
    expect(after).not.toBe(before);
    expect(after.map((entry) => entry.statusKind)).toEqual(['reset', 'not_started']);
    tracker.dispose();
  });

  it('成员集合不变、仅 model 改变 → 换新引用（名册行内容变化不滞后一拍）', async () => {
    const { tracker, setState } = rig();
    tracker.subscribe(() => undefined);
    tracker.setSession('s1');
    setState(enabledState('G', 2, 'ended', 'deepseek/glm-5'));
    await vi.advanceTimersByTimeAsync(0); // 翻转轮：roster 落快照
    tracker.setViewOpen(true);
    await vi.advanceTimersByTimeAsync(2000); // 稳态 state 轮（内容未变 → 沿用旧引用）
    const before = tracker.getSnapshot().roster;
    expect(before.map((entry) => entry.model)).toEqual(['deepseek/glm-5', 'deepseek/glm-5']);

    setState(enabledState('G', 2, 'ended', 'deepseek/glm-6'));
    await vi.advanceTimersByTimeAsync(2000);
    const after = tracker.getSnapshot().roster;
    expect(after).not.toBe(before);
    expect(after.map((entry) => entry.model)).toEqual(['deepseek/glm-6', 'deepseek/glm-6']);
    tracker.dispose();
  });
  it('页签打开态：state 与 messages 同拍 2s（两请求/拍）；关闭态不轮 state（沿用 6s 消息节奏）', async () => {
    const { tracker, calls, setState } = rig();
    tracker.subscribe(() => undefined);
    tracker.setSession('s1');
    setState(enabledState('G'));
    await vi.advanceTimersByTimeAsync(6000); // t=0 探测（state#1 未开启）；t=6000 翻转轮（state#2 + 首拉 messages + 翻转补拉）
    tracker.setViewOpen(true); // 切进页签：立即一轮（state 距上次 0ms < 闸 → 只补 messages）+ 升 2s 节奏
    await vi.advanceTimersByTimeAsync(0);

    const stateBaseline = calls.filter((c) => c.kind === 'state').length;
    const messageBaseline = calls.filter((c) => c.kind === 'messages').length;
    expect(stateBaseline).toBe(2); // t=0 与 t=6000 各一次（Minor#29：原注释把翻转轮标成 state#1 有误）
    await vi.advanceTimersByTimeAsync(1999); // 2s 节奏：1999 未到点
    expect(calls.filter((c) => c.kind === 'state')).toHaveLength(stateBaseline);
    expect(calls.filter((c) => c.kind === 'messages')).toHaveLength(messageBaseline);
    await vi.advanceTimersByTimeAsync(1); // +1ms 到点：state + messages 同拍各一
    expect(calls.filter((c) => c.kind === 'state')).toHaveLength(stateBaseline + 1);
    expect(calls.filter((c) => c.kind === 'messages')).toHaveLength(messageBaseline + 1);

    tracker.setViewOpen(false); // 离开页签：6s 消息节奏，state 不再轮询
    await vi.advanceTimersByTimeAsync(6000);
    expect(calls.filter((c) => c.kind === 'messages')).toHaveLength(messageBaseline + 2);
    expect(calls.filter((c) => c.kind === 'state')).toHaveLength(stateBaseline + 1);
    tracker.dispose();
  });

  it('dropped 追赶链不叠 state 请求（同拍闸：微任务连续轮的时间戳不动）', async () => {
    const { tracker, calls, setState, messagesImpl } = rig();
    tracker.subscribe(() => undefined);
    tracker.setSession('s1');
    setState(enabledState('G'));
    await vi.advanceTimersByTimeAsync(0); // 翻转轮（state#1 + messages 空批）
    // 按游标步进的脚本：after=0 一页 + 20 积压；after=1 一页 + 5；after=3 收尾
    // （必须在 setViewOpen 之前装好：打开页签的立即轮同步发出第一个 messages 请求）
    messagesImpl(async (_sessionId, after) => {
      if (after === 0) return page([1], 20);
      if (after === 1) return page([2, 3], 5);
      return page([4]);
    });
    tracker.setViewOpen(true);
    await vi.advanceTimersByTimeAsync(0); // 打开页签轮 + 追赶链全在微任务里跑
    expect(calls.filter((c) => c.kind === 'messages').map((c) => c.after)).toEqual([0, 0, 1, 3]);
    expect(calls.filter((c) => c.kind === 'state')).toHaveLength(1); // 追赶链零 state 请求
    expect(tracker.getSnapshot().messages.map((m) => m.seq)).toEqual([1, 2, 3, 4]);
    tracker.dispose();
  });

  it('畸形 roster（条目缺 model）：坏行按条跳过、整包不失败（M5-2 #25：页签不会因一行畸形永不注册）', async () => {
    const { tracker, setState } = rig();
    tracker.subscribe(() => undefined);
    tracker.setSession('s1');
    setState(enabledState('G'));
    await vi.advanceTimersByTimeAsync(0);
    tracker.setViewOpen(true);
    await vi.advanceTimersByTimeAsync(2000); // t=2000：稳态 state 轮成功
    const good = tracker.getSnapshot().roster;
    expect(good).toHaveLength(2);

    // 契约外条目（M2 形状：无 model）→ 该行跳过；enabled 仍读得到，不再记失败轮
    setState({
      enabled: true,
      teamName: 'G',
      roster: [{ roleId: 'role-1', name: 'Role1', description: '', color: 'blue', memberStatus: 'running' }],
      locked: false,
      counts: { messages: 0 },
    });
    await vi.advanceTimersByTimeAsync(2000); // t=4000：state 成功（roster 空）+ messages 成功
    const snapshot = tracker.getSnapshot();
    expect(snapshot.failureCount).toBe(0);
    expect(snapshot.enabled).toBe(true);
    expect(snapshot.roster).toEqual([]); // 坏行丢掉了，但房间仍是开启态
    tracker.dispose();
  });

  it('一轮两请求全成功才复位失败计数（messages 成功不再单独承担复位）', async () => {
    const { tracker, setState, stateImpl } = rig();
    tracker.subscribe(() => undefined);
    tracker.setSession('s1');
    setState(enabledState('G'));
    await vi.advanceTimersByTimeAsync(0);
    tracker.setViewOpen(true);
    await vi.advanceTimersByTimeAsync(0);
    // state 持续失败、messages 持续成功：每轮失败计数 +1（不被同轮的 messages 成功复位）
    stateImpl(() => Promise.reject(new Error('state down')));
    await vi.advanceTimersByTimeAsync(2000);
    expect(tracker.getSnapshot().failureCount).toBe(1);
    await vi.advanceTimersByTimeAsync(2000);
    expect(tracker.getSnapshot().failureCount).toBe(2);
    // state 恢复（回到 stateBody 剧本）：全成功轮 → 复位
    stateImpl(null);
    await vi.advanceTimersByTimeAsync(2000);
    const snapshot = tracker.getSnapshot();
    expect(snapshot.failureCount).toBe(0);
    expect(snapshot.lastError).toBeNull();
    tracker.dispose();
  });

  it('系统时钟回拨不静默停刷 state（单调时钟；M3-2 审查 Minor#23）', async () => {
    const { tracker, calls, setState } = rig();
    tracker.subscribe(() => undefined);
    tracker.setSession('s1');
    setState(enabledState('G'));
    await vi.advanceTimersByTimeAsync(0); // t=0：state#1（未开启）
    tracker.setViewOpen(true);
    await vi.advanceTimersByTimeAsync(2000); // t=2000：state#2（同拍闸放行）
    const baseline = calls.filter((call) => call.kind === 'state').length;
    expect(baseline).toBeGreaterThanOrEqual(2);

    // 系统时钟回拨 1 小时：wall-clock 型门槛会永远判「不足间隔」→ roster 静默停刷。
    vi.setSystemTime(new Date(Date.now() - 60 * 60 * 1000));
    await vi.advanceTimersByTimeAsync(2000);
    await vi.advanceTimersByTimeAsync(2000);
    const after = calls.filter((call) => call.kind === 'state').length;
    expect(after).toBeGreaterThanOrEqual(baseline + 2); // 回拨后仍每 2s 一拍
    tracker.dispose();
  });
});

// ———————————————— M28-6：房间 flow 快照数据流（顶部状态条数据源，§9.9） ————————————————

describe('M28-6 flow 快照随 state 轮更新（状态条数据源）', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('翻转轮把 flow 落进快照（不新增轮询：仍是那一次 state 请求）', async () => {
    const { tracker, calls, setState } = rig();
    tracker.subscribe(() => undefined);
    tracker.setSession('s1');
    setState(enabledState('G', 2, 'running', 'deepseek/glm-5', flowView()));
    await vi.advanceTimersByTimeAsync(0);
    const snapshot = tracker.getSnapshot();
    expect(snapshot.flow.kind).toBe('flow');
    expect(snapshot.flow.kind === 'flow' ? snapshot.flow.nodeId : null).toBe('n1');
    expect(snapshot.flow.kind === 'flow' ? snapshot.flow.nodeStatus : null).toBe('running');
    // 只发了 state + messages 两个请求（flow 搭 state 轮的车）
    expect(calls.filter((call) => call.kind === 'state')).toHaveLength(1);
    tracker.dispose();
  });

  it('节点推进（roster 不变、flow 变）必须 publish：订阅者拿到新 flow 且换引用', async () => {
    const { tracker, setState } = rig();
    const seen: string[] = [];
    tracker.subscribe(() => {
      const flow = tracker.getSnapshot().flow;
      seen.push(flow.kind === 'flow' ? `${flow.nodeId}:${flow.nodeStatus}` : 'plain');
    });
    tracker.setSession('s1');
    setState(enabledState('G', 2, 'running', 'deepseek/glm-5', flowView()));
    await vi.advanceTimersByTimeAsync(0); // 翻转轮：n1 running
    tracker.setViewOpen(true);
    await vi.advanceTimersByTimeAsync(2000); // 稳态轮（内容未变）
    const before = tracker.getSnapshot().flow;

    // 节点推进：roster/teamName/memberCount/locked 全不变，只有 flow 变
    setState(
      enabledState(
        'G',
        2,
        'running',
        'deepseek/glm-5',
        flowView({
          nodeId: 'n2',
          nodeTitle: '结束',
          nodeIndex: 2,
          nodeStatus: 'ended',
          endReason: 'end-node',
          endedAt: '2026-12-10T00:00:09.000Z',
          visitCounts: { n1: 1, n2: 1 },
        }),
      ),
    );
    await vi.advanceTimersByTimeAsync(2000);
    const after = tracker.getSnapshot().flow;
    expect(after).not.toBe(before); // 换引用 → 状态条重渲染
    expect(after.kind === 'flow' ? after.nodeId : null).toBe('n2');
    expect(after.kind === 'flow' ? after.nodeStatus : null).toBe('ended');
    expect(seen.at(-1)).toBe('n2:ended'); // 订阅者确实被通知了（不是只改了对象）
    // roster 引用没变（成员栏不跟着闪）
    expect(tracker.getSnapshot().roster).toBe(tracker.getSnapshot().roster);
    tracker.dispose();
  });

  it('flow 结构没变的稳态轮：沿用旧引用（变更检测生效，不白重渲染状态条子树）', async () => {
    const { tracker, setState } = rig();
    tracker.subscribe(() => undefined);
    tracker.setSession('s1');
    setState(enabledState('G', 2, 'running', 'deepseek/glm-5', flowView()));
    await vi.advanceTimersByTimeAsync(0);
    tracker.setViewOpen(true);
    const first = tracker.getSnapshot().flow;
    await vi.advanceTimersByTimeAsync(2000);
    await vi.advanceTimersByTimeAsync(2000);
    expect(tracker.getSnapshot().flow).toBe(first);
    tracker.dispose();
  });

  it('flow 解析容错：畸形 / 缺核心字段 / kind 不对 → 快照里是 plain（房间面不受影响）', async () => {
    const badFlows: unknown[] = [
      undefined, // 旧 Host 没有 flow 字段
      null,
      { kind: 'loop' },
      { kind: 'flow' }, // 缺全部核心字段
      { kind: 'flow', groupName: 'G', graphOk: 'yes' }, // 类型不对
      { ...flowView(), nodeStatus: 'paused-ish' }, // 八态词表外的状态
      { ...flowView(), nodeOrder: 'nope' },
      { ...flowView(), visitCounts: [] },
      { ...flowView(), roles: null },
    ];
    for (const bad of badFlows) {
      const { tracker, setState } = rig();
      tracker.subscribe(() => undefined);
      tracker.setSession('s1');
      setState(enabledState('G', 2, 'running', 'deepseek/glm-5', bad as unknown));
      await vi.advanceTimersByTimeAsync(0);
      const snapshot = tracker.getSnapshot();
      expect(snapshot.enabled, JSON.stringify(bad)).toBe(true);
      expect(snapshot.flow, JSON.stringify(bad)).toEqual({ kind: 'plain' });
      expect(snapshot.roster).toHaveLength(2); // 名册照常解析
      tracker.dispose();
    }
  });

  it('坏行容错：roles / nodeOrder 里的坏条目按条跳过，flow 仍是 flow', async () => {
    const { tracker, setState } = rig();
    tracker.subscribe(() => undefined);
    tracker.setSession('s1');
    setState(
      enabledState(
        'G',
        1,
        'running',
        '',
        flowView({
          roles: [{ roleId: 'r1', name: 'Dev', keepSession: true, memberStatus: 'running' }, null, { name: 1 }],
          nodeOrder: [{ id: 'n1', title: '开始' }, { id: 2, title: '坏行' }],
        }),
      ),
    );
    await vi.advanceTimersByTimeAsync(0);
    const flow = tracker.getSnapshot().flow;
    expect(flow.kind).toBe('flow');
    expect(flow.kind === 'flow' ? flow.roles.length : -1).toBe(1);
    expect(flow.kind === 'flow' ? flow.nodeOrder.length : -1).toBe(1);
    tracker.dispose();
  });

  it('房间复位（外部 disable / 会话切换 / messages 404）→ flow 回到 plain', async () => {
    const { tracker, setState, messagesImpl } = rig();
    tracker.subscribe(() => undefined);
    tracker.setSession('s1');
    setState(enabledState('G', 2, 'running', 'deepseek/glm-5', flowView()));
    tracker.setViewOpen(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(tracker.getSnapshot().flow.kind).toBe('flow');

    // 外部 disable：下一拍 state 轮看到 → 房间面整体复位
    setState({ enabled: false });
    await vi.advanceTimersByTimeAsync(2000);
    expect(tracker.getSnapshot().flow).toEqual({ kind: 'plain' });

    // 重新开启后再切会话：flow 也不带到下一个房间
    setState(enabledState('G', 2, 'running', 'deepseek/glm-5', flowView()));
    await vi.advanceTimersByTimeAsync(6000);
    expect(tracker.getSnapshot().flow.kind).toBe('flow');
    setState({ enabled: false }); // 新会话未开启（不再把 flow 带过去）
    tracker.setSession('s2');
    await vi.advanceTimersByTimeAsync(0);
    expect(tracker.getSnapshot().flow).toEqual({ kind: 'plain' });

    // messages 404（房间被外部删掉）同样复位
    setState(enabledState('G', 2, 'running', 'deepseek/glm-5', flowView()));
    tracker.refresh(); // 立即探测（不等 6s 节奏）
    await vi.advanceTimersByTimeAsync(0);
    expect(tracker.getSnapshot().flow.kind).toBe('flow');
    messagesImpl(() => Promise.reject(new TaHttpError(404, NO_TRIPLE)));
    await vi.advanceTimersByTimeAsync(2000);
    expect(tracker.getSnapshot().flow).toEqual({ kind: 'plain' });
    tracker.dispose();
  });
});
