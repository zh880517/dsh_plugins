// 流程结构编辑的**纯变换**（§37 / D91）：读当前图 → 变换 → 交回整图，由调用方校验并写回。
// 设计约束（不可违反）：
// - 每个 op 的产出都**保持图合法**（拼接插删、默认出口转移、多出口的非默认边必须有说明），
//   所以调用方的 validateFlowGraph 只作兜底，正常路径不会失败；
// - 不读库、不写库、不碰时间与随机（id 由注入的 FlowIdGen 产生），可在单测里逐字节断言；
// - 拒绝一律抛 FlowOpReject（summary + hint），由工具层补第三段（图状态）成三段式。
import type { FlowEdge, FlowGraph, FlowNode, FlowNodeRole, FlowNodeType } from './db.js';
import {
  FLOW_MAX_PARALLEL_DEFAULT,
  FLOW_MAX_PARALLEL_MAX,
  FLOW_MAX_PARALLEL_MIN,
  isValidFlowMaxParallel,
} from './validation.js';

/** 节点/边 id 生成器（Host 注入 `n_<8hex>` / `e_<8hex>`；测试注入计数器） */
export interface FlowIdGen {
  nodeId(): string;
  edgeId(): string;
}

/** op 拒绝（三段式的第一、二段；第三段由图状态补齐） */
export class FlowOpReject extends Error {
  constructor(
    readonly summary: string,
    readonly hint: string,
  ) {
    super(summary);
    this.name = 'FlowOpReject';
  }
}

const NODE_TITLE: Record<FlowNodeType, string> = {
  start: '开始',
  end: '结束',
  agent: 'Agent 节点',
  decision: '判断节点',
};

/** 可新增的节点类型：`end` 由 create 建、多 end 需整图 PUT（v1.15 不开放 op 建 end） */
export type AddableNodeType = 'agent' | 'decision';

function cloneNode(node: FlowNode): FlowNode {
  return { ...node, roles: node.roles.map((role) => ({ ...role })), position: { ...node.position } };
}

function cloneEdge(edge: FlowEdge): FlowEdge {
  return { ...edge };
}

function cloneGraph(graph: FlowGraph): FlowGraph {
  return { nodes: graph.nodes.map(cloneNode), edges: graph.edges.map(cloneEdge) };
}

function requireNode(graph: FlowGraph, id: string, field: string): FlowNode {
  const node = graph.nodes.find((entry) => entry.id === id);
  if (node === undefined) {
    throw new FlowOpReject(
      `${field} 指向的节点「${id}」不存在。`,
      '先 action:get 取当前节点 id（形如 n_1a2b3c4d），不要用标题或序号当 id。',
    );
  }
  return node;
}

function requireEdge(graph: FlowGraph, id: string): FlowEdge {
  const edge = graph.edges.find((entry) => entry.id === id);
  if (edge === undefined) {
    throw new FlowOpReject(
      `边「${id}」不存在。`,
      '先 action:get 取当前边 id（形如 e_1a2b3c4d）；节点出口的 id 在 nodes[].exits 里。',
    );
  }
  return edge;
}

function outEdges(graph: FlowGraph, nodeId: string): FlowEdge[] {
  return graph.edges.filter((edge) => edge.from === nodeId);
}

function defaultEdgeOf(graph: FlowGraph, nodeId: string): FlowEdge | undefined {
  return outEdges(graph, nodeId).find((edge) => edge.isDefault === true);
}

function freshId(taken: ReadonlySet<string>, gen: () => string, what: string): string {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const id = gen();
    if (!taken.has(id)) return id;
  }
  throw new FlowOpReject(`${what} id 连续 100 次与既有 id 撞号。`, '重试一次；若仍失败说明 id 生成器异常。');
}

/** 默认出口转移时给被降级的旧默认边挑一个不撞车的键（不撞同源既有键） */
function uniqueBranchKey(taken: Set<string>, base: string): string {
  if (!taken.has(base)) return base;
  for (let index = 2; index < 1000; index += 1) {
    const key = `${base}-${index}`;
    if (!taken.has(key)) return key;
  }
  throw new FlowOpReject('无法为被降级的默认出口生成唯一分支键。', '手动传一个唯一的 branchKey 再试。');
}

function nodeIdSet(graph: FlowGraph): Set<string> {
  return new Set(graph.nodes.map((node) => node.id));
}

function edgeIdSet(graph: FlowGraph): Set<string> {
  return new Set(graph.edges.map((edge) => edge.id));
}

/** 标题缺省值：按类型（校验不查标题，但画布与状态条会显示，空标题很难看） */
function titleOf(type: FlowNodeType, title: string | undefined): string {
  const trimmed = title?.trim() ?? '';
  return trimmed === '' ? NODE_TITLE[type] : trimmed;
}

/** agent 节点的角色绑定：roleIds 不能为空；keepSession 缺省 false（与画布新建一致） */
function rolesOf(input: { roleIds?: readonly string[]; keepSession?: boolean }): FlowNodeRole[] {
  const roleIds = input.roleIds ?? [];
  if (roleIds.length === 0) {
    throw new FlowOpReject(
      'agent 节点至少要绑 1 个角色。',
      '传 roleIds（先 teamagents_role {action:"list"} 取启用角色的 id）；只想做判断点就用 type:"decision"。',
    );
  }
  const seen = new Set<string>();
  const roles: FlowNodeRole[] = [];
  for (const roleId of roleIds) {
    const id = roleId.trim();
    if (id === '') {
      throw new FlowOpReject('roleIds 里有空串。', 'roleIds 只放角色 id（role-<uuid>），不要放名字或空值。');
    }
    if (seen.has(id)) continue;
    seen.add(id);
    roles.push({ roleId: id, keepSession: input.keepSession === true });
  }
  return roles;
}

/** 判断节点/agent 的提示词：校验要求非空；空串在这里就拒绝，错误更早更准 */
function promptOf(node: FlowNode, prompt: string | undefined): string {
  if (prompt === undefined) return node.prompt;
  const trimmed = prompt.trim();
  if (trimmed === '' && node.type !== 'start' && node.type !== 'end') {
    throw new FlowOpReject(
      `节点「${node.title}」的提示词不能为空。`,
      'agent/decision 节点必须有提示词（进入节点时注入角色）；删掉该节点请用 action:remove-node。',
    );
  }
  return prompt;
}

/** 节点并发上限（v1.16 / W3）：只接受 1..20 的整数；未提供时返回 undefined（引擎按缺省 2） */
function maxParallelOf(value: number | undefined): number | undefined {
  if (value === undefined) return undefined;
  if (!isValidFlowMaxParallel(value)) {
    throw new FlowOpReject(
      `maxParallel 不合法（收到 ${JSON.stringify(value)}；必须是 ${FLOW_MAX_PARALLEL_MIN}..${FLOW_MAX_PARALLEL_MAX} 的整数）`,
      `maxParallel 控制同一节点同时派发的角色数，缺省 ${FLOW_MAX_PARALLEL_DEFAULT}；省略该字段或传 ${FLOW_MAX_PARALLEL_MIN}..${FLOW_MAX_PARALLEL_MAX} 的整数。`,
    );
  }
  return value;
}

// ---- add-node ------------------------------------------------------------------

export interface AddNodeInput {
  type: AddableNodeType;
  title?: string;
  prompt?: string;
  roleIds?: readonly string[];
  keepSession?: boolean;
  maxParallel?: number;
  /** 插到哪个节点之后（缺省 = 默认链末端，即当前指向 end 的那一步） */
  after?: string;
}

/**
 * 插入节点并**拼接**：把 `anchor` 的默认出口 `anchor→原目标` 拆成 `anchor→new→原目标`。
 * 新边成为 anchor 的默认出口，原边保持 id/键/说明、只把 `from` 改到新节点——图始终合法。
 */
export function addNode(
  source: FlowGraph,
  input: AddNodeInput,
  gen: FlowIdGen,
): { graph: FlowGraph; node: FlowNode } {
  if (input.type !== 'agent' && input.type !== 'decision') {
    throw new FlowOpReject(
      `add-node 只支持 agent / decision（收到「${String(input.type)}」）。`,
      'end 节点由 create 建立；需要多个结束节点时用整图 PUT（teamagents_team {graph}）。',
    );
  }
  const graph = cloneGraph(source);
  const endNode = graph.nodes.find((node) => node.type === 'end');
  const anchor =
    input.after !== undefined
      ? requireNode(graph, input.after, 'after')
      : (graph.nodes.find((node) => defaultEdgeOf(graph, node.id)?.to === endNode?.id) ??
        graph.nodes.find((node) => node.type === 'start'));
  if (anchor === undefined) {
    throw new FlowOpReject('图里没有可插入的位置。', '流程至少要有 start 与 end；图异常时用 validate 查看问题。');
  }
  if (anchor.type === 'end') {
    throw new FlowOpReject('不能插到 end 节点之后。', 'after 传上一个 agent/decision 节点 id，或省略（插在默认链末端）。');
  }
  const anchorDefault = defaultEdgeOf(graph, anchor.id);
  if (anchorDefault === undefined) {
    throw new FlowOpReject(
      `节点「${anchor.title}」没有默认出口，无法插入。`,
      '先用 add-edge 给它建一条出边并设为默认，再插节点。',
    );
  }
  if (input.type === 'decision' && (input.roleIds?.length ?? 0) > 0) {
    throw new FlowOpReject(
      '判断节点不能绑角色。',
      'decision 由 Lead 运行时按提示词选分支；要派发角色请用 type:"agent"。',
    );
  }
  const id = freshId(nodeIdSet(graph), gen.nodeId, '节点');
  const maxParallel = maxParallelOf(input.maxParallel);
  const node: FlowNode = {
    id,
    type: input.type,
    title: titleOf(input.type, input.title),
    prompt: input.prompt ?? '',
    roles: input.type === 'agent' ? rolesOf(input) : [],
    position: { x: 0, y: 0 },
    ...(maxParallel === undefined ? {} : { maxParallel }),
  };
  const edge: FlowEdge = {
    id: freshId(edgeIdSet(graph), gen.edgeId, '边'),
    from: anchor.id,
    to: node.id,
    branchKey: 'default',
    isDefault: true,
  };
  anchorDefault.from = node.id;
  graph.nodes.push(node);
  graph.edges.push(edge);
  return { graph, node };
}

// ---- update-node ---------------------------------------------------------------

export interface UpdateNodeInput {
  nodeId: string;
  title?: string;
  prompt?: string;
  roleIds?: readonly string[];
  keepSession?: boolean;
  maxParallel?: number;
}

/** 改节点：`type` 不可变（换类型 = remove-node + add-node，避免角色与边半改） */
export function updateNode(source: FlowGraph, input: UpdateNodeInput): { graph: FlowGraph; node: FlowNode } {
  const graph = cloneGraph(source);
  const node = requireNode(graph, input.nodeId, 'nodeId');
  if (input.title !== undefined) node.title = titleOf(node.type, input.title);
  if (input.prompt !== undefined) {
    if (node.type === 'start' || node.type === 'end') {
      throw new FlowOpReject(
        `${node.type} 节点不需要提示词。`,
        'start/end 的提示词恒为空；要写流程说明请写团队约定（teams.prompt）。',
      );
    }
    node.prompt = promptOf(node, input.prompt);
  }
  if (input.roleIds !== undefined) {
    if (node.type !== 'agent') {
      throw new FlowOpReject(
        `${node.type} 节点不能绑角色。`,
        '角色只属于 agent 节点；判断节点由 Lead 运行时选分支，不需要角色。',
      );
    }
    node.roles = rolesOf({ roleIds: input.roleIds, keepSession: input.keepSession });
  } else if (input.keepSession !== undefined) {
    node.roles = node.roles.map((role) => ({ roleId: role.roleId, keepSession: input.keepSession === true }));
  }
  if (input.maxParallel !== undefined) {
    const maxParallel = maxParallelOf(input.maxParallel);
    if (maxParallel !== undefined) node.maxParallel = maxParallel;
  }
  return { graph, node };
}

// ---- remove-node ---------------------------------------------------------------

/** 删节点并**拼接**：唯一入边直接改指到唯一出边的目标；start / 最后一个 end 拒绝 */
export function removeNode(source: FlowGraph, nodeId: string): { graph: FlowGraph; removed: FlowNode } {
  const graph = cloneGraph(source);
  const node = requireNode(graph, nodeId, 'nodeId');
  if (node.type === 'start') {
    throw new FlowOpReject('不能删除开始节点。', '流程必须恰有一个 start；要重画请新建流程组或用整图 PUT。');
  }
  if (node.type === 'end') {
    const ends = graph.nodes.filter((entry) => entry.type === 'end');
    if (ends.length <= 1) {
      throw new FlowOpReject('不能删除最后一个结束节点。', '流程至少要有 1 个 end；先加一个 end 再删这个。');
    }
    graph.edges = graph.edges.filter((edge) => edge.to !== node.id);
    graph.nodes = graph.nodes.filter((entry) => entry.id !== node.id);
    return { graph, removed: node };
  }
  const incoming = graph.edges.filter((edge) => edge.to === node.id);
  const outgoing = outEdges(graph, node.id);
  if (incoming.length !== 1 || outgoing.length !== 1) {
    throw new FlowOpReject(
      `节点「${node.title}」有 ${incoming.length} 条入边 / ${outgoing.length} 条出边，无法自动拼接。`,
      '先把多余的分支删掉或改接到别的节点（update-edge / remove-edge），再删它；保留一进一出才能自动续接。',
    );
  }
  const inbound = incoming[0]!;
  const outbound = outgoing[0]!;
  if (inbound.from === outbound.to) {
    throw new FlowOpReject(
      `删除「${node.title}」会让「${inbound.from}」连到自己。`,
      '先把其中一条边改接到别的节点，再删。',
    );
  }
  inbound.to = outbound.to;
  graph.edges = graph.edges.filter((edge) => edge.id !== outbound.id);
  graph.nodes = graph.nodes.filter((entry) => entry.id !== node.id);
  return { graph, removed: node };
}

// ---- add-edge ------------------------------------------------------------------

export interface AddEdgeInput {
  from: string;
  to: string;
  branchKey?: string;
  label?: string;
  description?: string;
  isDefault?: boolean;
}

/**
 * 加边：源节点还没有默认出口时，新边**自动成为默认**；否则按非默认处理，
 * 且多出口的非默认边必须带 `description`（12 条校验要求，这里提前拦住）。
 */
export function addEdge(
  source: FlowGraph,
  input: AddEdgeInput,
  gen: FlowIdGen,
): { graph: FlowGraph; edge: FlowEdge } {
  const graph = cloneGraph(source);
  const from = requireNode(graph, input.from, 'from');
  const to = requireNode(graph, input.to, 'to');
  if (from.type === 'end') {
    throw new FlowOpReject('end 节点不能有出边。', '改 from 为上游的 agent/decision 节点。');
  }
  if (to.type === 'start') {
    throw new FlowOpReject('不能连到 start 节点。', '分支只能指向 agent / decision / end 节点（回边除外：回到上游 agent 是允许的）。');
  }
  if (from.id === to.id) {
    throw new FlowOpReject('节点不能连到自己。', '改 to 为其它节点。');
  }
  const existing = outEdges(graph, from.id);
  const hasDefault = existing.some((edge) => edge.isDefault === true);
  const wantDefault = input.isDefault === true || !hasDefault;
  const description = input.description?.trim() ?? '';
  if (!wantDefault && description === '') {
    throw new FlowOpReject(
      `节点「${from.title}」已有默认出口，新边必须写分支说明。`,
      'description 写一句「什么情况走这条」（Lead 运行时靠它选分支）；或将 isDefault 设为 true 让新边接管默认出口。',
    );
  }
  const branchKey = wantDefault ? 'default' : (input.branchKey?.trim() || `branch-${existing.length + 1}`);
  if (wantDefault) {
    // 先给旧默认边改名、腾出 default 键（否则新默认边与它撞键）；改名不撞同源既有键
    const taken = new Set(existing.filter((entry) => entry.isDefault !== true).map((entry) => entry.branchKey));
    taken.add('default');
    for (const other of existing) {
      if (other.isDefault !== true) continue;
      other.isDefault = false;
      other.branchKey = uniqueBranchKey(taken, 'branch');
      taken.add(other.branchKey);
    }
  } else if (existing.some((edge) => edge.branchKey === branchKey)) {
    throw new FlowOpReject(
      `节点「${from.title}」的分支键「${branchKey}」已被占用。`,
      '换一个唯一键（如 pass / fail / rework），或省略 branchKey 让 Host 生成 branch-N。',
    );
  }
  const edge: FlowEdge = {
    id: freshId(edgeIdSet(graph), gen.edgeId, '边'),
    from: from.id,
    to: to.id,
    branchKey,
    isDefault: wantDefault,
  };
  if (input.label !== undefined && input.label.trim() !== '') edge.label = input.label.trim();
  if (description !== '') edge.description = description;
  graph.edges.push(edge);
  return { graph, edge };
}

// ---- update-edge ---------------------------------------------------------------

export interface UpdateEdgeInput {
  edgeId: string;
  branchKey?: string;
  label?: string;
  description?: string;
  isDefault?: boolean;
}

/** 改边：`isDefault:true` = **原子转移默认出口**（同时把原默认边降级并让出 default 键） */
export function updateEdge(source: FlowGraph, input: UpdateEdgeInput): { graph: FlowGraph; edge: FlowEdge } {
  const graph = cloneGraph(source);
  const edge = requireEdge(graph, input.edgeId);
  const siblings = outEdges(graph, edge.from).filter((entry) => entry.id !== edge.id);
  if (input.isDefault === true) {
    edge.branchKey = 'default';
    const taken = new Set(siblings.map((entry) => entry.branchKey));
    taken.add('default');
    for (const other of siblings) {
      if (other.isDefault !== true) continue;
      other.isDefault = false;
      taken.delete(other.branchKey);
      other.branchKey = uniqueBranchKey(taken, 'branch');
      taken.add(other.branchKey);
    }
    edge.isDefault = true;
  } else if (input.isDefault === false) {
    if (edge.isDefault === true && !siblings.some((entry) => entry.isDefault === true)) {
      throw new FlowOpReject(
        '这条是唯一默认出口，不能取消默认。',
        '先把另一条边设为默认（update-edge {isDefault:true}），再取消这条。',
      );
    }
    edge.isDefault = false;
  }
  if (input.branchKey !== undefined) {
    const key = input.branchKey.trim();
    if (key === '') {
      throw new FlowOpReject('branchKey 不能是空串。', '默认出口固定 default；其它分支用 pass / fail 这类唯一键。');
    }
    if (edge.isDefault === true && key !== 'default') {
      throw new FlowOpReject('默认出口的分支键必须是 default。', '要换键请先把默认出口转移到另一条边。');
    }
    if (siblings.some((entry) => entry.branchKey === key)) {
      throw new FlowOpReject(`分支键「${key}」在源节点已被占用。`, '换一个唯一键。');
    }
    edge.branchKey = key;
  }
  if (input.label !== undefined) {
    const label = input.label.trim();
    if (label === '') delete edge.label;
    else edge.label = label;
  }
  if (input.description !== undefined) {
    const description = input.description.trim();
    if (description === '') delete edge.description;
    else edge.description = description;
  }
  if (edge.isDefault !== true && siblings.length > 0 && (edge.description?.trim() ?? '') === '') {
    throw new FlowOpReject(
      '多出口的非默认边必须有分支说明。',
      'description 写一句「什么情况走这条」，否则 Lead 无法判断该走哪条。',
    );
  }
  return { graph, edge };
}

// ---- remove-edge ---------------------------------------------------------------

/** 删边：会留下「无出口」或「没有默认出口」的节点时拒绝（提示先改接/设默认） */
export function removeEdge(source: FlowGraph, edgeId: string): { graph: FlowGraph; removed: FlowEdge } {
  const graph = cloneGraph(source);
  const edge = requireEdge(graph, edgeId);
  const node = requireNode(graph, edge.from, 'edge.from');
  const siblings = outEdges(graph, node.id).filter((entry) => entry.id !== edge.id);
  if (node.type !== 'end' && siblings.length === 0) {
    throw new FlowOpReject(
      `删这条边会让「${node.title}」没有出口。`,
      '先 add-edge 建一条替代出边，再删这条；或直接 remove-node 把节点一起摘掉。',
    );
  }
  if (edge.isDefault === true && !siblings.some((entry) => entry.isDefault === true)) {
    throw new FlowOpReject(
      `删这条边会让「${node.title}」没有默认出口。`,
      `先把另一条边设为默认（update-edge {isDefault:true, edgeId}），再删它。`,
    );
  }
  graph.edges = graph.edges.filter((entry) => entry.id !== edge.id);
  return { graph, removed: edge };
}
