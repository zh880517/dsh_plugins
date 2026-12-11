// 图操作纯逻辑守门（v1.14 / M28 / flow-dev-plan §8.8–§8.14）：
// canConnect 五种拒绝、自动命名、首条默认边、删默认边转移、设默认互斥、改分支键、重连只改 to、
// 改节点类型、撤销历史（容量 50）。
import { describe, expect, it } from 'vitest';
import type { FlowEdge, FlowGraph, FlowNode } from '../../plugins/teamagents/src/db.js';
import {
  autoLayout,
  canConnect,
  changeNodeType,
  connectNodes,
  createHistory,
  deleteEdge,
  nextBranchKey,
  reconnectEdge,
  recordHistory,
  redoHistory,
  setEdgeBranchKey,
  setEdgeDefault,
  undoHistory,
  outletPortCount,
  OUTLET_PORT_GAP,
  copyNodes,
  pasteNodes,
  WORLD_WIDTH,
  WORLD_HEIGHT,
  outletPortOffset,
  nodeOutletPortAnchor,
  outletEdgesByNode,
  outletEdges,
  edgeGeometry,
  NODE_HEIGHT,
  NODE_WIDTH,
  FLOW_HISTORY_LIMIT,
  FLOW_EDGE_LIMIT,
  FLOW_NODE_LIMIT,
} from '../../plugins/teamagents/src/ui/flow-logic.js';

function node(id: string, type: FlowNode['type'], extra: Partial<FlowNode> = {}): FlowNode {
  return {
    id,
    type,
    title: extra.title ?? id,
    prompt: extra.prompt ?? (type === 'agent' || type === 'decision' ? '做这一步' : ''),
    roles: extra.roles ?? (type === 'agent' ? [{ roleId: 'role-a', keepSession: false }] : []),
    position: extra.position ?? { x: 0, y: 0 },
  };
}

function edge(id: string, from: string, to: string, extra: Partial<FlowEdge> = {}): FlowEdge {
  return { id, from, to, branchKey: extra.branchKey ?? 'default', isDefault: extra.isDefault ?? true, ...extra };
}

/** start → a(agent) → end */
function chain(): FlowGraph {
  return {
    nodes: [node('n1', 'start'), node('n2', 'agent'), node('n3', 'end')],
    edges: [edge('e1', 'n1', 'n2'), edge('e2', 'n2', 'n3')],
  };
}

/** 分支源是判断节点（开始节点恰 1 条、Agent 节点恰 1 条，v1.14.5 / v1.14.7）：n2 可挂多条出口 */
function fan(): FlowGraph {
  return {
    nodes: [node('n1', 'start'), node('n2', 'decision'), node('n3', 'end'), node('n4', 'agent'), node('n5', 'agent')],
    edges: [edge('e1', 'n1', 'n2')],
  };
}

describe('canConnect（§8.8 五种拒绝）', () => {
  it('各拒绝带 reason code 与文案；合法返回 {ok:true}', () => {
    const graph = fan();
    expect(canConnect(graph, 'n2', 'n4')).toEqual({ ok: true });

    const self = canConnect(graph, 'n2', 'n2');
    expect(self).toMatchObject({ ok: false, reason: 'self-loop' });
    expect(self.ok === false && self.message).toContain('不能连到自己');

    const endSource = canConnect(graph, 'n3', 'n2');
    expect(endSource).toMatchObject({ ok: false, reason: 'end-source' });
    expect(endSource.ok === false && endSource.message).toContain('结束节点不能有出口');

    const startTarget = canConnect(graph, 'n2', 'n1');
    expect(startTarget).toMatchObject({ ok: false, reason: 'start-target' });
    expect(startTarget.ok === false && startTarget.message).toContain('开始节点不能有入口');

    // 开始节点恰 1 条出口（v1.14.5）：n1 已有 e1 → 再连一条被拒
    const startOutlet = canConnect(graph, 'n1', 'n3');
    expect(startOutlet).toMatchObject({ ok: false, reason: 'start-outlet' });
    expect(startOutlet.ok === false && startOutlet.message).toContain('开始节点只能有 1 条出口');

    // Agent 节点也只走一条默认出口（v1.14.7）：n2 已有 e2 → 再连一条被拒
    const agentGraph = chain();
    agentGraph.nodes.push(node('n4', 'agent'));
    const agentOutlet = canConnect(agentGraph, 'n2', 'n4');
    expect(agentOutlet).toMatchObject({ ok: false, reason: 'agent-outlet' });
    expect(agentOutlet.ok === false && agentOutlet.message).toContain('Agent 节点只能有 1 条出口');

    // duplicate-branch 用判断节点作源（multi-outlet 只属它）
    const dupGraph = fan();
    dupGraph.edges.push(edge('d1', 'n2', 'n5'));
    const duplicate = canConnect(dupGraph, 'n2', 'n4', 'default');
    expect(duplicate).toMatchObject({ ok: false, reason: 'duplicate-branch' });
    expect(duplicate.ok === false && duplicate.message).toContain('分支键「default」在本节点内已存在');

    const tooManyNodes: FlowGraph = { nodes: [], edges: [] };
    for (let index = 0; index < FLOW_NODE_LIMIT + 1; index += 1) tooManyNodes.nodes.push(node(`n${index}`, 'agent'));
    expect(canConnect(tooManyNodes, 'n0', 'n1')).toMatchObject({ ok: false, reason: 'too-large' });

    const manyEdges = chain();
    // 边数溢出用判断节点作源（Agent 恰 1 条出口，v1.14.7），并用未被占用的显式键跳过 duplicate-branch
    manyEdges.nodes.push(node('d2', 'decision'));
    for (let index = 0; index < FLOW_EDGE_LIMIT; index += 1) {
      manyEdges.edges.push(edge(`x${index}`, 'd2', 'n3', { branchKey: `b${index}`, isDefault: false }));
    }
    const tooLarge = canConnect(manyEdges, 'd2', 'n3', 'zzz');
    expect(tooLarge).toMatchObject({ ok: false, reason: 'too-large' });
    expect(tooLarge.ok === false && tooLarge.message).toContain(`边 ≤${FLOW_EDGE_LIMIT}`);
  });
});

describe('connectNodes：自动命名与首条默认边（§8.8 / §8.9）', () => {
  it('首条出边 = default + isDefault；其后 pass / fail / branch-3（跳过已占用键）', () => {
    // 分支源是 Agent（开始节点恰 1 条，v1.14.5）：先给 n1 连上唯一出口，再从 n2 连多出口
    let graph: FlowGraph = fan();
    expect(graph.nodes[0]!.type).toBe('start');
    const first = connectNodes(graph, 'n2', 'n3');
    expect(first.ok).toBe(true);
    if (!first.ok) throw new Error('unreachable');
    graph = first.graph;
    expect(first.edge).toMatchObject({ branchKey: 'default', isDefault: true, from: 'n2', to: 'n3' });

    const second = connectNodes(graph, 'n2', 'n4');
    if (!second.ok) throw new Error('unreachable');
    graph = second.graph;
    expect(second.edge.branchKey).toBe('pass');
    expect(second.edge.isDefault).toBe(false);

    const third = connectNodes(graph, 'n2', 'n5');
    if (!third.ok) throw new Error('unreachable');
    graph = third.graph;
    expect(third.edge.branchKey).toBe('fail');

    const fourth = connectNodes(graph, 'n2', 'n3');
    if (!fourth.ok) throw new Error('unreachable');
    expect(fourth.edge.branchKey).toBe('branch-3');
    expect(nextBranchKey(fourth.graph, 'n2')).toBe('branch-4');
  });

  it('跳过已占用的 pass：手动改键后自动命名让位', () => {
    // 分支源是 Agent（开始节点恰 1 条，v1.14.5）
    let graph = fan();
    const blocked = connectNodes(graph, 'n2', 'n1');
    expect(blocked).toMatchObject({ ok: false, reason: 'start-target' });
    const first = connectNodes(graph, 'n2', 'n3');
    if (!first.ok) throw new Error('unreachable');
    expect(first.edge.branchKey).toBe('default');
    graph = first.graph;
    // n2 已有 default → 下一条自动键 pass
    const second = connectNodes(graph, 'n2', 'n4');
    if (!second.ok) throw new Error('unreachable');
    expect(second.edge.branchKey).toBe('pass');
    graph = second.graph;
    // 再来一条 → fail；把 pass 改名为 branch-9 后，自动键仍从 fail 开始（不重复）
    const third = connectNodes(graph, 'n2', 'n5');
    if (!third.ok) throw new Error('unreachable');
    expect(third.edge.branchKey).toBe('fail');
    const renamed = setEdgeBranchKey(third.graph, second.edge.id, 'branch-9');
    if (!renamed.ok) throw new Error('unreachable');
    // pass 已被释放 → 自动命名回到 pass（跳过已占用键、不重发已占用的 fail）
    expect(nextBranchKey(renamed.graph, 'n2')).toBe('pass');
  });

  it('首个失败即返回：self-loop 与 too-large 同时成立时返回 self-loop（判定顺序 §8.8 表）', () => {
    const graph: FlowGraph = { nodes: [], edges: [] };
    for (let index = 0; index < FLOW_NODE_LIMIT + 1; index += 1) graph.nodes.push(node(`n${index}`, 'agent'));
    // 自连 + 节点超限同时成立：表顺序 1（self-loop）先于 5（too-large）
    expect(canConnect(graph, 'n0', 'n0')).toMatchObject({ ok: false, reason: 'self-loop' });
    // 去掉自连后同一张图报 too-large（证明后者本身也成立）
    expect(canConnect(graph, 'n0', 'n1')).toMatchObject({ ok: false, reason: 'too-large' });
    // 结束节点作源 + 开始节点作目标：end-source（表顺序 2）先于 start-target（3）
    const chainGraph = chain();
    expect(canConnect(chainGraph, 'n3', 'n1')).toMatchObject({ ok: false, reason: 'end-source' });
  });

  it('被拒绝时原图不变（不产生半个历史）', () => {
    const graph = chain();
    const before = JSON.stringify(graph);
    expect(connectNodes(graph, 'n2', 'n2')).toMatchObject({ ok: false });
    expect(JSON.stringify(graph)).toBe(before);
  });
});

describe('deleteEdge：默认出口兜底（§8.9）', () => {
  it('删默认边 → 出边数组第一条改默认（旧 key 保留在 label）+ toast', () => {
    const graph = chain();
    graph.nodes.push(node('n4', 'agent'));
    graph.edges = [edge('e1', 'n1', 'n2'), edge('e2', 'n1', 'n4', { branchKey: 'pass', isDefault: false, label: undefined })];
    const result = deleteEdge(graph, 'e1');
    const promoted = result.graph.edges.find((entry) => entry.id === 'e2')!;
    expect(promoted).toMatchObject({ branchKey: 'default', isDefault: true, label: 'pass' });
    expect(result.promoted).toEqual({ edgeId: 'e2', message: '已把「pass」设为默认出口' });
    expect(result.graph.edges).toHaveLength(1);
  });

  it('删非默认边不转移；删源最后一条出边直接删（不补边）', () => {
    const graph: FlowGraph = {
      nodes: [node('n1', 'start'), node('n2', 'agent'), node('n3', 'agent')],
      edges: [edge('e1', 'n1', 'n2'), edge('e2', 'n1', 'n3', { branchKey: 'pass', isDefault: false })],
    };
    const nonDefault = deleteEdge(graph, 'e2');
    expect(nonDefault.promoted).toBeNull();
    expect(nonDefault.graph.edges[0]!.isDefault).toBe(true);
    const last = deleteEdge(deleteEdge(graph, 'e2').graph, 'e1');
    expect(last.graph.edges).toEqual([]);
    expect(last.promoted).toBeNull();
  });
});

describe('setEdgeDefault：互斥与旧默认边改名（§8.9）', () => {
  it('设默认 → 目标 key=default；原默认边的新 key = 它原来的 label 或 fail/branch-N', () => {
    const graph: FlowGraph = {
      nodes: [node('n1', 'start'), node('n2', 'agent'), node('n3', 'agent'), node('n4', 'agent')],
      edges: [
        edge('e1', 'n1', 'n2', { label: 'retry' }),
        edge('e2', 'n1', 'n3', { branchKey: 'pass', isDefault: false }),
        edge('e3', 'n1', 'n4', { branchKey: 'fail', isDefault: false }),
      ],
    };
    const next = setEdgeDefault(graph, 'e2');
    expect(next.edges.find((entry) => entry.id === 'e2')).toMatchObject({ branchKey: 'default', isDefault: true });
    expect(next.edges.find((entry) => entry.id === 'e1')).toMatchObject({ branchKey: 'retry', isDefault: false });
    // 无 label 时退回 fail/branch-N（fail 已被占用 → branch-3）
    const noLabel: FlowGraph = {
      nodes: [node('n1', 'start'), node('n2', 'agent'), node('n3', 'agent'), node('n4', 'agent')],
      edges: [
        edge('e1', 'n1', 'n2'),
        edge('e2', 'n1', 'n3', { branchKey: 'pass', isDefault: false }),
        edge('e3', 'n1', 'n4', { branchKey: 'fail', isDefault: false }),
      ],
    };
    const demoted = setEdgeDefault(noLabel, 'e2').edges.find((entry) => entry.id === 'e1')!;
    expect(demoted.branchKey).toBe('branch-3');
    expect(demoted.isDefault).toBe(false);
    // 同源只允许一条默认
    expect(setEdgeDefault(graph, 'e2').edges.filter((entry) => entry.isDefault === true)).toHaveLength(1);
  });
});

describe('setEdgeBranchKey（§8.9）', () => {
  it('默认键固定 / 同源唯一 / 空键拒绝 / 合法改名', () => {
    const graph: FlowGraph = {
      nodes: [node('n1', 'start'), node('n2', 'agent'), node('n3', 'agent'), node('n4', 'agent')],
      edges: [
        edge('e1', 'n1', 'n2'),
        edge('e2', 'n1', 'n3', { branchKey: 'pass', isDefault: false }),
        edge('e3', 'n1', 'n4', { branchKey: 'rework', isDefault: false }),
      ],
    };
    expect(setEdgeBranchKey(graph, 'e1', 'retry')).toMatchObject({ ok: false, message: '默认出口的键固定为 default' });
    expect(setEdgeBranchKey(graph, 'e2', 'default')).toMatchObject({ ok: false, message: '默认出口的键固定为 default' });
    expect(setEdgeBranchKey(graph, 'e2', 'rework')).toMatchObject({ ok: false, message: '分支键「rework」在本节点内已存在' });
    expect(setEdgeBranchKey(graph, 'e2', '  ')).toMatchObject({ ok: false, message: '分支键不能为空' });
    const ok = setEdgeBranchKey(graph, 'e2', 'rework-2');
    expect(ok.ok).toBe(true);
    if (!ok.ok) throw new Error('unreachable');
    expect(ok.graph.edges.find((entry) => entry.id === 'e2')!.branchKey).toBe('rework-2');
  });
});

describe('reconnectEdge：只改 to 不新增边（§8.8）', () => {
  it('边 id / 数量不变、目标更新；非法目标拒绝', () => {
    const graph = chain();
    graph.nodes.push(node('n4', 'agent'));
    const result = reconnectEdge(graph, 'e1', 'n4');
    if (!result.ok) throw new Error('unreachable');
    expect(result.graph.edges).toHaveLength(graph.edges.length);
    const reconnected = result.graph.edges.find((entry) => entry.id === 'e1')!;
    expect(reconnected).toMatchObject({ id: 'e1', from: 'n1', to: 'n4' });
    expect(result.edge).toEqual(reconnected);
    expect(reconnectEdge(graph, 'e1', 'n1')).toMatchObject({ ok: false, reason: 'self-loop' });
    expect(reconnectEdge(graph, 'e1', 'n1')).toMatchObject({ ok: false });
    expect(reconnectEdge(graph, 'e1', 'n3')).toMatchObject({ ok: true }); // 目标 end 合法
  });
});

describe('changeNodeType（§8.9）', () => {
  it('改为 end → 删所有出边（返回条数）；离开 end 不自动补边；非 agent 清空角色/提示词', () => {
    const graph: FlowGraph = {
      nodes: [node('n1', 'start'), node('n2', 'agent'), node('n3', 'end')],
      edges: [edge('e1', 'n1', 'n2'), edge('e2', 'n2', 'n3')],
    };
    const toEnd = changeNodeType(graph, 'n2', 'end');
    expect(toEnd.removedEdges).toBe(1);
    expect(toEnd.graph.edges.map((entry) => entry.id)).toEqual(['e1']);
    const converted = toEnd.graph.nodes.find((entry) => entry.id === 'n2')!;
    expect(converted.type).toBe('end');
    expect(converted.roles).toEqual([]);
    expect(converted.prompt).toBe('');
    const away = changeNodeType(toEnd.graph, 'n3', 'agent');
    expect(away.removedEdges).toBe(0);
    expect(away.graph.edges.map((entry) => entry.id)).toEqual(['e1']); // 不自动补边
    // 改类型不自动补角色/提示词（校验会提示 role-empty / prompt-empty）
    expect(away.graph.nodes.find((entry) => entry.id === 'n3')!.roles).toEqual([]);
    expect(away.graph.nodes.find((entry) => entry.id === 'n3')!.prompt).toBe('');
  });
});

describe('撤销历史（§8.14：快照栈、容量 50）', () => {
  it('record / undo / redo 往返，快照深拷贝隔离', () => {
    let history = createHistory();
    let current = chain();
    history = recordHistory(history, current); // 快照 A（2 条边）
    current.edges.push(edge('e9', 'n1', 'n2', { branchKey: 'pass', isDefault: false, description: 'x' }));
    history = recordHistory(history, current); // 快照 B（3 条边）
    expect(history.past).toHaveLength(2);
    // 快照隔离：改当前图不影响历史
    current.nodes[0]!.title = '改了标题';
    const undone = undoHistory(history, current)!;
    expect(undone.graph.nodes[0]!.title).toBe('n1');
    expect(undone.graph.edges).toHaveLength(3); // 回到快照 B
    const undone2 = undoHistory(undone.history, undone.graph)!;
    expect(undone2.graph.edges).toHaveLength(2); // 再到快照 A
    expect(undoHistory(undone2.history, undone2.graph)).toBeNull();
    const redone = redoHistory(undone2.history, undone2.graph)!;
    expect(redone.graph.edges).toHaveLength(3);
    expect(redoHistory(redone.history, redone.graph)!.graph.edges).toHaveLength(3);
    // 新的编辑清空 redo
    const fresh = recordHistory(undone2.history, undone2.graph);
    expect(fresh.future).toEqual([]);
  });

  it('容量 50：连续 55 次记录只保留最近 50 条（最旧的被丢弃）', () => {
    let history = createHistory();
    let current = chain();
    for (let index = 0; index < 55; index += 1) {
      history = recordHistory(history, current);
      current = { nodes: current.nodes, edges: [...current.edges] };
    }
    expect(history.past).toHaveLength(FLOW_HISTORY_LIMIT);
  });
});

describe('分支键格式镜像（M28-5 补齐）：中文 / 空格 / 超长一律拒绝', () => {
  function branching(): FlowGraph {
    return {
      nodes: [node('n1', 'start'), node('n2', 'agent'), node('n3', 'agent'), node('n4', 'agent')],
      edges: [
        edge('e1', 'n1', 'n2'),
        edge('e2', 'n1', 'n3', { branchKey: 'pass', isDefault: false }),
        edge('e3', 'n1', 'n4', { branchKey: 'fail', isDefault: false }),
      ],
    };
  }

  it('setEdgeBranchKey：中文 key / 含空格 / 超长（>24）都被拒并给格式文案；合法键通过', () => {
    const graph = branching();
    for (const key of ['中文键', 'has space', 'a'.repeat(25), 'emoji😀']) {
      const rejected = setEdgeBranchKey(graph, 'e2', key);
      expect(rejected, key).toMatchObject({ ok: false, message: '分支键只能用字母、数字、下划线或短横线（1–24 字符）' });
    }
    const ok = setEdgeBranchKey(graph, 'e2', 'a_b-9');
    expect(ok.ok).toBe(true);
    if (!ok.ok) throw new Error('unreachable');
    expect(ok.graph.edges.find((entry) => entry.id === 'e2')!.branchKey).toBe('a_b-9');
  });

  it('setEdgeDefault：原默认边的 label 合法才留作键；中文 / 超长 label 回退 fail / branch-N', () => {
    // label 合法（retry）→ 保留为分支键（既有行为，显式钉住）
    const validLabel: FlowGraph = {
      nodes: [node('n1', 'start'), node('n2', 'agent'), node('n3', 'agent')],
      edges: [edge('e1', 'n1', 'n2', { label: 'retry' }), edge('e2', 'n1', 'n3', { branchKey: 'pass', isDefault: false })],
    };
    expect(setEdgeDefault(validLabel, 'e2').edges.find((entry) => entry.id === 'e1')!.branchKey).toBe('retry');

    // 中文 label（「重试」）不能当键：fail 未占用 → 回退 fail
    const chineseLabel: FlowGraph = {
      nodes: [node('n1', 'start'), node('n2', 'agent'), node('n3', 'agent')],
      edges: [edge('e1', 'n1', 'n2', { label: '重试' }), edge('e2', 'n1', 'n3', { branchKey: 'pass', isDefault: false })],
    };
    const chinese = setEdgeDefault(chineseLabel, 'e2').edges.find((entry) => entry.id === 'e1')!;
    expect(chinese).toMatchObject({ branchKey: 'fail', isDefault: false });

    // fail 已被占用 → branch-3；label 本身不合法（含空格）
    const occupied: FlowGraph = {
      nodes: [node('n1', 'start'), node('n2', 'agent'), node('n3', 'agent'), node('n4', 'agent')],
      edges: [
        edge('e1', 'n1', 'n2', { label: 'two words' }),
        edge('e2', 'n1', 'n3', { branchKey: 'pass', isDefault: false }),
        edge('e3', 'n1', 'n4', { branchKey: 'fail', isDefault: false }),
      ],
    };
    expect(setEdgeDefault(occupied, 'e2').edges.find((entry) => entry.id === 'e1')!.branchKey).toBe('branch-3');

    // 超长（25 字符）label 同样回退
    const tooLong: FlowGraph = {
      nodes: [node('n1', 'start'), node('n2', 'agent'), node('n3', 'agent')],
      edges: [edge('e1', 'n1', 'n2', { label: 'a'.repeat(25) }), edge('e2', 'n1', 'n3', { branchKey: 'pass', isDefault: false })],
    };
    expect(setEdgeDefault(tooLong, 'e2').edges.find((entry) => entry.id === 'e1')!.branchKey).toBe('fail');

    // 任何情况下都不会造出非法 branchKey（同源每条边都满足格式）
    for (const graph of [validLabel, chineseLabel, occupied, tooLong]) {
      for (const entry of setEdgeDefault(graph, 'e2').edges) {
        expect(entry.branchKey).toMatch(/^[A-Za-z0-9_-]{1,24}$/);
      }
    }
  });
});

describe('确定性（同一输入两次结果一致）', () => {
  it('connectNodes / reconnectEdge 返回的图与入参不共享引用（改结果不影响源图）', () => {
    const graph = fan();
    const before = JSON.stringify(graph);
    const connected = connectNodes(graph, 'n2', 'n4');
    if (!connected.ok) throw new Error('unreachable');
    connected.graph.nodes[1]!.title = '改标题';
    connected.graph.edges[connected.graph.edges.length - 1]!.branchKey = 'changed';
    expect(JSON.stringify(graph)).toBe(before);
    // 源图的变化也不会回流到结果（结果在返回时已快照）
    graph.nodes[1]!.title = '源图改标题';
    expect(connected.graph.nodes[1]!.title).not.toBe('源图改标题');

    const reconnected = reconnectEdge(graph, 'e1', 'n3');
    if (!reconnected.ok) throw new Error('unreachable');
    reconnected.graph.nodes[2]!.prompt = '改提示词';
    expect(graph.nodes[2]!.prompt).toBe('');
  });

  it('connectNodes / autoLayout 结果稳定（面板添加与拖拽走同一函数 → 同构）', () => {
    const graph: FlowGraph = { nodes: [node('n1', 'start'), node('n2', 'agent')], edges: [] };
    const a = connectNodes(graph, 'n1', 'n2');
    const b = connectNodes(graph, 'n1', 'n2');
    expect(a).toEqual(b);
    const la = autoLayout(graph);
    const lb = autoLayout(graph);
    expect(la).toEqual(lb);
  });
});

// 出口端口几何（M28 用户反馈：多个出口在右边缘竖排，挑着连）
describe('出口端口：竖排几何与端口↔分支的对应', () => {
  const anchorNode = (): FlowNode => node('n1', 'agent', { title: '代码开发' });

  it('端口数 = 出边数 + 1（判断节点多一个「添加出口」）；开始 / Agent 恰 1 条、end 无端口', () => {
    // 判断节点：唯一能加出口的节点
    expect(outletPortCount(node('n7', 'decision'), 0)).toBe(1);
    expect(outletPortCount(node('n7', 'decision'), 3)).toBe(4);
    expect(outletPortCount(node('n9', 'end'), 0)).toBe(0);
    // 开始节点：还没有出口时给一枚（用来连第一条）；有了出口就不再给「添加出口」（v1.14.5）
    expect(outletPortCount(node('n8', 'start'), 0)).toBe(1);
    expect(outletPortCount(node('n8', 'start'), 1)).toBe(1);
    expect(outletPortCount(node('n8', 'start'), 2)).toBe(2); // 脏图：端口只按现有出边显示，报告交给校验
    // Agent 节点同口径（v1.14.7）：恰 1 条默认出口，没有「添加出口」端口
    expect(outletPortCount(anchorNode(), 0)).toBe(1);
    expect(outletPortCount(anchorNode(), 1)).toBe(1);
    expect(outletPortCount(anchorNode(), 3)).toBe(3); // 脏图同上
  });

  it('端口以节点竖直中线对称分布，间距 = OUTLET_PORT_GAP', () => {
    expect(outletPortOffset(0, 1)).toBe(NODE_HEIGHT / 2);
    const offsets = [0, 1, 2].map((index) => outletPortOffset(index, 3));
    expect(offsets[1]! - offsets[0]!).toBe(OUTLET_PORT_GAP);
    expect(offsets[2]! - offsets[1]!).toBe(OUTLET_PORT_GAP);
    // 中线对称
    expect(offsets[0]! + offsets[2]!).toBeCloseTo(NODE_HEIGHT, 6);
  });

  it('端口锚点贴在节点右边缘，y 随端口序号变化', () => {
    const target = anchorNode();
    const first = nodeOutletPortAnchor(target, 0, 3);
    const last = nodeOutletPortAnchor(target, 2, 3);
    expect(first.x).toBe(target.position.x + NODE_WIDTH);
    expect(last.x).toBe(first.x);
    expect(last.y - first.y).toBe(OUTLET_PORT_GAP * 2);
  });

  it('出边按 graph.edges 顺序分组（端口从上到下的顺序就是它）', () => {
    const graph: FlowGraph = {
      nodes: [node('n1', 'agent'), node('n2', 'end'), node('n3', 'end')],
      edges: [
        { id: 'e1', from: 'n1', to: 'n2', branchKey: 'default', isDefault: true },
        { id: 'e2', from: 'n1', to: 'n3', branchKey: 'pass' },
        { id: 'e3', from: 'n3', to: 'n2', branchKey: 'late' },
      ],
    };
    const byNode = outletEdgesByNode(graph);
    expect((byNode.get('n1') ?? []).map((edge) => edge.id)).toEqual(['e1', 'e2']);
    expect((byNode.get('n3') ?? []).map((edge) => edge.id)).toEqual(['e3']);
    expect(outletEdges(graph, 'n1').map((edge) => edge.branchKey)).toEqual(['default', 'pass']);
  });

  it('edgeGeometry 可用显式起点：线从各自的端口出发，而不是永远从节点中线', () => {
    const graph: FlowGraph = {
      nodes: [node('n1', 'agent'), node('n2', 'end')],
      edges: [{ id: 'e1', from: 'n1', to: 'n2', branchKey: 'default', isDefault: true }],
    };
    const from = graph.nodes[0]!;
    const to = graph.nodes[1]!;
    const centered = edgeGeometry(from, to);
    const port = edgeGeometry(from, to, nodeOutletPortAnchor(from, 0, 3));
    expect(centered.y1).toBe(from.position.y + NODE_HEIGHT / 2);
    expect(port.y1).toBe(outletPortOffset(0, 3) + from.position.y);
    expect(port.y1).not.toBe(centered.y1);
  });
});

// 右键菜单的复制 / 粘贴（v1.14.4）：整组复制、id 重生成、跨出去的连线不带走
describe('右键菜单：复制 / 粘贴', () => {
  const sample = (): FlowGraph => ({
    nodes: [
      node('n1', 'start', { title: '开始' }),
      node('n2', 'agent', { title: '代码开发', position: { x: 300, y: 0 } }),
      node('n3', 'end', { title: '结束', position: { x: 600, y: 0 } }),
    ],
    edges: [
      { id: 'e1', from: 'n1', to: 'n2', branchKey: 'default', isDefault: true },
      { id: 'e2', from: 'n2', to: 'n3', branchKey: 'pass', label: '通过', description: '测试通过', isDefault: true },
    ],
  });

  it('copyNodes：只带两端都在集合内的边（跨出去的连线不复制）', () => {
    const copied = copyNodes(sample(), ['n2']);
    expect(copied.nodes.map((entry) => entry.id)).toEqual(['n2']);
    expect(copied.edges).toEqual([]);
    const both = copyNodes(sample(), ['n2', 'n3']);
    expect(both.nodes.map((entry) => entry.id)).toEqual(['n2', 'n3']);
    expect(both.edges.map((edge) => edge.id)).toEqual(['e2']);
  });

  it('copyNodes：深拷贝，不与原图共享引用', () => {
    const graph = sample();
    const copied = copyNodes(graph, ['n2']);
    copied.nodes[0]!.title = '改了副本';
    expect(graph.nodes[1]!.title).toBe('代码开发');
  });

  it('pasteNodes：id 重生成、保留分支键/说明/默认标记、相对排布不变', () => {
    const graph = sample();
    const copied = copyNodes(graph, ['n2', 'n3']);
    const pasted = pasteNodes(graph, copied, { x: 1000, y: 600 });
    if (!pasted.ok) throw new Error('unreachable');
    const [first, second] = pasted.nodes;
    expect(pasted.nodes.map((entry) => entry.id)).not.toContain('n2');
    expect(pasted.graph.nodes.length).toBe(5);
    // 相对位移保持不变（整组平移）
    expect(second!.position.x - first!.position.x).toBe(300);
    // 内部边恢复：id 重生成、端点指向新节点、分支键与说明原样
    const restored = pasted.graph.edges[pasted.graph.edges.length - 1]!;
    expect(restored.id).not.toBe('e2');
    expect(restored.from).toBe(first!.id);
    expect(restored.to).toBe(second!.id);
    expect(restored.branchKey).toBe('pass');
    expect(restored.description).toBe('测试通过');
    expect(restored.isDefault).toBe(true);
  });

  it('pasteNodes：已有 start 时粘贴 start → start-exists；剪贴板空 → empty；超限 → too-large', () => {
    const graph = sample();
    const onlyStart = copyNodes(graph, ['n1']);
    const dupStart = pasteNodes(graph, onlyStart, { x: 10, y: 10 });
    expect(dupStart.ok).toBe(false);
    if (!dupStart.ok) expect(dupStart.code).toBe('start-exists');

    const empty = pasteNodes(graph, { nodes: [], edges: [] }, { x: 10, y: 10 });
    expect(empty.ok).toBe(false);
    if (!empty.ok) expect(empty.code).toBe('empty');

    const big = copyNodes(graph, ['n2', 'n3']);
    const full: FlowGraph = {
      nodes: Array.from({ length: FLOW_NODE_LIMIT - 1 }, (_, index) => node(`n${index + 1}`, 'agent')),
      edges: [],
    };
    const over = pasteNodes(full, big, { x: 0, y: 0 });
    expect(over.ok).toBe(false);
    if (!over.ok) expect(over.code).toBe('too-large');
  });

  it('pasteNodes：落点越界时整组推回世界层内', () => {
    const graph = sample();
    const copied = copyNodes(graph, ['n2', 'n3']);
    const pasted = pasteNodes(graph, copied, { x: 99999, y: 99999 });
    if (!pasted.ok) throw new Error('unreachable');
    for (const entry of pasted.nodes) {
      expect(entry.position.x).toBeGreaterThanOrEqual(0);
      expect(entry.position.y).toBeGreaterThanOrEqual(0);
      expect(entry.position.x + NODE_WIDTH).toBeLessThanOrEqual(WORLD_WIDTH);
      expect(entry.position.y + NODE_HEIGHT).toBeLessThanOrEqual(WORLD_HEIGHT);
    }
  });
});