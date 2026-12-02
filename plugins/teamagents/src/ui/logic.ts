// Client 半纯逻辑：表单校验（与服务端 validation.ts 同一条规则）、预分组成员排序、
// 模型目录选项派生、三段式错误分类。不碰 DOM / fetch，测试直测（handoff client-logic 同款）。
//
// 类型来源：Role/Team 直接 `import type` 自 Host 的 db.ts（REST 契约的 JSON 形态，
// 编译期擦除、不进 client bundle）——单一事实源，避免两份字段漂移。
import type { Role, Team } from '../db.js';
import { TaHttpError } from './ta-fetch.js';

// ———————— REST 契约类型（Client 视角） ————————

/** GET /teamagents/models 的目录条目 */
export interface ModelCatalogEntry {
  provider: string;
  model: string;
  reasoningEfforts: string[];
}

/** 角色表单的提交草稿（POST 全量 / PUT 直接当全量 patch 提交） */
export interface RoleDraft {
  name: string;
  description: string;
  prompt: string;
  provider: string;
  model: string;
  reasoningEffort: string;
  color: string;
  sort: number;
  enabled: boolean;
}

/** 预分组表单的提交草稿（roleIds 有序即 team_members.sort） */
export interface TeamDraft {
  name: string;
  description: string;
  roleIds: string[];
}

/** 一次变更的结果：失败时携带原始错误（展示层再分类） */
export type ApiResult = { ok: true } | { ok: false; error: unknown };

/** 删角色附带「被移出了哪些预分组」（DELETE 响应的 removedFromTeams 计数） */
export type DeleteRoleResult = { ok: true; removedFromTeams: number } | { ok: false; error: unknown };

/** 视图层的变更入口（config-page 用 taJson 实现；测试里传 noop） */
export interface ConfigApi {
  createRole(draft: RoleDraft): Promise<ApiResult>;
  updateRole(id: string, draft: RoleDraft): Promise<ApiResult>;
  deleteRole(id: string): Promise<DeleteRoleResult>;
  createTeam(draft: TeamDraft): Promise<ApiResult>;
  updateTeam(id: string, draft: TeamDraft): Promise<ApiResult>;
  deleteTeam(id: string): Promise<ApiResult>;
}

// ———————— 表单校验（规则与服务端 validation.ts 对齐） ————————

/** 角色名问题：required = 空；whitespace = 含空白字符（@ 解析按空白切段，设计 §4.1/§9.2） */
export type RoleNameIssue = 'required' | 'whitespace';

/**
 * 角色名同步校验（禁空白矩阵，与服务端 readRoleName 同口径）：
 * '' → required；`/\s/` 命中（空格/全角空格/Tab/换行等）→ whitespace；其余通过。
 */
export function validateRoleName(name: string): RoleNameIssue | null {
  if (name === '') return 'required';
  if (/\s/.test(name)) return 'whitespace';
  return null;
}

/** 分组名校验：trim 后非空即可（分组名允许内部空白与重名，不参与 @ 解析） */
export function validateTeamName(name: string): 'required' | null {
  return name.trim() === '' ? 'required' : null;
}

/**
 * 排序输入收敛：文本 → 整数；空/纯空白按缺省 0；非整数（小数/字母等）返回 null
 * （表单据此显示整数错误，提示与服务端同口径）。
 */
export function parseSortInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed === '') return 0;
  if (!/^-?\d+$/.test(trimmed)) return null;
  return Number(trimmed);
}

// ———————— 预分组成员排序（M1：上移/下移，拖拽留 M5） ————————

/**
 * 上移/下移：把 index 位置的角色与相邻位置交换；越界（首行上移 / 末行下移）原样返回
 * （调用方按钮置灰，函数本身仍保持安全）。返回新数组，不改入参。
 */
export function moveMember(roleIds: readonly string[], index: number, direction: -1 | 1): string[] {
  if (index < 0 || index >= roleIds.length) return [...roleIds];
  const target = index + direction;
  if (target < 0 || target >= roleIds.length) return [...roleIds];
  const next = [...roleIds];
  const moved = next[index]!;
  next[index] = next[target]!;
  next[target] = moved;
  return next;
}

/**
 * 还没进分组的**启用**角色（添加下拉的数据源；保持 roles 的 sort 顺序）。
 * M5 P1-6（Lead 裁定 enabled 真生效）：停用角色不出现在选择器里——`GET /roles` 不过滤
 * （配置页要显示全部），过滤只发生在选择器候选与 enable 校验两侧。
 */
export function selectableRoles(roles: readonly Role[], selectedIds: readonly string[]): Role[] {
  const selected = new Set(selectedIds);
  return roles.filter((role) => role.enabled && !selected.has(role.id));
}

/** 启用中的角色（hero 手选列表、手动入口是否出现的数据源） */
export function enabledRoles(roles: readonly Role[]): Role[] {
  return roles.filter((role) => role.enabled);
}

/**
 * 预分组卡片展示用（M5 I2）：把名册成员按「当前启用」拆成可编入与已停用两组。
 * enable 会跳过停用成员（rooms.ts），卡片色点/计数必须与真实编入一致——否则卡片写
 * 「2 名成员」、点开房间只有 1 名，与本次诚实性修复目标矛盾。
 * @param members 预分组名册（team.roles，含 roleId）
 * @param enabledIds 当前启用角色 id 集合（来自 GET /roles 的前端过滤）
 * @returns enabled = 会被编入的成员（保持名册顺序）；disabledCount = 会被跳过的数量
 */
export function splitEnabledMembers<T extends { roleId: string }>(
  members: readonly T[],
  enabledIds: ReadonlySet<string>,
): { enabled: T[]; disabledCount: number } {
  const enabled = members.filter((member) => enabledIds.has(member.roleId));
  return { enabled, disabledCount: members.length - enabled.length };
}

// ———————— 模型目录 → 表单下拉选项 ————————

/** 目录为空（llm 服务不在/枚举失败）：provider/model/effort 三项降级为自由文本输入 */
export function catalogEmpty(models: readonly ModelCatalogEntry[]): boolean {
  return models.length === 0;
}

/**
 * provider 选项：空串（跟随 Lead）打头 + 目录里出现过的 provider（按目录顺序去重）
 * + 当前值不在目录时补一项（防编辑已有角色时被静默重置）。
 */
export function providerOptions(models: readonly ModelCatalogEntry[], current: string): string[] {
  const options = [''];
  for (const entry of models) {
    if (!options.includes(entry.provider)) options.push(entry.provider);
  }
  if (current !== '' && !options.includes(current)) options.push(current);
  return options;
}

/** model 选项：跟随 Lead + 该 provider 下的模型；provider 为空串（跟随）时只剩跟随一项 */
export function modelOptionsFor(
  models: readonly ModelCatalogEntry[],
  provider: string,
  current: string,
): string[] {
  const options = [''];
  if (provider !== '') {
    for (const entry of models) {
      if (entry.provider === provider && !options.includes(entry.model)) options.push(entry.model);
    }
  }
  if (current !== '' && !options.includes(current)) options.push(current);
  return options;
}

/** 推理强度选项：跟随 Lead + 该 provider/model 的档位；模型为空串（跟随）时只剩跟随一项 */
export function effortOptionsFor(
  models: readonly ModelCatalogEntry[],
  provider: string,
  model: string,
  current: string,
): string[] {
  const options = [''];
  const entry = models.find((candidate) => candidate.provider === provider && candidate.model === model);
  if (entry !== undefined) {
    for (const effort of entry.reasoningEfforts) {
      if (!options.includes(effort)) options.push(effort);
    }
  }
  if (current !== '' && !options.includes(current)) options.push(current);
  return options;
}

// ———————— 三段式错误 → 展示模型（数据流：taJson 抛 TaHttpError → 这里分类 → ErrorBanner 渲染） ————————

export type ErrorViewKind = 'triple' | 'network' | 'unrecognized' | 'unknown';

/**
 * 错误的统一展示模型：
 * - triple：服务端契约 `error.{summary, hint, state}` 三段式原文（错在哪 + 正确姿势 + 当前状态）；
 * - network：连不上路由（status=0）；
 * - unrecognized：有响应但没拿到契约体（HTML fallback / 非 JSON），summary 是 HTTP 状态行；
 * - unknown：代码缺陷抛的非 TaHttpError。
 */
export interface ErrorView {
  kind: ErrorViewKind;
  summary: string;
  hint: string;
  state: string;
  /** HTTP 状态码；0 = 网络失败；unknown 时 -1 */
  status: number;
}

const EMPTY_TRIPLE = { summary: '', hint: '', state: '' } as const;

/** 把任意抛出的错误折叠成展示模型（渲染层据此选三段式原文或 locale 兜底文案） */
export function classifyTaError(error: unknown): ErrorView {
  if (error instanceof TaHttpError) {
    if (error.triple.summary !== null) {
      return {
        kind: 'triple',
        summary: error.triple.summary,
        hint: error.triple.hint ?? '',
        state: error.triple.state ?? '',
        status: error.status,
      };
    }
    if (error.status === 0) {
      return { kind: 'network', ...EMPTY_TRIPLE, summary: '', status: 0 };
    }
    return { kind: 'unrecognized', ...EMPTY_TRIPLE, summary: `HTTP ${error.status}`, status: error.status };
  }
  return {
    kind: 'unknown',
    ...EMPTY_TRIPLE,
    summary: error instanceof Error ? error.message : String(error),
    status: -1,
  };
}

// ———————— 卡片辅助（纯函数） ————————

/** 角色卡上的模型行：provider/model 全空 = 跟随 Lead；否则拼「provider · model」（只拼非空段） */
export function roleModelLine(role: Pick<Role, 'provider' | 'model'>): { follow: boolean; line: string } {
  const provider = role.provider.trim();
  const model = role.model.trim();
  if (provider === '' && model === '') return { follow: true, line: '' };
  return { follow: false, line: [provider, model].filter((part) => part !== '').join(' · ') };
}

/** 分组成员展示：按 team_members 的 sort 升序取 roleId（服务端已排序，这里防御式再排一次） */
export function teamMemberIds(team: Pick<Team, 'roles'>): string[] {
  return [...team.roles].sort((left, right) => left.sort - right.sort).map((entry) => entry.roleId);
}

// ———————— 校验问题 → 文案 key（表单内联展示，与后端三段式同风格） ————————

/** issue 文案接口：summary = 错在哪，hint = 正确姿势（与后端三段式前两段同构） */
export interface IssueText {
  summary: string;
  hint: string;
}

/** 角色名问题 → 三段式前两段文案（key 前缀 form.nameError.<rule>） */
export function roleNameIssueText(issue: RoleNameIssue, t: (key: string) => string): IssueText {
  return {
    summary: t(`form.nameError.${issue}.summary`),
    hint: t(`form.nameError.${issue}.hint`),
  };
}

/** 分组名问题 → 三段式前两段文案 */
export function teamNameIssueText(issue: 'required', t: (key: string) => string): IssueText {
  return {
    summary: t('team.nameError.required.summary'),
    hint: t('team.nameError.required.hint'),
  };
}

/** 排序值问题 → 三段式前两段文案 */
export function sortIssueText(t: (key: string) => string): IssueText {
  return {
    summary: t('form.sortError.summary'),
    hint: t('form.sortError.hint'),
  };
}
