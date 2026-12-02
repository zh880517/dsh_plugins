// client.tsx 注册面直测（M2-3）：fake ctx + 桩 fetch + fake timers + 注入 tracker 驱动 apply()。
// 覆盖：四个 Client 面（M1 侧栏/主面板 + utilities 会话捕获 + hero.options）全部注册；
// conversation.view 页签条件注册——enabled:false 不注册 / 状态轮询发现 enabled 注册（含
// id/order/label 契约与 locale 命名空间）/ messages 404（外部 disable）后注销；
// enable 动作等价物 refresh() 驱动注册（hero 提交后同一条链）；会话切换复位后注销。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { apply } from '../../plugins/teamagents/src/client.js';
import { TEXTS, interpolate } from '../../plugins/teamagents/src/ui/i18n.js';
import { createTaRoomApi } from '../../plugins/teamagents/src/ui/room-api.js';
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

function rig() {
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
  apply(ctx, { tracker });
  return {
    registrations,
    fetches,
    tracker,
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

  it('四个 Client 面注册齐：侧栏行 / 主面板 / utilities 会话捕获 / hero.options；未开启不注册群聊页签', async () => {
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
    // 状态探测返回未开启：页签不注册
    expect(registrations.get('conversation.view:teamagents-chat')).toBeUndefined();
    dispose();
  });

  it('状态轮询发现 enabled → 注册群聊页签（id/order/label/locale 契约）；消息轮询随后开跑', async () => {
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
    // 翻转后的立即消息轮（游标从 0 起），走生产 room-api 的真实 URL
    expect(fetches.some((url) => url.endsWith('/teamagents/sessions/s1/messages?after=0'))).toBe(true);
    expect(fetches.some((url) => url.endsWith('/teamagents/sessions/s1'))).toBe(true);
    dispose();
  });

  it('messages 404（房间被外部 disable）→ 页签注销', async () => {
    const { registrations, tracker, setScript, dispose } = rig();
    setScript((url) => {
      if (url.includes('/messages')) return { messages: [], lastSeq: 0 };
      return enabledState();
    });
    tracker.setSession('s1');
    await vi.advanceTimersByTimeAsync(6000);
    expect(registrations.get('conversation.view:teamagents-chat')).toBeDefined();
    setScript((url) => {
      if (url.includes('/messages')) return { status: 404, body: { error: { summary: '房间未开启', hint: '先 enable', state: '未改动' } } };
      return enabledState();
    });
    await vi.advanceTimersByTimeAsync(6000); // 下一轮消息轮询 404 → 房间复位 → syncChatTab 注销
    expect(registrations.get('conversation.view:teamagents-chat')).toBeUndefined();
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
    // 动作后 refresh() 强制状态探测：幂等，不误注销
    tracker.refresh();
    await vi.advanceTimersByTimeAsync(0);
    expect(registrations.get('conversation.view:teamagents-chat')).toBeDefined();
    // 会话切换：tracker 复位 enabled → 页签注销；新会话 s2 未开启，重探测后保持注销
    tracker.setSession('s2');
    await vi.advanceTimersByTimeAsync(0);
    expect(registrations.get('conversation.view:teamagents-chat')).toBeUndefined();
    await vi.advanceTimersByTimeAsync(6000);
    expect(registrations.get('conversation.view:teamagents-chat')).toBeUndefined();
    dispose();
  });
});
