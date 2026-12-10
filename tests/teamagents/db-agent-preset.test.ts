// M9 数据层守门（T1）：迁移 v5（roles.agent_preset，只追加；M11 v6 追加后版本号断言已对齐到 6）、旧库（v4/v3）升级后既有角色
// 回填空串（= 继承 Lead 组合）、agentPreset 字段格式校验矩阵（空串合法 / 大写 / 空白 /
// 路径分隔符 / 超长 / 非字符串）、角色 CRUD 的 agentPreset 读写与部分更新不回落。
// 纯逻辑直测：内存 node:sqlite（旧库升级用临时文件 + 手工 apply 前 N 段迁移），
// 不碰 TEAMAGENTS_HOME，不碰宿主。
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
    roleId: () => `role-p${(n += 1)}`,
    teamId: () => `team-p${(n += 1)}`,
    now: () => `2026-12-02T01:00:00.${String((tick += 1)).padStart(4, '0')}Z`,
  };
}

/** 迁移记录版本号（升序） */
function migrationVersions(db: NodeSqliteDb): number[] {
  return (db.prepare('SELECT version FROM ta_migrations ORDER BY version ASC').all() as Array<{ version: number }>).map(
    (row) => row.version,
  );
}

/**
 * 建一个只到 v4 的库：手工 apply 前四段迁移 + 一条 M8 时代的老角色（带 lifecycle 列），
 * 模拟 M8 已发版后的真实库（升级到 v5/v6 时只需各追加 agent_preset / avatar 列）。
 */
function seedV4Database(file: string): void {
  const raw = new DatabaseSync(file);
  raw.exec('PRAGMA foreign_keys = ON');
  for (const migration of MIGRATIONS.slice(0, 4)) raw.exec(migration);
  for (const version of [1, 2, 3, 4]) {
    raw.prepare('INSERT INTO ta_migrations (version, applied_at) VALUES (?, ?)').run(version, '2026-12-01T00:00:00.0000Z');
  }
  raw
    .prepare(
      'INSERT INTO roles (id, name, description, prompt, provider, model, reasoning_effort, color, sort, enabled, lifecycle, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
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
      '2026-12-01T00:00:00.0001Z',
      '2026-12-01T00:00:00.0001Z',
    );
  raw.exec('PRAGMA user_version = 4');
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
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'teamagents-db-agent-preset-'));
});

afterAll(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('迁移 v5（M9：角色绑定 Agent preset）', () => {
  it('MIGRATIONS 只追加到 13 段；新库 user_version=13、迁移记录 [1..13]；roles.agent_preset NOT NULL DEFAULT 空串', () => {
    expect(MIGRATIONS).toHaveLength(13);
    const db = openMemoryDb();
    expect(db.userVersion()).toBe(13);
    expect(migrationVersions(db)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
    const roleColumns = db.prepare('PRAGMA table_info(roles)').all() as Array<{
      name: string;
      notnull: number;
      dflt_value: string | null;
    }>;
    // v5 只加 agent_preset 一列；v4 的 lifecycle 已被 v11（M24 / D80）删除，两列不再共存
    expect(roleColumns.find((column) => column.name === 'agent_preset')).toMatchObject({ notnull: 1, dflt_value: "''" });
    expect(roleColumns.find((column) => column.name === 'lifecycle')).toBeUndefined();
    db.close();
  });

  it('v4 库升级到 v13：既有角色 agent_preset 与 avatar 回填空串（继承 Lead / 自动头像），其余字段不丢、lifecycle 列被删除；重开幂等', () => {
    const file = path.join(tmp, 'v4-upgrade.db');
    seedV4Database(file);

    const db = new NodeSqliteDb(file);
    migrateSchema(db);
    expect(db.userVersion()).toBe(13);
    expect(migrationVersions(db)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]); // v5–v12 各只追加一条记录

    // M8 角色数据原样保留；新列由 DEFAULT 回填空串（旧房间语义 = 继承 Lead 组合，D36；avatar 空 = 自动头像）
    // v11 删掉 lifecycle：升级后的角色不再带生命周期字段（会话策略只在分组里）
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
      agentPreset: '',
      avatar: '',
    });
    expect(getRole(db, 'role-old')).not.toHaveProperty('lifecycle');
    const raw = db.prepare('SELECT agent_preset, avatar FROM roles WHERE id = ?').get('role-old') as {
      agent_preset: string;
      avatar: string;
    };
    expect(raw).toEqual({ agent_preset: '', avatar: '' });
    db.close();

    // 重开幂等：再次 migrate 不重复追加迁移记录
    const reopened = new NodeSqliteDb(file);
    migrateSchema(reopened);
    expect(reopened.userVersion()).toBe(13);
    expect(migrationVersions(reopened)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
    reopened.close();
  });

  it('v3 库跨三代升级到 v13：agent_preset 与 avatar 回填空串、lifecycle 列被删除，顺序迁移记录 [1..13]', () => {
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
    const file = path.join(tmp, 'v4-crud.db');
    seedV4Database(file);
    const db = new NodeSqliteDb(file);
    migrateSchema(db);
    const gen = makeIdGen();

    const fresh = createRole(db, { name: 'FreshPreset', agentPreset: 'cordis' }, gen);
    expect(fresh.agentPreset).toBe('cordis');
    expect(updateRole(db, 'role-old', { name: 'OldDev2' }, gen)?.agentPreset).toBe(''); // 旧角色仍是继承
    expect(listRoles(db).map((role) => `${role.name}:${role.agentPreset}`).sort()).toEqual(['FreshPreset:cordis', 'OldDev2:']);
    db.close();
  });
});

describe('agentPreset 字段校验（validation.ts）', () => {
  it('readRoleInput：缺省空串；显式空串/null 合法（继承 Lead）；合法 id 原样收下', () => {
    expect(readRoleInput({ name: 'A' }).agentPreset).toBe('');
    expect(readRoleInput({ name: 'A', agentPreset: '' }).agentPreset).toBe('');
    expect(readRoleInput({ name: 'A', agentPreset: null }).agentPreset).toBe('');
    for (const id of ['cordis', 'role-doc', 'a', 'a.b_c-d', 'r1.node_2', '0abc']) {
      expect(readRoleInput({ name: 'A', agentPreset: id }).agentPreset).toBe(id);
    }
    // 边界：64 字符合法、65 字符拒绝
    const max64 = `r${'a'.repeat(63)}`;
    expect(max64).toHaveLength(64);
    expect(readRoleInput({ name: 'A', agentPreset: max64 }).agentPreset).toBe(max64);
  });

  it('readRoleInput：非法值 → FieldValidationError（field=agentPreset，三段式前两段齐备，不落库）', () => {
    const tooLong = `r${'a'.repeat(64)}`; // 65 字符
    const badValues: unknown[] = [
      'Cordis', // 大写
      'a b', // 空白
      ' a', // 前置空格
      'a ', // 尾随空格
      'a\tb', // Tab
      'a/b', // 路径分隔符
      'a\\b', // Windows 路径分隔符
      '.hidden', // 点开头
      '-dash', // 连字符开头
      '_under', // 下划线开头
      '角色', // 非 ASCII
      'a:b', // 冒号
      tooLong,
      1, // 非字符串
      true,
      [],
      {},
    ];
    for (const value of badValues) {
      try {
        readRoleInput({ name: 'A', agentPreset: value });
        expect.unreachable(`agentPreset=${JSON.stringify(value)} 应当被拒绝`);
      } catch (error) {
        expect(error).toBeInstanceOf(FieldValidationError);
        const issue = (error as FieldValidationError).issue;
        expect(issue.field).toBe('agentPreset');
        expect(issue.summary.length).toBeGreaterThan(0);
        expect(issue.hint.length).toBeGreaterThan(0);
        expect((error as FieldValidationError).message).toBe(issue.summary);
      }
    }
  });

  it('readRolePatch：字段缺席不改；出现才收（含 null 清空），同样跑格式校验', () => {
    expect(readRolePatch({ name: 'A' })).not.toHaveProperty('agentPreset');
    expect(readRolePatch({})).toEqual({});
    expect(readRolePatch({ agentPreset: 'cordis' })).toEqual({ agentPreset: 'cordis' });
    expect(readRolePatch({ agentPreset: '' })).toEqual({ agentPreset: '' });
    expect(readRolePatch({ agentPreset: null })).toEqual({ agentPreset: '' });
    for (const agentPreset of ['Cordis', 'a b', 1, false]) {
      expect(() => readRolePatch({ agentPreset })).toThrow(FieldValidationError);
    }
  });
});

describe('角色 agentPreset 存取（db.ts）', () => {
  it('createRole 缺省空串；显式 id 落库；getRole/listRoles 读回一致', () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const inherit = createRole(db, { name: 'Inherit' }, gen);
    const bound = createRole(db, { name: 'Bound', agentPreset: 'cordis' }, gen);
    expect(inherit.agentPreset).toBe('');
    expect(bound.agentPreset).toBe('cordis');

    const raw = db.prepare('SELECT agent_preset FROM roles WHERE id = ?').get(bound.id) as { agent_preset: string };
    expect(raw.agent_preset).toBe('cordis');
    expect(getRole(db, inherit.id)?.agentPreset).toBe('');
    expect(listRoles(db).map((role) => role.agentPreset)).toEqual(['', 'cordis']);
    db.close();
  });

  it('updateRole：未提 agentPreset 不回落；显式改/清空生效；空 patch 是 no-op', () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const role = createRole(db, { name: 'Dev', agentPreset: 'cordis' }, gen);

    expect(updateRole(db, role.id, { name: 'Dev2' }, gen)?.agentPreset).toBe('cordis'); // 未提就保持
    expect(updateRole(db, role.id, { agentPreset: 'reviewer' }, gen)?.agentPreset).toBe('reviewer');
    expect(updateRole(db, role.id, { agentPreset: null }, gen)?.agentPreset).toBe(''); // null = 清空为继承
    expect(getRole(db, role.id)).toMatchObject({ name: 'Dev2', agentPreset: '' });

    const before = getRole(db, role.id)!;
    expect(updateRole(db, role.id, {}, gen)).toEqual(before); // 空 patch 不动 agentPreset / updatedAt
    db.close();
  });

  it('非法 agentPreset 经 createRole/updateRole 同样被拒且不落库', () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    expect(() => createRole(db, { name: 'Bad', agentPreset: 'Bad Id' }, gen)).toThrow(FieldValidationError);
    expect(listRoles(db)).toHaveLength(0);

    const role = createRole(db, { name: 'Good' }, gen);
    expect(() => updateRole(db, role.id, { agentPreset: 'a/b' }, gen)).toThrow(FieldValidationError);
    expect(getRole(db, role.id)?.agentPreset).toBe(''); // 被拒的更新不落库
    db.close();
  });
});
