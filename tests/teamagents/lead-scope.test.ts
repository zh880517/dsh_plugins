// attachLeadScope 守门（M2-1 章程 + M4 pre-step 路由）：章程段注册形状（name/order/text）、
// pre-step 监听器注册在同一 disposer 生命周期（M4 折入）、幂等（二次挂载先 dispose 旧注册——
// 用 fake section/dispose 计数断言）、disposer 清理、agent/created 的过滤逻辑（在 rooms 的挂、
// 不在的不挂）。章程文本关键句（恢复通道/压缩后先调 room_context/仍有全部原生能力）在这里
// 断言进 section.text。
import { describe, expect, it } from 'vitest';
import {
  LeadScopeRegistry,
  attachAgentIfRoom,
  attachLeadScope,
  type LeadAgent,
  type LeadScopeDeps,
} from '../../plugins/teamagents/src/lead-scope.js';
import type { LeadRoom } from '../../plugins/teamagents/src/rooms.js';
import type { PreStepHandler } from '../../plugins/teamagents/src/route.js';
import type { DispatchDeps } from '../../plugins/teamagents/src/dispatch.js';

/** attachLeadScope 的 fake 依赖：路由只在 pre-step 触发时用库，这里给不可达的 stub */
function fakeScopeDeps(): LeadScopeDeps {
  const delivery: DispatchDeps = {
    subagents: {
      async startActivation() {
        throw new Error('not used');
      },
      async prompt() {
        throw new Error('not used');
      },
    },
    gen: { roleId: () => 'role', teamId: () => 'team', now: () => '2026-12-02T00:00:00.000Z' },
    requestId: () => 'req',
  };
  return {
    route: {
      openDb: () => {
        throw new Error('not used');
      },
      delivery,
    },
  };
}

/** fake agent：记录 section 注册与 dispose 计数、pre-step 监听器注册与摘除 */
type SectionInput = { name: string; order: number; text: string | (() => string) };

/** 章程段 text 支持字符串或 provider（§40 动态流程运行态段）；测试统一取出最终文本 */
function sectionText(input: SectionInput): string {
  return typeof input.text === 'function' ? input.text() : input.text;
}

interface FakeAgent {
  agent: LeadAgent;
  sections: Array<{ input: SectionInput; disposed: boolean }>;
  preStepListeners: Array<{ handler: PreStepHandler; disposed: boolean }>;
}

function fakeAgent(id: string): FakeAgent {
  const sections: FakeAgent['sections'] = [];
  const preStepListeners: FakeAgent['preStepListeners'] = [];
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
    on(event: string, handler: PreStepHandler) {
      expect(event).toBe('agent/pre-step');
      const record = { handler, disposed: false };
      preStepListeners.push(record);
      return () => {
        record.disposed = true;
      };
    },
    systemPrompt: {
      section(input: SectionInput) {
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
  return { agent: { id, ctx }, sections, preStepListeners };
}

function roomMember(roleId: string, name: string, description: string): LeadRoom['members'][number] {
  return {
    roleId,
    name,
    description,
    prompt: '',
    provider: '',
    model: '',
    reasoningEffort: '',
    color: 'blue',
    avatar: '',
    agentPreset: '',
  };
}

function sampleRoom(): LeadRoom {
  return {
    sessionId: 'session-1',
    teamName: '评审组',
    scratchDir: null,
    teamPrompt: '',
    members: [roomMember('role-a', 'Architect', '把关技术方案'), roomMember('role-b', 'Dev', '写代码')],
  };
}

describe('attachLeadScope 章程段与 pre-step 路由注册', () => {
  it('注册 teamagents:lead-charter 段：order 取 TEAM_POLICY 槽位、text 是章程全文', () => {
    const { agent, sections, preStepListeners } = fakeAgent('session-1');
    const dispose = attachLeadScope(agent, sampleRoom(), fakeScopeDeps());
    expect(sections).toHaveLength(1);
    expect(preStepListeners).toHaveLength(1); // M4：pre-step 监听与章程同生命周期
    const section = sections[0]!;
    expect(section.input.name).toBe('teamagents:lead-charter');
    expect(section.input.order).toBe(600);
    // 章程关键内容（设计 §6.1 全量要点）
    const text = sectionText(section.input);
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
    expect(preStepListeners[0]!.disposed).toBe(true); // pre-step 监听一并摘除
  });

  it('手选角色（teamName null）的章程标题用手选阵容措辞', () => {
    const { agent, sections } = fakeAgent('session-1');
    attachLeadScope(agent, { ...sampleRoom(), teamName: null }, fakeScopeDeps());
    expect(sectionText(sections[0]!.input)).toContain('手选角色阵容');
  });

  it('disposer 幂等：重复调用不重复 dispose、不抛错', () => {
    const { agent, sections } = fakeAgent('session-1');
    const dispose = attachLeadScope(agent, sampleRoom(), fakeScopeDeps());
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

    registry.attach(first.agent, room, fakeScopeDeps());
    expect(first.sections).toHaveLength(1);
    expect(first.sections[0]!.disposed).toBe(false);

    registry.attach(second.agent, room, fakeScopeDeps());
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
    registry.attach(agentA.agent, roomA, fakeScopeDeps());
    registry.attach(agentB.agent, roomB, fakeScopeDeps());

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
    registry.attach(agentA.agent, roomA, fakeScopeDeps());
    registry.attach(agentB.agent, roomB, fakeScopeDeps());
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
      route: fakeScopeDeps().route,
    };

    attachAgentIfRoom(strangerAgent.agent, deps);
    expect(strangerAgent.sections).toHaveLength(0); // 不在 rooms 的不挂
    expect(strangerAgent.preStepListeners).toHaveLength(0);

    attachAgentIfRoom(roomAgent.agent, deps);
    expect(roomAgent.sections).toHaveLength(1);
    expect(roomAgent.preStepListeners).toHaveLength(1); // pre-step 路由随章程一起挂

    // 同一 agent 再次触发（compact/clear 重 announce）→ 先 dispose 旧的再挂新
    const reborn = fakeAgent('session-1');
    attachAgentIfRoom(reborn.agent, deps);
    expect(roomAgent.sections[0]!.disposed).toBe(true);
    expect(roomAgent.preStepListeners[0]!.disposed).toBe(true);
    expect(reborn.sections).toHaveLength(1);
    expect(reborn.preStepListeners).toHaveLength(1);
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
        route: fakeScopeDeps().route,
      }),
    ).toThrow('db down');
    expect(sections).toHaveLength(0);
  });
});
