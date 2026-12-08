// M12 数据层守门（T1）：迁移 v7（room_tasks 任务台账 + rooms.pipeline / pipeline_status 两列，
// 只追加不改历史迁移）、v6 库升级（老数据保留、新列缺省）、非流水线房间零变化、partial unique
// 「一房一 active」与 (room_id, seq) 唯一约束。纯逻辑直测：内存 node:sqlite（v6 旧库用临时文件
// + 手工 apply 前 6 段迁移），不碰 TEAMAGENTS_HOME，不碰宿主。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MIGRATIONS, migrateSchema } from '../../plugins/teamagents/src/db.js';
import { NodeSqliteDb } from '../../plugins/teamagents/src/sqlite.js';

function openMemoryDb(): NodeSqliteDb {
  const db = new NodeSqliteDb(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  migrateSchema(db);
  return db;
}

/** 迁移记录版本号（升序） */
function migrationVersions(db: NodeSqliteDb): number[] {
  return (db.prepare('SELECT version FROM ta_migrations ORDER BY version ASC').all() as Array<{ version: number }>).map(
    (row) => row.version,
  );
}

/** 建一个只到 v6 的库：手工 apply 前六段迁移 + M11 时代的角色/房间/成员/消息，模拟 v1.5.0 的真实库 */
function seedV6Database(file: string): void {
  const raw = new DatabaseSync(file);
  raw.exec('PRAGMA foreign_keys = ON');
  for (const migration of MIGRATIONS.slice(0, 6)) raw.exec(migration);
  for (const version of [1, 2, 3, 4, 5, 6]) {
    raw.prepare('INSERT INTO ta_migrations (version, applied_at) VALUES (?, ?)').run(version, '2026-12-01T00:00:00.0000Z');
  }
  raw
    .prepare(
      'INSERT INTO roles (id, name, description, prompt, provider, model, reasoning_effort, color, sort, enabled, lifecycle, agent_preset, avatar, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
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
      'bun',
      '2026-12-01T00:00:00.0001Z',
      '2026-12-01T00:00:00.0001Z',
    );
  raw
    .prepare(
      "INSERT INTO rooms (id, team_id, team_name, status, enabled_at, last_activity, scratch_dir) VALUES ('s-old', NULL, '旧组', 'active', 't0', 't1', 'C:\\scratch\\s-old')",
    )
    .run();
  raw
    .prepare(
      "INSERT INTO room_members (room_id, role_id, snapshot, child_session_id, child_name, member_status, joined_at, last_active_at, dispatch_count) VALUES ('s-old', 'role-old', '{\"name\":\"OldDev\",\"lifecycle\":\"task\"}', 'child-old', 'olddev', 'idle', 't0', 't1', 3)",
    )
    .run();
  raw
    .prepare(
      "INSERT INTO room_messages (room_id, seq, kind, author_name, content, ts, source_session, source_seq, meta) VALUES ('s-old', 1, 'system', 'TeamAgents', '旧消息', 't1', NULL, NULL, NULL)",
    )
    .run();
  raw.exec('PRAGMA user_version = 6');
  raw.close();
}

interface TableColumn {
  name: string;
  notnull: number;
  dflt_value: string | null;
}

let tmp: string;

beforeAll(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'teamagents-db-pipeline-'));
});

afterAll(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('迁移 v7（M12：room_tasks + rooms.pipeline 两列，只追加）', () => {
  it('MIGRATIONS 追加到 12 段；新库 user_version=12、迁移记录 [1..12]', () => {
    expect(MIGRATIONS).toHaveLength(12);
    const db = openMemoryDb();
    expect(db.userVersion()).toBe(12);
    expect(migrationVersions(db)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    db.close();
  });

  it('room_tasks DDL 列与缺省值（设计 §22.2 一字不差：NOT NULL / DEFAULT / 可空列）', () => {
    const db = openMemoryDb();
    const columns = db.prepare('PRAGMA table_info(room_tasks)').all() as TableColumn[];
    const byName = new Map(columns.map((column) => [column.name, column]));
    // 必填文本/整数列
    for (const name of ['room_id', 'task_id', 'seq', 'title', 'created_at', 'updated_at']) {
      expect(byName.get(name), `room_tasks.${name} 应存在`).toMatchObject({ notnull: 1 });
    }
    // 带缺省值的列
    expect(byName.get('detail')).toMatchObject({ notnull: 1, dflt_value: "''" });
    expect(byName.get('stage')).toMatchObject({ notnull: 1, dflt_value: "''" });
    expect(byName.get('stage_status')).toMatchObject({ notnull: 1, dflt_value: "'pending'" });
    expect(byName.get('attempts')).toMatchObject({ notnull: 1, dflt_value: '0' });
    expect(byName.get('dispatch_no')).toMatchObject({ notnull: 1, dflt_value: '0' });
    expect(byName.get('status')).toMatchObject({ notnull: 1, dflt_value: "'queued'" });
    expect(byName.get('artifacts')).toMatchObject({ notnull: 1, dflt_value: "'[]'" });
    expect(byName.get('handoff')).toMatchObject({ notnull: 1, dflt_value: "''" });
    // 可空列
    expect(byName.get('stage_child')).toMatchObject({ notnull: 0 });
    expect(byName.get('handoff_path')).toMatchObject({ notnull: 0 });
    db.close();
  });

  it('partial unique 索引（一房一 active）与队列索引就位；rooms 两列就位且缺省正确', () => {
    const db = openMemoryDb();
    const indexes = db
      .prepare("SELECT name, sql FROM sqlite_master WHERE type = 'index' AND tbl_name = 'room_tasks'")
      .all() as Array<{ name: string; sql: string | null }>;
    const oneActive = indexes.find((index) => index.name === 'idx_room_tasks_one_active');
    expect(oneActive?.sql).toContain("WHERE status = 'active'");
    expect(oneActive?.sql).toContain('UNIQUE');
    const queue = indexes.find((index) => index.name === 'idx_room_tasks_queue');
    expect(queue?.sql).toContain('(room_id, status, seq)');

    const roomColumns = db.prepare('PRAGMA table_info(rooms)').all() as TableColumn[];
    const byName = new Map(roomColumns.map((column) => [column.name, column]));
    expect(byName.get('pipeline')).toMatchObject({ notnull: 0, dflt_value: null });
    expect(byName.get('pipeline_status')).toMatchObject({ notnull: 1, dflt_value: "'running'" });
    db.close();
  });

  it('v6 库升级到 v12：老角色/房间/成员/消息全保留，rooms 新列缺省（pipeline NULL / pipeline_status running），room_tasks 为空、roles 不再有 lifecycle；重开幂等', () => {
    const file = path.join(tmp, 'v6-upgrade.db');
    seedV6Database(file);

    const db = new NodeSqliteDb(file);
    migrateSchema(db);
    expect(db.userVersion()).toBe(12);
    expect(migrationVersions(db)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]); // v7–v12 各只追加一条记录

    // 老数据零损失（v11 只删 roles.lifecycle 列：角色其余字段逐字保留）
    const role = db.prepare('SELECT name, agent_preset, avatar FROM roles WHERE id = ?').get('role-old') as {
      name: string;
      agent_preset: string;
      avatar: string;
    };
    expect(role).toEqual({ name: 'OldDev', agent_preset: 'cordis', avatar: 'bun' });
    const roleColumns = db.prepare('PRAGMA table_info(roles)').all() as Array<{ name: string }>;
    expect(roleColumns.map((column) => column.name)).not.toContain('lifecycle');
    const member = db
      .prepare('SELECT child_session_id, child_name, member_status, dispatch_count FROM room_members WHERE room_id = ?')
      .get('s-old') as { child_session_id: string; child_name: string; member_status: string; dispatch_count: number };
    expect(member).toEqual({ child_session_id: 'child-old', child_name: 'olddev', member_status: 'idle', dispatch_count: 3 });
    expect((db.prepare('SELECT COUNT(*) AS n FROM room_messages').get() as { n: number }).n).toBe(1);
    // rooms 新列：旧房间 pipeline=NULL（未声明，零行为变化）、pipeline_status 由 DEFAULT 回填 running；
    // 旧列（team_name/status/enabled_at/last_activity/scratch_dir）逐字段零损失（F7）
    const room = db
      .prepare('SELECT team_name, status, enabled_at, last_activity, scratch_dir, pipeline, pipeline_status FROM rooms WHERE id = ?')
      .get('s-old') as {
      team_name: string;
      status: string;
      enabled_at: string;
      last_activity: string;
      scratch_dir: string | null;
      pipeline: string | null;
      pipeline_status: string;
    };
    expect(room).toEqual({
      team_name: '旧组',
      status: 'active',
      enabled_at: 't0',
      last_activity: 't1',
      scratch_dir: 'C:\\scratch\\s-old',
      pipeline: null,
      pipeline_status: 'running',
    });
    expect((db.prepare('SELECT COUNT(*) AS n FROM room_tasks').get() as { n: number }).n).toBe(0);
    db.close();

    // 重开幂等：不重复追加迁移记录
    const reopened = new NodeSqliteDb(file);
    migrateSchema(reopened);
    expect(reopened.userVersion()).toBe(12);
    expect(migrationVersions(reopened)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    reopened.close();
  });

  it('非流水线房间零变化：新列只给缺省值，不产生任何 room_tasks 行', () => {
    const db = openMemoryDb();
    db.prepare(
      "INSERT INTO rooms (id, team_id, team_name, status, enabled_at, last_activity) VALUES ('s-plain', NULL, NULL, 'active', 't0', 't0')",
    ).run();
    const row = db.prepare('SELECT pipeline, pipeline_status FROM rooms WHERE id = ?').get('s-plain') as {
      pipeline: string | null;
      pipeline_status: string;
    };
    expect(row).toEqual({ pipeline: null, pipeline_status: 'running' });
    expect((db.prepare('SELECT COUNT(*) AS n FROM room_tasks WHERE room_id = ?').get('s-plain') as { n: number }).n).toBe(0);
    db.close();
  });
});

describe('room_tasks 约束（队列不变式）', () => {
  function insertTask(db: NodeSqliteDb, input: { roomId: string; taskId: string; seq: number; status: string }): void {
    db.prepare(
      'INSERT INTO room_tasks (room_id, task_id, seq, title, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).run(input.roomId, input.taskId, input.seq, `任务 ${input.seq}`, input.status, 't0', 't0');
  }

  it('partial unique：同一房间第二条 active 被拒；不同房间各一条 active 合法', () => {
    const db = openMemoryDb();
    insertTask(db, { roomId: 's1', taskId: 't1', seq: 1, status: 'active' });
    expect(() => insertTask(db, { roomId: 's1', taskId: 't2', seq: 2, status: 'active' })).toThrow();
    insertTask(db, { roomId: 's1', taskId: 't3', seq: 2, status: 'queued' }); // 排队任务不限
    insertTask(db, { roomId: 's2', taskId: 't4', seq: 1, status: 'active' }); // 别的房间互不影响
    db.close();
  });

  it('partial unique 只约束 active：终态/queued 可多条；active 任务转终态后可再插 active', () => {
    const db = openMemoryDb();
    insertTask(db, { roomId: 's1', taskId: 't1', seq: 1, status: 'passed' });
    insertTask(db, { roomId: 's1', taskId: 't2', seq: 2, status: 'failed' });
    insertTask(db, { roomId: 's1', taskId: 't3', seq: 3, status: 'cancelled' });
    insertTask(db, { roomId: 's1', taskId: 't4', seq: 4, status: 'active' });
    db.prepare("UPDATE room_tasks SET status = 'passed' WHERE room_id = 's1' AND task_id = 't4'").run();
    insertTask(db, { roomId: 's1', taskId: 't5', seq: 5, status: 'active' }); // 槽位释放后可再激活
    expect((db.prepare("SELECT COUNT(*) AS n FROM room_tasks WHERE room_id = 's1' AND status = 'active'").get() as { n: number }).n).toBe(1);
    db.close();
  });

  it('UNIQUE (room_id, seq)：房内 seq 重复被拒；不同房间同 seq 合法', () => {
    const db = openMemoryDb();
    insertTask(db, { roomId: 's1', taskId: 't1', seq: 1, status: 'queued' });
    expect(() => insertTask(db, { roomId: 's1', taskId: 't2', seq: 1, status: 'queued' })).toThrow();
    insertTask(db, { roomId: 's2', taskId: 't3', seq: 1, status: 'queued' });
    db.close();
  });

  it('PRIMARY KEY (room_id, task_id)：同房重复 task_id 被拒', () => {
    const db = openMemoryDb();
    insertTask(db, { roomId: 's1', taskId: 't1', seq: 1, status: 'queued' });
    expect(() => insertTask(db, { roomId: 's1', taskId: 't1', seq: 2, status: 'queued' })).toThrow();
    db.close();
  });
});
