// 角色 / 预分组的复制（M15 / 设计 §25，D69–D70）：以既有实体为模板**立即创建**新实体。
//
// 纪律：
// - 只写目标实体自己的行（角色 1 行；分组 1 行 + N 成员行），是创建语义的单事务（分组复用
//   db.ts 的 createTeam，建组+成员同一事务；角色单行插入本就原子）。**不碰任何既有引用**
//   （rooms / room_members / room_tasks / room_messages 零写入），也不产生任何房间数据——
//   复制体是普通新实体，编辑/删除/入组/开房与既有语义完全一致。
// - 复用 db.ts 的 `createRole` / `createTeam`：字段校验、成员存在性检查、写库形状与既有
//   create 完全同一条实现，不新增第二条写路径（M7 纪律：REST 与工具共用本服务层，不经 HTTP）。
// - 名字规则（§25.2，M15 裁决 R1）：省略 `name` → `<原名>-副本`，被占用（不区分大小写）→
//   `-副本2`、`-副本3`…；显式 `name` 按该实体既有校验（角色名禁任何空白、分组名仅需非空）后
//   **照办、不静默改名**——角色重名由 roles.name NOCASE UNIQUE 在 DB 层拒绝（三段式），
//   分组名本来就不唯一（create/update 都允许重名），复制态与常规 create 对齐：显式重名允许。
// - 并发健壮性（修复轮 1 / Small fix）：角色自动名是「读占用 → 取名 → 插入」两步，多进程同时
//   复制可能选中同一候选；自动名撞 `roles.name` 唯一约束时换下一个后缀重试（≤3 次），耗尽按
//   三段式报错并引导手动指定 name；显式 name 不重试（仍按既有三段式拒绝）。
//   分组名无唯一约束，自动名无需重试（最坏两张同名卡片，符合分组名语义）。
import {
  DuplicateRoleNameError,
  createRole,
  createTeam,
  getRole,
  getTeam,
  type FlowGraph,
  type IdGen,
  type Role,
  type SqlWriter,
  type Team,
} from './db.js';
import { FieldValidationError, type DuplicateInput } from './validation.js';

/** 副本名后缀（§25.2：角色名不允许任何空白，所以后缀用连字符） */
const COPY_SUFFIX = '-副本';

/**
 * 自动名并发竞态的重试上限（修复轮 1，Small fix）：自动名是「读占用 → 取名 → 插入」两步，
 * 多进程/多连接同时复制可能同时选中同一候选；第二个插入会撞 `roles.name` NOCASE UNIQUE。
 * 自动名路径撞唯一约束时换下一个后缀重试，最多重试 3 次（合计最多 4 次插入尝试）。
 */
const AUTO_NAME_RETRIES = 3;

/**
 * 角色名唯一约束冲突判定：两种形态都算「同名被并发抢占」——
 * - `DuplicateRoleNameError`：`createRole` 的前置占用检查撞上（并发赢家在同一两步窗口内提交）；
 * - SQLite `UNIQUE constraint failed: roles.name`：前置检查通过后、INSERT 前被抢占（node:sqlite
 *   的报错原文，`code=ERR_SQLITE_ERROR` / `errcode=2067`，这里按 message 精确到列名匹配）。
 * 其它错误（库故障等）一律原样上抛，不吞。
 */
function isRoleNameConflict(error: unknown): boolean {
  if (error instanceof DuplicateRoleNameError) return true;
  const message = error instanceof Error ? error.message : String(error);
  return /UNIQUE constraint failed: roles\.name/i.test(message);
}

/**
 * 自动名连续撞名耗尽重试后的三段式错误（修复轮 1）：复用既有 `FieldValidationError` 映射
 * （REST → 400 三段式、工具 → 三段式 message），不新增错误类/映射代码。
 */
function copyNameExhausted(sourceName: string, candidate: string): FieldValidationError {
  return new FieldValidationError({
    field: 'name',
    summary: `自动生成的副本名重试 ${AUTO_NAME_RETRIES} 次仍与并发创建的角色重名（源角色「${sourceName}」，最后尝试「${candidate}」）`,
    hint: '这是并发复制的极端竞态，本次没有创建任何角色。请手动指定 name 再试一次（例如 {"action":"duplicate","id":"<源角色 id>","name":"<你想要的副本名>"}），或稍后重试。',
  });
}

/**
 * 流程图深拷贝 + 节点/边 id 重生（v1.14 / §2.4「复制组：graph 深拷贝 + 新 id」）。
 * id 只要求图内唯一：按数组序号重发 `n_<i>` / `e_<i>`（确定性，便于测试断言），
 * 边的 from/to 同步映射到新节点 id；roles/position 逐项拷贝，不共享可变引用。
 */
export function duplicateFlowGraph(graph: FlowGraph): FlowGraph {
  const nodeIds = new Map<string, string>();
  const nodes = graph.nodes.map((node, index) => {
    const id = `n_${index + 1}`;
    nodeIds.set(node.id, id);
    return {
      id,
      type: node.type,
      title: node.title,
      prompt: node.prompt,
      roles: node.roles.map((role) => ({ roleId: role.roleId, keepSession: role.keepSession })),
      position: { x: node.position.x, y: node.position.y },
    };
  });
  const edges = graph.edges.map((edge, index) => ({
    id: `e_${index + 1}`,
    from: nodeIds.get(edge.from) ?? edge.from,
    to: nodeIds.get(edge.to) ?? edge.to,
    branchKey: edge.branchKey,
    ...(edge.label === undefined ? {} : { label: edge.label }),
    ...(edge.description === undefined ? {} : { description: edge.description }),
    ...(edge.isDefault === undefined ? {} : { isDefault: edge.isDefault }),
  }));
  return { nodes, edges };
}

/** 角色名占用判定：roles.name 是 `COLLATE NOCASE UNIQUE`，`=` 比较自带大小写折叠 */
function roleNameTaken(db: SqlWriter, name: string): boolean {
  return db.prepare('SELECT 1 AS taken FROM roles WHERE name = ?').get(name) !== undefined;
}

/**
 * 分组名占用判定：teams.name 在数据层允许重名（无唯一约束），自动名路径按 NOCASE 比较——
 * 目的不是加约束，而是让 `<原名>-副本` 不撞上既有卡片（§25.1 要避免的正是不好辨识）。
 * **只用于自动名递增**：显式 name 不查重（裁决 R1：分组名本就不唯一，复制态与常规 create 对齐）。
 */
function teamNameTaken(db: SqlWriter, name: string): boolean {
  return db.prepare('SELECT 1 AS taken FROM teams WHERE name = ? COLLATE NOCASE').get(name) !== undefined;
}

/** 下一个可用副本名：`<原名>-副本`，被占用则 `-副本2`、`-副本3`…（§25.2） */
function nextCopyName(base: string, taken: (candidate: string) => boolean): string {
  let candidate = `${base}${COPY_SUFFIX}`;
  for (let n = 2; taken(candidate); n += 1) candidate = `${base}${COPY_SUFFIX}${n}`;
  return candidate;
}

/**
 * 角色复制体的字段投影：除 `id` / `name` / 创建时间外**逐字段照抄**（§25.1）——
 * description / prompt / provider / model / reasoningEffort / color / avatar / sort /
 * enabled / agentPreset。空串、`0`、`false` 都原样保留，不做「补默认」。
 * （M24 / D80：角色不再有生命周期字段，会话策略只在分组里设置。）
 */
function roleFieldsOf(role: Role): Record<string, unknown> {
  return {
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

/**
 * 复制角色（§25.1 / §25.3）：读源角色 → 逐字段照抄 + 新 id / 新名字 / 新时间戳。
 * 自动名路径对「并发抢注同一候选」做有限重试（修复轮 1）；显式 name 不重试、不静默改名。
 * @param input - 已由 validation.readDuplicateInput 归一：`{ sourceId, name? }`。
 * @returns 新角色；`sourceId` 不存在时 undefined（REST 转 404，工具转「未找到角色」三段式）。
 * @throws DuplicateRoleNameError 显式 name 与既有角色重名（roles.name NOCASE UNIQUE；不静默改名）。
 * @throws FieldValidationError 自动名连续重试耗尽（并发极端竞态；hint 引导手动指定 name）。
 */
export function duplicateRole(db: SqlWriter, input: DuplicateInput, gen: IdGen): Role | undefined {
  const source = getRole(db, input.sourceId);
  if (source === undefined) return undefined;
  // 显式 name：照办；重名由 createRole 的 roles.name NOCASE UNIQUE 拒绝（不重试、不静默改名）
  if (input.name !== undefined) return createRole(db, { ...roleFieldsOf(source), name: input.name }, gen);
  // 自动名：「读占用 → 取名 → 插入」两步之间存在并发窗口——撞唯一约束就换下一个后缀重试
  let candidate = '';
  for (let attempt = 0; attempt <= AUTO_NAME_RETRIES; attempt += 1) {
    candidate = nextCopyName(source.name, (name) => roleNameTaken(db, name));
    try {
      return createRole(db, { ...roleFieldsOf(source), name: candidate }, gen);
    } catch (error) {
      if (!isRoleNameConflict(error)) throw error; // 库故障等非竞态错误原样上抛
    }
  }
  throw copyNameExhausted(source.name, candidate);
}

/**
 * 复制预分组（§25.1 / §25.3）：复制 description + **团队约定 `prompt`（M16 / D71）** +
 * **成员顺序**（plain 的 roleIds / flow 的图）；新 id / 新名字，建组 + N 成员行同一事务。
 * v1.14（M28 / §2.4）：flow 组的 `graph` 深拷贝 + 节点/边 id 重新生成（`duplicateFlowGraph`），
 * 名册由 createTeam 按新图重新推导。
 * 自动名不重试：分组名没有唯一约束（`teams.name` 允许重名），并发自动名最坏只是两张同名卡片，
 * 不会撞唯一约束（与角色不同）。
 * @param input - 已由 validation.readDuplicateInput 归一：`{ sourceId, name? }`。
 * @returns 新分组；`sourceId` 不存在时 undefined（REST 转 404，工具转「未找到预分组」三段式）。
 */
export function duplicateTeam(db: SqlWriter, input: DuplicateInput, gen: IdGen): Team | undefined {
  const source = getTeam(db, input.sourceId);
  if (source === undefined) return undefined;
  // 显式 name 只走既有校验（readDuplicateInput 已做：非空、允许空白）后照办；分组名不唯一，
  // 复制态与常规 create/update 对齐（裁决 R1）——自动名仍靠 -副本 递增避免无意识重名。
  const name = input.name ?? nextCopyName(source.name, (candidate) => teamNameTaken(db, candidate));
  const graph = source.kind === 'flow' && source.graph !== null ? duplicateFlowGraph(source.graph) : null;
  return createTeam(
    db,
    {
      name,
      description: source.description,
      // M16 / D71：团队约定一并复制（faithful copy，空串也原样带过）
      prompt: source.prompt,
      // v1.14：分组二分与图一并复制（plain 组不带 graph）
      kind: source.kind,
      ...(graph === null ? {} : { graph }),
      // plain 组的名册顺序 = team.roles 顺序；flow 组由新图推导（这里不传 roleIds）
      ...(source.kind === 'flow' ? {} : { roleIds: source.roles.map((entry) => entry.roleId) }),
    },
    gen,
  );
}
