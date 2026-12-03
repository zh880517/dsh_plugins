// M8 数据层守门（T1）：迁移 v4 语义（roles.lifecycle + rooms.scratch_dir，只追加；M9 v5 / M11 v6 /
// M12 v7 追加后版本号断言已对齐到 7）、旧库（v3）升级后既有角色回填 resident、lifecycle 字段校验（缺省/显式/
// 非法值）、角色 CRUD 的 lifecycle 读写与部分更新不回落。纯逻辑直测：内存 node:sqlite（旧库升级用
// 临时文件 + 手工 apply 前 3 段迁移），不碰 TEAMAGENTS_HOME，不碰宿主。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  MIGRATIONS,
  createRole,
  getRole,
  listRoles,
  migrateSchema,
  updateRole,
  type IdGen,
} from '../../plugins/teamagents/src/db.js';
import { FieldValidationError, readRoleInput, readRolePatch } from '../../plugins/teamagents/src/validation.js';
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

let tmp: string;

beforeAll(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'teamagents-db-lifecycle-'));
});

afterAll(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('迁移 v4 语义（M8：角色生命周期 + 会话临时目录；v5/v6 追加后版本号对齐）', () => {
  it('MIGRATIONS 已追加到 10 段（v4 只加 lifecycle/scratch_dir；v5–v10 只追加）；新库 user_version=9、迁移记录 [1..10]', () => {
    expect(MIGRATIONS).toHaveLength(10);
    const db = openMemoryDb();
    expect(db.userVersion()).toBe(10);
    expect(migrationVersions(db)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    // v4 两列就位：roles.lifecycle NOT NULL DEFAULT 'resident'；rooms.scratch_dir 可空
    const roleColumns = db.prepare('PRAGMA table_info(roles)').all() as Array<{ name: string; notnull: number; dflt_value: string | null }>;
    const lifecycle = roleColumns.find((column) => column.name === 'lifecycle');
    expect(lifecycle).toMatchObject({ notnull: 1, dflt_value: "'resident'" });
    const roomColumns = db.prepare('PRAGMA table_info(rooms)').all() as Array<{ name: string; notnull: number }>;
    expect(roomColumns.find((column) => column.name === 'scratch_dir')).toMatchObject({ notnull: 0 });
    db.close();
  });

  it('v3 库升级到 v10：既有角色 lifecycle 回填 resident、其余字段不丢；旧房间 scratch_dir 为 NULL', () => {
    const file = path.join(tmp, 'v3-upgrade.db');
    seedV3Database(file);

    const db = new NodeSqliteDb(file);
    migrateSchema(db);
    expect(db.userVersion()).toBe(10);
    expect(migrationVersions(db)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]); // v4–v9 各只追加一条记录

    // 既有角色数据原样保留，新列由 DEFAULT 回填 resident（这是本迁移唯一的回填语义）
    expect(getRole(db, 'role-old')).toMatchObject({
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
      lifecycle: 'resident',
    });
    const raw = db.prepare('SELECT lifecycle FROM roles WHERE id = ?').get('role-old') as { lifecycle: string };
    expect(raw.lifecycle).toBe('resident');

    // 旧库里的房间（v2/v3 时代写入）升级后 scratch_dir 为 NULL（不阻塞读，D32 降级口径）
    db.prepare(
      "INSERT INTO rooms (id, team_id, team_name, status, enabled_at, last_activity) VALUES ('s-old', NULL, NULL, 'active', 't0', 't0')",
    ).run();
    expect((db.prepare('SELECT scratch_dir FROM rooms WHERE id = ?').get('s-old') as { scratch_dir: string | null }).scratch_dir).toBeNull();
    db.close();

    // 重开幂等：再次 migrate 不重复追加迁移记录
    const reopened = new NodeSqliteDb(file);
    migrateSchema(reopened);
    expect(reopened.userVersion()).toBe(10);
    expect(migrationVersions(reopened)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    reopened.close();
  });

  it('旧角色升级后仍可正常读写（createRole/updateRole 带新列不撞 schema 差异）', () => {
    const file = path.join(tmp, 'v3-crud.db');
    seedV3Database(file);
    const db = new NodeSqliteDb(file);
    migrateSchema(db);
    const gen = makeIdGen();

    const fresh = createRole(db, { name: 'FreshTask', lifecycle: 'task' }, gen);
    expect(fresh.lifecycle).toBe('task');
    expect(updateRole(db, 'role-old', { name: 'OldDev2' }, gen)?.lifecycle).toBe('resident'); // 旧角色仍是 resident
    expect(listRoles(db).map((role) => `${role.name}:${role.lifecycle}`).sort()).toEqual(['FreshTask:task', 'OldDev2:resident']);
    db.close();
  });
});

describe('lifecycle 字段校验（validation.ts）', () => {
  it('readRoleInput：缺省 resident；显式 resident / task 都收', () => {
    expect(readRoleInput({ name: 'A' }).lifecycle).toBe('resident');
    expect(readRoleInput({ name: 'A', lifecycle: 'resident' }).lifecycle).toBe('resident');
    expect(readRoleInput({ name: 'A', lifecycle: 'task' }).lifecycle).toBe('task');
  });

  it('readRoleInput：非法值 → FieldValidationError（field=lifecycle，三段式前两段齐备）', () => {
    const badValues: unknown[] = ['TASK', 'one-shot', '', 'bogus', null, 42, true, {}];
    for (const lifecycle of badValues) {
      try {
        readRoleInput({ name: 'A', lifecycle });
        expect.unreachable(`lifecycle=${JSON.stringify(lifecycle)} 应当被拒绝`);
      } catch (error) {
        expect(error).toBeInstanceOf(FieldValidationError);
        const issue = (error as FieldValidationError).issue;
        expect(issue.field).toBe('lifecycle');
        expect(issue.summary).toContain('resident 或 task');
        expect(issue.hint.length).toBeGreaterThan(0);
        expect((error as FieldValidationError).message).toBe(issue.summary);
      }
    }
  });

  it('readRolePatch：字段缺席不改（patch 里没有 lifecycle）；出现才收、同样校验', () => {
    expect(readRolePatch({ name: 'A' })).not.toHaveProperty('lifecycle');
    expect(readRolePatch({})).toEqual({});
    expect(readRolePatch({ lifecycle: 'task' })).toEqual({ lifecycle: 'task' });
    expect(readRolePatch({ lifecycle: 'resident' })).toEqual({ lifecycle: 'resident' });
    for (const lifecycle of ['TASK', null, 1, false]) {
      expect(() => readRolePatch({ lifecycle })).toThrow(FieldValidationError);
    }
  });
});

describe('角色 lifecycle 存取（db.ts）', () => {
  it('createRole：缺省 resident、显式 task 落库；getRole/listRoles 一致读回', () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const resident = createRole(db, { name: 'Resident' }, gen);
    const oneShot = createRole(db, { name: 'OneShot', lifecycle: 'task' }, gen);
    expect(resident.lifecycle).toBe('resident');
    expect(oneShot.lifecycle).toBe('task');

    const raw = db.prepare('SELECT lifecycle FROM roles WHERE id = ?').get(oneShot.id) as { lifecycle: string };
    expect(raw.lifecycle).toBe('task');
    expect(getRole(db, resident.id)?.lifecycle).toBe('resident');
    expect(listRoles(db).map((role) => role.lifecycle)).toEqual(['resident', 'task']);
    db.close();
  });

  it('updateRole：只改出现的字段——改名不回落 lifecycle；显式改 task/resident 生效', () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const role = createRole(db, { name: 'Dev' }, gen);

    expect(updateRole(db, role.id, { lifecycle: 'task' }, gen)?.lifecycle).toBe('task');
    expect(updateRole(db, role.id, { name: 'Dev2' }, gen)?.lifecycle).toBe('task'); // 未提 lifecycle 保持原值
    expect(updateRole(db, role.id, { lifecycle: 'resident' }, gen)?.lifecycle).toBe('resident');
    expect(getRole(db, role.id)).toMatchObject({ name: 'Dev2', lifecycle: 'resident' });

    // 空 patch 是 no-op，不碰 lifecycle / updatedAt
    const before = getRole(db, role.id)!;
    expect(updateRole(db, role.id, {}, gen)).toEqual(before);
    db.close();
  });

  it('库列出现未知 lifecycle 值（历史脏数据）→ 读路径退回 resident，不抛错', () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const role = createRole(db, { name: 'Dirty' }, gen);
    db.prepare('UPDATE roles SET lifecycle = ? WHERE id = ?').run('legacy-value', role.id);
    expect(getRole(db, role.id)?.lifecycle).toBe('resident');
    expect(listRoles(db)[0]?.lifecycle).toBe('resident');
    db.close();
  });
});
