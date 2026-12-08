// M16 / D71–D72 分组级团队约定（Host 面）守门：设计 §26 + §26.6 验收逐条。
// 覆盖：
// ① 迁移 v10——只追加 `teams.prompt` / `rooms.team_prompt`（NOT NULL DEFAULT ''），且 v11（M24/D80
//    删 roles.lifecycle）之后 user_version=12、迁移记录 [1..12]；v9 库原地升级：既有数据零损失、
//    两列由 DEFAULT 回填空串、roles 不再有 lifecycle 列、重开幂等；
// ② 校验——create 缺省 ''、null/纯空白归一 ''、trim 后 ≤4000（边界 4000 过 / 4001 三段式拒绝）、
//    非字符串拒绝；update 省略 = 不改、null = 置空；
// ③ 存储与读回——getTeam/listTeams 带 prompt，update 落库；duplicateTeam 一并复制（faithful copy）；
// ④ enable 快照（D3）——按 teamId 开启复制 teams.prompt、手选 roleIds 为 ''、改分组不影响已开启房间；
//    LeadRoom / DispatchRoom 都带 teamPrompt；
// ⑤ 章程注入（D72）——Lead 章程在「派发协议」前、成员章程在「职责章程」后各一段
//    「团队约定（分组级 · Host 注入）：」+ 正文；**空串时与 M16 前逐字一致（金字符串断言）**；
// ⑥ 工具面——`teamagents_team` create/update/list 的 prompt 往返、input/output schema 声明、
//    `changed` 含 prompt（M16 审查修订：list 默认只给 hasPrompt、includePrompt 才给全文）；
// ⑦ 流水线边界（D72）——阶段简报 fresh/sticky 两条源文本都不重复注入约定，约定只在成员章程里。
// 纯逻辑直测：内存 node:sqlite（v9→v11 升级用临时文件 + 手工 apply 前 9 段迁移），不碰 TEAMAGENTS_HOME。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { renderLeadCharter, renderMemberCharter } from '../../plugins/teamagents/src/charter.js';
import { registerConfigTools, type ConfigToolsDeps } from '../../plugins/teamagents/src/config-tools.js';
import {
  MIGRATIONS,
  createRole,
  createTeam,
  getRole,
  getTeam,
  listTeams,
  migrateSchema,
  updateTeam,
  type IdGen,
} from '../../plugins/teamagents/src/db.js';
import { duplicateTeam } from '../../plugins/teamagents/src/duplicate.js';
import { buildStageBriefing } from '../../plugins/teamagents/src/pipeline.js';
import type { RoomTask } from '../../plugins/teamagents/src/pipeline-tasks.js';
import {
  enableRoom,
  getRoomState,
  loadDispatchRoom,
  loadLeadRoom,
  type LeadRoom,
  type RoomEnableDeps,
  type RoomMemberSnapshot,
} from '../../plugins/teamagents/src/rooms.js';
import { NodeSqliteDb } from '../../plugins/teamagents/src/sqlite.js';
import {
  FieldValidationError,
  TEAM_PROMPT_MAX,
  type PipelineDefinition,
} from '../../plugins/teamagents/src/validation.js';

function openMemoryDb(): NodeSqliteDb {
  const db = new NodeSqliteDb(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  migrateSchema(db);
  return db;
}

/** 确定性 id/时钟：按调用序号生成，断言可复现 */
function makeIdGen(): IdGen {
  let n = 0;
  let tick = 0;
  return {
    roleId: () => `role-m16-${(n += 1)}`,
    teamId: () => `team-m16-${(n += 1)}`,
    now: () => `2026-12-03T00:00:00.${String((tick += 1)).padStart(4, '0')}Z`,
  };
}

/** 迁移记录版本号（升序） */
function migrationVersions(db: NodeSqliteDb): number[] {
  return (db.prepare('SELECT version FROM ta_migrations ORDER BY version ASC').all() as Array<{ version: number }>).map(
    (row) => row.version,
  );
}

/** 列体检：name / notnull / dflt_value（PRAGMA table_info） */
function columnInfo(db: NodeSqliteDb, table: string, column: string): { notnull: number; dflt_value: string | null } | undefined {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string; notnull: number; dflt_value: string | null }>;
  const found = columns.find((entry) => entry.name === column);
  return found === undefined ? undefined : { notnull: found.notnull, dflt_value: found.dflt_value };
}

let tmp: string;

beforeAll(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'teamagents-team-prompt-'));
});

afterAll(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

/** 造一个只到 v9 的库（M14 时代）：手工 apply 前 9 段迁移 + 角色/分组/成员/房间各一条，模拟升级现场 */
function seedV9Database(file: string): void {
  const raw = new DatabaseSync(file);
  raw.exec('PRAGMA foreign_keys = ON');
  for (const migration of MIGRATIONS.slice(0, 9)) raw.exec(migration);
  for (const version of [1, 2, 3, 4, 5, 6, 7, 8, 9]) {
    raw.prepare('INSERT INTO ta_migrations (version, applied_at) VALUES (?, ?)').run(version, '2026-12-03T00:00:00.0000Z');
  }
  raw
    .prepare(
      'INSERT INTO roles (id, name, description, prompt, provider, model, reasoning_effort, color, sort, enabled, created_at, updated_at, lifecycle, agent_preset, avatar) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .run('role-old-dev', 'OldDev', '老成员', '旧职责', '', '', '', 'blue', 0, 1, '2026-12-03T00:00:00.0001Z', '2026-12-03T00:00:00.0001Z', 'resident', '', '');
  raw.prepare('INSERT INTO teams (id, name, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(
    'team-old',
    '老分组',
    '升级前建的组',
    '2026-12-03T00:00:00.0002Z',
    '2026-12-03T00:00:00.0002Z',
  );
  // v9 的 team_members 已有 lifecycle 列（v8 加的）
  raw.prepare('INSERT INTO team_members (team_id, role_id, sort, lifecycle) VALUES (?, ?, ?, ?)').run('team-old', 'role-old-dev', 0, '');
  // v9 的 rooms 已有 pipeline / pipeline_status（v7），还没有 team_prompt（v10 才加）
  raw
    .prepare(
      "INSERT INTO rooms (id, team_id, team_name, status, enabled_at, last_activity, scratch_dir) VALUES ('room-old', 'team-old', '老分组', 'active', '2026-12-03T00:00:00.0003Z', '2026-12-03T00:00:00.0003Z', NULL)",
    )
    .run();
  const snapshot = JSON.stringify({
    name: 'OldDev',
    description: '老成员',
    prompt: '旧职责',
    provider: '',
    model: '',
    reasoningEffort: '',
    color: 'blue',
    avatar: '',
    lifecycle: 'resident',
    agentPreset: '',
  });
  raw
    .prepare(
      'INSERT INTO room_members (room_id, role_id, snapshot, member_status, dispatch_count, write_scopes) VALUES (?, ?, ?, ?, ?, ?)',
    )
    .run('room-old', 'role-old-dev', snapshot, 'idle', 2, '[]');
  raw.exec('PRAGMA user_version = 9');
  raw.close();
}

describe('迁移 v10（M16：teams.prompt + rooms.team_prompt，只追加）', () => {
  it('MIGRATIONS 追加到 12 段；新库 user_version=12、迁移记录 [1..12]；两列 NOT NULL DEFAULT 空串', () => {
    expect(MIGRATIONS).toHaveLength(12);
    const db = openMemoryDb();
    expect(db.userVersion()).toBe(12);
    expect(migrationVersions(db)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(columnInfo(db, 'teams', 'prompt')).toEqual({ notnull: 1, dflt_value: "''" });
    expect(columnInfo(db, 'rooms', 'team_prompt')).toEqual({ notnull: 1, dflt_value: "''" });
    db.close();
  });

  it('v9 库升级到 v12：既有分组/房间/成员全保留，两列由 DEFAULT 回填空串（无回填）、roles 无 lifecycle 列、重开幂等', () => {
    const file = path.join(tmp, 'v9-upgrade.db');
    seedV9Database(file);

    const db = new NodeSqliteDb(file);
    migrateSchema(db);
    expect(db.userVersion()).toBe(12);
    expect(migrationVersions(db)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]); // v10–v12 各只追加一条记录

    // 旧分组行原样保留，prompt 由 DEFAULT 回填 ''
    const team = getTeam(db, 'team-old')!;
    expect(team).toMatchObject({ name: '老分组', description: '升级前建的组', prompt: '' });
    expect(team.roles.map((entry) => entry.roleId)).toEqual(['role-old-dev']);
    expect(listTeams(db).find((entry) => entry.id === 'team-old')).toEqual(team);

    // 旧房间行原样保留，team_prompt 由 DEFAULT 回填 ''（章程零注入的前提）
    const room = loadLeadRoom(db, 'room-old')!;
    expect(room.teamPrompt).toBe('');
    expect(room.teamName).toBe('老分组');
    expect(room.members.map((entry) => entry.name)).toEqual(['OldDev']);
    expect(loadDispatchRoom(db, 'room-old')?.teamPrompt).toBe('');
    const rawRoom = db.prepare('SELECT team_prompt FROM rooms WHERE id = ?').get('room-old') as { team_prompt: string };
    expect(rawRoom.team_prompt).toBe('');
    // v11（M24 / D80）：roles.lifecycle 已被删列——升级后角色行不再带生命周期
    const roleColumns = db.prepare('PRAGMA table_info(roles)').all() as Array<{ name: string }>;
    expect(roleColumns.map((column) => column.name)).not.toContain('lifecycle');
    expect(getRole(db, 'role-old-dev')).not.toHaveProperty('lifecycle');
    db.close();

    // 重开幂等：再次 migrate 不重复追加迁移记录、数据不丢
    const reopened = new NodeSqliteDb(file);
    migrateSchema(reopened);
    expect(reopened.userVersion()).toBe(12);
    expect(migrationVersions(reopened)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(getTeam(reopened, 'team-old')?.prompt).toBe('');
    reopened.close();
  });

  it('旧数据缺字段归一不崩：teams.prompt 脏值（人为置 NULL 以外不可能，读路径仍按字符串给）', () => {
    // NOT NULL 列保证读路径永远拿到字符串；这里锁住「v10 列永远可读、'' 不是 NULL」
    const db = openMemoryDb();
    const gen = makeIdGen();
    const role = createRole(db, { name: 'Dev' }, gen);
    const team = createTeam(db, { name: 'T', roleIds: [role.id] }, gen);
    expect(getTeam(db, team.id)?.prompt).toBe('');
    expect(getRoomState(db, 'room-none')).toEqual({ enabled: false });
    db.close();
  });
});

describe('校验（M16 / D71：trim 后 ≤4000、create 缺省空串、update 省略不改 / null 置空）', () => {
  it('create 缺省 prompt = 空串；显式文本原样落库（段内换行保留、首尾空白被削）', () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const plain = createTeam(db, { name: '无约定' }, gen);
    expect(plain.prompt).toBe('');

    const multiline = createTeam(db, { name: '有约定', prompt: '第一行\n第二行\n  缩进行' }, gen);
    expect(multiline.prompt).toBe('第一行\n第二行\n  缩进行');

    // 首尾空白削掉（上限不能被首尾空白绕过），内部换行 / 缩进保留
    const padded = createTeam(db, { name: '带空白', prompt: '\n  约定正文\n第二行  \n' }, gen);
    expect(padded.prompt).toBe('约定正文\n第二行');
    expect(getTeam(db, padded.id)?.prompt).toBe(padded.prompt);
    expect(listTeams(db).map((entry) => entry.prompt)).toEqual(['', '第一行\n第二行\n  缩进行', '约定正文\n第二行']);
    db.close();
  });

  it('null 与纯空白都归一成空串（= 无约定，章程零注入）', () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    for (const prompt of [null, '', '   ', '\n\t\r\n']) {
      const team = createTeam(db, { name: `T-${String(prompt)}`, prompt }, gen);
      expect(team.prompt).toBe('');
    }
    db.close();
  });

  it('非字符串 → FieldValidationError（field=prompt，summary/hint 非空）且不落库', () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    for (const prompt of [42, true, [], {}, ['x']]) {
      try {
        createTeam(db, { name: 'T', prompt }, gen);
        expect.unreachable('非字符串 prompt 应当被拒绝');
      } catch (error) {
        expect(error).toBeInstanceOf(FieldValidationError);
        const issue = (error as FieldValidationError).issue;
        expect(issue.field).toBe('prompt');
        expect(issue.summary).toContain('字符串');
        expect(issue.hint.length).toBeGreaterThan(0);
      }
    }
    expect(listTeams(db)).toEqual([]);
    db.close();
  });

  it('长度边界：trim 后 4000 通过、4001 三段式拒绝（summary 带实测字符数 + hint 给处置），失败不落库', () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    expect(TEAM_PROMPT_MAX).toBe(4000);

    const boundary = 'x'.repeat(4000);
    const ok = createTeam(db, { name: '边界', prompt: boundary }, gen);
    expect(ok.prompt).toHaveLength(4000);

    try {
      createTeam(db, { name: '超长', prompt: 'x'.repeat(4001) }, gen);
      expect.unreachable('4001 字符应当被拒绝');
    } catch (error) {
      expect(error).toBeInstanceOf(FieldValidationError);
      const issue = (error as FieldValidationError).issue;
      expect(issue.field).toBe('prompt');
      expect(issue.summary).toContain('超长（4001 字符 > 4000）');
      expect(issue.hint).toContain('4000');
    }
    expect(listTeams(db).map((entry) => entry.name)).toEqual(['边界']);

    // 首尾空白不计入上限：4000 正文 + 大量首尾空白仍通过（落库是 trim 后的 4000）
    const padded = createTeam(db, { name: '首尾空白', prompt: `\n${'y'.repeat(4000)}\n` }, gen);
    expect(padded.prompt).toHaveLength(4000);
    db.close();
  });

  it('update：省略 = 不改、null / 纯空白 = 置空、新文本 = 覆盖；改成员/改名不会误清约定', () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const role = createRole(db, { name: 'Dev' }, gen);
    const team = createTeam(db, { name: 'T', prompt: '原约定', roleIds: [role.id] }, gen);

    // 省略 prompt（仅改名）→ 约定保留
    const renamed = updateTeam(db, team.id, { name: 'T2' }, gen);
    expect(renamed?.prompt).toBe('原约定');

    // 省略 prompt（仅改成员）→ 约定保留
    const remembered = updateTeam(db, team.id, { roleIds: [] }, gen);
    expect(remembered?.prompt).toBe('原约定');

    // 新文本覆盖
    const replaced = updateTeam(db, team.id, { prompt: '新约定\n第二行' }, gen);
    expect(replaced?.prompt).toBe('新约定\n第二行');

    // null 置空
    const cleared = updateTeam(db, team.id, { prompt: null }, gen);
    expect(cleared?.prompt).toBe('');

    // 纯空白同样置空
    const blanked = updateTeam(db, team.id, { prompt: '原约定' }, gen);
    expect(blanked?.prompt).toBe('原约定');
    expect(updateTeam(db, team.id, { prompt: '   \n ' }, gen)?.prompt).toBe('');

    // 超限在 update 路径同样拒绝，且不改变库中值
    expect(updateTeam(db, team.id, { prompt: '原值' }, gen)?.prompt).toBe('原值');
    expect(() => updateTeam(db, team.id, { prompt: 'z'.repeat(4001) }, gen)).toThrow(FieldValidationError);
    expect(getTeam(db, team.id)?.prompt).toBe('原值');
    db.close();
  });
});

describe('存储与复制（M16 / D71：duplicateTeam 一并复制 prompt）', () => {
  it('duplicateTeam 逐个字段照抄 prompt（含多行），副本独立可改', () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const role = createRole(db, { name: 'Dev' }, gen);
    const team = createTeam(db, { name: '开发组', description: '说明', prompt: '团队约定\n- 每轮先对齐口径', roleIds: [role.id] }, gen);

    const copy = duplicateTeam(db, { sourceId: team.id }, gen)!;
    expect(copy.id).not.toBe(team.id);
    expect(copy.name).toBe('开发组-副本');
    expect(copy.description).toBe('说明');
    expect(copy.prompt).toBe('团队约定\n- 每轮先对齐口径');
    expect(copy.roles.map((entry) => entry.roleId)).toEqual([role.id]);

    // 副本独立：改副本不影响源
    updateTeam(db, copy.id, { prompt: '副本自己的约定' }, gen);
    expect(getTeam(db, team.id)?.prompt).toBe('团队约定\n- 每轮先对齐口径');
    expect(getTeam(db, copy.id)?.prompt).toBe('副本自己的约定');

    // 显式 name 的复制同样带 prompt
    const named = duplicateTeam(db, { sourceId: team.id, name: '另一份' }, gen)!;
    expect(named.prompt).toBe('团队约定\n- 每轮先对齐口径');
    db.close();
  });
});

// ———————————————— enable 快照（D3）与章程注入（D72）的共用假件 ————————————————

/** enable 的会话核验假件：任意会话都存在且空白 */
function alwaysDeps(gen: IdGen): RoomEnableDeps {
  return { sessionCheck: async () => ({ exists: true, blank: true }), gen };
}

function snapshotMember(overrides: Partial<RoomMemberSnapshot> & { roleId?: string } = {}): RoomMemberSnapshot & { roleId: string } {
  return {
    roleId: overrides.roleId ?? 'role-1',
    name: overrides.name ?? 'Dev',
    description: overrides.description ?? '写代码',
    prompt: overrides.prompt ?? '你是开发，负责实现与自测。',
    provider: overrides.provider ?? '',
    model: overrides.model ?? '',
    reasoningEffort: overrides.reasoningEffort ?? '',
    color: overrides.color ?? 'green',
    avatar: overrides.avatar ?? '',
    lifecycle: overrides.lifecycle ?? 'resident',
    agentPreset: overrides.agentPreset ?? '',
  };
}

function leadRoom(overrides: Partial<LeadRoom> = {}): LeadRoom {
  return {
    sessionId: overrides.sessionId ?? 'room-1',
    teamName: overrides.teamName ?? '评审组',
    scratchDir: overrides.scratchDir ?? null,
    teamPrompt: overrides.teamPrompt ?? '',
    members: overrides.members ?? [snapshotMember()],
    pipeline: overrides.pipeline ?? null,
  };
}

describe('enable 快照（M16 / D71：按分组复制 teams.prompt，手选 roleIds 为 \'\'，改分组不影响已开启房间）', () => {
  it('按 teamId 开启：rooms.team_prompt = teams.prompt；LeadRoom / DispatchRoom 带 teamPrompt', async () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const role = createRole(db, { name: 'Dev' }, gen);
    const team = createTeam(db, { name: '开发组', prompt: '团队约定·开房快照' }, gen);
    updateTeam(db, team.id, { roleIds: [role.id] }, gen);

    await enableRoom(db, { sessionId: 'room-team', teamId: team.id }, alwaysDeps(gen));
    expect(loadLeadRoom(db, 'room-team')?.teamPrompt).toBe('团队约定·开房快照');
    expect(loadDispatchRoom(db, 'room-team')?.teamPrompt).toBe('团队约定·开房快照');
    expect((db.prepare('SELECT team_prompt FROM rooms WHERE id = ?').get('room-team') as { team_prompt: string }).team_prompt).toBe(
      '团队约定·开房快照',
    );
    db.close();
  });

  it('空约定分组开启 → teamPrompt = \'\'（与手选一致，章程零注入）', async () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const role = createRole(db, { name: 'Dev' }, gen);
    const team = createTeam(db, { name: '无约定组', roleIds: [role.id] }, gen);
    await enableRoom(db, { sessionId: 'room-empty', teamId: team.id }, alwaysDeps(gen));
    expect(loadLeadRoom(db, 'room-empty')?.teamPrompt).toBe('');
    db.close();
  });

  it('手选 roleIds 开启：没有分组级约定可快照 → teamPrompt = \'\'', async () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const role = createRole(db, { name: 'Dev' }, gen);
    // 即便角色库/其它分组有约定，手选也不引入
    const team = createTeam(db, { name: '别的组', prompt: '别人的约定', roleIds: [role.id] }, gen);
    expect(getTeam(db, team.id)?.prompt).toBe('别人的约定');
    await enableRoom(db, { sessionId: 'room-hand', roleIds: [role.id] }, alwaysDeps(gen));
    expect(loadLeadRoom(db, 'room-hand')?.teamPrompt).toBe('');
    expect(getRoomState(db, 'room-hand').enabled).toBe(true);
    db.close();
  });

  it('改分组 prompt 后已开启房间按快照不变；新开房间跟随新值（D3 快照语义）', async () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const role = createRole(db, { name: 'Dev' }, gen);
    const team = createTeam(db, { name: '翻转组', prompt: '旧约定', roleIds: [role.id] }, gen);
    await enableRoom(db, { sessionId: 'room-before', teamId: team.id }, alwaysDeps(gen));

    updateTeam(db, team.id, { prompt: '新约定' }, gen);
    await enableRoom(db, { sessionId: 'room-after', teamId: team.id }, alwaysDeps(gen));

    expect(loadLeadRoom(db, 'room-before')?.teamPrompt).toBe('旧约定');
    expect(loadLeadRoom(db, 'room-after')?.teamPrompt).toBe('新约定');

    // 清空分组约定后新开房间同样拿空串
    updateTeam(db, team.id, { prompt: null }, gen);
    await enableRoom(db, { sessionId: 'room-cleared', teamId: team.id }, alwaysDeps(gen));
    expect(loadLeadRoom(db, 'room-cleared')?.teamPrompt).toBe('');
    db.close();
  });
});

describe('章程注入（M16 / D72：Lead 在「派发协议」前、成员在「职责章程」后；空串零注入）', () => {
  const PROMPT = '团队约定正文\n- 每轮先对齐口径\n- 产物落到 scratch';
  const SECTION = `团队约定（分组级 · Host 注入）：\n${PROMPT}`;

  /**
   * 无约定时的 Lead 章程全文（M16 前基线，逐字冻结）：`teamPrompt: ''` 与字段缺失都必须
   * **一字不差**——这是「旧房间/旧分组零变化」的字符串级证据。
   */
  const LEGACY_LEAD_CHARTER =
    "[TeamAgents Lead 章程 · Host 注入]\n你是群聊「评审组」的 Lead（群主）：本会话就是这间房间，用户在原生输入框发言；你既是主答，也是这支角色团队的编排者。\n\n群成员名册（开启时快照，群内人格稳定；@ 提及按名匹配）：\n- Dev：写代码\n（共 1 名成员；成员在首次被派发或首次被 @ 时才入群——未入群前成员栏显示「未激活」，reset_team 清理后显示「已重置（还未激活）」；期间用户消息由你正常应答。）\n\n派发协议：\n- 收到用户任务先判断「自己答」还是「派成员」：直接对话的问题就自己答；需要角色专属视角、并行推进或大量独立工作时派给成员。\n- 用 teamagents_dispatch({role, task, context?}) 派发或追加任务；首次派发会把该成员拉起入群（惰性创建，不占闲余量）。\n- 派发后在群里用 teamagents_post({content}) 汇报进度、澄清、汇总或收尾；成员完成会以原生结算通知回到你这里，由你决定下一步。\n- 用户 @成员 的消息会直接转投给该成员处理，不需要你中转；无 @ 与 @Lead 的消息由你应答。\n\n状态恢复通道（你的外部记忆，比你的上下文更持久）：\n- teamagents_roster：名册 + 各成员状态 + 每人最近一条消息摘要。\n- teamagents_room_context({limit?})：最近 N 条群消息。\n- 你的上下文被压缩后，先调 teamagents_room_context 恢复现场，再继续编排。\n\n你仍有全部原生能力：subagent、send_message、工具调用、文件读写照旧可用；TeamAgents 的派发协议是引导不是约束。";

  /** 无约定时的成员章程全文（M16 前基线，逐字冻结） */
  const LEGACY_MEMBER_CHARTER =
    "[TeamAgents 成员章程 · Host 注入]\n你是群「评审组」的成员 Dev：写代码。\n你的职责章程：你是开发，负责实现与自测。\n工作方式：独立上下文完成任务；你的最终回复会以你的名义进群展示给用户；\n需要澄清时给出具体问题而不是猜测。\n\n群成员名册（@ 交接用）：\n- Dev：写代码\n交接规则：任务完成即正常结束（Lead 会收到完成通知并决定下一步）；\n只有当你确知下一步该谁做时才用 teamagents_mention @ 他（含 @Lead）；\n不确定就收尾，不要为了交接而交接。\n[Lead 派发的任务]\n实现登录模块并自测";

  it('Lead 章程：约定段在「派发协议」之前、名册之后，正文原样（多行保留），只出现一次', () => {
    const room = leadRoom({ teamPrompt: PROMPT });
    const text = renderLeadCharter(room, room.members);

    expect(text).toContain(SECTION);
    expect(text.indexOf('团队约定（分组级 · Host 注入）：')).toBeGreaterThan(text.indexOf('群成员名册（开启时快照'));
    expect(text.indexOf('团队约定（分组级 · Host 注入）：')).toBeLessThan(text.indexOf('派发协议：'));
    // 只注入一次（不重复）
    expect(text.match(/团队约定（分组级 · Host 注入）：/g)).toHaveLength(1);
    // 空串/缺约定的旧文本仍是新文本的子串（除新增段外一字未改）
    expect(text.replace(`\n\n${SECTION}`, '')).toBe(LEGACY_LEAD_CHARTER);
  });

  it('Lead 章程：teamPrompt 为空串 / 缺字段 → 与 M16 前逐字一致（字符串级断言）', () => {
    expect(renderLeadCharter(leadRoom({ teamPrompt: '' }), leadRoom().members)).toBe(LEGACY_LEAD_CHARTER);
    // 旧 fixture 没有 teamPrompt 键（运行时 undefined）也不得注入
    const legacyRoom = { sessionId: 'room-1', teamName: '评审组', scratchDir: null, members: [snapshotMember()] };
    expect(renderLeadCharter(legacyRoom, legacyRoom.members)).toBe(LEGACY_LEAD_CHARTER);
    expect(renderLeadCharter(leadRoom({ teamPrompt: '' }), leadRoom().members)).not.toContain('团队约定');
  });

  it('成员章程：约定段在「职责章程」之后、「工作方式」之前（且在名册之前），正文原样', () => {
    const room = leadRoom({ teamPrompt: PROMPT });
    const text = renderMemberCharter(room, snapshotMember(), '实现登录模块并自测');

    expect(text).toContain(SECTION);
    expect(text.indexOf('团队约定（分组级 · Host 注入）：')).toBeGreaterThan(text.indexOf('你的职责章程：'));
    expect(text.indexOf('团队约定（分组级 · Host 注入）：')).toBeLessThan(text.indexOf('工作方式：'));
    expect(text.indexOf('团队约定（分组级 · Host 注入）：')).toBeLessThan(text.indexOf('群成员名册（@ 交接用）'));
    expect(text.match(/团队约定（分组级 · Host 注入）：/g)).toHaveLength(1);
    expect(text.replace(`\n\n${SECTION}`, '')).toBe(LEGACY_MEMBER_CHARTER);
  });

  it('成员章程：teamPrompt 为空串 / 缺字段 → 与 M16 前逐字一致（字符串级断言）', () => {
    expect(renderMemberCharter(leadRoom({ teamPrompt: '' }), snapshotMember(), '实现登录模块并自测')).toBe(LEGACY_MEMBER_CHARTER);
    const legacyRoom = { sessionId: 'room-1', teamName: '评审组', scratchDir: null, members: [snapshotMember()] } as LeadRoom;
    expect(renderMemberCharter(legacyRoom, snapshotMember(), '实现登录模块并自测')).toBe(LEGACY_MEMBER_CHARTER);
  });

  it('流水线房间：团队约定仍只出现一次（不在流水线段重复注入，D72）', () => {
    const room = leadRoom({ teamPrompt: PROMPT, pipeline: { stages: 3, tasks: 2, autoAdvance: true } });
    const text = renderLeadCharter(room, room.members);
    expect(text).toContain('本房间已声明开发流水线');
    expect(text.match(/团队约定（分组级 · Host 注入）：/g)).toHaveLength(1);
    expect(text.indexOf('团队约定（分组级 · Host 注入）：')).toBeLessThan(text.indexOf('本房间已声明开发流水线'));
  });

  it('enable 后的房间（快照路径）渲染出的章程带约定；旧 v9 房间（快照为空）零注入', async () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const role = createRole(db, { name: 'Dev', prompt: '你是开发。' }, gen);
    const team = createTeam(db, { name: '评审组', prompt: PROMPT, roleIds: [role.id] }, gen);
    await enableRoom(db, { sessionId: 'room-charter', teamId: team.id }, alwaysDeps(gen));
    const room = loadLeadRoom(db, 'room-charter')!;
    expect(room.teamPrompt).toBe(PROMPT);
    expect(renderLeadCharter(room, room.members)).toContain(SECTION);

    // 旧 v9 房间（v10 迁移回填空串）→ 章程与 M16 前一致
    const file = path.join(tmp, 'v9-charter.db');
    seedV9Database(file);
    const old = new NodeSqliteDb(file);
    migrateSchema(old);
    const oldRoom = loadLeadRoom(old, 'room-old')!;
    expect(oldRoom.teamPrompt).toBe('');
    const oldText = renderLeadCharter(oldRoom, oldRoom.members);
    expect(oldText).not.toContain('团队约定');
    expect(oldText).toBe(renderLeadCharter({ ...oldRoom, teamPrompt: '' }, oldRoom.members));
    old.close();
    db.close();
  });
});

describe('流水线阶段简报（M16 / D72：约定只进章程，简报两条路径都不重复注入）', () => {
  const PIPELINE_PROMPT = '流水线约定正文\n- 每轮先对齐口径\n- 产物落到 scratch';
  const SECTION_TITLE = '团队约定（分组级 · Host 注入）：';

  /** 真房间（enable 带团队约定）→ DispatchRoom；任务行按 `RoomTask` 契约给最小合法值 */
  async function pipelineRoom(): Promise<{ db: NodeSqliteDb; gen: IdGen; room: ReturnType<typeof loadDispatchRoom> }> {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const role = createRole(db, { name: 'Dev' }, gen);
    const team = createTeam(db, { name: '流水线组', prompt: PIPELINE_PROMPT, roleIds: [role.id] }, gen);
    await enableRoom(db, { sessionId: 'room-pipeline', teamId: team.id }, alwaysDeps(gen));
    return { db, gen, room: loadDispatchRoom(db, 'room-pipeline') };
  }

  const definition: PipelineDefinition = {
    stages: [
      { id: 'dev', role: 'Dev', kind: 'work' },
      { id: 'review', role: 'Dev', kind: 'gate', failTo: 'dev' },
    ],
    autoAdvance: true,
    maxAttempts: 3,
  };

  function taskRow(): RoomTask {
    return {
      roomId: 'room-pipeline',
      taskId: 'task-1',
      seq: 1,
      title: '实现登录接口',
      detail: '验收：登录成功',
      stage: 'dev',
      stageStatus: 'running',
      stageChild: 'child-1',
      attempts: 1,
      dispatchNo: 1,
      status: 'active',
      artifacts: [],
      handoff: '',
      handoffPath: null,
      createdAt: '2026-12-03T00:00:01.0000Z',
      updatedAt: '2026-12-03T00:00:02.0000Z',
    };
  }

  it('fresh 首派：简报源文本不含约定段，成员章程（startActivation 首 prompt）含且只含一次', async () => {
    const { db, room } = await pipelineRoom();
    try {
      if (room === undefined) throw new Error('房间未开启');
      expect(room.teamPrompt).toBe(PIPELINE_PROMPT);
      const stage = definition.stages[0]!;
      const briefing = buildStageBriefing(room, definition, taskRow(), stage);

      // 简报组装（pipeline.ts buildStageBriefing）= fresh 的 spawnTask/spawnContext 与 sticky 的
      // promptText 的共同源文本：三处都不得携带约定段（约定只在章程里，避免每阶段重复占 token）
      for (const text of [briefing.taskBody, briefing.context, briefing.promptText]) {
        expect(text).not.toContain(SECTION_TITLE);
        expect(text).not.toContain(PIPELINE_PROMPT);
      }
      // fresh 首派：deliverToMember 的首 prompt = 成员章程（dispatch.ts:440），章程里含约定（且仅一次）
      const member = room.members[0]!;
      const freshCharter = renderMemberCharter(
        room,
        member,
        briefing.taskBody,
        briefing.context === '' ? undefined : briefing.context,
        briefing.taskLabel,
      );
      expect(freshCharter).toContain(`\n\n${SECTION_TITLE}\n${PIPELINE_PROMPT}`);
      expect(freshCharter.match(/团队约定（分组级 · Host 注入）：/g)).toHaveLength(1);
    } finally {
      db.close();
    }
  });

  it('sticky 续派：复用通道只送简报 promptText（不含约定/不含章程），不在续派里重复注入', async () => {
    const { db, room } = await pipelineRoom();
    try {
      if (room === undefined) throw new Error('房间未开启');
      // sticky 续派走 resident 成员：deliverToMember 复用分支只发 delivery.promptText
      // （pipeline.ts:906 → dispatch.ts:420），而不是重新渲染章程 —— 约定已在首次拉起的章程里
      const stage = definition.stages[1]!;
      const briefing = buildStageBriefing(room, definition, taskRow(), stage);
      expect(briefing.promptText).toContain('[流水线任务]');
      expect(briefing.promptText).not.toContain(SECTION_TITLE);
      expect(briefing.promptText).not.toContain(PIPELINE_PROMPT);
      expect(briefing.promptText).not.toContain('[TeamAgents 成员章程');
      // 对照：同一成员若重新走进章程路径，约定仍在（不会因为简报不注入而丢失）
      const member = room.members[0]!;
      const charter = renderMemberCharter(room, member, briefing.taskBody, undefined, briefing.taskLabel);
      expect(charter).toContain(`${SECTION_TITLE}\n${PIPELINE_PROMPT}`);
    } finally {
      db.close();
    }
  });
});

// ———————————————— 工具面：teamagents_team 的 prompt 往返 / schema / changed ————————————————

interface RegisteredTool {
  name: string;
  description: string;
  parameters: Record<string, any>;
  output: { schema: Record<string, any>; render: (args: unknown, value: unknown) => Array<{ type: 'text'; text: string }> };
  execute: (args: unknown, exec?: unknown) => Promise<any>;
}

function mountConfigTools(deps: ConfigToolsDeps): RegisteredTool[] {
  const tools: RegisteredTool[] = [];
  const ctx = {
    tools: {
      register(definition: RegisteredTool, _options: { when: () => boolean }) {
        tools.push(definition);
        return () => {};
      },
    },
  };
  registerConfigTools(ctx as never, deps);
  return tools;
}

function teamToolOf(tools: RegisteredTool[]): RegisteredTool {
  const tool = tools.find((entry) => entry.name === 'teamagents_team');
  if (tool === undefined) throw new Error('没有注册 teamagents_team');
  return tool;
}

/** 工具执行错误的断言：抛错且 message 含给定关键词 */
async function expectToolError(promise: Promise<unknown>, ...phrases: string[]): Promise<Error> {
  const error = await promise.then(
    () => new Error('应当抛错'),
    (cause: unknown) => cause as Error,
  );
  expect(error.message).not.toBe('应当抛错');
  for (const phrase of phrases) expect(error.message).toContain(phrase);
  return error;
}

describe('teamagents_team 工具（M16 / D71：create/update 的 prompt、input/output schema、changed）', () => {
  it('create 带 prompt → 回执视图含全文；省略 → 空串；list 默认只给 hasPrompt（不含全文）', async () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const tool = teamToolOf(mountConfigTools({ openDb: () => db, gen }));
    const role = createRole(db, { name: 'Dev' }, gen);

    const created = await tool.execute({ action: 'create', name: '开发组', prompt: '团队约定\n第二行', roleIds: [role.id] }, {});
    expect(created.ok).toBe(true);
    expect(created.team.prompt).toBe('团队约定\n第二行');
    expect(created.team.hasPrompt).toBe(true);
    expect(created.team.memberCount).toBe(1);

    const plain = await tool.execute({ action: 'create', name: '无约定组' }, {});
    expect(plain.team.prompt).toBe('');
    expect(plain.team.hasPrompt).toBe(false);

    // list 默认：hasPrompt 恒在，prompt 全文不返回（工具结果进模型上下文，避免 N×4000 固定开销）
    const listed = await tool.execute({ action: 'list' }, {});
    expect(listed.teams).toHaveLength(2);
    for (const entry of listed.teams) {
      expect(Object.hasOwn(entry, 'prompt')).toBe(false);
      expect(typeof entry.hasPrompt).toBe('boolean');
    }
    expect(listed.teams.find((entry: any) => entry.name === '开发组').hasPrompt).toBe(true);
    expect(listed.teams.find((entry: any) => entry.name === '无约定组').hasPrompt).toBe(false);
    db.close();
  });

  it('list + includePrompt:true → 每条都带约定全文；缺省（false）与显式 false 都不带', async () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const tool = teamToolOf(mountConfigTools({ openDb: () => db, gen }));
    await tool.execute({ action: 'create', name: '约定组', prompt: '团队约定\n第二行' }, {});
    await tool.execute({ action: 'create', name: '空约定组' }, {});

    const full = await tool.execute({ action: 'list', includePrompt: true }, {});
    expect(full.teams.map((entry: any) => entry.prompt)).toEqual(['团队约定\n第二行', '']);
    expect(full.teams.map((entry: any) => entry.hasPrompt)).toEqual([true, false]);

    const explicitOff = await tool.execute({ action: 'list', includePrompt: false }, {});
    expect(explicitOff.teams.every((entry: any) => !Object.hasOwn(entry, 'prompt'))).toBe(true);
    db.close();
  });

  it('update 的 changed：prompt 真变化才报（同值/省略不报），null 置空也报', async () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const tool = teamToolOf(mountConfigTools({ openDb: () => db, gen }));
    const created = await tool.execute({ action: 'create', name: 'T', prompt: '旧约定' }, {});

    // 同值：无实际改动
    const same = await tool.execute({ action: 'update', id: created.team.id, prompt: '旧约定' }, {});
    expect(same.changed).toEqual([]);

    // 省略 prompt 只改名：prompt 不在 changed，且库中值不变
    const renamed = await tool.execute({ action: 'update', id: created.team.id, name: 'T2' }, {});
    expect(renamed.changed).toEqual(['name']);
    expect(renamed.team.prompt).toBe('旧约定');
    expect(getTeam(db, created.team.id)?.prompt).toBe('旧约定');

    // 真变化：changed 含 prompt
    const changed = await tool.execute({ action: 'update', id: created.team.id, prompt: '新约定' }, {});
    expect(changed.changed).toEqual(['prompt']);
    expect(changed.team.prompt).toBe('新约定');

    // null 置空同样算改动
    const cleared = await tool.execute({ action: 'update', id: created.team.id, prompt: null }, {});
    expect(cleared.changed).toEqual(['prompt']);
    expect(cleared.team.prompt).toBe('');
    db.close();
  });

  it('超限 → 三段式工具错误（summary 超长 + hint 上限 + state 当前清单），且不落库', async () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const tool = teamToolOf(mountConfigTools({ openDb: () => db, gen }));
    const error = await expectToolError(tool.execute({ action: 'create', name: 'T', prompt: 'x'.repeat(4001) }, {}), '超长', '4000');
    expect(error.message.split('\n')).toHaveLength(3);
    expect(listTeams(db)).toEqual([]);
    db.close();
  });

  it('duplicate 动作复制 prompt（工具面与 REST 共用服务层）', async () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const tool = teamToolOf(mountConfigTools({ openDb: () => db, gen }));
    const created = await tool.execute({ action: 'create', name: 'T', prompt: '团队约定' }, {});
    const copied = await tool.execute({ action: 'duplicate', id: created.team.id }, {});
    expect(copied.team.name).toBe('T-副本');
    expect(copied.team.prompt).toBe('团队约定');
    db.close();
  });

  it('input schema 声明 prompt 与 includePrompt；output 视图声明 hasPrompt（required）与 prompt（可选）', () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const tool = teamToolOf(mountConfigTools({ openDb: () => db, gen }));
    expect(tool.parameters.properties.prompt).toMatchObject({ type: 'string' });
    expect(tool.parameters.properties.prompt.description).toContain('4000');
    expect(tool.parameters.properties.prompt.description).toContain('每个成员');
    // M16 修订（Lead 裁决）：list 默认省全文，开关是 includePrompt
    expect(tool.parameters.properties.includePrompt).toMatchObject({ type: 'boolean' });
    expect(tool.parameters.properties.includePrompt.description).toContain('hasPrompt');

    // 输出：team 视图（oneOf 第一支）与 teams 列表项都声明 hasPrompt（required）与 prompt（可选；
    // 只有 list+includePrompt / 写回执才出现，避免「未声明键」被宿主严格校验拒绝）
    for (const view of [tool.output.schema.properties.team.oneOf[0], tool.output.schema.properties.teams.items]) {
      expect(view.properties.hasPrompt).toMatchObject({ type: 'boolean' });
      expect(view.required).toContain('hasPrompt');
      expect(view.properties.prompt).toMatchObject({ type: 'string' });
      expect(view.required).not.toContain('prompt');
    }

    // changed 文案声明 prompt 口径
    expect(tool.output.schema.properties.changed.description).toContain('prompt');
    db.close();
  });
});
