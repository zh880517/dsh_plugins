// M15（设计 §25 / D69、D70）：角色与预分组的「复制」——Client 半纯逻辑。
//
// 与 Host 面刻意不同：人侧点「复制」**不落库**，只打开新建表单并预填源实体全部字段，
// **保存才走既有 create**（取消零副作用）；Host 的 duplicate 服务（task-52）则立即创建。
// 两边的名字递增口径一致（§25.2）：`<原名>-副本`，被占用（NOCASE）→ `-副本2`、`-副本3`…，
// 但各自实现、各自守门（Client 半不得 import Host 的 node: 模块）。
//
// 类型来源：Role/Team 直接 `import type` 自 Host 的 db.ts（REST 契约的 JSON 形态，编译期擦除、
// 不进 client bundle）——与 logic.ts 同源，避免两份字段漂移。
import type { Role, Team, TeamRoleEntry } from '../db.js';
import { DEFAULT_ROLE_COLOR } from '../constants.js';
import {
  lifecycleSelectValue,
  normalizeLifecycleOverride,
  normalizeRoleAvatar,
  teamPromptOf,
  type RoleDraft,
  type TeamDraft,
  type TeamFormValues,
  type TeamLifecycleOverride,
} from './logic.js';

/** 复制名后缀（角色名禁空白 → 分隔用连字符；分组同后缀避免两张同名卡片分不清，§25.2） */
export const COPY_SUFFIX = '-副本';

/**
 * 下一个可用副本名（内部共用）：`<原名>-副本`，被占用则 `-副本2`、`-副本3`…
 *
 * **自动名占用判定统一 NOCASE**（角色 / 分组同一口径，M15 裁决 R2）：候选全名按大小写折叠后
 * 与占用表比较——`X-副本` 存在时复制 `x` 得 `x-副本2`；而占用表里的 `X`（源名的大小写变体）
 * 不挡首候选（比较的是候选全名，不是前缀），复制 `x` 仍得 `x-副本`。
 * 显式 `name` 的规则**不同**（与既有 create 对齐）：角色重名由 `roles.name` NOCASE UNIQUE 拒绝，
 * 分组重名允许——这两句口径不要混。
 * @param takenNames 调用方给的名字表（不查库；页面数据即来源）
 */
function nextCopyNameOf(base: string, takenNames: readonly string[]): string {
  const taken = new Set<string>();
  for (const name of takenNames) taken.add(name.toLowerCase());
  const first = `${base}${COPY_SUFFIX}`;
  if (!taken.has(first.toLowerCase())) return first;
  let ordinal = 2;
  while (taken.has(`${first}${ordinal}`.toLowerCase())) ordinal += 1;
  return `${first}${ordinal}`;
}

/**
 * 角色副本名（§25.2）：占用判定 **NOCASE**——与本插件 `roles.name COLLATE NOCASE UNIQUE`、
 * @ 解析口径一致。显式 `name` 重名仍由 DB 拒绝（不静默改名）。
 */
export function nextCopyName(base: string, takenNames: readonly string[]): string {
  return nextCopyNameOf(base, takenNames);
}

/**
 * 分组副本名（§25.2）：自动名占用判定与角色**统一为 NOCASE**（同一套递增规则不出现两种口径，
 * 否则 Client 预填名与 Host 自动名会在「仅大小写不同」的窄场景分叉）。
 * 注意与显式 `name` 的差别：分组名无唯一约束、显式重名**允许**（与 create 对齐）。
 * 保留独立导出是为了调用点语义清晰（角色 / 分组各自的名字表）。
 */
export function nextTeamCopyName(base: string, takenNames: readonly string[]): string {
  return nextCopyNameOf(base, takenNames);
}

/**
 * 源角色 → 新建表单的提交草稿（逐字段**原样**复制，不 trim、不改写：
 * §25.1「除 id / name / 创建时间外逐字段原样复制」）。
 *
 * 兼容：旧 Host 的响应可能没有 M9/M11 之后新增的字段（agentPreset / avatar），
 * 运行时按 Partial 读，缺字段按缺省语义降级（继承 Lead / 自动），不崩也不写 undefined。
 * M24（D80）：角色不再有生命周期字段——复制也不再搬运会话策略。
 * `name` 省略时保留原名（纯映射）；复制场景由调用方传入下一个可用副本名。
 */
export function roleDraftFromRole(role: Role, name?: string): RoleDraft {
  const source: Partial<Role> = role;
  return {
    name: name ?? source.name ?? '',
    description: source.description ?? '',
    prompt: source.prompt ?? '',
    provider: source.provider ?? '',
    model: source.model ?? '',
    reasoningEffort: source.reasoningEffort ?? '',
    color: source.color ?? DEFAULT_ROLE_COLOR,
    // 非 allowlist 的头像 id（旧版本脏数据）归一成「自动」，与 roleFormValues 同源（D41）
    avatar: normalizeRoleAvatar(source.avatar),
    sort: typeof source.sort === 'number' && Number.isFinite(source.sort) ? source.sort : 0,
    enabled: source.enabled ?? true,
    agentPreset: typeof source.agentPreset === 'string' ? source.agentPreset : '',
  };
}

/** 成员排序值防御读取：缺字段/脏值按 0（与 teamMemberIds 的升序口径一致，但不产 NaN） */
function memberSort(entry: TeamRoleEntry): number {
  const source: Partial<TeamRoleEntry> = entry;
  return typeof source.sort === 'number' && Number.isFinite(source.sort) ? source.sort : 0;
}

/**
 * 源预分组 → 新建表单的提交草稿：`description` + **团队约定** + **成员顺序**（team_members.sort）
 * + 逐成员会话策略（三态 `''` / `task` / `resident`，脏值/缺字段 → `''` 未覆盖）。
 *
 * 兼容：旧 Host 的成员条目可能没有 `lifecycleOverride`（M13 之前），一律按「未覆盖（常驻）」降级；
 * 分组没有 `prompt` 字段（M16 之前）→ 归一成 `''`（`teamPromptOf`，§26.5）；形状不认识的成员条目
 * （无 roleId）跳过而不是整包崩。
 * 不改入参（内部先复制数组再排序）；`name` 省略时保留原名。
 */
export function teamDraftFromTeam(team: Team, name?: string): TeamDraft {
  const source: Partial<Team> = team;
  const entries = Array.isArray(source.roles) ? [...source.roles] : [];
  const members = entries
    .filter((entry) => entry !== null && typeof entry === 'object' && typeof entry.roleId === 'string' && entry.roleId !== '')
    .sort((left, right) => memberSort(left) - memberSort(right))
    .map((entry) => ({
      roleId: entry.roleId,
      lifecycle: normalizeLifecycleOverride((entry as Partial<TeamRoleEntry>).lifecycleOverride),
    }));
  return {
    name: name ?? source.name ?? '',
    description: source.description ?? '',
    // M16（§26.2 / D71）：duplicateTeam 与 Client 复制都必须带上团队约定
    prompt: teamPromptOf(team),
    // M26 / D82：流程声明一并复制（null 原样带过）
    flowTemplate: team.flowTemplate ?? null,
    members,
  };
}

/**
 * 角色「复制」目标：`role: null` = **新建语义**——保存时走既有 `POST /roles`（create），
 * 绝不走 update；打开表单本身零请求（不预建行），取消即什么都没发生。
 * `copyOf` 给表单标题/来源提示，`initial` 是逐字段副本 + 下一个可用副本名。
 */
export interface RoleDuplicateTarget {
  role: null;
  copyOf: Role;
  initial: Role;
}

/** 角色复制目标（view 的 requestEdit 直接吃这个形状） */
export function roleCopyTarget(role: Role, takenNames: readonly string[]): RoleDuplicateTarget {
  const draft = roleDraftFromRole(role, nextCopyName(role.name ?? '', takenNames));
  // id 置空：复制体还不是库里的实体（防御：任何拿 initial.id 当编辑目标的写法都不会误命中源角色）
  return { role: null, copyOf: role, initial: { ...role, ...draft, id: '' } };
}

/**
 * 预分组「复制」目标：`team: null` = 新建语义（保存走 `POST /teams`）；取消零副作用。
 * `initialValues` 是 `TeamFormValues`（名称 / 描述 / **团队约定** / 成员顺序 / 逐成员覆盖三态）——
 * **全部字段都被 `TeamForm` 消费**（初值 + 脏检查基准），不构造 Team 名册里那些表单根本不读的
 * 条目字段。
 */
export interface TeamDuplicateTarget {
  team: null;
  copyOf: Team;
  initialValues: TeamFormValues;
}

/** 预分组复制目标（成员顺序即 team_members.sort；逐成员会话策略已归一成两态 + 团队约定已归一） */
export function teamCopyTarget(team: Team, takenNames: readonly string[]): TeamDuplicateTarget {
  const draft = teamDraftFromTeam(team, nextTeamCopyName(team.name ?? '', takenNames));
  const memberLifecycles: Record<string, TeamLifecycleOverride> = {};
  // M24 / D80：表单状态的不变式是「只持有两态」——复制路径也把旧数据 `''` 归一成 resident，
  // 否则复制表单的初值会出现第三人称的「未覆盖」值（显示与提交虽会归一，但脏检查基准不一致）。
  for (const member of draft.members) memberLifecycles[member.roleId] = lifecycleSelectValue(member.lifecycle);
  return {
    team: null,
    copyOf: team,
    initialValues: {
      name: draft.name,
      description: draft.description,
      // M16：复制预填带上团队约定（否则保存副本会把源约定的内容丢掉）
      prompt: draft.prompt,
      memberIds: draft.members.map((member) => member.roleId),
      memberLifecycles,
      // M26 / D82：流程声明随复制预填（否则副本会丢流程）
      flowRoles: draft.flowTemplate?.roles ?? [],
      flowRequireReview: draft.flowTemplate?.requireReview ?? false,
    },
  };
}
