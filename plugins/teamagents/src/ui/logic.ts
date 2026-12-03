// Client 半纯逻辑：表单校验（与服务端 validation.ts 同一条规则）、预分组成员排序、
// 模型目录选项派生、三段式错误分类。不碰 DOM / fetch，测试直测（handoff client-logic 同款）。
//
// 类型来源：Role/Team 直接 `import type` 自 Host 的 db.ts（REST 契约的 JSON 形态，
// 编译期擦除、不进 client bundle）——单一事实源，避免两份字段漂移。
import type { LifecycleOverride, Role, RoleLifecycle, Team } from '../db.js';
import { DEFAULT_ROLE_COLOR, isRoleAvatar } from '../constants.js';
import { TaHttpError, type AgentPresetCatalog, type AgentPresetEntry } from './ta-fetch.js';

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
  /** M11（§21 / D40、D41）：内置卡通头像 id；空串 = 自动（按角色名稳定散列，客户端解析） */
  avatar: string;
  sort: number;
  enabled: boolean;
  /** M8（设计 §19.1 / D29）：常驻成员 / 一次性任务成员；与 Role.lifecycle 同源 */
  lifecycle: RoleLifecycle;
  /** M9（设计 §20 / D35）：Agent preset id；空串 = 继承 Lead 组合 */
  agentPreset: string;
}

/**
 * 分组成员的会话策略覆盖值（M13，设计 D60）：`''` = 跟随角色库默认值；
 * `task` = 单任务（每轮任务完成后重建新 Agent）；`resident` = 常驻（全程复用同一会话）。
 * 与 Host `db.ts` 的 `LifecycleOverride` 是同一事实源（REST 契约的 JSON 形态），这里只做别名，
 * 避免客户端再维护一份取值域。
 */
export type TeamLifecycleOverride = LifecycleOverride;

/** 生效的会话策略（角色库默认值域，与 `RoleLifecycle` 同形） */
export type TeamMemberLifecycle = RoleLifecycle;

/** 保存 payload 的成员项（M13：`members[].lifecycle` 承载**覆盖值**，'' = 跟随角色） */
export interface TeamMemberDraft {
  roleId: string;
  lifecycle: TeamLifecycleOverride;
}

/**
 * 预分组表单的提交草稿（M13 起用 `members` 有序数组承载成员与覆盖值——顺序即
 * team_members.sort；不再发 `roleIds`。理由：新后端已支持 members，且「成员 + 覆盖值」
 * 必须原子提交；只发一种形状避免两种写法并存时服务端二选一校验的歧义。
 * 旧后端没有 members 通道，但 M13 的数据层与 Client 同期发布，不做旧写路径兼容。）
 */
export interface TeamDraft {
  name: string;
  description: string;
  /**
   * M16（§26.4 / D71）：分组级团队约定。创建缺省 `''` = 不注入；编辑时表单总会带上当前值
   * （不改字段口径与 name/description 一致），所以「未编辑」不会把既有约定误清空——
   * 真要置空由用户在文本框里删空后提交 `''`。
   */
  prompt: string;
  members: TeamMemberDraft[];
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

// ———————— 表单保存的 create / update 分派（M15 起含「复制 = 新建语义」） ————————
//
// 「目标 → 实际 HTTP 动作」是复制功能最危险的一段接线：复制态（role/team 为 null）若误走 update，
// 就会用副本字段覆盖源实体。抽成独立函数让这条分派可直测（假 IO 记录请求序列），视图只调用它。

/**
 * 保存角色表单：目标无既有实体（`role == null`，新建 / 复制）→ create；否则 → update 该 id。
 * @param target - 视图编辑态目标；复制态由 `roleCopyTarget` 产出，`role` 恒为 null（create）
 */
export async function submitRoleDraft(
  api: Pick<ConfigApi, 'createRole' | 'updateRole'>,
  target: { role: Role | null },
  draft: RoleDraft,
): Promise<ApiResult> {
  return target.role == null ? api.createRole(draft) : api.updateRole(target.role.id, draft);
}

/**
 * 保存预分组表单：目标无既有实体（`team == null`，新建 / 复制）→ create；否则 → update 该 id。
 * @param target - 视图编辑态目标；复制态由 `teamCopyTarget` 产出，`team` 恒为 null（create）
 */
export async function submitTeamDraft(
  api: Pick<ConfigApi, 'createTeam' | 'updateTeam'>,
  target: { team: Team | null },
  draft: TeamDraft,
): Promise<ApiResult> {
  return target.team == null ? api.createTeam(draft) : api.updateTeam(target.team.id, draft);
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
 * 团队约定的字符上限（M16 / §26.3、D71）：与 Host `validation.ts` 的 `TEAM_PROMPT_MAX` 同口径。
 * **上限按 `trim()` 后长度计**（Host 落库值也取 `trim()` 后文本：上限不能被首尾空白绕过，
 * 内部换行原样保留，只削首尾）——Client 校验与提交都用 trim 值，计数展示仍用原文长度。
 */
export const TEAM_PROMPT_MAX_LENGTH = 4000;

/** 团队约定问题：`too-long` = `trim()` 后超过 4000 字符（内部换行按原文计） */
export type TeamPromptIssue = 'too-long';

/**
 * 团队约定同步校验：**先 `trim()` 再算长度**，≤4000（含边界 4000）通过——与 Host
 * `readTeamPrompt`（`value.trim()` → `text.length > TEAM_PROMPT_MAX`）逐字同口径。
 * 首尾空白不算内容（Host 落库前会削掉），因此「首尾空白 + trim 后恰好 4000」放行；
 * 「trim 后 4001」拒绝。纯空白 trim 成 `''` = 无约定（不注入）。
 * 注意与 name/description 的 M5-2 #6 口径不同——那两个是「建议简短」，团队约定有硬上限。
 */
export function validateTeamPrompt(prompt: string): TeamPromptIssue | null {
  return prompt.trim().length > TEAM_PROMPT_MAX_LENGTH ? 'too-long' : null;
}

/**
 * 读取团队的「团队约定」（M16 / §26.3、D71）：`teams.prompt` 是 M16 新增字段，旧 Host 的
 * `GET /teams` 不返回它 → 运行时读到 undefined，一律归一成 `''`（= 不注入，§26.5 兼容口径）；
 * 非字符串脏值同样归一，表单不会把非法值写回。
 *
 * **只做类型归一，不动首尾空白**：表单/计数要如实显示 Host 返回的原文；「trim 后计长」
 * 只发生在校验（`validateTeamPrompt`）与提交（`teamDraftOf`）两处，与 Host 落库口径对齐。
 */
export function teamPromptOf(team: Team | null | undefined): string {
  const raw: unknown = team?.prompt;
  return typeof raw === 'string' ? raw : '';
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

// ———————— 内联表单在卡片列表中的插槽（v1.10.2 手风琴式；v1.10.1 曾是「隐藏被编辑项」） ————————
//
// 配置页的编辑/新建/复制表单与卡片列表现在是同一条 `<ul class="ta-cards">`：表单放在 `<li>` 里，
// 插到对应条目的位置（用户澄清：编辑第 N 项时表单就出现在第 N 项原位，而不是置顶或隐藏）。
// 口径：
// - **编辑**（`role/team` 非 null 且在列表命中）→ 表单**替换**该项卡片（`replace: true`），
//   前 1..N-1 在上、后 N+1.. 在下；
// - **新建**（`role/team` 为 null 且无 `copyOf`）→ 表单置顶（`index: 0`，不替换）；
// - **复制**（`role/team` 为 null 且有 `copyOf`）→ 表单插到**源条目之后**（`index: 源下标+1`，
//   源卡片保留）；源不在列表 → 退回置顶；
// - 列表态（editing 为 null/undefined）→ 无插槽（`null`，不渲染表单）。
// 抽成纯函数便于单测与复用；两个视图共用同一套「插槽 + splice」编排（渲染函数只负责摆放）。

/** 内联表单的插槽：`index` = 插到第几项之前（0..len；len = 追加到末尾） */
export interface InlineFormSlot {
  /** 插入位置下标（0..列表长度；等于长度表示追加到末尾） */
  index: number;
  /** true = 该位置的原卡片被表单**替换**（编辑态）；false = 卡片保留、表单插在它前面（新建/复制） */
  replace: boolean;
}

/** 角色侧插槽（编辑→被编辑角色原位；复制→源角色之后；新建→置顶；列表态→null） */
export function roleFormSlot(
  roles: readonly Role[],
  editing: { role: Role | null; copyOf?: Role } | null | undefined,
): InlineFormSlot | null {
  if (editing === null || editing === undefined) return null;
  if (editing.role !== null) {
    const index = roles.findIndex((role) => role.id === editing.role?.id);
    // 找不到（例如编辑期间列表被刷新掉）：退回置顶，不替换任何卡片
    return index === -1 ? { index: 0, replace: false } : { index, replace: true };
  }
  const sourceId = editing.copyOf?.id;
  if (sourceId !== undefined) {
    const index = roles.findIndex((role) => role.id === sourceId);
    if (index !== -1) return { index: index + 1, replace: false };
  }
  return { index: 0, replace: false };
}

/** 预分组侧插槽（与角色侧完全同构：编辑→原位替换；复制→源分组之后；新建→置顶；列表态→null） */
export function teamFormSlot(
  teams: readonly Team[],
  editing: { team: Team | null; copyOf?: Team } | null | undefined,
): InlineFormSlot | null {
  if (editing === null || editing === undefined) return null;
  if (editing.team !== null) {
    const index = teams.findIndex((team) => team.id === editing.team?.id);
    return index === -1 ? { index: 0, replace: false } : { index, replace: true };
  }
  const sourceId = editing.copyOf?.id;
  if (sourceId !== undefined) {
    const index = teams.findIndex((team) => team.id === sourceId);
    if (index !== -1) return { index: index + 1, replace: false };
  }
  return { index: 0, replace: false };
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

// ———————— Agent 组合（M9，设计 §20.3 / D35 / D38） ————————
//
// 「Agent 组合」= 角色绑定的 Agent preset id（`Role.agentPreset`）：preset 承载角色的 persona /
// 工具集 / 技能目录（DB 只存引用，派发时透传）。空串 = 继承 Lead 组合。配置页下拉的数据源是
// `GET /teamagents/presets`（ta-fetch.fetchAgentPresets），服务不可用时降级为「继承项 + 当前绑定项」。

/** 表单「Agent 组合」的一个选项：value='' = 继承 Lead；broken preset 不可选（disabled） */
export interface AgentPresetOption {
  value: string;
  label: string;
  disabled: boolean;
  /** 悬停说明：preset 描述 / 不可用诊断 / 继承语义 */
  title?: string;
}

/** preset 展示名：name 优先，缺省用 id（与 Host `GET /presets` 投影口径一致） */
export function agentPresetLabel(entry: AgentPresetEntry): string {
  return entry.name !== undefined && entry.name !== '' ? entry.name : entry.id;
}

/**
 * 角色表单的「Agent 组合」选项（设计 §20.3）：
 * - 首项恒为「继承 Lead 的组合」（value=''，D36 缺省语义）；
 * - catalog=null（尚未取到）：只给继承项 + 当前绑定值（标签用 id 原文，不误报「未找到」）；
 * - `available:false`（预设服务降级）：只给继承项 + 当前绑定值，由调用方渲染一行降级提示；
 * - `broken` 的 preset：标签加注「（不可用）」且 disabled（绑了它也派发不出去）；
 * - 当前值不在列表（preset 已被移除 / 服务降级）：追加一项并标注，避免保存时把绑定静默重置成继承。
 */
export function agentPresetOptions(
  catalog: AgentPresetCatalog | null | undefined,
  current: string,
  t: (key: string, params?: Record<string, string | number>) => string,
): AgentPresetOption[] {
  const options: AgentPresetOption[] = [
    { value: '', label: t('roles.preset.inherit'), disabled: false, title: t('roles.preset.inheritHint') },
  ];
  const catalogUsable = catalog !== null && catalog !== undefined && catalog.available;
  if (catalogUsable) {
    // 同一 id 只产出一个选项（服务端异常返回重复行时，select 不应出现重复项）
    const seen = new Set<string>();
    for (const entry of catalog.presets) {
      if (seen.has(entry.id)) continue;
      seen.add(entry.id);
      // broken 只认「有诊断原文」：空串 = 没有不可部署信息（Host 只在激活失败时给 string）
      const broken = entry.broken !== undefined && entry.broken !== '';
      const label = broken ? `${agentPresetLabel(entry)}${t('roles.preset.broken')}` : agentPresetLabel(entry);
      const title = broken ? entry.broken : entry.description;
      options.push({ value: entry.id, label, disabled: broken, ...(title === undefined || title === '' ? {} : { title }) });
    }
  }
  if (current !== '' && !options.some((option) => option.value === current)) {
    // 目录不可用/加载中 -> id 原文（我们并不知道它是否真的不存在）；可用但不在列表 -> 明确标「未找到」
    const known = catalog !== null && catalog !== undefined && catalog.available;
    const label = known ? t('roles.preset.unknown', { id: current }) : current;
    const title = known ? t('roles.preset.unknownHint') : undefined;
    options.push({ value: current, label, disabled: false, ...(title === undefined ? {} : { title }) });
  }
  return options;
}

/** 角色卡 preset 徽标的展示模型：name 优先；title 给完整 id + 描述（broken 时再附诊断原文） */
export interface AgentPresetBadge {
  name: string;
  title: string;
  /** 当前 catalog（available:true）明确标记该 preset 不可部署 */
  broken: boolean;
}

/** 角色卡 preset 徽标（M9）：catalog 拿不到时退回 id 原文（不阻塞卡片渲染） */
export function agentPresetBadge(presetId: string, catalog: AgentPresetCatalog | null | undefined): AgentPresetBadge {
  const entry =
    catalog !== null && catalog !== undefined && catalog.available
      ? catalog.presets.find((candidate) => candidate.id === presetId)
      : undefined;
  if (entry === undefined) return { name: presetId, title: presetId, broken: false };
  // broken 只认「有诊断原文」：空串 = 没有不可部署信息（与 agentPresetOptions 同口径）
  const brokenText = entry.broken !== undefined && entry.broken !== '' ? entry.broken : undefined;
  const parts = [presetId];
  if (entry.description !== undefined && entry.description !== '') parts.push(entry.description);
  if (brokenText !== undefined) parts.push(brokenText);
  return { name: agentPresetLabel(entry), title: parts.join(' · '), broken: brokenText !== undefined };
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

// ———————— 分组成员会话策略（M13，设计 D60） ————————
//
// 后端 `team_members.lifecycle` 三态：`''` 跟随角色库默认、`task` 单任务、`resident` 常驻。
// GET /teams 的成员条目给两个字段：`lifecycle`（生效值）与 `lifecycleOverride`（覆盖值）；
// 旧后端没有 `lifecycleOverride`（甚至可能没有 `lifecycle`）时一律按「跟随角色」降级，读路径不崩。

/**
 * API 成员条目的最小结构（只取本模块用到的字段）：`TeamRoleEntry` / 旧后端裸对象都结构化兼容。
 * 字段全部可选之外的 roleId 必填——没有 roleId 的条目本来也无法渲染成员行。
 */
export interface TeamMemberShape {
  roleId: string;
  sort?: number;
  /** 生效策略（`resident` / `task`；缺省 / 非法 → 常驻） */
  lifecycle?: string;
  /** 覆盖策略（`''` / `task` / `resident`；缺省 → 跟随角色） */
  lifecycleOverride?: string;
}

/** 覆盖值归一：只认两个字面量；缺字段、空串、历史脏值一律 → `''`（跟随角色） */
export function normalizeLifecycleOverride(raw: unknown): TeamLifecycleOverride {
  return raw === 'task' || raw === 'resident' ? raw : '';
}

/** 生效策略归一：只认 `task`；其余（含缺字段 / 脏值）→ `resident`（与 Host 读路径同口径） */
export function normalizeMemberLifecycle(raw: unknown): TeamMemberLifecycle {
  return raw === 'task' ? 'task' : 'resident';
}

/** 成员的覆盖值（读 API 形状；旧后端缺字段 → `''`） */
export function memberLifecycleOverride(entry: TeamMemberShape): TeamLifecycleOverride {
  return normalizeLifecycleOverride(entry.lifecycleOverride);
}

/** 成员的生效策略（卡片/名册展示）：覆盖优先，否则取服务端给的生效值 */
export function memberEffectiveLifecycle(entry: TeamMemberShape): TeamMemberLifecycle {
  const override = memberLifecycleOverride(entry);
  return override !== '' ? override : normalizeMemberLifecycle(entry.lifecycle);
}

/** 角色库默认策略（跟随角色时显示「当前：…」；角色缺失 → 常驻，与 Host 缺省同口径） */
export function roleDefaultLifecycle(role: { lifecycle?: string } | null | undefined): TeamMemberLifecycle {
  return normalizeMemberLifecycle(role?.lifecycle);
}

/** 生效策略文案（复用角色库的短标签 `roles.lifecycle.short.<value>`） */
export function memberLifecycleLabel(lifecycle: TeamMemberLifecycle, t: (key: string) => string): string {
  return t(`roles.lifecycle.short.${lifecycle}`);
}

/**
 * 成员行的三态选项（value = 提交值；'' = 跟随角色）。顺序固定：
 * 跟随角色（缺省在前）→ 单任务 → 常驻。
 */
export function teamLifecycleOverrideOptions(
  t: (key: string) => string,
): Array<{ value: TeamLifecycleOverride; label: string }> {
  return [
    { value: '', label: t('team.members.lifecycle.follow') },
    { value: 'task', label: t('team.members.lifecycle.task') },
    { value: 'resident', label: t('team.members.lifecycle.resident') },
  ];
}

/**
 * 成员行副标题：跟随角色时显示角色默认值（「跟随角色（当前：常驻）」），
 * 覆盖时说明该策略的运行语义（每轮重建 / 全程复用）。
 */
export function memberLifecycleHint(
  override: TeamLifecycleOverride,
  roleDefault: TeamMemberLifecycle,
  t: (key: string, params?: Record<string, string | number>) => string,
): string {
  if (override === '') {
    return t('team.members.lifecycle.followHint', { current: memberLifecycleLabel(roleDefault, t) });
  }
  return t(override === 'task' ? 'team.members.lifecycle.taskHint' : 'team.members.lifecycle.residentHint');
}

/**
 * 「添加成员」候选的展示文案：名字 + 角色库默认策略（选之前就能预判编入后的行为）。
 * 措辞与成员行的角色默认标签共用 `team.members.lifecycle.roleDefault`，两处不各拼一遍。
 */
export function roleCandidateLabel(
  role: { name: string; lifecycle?: string },
  t: (key: string, params?: Record<string, string | number>) => string,
): string {
  return t('team.members.lifecycle.candidate', {
    name: role.name,
    roleDefault: t('team.members.lifecycle.roleDefault', {
      lifecycle: memberLifecycleLabel(roleDefaultLifecycle(role), t),
    }),
  });
}

// ———————— 角色生命周期（M8，设计 §19.1 / D29） ————————
//
// `lifecycle` 是角色的运行时语义（不是展示偏好）：`resident` 常驻成员跨任务复用同一子会话；
// `task` 一次性任务成员每次投递新开子会话、任务完成即退场。表单/卡片/成员栏共用同一套
// 取值与文案 key（`roles.lifecycle.<value>`），避免三处各拼一遍字符串。

/** 生命周期选项顺序（表单 radio：常驻在前 = 缺省值在前） */
export const ROLE_LIFECYCLES: readonly RoleLifecycle[] = ['resident', 'task'];

/** 生命周期 → 文案（`roles.lifecycle.resident` / `roles.lifecycle.task`） */
export function lifecycleLabel(lifecycle: RoleLifecycle, t: (key: string) => string): string {
  return t(`roles.lifecycle.${lifecycle}`);
}

/**
 * 表单生命周期选项（value + 已翻译 label 一次给渲染层，照 providerOptions 的「纯函数出选项」
 * 风格——视图只 map，不在 JSX 里拼文案）。
 */
export function lifecycleOptions(t: (key: string) => string): Array<{ value: RoleLifecycle; label: string }> {
  return ROLE_LIFECYCLES.map((value) => ({ value, label: lifecycleLabel(value, t) }));
}

/**
 * 表单当前值 → 提交草稿（provider/model/effort 去首尾空白；sort 由调用方解析后传入）。
 * 抽成纯函数：提交 payload 的字段集合与 RoleFormValues 一一对应，测试可直测——否则
 * 「表单加了 lifecycle、提交 payload 忘了带」这类漏字段只能靠渲染测试猜。
 */
export function roleDraftOf(values: RoleFormValues, sort: number): RoleDraft {
  return {
    name: values.name,
    description: values.description,
    prompt: values.prompt,
    provider: values.provider.trim(),
    model: values.model.trim(),
    reasoningEffort: values.reasoningEffort.trim(),
    color: values.color,
    avatar: values.avatar,
    sort,
    enabled: values.enabled,
    lifecycle: values.lifecycle,
    agentPreset: values.agentPreset,
  };
}

// ———————— 表单脏检查（M5-2 P1-7：切换编辑对象前确认是否丢弃未保存修改） ————————
//
// 两个视图的表单都用 `key={编辑对象 id}` 重挂载来刷新 useState 初值（否则旧值会残留并提交到
// 新 id 上）。代价是切换编辑目标时已输入内容被静默丢弃（职责提示词可能很长）。视图层改为：
// 表单把「是否改过」报给外层 → 切换前若脏，弹 ConfirmDialog「放弃未保存的修改？」，
// 取消则维持原编辑对象。脏判定与切换判定在这里做成纯函数，视图只做接线。

/** 角色表单当前值（脏检查用；sort 保留输入文本——非法数字也算「改过」） */
export interface RoleFormValues {
  name: string;
  description: string;
  prompt: string;
  provider: string;
  model: string;
  reasoningEffort: string;
  color: string;
  /** M11：内置头像 id（空串 = 自动；与 RoleForm 的 useState 初值同源） */
  avatar: string;
  sortText: string;
  enabled: boolean;
  /** M8：生命周期（缺省 resident，与 RoleForm 的 useState 初值同源） */
  lifecycle: RoleLifecycle;
  /** M9：Agent preset id（空串 = 继承 Lead 组合，与 RoleForm 的 useState 初值同源） */
  agentPreset: string;
}

/**
 * 头像入参归一（M11 / D41，与 lifecycle/agentPreset 的防御口径一致）：只有 8 个 allowlist id 才算显式值，
 * 空串/缺字段/**非空但非法**（旧版本数据、脏数据）一律归一成 `''` =「自动」。
 * 这样表单网格会选中「自动」、预览走名字散列、提交的 payload 永远不会把非法 id 写回服务端。
 */
export function normalizeRoleAvatar(avatar: string | null | undefined): string {
  return avatar !== null && avatar !== undefined && isRoleAvatar(avatar) ? avatar : '';
}

/** 角色表单初值（新建/编辑统一；与 RoleForm 的 useState 初值逐字段同源） */
export function roleFormValues(initial?: Role | null): RoleFormValues {
  return {
    name: initial?.name ?? '',
    description: initial?.description ?? '',
    prompt: initial?.prompt ?? '',
    provider: initial?.provider ?? '',
    model: initial?.model ?? '',
    reasoningEffort: initial?.reasoningEffort ?? '',
    color: initial?.color ?? DEFAULT_ROLE_COLOR,
    // M11：缺字段 → ''；非空但非法 → ''（自动），与 normalizeRoleAvatar 同源（D41）
    avatar: normalizeRoleAvatar(initial?.avatar),
    sortText: String(initial?.sort ?? 0),
    enabled: initial?.enabled ?? true,
    lifecycle: initial?.lifecycle ?? 'resident',
    // M9：老数据/旧服务端没有 agentPreset 字段 → 按继承 Lead（空串）处理
    agentPreset: initial?.agentPreset ?? '',
  };
}

/** 角色表单是否被改动（与初值逐字段比较；颜色/启用开关/排序输入都算改动） */
export function isRoleFormDirty(initial: Role | null | undefined, values: RoleFormValues): boolean {
  const base = roleFormValues(initial);
  for (const key of Object.keys(base) as Array<keyof RoleFormValues>) {
    if (base[key] !== values[key]) return true;
  }
  return false;
}

/** 预分组表单当前值（成员顺序参与比较：上移/下移也是改动；M13 起成员覆盖值也参与比较） */
export interface TeamFormValues {
  name: string;
  description: string;
  /** M16（§26.4）：分组级团队约定（`''` = 不注入；旧 Host 缺字段归一成空串） */
  prompt: string;
  memberIds: readonly string[];
  /** M13：成员覆盖策略（key = roleId；缺 key / `''` = 跟随角色） */
  memberLifecycles: Readonly<Record<string, TeamLifecycleOverride>>;
}

/** 预分组表单初值（成员按 team_members.sort 归一，与 TeamForm 的 useState 初值同源） */
export function teamFormValues(initial?: Team | null): TeamFormValues {
  const memberLifecycles: Record<string, TeamLifecycleOverride> = {};
  if (initial !== null && initial !== undefined) {
    // 旧后端没有 lifecycleOverride → normalizeLifecycleOverride 归一成 ''（跟随角色）
    for (const entry of initial.roles) memberLifecycles[entry.roleId] = memberLifecycleOverride(entry);
  }
  return {
    name: initial?.name ?? '',
    description: initial?.description ?? '',
    // M16：旧 Host 的 GET /teams 没有 prompt 字段 → 归一成 ''（不注入，§26.5）
    prompt: teamPromptOf(initial),
    memberIds: initial === null || initial === undefined ? [] : teamMemberIds(initial),
    memberLifecycles,
  };
}

/**
 * 预分组表单值是否被改动（名称 / 描述 / 团队约定 / 成员集合与顺序 / 任一成员覆盖策略）。
 * 抽成「以初值为基准」的形态：编辑态先 `teamFormValues(initial)` 再比较；复制的预填值
 * 本身就是 `TeamFormValues`（由 `teamCopyTarget.initialValues` 产出），可直接当基准。
 */
export function isTeamFormValuesDirty(base: TeamFormValues, values: TeamFormValues): boolean {
  if (base.name !== values.name || base.description !== values.description) return true;
  // M16：团队约定编辑也算未保存修改（否则切换编辑对象会静默丢弃长文本）。
  // 比较用 `trim()` 后文本：Host 落库值就是 trim 后的，首尾空白不构成落库变化 → 不标脏，
  // 避免「只加了几个空格、保存后值没变、表单却一直提示未保存」的抖动（与提交口径一致）。
  if (base.prompt.trim() !== values.prompt.trim()) return true;
  if (base.memberIds.length !== values.memberIds.length) return true;
  if (base.memberIds.some((id, index) => id !== values.memberIds[index])) return true;
  // 只比较当前成员：已移除成员的残留覆盖值不应把表单一直标脏（提交时也不会带上它们）
  return values.memberIds.some(
    (id) => (base.memberLifecycles[id] ?? '') !== (values.memberLifecycles[id] ?? ''),
  );
}

/** 预分组表单是否被改动（编辑初值 → TeamFormValues 后走 isTeamFormValuesDirty） */
export function isTeamFormDirty(initial: Team | null | undefined, values: TeamFormValues): boolean {
  return isTeamFormValuesDirty(teamFormValues(initial), values);
}

/**
 * 预分组表单当前值 → 提交草稿（M13：`members: [{roleId, lifecycle}]`，顺序即成员顺序）。
 * 抽成纯函数：提交 payload 的字段集合与 TeamFormValues 一一对应，测试可直测——
 * 避免「表单加了策略选择、提交忘了带」只能靠渲染测试猜。
 */
export function teamDraftOf(values: TeamFormValues): TeamDraft {
  return {
    name: values.name,
    description: values.description,
    // M16：团队约定提交 **trim() 后**文本（与 Host `readTeamPrompt` 的落库口径一致；上限也按
    // trim 后计）。表单与计数仍显示原文，这里只削首尾、不动内部换行——不 trim 会让首尾空白
    // 在保存时被 Host 悄悄吃掉，形成「这次保存与下次装载的值不一致」的口径分叉。
    prompt: values.prompt.trim(),
    members: values.memberIds.map((roleId) => ({
      roleId,
      lifecycle: values.memberLifecycles[roleId] ?? '',
    })),
  };
}

// ———————— 成员选择状态的三类变更（M13 / M1：onChange、加人、减人的纯函数路径） ————————
//
// TeamForm 的 handleChange / 加人 / 减人只做 setState，规则都收在这里直测——
// 否则「某成员从跟随改成单任务」这类接线被改坏时，只提交初值的端到端用例仍然全绿。

/** 成员选择状态（TeamForm 的两个 useState 合并后的纯数据形态） */
export interface TeamMemberSelection {
  memberIds: readonly string[];
  memberLifecycles: Readonly<Record<string, TeamLifecycleOverride>>;
}

/** 三类变更的输出状态（可变数组/记录，便于直接喂给两个 setState） */
export interface TeamMemberSelectionState {
  memberIds: string[];
  memberLifecycles: Record<string, TeamLifecycleOverride>;
}

/** 选择状态的浅拷贝（变更函数都返回新对象，绝不改入参） */
function cloneSelection(selection: TeamMemberSelection): TeamMemberSelectionState {
  return { memberIds: [...selection.memberIds], memberLifecycles: { ...selection.memberLifecycles } };
}

/**
 * 切换某成员的会话策略（成员行 `<select onChange>` 的纯逻辑）：值先归一
 * （`''`/`task`/`resident` 之外的脏值 → `''` 跟随角色），返回新状态、不改入参。
 * roleId 不在名册里也照写（防御；渲染只遍历 memberIds，提交也不会带上它）。
 */
export function withMemberLifecycle(
  selection: TeamMemberSelection,
  roleId: string,
  lifecycle: unknown,
): TeamMemberSelectionState {
  const next = cloneSelection(selection);
  next.memberLifecycles[roleId] = normalizeLifecycleOverride(lifecycle);
  return next;
}

/**
 * 加入成员（「添加」按钮的纯逻辑）：空 id / 已在名册 → 原样返回（去重，顺序不变）；
 * 否则追加到末尾，并把覆盖值重置为「跟随角色」（清掉此前移除同 id 的残留覆盖）。
 */
export function addTeamMember(selection: TeamMemberSelection, roleId: string): TeamMemberSelectionState {
  const next = cloneSelection(selection);
  if (roleId === '' || selection.memberIds.includes(roleId)) return next;
  next.memberIds.push(roleId);
  next.memberLifecycles[roleId] = '';
  return next;
}

/** 移除成员（「移除」按钮的纯逻辑）：连带删除其覆盖值；不在名册 → 原样返回。 */
export function removeTeamMember(selection: TeamMemberSelection, roleId: string): TeamMemberSelectionState {
  const next = cloneSelection(selection);
  next.memberIds = next.memberIds.filter((id) => id !== roleId);
  delete next.memberLifecycles[roleId];
  return next;
}

/**
 * 切换编辑对象是否需要先确认（M5-2 P1-7）：
 * - currentId=undefined：当前没在编辑 → 直接切；
 * - 表单没改 → 直接切；
 * - 点的就是当前正在编辑的对象（同 id / 同为「新建」）→ 直接切（不打扰）；
 * - 其余（编辑 A 时点 B / 点「新建」）→ 需要确认。
 * @param currentId 当前编辑对象 id（null = 新建表单；undefined = 没在编辑）
 * @param nextId 目标编辑对象 id（null = 新建）
 * @param dirty 当前表单是否有未保存修改
 */
export function editSwitchNeedsConfirm(currentId: string | null | undefined, nextId: string | null, dirty: boolean): boolean {
  if (currentId === undefined || !dirty) return false;
  return currentId !== nextId;
}

// ———————— 并发装载的落地判定（M5-2 P2 #7：配置页刷新在飞标记） ————————

/**
 * 只有最新一轮装载允许写 state：连续点「刷新」会交错两批 allSettled，先发的若后落地会把
 * 新数据盖回旧值（混批）。装载时自增序号，落地前用它在 ui 层判定丢弃过期结果。
 */
export function isLatestLoad(seq: number, latest: number): boolean {
  return seq === latest;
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

/**
 * 团队约定超限 → 三段式前两段文案（M16）：summary 带**实测（trim 后）字符数**，与校验口径
 * 及 Host 的三段式一致（用户不用自己数列）。插值走 t 的 params；目前只有「超长」一个失败分支。
 * @param count - `prompt.trim().length`（调用方传入；不要传原文长度，首尾空白不算内容）
 */
export function teamPromptIssueText(
  count: number,
  t: (key: string, params?: Record<string, string | number>) => string,
): IssueText {
  return {
    summary: t('team.promptError.tooLong.summary', { count, max: TEAM_PROMPT_MAX_LENGTH }),
    hint: t('team.promptError.tooLong.hint', { max: TEAM_PROMPT_MAX_LENGTH }),
  };
}

/** 排序值问题 → 三段式前两段文案 */
export function sortIssueText(t: (key: string) => string): IssueText {
  return {
    summary: t('form.sortError.summary'),
    hint: t('form.sortError.hint'),
  };
}
