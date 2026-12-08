// M24 / D80 数据层守门（重写自 M8 的「角色生命周期」用例，该特性已被删除）：
// - 迁移 v11 只删列 `ALTER TABLE roles DROP COLUMN lifecycle`（只追加，不改历史迁移）：MIGRATIONS 12 段
//   （v12 = M26 的流程列，见 loop.test.ts / scopes.test.ts）、新库 user_version=12、迁移记录 [1..12]、
//   升级后 roles 表再无 lifecycle 列且其余字段零损失；
// - 角色输入/补丁不再有 lifecycle：`readRoleInput` / `readRolePatch` 既不产出该键也不因它报错
//   （静默忽略——角色只描述「是谁 / 怎么干活」）；
// - 角色 CRUD 不再读写该列：`createRole` / `updateRole` 的入参里带 lifecycle 无效、返回对象与落库行都没有它；
// - 会话策略只在预分组：`''`（未覆盖）= 常驻，`task` / `resident` = 分组覆盖，生效值 = 覆盖 ?? 常驻。
// 纯逻辑直测：内存 node:sqlite（旧库升级用临时文件 + 手工 apply 前 3 段迁移），不碰 TEAMAGENTS_HOME。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  MIGRATIONS,
  createRole,
  createTeam,
  getRole,
  getTeam,
  listRoles,
  listTeams,
  migrateSchema,
  updateRole,
  type IdGen,
} from '../../plugins/teamagents/src/db.js';
import { readRoleInput, readRolePatch } from '../../plugins/teamagents/src/validation.js';
import { NodeSqliteDb } from '../../plugins/teamagents/src/sqlite.js';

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
    roleId: () => `role-l${(n += 1)}`,
    teamId: () => `team-l${(n += 1)}`,
    now: () => `2026-12-02T00:00:00.${String((tick += 1)).padStart(4, '0')}Z`,
  };
}

/** 迁移记录版本号（升序） */
function migrationVersions(db: NodeSqliteDb): number[] {
  return (db.prepare('SELECT version FROM ta_migrations ORDER BY version ASC').all() as Array<{ version: number }>).map(
    (row) => row.version,
  );
}

/** 建一个只到 v3 的库：手工 apply 前三段迁移 + 一条老角色，模拟 M7 时代的真实库 */
function seedV3Database(file: string): void {
  const raw = new DatabaseSync(file);
  raw.exec('PRAGMA foreign_keys = ON');
  for (const migration of MIGRATIONS.slice(0, 3)) raw.exec(migration);
  for (const version of [1, 2, 3]) {
    raw.prepare('INSERT INTO ta_migrations (version, applied_at) VALUES (?, ?)').run(version, '2026-12-01T00:00:00.0000Z');
  }
  raw
    .prepare(
      'INSERT INTO roles (id, name, description, prompt, provider, model, reasoning_effort, color, sort, enabled, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .run('role-old', 'OldDev', '老角色', '旧章程', 'deepseek', 'deepseek-chat', 'high', 'violet', 7, 1, '2026-12-01T00:00:00.0001Z', '2026-12-01T00:00:00.0001Z');
  raw.exec('PRAGMA user_version = 3');
  raw.close();
}

/** 角色的库列名（v11 删列的证据） */
function roleColumnNames(db: NodeSqliteDb): string[] {
  return (db.prepare('PRAGMA table_info(roles)').all() as Array<{ name: string }>).map((column) => column.name);
}

let tmp: string;

beforeAll(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'teamagents-db-lifecycle-'));
});

afterAll(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('迁移 v11（M24 / D80：删 roles.lifecycle，只追加）', () => {
  it('MIGRATIONS 已追加到 12 段，v11 只做 DROP COLUMN（v12 = M26 流程列）；新库 user_version=12、迁移记录 [1..12]，roles 无 lifecycle 列', () => {
    expect(MIGRATIONS).toHaveLength(12);
    expect(MIGRATIONS[10]).toContain('ALTER TABLE roles DROP COLUMN lifecycle');
    const db = openMemoryDb();
    expect(db.userVersion()).toBe(12);
    expect(migrationVersions(db)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    // v12 之后 roles 只剩「谁 / 怎么干活」的列：生命周期已整体挪到 team_members
    expect(roleColumnNames(db)).not.toContain('lifecycle');
    expect(() => db.prepare('SELECT lifecycle FROM roles')).toThrow(/no such column/i);
    db.close();
  });

  it('v3 库升级到 v12：既有角色其余字段零损失、lifecycle 列被删；旧房间 scratch_dir 仍为 NULL；重开幂等', () => {
    const file = path.join(tmp, 'v3-upgrade.db');
    seedV3Database(file);

    const db = new NodeSqliteDb(file);
    migrateSchema(db);
    expect(db.userVersion()).toBe(12);
    expect(migrationVersions(db)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]); // v4–v12 各只追加一条记录

    // 数据原样保留，只有 lifecycle 一列消失（v4 加、v11 删，净零）
    expect(getRole(db, 'role-old')).toEqual({
      id: 'role-old',
      name: 'OldDev',
      description: '老角色',
      prompt: '旧章程',
      provider: 'deepseek',
      model: 'deepseek-chat',
      reasoningEffort: 'high',
      color: 'violet',
      sort: 7,
      enabled: true,
      agentPreset: '',
      avatar: '',
      createdAt: '2026-12-01T00:00:00.0001Z',
      updatedAt: '2026-12-01T00:00:00.0001Z',
    });
    expect(roleColumnNames(db)).not.toContain('lifecycle');

    // 旧库里的房间（v2/v3 时代写入）升级后 scratch_dir 为 NULL（不阻塞读，D32 降级口径）
    db.prepare(
      "INSERT INTO rooms (id, team_id, team_name, status, enabled_at, last_activity) VALUES ('s-old', NULL, NULL, 'active', 't0', 't0')",
    ).run();
    expect((db.prepare('SELECT scratch_dir FROM rooms WHERE id = ?').get('s-old') as { scratch_dir: string | null }).scratch_dir).toBeNull();
    db.close();

    // 重开幂等：再次 migrate 不重复追加迁移记录
    const reopened = new NodeSqliteDb(file);
    migrateSchema(reopened);
    expect(reopened.userVersion()).toBe(12);
    expect(migrationVersions(reopened)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(getRole(reopened, 'role-old')?.name).toBe('OldDev');
    reopened.close();
  });

  it('旧角色升级后仍可正常读写（createRole/updateRole 不写已删的列，不撞 schema 差异）', () => {
    const file = path.join(tmp, 'v3-crud.db');
    seedV3Database(file);
    const db = new NodeSqliteDb(file);
    migrateSchema(db);
    const gen = makeIdGen();

    const fresh = createRole(db, { name: 'FreshRole' }, gen);
    expect(fresh).not.toHaveProperty('lifecycle');
    expect(updateRole(db, 'role-old', { name: 'OldDev2' }, gen)?.name).toBe('OldDev2');
    expect(listRoles(db).map((role) => role.name).sort()).toEqual(['FreshRole', 'OldDev2']);
    // 落库行同样没有 lifecycle 键（SELECT * 拿不到该列）
    const row = db.prepare('SELECT * FROM roles WHERE id = ?').get('role-old') as Record<string, unknown>;
    expect(row).not.toHaveProperty('lifecycle');
    expect(row.name).toBe('OldDev2');
    db.close();
  });
});

describe('角色输入不再收 lifecycle（validation.ts，静默忽略）', () => {
  it('readRoleInput：返回值没有 lifecycle 键；输入里带它也不报错、不影响其它字段', () => {
    const plain = readRoleInput({ name: 'A' });
    expect(plain).not.toHaveProperty('lifecycle');
    expect(plain).toMatchObject({ name: 'A', color: 'blue', sort: 0, enabled: true, agentPreset: '', avatar: '' });

    // 旧调用方/旧客户端仍可能带 lifecycle：一律静默丢弃（不抛错、不落进字段集合）
    for (const lifecycle of ['resident', 'task', 'TASK', 42, null, {}]) {
      const fields = readRoleInput({ name: 'A', lifecycle, description: '带旧字段' });
      expect(fields).not.toHaveProperty('lifecycle');
      expect(fields).toMatchObject({ name: 'A', description: '带旧字段' });
    }
  });

  it('readRolePatch：没有 lifecycle 键；只带 lifecycle 的补丁归一成空补丁（无实际改动）', () => {
    expect(readRolePatch({ name: 'A' })).not.toHaveProperty('lifecycle');
    expect(readRolePatch({})).toEqual({});
    expect(readRolePatch({ lifecycle: 'task' })).toEqual({});
    expect(readRolePatch({ lifecycle: 'resident' })).toEqual({});
    expect(readRolePatch({ lifecycle: 'TASK' })).toEqual({}); // 连"非法值"都不再是校验错误
    expect(readRolePatch({ lifecycle: 'task', name: 'A' })).toEqual({ name: 'A' });
  });
});

describe('角色 CRUD 不带 lifecycle（db.ts）', () => {
  it('createRole：入参里的 lifecycle 被忽略，返回对象与落库行都没有该字段；getRole/listRoles 一致', () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const plain = createRole(db, { name: 'Plain' }, gen);
    const legacyInput = createRole(db, { name: 'Legacy', lifecycle: 'task' }, gen);

    for (const role of [plain, legacyInput]) expect(role).not.toHaveProperty('lifecycle');
    // 角色字段集合锁死：只有「谁 / 怎么干活」这些列
    expect(Object.keys(legacyInput).sort()).toEqual([
      'agentPreset',
      'avatar',
      'color',
      'createdAt',
      'description',
      'enabled',
      'id',
      'model',
      'name',
      'prompt',
      'provider',
      'reasoningEffort',
      'sort',
      'updatedAt',
    ]);
    const row = db.prepare('SELECT * FROM roles WHERE id = ?').get(legacyInput.id) as Record<string, unknown>;
    expect(row).not.toHaveProperty('lifecycle');
    expect(getRole(db, legacyInput.id)).toEqual(legacyInput);
    expect(listRoles(db).map((role) => role.name)).toEqual(['Plain', 'Legacy']);
    db.close();
  });

  it('updateRole：只带 lifecycle 的 patch 是无实际改动的 no-op（不报错、不动 updatedAt）', () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const role = createRole(db, { name: 'Dev' }, gen);
    const before = getRole(db, role.id)!;

    expect(updateRole(db, role.id, { lifecycle: 'task' }, gen)).toEqual(before);
    expect(updateRole(db, role.id, { lifecycle: 'resident' }, gen)).toEqual(before);
    expect(getRole(db, role.id)).toEqual(before);

    // 带真实字段时照常生效，lifecycle 仍被忽略
    const renamed = updateRole(db, role.id, { name: 'Dev2', lifecycle: 'task' }, gen)!;
    expect(renamed.name).toBe('Dev2');
    expect(renamed).not.toHaveProperty('lifecycle');
    expect(renamed.updatedAt > before.updatedAt).toBe(true);
    db.close();
  });
});

describe('分组覆盖是会话策略的唯一来源（M24 / D80）', () => {
  it('三段取值：未覆盖 = 常驻；task / resident = 覆盖值即生效值', () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const first = createRole(db, { name: 'First' }, gen);
    const second = createRole(db, { name: 'Second' }, gen);
    const third = createRole(db, { name: 'Third' }, gen);
    const team = createTeam(
      db,
      {
        name: '策略组',
        members: [
          { roleId: first.id }, // 未覆盖
          { roleId: second.id, lifecycle: 'task' },
          { roleId: third.id, lifecycle: 'resident' },
        ],
      },
      gen,
    );
    expect(team.roles.map((entry) => [entry.name, entry.lifecycle, entry.lifecycleOverride])).toEqual([
      ['First', 'resident', ''],
      ['Second', 'task', 'task'],
      ['Third', 'resident', 'resident'],
    ]);
    expect(getTeam(db, team.id)).toEqual(team);
    db.close();
  });

  it('同一角色在两个分组可以相反：A 组 task / B 组 resident，角色库侧不再有默认值可改', () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const shared = createRole(db, { name: 'Shared' }, gen);
    const teamA = createTeam(db, { name: 'A组', members: [{ roleId: shared.id, lifecycle: 'task' }] }, gen);
    const teamB = createTeam(db, { name: 'B组', members: [{ roleId: shared.id, lifecycle: 'resident' }] }, gen);
    const teamC = createTeam(db, { name: 'C组', roleIds: [shared.id] }, gen); // roleIds 手选 = 不覆盖

    expect(getTeam(db, teamA.id)?.roles[0]).toMatchObject({ lifecycle: 'task', lifecycleOverride: 'task' });
    expect(getTeam(db, teamB.id)?.roles[0]).toMatchObject({ lifecycle: 'resident', lifecycleOverride: 'resident' });
    expect(getTeam(db, teamC.id)?.roles[0]).toMatchObject({ lifecycle: 'resident', lifecycleOverride: '' });
    // 角色库改其它字段不影响三份分组各自的策略
    updateRole(db, shared.id, { enabled: false }, gen);
    expect(listTeams(db).map((team) => team.roles[0]?.lifecycle)).toEqual(['task', 'resident', 'resident']);
    expect(getRole(db, shared.id)).not.toHaveProperty('lifecycle');
    db.close();
  });
});
