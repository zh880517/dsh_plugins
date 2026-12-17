// 图校验守门（v1.14 / M28 / flow-dev-plan §3.2；Host 权威 validateFlowGraph）：
// §3.2 的 12 行规则各 1 合法 + 1 非法、code 顺序、三段式字段非空。
import { describe, expect, it } from 'vitest';
import type { FlowEdge, FlowGraph, FlowNode } from '../../plugins/teamagents/src/db.js';
import {
  FLOW_EDGE_LIMIT,
  FLOW_NODE_LIMIT,
  validateFlowGraph,
  type FlowIssueCode,
  type FlowRoleInfo,
} from '../../plugins/teamagents/src/validation.js';

const ROLES: ReadonlyMap<string, FlowRoleInfo> = new Map([
  ['role-a', { name: 'Dev', enabled: true }],
  ['role-b', { name: 'Review', enabled: false }],
]);

function node(id: string, type: FlowNode['type'], extra: Partial<FlowNode> = {}): FlowNode {
  return {
    id,
    type,
    title: extra.title ?? id,
    prompt: extra.prompt ?? (type === 'agent' || type === 'decision' ? '做这一步' : ''),
    roles: extra.roles ?? (type === 'agent' ? [{ roleId: 'role-a', keepSession: false }] : []),
    position: { x: 0, y: 0 },
  };
}

function edge(id: string, from: string, to: string, extra: Partial<FlowEdge> = {}): FlowEdge {
  return { id, from, to, branchKey: extra.branchKey ?? 'default', isDefault: extra.isDefault ?? true, ...extra };
}

/** 合法基线：start → agent(role-a) → end，两条默认边 */
function baseline(): FlowGraph {
  return {
    nodes: [node('n1', 'start'), node('n2', 'agent'), node('n3', 'end')],
    edges: [edge('e1', 'n1', 'n2'), edge('e2', 'n2', 'n3')],
  };
}

function codesOf(graph: FlowGraph): FlowIssueCode[] {
  return validateFlowGraph(graph, ROLES).map((issue) => issue.code);
}

function issuesOf(graph: FlowGraph, code: FlowIssueCode) {
  return validateFlowGraph(graph, ROLES).filter((issue) => issue.code === code);
}

describe('基线：合法图零问题', () => {
  it('start → agent → end（单出口默认边、角色启用、提示词非空）', () => {
    expect(validateFlowGraph(baseline(), ROLES)).toEqual([]);
  });

  it('带判断节点与多出口（非默认边有说明）也合法', () => {
    const graph = baseline();
    graph.nodes.splice(2, 0, node('n4', 'decision'));
    graph.edges = [
      edge('e1', 'n1', 'n2'),
      edge('e2', 'n2', 'n4'),
      edge('e3', 'n4', 'n3', { branchKey: 'pass', isDefault: false, description: '通过时走这条' }),
      edge('e4', 'n4', 'n3', { branchKey: 'default', isDefault: true }),
    ];
    graph.nodes[2]!.title = '判断';
    expect(validateFlowGraph(graph, ROLES)).toEqual([]);
  });
});

describe('§3.2 规则（各 1 合法 + 1 非法）', () => {
  it('1 start-count：恰好一个开始节点', () => {
    expect(codesOf(baseline())).not.toContain('start-count');
    const graph = baseline();
    graph.nodes.push(node('n9', 'start'));
    expect(issuesOf(graph, 'start-count')).toHaveLength(1);
    expect(issuesOf(graph, 'start-count')[0]!.summary).toContain('当前 2 个');
  });

  it('2 start-inlet：开始节点不能有入边', () => {
    const graph = baseline();
    graph.edges.push(edge('e9', 'n2', 'n1', { branchKey: 'pass', isDefault: false, description: '回开始' }));
    expect(issuesOf(graph, 'start-inlet')).toHaveLength(1);
  });

  it('3 end-outlet：结束节点不能有出边', () => {
    const graph = baseline();
    graph.edges.push(edge('e9', 'n3', 'n2'));
    expect(issuesOf(graph, 'end-outlet')).toHaveLength(1);
  });

  it('3.5 start-outlet：开始节点恰 1 条出口（多出口只能挂在判断节点上）', () => {
    expect(codesOf(baseline())).not.toContain('start-outlet');
    const graph = baseline();
    graph.edges.push(edge('e9', 'n1', 'n3', { branchKey: 'pass', isDefault: false, description: '多出来的出口' }));
    const issues = issuesOf(graph, 'start-outlet');
    expect(issues).toHaveLength(1);
    expect(issues[0]!.nodeId).toBe('n1');
    expect(issues[0]!.summary).toContain('只能有 1 条出口');
    expect(issues[0]!.hint).toContain('判断节点');
  });

  it('3.6 agent-outlet：Agent 节点也恰 1 条出口（v1.14.7）', () => {
    expect(codesOf(baseline())).not.toContain('agent-outlet');
    const graph = baseline();
    graph.edges.push(edge('e9', 'n2', 'n3', { branchKey: 'pass', isDefault: false, description: '多出来的出口' }));
    const issues = issuesOf(graph, 'agent-outlet');
    expect(issues).toHaveLength(1);
    expect(issues[0]!.nodeId).toBe('n2');
    expect(issues[0]!.summary).toContain('Agent 节点只能有 1 条出口');
    expect(issues[0]!.hint).toContain('判断节点');
  });

  it('4 no-outlet：非 end 节点至少一条出边', () => {
    const graph = baseline();
    graph.nodes.push(node('n9', 'decision'));
    graph.edges.push(edge('e9', 'n2', 'n9', { branchKey: 'pass', isDefault: false, description: '分支' }));
    expect(issuesOf(graph, 'no-outlet').map((issue) => issue.nodeId)).toEqual(['n9']);
  });

  it('5 no-inlet：非 start 节点至少一条入边', () => {
    const graph = baseline();
    graph.nodes.push(node('n9', 'end'));
    expect(issuesOf(graph, 'no-inlet').map((issue) => issue.nodeId)).toEqual(['n9']);
  });

  it('6 branch-duplicate：同源分支键唯一（附带第二条 edgeId）', () => {
    const graph = baseline();
    graph.edges.push(edge('e9', 'n2', 'n3', { isDefault: false }));
    const [issue] = issuesOf(graph, 'branch-duplicate');
    expect(issue).toBeDefined();
    expect(issue!.summary).toContain('分支键「default」重复（2 条）');
    expect(issue!.edgeId).toBe('e9');
  });

  it('7 default-count：非 end 节点恰一条默认出口且键恒为 default', () => {
    const missing = baseline();
    delete missing.edges[1]!.isDefault;
    expect(issuesOf(missing, 'default-count').map((issue) => issue.nodeId)).toEqual(['n2']);
    const duplicate = baseline();
    duplicate.edges.push(edge('e9', 'n2', 'n3', { branchKey: 'pass', isDefault: true, description: '分支' }));
    expect(issuesOf(duplicate, 'default-count')[0]!.summary).toContain('有 2 条默认出口');
    const wrongKey = baseline();
    wrongKey.edges[1]!.branchKey = 'pass';
    expect(issuesOf(wrongKey, 'default-count')[0]!.summary).toContain('必须是 default');
  });

  it('8 role-empty / role-invalid：agent 至少一个启用角色，角色必须存在且启用', () => {
    const empty = baseline();
    empty.nodes[1]!.roles = [];
    expect(issuesOf(empty, 'role-empty').map((issue) => issue.nodeId)).toEqual(['n2']);
    const disabled = baseline();
    disabled.nodes[1]!.roles = [{ roleId: 'role-b', keepSession: false }];
    const [issue] = issuesOf(disabled, 'role-invalid');
    expect(issue!.summary).toContain('Review');
    const missing = baseline();
    missing.nodes[1]!.roles = [{ roleId: 'role-ghost', keepSession: false }];
    expect(issuesOf(missing, 'role-invalid')[0]!.summary).toContain('role-ghost');
  });

  it('9 role-forbidden：decision/start/end 不能绑定角色', () => {
    const graph = baseline();
    graph.nodes[2] = node('n3', 'end', { roles: [{ roleId: 'role-a', keepSession: false }] });
    const [issue] = issuesOf(graph, 'role-forbidden');
    expect(issue!.summary).toContain('结束节点不能绑定角色');
    const decision = baseline();
    decision.nodes.splice(2, 0, node('n4', 'decision', { roles: [{ roleId: 'role-a', keepSession: false }] }));
    expect(issuesOf(decision, 'role-forbidden')[0]!.summary).toContain('判断节点不能绑定角色');
  });

  it('10 unreachable / dead-end / too-large / self-loop', () => {
    const unreachable = baseline();
    unreachable.nodes.push(node('n9', 'end'));
    expect(issuesOf(unreachable, 'unreachable').map((issue) => issue.nodeId)).toEqual(['n9']);

    const deadEnd = baseline();
    deadEnd.nodes.push(node('n9', 'agent'));
    deadEnd.edges.push(edge('e9', 'n2', 'n9', { branchKey: 'pass', isDefault: false, description: '去死胡同' }));
    deadEnd.nodes[1]!.roles = [{ roleId: 'role-a', keepSession: false }];
    expect(issuesOf(deadEnd, 'dead-end').map((issue) => issue.nodeId)).toEqual(['n9']);

    const selfLoop = baseline();
    selfLoop.edges.push(edge('e9', 'n2', 'n2', { branchKey: 'pass', isDefault: false, description: '自己' }));
    expect(issuesOf(selfLoop, 'self-loop').map((issue) => issue.edgeId)).toEqual(['e9']);

    const huge: FlowGraph = { nodes: [], edges: [] };
    for (let index = 0; index < FLOW_NODE_LIMIT + 1; index += 1) huge.nodes.push(node(`n${index}`, 'agent'));
    const tooLarge = issuesOf(huge, 'too-large');
    expect(tooLarge).toHaveLength(1);
    expect(tooLarge[0]!.summary).toContain(`> ${FLOW_NODE_LIMIT}`);
    const tooManyEdges: FlowGraph = baseline();
    for (let index = 0; index < FLOW_EDGE_LIMIT; index += 1) {
      tooManyEdges.edges.push(edge(`e${index + 10}`, 'n1', 'n2', { branchKey: `b${index}`, isDefault: false, description: 'x' }));
    }
    expect(issuesOf(tooManyEdges, 'too-large').some((issue) => issue.summary.includes(`> ${FLOW_EDGE_LIMIT}`))).toBe(true);
  });

  it('11 prompt-empty / prompt-forbidden', () => {
    const empty = baseline();
    empty.nodes[1]!.prompt = '   ';
    expect(issuesOf(empty, 'prompt-empty').map((issue) => issue.nodeId)).toEqual(['n2']);
    const forbidden = baseline();
    forbidden.nodes[0]!.prompt = '不该有';
    expect(issuesOf(forbidden, 'prompt-forbidden').map((issue) => issue.nodeId)).toEqual(['n1']);
  });

  it('12 branch-desc-missing：多出口的非默认边必须有说明', () => {
    const graph = baseline();
    graph.edges.push(edge('e9', 'n2', 'n3', { branchKey: 'pass', isDefault: false }));
    expect(issuesOf(graph, 'branch-desc-missing').map((issue) => issue.edgeId)).toEqual(['e9']);
  });
});

describe('maxParallel 校验（v1.16 / W3）', () => {
  it('1..20 的整数合法；0 / 21 / 小数 / 字符串报 max-parallel-invalid', () => {
    for (const value of [1, 2, 20]) {
      const graph = baseline();
      graph.nodes[1]!.maxParallel = value;
      expect(validateFlowGraph(graph, ROLES).filter((issue) => issue.code === 'max-parallel-invalid')).toEqual([]);
    }
    for (const value of [0, 21, 1.5, -1, '2' as unknown as number]) {
      const graph = baseline();
      graph.nodes[1]!.maxParallel = value;
      const issues = issuesOf(graph, 'max-parallel-invalid');
      expect(issues).toHaveLength(1);
      expect(issues[0]!.nodeId).toBe('n2');
      expect(issues[0]!.summary).toContain('maxParallel');
      expect(issues[0]!.hint).toContain('1..20');
      expect(issues[0]!.state.length).toBeGreaterThan(0);
    }
  });
});

describe('排序与三段式', () => {
  it('code 顺序 = §3.2 表顺序；同 code 内按 nodes 顺序', () => {
    const graph: FlowGraph = {
      nodes: [node('n1', 'start'), node('n2', 'agent', { prompt: '' }), node('n3', 'end'), node('n4', 'agent', { roles: [] })],
      edges: [
        edge('e1', 'n1', 'n2'),
        edge('e2', 'n2', 'n3'),
        // 多出口挂在 Agent 上（开始节点恰 1 条，v1.14.5）
        edge('e3', 'n2', 'n4', { branchKey: 'pass', isDefault: false }),
      ],
    };
    graph.nodes[0]!.prompt = '多余';
    const codes = codesOf(graph);
    // n4 无出边 → no-outlet；n4 无默认 → default-count；n4 无角色 → role-empty；n4 到不了结束 →
    // dead-end；n1 提示词 → prompt-forbidden（n1 在 nodes 里先于 n2）；n2 空提示词 → prompt-empty；
    // n2 的 pass 边缺说明 → branch-desc-missing；n2 有两条出口 → agent-outlet（v1.14.7）。
    expect(codes).toEqual([
      'agent-outlet',
      'no-outlet',
      'default-count',
      'role-empty',
      'dead-end',
      'prompt-forbidden',
      'prompt-empty',
      'branch-desc-missing',
    ]);
    // 同 code 内按 nodes 顺序（两个 role-empty 节点按 n2、n4 出现顺序）
    const multi = baseline();
    multi.nodes[1]!.roles = [];
    multi.nodes.push(node('n4', 'agent', { roles: [] }));
    multi.edges.push(edge('e9', 'n2', 'n4', { branchKey: 'pass', isDefault: false, description: '分支' }));
    expect(issuesOf(multi, 'role-empty').map((issue) => issue.nodeId)).toEqual(['n2', 'n4']);
  });

  it('所有问题的 summary / hint / state 均非空，state 带图规模与计数', () => {
    const graph = baseline();
    graph.nodes.push(node('n9', 'start'), node('n8', 'agent', { roles: [] }));
    delete graph.edges[1]!.isDefault;
    const issues = validateFlowGraph(graph, ROLES);
    expect(issues.length).toBeGreaterThan(3);
    for (const issue of issues) {
      expect(issue.summary.length, issue.code).toBeGreaterThan(0);
      expect(issue.hint.length, issue.code).toBeGreaterThan(0);
      expect(issue.state.length, issue.code).toBeGreaterThan(0);
      expect(issue.state).toContain('节点');
      expect(issue.state).toContain('边');
    }
  });
});
