// 流程任务组 Lead 注入守门（v1.15.3 / §40）：
// - 流程组 Lead 章程改走「流程任务组 · 编排协议」：必须先 teamagents_flow_run({action:'start'})，
//   运行中不要自己实现/绕过节点；普通组的旧文案（先判断自己答还是派成员 / 引导不是约束）不再出现；
// - 动态「流程运行态」段（teamagents:lead-flow）由 text provider 每次装配重读最新状态：
//   未开始 → 要求先 start；执行中 → 当前节点 + 等结算；等待分支 → 出口 + decide；已结束 → 下一轮 start；
// - 挂载生命周期：流程序章段与 charer/pre-step 同一个 disposer；普通房间不挂第二个段。
import { describe, expect, it } from 'vitest';
import {
  createRole,
  createTeam,
  migrateSchema,
  type FlowEdge,
  type FlowGraph,
  type FlowNode,
  type IdGen,
} from '../../plugins/teamagents/src/db.js';
import type { DispatchDeps } from '../../plugins/teamagents/src/dispatch.js';
import { onMemberSettled, startFlow, stopFlow, type FlowDeps } from '../../plugins/teamagents/src/flow.js';
import { attachLeadScope, type LeadAgent, type LeadScopeDeps } from '../../plugins/teamagents/src/lead-scope.js';
import { enableRoom, loadLeadRoom } from '../../plugins/teamagents/src/rooms.js';
import { NodeSqliteDb } from '../../plugins/teamagents/src/sqlite.js';

const ROOM_ID = 'session-lead-flow-prompt';

type SectionInput = { name: string; order: number; text: string | (() => string) };

function sectionText(input: SectionInput): string {
  return typeof input.text === 'function' ? input.text() : input.text;
}

function fakeAgent(id: string): {
  agent: LeadAgent;
  sections: Array<{ input: SectionInput; disposed: boolean }>;
  preStepListeners: Array<{ disposed: boolean }>;
} {
  const sections: Array<{ input: SectionInput; disposed: boolean }> = [];
  const preStepListeners: Array<{ disposed: boolean }> = [];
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
    on() {
      const record = { disposed: false };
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

function depsOf(db: NodeSqliteDb): LeadScopeDeps {
  const delivery: DispatchDeps = {
    subagents: {
      async startActivation() {
        throw new Error('not used');
      },
      async prompt() {
        throw new Error('not used');
      },
    },
    gen: { roleId: () => 'role', teamId: () => 'team', now: () => '2026-12-15T00:00:00.000Z' },
    requestId: () => 'req',
  };
  return { route: { openDb: () => db, delivery } };
}

function node(
  id: string,
  type: FlowNode['type'],
  title: string,
  prompt = '',
  roles: FlowNode['roles'] = [],
): FlowNode {
  return { id, type, title, prompt, roles, position: { x: 0, y: 0 } };
}

function edge(id: string, from: string, to: string, branchKey = 'default'): FlowEdge {
  return { id, from, to, branchKey, isDefault: branchKey === 'default' };
}

function buildGraph(roleId: string): FlowGraph {
  return {
    nodes: [
      node('n1', 'start', '开始'),
      node('n2', 'agent', '② 开发', '实现目标并自测。', [{ roleId, keepSession: false }]),
      node('n3', 'decision', '③ 检查', '读产出判断是否需要返工。'),
      node('n4', 'end', '结束'),
    ],
    edges: [edge('e1', 'n1', 'n2'), edge('e2', 'n2', 'n3'), edge('e3', 'n3', 'n4')],
  };
}

async function setupFlowRoom(): Promise<{ db: NodeSqliteDb; roleId: string; room: ReturnType<typeof loadLeadRoom> }> {
  const db = new NodeSqliteDb(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  migrateSchema(db);
  let seq = 0;
  let tick = 0;
  const gen: IdGen = {
    roleId: () => `role-lp-${(seq += 1)}`,
    teamId: () => `team-lp-${(seq += 1)}`,
    now: () => `2026-12-15T00:00:${String((tick += 1)).padStart(2, '0')}.000Z`,
  };
  const dev = createRole(db, { name: 'Dev', description: '写代码' }, gen);
  const team = createTeam(db, { name: '流程组', kind: 'flow', graph: buildGraph(dev.id) }, gen);
  await enableRoom(
    db,
    { sessionId: ROOM_ID, teamId: team.id },
    { sessionCheck: async () => ({ exists: true, blank: true }), gen },
  );
  return { db, roleId: dev.id, room: loadLeadRoom(db, ROOM_ID) };
}

describe('流程任务组 Lead 章程（§40）', () => {
  it('静态章程：流程编排协议替代通用派发协议，不出现「自己答还是派成员」与「引导不是约束」', async () => {
    const { db, room } = await setupFlowRoom();
    try {
      const { agent, sections } = fakeAgent(ROOM_ID);
      attachLeadScope(agent, room!, depsOf(db));
      expect(sections.map((entry) => entry.input.name)).toEqual(['teamagents:lead-charter', 'teamagents:lead-flow']);
      expect(sections[0]!.input.order).toBe(600);
      expect(sections[1]!.input.order).toBe(601);

      const charter = sectionText(sections[0]!.input);
      expect(charter).toContain('流程任务组 · 编排协议');
      expect(charter).toContain('流程由你启动');
      expect(charter).toContain("teamagents_flow_run({action:'start', task})");
      expect(charter).toContain('不要自己实现任务');
      expect(charter).toContain('② 开发');
      expect(charter).toContain('不要为修流程自动修改共享角色');
      expect(charter).toContain('teamagents_flow_run({action:"retry"})');
      expect(charter).not.toContain('先判断「自己答」还是「派成员」');
      expect(charter).not.toContain('TeamAgents 的派发协议是引导不是约束');
    } finally {
      db.close();
    }
  });

  it('失败暂停：动态运行态给出暂停原因与 retry 下一步，不把结构问题说成可 retry（W1/W2）', async () => {
    const { db, roleId, room } = await setupFlowRoom();
    try {
      const { agent, sections } = fakeAgent(ROOM_ID);
      attachLeadScope(agent, room!, depsOf(db));
      const flowText = (): string => sectionText(sections[1]!.input);
      let tick = 0;
      const flowDeps: FlowDeps = {
        db,
        now: () => `2026-12-15T02:00:${String((tick += 1)).padStart(2, '0')}.000Z`,
        dispatch: () => {},
      };
      startFlow(flowDeps, { roomId: ROOM_ID, task: '实现 Y' });
      onMemberSettled(flowDeps, {
        roomId: ROOM_ID,
        roleId,
        ok: false,
        reason: '未知 agentPreset role-doc-reader',
        kind: 'member',
      });
      const text = flowText();
      expect(text).toContain('当前节点：第 2/4 步 · ② 开发（已暂停）');
      expect(text).toContain('暂停原因：');
      expect(text).toContain('未知 agentPreset role-doc-reader');
      expect(text).toContain('流程因成员失败/失联已暂停');
      expect(text).toContain('teamagents_flow_run({action:"retry"})');
      expect(text).toContain('不要为修流程自动修改');
    } finally {
      db.close();
    }
  });

  it('动态运行态：未开始 → 执行中 → 等待分支 → 已结束，provider 每次取最新 flowSnapshot', async () => {
    const { db, roleId, room } = await setupFlowRoom();
    try {
      const { agent, sections, preStepListeners } = fakeAgent(ROOM_ID);
      const dispose = attachLeadScope(agent, room!, depsOf(db));
      const flowText = (): string => sectionText(sections[1]!.input);

      expect(flowText()).toContain('流程状态：未开始');
      expect(flowText()).toContain('先调用 teamagents_flow_run({action:"start", task})');
      expect(flowText()).toContain('不要用 subagent 或 teamagents_dispatch 绕过流程');

      let tick = 0;
      const flowDeps: FlowDeps = {
        db,
        now: () => `2026-12-15T01:00:${String((tick += 1)).padStart(2, '0')}.000Z`,
        dispatch: () => {},
      };
      startFlow(flowDeps, { roomId: ROOM_ID, task: '实现 X' });
      expect(flowText()).toContain('当前节点：第 2/4 步 · ② 开发（执行中）');
      expect(flowText()).toContain('等待节点成员结算');

      onMemberSettled(flowDeps, { roomId: ROOM_ID, roleId, ok: true });
      expect(flowText()).toContain('当前节点：第 3/4 步 · ③ 检查（等待分支）');
      expect(flowText()).toContain('出口：default → 结束');
      expect(flowText()).toContain('teamagents_flow_run({action:"decide", branch, reason?})');

      stopFlow(flowDeps, { roomId: ROOM_ID });
      expect(flowText()).toContain('流程状态：已结束（手动停止）');
      expect(flowText()).toContain('需要跑下一轮时先调用 teamagents_flow_run');

      dispose();
      expect(sections.every((entry) => entry.disposed)).toBe(true);
      expect(preStepListeners[0]!.disposed).toBe(true);
    } finally {
      db.close();
    }
  });

  it('坏图：静态章程与动态段都提示先修图再 start', async () => {
    const { db, room } = await setupFlowRoom();
    try {
      const badGraph = JSON.stringify({
        nodes: [node('s', 'start', '开始')],
        edges: [],
      });
      db.prepare('UPDATE rooms SET flow_graph = ? WHERE id = ?').run(badGraph, ROOM_ID);
      const { agent, sections } = fakeAgent(ROOM_ID);
      attachLeadScope(agent, room!, depsOf(db));
      const charter = sectionText(sections[0]!.input);
      expect(charter).toContain('流程图当前不合法');
      expect(charter).toContain('teamagents_flow validate');
      expect(sectionText(sections[1]!.input)).toContain('流程图当前不合法');
    } finally {
      db.close();
    }
  });
});
