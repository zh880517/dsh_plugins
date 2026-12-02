// hero 选择逻辑直测（M2-3）：三态相位派生（未开启/已开启/锁定）、chip 文案（teamName=null
// 的手选 fallback——Lead 已裁定口径）、enable 提交编排（off 直接 enable / 改选先 disable
// 再 enable 两次调用）、手选角色按显示序有序提交、状态探测编排（probeHeroState：防御解析
// +迟到响应守卫）、动作失败恢复链（改选链 disable 成功而 enable 失败 → 弃摘要重探测回 off，
// Lead 审查 Important#1）。
import { describe, expect, it, vi } from 'vitest';

import type { Role } from '../../plugins/teamagents/src/db.js';
import { TEXTS, interpolate, type Translate } from '../../plugins/teamagents/src/ui/i18n.js';
import {
  heroChipText,
  heroPhaseOf,
  heroSummaryOf,
  heroSummaryOfEnabled,
  orderedRoleIds,
  probeHeroState,
  submitRoomSelection,
} from '../../plugins/teamagents/src/ui/hero-logic.js';
import type { RoomState } from '../../plugins/teamagents/src/ui/room-logic.js';
import { TaHttpError } from '../../plugins/teamagents/src/ui/ta-fetch.js';

const t: Translate = (key, params) => interpolate(TEXTS.zh[key] ?? key, params);

function state(enabled: true, teamName: string | null, locked = false): RoomState {
  return {
    enabled,
    teamName,
    roster: [
      { roleId: 'role-a', name: 'A', description: '', color: 'blue', memberStatus: 'not_started', model: '' },
      { roleId: 'role-b', name: 'B', description: '', color: 'green', memberStatus: 'not_started', model: '' },
    ],
    locked,
    counts: { messages: 0 },
  };
}

describe('hero 相位与摘要', () => {
  it('相位：null=loading；未开启=off；开启未锁定=on；锁定=locked（防御态，hero 本已消失）', () => {
    expect(heroPhaseOf(null)).toBe('loading');
    expect(heroPhaseOf({ enabled: false, teamName: null, memberCount: 0, locked: false })).toBe('off');
    expect(heroPhaseOf({ enabled: true, teamName: 'G', memberCount: 2, locked: false })).toBe('on');
    expect(heroPhaseOf({ enabled: true, teamName: 'G', memberCount: 2, locked: true })).toBe('locked');
  });

  it('状态响应 → 摘要：roster 长度即 memberCount', () => {
    expect(heroSummaryOf({ enabled: false })).toEqual({ enabled: false, teamName: null, memberCount: 0, locked: false });
    expect(heroSummaryOf(state(true, '评审组'))).toEqual({ enabled: true, teamName: '评审组', memberCount: 2, locked: false });
    expect(heroSummaryOf(state(true, null, true))).toEqual({ enabled: true, teamName: null, memberCount: 2, locked: true });
  });

  it('enable 响应 → 摘要：chip 立即显示（不等下一轮探测），锁定未知按 false', () => {
    expect(heroSummaryOfEnabled({ teamName: '评审组', memberCount: 3 })).toEqual({
      enabled: true,
      teamName: '评审组',
      memberCount: 3,
      locked: false,
    });
  });
});

describe('chip 文案（teamName=null 的手选 fallback）', () => {
  it('分组名直出；手选给「手选 N 名角色」（Lead 已裁定口径）', () => {
    expect(heroChipText({ enabled: true, teamName: '评审组', memberCount: 2, locked: false }, t)).toBe('已启用：评审组');
    expect(heroChipText({ enabled: true, teamName: null, memberCount: 3, locked: false }, t)).toBe('已启用：手选 3 名角色');
    expect(heroChipText({ enabled: true, teamName: null, memberCount: 1, locked: true }, t)).toBe('已启用：手选 1 名角色');
  });
});

describe('enable 提交编排', () => {
  function apiFixture(): { calls: Array<{ kind: 'enable' | 'disable'; body?: unknown }>; api: { disable(id: string): Promise<unknown>; enable(id: string, body: unknown): Promise<unknown> } } {
    const calls: Array<{ kind: 'enable' | 'disable'; body?: unknown }> = [];
    return {
      calls,
      api: {
        disable: async () => {
          calls.push({ kind: 'disable' });
          return { ok: true };
        },
        enable: async (_id, body) => {
          calls.push({ kind: 'enable', body });
          return { room: { sessionId: 's1', teamName: 'x', memberCount: 1 } };
        },
      },
    };
  }

  it('未开启：直接 enable，body 原样（teamId 形状）——不先 disable', async () => {
    const { calls, api } = apiFixture();
    await submitRoomSelection(api, 's1', { teamId: 'team-1' }, false);
    expect(calls).toEqual([{ kind: 'enable', body: { teamId: 'team-1' } }]);
  });

  it('手选：roleIds 有序数组形状原样提交', async () => {
    const { calls, api } = apiFixture();
    await submitRoomSelection(api, 's1', { roleIds: ['role-b', 'role-a'] }, false);
    expect(calls).toEqual([{ kind: 'enable', body: { roleIds: ['role-b', 'role-a'] } }]);
  });

  it('改选：先 disable 再 enable（两次调用一个动作，disable 在前）', async () => {
    const { calls, api } = apiFixture();
    await submitRoomSelection(api, 's1', { teamId: 'team-2' }, true);
    expect(calls.map((c) => c.kind)).toEqual(['disable', 'enable']);
    expect(calls[1]?.body).toEqual({ teamId: 'team-2' });
  });

  it('改选序列里 disable 失败：enable 不被调用，错误原样抛出（上层三段式展示）', async () => {
    const api = {
      disable: vi.fn().mockRejectedValue(new Error('已锁定，不能取消')),
      enable: vi.fn().mockResolvedValue({ room: { sessionId: 's1', teamName: 'x', memberCount: 1 } }),
    };
    await expect(submitRoomSelection(api, 's1', { teamId: 'team-2' }, true)).rejects.toThrow('已锁定，不能取消');
    expect(api.enable).not.toHaveBeenCalled();
  });

  it('改选链断裂（disable 成功、enable 失败）：enable 错误原样抛出（房间已删，本地摘要不可信）', async () => {
    const calls: Array<{ kind: 'disable' | 'enable' }> = [];
    const api = {
      disable: async () => {
        calls.push({ kind: 'disable' });
        return { ok: true };
      },
      enable: vi.fn().mockRejectedValue(new TaHttpError(0, { summary: null, hint: null, state: null })),
    };
    await expect(submitRoomSelection(api, 's1', { teamId: 'team-2' }, true)).rejects.toThrow();
    expect(calls).toEqual([{ kind: 'disable' }]); // disable 已成功
    expect(api.enable).toHaveBeenCalledTimes(1); // enable 失败是错误源
  });
});

describe('手选角色的有序提交', () => {
  const roles: Role[] = [
    { id: 'role-a', name: 'A', description: '', prompt: '', provider: '', model: '', reasoningEffort: '', color: 'blue', sort: 0, enabled: true, createdAt: '', updatedAt: '' },
    { id: 'role-b', name: 'B', description: '', prompt: '', provider: '', model: '', reasoningEffort: '', color: 'green', sort: 1, enabled: true, createdAt: '', updatedAt: '' },
    { id: 'role-c', name: 'C', description: '', prompt: '', provider: '', model: '', reasoningEffort: '', color: 'red', sort: 2, enabled: true, createdAt: '', updatedAt: '' },
  ];

  it('按角色列表显示序（服务端 sort 序）取勾中的 id；乱序勾选也不影响提交序', () => {
    expect(orderedRoleIds(roles, new Set(['role-c', 'role-a']))).toEqual(['role-a', 'role-c']);
    expect(orderedRoleIds(roles, new Set(['role-b', 'role-c', 'role-a']))).toEqual(['role-a', 'role-b', 'role-c']);
    expect(orderedRoleIds(roles, new Set())).toEqual([]);
    expect(orderedRoleIds(roles, new Set(['role-x']))).toEqual([]); // 不在列表里的 id 忽略
  });

  it('空角色列表恒空', () => {
    expect(orderedRoleIds([], new Set(['role-a']))).toEqual([]);
  });
});

describe('probeHeroState：状态探测编排（防御解析 + 迟到响应守卫）', () => {
  const NO_TRIPLE = { summary: null, hint: null, state: null } as const;

  it('合法两态 → loaded（摘要派生走 heroSummaryOf 口径）', async () => {
    const off = await probeHeroState({ fetchState: async () => ({ enabled: false }) }, 's1', () => true);
    expect(off).toEqual({ kind: 'loaded', summary: { enabled: false, teamName: null, memberCount: 0, locked: false } });
    const on = await probeHeroState({ fetchState: async () => enabledRaw('评审组') }, 's1', () => true);
    expect(on).toEqual({ kind: 'loaded', summary: { enabled: true, teamName: '评审组', memberCount: 2, locked: false } });
  });

  it('非契约形状 / 网络失败 → failed（错误原样给上层，走重试按钮路径）', async () => {
    const bad = await probeHeroState({ fetchState: async () => 'garbage' }, 's1', () => true);
    expect(bad).toEqual({ kind: 'failed', error: expect.objectContaining({ message: '无法识别的房间状态响应' }) });
    const net = new TaHttpError(0, NO_TRIPLE);
    const failed = await probeHeroState({ fetchState: () => Promise.reject(net) }, 's1', () => true);
    expect(failed).toEqual({ kind: 'failed', error: net });
  });

  it('竞态守卫：探测在飞时切会话——成功响应迟到也丢弃（不把 A 的房间写进 B 的 hero 行）', async () => {
    let current = 's1';
    let resolveState: ((body: unknown) => void) | undefined;
    const api = { fetchState: () => new Promise<unknown>((resolve) => { resolveState = resolve; }) };
    const pending = probeHeroState(api, 's1', () => current === 's1');
    current = 's2'; // 在飞期间切到 B
    resolveState!(enabledRaw('A 会话的房间'));
    await expect(pending).resolves.toEqual({ kind: 'stale' });
  });

  it('竞态守卫：失败响应迟到也丢弃（不把 A 的错误写到 B 的重试按钮上）', async () => {
    let current = 's1';
    let rejectState: ((reason: unknown) => void) | undefined;
    const api = {
      fetchState: () =>
        new Promise<unknown>((_resolve, reject) => {
          rejectState = reject;
        }),
    };
    const pending = probeHeroState(api, 's1', () => current === 's1');
    current = 's2';
    rejectState!(new Error('A 会话的网络失败'));
    await expect(pending).resolves.toEqual({ kind: 'stale' });
  });
});

describe('动作失败恢复链（Lead 审查 Important#1：改选链断裂的自愈）', () => {
  it('disable 成功 + enable 失败 → 弃摘要重探测 → 权威状态 {enabled:false} → 相位回 off（不再 400 循环）', async () => {
    // 容器 submit 的 catch 链：setSummary(null) + void load()；这里按链条逐环驱动，
    // 组件层接线（catch 里调 load）由 Lead 直读 fix diff 复审。
    const api = {
      disable: async () => ({ ok: true }),
      enable: () => Promise.reject(new TaHttpError(0, { summary: null, hint: null, state: null })),
      fetchState: async () => ({ enabled: false }), // 重探测看到房间已删（disable 已成功）
    };
    // 1) 改选链断裂：enable 错误原样抛出
    await expect(submitRoomSelection(api, 's1', { teamId: 'team-2' }, true)).rejects.toThrow();
    // 2) catch 里的重探测 → loaded，摘要 = 权威状态
    const probe = await probeHeroState(api, 's1', () => true);
    expect(probe).toEqual({ kind: 'loaded', summary: { enabled: false, teamName: null, memberCount: 0, locked: false } });
    // 3) 摘要落地 → 相位 off（选组入口回来；若停在旧 'on' 摘要，改选/取消会每轮 400）
    expect(probe.kind === 'loaded' && heroPhaseOf(probe.summary)).toBe('off');
  });

  it('恢复链的中间态：弃摘要后 phase=loading（chip/按钮全部不可用，等待权威状态）', () => {
    expect(heroPhaseOf(null)).toBe('loading');
  });
});

/** enabled 原始响应体（probeHeroState 直测用；state() 是解析后的形状） */
function enabledRaw(teamName: string | null, locked = false): unknown {
  return {
    enabled: true,
    teamName,
    roster: [
      { roleId: 'role-a', name: 'A', description: '', color: 'blue', memberStatus: 'not_started', model: '' },
      { roleId: 'role-b', name: 'B', description: '', color: 'green', memberStatus: 'not_started', model: '' },
    ],
    locked,
    counts: { messages: 0 },
  };
}
