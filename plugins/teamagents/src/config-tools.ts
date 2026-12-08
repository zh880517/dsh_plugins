// 配置管理工具（M7-1，设计 §10）：teamagents_role / teamagents_team —— 让 Agent 在任意
// 会话里直接增删改查角色库与预分组（用户说「帮我建一个测试工程师角色」即可，不必去配置页点）。
//
// 裁定 D25：**直接复用服务层**（db.ts 的 CRUD，内部走 validation.ts 的字段校验），与
// REST /teamagents/roles|teams 完全同口径；不经过 HTTP 自调用（避免端口/鉴权/序列化绕圈）。
//
// 裁定 D26 可见性：`when` = **不是房间成员的子代理**（普通会话、房间 Lead 可见；叶子工人
// 不该改全局配置）。库不可用时「是不是成员」判定按 false 处理 → 工具仍可见：用户至少能看到
// 工具存在，调用时三段式说明库故障，不静默隐藏。execute 开头另有一次性兜底：闭合
// 「子代理刚被拉起、child_session_id 尚未落库」的窗口（此时 `when` 判不出来）。
//
// 裁定 D27 删除门槛：必须显式 `confirm: true`（模型误判的保险）；删角色返回级联影响的
// 预分组**名**（内部 id 对用户/模型都不好读）。
//
// 裁定 D28 返回信息补强（1.1.1）：角色视图带 `teams`（该角色所在预分组名，list 一次 join
// 查询、不做 N+1）；update 带 `changed`（补丁字段里**实际改了**的字段名，无实际改动=空数组）；
// delete 回执带被删对象 `{ id, name }`——调用者无需二次查询就能确认删了谁、角色属于哪些组。
//
// 纪律与 tools.ts 一致：三段式自愈（summary/hint/state 换行拼接，宿主把 Error message 原样
// 回给模型）、返回过 jsonSafe、description 短句化。本文件是纯逻辑层：不 import node:，
// 库经 deps.openDb 注入；字段校验不复制（db 层已调用 validation.ts）。
import { ROLE_AVATARS, ROLE_COLORS } from './constants.js';
import {
  DuplicateRoleNameError,
  UnknownRoleIdsError,
  createRole,
  createTeam,
  deleteRole,
  deleteTeam,
  getRole,
  getTeam,
  listRoles,
  listTeams,
  updateRole,
  updateTeam,
  type IdGen,
  type Role,
  type SqlWriter,
  type Team,
} from './db.js';
import { duplicateRole, duplicateTeam } from './duplicate.js';
import { isRoomMemberSession } from './rooms.js';
import { FieldValidationError, readDuplicateInput } from './validation.js';

/** 注册时需要的宿主能力（host.ts 装配传 openDb/idGen；与 REST 共用同一条连接与时钟） */
export interface ConfigToolsDeps {
  openDb: () => SqlWriter;
  gen: IdGen;
}

/** 工具执行上下文的最小形状（可见性由 `when` 判定，execute 只做一次兜底复核——D26） */
interface ToolExec {
  readonly agent?: { readonly id?: unknown };
}

/** 配置工具的模型可见描述形状（与 tools.ts 的 LeadToolDefinition 同款） */
interface ConfigToolDefinition {
  readonly name: string;
  readonly description: string;
  readonly parameters: Record<string, unknown>;
  readonly output: {
    readonly schema: Record<string, unknown>;
    readonly render: (args: unknown, value: unknown) => Array<{ type: 'text'; text: string }>;
  };
  execute(args: unknown, exec: ToolExec): Promise<unknown>;
}

/** 角色/预分组工具的动作（list/create/update/delete + M15 复制；enum 与 description 共用同一份定义） */
const ACTIONS = ['list', 'create', 'update', 'delete', 'duplicate'] as const;

type Action = (typeof ACTIONS)[number];

/** 角色输入字段（action/id/includePrompt/confirm 是工具控制面，不进 CRUD 请求体） */
const ROLE_INPUT_FIELDS = [
  'name',
  'description',
  'prompt',
  'provider',
  'model',
  'reasoningEffort',
  'color',
  'avatar',
  'sort',
  'enabled',
  'agentPreset',
] as const;

/** 预分组输入字段（members 有序即成员顺序；roleIds 为旧纯选择入口，二者互斥；prompt = 团队约定） */
const TEAM_INPUT_FIELDS = ['name', 'description', 'prompt', 'flowTemplate', 'roleIds', 'members'] as const;

/** action 的统一说明（两个工具共用：必填项随动作变化） */
const ACTION_DESCRIPTION =
  '动作：list 查看（无其它必填）、create 新建（name 必填）、update 修改（id 必填）、delete 删除（id 与 confirm: true 必填）、duplicate 复制（id 必填；name 可选，省略则自动 `<原名>-副本`，被占用时递增 -副本2/-副本3…）';

/** 角色视图 schema（list 摘要与写回执共用；prompt 只在 includePrompt/写回执时出现） */
const ROLE_VIEW_SCHEMA = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    name: { type: 'string' },
    description: { type: 'string' },
    color: { type: 'string' },
    avatar: {
      type: 'string',
      description: `内置卡通头像 id（用角色 color token 染色）；空串 = 自动（客户端按角色名稳定散列取一个头像，可选 id：${ROLE_AVATARS.join('/')}）`,
    },
    sort: { type: 'integer' },
    enabled: { type: 'boolean' },
    agentPreset: {
      type: 'string',
      description: '绑定的 Agent preset id（该 preset 的 persona/工具/技能集）；空串 = 继承 Lead 组合',
    },
    provider: { type: 'string', description: 'provider 原始值；空串 = 跟随 Lead' },
    modelId: { type: 'string', description: '模型 id 原始值（不含 provider）；空串 = 跟随 Lead' },
    reasoningEffort: { type: 'string', description: '推理强度原始值；空串 = 跟随 Lead' },
    model: {
      type: 'string',
      description: '仅展示用的 provider/model 合成串：provider 与 modelId 都非空时才有值，半配置或空 = 空串（跟随 Lead）',
    },
    teams: {
      type: 'array',
      items: { type: 'string' },
      description: '该角色所在的预分组名（按预分组创建顺序）；空数组 = 不在任何预分组里',
    },
    prompt: { type: 'string', description: '职责提示词全文（仅 includePrompt 或写回执时返回）' },
  },
  required: [
    'id',
    'name',
    'description',
    'color',
    'avatar',
    'sort',
    'enabled',
    'agentPreset',
    'provider',
    'modelId',
    'reasoningEffort',
    'model',
    'teams',
  ],
  additionalProperties: false,
} as const;

/** 预分组视图 schema（成员顺序即群内顺序；团队约定全文仅 list+includePrompt / 写回执时返回） */
const TEAM_VIEW_SCHEMA = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    name: { type: 'string' },
    description: { type: 'string' },
    hasPrompt: {
      type: 'boolean',
      description:
        '是否配置了团队约定（M16 / D71）：true = 开房时会注入 Lead 与每个成员的章程。list 默认只看这个布尔值（不返回全文，省上下文）；要读全文加 includePrompt:true',
    },
    prompt: {
      type: 'string',
      description:
        '团队约定全文（M16 / D71；≤4000 字符，换行原样）：**仅 list + includePrompt:true 或 create/update/duplicate 回执时返回**；list 默认省略该键（用 hasPrompt 判断有无）',
    },
    memberCount: { type: 'integer' },
    hasFlow: {
      type: 'boolean',
      description:
        '是否声明了开发循环流程（M26 / D82）：true = 开房时快照进房间，循环内只能派 roles 里的角色。list 默认只给这个布尔值，要读全文加 includePrompt:true',
    },
    flowTemplate: {
      oneOf: [
        {
          type: 'object',
          properties: {
            roles: { type: 'array', items: { type: 'string' }, description: '循环内可被派发的角色名（顺序无意义）' },
            requireReview: { type: 'boolean', description: '进入循环前是否必须有任务规划签发的方案审阅批准' },
          },
          required: ['roles', 'requireReview'],
          additionalProperties: false,
        },
        { type: 'null' },
      ],
      description: '流程声明全文（M26 / D82）：**仅 list + includePrompt:true 或 create/update/duplicate 回执时返回**；null = 无流程',
    },
    members: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          name: { type: 'string' },
          color: { type: 'string' },
          enabled: { type: 'boolean' },
          lifecycle: {
            type: 'string',
            enum: ['resident', 'task'],
            description: '成员的**生效**会话策略（展示用）：resident 常驻 / task 单任务（本轮任务内复用会话，本轮结束退场）',
          },
          lifecycleOverride: {
            type: 'string',
            enum: ['', 'resident', 'task'],
            description: '分组级覆盖值："" = 未覆盖（按常驻生效），task / resident = 本分组对该成员的覆盖（M13 / D60；M24 起是唯一设置位置）',
          },
        },
        required: ['id', 'name', 'color', 'enabled', 'lifecycle', 'lifecycleOverride'],
        additionalProperties: false,
      },
    },
  },
  required: ['id', 'name', 'description', 'hasPrompt', 'hasFlow', 'memberCount', 'members'],
  additionalProperties: false,
} as const;

/** delete 回执的身份投影（D28：role/team 共用，只给 id/name，完整视图由 create/update 返回） */
const IDENTITY_SCHEMA = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    name: { type: 'string' },
  },
  required: ['id', 'name'],
  additionalProperties: false,
} as const;

/**
 * 注册配置管理两件工具（teamagents_role / teamagents_team），返回一次性释放句柄。
 * 全局注册 + `when` 条件可见（D26）：非房间成员子代理可见。
 */
export function registerConfigTools(
  ctx: {
    tools: {
      register(
        definition: ConfigToolDefinition,
        options: { when: (context: { agent?: { id?: unknown } }) => boolean },
      ): () => void;
    };
  },
  deps: ConfigToolsDeps,
): () => void {
  const when = ({ agent }: { agent?: { id?: unknown } }): boolean => !isRoomMemberAgent(deps, agent?.id);
  const disposers = [roleTool(deps), teamTool(deps)].map((definition) => ctx.tools.register(definition, { when }));
  return () => {
    for (const dispose of disposers.reverse()) {
      try {
        dispose();
      } catch {
        // 重复释放忽略
      }
    }
  };
}

/** 房间成员子代理判定（D26）：库不可用时按「不是成员」→ 工具可见（不静默隐藏） */
function isRoomMemberAgent(deps: ConfigToolsDeps, agentId: unknown): boolean {
  if (typeof agentId !== 'string' || agentId === '') return false;
  try {
    return isRoomMemberSession(deps.openDb(), agentId);
  } catch {
    return false;
  }
}

/**
 * execute 阶段的调用者二次兜底（D26）：`when` 已挡住房间成员，但存在「子代理刚被拉起、
 * `room_members.child_session_id` 尚未落库」的窗口（dispatch.ts:338 先 await startActivation、
 * :358 才写库）——窗口内 `when` 判不出来，成员照样会拿到工具。这里再查一次（同 mention.ts
 * 的二次校验纪律），命中即三段式拒绝且不读写任何配置。
 */
function rejectRoomMemberCaller(deps: ConfigToolsDeps, exec: ToolExec): void {
  const agentId = exec.agent?.id;
  if (typeof agentId !== 'string' || agentId === '') return; // 无身份：按非成员处理（与 when 同口径）
  if (!isRoomMemberAgent(deps, agentId)) return;
  toolError(
    '房间成员（子代理）不能管理全局角色/预分组配置。',
    '这两件工具只对非房间成员可见：请让房间 Lead 或用户来改配置；你只需完成本轮被派发的成员任务。',
    `调用者「${agentId}」是某个 TeamAgents 房间的成员；本次调用没有读写任何配置。`,
  );
}

function textResult(value: unknown): Array<{ type: 'text'; text: string }> {
  return [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }];
}

/** 三段式拼接成工具错误 message（宿主把 Error message 原样回给模型；空段跳过） */
function toolError(summary: string, hint: string, state: string): never {
  throw new Error([summary, hint, state].filter((part) => part !== '').join('\n'));
}

/** 工具返回值必须可无损 JSON 化（undefined 字段会被宿主序列化拒绝，统一过一遍） */
function jsonSafe<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** args 归一成对象（宿主按 schema 校验，这里只防御非对象形态） */
function argsOf(args: unknown): Record<string, unknown> {
  return args !== null && typeof args === 'object' && !Array.isArray(args) ? (args as Record<string, unknown>) : {};
}

/** 只取出现的字段（未出现的键由 db 层保持原值/补默认值） */
function pickFields(input: Record<string, unknown>, fields: readonly string[]): Record<string, unknown> {
  const picked: Record<string, unknown> = {};
  for (const field of fields) {
    if (Object.hasOwn(input, field)) picked[field] = input[field];
  }
  return picked;
}

/** 打开数据库；失败转三段式（提示检查数据文件权限/占用） */
function openOrExplain(deps: ConfigToolsDeps): SqlWriter {
  try {
    return deps.openDb();
  } catch (error) {
    // host.ts 的 openDb 把打开失败包成 { cause: 原始错误 }；直接抛原始错误的测试件也能读
    const cause = (error as { cause?: unknown } | null)?.cause ?? error;
    toolError(
      'TeamAgents 数据库暂不可用，配置未读写。',
      '稍后重试；若持续失败，检查 `<DSH_HOME>/teamagents/`（默认 `~/.dsh/teamagents/`）的权限，或是否有别的进程占用 teamagents.db（重启 DSH 也会重新打开）。',
      `打开数据库失败：${cause instanceof Error ? cause.message : String(cause)}`,
    );
  }
}

/** 校验 action（未知/缺失 → 400 三段式，hint 说明各动作必填什么；白名单取 ACTIONS，不手写第二份） */
function actionOf(deps: ConfigToolsDeps, input: Record<string, unknown>): Action {
  const action = input.action;
  if (!(ACTIONS as readonly unknown[]).includes(action)) {
    const label = typeof action === 'string' ? `「${action}」` : JSON.stringify(action) ?? '（未传）';
    toolError(
      `未知 action ${label}（可用：${ACTIONS.join('、')}）。`,
      `${ACTION_DESCRIPTION}。`,
      libraryState(deps),
    );
  }
  return action as Action;
}

/** update/delete/duplicate 的 id 必填校验（list/create 返回空串） */
function requiredIdOf(deps: ConfigToolsDeps, input: Record<string, unknown>, action: Action, kind: 'role' | 'team'): string {
  if (action !== 'update' && action !== 'delete' && action !== 'duplicate') return '';
  const raw = input.id;
  if (typeof raw !== 'string' || raw.trim() === '') {
    const label = kind === 'role' ? '角色' : '预分组';
    const example = kind === 'role' ? 'role-<uuid>' : 'team-<uuid>';
    toolError(
      `action:${action} 必须传 id（${label} id，形如 ${example}）。`,
      `先 action:list 取 ${label} id 再调用；name 不是 id，不能当 id 用。`,
      libraryState(deps),
    );
  }
  return raw;
}

/**
 * duplicate 动作的 REST 同形请求体（M15 / §25.3）：`sourceId` 取工具 `id`，`name` 出现才带过。
 * 复用 validation.readDuplicateInput——REST 与工具对「缺 sourceId / 名字含空白 / 名字为空」
 * 是同一份三段式文案（不复制校验逻辑）。
 */
function duplicateBodyOf(input: Record<string, unknown>, id: string): Record<string, unknown> {
  const body: Record<string, unknown> = { sourceId: id };
  if (Object.hasOwn(input, 'name')) body.name = input.name;
  return body;
}

/** 当前角色/预分组清单（state 段：名字 + id，照着改就能过） */
function libraryState(deps: ConfigToolsDeps, db?: SqlWriter): string {
  try {
    const conn = db ?? deps.openDb();
    const roles = listRoles(conn);
    const teams = listTeams(conn);
    const rolesText =
      roles.length === 0 ? '当前没有任何角色' : `当前有角色 ${roles.length} 个：${roles.map((role) => `${role.name}（${role.id}）`).join('、')}`;
    const teamsText =
      teams.length === 0 ? '没有任何预分组' : `预分组 ${teams.length} 个：${teams.map((team) => `${team.name}（${team.id}）`).join('、')}`;
    return `${rolesText}；${teamsText}。`;
  } catch {
    return '数据库暂不可读，无法给出当前角色/预分组状态。';
  }
}

/** roleIds 无效时的 state 段（只列角色：照着填就能过） */
function validRolesState(deps: ConfigToolsDeps, db?: SqlWriter): string {
  try {
    const roles = listRoles(db ?? deps.openDb());
    if (roles.length === 0) return '当前没有任何角色：先用 action:create 创建角色，再在预分组里引用 roleIds。';
    return `当前有效角色：${roles.map((role) => `${role.name}（${role.id}）`).join('、')}。`;
  } catch {
    return '数据库暂不可读，无法列出有效角色 id。';
  }
}

/** 类型化错误 → 三段式（透传校验层的 summary/hint，state 段补当前库状态）；未知错误原样抛 */
function adaptConfigError(deps: ConfigToolsDeps, error: unknown, db?: SqlWriter): never {
  if (error instanceof FieldValidationError) {
    toolError(error.issue.summary, error.issue.hint, libraryState(deps, db));
  }
  if (error instanceof DuplicateRoleNameError) {
    toolError(
      `角色名「${error.requested}」与已有角色「${error.existing}」重名（角色名不区分大小写）。`,
      '换一个角色名（名字里不能有任何空白字符）；要改既有角色请用 action:update + id。',
      libraryState(deps, db),
    );
  }
  if (error instanceof UnknownRoleIdsError) {
    toolError(
      error.message,
      'roleIds / members[].roleId 里只能放已存在的角色 id（先 action:list 查），数组顺序即成员顺序；不确定成员时就省略。',
      validRolesState(deps, db),
    );
  }
  throw error;
}

/** id 不存在 → 三段式（hint 明确先 list 取 id） */
function throwNotFound(deps: ConfigToolsDeps, db: SqlWriter, kind: 'role' | 'team', id: string): never {
  const label = kind === 'role' ? '角色' : '预分组';
  const example = kind === 'role' ? 'role-<uuid>' : 'team-<uuid>';
  toolError(
    `未找到${label}「${id}」（可能已被删除）。`,
    `先 action:list 查看当前${label}的 id（形如 ${example}），再用返回的 id 重试；不要把 name 当 id。`,
    libraryState(deps, db),
  );
}

/** 删角色缺 confirm:true → 拒绝（不删任何东西），state 段列出会受影响的预分组名 */
function rejectRoleDelete(deps: ConfigToolsDeps, db: SqlWriter, id: string): never {
  const role = getRole(db, id);
  if (role === undefined) throwNotFound(deps, db, 'role', id);
  const teams = listTeams(db).filter((team) => team.roles.some((member) => member.roleId === id));
  const cascade =
    teams.length === 0
      ? '它当前不在任何预分组里'
      : `它当前在 ${teams.length} 个预分组里（${teams.map((team) => team.name).join('、')}），删除后会从这些预分组移除`;
  toolError(
    `删除角色「${role.name}」（${id}）需要显式确认：请带 confirm: true。`,
    '本次调用没有删除任何东西。确认要删除才传 confirm: true；角色删除不可恢复，且会从所有预分组移除。',
    `${cascade}。`,
  );
}

/** 删预分组缺 confirm:true → 拒绝（不删任何东西），state 段列出成员影响 */
function rejectTeamDelete(deps: ConfigToolsDeps, db: SqlWriter, id: string): never {
  const team = getTeam(db, id);
  if (team === undefined) throwNotFound(deps, db, 'team', id);
  const members = team.roles.length === 0 ? '该分组当前没有成员' : `该分组当前有 ${team.roles.length} 名成员（${team.roles.map((role) => role.name).join('、')}）`;
  toolError(
    `删除预分组「${team.name}」（${id}）需要显式确认：请带 confirm: true。`,
    '本次调用没有删除任何东西。确认要删除才传 confirm: true；只删分组定义，不影响角色库。',
    `${members}。`,
  );
}

/**
 * 角色的模型标签：`provider/model` 合成串；与名册口径（rooms.ts `modelBadgeOf`）一致——
 * **两侧都非空才合成**，半配置/空 = 空串（跟随 Lead）。原始值在 provider / modelId 字段另给。
 */
function modelLabel(role: Role): string {
  return role.provider !== '' && role.model !== '' ? `${role.provider}/${role.model}` : '';
}

/** 角色视图（withPrompt=false 时省掉 prompt 全文——列表默认不灌上下文；teams=所在预分组名） */
function roleView(role: Role, withPrompt: boolean, teams: readonly string[]): Record<string, unknown> {
  const view: Record<string, unknown> = {
    id: role.id,
    name: role.name,
    description: role.description,
    color: role.color,
    avatar: role.avatar,
    sort: role.sort,
    enabled: role.enabled,
    agentPreset: role.agentPreset,
    provider: role.provider,
    modelId: role.model,
    reasoningEffort: role.reasoningEffort,
    model: modelLabel(role),
    teams: [...teams],
  };
  if (withPrompt) view.prompt = role.prompt;
  return view;
}

/** 角色 id → 角色（预分组视图的 enabled 来自角色库） */
function roleIndex(db: SqlWriter): Map<string, Role> {
  return new Map(listRoles(db).map((role) => [role.id, role]));
}

/**
 * 预分组视图（成员顺序即 team.roles 顺序，不排序；lifecycle 为生效值，lifecycleOverride 为覆盖值）。
 * M16 / D71：团队约定全文只在 `withPrompt` 时返回——list 默认只给 `hasPrompt` 布尔
 * （工具结果进模型上下文，N 个分组 × 4000 字符是固定开销）；create/update/duplicate 回执
 * 与 `list + includePrompt:true` 才带全文。REST `GET /teams` 不受影响，恒返回全文。
 */
function teamView(team: Team, roles: Map<string, Role>, withPrompt: boolean): Record<string, unknown> {
  const members = team.roles.map((entry) => ({
    id: entry.roleId,
    name: entry.name,
    color: entry.color,
    enabled: roles.get(entry.roleId)?.enabled ?? false,
    lifecycle: entry.lifecycle,
    lifecycleOverride: entry.lifecycleOverride,
  }));
  const view: Record<string, unknown> = {
    id: team.id,
    name: team.name,
    description: team.description,
    hasPrompt: team.prompt !== '',
    // M26 / D82：流程声明——list 默认只给布尔值（省上下文），withPrompt 时给全文
    hasFlow: team.flowTemplate !== null,
    memberCount: members.length,
    members,
  };
  if (withPrompt) {
    view.prompt = team.prompt;
    view.flowTemplate = team.flowTemplate;
  }
  return view;
}

/** 删角色回执的级联影响：team id → team name（团队仍存在，删角色不删分组） */
function teamNamesOf(db: SqlWriter, ids: readonly string[]): string[] {
  const names = new Map(listTeams(db).map((team) => [team.id, team.name]));
  return ids.map((id) => names.get(id) ?? id);
}

/**
 * 角色 id → 所在预分组名（D28）：**单次 join 查询**覆盖全部角色，`list` 不做 N+1。
 * 预分组顺序与 `listTeams` 同口径（创建顺序）；同一角色在多个分组里按此顺序排列。
 */
function teamNamesByRole(db: SqlWriter): Map<string, string[]> {
  const rows = db
    .prepare(
      `SELECT m.role_id AS role_id, t.name AS name
       FROM team_members m JOIN teams t ON t.id = m.team_id
       ORDER BY t.created_at ASC, t.id ASC`,
    )
    .all() as Array<{ role_id: string; name: string }>;
  const names = new Map<string, string[]>();
  for (const row of rows) {
    const list = names.get(row.role_id);
    if (list === undefined) names.set(row.role_id, [row.name]);
    else list.push(row.name);
  }
  return names;
}

/** 字段比较：数组按元素逐个比（order 也算改动），对象按结构比（M26 的 flowTemplate），其余按值比 */
function sameFieldValue(before: unknown, after: unknown): boolean {
  if (Array.isArray(before) && Array.isArray(after)) {
    return before.length === after.length && before.every((value, index) => value === after[index]);
  }
  const beforeObject = before !== null && typeof before === 'object';
  const afterObject = after !== null && typeof after === 'object';
  if (beforeObject || afterObject) return JSON.stringify(before) === JSON.stringify(after);
  return before === after;
}

/** update 回执的 changed：只统计补丁里出现的字段，且值确实变了（空数组=补丁与库中原值相同） */
function changedFields(
  before: Readonly<Record<string, unknown>>,
  after: Readonly<Record<string, unknown>>,
  patch: Readonly<Record<string, unknown>>,
): string[] {
  return Object.keys(patch).filter((field) => !sameFieldValue(before[field], after[field]));
}

/** 角色 update 的前后比较投影（键 = 工具输入字段名） */
function roleFields(role: Role): Record<string, unknown> {
  return {
    name: role.name,
    description: role.description,
    prompt: role.prompt,
    provider: role.provider,
    model: role.model,
    reasoningEffort: role.reasoningEffort,
    color: role.color,
    avatar: role.avatar,
    sort: role.sort,
    enabled: role.enabled,
    agentPreset: role.agentPreset,
  };
}

/** 预分组 update 的前后比较投影（roleIds 顺序即成员顺序，顺序变化算改动） */
function teamFields(team: Team): Record<string, unknown> {
  return {
    name: team.name,
    description: team.description,
    prompt: team.prompt,
    // M26 / D82：流程声明也参与 `changed` 判定（对象由 sameFieldValue 做结构比较）
    flowTemplate: team.flowTemplate,
    roleIds: team.roles.map((entry) => entry.roleId),
  };
}

/**
 * 成员行差异（M13，F1 收尾）：
 * - `sequence`：roleId+override **序列逐位比较**（含仅重排顺序——sort 确实变了）；
 * - `set`：集合比较（忽略顺序），只看成员集合或任一覆盖值是否变化。
 * `members` 路径用 sequence（重排也是实际改动）；`roleIds` 路径重排已由 `roleIds` 自身表达，
 * 用 set 只补报「成员集合/覆盖」变化，避免重复。
 */
function memberRowDiff(before: Team, after: Team): { sequence: boolean; set: boolean } {
  const sequence =
    before.roles.length !== after.roles.length ||
    before.roles.some((entry, index) => {
      const other = after.roles[index]!;
      return entry.roleId !== other.roleId || entry.lifecycleOverride !== other.lifecycleOverride;
    });
  if (sequence) {
    // 序列变了再判集合是否也变了（集合差 = 成员增删或逐 roleId 覆盖值不同）
    const beforeOverrides = new Map(before.roles.map((entry) => [entry.roleId, entry.lifecycleOverride]));
    const afterOverrides = new Map(after.roles.map((entry) => [entry.roleId, entry.lifecycleOverride]));
    if (beforeOverrides.size !== afterOverrides.size) return { sequence, set: true };
    for (const [roleId, override] of beforeOverrides) {
      if (afterOverrides.get(roleId) !== override) return { sequence, set: true };
    }
    return { sequence, set: false }; // 仅顺序变化
  }
  return { sequence, set: false };
}

function roleTool(deps: ConfigToolsDeps): ConfigToolDefinition {
  return {
    name: 'teamagents_role',
    description:
      '管理角色库（新建/修改/删除/查看/复制角色）。角色=成员的职责提示词与默认模型；可绑定 Agent preset（该 preset 的 persona/工具/技能集，空=继承 Lead 组合）；删除会从所有预分组移除。用法：action 选 list/create/update/delete/duplicate；update/delete/duplicate 传 id，delete 还要 confirm: true。duplicate 以源角色为模板逐字段复制（除 id/name/创建时间），省略 name 时自动叫 `<原名>-副本`。',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: [...ACTIONS], description: ACTION_DESCRIPTION },
        id: {
          type: 'string',
          description: '角色 id（role-<uuid>）；update/delete/duplicate 必填，用 action:list 取（name 不是 id）',
        },
        name: {
          type: 'string',
          description:
            '角色名（create 必填；duplicate 可选）：不区分大小写唯一、不能含任何空白字符（@ 提及按空白切段）；duplicate 省略时自动 `<原名>-副本`（被占用则 -副本2…），显式给出时重名会拒绝而不是改名',
        },
        description: { type: 'string', description: '一句话身份描述（谁/负责什么，展示用）' },
        prompt: { type: 'string', description: '职责提示词全文（成员被拉起时作为其职责段；可省略）' },
        provider: {
          type: 'string',
          description: '默认模型 provider；空串 = 跟随 Lead。与 model 分开传，不要把返回的 model 合成串塞回来',
        },
        model: { type: 'string', description: '默认模型 id（不含 provider）；空串 = 跟随 Lead。注意返回的 model 是展示用合成串，不要塞回来' },
        reasoningEffort: { type: 'string', description: '默认推理强度 id；空串 = 跟随 Lead' },
        color: { type: 'string', enum: [...ROLE_COLORS], description: '头像/气泡颜色 token（省略用缺省 blue）' },
        avatar: {
          type: 'string',
          enum: [...ROLE_AVATARS, ''],
          description:
            '内置卡通头像 id（用角色 color token 染色）；空串 = 自动（客户端按角色名稳定散列取一个头像）；省略 = 创建时自动、更新时不改',
        },
        sort: { type: 'integer', description: '列表排序值（小的在前，缺省 0）' },
        enabled: { type: 'boolean', description: '停用后不出现在选择器、不能编入新房间（已开启房间不受影响）' },
        agentPreset: {
          type: 'string',
          description:
            'Agent preset id（该 preset 的 persona/工具/技能集；角色专属技能与工具走 preset 作用域）；空串或省略 = 继承 Lead 组合。可用值见 GET /teamagents/presets',
        },
        includePrompt: { type: 'boolean', description: 'list 时是否返回每个角色的 prompt 全文（缺省 false：prompt 通常很长）' },
        confirm: { type: 'boolean', description: '删除确认：delete 必须为 true，否则拒绝且不删除' },
      },
      required: ['action'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          roles: { type: 'array', items: ROLE_VIEW_SCHEMA },
          role: {
            oneOf: [ROLE_VIEW_SCHEMA, IDENTITY_SCHEMA],
            description: '写回执：create/update/duplicate 为角色视图；delete 为被删角色的 { id, name }',
          },
          deleted: { type: 'boolean' },
          removedFromTeams: { type: 'array', items: { type: 'string' }, description: '被级联移除该角色的预分组名' },
          changed: {
            type: 'array',
            items: { type: 'string' },
            description: 'update 时实际改动的字段名（只统计补丁里出现的字段；角色没有成员维度，不会出现 members）；空数组 = 补丁值与库中原值相同（无实际改动）',
          },
        },
        required: ['ok'],
        additionalProperties: false,
      },
      render: (_args, value) => textResult(value),
    },
    async execute(args, exec) {
      rejectRoomMemberCaller(deps, exec); // D26：when 窗口期兜底
      const input = argsOf(args);
      const action = actionOf(deps, input);
      const id = requiredIdOf(deps, input, action, 'role');
      const db = openOrExplain(deps);
      try {
        if (action === 'list') {
          const includePrompt = input.includePrompt === true;
          const teamsByRole = teamNamesByRole(db); // 单次查询（D28，不做 N+1）
          return jsonSafe({
            ok: true,
            roles: listRoles(db).map((role) => roleView(role, includePrompt, teamsByRole.get(role.id) ?? [])),
          });
        }
        if (action === 'create') {
          const role = createRole(db, pickFields(input, ROLE_INPUT_FIELDS), deps.gen);
          return jsonSafe({ ok: true, role: roleView(role, true, []) });
        }
        if (action === 'duplicate') {
          // M15 / §25.3：与 REST POST /teamagents/roles/duplicate 共用服务层同一实现（不绕 HTTP）
          const parsed = readDuplicateInput(duplicateBodyOf(input, id), 'role');
          const role = duplicateRole(db, parsed, deps.gen);
          if (role === undefined) throwNotFound(deps, db, 'role', id);
          // 新角色不在任何预分组里（复制不继承源角色的入组引用）
          return jsonSafe({ ok: true, role: roleView(role, true, []) });
        }
        if (action === 'update') {
          const before = getRole(db, id);
          if (before === undefined) throwNotFound(deps, db, 'role', id);
          const patch = pickFields(input, ROLE_INPUT_FIELDS);
          const role = updateRole(db, id, patch, deps.gen);
          if (role === undefined) throwNotFound(deps, db, 'role', id);
          return jsonSafe({
            ok: true,
            role: roleView(role, true, teamNamesByRole(db).get(role.id) ?? []),
            changed: changedFields(roleFields(before), roleFields(role), patch),
          });
        }
        if (input.confirm !== true) rejectRoleDelete(deps, db, id);
        const role = getRole(db, id);
        if (role === undefined) throwNotFound(deps, db, 'role', id);
        const result = deleteRole(db, id);
        if (result === undefined) throwNotFound(deps, db, 'role', id);
        return jsonSafe({
          ok: true,
          deleted: true,
          role: { id: role.id, name: role.name },
          removedFromTeams: teamNamesOf(db, result.removedFromTeams),
        });
      } catch (error) {
        adaptConfigError(deps, error, db);
      }
    },
  };
}

function teamTool(deps: ConfigToolsDeps): ConfigToolDefinition {
  return {
    name: 'teamagents_team',
    description:
      '管理预分组（新建/修改/删除/查看/复制）。预分组=开房时选用的角色阵容，成员顺序即群内顺序。可带分组级团队约定（prompt：≤4000 字符，开房时快照进房间、注入 Lead 与每个成员的章程；空=不注入，改它不影响已开启房间）。list 默认只给 hasPrompt（省上下文），要读约定全文加 includePrompt:true；create/update/duplicate 回执恒带全文。成员可逐人设置会话策略（members[].lifecycle：省略或 "" = 常驻（缺省），task = 单任务（本轮任务内复用同一子会话，本轮结束退场），resident = 常驻（跨轮复用））。用法：action 选 list/create/update/delete/duplicate；update/delete/duplicate 传 id，delete 还要 confirm: true。duplicate 复制说明、团队约定、成员顺序与逐成员会话策略覆盖，不碰既有房间（快照语义不变）。',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: [...ACTIONS], description: ACTION_DESCRIPTION },
        id: {
          type: 'string',
          description: '预分组 id（team-<uuid>）；update/delete/duplicate 必填，用 action:list 取（name 不是 id）',
        },
        name: {
          type: 'string',
          description:
            '预分组名（create 必填；duplicate 可选；可含空格、可重名）：duplicate 省略时自动 `<原名>-副本`（被占用则 -副本2…）；显式给出时按该名创建（允许与既有分组重名，与 create 对齐）',
        },
        description: { type: 'string', description: '预分组说明（可选，展示用）' },
        prompt: {
          type: 'string',
          description:
            '团队约定（分组级，可选，≤4000 字符）：整条流程的公共约定（每轮流程/交接规矩/产物落点/术语与门禁口径），开房时快照进房间并注入 Lead 与**每个成员**的章程；空串 = 无约定（零注入）；创建时省略 = 空约定，更新时省略 = 不改（传 "" 清空）。改它不影响已开启房间（要生效需重开房间）',
        },
        flowTemplate: {
          oneOf: [
            {
              type: 'object',
              properties: {
                roles: {
                  type: 'array',
                  items: { type: 'string' },
                  description: '循环内可被派发的角色名（1–8 个、不重复、不含空白；顺序无意义）',
                },
                requireReview: { type: 'boolean', description: '进入循环前是否必须有任务规划签发的方案审阅批准（缺省 false）' },
              },
              required: ['roles'],
              additionalProperties: false,
            },
            { type: 'null' },
          ],
          description:
            '开发循环声明（M26）：只声明「哪些角色在循环里」，不声明阶段顺序；开房时快照进房间，循环内 Lead 只能派这些角色（+ 常驻角色），出循环重置。null / 省略（更新时）= 无流程 / 不改；改它不影响已开启房间',
        },
        roleIds: {
          type: 'array',
          items: { type: 'string' },
          description:
            '成员角色 id 的**有序**数组（顺序即群内成员顺序，不要排序）；只做选择/排序，**不改变已有会话策略**（保留成员的既有覆盖，被移除角色的覆盖随之丢弃）；update 传了就全量替换。需要设置/清空会话策略请改用 members。先 action:list 查有效 id',
        },
        members: {
          type: 'array',
          description:
            '成员数组（与 roleIds 二选一，不能同时给）：每项 { roleId, lifecycle? }；lifecycle 省略或 "" = 常驻（缺省），task = 单任务（本轮任务内复用会话，本轮结束退场），resident = 常驻（跨轮复用）。数组顺序即群内成员顺序',
          items: {
            type: 'object',
            properties: {
              roleId: { type: 'string', description: '角色 id（role-<uuid>）；先 action:list 查有效 id' },
              lifecycle: {
                type: 'string',
                enum: ['', 'resident', 'task'],
                description: '该成员在本分组里的会话策略："" 或省略 = 常驻（缺省）；task = 单任务（本轮任务内复用同一子会话，本轮结束退场）；resident = 常驻（跨轮复用）',
              },
            },
            required: ['roleId'],
            additionalProperties: false,
          },
        },
        includePrompt: {
          type: 'boolean',
          description:
            'list 时是否返回每个分组的团队约定与流程声明全文（缺省 false：只给 hasPrompt / hasFlow 布尔值，省上下文；要读原文时传 true）。create/update/duplicate 回执不受此开关影响，恒带全文',
        },
        confirm: { type: 'boolean', description: '删除确认：delete 必须为 true，否则拒绝且不删除' },
      },
      required: ['action'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          teams: { type: 'array', items: TEAM_VIEW_SCHEMA },
          team: {
            oneOf: [TEAM_VIEW_SCHEMA, IDENTITY_SCHEMA],
            description: '写回执：create/update/duplicate 为预分组视图；delete 为被删分组的 { id, name }',
          },
          deleted: { type: 'boolean' },
          changed: {
            type: 'array',
            items: { type: 'string' },
            description:
              'update 时实际改动的字段名；成员集合/顺序/会话策略（lifecycle override）有实际差异时也会报 members（members 路径含仅重排顺序；roleIds 路径重排由 roleIds 自身表达、成员增删或覆盖变化才补报 members）；prompt（团队约定）有实际差异时同样报出；空数组 = 无实际改动',
          },
        },
        required: ['ok'],
        additionalProperties: false,
      },
      render: (_args, value) => textResult(value),
    },
    async execute(args, exec) {
      rejectRoomMemberCaller(deps, exec); // D26：when 窗口期兜底
      const input = argsOf(args);
      const action = actionOf(deps, input);
      const id = requiredIdOf(deps, input, action, 'team');
      const db = openOrExplain(deps);
      try {
        if (action === 'list') {
          const roles = roleIndex(db);
          // M16 / D71：默认只给 hasPrompt（省上下文）；includePrompt:true 才逐条带全文
          const withPrompt = input.includePrompt === true;
          return jsonSafe({ ok: true, teams: listTeams(db).map((team) => teamView(team, roles, withPrompt)) });
        }
        if (action === 'create') {
          const team = createTeam(db, pickFields(input, TEAM_INPUT_FIELDS), deps.gen);
          return jsonSafe({ ok: true, team: teamView(team, roleIndex(db), true) });
        }
        if (action === 'duplicate') {
          // M15 / §25.3：与 REST POST /teamagents/teams/duplicate 共用服务层同一实现（不绕 HTTP）
          const parsed = readDuplicateInput(duplicateBodyOf(input, id), 'team');
          const team = duplicateTeam(db, parsed, deps.gen);
          if (team === undefined) throwNotFound(deps, db, 'team', id);
          return jsonSafe({ ok: true, team: teamView(team, roleIndex(db), true) });
        }
        if (action === 'update') {
          const before = getTeam(db, id);
          if (before === undefined) throwNotFound(deps, db, 'team', id);
          const patch = pickFields(input, TEAM_INPUT_FIELDS);
          const team = updateTeam(db, id, patch, deps.gen);
          if (team === undefined) throwNotFound(deps, db, 'team', id);
          // changed 按**实际差异**报：字段名取补丁里真实变化的键；成员行差异时补一条 `members`。
          // - `members` 路径按**有序**比较：仅重排顺序（sort 变了）也报 members；
          // - `roleIds` 路径只在成员集合/任一覆盖值变化时补报（重排已由 `roleIds` 自身表达）。
          const changed = changedFields(teamFields(before), teamFields(team), patch);
          const rows = memberRowDiff(before, team);
          const memberRowsDiffer = Object.hasOwn(patch, 'members') ? rows.sequence : rows.set;
          if (memberRowsDiffer && !changed.includes('members')) changed.push('members');
          return jsonSafe({
            ok: true,
            team: teamView(team, roleIndex(db), true),
            changed,
          });
        }
        if (input.confirm !== true) rejectTeamDelete(deps, db, id);
        const team = getTeam(db, id);
        if (team === undefined) throwNotFound(deps, db, 'team', id);
        if (!deleteTeam(db, id)) throwNotFound(deps, db, 'team', id);
        return jsonSafe({ ok: true, deleted: true, team: { id: team.id, name: team.name } });
      } catch (error) {
        adaptConfigError(deps, error, db);
      }
    },
  };
}
