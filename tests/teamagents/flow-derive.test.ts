// 成员推导与 flow 组保存守门（v1.14 / M28 / flow-dev-plan §2.4）：
// 去重 / 顺序、角色停用 → 400、改名后推导不重复、坏图降级 plain、复制重发 id、clearMemberSession。
import { describe, expect, it } from 'vitest';
import {
  MIGRATIONS,
  FlowGraphInvalidError,
  TeamKindImmutableError,
  clearMemberSession,
  countTeams,
  createRole,
  createTeam,
  deleteRole,
  deriveMembersFromGraph,
  getRole,
  getTeam,
  listTeams,
  migrateSchema,
  parseFlowGraph,
  serializeFlowGraph,
  updateRole,
  updateTeam,
  type FlowGraph,
  type FlowNode,
  type IdGen,
} from '../../plugins/teamagents/src/db.js';
import { duplicateTeam } from '../../plugins/teamagents/src/duplicate.js';
import { NodeSqliteDb } from '../../plugins/teamagents/src/sqlite.js';
import { FieldValidationError } from '../../plugins/teamagents/src/validation.js';

function openMemoryDb(): NodeSqliteDb {
  const db = new NodeSqliteDb(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  migrateSchema(db);
  return db;
}

function makeGen(): IdGen {
  let n = 0;
  return {
    roleId: () => `role-${++n}`,
    teamId: () => `team-${++n}`,
    now: () => `2026-12-01T00:00:0${n}.000Z`,
  };
}

function node(id: string, type: FlowNode['type'], roleIds: string[] = [], extra: Partial<FlowNode> = {}): FlowNode {
  return {
    id,
    type,
    title: extra.title ?? id,
    prompt: extra.prompt ?? (type === 'agent' || type === 'decision' ? '做这一步' : ''),
    roles: roleIds.map((roleId) => ({ roleId, keepSession: false })),
    position: { x: 0, y: 0 },
  };
}

/** start → agent(roles) → end 的最小合法图（多角色节点用来验推导顺序） */
function graphWith(roleIds: string[]): FlowGraph {
  return {
    nodes: [node('n1', 'start'), node('n2', 'agent', roleIds), node('n3', 'end')],
    edges: [
      { id: 'e1', from: 'n1', to: 'n2', branchKey: 'default', isDefault: true },
      { id: 'e2', from: 'n2', to: 'n3', branchKey: 'default', isDefault: true },
    ],
  };
}

function expectFieldError(fn: () => unknown): FieldValidationError {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(FieldValidationError);
    return error as FieldValidationError;
  }
  throw new Error('应当抛 FieldValidationError');
}

describe('deriveMembersFromGraph（§2.4）', () => {
  it('按 nodes 顺序、roles 顺序首次出现去重', () => {
    const graph: FlowGraph = {
      nodes: [
        node('n1', 'start'),
        node('n2', 'agent', ['role-b', 'role-a']),
        node('n3', 'agent', ['role-a', 'role-c']),
        node('n4', 'end'),
      ],
      edges: [],
    };
    expect(deriveMembersFromGraph(graph)).toEqual(['role-b', 'role-a', 'role-c']);
    expect(deriveMembersFromGraph(null)).toEqual([]);
  });

  it('同一角色在多个节点出现只算一次；start/end/decision 的角色不参与（恒空）', () => {
    const graph: FlowGraph = {
      nodes: [node('n2', 'agent', ['role-a']), node('n3', 'agent', ['role-a'])],
      edges: [],
    };
    expect(deriveMembersFromGraph(graph)).toEqual(['role-a']);
  });
});

describe('flow 组保存：先校验、再按图重写名册', () => {
  it('createTeam(flow)：kind/graph 落库、名册按推导顺序、返回 graph 深等价', () => {
    const db = openMemoryDb();
    const gen = makeGen();
    const a = createRole(db, { name: 'A' }, gen);
    const b = createRole(db, { name: 'B' }, gen);
    const graph = graphWith([b.id, a.id]);
    const team = createTeam(db, { name: '流程组', kind: 'flow', graph }, gen);
    expect(team.kind).toBe('flow');
    expect(team.graph).toEqual(graph);
    expect(team.roles.map((entry) => entry.roleId)).toEqual([b.id, a.id]);
    // 库里名册顺序 = sort 0/1
    const rows = db.prepare('SELECT role_id, sort FROM team_members WHERE team_id = ? ORDER BY sort ASC').all(team.id) as Array<{
      role_id: string;
      sort: number;
    }>;
    expect(rows).toEqual([
      { role_id: b.id, sort: 0 },
      { role_id: a.id, sort: 1 },
    ]);
    db.close();
  });

  it('updateTeam(flow)：改图即重写名册（增删/顺序都跟着图走）', () => {
    const db = openMemoryDb();
    const gen = makeGen();
    const a = createRole(db, { name: 'A' }, gen);
    const b = createRole(db, { name: 'B' }, gen);
    const team = createTeam(db, { name: '流程组', kind: 'flow', graph: graphWith([a.id]) }, gen);
    const next = updateTeam(db, team.id, { graph: graphWith([b.id, a.id]) }, gen)!;
    expect(next.roles.map((entry) => entry.roleId)).toEqual([b.id, a.id]);
    expect(next.kind).toBe('flow');
    db.close();
  });

  it('flow 组不许空图 / 不许 roleIds；plain 组不许带图（400 三段式）', () => {
    const db = openMemoryDb();
    const gen = makeGen();
    const a = createRole(db, { name: 'A' }, gen);
    const missingGraph = expectFieldError(() => createTeam(db, { name: 'x', kind: 'flow' }, gen));
    expect(missingGraph.issue.summary).toContain('必须带流程图');
    const emptyGraph = expectFieldError(() => createTeam(db, { name: 'x', kind: 'flow', graph: { nodes: [], edges: [] } }, gen));
    expect(emptyGraph.issue.summary).toContain('不能为空');
    const withRoleIds = expectFieldError(() =>
      createTeam(db, { name: 'x', kind: 'flow', graph: graphWith([a.id]), roleIds: [a.id] }, gen),
    );
    expect(withRoleIds.issue.summary).toContain('不能传 roleIds');
    const plainWithGraph = expectFieldError(() => createTeam(db, { name: 'x', kind: 'plain', graph: graphWith([a.id]) }, gen));
    expect(plainWithGraph.issue.summary).toContain('不能带流程图');
    db.close();
  });

  it('graph 形状兜底：悬空边 / 重复节点 id / 重复边 id / branchKey 格式 / 默认键错配 → 400 三段式', () => {
    const db = openMemoryDb();
    const gen = makeGen();
    const a = createRole(db, { name: 'A' }, gen);
    const base = graphWith([a.id]);
    const expectGraphField = (graph: unknown, field: string): void => {
      const issue = expectFieldError(() => createTeam(db, { name: 'x', kind: 'flow', graph }, gen)).issue;
      expect(issue.field, field).toBe(field);
      expect(issue.summary.length).toBeGreaterThan(0);
      expect(issue.hint.length).toBeGreaterThan(0);
    };

    // 悬空边的源/目标必须是已声明节点（否则运行期取不到节点）
    expectGraphField(
      { nodes: base.nodes, edges: [...base.edges, { id: 'e9', from: 'ghost', to: 'n3', branchKey: 'pass', isDefault: false }] },
      'graph.edges[2].from',
    );
    expectGraphField(
      { nodes: base.nodes, edges: [...base.edges, { id: 'e9', from: 'n2', to: 'ghost', branchKey: 'pass', isDefault: false }] },
      'graph.edges[2].to',
    );
    // 节点 / 边 id 图内唯一
    expectGraphField({ nodes: [...base.nodes, { ...base.nodes[0]! }], edges: base.edges }, 'graph.nodes[3].id');
    expectGraphField({ nodes: base.nodes, edges: [...base.edges, { ...base.edges[0]!, to: 'n3', isDefault: false }] }, 'graph.edges[2].id');
    // 分支键格式（1–24 个字母/数字/下划线/连字符）与默认键固定 default
    expectGraphField(
      { nodes: base.nodes, edges: [base.edges[0]!, { ...base.edges[1]!, branchKey: 'bad key!' }] },
      'graph.edges[1].branchKey',
    );
    expectGraphField(
      { nodes: base.nodes, edges: [{ ...base.edges[0]!, branchKey: 'pass' }, base.edges[1]!] },
      'graph.edges[0].isDefault',
    );
    expect(countTeams(db)).toBe(0); // 被拒的图不落库
    db.close();
  });

  it('图校验 400 的第三段用图自身状态（节点数/边数/不合法处数），不落库状态文案', () => {
    const db = openMemoryDb();
    const gen = makeGen();
    const a = createRole(db, { name: 'A' }, gen);
    // 缺默认出口 + 不可达 end：至少 2 处不合法
    const broken = graphWith([a.id]);
    delete broken.edges[1]!.isDefault;
    broken.nodes.push(node('n9', 'end'));
    try {
      createTeam(db, { name: '坏图组', kind: 'flow', graph: broken }, gen);
      throw new Error('应当抛 FlowGraphInvalidError');
    } catch (error) {
      expect(error).toBeInstanceOf(FlowGraphInvalidError);
      const graphError = error as FlowGraphInvalidError;
      expect(graphError.graphIssues.length).toBeGreaterThanOrEqual(2);
      expect(graphError.graphState).toContain('节点');
      expect(graphError.graphState).toContain('边');
      expect(graphError.graphState).toContain('不合法');
      expect(graphError.graphState).toContain('处（首个：');
      expect(graphError.issue.hint.length).toBeGreaterThan(0);
    }
    db.close();
  });
});

describe('模式不可互转（§0 口径#1 / §1：不做模式转化）', () => {
  it('update kind plain↔flow 均 400；图与名册原样保留；同 kind 提交仍是合法 no-op', () => {
    const db = openMemoryDb();
    const gen = makeGen();
    const a = createRole(db, { name: 'A' }, gen);
    const plain = createTeam(db, { name: '普通组', roleIds: [a.id] }, gen);
    const flow = createTeam(db, { name: '流程组', kind: 'flow', graph: graphWith([a.id]) }, gen);

    const plainToFlow = expectFieldError(() => updateTeam(db, plain.id, { kind: 'flow', graph: graphWith([a.id]) }, gen));
    expect(plainToFlow.issue.summary).toBe('两种模式不能互相转化');
    expect(plainToFlow.issue.hint).toContain('新建或复制');
    expect(getTeam(db, plain.id)).toEqual(plain);

    const flowToPlain = expectFieldError(() => updateTeam(db, flow.id, { kind: 'plain' }, gen));
    expect(flowToPlain.issue.summary).toBe('两种模式不能互相转化');
    const after = getTeam(db, flow.id)!;
    expect(after.kind).toBe('flow');
    expect(after.graph).toEqual(flow.graph); // 图没有被清空
    expect(after.roles).toEqual(flow.roles);

    // 同 kind 显式提交（编辑器保存时总带 kind）不算转化
    const same = updateTeam(db, flow.id, { kind: 'flow', graph: graphWith([a.id]) }, gen)!;
    expect(same.kind).toBe('flow');
    db.close();
  });

  it('错误类带当前组名与 kind（路由/工具据此产出三段式 state）', () => {
    const db = openMemoryDb();
    const gen = makeGen();
    const a = createRole(db, { name: 'A' }, gen);
    const flow = createTeam(db, { name: '流程组', kind: 'flow', graph: graphWith([a.id]) }, gen);
    try {
      updateTeam(db, flow.id, { kind: 'plain' }, gen);
      throw new Error('应当抛 TeamKindImmutableError');
    } catch (error) {
      expect(error).toBeInstanceOf(TeamKindImmutableError);
      const kindError = error as TeamKindImmutableError;
      expect(kindError.teamName).toBe('流程组');
      expect(kindError.kind).toBe('flow');
      expect(kindError.state()).toContain('流程任务组');
      expect(kindError.state()).toContain(flow.id);
    }
    db.close();
  });

  it('kind=flow 但 graph 坏：读取降级 plain，update 仍按原始 kind 判定——可带图修复、不能改 plain', () => {
    const db = openMemoryDb();
    const gen = makeGen();
    const a = createRole(db, { name: 'A' }, gen);
    const now = gen.now();
    db.prepare(
      "INSERT INTO teams (id, name, description, prompt, kind, graph, created_at, updated_at) VALUES ('t-broken-flow', '坏图组', '', '', 'flow', '{bad', ?, ?)",
    ).run(now, now);

    // 读取路径按设计降级：坏图组暴露为 plain（但库里的 kind 列仍是 flow）
    expect(getTeam(db, 't-broken-flow')!.kind).toBe('plain');
    expect((db.prepare("SELECT kind FROM teams WHERE id = 't-broken-flow'").get() as { kind: string }).kind).toBe('flow');

    // 改 plain = 模式转化 → 400（按原始 kind 判定）
    expect(expectFieldError(() => updateTeam(db, 't-broken-flow', { kind: 'plain' }, gen)).issue.summary).toBe('两种模式不能互相转化');
    // 只改名不带图 = flow 组缺图 → 400（提示必须带非空图）
    expect(expectFieldError(() => updateTeam(db, 't-broken-flow', { name: '改名' }, gen)).issue.summary).toContain('必须带非空流程图');

    // 带 kind:'flow' + 合法图 → 放行并修复；修复后按 flow 正常读出
    const fixedGraph = graphWith([a.id]);
    const repaired = updateTeam(db, 't-broken-flow', { kind: 'flow', graph: fixedGraph }, gen)!;
    expect(repaired.kind).toBe('flow');
    expect(repaired.graph).toEqual(fixedGraph);
    expect(repaired.roles.map((entry) => entry.roleId)).toEqual([a.id]);
    expect(getTeam(db, 't-broken-flow')!.kind).toBe('flow');
    expect((db.prepare("SELECT graph FROM teams WHERE id = 't-broken-flow'").get() as { graph: string }).graph).not.toBe('{bad');

    // 修复后原始 kind 仍是 flow：改 plain 仍拒绝
    expect(() => updateTeam(db, 't-broken-flow', { kind: 'plain' }, gen)).toThrow(TeamKindImmutableError);
    db.close();
  });
});

describe('flow 组角色变化', () => {
  it('角色停用 → 保存 400（create 与 update 都拒）', () => {
    const db = openMemoryDb();
    const gen = makeGen();
    const a = createRole(db, { name: 'A' }, gen);
    updateRole(db, a.id, { enabled: false }, gen);
    const createError = expectFieldError(() => createTeam(db, { name: '流程组', kind: 'flow', graph: graphWith([a.id]) }, gen));
    expect(createError.issue.field).toBe('graph');
    expect(createError.issue.summary).toContain('角色');
    // 先建一个引用启用角色的组，再停用该角色后保存 → 同样 400，且原图/名册不被改动
    const b = createRole(db, { name: 'B' }, gen);
    const team = createTeam(db, { name: '流程组', kind: 'flow', graph: graphWith([b.id]) }, gen);
    updateRole(db, b.id, { enabled: false }, gen);
    const updateError = expectFieldError(() => updateTeam(db, team.id, { graph: graphWith([b.id]) }, gen));
    expect(updateError.issue.summary).toContain('角色');
    expect(getTeam(db, team.id)!.roles.map((entry) => entry.roleId)).toEqual([b.id]);
    db.close();
  });

  it('角色改名后推导不重复（图里存 roleId，名册仍是同一行）', () => {
    const db = openMemoryDb();
    const gen = makeGen();
    const a = createRole(db, { name: 'OldName' }, gen);
    const team = createTeam(db, { name: '流程组', kind: 'flow', graph: graphWith([a.id, a.id]) }, gen);
    updateRole(db, a.id, { name: 'NewName' }, gen);
    const reloaded = getTeam(db, team.id)!;
    expect(reloaded.roles.map((entry) => entry.roleId)).toEqual([a.id]);
    expect(reloaded.roles.map((entry) => entry.name)).toEqual(['NewName']);
    expect(listTeams(db)[0]!.roles).toHaveLength(1);
    db.close();
  });

  it('删角色级联移除名册行；再用引用它的图保存 → 400', () => {
    const db = openMemoryDb();
    const gen = makeGen();
    const a = createRole(db, { name: 'A' }, gen);
    const team = createTeam(db, { name: '流程组', kind: 'flow', graph: graphWith([a.id]) }, gen);
    expect(deleteRole(db, a.id)!.removedFromTeams).toEqual([team.id]);
    expect(getTeam(db, team.id)!.roles).toEqual([]);
    expect(getRole(db, a.id)).toBeUndefined();
    expectFieldError(() => updateTeam(db, team.id, { graph: graphWith([a.id]) }, gen));
    db.close();
  });
});

describe('坏图降级与复制', () => {
  it('parseFlowGraph：坏 JSON / 形状不符 → null；空串 → null；合法图原样读回', () => {
    expect(parseFlowGraph('')).toBeNull();
    expect(parseFlowGraph('{bad')).toBeNull();
    expect(parseFlowGraph('{"nodes":{},"edges":[]}')).toBeNull();
    expect(parseFlowGraph('{"nodes":[{"id":"n1"}],"edges":[]}')).toBeNull();
    const graph = graphWith(['role-a']);
    expect(parseFlowGraph(serializeFlowGraph(graph))).toEqual(graph);
  });

  it('库里 kind=flow 但 graph 坏 → 该组按 plain 读（不炸库）', () => {
    const db = openMemoryDb();
    const gen = makeGen();
    const now = gen.now();
    db.prepare(
      "INSERT INTO teams (id, name, description, prompt, kind, graph, created_at, updated_at) VALUES ('t-bad', '坏组', '', '', 'flow', '{bad', ?, ?)",
    ).run(now, now);
    const team = getTeam(db, 't-bad')!;
    expect(team.kind).toBe('plain');
    expect(team.graph).toBeNull();
    expect(listTeams(db)[0]!.kind).toBe('plain');
    db.close();
  });

  it('duplicateTeam(flow)：图深拷贝 + 节点/边 id 重生，名册按新图重建', () => {
    const db = openMemoryDb();
    const gen = makeGen();
    const a = createRole(db, { name: 'A' }, gen);
    const source = createTeam(db, { name: '流程组', kind: 'flow', graph: graphWith([a.id]) }, gen);
    const copy = duplicateTeam(db, { sourceId: source.id }, gen)!;
    expect(copy.kind).toBe('flow');
    expect(copy.graph!.nodes).toHaveLength(source.graph!.nodes.length);
    expect(copy.graph!.nodes.map((entry) => entry.id)).toEqual(['n_1', 'n_2', 'n_3']);
    expect(copy.graph!.edges.map((entry) => entry.id)).toEqual(['e_1', 'e_2']);
    expect(copy.graph!.nodes[1]!.roles).toEqual([{ roleId: a.id, keepSession: false }]);
    expect(copy.roles.map((entry) => entry.roleId)).toEqual([a.id]);
    // 深拷贝：改副本图不影响源图
    copy.graph!.nodes[1]!.title = '改标题';
    expect(getTeam(db, source.id)!.graph!.nodes[1]!.title).toBe('n2');
    db.close();
  });
});

describe('clearMemberSession（「已重置（还未激活）」）', () => {
  it('child_session_id 置 NULL、member_status=reset；未命中返回 false', () => {
    const db = openMemoryDb();
    const now = '2026-12-01T00:00:00.000Z';
    db.prepare("INSERT INTO rooms (id, status, enabled_at, last_activity) VALUES ('s1', 'active', ?, ?)").run(now, now);
    db.prepare(
      "INSERT INTO room_members (room_id, role_id, snapshot, child_session_id, child_name, member_status, dispatch_count) VALUES ('s1', 'r1', '{}', 'child-1', 'dev', 'idle', 0)",
    ).run();
    expect(clearMemberSession(db, 's1', 'r1')).toBe(true);
    const row = db.prepare("SELECT child_session_id, member_status FROM room_members WHERE room_id = 's1' AND role_id = 'r1'").get() as {
      child_session_id: string | null;
      member_status: string;
    };
    expect(row).toEqual({ child_session_id: null, member_status: 'reset' });
    expect(clearMemberSession(db, 's1', 'r-missing')).toBe(false);
    expect(clearMemberSession(db, 's-missing', 'r1')).toBe(false);
    db.close();
  });
});

describe('迁移常量（交叉校验）', () => {
  it('v13 是最后一节迁移', () => {
    expect(MIGRATIONS.length).toBe(13);
  });
});
