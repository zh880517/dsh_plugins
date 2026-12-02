// 角色/预分组字段校验（纯逻辑：无运行期 db、无 node:；仅从 db.ts type-only 引 RoleLifecycle
// ——类型在构建时擦除，浏览器侧将来也能复用）。
// 三段式自愈的前两段在这里产出：issue.summary = 错在哪、issue.hint = 正确姿势；
// state 段（当前状态）由路由层补——只有它知道库里现在有什么。
import { DEFAULT_ROLE_COLOR, ROLE_AVATARS, ROLE_COLORS, isRoleAvatar, isRoleColor } from './constants.js';
import type { RoleLifecycle } from './db.js';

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
  lifecycle: RoleLifecycle;
  /** 绑定的 Agent preset id（M9，D36）：空串 = 继承 Lead 组合；只校验格式，存在性在派发时校验 */
  agentPreset: string;
}

/** POST /teamagents/teams 收敛后的预分组字段（roleIds 有序） */
export interface TeamInput {
  name: string;
  description: string;
  roleIds: string[];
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
 * 角色生命周期（M8，D29）：只接受 `resident` / `task` 两个字面量；省略 = 调用方按缺省
 * resident 处理（readRoleInput 补默认、readRolePatch 不改原值）。
 */
function readLifecycle(object: Record<string, unknown>): RoleLifecycle | undefined {
  if (!Object.hasOwn(object, 'lifecycle')) return undefined;
  const value = object.lifecycle;
  if (value === 'resident' || value === 'task') return value;
  fail(
    'lifecycle',
    `lifecycle 必须是 resident 或 task 之一（收到 ${JSON.stringify(value)}）`,
    'lifecycle 传 "resident"（常驻成员：跨任务复用同一子会话、保留上下文）或 "task"（一次性任务成员：每次投递新开子会话，任务完成即退场）；省略该字段 = resident。',
  );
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
    lifecycle: readLifecycle(object) ?? 'resident',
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
  const lifecycle = readLifecycle(object);
  if (lifecycle !== undefined) patch.lifecycle = lifecycle;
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

/** POST /teamagents/teams 的请求体 → 全量字段（name 必填，roleIds 缺省 []） */
export function readTeamInput(body: unknown): TeamInput {
  const object = asObject(body);
  const name = readTeamName(object);
  if (name === undefined) {
    fail('name', '缺少分组名（name）', 'POST /teamagents/teams 的请求体必须带非空 name 字段，例如 {"name":"评审组"}。');
  }
  return {
    name,
    description: readText(object, 'description') ?? '',
    roleIds: readRoleIds(object) ?? [],
  };
}

/** PUT /teamagents/teams/:id 的请求体 → 只读出现的键（roleIds 出现即全量替换） */
export function readTeamPatch(body: unknown): Partial<TeamInput> {
  const object = asObject(body);
  const patch: Partial<TeamInput> = {};
  const name = readTeamName(object);
  if (name !== undefined) patch.name = name;
  const description = readText(object, 'description');
  if (description !== undefined) patch.description = description;
  const roleIds = readRoleIds(object);
  if (roleIds !== undefined) patch.roleIds = roleIds;
  return patch;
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
