// attachLeadScope 守门（M2-1）：章程段注册形状（name/order/text）、幂等（二次挂载先
// dispose 旧注册——用 fake section/dispose 计数断言）、disposer 清理、agent/created 的
// 过滤逻辑（在 rooms 的挂、不在的不挂）。章程文本关键句（恢复通道/压缩后先调
// room_context/仍有全部原生能力）在这里断言进 section.text。
import { describe, expect, it } from 'vitest';
import { LeadScopeRegistry, attachAgentIfRoom, attachLeadScope, type LeadAgent } from '../../plugins/teamagents/src/lead-scope.js';
import type { LeadRoom } from '../../plugins/teamagents/src/rooms.js';

/** fake agent：记录 section 注册与 dispose 计数（getSectionOrder 固定 TEAM_POLICY=600） */
interface FakeAgent {
  agent: LeadAgent;
  sections: Array<{ input: { name: string; order: number; text: string }; disposed: boolean }>;
}

function fakeAgent(id: string): FakeAgent {
  const sections: FakeAgent['sections'] = [];
  const ctx = {
    effect(fn: () => unknown): () => void {
      const inner = fn() as () => void;
      let active = true;
      return () => {
        if (!active) return;
        active = false;
        inner();
      };
    },
    systemPrompt: {
      section(input: { name: string; order: number; text: string }) {
        const record = { input, disposed: false };
        sections.push(record);
        return () => {
          record.disposed = true;
        };
      },
      getSectionOrder(name: string) {
        return name === 'TEAM_POLICY' ? 600 : 0;
      },
    },
  };
  return { agent: { id, ctx }, sections };
}

function sampleRoom(): LeadRoom {
  return {
    sessionId: 'session-1',
    teamName: '评审组',
    members: [
      {
        roleId: 'role-a',
        name: 'Architect',
        description: '把关技术方案',
        prompt: '你是架构师',
        provider: '',
        model: '',
        reasoningEffort: '',
        color: 'violet',
      },
      {
        roleId: 'role-b',
        name: 'Dev',
        description: '写代码',
        prompt: '',
        provider: 'deepseek',
        model: 'deepseek-chat',
        reasoningEffort: '',
        color: 'blue',
      },
    ],
  };
}

describe('attachLeadScope 章程段注册', () => {
  it('注册 teamagents:lead-charter 段：order 取 TEAM_POLICY 槽位、text 是章程全文', () => {
    const { agent, sections } = fakeAgent('session-1');
    const dispose = attachLeadScope(agent, sampleRoom());
    expect(sections).toHaveLength(1);
    const section = sections[0]!;
    expect(section.input.name).toBe('teamagents:lead-charter');
    expect(section.input.order).toBe(600);
    // 章程关键内容（设计 §6.1 全量要点）
    const text = section.input.text;
    expect(text).toContain('评审组');
    expect(text).toContain('- Architect：把关技术方案');
    expect(text).toContain('- Dev：写代码');
    expect(text).toContain('teamagents_dispatch');
    expect(text).toContain('teamagents_post');
    expect(text).toContain('teamagents_roster');
    expect(text).toContain('teamagents_room_context');
    expect(text).toContain('上下文被压缩后，先调 teamagents_room_context 恢复现场');
    expect(text).toContain('你仍有全部原生能力');
    expect(section.disposed).toBe(false);

    dispose();
    expect(section.disposed).toBe(true);
  });

  it('手选角色（teamName null）的章程标题用手选阵容措辞', () => {
    const { agent, sections } = fakeAgent('session-1');
    attachLeadScope(agent, { ...sampleRoom(), teamName: null });
    expect(sections[0]!.input.text).toContain('手选角色阵容');
  });

  it('disposer 幂等：重复调用不重复 dispose、不抛错', () => {
    const { agent, sections } = fakeAgent('session-1');
    const dispose = attachLeadScope(agent, sampleRoom());
    dispose();
    dispose();
    expect(sections[0]!.disposed).toBe(true);
    expect(sections).toHaveLength(1);
  });
});

describe('LeadScopeRegistry 幂等挂载（双保险）', () => {
  it('同 sessionId 二次挂载：先 dispose 旧注册再挂新（agent 重建场景）', () => {
    const registry = new LeadScopeRegistry();
    const first = fakeAgent('session-1');
    const second = fakeAgent('session-1');
    const room = sampleRoom();

    registry.attach(first.agent, room);
    expect(first.sections).toHaveLength(1);
    expect(first.sections[0]!.disposed).toBe(false);

    registry.attach(second.agent, room);
    // 旧注册先被 dispose，新注册随后挂上
    expect(first.sections[0]!.disposed).toBe(true);
    expect(second.sections).toHaveLength(1);
    expect(second.sections[0]!.disposed).toBe(false);
  });

  it('不同 sessionId 互不影响；detach 只卸自己', () => {
    const registry = new LeadScopeRegistry();
    const roomA = { ...sampleRoom(), sessionId: 'session-a' };
    const roomB = { ...sampleRoom(), sessionId: 'session-b', teamName: '另一组' };
    const agentA = fakeAgent('session-a');
    const agentB = fakeAgent('session-b');
    registry.attach(agentA.agent, roomA);
    registry.attach(agentB.agent, roomB);

    registry.detach('session-a');
    expect(agentA.sections[0]!.disposed).toBe(true);
    expect(agentB.sections[0]!.disposed).toBe(false);

    // 未挂载的 detach 是 no-op
    expect(() => registry.detach('session-c')).not.toThrow();
  });

  it('detachAll 卸载全部（插件停用路径）', () => {
    const registry = new LeadScopeRegistry();
    const roomA = { ...sampleRoom(), sessionId: 'session-a' };
    const roomB = { ...sampleRoom(), sessionId: 'session-b' };
    const agentA = fakeAgent('session-a');
    const agentB = fakeAgent('session-b');
    registry.attach(agentA.agent, roomA);
    registry.attach(agentB.agent, roomB);
    registry.detachAll();
    expect(agentA.sections[0]!.disposed).toBe(true);
    expect(agentB.sections[0]!.disposed).toBe(true);
  });
});

describe('attachAgentIfRoom（agent/created 过滤逻辑）', () => {
  it('会话是房间 → 幂等挂载；不是房间 → 不挂', () => {
    const registry = new LeadScopeRegistry();
    const room = sampleRoom();
    const roomAgent = fakeAgent('session-1');
    const strangerAgent = fakeAgent('session-2');
    const deps = {
      loadRoom: (sessionId: string) => (sessionId === 'session-1' ? room : undefined),
      registry,
    };

    attachAgentIfRoom(strangerAgent.agent, deps);
    expect(strangerAgent.sections).toHaveLength(0); // 不在 rooms 的不挂

    attachAgentIfRoom(roomAgent.agent, deps);
    expect(roomAgent.sections).toHaveLength(1);

    // 同一 agent 再次触发（compact/clear 重 announce）→ 先 dispose 旧的再挂新
    const reborn = fakeAgent('session-1');
    attachAgentIfRoom(reborn.agent, deps);
    expect(roomAgent.sections[0]!.disposed).toBe(true);
    expect(reborn.sections).toHaveLength(1);
  });

  it('loadRoom 抛错时向上抛（调用方负责兜底：宿主监听器不拖垮 agent 创建）', () => {
    const registry = new LeadScopeRegistry();
    const { agent, sections } = fakeAgent('session-1');
    expect(() =>
      attachAgentIfRoom(agent, {
        loadRoom: () => {
          throw new Error('db down');
        },
        registry,
      }),
    ).toThrow('db down');
    expect(sections).toHaveLength(0);
  });
});
