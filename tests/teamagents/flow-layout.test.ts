// 流程自动布局守门（§37.4）：分层、回边不推层、孤岛垫底、确定性、不改入参。
import { describe, expect, it } from 'vitest';
import type { FlowEdge, FlowGraph, FlowNode } from '../../plugins/teamagents/src/db.js';
import { LAYOUT_COLUMN_GAP, LAYOUT_ORIGIN_X, LAYOUT_ORIGIN_Y, LAYOUT_ROW_GAP, layoutGraph, layoutPositions } from '../../plugins/teamagents/src/flow-layout.js';

function node(id: string, type: FlowNode['type']): FlowNode {
  return { id, type, title: id, prompt: type === 'agent' || type === 'decision' ? 'p' : '', roles: [], position: { x: -1, y: -1 } };
}

function edge(id: string, from: string, to: string, isDefault = true): FlowEdge {
  return { id, from, to, branchKey: isDefault ? 'default' : `k-${id}`, isDefault };
}

describe('layoutPositions', () => {
  it('线性链按层递增，层 0 在原点', () => {
    const graph: FlowGraph = {
      nodes: [node('s', 'start'), node('a', 'agent'), node('b', 'agent'), node('e', 'end')],
      edges: [edge('1', 's', 'a'), edge('2', 'a', 'b'), edge('3', 'b', 'e')],
    };
    const positions = layoutPositions(graph);
    expect(positions.get('s')).toEqual({ x: LAYOUT_ORIGIN_X, y: LAYOUT_ORIGIN_Y });
    expect(positions.get('a')!.x).toBe(LAYOUT_ORIGIN_X + LAYOUT_COLUMN_GAP);
    expect(positions.get('b')!.x).toBe(LAYOUT_ORIGIN_X + LAYOUT_COLUMN_GAP * 2);
    expect(positions.get('e')!.x).toBe(LAYOUT_ORIGIN_X + LAYOUT_COLUMN_GAP * 3);
  });

  it('回边不推层（连回上游的边不改变目标层）', () => {
    const graph: FlowGraph = {
      nodes: [node('s', 'start'), node('d', 'agent'), node('c', 'decision'), node('e', 'end')],
      edges: [edge('1', 's', 'd'), edge('2', 'd', 'c'), edge('3', 'c', 'e'), edge('4', 'c', 'd', false)],
    };
    const positions = layoutPositions(graph);
    expect(positions.get('d')!.x).toBe(LAYOUT_ORIGIN_X + LAYOUT_COLUMN_GAP);
    expect(positions.get('c')!.x).toBe(LAYOUT_ORIGIN_X + LAYOUT_COLUMN_GAP * 2);
    expect(positions.get('e')!.x).toBe(LAYOUT_ORIGIN_X + LAYOUT_COLUMN_GAP * 3);
  });

  it('同层多个节点纵向排开（行距）', () => {
    const graph: FlowGraph = {
      nodes: [node('s', 'start'), node('a', 'agent'), node('b', 'agent'), node('e', 'end')],
      edges: [edge('1', 's', 'a'), edge('2', 's', 'b', false), edge('3', 'a', 'e'), edge('4', 'b', 'e', false)],
    };
    const positions = layoutPositions(graph);
    expect(positions.get('a')!.y).toBe(LAYOUT_ORIGIN_Y);
    expect(positions.get('b')!.y).toBe(LAYOUT_ORIGIN_Y + LAYOUT_ROW_GAP);
  });

  it('从 start 不可达的节点垫到最深可达层的下一层', () => {
    const graph: FlowGraph = {
      nodes: [node('s', 'start'), node('e', 'end'), node('island', 'agent')],
      edges: [edge('1', 's', 'e')],
    };
    const positions = layoutPositions(graph);
    expect(positions.get('island')!.x).toBe(LAYOUT_ORIGIN_X + LAYOUT_COLUMN_GAP * 2);
  });
});

describe('layoutGraph', () => {
  it('返回新图并重写全部坐标，入参不变', () => {
    const graph: FlowGraph = {
      nodes: [node('s', 'start'), node('e', 'end')],
      edges: [edge('1', 's', 'e')],
    };
    const before = JSON.stringify(graph);
    const laid = layoutGraph(graph);
    expect(JSON.stringify(graph)).toBe(before);
    expect(laid.nodes.find((entry) => entry.id === 's')!.position).toEqual({ x: LAYOUT_ORIGIN_X, y: LAYOUT_ORIGIN_Y });
    expect(laid).not.toBe(graph);
  });

  it('确定性：同一张图两次布局逐字节相同', () => {
    const graph: FlowGraph = {
      nodes: [node('s', 'start'), node('a', 'agent'), node('c', 'decision'), node('e', 'end')],
      edges: [edge('1', 's', 'a'), edge('2', 'a', 'c'), edge('3', 'c', 'e'), edge('4', 'c', 'a', false)],
    };
    expect(JSON.stringify(layoutGraph(graph))).toBe(JSON.stringify(layoutGraph(graph)));
  });
});
