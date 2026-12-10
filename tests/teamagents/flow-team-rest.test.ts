// 分组 REST 契约守门（M28-3 / v1.14，开发案 §6.1 + §6.3 + §13 `flow-team-rest.test.ts` 行）：
// `POST/PUT /teams` 的 `kind` / `graph` 打通（plain 带 graph → 400；flow 空图 → 400）、
// `GET /teams` 列表带 `kind` / `usedByRooms` / `memberCount` 且**不含 graph**、
// `GET /teams/:id` flow 组带完整图 / plain 组不带图 / 未知 id 404 三段式。
// 真路由直测：真 host（临时 TEAMAGENTS_HOME）+ fake ctx 服务（不真拉 Agent）。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FlowEdge, FlowGraph, FlowNode } from '../../plugins/teamagents/src/db.js';
import { apply } from '../../plugins/teamagents/src/host.js';
import { closeDatabase, openDatabase } from '../../plugins/teamagents/src/sqlite.js';

interface Mounted {
  handler: (req: unknown, res: unknown) => Promise<void>;
  dispose: () => void;
}

function mountHost(): Mounted {
  const disposers: Array<() => void> = [];
  let handler: Mounted['handler'] | null = null;
  const ctx = {
    effect(fn: () => unknown) {
      const dispose = fn();
      if (typeof dispose === 'function') disposers.push(dispose as () => void);
    },
    webServer: {
      register(options: { handler: Mounted['handler'] }) {
        handler = options.handler;
        return () => {};
      },
    },
    tools: { register: () => () => {} },
    agents: { get: () => undefined, list: () => [] },
    subagents: {
      async startActivation() {
        return { childId: 'child-1', name: 'child-1', messageId: 'm1' };
      },
      async prompt() {
        return { messageId: 'm2' };
      },
      interrupt() {},
    },
    on: () => () => {},
    get: () => undefined,
  };
  apply(ctx);
  if (handler === null) throw new Error('host 没有注册路由');
  return {
    handler,
    dispose: () => {
      for (const dispose of disposers.reverse()) dispose();
    },
  };
}

function fakeReq(method: string, url: string, body?: unknown): unknown {
  const stream = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]) as unknown as {
    method: string;
    url: string;
    headers: Record<string, string>;
  };
  stream.method = method;
  stream.url = url;
  stream.headers = {};
  return stream;
}

function fakeRes(): {
  statusCode: number;
  text: string;
  setHeader: (name: string, value: string | number) => void;
  end: (chunk?: string | Buffer) => void;
} {
  const out = {
    statusCode: 0,
    text: '',
    setHeader: () => {},
    end(chunk?: string | Buffer) {
      if (chunk !== undefined) out.text += chunk.toString();
    },
  };
  return out;
}

async function call(
  mounted: Mounted,
  method: string,
  url: string,
  body?: unknown,
): Promise<{ status: number; json: any }> {
  const res = fakeRes();
  await mounted.handler(fakeReq(method, url, body), res);
  return { status: res.statusCode, json: JSON.parse(res.text) as any };
}

/** 三段式错误结构断言：{ error: { summary, hint, state } } 且三段非空 */
function expectSelfHealing(response: { status: number; json: any }, status: number): any {
  expect(response.status).toBe(status);
  const { summary, hint, state } = response.json.error;
  for (const part of [summary, hint, state]) {
    expect(typeof part).toBe('string');
    expect(part.length).toBeGreaterThan(0);
  }
  expect(Object.keys(response.json.error).sort()).toEqual(['hint', 'state', 'summary']);
  return response.json.error;
}

// ---- 图 fixture（最小合法图：1 start + 1 end；派发版多一个 agent 节点） ----------------

function node(
  id: string,
  type: FlowNode['type'],
  title: string,
  prompt = '',
  roles: FlowNode['roles'] = [],
): FlowNode {
  return { id, type, title, prompt, roles, position: { x: 0, y: 0 } };
}

function edge(id: string, from: string, to: string, extra: Partial<FlowEdge> = {}): FlowEdge {
  return { id, from, to, branchKey: 'default', isDefault: true, ...extra };
}

/** 两个节点的最小图：开始 → 结束 */
function tinyGraph(): FlowGraph {
  return { nodes: [node('n1', 'start', '开始'), node('n2', 'end', '结束')], edges: [edge('e1', 'n1', 'n2')] };
}

/** 三个节点的图：开始 → 角色节点 → 结束（PUT 换图用） */
function agentGraph(roleId: string): FlowGraph {
  return {
    nodes: [
      node('n1', 'start', '开始'),
      node('n2', 'agent', '代码开发', '实现需求并自测。', [{ roleId, keepSession: false }]),
      node('n3', 'end', '结束'),
    ],
    edges: [edge('e1', 'n1', 'n2'), edge('e2', 'n2', 'n3')],
  };
}

let mounted: Mounted;
let home: string;

beforeAll(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'teamagents-flow-team-rest-'));
  process.env.TEAMAGENTS_HOME = home;
  mounted = mountHost();
});

afterAll(async () => {
  await new Promise((resolve) => setTimeout(resolve, 0));
  mounted.dispose();
  closeDatabase();
  delete process.env.TEAMAGENTS_HOME;
  fs.rmSync(home, { recursive: true, force: true });
});

async function createRole(name: string): Promise<any> {
  const { json } = await call(mounted, 'POST', '/teamagents/roles', { name, description: `${name} 的职责` });
  expect(json.error).toBeUndefined();
  return json.role;
}

/** 直接落一行房间（usedByRooms 的计数输入；不经 enable 以避开会话核验） */
function seedRoom(id: string, teamId: string | null, status = 'active'): void {
  const db = openDatabase();
  db.prepare(
    'INSERT INTO rooms (id, team_id, team_name, status, enabled_at, last_activity) VALUES (?, ?, NULL, ?, ?, ?)',
  ).run(id, teamId, status, '2026-12-10T00:00:00.000Z', '2026-12-10T00:00:00.000Z');
}

describe('POST /teamagents/teams：kind / graph 打通（§6.1 / §6.3）', () => {
  it('plain 组：不传 kind → kind=plain、graph=null、名册按 roleIds 顺序', async () => {
    const dev = await createRole('PlainDev');
    const review = await createRole('PlainReview');
    const { status, json } = await call(mounted, 'POST', '/teamagents/teams', {
      name: '普通组',
      roleIds: [dev.id, review.id],
    });
    expect(status).toBe(200);
    expect(json.team).toMatchObject({ name: '普通组', kind: 'plain', graph: null });
    expect(json.team.roles.map((role: { roleId: string }) => role.roleId)).toEqual([dev.id, review.id]);
  });

  it('flow 组：kind=flow + graph → 图落库、名册由图推导（节点顺序即名册顺序）', async () => {
    const dev = await createRole('FlowDev');
    const graph = agentGraph(dev.id);
    const { status, json } = await call(mounted, 'POST', '/teamagents/teams', {
      name: '流程组',
      kind: 'flow',
      graph,
    });
    expect(status).toBe(200);
    expect(json.team).toMatchObject({ name: '流程组', kind: 'flow' });
    expect(json.team.graph).toEqual(graph);
    expect(json.team.roles.map((role: { roleId: string }) => role.roleId)).toEqual([dev.id]);
  });

  it('plain 组带 graph → 400 三段式（普通组只维护 roleIds 名册）', async () => {
    const dev = await createRole('MixedDev');
    const error = expectSelfHealing(
      await call(mounted, 'POST', '/teamagents/teams', { name: '混组', roleIds: [dev.id], graph: tinyGraph() }),
      400,
    );
    expect(error.summary).toContain('普通任务组不能带流程图');
  });

  it('flow 组空图 → 400 三段式（必须非空流程图）', async () => {
    const error = expectSelfHealing(
      await call(mounted, 'POST', '/teamagents/teams', {
        name: '空图组',
        kind: 'flow',
        graph: { nodes: [], edges: [] },
      }),
      400,
    );
    expect(error.summary).toBeTruthy();
  });

  it('flow 组图不合法（缺默认出口）→ 400 三段式带图状态', async () => {
    const dev = await createRole('BadGraphDev');
    const graph = agentGraph(dev.id);
    graph.edges = [edge('e1', 'n1', 'n2', { isDefault: false, branchKey: 'go' })];
    const error = expectSelfHealing(
      await call(mounted, 'POST', '/teamagents/teams', { name: '坏图组', kind: 'flow', graph }),
      400,
    );
    expect(error.state).toContain('节点');
  });
});

describe('PUT /teamagents/teams/:id：kind / graph 打通（§6.1）', () => {
  it('flow 组换图 → 200；图与推导名册一起更新', async () => {
    const dev = await createRole('PutDev');
    const review = await createRole('PutReview');
    const created = (
      await call(mounted, 'POST', '/teamagents/teams', { name: '改图组', kind: 'flow', graph: tinyGraph() })
    ).json.team;
    expect(created.roles).toEqual([]);

    const graph = agentGraph(review.id);
    const { status, json } = await call(mounted, 'PUT', `/teamagents/teams/${created.id}`, { graph });
    expect(status).toBe(200);
    expect(json.team.graph).toEqual(graph);
    expect(json.team.roles.map((role: { roleId: string }) => role.roleId)).toEqual([review.id]);
    expect(dev.id).not.toBe(review.id);
  });

  it('flow 组换图时带 roleIds → 400（名册只能由图推导）', async () => {
    const dev = await createRole('PutShapeDev');
    const created = (
      await call(mounted, 'POST', '/teamagents/teams', { name: '带名册组', kind: 'flow', graph: agentGraph(dev.id) })
    ).json.team;
    const error = expectSelfHealing(
      await call(mounted, 'PUT', `/teamagents/teams/${created.id}`, {
        graph: agentGraph(dev.id),
        roleIds: [dev.id],
      }),
      400,
    );
    expect(error.summary).toContain('成员由流程图推导');
  });

  it('plain 组带 graph → 400；未知 id → 404', async () => {
    const dev = await createRole('PutPlainDev');
    const created = (
      await call(mounted, 'POST', '/teamagents/teams', { name: '普通改组', roleIds: [dev.id] })
    ).json.team;
    expectSelfHealing(await call(mounted, 'PUT', `/teamagents/teams/${created.id}`, { graph: tinyGraph() }), 400);
    expectSelfHealing(await call(mounted, 'PUT', '/teamagents/teams/team-nope', { name: 'x' }), 404);
  });
});

describe('GET /teamagents/teams（列表）：kind / usedByRooms / memberCount，不含 graph（§6.3）', () => {
  it('列表行有 kind/memberCount/usedByRooms，且没有 graph 键；只统计 active 房间', async () => {
    const dev = await createRole('ListDev');
    const flowTeam = (
      await call(mounted, 'POST', '/teamagents/teams', { name: '列表流程组', kind: 'flow', graph: agentGraph(dev.id) })
    ).json.team;
    const plainTeam = (
      await call(mounted, 'POST', '/teamagents/teams', { name: '列表普通组', roleIds: [dev.id] })
    ).json.team;
    seedRoom('room-flow-1', flowTeam.id);
    seedRoom('room-flow-2', flowTeam.id);
    // 非 active 的房间不算（status 过滤）：模拟归档态
    seedRoom('room-flow-3', flowTeam.id, 'archived');
    // 手选角色开启的房间（team_id NULL）不参与任何分组计数
    seedRoom('room-hand-picked', null);

    const { status, json } = await call(mounted, 'GET', '/teamagents/teams');
    expect(status).toBe(200);
    const rows = json.teams as Array<Record<string, any>>;
    const flowRow = rows.find((row) => row.id === flowTeam.id)!;
    const plainRow = rows.find((row) => row.id === plainTeam.id)!;

    expect(flowRow).toMatchObject({
      kind: 'flow',
      storedKind: 'flow',
      memberCount: 1,
      usedByRooms: 2,
      // M28-3 修复轮：卡片徽标「N 节点 · M 分支」的数据源（列表不再需要 includeGraph）
      nodeCount: 3,
      edgeCount: 2,
      graphError: null,
    });
    expect(plainRow).toMatchObject({
      kind: 'plain',
      storedKind: 'plain',
      memberCount: 1,
      usedByRooms: 0,
      nodeCount: 0,
      edgeCount: 0,
      graphError: null,
    });
    for (const row of rows) {
      expect(Object.hasOwn(row, 'graph')).toBe(false);
      expect(typeof row.name).toBe('string');
      expect(typeof row.prompt).toBe('string'); // 旧配置页「含团队约定」徽标仍可用
      expect(Array.isArray(row.roles)).toBe(true);
    }
  });
});

describe('GET /teamagents/teams/:id（详情）：编辑器唯一图数据源（§6.3）', () => {
  it('flow 组带完整 graph；plain 组不带 graph 键；未知 id → 404 三段式', async () => {
    const dev = await createRole('DetailDev');
    const graph = agentGraph(dev.id);
    const flowTeam = (
      await call(mounted, 'POST', '/teamagents/teams', { name: '详情流程组', kind: 'flow', graph })
    ).json.team;
    const plainTeam = (
      await call(mounted, 'POST', '/teamagents/teams', { name: '详情普通组', roleIds: [dev.id] })
    ).json.team;

    const flowDetail = await call(mounted, 'GET', `/teamagents/teams/${flowTeam.id}`);
    expect(flowDetail.status).toBe(200);
    expect(flowDetail.json.team).toMatchObject({ id: flowTeam.id, kind: 'flow', memberCount: 1 });
    expect(flowDetail.json.team.graph).toEqual(graph);

    const plainDetail = await call(mounted, 'GET', `/teamagents/teams/${plainTeam.id}`);
    expect(plainDetail.status).toBe(200);
    expect(plainDetail.json.team).toMatchObject({ id: plainTeam.id, kind: 'plain' });
    expect(Object.hasOwn(plainDetail.json.team, 'graph')).toBe(false);

    const missing = expectSelfHealing(await call(mounted, 'GET', '/teamagents/teams/team-nope'), 404);
    expect(missing.summary).toContain('team-nope');
  });

  it('POST /teams 复制 flow 组：图深拷贝 + 节点/边 id 重生（不共享源图 id）', async () => {
    const dev = await createRole('DupDev');
    const graph = agentGraph(dev.id);
    const created = (
      await call(mounted, 'POST', '/teamagents/teams', { name: '待复制流程组', kind: 'flow', graph })
    ).json.team;
    // PUT 一个自定义 id，确保复制体的新 id 不是「原样照抄」
    const renamed = agentGraph(dev.id);
    renamed.nodes[0]!.id = 'custom-start';
    renamed.nodes[1]!.id = 'custom-dev';
    renamed.nodes[2]!.id = 'custom-end';
    renamed.edges = [edge('custom-e1', 'custom-start', 'custom-dev'), edge('custom-e2', 'custom-dev', 'custom-end')];
    const saved = (await call(mounted, 'PUT', `/teamagents/teams/${created.id}`, { graph: renamed })).json.team;

    const copied = (
      await call(mounted, 'POST', '/teamagents/teams/duplicate', { sourceId: created.id })
    ).json.team;
    expect(copied.kind).toBe('flow');
    expect(copied.id).not.toBe(created.id);
    const copyNodeIds = copied.graph.nodes.map((entry: FlowNode) => entry.id);
    expect(copyNodeIds).not.toEqual(saved.graph.nodes.map((entry: FlowNode) => entry.id));
    expect(copyNodeIds).toEqual(['n_1', 'n_2', 'n_3']);
    expect(copied.graph.edges.map((entry: FlowEdge) => entry.id)).toEqual(['e_1', 'e_2']);
    // 边的 from/to 跟着新节点 id 走（拓扑不变）
    expect(copied.graph.edges.map((entry: FlowEdge) => [entry.from, entry.to])).toEqual([
      ['n_1', 'n_2'],
      ['n_2', 'n_3'],
    ]);
  });
});

// ---- M28-3 修复轮：坏图 flow 组在配置面可识别、可修复（M28-5 前置） ----------------------

describe('GET /teamagents/teams/:id：坏图 flow 组可识别可修复（M28-3 修复轮）', () => {
  it('kind 降级为 plain，但 storedKind=flow + graphError 非空、不带 graph；重传合法图即修复', async () => {
    const dev = await createRole('BrokenGraphDev');
    const created = (
      await call(mounted, 'POST', '/teamagents/teams', { name: '坏图流程组', kind: 'flow', graph: agentGraph(dev.id) })
    ).json.team;
    // 直接把库里的图弄坏（模拟历史脏数据/旧版本写入；读路径必须降级不炸）
    openDatabase().prepare('UPDATE teams SET graph = ? WHERE id = ?').run('{坏图', created.id);

    const detail = await call(mounted, 'GET', `/teamagents/teams/${created.id}`);
    expect(detail.status).toBe(200);
    expect(detail.json.team).toMatchObject({
      id: created.id,
      kind: 'plain', // 读口径仍是降级后的有效值
      storedKind: 'flow', // 原始列：编辑器据此走「kind:'flow' + 合法 graph」修复
      nodeCount: 0,
      edgeCount: 0,
    });
    expect(typeof detail.json.team.graphError).toBe('string');
    expect(detail.json.team.graphError.length).toBeGreaterThan(0);
    expect(Object.hasOwn(detail.json.team, 'graph')).toBe(false);

    // 列表行同样能认出（卡片徽标 0/0，storedKind 仍是 flow）
    const list = await call(mounted, 'GET', '/teamagents/teams');
    const row = (list.json.teams as Array<Record<string, any>>).find((entry) => entry.id === created.id)!;
    expect(row).toMatchObject({ kind: 'plain', storedKind: 'flow', nodeCount: 0, edgeCount: 0 });
    expect(String(row.graphError).length).toBeGreaterThan(0);

    // 修复：重传 kind:'flow' + 合法图（模式不可互转，所以必须传 flow）
    const repaired = await call(mounted, 'PUT', `/teamagents/teams/${created.id}`, {
      kind: 'flow',
      graph: agentGraph(dev.id),
    });
    expect(repaired.status).toBe(200);
    const after = await call(mounted, 'GET', `/teamagents/teams/${created.id}`);
    expect(after.json.team).toMatchObject({
      kind: 'flow',
      storedKind: 'flow',
      graphError: null,
      nodeCount: 3,
      edgeCount: 2,
    });
    expect(after.json.team.graph).toEqual(agentGraph(dev.id));
  });
});
