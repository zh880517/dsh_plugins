// teamagents_flow 守门（§37 / D91）：create → add-node → add-edge → get 的闭环、
// 每次写动作返回图摘要、validate 零写入、与整图 PUT 的存储 parity、三段式拒绝。
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createRole,
  createTeam,
  getTeam,
  migrateSchema,
  type IdGen,
  type SqlWriter,
} from '../../plugins/teamagents/src/db.js';
import { registerFlowTools, type FlowToolsDeps } from '../../plugins/teamagents/src/flow-tools.js';
import type { FlowIdGen } from '../../plugins/teamagents/src/flow-ops.js';
import { NodeSqliteDb } from '../../plugins/teamagents/src/sqlite.js';

interface RegisteredTool {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  output: { schema: Record<string, unknown>; render: (args: unknown, value: unknown) => Array<{ type: 'text'; text: string }> };
  execute: (args: unknown, exec?: unknown) => Promise<unknown>;
  when: (context: { agent?: { id?: unknown } }) => boolean;
}

function openMemoryDb(): NodeSqliteDb {
  const db = new NodeSqliteDb(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  migrateSchema(db);
  return db;
}

function makeIdGen(): IdGen {
  let n = 0;
  return {
    roleId: () => `role-t${(n += 1)}`,
    teamId: () => `team-t${(n += 1)}`,
    now: () => `2026-12-14T00:00:0${(n % 9) + 1}.000Z`,
  };
}

function makeFlowIds(): FlowIdGen {
  let n = 0;
  return { nodeId: () => `n_f${(n += 1)}`, edgeId: () => `e_f${(n += 1)}` };
}

function mount(deps: FlowToolsDeps): { tools: RegisteredTool[]; dispose: () => void } {
  const tools: RegisteredTool[] = [];
  const ctx = {
    tools: {
      register(definition: Omit<RegisteredTool, 'when'>, options: { when: RegisteredTool['when'] }) {
        tools.push({ ...definition, when: options.when });
        return () => {};
      },
    },
  };
  const dispose = registerFlowTools(ctx as never, deps);
  return { tools, dispose };
}

async function expectToolError(promise: Promise<unknown>, ...phrases: string[]): Promise<Error> {
  const error = await promise.then(
    () => new Error('应当抛错'),
    (cause: unknown) => cause as Error,
  );
  expect(error.message).not.toBe('应当抛错');
  for (const phrase of phrases) expect(error.message).toContain(phrase);
  return error;
}

let db: NodeSqliteDb;
let gen: IdGen;
let tools: RegisteredTool[];
let disposeTools: () => void;
let devRoleId: string;
let reviewRoleId: string;

beforeEach(() => {
  db = openMemoryDb();
  gen = makeIdGen();
  devRoleId = createRole(db, { name: 'Dev', prompt: '写代码' }, gen).id;
  reviewRoleId = createRole(db, { name: 'Reviewer', prompt: '审查' }, gen).id;
  const mounted = mount({ openDb: () => db, gen, flowIds: makeFlowIds() });
  tools = mounted.tools;
  disposeTools = mounted.dispose;
});

afterEach(() => {
  disposeTools();
  db.close();
});

function tool(): RegisteredTool {
  const found = tools.find((entry) => entry.name === 'teamagents_flow');
  if (found === undefined) throw new Error('teamagents_flow 未注册');
  return found;
}

const exec = { agent: { id: 'session-ordinary' } };

async function call(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  return (await tool().execute(args, exec)) as Record<string, unknown>;
}

function graphOf(result: Record<string, unknown>): { nodes: Array<{ id: string; title: string; type: string }>; edges: Array<{ id: string; from: string; to: string; isDefault: boolean; branchKey: string }>; members: string[] } {
  return result.graph as never;
}

describe('create', () => {
  it('建出 start→end 最小合法图，返回摘要与团队约定', async () => {
    const result = await call({ action: 'create', name: '我的流程', prompt: '本组约定' });
    expect(result.ok).toBe(true);
    expect(result.changed).toEqual(['create']);
    const teamId = result.teamId as string;
    const team = getTeam(db, teamId)!;
    expect(team.kind).toBe('flow');
    expect(team.prompt).toBe('本组约定');
    const graph = graphOf(result);
    expect(graph.nodes.map((entry) => entry.type)).toEqual(['start', 'end']);
    expect(graph.edges).toHaveLength(1);
    expect(graph.edges[0]!.isDefault).toBe(true);
    expect(result.issues).toEqual([]);
  });

  it('缺 name 三段式拒绝', async () => {
    const error = await expectToolError(call({ action: 'create' }), 'create 需要 name', '数据未改动');
    expect(error.message.split('\n')).toHaveLength(3);
  });
});

describe('结构化编辑闭环', () => {
  it('create → add-node ×2 → add-edge(continue) → get，图与名册正确', async () => {
    const created = await call({ action: 'create', name: '开发循环' });
    const teamId = created.teamId as string;

    const dev = await call({ action: 'add-node', teamId, type: 'agent', nodeTitle: '① 开发', nodePrompt: '写代码', roleIds: [devRoleId] });
    expect(dev.changed).toEqual(['add-node']);
    const devId = (dev.node as { id: string }).id;

    const review = await call({ action: 'add-node', teamId, type: 'agent', nodeTitle: '② 审查', nodePrompt: '审查', roleIds: [reviewRoleId] });
    const reviewId = (review.node as { id: string }).id;

    const check = await call({ action: 'add-node', teamId, type: 'decision', nodeTitle: '③ 检查', nodePrompt: '判断能否收尾' });
    const checkId = (check.node as { id: string }).id;

    const back = await call({
      action: 'add-edge',
      teamId,
      from: checkId,
      to: devId,
      branchKey: 'continue',
      label: '继续开发',
      branchDescription: '还有未完成项或验收未过',
    });
    expect(back.ok).toBe(true);

    const got = await call({ action: 'get', teamId });
    const graph = graphOf(got);
    expect(graph.nodes).toHaveLength(5); // start + 开发 + 审查 + 检查 + end
    expect(graph.edges).toHaveLength(5);
    expect(got.issues).toEqual([]);
    // 判断节点：默认出口 + continue 回边
    const exits = graph.edges.filter((edge) => edge.from === checkId);
    expect(exits.map((edge) => edge.branchKey).sort()).toEqual(['continue', 'default']);
    expect(graph.members).toEqual(['Dev', 'Reviewer']);
    expect(reviewId).not.toBe(devId);
  });

  it('update-node 改标题与提示词；remove-node 拼接续接', async () => {
    const created = await call({ action: 'create', name: '流程' });
    const teamId = created.teamId as string;
    const added = await call({ action: 'add-node', teamId, type: 'agent', nodeTitle: '开发', nodePrompt: 'p', roleIds: [devRoleId] });
    const nodeId = (added.node as { id: string }).id;

    const updated = await call({ action: 'update-node', teamId, nodeId, nodeTitle: '开发（改）', nodePrompt: '新提示词' });
    expect(updated.ok).toBe(true);
    const got = await call({ action: 'get', teamId, includePrompt: true });
    const node = graphOf(got).nodes.find((entry) => entry.id === nodeId) as unknown as { title: string; prompt: string };
    expect(node.title).toBe('开发（改）');
    expect(node.prompt).toBe('新提示词');

    const removed = await call({ action: 'remove-node', teamId, nodeId });
    expect((removed.node as { id: string }).id).toBe(nodeId);
    const after = await call({ action: 'get', teamId });
    expect(graphOf(after).nodes).toHaveLength(2);
    expect(after.issues).toEqual([]);
  });

  it('add-node / update-node 透传 maxParallel（digest 可见），非法值三段式拒绝', async () => {
    const created = await call({ action: 'create', name: '并发流程' });
    const teamId = created.teamId as string;
    const added = await call({
      action: 'add-node',
      teamId,
      type: 'agent',
      nodeTitle: '并发开发',
      nodePrompt: '并发做',
      roleIds: [devRoleId],
      maxParallel: 3,
    });
    const nodeId = (added.node as { id: string }).id;
    expect(added.node).toMatchObject({ maxParallel: 3 });
    expect((await call({ action: 'get', teamId, includePrompt: true })).graph).toMatchObject({
      nodes: expect.arrayContaining([expect.objectContaining({ id: nodeId, maxParallel: 3 })]),
    });

    const updated = await call({ action: 'update-node', teamId, nodeId, maxParallel: 5 });
    expect(updated.node).toMatchObject({ maxParallel: 5 });
    // 省略 = 保留原值（缺省 2 由引擎生效）
    const renamed = await call({ action: 'update-node', teamId, nodeId, nodeTitle: '改名' });
    expect(renamed.node).toMatchObject({ maxParallel: 5 });

    await expectToolError(
      call({ action: 'add-node', teamId, type: 'agent', nodeTitle: '坏并发', nodePrompt: 'p', roleIds: [devRoleId], maxParallel: 0 }),
      'maxParallel',
      '1..20',
    );
    await expectToolError(
      call({ action: 'update-node', teamId, nodeId, maxParallel: '3' }),
      'maxParallel',
      '1..20',
    );
  });
});

describe('validate', () => {
  it('只读：调用前后 teams.updated_at 不变', async () => {
    const created = await call({ action: 'create', name: '流程' });
    const teamId = created.teamId as string;
    const before = (db.prepare('SELECT updated_at FROM teams WHERE id = ?').get(teamId) as { updated_at: string }).updated_at;
    const result = await call({ action: 'validate', teamId });
    const after = (db.prepare('SELECT updated_at FROM teams WHERE id = ?').get(teamId) as { updated_at: string }).updated_at;
    expect(result.issues).toEqual([]);
    expect(after).toBe(before);
  });

  it('可直接校验传入的图（不写库）', async () => {
    const result = await call({
      action: 'validate',
      graph: {
        nodes: [
          { id: 's', type: 'start', title: '开始', prompt: '', roles: [], position: { x: 0, y: 0 } },
          { id: 'a', type: 'agent', title: '开发', prompt: 'p', roles: [{ roleId: 'role-missing', keepSession: false }], position: { x: 0, y: 0 } },
          { id: 'e', type: 'end', title: '结束', prompt: '', roles: [], position: { x: 0, y: 0 } },
        ],
        edges: [
          { id: 'e1', from: 's', to: 'a', branchKey: 'default', isDefault: true },
          { id: 'e2', from: 'a', to: 'e', branchKey: 'default', isDefault: true },
        ],
      },
    });
    const issues = result.issues as Array<{ code: string }>;
    expect(issues.map((issue) => issue.code)).toContain('role-invalid');
  });
});

describe('parity：op 序列与整图 PUT 存同一份', () => {
  it('两条路径写出的 teams.graph 字节相同', async () => {
    const created = await call({ action: 'create', name: 'A' });
    const teamA = created.teamId as string;
    await call({ action: 'add-node', teamId: teamA, type: 'agent', nodeTitle: '开发', nodePrompt: 'p', roleIds: [devRoleId] });
    const graphA = (db.prepare('SELECT graph FROM teams WHERE id = ?').get(teamA) as { graph: string }).graph;

    // 用同一份图走「整图 PUT」建第二个组（模拟画布保存），比较存储字节
    const parsed = JSON.parse(graphA);
    const teamB = createTeam(db, { name: 'B', kind: 'flow', graph: parsed }, gen);
    const graphB = (db.prepare('SELECT graph FROM teams WHERE id = ?').get(teamB.id) as { graph: string }).graph;
    expect(graphB).toBe(graphA);
  });
});

describe('拒绝矩阵（三段式）', () => {
  it('agent 节点缺 roleIds / 普通组不能改图 / 未知 action', async () => {
    const created = await call({ action: 'create', name: '流程' });
    const teamId = created.teamId as string;
    const error = await expectToolError(call({ action: 'add-node', teamId, type: 'agent', nodeTitle: 'x', nodePrompt: 'p' }), '至少要绑 1 个角色');
    expect(error.message.split('\n')).toHaveLength(3);

    const plain = createTeam(db, { name: '普通组', roleIds: [devRoleId] }, gen);
    await expectToolError(call({ action: 'get', teamId: plain.id }), '普通任务组', 'teamagents_flow');

    await expectToolError(call({ action: 'nope', teamId }), '未知 action');
  });

  it('未知 teamId / 节点 id / 边 id 都自带「怎么取」的提示', async () => {
    await expectToolError(call({ action: 'get', teamId: 'team-missing' }), '未找到流程组', 'action:"list"');
    const created = await call({ action: 'create', name: '流程' });
    const teamId = created.teamId as string;
    await expectToolError(call({ action: 'remove-node', teamId, nodeId: 'n_missing' }), '不存在', 'action:get');
    await expectToolError(call({ action: 'remove-edge', teamId, edgeId: 'e_missing' }), '不存在', 'action:get');
  });
});
