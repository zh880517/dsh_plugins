// 自动布局守门（v1.14 / M28 / flow-dev-plan §8.16）：
// BFS 分层、列内顺序、坐标公式、环上未访问节点追加 maxDepth+1 列、确定性、只改 position。
import { describe, expect, it } from 'vitest';
import type { FlowEdge, FlowGraph, FlowNode } from '../../plugins/teamagents/src/db.js';
import {
  LAYOUT_COLUMN_WIDTH,
  LAYOUT_ROW_HEIGHT,
  LAYOUT_X0,
  LAYOUT_Y0,
  autoLayout,
} from '../../plugins/teamagents/src/ui/flow-logic.js';

function node(id: string, type: FlowNode['type'], extra: Partial<FlowNode> = {}): FlowNode {
  return {
    id,
    type,
    title: extra.title ?? id,
    prompt: extra.prompt ?? (type === 'agent' || type === 'decision' ? '做这一步' : ''),
    roles: extra.roles ?? (type === 'agent' ? [{ roleId: 'role-a', keepSession: false }] : []),
    position: extra.position ?? { x: 999, y: 999 },
  };
}

function edge(id: string, from: string, to: string, extra: Partial<FlowEdge> = {}): FlowEdge {
  return { id, from, to, branchKey: extra.branchKey ?? 'default', isDefault: extra.isDefault ?? true, ...extra };
}

function positionOf(graph: FlowGraph, id: string): { x: number; y: number } {
  return graph.nodes.find((entry) => entry.id === id)!.position;
}

function xOf(depth: number): number {
  return LAYOUT_X0 + depth * LAYOUT_COLUMN_WIDTH;
}

describe('BFS 分层与坐标公式', () => {
  it('start → agent → end 三层：x 按 depth、y 从 40 起', () => {
    const graph: FlowGraph = {
      nodes: [node('n1', 'start'), node('n2', 'agent'), node('n3', 'end')],
      edges: [edge('e1', 'n1', 'n2'), edge('e2', 'n2', 'n3')],
    };
    const laid = autoLayout(graph);
    expect(positionOf(laid, 'n1')).toEqual({ x: xOf(0), y: LAYOUT_Y0 });
    expect(positionOf(laid, 'n2')).toEqual({ x: xOf(1), y: LAYOUT_Y0 });
    expect(positionOf(laid, 'n3')).toEqual({ x: xOf(2), y: LAYOUT_Y0 });
    expect(LAYOUT_X0).toBe(40);
    expect(LAYOUT_ROW_HEIGHT).toBe(110);
  });

  it('同层多节点按 nodes 顺序纵向排（y = 40 + i*110）', () => {
    const graph: FlowGraph = {
      nodes: [node('n1', 'start'), node('n2', 'agent'), node('n3', 'agent'), node('n4', 'end')],
      edges: [
        edge('e1', 'n1', 'n2'),
        edge('e2', 'n1', 'n3', { branchKey: 'pass', isDefault: false, description: '分支' }),
        edge('e3', 'n2', 'n4'),
        edge('e4', 'n3', 'n4'),
      ],
    };
    const laid = autoLayout(graph);
    expect(positionOf(laid, 'n2')).toEqual({ x: xOf(1), y: LAYOUT_Y0 });
    expect(positionOf(laid, 'n3')).toEqual({ x: xOf(1), y: LAYOUT_Y0 + LAYOUT_ROW_HEIGHT });
    expect(positionOf(laid, 'n4')).toEqual({ x: xOf(2), y: LAYOUT_Y0 });
  });

  it('深链每层递增 260px', () => {
    const nodes: FlowNode[] = [node('n0', 'start')];
    const edges: FlowEdge[] = [];
    for (let index = 1; index <= 4; index += 1) {
      nodes.push(node(`n${index}`, index === 4 ? 'end' : 'agent'));
      edges.push(edge(`e${index}`, `n${index - 1}`, `n${index}`));
    }
    const laid = autoLayout({ nodes, edges });
    for (let index = 0; index <= 4; index += 1) {
      expect(positionOf(laid, `n${index}`).x).toBe(xOf(index));
    }
  });
});

describe('环与不可达节点', () => {
  it('环上的节点只走一次；未被 BFS 访问的节点追加到 maxDepth+1 列', () => {
    const graph: FlowGraph = {
      nodes: [node('n1', 'start'), node('n2', 'agent'), node('n3', 'end'), node('n4', 'agent'), node('n5', 'agent')],
      edges: [
        edge('e1', 'n1', 'n2'),
        edge('e2', 'n2', 'n3'),
        // 环：n2 ↔ n4（两者都能被 BFS 到达，环不丢节点）
        edge('e3', 'n2', 'n4', { branchKey: 'pass', isDefault: false, description: '重试' }),
        edge('e4', 'n4', 'n2', { branchKey: 'pass', isDefault: false, description: '回' }),
        // n5 完全孤立（不可达）→ 追加到 maxDepth+1 = 3
      ],
    };
    const laid = autoLayout(graph);
    expect(laid.nodes).toHaveLength(5);
    expect(positionOf(laid, 'n2').x).toBe(xOf(1));
    expect(positionOf(laid, 'n4').x).toBe(xOf(2));
    expect(positionOf(laid, 'n5').x).toBe(xOf(3));
    expect(positionOf(laid, 'n5').y).toBe(LAYOUT_Y0);
  });

  it('无开始节点：所有节点落到第 1 列（fallback），不丢节点', () => {
    const graph: FlowGraph = {
      nodes: [node('n1', 'agent'), node('n2', 'agent')],
      edges: [],
    };
    const laid = autoLayout(graph);
    expect(laid.nodes.map((entry) => entry.position.x)).toEqual([xOf(1), xOf(1)]);
    expect(laid.nodes.map((entry) => entry.position.y)).toEqual([LAYOUT_Y0, LAYOUT_Y0 + LAYOUT_ROW_HEIGHT]);
  });
});

describe('确定性与不变量', () => {
  it('同一图两次布局结果逐字段相同（确定性）', () => {
    const graph: FlowGraph = {
      nodes: [node('n1', 'start'), node('n2', 'agent'), node('n3', 'agent'), node('n4', 'end')],
      edges: [
        edge('e1', 'n1', 'n2'),
        edge('e2', 'n1', 'n3', { branchKey: 'pass', isDefault: false, description: '分支' }),
        edge('e3', 'n2', 'n4'),
        edge('e4', 'n3', 'n4'),
      ],
    };
    expect(autoLayout(graph)).toEqual(autoLayout(graph));
  });

  it('只改 position：节点/边数量与内容不变、原图不被修改', () => {
    const graph: FlowGraph = {
      nodes: [node('n1', 'start'), node('n2', 'agent'), node('n3', 'end')],
      edges: [edge('e1', 'n1', 'n2'), edge('e2', 'n2', 'n3')],
    };
    const before = JSON.stringify(graph);
    const laid = autoLayout(graph);
    expect(JSON.stringify(graph)).toBe(before); // 纯函数：不改入参
    expect(laid.nodes.map((entry) => entry.id)).toEqual(graph.nodes.map((entry) => entry.id));
    expect(laid.edges).toEqual(graph.edges);
    expect(laid.nodes.map((entry) => entry.title)).toEqual(graph.nodes.map((entry) => entry.title));
    // 原坐标仍是哨兵值（确认没有被就地改写）
    expect(graph.nodes.map((entry) => entry.position.x)).toEqual([999, 999, 999]);
  });
});
