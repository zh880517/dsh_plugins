// 角色/预分组字段校验与流程图校验（纯逻辑：无运行期 db、无 node:；只从 db.ts type-only 引
// 图类型——类型在构建时擦除，浏览器侧将来也能复用）。
// 三段式自愈的前两段在这里产出：issue.summary = 错在哪、issue.hint = 正确姿势；
// state 段（当前状态）由路由层补——只有它知道库里现在有什么。图校验的 state 段是图自身状态。
import { DEFAULT_ROLE_COLOR, ROLE_AVATARS, ROLE_COLORS, isRoleAvatar, isRoleColor } from './constants.js';
import type { FlowEdge, FlowGraph, FlowNode, TeamKind } from './db.js';

/** POST /teamagents/roles 收敛后的角色字段（全量、已补默认值） */
export interface RoleFields {
  name: string;
  description: string;
  prompt: string;
  provider: string;
  model: string;
  reasoningEffort: string;
  color: string;
  /** 内置卡通头像 id（M11，D41）：空串 = 自动（客户端按角色名稳定散列）；非空必须是 8 个 id 之一 */
  avatar: string;
  sort: number;
  enabled: boolean;
  /** 绑定的 Agent preset id（M9，D36）：空串 = 继承 Lead 组合；只校验格式，存在性在派发时校验 */
  agentPreset: string;
}

/** POST /teamagents/teams 收敛后的预分组字段（roleIds 有序即成员顺序） */
export interface TeamInput {
  name: string;
  description: string;
  /**
   * 分组级团队约定（M16 / D71）：`''` = 无约定（旧分组缺省）。开房时快照进
   * `rooms.team_prompt`，再注入 Lead 与每个成员的章程；空串零注入。
   */
  prompt: string;
  /** 分组二分（v1.14）：缺省 plain；flow 必须带非空图、名册由图推导 */
  kind: TeamKind;
  /** 流程图：flow 必填；plain 恒 null（带图 → 400） */
  graph: FlowGraph | null;
  /** plain 组的手选名册（有序即成员顺序）；flow 组必须省略（名册由图推导） */
  roleIds?: string[];
}

/**
 * PUT /teamagents/teams/:id 收敛后的补丁（M13 / D60）。出现的键才改：
 * - `kind` 省略 = 不改（与当前 kind 合并后判定图/名册口径）；
 * - `graph` 省略 = 不改；`null` = 清空（仅当合并后仍是 plain 才合法）；
 * - `roleIds` 省略 = 沿用当前名册（kind 改 flow 时一律 400——名册由图推导）。
 */
export interface TeamPatch {
  name?: string;
  description?: string;
  /** 团队约定（M16 / D71）：省略 = 不改；`null` / 纯空白 = 置空（归一成 `''`） */
  prompt?: string;
  kind?: TeamKind;
  graph?: FlowGraph | null;
  roleIds?: string[];
}

/** 字段校验问题：summary = 错在哪，hint = 正确姿势 */
export interface ValidationIssue {
  field: string;
  summary: string;
  hint: string;
}

/** 校验失败：CRUD 抛出，路由层映射成 400 三段式 */
export class FieldValidationError extends Error {
  readonly issue: ValidationIssue;

  constructor(issue: ValidationIssue) {
    super(issue.summary);
    this.issue = issue;
  }
}

function fail(field: string, summary: string, hint: string): never {
  throw new FieldValidationError({ field, summary, hint });
}

/** 请求体必须是 JSON 对象（空体已在上游归一成 {}） */
function asObject(body: unknown): Record<string, unknown> {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    fail('body', '请求体不是 JSON 对象', '请求体必须是一个 JSON 对象，例如 {"name":"Reviewer"}；数组、字符串、数字都会被拒绝。');
  }
  return body as Record<string, unknown>;
}

/** 可选文本字段：字符串；null 视为「置空」，归一成 ''（description/prompt/provider 等） */
function readText(object: Record<string, unknown>, field: string): string | undefined {
  if (!Object.hasOwn(object, field)) return undefined;
  const value = object[field];
  if (value === null) return '';
  if (typeof value !== 'string') {
    fail(field, `字段 ${field} 必须是字符串`, `把 ${field} 改成字符串；可选字段传 null 或直接省略都表示置空。`);
  }
  return value;
}

/** 角色名：非空、不含任何空白字符（@ 文本解析按空白切段，设计 §4.1/§9.2） */
function readRoleName(object: Record<string, unknown>): string | undefined {
  if (!Object.hasOwn(object, 'name')) return undefined;
  const value = object.name;
  if (value === null || typeof value !== 'string') {
    fail('name', '角色名（name）必须是字符串', 'name 传字符串，例如 "Reviewer"；不需要改名字就别带这个字段。');
  }
  if (value === '') {
    fail('name', '角色名（name）不能为空', 'name 必须是非空字符串。');
  }
  if (/\s/.test(value)) {
    fail(
      'name',
      `角色名「${value}」含空白字符（空格/全角空格/Tab/换行等）`,
      '角色名用于群里 @ 提及，@ 解析按空白切段，含空白的名字无法被精确 @；请改用不含任何空白的名字（中英文、数字、连字符都可以）。',
    );
  }
  return value;
}

/** 颜色 token：必须在 allowlist 内；null = 恢复缺省 */
function readColor(object: Record<string, unknown>): string | undefined {
  if (!Object.hasOwn(object, 'color')) return undefined;
  const value = object.color;
  if (value === null) return DEFAULT_ROLE_COLOR;
  if (typeof value !== 'string') {
    fail('color', '颜色（color）必须是字符串', `color 传 token 字符串（可用值：${ROLE_COLORS.join('、')}）。`);
  }
  if (!isRoleColor(value)) {
    fail('color', `颜色 token「${value}」不在允许列表内`, `color 只能取这些 token：${ROLE_COLORS.join('、')}；省略该字段则用缺省 ${DEFAULT_ROLE_COLOR}。`);
  }
  return value;
}

/**
 * 内置卡通头像（M11，D41）：空串/null = **自动**（客户端按角色名稳定散列取头像，Host 不做选择）；
 * 非空必须是 `ROLE_AVATARS` 里的 id。REST 与 `teamagents_role` 工具同口径。
 */
function readAvatar(object: Record<string, unknown>): string | undefined {
  if (!Object.hasOwn(object, 'avatar')) return undefined;
  const value = object.avatar;
  if (value === null) return '';
  if (typeof value !== 'string') {
    fail(
      'avatar',
      '头像（avatar）必须是字符串',
      `avatar 传内置头像 id（可用值：${ROLE_AVATARS.join('、')}）；空串表示自动（按角色名散列），省略 = 创建时自动、更新时不改。`,
    );
  }
  if (value !== '' && !isRoleAvatar(value)) {
    fail(
      'avatar',
      `头像 id「${value}」不在允许列表内`,
      `avatar 只能取这些内置头像：${ROLE_AVATARS.join('、')}；空串表示自动（客户端按角色名稳定散列取一个头像）。`,
    );
  }
  return value;
}

/** 排序值：整数 */
function readSort(object: Record<string, unknown>): number | undefined {
  if (!Object.hasOwn(object, 'sort')) return undefined;
  const value = object.sort;
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    fail('sort', '排序值（sort）必须是整数', 'sort 传整数（缺省 0），例如 10；小数、字符串会被拒绝。');
  }
  return value;
}

/** 停用开关：布尔 */
function readEnabled(object: Record<string, unknown>): boolean | undefined {
  if (!Object.hasOwn(object, 'enabled')) return undefined;
  const value = object.enabled;
  if (typeof value !== 'boolean') {
    fail('enabled', '开关（enabled）必须是布尔值', 'enabled 传 true/false（缺省 true）。');
  }
  return value;
}

/**
 * Agent preset id 的格式（M9，D36）：空串合法（继承 Lead 组合）；非空必须是小写字母/数字
 * 开头、后续可含 `a-z0-9._-`、最长 64 字符（preset id 是 YAML 里的键，禁止空白与路径分隔符）。
 * 这里**只校验格式**——preset 是否存在/可部署由派发时的宿主服务校验（preset 启动期装载，
 * 可能晚于角色创建）。
 */
const AGENT_PRESET_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/;

/**
 * 角色绑定的 Agent preset（M9，D36）：null 视为「置空」（继承 Lead），空串合法；
 * 非空必须是合法 preset id。
 */
function readAgentPreset(object: Record<string, unknown>): string | undefined {
  if (!Object.hasOwn(object, 'agentPreset')) return undefined;
  const value = object.agentPreset;
  if (value === null) return '';
  if (typeof value !== 'string') {
    fail(
      'agentPreset',
      '字段 agentPreset 必须是字符串',
      'agentPreset 传 Agent preset id（空串 = 继承 Lead 组合）；创建时省略 = 继承 Lead，更新时省略 = 不改。可用 preset 见 GET /teamagents/presets。',
    );
  }
  if (value !== '' && !AGENT_PRESET_PATTERN.test(value)) {
    fail(
      'agentPreset',
      `Agent preset id「${value}」格式不合法（须小写字母/数字开头，只含 a-z 0-9 . _ -，最长 64 字符）`,
      'agentPreset 传 preset id 原文（例如 "cordis"）；不要带空白、路径分隔符或大写。留空字符串表示继承 Lead 组合；可用值先用 GET /teamagents/presets 查。',
    );
  }
  return value;
}

/**
 * POST /teamagents/roles 的请求体 → 全量字段（缺省补默认）。
 * name 必填；其余可省略。
 */
export function readRoleInput(body: unknown): RoleFields {
  const object = asObject(body);
  const name = readRoleName(object);
  if (name === undefined) {
    fail('name', '缺少角色名（name）', 'POST /teamagents/roles 的请求体必须带非空 name 字段，例如 {"name":"Reviewer"}。');
  }
  return {
    name,
    description: readText(object, 'description') ?? '',
    prompt: readText(object, 'prompt') ?? '',
    provider: readText(object, 'provider') ?? '',
    model: readText(object, 'model') ?? '',
    reasoningEffort: readText(object, 'reasoningEffort') ?? '',
    color: readColor(object) ?? DEFAULT_ROLE_COLOR,
    avatar: readAvatar(object) ?? '',
    sort: readSort(object) ?? 0,
    enabled: readEnabled(object) ?? true,
    agentPreset: readAgentPreset(object) ?? '',
  };
}

/**
 * PUT /teamagents/roles/:id 的请求体 → 只读出现的键（未出现的键由 db 层保持原值）。
 */
export function readRolePatch(body: unknown): Partial<RoleFields> {
  const object = asObject(body);
  const patch: Partial<RoleFields> = {};
  const name = readRoleName(object);
  if (name !== undefined) patch.name = name;
  const description = readText(object, 'description');
  if (description !== undefined) patch.description = description;
  const prompt = readText(object, 'prompt');
  if (prompt !== undefined) patch.prompt = prompt;
  const provider = readText(object, 'provider');
  if (provider !== undefined) patch.provider = provider;
  const model = readText(object, 'model');
  if (model !== undefined) patch.model = model;
  const reasoningEffort = readText(object, 'reasoningEffort');
  if (reasoningEffort !== undefined) patch.reasoningEffort = reasoningEffort;
  const color = readColor(object);
  if (color !== undefined) patch.color = color;
  const avatar = readAvatar(object);
  if (avatar !== undefined) patch.avatar = avatar;
  const sort = readSort(object);
  if (sort !== undefined) patch.sort = sort;
  const enabled = readEnabled(object);
  if (enabled !== undefined) patch.enabled = enabled;
  const agentPreset = readAgentPreset(object);
  if (agentPreset !== undefined) patch.agentPreset = agentPreset;
  return patch;
}

/** 分组名：必填非空，但允许空白与重名（分组名不参与 @ 解析） */
function readTeamName(object: Record<string, unknown>): string | undefined {
  if (!Object.hasOwn(object, 'name')) return undefined;
  const value = object.name;
  if (value === null || typeof value !== 'string') {
    fail('name', '分组名（name）必须是字符串', 'name 传字符串，例如 "评审组"；不需要改名字就别带这个字段。');
  }
  if (value.trim() === '') {
    fail('name', '分组名（name）不能为空', 'name 必须是非空字符串（分组名可以含空格、可以重名）。');
  }
  return value;
}

/**
 * 分组级团队约定上限（M16 / D71，设计 §26.3）：字符数（`trim()` 后计），超限三段式拒绝。
 * 这份文本会在开房时快照进房间、注入 Lead 与**每个成员**的章程，直接占上下文预算。
 */
export const TEAM_PROMPT_MAX = 4000;

/**
 * 团队约定（M16 / D71）：字符串；`null` = 置空（归一 `''`）；长度按 `trim()` 后计、≤4000。
 * 落库值也取 `trim()` 后的文本——上限不能被首尾空白绕过，同时段内换行原样保留
 * （只削首尾，不动内部换行）。纯空白因此归一成 `''`（= 无约定，章程零注入）。
 */
function readTeamPrompt(object: Record<string, unknown>): string | undefined {
  if (!Object.hasOwn(object, 'prompt')) return undefined;
  const value = object.prompt;
  if (value === null) return '';
  if (typeof value !== 'string') {
    fail(
      'prompt',
      '团队约定（prompt）必须是字符串',
      'prompt 传团队约定全文（多行文本，换行会原样保留）；空串或 null = 无团队约定（不注入任何章程）；创建时省略 = 空约定，更新时省略 = 不改。',
    );
  }
  const text = value.trim();
  if (text.length > TEAM_PROMPT_MAX) {
    fail(
      'prompt',
      `团队约定超长（${text.length} 字符 > ${TEAM_PROMPT_MAX}）`,
      `prompt 控制在 ${TEAM_PROMPT_MAX} 字符以内（开房时会快照进房间、注入 Lead 与每个成员的章程，占上下文预算）；更长的材料放文档或产物文件，在约定里写路径。`,
    );
  }
  return text;
}

/** 成员清单：字符串数组、有序即排序、不得重复；null = 清空成员 */
function readRoleIds(object: Record<string, unknown>): string[] | undefined {
  if (!Object.hasOwn(object, 'roleIds')) return undefined;
  const value = object.roleIds;
  if (value === null) return [];
  if (!Array.isArray(value)) {
    fail('roleIds', 'roleIds 必须是字符串数组', 'roleIds 传角色 id 的有序数组（数组顺序就是成员顺序），例如 ["role-a","role-b"]；不需要成员就传 [] 或省略。');
  }
  for (const item of value) {
    if (typeof item !== 'string' || item === '') {
      fail('roleIds', 'roleIds 里混入了非字符串项', '数组每一项都必须是角色 id 字符串；有效 id 先用 GET /teamagents/roles 查。');
    }
  }
  const seen = new Set<string>();
  for (const id of value as string[]) {
    if (seen.has(id)) {
      fail('roleIds', `roleIds 含重复项：${id}`, '同一个角色在一个分组里只能出现一次；去掉重复 id 后按期望顺序重排提交。');
    }
    seen.add(id);
  }
  return [...value];
}

// ---- 流程图（v1.14 / M28，设计 §34.4；数据层与 Client 预检共用同一份形状口径） --------------
// Host 权威校验 = validateFlowGraph（本文件末尾）；这里的形状判定只负责「JSON 能安全进层」，
// 语义不变量（起止/默认出口/可达性…）一律交给校验器。读路径（db.parseFlowGraph）复用同两个
// 形状判定——坏 JSON / 形状不符一律 null，绝不让脏数据炸配置页。

const FLOW_NODE_TYPES: ReadonlySet<string> = new Set(['start', 'end', 'agent', 'decision']);

/** 节点形状：id/type/title/prompt/roles/position 齐备且类型正确 */
export function isFlowNodeShape(value: unknown): value is FlowNode {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const node = value as Record<string, unknown>;
  if (typeof node.id !== 'string' || node.id === '') return false;
  if (typeof node.type !== 'string' || !FLOW_NODE_TYPES.has(node.type)) return false;
  if (typeof node.title !== 'string' || typeof node.prompt !== 'string') return false;
  if (!Array.isArray(node.roles)) return false;
  for (const entry of node.roles) {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) return false;
    const role = entry as Record<string, unknown>;
    if (typeof role.roleId !== 'string' || role.roleId === '') return false;
    if (typeof role.keepSession !== 'boolean') return false;
  }
  if (node.position === null || typeof node.position !== 'object' || Array.isArray(node.position)) return false;
  const position = node.position as Record<string, unknown>;
  if (typeof position.x !== 'number' || !Number.isFinite(position.x)) return false;
  if (typeof position.y !== 'number' || !Number.isFinite(position.y)) return false;
  if (node.maxParallel !== undefined && !isValidFlowMaxParallel(node.maxParallel)) return false;
  return true;
}

/** 节点并发上限的取值域（v1.16 / W3）：1..20 的整数；缺省 2 */
export const FLOW_MAX_PARALLEL_DEFAULT = 2;
export const FLOW_MAX_PARALLEL_MIN = 1;
export const FLOW_MAX_PARALLEL_MAX = 20;

/** 节点 `maxParallel` 是否合法（形状层与校验器共用） */
export function isValidFlowMaxParallel(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= FLOW_MAX_PARALLEL_MIN &&
    value <= FLOW_MAX_PARALLEL_MAX
  );
}

/** 边形状：id/from/to/branchKey 必填；label/description 出现时必须是字符串、isDefault 必须是布尔 */
export function isFlowEdgeShape(value: unknown): value is FlowEdge {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const edge = value as Record<string, unknown>;
  if (typeof edge.id !== 'string' || edge.id === '') return false;
  if (typeof edge.from !== 'string' || edge.from === '') return false;
  if (typeof edge.to !== 'string' || edge.to === '') return false;
  if (typeof edge.branchKey !== 'string' || edge.branchKey === '') return false;
  if (edge.label !== undefined && typeof edge.label !== 'string') return false;
  if (edge.description !== undefined && typeof edge.description !== 'string') return false;
  if (edge.isDefault !== undefined && typeof edge.isDefault !== 'boolean') return false;
  return true;
}

/**
 * 分支键格式（§8.11）：1–24 个字母 / 数字 / 下划线 / 连字符；默认出口固定 `default`。
 * 这是形状层兜底（Host 权威），编辑器的输入框校验与它同口径。
 */
export const FLOW_BRANCH_KEY_PATTERN = /^[A-Za-z0-9_-]{1,24}$/;

/** graph 入参 → 图（形状不合法 → 400 三段式；节点/边按数组顺序保留） */
function readFlowGraphObject(value: unknown): FlowGraph {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    fail(
      'graph',
      `graph 必须是对象（收到 ${JSON.stringify(value)}）`,
      'graph 传 { nodes: [...], edges: [...] }：节点形如 {id,type,title,prompt,roles,position:{x,y}}，边形如 {id,from,to,branchKey,isDefault?}。',
    );
  }
  const raw = value as { nodes?: unknown; edges?: unknown };
  if (!Array.isArray(raw.nodes) || !Array.isArray(raw.edges)) {
    fail('graph', 'graph 必须带 nodes 与 edges 两个数组', 'graph 传 { nodes: [...], edges: [...] }；新建流程至少要有 1 个 start 节点与 1 个 end 节点。');
  }
  const nodes: FlowNode[] = [];
  const nodeIds = new Set<string>();
  raw.nodes.forEach((node: unknown, index: number) => {
    if (node !== null && typeof node === 'object' && !Array.isArray(node)) {
      const candidate = node as Record<string, unknown>;
      if (candidate.maxParallel !== undefined && !isValidFlowMaxParallel(candidate.maxParallel)) {
        fail(
          `graph.nodes[${index}].maxParallel`,
          `节点「${typeof candidate.title === 'string' && candidate.title.trim() !== '' ? candidate.title : candidate.id ?? index + 1}」的 maxParallel 不合法（收到 ${JSON.stringify(candidate.maxParallel)}；必须是 ${FLOW_MAX_PARALLEL_MIN}..${FLOW_MAX_PARALLEL_MAX} 的整数）`,
          `maxParallel 控制同一节点同时派发的角色数，缺省 ${FLOW_MAX_PARALLEL_DEFAULT}；传 ${FLOW_MAX_PARALLEL_MIN}..${FLOW_MAX_PARALLEL_MAX} 的整数，省略 = 缺省。`,
        );
      }
    }
    if (!isFlowNodeShape(node)) {
      fail(
        `graph.nodes[${index}]`,
        `graph.nodes 第 ${index + 1} 个节点形状不合法`,
        '节点必须是 { id, type: start|end|agent|decision, title, prompt, roles: [{roleId, keepSession}], position: {x,y}, maxParallel? }；roles 对 start/end/decision 恒为空数组。',
      );
    }
    if (nodeIds.has(node.id)) {
      fail(
        `graph.nodes[${index}].id`,
        `节点 id「${node.id}」在图中重复`,
        '图内节点 id 必须唯一；复制/导入节点时重新生成 id（编辑器会自动发新 id）。',
      );
    }
    nodeIds.add(node.id);
    nodes.push(node);
  });
  const edges: FlowEdge[] = [];
  const edgeIds = new Set<string>();
  raw.edges.forEach((edge: unknown, index: number) => {
    if (!isFlowEdgeShape(edge)) {
      fail(
        `graph.edges[${index}]`,
        `graph.edges 第 ${index + 1} 条边形状不合法`,
        '边必须是 { id, from, to, branchKey, label?, description?, isDefault? }；默认出口固定 branchKey="default" 且 isDefault=true。',
      );
    }
    if (edgeIds.has(edge.id)) {
      fail(`graph.edges[${index}].id`, `连线 id「${edge.id}」在图中重复`, '图内连线 id 必须唯一；复制/导入连线时重新生成 id。');
    }
    // 悬空边：源/目标必须是图中已声明的节点（否则运行期取不到节点，图不可执行）
    if (!nodeIds.has(edge.from)) {
      fail(
        `graph.edges[${index}].from`,
        `连线引用了不存在的源节点「${edge.from}」`,
        '连线的 from 必须是 graph.nodes 里的节点 id；先删掉这条悬空边，或先补上对应节点。',
      );
    }
    if (!nodeIds.has(edge.to)) {
      fail(
        `graph.edges[${index}].to`,
        `连线引用了不存在的目标节点「${edge.to}」`,
        '连线的 to 必须是 graph.nodes 里的节点 id；先删掉这条悬空边，或先补上对应节点。',
      );
    }
    // 分支键格式（§8.11）：1–24 个字母/数字/下划线/连字符；默认出口键恒为 default（I5）
    if (!FLOW_BRANCH_KEY_PATTERN.test(edge.branchKey)) {
      fail(
        `graph.edges[${index}].branchKey`,
        `分支键「${edge.branchKey}」格式不合法`,
        'branchKey 只允许 1–24 个字母、数字、下划线或连字符（例如 pass / fail / rework_2 / branch-3）；默认出口固定 "default"。',
      );
    }
    if (edge.isDefault === true && edge.branchKey !== 'default') {
      fail(
        `graph.edges[${index}].isDefault`,
        `默认出口的分支键必须是 "default"（当前「${edge.branchKey}」）`,
        '默认出口固定 branchKey="default" 且 isDefault=true；其余分支用唯一键并取消 isDefault。',
      );
    }
    edgeIds.add(edge.id);
    edges.push(edge);
  });
  return { nodes, edges };
}

/** kind 入参：只认 plain / flow（省略 = undefined，由调用方补缺省/沿用当前） */
function readTeamKind(object: Record<string, unknown>): TeamKind | undefined {
  if (!Object.hasOwn(object, 'kind')) return undefined;
  const value = object.kind;
  if (value !== 'plain' && value !== 'flow') {
    fail(
      'kind',
      `kind 必须是 plain 或 flow（收到 ${JSON.stringify(value)}）`,
      'kind 传 "plain"（普通任务组，手选成员）或 "flow"（流程任务组，成员由图推导）；创建时省略 = plain，更新时省略 = 不改。',
    );
  }
  return value;
}

/** graph 入参：undefined = 未出现；null = 显式清空；对象 = 形状校验后的图 */
function readTeamGraph(object: Record<string, unknown>): FlowGraph | null | undefined {
  if (!Object.hasOwn(object, 'graph')) return undefined;
  const value = object.graph;
  if (value === null) return null;
  return readFlowGraphObject(value);
}

/** POST /teamagents/teams 的请求体 → 全量字段（name 必填；kind 缺省 plain；roleIds 缺省 []） */
export function readTeamInput(body: unknown): TeamInput {
  const object = asObject(body);
  const name = readTeamName(object);
  if (name === undefined) {
    fail('name', '缺少分组名（name）', 'POST /teamagents/teams 的请求体必须带非空 name 字段，例如 {"name":"评审组"}。');
  }
  const kind = readTeamKind(object) ?? 'plain';
  const graph = readTeamGraph(object);
  const roleIds = readRoleIds(object);
  if (kind === 'flow') {
    if (graph === undefined || graph === null) {
      fail(
        'graph',
        '流程任务组必须带流程图（graph）',
        'flow 组传 graph: {nodes:[…],edges:[…]}（至少一个开始节点与一个结束节点）；只想手选成员请用 kind:"plain"。',
      );
    }
    if (graph.nodes.length === 0) {
      fail('graph', '流程图不能为空（至少一个开始节点与一个结束节点）', '先在编辑器里加开始/结束节点与角色节点，再保存；或者改用 kind:"plain" 手选成员。');
    }
    if (roleIds !== undefined) {
      fail(
        'roleIds',
        '流程任务组的成员由流程图推导，不能传 roleIds',
        '从图的 agent 节点 roles 里维护成员（节点顺序即名册顺序）；要手选成员请改用 kind:"plain"。',
      );
    }
  } else if (graph !== undefined && graph !== null) {
    fail('graph', '普通任务组不能带流程图', '要建流程任务组请传 kind:"flow" 与 graph；普通组只维护 roleIds 名册。');
  }
  return {
    name,
    description: readText(object, 'description') ?? '',
    // M16 / D71：团队约定缺省 = 无约定（空串零注入）
    prompt: readTeamPrompt(object) ?? '',
    kind,
    graph: kind === 'flow' ? graph! : null,
    ...(roleIds === undefined ? {} : { roleIds }),
  };
}

/**
 * PUT /teamagents/teams/:id 的请求体 → 只读出现的键。kind 与当前值的一致性在 db.updateTeam
 * 判定（模式不可互转）；这里只挡「kind 已明确为 plain 却带图」这种自相矛盾。
 */
export function readTeamPatch(body: unknown): TeamPatch {
  const object = asObject(body);
  const patch: TeamPatch = {};
  const name = readTeamName(object);
  if (name !== undefined) patch.name = name;
  const description = readText(object, 'description');
  if (description !== undefined) patch.description = description;
  // M16 / D71：团队约定——省略 = 不改，null / 纯空白 = 置空（''）
  const prompt = readTeamPrompt(object);
  if (prompt !== undefined) patch.prompt = prompt;
  const kind = readTeamKind(object);
  if (kind !== undefined) patch.kind = kind;
  const graph = readTeamGraph(object);
  if (graph !== undefined) patch.graph = graph;
  if (kind === 'plain' && graph !== undefined && graph !== null) {
    fail('graph', '普通任务组不能带流程图', '要改成流程任务组请同时传 kind:"flow" 与 graph；普通组只维护 roleIds 名册。');
  }
  const roleIds = readRoleIds(object);
  if (roleIds !== undefined) patch.roleIds = roleIds;
  return patch;
}

/**
 * 复制输入的归一形态（M15，设计 §25.3）：REST `POST /teamagents/{roles,teams}/duplicate` 的
 * `{ sourceId, name? }` 与配置工具 `duplicate` 动作（工具面 `{ action:'duplicate', id, name? }`，
 * id 由工具层换成 sourceId）共用。
 */
export interface DuplicateInput {
  /** 要复制的实体 id（必填） */
  sourceId: string;
  /** 显式名字；省略 = 由服务层按 `<原名>-副本` 自动生成（被占用则 -副本2…） */
  name?: string;
}

/**
 * 复制请求体 → `{ sourceId, name? }`（设计 §25.2 / §25.3）。
 * - `sourceId` 必填非空字符串（缺失/空串 → 400 三段式，hint 给取 id 的方式）；
 * - `name` 省略 = 自动副本名；出现时按该实体的既有名字校验（角色名禁任何空白、分组名仅需
 *   非空）后照办、不静默改名。**占用判定不在这里做**：角色由 roles.name NOCASE UNIQUE
 *   在 DB 层兜住（重名 → 三段式拒绝）；分组名本来就不唯一（create/update 都允许重名），
 *   复制态与常规 create 对齐——显式重名允许（M15 裁决 R1）。
 */
export function readDuplicateInput(body: unknown, kind: 'role' | 'team'): DuplicateInput {
  const object = asObject(body);
  const sourceId = object.sourceId;
  if (typeof sourceId !== 'string' || sourceId.trim() === '') {
    const label = kind === 'role' ? '角色' : '预分组';
    const example = kind === 'role' ? 'role-<uuid>' : 'team-<uuid>';
    const list = kind === 'role' ? 'roles' : 'teams';
    fail(
      'sourceId',
      `缺少要复制的${label} id（sourceId）`,
      `请求体必须带 sourceId（源${label} id，形如 ${example}）：先 GET /teamagents/${list} 或 action:list 取 id；name 可选，省略则自动加 -副本 后缀。`,
    );
  }
  const name = kind === 'role' ? readRoleName(object) : readTeamName(object);
  return name === undefined ? { sourceId } : { sourceId, name };
}

/** POST /teamagents/sessions/:id/enable 收敛后的选组方式（teamId 与 roleIds 恰好其一） */
export interface RoomEnableInput {
  teamId?: string;
  roleIds?: string[];
}

/**
 * POST /teamagents/sessions/:id/enable 的请求体 → 恰好一种选组方式。
 * 手选模式 roleIds 至少一个（空分组无法建群；预分组模式下的空名册由 db 层按「分组无效」拒绝）。
 */
export function readRoomEnableInput(body: unknown): RoomEnableInput {
  const object = asObject(body);
  const hasTeamId = Object.hasOwn(object, 'teamId');
  const hasRoleIds = Object.hasOwn(object, 'roleIds');
  if (hasTeamId && hasRoleIds) {
    fail(
      'body',
      'teamId 与 roleIds 不能同时提供',
      '开启请求体二选一：{"teamId":"team-…"} 按预分组开启，或 {"roleIds":["role-…", …]} 手选角色开启。',
    );
  }
  if (!hasTeamId && !hasRoleIds) {
    fail(
      'body',
      '缺少选组方式（teamId 或 roleIds）',
      '开启请求体必须带 teamId（预分组 id，GET /teamagents/teams 查询）或 roleIds（角色 id 有序数组，GET /teamagents/roles 查询），两者恰好其一。',
    );
  }
  if (hasTeamId) {
    const value = object.teamId;
    if (typeof value !== 'string' || value.trim() === '') {
      fail('teamId', 'teamId 必须是非空字符串', 'teamId 传预分组 id；可用 id 先用 GET /teamagents/teams 查。');
    }
    return { teamId: value };
  }
  const roleIds = readRoleIds(object);
  if (roleIds === undefined || roleIds.length === 0) {
    fail(
      'roleIds',
      'roleIds 必须是非空的角色 id 数组',
      '手选角色开启至少要选一个角色：GET /teamagents/roles 查看有效 id 后，按期望的成员顺序提交 roleIds。',
    );
  }
  return { roleIds };
}

// ---- 流程图校验（v1.14 / M28，设计 §34.4；flow-dev-plan §3.2 的 12 行规则全覆盖） ----------
// Host 权威：返回 FlowIssue[]（空数组 = 合法）。校验器是纯函数（不碰 db），角色信息由调用方
// 传入（db.createTeam/updateTeam 在写入前调用；非空 → 400 三段式）。
// Client 预检（ui/flow-logic.ts）是同一套规则的**纯逻辑镜像**，两端 code 序列由 parity 测试钉死。

/** 图规模上限（I11）：节点 ≤ 40、边 ≤ 80 */
export const FLOW_NODE_LIMIT = 40;
export const FLOW_EDGE_LIMIT = 80;
/** 节点提示词上限（I9） */
export const FLOW_PROMPT_MAX = 2000;
/** 分支说明上限（I10） */
export const FLOW_BRANCH_DESC_MAX = 200;

/** 校验问题代码（§3.2 的 12 行规则展开后的全部 code） */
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

/** 一条图校验问题：summary = 错在哪，hint = 正确姿势，state = 当前图状态（三段式齐备） */
export interface FlowIssue {
  code: FlowIssueCode;
  nodeId?: string;
  edgeId?: string;
  summary: string;
  hint: string;
  state: string;
}

/** 角色校验所需的最小信息（db.listRoles 的 Role 结构兼容） */
export interface FlowRoleInfo {
  name: string;
  enabled: boolean;
}

/** state 段里每类问题的计数标签（三段式第三段 = 当前图状态） */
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

/**
 * 全部校验码（运行时清单，供说明书/测试做**双向一致性**：代码新增而文档漏写即挂）。
 * 从标签表派生——新增 code 必须同时补标签，否则 `Record<FlowIssueCode, string>` 编译不过。
 */
export const FLOW_ISSUE_CODES: readonly FlowIssueCode[] = Object.keys(FLOW_ISSUE_STATE_LABEL) as FlowIssueCode[];

/** 节点展示名（标题空 = 用 id；标题不参与校验，只影响文案） */
function nodeLabel(node: FlowNode): string {
  const title = node.title.trim();
  return title === '' ? node.id : title;
}

type DraftIssue = Omit<FlowIssue, 'state'>;

/**
 * 图校验（Host 权威，纯函数）：按 §3.2 的 code 表顺序产出问题，同 code 内按 `nodes` 顺序
 * （自连/重复分支键等带边的再按出边数组顺序）。空数组 = 合法。
 *
 * 规则覆盖（§2.2 I1–I11 / §34.4）：
 * - I1 起止：`start-count`（恰好 1 个；end ≥1 由 `dead-end` 兜底——无 end 时所有节点都到不了结束）；
 * - I2 起止连接：`start-inlet` / `end-outlet`；
 * - I3 出口与默认边：`start-outlet`（开始节点恰 1 条出口）/ `no-outlet` / `default-count`（含默认边键必须为 `default`）；
 * - I4 入口：`no-inlet`；
 * - I5/I6 分支键：`branch-duplicate`；
 * - I7 自连：`self-loop`；
 * - I8 角色：`role-empty` / `role-invalid` / `role-forbidden`；
 * - I9 提示词：`prompt-empty`（含超长）/ `prompt-forbidden`；
 * - I10 分支说明：`branch-desc-missing`（含超长）；
 * - I11 规模与可达性：`too-large` / `unreachable` / `dead-end`。
 * 环与回边不受限（不产生问题）；`position` 不参与校验。
 */
export function validateFlowGraph(graph: FlowGraph, rolesById: ReadonlyMap<string, FlowRoleInfo>): FlowIssue[] {
  const nodes = graph.nodes;
  const edges = graph.edges;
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

  // 1 start-count：恰好一个开始节点
  const starts = nodes.filter((node) => node.type === 'start');
  if (starts.length !== 1) {
    push('start-count', `流程必须有且只有一个开始节点（当前 ${starts.length} 个）`, '删掉多余的开始节点，或把它的类型改成 Agent/判断节点');
  }
  // 2 start-inlet：开始节点不能有入边
  for (const node of nodes) {
    if (node.type !== 'start' || inOf(node.id).length === 0) continue;
    push('start-inlet', '开始节点不能有入边', '删掉指向「开始」的连线；分支只能指向 Agent/判断/结束节点', { nodeId: node.id });
  }
  // 3 end-outlet：结束节点不能有出边
  for (const node of nodes) {
    if (node.type !== 'end' || outOf(node.id).length === 0) continue;
    push('end-outlet', '结束节点不能有出边', '删掉从「结束」出发的连线', { nodeId: node.id });
  }
  // 3.5 start-outlet：开始节点只能有 1 条出口（多出口只属判断节点）
  for (const node of nodes) {
    if (node.type !== 'start' || outOf(node.id).length <= 1) continue;
    push(
      'start-outlet',
      `开始节点只能有 1 条出口（当前 ${outOf(node.id).length} 条）`,
      '删掉多余的连线；要按分支走，请把分支挂到判断节点上',
      { nodeId: node.id },
    );
  }
  // 3.6 agent-outlet：Agent 节点也只走一条默认出口（用户口径 v1.14.7）
  for (const node of nodes) {
    if (node.type !== 'agent' || outOf(node.id).length <= 1) continue;
    push(
      'agent-outlet',
      `Agent 节点只能有 1 条出口（当前 ${outOf(node.id).length} 条）`,
      '删掉多余的连线；要按条件走分支，请在它后面加一个判断节点，由判断节点分叉',
      { nodeId: node.id },
    );
  }
  // 4 no-outlet：非 end 节点至少一条出边
  for (const node of nodes) {
    if (node.type === 'end' || outOf(node.id).length > 0) continue;
    push('no-outlet', `节点「${nodeLabel(node)}」缺少出口`, '给它加一条出边，并把其中一条设为默认出口', { nodeId: node.id });
  }
  // 5 no-inlet：非 start 节点至少一条入边
  for (const node of nodes) {
    if (node.type === 'start' || inOf(node.id).length > 0) continue;
    push('no-inlet', `节点「${nodeLabel(node)}」没有入口`, '从上游节点连一条边进来', { nodeId: node.id });
  }
  // 6 branch-duplicate：同源 branchKey 唯一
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
  // 7 default-count：非 end 节点恰一条默认边，且默认边的键恒为 'default'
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
    } else if (defaults[0]!.branchKey !== 'default') {
      push(
        'default-count',
        `节点「${nodeLabel(node)}」的默认出口分支键必须是 default（当前「${defaults[0]!.branchKey}」）`,
        '默认出口的键固定为 default，其余分支用 pass / fail / branch-N 等唯一键',
        { nodeId: node.id, edgeId: defaults[0]!.id },
      );
    }
  }
  // 8 role-empty / role-invalid：agent 至少一个启用角色；其他类型必须为空
  for (const node of nodes) {
    if (node.type !== 'agent') continue;
    if (node.roles.length === 0) {
      push('role-empty', `节点「${nodeLabel(node)}」没有绑定角色`, '在右侧属性面板添加角色', { nodeId: node.id });
      continue;
    }
    for (const role of node.roles) {
      const info = rolesById.get(role.roleId);
      if (info !== undefined && info.enabled) continue;
      push('role-invalid', `角色「${info?.name ?? role.roleId}」不存在或已停用`, '换一个启用的角色', { nodeId: node.id });
    }
  }
  // 9 role-forbidden：decision/start/end 不能绑定角色
  for (const node of nodes) {
    if (node.type === 'agent' || node.roles.length === 0) continue;
    const label = node.type === 'decision' ? '判断节点' : node.type === 'start' ? '开始节点' : '结束节点';
    push('role-forbidden', `${label}不能绑定角色`, node.type === 'decision' ? '清空该节点的角色（判断由 Lead 选择分支）' : '清空该节点的角色', {
      nodeId: node.id,
    });
  }
  // 8.5 max-parallel-invalid（v1.16 / W3）：并发上限只允许 1..20 的整数
  for (const node of nodes) {
    if (node.maxParallel === undefined || isValidFlowMaxParallel(node.maxParallel)) continue;
    push(
      'max-parallel-invalid',
      `节点「${nodeLabel(node)}」的 maxParallel 不合法（收到 ${JSON.stringify(node.maxParallel)}；必须是 ${FLOW_MAX_PARALLEL_MIN}..${FLOW_MAX_PARALLEL_MAX} 的整数）`,
      `maxParallel 控制同一节点同时派发的角色数，缺省 ${FLOW_MAX_PARALLEL_DEFAULT}；省略或传 ${FLOW_MAX_PARALLEL_MIN}..${FLOW_MAX_PARALLEL_MAX} 的整数。`,
      { nodeId: node.id },
    );
  }
  // 10 unreachable / dead-end / too-large / self-loop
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
  // 11 prompt-empty / prompt-forbidden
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
  // 12 branch-desc-missing：多出口节点的非默认边必须有分支说明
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
