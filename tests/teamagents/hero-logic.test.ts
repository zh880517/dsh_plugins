// hero 选择逻辑直测（M2-3）：三态相位派生（未开启/已开启/锁定）、chip 文案（teamName=null
// 的手选 fallback——Lead 已裁定口径）、enable 提交编排（off 直接 enable / 改选先 disable
// 再 enable 两次调用）、手选角色按显示序有序提交。
import { describe, expect, it, vi } from 'vitest';

import type { Role } from '../../plugins/teamagents/src/db.js';
import { TEXTS, interpolate, type Translate } from '../../plugins/teamagents/src/ui/i18n.js';
import {
  heroChipText,
  heroPhaseOf,
  heroSummaryOf,
  heroSummaryOfEnabled,
  orderedRoleIds,
  submitRoomSelection,
} from '../../plugins/teamagents/src/ui/hero-logic.js';
import type { RoomState } from '../../plugins/teamagents/src/ui/room-logic.js';

const t: Translate = (key, params) => interpolate(TEXTS.zh[key] ?? key, params);

function state(enabled: true, teamName: string | null, locked = false): RoomState {
  return {
    enabled,
    teamName,
    roster: [
      { roleId: 'role-a', name: 'A', description: '', color: 'blue', memberStatus: 'not_started' },
      { roleId: 'role-b', name: 'B', description: '', color: 'green', memberStatus: 'not_started' },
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
