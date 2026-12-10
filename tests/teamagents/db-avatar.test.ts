// M11 数据层守门（T1）：迁移 v6（roles.avatar，只追加）、旧库（v5/v3）升级后既有角色回填空串
// （空串 = 自动头像：客户端按角色名散列，老角色免回填）、8 个内置头像 id 的 allowlist、avatar 字段
// 校验矩阵（空串/null 合法 / 8 个 id / 非法值拒绝 / 非字符串）、角色 CRUD 的 avatar 读写与部分更新
// 不回落。纯逻辑直测：内存 node:sqlite（旧库升级用临时文件 + 手工 apply 前 N 段迁移），
// 不碰 TEAMAGENTS_HOME，不碰宿主。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isRoleAvatar, ROLE_AVATARS } from '../../plugins/teamagents/src/constants.js';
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
    roleId: () => `role-av${(n += 1)}`,
    teamId: () => `team-av${(n += 1)}`,
    now: () => `2026-12-02T02:00:00.${String((tick += 1)).padStart(4, '0')}Z`,
  };
}

/** 迁移记录版本号（升序） */
function migrationVersions(db: NodeSqliteDb): number[] {
  return (db.prepare('SELECT version FROM ta_migrations ORDER BY version ASC').all() as Array<{ version: number }>).map(
    (row) => row.version,
  );
}

/**
 * 建一个只到 v5 的库：手工 apply 前五段迁移 + 一条 M9 时代的老角色（带 lifecycle/agent_preset），
 * 模拟 v1.4.0 已发版后的真实库（升级到 v6/v7 时只需追加 avatar 与流水线列）。
 */
function seedV5Database(file: string): void {
  const raw = new DatabaseSync(file);
  raw.exec('PRAGMA foreign_keys = ON');
  for (const migration of MIGRATIONS.slice(0, 5)) raw.exec(migration);
  for (const version of [1, 2, 3, 4, 5]) {
    raw.prepare('INSERT INTO ta_migrations (version, applied_at) VALUES (?, ?)').run(version, '2026-12-01T00:00:00.0000Z');
  }
  raw
    .prepare(
      'INSERT INTO roles (id, name, description, prompt, provider, model, reasoning_effort, color, sort, enabled, lifecycle, agent_preset, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .run(
      'role-old',
      'OldDev',
      '老角色',
      '旧章程',
      'deepseek',
      'deepseek-chat',
      'high',
      'violet',
      7,
      1,
      'task',
      'cordis',
      '2026-12-01T00:00:00.0001Z',
      '2026-12-01T00:00:00.0001Z',
    );
  raw.exec('PRAGMA user_version = 5');
  raw.close();
}

/** 建一个只到 v3 的库（M7 时代）：清一色旧列，验「跨两代」顺序迁移不丢数据 */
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
    .run('role-v3', 'V3Dev', '', '', '', '', '', 'blue', 0, 1, '2026-12-01T00:00:00.0001Z', '2026-12-01T00:00:00.0001Z');
  raw.exec('PRAGMA user_version = 3');
  raw.close();
}

let tmp: string;

beforeAll(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'teamagents-db-avatar-'));
});

afterAll(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('迁移 v6（M11：角色内置卡通头像）', () => {
  it('MIGRATIONS 只追加到 13 段；新库 user_version=13、迁移记录 [1..13]；roles.avatar NOT NULL DEFAULT 空串', () => {
    expect(MIGRATIONS).toHaveLength(13);
    const db = openMemoryDb();
    expect(db.userVersion()).toBe(13);
    expect(migrationVersions(db)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
    const roleColumns = db.prepare('PRAGMA table_info(roles)').all() as Array<{
      name: string;
      notnull: number;
      dflt_value: string | null;
    }>;
    // v6 只加 avatar 一列；agent_preset（v5）仍在，v4 的 lifecycle 已被 v11（M24 / D80）删除
    expect(roleColumns.find((column) => column.name === 'avatar')).toMatchObject({ notnull: 1, dflt_value: "''" });
    expect(roleColumns.find((column) => column.name === 'agent_preset')).toMatchObject({ notnull: 1, dflt_value: "''" });
    expect(roleColumns.find((column) => column.name === 'lifecycle')).toBeUndefined();
    db.close();
  });

  it('v5 库升级到 v13：既有角色 avatar 回填空串（自动头像），其余字段不丢、lifecycle 列被删除；重开幂等', () => {
    const file = path.join(tmp, 'v5-upgrade.db');
    seedV5Database(file);

    const db = new NodeSqliteDb(file);
    migrateSchema(db);
    expect(db.userVersion()).toBe(13);
    expect(migrationVersions(db)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]); // v6–v12 各只追加一条记录

    // M9 角色数据原样保留；新列由 DEFAULT 回填空串——老角色升级后自动获得头像（客户端按名散列）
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
      agentPreset: 'cordis',
      avatar: '',
    });
    expect(getRole(db, 'role-old')).not.toHaveProperty('lifecycle');
    const raw = db.prepare('SELECT agent_preset, avatar FROM roles WHERE id = ?').get('role-old') as {
      agent_preset: string;
      avatar: string;
    };
    expect(raw).toEqual({ agent_preset: 'cordis', avatar: '' });
    db.close();

    // 重开幂等：再次 migrate 不重复追加迁移记录
    const reopened = new NodeSqliteDb(file);
    migrateSchema(reopened);
    expect(reopened.userVersion()).toBe(13);
    expect(migrationVersions(reopened)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
    reopened.close();
  });

  it('v3 库跨三代升级到 v13：agent_preset 与 avatar 回填空串、lifecycle 列被删除，记录 [1..13]', () => {
    const file = path.join(tmp, 'v3-upgrade.db');
    seedV3Database(file);

    const db = new NodeSqliteDb(file);
    migrateSchema(db);
    expect(db.userVersion()).toBe(13);
    expect(migrationVersions(db)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
    expect(getRole(db, 'role-v3')).toMatchObject({ name: 'V3Dev', agentPreset: '', avatar: '' });
    expect(getRole(db, 'role-v3')).not.toHaveProperty('lifecycle');
    db.close();
  });

  it('升级后的库可正常 CRUD（createRole/updateRole 带新列不撞 schema 差异）', () => {
    const file = path.join(tmp, 'v5-crud.db');
    seedV5Database(file);
    const db = new NodeSqliteDb(file);
    migrateSchema(db);
    const gen = makeIdGen();

    const fresh = createRole(db, { name: 'FreshAvatar', avatar: 'long' }, gen);
    expect(fresh.avatar).toBe('long');
    expect(updateRole(db, 'role-old', { name: 'OldDev2' }, gen)?.avatar).toBe(''); // 旧角色仍是自动头像
    expect(listRoles(db).map((role) => `${role.name}:${role.avatar}`).sort()).toEqual(['FreshAvatar:long', 'OldDev2:']);
    db.close();
  });
});

describe('内置头像 allowlist（constants.ts）', () => {
  it('8 个头像 id，顺序与设计（整体替换后的卡通人头像）一致', () => {
    expect(ROLE_AVATARS).toEqual(['short', 'long', 'bun', 'curly', 'cap', 'glasses', 'beard', 'headset']);
    expect(new Set(ROLE_AVATARS).size).toBe(8);
  });

  it('isRoleAvatar：8 个 id 为真；空串、大小写变体、未知名、非 ASCII 为假', () => {
    for (const avatar of ROLE_AVATARS) expect(isRoleAvatar(avatar), avatar).toBe(true);
    for (const bad of ['', 'Short', 'SHORT', 'dog', 'short ', ' short', '恐龙', 'cap2']) {
      expect(isRoleAvatar(bad), bad).toBe(false);
    }
  });
});

describe('avatar 字段校验（validation.ts）', () => {
  it('readRoleInput：缺省空串（自动）；显式空串/null 合法；8 个内置 id 原样收下', () => {
    expect(readRoleInput({ name: 'A' }).avatar).toBe('');
    expect(readRoleInput({ name: 'A', avatar: '' }).avatar).toBe('');
    expect(readRoleInput({ name: 'A', avatar: null }).avatar).toBe('');
    for (const avatar of ROLE_AVATARS) {
      expect(readRoleInput({ name: 'A', avatar }).avatar).toBe(avatar);
    }
  });

  it('readRoleInput：非法值 → FieldValidationError（field=avatar，summary/hint 齐备，hint 列出 8 个可选值）', () => {
    const badValues: unknown[] = ['Short', 'short ', ' short', 'dog', '恐龙', 'unknown', 1, true, [], {}];
    for (const avatar of badValues) {
      try {
        readRoleInput({ name: 'A', avatar });
        expect.unreachable(`avatar=${JSON.stringify(avatar)} 应当被拒绝`);
      } catch (error) {
        expect(error).toBeInstanceOf(FieldValidationError);
        const issue = (error as FieldValidationError).issue;
        expect(issue.field).toBe('avatar');
        expect(issue.summary.length).toBeGreaterThan(0);
        expect(issue.hint.length).toBeGreaterThan(0);
        for (const known of ROLE_AVATARS) expect(issue.hint).toContain(known);
        expect(issue.hint).toContain('空串');
        expect((error as FieldValidationError).message).toBe(issue.summary);
      }
    }
  });

  it('readRolePatch：字段缺席不改；出现才收（含 null 清空为自动），同样跑 allowlist 校验', () => {
    expect(readRolePatch({ name: 'A' })).not.toHaveProperty('avatar');
    expect(readRolePatch({})).toEqual({});
    expect(readRolePatch({ avatar: 'cap' })).toEqual({ avatar: 'cap' });
    expect(readRolePatch({ avatar: '' })).toEqual({ avatar: '' });
    expect(readRolePatch({ avatar: null })).toEqual({ avatar: '' });
    for (const avatar of ['Headset', 'dog', 1, false, {}]) {
      expect(() => readRolePatch({ avatar })).toThrow(FieldValidationError);
    }
  });
});

describe('角色 avatar 存取（db.ts）', () => {
  it('createRole 缺省空串（自动）；显式 id 落库；getRole/listRoles 读回一致', () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const auto = createRole(db, { name: 'Auto' }, gen);
    const fox = createRole(db, { name: 'Fox', avatar: 'long', color: 'amber' }, gen);
    expect(auto.avatar).toBe('');
    expect(fox.avatar).toBe('long');

    const raw = db.prepare('SELECT avatar FROM roles WHERE id = ?').get(fox.id) as { avatar: string };
    expect(raw.avatar).toBe('long');
    expect(getRole(db, auto.id)?.avatar).toBe('');
    expect(listRoles(db).map((role) => role.avatar)).toEqual(['', 'long']);
    db.close();
  });

  it('updateRole：未提 avatar 不回落；显式改/清空（自动）生效；空 patch 是 no-op', () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const role = createRole(db, { name: 'Dev', avatar: 'bun' }, gen);

    expect(updateRole(db, role.id, { name: 'Dev2' }, gen)?.avatar).toBe('bun'); // 未提就保持
    expect(updateRole(db, role.id, { avatar: 'beard' }, gen)?.avatar).toBe('beard');
    expect(updateRole(db, role.id, { avatar: null }, gen)?.avatar).toBe(''); // null = 清空为自动
    expect(getRole(db, role.id)).toMatchObject({ name: 'Dev2', avatar: '' });

    const before = getRole(db, role.id)!;
    expect(updateRole(db, role.id, {}, gen)).toEqual(before); // 空 patch 不动 avatar / updatedAt
    db.close();
  });

  it('非法 avatar 经 createRole/updateRole 同样被拒且不落库', () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    expect(() => createRole(db, { name: 'Bad', avatar: 'Dog' }, gen)).toThrow(FieldValidationError);
    expect(listRoles(db)).toHaveLength(0);

    const role = createRole(db, { name: 'Good', avatar: 'short' }, gen);
    expect(() => updateRole(db, role.id, { avatar: 'dragon' }, gen)).toThrow(FieldValidationError);
    expect(getRole(db, role.id)?.avatar).toBe('short'); // 被拒的更新不落库
    db.close();
  });
});
