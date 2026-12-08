// 角色/预分组字段校验（纯逻辑：无运行期 db、无 node:；仅从 db.ts type-only 引 RoleLifecycle
// ——类型在构建时擦除，浏览器侧将来也能复用）。
// 三段式自愈的前两段在这里产出：issue.summary = 错在哪、issue.hint = 正确姿势；
// state 段（当前状态）由路由层补——只有它知道库里现在有什么。
import { DEFAULT_ROLE_COLOR, ROLE_AVATARS, ROLE_COLORS, isRoleAvatar, isRoleColor } from './constants.js';
import type { FlowTemplate, LifecycleOverride, RoleLifecycle } from './db.js';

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

/**
 * 预分组成员输入（M13 / D60；M24 / D80 起是会话策略的**唯一**设置位置）：`lifecycle` 三态——
 * `''` = 未覆盖（按常驻生效），`'task'` / `'resident'` = 该分组对这个成员的覆盖。
 * 空串不是合法覆盖值，只是「未覆盖」标记。
 */
export interface TeamMemberInput {
  roleId: string;
  lifecycle: LifecycleOverride;
}

/** POST /teamagents/teams 收敛后的预分组字段（members 有序即成员顺序） */
export interface TeamInput {
  name: string;
  description: string;
  /**
   * 分组级团队约定（M16 / D71）：`''` = 无约定（旧分组缺省）。开房时快照进
   * `rooms.team_prompt`，再注入 Lead 与每个成员的章程；空串零注入。
   */
  prompt: string;
  /** 分组流程声明（M26 / D82）：null = 无流程；开房时快照进房间 */
  flowTemplate: FlowTemplate | null;
  members: TeamMemberInput[];
}

/**
 * PUT /teamagents/teams/:id 收敛后的补丁（M13 / D60）。**保留两条入口的来源**——create 时
 * 新建分组没有既有覆盖，roleIds 可以安全归一成 members；但 update 必须区分：
 * - `roleIds`（旧入口）：纯选择/排序，按 roleId **沿用分组既有覆盖**（被移除角色的覆盖随之丢弃）；
 * - `members`（新入口）：显式逐成员覆盖，出现即全量替换（`lifecycle: ''` 表示清空该成员覆盖）。
 * 两者仍二选一（同时给在校验层拒绝）。
 */
export interface TeamPatch {
  name?: string;
  description?: string;
  /** 团队约定（M16 / D71）：省略 = 不改；`null` / 纯空白 = 置空（归一成 `''`） */
  prompt?: string;
  /** 分组流程声明（M26 / D82）：省略 = 不改；`null` = 清空（无流程） */
  flowTemplate?: FlowTemplate | null;
  roleIds?: string[];
  members?: TeamMemberInput[];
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

/**
 * members 元素（M13 / D60；M24 / D80 起是会话策略的**唯一**入口）：`{ roleId, lifecycle? }` 形状。
 * `roleId` 非空字符串、数组内去重保序（数组顺序即成员顺序）；`lifecycle` 省略 = `''`（未覆盖，
 * 按常驻生效），出现时只认 `'' | 'task' | 'resident'` 三态，其它值（含 null）一律拒绝。
 */
function readMembers(object: Record<string, unknown>): TeamMemberInput[] | undefined {
  if (!Object.hasOwn(object, 'members')) return undefined;
  const value = object.members;
  if (value === null) return []; // 与 roleIds:null 同口径：清空成员
  if (!Array.isArray(value)) {
    fail(
      'members',
      'members 必须是对象数组',
      'members 传 [{roleId, lifecycle?}] 有序数组（数组顺序就是成员顺序），例如 [{"roleId":"role-…","lifecycle":"task"},{"roleId":"role-…"}]；不需要成员就传 [] 或省略。',
    );
  }
  const seen = new Set<string>();
  return value.map((item: unknown, index: number) => {
    const field = `members[${index}]`;
    if (item === null || typeof item !== 'object' || Array.isArray(item)) {
      fail(
        field,
        `members 第 ${index + 1} 项不是对象`,
        '每一项都必须是 { roleId, lifecycle? } 形状的对象，例如 {"roleId":"role-…","lifecycle":"task"}；只做选择/排序（不改已有会话策略）时用 roleIds 更省事。',
      );
    }
    const entry = item as Record<string, unknown>;
    const roleId = entry.roleId;
    if (typeof roleId !== 'string' || roleId === '') {
      fail(
        `${field}.roleId`,
        `members 第 ${index + 1} 项缺少角色 id（roleId）`,
        'members 每一项都必须带非空的 roleId 字符串（有效 id 先用 GET /teamagents/roles 或 action:list 查）。',
      );
    }
    if (seen.has(roleId)) {
      fail(`${field}.roleId`, `members 含重复角色：${roleId}`, '同一个角色在一个分组里只能出现一次；去掉重复项后按期望顺序重排提交。');
    }
    seen.add(roleId);
    let lifecycle: LifecycleOverride = '';
    if (Object.hasOwn(entry, 'lifecycle')) {
      const raw = entry.lifecycle;
      if (raw !== '' && raw !== 'task' && raw !== 'resident') {
        fail(
          `${field}.lifecycle`,
          `members 第 ${index + 1} 项的 lifecycle 不合法（收到 ${JSON.stringify(raw)}）`,
          'lifecycle 三态：省略或 "" = 常驻（缺省）；"task" = 单任务（本轮任务内复用会话，本轮结束退场）；"resident" = 常驻（跨轮复用）。',
        );
      }
      lifecycle = raw as LifecycleOverride;
    }
    return { roleId, lifecycle };
  });
}

/**
 * 团队输入里成员清单的入口判别（M13 / D60）：`roleIds`（旧，纯选择）与 `members`（新，
 * 可逐成员覆盖生命周期）**二选一**——同时给一律拒绝，避免「到底听谁」的歧义。
 * 返回判别结果而非直接拍平：updateTeam 要靠它区分「roleIds 纯选择（沿用既有覆盖）」与
 * 「members 显式覆盖（`''` = 清空）」；createTeam 没有既有覆盖，由调用方归一成 members。
 */
type TeamMemberSource = { kind: 'members'; members: TeamMemberInput[] } | { kind: 'roleIds'; roleIds: string[] };

function readTeamMemberSource(object: Record<string, unknown>): TeamMemberSource | undefined {
  const hasMembers = Object.hasOwn(object, 'members');
  const hasRoleIds = Object.hasOwn(object, 'roleIds');
  if (hasMembers && hasRoleIds) {
    fail(
      'members',
      'members 与 roleIds 不能同时提供',
      '团队输入二选一：需要显式设置/清空会话策略时用 members（[{"roleId":"role-…","lifecycle":"task"}]），只做选择/排序时用 roleIds（不改已有会话策略）；两者不能同时出现。',
    );
  }
  if (hasMembers) return { kind: 'members', members: readMembers(object) ?? [] };
  const roleIds = readRoleIds(object);
  return roleIds === undefined ? undefined : { kind: 'roleIds', roleIds };
}

/** 流程角色集合上限（M26 / D82）：与流水线阶段数上限同量级，够表达常见分工 */
export const FLOW_ROLE_LIMIT = 8;

/**
 * 分组流程声明（M26 / D82）：`{ roles: string[], requireReview?: boolean }`。
 * - 省略字段 → undefined（不改）；`null` → null（清空流程）；
 * - `roles` 必须是 1–8 个**不重复的非空角色名**（角色名本身禁空白，见 readRoleName）；
 * - `requireReview` 省略 = false（进入循环不需要方案审阅）。
 */
function readFlowTemplate(object: Record<string, unknown>): FlowTemplate | null | undefined {
  if (!Object.hasOwn(object, 'flowTemplate')) return undefined;
  const value = object.flowTemplate;
  if (value === null) return null;
  if (typeof value !== 'object' || Array.isArray(value)) {
    fail(
      'flowTemplate',
      `flowTemplate 必须是对象或 null（收到 ${JSON.stringify(value)}）`,
      'flowTemplate 传 { roles: ["方案细化","代码开发","代码审查","测试"], requireReview: true }；null 或省略表示无流程。',
    );
  }
  const raw = value as Record<string, unknown>;
  const rolesValue = raw.roles;
  if (!Array.isArray(rolesValue)) {
    fail('flowTemplate.roles', 'flowTemplate.roles 必须是角色名数组', '例如 { roles: ["方案细化","代码开发","代码审查","测试"] }；空数组 = 无流程。');
  }
  const roles: string[] = [];
  for (const entry of rolesValue) {
    if (typeof entry !== 'string' || entry === '') {
      fail('flowTemplate.roles', `flowTemplate.roles 含非字符串或空串（收到 ${JSON.stringify(entry)}）`, '每个元素必须是名册里的角色名（非空字符串），不要传 role id。');
    }
    if (/\s/.test(entry)) {
      fail('flowTemplate.roles', `流程角色名「${entry}」含空白字符`, '角色名不含空白（@ 解析按空白切段）；直接写名册里的角色名。');
    }
    if (roles.includes(entry)) {
      fail('flowTemplate.roles', `流程角色「${entry}」重复`, '每个角色只在 roles 里出现一次；循环内同一角色可以承担多步，不需要重复声明。');
    }
    roles.push(entry);
  }
  if (roles.length > FLOW_ROLE_LIMIT) {
    fail('flowTemplate.roles', `流程角色最多 ${FLOW_ROLE_LIMIT} 个（收到 ${roles.length} 个）`, '流程只声明「哪些角色在循环里」；阶段顺序由 Lead 编排，不需要把每一步都列成角色。');
  }
  const requireReview = raw.requireReview;
  if (requireReview !== undefined && typeof requireReview !== 'boolean') {
    fail('flowTemplate.requireReview', 'flowTemplate.requireReview 必须是布尔值', 'true = 进入循环前必须有任务规划签发且未消费的方案审阅批准；false / 省略 = 不要求。');
  }
  return roles.length === 0 ? null : { roles, requireReview: requireReview === true };
}

/** POST /teamagents/teams 的请求体 → 全量字段（name 必填，members 缺省 []） */
export function readTeamInput(body: unknown): TeamInput {
  const object = asObject(body);
  const name = readTeamName(object);
  if (name === undefined) {
    fail('name', '缺少分组名（name）', 'POST /teamagents/teams 的请求体必须带非空 name 字段，例如 {"name":"评审组"}。');
  }
  // 新建分组没有既有覆盖：roleIds 归一成「全部未覆盖」的 members（与升级前行为一致）
  const source = readTeamMemberSource(object);
  const members =
    source === undefined
      ? []
      : source.kind === 'members'
        ? source.members
        : source.roleIds.map((roleId) => ({ roleId, lifecycle: '' as LifecycleOverride }));
  return {
    name,
    description: readText(object, 'description') ?? '',
    // M16 / D71：团队约定缺省 = 无约定（空串零注入）
    prompt: readTeamPrompt(object) ?? '',
    // M26 / D82：流程声明缺省 = 无流程
    flowTemplate: readFlowTemplate(object) ?? null,
    members,
  };
}

/**
 * PUT /teamagents/teams/:id 的请求体 → 只读出现的键。**保留来源**：`roleIds` 原样留在
 * `patch.roleIds`（纯选择，db 层按 roleId 沿用既有覆盖），`members` 留在 `patch.members`
 * （显式覆盖，全量替换）。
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
  // M26 / D82：流程声明——省略 = 不改，null = 清空
  const flowTemplate = readFlowTemplate(object);
  if (flowTemplate !== undefined) patch.flowTemplate = flowTemplate;
  const source = readTeamMemberSource(object);
  if (source?.kind === 'members') patch.members = source.members;
  else if (source?.kind === 'roleIds') patch.roleIds = source.roleIds;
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
  /** M26 / D82：按分组开启时是否启用分组流程（缺省 true）；手选角色开启忽略 */
  flow?: boolean;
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
    const flow = object.flow;
    if (flow !== undefined && typeof flow !== 'boolean') {
      fail('flow', 'flow 必须是布尔值', 'flow=true（缺省）按分组流程声明启用开发循环；flow=false 只建群不启用流程（模板仍留在分组里）。');
    }
    return { teamId: value, ...(flow === undefined ? {} : { flow }) };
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

// ---- 开发流水线（M12 / 设计 §22.2；数据层与工具层共用的校验与 JSON 边界） ------------------
// 流水线定义 = 通用 stages 数组 + autoAdvance/maxAttempts；任务清单在 create 时一次性声明。
// 三段式自愈的前两段在这里产出（issue.summary / issue.hint），state 段由工具层补。

/** 阶段形态：work = 执行段（completed 即过），gate = 门禁段（按判定协议收口） */
export type PipelineStageKind = 'work' | 'gate';

/** 流水线阶段定义（rooms.pipeline JSON 的 stages[] 元素，camelCase 键同成员快照惯例） */
export interface PipelineStage {
  id: string;
  role: string;
  kind: PipelineStageKind;
  /** 门禁失败后的回退目标（缺省 = 首个 work 段）；必须指向已声明的 work 段，防 gate→gate 环 */
  failTo?: string;
}

/** 流水线定义（rooms.pipeline 解析后的形态） */
export interface PipelineDefinition {
  stages: PipelineStage[];
  autoAdvance: boolean;
  maxAttempts: number;
}

/** create 时的任务输入（detail 归一成 ''） */
export interface PipelineTaskInput {
  title: string;
  detail: string;
}

/** create 校验收敛后的全量输入（stages/tasks 已归一、role 已按名册大小写规范化） */
export interface PipelineCreateInput extends PipelineDefinition {
  tasks: PipelineTaskInput[];
}

/** 阶段数上限（设计 §22.11：50 任务 × 6 阶段） */
export const PIPELINE_STAGE_LIMIT = 6;
/** 单次 create 的任务数上限 */
export const PIPELINE_TASK_LIMIT = 50;
/** 任务标题字符上限（进阶段简报，标题 1 行） */
export const PIPELINE_TITLE_MAX = 80;
/** 任务详情字符上限（简报预算：detail ≤ 30 行且 ≤ 4000 字符） */
export const PIPELINE_DETAIL_MAX = 4000;
/** 任务详情行数上限 */
export const PIPELINE_DETAIL_MAX_LINES = 30;
/** 重做轮数缺省（首做 + 2 次重做，设计 §22.7 / D49） */
export const PIPELINE_DEFAULT_MAX_ATTEMPTS = 3;
/** 重做轮数上限 */
export const PIPELINE_MAX_ATTEMPTS = 5;
/** 阶段 id 格式：小写字母开头，后续小写字母/数字/下划线，最长 16 字符 */
export const PIPELINE_STAGE_ID_PATTERN = /^[a-z][a-z0-9_]{0,15}$/;

/** 文本行数（空串 = 0 行；末行换行符不算新行） */
function lineCount(text: string): number {
  if (text === '') return 0;
  const lines = text.split(/\r\n|\r|\n/);
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
  return lines.length;
}

/** 单个阶段输入 → 归一化阶段（id 正则/唯一在 readPipelineStages 里统一检查） */
function readPipelineStage(object: Record<string, unknown>, field: string): PipelineStage {
  const id = object.id;
  if (typeof id !== 'string' || !PIPELINE_STAGE_ID_PATTERN.test(id)) {
    fail(
      `${field}.id`,
      `阶段 id 不合法（收到 ${JSON.stringify(id)}）`,
      '阶段 id 必须匹配 ^[a-z][a-z0-9_]{0,15}$：小写字母开头，只能含小写字母/数字/下划线，最长 16 字符（例如 dev、review_2）。',
    );
  }
  const kind = object.kind;
  if (kind !== 'work' && kind !== 'gate') {
    fail(`${field}.kind`, `阶段「${id}」的 kind 必须是 work 或 gate（收到 ${JSON.stringify(kind)}）`, 'kind 传 "work"（执行段，Agent 完成即过）或 "gate"（门禁段，按末行 PIPELINE_VERDICT 判定）。');
  }
  const role = object.role;
  if (typeof role !== 'string' || role.trim() === '') {
    fail(`${field}.role`, `阶段「${id}」缺少角色名（role）`, 'stage.role 传名册里的角色名（不区分大小写）；teamagents_roster 可查看名册。角色的会话策略由其生命周期决定：task＝每阶段新会话、resident＝粘滞复用。');
  }
  let failTo: string | undefined;
  if (Object.hasOwn(object, 'failTo') && object.failTo !== null) {
    const value = object.failTo;
    if (typeof value !== 'string') {
      fail(`${field}.failTo`, `阶段「${id}」的 failTo 必须是字符串`, 'failTo 传已声明的 work 段 id（省略 = 回退到首个 work 段）；不要传 null 以外的非字符串值。');
    }
    failTo = value;
  }
  return failTo === undefined ? { id, role: role.trim(), kind } : { id, role: role.trim(), kind, failTo };
}

/** stages[]：1–6 段、id 正则且唯一、role 必须在名册（大小写不敏感）、首段 work、failTo 指向 work 段 */
function readPipelineStages(object: Record<string, unknown>, rosterNames: readonly string[]): PipelineStage[] {
  if (!Object.hasOwn(object, 'stages')) {
    fail('stages', '缺少 stages（流水线阶段定义）', 'stages 传 1–6 段的有序数组，例如 [{id:"dev",role:"开发者",kind:"work"},{id:"review",role:"评审者",kind:"gate",failTo:"dev"}]；首段必须是 work。');
  }
  const value = object.stages;
  if (!Array.isArray(value)) {
    fail('stages', 'stages 必须是数组', 'stages 传阶段定义数组（有序即执行顺序），首段必须是 work，共 1–6 段。');
  }
  if (value.length === 0 || value.length > PIPELINE_STAGE_LIMIT) {
    fail('stages', `stages 必须包含 1–${PIPELINE_STAGE_LIMIT} 段（收到 ${value.length} 段）`, `把阶段数控制在 1–${PIPELINE_STAGE_LIMIT} 之间；典型流水线 dev → review → test → push → deploy 共 5 段。`);
  }
  const rosterByLower = new Map<string, string>();
  for (const name of rosterNames) rosterByLower.set(name.trim().toLowerCase(), name.trim());
  const stages: PipelineStage[] = [];
  const seen = new Set<string>();
  value.forEach((item: unknown, index: number) => {
    const field = `stages[${index}]`;
    if (item === null || typeof item !== 'object' || Array.isArray(item)) {
      fail(field, `阶段 ${index + 1} 不是 JSON 对象`, 'stages 的每一项都必须是 { id, role, kind, failTo? } 形状的对象。');
    }
    const stage = readPipelineStage(item as Record<string, unknown>, field);
    if (seen.has(stage.id)) {
      fail(`${field}.id`, `阶段 id「${stage.id}」重复`, '同一流水线内阶段 id 必须唯一；给重复的段换一个 id（例如 dev_2）。');
    }
    seen.add(stage.id);
    const canonical = rosterByLower.get(stage.role.toLowerCase());
    if (canonical === undefined) {
      fail(
        `${field}.role`,
        `名册里没有阶段角色「${stage.role}」`,
        '把 stages[].role 改成名册里的角色名（不区分大小写）；teamagents_roster 可查看名册。任意生命周期的角色都可以引用：task＝每阶段新会话、resident＝粘滞复用。',
      );
    }
    stages.push({ ...stage, role: canonical });
  });
  if (stages[0]!.kind !== 'work') {
    fail('stages[0].kind', `首段必须是 work（收到 ${stages[0]!.kind}）`, '把第一个阶段改成 work（执行段）；gate 门禁段只能出现在 work 之后，且 failTo 必须指向已声明的 work 段。');
  }
  stages.forEach((stage, index) => {
    if (stage.failTo === undefined) return;
    const target = stages.find((candidate) => candidate.id === stage.failTo);
    if (target === undefined) {
      fail(`stages[${index}].failTo`, `阶段「${stage.id}」的 failTo「${stage.failTo}」未在 stages 中声明`, 'failTo 必须指向本流水线已声明的阶段 id；省略 failTo = 回退到首个 work 段。');
    }
    if (target.kind !== 'work') {
      fail(`stages[${index}].failTo`, `阶段「${stage.id}」的 failTo「${stage.failTo}」不是 work 段（是 ${target.kind}）`, 'failTo 只能指向 work 执行段（防 gate→gate 死循环）；把回退目标改成 work 段 id，或省略 failTo 用首个 work 段。');
    }
  });
  return stages;
}

/** tasks[]：1–50 条；title 非空 ≤80 字符；detail ≤4000 字符且 ≤30 行 */
function readPipelineTasks(object: Record<string, unknown>): PipelineTaskInput[] {
  if (!Object.hasOwn(object, 'tasks')) {
    fail('tasks', '缺少 tasks（任务清单）', 'tasks 传 1–50 条任务，例如 [{title:"实现登录接口",detail:"验收口径……"}]；首条会立即激活。');
  }
  const value = object.tasks;
  if (!Array.isArray(value)) {
    fail('tasks', 'tasks 必须是数组', 'tasks 传任务对象数组，按数组顺序执行（seq 1 起）。');
  }
  if (value.length === 0 || value.length > PIPELINE_TASK_LIMIT) {
    fail('tasks', `tasks 必须包含 1–${PIPELINE_TASK_LIMIT} 条任务（收到 ${value.length} 条）`, `一次最多声明 ${PIPELINE_TASK_LIMIT} 条任务；任务更多时拆成多批（teardown 后重建）。`);
  }
  return value.map((item: unknown, index: number) => {
    const field = `tasks[${index}]`;
    if (item === null || typeof item !== 'object' || Array.isArray(item)) {
      fail(field, `任务 ${index + 1} 不是 JSON 对象`, 'tasks 的每一项都必须是 { title, detail? } 形状的对象。');
    }
    const task = item as Record<string, unknown>;
    const title = task.title;
    if (typeof title !== 'string' || title.trim() === '') {
      fail(`${field}.title`, `任务 ${index + 1} 的标题（title）不能为空`, 'title 传非空字符串（≤80 字符），它是进度条与简报里显示的任务名。');
    }
    if (title.length > PIPELINE_TITLE_MAX) {
      fail(`${field}.title`, `任务 ${index + 1} 的标题超长（${title.length} 字符 > ${PIPELINE_TITLE_MAX}）`, `title 控制在 ${PIPELINE_TITLE_MAX} 字符以内（它进进度条与阶段简报，只占 1 行）；细节写进 detail。`);
    }
    let detail = '';
    if (Object.hasOwn(task, 'detail') && task.detail !== null) {
      if (typeof task.detail !== 'string') {
        fail(`${field}.detail`, `任务 ${index + 1} 的 detail 必须是字符串`, 'detail 传任务详情/验收口径文本；省略或 null = 无详情。');
      }
      detail = task.detail;
    }
    if (detail.length > PIPELINE_DETAIL_MAX) {
      fail(`${field}.detail`, `任务 ${index + 1} 的 detail 超长（${detail.length} 字符 > ${PIPELINE_DETAIL_MAX}）`, `detail 控制在 ${PIPELINE_DETAIL_MAX} 字符以内；更长的材料放产物文件，在 detail 里写路径。`);
    }
    const lines = lineCount(detail);
    if (lines > PIPELINE_DETAIL_MAX_LINES) {
      fail(`${field}.detail`, `任务 ${index + 1} 的 detail 超行（${lines} 行 > ${PIPELINE_DETAIL_MAX_LINES} 行）`, `detail 控制在 ${PIPELINE_DETAIL_MAX_LINES} 行以内（每阶段简报的注入预算）；更长的材料放产物文件，在 detail 里写路径。`);
    }
    return { title, detail };
  });
}

/** autoAdvance：布尔，缺省 true（自动推进；false = manual 模式，Lead 用 advance 驱动） */
function readAutoAdvance(object: Record<string, unknown>): boolean {
  if (!Object.hasOwn(object, 'autoAdvance') || object.autoAdvance === null) return true;
  const value = object.autoAdvance;
  if (typeof value !== 'boolean') {
    fail('autoAdvance', 'autoAdvance 必须是布尔值', 'autoAdvance 传 true（自动推进，缺省）或 false（manual 模式，阶段由 Lead 用 pipeline_control advance 驱动）。');
  }
  return value;
}

/** maxAttempts：整数 1–5，缺省 3（重做轮数上限，设计 §22.7 / D49） */
function readMaxAttempts(object: Record<string, unknown>): number {
  if (!Object.hasOwn(object, 'maxAttempts') || object.maxAttempts === null) return PIPELINE_DEFAULT_MAX_ATTEMPTS;
  const value = object.maxAttempts;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > PIPELINE_MAX_ATTEMPTS) {
    fail('maxAttempts', `maxAttempts 必须是 1–${PIPELINE_MAX_ATTEMPTS} 的整数（收到 ${JSON.stringify(value)}）`, `maxAttempts 传 1–${PIPELINE_MAX_ATTEMPTS} 的整数（缺省 ${PIPELINE_DEFAULT_MAX_ATTEMPTS}）：门禁判 fail 后回退重做的轮数上限。`);
  }
  return value;
}

/**
 * `teamagents_pipeline_create` 的请求体 → 收敛后的全量输入（缺省补真值）。
 * `rosterNames` = 房间成员快照的角色名清单（大小写不敏感匹配；stages[].role 归一成快照里的
 * 规范写法）。D57：**不校验生命周期**——task / resident 角色都可以被阶段引用。
 */
export function readPipelineCreateInput(body: unknown, rosterNames: readonly string[]): PipelineCreateInput {
  const object = asObject(body);
  if (!Array.isArray(rosterNames) || rosterNames.length === 0) {
    fail('roster', '房间名册为空，无法校验阶段角色', '流水线只能在已开启且名册非空的 TeamAgents 房间里声明；先 enable 房间并配置角色。');
  }
  return {
    stages: readPipelineStages(object, rosterNames),
    tasks: readPipelineTasks(object),
    autoAdvance: readAutoAdvance(object),
    maxAttempts: readMaxAttempts(object),
  };
}

/**
 * rooms.pipeline 列 JSON → 流水线定义（M12 读路径的降级边界）：
 * - NULL / 空串 / 坏 JSON / 形态不对 → `null`（按「未声明流水线」处理，读路径不崩）；
 * - 缺失字段回填缺省：`autoAdvance=true`、`maxAttempts=3`、`kind` 缺省 `work`；
 * - stages 里的畸形项（非对象 / id 或 role 非空串）按条跳过；过滤后为空 → `null`。
 * 写路径（create 工具）已由 readPipelineCreateInput 校验，这里的容错只服务历史脏数据。
 */
export function parsePipelineDefinition(raw: string | null | undefined): PipelineDefinition | null {
  if (raw === null || raw === undefined || raw === '') return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const object = parsed as Record<string, unknown>;
  if (!Array.isArray(object.stages)) return null;
  const stages: PipelineStage[] = [];
  for (const item of object.stages) {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) continue;
    const stage = item as Record<string, unknown>;
    const id = typeof stage.id === 'string' ? stage.id : '';
    const role = typeof stage.role === 'string' ? stage.role : '';
    if (id === '' || role === '') continue;
    const kind: PipelineStageKind = stage.kind === 'gate' ? 'gate' : 'work';
    const failTo = typeof stage.failTo === 'string' && stage.failTo !== '' ? stage.failTo : undefined;
    stages.push(failTo === undefined ? { id, role, kind } : { id, role, kind, failTo });
  }
  if (stages.length === 0) return null;
  const autoAdvance = typeof object.autoAdvance === 'boolean' ? object.autoAdvance : true;
  const rawMax = object.maxAttempts;
  const maxAttempts =
    typeof rawMax === 'number' && Number.isInteger(rawMax) && rawMax >= 1 && rawMax <= PIPELINE_MAX_ATTEMPTS
      ? rawMax
      : PIPELINE_DEFAULT_MAX_ATTEMPTS;
  return { stages, autoAdvance, maxAttempts };
}

/** 流水线定义 → rooms.pipeline 列 JSON（camelCase 键；failTo 缺省时省略） */
export function serializePipelineDefinition(definition: PipelineDefinition): string {
  return JSON.stringify({
    stages: definition.stages.map((stage) =>
      stage.failTo === undefined
        ? { id: stage.id, role: stage.role, kind: stage.kind }
        : { id: stage.id, role: stage.role, kind: stage.kind, failTo: stage.failTo },
    ),
    autoAdvance: definition.autoAdvance,
    maxAttempts: definition.maxAttempts,
  });
}
