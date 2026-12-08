// M13 / D60 数据层守门（M24 / D80 收口后重写）：迁移 v8（team_members.lifecycle 三态覆盖列，只追加、
// 旧分组默认 ''）与 v11（删 roles.lifecycle——分组覆盖成为会话策略的**唯一**来源）、三态往返
// （create/update/list/get）、members 与 roleIds 二选一、生效值 = 覆盖 ?? 常驻、删角色级联不受影响。
// 纯逻辑直测：内存 node:sqlite（v7→v11 升级用临时文件 + 手工 apply 前 7 段迁移），
// 不碰 TEAMAGENTS_HOME，不碰宿主。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  MIGRATIONS,
  UnknownRoleIdsError,
  createRole,
  createTeam,
  deleteRole,
  getRole,
  getTeam,
  listTeams,
  migrateSchema,
  updateRole,
  updateTeam,
  type IdGen,
} from '../../plugins/teamagents/src/db.js';
import { enableRoom, getRoomState, type RoomEnableDeps } from '../../plugins/teamagents/src/rooms.js';
import { FieldValidationError } from '../../plugins/teamagents/src/validation.js';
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
    roleId: () => `role-m13-${(n += 1)}`,
    teamId: () => `team-m13-${(n += 1)}`,
    now: () => `2026-12-03T00:00:00.${String((tick += 1)).padStart(4, '0')}Z`,
  };
}

/** 迁移记录版本号（升序） */
function migrationVersions(db: NodeSqliteDb): number[] {
  return (db.prepare('SELECT version FROM ta_migrations ORDER BY version ASC').all() as Array<{ version: number }>).map(
    (row) => row.version,
  );
}

/** 造一个只到 v7 的库（M12 时代）：手工 apply 前 7 段迁移 + 角色/分组/成员各一条，模拟升级现场 */
function seedV7Database(file: string): void {
  const raw = new DatabaseSync(file);
  raw.exec('PRAGMA foreign_keys = ON');
  for (const migration of MIGRATIONS.slice(0, 7)) raw.exec(migration);
  for (const version of [1, 2, 3, 4, 5, 6, 7]) {
    raw.prepare('INSERT INTO ta_migrations (version, applied_at) VALUES (?, ?)').run(version, '2026-12-02T00:00:00.0000Z');
  }
  raw
    .prepare(
      'INSERT INTO roles (id, name, description, prompt, provider, model, reasoning_effort, color, sort, enabled, created_at, updated_at, lifecycle, agent_preset, avatar) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .run('role-old-resident', 'OldResident', '老常驻', '旧章程', '', '', '', 'blue', 0, 1, '2026-12-02T00:00:00.0001Z', '2026-12-02T00:00:00.0001Z', 'resident', '', '');
  raw
    .prepare(
      'INSERT INTO roles (id, name, description, prompt, provider, model, reasoning_effort, color, sort, enabled, created_at, updated_at, lifecycle, agent_preset, avatar) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .run('role-old-task', 'OldTask', '老单任务', '', '', '', '', 'green', 0, 1, '2026-12-02T00:00:00.0002Z', '2026-12-02T00:00:00.0002Z', 'task', '', '');
  raw.prepare('INSERT INTO teams (id, name, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(
    'team-old',
    '老分组',
    '升级前建的组',
    '2026-12-02T00:00:00.0003Z',
    '2026-12-02T00:00:00.0003Z',
  );
  // v7 的 team_members 还没有 lifecycle 列（v8 才加）
  raw.prepare('INSERT INTO team_members (team_id, role_id, sort) VALUES (?, ?, ?)').run('team-old', 'role-old-task', 0);
  raw.prepare('INSERT INTO team_members (team_id, role_id, sort) VALUES (?, ?, ?)').run('team-old', 'role-old-resident', 1);
  raw.exec('PRAGMA user_version = 7');
  raw.close();
}

let tmp: string;

beforeAll(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'teamagents-db-team-lifecycle-'));
});

afterAll(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('迁移 v8（M13：分组级成员会话策略覆盖，只追加）', () => {
  it('MIGRATIONS 已追加到 12 段；新库 user_version=12、迁移记录 [1..12]；team_members.lifecycle NOT NULL DEFAULT 空串', () => {
    expect(MIGRATIONS).toHaveLength(12);
    const db = openMemoryDb();
    expect(db.userVersion()).toBe(12);
    expect(migrationVersions(db)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    const columns = db.prepare('PRAGMA table_info(team_members)').all() as Array<{ name: string; notnull: number; dflt_value: string | null }>;
    expect(columns.find((column) => column.name === 'lifecycle')).toMatchObject({ notnull: 1, dflt_value: "''" });
    db.close();
  });

  it('v7 库升级到 v12：既有分组/成员全保留，lifecycle 列由 DEFAULT 回填空串（未覆盖 → 常驻），roles.lifecycle 被删列', () => {
    const file = path.join(tmp, 'v7-upgrade.db');
    seedV7Database(file);

    const db = new NodeSqliteDb(file);
    migrateSchema(db);
    expect(db.userVersion()).toBe(12);
    expect(migrationVersions(db)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]); // v8–v12 各只追加一条记录

    // 旧成员行由 DEFAULT 回填 ''（不是 NULL、不是 resident/task 覆盖）
    const raw = db.prepare('SELECT role_id, lifecycle FROM team_members WHERE team_id = ? ORDER BY sort ASC').all('team-old') as Array<{
      role_id: string;
      lifecycle: string;
    }>;
    expect(raw).toEqual([
      { role_id: 'role-old-task', lifecycle: '' },
      { role_id: 'role-old-resident', lifecycle: '' },
    ]);

    // 读路径派生（M24 / D80）：覆盖 '' → 生效值 = 常驻——v7 时代角色库里的 task 不再提供默认值
    const team = getTeam(db, 'team-old')!;
    expect(team.name).toBe('老分组');
    expect(team.roles.map((entry) => [entry.roleId, entry.lifecycle, entry.lifecycleOverride])).toEqual([
      ['role-old-task', 'resident', ''],
      ['role-old-resident', 'resident', ''],
    ]);
    expect(listTeams(db).find((entry) => entry.id === 'team-old')).toEqual(team);
    // 角色库侧已无 lifecycle 列：旧角色的 task 设置随 v11 一起消失
    const roleColumns = db.prepare('PRAGMA table_info(roles)').all() as Array<{ name: string }>;
    expect(roleColumns.map((column) => column.name)).not.toContain('lifecycle');
    expect(getRole(db, 'role-old-task')).not.toHaveProperty('lifecycle');

    // 旧分组的覆盖值仍可写：升级后立刻能给成员加覆盖
    const updated = updateTeam(db, 'team-old', { members: [{ roleId: 'role-old-resident', lifecycle: 'task' }, { roleId: 'role-old-task' }] }, makeIdGen());
    expect(updated?.roles.map((entry) => [entry.lifecycle, entry.lifecycleOverride])).toEqual([
      ['task', 'task'],
      ['resident', ''],
    ]);
    db.close();

    // 重开幂等：再次 migrate 不重复追加迁移记录
    const reopened = new NodeSqliteDb(file);
    migrateSchema(reopened);
    expect(reopened.userVersion()).toBe(12);
    expect(migrationVersions(reopened)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    reopened.close();
  });

  it('v8 列的脏数据（未知值）读路径按未覆盖退回常驻，不崩', () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const role = createRole(db, { name: 'Dirty' }, gen);
    const team = createTeam(db, { name: 'T', roleIds: [role.id] }, gen);
    db.prepare('UPDATE team_members SET lifecycle = ? WHERE team_id = ?').run('weird', team.id);
    expect(getTeam(db, team.id)?.roles[0]).toMatchObject({ lifecycle: 'resident', lifecycleOverride: '' });
    db.prepare('UPDATE team_members SET lifecycle = ? WHERE team_id = ?').run('', team.id);
    expect(getTeam(db, team.id)?.roles[0]).toMatchObject({ lifecycle: 'resident', lifecycleOverride: '' });
    db.close();
  });
});

describe('三态往返（M24 / D80：\'\' = 未覆盖 → 常驻，task / resident = 覆盖）', () => {
  it('createTeam 用 members 落覆盖：生效值=覆盖值，覆盖值原样读回；省略 lifecycle = 常驻', () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const firstRole = createRole(db, { name: 'FirstRole' }, gen);
    const secondRole = createRole(db, { name: 'SecondRole' }, gen);
    const thirdRole = createRole(db, { name: 'ThirdRole' }, gen);
    const team = createTeam(
      db,
      {
        name: '三态组',
        members: [
          { roleId: firstRole.id, lifecycle: 'task' },
          { roleId: secondRole.id, lifecycle: 'resident' },
          { roleId: thirdRole.id },
        ],
      },
      gen,
    );
    expect(team.roles.map((entry) => [entry.roleId, entry.lifecycle, entry.lifecycleOverride])).toEqual([
      [firstRole.id, 'task', 'task'],
      [secondRole.id, 'resident', 'resident'],
      [thirdRole.id, 'resident', ''],
    ]);
    expect(getTeam(db, team.id)).toEqual(team);
    expect(listTeams(db)).toEqual([team]);
    db.close();
  });

  it('updateTeam 覆盖三态逐项切换（task → resident → \'\'）；roleIds 路径**沿用既有覆盖**（F1）', () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const role = createRole(db, { name: 'Dev' }, gen); // 角色库没有生命周期：未覆盖 = 常驻
    const team = createTeam(db, { name: 'T', members: [{ roleId: role.id, lifecycle: 'task' }] }, gen);
    expect(team.roles[0]).toMatchObject({ lifecycle: 'task', lifecycleOverride: 'task' });

    const resident = updateTeam(db, team.id, { members: [{ roleId: role.id, lifecycle: 'resident' }] }, gen);
    expect(resident?.roles[0]).toMatchObject({ lifecycle: 'resident', lifecycleOverride: 'resident' });

    const follow = updateTeam(db, team.id, { members: [{ roleId: role.id, lifecycle: '' }] }, gen);
    expect(follow?.roles[0]).toMatchObject({ lifecycle: 'resident', lifecycleOverride: '' });

    const overrideAgain = updateTeam(db, team.id, { members: [{ roleId: role.id, lifecycle: 'task' }] }, gen);
    expect(overrideAgain?.roles[0]).toMatchObject({ lifecycle: 'task', lifecycleOverride: 'task' });

    // roleIds（旧入口）是纯选择/排序：按 roleId 沿用既有覆盖，**不清空**（F1 修复后语义）
    const viaRoleIds = updateTeam(db, team.id, { roleIds: [role.id] }, gen);
    expect(viaRoleIds?.roles[0]).toMatchObject({ lifecycle: 'task', lifecycleOverride: 'task' });

    // 只有显式 members 的 '' 才清空覆盖
    const cleared = updateTeam(db, team.id, { members: [{ roleId: role.id, lifecycle: '' }] }, gen);
    expect(cleared?.roles[0]).toMatchObject({ lifecycle: 'resident', lifecycleOverride: '' });
    db.close();
  });

  it('roleIds 路径按成员集合沿用/丢弃覆盖（F1）：保留项覆盖不变、重排不丢、移除项连覆盖丢弃', () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const a = createRole(db, { name: 'KeepA' }, gen);
    const b = createRole(db, { name: 'KeepB' }, gen);
    const c = createRole(db, { name: 'DropC' }, gen);
    const team = createTeam(
      db,
      {
        name: 'T',
        members: [
          { roleId: a.id, lifecycle: 'task' }, // 覆盖成单任务
          { roleId: b.id, lifecycle: 'resident' }, // 覆盖成常驻
          { roleId: c.id }, // 未覆盖 → 常驻
        ],
      },
      gen,
    );
    expect(team.roles.map((entry) => [entry.roleId, entry.lifecycle, entry.lifecycleOverride])).toEqual([
      [a.id, 'task', 'task'],
      [b.id, 'resident', 'resident'],
      [c.id, 'resident', ''],
    ]);

    // 1) roleIds 重排：覆盖随角色保留（不是随位置）
    const reordered = updateTeam(db, team.id, { roleIds: [c.id, b.id, a.id] }, gen);
    expect(reordered?.roles.map((entry) => [entry.roleId, entry.lifecycle, entry.lifecycleOverride])).toEqual([
      [c.id, 'resident', ''],
      [b.id, 'resident', 'resident'],
      [a.id, 'task', 'task'],
    ]);

    // 2) roleIds 移除 c：a/b 的覆盖保留，c 连同其覆盖丢弃
    const removed = updateTeam(db, team.id, { roleIds: [a.id, b.id] }, gen);
    expect(removed?.roles.map((entry) => [entry.roleId, entry.lifecycle, entry.lifecycleOverride])).toEqual([
      [a.id, 'task', 'task'],
      [b.id, 'resident', 'resident'],
    ]);

    // 3) 仅改名不碰成员：覆盖与顺序保留
    const renamed = updateTeam(db, team.id, { name: 'T2' }, gen);
    expect(renamed?.roles.map((entry) => entry.lifecycleOverride)).toEqual(['task', 'resident']);
    db.close();
  });

  it('分组覆盖是唯一来源（M24 / D80）：改覆盖立刻反映，未覆盖成员恒为常驻、角色库无 lifecycle 可改', () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const first = createRole(db, { name: 'First' }, gen);
    const second = createRole(db, { name: 'Second' }, gen);
    const team = createTeam(
      db,
      {
        name: '混合组',
        members: [
          { roleId: first.id },
          { roleId: second.id, lifecycle: 'task' },
        ],
      },
      gen,
    );
    expect(team.roles.map((entry) => entry.lifecycle)).toEqual(['resident', 'task']);

    // 名册不是快照：改分组的覆盖后 listTeams/getTeam 立刻反映
    updateTeam(db, team.id, { members: [{ roleId: first.id, lifecycle: 'task' }, { roleId: second.id, lifecycle: 'resident' }] }, gen);
    expect(getTeam(db, team.id)?.roles.map((entry) => [entry.lifecycle, entry.lifecycleOverride])).toEqual([
      ['task', 'task'],
      ['resident', 'resident'],
    ]);

    // 角色库侧没有任何生命周期可改：改别的字段不改变生效值
    updateRole(db, first.id, { description: '改过描述', agentPreset: 'cordis' }, gen);
    expect(getTeam(db, team.id)?.roles.map((entry) => entry.lifecycle)).toEqual(['task', 'resident']);
    expect(getRole(db, first.id)).not.toHaveProperty('lifecycle');
    db.close();
  });

  it('members 顺序即成员顺序（去重保序由校验层负责）；update 不改成员时覆盖保留', () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const a = createRole(db, { name: 'A' }, gen);
    const b = createRole(db, { name: 'B' }, gen);
    const c = createRole(db, { name: 'C' }, gen);
    const team = createTeam(
      db,
      {
        name: 'T',
        members: [
          { roleId: c.id, lifecycle: 'task' },
          { roleId: a.id, lifecycle: 'resident' },
          { roleId: b.id },
        ],
      },
      gen,
    );
    expect(team.roles.map((entry) => entry.roleId)).toEqual([c.id, a.id, b.id]);

    const renamed = updateTeam(db, team.id, { name: 'T2' }, gen);
    expect(renamed?.roles.map((entry) => [entry.roleId, entry.lifecycleOverride])).toEqual([
      [c.id, 'task'],
      [a.id, 'resident'],
      [b.id, ''],
    ]);
    expect(renameNoopPrecision(renamed!, team)).toBe(true);
    db.close();
  });
});

/** 改名后名册覆盖与顺序不变（防止局部更新意外重置成员表） */
function renameNoopPrecision(after: NonNullable<ReturnType<typeof getTeam>>, before: NonNullable<ReturnType<typeof getTeam>>): boolean {
  return (
    after.roles.length === before.roles.length &&
    before.roles.every(
      (entry, index) =>
        entry.roleId === after.roles[index]!.roleId && entry.lifecycleOverride === after.roles[index]!.lifecycleOverride,
    )
  );
}

describe('校验与错误（members / roleIds 二选一、三态白名单、去重、无效 id）', () => {
  it('members 与 roleIds 同时给 → FieldValidationError（summary/hint 三段式前两段）', () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const role = createRole(db, { name: 'Dev' }, gen);
    try {
      createTeam(db, { name: '冲突', roleIds: [role.id], members: [{ roleId: role.id }] }, gen);
      expect.unreachable('应当拒绝同时提供');
    } catch (error) {
      expect(error).toBeInstanceOf(FieldValidationError);
      const issue = (error as FieldValidationError).issue;
      expect(issue.summary).toContain('members 与 roleIds 不能同时提供');
      expect(issue.hint.length).toBeGreaterThan(0);
    }
    expect(listTeams(db)).toEqual([]);
    // update 同口径
    const team = createTeam(db, { name: 'T', roleIds: [role.id] }, gen);
    expect(() => updateTeam(db, team.id, { roleIds: [role.id], members: [{ roleId: role.id }] }, gen)).toThrow(FieldValidationError);
    expect(getTeam(db, team.id)?.roles[0]).toMatchObject({ lifecycle: 'resident', lifecycleOverride: '' });
    db.close();
  });

  it('lifecycle 非法值（含 null / 非字符串）→ 拒绝且不落库', () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const role = createRole(db, { name: 'Dev' }, gen);
    for (const lifecycle of ['TASK', 'Resident', 'resident ', 42, true, null, {}]) {
      expect(() => createTeam(db, { name: 'T', members: [{ roleId: role.id, lifecycle }] }, gen)).toThrow(FieldValidationError);
    }
    expect(listTeams(db)).toEqual([]);
    db.close();
  });

  it('members 形状/roleId/重复项校验：非数组、非对象项、空 roleId、重复 roleId 全拒绝', () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const role = createRole(db, { name: 'Dev' }, gen);
    for (const members of ['x', 42, [null], ['role-1'], [{ roleId: '' }], [{ roleId: 42 }], [{ roleId: role.id }, { roleId: role.id }]]) {
      expect(() => createTeam(db, { name: 'T', members }, gen)).toThrow(FieldValidationError);
    }
    expect(listTeams(db)).toEqual([]);
    db.close();
  });

  it('members 含无效 roleId → UnknownRoleIdsError（汇总全部坏 id，失败不落库）', () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const role = createRole(db, { name: 'Dev' }, gen);
    try {
      createTeam(db, { name: 'T', members: [{ roleId: role.id }, { roleId: 'role-missing-a' }, { roleId: 'role-missing-b' }] }, gen);
      expect.unreachable('应当抛未知 id 错误');
    } catch (error) {
      expect(error).toBeInstanceOf(UnknownRoleIdsError);
      expect((error as UnknownRoleIdsError).ids).toEqual(['role-missing-a', 'role-missing-b']);
    }
    expect(listTeams(db)).toEqual([]);
    db.close();
  });

  it('members:null 归一成 []（清空成员，与 roleIds:null 同口径）', () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const role = createRole(db, { name: 'Dev' }, gen);
    const team = createTeam(db, { name: 'T', members: null }, gen);
    expect(team.roles).toEqual([]);
    const filled = updateTeam(db, team.id, { members: [{ roleId: role.id, lifecycle: 'task' }] }, gen);
    expect(filled?.roles).toHaveLength(1);
    const cleared = updateTeam(db, team.id, { members: null }, gen);
    expect(cleared?.roles).toEqual([]);
    db.close();
  });
});

describe('删角色级联不受影响（M13：team_members 新列只是多一列）', () => {
  it('删被覆盖引用的角色：从分组移除，分组与其余成员（含覆盖）保留', () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const gone = createRole(db, { name: 'Gone' }, gen);
    const stays = createRole(db, { name: 'Stays' }, gen);
    const team = createTeam(
      db,
      {
        name: 'T',
        members: [
          { roleId: gone.id, lifecycle: 'task' },
          { roleId: stays.id, lifecycle: 'resident' },
        ],
      },
      gen,
    );
    const result = deleteRole(db, gone.id);
    expect(result).toEqual({ removedFromTeams: [team.id] });
    const left = getTeam(db, team.id)!;
    expect(left.roles.length).toBe(1);
    expect(left.roles[0]).toMatchObject({ roleId: stays.id, lifecycle: 'resident', lifecycleOverride: 'resident' });
    db.close();
  });
});

// ———————————————— 跨分组相反覆盖 → enable 快照（F4：本需求最核心证据） ————————————————

/** enable 的会话核验假件：任意会话都存在且空白 */
const ALWAYS: RoomEnableDeps = {
  sessionCheck: async () => ({ exists: true, blank: true }),
  gen: makeIdGen(),
};

describe('同一角色在两个分组相反覆盖，各自 enable 得到相反快照（F4）', () => {
  it('角色库没有生命周期，A 分组覆盖 task / B 分组覆盖 resident → 两个房间的快照相反', async () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    // 两个角色在角色库里完全一样（没有生命周期）：差异只能来自分组覆盖
    const dev = createRole(db, { name: 'SameDev' }, gen);
    const qa = createRole(db, { name: 'SameQA' }, gen);

    const teamA = createTeam(
      db,
      {
        name: 'A组',
        members: [
          { roleId: dev.id, lifecycle: 'task' },
          { roleId: qa.id, lifecycle: 'resident' },
        ],
      },
      gen,
    );
    const teamB = createTeam(
      db,
      {
        name: 'B组',
        members: [
          { roleId: dev.id, lifecycle: 'resident' },
          { roleId: qa.id, lifecycle: 'task' },
        ],
      },
      gen,
    );
    // 同一个角色的两条分组记录同时存在、互不影响（角色库侧没有这份设置）
    expect(getTeam(db, teamA.id)?.roles.map((entry) => [entry.roleId, entry.lifecycleOverride])).toEqual([
      [dev.id, 'task'],
      [qa.id, 'resident'],
    ]);
    expect(getTeam(db, teamB.id)?.roles.map((entry) => [entry.roleId, entry.lifecycleOverride])).toEqual([
      [dev.id, 'resident'],
      [qa.id, 'task'],
    ]);
    expect(getRole(db, dev.id)).not.toHaveProperty('lifecycle');
    expect(getRole(db, qa.id)).not.toHaveProperty('lifecycle');

    await enableRoom(db, { sessionId: 'room-A', teamId: teamA.id }, ALWAYS);
    await enableRoom(db, { sessionId: 'room-B', teamId: teamB.id }, ALWAYS);

    const lifecycleOf = (sessionId: string): Array<[string, string | undefined]> => {
      const state = getRoomState(db, sessionId);
      if (!state.enabled) throw new Error(`房间 ${sessionId} 未开启`);
      return state.roster.map((entry) => [entry.name, entry.lifecycle]);
    };
    // A 组快照：dev=task、qa=resident（各自分组覆盖）
    expect(lifecycleOf('room-A')).toEqual([
      ['SameDev', 'task'],
      ['SameQA', 'resident'],
    ]);
    // B 组快照：dev=resident、qa=task（与 A 组相反）
    expect(lifecycleOf('room-B')).toEqual([
      ['SameDev', 'resident'],
      ['SameQA', 'task'],
    ]);

    // 角色库始终没有生命周期字段：快照差异只来自分组覆盖
    expect(getRole(db, dev.id)).not.toHaveProperty('lifecycle');
    expect(getRole(db, qa.id)).not.toHaveProperty('lifecycle');
    db.close();
  });

  it('同一分组内同一角色覆盖改变后新开的房间跟随新覆盖（既有房间仍按快照）', async () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const role = createRole(db, { name: 'FlipRole' }, gen);
    const team = createTeam(db, { name: '翻转组', members: [{ roleId: role.id, lifecycle: 'task' }] }, gen);
    await enableRoom(db, { sessionId: 'room-before', teamId: team.id }, ALWAYS);

    updateTeam(db, team.id, { members: [{ roleId: role.id, lifecycle: 'resident' }] }, gen);
    await enableRoom(db, { sessionId: 'room-after', teamId: team.id }, ALWAYS);

    const before = getRoomState(db, 'room-before');
    const after = getRoomState(db, 'room-after');
    if (!before.enabled || !after.enabled) throw new Error('房间未开启');
    expect(before.roster[0]?.lifecycle).toBe('task'); // D3：既有房间按 enable 时快照
    expect(after.roster[0]?.lifecycle).toBe('resident'); // 新房间跟随后改的覆盖
    db.close();
  });
});
