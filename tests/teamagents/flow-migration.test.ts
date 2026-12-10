// v13 迁移守门（v1.14 / M28 / D85–D89）：列增删、room_tasks 退役、user_version、
// 旧库升级数据保留、旧房间按普通任务组读（flow_graph='' / flow_run=''）。
// 内存 node:sqlite + 真实 MIGRATIONS 前缀（手工应用到 v12 再跑 migrateSchema）。
import { describe, expect, it } from 'vitest';
import {
  MIGRATIONS,
  getTeam,
  migrateSchema,
  type IdGen,
  type SqlWriter,
} from '../../plugins/teamagents/src/db.js';
import { getRoomState, loadLeadRoom } from '../../plugins/teamagents/src/rooms.js';
import { NodeSqliteDb } from '../../plugins/teamagents/src/sqlite.js';

function openMemoryDb(): NodeSqliteDb {
  const db = new NodeSqliteDb(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  migrateSchema(db);
  return db;
}

/** 手工把迁移应用到指定版本（造旧库用；不写 ta_migrations——那只是诊断表） */
function openDbAtVersion(version: number): NodeSqliteDb {
  const db = new NodeSqliteDb(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  for (let v = 0; v < version; v += 1) {
    db.exec(MIGRATIONS[v]!);
    db.setUserVersion(v + 1);
  }
  return db;
}

function columnsOf(db: NodeSqliteDb, table: string): string[] {
  return (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((row) => row.name);
}

function tableExists(db: NodeSqliteDb, table: string): boolean {
  return db.prepare("SELECT 1 AS one FROM sqlite_master WHERE type = 'table' AND name = ?").get(table) !== undefined;
}

function columnVersionRows(db: NodeSqliteDb): number[] {
  return (db.prepare('SELECT version FROM ta_migrations ORDER BY version ASC').all() as Array<{ version: number }>).map(
    (row) => row.version,
  );
}

function makeGen(): IdGen {
  let n = 0;
  return {
    roleId: () => `role-${++n}`,
    teamId: () => `team-${++n}`,
    now: () => `2026-12-01T00:00:0${n}.000Z`,
  };
}

describe('迁移 v13：新库', () => {
  it('MIGRATIONS.length = 13；新库 user_version=13；ta_migrations 记录 1..13', () => {
    expect(MIGRATIONS.length).toBe(13);
    const db = openMemoryDb();
    expect(db.userVersion()).toBe(13);
    expect(columnVersionRows(db)).toEqual(Array.from({ length: 13 }, (_value, index) => index + 1));
    db.close();
  });

  it('teams 增 kind/graph、删 flow_template；team_members 删 lifecycle', () => {
    const db = openMemoryDb();
    const teams = columnsOf(db, 'teams');
    expect(teams).toContain('kind');
    expect(teams).toContain('graph');
    expect(teams).not.toContain('flow_template');
    expect(columnsOf(db, 'team_members')).not.toContain('lifecycle');
    db.close();
  });

  it('rooms 增 flow_graph/flow_run、删 loop/pipeline 全部列；room_tasks 表不存在', () => {
    const db = openMemoryDb();
    const rooms = columnsOf(db, 'rooms');
    expect(rooms).toContain('flow_graph');
    expect(rooms).toContain('flow_run');
    for (const gone of [
      'flow_decl',
      'loop_state',
      'loop_task',
      'plan_review',
      'pipeline',
      'pipeline_status',
    ]) {
      expect(rooms, gone).not.toContain(gone);
    }
    expect(tableExists(db, 'room_tasks')).toBe(false);
    db.close();
  });

  it('team_members.lifecycle 列写入路径消失：插入成员不再需要该列', () => {
    const db = openMemoryDb();
    db.prepare("INSERT INTO roles (id, name, description, prompt, provider, model, reasoning_effort, color, sort, enabled, created_at, updated_at) VALUES ('r1', 'A', '', '', '', '', '', 'blue', 0, 1, 't', 't')").run();
    db.prepare("INSERT INTO teams (id, name, description, prompt, kind, graph, created_at, updated_at) VALUES ('t1', '组', '', '', 'plain', '', 't', 't')").run();
    db.prepare("INSERT INTO team_members (team_id, role_id, sort) VALUES ('t1', 'r1', 0)").run();
    expect(getTeam(db, 't1')!.roles.map((entry) => entry.roleId)).toEqual(['r1']);
    db.close();
  });
});

describe('迁移 v13：v12 旧库升级', () => {
  /** 造一个 v12 库：分组（含 flow_template/lifecycle）+ 房间（含 loop/pipeline）+ room_tasks */
  function seedV12(): NodeSqliteDb {
    const db = openDbAtVersion(12);
    expect(db.userVersion()).toBe(12);
    const now = '2026-12-01T00:00:00.000Z';
    db.prepare(
      "INSERT INTO roles (id, name, description, prompt, color, sort, enabled, created_at, updated_at) VALUES ('role-a', 'Dev', '写代码', '', 'blue', 0, 1, ?, ?)",
    ).run(now, now);
    db.prepare(
      "INSERT INTO teams (id, name, description, prompt, flow_template, created_at, updated_at) VALUES ('team-old', '旧分组', '说明', '约定', '{\"roles\":[\"Dev\"],\"requireReview\":true}', ?, ?)",
    ).run(now, now);
    db.prepare("INSERT INTO team_members (team_id, role_id, sort, lifecycle) VALUES ('team-old', 'role-a', 0, 'task')").run();
    db.prepare(
      "INSERT INTO rooms (id, team_id, team_name, status, enabled_at, last_activity, pipeline, pipeline_status, team_prompt, flow_decl, loop_state, loop_task, plan_review) VALUES ('session-old', 'team-old', '旧分组', 'active', ?, ?, '{\"stages\":[]}', 'paused', '约定', '{\"roles\":[\"Dev\"]}', 'active', 'T1', '{\"planPath\":\"x\"}')",
    ).run(now, now);
    db.prepare(
      "INSERT INTO room_members (room_id, role_id, snapshot, child_session_id, child_name, member_status, joined_at, dispatch_count) VALUES ('session-old', 'role-a', '{\"name\":\"Dev\",\"description\":\"写代码\",\"lifecycle\":\"task\"}', 'child-1', 'dev', 'idle', ?, 3)",
    ).run(now);
    db.prepare(
      "INSERT INTO room_tasks (room_id, task_id, seq, title, created_at, updated_at) VALUES ('session-old', 'task-1', 1, '旧任务', ?, ?)",
    ).run(now, now);
    return db;
  }

  it('升级后版本 13、旧数据保留、被删列的数据不再存在', () => {
    const db = seedV12();
    migrateSchema(db);
    expect(db.userVersion()).toBe(13);
    expect(columnVersionRows(db)).toEqual([13]); // 手工应用的旧迁移没有记录行，v13 只追加 13
    expect(tableExists(db, 'room_tasks')).toBe(false);
    const team = getTeam(db, 'team-old')!;
    expect(team.name).toBe('旧分组');
    expect(team.description).toBe('说明');
    expect(team.prompt).toBe('约定');
    // 旧 flow_template 被丢弃 + 新列缺省 → 普通任务组
    expect(team.kind).toBe('plain');
    expect(team.graph).toBeNull();
    expect(team.roles.map((entry) => entry.roleId)).toEqual(['role-a']);
    const room = db.prepare('SELECT team_name, team_prompt, flow_graph, flow_run FROM rooms WHERE id = ?').get('session-old') as {
      team_name: string;
      team_prompt: string;
      flow_graph: string;
      flow_run: string;
    };
    expect(room).toEqual({ team_name: '旧分组', team_prompt: '约定', flow_graph: '', flow_run: '' });
    db.close();
  });

  it('旧房间读路径：flow_graph=\'\' 按普通任务组（enabled + 名册可用、flow 为 plain 视图）', () => {
    const db = seedV12();
    migrateSchema(db);
    const room = loadLeadRoom(db, 'session-old')!;
    expect(room.teamName).toBe('旧分组');
    expect(room.members.map((member) => member.roleId)).toEqual(['role-a']);
    expect(room.members[0]!.name).toBe('Dev');
    const state = getRoomState(db, 'session-old');
    expect(state.enabled).toBe(true);
    if (!state.enabled) throw new Error('unreachable');
    expect(state.teamName).toBe('旧分组');
    expect(state.roster.map((entry) => entry.roleId)).toEqual(['role-a']);
    expect(state.roster[0]!.memberStatus).toBe('idle');
    // M28-3 / §6.4：旧房间（flow_graph=''）的房间 flow 视图恒 {kind:'plain'}
    expect(state.flow).toEqual({ kind: 'plain' });
    db.close();
  });

  it('重开幂等：已到 v13 的库再迁移一遍不报错、版本不变', () => {
    const db = openMemoryDb();
    migrateSchema(db);
    expect(db.userVersion()).toBe(13);
    expect(columnVersionRows(db)).toEqual(Array.from({ length: 13 }, (_value, index) => index + 1));
    db.close();
  });
});

describe('迁移 v13：新表结构可写', () => {
  it('rooms 的 flow_graph/flow_run 可写入并读回（房间状态仍按普通组读）', () => {
    const db = openMemoryDb();
    const gen = makeGen();
    const now = gen.now();
    db.prepare(
      "INSERT INTO rooms (id, status, enabled_at, last_activity, flow_graph, flow_run) VALUES ('s1', 'active', ?, ?, '{\"nodes\":[],\"edges\":[]}', '')",
    ).run(now, now);
    const row = db.prepare('SELECT flow_graph, flow_run FROM rooms WHERE id = ?').get('s1') as {
      flow_graph: string;
      flow_run: string;
    };
    expect(row.flow_graph).toBe('{"nodes":[],"edges":[]}');
    expect(row.flow_run).toBe('');
    const writer: SqlWriter = db;
    expect(typeof writer.transaction).toBe('function');
    db.close();
  });
});
