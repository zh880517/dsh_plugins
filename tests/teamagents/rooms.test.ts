// 房间服务守门（M2-1）：enable 校验矩阵 × 三段式、快照固化、全员 not_started、enable 落
// system 消息、disable 未锁定成功/锁定后拒绝、getRoomState 两态、三件工具的数据面
// （post/roster/context）。纯逻辑直测：内存 node:sqlite + 注入的 sessionCheck
// 假件 + IdGen 假件——不碰 TEAMAGENTS_HOME，不碰宿主。
import { describe, expect, it } from 'vitest';
import { NodeSqliteDb } from '../../plugins/teamagents/src/sqlite.js';
import {
  UnknownRoleIdsError,
  countRoles,
  createRole,
  createTeam,
  getRole,
  getTeam,
  listRoles,
  migrateSchema,
  updateRole,
  updateTeam,
  type IdGen,
  type SqlWriter,
} from '../../plugins/teamagents/src/db.js';
import { FieldValidationError, readRoomEnableInput } from '../../plugins/teamagents/src/validation.js';
import {
  RoomError,
  describeRoomError,
  disableRoom,
  enableRoom,
  getRoomState,
  loadDispatchRoom,
  loadLeadRoom,
  loadProjectionRoom,
  parseMemberSnapshot,
  postLeadMessage,
  roomContext,
  roomErrorState,
  rosterSummary,
  roomExists,
  setScratchDir,
  type RoomEnableDeps,
} from '../../plugins/teamagents/src/rooms.js';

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
    roleId: () => `role-t${(n += 1)}`,
    teamId: () => `team-t${(n += 1)}`,
    now: () => `2026-12-01T00:00:00.${String((tick += 1)).padStart(4, '0')}Z`,
  };
}

/** 可控的会话核验假件（M5-2 #13：一次读取同时给「存在 / 空白」）：
 *  known = 宿主里存在的会话；blank = 尚无用户消息的会话 */
function makeSessionChecks(known: string[], blank: string[]): RoomEnableDeps {
  return {
    sessionCheck: async (sessionId) => ({ exists: known.includes(sessionId), blank: blank.includes(sessionId) }),
    gen: makeIdGen(),
  };
}

const ALWAYS: RoomEnableDeps = {
  sessionCheck: async () => ({ exists: true, blank: true }),
  gen: makeIdGen(),
};

/** 断言 RoomError 三段式齐备：code/summary/hint + describeRoomError 的 state 非空 */
function expectRoomError(error: unknown, code: string): RoomError {
  expect(error).toBeInstanceOf(RoomError);
  const roomError = error as RoomError;
  expect(roomError.code).toBe(code);
  expect(roomError.summary.length).toBeGreaterThan(0);
  expect(roomError.hint.length).toBeGreaterThan(0);
  const parts = describeRoomError(roomError);
  expect(parts.summary).toBe(roomError.summary);
  expect(parts.hint).toBe(roomError.hint);
  expect(parts.state.length).toBeGreaterThan(0);
  return roomError;
}

/** 同步调用的取错助手（post/roster/context/disable 是同步函数，直接调会原地抛） */
function catchError(fn: () => unknown): unknown {
  try {
    fn();
    return new Error('应当抛错');
  } catch (error) {
    return error;
  }
}

/** 造一个两角色的预分组 */
function seedTeam(db: NodeSqliteDb): { teamId: string; roleIds: string[] } {
  const gen = makeIdGen();
  const r1 = createRole(db, { name: 'Architect', description: '把关技术方案', prompt: '你是架构师', color: 'violet' }, gen);
  const r2 = createRole(db, { name: 'Dev', description: '写代码', provider: 'deepseek', model: 'deepseek-chat' }, gen);
  const team = createTeam(db, { name: '评审组', roleIds: [r1.id, r2.id] }, gen);
  return { teamId: team.id, roleIds: [r1.id, r2.id] };
}

describe('enable 校验矩阵（全部 400 三段式）', () => {
  it('会话不存在 → session-not-found', async () => {
    const db = openMemoryDb();
    const { teamId } = seedTeam(db);
    const error = await enableRoom(db, { sessionId: 's-nope', teamId }, makeSessionChecks(['s-other'], ['s-other'])).catch((e: unknown) => e);
    expectRoomError(error, 'session-not-found');
    expect(roomExists(db, 's-nope')).toBe(false);
    db.close();
  });

  it('会话非空白（已有用户消息）→ session-not-blank', async () => {
    const db = openMemoryDb();
    const { teamId } = seedTeam(db);
    const error = await enableRoom(db, { sessionId: 's-dirty', teamId }, makeSessionChecks(['s-dirty'], ['s-clean'])).catch((e: unknown) => e);
    expectRoomError(error, 'session-not-blank');
    expect(roomExists(db, 's-dirty')).toBe(false);
    db.close();
  });

  it('已开启过 → already-enabled（不重复建房间）', async () => {
    const db = openMemoryDb();
    const { teamId } = seedTeam(db);
    await enableRoom(db, { sessionId: 's-1', teamId }, ALWAYS);
    const error = await enableRoom(db, { sessionId: 's-1', teamId }, ALWAYS).catch((e: unknown) => e);
    expectRoomError(error, 'already-enabled');
    db.close();
  });

  it('分组不存在 → team-not-found；分组名册为空 → team-empty', async () => {
    const db = openMemoryDb();
    expectRoomError(await enableRoom(db, { sessionId: 's-1', teamId: 'team-missing' }, ALWAYS).catch((e: unknown) => e), 'team-not-found');

    const gen = makeIdGen();
    const empty = createTeam(db, { name: '空组', roleIds: [] }, gen);
    expectRoomError(await enableRoom(db, { sessionId: 's-1', teamId: empty.id }, ALWAYS).catch((e: unknown) => e), 'team-empty');
    expect(roomExists(db, 's-1')).toBe(false);
    db.close();
  });

  it('手选 roleIds 含无效 id → UnknownRoleIdsError（沿用 M1 语义）', async () => {
    const db = openMemoryDb();
    const { roleIds } = seedTeam(db);
    const error = await enableRoom(db, { sessionId: 's-1', roleIds: [...roleIds, 'role-missing'] }, ALWAYS).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(UnknownRoleIdsError);
    expect((error as UnknownRoleIdsError).ids).toEqual(['role-missing']);
    expect(roomExists(db, 's-1')).toBe(false);
    db.close();
  });

  it('手选 roleIds 空数组/缺字段 → roles-empty（服务层防线，不建 0 成员房间）', async () => {
    const db = openMemoryDb();
    const error = await enableRoom(db, { sessionId: 's-1', roleIds: [] }, ALWAYS).catch((e: unknown) => e);
    expectRoomError(error, 'roles-empty');
    expect(roomExists(db, 's-1')).toBe(false);
    // 直调不带 roleIds 字段（REST 层不会发生，但 M3 工具/内部装配可能）同样拒绝
    expectRoomError(await enableRoom(db, { sessionId: 's-1' }, ALWAYS).catch((e: unknown) => e), 'roles-empty');
    db.close();
  });

  it('手选 roleIds 重复 → roles-duplicate（显式拒绝而非静默去重，避免撞 PK 裸 500）', async () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const role = createRole(db, { name: 'Dev' }, gen);
    const error = await enableRoom(db, { sessionId: 's-1', roleIds: [role.id, role.id] }, ALWAYS).catch((e: unknown) => e);
    expectRoomError(error, 'roles-duplicate');
    expect((error as RoomError).summary).toContain(role.id);
    expect(roomExists(db, 's-1')).toBe(false);
    db.close();
  });

  it('校验顺序：会话不存在优先于分组无效（先查会话再查分组）', async () => {
    const db = openMemoryDb();
    const error = await enableRoom(db, { sessionId: 's-unknown', teamId: 'team-missing' }, makeSessionChecks([], [])).catch((e: unknown) => e);
    expectRoomError(error, 'session-not-found');
    db.close();
  });
});

describe('并发 enable 兜底（事务内复查）', () => {
  it('外层检查通过后、事务内房间已出现 → already-enabled 三段式而非撞 PRIMARY KEY 裸 500', async () => {
    const db = openMemoryDb();
    const { teamId } = seedTeam(db);
    // 模拟交错竞态：外层检查时房间不存在；输家进事务时「并发赢家」已落了房间行。
    // 单线程下检查与事务在同一同步段、该窗口当前不可达；复查把不变式变成结构性的
    // （未来在两者之间插入 await 也不会退化成约束冲突）。
    let raced = false;
    const racing: SqlWriter = {
      prepare: (sql: string) => db.prepare(sql),
      exec: (sql: string) => db.exec(sql),
      userVersion: () => db.userVersion(),
      setUserVersion: (version: number) => db.setUserVersion(version),
      transaction: (fn: () => unknown) => {
        const inner = db.transaction(fn);
        return () => {
          if (!raced) {
            raced = true;
            db.prepare(
              "INSERT INTO rooms (id, team_id, team_name, status, enabled_at, last_activity) VALUES ('s-race', NULL, NULL, 'active', 't-race', 't-race')",
            ).run();
          }
          return inner();
        };
      },
    };
    const error = await enableRoom(racing, { sessionId: 's-race', teamId }, ALWAYS).catch((e: unknown) => e);
    expectRoomError(error, 'already-enabled');
    // 输家事务回滚：没有成员行、没有 system 消息（库里只有赢家那条裸房间行）
    expect(db.prepare('SELECT COUNT(*) AS n FROM room_members WHERE room_id = ?').get('s-race')).toEqual({ n: 0 });
    expect(db.prepare('SELECT COUNT(*) AS n FROM room_messages WHERE room_id = ?').get('s-race')).toEqual({ n: 0 });
    db.close();
  });
});

describe('enable 快照语义', () => {
  it('enable 落 rooms 行 + 成员快照（全员 not_started）+ system 消息「共 N 名成员」', async () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const r1 = createRole(db, { name: 'A', description: '一号' }, gen);
    const r2 = createRole(db, { name: 'B' }, gen);
    const room = await enableRoom(db, { sessionId: 's-1', roleIds: [r2.id, r1.id] }, ALWAYS);

    expect(room).toEqual({ sessionId: 's-1', teamName: null, memberCount: 2, scratchDir: null });
    const state = getRoomState(db, 's-1');
    expect(state.enabled).toBe(true);
    if (!state.enabled) throw new Error('unreachable');
    expect(state.teamName).toBeNull(); // 手选模式：team_name 快照为空
    expect(state.locked).toBe(false); // M2-2 投影落地前恒 false
    expect(state.counts).toEqual({ messages: 1 }); // 只有一条 system 消息
    expect(state.roster.map((entry) => entry.roleId)).toEqual([r1.id, r2.id]); // role_id 升序
    expect(state.roster.every((entry) => entry.memberStatus === 'not_started')).toBe(true);
    expect(state.roster.map((entry) => entry.name)).toEqual(['A', 'B']);

    const message = db.prepare('SELECT seq, kind, author_role_id, author_name, content, source_session, meta FROM room_messages WHERE room_id = ?').get('s-1') as Record<string, unknown>;
    expect(message).toMatchObject({
      seq: 1,
      kind: 'system',
      author_role_id: null,
      author_name: 'TeamAgents',
      content: '群聊已开启，共 2 名成员',
      source_session: null,
      meta: null,
    });
    db.close();
  });

  it('按预分组 enable：team_id/team_name 快照进 rooms 行', async () => {
    const db = openMemoryDb();
    const { teamId } = seedTeam(db);
    const room = await enableRoom(db, { sessionId: 's-1', teamId }, ALWAYS);
    expect(room.teamName).toBe('评审组');
    const row = db.prepare('SELECT team_id, team_name, status FROM rooms WHERE id = ?').get('s-1') as Record<string, unknown>;
    expect(row).toEqual({ team_id: teamId, team_name: '评审组', status: 'active' });
    db.close();
  });

  it('快照固化：enable 后改角色库，房间名册不变（角色库现值只影响此后开启的房间）', async () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const role = createRole(db, { name: 'Dev', description: '写代码', prompt: 'v1' }, gen);
    await enableRoom(db, { sessionId: 's-1', roleIds: [role.id] }, ALWAYS);

    updateRole(db, role.id, { name: 'Dev2', description: '写代码并自测', prompt: 'v2', color: 'red' }, makeIdGen());

    const lead = loadLeadRoom(db, 's-1')!;
    expect(lead.members).toHaveLength(1);
    expect(lead.members[0]).toMatchObject({ roleId: role.id, name: 'Dev', description: '写代码', prompt: 'v1', color: 'blue' });
    // 角色库本身已是新值（对照：快照没跟着变不是查询坏了）
    const fresh = db.prepare('SELECT name, description, prompt, color FROM roles WHERE id = ?').get(role.id) as Record<string, string>;
    expect(fresh).toEqual({ name: 'Dev2', description: '写代码并自测', prompt: 'v2', color: 'red' });
    expect(countRoles(db)).toBe(1);
    db.close();
  });

  it('快照带模型字段（provider/model/reasoningEffort 供 M3 拉起成员用）', async () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const role = createRole(db, { name: 'Dev', provider: 'deepseek', model: 'deepseek-chat', reasoningEffort: 'high' }, gen);
    await enableRoom(db, { sessionId: 's-1', roleIds: [role.id] }, ALWAYS);
    const lead = loadLeadRoom(db, 's-1')!;
    expect(lead.members[0]).toMatchObject({ provider: 'deepseek', model: 'deepseek-chat', reasoningEffort: 'high' });
    db.close();
  });
});

describe('disable 与锁定', () => {
  it('未锁定的房间 disable：rooms/room_members/room_messages 全删（未锁定房间没有有价值的投影）', async () => {
    const db = openMemoryDb();
    const { teamId } = seedTeam(db);
    await enableRoom(db, { sessionId: 's-1', teamId }, ALWAYS);
    postLeadMessage(db, 's-1', '先自测再交', makeIdGen());

    disableRoom(db, 's-1');
    expect(getRoomState(db, 's-1')).toEqual({ enabled: false });
    expect(db.prepare('SELECT COUNT(*) AS n FROM room_members WHERE room_id = ?').get('s-1')).toEqual({ n: 0 });
    expect(db.prepare('SELECT COUNT(*) AS n FROM room_messages WHERE room_id = ?').get('s-1')).toEqual({ n: 0 });
    db.close();
  });

  it('锁定后（存在 kind=user 消息行）disable → 400 三段式 room-locked', async () => {
    const db = openMemoryDb();
    const { teamId } = seedTeam(db);
    await enableRoom(db, { sessionId: 's-1', teamId }, ALWAYS);
    // 首条用户消息（M2-2 投影落地前直接造一行 kind=user 的房间消息模拟锁定）
    db.prepare(
      "INSERT INTO room_messages (room_id, seq, kind, author_role_id, author_name, content, ts, source_session, source_seq, meta) VALUES ('s-1', 2, 'user', NULL, '用户', '开始吧', '2026-12-01T00:00:00.0002Z', 's-1', 5, NULL)",
    ).run();

    const error = catchError(() => disableRoom(db, 's-1'));
    expectRoomError(error, 'room-locked');
    expect(getRoomState(db, 's-1').enabled).toBe(true); // 房间保留

    // 锁定口径同步进 state 路由形状
    const state = getRoomState(db, 's-1');
    expect(state.enabled && state.locked).toBe(true);
    db.close();
  });

  it('未开启的会话 disable → room-not-enabled', () => {
    const db = openMemoryDb();
    expectRoomError(catchError(() => disableRoom(db, 's-nope')), 'room-not-enabled');
    db.close();
  });
});

describe('getRoomState 两态', () => {
  it('未开启 → {enabled:false}（不报错，页签 sync 的轮询语义）', () => {
    const db = openMemoryDb();
    expect(getRoomState(db, 'anything')).toEqual({ enabled: false });
    db.close();
  });

  it('已开启 → 契约形状（teamName/roster/locked/counts/flow；roster 行含 M3-1 的 model 合成行）', async () => {
    const db = openMemoryDb();
    const { teamId } = seedTeam(db);
    await enableRoom(db, { sessionId: 's-1', teamId }, ALWAYS);
    const state = getRoomState(db, 's-1');
    expect(Object.keys(state).sort()).toEqual(['counts', 'enabled', 'flow', 'locked', 'roster', 'scratchDir', 'teamName']);
    // M26 / D82–D84：无流程房间的 flow 是零值（不是缺键）——REST/客户端可无条件读
    expect(state.enabled && state.flow).toEqual({
      enabled: false,
      roles: [],
      requireReview: false,
      loopState: 'idle',
      loopTask: '',
      planReview: null,
    });
    expect(state.enabled && Object.keys(state.roster[0]!).sort()).toEqual([
      'agentPreset',
      'avatar',
      'color',
      'description',
      'lifecycle',
      'memberStatus',
      'model',
      'name',
      'roleId',
      'statusKind',
    ]);
    db.close();
  });

  // M23 / D79：not_started 再按 joined_at 分「从未激活」与「reset_team 清理后未重新拉起」；
  // 只影响展示，底层 memberStatus 仍是 not_started（派发/停止逻辑不变）。
  it('statusKind：not_started + joined_at=null → not_started；joined_at 有值 → reset；其余沿用 memberStatus', async () => {
    const db = openMemoryDb();
    const { teamId, roleIds } = seedTeam(db);
    await enableRoom(db, { sessionId: 's-1', teamId }, ALWAYS);
    const fresh = getRoomState(db, 's-1');
    expect(fresh.enabled && fresh.roster.every((entry) => entry.statusKind === 'not_started')).toBe(true);

    // 模拟 reset_team 后：status 回 not_started，但 joined_at 保留
    db.prepare("UPDATE room_members SET member_status = 'not_started', joined_at = '2026-12-01T00:00:00.0001Z' WHERE room_id = 's-1' AND role_id = ?").run(roleIds[0]);
    // 其余状态原样透出
    db.prepare("UPDATE room_members SET member_status = 'running' WHERE room_id = 's-1' AND role_id = ?").run(roleIds[1]);
    const state = getRoomState(db, 's-1');
    expect(state.enabled).toBe(true);
    const byName = new Map(state.enabled ? state.roster.map((entry) => [entry.name, entry]) : []);
    expect(byName.get('Architect')?.statusKind).toBe('reset');
    expect(byName.get('Architect')?.memberStatus).toBe('not_started');
    expect(byName.get('Dev')?.statusKind).toBe('running');
    db.close();
  });

  it('roster model 字段：快照 provider/model 均非空 → provider/model；任一为空 → 空串（跟随 Lead）', async () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const routed = createRole(db, { name: 'Routed', provider: 'deepseek', model: 'deepseek-chat', reasoningEffort: 'high' }, gen);
    const half = createRole(db, { name: 'Half', provider: 'deepseek' }, gen); // 半配置：model 空
    const effortOnly = createRole(db, { name: 'Effort', reasoningEffort: 'low' }, gen); // 只配强度
    const follow = createRole(db, { name: 'Follow' }, gen); // 全空
    await enableRoom(db, { sessionId: 's-1', roleIds: [routed.id, half.id, effortOnly.id, follow.id] }, ALWAYS);
    const state = getRoomState(db, 's-1');
    expect(state.enabled).toBe(true);
    const byName = new Map(state.enabled ? state.roster.map((entry) => [entry.name, entry.model]) : []);
    expect(byName.get('Routed')).toBe('deepseek/deepseek-chat');
    expect(byName.get('Half')).toBe('');
    expect(byName.get('Effort')).toBe('');
    expect(byName.get('Follow')).toBe('');
    db.close();
  });
});

describe('Lead 三件工具的数据面', () => {
  async function seeded(): Promise<NodeSqliteDb> {
    const db = openMemoryDb();
    const { teamId } = seedTeam(db);
    await enableRoom(db, { sessionId: 's-1', teamId }, ALWAYS);
    return db;
  }

  it('postLeadMessage：落 lead 气泡（source 空、meta 无、author=Lead）、seq 单调、未开启拒绝', async () => {
    const db = await seeded();
    const gen = makeIdGen();
    expect(postLeadMessage(db, 's-1', '第一步完成', gen)).toBe(2); // system 消息占 1
    expect(postLeadMessage(db, 's-1', '开始第二步', gen)).toBe(3);
    const row = db.prepare('SELECT kind, author_role_id, author_name, content, source_session, source_seq, meta FROM room_messages WHERE room_id = ? AND seq = 2').get('s-1') as Record<string, unknown>;
    expect(row).toMatchObject({ kind: 'lead', author_role_id: null, author_name: 'Lead', content: '第一步完成', source_session: null, source_seq: null, meta: null });

    expectRoomError(catchError(() => postLeadMessage(db, 's-nope', 'x', gen)), 'room-not-enabled');
    db.close();
  });

  it('rosterSummary：名册 + 状态 + 每人最近一条消息摘要（无消息为 null、长文截断）', async () => {
    const db = await seeded();
    const { roleIds } = seedTeamView(db);
    const gen = makeIdGen();
    // 成员 A 两条消息（取最近）
    db.prepare(
      "INSERT INTO room_messages (room_id, seq, kind, author_role_id, author_name, content, ts, source_session, source_seq, meta) VALUES ('s-1', 2, 'member', ?, 'A', '第一条', '2026-12-01T00:00:00.0002Z', 'child-1', 10, NULL)",
    ).run(roleIds[0]);
    db.prepare(
      "INSERT INTO room_messages (room_id, seq, kind, author_role_id, author_name, content, ts, source_session, source_seq, meta) VALUES ('s-1', 3, 'member', ?, 'A', ?, '2026-12-01T00:00:00.0003Z', 'child-1', 11, NULL)",
    ).run(roleIds[0], '长'.repeat(200));
    const summary = rosterSummary(db, 's-1');
    expect(summary.room).toEqual({ sessionId: 's-1', teamName: '评审组', memberCount: 2 });
    expect(summary.locked).toBe(false);
    const a = summary.roster.find((entry) => entry.roleId === roleIds[0])!;
    expect(a.memberStatus).toBe('not_started');
    expect(a.dispatchCount).toBe(0);
    expect(a.lastMessage).toMatchObject({ seq: 3, kind: 'member', content: '长'.repeat(159) + '…' });
    const b = summary.roster.find((entry) => entry.roleId === roleIds[1])!;
    expect(b.lastMessage).toBeNull();

    // M17：老版本投影留下的空正文行不参与 lastMessage（否则成员「最近说了什么」是空串）
    db.prepare(
      "INSERT INTO room_messages (room_id, seq, kind, author_role_id, author_name, content, ts, source_session, source_seq, meta) VALUES ('s-1', 4, 'member', ?, 'A', '', '2026-12-01T00:00:00.0004Z', 'child-1', 12, NULL)",
    ).run(roleIds[0]);
    const afterEmpty = rosterSummary(db, 's-1').roster.find((entry) => entry.roleId === roleIds[0])!;
    expect(afterEmpty.lastMessage).toMatchObject({ seq: 3, content: '长'.repeat(159) + '…' });

    expectRoomError(catchError(() => rosterSummary(db, 's-nope')), 'room-not-enabled');
    db.close();
  });

  it('roomContext：倒序取正序返；limit 生效；带房间头', async () => {
    const db = await seeded();
    const gen = makeIdGen();
    postLeadMessage(db, 's-1', '进度一', gen);
    postLeadMessage(db, 's-1', '进度二', gen);
    const context = roomContext(db, 's-1', 20);
    expect(context.room).toEqual({ sessionId: 's-1', teamName: '评审组' });
    expect(context.messages.map((message) => message.seq)).toEqual([1, 2, 3]);
    expect(context.messages[0]).toMatchObject({ kind: 'system', authorName: 'TeamAgents', authorRoleId: null });
    expect(context.messages[2]).toMatchObject({ kind: 'lead', authorName: 'Lead', content: '进度二' });

    const latest = roomContext(db, 's-1', 1);
    expect(latest.messages.map((message) => message.seq)).toEqual([3]);

    // M17：空正文行不占「最近 N 条」名额——限制前过滤，读到的仍是真实发言
    db.prepare(
      "INSERT INTO room_messages (room_id, seq, kind, author_role_id, author_name, content, ts, source_session, source_seq, meta) VALUES ('s-1', 4, 'lead', NULL, 'Lead', '', '2026-12-01T00:00:00.0004Z', 's-1', 40, NULL)",
    ).run();
    expect(roomContext(db, 's-1', 20).messages.map((message) => message.seq)).toEqual([1, 2, 3]);
    expect(roomContext(db, 's-1', 1).messages.map((message) => message.seq)).toEqual([3]);

    // M17 审查 A1：SQLite 的 trim(X) 只去空格，'\n'/'\t' 混排的旧行也必须按空白过滤，
    // 否则展示层（JS trim）已隐藏、room_context 里却还在，两处口径不一致。
    db.prepare(
      "INSERT INTO room_messages (room_id, seq, kind, author_role_id, author_name, content, ts, source_session, source_seq, meta) VALUES ('s-1', 5, 'lead', NULL, 'Lead', ?, '2026-12-01T00:00:00.0005Z', 's-1', 41, NULL)",
    ).run('\n\t ');
    expect(roomContext(db, 's-1', 20).messages.map((message) => message.seq)).toEqual([1, 2, 3]);
    expect(roomContext(db, 's-1', 1).messages.map((message) => message.seq)).toEqual([3]);

    expectRoomError(catchError(() => roomContext(db, 's-nope', 20)), 'room-not-enabled');
    db.close();
  });
});

/** 读取 seedTeam 造好的角色 id（按名字对齐 seedTeam 的创建序） */
function seedTeamView(db: NodeSqliteDb): { roleIds: string[] } {
  const rows = db.prepare('SELECT id, name FROM roles ORDER BY created_at ASC, id ASC').all() as Array<{ id: string; name: string }>;
  const byName = new Map(rows.map((row) => [row.name, row.id]));
  return { roleIds: [byName.get('Architect')!, byName.get('Dev')!] };
}

describe('roomErrorState 文案（三段式 state 段）', () => {
  it('每个 code 都有非空 state 文案', () => {
    for (const code of [
      'session-not-found',
      'session-not-blank',
      'already-enabled',
      'team-not-found',
      'team-empty',
      'team-no-enabled-members',
      'roles-empty',
      'roles-duplicate',
      'role-disabled',
      'room-not-enabled',
      'room-locked',
    ] as const) {
      expect(roomErrorState(code, 's-1').length).toBeGreaterThan(0);
    }
  });
});

describe('readRoomEnableInput（enable 请求体收敛）', () => {
  it('二选一：teamId / roleIds；缺一或同时给都拒绝', () => {
    expect(() => readRoomEnableInput({})).toThrow(FieldValidationError);
    expect(() => readRoomEnableInput({ teamId: 'team-1', roleIds: ['role-1'] })).toThrow(FieldValidationError);
    expect(readRoomEnableInput({ teamId: 'team-1' })).toEqual({ teamId: 'team-1' });
    expect(readRoomEnableInput({ roleIds: ['role-1', 'role-2'] })).toEqual({ roleIds: ['role-1', 'role-2'] });
  });

  it('teamId 必须非空字符串；roleIds 必须非空、不重复、全字符串', () => {
    expect(() => readRoomEnableInput({ teamId: '' })).toThrow(FieldValidationError);
    expect(() => readRoomEnableInput({ teamId: 42 })).toThrow(FieldValidationError);
    expect(() => readRoomEnableInput({ roleIds: [] })).toThrow(FieldValidationError);
    expect(() => readRoomEnableInput({ roleIds: null })).toThrow(FieldValidationError);
    expect(() => readRoomEnableInput({ roleIds: ['role-1', 'role-1'] })).toThrow(FieldValidationError);
    expect(() => readRoomEnableInput({ roleIds: ['role-1', 2] })).toThrow(FieldValidationError);
  });

  it('非对象请求体拒绝', () => {
    expect(() => readRoomEnableInput(['role-1'])).toThrow(FieldValidationError);
    expect(() => readRoomEnableInput('x')).toThrow(FieldValidationError);
  });
});

// ———————————————— M5 P1-6：角色 enabled 真生效（Lead 裁定） ————————————————

describe('角色 enabled 真生效（M5 P1-6）', () => {
  /** 造一个启用角色 + 一个停用角色（同一仓库、确定性 id） */
  function seedEnabledPair(db: NodeSqliteDb): { active: { id: string }; paused: { id: string } } {
    const gen = makeIdGen();
    const active = createRole(db, { name: 'Active', description: '在用', color: 'blue' }, gen);
    const paused = createRole(db, { name: 'Paused', description: '停用中', color: 'red', enabled: false }, gen);
    return { active: { id: active.id }, paused: { id: paused.id } };
  }

  it('手选 roleIds 含停用角色 → 400 三段式 role-disabled（点名停用角色，房间未创建）', async () => {
    const db = openMemoryDb();
    const { active, paused } = seedEnabledPair(db);
    const error = await enableRoom(db, { sessionId: 's-disabled', roleIds: [active.id, paused.id] }, ALWAYS).catch((e: unknown) => e);
    const roomError = expectRoomError(error, 'role-disabled');
    expect(roomError.summary).toContain('Paused');
    expect(roomError.hint).toContain('启用');
    expect(roomExists(db, 's-disabled')).toBe(false);
    db.close();
  });

  it('按分组开启：跳过停用成员（名册只含启用角色），memberCount/system 消息按跳过后的数量', async () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const { active, paused } = seedEnabledPair(db);
    const team = createTeam(db, { name: '混合组', roleIds: [active.id, paused.id] }, gen);
    const room = await enableRoom(db, { sessionId: 's-skip', teamId: team.id }, ALWAYS);
    expect(room.memberCount).toBe(1);
    const state = getRoomState(db, 's-skip');
    expect(state.enabled).toBe(true);
    if (state.enabled) {
      expect(state.roster.map((entry) => entry.roleId)).toEqual([active.id]);
    }
    db.close();
  });

  it('按分组开启：成员全停用 → 400 三段式 team-no-enabled-members（房间未创建）', async () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const p1 = createRole(db, { name: 'Off1', enabled: false }, gen);
    const p2 = createRole(db, { name: 'Off2', enabled: false }, gen);
    const team = createTeam(db, { name: '全停用组', roleIds: [p1.id, p2.id] }, gen);
    const error = await enableRoom(db, { sessionId: 's-all-off', teamId: team.id }, ALWAYS).catch((e: unknown) => e);
    const roomError = expectRoomError(error, 'team-no-enabled-members');
    expect(roomError.summary).toContain('全停用组');
    expect(roomExists(db, 's-all-off')).toBe(false);
    db.close();
  });

  it('GET /roles 的 listRoles 不过滤停用角色（配置页要显示全部，过滤只在前端选择器）', () => {
    const db = openMemoryDb();
    seedEnabledPair(db);
    const roles = listRoles(db);
    expect(roles).toHaveLength(2);
    expect(roles.filter((role) => !role.enabled).map((role) => role.name)).toEqual(['Paused']);
    db.close();
  });

  it('已开启房间按快照运行：enable 后把角色停用，名册与消息不受影响', async () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const { active } = seedEnabledPair(db);
    await enableRoom(db, { sessionId: 's-snap', roleIds: [active.id] }, ALWAYS);
    updateRole(db, active.id, { enabled: false }, gen);
    const state = getRoomState(db, 's-snap');
    expect(state.enabled).toBe(true);
    if (state.enabled) expect(state.roster).toHaveLength(1);
    db.close();
  });
});

// ———————————————— M8：成员会话策略快照与名册（D29；M24 / D80 收口） ————————————————

describe('成员快照的会话策略（M8 / D29；M24 / D80 收口为分组级）', () => {
  it('按分组 enable 把会话策略固化进快照：task 成员在 state/rosterSummary/LeadRoom/DispatchRoom 都带 task', async () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const resident = createRole(db, { name: 'Resident' }, gen);
    const oneShot = createRole(db, { name: 'OneShot' }, gen);
    const team = createTeam(
      db,
      { name: '策略组', members: [{ roleId: resident.id, lifecycle: 'resident' }, { roleId: oneShot.id, lifecycle: 'task' }] },
      gen,
    );
    await enableRoom(db, { sessionId: 's-life', teamId: team.id }, ALWAYS);

    // 快照 JSON 本身带 lifecycle（enable 时固化生效值）
    const rows = db.prepare('SELECT role_id, snapshot FROM room_members WHERE room_id = ? ORDER BY role_id ASC').all('s-life') as Array<{
      role_id: string;
      snapshot: string;
    }>;
    const snapshots = new Map(rows.map((row) => [row.role_id, JSON.parse(row.snapshot) as { lifecycle?: string }]));
    expect(snapshots.get(resident.id)?.lifecycle).toBe('resident');
    expect(snapshots.get(oneShot.id)?.lifecycle).toBe('task');

    const state = getRoomState(db, 's-life');
    if (!state.enabled) throw new Error('unreachable');
    const stateLifecycles = new Map(state.roster.map((entry) => [entry.roleId, entry.lifecycle]));
    expect(stateLifecycles.get(oneShot.id)).toBe('task');
    expect(stateLifecycles.get(resident.id)).toBe('resident');

    const summary = rosterSummary(db, 's-life');
    expect(summary.roster.find((entry) => entry.roleId === oneShot.id)?.lifecycle).toBe('task');
    expect(summary.roster.find((entry) => entry.roleId === resident.id)?.lifecycle).toBe('resident');

    expect(loadLeadRoom(db, 's-life')?.members.find((member) => member.roleId === oneShot.id)?.lifecycle).toBe('task');
    // 投递矩阵从 DispatchMember.lifecycle 读，这里只验证数据面已带出
    expect(loadDispatchRoom(db, 's-life')?.members.find((member) => member.roleId === oneShot.id)?.lifecycle).toBe('task');
    db.close();
  });

  it('按分组 enable：快照取分组生效值（覆盖 ?? 常驻，M24 / D80 起角色库不再提供默认）', async () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const covered = createRole(db, { name: 'Covered' }, gen);
    const uncovered = createRole(db, { name: 'Uncovered' }, gen);
    const team = createTeam(
      db,
      { name: '覆盖组', members: [{ roleId: covered.id, lifecycle: 'task' }, { roleId: uncovered.id, lifecycle: '' }] },
      gen,
    );
    expect(team.roles.map((entry) => [entry.lifecycle, entry.lifecycleOverride])).toEqual([
      ['task', 'task'],
      ['resident', ''], // 未覆盖 → 常驻
    ]);

    await enableRoom(db, { sessionId: 's-override', teamId: team.id }, ALWAYS);
    const state = getRoomState(db, 's-override');
    if (!state.enabled) throw new Error('unreachable');
    const byRole = new Map(state.roster.map((entry) => [entry.roleId, entry.lifecycle]));
    expect(byRole.get(covered.id)).toBe('task'); // 覆盖生效
    expect(byRole.get(uncovered.id)).toBe('resident'); // 未覆盖 → 缺省常驻
    // 快照 JSON 本身即生效值（D3：房间内稳定语义），dispatch 数据面同口径
    const snapshots = new Map(
      (db.prepare('SELECT role_id, snapshot FROM room_members WHERE room_id = ?').all('s-override') as Array<{ role_id: string; snapshot: string }>).map(
        (row) => [row.role_id, JSON.parse(row.snapshot) as { lifecycle?: string }],
      ),
    );
    expect(snapshots.get(covered.id)?.lifecycle).toBe('task');
    expect(snapshots.get(uncovered.id)?.lifecycle).toBe('resident');
    const dispatch = loadDispatchRoom(db, 's-override');
    expect(dispatch?.members.find((member) => member.roleId === covered.id)?.lifecycle).toBe('task');
    expect(dispatch?.members.find((member) => member.roleId === uncovered.id)?.lifecycle).toBe('resident');
    db.close();
  });

  it('手选 roleIds enable：没有分组会话策略可继承 → 全员 resident（分组覆盖不生效）', async () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const resident = createRole(db, { name: 'Resident' }, gen);
    const oneShot = createRole(db, { name: 'OneShot' }, gen);
    // 同一个角色在分组里被覆盖成 task——手选开启时不应被它影响
    createTeam(db, { name: '覆盖组', members: [{ roleId: oneShot.id, lifecycle: 'task' }] }, gen);
    await enableRoom(db, { sessionId: 's-manual', roleIds: [resident.id, oneShot.id] }, ALWAYS);
    const state = getRoomState(db, 's-manual');
    if (!state.enabled) throw new Error('unreachable');
    const byRole = new Map(state.roster.map((entry) => [entry.roleId, entry.lifecycle]));
    expect(byRole.get(resident.id)).toBe('resident');
    expect(byRole.get(oneShot.id)).toBe('resident'); // 手选 = 全员常驻，不走分组覆盖
    db.close();
  });

  it('按分组 enable 跳过停用成员的逻辑不受覆盖影响（停用成员不落快照，启用成员的覆盖仍生效）', async () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const active = createRole(db, { name: 'Active' }, gen);
    const paused = createRole(db, { name: 'Paused', enabled: false }, gen);
    const team = createTeam(
      db,
      {
        name: '混合组',
        members: [
          { roleId: active.id, lifecycle: 'task' },
          { roleId: paused.id, lifecycle: 'resident' },
        ],
      },
      gen,
    );
    const room = await enableRoom(db, { sessionId: 's-override-skip', teamId: team.id }, ALWAYS);
    expect(room.memberCount).toBe(1);
    const state = getRoomState(db, 's-override-skip');
    if (!state.enabled) throw new Error('unreachable');
    expect(state.roster.map((entry) => entry.roleId)).toEqual([active.id]);
    expect(state.roster[0]?.lifecycle).toBe('task'); // 启用成员的覆盖照常生效
    db.close();
  });

  it('快照固化：enable 后改分组覆盖值，已开启房间的名册不变（D3 快照语义）', async () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const role = createRole(db, { name: 'Stable' }, gen);
    const team = createTeam(db, { name: '组', members: [{ roleId: role.id, lifecycle: 'task' }] }, gen);
    await enableRoom(db, { sessionId: 's-override-stable', teamId: team.id }, ALWAYS);
    updateTeam(db, team.id, { members: [{ roleId: role.id, lifecycle: 'resident' }] }, gen);

    const state = getRoomState(db, 's-override-stable');
    if (!state.enabled) throw new Error('unreachable');
    expect(state.roster[0]?.lifecycle).toBe('task'); // 房间快照保留 enable 时的生效值
    expect(getTeam(db, team.id)?.roles[0]?.lifecycle).toBe('resident'); // 分组已是新值（对照）
    db.close();
  });

  it('旧分组（v8 之前，lifecycle 列为缺省空串）升级后 enable：未覆盖 → 常驻（不再有角色默认可跟随）', async () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const role = createRole(db, { name: 'LegacyTeam' }, gen);
    const team = createTeam(db, { name: '旧组', roleIds: [role.id] }, gen);
    // 直接抹成 v7 形状：覆盖列空串（新库默认即空串，这里显式断言列值）
    db.prepare('UPDATE team_members SET lifecycle = ? WHERE team_id = ?').run('', team.id);
    expect(getTeam(db, team.id)?.roles[0]).toMatchObject({ lifecycle: 'resident', lifecycleOverride: '' });
    await enableRoom(db, { sessionId: 's-legacy-team', teamId: team.id }, ALWAYS);
    const state = getRoomState(db, 's-legacy-team');
    if (!state.enabled) throw new Error('unreachable');
    expect(state.roster[0]?.lifecycle).toBe('resident');
    db.close();
  });

  it('角色不再自带会话策略（v11 已删 roles.lifecycle）：同一角色在两个分组里可分别为 resident / task', async () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const role = createRole(db, { name: 'Shared' }, gen);
    // M24 / D80：策略是分组属性，角色只描述「是谁 / 怎么干活」
    expect(Object.hasOwn(getRole(db, role.id)!, 'lifecycle')).toBe(false);
    const teamA = createTeam(db, { name: 'A 组', members: [{ roleId: role.id, lifecycle: 'resident' }] }, gen);
    const teamB = createTeam(db, { name: 'B 组', members: [{ roleId: role.id, lifecycle: 'task' }] }, gen);
    await enableRoom(db, { sessionId: 's-a', teamId: teamA.id }, ALWAYS);
    await enableRoom(db, { sessionId: 's-b', teamId: teamB.id }, ALWAYS);

    const stateA = getRoomState(db, 's-a');
    const stateB = getRoomState(db, 's-b');
    if (!stateA.enabled || !stateB.enabled) throw new Error('unreachable');
    expect(stateA.roster[0]?.lifecycle).toBe('resident');
    expect(stateB.roster[0]?.lifecycle).toBe('task');
    // 已开启房间按快照运行：改分组不回头影响房间（D3）
    expect(stateA.roster[0]?.roleId).toBe(role.id);
    db.close();
  });

  it('旧快照（无 lifecycle 字段）→ parseMemberSnapshot 回填 resident 且不抛错；坏 json / 未知值同样退回 resident', () => {
    const legacy = parseMemberSnapshot({ snapshot: JSON.stringify({ name: 'Old', color: 'green' }) });
    expect(legacy).toMatchObject({ name: 'Old', color: 'green', lifecycle: 'resident', avatar: '' });
    expect(parseMemberSnapshot({ snapshot: 'not-json' }).lifecycle).toBe('resident');
    expect(parseMemberSnapshot({ snapshot: JSON.stringify({ lifecycle: 'task' }) }).lifecycle).toBe('task');
    expect(parseMemberSnapshot({ snapshot: JSON.stringify({ lifecycle: 'weird' }) }).lifecycle).toBe('resident');
  });

  it('v4 之前写入的旧房间快照（无 lifecycle）升级后 state/rosterSummary 回填 resident（不迁移历史快照）', async () => {
    const db = openMemoryDb();
    const role = createRole(db, { name: 'Legacy' }, makeIdGen());
    await enableRoom(db, { sessionId: 's-legacy', roleIds: [role.id] }, ALWAYS);
    // 抹掉 lifecycle 字段，模拟 v3 时代写入的快照
    db.prepare('UPDATE room_members SET snapshot = ? WHERE room_id = ? AND role_id = ?').run(
      JSON.stringify({ name: 'Legacy', description: '', prompt: '', provider: '', model: '', reasoningEffort: '', color: 'blue' }),
      's-legacy',
      role.id,
    );
    const state = getRoomState(db, 's-legacy');
    if (!state.enabled) throw new Error('unreachable');
    expect(state.roster[0]?.lifecycle).toBe('resident');
    expect(state.roster[0]?.avatar).toBe(''); // M11：旧快照同样没有 avatar → 回填空串（自动头像）
    expect(rosterSummary(db, 's-legacy').roster[0]?.lifecycle).toBe('resident');
    db.close();
  });
});

// ———————————————— M9：成员快照的 Agent preset 绑定（D36） ————————————————

describe('成员快照的 Agent preset 绑定（M9 / D36）', () => {
  it('enable 把角色 agentPreset 固化进快照：state/rosterSummary/LeadRoom/DispatchRoom 都带出（空串照原样）', async () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const bound = createRole(db, { name: 'Bound', agentPreset: 'cordis' }, gen);
    const inherit = createRole(db, { name: 'Inherit' }, gen);
    await enableRoom(db, { sessionId: 's-preset', roleIds: [bound.id, inherit.id] }, ALWAYS);

    // 快照 JSON 本身带 agentPreset（enable 时固化；空串也照原样落库）
    const rows = db.prepare('SELECT role_id, snapshot FROM room_members WHERE room_id = ? ORDER BY role_id ASC').all('s-preset') as Array<{
      role_id: string;
      snapshot: string;
    }>;
    const snapshots = new Map(rows.map((row) => [row.role_id, JSON.parse(row.snapshot) as { agentPreset?: string }]));
    expect(snapshots.get(bound.id)?.agentPreset).toBe('cordis');
    expect(snapshots.get(inherit.id)?.agentPreset).toBe('');

    const state = getRoomState(db, 's-preset');
    if (!state.enabled) throw new Error('unreachable');
    const statePresets = new Map(state.roster.map((entry) => [entry.roleId, entry.agentPreset]));
    expect(statePresets.get(bound.id)).toBe('cordis');
    expect(statePresets.get(inherit.id)).toBe('');

    const summary = rosterSummary(db, 's-preset');
    expect(summary.roster.find((entry) => entry.roleId === bound.id)?.agentPreset).toBe('cordis');
    expect(summary.roster.find((entry) => entry.roleId === inherit.id)?.agentPreset).toBe('');

    expect(loadLeadRoom(db, 's-preset')?.members.find((member) => member.roleId === bound.id)?.agentPreset).toBe('cordis');
    expect(loadDispatchRoom(db, 's-preset')?.members.find((member) => member.roleId === inherit.id)?.agentPreset).toBe('');
    db.close();
  });

  it('快照固化：enable 后改角色库的 agentPreset，已开启房间的名册不变（同 D3 快照语义）', async () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const role = createRole(db, { name: 'Stable' }, gen);
    expect(role.agentPreset).toBe('');
    await enableRoom(db, { sessionId: 's-preset-stable', roleIds: [role.id] }, ALWAYS);
    updateRole(db, role.id, { agentPreset: 'cordis' }, gen);

    expect(getRole(db, role.id)?.agentPreset).toBe('cordis'); // 角色库已是新值（对照）
    const state = getRoomState(db, 's-preset-stable');
    if (!state.enabled) throw new Error('unreachable');
    expect(state.roster[0]?.agentPreset).toBe('');
    db.close();
  });

  it('v5 之前写入的旧快照（无 agentPreset）→ parseMemberSnapshot 回填空串，state/rosterSummary 同样回填', async () => {
    const legacy = parseMemberSnapshot({ snapshot: JSON.stringify({ name: 'Old', color: 'green', lifecycle: 'task' }) });
    expect(legacy).toMatchObject({ name: 'Old', color: 'green', lifecycle: 'task', agentPreset: '', avatar: '' });
    expect(parseMemberSnapshot({ snapshot: 'not-json' }).agentPreset).toBe('');
    expect(parseMemberSnapshot({ snapshot: JSON.stringify({ agentPreset: 42 }) }).agentPreset).toBe('');
    expect(parseMemberSnapshot({ snapshot: JSON.stringify({ agentPreset: 'cordis' }) }).agentPreset).toBe('cordis');

    const db = openMemoryDb();
    const role = createRole(db, { name: 'LegacyPreset' }, makeIdGen());
    await enableRoom(db, { sessionId: 's-legacy-preset', roleIds: [role.id] }, ALWAYS);
    // 抹掉 agentPreset 字段，模拟 v4 时代写入的快照
    db.prepare('UPDATE room_members SET snapshot = ? WHERE room_id = ? AND role_id = ?').run(
      JSON.stringify({ name: 'LegacyPreset', description: '', prompt: '', provider: '', model: '', reasoningEffort: '', color: 'blue', lifecycle: 'resident' }),
      's-legacy-preset',
      role.id,
    );
    const state = getRoomState(db, 's-legacy-preset');
    if (!state.enabled) throw new Error('unreachable');
    expect(state.roster[0]?.agentPreset).toBe('');
    expect(state.roster[0]?.avatar).toBe(''); // M11：v5 旧快照没有 avatar → 回填空串
    expect(rosterSummary(db, 's-legacy-preset').roster[0]?.agentPreset).toBe('');
    db.close();
  });
});

// ———————————————— M11：成员快照的角色头像（D41） ————————————————

describe('成员快照的角色头像（M11 / D41）', () => {
  it('enable 把角色 avatar 固化进快照：state/rosterSummary/LeadRoom/DispatchRoom 都带出（空串照原样）', async () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const fox = createRole(db, { name: 'Fox', avatar: 'long', color: 'amber' }, gen);
    const auto = createRole(db, { name: 'Auto' }, gen);
    await enableRoom(db, { sessionId: 's-avatar', roleIds: [fox.id, auto.id] }, ALWAYS);

    // 快照 JSON 本身带 avatar（enable 时固化；空串 = 自动，照原样落库）
    const rows = db.prepare('SELECT role_id, snapshot FROM room_members WHERE room_id = ? ORDER BY role_id ASC').all('s-avatar') as Array<{
      role_id: string;
      snapshot: string;
    }>;
    const snapshots = new Map(rows.map((row) => [row.role_id, JSON.parse(row.snapshot) as { avatar?: string }]));
    expect(snapshots.get(fox.id)?.avatar).toBe('long');
    expect(snapshots.get(auto.id)?.avatar).toBe('');

    const state = getRoomState(db, 's-avatar');
    if (!state.enabled) throw new Error('unreachable');
    const stateAvatars = new Map(state.roster.map((entry) => [entry.roleId, entry.avatar]));
    expect(stateAvatars.get(fox.id)).toBe('long');
    expect(stateAvatars.get(auto.id)).toBe('');

    const summary = rosterSummary(db, 's-avatar');
    expect(summary.roster.find((entry) => entry.roleId === fox.id)?.avatar).toBe('long');
    expect(summary.roster.find((entry) => entry.roleId === auto.id)?.avatar).toBe('');

    expect(loadLeadRoom(db, 's-avatar')?.members.find((member) => member.roleId === fox.id)?.avatar).toBe('long');
    expect(loadDispatchRoom(db, 's-avatar')?.members.find((member) => member.roleId === auto.id)?.avatar).toBe('');
    db.close();
  });

  it('快照固化：enable 后改角色库 avatar，已开启房间的名册不变（同 D3 快照语义）', async () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const role = createRole(db, { name: 'Stable', avatar: 'bun' }, gen);
    await enableRoom(db, { sessionId: 's-avatar-stable', roleIds: [role.id] }, ALWAYS);
    updateRole(db, role.id, { avatar: 'beard' }, gen);

    expect(getRole(db, role.id)?.avatar).toBe('beard'); // 角色库已是新值（对照）
    const state = getRoomState(db, 's-avatar-stable');
    if (!state.enabled) throw new Error('unreachable');
    expect(state.roster[0]?.avatar).toBe('bun');
    db.close();
  });

  it('v6 之前写入的旧快照（无 avatar）→ parseMemberSnapshot 回填空串；坏 json / 非字符串同样回填', () => {
    const legacy = parseMemberSnapshot({
      snapshot: JSON.stringify({ name: 'Old', color: 'green', lifecycle: 'task', agentPreset: '' }),
    });
    expect(legacy).toMatchObject({ name: 'Old', color: 'green', avatar: '' });
    expect(parseMemberSnapshot({ snapshot: 'not-json' }).avatar).toBe('');
    expect(parseMemberSnapshot({ snapshot: JSON.stringify({ avatar: 42 }) }).avatar).toBe('');
    expect(parseMemberSnapshot({ snapshot: JSON.stringify({ avatar: 'cap' }) }).avatar).toBe('cap');
  });

  it('v5 时代写入的旧房间快照（无 avatar）升级后 state/rosterSummary 回填空串（不迁移历史快照）', async () => {
    const db = openMemoryDb();
    const role = createRole(db, { name: 'LegacyAvatar', avatar: 'short' }, makeIdGen());
    await enableRoom(db, { sessionId: 's-legacy-avatar', roleIds: [role.id] }, ALWAYS);
    // 抹掉 avatar 字段，模拟 v5 时代写入的快照
    db.prepare('UPDATE room_members SET snapshot = ? WHERE room_id = ? AND role_id = ?').run(
      JSON.stringify({ name: 'LegacyAvatar', description: '', prompt: '', provider: '', model: '', reasoningEffort: '', color: 'blue', lifecycle: 'resident', agentPreset: '' }),
      's-legacy-avatar',
      role.id,
    );
    const state = getRoomState(db, 's-legacy-avatar');
    if (!state.enabled) throw new Error('unreachable');
    expect(state.roster[0]?.avatar).toBe('');
    expect(rosterSummary(db, 's-legacy-avatar').roster[0]?.avatar).toBe('');
    db.close();
  });
});

// ———————————————— M8：会话临时目录（rooms.scratch_dir，D32） ————————————————

describe('会话临时目录（rooms.scratch_dir，M8 / D32）', () => {
  const SCRATCH = 'D:/work/sess-scratch/.teamagents/sess-scratch';

  it('enable 传 scratchDir → rooms 行落库、EnabledRoom 回带；各读取面都带出来', async () => {
    const db = openMemoryDb();
    const role = createRole(db, { name: 'Dev' }, makeIdGen());
    const room = await enableRoom(db, { sessionId: 's-scratch', roleIds: [role.id], scratchDir: SCRATCH }, ALWAYS);
    expect(room.scratchDir).toBe(SCRATCH);
    expect((db.prepare('SELECT scratch_dir FROM rooms WHERE id = ?').get('s-scratch') as { scratch_dir: string | null }).scratch_dir).toBe(
      SCRATCH,
    );
    expect(loadLeadRoom(db, 's-scratch')?.scratchDir).toBe(SCRATCH);
    expect(loadDispatchRoom(db, 's-scratch')?.scratchDir).toBe(SCRATCH);
    expect(loadProjectionRoom(db, 's-scratch')?.scratchDir).toBe(SCRATCH);
    const state = getRoomState(db, 's-scratch');
    if (!state.enabled) throw new Error('unreachable');
    expect(state.scratchDir).toBe(SCRATCH);
    db.close();
  });

  it('不传 / 显式 null → scratch_dir 为 NULL（创建失败降级路径），开启照常成功', async () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const r1 = createRole(db, { name: 'NoDir' }, gen);
    const r2 = createRole(db, { name: 'NullDir' }, gen);
    const without = await enableRoom(db, { sessionId: 's-nodir', roleIds: [r1.id] }, ALWAYS);
    expect(without.scratchDir).toBeNull();
    const explicitNull = await enableRoom(db, { sessionId: 's-nulldir', roleIds: [r2.id], scratchDir: null }, ALWAYS);
    expect(explicitNull.scratchDir).toBeNull();
    const state = getRoomState(db, 's-nodir');
    if (!state.enabled) throw new Error('unreachable');
    expect(state.scratchDir).toBeNull();
    expect(loadDispatchRoom(db, 's-nodir')?.scratchDir).toBeNull();
    db.close();
  });

  it('setScratchDir：命中房间 true 并覆盖写；未开启的会话 false 且不建房间行（agent/created 兜底用）', async () => {
    const db = openMemoryDb();
    const role = createRole(db, { name: 'Dev' }, makeIdGen());
    await enableRoom(db, { sessionId: 's-set', roleIds: [role.id] }, ALWAYS);

    expect(setScratchDir(db, 's-set', SCRATCH)).toBe(true);
    expect(loadLeadRoom(db, 's-set')?.scratchDir).toBe(SCRATCH);
    // 幂等补齐：目录被删后重试也走同一条覆盖写
    expect(setScratchDir(db, 's-set', `${SCRATCH}-retry`)).toBe(true);
    expect(loadProjectionRoom(db, 's-set')?.scratchDir).toBe(`${SCRATCH}-retry`);

    expect(setScratchDir(db, 's-nope', SCRATCH)).toBe(false);
    expect(db.prepare('SELECT COUNT(*) AS n FROM rooms WHERE id = ?').get('s-nope')).toEqual({ n: 0 });
    db.close();
  });
});
