// Host 与 Client 图校验的平价守门（v1.14 / M28 / flow-dev-plan §3.1）：
// 同一批 fixture 跑两端（Host validation.validateFlowGraph / Client ui/flow-logic.validateGraph），
// 断言 issue code 序列（含 nodeId / edgeId 定位）逐项一致——两端规则只允许实现不同，口径必须同。
import { describe, expect, it } from 'vitest';
import type { FlowEdge, FlowGraph, FlowNode } from '../../plugins/teamagents/src/db.js';
import { validateFlowGraph } from '../../plugins/teamagents/src/validation.js';
import { validateGraph } from '../../plugins/teamagents/src/ui/flow-logic.js';

const ROLE_IDS = ['role-a'];

const ROLES_BY_ID = new Map([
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

function baseline(): FlowGraph {
  return {
    nodes: [node('n1', 'start'), node('n2', 'agent'), node('n3', 'end')],
    edges: [edge('e1', 'n1', 'n2'), edge('e2', 'n2', 'n3')],
  };
}

function fixture(name: string, graph: FlowGraph): { name: string; graph: FlowGraph } {
  return { name, graph };
}

const FIXTURES = [
  fixture('合法基线', baseline()),
  fixture('两个开始节点 + 结束节点入边', (() => {
    const graph = baseline();
    graph.nodes.push(node('n9', 'start'));
    graph.edges.push(edge('e9', 'n2', 'n1', { branchKey: 'pass', isDefault: false, description: '回开始' }));
    return graph;
  })()),
  fixture('缺少默认出口 + 缺出口节点', (() => {
    const graph = baseline();
    delete graph.edges[1]!.isDefault;
    graph.nodes.push(node('n4', 'decision'));
    graph.edges.push(edge('e9', 'n2', 'n4', { branchKey: 'pass', isDefault: false, description: '分支' }));
    return graph;
  })()),
  fixture('暂无入口的结束节点 + 不可达', (() => {
    const graph = baseline();
    graph.nodes.push(node('n9', 'end'));
    return graph;
  })()),
  fixture('同源分支键重复', (() => {
    const graph = baseline();
    graph.edges.push(edge('e9', 'n2', 'n3', { isDefault: false }));
    return graph;
  })()),
  fixture('结束节点带出边', (() => {
    const graph = baseline();
    graph.edges.push(edge('e9', 'n3', 'n2'));
    return graph;
  })()),
  fixture('开始节点多个出口（恰 1 条）', (() => {
    const graph = baseline();
    graph.edges.push(edge('e9', 'n1', 'n3', { branchKey: 'pass', isDefault: false, description: '多出来的出口' }));
    return graph;
  })()),
  fixture('Agent 节点多个出口（恰 1 条，v1.14.7）', (() => {
    const graph = baseline();
    graph.edges.push(edge('e9', 'n2', 'n3', { branchKey: 'pass', isDefault: false, description: '多出来的出口' }));
    return graph;
  })()),
  fixture('角色为空 / 角色停用 / 判断节点带角色', (() => {
    const graph = baseline();
    graph.nodes.push(node('n4', 'decision', { roles: [{ roleId: 'role-b', keepSession: false }] }));
    graph.nodes.push(node('n5', 'agent', { roles: [] }));
    graph.nodes[1]!.roles = [{ roleId: 'role-b', keepSession: false }];
    return graph;
  })()),
  fixture('提示词缺失 / 开始节点多余提示词', (() => {
    const graph = baseline();
    graph.nodes[1]!.prompt = '';
    graph.nodes[0]!.prompt = '不该有';
    return graph;
  })()),
  fixture('自连 + 死胡同', (() => {
    const graph = baseline();
    graph.nodes.push(node('n9', 'agent'));
    graph.edges.push(edge('e8', 'n2', 'n9', { branchKey: 'pass', isDefault: false, description: '死胡同' }));
    graph.edges.push(edge('e9', 'n2', 'n2', { branchKey: 'branch-3', isDefault: false, description: '自连' }));
    return graph;
  })()),
  fixture('多出口非默认边缺说明', (() => {
    const graph = baseline();
    graph.edges.push(edge('e9', 'n2', 'n3', { branchKey: 'pass', isDefault: false }));
    return graph;
  })()),
  fixture('默认边键写错（应为 default）', (() => {
    const graph = baseline();
    graph.edges[1]!.branchKey = 'pass';
    return graph;
  })()),
  fixture('判断节点多出口（合法）', (() => {
    const graph = baseline();
    graph.nodes.splice(2, 0, node('n4', 'decision'));
    graph.edges = [
      edge('e1', 'n1', 'n2'),
      edge('e2', 'n2', 'n4'),
      edge('e3', 'n4', 'n3', { branchKey: 'pass', isDefault: false, description: '通过' }),
      edge('e4', 'n4', 'n3', { branchKey: 'default', isDefault: true }),
    ];
    return graph;
  })()),
  fixture('环（回边不受限，合法）', (() => {
    const graph = baseline();
    graph.nodes.splice(2, 0, node('n4', 'agent'));
    graph.edges = [
      edge('e1', 'n1', 'n2'),
      edge('e2', 'n2', 'n4'),
      edge('e3', 'n4', 'n2', { branchKey: 'pass', isDefault: false, description: '重试' }),
      edge('e4', 'n4', 'n3'),
    ];
    return graph;
  })()),
  fixture('maxParallel 越界（两端都报 max-parallel-invalid）', (() => {
    const graph = baseline();
    graph.nodes[1]!.maxParallel = 21;
    return graph;
  })()),
];

function sequenceOf(issues: Array<{ code: string; nodeId?: string; edgeId?: string }>): string[] {
  return issues.map((issue) => `${issue.code}@${issue.nodeId ?? '-'}@${issue.edgeId ?? '-'}`);
}

describe('Host / Client 图校验平价', () => {
  for (const { name, graph } of FIXTURES) {
    it(name, () => {
      const host = validateFlowGraph(graph, ROLES_BY_ID);
      const client = validateGraph(graph, ROLE_IDS);
      expect(sequenceOf(client)).toEqual(sequenceOf(host));
      // 两端都不许产出空三段式
      for (const issue of client) {
        expect(issue.summary.length).toBeGreaterThan(0);
        expect(issue.hint.length).toBeGreaterThan(0);
        expect(issue.state.length).toBeGreaterThan(0);
      }
    });
  }

  it('大规模图（超 40 节点）两端都报 too-large', () => {
    const graph: FlowGraph = { nodes: [], edges: [] };
    for (let index = 0; index < 41; index += 1) graph.nodes.push(node(`n${index}`, 'agent'));
    const hostCodes = validateFlowGraph(graph, ROLES_BY_ID).map((issue) => issue.code);
    const clientCodes = validateGraph(graph, ROLE_IDS).map((issue) => issue.code);
    expect(clientCodes).toEqual(hostCodes);
    expect(clientCodes.filter((code) => code === 'too-large')).toHaveLength(1);
  });
});
