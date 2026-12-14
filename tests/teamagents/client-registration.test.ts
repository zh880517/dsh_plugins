// client.tsx 注册面直测（M2-3 + M4-2）：fake ctx + 桩 fetch + fake timers + 注入 tracker 驱动 apply()。
// 覆盖：四个常驻 Client 面（M1 侧栏/主面板 + utilities 会话捕获 + hero.options）全部注册；
// conversation.view 页签与 conversation.composer.dock @按钮的条件注册——enabled:false 两处都不注册 /
// 状态轮询发现 enabled 两处注册（id/order/label/locale 契约 + 组件 props 透传 inputActions/
// useInput/memberApi）/ messages 404（外部 disable）后两处注销；enable 动作等价物 refresh() 驱动
// 注册；会话切换复位后注销。M4-2 的 inputActions 透传是「成员栏行点击插入」的通道来源
// （conversation.view 同属 session 作用域，报告 §一.2）。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { apply, applyWithDeps } from '../../plugins/teamagents/src/client.js';
import { TEXTS, interpolate } from '../../plugins/teamagents/src/ui/i18n.js';
import type { MemberInterruptApi } from '../../plugins/teamagents/src/ui/room-logic.js';
import { createTaMemberApi, createTaRoomApi } from '../../plugins/teamagents/src/ui/room-api.js';
import { createRoomTracker, type RoomTracker } from '../../plugins/teamagents/src/ui/room-store.js';

interface RegisteredEntry {
  slot: string;
  id: string;
  options: Record<string, unknown>;
  comp: (props: Record<string, unknown>) => unknown;
}

function enabledState(): unknown {
  return {
    enabled: true,
    teamName: '评审组',
    roster: [
      { roleId: 'role-a', name: 'A', description: '', color: 'blue', memberStatus: 'not_started', model: 'deepseek/glm-5' },
      { roleId: 'role-b', name: 'B', description: '', color: 'green', memberStatus: 'idle', model: '' },
    ],
    locked: false,
    counts: { messages: 1 },
  };
}

/** fetch 脚本：按 URL 返回响应体；`{ status, body }` 形态表达非 2xx */
type Script = (url: string) => unknown | { status: number; body?: unknown };

/**
 * 搭一套 fake ctx + 桩 fetch。
 * @param config - 传入时按生产路径调用 `apply(ctx, config)`（用于「第二参是 DSH synced-config Proxy」回归）；
 *   缺省走 `applyWithDeps`，注入建造中的 tracker / memberApi 供断言。
 */
function rig(config?: unknown) {
  vi.stubGlobal('location', { protocol: 'http:' });
  vi.stubGlobal('document', {
    baseURI: 'http://127.0.0.1:52684/',
    visibilityState: 'visible',
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  });
  const registrations = new Map<string, RegisteredEntry>();
  const disposers: Array<() => void> = [];
  const fetches: string[] = [];
  let script: Script = () => ({ enabled: false });
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    const url = String(input);
    fetches.push(url);
    const result = script(url);
    if (typeof result === 'object' && result !== null && 'status' in result) {
      return { ok: false, status: (result as { status: number }).status, text: async () => JSON.stringify((result as { body?: unknown }).body ?? {}) };
    }
    return { ok: true, status: 200, text: async () => JSON.stringify(result) };
  });

  const ctx = {
    effect(fn: () => (() => void) | undefined): () => void {
      const dispose = fn();
      if (typeof dispose === 'function') disposers.push(dispose);
      return () => dispose?.();
    },
    slots: {
      inject(key: string, callback: () => (() => void) | Iterable<() => void>): () => void {
        const inner = callback();
        return () => {
          if (typeof inner === 'function') inner();
        };
      },
      register(options: Record<string, unknown>, comp: (props: Record<string, unknown>) => unknown): () => void {
        const slot = options['name'] as string;
        const id = String(options['id'] ?? options['key'] ?? '');
        registrations.set(`${slot}:${id}`, { slot, id, options, comp });
        return () => {
          registrations.delete(`${slot}:${id}`);
        };
      },
    },
    locale: {
      register: () => () => undefined,
      bind: () => (key: string, params?: Record<string, string | number>) => interpolate(TEXTS.zh[key] ?? key, params),
      subscribe: () => () => undefined,
    },
  };
  const tracker: RoomTracker = createRoomTracker({ api: createTaRoomApi() }); // 生产同款 IO（taJson → 桩 fetch）
  const memberApi: MemberInterruptApi = { interrupt: vi.fn(async () => ({ ok: true, member: { name: 'A', status: 'ended' } })) };
  if (config === undefined) applyWithDeps(ctx, { tracker, memberApi });
  else apply(ctx, config);
  return {
    registrations,
    fetches,
    tracker,
    memberApi,
    setScript(next: Script): void {
      script = next;
    },
    dispose(): void {
      for (const dispose of disposers.splice(0)) dispose();
      tracker.dispose();
    },
  };
}

describe('client 注册面（apply）', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('四个 Client 面注册齐：侧栏行 / 主面板 / utilities 会话捕获 / hero.options；未开启不注册群聊页签与 @按钮', async () => {
    const { registrations, tracker, dispose } = rig();
    tracker.setSession('s1');
    await vi.advanceTimersByTimeAsync(0);
    expect(registrations.get('sidebar.panellist:teamagents')).toBeDefined();
    expect(registrations.get('main:teamagents')).toBeDefined();
    const capture = registrations.get('conversation.session.header.utilities:teamagents-session');
    expect(capture?.options['order']).toBe(45);
    const hero = registrations.get('conversation.hero.options:teamagents-hero');
    expect(hero).toBeDefined();
    expect(hero?.options['order']).toBe(10);
    expect(hero?.options['locale']).toBe('teamagents');
    // 状态探测返回未开启：页签与 @按钮都不注册
    expect(registrations.get('conversation.view:teamagents-chat')).toBeUndefined();
    expect(registrations.get('conversation.composer.dock:teamagents-mention')).toBeUndefined();
    dispose();
  });

  it('第二参是 DSH 0.3.0 的 synced-config Proxy 时不得被当成依赖注入（v1.14.8 回归）', async () => {
    // DSH 0.3.0 起 apply 的第二参是 SyncedConfigActivation.config：任意字符串键都返回一个 ref 对象
    // （get / getSnapshot / subscribe），**不是** undefined。旧写法 `deps?.tracker ?? …` 会命中它，
    // 随后 `ref.getSnapshot()` 得到 undefined → `undefined.enabled` → TypeError，整个 client 条目同步失败。
    const values: Record<string, unknown> = {};
    const config = new Proxy({}, {
      get: (_target, property) => (typeof property === 'string'
        ? { get: () => values[property], getSnapshot: () => values[property], subscribe: () => () => undefined }
        : undefined),
    });
    const { registrations, setScript, dispose } = rig(config);
    // apply 跑到底：常驻四面照常注册（旧写法会在这里抛 TypeError）
    expect(registrations.get('sidebar.panellist:teamagents')).toBeDefined();
    expect(registrations.get('main:teamagents')).toBeDefined();
    expect(registrations.get('conversation.hero.options:teamagents-hero')).toBeDefined();
    // 会话捕获条目拿到的是**真实 tracker**（快照有 enabled 布尔），不是 config 上的 ref
    const capture = registrations.get('conversation.session.header.utilities:teamagents-session')!;
    const element = capture.comp({ sessionId: null }) as { props: { tracker: RoomTracker } };
    const tracker = element.props.tracker;
    expect(typeof tracker.getSnapshot).toBe('function');
    expect(tracker.getSnapshot().enabled).toBe(false);
    // 真实 tracker 仍能驱动条件注册：发现 enabled 后页签 + @按钮照常出现
    setScript((url) => (url.includes('/messages') ? { messages: [], lastSeq: 0 } : enabledState()));
    tracker.setSession('s1');
    await vi.advanceTimersByTimeAsync(0);
    expect(registrations.get('conversation.view:teamagents-chat')).toBeDefined();
    expect(registrations.get('conversation.composer.dock:teamagents-mention')).toBeDefined();
    dispose();
  });

  it('状态轮询发现 enabled → 注册群聊页签 + @按钮（id/order/label/locale 契约）；消息轮询随后开跑', async () => {
    const { registrations, fetches, tracker, setScript, dispose } = rig();
    setScript((url) => {
      if (url.includes('/messages')) return { messages: [], lastSeq: 0 };
      return enabledState();
    });
    tracker.setSession('s1');
    await vi.advanceTimersByTimeAsync(6000); // 状态探测 → enabled 翻转
    const tab = registrations.get('conversation.view:teamagents-chat');
    expect(tab).toBeDefined();
    expect(tab?.options['order']).toBe(15); // chat(0)/trajectory(10) 之后
    expect(tab?.options['locale']).toBe('teamagents');
    expect((tab?.options['label'] as () => string)()).toBe('群聊');
    // M4-2 @按钮：composer.dock list 条目（id/order/locale 契约）
    const dock = registrations.get('conversation.composer.dock:teamagents-mention');
    expect(dock).toBeDefined();
    expect(dock?.options['order']).toBe(20); // 宿主统计胶囊 0/1 之后
    expect(dock?.options['locale']).toBe('teamagents');
    // 翻转后的立即消息轮（游标从 0 起），走生产 room-api 的真实 URL
    expect(fetches.some((url) => url.endsWith('/teamagents/sessions/s1/messages?after=0'))).toBe(true);
    expect(fetches.some((url) => url.endsWith('/teamagents/sessions/s1'))).toBe(true);
    dispose();
  });

  it('两处 slot 组件都从槽位 props 透传 session 作用域标准 props（inputActions/useInput/memberApi）', async () => {
    const { registrations, tracker, setScript, memberApi, dispose } = rig();
    setScript((url) => {
      if (url.includes('/messages')) return { messages: [], lastSeq: 0 };
      return enabledState();
    });
    tracker.setSession('s1');
    await vi.advanceTimersByTimeAsync(0); // s1 首次探测即 enabled
    // 槽位运行时下发的标准 props（inputActions/useInput 是同一份 per-session 面）
    const inputActions = { captureInsertion: () => ({ from: 0, to: 0, draftRev: 1 }), insertText: () => true };
    const useInput = (selector: (state: unknown) => unknown): unknown => selector({ draft: 'hi' });
    const dockProps = { sessionId: 's1', inputActions, useInput } as Record<string, unknown>;
    const dockElement = registrations.get('conversation.composer.dock:teamagents-mention')!.comp(dockProps) as { props: Record<string, unknown> };
    expect(dockElement.props['inputActions']).toBe(inputActions);
    expect(dockElement.props['useInput']).toBe(useInput);

    const tabProps = { sessionId: 's1', inputActions, useInput, useSession: () => undefined } as Record<string, unknown>;
    const tabElement = registrations.get('conversation.view:teamagents-chat')!.comp(tabProps) as { props: Record<string, unknown> };
    expect(tabElement.props['inputActions']).toBe(inputActions);
    expect(tabElement.props['useInput']).toBe(useInput);
    expect(tabElement.props['memberApi']).toBe(memberApi);
    dispose();
  });

  it('messages 404（房间被外部 disable）→ 页签与 @按钮一起注销', async () => {
    const { registrations, tracker, setScript, dispose } = rig();
    setScript((url) => {
      if (url.includes('/messages')) return { messages: [], lastSeq: 0 };
      return enabledState();
    });
    tracker.setSession('s1');
    await vi.advanceTimersByTimeAsync(6000);
    expect(registrations.get('conversation.view:teamagents-chat')).toBeDefined();
    expect(registrations.get('conversation.composer.dock:teamagents-mention')).toBeDefined();
    setScript((url) => {
      if (url.includes('/messages')) return { status: 404, body: { error: { summary: '房间未开启', hint: '先 enable', state: '未改动' } } };
      return enabledState();
    });
    await vi.advanceTimersByTimeAsync(6000); // 下一轮消息轮询 404 → 房间复位 → syncRoomSurfaces 注销
    expect(registrations.get('conversation.view:teamagents-chat')).toBeUndefined();
    expect(registrations.get('conversation.composer.dock:teamagents-mention')).toBeUndefined();
    dispose();
  });

  it('enable 动作等价物 refresh() 驱动注册（hero 提交成功后同一条链）；会话切换复位后注销', async () => {
    const { registrations, tracker, setScript, dispose } = rig();
    setScript((url) => {
      if (url.includes('/messages')) return { messages: [], lastSeq: 0 };
      if (url.includes('/sessions/s1')) return enabledState(); // 只有 s1 开了房间
      return { enabled: false };
    });
    tracker.setSession('s1');
    await vi.advanceTimersByTimeAsync(0);
    expect(registrations.get('conversation.view:teamagents-chat')).toBeDefined();
    expect(registrations.get('conversation.composer.dock:teamagents-mention')).toBeDefined();
    // 动作后 refresh() 强制状态探测：幂等，不误注销
    tracker.refresh();
    await vi.advanceTimersByTimeAsync(0);
    expect(registrations.get('conversation.view:teamagents-chat')).toBeDefined();
    expect(registrations.get('conversation.composer.dock:teamagents-mention')).toBeDefined();
    // 会话切换：tracker 复位 enabled → 两处注销；新会话 s2 未开启，重探测后保持注销
    tracker.setSession('s2');
    await vi.advanceTimersByTimeAsync(0);
    expect(registrations.get('conversation.view:teamagents-chat')).toBeUndefined();
    expect(registrations.get('conversation.composer.dock:teamagents-mention')).toBeUndefined();
    await vi.advanceTimersByTimeAsync(6000);
    expect(registrations.get('conversation.view:teamagents-chat')).toBeUndefined();
    expect(registrations.get('conversation.composer.dock:teamagents-mention')).toBeUndefined();
    dispose();
  });

  // v1.14：流水线轮询与成员重建通道随 /pipeline、/rebuild 路由一起删除；
  // 生产 IO 只剩 state/messages 轮询与成员中断（保留能力必须有真实接线）。
  it('生产 IO 接线：房间轮询只有 state/messages，成员操作只有 interrupt', () => {
    const roomApi = createTaRoomApi() as Record<string, unknown>;
    expect(typeof roomApi.fetchState).toBe('function');
    expect(typeof roomApi.fetchMessages).toBe('function');
    expect(roomApi.fetchPipeline).toBeUndefined();
    const memberApi = createTaMemberApi() as Record<string, unknown>;
    expect(typeof memberApi.interrupt).toBe('function');
    expect(memberApi.rebuild).toBeUndefined();
  });
});
