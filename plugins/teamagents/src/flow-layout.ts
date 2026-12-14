// 流程自动布局（§37.4，纯函数）：从 start 出发 BFS 首次到达定层，回边不参与分层；
// 同层按图内数组顺序纵向排列。同一张图两次布局结果完全一致（无随机、无时间依赖），
// 画布「自动布局」按钮与 teamagents_flow 的 layout 动作共用这一份实现。
import type { FlowGraph } from './db.js';

/** 与既有画布坐标量级一致（§37.4） */
export const LAYOUT_ORIGIN_X = 60;
export const LAYOUT_ORIGIN_Y = 140;
export const LAYOUT_COLUMN_GAP = 250;
export const LAYOUT_ROW_GAP = 140;

export interface LayoutPosition {
  x: number;
  y: number;
}

/**
 * 计算每个节点的坐标：`x = 60 + 250×层`、`y = 140 + 140×层内序`。
 * - 从 `start` BFS：首次到达即定层，**已在层表里的节点不重定层**（回边 / 汇合边因此不推层）；
 * - 从 start 不可达的节点（坏图 / 孤岛）排到「最深可达层 + 1」，每个节点单独一行；
 * - 节点顺序完全按 `graph.nodes` 数组，保证确定性（不排序、不依赖 Map 迭代顺序以外的因素）。
 */
export function layoutPositions(graph: FlowGraph): Map<string, LayoutPosition> {
  const depth = new Map<string, number>();
  const start = graph.nodes.find((node) => node.type === 'start');
  if (start !== undefined) {
    depth.set(start.id, 0);
    const queue: string[] = [start.id];
    while (queue.length > 0) {
      const id = queue.shift()!;
      const base = depth.get(id)!;
      for (const edge of graph.edges) {
        if (edge.from !== id) continue;
        if (depth.has(edge.to)) continue;
        depth.set(edge.to, base + 1);
        queue.push(edge.to);
      }
    }
  }
  let deepest = 0;
  for (const value of depth.values()) deepest = Math.max(deepest, value);
  for (const node of graph.nodes) {
    if (depth.has(node.id)) continue;
    depth.set(node.id, deepest + 1);
  }
  const rows = new Map<number, number>();
  const positions = new Map<string, LayoutPosition>();
  for (const node of graph.nodes) {
    const layer = depth.get(node.id)!;
    // 孤岛每个节点独占一行：层内序从已用行数起算，避免与可达节点叠在同一格
    const row = rows.get(layer) ?? 0;
    rows.set(layer, row + 1);
    positions.set(node.id, {
      x: LAYOUT_ORIGIN_X + layer * LAYOUT_COLUMN_GAP,
      y: LAYOUT_ORIGIN_Y + row * LAYOUT_ROW_GAP,
    });
  }
  return positions;
}

/** 返回**新图**（不改入参）：按布局结果重写每个节点的 position */
export function layoutGraph(graph: FlowGraph): FlowGraph {
  const positions = layoutPositions(graph);
  return {
    nodes: graph.nodes.map((node) => ({ ...node, position: { ...(positions.get(node.id) ?? node.position) } })),
    edges: graph.edges.map((edge) => ({ ...edge })),
  };
}
