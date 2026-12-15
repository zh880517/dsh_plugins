// 「新建配置会话」守门（v1.15.2 / §39 / D93）：提示词内容、创造模式 preset、降级路径。
import { describe, expect, it } from 'vitest';
import {
  CONFIG_SESSION_PRESET,
  buildConfigSessionPrompt,
  createConfigSessionApi,
  type ConfigSnapshot,
} from '../../plugins/teamagents/src/ui/config-session.js';

const snapshot: ConfigSnapshot = {
  roleCount: 9,
  teamCount: 3,
  flows: [{ name: '开发循环工作流', nodeCount: 8 }],
};

describe('buildConfigSessionPrompt', () => {
  it('带快照（角色/分组/流程节点）与四步做法', () => {
    const prompt = buildConfigSessionPrompt(snapshot);
    expect(prompt).toContain('角色 9 个');
    expect(prompt).toContain('分组 3 个');
    expect(prompt).toContain('开发循环工作流（8 节点）');
    expect(prompt).toContain('teamagents_guide');
    expect(prompt).toContain('teamagents_flow');
    expect(prompt).toContain('不要手写整图 JSON');
    expect(prompt).toContain('以实际数据为准');
  });

  it('没有流程组时写明「暂无流程组」', () => {
    const prompt = buildConfigSessionPrompt({ roleCount: 0, teamCount: 0, flows: [] });
    expect(prompt).toContain('暂无流程组');
    expect(prompt).toContain('角色 0 个');
  });
});

describe('createConfigSessionApi', () => {
  it('start：用创造模式在新会话预填提示词（workspaceId 省略 = 当前工作区）', () => {
    const calls: Array<{ workspaceId: string | undefined; options: Record<string, unknown> }> = [];
    const api = createConfigSessionApi(() => ({
      get: (name: string) =>
        name === 'uiWorkspace'
          ? {
              startSession: (workspaceId: string | undefined, options: Record<string, unknown>) => {
                calls.push({ workspaceId, options });
              },
            }
          : undefined,
    }));
    expect(api.start(snapshot)).toBe('started');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.workspaceId).toBeUndefined();
    expect(calls[0]!.options.agentPreset).toBe(CONFIG_SESSION_PRESET);
    expect(calls[0]!.options.agentPreset).toBe('cordis');
    expect(calls[0]!.options.whenDraftExists).toBe('replace');
    expect(String(calls[0]!.options.prompt)).toContain('TeamAgents');
  });

  it('没有 uiWorkspace / 没有 startSession / 上下文缺失 / 调用抛错 → unsupported（不抛给按钮）', () => {
    expect(createConfigSessionApi(() => null).start(snapshot)).toBe('unsupported');
    expect(createConfigSessionApi(() => ({} as never)).start(snapshot)).toBe('unsupported');
    expect(createConfigSessionApi(() => ({ get: () => undefined })).start(snapshot)).toBe('unsupported');
    expect(
      createConfigSessionApi(() => ({
        get: () => ({
          startSession: () => {
            throw new Error('boom');
          },
        }),
      })).start(snapshot),
    ).toBe('unsupported');
  });

  it('prompt() 与 start() 用同一份提示词（复制兜底不会走样）', () => {
    let received = '';
    const api = createConfigSessionApi(() => ({
      get: () => ({
        startSession: (_id: string | undefined, options: { prompt?: string }) => {
          received = options.prompt ?? '';
        },
      }),
    }));
    api.start(snapshot);
    expect(api.prompt(snapshot)).toBe(received);
  });
});
