// M15 复制守门（设计 §25 / D69–D70）：角色与预分组的「复制」Host 面。
//
// 三层同源直测：
// - 服务层（duplicate.ts）：逐字段复制矩阵（空串 / 0 / disabled / 绑定 preset / task 三态）、
//   名字递增 1→2→3、角色显式 name 冲突拒绝（不静默改名）、源不存在；
// - 分组复制：description + 成员顺序 + 逐成员 lifecycleOverride 三态、空分组，
//   以及**复制不改引用**（源分组与已开启房间名册快照零变化、零新房间数据行）；
// - REST（host.ts POST /teamagents/{roles,teams}/duplicate，独立临时 TEAMAGENTS_HOME + fake ctx）
//   与配置工具（teamagents_role / teamagents_team 的 duplicate 动作，内存 sqlite）——
//   两层对同一服务层同一实现（不绕 HTTP），共享错误类 → 同文案；工具输出对齐 output.schema。
// 另断言迁移无关：MIGRATIONS 仍 10 段（M15 本身无新迁移；M16 的 v10 已存在）。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { registerConfigTools } from '../../plugins/teamagents/src/config-tools.js';
import {
  MIGRATIONS,
  createRole,
  createTeam,
  getRole,
  getTeam,
  listRoles,
  migrateSchema,
  type IdGen,
  type SqlWriter,
} from '../../plugins/teamagents/src/db.js';
import { duplicateRole, duplicateTeam } from '../../plugins/teamagents/src/duplicate.js';
import { apply } from '../../plugins/teamagents/src/host.js';
import { enableRoom, getRoomState } from '../../plugins/teamagents/src/rooms.js';
import { NodeSqliteDb, closeDatabase } from '../../plugins/teamagents/src/sqlite.js';
import { FieldValidationError, readDuplicateInput } from '../../plugins/teamagents/src/validation.js';

/** 新库（内存）+ 全量迁移：服务层/工具层直测的同一入口 */
function openMemoryDb(): NodeSqliteDb {
  const db = new NodeSqliteDb(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  migrateSchema(db);
  return db;
}

/** 确定性 id/时钟：按调用序号生成，断言可复现（与 db-avatar 等既有用例同款） */
function makeIdGen(): IdGen {
  let n = 0;
  let tick = 0;
  return {
    roleId: () => `role-dup${(n += 1)}`,
    teamId: () => `team-dup${(n += 1)}`,
    now: () => `2026-12-03T10:00:${String((tick += 1)).padStart(2, '0')}.000Z`,
  };
}

/** 行数（复制不改引用的计数断言用） */
function countRows(db: NodeSqliteDb, table: 'rooms' | 'room_members' | 'room_messages' | 'room_tasks'): number {
  return (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
}

/** 角色「除 id/name/创建时间」外的复制面（§25.1 的逐字段矩阵；M24 / D80：角色已无 lifecycle） */
function roleCopyFields(role: ReturnType<typeof createRole>): Record<string, unknown> {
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

const sessionChecks = (gen: IdGen) => ({ sessionCheck: async () => ({ exists: true, blank: true }), gen });

/** 工具执行上下文的最小形状（非房间成员；可见性不参与本文件断言） */
const exec = { agent: { id: 'session-ordinary' } };

/**
 * 模拟「另一个进程在本次 INSERT 之前抢注了同一自动名」的竞态 writer（修复轮 1）：
 * 前 `times` 次 `INSERT INTO roles` 不真正执行本次插入，而是先把「本次 id/候选名」当作
 * 并发赢家落库（随后本连接可见），再抛 node:sqlite 形态的 `UNIQUE constraint failed: roles.name`；
 * 之后放行真实 INSERT。这样不必开多线程就能稳定复现「读占用 → 取名 → 插入」两步之间的竞态。
 */
function raceOnRoleInsert(inner: SqlWriter, times: number): { db: SqlWriter; conflicts: () => number } {
  let conflicts = 0;
  const db: SqlWriter = {
    prepare(sql) {
      const statement = inner.prepare(sql);
      if (!sql.startsWith('INSERT INTO roles')) return statement;
      return {
        all: (...params: unknown[]) => statement.all(...params),
        get: (...params: unknown[]) => statement.get(...params),
        run: (...params: unknown[]) => {
          if (conflicts >= times) return statement.run(...params);
          conflicts += 1;
          // 并发赢家：同名角色行已由另一连接提交（roles.name NOCASE UNIQUE），本次插入撞约束
          inner
            .prepare(
              "INSERT INTO roles (id, name, created_at, updated_at) VALUES (?, ?, '2026-12-03T10:00:00.000Z', '2026-12-03T10:00:00.000Z')",
            )
            .run(`role-race${conflicts}`, params[1]);
          throw new Error('UNIQUE constraint failed: roles.name');
        },
      };
    },
    exec(sql) {
      inner.exec(sql);
    },
    userVersion: () => inner.userVersion(),
    setUserVersion(version) {
      inner.setUserVersion(version);
    },
    transaction(fn) {
      return inner.transaction(fn);
    },
  };
  return { db, conflicts: () => conflicts };
}

// ————————————————————————— 服务层：角色复制 —————————————————————————

describe('服务层：duplicateRole（§25.1 / §25.2）', () => {
  let db: NodeSqliteDb;
  let gen: IdGen;

  beforeEach(() => {
    db = openMemoryDb();
    gen = makeIdGen();
  });

  afterEach(() => db.close());

  it('逐字段复制：除 id/name/创建时间外原样照抄（含 disabled / 绑定 preset / sort 7）', () => {
    const source = createRole(
      db,
      {
        name: 'Dev',
        description: '负责实现',
        prompt: '你是开发角色',
        provider: 'deepseek',
        model: 'deepseek-chat',
        reasoningEffort: 'high',
        color: 'violet',
        avatar: 'curly',
        sort: 7,
        enabled: false,
        agentPreset: 'cordis',
      },
      gen,
    );
    const copy = duplicateRole(db, { sourceId: source.id }, gen);
    expect(copy).toBeDefined();
    expect(copy!.id).not.toBe(source.id);
    expect(copy!.name).toBe('Dev-副本');
    expect(roleCopyFields(copy!)).toEqual(roleCopyFields(source));
    // M24 / D80：角色没有生命周期字段，复制体自然也没有
    expect(copy).not.toHaveProperty('lifecycle');
    // 时间戳是新实体的（不是照抄源角色的创建时间）
    expect(copy!.createdAt).not.toBe(source.createdAt);
    expect(copy!.updatedAt).toBe(copy!.createdAt);
    // 源角色零变化
    expect(getRole(db, source.id)).toEqual(source);
  });

  it('空串 / 0 / 缺省三态原样保留（不补默认值、不被 create 的默认值覆盖）', () => {
    const source = createRole(db, { name: 'Blank', sort: 0 }, gen);
    const copy = duplicateRole(db, { sourceId: source.id }, gen)!;
    expect(roleCopyFields(copy)).toEqual({
      description: '',
      prompt: '',
      provider: '',
      model: '',
      reasoningEffort: '',
      color: 'blue',
      avatar: '',
      sort: 0,
      enabled: true,
      agentPreset: '',
    });
    expect(copy).not.toHaveProperty('lifecycle');
  });

  it('名字递增 1→2→3：<原名>-副本、-副本2、-副本3，再复制副本得到 -副本-副本', () => {
    const source = createRole(db, { name: 'Dev' }, gen);
    const first = duplicateRole(db, { sourceId: source.id }, gen)!;
    const second = duplicateRole(db, { sourceId: source.id }, gen)!;
    const third = duplicateRole(db, { sourceId: source.id }, gen)!;
    expect([first.name, second.name, third.name]).toEqual(['Dev-副本', 'Dev-副本2', 'Dev-副本3']);
    // 复制体本身也能再复制（名字是普通角色名，没有特殊语义）
    expect(duplicateRole(db, { sourceId: first.id }, gen)!.name).toBe('Dev-副本-副本');
    expect(listRoles(db)).toHaveLength(5);
  });

  it('名字递增不区分大小写：已存在 dev-副本 时不再生成 Dev-副本', () => {
    const source = createRole(db, { name: 'Dev' }, gen);
    createRole(db, { name: 'dev-副本' }, gen);
    expect(duplicateRole(db, { sourceId: source.id }, gen)!.name).toBe('Dev-副本2');
  });

  it('显式 name：按该名创建；占用（NOCASE）→ DuplicateRoleNameError 且不落行、不静默改名', () => {
    const source = createRole(db, { name: 'Dev' }, gen);
    createRole(db, { name: 'Reviewer' }, gen);
    const named = duplicateRole(db, readDuplicateInput({ sourceId: source.id, name: 'DevCopy' }, 'role'), gen)!;
    expect(named.name).toBe('DevCopy');
    expect(() => duplicateRole(db, readDuplicateInput({ sourceId: source.id, name: 'dev' }, 'role'), gen)).toThrow(
      /重名/,
    );
    expect(listRoles(db).map((role) => role.name)).toEqual(['Dev', 'Reviewer', 'DevCopy']); // 没有多出「dev-副本2」
  });

  it('readDuplicateInput：显式 name 空串 / 含空白（角色名禁任何空白）→ FieldValidationError', () => {
    expect(() => readDuplicateInput({ sourceId: 'role-1', name: '' }, 'role')).toThrow(FieldValidationError);
    expect(() => readDuplicateInput({ sourceId: 'role-1', name: 'Bad Name' }, 'role')).toThrow(/空白/);
    // 分组名允许空白（仅非空）
    expect(readDuplicateInput({ sourceId: 'team-1', name: '评审 组' }, 'team')).toEqual({ sourceId: 'team-1', name: '评审 组' });
    expect(() => readDuplicateInput({ sourceId: 'team-1', name: '   ' }, 'team')).toThrow(/不能为空/);
  });

  it('sourceId 缺失/空串 → FieldValidationError（hint 给取 id 的方式）；源不存在 → undefined（REST 转 404）', () => {
    expect(() => readDuplicateInput({}, 'role')).toThrow(/缺少要复制的角色 id/);
    expect(() => readDuplicateInput({ sourceId: '  ' }, 'role')).toThrow(FieldValidationError);
    expect(duplicateRole(db, { sourceId: 'role-nope' }, gen)).toBeUndefined();
    expect(listRoles(db)).toEqual([]);
  });
});

// ————————————————————————— 自动名并发竞态（修复轮 1，Small fix） —————————————————————————

describe('服务层：自动名并发竞态（撞唯一约束 → 换后缀重试）', () => {
  let db: NodeSqliteDb;
  let gen: IdGen;

  beforeEach(() => {
    db = openMemoryDb();
    gen = makeIdGen();
  });

  afterEach(() => db.close());

  it('自动名插入撞 UNIQUE → 换 -副本2 重试成功（不冒 500、不静默覆盖并发赢家）', () => {
    const source = createRole(db, { name: 'Dev' }, gen);
    // 第一次 INSERT 前「并发进程」抢注 Dev-副本，本连接插入撞 roles.name UNIQUE
    const racing = raceOnRoleInsert(db, 1);
    const copy = duplicateRole(racing.db, { sourceId: source.id }, gen);
    expect(copy).toBeDefined();
    expect(racing.conflicts()).toBe(1);
    expect(copy!.name).toBe('Dev-副本2'); // 跳过已被抢注的 -副本
    expect(copy!.id).not.toBe('role-race1');
    expect(listRoles(db).map((role) => role.name).sort()).toEqual(['Dev', 'Dev-副本', 'Dev-副本2']);
    // 复制体内容仍是源角色的逐字段复制（重试不改变复制语义）
    expect(roleCopyFields(copy!)).toEqual(roleCopyFields(source));
  });

  it('自动名连续撞名：首次 + 3 次重试全撞 → FieldValidationError（三段式素材；hint 引导手动指定 name）', () => {
    const source = createRole(db, { name: 'Dev' }, gen);
    const racing = raceOnRoleInsert(db, 100);
    let caught: unknown;
    try {
      duplicateRole(racing.db, { sourceId: source.id }, gen);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(FieldValidationError);
    const issue = (caught as FieldValidationError).issue;
    expect(issue.summary).toContain('重试 3 次');
    expect(issue.summary).toContain('Dev');
    expect(issue.hint).toContain('手动指定 name');
    expect(racing.conflicts()).toBe(4); // 首次 + 3 次重试，之后放弃（不无限重试）
    // 只留下并发赢家行（-副本…-副本4）；本次进程没有插入任何角色
    expect(listRoles(db).map((role) => role.name).sort()).toEqual([
      'Dev',
      'Dev-副本',
      'Dev-副本2',
      'Dev-副本3',
      'Dev-副本4',
    ]);
  });

  it('显式 name 撞唯一约束不重试：仍是既有三段式拒绝（不静默改名、不换名成功）', () => {
    const source = createRole(db, { name: 'Dev' }, gen);
    createRole(db, { name: 'Reviewer' }, gen);
    expect(() => duplicateRole(db, readDuplicateInput({ sourceId: source.id, name: 'reviewer' }, 'role'), gen)).toThrow(
      /重名/,
    );
    expect(listRoles(db).map((role) => role.name)).toEqual(['Dev', 'Reviewer']);
  });
});

// ————————————————————————— 服务层：分组复制 —————————————————————————

describe('服务层：duplicateTeam（§25.1 / §25.2）', () => {
  let db: NodeSqliteDb;
  let gen: IdGen;

  beforeEach(() => {
    db = openMemoryDb();
    gen = makeIdGen();
  });

  afterEach(() => db.close());

  it('复制 description + 成员顺序 + 逐成员会话策略覆盖三态（task / resident / 未覆盖原样保留）', () => {
    const resident = createRole(db, { name: 'Resident' }, gen);
    const task = createRole(db, { name: 'Task' }, gen);
    const follow = createRole(db, { name: 'Follow' }, gen);
    const source = createTeam(
      db,
      {
        name: '评审组',
        description: '三人评审',
        members: [
          { roleId: task.id, lifecycle: 'task' },
          { roleId: resident.id, lifecycle: 'resident' },
          { roleId: follow.id, lifecycle: '' },
        ],
      },
      gen,
    );
    const copy = duplicateTeam(db, { sourceId: source.id }, gen)!;
    expect(copy.id).not.toBe(source.id);
    expect(copy.name).toBe('评审组-副本');
    expect(copy.description).toBe('三人评审');
    // 成员顺序与覆盖值逐位一致（生效值只由覆盖决定，复制体与源完全一致）
    expect(copy.roles.map((entry) => ({ roleId: entry.roleId, lifecycleOverride: entry.lifecycleOverride }))).toEqual([
      { roleId: task.id, lifecycleOverride: 'task' },
      { roleId: resident.id, lifecycleOverride: 'resident' },
      { roleId: follow.id, lifecycleOverride: '' },
    ]);
    expect(copy.roles).toEqual(source.roles);
    // 源分组零变化
    expect(getTeam(db, source.id)).toEqual(source);
  });

  it('disabled 成员照原样复制（§25.4）：成员仍在、顺序与 lifecycle 覆盖逐字段保留，角色库停用标记不变', () => {
    const disabled = createRole(db, { name: 'OffMember', enabled: false }, gen);
    const active = createRole(db, { name: 'OnMember' }, gen);
    const source = createTeam(
      db,
      {
        name: '含停用成员组',
        members: [
          { roleId: disabled.id, lifecycle: 'resident' },
          { roleId: active.id, lifecycle: '' },
        ],
      },
      gen,
    );
    const copy = duplicateTeam(db, { sourceId: source.id }, gen)!;
    // 停用成员不被过滤、顺序与覆盖原样带过（enable 时才会按既有规则跳过）
    expect(
      copy.roles.map((entry) => ({ roleId: entry.roleId, lifecycle: entry.lifecycle, lifecycleOverride: entry.lifecycleOverride })),
    ).toEqual([
      { roleId: disabled.id, lifecycle: 'resident', lifecycleOverride: 'resident' },
      { roleId: active.id, lifecycle: 'resident', lifecycleOverride: '' },
    ]);
    expect(copy.roles).toEqual(source.roles);
    // 复制只增新实体，不动角色库本身（disabled 仍 disabled）
    expect(getRole(db, disabled.id)!.enabled).toBe(false);
    expect(getTeam(db, source.id)).toEqual(source);
  });

  it('空分组复制：0 成员、name 递增；分组名允许空白（原名含空白也照抄后缀）', () => {
    const source = createTeam(db, { name: '空 组' }, gen);
    const first = duplicateTeam(db, { sourceId: source.id }, gen)!;
    const second = duplicateTeam(db, { sourceId: source.id }, gen)!;
    expect(first.roles).toEqual([]);
    expect([first.name, second.name]).toEqual(['空 组-副本', '空 组-副本2']);
  });

  // M26 / D82：流程声明是分组内容的一部分，复制体与源逐字段一致（faithful copy，null 也照带）
  it('流程声明随复制带过（M26 / D82）：flowTemplate 逐字段复制，源分组零变化', () => {
    const dev = createRole(db, { name: 'FlowDev' }, gen);
    const qa = createRole(db, { name: 'FlowQA' }, gen);
    const source = createTeam(
      db,
      {
        name: '循环组',
        flowTemplate: { roles: ['FlowDev', 'FlowQA'], requireReview: true },
        members: [
          { roleId: dev.id, lifecycle: 'task' },
          { roleId: qa.id, lifecycle: 'task' },
        ],
      },
      gen,
    );
    const copy = duplicateTeam(db, { sourceId: source.id }, gen)!;
    expect(copy.flowTemplate).toEqual({ roles: ['FlowDev', 'FlowQA'], requireReview: true });
    expect(copy.flowTemplate).not.toBe(source.flowTemplate); // 深结构独立，不是共享引用
    expect(getTeam(db, source.id)).toEqual(source); // 源分组零变化

    // 无流程分组：复制体同样是无流程（null 原样带过，不臆造空模板）
    const plain = createTeam(db, { name: '无流程组', roleIds: [dev.id] }, gen);
    expect(duplicateTeam(db, { sourceId: plain.id }, gen)!.flowTemplate).toBeNull();
  });

  it('显式 name：按该名创建；与既有分组重名允许（分组名不唯一，复制态与常规 create 对齐，裁决 R1）', () => {
    const source = createTeam(db, { name: '评审组' }, gen);
    createTeam(db, { name: '发布组' }, gen);
    const named = duplicateTeam(db, readDuplicateInput({ sourceId: source.id, name: '评审组二组' }, 'team'), gen)!;
    expect(named.name).toBe('评审组二组');
    // 显式重名照办、不递增、不改名：create/update 允许分组重名，复制态不得更严（R1）
    const sameName = duplicateTeam(db, readDuplicateInput({ sourceId: source.id, name: '发布组' }, 'team'), gen)!;
    expect(sameName.name).toBe('发布组');
    const selfName = duplicateTeam(db, readDuplicateInput({ sourceId: source.id, name: '评审组' }, 'team'), gen)!;
    expect(selfName.name).toBe('评审组');
    // 两条同名分组可共存，且是不同实体（id 不同）
    expect([sameName.id, selfName.id].every((id) => id !== source.id)).toBe(true);
    expect(db.prepare('SELECT COUNT(*) AS n FROM teams').get()).toEqual({ n: 5 }); // 评审组 / 发布组 / 评审组二组 / 发布组 / 评审组
    expect(getTeam(db, source.id)).toEqual(source);
  });

  it('源不存在 → undefined（REST 转 404），库内零变化', () => {
    expect(duplicateTeam(db, { sourceId: 'team-nope' }, gen)).toBeUndefined();
    expect(db.prepare('SELECT COUNT(*) AS n FROM teams').get()).toEqual({ n: 0 });
  });
});

// ————————————————————————— 复制不改引用（房间/快照零变化） —————————————————————————

describe('复制不改引用：已开启房间名册快照与房间数据零变化', () => {
  let db: NodeSqliteDb;
  let gen: IdGen;

  beforeEach(() => {
    db = openMemoryDb();
    gen = makeIdGen();
  });

  afterEach(() => db.close());

  it('复制角色/分组后：房间名册快照、rooms/room_members/room_messages/room_tasks 行数与源分组全部不变', async () => {
    const dev = createRole(db, { name: 'Dev' }, gen);
    const qa = createRole(db, { name: 'QA' }, gen);
    const source = createTeam(
      db,
      {
        name: '开发组',
        members: [
          { roleId: dev.id, lifecycle: 'task' },
          { roleId: qa.id, lifecycle: '' },
        ],
      },
      gen,
    );
    await enableRoom(db, { sessionId: 'session-dup-room', teamId: source.id }, sessionChecks(gen));

    const snapshotBefore = getRoomState(db, 'session-dup-room');
    const countsBefore = {
      rooms: countRows(db, 'rooms'),
      members: countRows(db, 'room_members'),
      messages: countRows(db, 'room_messages'),
      tasks: countRows(db, 'room_tasks'),
    };
    expect(snapshotBefore.enabled).toBe(true);

    const teamCopy = duplicateTeam(db, { sourceId: source.id }, gen)!;
    const roleCopy = duplicateRole(db, { sourceId: dev.id }, gen)!;

    // 房间名册快照逐字节不变（快照语义 D3：复制不改已开启房间）
    expect(getRoomState(db, 'session-dup-room')).toEqual(snapshotBefore);
    // 零新房间数据行：不建房间、不把复制体拉进名册、不产生消息/任务
    expect({
      rooms: countRows(db, 'rooms'),
      members: countRows(db, 'room_members'),
      messages: countRows(db, 'room_messages'),
      tasks: countRows(db, 'room_tasks'),
    }).toEqual(countsBefore);
    // 房间仍指向源分组（复制体没有被任何房间引用）
    expect(db.prepare('SELECT team_id FROM rooms').all()).toEqual([{ team_id: source.id }]);
    // 源分组名册不变；复制体是独立的新实体
    expect(getTeam(db, source.id)).toEqual(source);
    expect(teamCopy.id).not.toBe(source.id);
    expect(getTeam(db, teamCopy.id)!.roles).toEqual(source.roles);
    if (!snapshotBefore.enabled) throw new Error('房间应已开启');
    expect(snapshotBefore.roster.map((entry) => entry.roleId)).toEqual([dev.id, qa.id]);
    expect(snapshotBefore.roster.map((entry) => entry.roleId)).not.toContain(roleCopy.id);
  });
});

// ————————————————————————— 迁移无关 —————————————————————————

describe('迁移无关（§25.4：M15 只增内容、无新迁移；v12 之后再无新增）', () => {
  it('MIGRATIONS 仍是 12 段（v12 = M26 流程列）；复制前后 user_version / ta_migrations 不变', () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    try {
      expect(MIGRATIONS).toHaveLength(12);
      expect(db.userVersion()).toBe(12);
      const source = createRole(db, { name: 'Dev' }, gen);
      duplicateRole(db, { sourceId: source.id }, gen);
      const team = createTeam(db, { name: '组', members: [{ roleId: source.id }] }, gen);
      duplicateTeam(db, { sourceId: team.id }, gen);
      expect(db.userVersion()).toBe(12);
      expect((db.prepare('SELECT COUNT(*) AS n FROM ta_migrations').get() as { n: number }).n).toBe(12);
    } finally {
      db.close();
    }
  });
});

// ————————————————————————— 工具层：teamagents_role / teamagents_team 的 duplicate —————————————————————————

interface RegisteredTool {
  name: string;
  description: string;
  parameters: Record<string, any>;
  output: { schema: Record<string, any>; render: (args: unknown, value: unknown) => Array<{ type: 'text'; text: string }> };
  execute(args: unknown, exec?: unknown): Promise<unknown>;
}

function mountConfigTools(deps: { openDb: () => NodeSqliteDb; gen: IdGen }): RegisteredTool[] {
  const tools: RegisteredTool[] = [];
  registerConfigTools(
    {
      tools: {
        register(definition: RegisteredTool) {
          tools.push(definition);
          return () => {};
        },
      },
    } as never,
    deps as never,
  );
  return tools;
}

/** 迷你 JSON Schema 校验（object/required/additionalProperties/array/type/enum/oneOf）：
 *  宿主对 output 做严格校验，多键/少键/类型不符都会让整次工具调用失败，这里提前守门。 */
function schemaProblems(schema: unknown, value: unknown, at = '$'): string[] {
  if (schema === null || typeof schema !== 'object') return [];
  const node = schema as Record<string, any>;
  if (Array.isArray(node.oneOf)) {
    const branches = node.oneOf.map((branch: unknown) => schemaProblems(branch, value, at));
    return branches.some((problems: string[]) => problems.length === 0) ? [] : [`${at} 不匹配任何 oneOf 分支`];
  }
  const problems: string[] = [];
  if (Array.isArray(node.enum) && !node.enum.includes(value)) problems.push(`${at} 不在 enum 内（实际 ${JSON.stringify(value)}）`);
  if (typeof node.type === 'string') {
    const ok =
      node.type === 'object'
        ? typeof value === 'object' && value !== null && !Array.isArray(value)
        : node.type === 'array'
          ? Array.isArray(value)
          : node.type === 'string'
            ? typeof value === 'string'
            : node.type === 'integer'
              ? typeof value === 'number' && Number.isSafeInteger(value)
              : node.type === 'boolean'
                ? typeof value === 'boolean'
                : true;
    if (!ok) return [...problems, `${at} 类型应为 ${node.type}`];
  }
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    const properties = typeof node.properties === 'object' && node.properties !== null ? (node.properties as Record<string, any>) : {};
    for (const key of (Array.isArray(node.required) ? node.required : []) as string[]) {
      if (!(key in record)) problems.push(`${at}.${key} 缺少 required 键`);
    }
    if (node.additionalProperties === false) {
      for (const key of Object.keys(record)) if (!(key in properties)) problems.push(`${at}.${key} 未在 schema 声明`);
    }
    for (const [key, sub] of Object.entries(properties)) {
      if (key in record) problems.push(...schemaProblems(sub, record[key], `${at}.${key}`));
    }
  }
  if (Array.isArray(value) && typeof node.items === 'object' && node.items !== null) {
    value.forEach((item, index) => problems.push(...schemaProblems(node.items, item, `${at}[${index}]`)));
  }
  return problems;
}

async function toolErrorOf(promise: Promise<unknown>): Promise<Error> {
  const error = await promise.then(
    () => new Error('应当抛错'),
    (cause: unknown) => cause as Error,
  );
  expect(error.message).not.toBe('应当抛错');
  return error;
}

describe('工具层：duplicate 动作（与 REST 共用服务层，不绕 HTTP）', () => {
  let db: NodeSqliteDb;
  let gen: IdGen;
  let roleTool: RegisteredTool;
  let teamTool: RegisteredTool;

  beforeEach(() => {
    db = openMemoryDb();
    gen = makeIdGen();
    const tools = mountConfigTools({ openDb: () => db, gen });
    roleTool = tools.find((tool) => tool.name === 'teamagents_role')!;
    teamTool = tools.find((tool) => tool.name === 'teamagents_team')!;
  });

  afterEach(() => db.close());

  it('input schema 声明 duplicate 动作（enum + id 必填说明 + description 提到复制）', () => {
    for (const tool of [roleTool, teamTool]) {
      expect(tool.parameters.properties.action.enum).toEqual(['list', 'create', 'update', 'delete', 'duplicate']);
      expect(tool.parameters.properties.id.description).toContain('duplicate');
      expect(tool.description).toContain('复制');
      expect(tool.description).toContain('duplicate');
      expect(tool.parameters.properties.action.description).toContain('duplicate');
    }
  });

  it('role.duplicate：返回角色视图（逐字段复制 + 自动名字 + teams 为空），输出对齐 output.schema', async () => {
    const source = createRole(
      db,
      {
        name: 'Dev',
        description: '负责实现',
        prompt: '你是开发角色',
        provider: 'deepseek',
        model: 'deepseek-chat',
        reasoningEffort: 'high',
        color: 'violet',
        avatar: 'curly',
        sort: 4,
        enabled: false,
        agentPreset: 'cordis',
      },
      gen,
    );
    const value = (await roleTool.execute({ action: 'duplicate', id: source.id }, exec)) as Record<string, any>;
    expect(schemaProblems(roleTool.output.schema, value)).toEqual([]);
    expect(value.ok).toBe(true);
    expect(value.role.name).toBe('Dev-副本');
    expect(value.role.id).not.toBe(source.id);
    expect(value.role.prompt).toBe('你是开发角色');
    expect(value.role.provider).toBe('deepseek');
    expect(value.role.modelId).toBe('deepseek-chat');
    expect(value.role.reasoningEffort).toBe('high');
    expect(value.role.color).toBe('violet');
    expect(value.role.avatar).toBe('curly');
    expect(value.role.sort).toBe(4);
    expect(value.role.enabled).toBe(false);
    // M24 / D80：角色视图不再有 lifecycle 键（schema 也不声明，多键会被 schemaProblems 抓到）
    expect(value.role).not.toHaveProperty('lifecycle');
    expect(value.role.agentPreset).toBe('cordis');
    expect(value.role.teams).toEqual([]); // 复制不继承源角色的入组引用
    expect(listRoles(db)).toHaveLength(2);
  });

  it('role.duplicate 显式 name 照办；重名 → 三段式拒绝且不落行', async () => {
    const source = createRole(db, { name: 'Dev' }, gen);
    createRole(db, { name: 'Reviewer' }, gen);
    const named = (await roleTool.execute({ action: 'duplicate', id: source.id, name: 'DevCopy' }, exec)) as Record<string, any>;
    expect(named.role.name).toBe('DevCopy');
    const error = await toolErrorOf(roleTool.execute({ action: 'duplicate', id: source.id, name: 'dev' }, exec));
    const lines = error.message.split('\n');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toContain('重名');
    expect(listRoles(db).map((role) => role.name)).toEqual(['Dev', 'Reviewer', 'DevCopy']);
  });

  it('role.duplicate：缺 id / 源不存在 / 名字含空白 → 三段式（不落任何行）', async () => {
    const missingId = await toolErrorOf(roleTool.execute({ action: 'duplicate' }, exec));
    expect(missingId.message.split('\n')[0]).toContain('必须传 id');
    expect(missingId.message.split('\n')).toHaveLength(3);

    const notFound = await toolErrorOf(roleTool.execute({ action: 'duplicate', id: 'role-nope' }, exec));
    expect(notFound.message.split('\n')[0]).toContain('未找到角色');
    expect(notFound.message.split('\n')).toHaveLength(3);

    const source = createRole(db, { name: 'Dev' }, gen);
    const badName = await toolErrorOf(roleTool.execute({ action: 'duplicate', id: source.id, name: 'Bad Name' }, exec));
    expect(badName.message).toContain('空白');
    expect(listRoles(db)).toHaveLength(1);
  });

  it('team.duplicate：成员顺序 + 逐成员覆盖三态原样复制，输出对齐 output.schema', async () => {
    const resident = createRole(db, { name: 'Resident' }, gen);
    const task = createRole(db, { name: 'Task' }, gen);
    const source = createTeam(
      db,
      {
        name: '评审组',
        description: '三人评审',
        members: [
          { roleId: task.id, lifecycle: 'task' },
          { roleId: resident.id, lifecycle: 'resident' },
        ],
      },
      gen,
    );
    const value = (await teamTool.execute({ action: 'duplicate', id: source.id }, exec)) as Record<string, any>;
    expect(schemaProblems(teamTool.output.schema, value)).toEqual([]);
    expect(value.ok).toBe(true);
    expect(value.team.name).toBe('评审组-副本');
    expect(value.team.description).toBe('三人评审');
    expect(value.team.memberCount).toBe(2);
    expect(value.team.members.map((member: any) => ({ id: member.id, lifecycle: member.lifecycle, lifecycleOverride: member.lifecycleOverride }))).toEqual([
      { id: task.id, lifecycle: 'task', lifecycleOverride: 'task' },
      { id: resident.id, lifecycle: 'resident', lifecycleOverride: 'resident' },
    ]);
    expect(getTeam(db, source.id)!.name).toBe('评审组'); // 源分组零变化
  });

  it('role.duplicate 自动名并发竞态耗尽 → 三段式（summary/hint/state 齐全，hint 引导手动指定 name）', async () => {
    const source = createRole(db, { name: 'RaceTool' }, gen);
    const racing = raceOnRoleInsert(db, 100);
    const racingRoleTool = mountConfigTools({ openDb: () => racing.db, gen }).find((tool) => tool.name === 'teamagents_role')!;
    const error = await toolErrorOf(racingRoleTool.execute({ action: 'duplicate', id: source.id }, exec));
    const lines = error.message.split('\n');
    expect(lines).toHaveLength(3); // 三段式：summary / hint / state
    expect(lines[0]).toContain('重试 3 次');
    expect(lines[1]).toContain('手动指定 name');
    expect(lines[2]).toContain('当前有角色'); // state 段：当前角色库清单（libraryState）
    expect(racing.conflicts()).toBe(4); // 首次 + 3 次重试后放弃
  });

  it('team.duplicate：disabled 成员照原样复制（成员仍在、顺序/覆盖保留、视图 enabled=false）', async () => {
    const disabled = createRole(db, { name: 'OffMember', enabled: false }, gen);
    const active = createRole(db, { name: 'OnMember' }, gen);
    const source = createTeam(
      db,
      {
        name: '含停用成员组',
        members: [
          { roleId: disabled.id, lifecycle: 'resident' },
          { roleId: active.id, lifecycle: '' },
        ],
      },
      gen,
    );
    const value = (await teamTool.execute({ action: 'duplicate', id: source.id }, exec)) as Record<string, any>;
    expect(schemaProblems(teamTool.output.schema, value)).toEqual([]);
    expect(value.team.memberCount).toBe(2);
    expect(
      value.team.members.map((member: any) => ({
        id: member.id,
        enabled: member.enabled,
        lifecycle: member.lifecycle,
        lifecycleOverride: member.lifecycleOverride,
      })),
    ).toEqual([
      { id: disabled.id, enabled: false, lifecycle: 'resident', lifecycleOverride: 'resident' },
      { id: active.id, enabled: true, lifecycle: 'resident', lifecycleOverride: '' },
    ]);
  });

  it('team.duplicate：空分组、显式重名允许（与 create 对齐，R1）、源不存在 → 各自结果/三段式', async () => {
    const empty = createTeam(db, { name: '空组' }, gen);
    const copy = (await teamTool.execute({ action: 'duplicate', id: empty.id }, exec)) as Record<string, any>;
    expect(copy.team.memberCount).toBe(0);

    // 显式与既有分组同名：照办（不递增、不改名、不拒绝），两条同名分组可共存
    const other = createTeam(db, { name: '发布组' }, gen);
    const sameName = (await teamTool.execute({ action: 'duplicate', id: other.id, name: '空组' }, exec)) as Record<string, any>;
    expect(schemaProblems(teamTool.output.schema, sameName)).toEqual([]);
    expect(sameName.team.name).toBe('空组');
    expect(sameName.team.id).not.toBe(empty.id);

    const notFound = await toolErrorOf(teamTool.execute({ action: 'duplicate', id: 'team-nope' }, exec));
    expect(notFound.message.split('\n')[0]).toContain('未找到预分组');
  });
});

// ————————————————————————— REST：POST /teamagents/{roles,teams}/duplicate —————————————————————————

function fakeReq(method: string, url: string, body?: unknown): unknown {
  const stream = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]) as unknown as {
    method: string;
    url: string;
    headers: Record<string, string>;
  };
  stream.method = method;
  stream.url = url;
  stream.headers = {};
  return stream;
}

function fakeRes(): {
  statusCode: number;
  headers: Record<string, string | number>;
  text: string;
  setHeader: (name: string, value: string | number) => void;
  end: (chunk?: string | Buffer) => void;
} {
  const out = {
    statusCode: 0,
    headers: {} as Record<string, string | number>,
    text: '',
    setHeader(name: string, value: string | number) {
      out.headers[name] = value;
    },
    end(chunk?: string | Buffer) {
      if (chunk !== undefined) out.text += chunk.toString();
    },
  };
  return out;
}

interface MountedHost {
  handler: (req: unknown, res: unknown) => Promise<void>;
  dispose: () => void;
}

/** 最小 fake ctx：只为挂 REST 路由（apply 的副作用面都能空转；DB 走临时 TEAMAGENTS_HOME） */
function mountHost(): MountedHost {
  let handler: MountedHost['handler'] | null = null;
  const disposers: Array<() => void> = [];
  const ctx = {
    effect(fn: () => unknown) {
      const dispose = fn();
      if (typeof dispose === 'function') disposers.push(dispose as () => void);
    },
    webServer: {
      register(options: { handler: MountedHost['handler'] }) {
        handler = options.handler;
        return () => {};
      },
    },
    tools: {
      register() {
        return () => {};
      },
    },
    agents: {
      get() {
        return undefined;
      },
      list() {
        return [];
      },
    },
    on() {
      return () => {};
    },
    get() {
      return undefined;
    },
  };
  apply(ctx);
  if (handler === null) throw new Error('host 没有注册路由');
  return {
    handler,
    dispose() {
      for (const dispose of disposers.reverse()) dispose();
    },
  };
}

describe('REST：POST /teamagents/{roles,teams}/duplicate', () => {
  let mounted: MountedHost;
  let home: string;

  beforeAll(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'teamagents-duplicate-'));
    process.env.TEAMAGENTS_HOME = home;
    mounted = mountHost();
  });

  afterAll(() => {
    mounted.dispose();
    closeDatabase();
    delete process.env.TEAMAGENTS_HOME;
    fs.rmSync(home, { recursive: true, force: true });
  });

  async function call(method: string, url: string, body?: unknown): Promise<{ status: number; json: any }> {
    const res = fakeRes();
    await mounted.handler(fakeReq(method, url, body), res);
    return { status: res.statusCode, json: JSON.parse(res.text) as any };
  }

  /** 三段式错误结构：{ error: { summary, hint, state } } 三段都非空 */
  function expectSelfHealing(response: { status: number; json: any }, status: number): any {
    expect(response.status).toBe(status);
    const parts = response.json.error;
    expect(parts).toBeDefined();
    for (const key of ['summary', 'hint', 'state']) {
      expect(typeof parts[key], key).toBe('string');
      expect(parts[key].length, key).toBeGreaterThan(0);
    }
    expect(Object.keys(parts).sort()).toEqual(['hint', 'state', 'summary']);
    return parts;
  }

  async function seedRole(body: Record<string, unknown>): Promise<any> {
    const response = await call('POST', '/teamagents/roles', body);
    expect(response.json.error).toBeUndefined();
    return response.json.role;
  }

  /** 当前角色/分组列表（REST 的读面，用于「返回形状与 create 一致 / 不落库」断言） */
  async function listOf(pathname: 'roles' | 'teams'): Promise<any[]> {
    const response = await call('GET', `/teamagents/${pathname}`);
    expect(response.status).toBe(200);
    return response.json[pathname];
  }

  it('POST /roles/duplicate：立即创建，返回形状与 create 一致（{ role }），字段逐项复制、名字 <原名>-副本', async () => {
    const source = await seedRole({
      name: 'RestDev',
      description: '负责实现',
      prompt: '你是开发角色',
      provider: 'deepseek',
      model: 'deepseek-chat',
      reasoningEffort: 'high',
      color: 'violet',
      avatar: 'curly',
      sort: 6,
      enabled: false,
      agentPreset: 'cordis',
    });
    const response = await call('POST', '/teamagents/roles/duplicate', { sourceId: source.id });
    expect(response.status).toBe(200);
    expect(Object.keys(response.json)).toEqual(['role']); // 与 POST /roles 同形状，Client 可直接插列表
    const copy = response.json.role;
    expect(copy.id).not.toBe(source.id);
    expect(copy.name).toBe('RestDev-副本');
    // 除 id/name/创建时间外逐字段一致（JSON 返回面）
    const strip = (role: any) => {
      const { id: _id, name: _name, createdAt: _c, updatedAt: _u, ...rest } = role;
      return rest;
    };
    expect(strip(copy)).toEqual(strip(source));
    // 已落库：列表里两个角色都在
    expect((await listOf('roles')).map((role) => role.name)).toEqual(['RestDev', 'RestDev-副本']);
  });

  it('名字递增 1→2→3（REST 走同一服务层，HTTP 不做名字处理）', async () => {
    const source = await seedRole({ name: 'RestCopyMe' });
    const names: string[] = [];
    for (let index = 0; index < 3; index += 1) {
      const response = await call('POST', '/teamagents/roles/duplicate', { sourceId: source.id });
      expect(response.status).toBe(200);
      names.push(response.json.role.name);
    }
    expect(names).toEqual(['RestCopyMe-副本', 'RestCopyMe-副本2', 'RestCopyMe-副本3']);
  });

  it('显式 name 冲突 → 400 三段式且不静默改名、不落库；空串/含空白同样 400', async () => {
    const source = await seedRole({ name: 'RestSame' });
    const countBefore = (await listOf('roles')).length;
    const conflict = await call('POST', '/teamagents/roles/duplicate', { sourceId: source.id, name: 'restsame' });
    const parts = expectSelfHealing(conflict, 400);
    expect(parts.summary).toContain('重名');
    expect(parts.summary).toContain('RestSame');
    expect((await listOf('roles')).length).toBe(countBefore); // 没有静默改成 RestSame-副本2
    expectSelfHealing(await call('POST', '/teamagents/roles/duplicate', { sourceId: source.id, name: '' }), 400);
    expectSelfHealing(await call('POST', '/teamagents/roles/duplicate', { sourceId: source.id, name: 'Bad Name' }), 400);
  });

  it('sourceId 缺失/非字符串 → 400；sourceId 不存在 → 404（均为三段式）', async () => {
    expectSelfHealing(await call('POST', '/teamagents/roles/duplicate', {}), 400);
    expectSelfHealing(await call('POST', '/teamagents/roles/duplicate', { sourceId: 42 }), 400);
    const notFound = expectSelfHealing(await call('POST', '/teamagents/roles/duplicate', { sourceId: 'role-nope' }), 404);
    expect(notFound.summary).toContain('不存在');
  });

  it('GET /roles/duplicate → 405（该端点是 POST 专用，不与 /roles/:id 混用）', async () => {
    expectSelfHealing(await call('GET', '/teamagents/roles/duplicate'), 405);
    expectSelfHealing(await call('GET', '/teamagents/teams/duplicate'), 405);
  });

  it('POST /teams/duplicate：复制 description + 成员顺序 + 逐成员会话策略覆盖三态；空分组也可复制', async () => {
    const resident = await seedRole({ name: 'RestResident' });
    const task = await seedRole({ name: 'RestTask' });
    const follow = await seedRole({ name: 'RestFollow' });
    const created = await call('POST', '/teamagents/teams', {
      name: 'Rest评审组',
      description: '三人评审',
      members: [
        { roleId: task.id, lifecycle: 'task' },
        { roleId: resident.id, lifecycle: 'resident' },
        { roleId: follow.id, lifecycle: '' },
      ],
    });
    expect(created.json.error).toBeUndefined();
    const source = created.json.team;
    const response = await call('POST', '/teamagents/teams/duplicate', { sourceId: source.id });
    expect(response.status).toBe(200);
    expect(Object.keys(response.json)).toEqual(['team']);
    const copy = response.json.team;
    expect(copy.id).not.toBe(source.id);
    expect(copy.name).toBe('Rest评审组-副本');
    expect(copy.description).toBe('三人评审');
    const roster = (team: any) =>
      team.roles.map((entry: any) => ({ roleId: entry.roleId, lifecycle: entry.lifecycle, lifecycleOverride: entry.lifecycleOverride }));
    expect(roster(copy)).toEqual(roster(source));
    expect(roster(copy)).toEqual([
      { roleId: task.id, lifecycle: 'task', lifecycleOverride: 'task' },
      { roleId: resident.id, lifecycle: 'resident', lifecycleOverride: 'resident' },
      { roleId: follow.id, lifecycle: 'resident', lifecycleOverride: '' },
    ]);

    const empty = (await call('POST', '/teamagents/teams', { name: 'Rest空组' })).json.team;
    const emptyCopy = (await call('POST', '/teamagents/teams/duplicate', { sourceId: empty.id })).json.team;
    expect(emptyCopy.roles).toEqual([]);
  });

  it('teams 显式 name 重名允许（分组名不唯一，复制态与 create 对齐，R1）：成功且名字逐字保留；sourceId 不存在 → 404', async () => {
    const source = (await call('POST', '/teamagents/teams', { name: 'Rest发布组' })).json.team;
    const sameName = await call('POST', '/teamagents/teams/duplicate', { sourceId: source.id, name: 'Rest发布组' });
    expect(sameName.status).toBe(200);
    expect(sameName.json.team.name).toBe('Rest发布组'); // 照办：不递增成 -副本2、不改名、不拒绝
    expect(sameName.json.team.id).not.toBe(source.id);
    // 两条同名分组可共存（列表里就是两条）
    expect((await listOf('teams')).filter((team) => team.name === 'Rest发布组')).toHaveLength(2);
    expectSelfHealing(await call('POST', '/teamagents/teams/duplicate', { sourceId: 'team-nope' }), 404);
  });

  it('teams 复制保留 disabled 成员（REST 端到端）：成员仍在、顺序/覆盖不变、角色库停用标记不变', async () => {
    const off = await seedRole({ name: 'RestOffMember', enabled: false });
    const on = await seedRole({ name: 'RestOnMember' });
    const source = (
      await call('POST', '/teamagents/teams', {
        name: 'Rest含停用成员',
        members: [
          { roleId: off.id, lifecycle: 'resident' },
          { roleId: on.id, lifecycle: '' },
        ],
      })
    ).json.team;
    const copy = (await call('POST', '/teamagents/teams/duplicate', { sourceId: source.id })).json.team;
    expect(
      copy.roles.map((entry: any) => ({ roleId: entry.roleId, lifecycle: entry.lifecycle, lifecycleOverride: entry.lifecycleOverride })),
    ).toEqual([
      { roleId: off.id, lifecycle: 'resident', lifecycleOverride: 'resident' },
      { roleId: on.id, lifecycle: 'resident', lifecycleOverride: '' },
    ]);
    // 复制不改角色库：停用角色仍 disabled，且复制体仍引用它（enable 时才按既有规则跳过）
    expect((await listOf('roles')).find((role) => role.id === off.id).enabled).toBe(false);
  });

  it('未命中路由的「可用路由」提示包含两个复制端点（模型/人据此发现入口）', async () => {
    const parts = expectSelfHealing(await call('GET', '/teamagents/no-such-route'), 404);
    expect(parts.hint).toContain('/teamagents/roles[/:id|/duplicate]');
    expect(parts.hint).toContain('/teamagents/teams[/:id|/duplicate]');
  });

  it('REST 与工具同源：同一次重名拒绝，REST 的 400 summary 与工具错误首行逐字一致', async () => {
    const source = await seedRole({ name: 'RestSameSrc' });
    const rest = await call('POST', '/teamagents/roles/duplicate', { sourceId: source.id, name: 'restsamesrc' });
    const restParts = expectSelfHealing(rest, 400);

    // 工具面：独立内存库，同源同错误类（DuplicateRoleNameError）→ 同 summary
    const db = openMemoryDb();
    try {
      const gen = makeIdGen();
      const toolSource = createRole(db, { name: 'RestSameSrc' }, gen);
      const roleTool = mountConfigTools({ openDb: () => db, gen }).find((tool) => tool.name === 'teamagents_role')!;
      const error = await toolErrorOf(roleTool.execute({ action: 'duplicate', id: toolSource.id, name: 'restsamesrc' }, exec));
      // 同一错误类 / 同一文案来源；两个通道的既有标点惯例不同（工具句末带「。」、REST summary 不带），
      // 去掉句末标点后逐字一致即证明「同一服务层实现、不经 HTTP 自调用」。
      const stripTail = (text: string) => text.replace(/。$/, '');
      expect(stripTail(error.message.split('\n')[0]!)).toBe(stripTail(restParts.summary));
    } finally {
      db.close();
    }
  });

  it('state 计数随复制增长；db.version 仍是 12（复制不新增迁移）', async () => {
    const before = await call('GET', '/teamagents/state');
    expect(before.json.db.version).toBe(12);
    const role = await seedRole({ name: 'RestStateRole' });
    await call('POST', '/teamagents/roles/duplicate', { sourceId: role.id });
    const team = (await call('POST', '/teamagents/teams', { name: 'RestStateTeam', members: [{ roleId: role.id }] })).json.team;
    await call('POST', '/teamagents/teams/duplicate', { sourceId: team.id });
    const after = await call('GET', '/teamagents/state');
    expect(after.json.counts).toEqual({ roles: before.json.counts.roles + 2, teams: before.json.counts.teams + 2 });
    expect(after.json.db.version).toBe(12);
  });
});
