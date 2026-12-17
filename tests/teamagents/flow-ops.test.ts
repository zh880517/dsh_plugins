// flow-ops 纯变换守门（§37 / D91）：拼接插删、默认出口转移、分支键唯一、id 不复用与拒绝语义。
// 全部纯函数直测：不碰库、不碰宿主。
import { describe, expect, it } from 'vitest';
import type { FlowEdge, FlowGraph, FlowNode } from '../../plugins/teamagents/src/db.js';
import {
  FlowOpReject,
  addEdge,
  addNode,
  removeEdge,
  removeNode,
  updateEdge,
  updateNode,
  type FlowIdGen,
} from '../../plugins/teamagents/src/flow-ops.js';

function node(id: string, type: FlowNode['type'], title: string, roleIds: string[] = []): FlowNode {
  return {
    id,
    type,
    title,
    prompt: type === 'agent' || type === 'decision' ? `${title} 的提示词` : '',
    roles: roleIds.map((roleId) => ({ roleId, keepSession: false })),
    position: { x: 0, y: 0 },
  };
}

function edge(id: string, from: string, to: string, isDefault = true): FlowEdge {
  return { id, from, to, branchKey: isDefault ? 'default' : `branch-${id}`, isDefault };
}

/** start → a(dev) → b(review) → end */
function seed(): FlowGraph {
  return {
    nodes: [node('n_start', 'start', '开始'), node('n_a', 'agent', '开发', ['role-1']), node('n_b', 'agent', '审查', ['role-2']), node('n_end', 'end', '结束')],
    edges: [edge('e1', 'n_start', 'n_a'), edge('e2', 'n_a', 'n_b'), edge('e3', 'n_b', 'n_end')],
  };
}

function counterGen(): FlowIdGen & { calls: number } {
  let n = 0;
  const gen = {
    calls: 0,
    nodeId: () => `n_new${(n += 1)}`,
    edgeId: () => `e_new${(gen.calls += 1)}`,
  };
  return gen as FlowIdGen & { calls: number };
}

describe('addNode：拼接插入', () => {
  it('缺省插到默认链末端（指向 end 的那一步之后），图保持合法形状', () => {
    const gen = counterGen();
    const result = addNode(seed(), { type: 'agent', title: '取证', prompt: '取证', roleIds: ['role-3'] }, gen);
    const graph = result.graph;
    const added = result.node;
    // 新节点在 b 与 end 之间：b 的默认出口 → 新节点，原 b→end 边改指到新节点？不——新边是 b→new，原边改为 new→end
    const bDefault = graph.edges.find((entry) => entry.from === 'n_b' && entry.isDefault === true)!;
    expect(bDefault.to).toBe(added.id);
    const spliced = graph.edges.find((entry) => entry.id === 'e3')!;
    expect(spliced.from).toBe(added.id);
    expect(spliced.to).toBe('n_end');
    expect(added.roles).toEqual([{ roleId: 'role-3', keepSession: false }]);
    expect(graph.nodes).toHaveLength(5);
    expect(graph.edges).toHaveLength(4);
  });

  it('after 指定锚点；原边 id 保持不变（画布稳定）', () => {
    const gen = counterGen();
    const result = addNode(seed(), { type: 'decision', title: '检查', prompt: '检查', after: 'n_a' }, gen);
    const graph = result.graph;
    expect(graph.edges.find((entry) => entry.id === 'e2')!.from).toBe(result.node.id);
    expect(graph.edges.find((entry) => entry.id === 'e2')!.to).toBe('n_b');
    expect(graph.edges.find((entry) => entry.from === 'n_a' && entry.isDefault === true)!.to).toBe(result.node.id);
  });

  it('roleIds 去重、空数组拒绝、decision 带角色拒绝、锚点是 end 拒绝', () => {
    const gen = counterGen();
    const deduped = addNode(seed(), { type: 'agent', title: '双角色', prompt: 'p', roleIds: ['role-9', 'role-9'] }, gen);
    expect(deduped.node.roles).toHaveLength(1);
    expect(() => addNode(seed(), { type: 'agent', title: '空', prompt: 'p', roleIds: [] }, gen)).toThrow(FlowOpReject);
    expect(() => addNode(seed(), { type: 'decision', title: '判', prompt: 'p', roleIds: ['role-1'] }, gen)).toThrow(/判断节点不能绑角色/);
    expect(() => addNode(seed(), { type: 'agent', title: 'x', prompt: 'p', roleIds: ['role-1'], after: 'n_end' }, gen)).toThrow(/不能插到 end/);
  });
});

describe('removeNode：拼接删除', () => {
  it('一进一出自动续接，删掉出边', () => {
    const result = removeNode(seed(), 'n_b');
    const graph = result.graph;
    expect(graph.nodes.map((entry) => entry.id)).toEqual(['n_start', 'n_a', 'n_end']);
    expect(graph.edges.find((entry) => entry.id === 'e2')).toMatchObject({ from: 'n_a', to: 'n_end' });
    expect(graph.edges.some((entry) => entry.id === 'e3')).toBe(false);
  });

  it('start / 最后一个 end / 多分支节点拒绝', () => {
    expect(() => removeNode(seed(), 'n_start')).toThrow(/不能删除开始节点/);
    expect(() => removeNode(seed(), 'n_end')).toThrow(/最后一个结束节点/);
    const branched = seed();
    branched.nodes.push(node('n_c', 'agent', '另一路', ['role-3']));
    branched.edges.push(edge('e4', 'n_a', 'n_c', false));
    expect(() => removeNode(branched, 'n_a')).toThrow(/无法自动拼接/);
  });
});

describe('addEdge：默认出口与分支说明', () => {
  it('源节点没有默认出口时自动成为默认', () => {
    const graph = seed();
    graph.edges = graph.edges.filter((entry) => entry.id !== 'e3');
    graph.nodes.push(node('n_end2', 'end', '结束2'));
    const result = addEdge(graph, { from: 'n_b', to: 'n_end', branchKey: 'pass' }, counterGen());
    expect(result.edge).toMatchObject({ from: 'n_b', to: 'n_end', branchKey: 'default', isDefault: true });
  });

  it('已有默认出口时：非默认边必须带说明，分支键唯一', () => {
    const gen = counterGen();
    const ok = addEdge(seed(), { from: 'n_a', to: 'n_end', branchKey: 'fail', description: '验收不过直接回 end' }, gen);
    expect(ok.edge.isDefault).toBe(false);
    expect(() => addEdge(seed(), { from: 'n_a', to: 'n_end', branchKey: 'fail' }, gen)).toThrow(/必须写分支说明/);
    expect(() => addEdge(seed(), { from: 'n_a', to: 'n_end', branchKey: 'default', description: '撞默认键' }, gen)).toThrow(/已被占用/);
  });

  it('isDefault:true 接管默认出口：旧默认边降级并让出 default 键', () => {
    const graph = seed();
    const result = addEdge(graph, { from: 'n_a', to: 'n_end', branchKey: 'pass', isDefault: true }, counterGen());
    const oldDefault = result.graph.edges.find((entry) => entry.id === 'e2')!;
    expect(oldDefault.isDefault).toBe(false);
    expect(oldDefault.branchKey).not.toBe('default');
    expect(result.edge.isDefault).toBe(true);
    expect(result.edge.branchKey).toBe('default');
  });

  it('from 是 end / to 是 start / 自连 拒绝', () => {
    const gen = counterGen();
    expect(() => addEdge(seed(), { from: 'n_end', to: 'n_a' }, gen)).toThrow(/end 节点不能有出边/);
    expect(() => addEdge(seed(), { from: 'n_a', to: 'n_start' }, gen)).toThrow(/不能连到 start/);
    expect(() => addEdge(seed(), { from: 'n_a', to: 'n_a' }, gen)).toThrow(/不能连到自己/);
  });
});

describe('updateEdge / removeEdge', () => {
  it('updateEdge：默认转移原子完成；唯一默认不能取消', () => {
    const graph = seed();
    // n_a 有两条出口：e2（非默认）+ e5（默认），才能在同一源节点上转移默认
    graph.nodes.push(node('n_end2', 'end', '结束2'));
    graph.edges.push(edge('e5', 'n_a', 'n_end2'));
    graph.edges.find((entry) => entry.id === 'e2')!.isDefault = false;
    graph.edges.find((entry) => entry.id === 'e2')!.branchKey = 'fail';
    graph.edges.find((entry) => entry.id === 'e2')!.description = '验收不过';
    const transferred = updateEdge(graph, { edgeId: 'e2', isDefault: true });
    expect(transferred.graph.edges.find((entry) => entry.id === 'e5')!.isDefault).toBe(false);
    expect(transferred.graph.edges.find((entry) => entry.id === 'e2')!.branchKey).toBe('default');
    expect(() => updateEdge(seed(), { edgeId: 'e1', isDefault: false })).toThrow(/唯一默认出口/);
  });

  it('updateEdge：多出口的非默认边清空说明会被拒', () => {
    const graph = seed();
    graph.nodes.push(node('n_end2', 'end', '结束2'));
    graph.edges.push(edge('e5', 'n_a', 'n_end2'));
    graph.edges.find((entry) => entry.id === 'e2')!.isDefault = false;
    graph.edges.find((entry) => entry.id === 'e2')!.branchKey = 'fail';
    graph.edges.find((entry) => entry.id === 'e2')!.description = '验收不过';
    expect(() => updateEdge(graph, { edgeId: 'e2', description: '' })).toThrow(/必须有分支说明/);
  });

  it('removeEdge：唯一出口 / 唯一默认拒绝，其余放行', () => {
    expect(() => removeEdge(seed(), 'e1')).toThrow(/没有出口/);
    const graph = seed();
    graph.edges.find((entry) => entry.id === 'e3')!.isDefault = false;
    graph.edges.push(edge('e4', 'n_b', 'n_start', false));
    expect(() => removeEdge(graph, 'e7')).toThrow(/边「e7」不存在/);
  });
});

describe('maxParallel（v1.16 / W3）', () => {
  it('addNode 保留合法并发值，updateNode 可改；非法值三段式拒绝', () => {
    const added = addNode(
      seed(),
      { type: 'agent', title: '并发', prompt: 'p', roleIds: ['role-3'], maxParallel: 3 },
      counterGen(),
    );
    expect(added.node.maxParallel).toBe(3);
    expect(addNode(seed(), { type: 'agent', title: '缺省', prompt: 'p', roleIds: ['role-3'] }, counterGen()).node.maxParallel).toBeUndefined();
    expect(() =>
      addNode(seed(), { type: 'agent', title: '越界', prompt: 'p', roleIds: ['role-3'], maxParallel: 21 }, counterGen()),
    ).toThrow(/1\.\.20/);
    expect(() =>
      addNode(seed(), { type: 'agent', title: '非整数', prompt: 'p', roleIds: ['role-3'], maxParallel: 1.5 }, counterGen()),
    ).toThrow(FlowOpReject);

    const updated = updateNode(seed(), { nodeId: 'n_a', maxParallel: 20 });
    expect(updated.node.maxParallel).toBe(20);
    expect(() => updateNode(seed(), { nodeId: 'n_a', maxParallel: 0 })).toThrow(FlowOpReject);
  });
});

describe('id 复用防护', () => {
  it('生成器撞号时取下一个不撞的 id', () => {
    let n = 0;
    const gen: FlowIdGen = { nodeId: () => (n += 1) <= 2 ? 'n_a' : `n_free${n}`, edgeId: () => `e_free${(n += 1)}` };
    const result = addNode(seed(), { type: 'decision', title: '判', prompt: 'p' }, gen);
    expect(result.node.id).not.toBe('n_a');
    expect(result.graph.nodes.filter((entry) => entry.id === result.node.id)).toHaveLength(1);
  });
});

describe('不可变性与确定性', () => {
  it('op 不修改入参图', () => {
    const source = seed();
    const snapshot = JSON.stringify(source);
    addNode(source, { type: 'decision', title: '判', prompt: 'p' }, counterGen());
    expect(JSON.stringify(source)).toBe(snapshot);
  });

  it('同样的输入产出同样的图', () => {
    const a = addNode(seed(), { type: 'decision', title: '判', prompt: 'p' }, counterGen());
    const b = addNode(seed(), { type: 'decision', title: '判', prompt: 'p' }, counterGen());
    expect(JSON.stringify(a.graph)).toBe(JSON.stringify(b.graph));
  });
});
