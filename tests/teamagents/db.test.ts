// 数据层守门：CRUD 全链路、角色名禁空白矩阵、NOCASE 重名、删角色级联移除引用、
// 迁移重开幂等、高版本拒启。CRUD 是纯逻辑（收 SqlWriter 接口 + IdGen 注入），
// 用内存 node:sqlite 直测——不碰 TEAMAGENTS_HOME，也不碰 tests/support/（那是 aiworkflow 的）。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  MIGRATIONS,
  DuplicateRoleNameError,
  SchemaTooNewError,
  UnknownRoleIdsError,
  countRoles,
  countTeams,
  createRole,
  createTeam,
  deleteRole,
  deleteTeam,
  getRole,
  getTeam,
  listRoles,
  listTeams,
  migrateSchema,
  updateRole,
  updateTeam,
  type IdGen,
} from '../../plugins/teamagents/src/db.js';
import { FieldValidationError } from '../../plugins/teamagents/src/validation.js';
import { NodeSqliteDb } from '../../plugins/teamagents/src/sqlite.js';

function openMemoryDb(): NodeSqliteDb {
  const db = new NodeSqliteDb(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  migrateSchema(db);
  return db;
}

/** idx_room_members_child 的建索引列（v3 存在性断言用；sqlite_master 里 index 的 sql） */
function childIndexColumns(db: NodeSqliteDb): string[] {
  const rows = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'idx_room_members_child'")
    .all() as Array<{ sql: string | null }>;
  if (rows.length === 0 || rows[0]!.sql === null) return [];
  const columns = /\(([^)]+)\)/.exec(rows[0]!.sql)?.[1] ?? '';
  return columns.split(',').map((column) => column.trim());
}

/** 确定性 id/时钟：按调用序号生成，断言可复现 */
function makeIdGen(): IdGen {
  let n = 0;
  let tick = 0;
  return {
    roleId: () => `role-t${(n += 1)}`,
    teamId: () => `team-t${(n += 1)}`,
    now: () => `2026-12-01T00:00:00.${String((tick += 1)).padStart(4, '0')}Z`,
  };
}

let tmp: string;

beforeAll(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'teamagents-db-'));
});

afterAll(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('角色 CRUD', () => {
  it('createRole 补全默认值；getRole/listRoles 读回一致', () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const role = createRole(db, { name: 'Reviewer' }, gen);
    expect(role).toEqual({
      id: 'role-t1',
      name: 'Reviewer',
      description: '',
      prompt: '',
      provider: '',
      model: '',
      reasoningEffort: '',
      color: 'blue',
      sort: 0,
      enabled: true,
      agentPreset: '',
      avatar: '',
      createdAt: '2026-12-01T00:00:00.0001Z',
      updatedAt: '2026-12-01T00:00:00.0001Z',
    });
    expect(getRole(db, role.id)).toEqual(role);
    expect(listRoles(db)).toEqual([role]);
    expect(countRoles(db)).toBe(1);
    db.close();
  });

  it('updateRole 部分更新：只改出现的字段，空 patch 是 no-op（不动 updatedAt）', () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const role = createRole(db, { name: 'Dev', prompt: '写代码', sort: 5 }, gen);

    const renamed = updateRole(db, role.id, { name: 'Dev2', prompt: '写代码并自测' }, gen);
    expect(renamed?.name).toBe('Dev2');
    expect(renamed?.prompt).toBe('写代码并自测');
    expect(renamed?.sort).toBe(5); // 未提供保持原值
    expect(renamed?.updatedAt > role.updatedAt).toBe(true);

    const noop = updateRole(db, role.id, {}, gen);
    expect(noop?.updatedAt).toBe(renamed?.updatedAt); // 没有字段变更就不碰时间戳

    const disabled = updateRole(db, role.id, { enabled: false, color: 'violet' }, gen);
    expect(disabled?.enabled).toBe(false);
    expect(disabled?.color).toBe('violet');
    db.close();
  });

  it('updateRole 未知 id → undefined；null 文本字段归一成空串', () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    expect(updateRole(db, 'role-nope', { name: 'X' }, gen)).toBeUndefined();

    const role = createRole(db, { name: 'Dev', description: '描述' }, gen);
    const cleared = updateRole(db, role.id, { description: null }, gen);
    expect(cleared?.description).toBe('');
    db.close();
  });

  it('listRoles 按 sort 升序、再 createdAt（并列时创建顺序）', () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const b = createRole(db, { name: 'B', sort: 0 }, gen);
    const a = createRole(db, { name: 'A', sort: 2 }, gen);
    const c = createRole(db, { name: 'C', sort: 0 }, gen); // 与 B 同 sort，晚创建 → 排后面
    expect(listRoles(db).map((role) => role.name)).toEqual(['B', 'C', 'A']);
    expect(b.id).not.toBe(c.id);
    db.close();
  });
});

describe('角色名禁空白矩阵', () => {
  const badNames = [
    ' dev', // 前置空格
    'dev ', // 尾随空格
    'de v', // 中间空格
    'dev\ttab', // Tab
    'dev\nline', // 换行
    'dev\r\nwin', // CRLF
    'dev\u3000wide', // 全角空格
    '设 计师', // 含空格的中文名
    '\u00a0nbsp', // 不间断空格（同样是 \s）
  ];

  for (const name of badNames) {
    it(`createRole 拒绝「${JSON.stringify(name)}」`, () => {
      const db = openMemoryDb();
      const gen = makeIdGen();
      expect(() => createRole(db, { name }, gen)).toThrow(FieldValidationError);
      expect(countRoles(db)).toBe(0); // 拒绝的请求不落库
      db.close();
    });
  }

  it('createRole 拒绝空名/非字符串名；updateRole 同一校验', () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    for (const body of [{}, { name: '' }, { name: 42 }, { name: null }, ['x'], 'x']) {
      expect(() => createRole(db, body, gen)).toThrow(FieldValidationError);
    }
    const role = createRole(db, { name: 'Dev' }, gen);
    expect(() => updateRole(db, role.id, { name: 'De v' }, gen)).toThrow(FieldValidationError);
    expect(getRole(db, role.id)?.name).toBe('Dev'); // 被拒的更新不落库
    db.close();
  });

  it('校验问题带三段式前两段（summary/hint）且指明字段', () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    try {
      createRole(db, { name: 'a b' }, gen);
      expect.unreachable('应当抛校验错误');
    } catch (error) {
      expect(error).toBeInstanceOf(FieldValidationError);
      const issue = (error as FieldValidationError).issue;
      expect(issue.field).toBe('name');
      expect(issue.summary).toContain('空白');
      expect(issue.hint.length).toBeGreaterThan(0);
      expect((error as FieldValidationError).message).toBe(issue.summary);
    }
    db.close();
  });
});

describe('NOCASE 重名', () => {
  it('大小写不同也算重名；更新撞名同样拒绝；改回自身名不算撞', () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const dev = createRole(db, { name: 'Dev' }, gen);
    for (const dup of ['DEV', 'dev', 'dEv']) {
      expect(() => createRole(db, { name: dup }, gen)).toThrow(DuplicateRoleNameError);
      expect(countRoles(db)).toBe(1);
    }

    const qa = createRole(db, { name: 'QA' }, gen);
    expect(() => updateRole(db, qa.id, { name: 'dev' }, gen)).toThrow(DuplicateRoleNameError);
    expect(getRole(db, qa.id)?.name).toBe('QA');

    // 自身原名（含大小写变化）不算撞名
    expect(updateRole(db, dev.id, { name: 'DEV' }, gen)?.name).toBe('DEV');
    db.close();
  });
});

describe('预分组 CRUD', () => {
  it('roleIds 有序即成员顺序；roles 名册按 team_members.sort 投影', () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const r1 = createRole(db, { name: 'R1', description: '一号', color: 'red' }, gen);
    const r2 = createRole(db, { name: 'R2', color: 'green' }, gen);
    const team = createTeam(db, { name: '评审组', roleIds: [r2.id, r1.id] }, gen);

    expect(team.name).toBe('评审组');
    expect(team.roles.map((entry) => entry.roleId)).toEqual([r2.id, r1.id]);
    expect(team.roles[0]).toEqual({ roleId: r2.id, name: 'R2', description: '', color: 'green', sort: 0, lifecycle: 'resident', lifecycleOverride: '' });
    expect(team.roles[1]).toEqual({ roleId: r1.id, name: 'R1', description: '一号', color: 'red', sort: 1, lifecycle: 'resident', lifecycleOverride: '' });

    expect(listTeams(db)).toEqual([team]);
    expect(countTeams(db)).toBe(1);
    db.close();
  });

  it('预分组名册成员不再带角色 lifecycle（M24 / D80）：角色库已无该字段，生效值只来自分组覆盖', () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const first = createRole(db, { name: 'First' }, gen);
    const second = createRole(db, { name: 'Second' }, gen);
    const team = createTeam(db, { name: '混合组', roleIds: [first.id, second.id] }, gen);

    // 未覆盖的成员一律按常驻生效（没有「角色库默认值」可跟随）
    expect(team.roles.map((entry) => `${entry.name}:${entry.lifecycle}:${entry.lifecycleOverride}`)).toEqual([
      'First:resident:',
      'Second:resident:',
    ]);
    expect(getTeam(db, team.id)).toEqual(team);

    // 角色库本身没有 lifecycle：改角色的其它字段不影响名册生效值
    updateRole(db, first.id, { agentPreset: 'cordis' }, gen);
    expect(listTeams(db)[0]?.roles.map((entry) => entry.lifecycle)).toEqual(['resident', 'resident']);
    expect(getRole(db, first.id)).not.toHaveProperty('lifecycle');
    db.close();
  });

  it('分组级会话策略（M24 / D80：覆盖是**唯一**来源）：members 落覆盖、listTeams/getTeam 派生生效值；省略 = 常驻', () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const resident = createRole(db, { name: 'Resident' }, gen);
    const oneShot = createRole(db, { name: 'OneShot' }, gen);
    const team = createTeam(
      db,
      {
        name: '覆盖组',
        members: [
          { roleId: resident.id, lifecycle: 'task' },
          { roleId: oneShot.id },
        ],
      },
      gen,
    );
    expect(team.roles.map((entry) => [entry.lifecycle, entry.lifecycleOverride])).toEqual([
      ['task', 'task'],
      ['resident', ''],
    ]);
    expect(listTeams(db)[0]).toEqual(team);
    expect(getTeam(db, team.id)).toEqual(team);

    // 改成反向覆盖 / 回到跟随：生效值与覆盖值同步派生
    const updated = updateTeam(
      db,
      team.id,
      {
        members: [
          { roleId: resident.id },
          { roleId: oneShot.id, lifecycle: 'resident' },
        ],
      },
      gen,
    );
    expect(updated?.roles.map((entry) => [entry.lifecycle, entry.lifecycleOverride])).toEqual([
      ['resident', ''],
      ['resident', 'resident'],
    ]);
    db.close();
  });

  it('分组名可重复、可含空格；roleIds 缺省为空', () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const t1 = createTeam(db, { name: '评审 组' }, gen);
    const t2 = createTeam(db, { name: '评审 组' }, gen);
    expect(t1.id).not.toBe(t2.id);
    expect(t1.roles).toEqual([]);
    expect(t2.roles).toEqual([]);
    expect(countTeams(db)).toBe(2);
    db.close();
  });

  it('无效 roleId → UnknownRoleIdsError 汇总坏 id；重复 roleId → 校验拒绝', () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const r1 = createRole(db, { name: 'R1' }, gen);
    try {
      createTeam(db, { name: 'T', roleIds: [r1.id, 'role-missing-a', 'role-missing-b'] }, gen);
      expect.unreachable('应当抛未知 id 错误');
    } catch (error) {
      expect(error).toBeInstanceOf(UnknownRoleIdsError);
      expect((error as UnknownRoleIdsError).ids).toEqual(['role-missing-a', 'role-missing-b']);
    }
    expect(() => createTeam(db, { name: 'T', roleIds: [r1.id, r1.id] }, gen)).toThrow(FieldValidationError);
    expect(countTeams(db)).toBe(0); // 失败的建组不落库
    db.close();
  });

  it('updateTeam：roleIds 全量替换；name/description 部分更新；空 patch no-op', () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const r1 = createRole(db, { name: 'R1' }, gen);
    const r2 = createRole(db, { name: 'R2' }, gen);
    const team = createTeam(db, { name: 'T', roleIds: [r1.id, r2.id] }, gen);

    const swapped = updateTeam(db, team.id, { roleIds: [r2.id] }, gen);
    expect(swapped?.roles.map((entry) => entry.roleId)).toEqual([r2.id]);

    const renamed = updateTeam(db, team.id, { name: 'T2', description: '改过' }, gen);
    expect(renamed?.name).toBe('T2');
    expect(renamed?.description).toBe('改过');
    expect(renamed?.roles.map((entry) => entry.roleId)).toEqual([r2.id]); // 不带 roleIds 就不动名册

    const noop = updateTeam(db, team.id, {}, gen);
    expect(noop).toEqual(renamed);

    expect(() => updateTeam(db, team.id, { roleIds: ['role-missing'] }, gen)).toThrow(UnknownRoleIdsError);
    expect(updateTeam(db, 'team-nope', { name: 'X' }, gen)).toBeUndefined();
    db.close();
  });

  it('deleteTeam 连带成员行；未知 id 返回 false', () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const r1 = createRole(db, { name: 'R1' }, gen);
    const team = createTeam(db, { name: 'T', roleIds: [r1.id] }, gen);
    expect(deleteTeam(db, team.id)).toBe(true);
    expect(listTeams(db)).toEqual([]);
    expect(listRoles(db).map((role) => role.id)).toEqual([r1.id]); // 角色不受影响
    expect(deleteTeam(db, team.id)).toBe(false);
    db.close();
  });
});

describe('删除角色级联', () => {
  it('删除角色级联移除 team_members 引用，并按分组列出 removedFromTeams', () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const r1 = createRole(db, { name: 'R1' }, gen);
    const r2 = createRole(db, { name: 'R2' }, gen);
    const t1 = createTeam(db, { name: 'T1', roleIds: [r1.id, r2.id] }, gen);
    const t2 = createTeam(db, { name: 'T2', roleIds: [r1.id] }, gen);

    const result = deleteRole(db, r1.id);
    expect(result).toEqual({ removedFromTeams: [t1.id, t2.id].sort() });

    // t1 名册只剩 r2；t2 名册被清空；角色表少一个
    const teams = listTeams(db);
    expect(teams.find((team) => team.id === t1.id)?.roles.map((entry) => entry.roleId)).toEqual([r2.id]);
    expect(teams.find((team) => team.id === t2.id)?.roles).toEqual([]);
    expect(countRoles(db)).toBe(1);

    expect(deleteRole(db, r1.id)).toBeUndefined(); // 再删 → 404 语义
    expect(deleteRole(db, 'role-nope')).toBeUndefined();
    db.close();
  });
});

describe('迁移', () => {
  it('迁移重开幂等：数据保留、版本不变、迁移记录不重复', () => {
    const file = path.join(tmp, 'reopen.db');
    const first = new NodeSqliteDb(file);
    migrateSchema(first);
    const gen = makeIdGen();
    const role = createRole(first, { name: 'Dev' }, gen);
    first.close();

    const second = new NodeSqliteDb(file);
    migrateSchema(second); // 再跑一次：幂等
    expect(second.userVersion()).toBe(MIGRATIONS.length);
    expect(getRole(second, role.id)?.name).toBe('Dev');
    const records = second.prepare('SELECT version FROM ta_migrations ORDER BY version ASC').all() as Array<{
      version: number;
    }>;
    expect(records.map((row) => row.version)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    second.close();
  });

  it('库版本高于代码支持版本 → 拒启（SchemaTooNewError，带诊断信息）', () => {
    const file = path.join(tmp, 'too-new.db');
    const raw = new DatabaseSync(file);
    raw.exec(`PRAGMA user_version = ${MIGRATIONS.length + 1}`);
    raw.close();

    const db = new NodeSqliteDb(file);
    try {
      migrateSchema(db);
      expect.unreachable('应当拒绝启动');
    } catch (error) {
      expect(error).toBeInstanceOf(SchemaTooNewError);
      expect((error as SchemaTooNewError).dbVersion).toBe(MIGRATIONS.length + 1);
      expect((error as SchemaTooNewError).codeVersion).toBe(MIGRATIONS.length);
      expect((error as Error).message).toContain('高于当前插件支持');
    }
    db.close();
  });

  it('v1 库升级到 v12：v1 数据不丢（agent_preset 与 avatar 回填空串，lifecycle 列被 v11 删除）、v2 三表与 v3 索引就位、只追加 v2–v12 迁移记录', () => {
    // 手工造一个只有 v1 表与数据的库（模拟 M1 时代升级上来的真实库）
    const file = path.join(tmp, 'v1-upgrade.db');
    const raw = new DatabaseSync(file);
    raw.exec('PRAGMA foreign_keys = ON');
    raw.exec(MIGRATIONS[0]!);
    raw.prepare('INSERT INTO ta_migrations (version, applied_at) VALUES (1, ?)').run('2026-12-01T00:00:00.0000Z');
    raw.prepare(
      'INSERT INTO roles (id, name, description, prompt, provider, model, reasoning_effort, color, sort, enabled, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run('role-keep', 'Keeper', '老角色', '旧章程', '', '', '', 'green', 3, 1, '2026-12-01T00:00:00.0001Z', '2026-12-01T00:00:00.0001Z');
    raw.exec('PRAGMA user_version = 1');
    raw.close();

    const db = new NodeSqliteDb(file);
    migrateSchema(db);
    expect(db.userVersion()).toBe(12);
    // v1 数据原样保留（v5/v6 回填 agent_preset / avatar 空串；v11 删掉 roles.lifecycle 列）
    expect(getRole(db, 'role-keep')).toMatchObject({
      name: 'Keeper',
      description: '老角色',
      prompt: '旧章程',
      color: 'green',
      sort: 3,
      enabled: true,
      agentPreset: '',
      avatar: '',
    });
    expect(getRole(db, 'role-keep')).not.toHaveProperty('lifecycle');
    const roleColumns = db.prepare('PRAGMA table_info(roles)').all() as Array<{ name: string }>;
    expect(roleColumns.map((column) => column.name)).not.toContain('lifecycle');
    // v2 三表就位（空表可用）
    for (const table of ['rooms', 'room_members', 'room_messages']) {
      const row = db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number };
      expect(row.n).toBe(0);
    }
    const records = db.prepare('SELECT version FROM ta_migrations ORDER BY version ASC').all() as Array<{ version: number }>;
    expect(records.map((row) => row.version)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    // v2 表写入读回可用（快照列 + 去重键形状）
    db.prepare(
      "INSERT INTO rooms (id, team_id, team_name, status, enabled_at, last_activity) VALUES ('s-1', NULL, NULL, 'active', 't1', 't1')",
    ).run();
    db.prepare(
      "INSERT INTO room_members (room_id, role_id, snapshot, member_status, dispatch_count) VALUES ('s-1', 'role-keep', '{}', 'not_started', 0)",
    ).run();
    db.prepare(
      "INSERT INTO room_messages (room_id, seq, kind, author_name, content, ts, source_session, source_seq, meta) VALUES ('s-1', 1, 'system', 'TeamAgents', '群聊已开启', 't1', NULL, NULL, NULL)",
    ).run();
    // 插件自产消息 source 为 NULL：两条都落得下（NULL 不参与 UNIQUE 去重）
    db.prepare(
      "INSERT INTO room_messages (room_id, seq, kind, author_name, content, ts, source_session, source_seq, meta) VALUES ('s-1', 2, 'system', 'TeamAgents', '再一条', 't2', NULL, NULL, NULL)",
    ).run();
    // 同 (source_session, source_seq) 第二条插入被拒（重放去重键）
    db.prepare(
      "INSERT INTO room_messages (room_id, seq, kind, author_name, content, ts, source_session, source_seq, meta) VALUES ('s-1', 3, 'user', '用户', 'x', 't3', 'src-1', 1, NULL)",
    ).run();
    expect(() =>
      db.prepare(
        "INSERT INTO room_messages (room_id, seq, kind, author_name, content, ts, source_session, source_seq, meta) VALUES ('s-1', 4, 'user', '用户', 'x', 't4', 'src-1', 1, NULL)",
      ).run(),
    ).toThrow();
    // v3 索引就位（child_session_id 反查）
    expect(childIndexColumns(db)).toEqual(['child_session_id']);
    db.close();
  });

  it('v2 库升级到 v12：房间数据不丢、idx_room_members_child 索引就位、rooms.scratch_dir 可空、重开幂等', () => {
    // 手工造一个只到 v2 的库：房间 + 成员（含 child_session_id）+ 消息各一行
    const file = path.join(tmp, 'v2-upgrade.db');
    const raw = new DatabaseSync(file);
    raw.exec('PRAGMA foreign_keys = ON');
    raw.exec(MIGRATIONS[0]!);
    raw.exec(MIGRATIONS[1]!);
    raw.prepare('INSERT INTO ta_migrations (version, applied_at) VALUES (1, ?)').run('2026-12-01T00:00:00.0000Z');
    raw.prepare('INSERT INTO ta_migrations (version, applied_at) VALUES (2, ?)').run('2026-12-01T00:00:00.0001Z');
    raw.prepare(
      "INSERT INTO rooms (id, team_id, team_name, status, enabled_at, last_activity) VALUES ('s-2', NULL, '旧组', 'active', 't0', 't0')",
    ).run();
    raw.prepare(
      "INSERT INTO room_members (room_id, role_id, snapshot, child_session_id, child_name, member_status, dispatch_count) VALUES ('s-2', 'role-x', '{\"name\":\"Dev\"}', 'child-1', 'dev', 'running', 7)",
    ).run();
    raw.prepare(
      "INSERT INTO room_messages (room_id, seq, kind, author_name, content, ts, source_session, source_seq, meta) VALUES ('s-2', 1, 'system', 'TeamAgents', '旧消息', 't1', NULL, NULL, NULL)",
    ).run();
    raw.exec('PRAGMA user_version = 2');
    raw.close();

    const db = new NodeSqliteDb(file);
    migrateSchema(db);
    expect(db.userVersion()).toBe(12);
    // v2 房间数据原样保留（升级不丢数据）；v4–v7 只加列：旧房间 scratch_dir 为 NULL
    const member = db.prepare('SELECT snapshot, child_session_id, child_name, member_status, dispatch_count FROM room_members WHERE room_id = ?').get('s-2') as {
      snapshot: string; child_session_id: string; child_name: string; member_status: string; dispatch_count: number;
    };
    expect(member).toMatchObject({ child_session_id: 'child-1', child_name: 'dev', member_status: 'running', dispatch_count: 7 });
    expect((db.prepare('SELECT scratch_dir FROM rooms WHERE id = ?').get('s-2') as { scratch_dir: string | null }).scratch_dir).toBeNull();
    expect((db.prepare('SELECT COUNT(*) AS n FROM room_messages').get() as { n: number }).n).toBe(1);
    // 索引存在且只建一次（重开幂等：v3 不重复追加记录）
    expect(childIndexColumns(db)).toEqual(['child_session_id']);
    const records = db.prepare('SELECT version FROM ta_migrations ORDER BY version ASC').all() as Array<{ version: number }>;
    expect(records.map((row) => row.version)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    db.close();

    const reopened = new NodeSqliteDb(file);
    migrateSchema(reopened); // 重开幂等
    expect(reopened.userVersion()).toBe(12);
    expect(childIndexColumns(reopened)).toEqual(['child_session_id']);
    reopened.close();
  });

  it('事务嵌套退化为 SAVEPOINT（ta_sp_ 前缀），内层抛错只回滚内层', () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const r1 = createRole(db, { name: 'R1' }, gen);
    db.transaction(() => {
      db.prepare('UPDATE roles SET sort = ? WHERE id = ?').run(9, r1.id);
      try {
        db.transaction(() => {
          db.prepare('UPDATE roles SET sort = ? WHERE id = ?').run(99, r1.id);
          throw new Error('inner');
        })();
      } catch {
        // 吞掉内层错误，外层继续提交
      }
    })();
    expect(getRole(db, r1.id)?.sort).toBe(9); // 外层写入保留，内层被回滚
    db.close();
  });
});
