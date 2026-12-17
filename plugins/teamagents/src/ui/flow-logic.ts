// 流程编辑器纯逻辑（v1.14 / M28，flow-dev-plan §8.8–§8.16 / §3.2）：
// 连线判定与命名、默认出口不变式、重连、图校验镜像、自动布局、撤销历史。
//
// 纪律：
// - **不 import Host**（不碰 db.ts 的运行期、不碰 validation.ts）——图类型只 `import type`，
//   校验规则与 Host `validateFlowGraph` 是同一套语义的**纯逻辑镜像**，两端 code 序列由
//   `flow-validation-parity.test.ts` 用同一批 fixture 钉死（Host 权威、Client 预检）。
// - **默认边的唯一写入点就是本文件**（§17-3）：画布与属性面板都不得直接改 `isDefault`。
// - 全部函数不碰 DOM / fetch / 时钟 / 随机数：同样的输入恒得同样的输出（自动布局与命名
//   都已确定性化，方便直测与撤销快照）。
import type { FlowEdge, FlowGraph, FlowNode, FlowNodeType } from '../db.js';
import type { Translate } from './i18n.js';

/** 图规模上限（与 Host validation.FLOW_NODE_LIMIT / FLOW_EDGE_LIMIT 同值） */
export const FLOW_NODE_LIMIT = 40;
export const FLOW_EDGE_LIMIT = 80;
/** 提示词 / 分支说明上限（与 Host 同值；输入框 maxlength 与校验同口径） */
export const FLOW_PROMPT_MAX = 2000;
export const FLOW_BRANCH_DESC_MAX = 200;
/** 节点并发上限（与 Host validation.FLOW_MAX_PARALLEL_* 同值；v1.16 / W3） */
export const FLOW_MAX_PARALLEL_DEFAULT = 2;
export const FLOW_MAX_PARALLEL_MIN = 1;
export const FLOW_MAX_PARALLEL_MAX = 20;

/** 默认出口的固定分支键（I5） */
export const DEFAULT_BRANCH_KEY = 'default';

/**
 * 分支键格式（§8.11 / Host 形状层同口径的**客户端镜像**）：
 * 字母/数字/下划线/短横线，1–24 字符——它是 `decide` 的参数名，不能带空格与中文。
 */
export const BRANCH_KEY_PATTERN = /^[A-Za-z0-9_-]{1,24}$/;

/** 分支键不合法的展示文案（面板即时红字用） */
export const BRANCH_KEY_FORMAT_MESSAGE = '分支键只能用字母、数字、下划线或短横线（1–24 字符）';

/** 分支键是否合法（Host 形状层 `BRANCH_KEY` 的镜像，见 flow-dev-plan §8.11） */
export function isValidBranchKey(key: string): boolean {
  return BRANCH_KEY_PATTERN.test(key);
}

/** 撤销快照栈容量（§8.14） */
export const FLOW_HISTORY_LIMIT = 50;

/**
 * 图深拷贝（§8.14 撤销快照 / connect/delete 的不可变结果都经它）：
 * 用 `structuredClone(graph)`——图是纯 JSON 结构，快照与返回值都不与入参共享任何
 * roles/position/edges 引用（回滚与「改副本不影响源图」都依赖这一点）。
 */
export function cloneGraph(graph: FlowGraph): FlowGraph {
  return structuredClone(graph);
}

function cloneEdge(edge: FlowEdge): FlowEdge {
  const copy: FlowEdge = { id: edge.id, from: edge.from, to: edge.to, branchKey: edge.branchKey };
  if (edge.label !== undefined) copy.label = edge.label;
  if (edge.description !== undefined) copy.description = edge.description;
  if (edge.isDefault !== undefined) copy.isDefault = edge.isDefault;
  return copy;
}

/** 节点的展示名（标题空 = id；只影响文案） */
export function nodeLabel(node: FlowNode): string {
  const title = node.title.trim();
  return title === '' ? node.id : title;
}

function nodeById(graph: FlowGraph, nodeId: string): FlowNode | undefined {
  return graph.nodes.find((node) => node.id === nodeId);
}

function outgoingOf(graph: FlowGraph, nodeId: string): FlowEdge[] {
  return graph.edges.filter((edge) => edge.from === nodeId);
}

/** 图内最小可用 id：`<prefix>_<n>`（确定性；跳过已占用序号） */
function nextId(prefix: 'n' | 'e', usedIds: readonly string[]): string {
  const used = new Set(usedIds);
  for (let n = 1; ; n += 1) {
    const candidate = `${prefix}_${n}`;
    if (!used.has(candidate)) return candidate;
  }
}

/** 新节点 id（导入/新建节点用；确定性，便于测试） */
export function nextNodeId(graph: FlowGraph): string {
  return nextId('n', graph.nodes.map((node) => node.id));
}

/** 新边 id（同上） */
export function nextEdgeId(graph: FlowGraph): string {
  return nextId('e', graph.edges.map((edge) => edge.id));
}

// ———————— §8.8 连线判定 ————————

/** 可连判定的拒绝原因（§8.8 五种 + 防御性的节点缺失） */
export type ConnectRejectReason =
  | 'self-loop'
  | 'end-source'
  | 'start-target'
  | 'start-outlet'
  | 'agent-outlet'
  | 'duplicate-branch'
  | 'too-large'
  | 'missing-node';

/** 拒绝结果：reason 供 UI 选徽标/置灰原因，message 是中文兜底（展示层用 `rejectionText` 走 i18n） */
export interface ConnectRejection {
  ok: false;
  reason: ConnectRejectReason;
  message: string;
  /** `duplicate-branch` 时冲突的分支键（i18n 插值用） */
  key?: string;
}

export type ConnectCheck = { ok: true } | ConnectRejection;
export type ConnectResult = ({ ok: true; graph: FlowGraph; edge: FlowEdge }) | ConnectRejection;

/**
 * 拒绝原因 → 展示文案（§10 的 i18n 键；EN 界面不再漏中文）。
 * 纯映射，不读 DOM / 时钟；`message` 只作为测试与旧调用方的兜底。
 */
export function rejectionText(rejection: ConnectRejection, t: Translate): string {
  switch (rejection.reason) {
    case 'self-loop':
      return t('flow.connect.selfLoop');
    case 'end-source':
      return t('flow.connect.endSource');
    case 'start-target':
      return t('flow.connect.startTarget');
    case 'start-outlet':
      return t('flow.connect.startOutlet');
    case 'agent-outlet':
      return t('flow.connect.agentOutlet');
    case 'duplicate-branch':
      return t('flow.edge.branchKeyConflict', { key: rejection.key ?? '' });
    case 'too-large':
      return t('flow.connect.tooLarge');
    case 'missing-node':
      return t('flow.connect.missingNode');
  }
}

/**
 * 可连判定（纯函数，顺序执行、首个失败即返回；§8.8 表）：
 * 1. `self-loop` 不能连自己；2. `end-source` 结束节点不能有出口；
 * 3. `start-target` 开始节点不能有入口；4. `duplicate-branch` 同源分支键唯一；
 * 5. `too-large` 节点 ≤40 / 边 ≤80。
 * @param branchKey - 可选：为「重命名/显式指定分支键」的场景校验；缺省按自动命名的下一个键。
 */
export function canConnect(graph: FlowGraph, from: string, to: string, branchKey?: string): ConnectCheck {
  const fromNode = nodeById(graph, from);
  const toNode = nodeById(graph, to);
  if (fromNode === undefined || toNode === undefined) {
    // 防御性扩展（不属于 §8.8 的五种用户可触发拒绝）：调用约定是图中存在的节点 id；
    // UI 删除节点后仍可能带着旧 id 发起光标/重连，这里给可展示的拒绝而不是抛错。
    return { ok: false, reason: 'missing-node', message: '节点不存在（可能已被删除），请刷新后重试' };
  }
  if (from === to) return { ok: false, reason: 'self-loop', message: '节点不能连到自己' };
  if (fromNode.type === 'end') return { ok: false, reason: 'end-source', message: '结束节点不能有出口' };
  if (toNode.type === 'start') return { ok: false, reason: 'start-target', message: '开始节点不能有入口' };
  // 开始节点恰 1 条出口（用户口径 v1.14.5）：多条分支只能挂在判断节点上
  if (fromNode.type === 'start' && outgoingOf(graph, from).length >= 1) {
    return { ok: false, reason: 'start-outlet', message: '开始节点只能有 1 条出口' };
  }
  // Agent 节点也只走一条默认出口（用户口径 v1.14.7）：要分叉就在它后面加判断节点
  if (fromNode.type === 'agent' && outgoingOf(graph, from).length >= 1) {
    return { ok: false, reason: 'agent-outlet', message: 'Agent 节点只能有 1 条出口' };
  }
  const proposed = branchKey ?? nextBranchKey(graph, from);
  if (outgoingOf(graph, from).some((edge) => edge.branchKey === proposed)) {
    return {
      ok: false,
      reason: 'duplicate-branch',
      key: proposed,
      message: `分支键「${proposed}」在本节点内已存在`,
    };
  }
  if (graph.nodes.length > FLOW_NODE_LIMIT || graph.edges.length >= FLOW_EDGE_LIMIT) {
    return { ok: false, reason: 'too-large', message: `流程过大（节点 ≤${FLOW_NODE_LIMIT}、边 ≤${FLOW_EDGE_LIMIT}）` };
  }
  return { ok: true };
}

/**
 * 自动分支键（§8.8）：源节点首条出边 = `default`；其后 `pass`、`fail`、`branch-3`…，
 * 跳过已占用的键（与默认出口固定键不冲突——`default` 只由首条边占用）。
 */
export function nextBranchKey(graph: FlowGraph, from: string): string {
  const out = outgoingOf(graph, from);
  if (out.length === 0) return DEFAULT_BRANCH_KEY;
  const used = new Set(out.map((edge) => edge.branchKey));
  if (!used.has('pass')) return 'pass';
  if (!used.has('fail')) return 'fail';
  for (let n = 3; ; n += 1) {
    const candidate = `branch-${n}`;
    if (!used.has(candidate)) return candidate;
  }
}

/**
 * 加边（§8.8 / §8.9）：通过 canConnect 后按自动命名建边；源节点此前 0 条出边时新边自动成为
 * **默认出口**（`isDefault=true` / `branchKey='default'`），否则 `isDefault=false` + 自动键。
 * 返回新图（绝不改入参）；被拒绝时原样返回 rejection（不产生半个历史）。
 */
export function connectNodes(graph: FlowGraph, from: string, to: string): ConnectResult {
  const check = canConnect(graph, from, to);
  if (!check.ok) return check;
  const first = outgoingOf(graph, from).length === 0;
  const edge: FlowEdge = {
    id: nextEdgeId(graph),
    from,
    to,
    branchKey: first ? DEFAULT_BRANCH_KEY : nextBranchKey(graph, from),
    isDefault: first,
  };
  return {
    ok: true,
    graph: cloneGraph({ nodes: graph.nodes, edges: [...graph.edges, edge] }),
    edge,
  };
}

/**
 * 重连（§8.8「重连只改 to 不新增边」）：只把该边的 `to` 改到新目标；
 * 不做分支键/规模校验（边数不变），但目标不能是 start、不能是自己（仍按 §8.8 1–3 判）。
 */
export function reconnectEdge(graph: FlowGraph, edgeId: string, to: string): ConnectResult {
  const edge = graph.edges.find((entry) => entry.id === edgeId);
  if (edge === undefined) return { ok: false, reason: 'missing-node', message: '连线不存在（可能已被删除），请刷新后重试' };
  const fromNode = nodeById(graph, edge.from);
  const toNode = nodeById(graph, to);
  if (fromNode === undefined || toNode === undefined) {
    return { ok: false, reason: 'missing-node', message: '节点不存在（可能已被删除），请刷新后重试' };
  }
  if (edge.from === to) return { ok: false, reason: 'self-loop', message: '节点不能连到自己' };
  if (fromNode.type === 'end') return { ok: false, reason: 'end-source', message: '结束节点不能有出口' };
  if (toNode.type === 'start') return { ok: false, reason: 'start-target', message: '开始节点不能有入口' };
  const nextEdge: FlowEdge = { ...cloneEdge(edge), to };
  return {
    ok: true,
    graph: cloneGraph({ nodes: graph.nodes, edges: graph.edges.map((entry) => (entry.id === edgeId ? nextEdge : entry)) }),
    edge: nextEdge,
  };
}

// ———————— §8.9 默认出口不变式（唯一写入点） ————————

/** 删边结果：`promoted` = 默认边转移的 toast 信息（无转移为 null） */
export interface DeleteEdgeResult {
  graph: FlowGraph;
  promoted: { edgeId: string; message: string } | null;
}

/**
 * 删边 + 默认出口兜底（§8.9）：删的是默认边且源还有其他出边 → 出边数组第一条改
 * `isDefault=true` / `branchKey='default'`，旧 key 保留在 `label`（原本无 label 才写），
 * 并给出 toast「已把「X」设为默认出口」。源最后一条出边 → 直接删（校验会报缺出口）。
 */
export function deleteEdge(graph: FlowGraph, edgeId: string): DeleteEdgeResult {
  const edge = graph.edges.find((entry) => entry.id === edgeId);
  if (edge === undefined) return { graph: cloneGraph(graph), promoted: null };
  const remaining = graph.edges.filter((entry) => entry.id !== edgeId);
  if (edge.isDefault !== true) return { graph: cloneGraph({ nodes: graph.nodes, edges: remaining }), promoted: null };
  const siblings = remaining.filter((entry) => entry.from === edge.from);
  if (siblings.length === 0) return { graph: cloneGraph({ nodes: graph.nodes, edges: remaining }), promoted: null };
  const promotedEdge = siblings[0]!;
  const oldKey = promotedEdge.branchKey;
  const label = promotedEdge.label ?? (oldKey === DEFAULT_BRANCH_KEY ? '' : oldKey);
  const promoted: FlowEdge = {
    ...cloneEdge(promotedEdge),
    branchKey: DEFAULT_BRANCH_KEY,
    isDefault: true,
  };
  if (label !== '') promoted.label = label;
  else delete promoted.label;
  return {
    graph: cloneGraph({ nodes: graph.nodes, edges: remaining.map((entry) => (entry.id === promotedEdge.id ? promoted : entry)) }),
    promoted: { edgeId: promotedEdge.id, message: `已把「${label === '' ? promotedEdge.to : label}」设为默认出口` },
  };
}

/**
 * 设为默认出口（边属性面板，§8.9）：该边 `isDefault=true` / `branchKey='default'`；同源其他边
 * `isDefault=false`，原默认边的新键 = 它原来的 `label`（**仅当 label 满足分支键格式**）或
 * `fail` / `branch-3`…（同源唯一）。中文 label 直接当键会造出非法 `branchKey`，所以回退。
 */
export function setEdgeDefault(graph: FlowGraph, edgeId: string): FlowGraph {
  const target = graph.edges.find((entry) => entry.id === edgeId);
  if (target === undefined) return cloneGraph(graph);
  const siblings = graph.edges.filter((entry) => entry.from === target.from);
  const used = new Set(siblings.filter((entry) => entry.id !== edgeId).map((entry) => entry.branchKey));
  used.delete(DEFAULT_BRANCH_KEY);
  let fallback = 0;
  const demotedKeys = new Map<string, string>();
  for (const sibling of siblings) {
    if (sibling.id === edgeId || sibling.isDefault !== true) continue;
    const label = (sibling.label ?? '').trim();
    let key = label;
    // label 只有满足 `[A-Za-z0-9_-]{1,24}` 才能原样留作分支键（中文/空格/超长一律回退）
    if (key === '' || key === DEFAULT_BRANCH_KEY || !isValidBranchKey(key) || used.has(key)) key = '';
    while (key === '') {
      const candidate = fallback === 0 ? 'fail' : `branch-${fallback + 2}`;
      fallback += 1;
      if (!used.has(candidate) && candidate !== DEFAULT_BRANCH_KEY) key = candidate;
    }
    used.add(key);
    demotedKeys.set(sibling.id, key);
  }
  return cloneGraph({
    nodes: graph.nodes,
    edges: graph.edges.map((entry) => {
      if (entry.id === edgeId) {
        const promoted: FlowEdge = { ...cloneEdge(entry), branchKey: DEFAULT_BRANCH_KEY, isDefault: true };
        return promoted;
      }
      const demoted = demotedKeys.get(entry.id);
      if (demoted === undefined) return entry;
      return { ...cloneEdge(entry), branchKey: demoted, isDefault: false };
    }),
  });
}

/** 改分支键结果：拒绝时带一句话（同源唯一 + 默认键固定 + 格式非法） */
export type BranchKeyResult = { ok: true; graph: FlowGraph } | { ok: false; message: string; issue: BranchKeyIssue };

/** 分支键的拒绝类别（展示层按 code 走 i18n，不直接显示中文 message） */
export type BranchKeyIssueCode = 'missing-edge' | 'empty' | 'default-fixed' | 'format' | 'duplicate';

/** 一条分支键问题（`key` 只在 duplicate 时给，用于插值） */
export interface BranchKeyIssue {
  code: BranchKeyIssueCode;
  key?: string;
}

/**
 * 分支键的即时判定（边属性面板的「红框 + 文案」，§8.11）：返回 null = 可提交。
 * 判定顺序与 `setEdgeBranchKey` 完全一致（面板与写入不打架）：
 * 空值 → 默认边只读 → 占用 `default` → 格式非法 → 同源重复。
 */
export function branchKeyIssue(graph: FlowGraph, edgeId: string, branchKey: string): BranchKeyIssue | null {
  const target = graph.edges.find((entry) => entry.id === edgeId);
  if (target === undefined) return { code: 'missing-edge' };
  const key = branchKey.trim();
  if (key === '') return { code: 'empty' };
  if (target.isDefault === true) {
    return key === DEFAULT_BRANCH_KEY ? null : { code: 'default-fixed' };
  }
  if (key === DEFAULT_BRANCH_KEY) return { code: 'default-fixed' };
  if (!isValidBranchKey(key)) return { code: 'format' };
  const duplicate = graph.edges.some((entry) => entry.id !== edgeId && entry.from === target.from && entry.branchKey === key);
  if (duplicate) return { code: 'duplicate', key };
  return null;
}

/** 分支键问题 → 中文兜底（`setEdgeBranchKey` 的 message 用；展示层走 `branchKeyIssueText`） */
export function branchKeyMessage(issue: BranchKeyIssue): string {
  switch (issue.code) {
    case 'missing-edge':
      return '连线不存在（可能已被删除），请刷新后重试';
    case 'empty':
      return '分支键不能为空';
    case 'default-fixed':
      return '默认出口的键固定为 default';
    case 'format':
      return BRANCH_KEY_FORMAT_MESSAGE;
    case 'duplicate':
      return `分支键「${issue.key ?? ''}」在本节点内已存在`;
  }
}

/** 分支键问题 → 展示文案（§10 的 i18n 键；面板红框与 toast 共用） */
export function branchKeyIssueText(issue: BranchKeyIssue, t: Translate): string {
  switch (issue.code) {
    case 'missing-edge':
      return t('flow.edge.missingEdge');
    case 'empty':
      return t('flow.edge.branchKeyEmpty');
    case 'default-fixed':
      return t('flow.edge.defaultFixed');
    case 'format':
      return t('flow.edge.branchKeyFormat');
    case 'duplicate':
      return t('flow.edge.branchKeyConflict', { key: issue.key ?? '' });
  }
}

/**
 * 改分支键（边属性面板，§8.9）：同源唯一；默认出口的键固定为 `default`；非默认边也不能占用
 * `default`（否则会与默认出口的不变式冲突）。空键**与格式非法**（`[A-Za-z0-9_-]{1,24}`）都拒绝。
 */
export function setEdgeBranchKey(graph: FlowGraph, edgeId: string, branchKey: string): BranchKeyResult {
  const issue = branchKeyIssue(graph, edgeId, branchKey);
  if (issue !== null) return { ok: false, message: branchKeyMessage(issue), issue };
  const key = branchKey.trim();
  return {
    ok: true,
    graph: cloneGraph({
      nodes: graph.nodes,
      edges: graph.edges.map((entry) => (entry.id === edgeId ? { ...cloneEdge(entry), branchKey: key } : entry)),
    }),
  };
}

/** 改节点类型结果：removedEdges = 因类型不兼容被删掉的连线数（确认弹层用） */
export interface ChangeNodeTypeResult {
  graph: FlowGraph;
  removedEdges: number;
}

/**
 * 改节点类型（§8.9 / §8.10）：改为 `end` → 删除其所有出边（提示会删 N 条）；
 * 其它类型不自动补边（校验会提示缺出口）。同时按 I8/I9 清空不兼容字段：
 * 非 agent 清空 `roles`；start/end 清空 `prompt`。
 */
export function changeNodeType(graph: FlowGraph, nodeId: string, type: FlowNodeType): ChangeNodeTypeResult {
  const node = nodeById(graph, nodeId);
  if (node === undefined) return { graph: cloneGraph(graph), removedEdges: 0 };
  const removed = type === 'end' ? graph.edges.filter((edge) => edge.from === nodeId) : [];
  const nextNode: FlowNode = {
    ...node,
    type,
    roles: type === 'agent' ? node.roles.map((role) => ({ ...role })) : [],
    prompt: type === 'start' || type === 'end' ? '' : node.prompt,
    position: { x: node.position.x, y: node.position.y },
  };
  return {
    graph: cloneGraph({
      nodes: graph.nodes.map((entry) => (entry.id === nodeId ? nextNode : entry)),
      edges: removed.length === 0 ? graph.edges : graph.edges.filter((edge) => edge.from !== nodeId),
    }),
    removedEdges: removed.length,
  };
}

// ———————— §3.2 图校验（Host validateFlowGraph 的纯逻辑镜像） ————————

/** 校验问题代码（与 Host `FlowIssueCode` 逐字一致——parity 测试比的就是它） */
export type FlowIssueCode =
  | 'start-count'
  | 'start-inlet'
  | 'end-outlet'
  | 'start-outlet'
  | 'agent-outlet'
  | 'no-outlet'
  | 'no-inlet'
  | 'branch-duplicate'
  | 'default-count'
  | 'role-empty'
  | 'role-invalid'
  | 'role-forbidden'
  | 'max-parallel-invalid'
  | 'unreachable'
  | 'dead-end'
  | 'too-large'
  | 'self-loop'
  | 'prompt-empty'
  | 'prompt-forbidden'
  | 'branch-desc-missing';

/** 一条校验问题（与 Host `FlowIssue` 同形） */
export interface FlowIssue {
  code: FlowIssueCode;
  nodeId?: string;
  edgeId?: string;
  summary: string;
  hint: string;
  state: string;
}

const FLOW_ISSUE_STATE_LABEL: Readonly<Record<FlowIssueCode, string>> = {
  'start-count': '开始节点异常',
  'start-inlet': '开始节点有入边',
  'end-outlet': '结束节点有出边',
  'start-outlet': '开始节点出口过多',
  'agent-outlet': 'Agent 节点出口过多',
  'no-outlet': '缺少出口',
  'no-inlet': '缺少入口',
  'branch-duplicate': '分支键重复',
  'default-count': '默认出口异常',
  'role-empty': '缺少角色',
  'role-invalid': '角色无效',
  'role-forbidden': '多余角色',
  'max-parallel-invalid': '并发上限非法',
  unreachable: '不可达',
  'dead-end': '无法到达结束节点',
  'too-large': '超出规模',
  'self-loop': '自连',
  'prompt-empty': '缺少提示词',
  'prompt-forbidden': '多余提示词',
  'branch-desc-missing': '缺少分支说明',
};

type DraftIssue = Omit<FlowIssue, 'state'>;

/**
 * 图校验（Client 预检）：与 Host `validateFlowGraph` 同一套规则、同一顺序
 * （code 表顺序 → 同 code 内按 `nodes` 顺序；自连/分支键按出边数组顺序）。
 * `roleIds` = **启用中**的角色 id 清单（不在清单里的角色引用报 `role-invalid`）。
 */
export function validateGraph(graph: FlowGraph, roleIds: readonly string[]): FlowIssue[] {
  const nodes = graph.nodes;
  const edges = graph.edges;
  const knownRoles = new Set(roleIds);
  const outgoing = new Map<string, FlowEdge[]>();
  const incoming = new Map<string, FlowEdge[]>();
  for (const node of nodes) {
    outgoing.set(node.id, []);
    incoming.set(node.id, []);
  }
  for (const edge of edges) {
    outgoing.get(edge.from)?.push(edge);
    incoming.get(edge.to)?.push(edge);
  }
  const outOf = (nodeId: string): FlowEdge[] => outgoing.get(nodeId) ?? [];
  const inOf = (nodeId: string): FlowEdge[] => incoming.get(nodeId) ?? [];
  const issues: DraftIssue[] = [];
  const push = (code: FlowIssueCode, summary: string, hint: string, extra: Pick<FlowIssue, 'nodeId' | 'edgeId'> = {}): void => {
    const issue: DraftIssue = { code, summary, hint };
    if (extra.nodeId !== undefined) issue.nodeId = extra.nodeId;
    if (extra.edgeId !== undefined) issue.edgeId = extra.edgeId;
    issues.push(issue);
  };

  const starts = nodes.filter((node) => node.type === 'start');
  if (starts.length !== 1) {
    push('start-count', `流程必须有且只有一个开始节点（当前 ${starts.length} 个）`, '删掉多余的开始节点，或把它的类型改成 Agent/判断节点');
  }
  for (const node of nodes) {
    if (node.type !== 'start' || inOf(node.id).length === 0) continue;
    push('start-inlet', '开始节点不能有入边', '删掉指向「开始」的连线；分支只能指向 Agent/判断/结束节点', { nodeId: node.id });
  }
  for (const node of nodes) {
    if (node.type !== 'end' || outOf(node.id).length === 0) continue;
    push('end-outlet', '结束节点不能有出边', '删掉从「结束」出发的连线', { nodeId: node.id });
  }
  // 开始节点恰 1 条出口、Agent 节点也只走一条默认出口（多出口只属判断节点；与 Host validateFlowGraph 同序）
  for (const node of nodes) {
    if (node.type !== 'start' || outOf(node.id).length <= 1) continue;
    push(
      'start-outlet',
      `开始节点只能有 1 条出口（当前 ${outOf(node.id).length} 条）`,
      '删掉多余的连线；要按分支走，请把分支挂到判断节点上',
      { nodeId: node.id },
    );
  }
  for (const node of nodes) {
    if (node.type !== 'agent' || outOf(node.id).length <= 1) continue;
    push(
      'agent-outlet',
      `Agent 节点只能有 1 条出口（当前 ${outOf(node.id).length} 条）`,
      '删掉多余的连线；要按条件走分支，请在它后面加一个判断节点，由判断节点分叉',
      { nodeId: node.id },
    );
  }
  for (const node of nodes) {
    if (node.type === 'end' || outOf(node.id).length > 0) continue;
    push('no-outlet', `节点「${nodeLabel(node)}」缺少出口`, '给它加一条出边，并把其中一条设为默认出口', { nodeId: node.id });
  }
  for (const node of nodes) {
    if (node.type === 'start' || inOf(node.id).length > 0) continue;
    push('no-inlet', `节点「${nodeLabel(node)}」没有入口`, '从上游节点连一条边进来', { nodeId: node.id });
  }
  for (const node of nodes) {
    const groups = new Map<string, FlowEdge[]>();
    for (const edge of outOf(node.id)) {
      const bucket = groups.get(edge.branchKey);
      if (bucket === undefined) groups.set(edge.branchKey, [edge]);
      else bucket.push(edge);
    }
    for (const [branchKey, bucket] of groups) {
      if (bucket.length < 2) continue;
      push('branch-duplicate', `节点「${nodeLabel(node)}」的分支键「${branchKey}」重复（${bucket.length} 条）`, '改成 fail / rework 等唯一键', {
        nodeId: node.id,
        edgeId: bucket[1]!.id,
      });
    }
  }
  for (const node of nodes) {
    if (node.type === 'end') continue;
    const defaults = outOf(node.id).filter((edge) => edge.isDefault === true);
    if (defaults.length !== 1) {
      push(
        'default-count',
        defaults.length === 0 ? `节点「${nodeLabel(node)}」缺少默认出口` : `节点「${nodeLabel(node)}」有 ${defaults.length} 条默认出口`,
        '把其中一条边的「默认出口」勾上（其余取消）',
        { nodeId: node.id },
      );
    } else if (defaults[0]!.branchKey !== DEFAULT_BRANCH_KEY) {
      push(
        'default-count',
        `节点「${nodeLabel(node)}」的默认出口分支键必须是 default（当前「${defaults[0]!.branchKey}」）`,
        '默认出口的键固定为 default，其余分支用 pass / fail / branch-N 等唯一键',
        { nodeId: node.id, edgeId: defaults[0]!.id },
      );
    }
  }
  for (const node of nodes) {
    if (node.type !== 'agent') continue;
    if (node.roles.length === 0) {
      push('role-empty', `节点「${nodeLabel(node)}」没有绑定角色`, '在右侧属性面板添加角色', { nodeId: node.id });
      continue;
    }
    for (const role of node.roles) {
      if (knownRoles.has(role.roleId)) continue;
      push('role-invalid', `角色「${role.roleId}」不存在或已停用`, '换一个启用的角色', { nodeId: node.id });
    }
  }
  for (const node of nodes) {
    if (node.type === 'agent' || node.roles.length === 0) continue;
    const label = node.type === 'decision' ? '判断节点' : node.type === 'start' ? '开始节点' : '结束节点';
    push('role-forbidden', `${label}不能绑定角色`, node.type === 'decision' ? '清空该节点的角色（判断由 Lead 选择分支）' : '清空该节点的角色', {
      nodeId: node.id,
    });
  }
  for (const node of nodes) {
    if (
      node.maxParallel === undefined ||
      (typeof node.maxParallel === 'number' &&
        Number.isInteger(node.maxParallel) &&
        node.maxParallel >= FLOW_MAX_PARALLEL_MIN &&
        node.maxParallel <= FLOW_MAX_PARALLEL_MAX)
    ) {
      continue;
    }
    push(
      'max-parallel-invalid',
      `节点「${nodeLabel(node)}」的 maxParallel 不合法（收到 ${JSON.stringify(node.maxParallel)}；必须是 ${FLOW_MAX_PARALLEL_MIN}..${FLOW_MAX_PARALLEL_MAX} 的整数）`,
      `maxParallel 控制同一节点同时派发的角色数，缺省 ${FLOW_MAX_PARALLEL_DEFAULT}；省略或传 ${FLOW_MAX_PARALLEL_MIN}..${FLOW_MAX_PARALLEL_MAX} 的整数。`,
      { nodeId: node.id },
    );
  }
  const reachable = new Set<string>();
  const forward: string[] = starts.map((node) => node.id);
  while (forward.length > 0) {
    const id = forward.shift()!;
    if (reachable.has(id)) continue;
    reachable.add(id);
    for (const edge of outOf(id)) forward.push(edge.to);
  }
  for (const node of nodes) {
    if (reachable.has(node.id)) continue;
    push('unreachable', `节点「${nodeLabel(node)}」从开始节点不可达`, '补一条从上游进入的边', { nodeId: node.id });
  }
  const ends = nodes.filter((node) => node.type === 'end');
  const reachesEnd = new Set<string>();
  const backward: string[] = ends.map((node) => node.id);
  while (backward.length > 0) {
    const id = backward.shift()!;
    if (reachesEnd.has(id)) continue;
    reachesEnd.add(id);
    for (const edge of inOf(id)) backward.push(edge.from);
  }
  for (const node of nodes) {
    if (reachesEnd.has(node.id)) continue;
    push('dead-end', `节点「${nodeLabel(node)}」无法到达结束节点`, '从它连一条边到某个结束节点', { nodeId: node.id });
  }
  if (nodes.length > FLOW_NODE_LIMIT) {
    push('too-large', `流程过大（${nodes.length} 节点 > ${FLOW_NODE_LIMIT}）`, '拆成多个流程任务组');
  }
  if (edges.length > FLOW_EDGE_LIMIT) {
    push('too-large', `流程过大（${edges.length} 边 > ${FLOW_EDGE_LIMIT}）`, '拆成多个流程任务组');
  }
  for (const node of nodes) {
    for (const edge of outOf(node.id)) {
      if (edge.to !== node.id) continue;
      push('self-loop', `节点「${nodeLabel(node)}」不能连到自己`, '选择其它目标', { nodeId: node.id, edgeId: edge.id });
    }
  }
  for (const node of nodes) {
    if (node.type === 'agent' || node.type === 'decision') {
      if (node.prompt.trim() === '') {
        push('prompt-empty', `节点「${nodeLabel(node)}」缺少提示词（进入时没有内容注入）`, '在右侧属性面板写清这一步要做什么、产出什么', { nodeId: node.id });
      } else if (node.prompt.length > FLOW_PROMPT_MAX) {
        push('prompt-empty', `节点「${nodeLabel(node)}」的提示词超长（${node.prompt.length} 字符 > ${FLOW_PROMPT_MAX}）`, '把提示词压缩到上限内；更长的材料放文档或产物文件，在提示词里写路径', { nodeId: node.id });
      }
    } else if (node.prompt !== '') {
      push('prompt-forbidden', node.type === 'start' ? '开始节点不需要提示词' : '结束节点不需要提示词', '清空提示词', { nodeId: node.id });
    }
  }
  for (const node of nodes) {
    const out = outOf(node.id);
    if (out.length <= 1) continue;
    for (const edge of out) {
      if (edge.isDefault === true) continue;
      const description = edge.description ?? '';
      if (description.trim() === '') {
        push('branch-desc-missing', `节点「${nodeLabel(node)}」的分支「${edge.branchKey}」缺少说明`, '写一句「什么情况走这条」，Lead 才能判断', {
          nodeId: node.id,
          edgeId: edge.id,
        });
      } else if (description.length > FLOW_BRANCH_DESC_MAX) {
        push('branch-desc-missing', `节点「${nodeLabel(node)}」的分支「${edge.branchKey}」说明超长（${description.length} 字符 > ${FLOW_BRANCH_DESC_MAX}）`, '把分支说明压缩成一句话（≤200 字符）', {
          nodeId: node.id,
          edgeId: edge.id,
        });
      }
    }
  }

  const counts = new Map<FlowIssueCode, number>();
  for (const issue of issues) counts.set(issue.code, (counts.get(issue.code) ?? 0) + 1);
  return issues.map((issue) => ({
    ...issue,
    state: `当前 ${nodes.length} 节点 · ${edges.length} 边 · ${FLOW_ISSUE_STATE_LABEL[issue.code]} ${counts.get(issue.code) ?? 0} 处`,
  }));
}

// ———————— §8.16 自动布局 ————————

/** 布局列宽 / 行高（§8.16：x = 40 + depth*260、y = 40 + i*110） */
export const LAYOUT_X0 = 40;
export const LAYOUT_Y0 = 40;
export const LAYOUT_COLUMN_WIDTH = 260;
export const LAYOUT_ROW_HEIGHT = 110;

/**
 * 自动布局（§8.16）：从所有 start 做 BFS 求最短层号；环上未被访问的节点追加到
 * `maxDepth+1` 列（同为 nodes 数组顺序）。列内顺序 = `nodes` 数组顺序，坐标
 * `x = 40 + depth*260`、`y = 40 + i*110`。**确定性**：同一图两次结果逐字段相同；
 * 只改 `position`，节点/边对象其余字段原样（返回新图）。
 */
export function autoLayout(graph: FlowGraph): FlowGraph {
  const depths = new Map<string, number>();
  const queue: string[] = [];
  for (const node of graph.nodes) {
    if (node.type !== 'start') continue;
    depths.set(node.id, 0);
    queue.push(node.id);
  }
  while (queue.length > 0) {
    const id = queue.shift()!;
    const depth = depths.get(id)!;
    for (const edge of outgoingOf(graph, id)) {
      if (depths.has(edge.to)) continue;
      depths.set(edge.to, depth + 1);
      queue.push(edge.to);
    }
  }
  let maxDepth = 0;
  for (const depth of depths.values()) maxDepth = Math.max(maxDepth, depth);
  const fallbackDepth = depths.size === 0 ? 1 : maxDepth + 1;
  const columns = new Map<number, FlowNode[]>();
  for (const node of graph.nodes) {
    const depth = depths.get(node.id) ?? fallbackDepth;
    const column = columns.get(depth);
    if (column === undefined) columns.set(depth, [node]);
    else column.push(node);
  }
  const positions = new Map<string, { x: number; y: number }>();
  for (const [depth, column] of columns) {
    column.forEach((node, index) => {
      positions.set(node.id, { x: LAYOUT_X0 + depth * LAYOUT_COLUMN_WIDTH, y: LAYOUT_Y0 + index * LAYOUT_ROW_HEIGHT });
    });
  }
  return {
    nodes: graph.nodes.map((node) => {
      const position = positions.get(node.id) ?? node.position;
      return { ...node, roles: node.roles.map((role) => ({ ...role })), position: { x: position.x, y: position.y } };
    }),
    edges: graph.edges.map((edge) => cloneEdge(edge)),
  };
}

// ———————— §8.14 撤销 / 重做（快照栈，容量 50） ————————

/** 撤销历史：past = 已提交状态的快照栈（尾 = 最近一次），future = 重做栈（尾 = 下一个） */
export interface FlowHistoryState {
  readonly past: readonly FlowGraph[];
  readonly future: readonly FlowGraph[];
}

export function createHistory(): FlowHistoryState {
  return { past: [], future: [] };
}

/**
 * 压一条历史（§8.14：每次 `applyGraph` 压 `cloneGraph(graph)`；容量 50、超出丢最旧）：
 * 新快照入 `past` 尾、清空 `future`（新的编辑分叉后旧 redo 作废）。
 */
export function recordHistory(history: FlowHistoryState, current: FlowGraph): FlowHistoryState {
  const past = [...history.past, cloneGraph(current)];
  if (past.length > FLOW_HISTORY_LIMIT) past.splice(0, past.length - FLOW_HISTORY_LIMIT);
  return { past, future: [] };
}

/** 撤销：把当前图压入 `future`，弹出 `past` 尾作为新当前图；无可撤销 → null */
export function undoHistory(history: FlowHistoryState, current: FlowGraph): { history: FlowHistoryState; graph: FlowGraph } | null {
  if (history.past.length === 0) return null;
  const past = history.past.slice(0, -1);
  const graph = history.past[history.past.length - 1]!;
  return { history: { past, future: [...history.future, cloneGraph(current)] }, graph: cloneGraph(graph) };
}

/** 重做：与 undo 对称（当前图入 `past` 尾，弹出 `future` 尾）；无可重做 → null */
export function redoHistory(history: FlowHistoryState, current: FlowGraph): { history: FlowHistoryState; graph: FlowGraph } | null {
  if (history.future.length === 0) return null;
  const future = history.future.slice(0, -1);
  const graph = history.future[history.future.length - 1]!;
  const past = [...history.past, cloneGraph(current)];
  if (past.length > FLOW_HISTORY_LIMIT) past.splice(0, past.length - FLOW_HISTORY_LIMIT);
  return { history: { past, future }, graph: cloneGraph(graph) };
}

// ———————— §8.5 / §8.7 画布几何（纯函数：编辑器的取景、拖动吸附、框选、连线预览都走这里） ————————

/** 节点视觉尺寸（世界坐标 px；CSS `.ta-flow-node` 必须与这里同值） */
export const NODE_WIDTH = 168;
export const NODE_HEIGHT = 64;
/** 世界层尺寸（§8.2：world = 0..4000 × 0..3000，节点 position 夹在其中） */
export const WORLD_WIDTH = 4000;
export const WORLD_HEIGHT = 3000;
/** 拖动吸附步长（§8.7；按 Alt 关闭） */
export const GRID_SIZE = 8;
/** fitView 边距（§8.5：包围盒 + 80px） */
export const FIT_PADDING = 80;
/** 缩放范围与每档倍率（§8.5：0.1–2.0、×1.1） */
export const ZOOM_MIN = 0.1;
export const ZOOM_MAX = 2;
export const ZOOM_STEP = 1.1;

/** 视口（`screen = world * zoom + pan`；§8.5） */
export interface FlowViewport {
  x: number;
  y: number;
  zoom: number;
}

/** 世界坐标点 */
export interface FlowPoint {
  x: number;
  y: number;
}

/** 世界坐标矩形（左上 + 右下；框选用） */
export interface FlowRect {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

/** 画布容器尺寸（fitView 用；从 getBoundingClientRect 来） */
export interface FlowViewportSize {
  width: number;
  height: number;
}

export function clampZoom(zoom: number): number {
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, zoom));
}

/** 屏幕坐标 → 世界坐标（容器内坐标，不含页面偏移） */
export function screenToWorld(view: FlowViewport, screenX: number, screenY: number): FlowPoint {
  return { x: (screenX - view.x) / view.zoom, y: (screenY - view.y) / view.zoom };
}

/** 世界坐标 → 屏幕坐标 */
export function worldToScreen(view: FlowViewport, worldX: number, worldY: number): FlowPoint {
  return { x: worldX * view.zoom + view.x, y: worldY * view.zoom + view.y };
}

/**
 * 以指针为锚缩放（§8.5）：`pan' = p - (p - pan) * (zoom'/zoom)`。
 * @param anchor - 相对画布容器的屏幕坐标（缩放后该点下的世界坐标不变）
 */
export function zoomViewportAt(view: FlowViewport, nextZoom: number, anchor: FlowPoint): FlowViewport {
  const zoom = clampZoom(nextZoom);
  const ratio = zoom / view.zoom;
  return { x: anchor.x - (anchor.x - view.x) * ratio, y: anchor.y - (anchor.y - view.y) * ratio, zoom };
}

/** 节点包围盒（世界坐标） */
export function nodeBox(node: FlowNode): FlowRect {
  return { x1: node.position.x, y1: node.position.y, x2: node.position.x + NODE_WIDTH, y2: node.position.y + NODE_HEIGHT };
}

/** 按包围盒 + 80px 边距取景（§8.5）；空图 = zoom 1、pan 居中 */
export function fitViewport(nodes: readonly FlowNode[], size: FlowViewportSize, padding = FIT_PADDING): FlowViewport {
  if (nodes.length === 0) return { x: size.width / 2, y: size.height / 2, zoom: 1 };
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const node of nodes) {
    const box = nodeBox(node);
    minX = Math.min(minX, box.x1);
    minY = Math.min(minY, box.y1);
    maxX = Math.max(maxX, box.x2);
    maxY = Math.max(maxY, box.y2);
  }
  const width = Math.max(1, maxX - minX);
  const height = Math.max(1, maxY - minY);
  const availableWidth = Math.max(1, size.width - padding * 2);
  const availableHeight = Math.max(1, size.height - padding * 2);
  const zoom = clampZoom(Math.min(availableWidth / width, availableHeight / height));
  return {
    x: size.width / 2 - ((minX + maxX) / 2) * zoom,
    y: size.height / 2 - ((minY + maxY) / 2) * zoom,
    zoom,
  };
}

/** 吸附到 8px 网格（§8.7；grid ≤ 0 = 不吸附，Alt 拖拽用） */
export function snapValue(value: number, grid = GRID_SIZE): number {
  if (grid <= 0) return Math.round(value);
  return Math.round(value / grid) * grid;
}

/** 节点位置夹在世界层内（§8.7：0..4000 / 0..3000） */
export function clampNodePosition(position: FlowPoint): FlowPoint {
  return {
    x: Math.min(WORLD_WIDTH - NODE_WIDTH, Math.max(0, position.x)),
    y: Math.min(WORLD_HEIGHT - NODE_HEIGHT, Math.max(0, position.y)),
  };
}

/** 矩形是否与节点包围盒相交（框选：世界坐标矩形 ∩ 节点盒，§8.6） */
export function rectHitsNode(rect: FlowRect, node: FlowNode): boolean {
  const box = nodeBox(node);
  const left = Math.min(rect.x1, rect.x2);
  const right = Math.max(rect.x1, rect.x2);
  const top = Math.min(rect.y1, rect.y2);
  const bottom = Math.max(rect.y1, rect.y2);
  return box.x2 >= left && box.x1 <= right && box.y2 >= top && box.y1 <= bottom;
}

/** 框选命中的节点 id（保持 `nodes` 数组顺序，便于测试与撤销稳定） */
export function nodesInRect(graph: FlowGraph, rect: FlowRect): string[] {
  return graph.nodes.filter((node) => rectHitsNode(rect, node)).map((node) => node.id);
}

/** 世界坐标点落在哪个节点内（键盘连线落点用；落在空白 → null） */
export function nodeAtPoint(graph: FlowGraph, point: FlowPoint): string | null {
  for (const node of graph.nodes) {
    const box = nodeBox(node);
    if (point.x >= box.x1 && point.x <= box.x2 && point.y >= box.y1 && point.y <= box.y2) return node.id;
  }
  return null;
}

/** 一条边的三次贝塞尔几何（§8.20：`M sx,sy C c1 c2 tx,ty`；回边 c1/c2 外扩 80px 绕行） */
export interface FlowEdgeGeometry {
  x1: number;
  y1: number;
  c1x: number;
  c1y: number;
  c2x: number;
  c2y: number;
  x2: number;
  y2: number;
  /** 曲线中点（t=0.5 的取值；显示文案定位用） */
  midX: number;
  midY: number;
  /** 是否为回边（目标在源左侧：走外扩绕行） */
  back: boolean;
}

/** 边的控制点计算（源 = 右锚点、目标 = 左锚点） */
export function edgeGeometry(fromNode: FlowNode, toNode: FlowNode, fromAnchor?: FlowPoint): FlowEdgeGeometry {
  const start = fromAnchor ?? nodeOutletAnchor(fromNode);
  const x1 = start.x;
  const y1 = start.y;
  const x2 = toNode.position.x;
  const y2 = toNode.position.y + NODE_HEIGHT / 2;
  const back = x2 < x1 + 24;
  let c1x: number;
  let c1y: number;
  let c2x: number;
  let c2y: number;
  if (back) {
    // 回边：控制点向右/向下外扩 80px，绕开节点列
    c1x = x1 + 80;
    c1y = y1 + 80;
    c2x = x2 - 80;
    c2y = y2 + 80;
  } else {
    const bend = Math.max(48, (x2 - x1) * 0.5);
    c1x = x1 + bend;
    c1y = y1;
    c2x = x2 - bend;
    c2y = y2;
  }
  return {
    x1,
    y1,
    c1x,
    c1y,
    c2x,
    c2y,
    x2,
    y2,
    midX: (x1 + 3 * c1x + 3 * c2x + x2) / 8,
    midY: (y1 + 3 * c1y + 3 * c2y + y2) / 8,
    back,
  };
}

/** 几何 → SVG path（`d` 属性；3 次贝塞尔） */
export function edgePath(geometry: FlowEdgeGeometry): string {
  return `M ${geometry.x1} ${geometry.y1} C ${geometry.c1x} ${geometry.c1y} ${geometry.c2x} ${geometry.c2y} ${geometry.x2} ${geometry.y2}`;
}

/** 节点中心的连线锚点（右 = 出口、左 = 入口；重连圆点与连线预览用） */
export function nodeOutletAnchor(node: FlowNode): FlowPoint {
  return { x: node.position.x + NODE_WIDTH, y: node.position.y + NODE_HEIGHT / 2 };
}

export function nodeInletAnchor(node: FlowNode): FlowPoint {
  return { x: node.position.x, y: node.position.y + NODE_HEIGHT / 2 };
}

// ———————— 出口端口（M28 反馈：多个出口要能在右边缘竖排，挑着连） ————————

/** 相邻出口端口的竖向间距（px） */
export const OUTLET_PORT_GAP = 16;

/** 节点右侧的端口数量 = 出边数 + 1（**判断节点**末尾多一个「＋ 添加出口」端口） */
export function outletPortCount(node: FlowNode, outletCount: number): number {
  // 「＋ 添加出口」端口只给**判断节点**（唯一的分支节点）；开始 / Agent 节点恰 1 条出口，
  // 只在还没有出口时给一枚端口用于连第一条；结束节点没有出口（v1.14.5 + v1.14.7 用户口径）。
  const canAdd =
    node.type === 'decision' ||
    ((node.type === 'start' || node.type === 'agent') && outletCount === 0);
  return outletCount + (canAdd ? 1 : 0);
}

/**
 * 第 `index` 个端口的竖向中心（相对节点顶边）：整排以节点竖直中线为轴对称分布，
 * 出边按 `graph.edges` 顺序从上到下，末尾是「添加出口」端口。
 */
export function outletPortOffset(index: number, count: number): number {
  if (count <= 1) return NODE_HEIGHT / 2;
  return NODE_HEIGHT / 2 + (index - (count - 1) / 2) * OUTLET_PORT_GAP;
}

/** 第 `index` 个出口端口（连线起点，世界坐标） */
export function nodeOutletPortAnchor(node: FlowNode, index: number, count: number): FlowPoint {
  return { x: node.position.x + NODE_WIDTH, y: node.position.y + outletPortOffset(index, count) };
}

/** 节点在当前图里的出边（顺序即端口从上到下的顺序） */
export function outletEdges(graph: FlowGraph, nodeId: string): FlowEdge[] {
  return graph.edges.filter((edge) => edge.from === nodeId);
}

/** 全部节点的出边索引（一次 O(E) 建表，画布按节点取端口用） */
export function outletEdgesByNode(graph: FlowGraph): Map<string, FlowEdge[]> {
  const map = new Map<string, FlowEdge[]>();
  for (const edge of graph.edges) {
    const list = map.get(edge.from);
    if (list === undefined) map.set(edge.from, [edge]);
    else list.push(edge);
  }
  return map;
}

// ———————— §8.4 / §8.10 图编辑操作（不可变；编辑器 applyGraph 的输入） ————————

/** 加节点失败类别（展示层按 code 走 i18n） */
export type AddNodeRejectCode = 'too-large' | 'start-exists';

/** 加节点结果：满员 / 已有 start 时拒绝并给类别 + 中文兜底 */
export type AddNodeResult =
  | { ok: true; graph: FlowGraph; node: FlowNode }
  | { ok: false; code: AddNodeRejectCode; message: string };

/** 加节点被拒 → 展示文案 */
export function addNodeRejectionText(code: AddNodeRejectCode, t: Translate): string {
  return code === 'too-large' ? t('flow.connect.tooLarge') : t('flow.library.startExists');
}

/**
 * 加节点（§8.4）：id = `n_<n>`（图内唯一）、位置吸附 8px 并夹在世界层内；
 * `start` 唯一、节点数 ≤40（超限拒绝并提示）。
 */
export function addNode(graph: FlowGraph, type: FlowNodeType, title: string, position: FlowPoint): AddNodeResult {
  if (graph.nodes.length >= FLOW_NODE_LIMIT) {
    return { ok: false, code: 'too-large', message: `流程过大（节点 ≤${FLOW_NODE_LIMIT}、边 ≤${FLOW_EDGE_LIMIT}）` };
  }
  if (type === 'start' && graph.nodes.some((node) => node.type === 'start')) {
    return { ok: false, code: 'start-exists', message: '已有开始节点' };
  }  const node: FlowNode = {
    id: nextNodeId(graph),
    type,
    title,
    prompt: '',
    roles: [],
    position: clampNodePosition({ x: snapValue(position.x), y: snapValue(position.y) }),
  };
  return { ok: true, graph: cloneGraph({ nodes: [...graph.nodes, node], edges: graph.edges }), node };
}

// ———————— 右键菜单：删除 / 复制 / 粘贴 / 添加节点（v1.14.4） ————————

/** 编辑器内剪贴板：只存节点与「两端都在集合内」的边（跨出去的连线不复制） */
export interface FlowClipboard {
  nodes: FlowNode[];
  edges: FlowEdge[];
}

export type PasteRejectCode = 'empty' | 'too-large' | 'start-exists';

export type PasteResult =
  | { ok: true; graph: FlowGraph; nodes: FlowNode[] }
  | { ok: false; code: PasteRejectCode; message: string };

/** 粘贴被拒 → 展示文案（复用既有键，空剪贴板单独一条） */
export function pasteRejectionText(code: PasteRejectCode, t: Translate): string {
  if (code === 'empty') return t('flow.menu.pasteEmpty');
  if (code === 'too-large') return t('flow.connect.tooLarge');
  return t('flow.library.startExists');
}

/** 复制选中的节点（深拷贝；只带集合内部的边，跨出去的连线不带） */
export function copyNodes(graph: FlowGraph, nodeIds: readonly string[]): FlowClipboard {
  const wanted = new Set(nodeIds);
  return {
    nodes: graph.nodes.filter((node) => wanted.has(node.id)).map((node) => structuredClone(node)),
    edges: graph.edges
      .filter((edge) => wanted.has(edge.from) && wanted.has(edge.to))
      .map((edge) => structuredClone(edge)),
  };
}

/** 图内下一个可用 id（给定已用集合；与 `nextNodeId` 同口径，但可连续分配） */
function takeId(prefix: 'n' | 'e', used: Set<string>): string {
  for (let n = 1; ; n += 1) {
    const candidate = `${prefix}_${n}`;
    if (!used.has(candidate)) {
      used.add(candidate);
      return candidate;
    }
  }
}

/**
 * 粘贴（§8.4 的镜像语义）：整组以 `anchor` 为中心落位（吸附 8px、整组夹在世界层内），
 * 节点/边 id 重生成（图内唯一），保留节点内容与分支键/说明/默认标记；跨出去的连线不恢复。
 */
export function pasteNodes(graph: FlowGraph, clipboard: FlowClipboard, anchor: FlowPoint): PasteResult {
  if (clipboard.nodes.length === 0) return { ok: false, code: 'empty', message: '剪贴板是空的' };
  if (graph.nodes.length + clipboard.nodes.length > FLOW_NODE_LIMIT) {
    return { ok: false, code: 'too-large', message: `流程过大（节点 ≤${FLOW_NODE_LIMIT}、边 ≤${FLOW_EDGE_LIMIT}）` };
  }
  if (graph.edges.length + clipboard.edges.length > FLOW_EDGE_LIMIT) {
    return { ok: false, code: 'too-large', message: `流程过大（节点 ≤${FLOW_NODE_LIMIT}、边 ≤${FLOW_EDGE_LIMIT}）` };
  }
  if (clipboard.nodes.some((node) => node.type === 'start') && graph.nodes.some((node) => node.type === 'start')) {
    return { ok: false, code: 'start-exists', message: '已有开始节点' };
  }

  // 整组包围盒 → 中心对齐 anchor（相对排布不变），再整体推回世界层内
  const minX = Math.min(...clipboard.nodes.map((node) => node.position.x));
  const minY = Math.min(...clipboard.nodes.map((node) => node.position.y));
  const maxX = Math.max(...clipboard.nodes.map((node) => node.position.x)) + NODE_WIDTH;
  const maxY = Math.max(...clipboard.nodes.map((node) => node.position.y)) + NODE_HEIGHT;
  let dx = snapValue(anchor.x - (minX + maxX) / 2);
  let dy = snapValue(anchor.y - (minY + maxY) / 2);
  if (minX + dx < 0) dx = -minX;
  if (minY + dy < 0) dy = -minY;
  if (maxX + dx > WORLD_WIDTH) dx = WORLD_WIDTH - maxX;
  if (maxY + dy > WORLD_HEIGHT) dy = WORLD_HEIGHT - maxY;

  const usedNodes = new Set(graph.nodes.map((node) => node.id));
  const usedEdges = new Set(graph.edges.map((edge) => edge.id));
  const nodeIdMap = new Map<string, string>();
  const edges: FlowEdge[] = [];
  const nodes = clipboard.nodes.map((node) => {
    const id = takeId('n', usedNodes);
    nodeIdMap.set(node.id, id);
    return {
      ...structuredClone(node),
      id,
      position: clampNodePosition({ x: node.position.x + dx, y: node.position.y + dy }),
    };
  });
  for (const edge of clipboard.edges) {
    const from = nodeIdMap.get(edge.from);
    const to = nodeIdMap.get(edge.to);
    const id = takeId('e', usedEdges);
    if (from === undefined || to === undefined) continue; // 防御：集合外的端点不恢复
    edges.push({ ...structuredClone(edge), id, from, to });
  }
  return {
    ok: true,
    graph: cloneGraph({ nodes: [...graph.nodes, ...nodes], edges: [...graph.edges, ...edges] }),
    nodes,
  };
}

/** 改节点字段（浅合并；roles/position 深拷贝，保证与入参不共享引用） */
export function patchNode(
  graph: FlowGraph,
  nodeId: string,
  patch: Partial<Pick<FlowNode, 'title' | 'prompt' | 'roles' | 'position'>>,
): FlowGraph {
  return cloneGraph({
    nodes: graph.nodes.map((node) => (node.id === nodeId ? { ...node, ...patch } : node)),
    edges: graph.edges,
  });
}

/** 改边字段（分支键 / 默认走专用函数，这里只处理 label / description / to 之外的展示字段） */
export function patchEdge(graph: FlowGraph, edgeId: string, patch: Partial<Pick<FlowEdge, 'label' | 'description'>>): FlowGraph {
  return cloneGraph({
    nodes: graph.nodes,
    edges: graph.edges.map((edge) => (edge.id === edgeId ? { ...cloneEdge(edge), ...patch } : edge)),
  });
}

/** 批量改节点位置（拖动整组位移；位置一律夹进世界层） */
export function moveNodes(graph: FlowGraph, positions: ReadonlyMap<string, FlowPoint>): FlowGraph {
  return cloneGraph({
    nodes: graph.nodes.map((node) => {
      const position = positions.get(node.id);
      if (position === undefined) return node;
      return { ...node, position: clampNodePosition(position) };
    }),
    edges: graph.edges,
  });
}

/** 多选/选中对象的存在性过滤（撤销、重做、删除后清空，§8.14）：保持原顺序，剔除已不存在的 id */
export function pruneExistingIds(ids: readonly string[], graph: FlowGraph): string[] {
  const alive = new Set(graph.nodes.map((node) => node.id));
  return ids.filter((id) => alive.has(id));
}

/** 批量删节点 + 所有相连边（一条历史；返回删掉的边数用于确认文案） */export function deleteNodes(graph: FlowGraph, nodeIds: readonly string[]): { graph: FlowGraph; removedEdges: number } {
  const ids = new Set(nodeIds);
  const removedEdges = graph.edges.filter((edge) => ids.has(edge.from) || ids.has(edge.to)).length;
  return {
    graph: cloneGraph({
      nodes: graph.nodes.filter((node) => !ids.has(node.id)),
      edges: graph.edges.filter((edge) => !ids.has(edge.from) && !ids.has(edge.to)),
    }),
    removedEdges,
  };
}

/** 节点角色操作：加（去重）/ 删 / 改保留会话（全走不可变图） */
export function addNodeRole(graph: FlowGraph, nodeId: string, roleId: string): FlowGraph {
  const node = nodeById(graph, nodeId);
  if (node === undefined || node.roles.some((role) => role.roleId === roleId)) return cloneGraph(graph);
  return patchNode(graph, nodeId, { roles: [...node.roles.map((role) => ({ ...role })), { roleId, keepSession: false }] });
}

export function removeNodeRole(graph: FlowGraph, nodeId: string, roleId: string): FlowGraph {
  const node = nodeById(graph, nodeId);
  if (node === undefined) return cloneGraph(graph);
  return patchNode(graph, nodeId, { roles: node.roles.filter((role) => role.roleId !== roleId).map((role) => ({ ...role })) });
}

export function setNodeRoleKeepSession(graph: FlowGraph, nodeId: string, roleId: string, keepSession: boolean): FlowGraph {
  const node = nodeById(graph, nodeId);
  if (node === undefined) return cloneGraph(graph);
  return patchNode(graph, nodeId, {
    roles: node.roles.map((role) => (role.roleId === roleId ? { ...role, keepSession } : { ...role })),
  });
}

/** 成员推导（Host `deriveMembersFromGraph` 的客户端镜像，§2.4）：按 nodes 顺序、roles 顺序首次出现去重 */
export function deriveRoleIds(graph: FlowGraph): string[] {
  const seen = new Set<string>();
  const roleIds: string[] = [];
  for (const node of graph.nodes) {
    for (const role of node.roles) {
      if (seen.has(role.roleId)) continue;
      seen.add(role.roleId);
      roleIds.push(role.roleId);
    }
  }
  return roleIds;
}

/**
 * 图的规范化签名（脏检查用）：只包含影响保存结果的字段，`undefined`/`''` 归一，
 * 与对象属性顺序无关——撤销回初始状态后 dirty 必须回到 false。
 */
export function graphSignature(graph: FlowGraph): string {
  return JSON.stringify({
    nodes: graph.nodes.map((node) => [
      node.id,
      node.type,
      node.title,
      node.prompt,
      node.position.x,
      node.position.y,
      node.roles.map((role) => [role.roleId, role.keepSession === true]),
    ]),
    edges: graph.edges.map((edge) => [
      edge.id,
      edge.from,
      edge.to,
      edge.branchKey,
      edge.label ?? '',
      edge.description ?? '',
      edge.isDefault === true,
    ]),
  });
}

/** 校验结果 → 画布标红索引（`data-invalid` 节点 / 边） */
export interface FlowInvalidMarks {
  nodes: ReadonlySet<string>;
  edges: ReadonlySet<string>;
}

export function invalidMarks(issues: readonly FlowIssue[]): FlowInvalidMarks {
  const nodes = new Set<string>();
  const edges = new Set<string>();
  for (const issue of issues) {
    if (issue.nodeId !== undefined) nodes.add(issue.nodeId);
    if (issue.edgeId !== undefined) edges.add(issue.edgeId);
  }
  return { nodes, edges };
}

/**
 * 分支说明是否缺失（§8.11 / I10）：多出口节点的**非默认边**必填。
 * 返回 null = 合规；否则返回面板要展示的红字（界面直接内联判定，未导出为公共 API）。
 */
