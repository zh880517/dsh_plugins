// 成员间 @（teamagents_mention）服务守门（M4-1，设计 §9.3/§9.4/§10）：身份反查（非成员拒）、
// @成员 三态投递（拉起 / idle queue / running queue）+ member 定向气泡、@Lead 原生
// sendMessage 形状、@所有人 拒绝、跨房间隔离、@自己 拒绝、防 ping-pong 窗口阈值与
// 用户/Lead 介入清零、回执形状、投递失败映射。纯逻辑直测：内存库 + fake subagents。
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { NodeSqliteDb } from '../../plugins/teamagents/src/sqlite.js';
import { createRole, createTeam, migrateSchema, type IdGen, type SqlWriter } from '../../plugins/teamagents/src/db.js';
import { enableRoom, insertRoomMessage, type RoomEnableDeps } from '../../plugins/teamagents/src/rooms.js';
import {
  MENTION_PINGPONG_LIMIT,
  MentionError,
  mentionInRoom,
  type MentionDeps,
} from '../../plugins/teamagents/src/mention.js';
import {
  DispatchError,
  type SubagentActivationLike,
  type SubagentPromptRequestLike,
  type SubagentStartSpec,
  type SubagentsService,
} from '../../plugins/teamagents/src/dispatch.js';

function openMemoryDb(): NodeSqliteDb {
  const db = new NodeSqliteDb(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  migrateSchema(db);
  return db;
}

function makeIdGen(): IdGen {
  let n = 0;
  let tick = 0;
  return {
    roleId: () => `role-t${(n += 1)}`,
    teamId: () => `team-t${(n += 1)}`,
    now: () => `2026-12-02T00:00:0${(tick += 1)}.000Z`,
  };
}

const ALWAYS: RoomEnableDeps = {
  sessionCheck: async () => ({ exists: true, blank: true }),
  gen: makeIdGen(),
};

interface FakeSubagents extends SubagentsService {
  starts: SubagentStartSpec[];
  prompts: Array<{ request: SubagentPromptRequestLike; signal: AbortSignal | undefined }>;
  sends: Array<{ sender: unknown; targetId: string; content: ReadonlyArray<{ type: 'text'; text: string }>; options: unknown }>;
  failPromptWith: unknown;
  failStartWith: unknown;
  sendMessageImpl: ((sender: unknown, targetId: string) => Promise<unknown>) | null;
}

function fakeSubagents(): FakeSubagents {
  const fake: FakeSubagents = {
    starts: [],
    prompts: [],
    sends: [],
    failPromptWith: undefined,
    failStartWith: undefined,
    sendMessageImpl: null,
    async startActivation(spec): Promise<SubagentActivationLike> {
      fake.starts.push(spec);
      if (fake.failStartWith !== undefined) throw fake.failStartWith;
      return { childId: `child-${fake.starts.length}`, name: spec.name ?? `child-${fake.starts.length}`, messageId: `msg-${fake.starts.length}` };
    },
    async prompt(request, signal) {
      fake.prompts.push({ request, signal });
      if (fake.failPromptWith !== undefined) throw fake.failPromptWith;
      return { messageId: `msg-p-${fake.prompts.length}` };
    },
    async sendMessage(sender, targetId, content, options) {
      // P0 回归闸门（修复轮 3）：只经 this 访问状态/impl——宿主 subagents.sendMessage 实现
      // 读 this.requireManager()，依赖方法调用绑定 this；实现若解构裸调用，这里 TypeError 使用例红。
      this.sends.push({ sender, targetId, content, options });
      return this.sendMessageImpl === null ? 'msg-sent' : this.sendMessageImpl(sender, targetId);
    },
  };
  return fake;
}

const LEAD = { id: 'session-lead', live: true };

/** 建房间（Dev/Architect）并把 Dev 置为「已入群 idle」的调用者 */
async function seedRoom(db: NodeSqliteDb): Promise<{
  roomId: string;
  devRoleId: string;
  archRoleId: string;
  callerSessionId: string;
}> {
  const gen = makeIdGen();
  const dev = createRole(db, { name: 'Dev', description: '写代码', prompt: '你是开发。' }, gen);
  const arch = createRole(db, { name: 'Architect', description: '把关' }, gen);
  const roomId = 'session-lead';
  await enableRoom(db, { sessionId: roomId, teamId: undefined, roleIds: [dev.id, arch.id] }, ALWAYS);
  db.prepare("UPDATE room_members SET child_session_id = 'child-dev', child_name = 'dev', member_status = 'idle' WHERE room_id = ? AND role_id = ?").run(
    roomId,
    dev.id,
  );
  return { roomId, devRoleId: dev.id, archRoleId: arch.id, callerSessionId: 'child-dev' };
}

function depsOf(subagents: FakeSubagents, db: NodeSqliteDb): MentionDeps {
  return {
    delivery: {
      subagents,
      gen: makeIdGen(),
      requestId: () => 'req-mention',
    },
    leadAgentOf: (sessionId: string) => (sessionId === 'session-lead' ? LEAD : undefined),
  };
}

/** 成员行状态设置（目标成员三态） */
function setMember(db: NodeSqliteDb, roomId: string, roleId: string, childSessionId: string, status: string): void {
  db.prepare('UPDATE room_members SET child_session_id = ?, child_name = ?, member_status = ? WHERE room_id = ? AND role_id = ?').run(
    childSessionId,
    childSessionId,
    status,
    roomId,
    roleId,
  );
}

async function expectMentionError(promise: Promise<unknown>, code: string, ...phrases: string[]): Promise<MentionError> {
  const error = await promise.then(
    () => {
      throw new Error('应当抛错');
    },
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(MentionError);
  const mentionError = error as MentionError;
  expect(mentionError.code).toBe(code);
  const triple = `${mentionError.summary}${mentionError.hint}${mentionError.state}`;
  for (const phrase of phrases) expect(triple).toContain(phrase);
  return mentionError;
}

function mentionInput(callerSessionId: string, role: string, content = '接手下一步') {
  return { callerSessionId, caller: { id: callerSessionId }, role, content, signal: new AbortController().signal };
}

describe('identity / 目标解析', () => {
  it('非成员调用者 → 三段式 not-member', async () => {
    const db = openMemoryDb();
    await seedRoom(db);
    await expectMentionError(mentionInRoom(db, mentionInput('child-nobody', 'Architect'), depsOf(fakeSubagents(), db)), 'not-member', '成员子代理', '未被处理');
  });

  it('名册里没有该角色 → member-not-found（三段式 state 带名册）', async () => {
    const db = openMemoryDb();
    const room = await seedRoom(db);
    await expectMentionError(mentionInRoom(db, mentionInput(room.callerSessionId, 'Tester'), depsOf(fakeSubagents(), db)), 'member-not-found', 'Tester', '名册共 2 名成员');
  });

  it('@自己 → self-mention 拒绝', async () => {
    const db = openMemoryDb();
    const room = await seedRoom(db);
    await expectMentionError(mentionInRoom(db, mentionInput(room.callerSessionId, 'dev'), depsOf(fakeSubagents(), db)), 'self-mention', '不能 @ 自己');
  });

  it('@所有人 / @all → mention-all（提示逐个 @ 或 @Lead）', async () => {
    const db = openMemoryDb();
    const room = await seedRoom(db);
    for (const role of ['所有人', 'all', 'ALL']) {
      await expectMentionError(mentionInRoom(db, mentionInput(room.callerSessionId, role), depsOf(fakeSubagents(), db)), 'mention-all', '逐个 @');
    }
  });

  it('空 role/content → content-invalid；超长正文 → content-invalid', async () => {
    const db = openMemoryDb();
    const room = await seedRoom(db);
    await expectMentionError(mentionInRoom(db, mentionInput(room.callerSessionId, '  '), depsOf(fakeSubagents(), db)), 'content-invalid', '非空');
    await expectMentionError(mentionInRoom(db, mentionInput(room.callerSessionId, 'Architect', '   '), depsOf(fakeSubagents(), db)), 'content-invalid', '非空');
    await expectMentionError(
      mentionInRoom(db, mentionInput(room.callerSessionId, 'Architect', 'x'.repeat(8001)), depsOf(fakeSubagents(), db)),
      'content-invalid',
      '过长',
    );
  });

  it('跨房间隔离：A 房间成员不能 @ B 房间的角色', async () => {
    const db = openMemoryDb();
    const room = await seedRoom(db);
    // 独立 id 序列（seedRoom 的假 IdGen 计数从 1 起，避免 role id 撞车）
    let n = 100;
    const gen: IdGen = { roleId: () => `role-x${(n += 1)}`, teamId: () => `team-x${(n += 1)}`, now: () => '2026-12-02T00:00:09.000Z' };
    const tester = createRole(db, { name: 'Tester', description: '测试' }, gen);
    await enableRoom(db, { sessionId: 'session-other', teamId: undefined, roleIds: [tester.id] }, ALWAYS);
    await expectMentionError(
      mentionInRoom(db, mentionInput(room.callerSessionId, 'Tester'), depsOf(fakeSubagents(), db)),
      'member-not-found',
      '本房间名册',
    );
  });
});

describe('@成员：三态投递 + member 定向气泡 + 回执', () => {
  it('not_started → 由 Lead 作 parent 拉起；落 member 定向气泡；回执形状', async () => {
    const db = openMemoryDb();
    const room = await seedRoom(db);
    const subagents = fakeSubagents();
    const result = await mentionInRoom(db, mentionInput(room.callerSessionId, 'architect', '@Architect 接手审查'), depsOf(subagents, db));
    expect(result).toEqual({
      ok: true,
      target: { name: 'Architect', kind: 'member' },
      memberStatus: 'running',
      seq: expect.any(Number),
    });
    expect(subagents.starts).toHaveLength(1);
    expect(subagents.starts[0]!.parent).toBe(LEAD); // Host 中转：parent = Lead live Agent
    const prompt = subagents.starts[0]!.prompt.map((block) => block.text).join('\n');
    expect(prompt).toContain('你是群「手选角色阵容」的成员 Architect');
    expect(prompt).toContain('[群内 @ 交接]');
    expect(prompt).toContain('@Architect 接手审查');

    const bubble = db
      .prepare("SELECT kind, author_role_id, author_name, content, meta FROM room_messages WHERE room_id = ? AND kind = 'member' ORDER BY seq DESC LIMIT 1")
      .get(room.roomId) as { kind: string; author_role_id: string; author_name: string; content: string; meta: string };
    expect(bubble).toMatchObject({
      kind: 'member',
      author_role_id: room.devRoleId,
      author_name: 'Dev',
      content: '@Architect @Architect 接手审查',
    });
    expect(JSON.parse(bubble.meta)).toEqual({ to_role: 'Architect' });
  });

  it('idle → subagents.prompt queue；running → 同样 queue（宿主队列语义，不重复拉起）', async () => {
    const db = openMemoryDb();
    const room = await seedRoom(db);
    const subagents = fakeSubagents();
    setMember(db, room.roomId, room.archRoleId, 'child-arch', 'idle');
    await mentionInRoom(db, mentionInput(room.callerSessionId, 'Architect', '继续审查'), depsOf(subagents, db));
    expect(subagents.prompts).toHaveLength(1);
    expect(subagents.prompts[0]!.request).toMatchObject({ childSessionId: 'child-arch', delivery: 'queue' });
    expect(subagents.prompts[0]!.request.content[0]!.text).toContain('[群聊] 手选角色阵容 · Dev @你：继续审查');

    setMember(db, room.roomId, room.archRoleId, 'child-arch', 'running');
    await mentionInRoom(db, mentionInput(room.callerSessionId, 'Architect', '再补一点'), depsOf(subagents, db));
    expect(subagents.prompts).toHaveLength(2);
    expect(subagents.starts).toHaveLength(0);
  });

  it('投递失败 → DispatchError 原样上抛（工具层统一三段式）', async () => {
    const db = openMemoryDb();
    const room = await seedRoom(db);
    const subagents = fakeSubagents();
    subagents.failStartWith = new Error('capacity');
    await expect(mentionInRoom(db, mentionInput(room.callerSessionId, 'Architect'), depsOf(subagents, db))).rejects.toBeInstanceOf(DispatchError);
  });
});

describe('@Lead：原生 sendMessage 通道', () => {
  it('sendMessage 调用形状（sender=调用者、target=房间 Lead 会话、正文带 @Lead 头）；不自行落气泡', async () => {
    const db = openMemoryDb();
    const room = await seedRoom(db);
    const subagents = fakeSubagents();
    const before = (db.prepare('SELECT COUNT(*) AS n FROM room_messages WHERE room_id = ?').get(room.roomId) as { n: number }).n;
    const caller = { id: room.callerSessionId };
    const result = await mentionInRoom(
      db,
      { callerSessionId: room.callerSessionId, caller, role: 'Lead', content: '实现完成，请决定下一步', signal: new AbortController().signal },
      depsOf(subagents, db),
    );
    expect(result).toEqual({ ok: true, target: { name: 'Lead', kind: 'lead' }, memberStatus: null, seq: null });
    expect(subagents.sends).toHaveLength(1);
    expect(subagents.sends[0]!.sender).toBe(caller);
    expect(subagents.sends[0]!.targetId).toBe(room.roomId);
    expect(subagents.sends[0]!.content[0]!.text).toBe('[群聊] 手选角色阵容 · Dev @Lead：实现完成，请决定下一步');
    const after = (db.prepare('SELECT COUNT(*) AS n FROM room_messages WHERE room_id = ?').get(room.roomId) as { n: number }).n;
    expect(after).toBe(before); // 投影由 M2-2 agent-message 兜底映射负责，工具不重复落气泡
  });

  it('sendMessage 缺失 → lead-unavailable 三段式', async () => {
    const db = openMemoryDb();
    const room = await seedRoom(db);
    const subagents = fakeSubagents();
    const deps: MentionDeps = { ...depsOf(subagents, db), delivery: { ...depsOf(subagents, db).delivery, subagents: { ...subagents, sendMessage: undefined } } };
    await expectMentionError(mentionInRoom(db, mentionInput(room.callerSessionId, 'Lead'), deps), 'lead-unavailable', 'sendMessage');
  });

  it('sendMessage 抛错 → lead-delivery-failed 三段式', async () => {
    const db = openMemoryDb();
    const room = await seedRoom(db);
    const subagents = fakeSubagents();
    subagents.sendMessageImpl = async () => {
      throw new Error('relay rejected');
    };
    await expectMentionError(mentionInRoom(db, mentionInput(room.callerSessionId, 'Lead'), depsOf(subagents, db)), 'lead-delivery-failed', 'relay rejected');
  });
});

describe('防 ping-pong（房间消息窗口：同向连续 4 次后第 5 次拒绝）', () => {
  it('4 次同向 @ 允许，第 5 次拒绝；Lead/用户消息介入后清零', async () => {
    const db = openMemoryDb();
    const room = await seedRoom(db);
    const subagents = fakeSubagents();
    const deps = depsOf(subagents, db);
    setMember(db, room.roomId, room.archRoleId, 'child-arch', 'running');
    for (let i = 0; i < MENTION_PINGPONG_LIMIT; i += 1) {
      await mentionInRoom(db, mentionInput(room.callerSessionId, 'Architect', `第 ${i + 1} 次交接`), deps);
    }
    expect(subagents.prompts).toHaveLength(MENTION_PINGPONG_LIMIT);
    await expectMentionError(
      mentionInRoom(db, mentionInput(room.callerSessionId, 'Architect', '第 5 次'), deps),
      'ping-pong',
      `已连续 ${MENTION_PINGPONG_LIMIT} 次`,
      '@Lead',
    );
    expect(subagents.prompts).toHaveLength(MENTION_PINGPONG_LIMIT); // 拒绝不投递

    // 用户/Lead 介入（lead/system/user 消息里只有 user/lead 清零）→ 计数清零后允许
    insertRoomMessage(db, {
      roomId: room.roomId,
      kind: 'lead',
      authorRoleId: null,
      authorName: 'Lead',
      content: '我来安排',
      ts: '2026-12-02T00:00:09.000Z',
      sourceSession: null,
      sourceSeq: null,
      meta: null,
    });
    await mentionInRoom(db, mentionInput(room.callerSessionId, 'Architect', '介入后再交接'), deps);
    expect(subagents.prompts).toHaveLength(MENTION_PINGPONG_LIMIT + 1);
  });

  it('system 消息与第三人气泡不打断计数（只认用户/Lead 介入）', async () => {
    const db = openMemoryDb();
    const room = await seedRoom(db);
    const subagents = fakeSubagents();
    const deps = depsOf(subagents, db);
    setMember(db, room.roomId, room.archRoleId, 'child-arch', 'running');
    for (let i = 0; i < MENTION_PINGPONG_LIMIT; i += 1) {
      await mentionInRoom(db, mentionInput(room.callerSessionId, 'Architect', `第 ${i + 1} 次`), deps);
    }
    // system 消息（插件自产）插在中间：不算介入
    insertRoomMessage(db, {
      roomId: room.roomId,
      kind: 'system',
      authorRoleId: null,
      authorName: 'TeamAgents',
      content: 'Architect 已完成当前任务',
      ts: '2026-12-02T00:00:09.000Z',
      sourceSession: null,
      sourceSeq: null,
      meta: null,
    });
    await expectMentionError(mentionInRoom(db, mentionInput(room.callerSessionId, 'Architect', '第 5 次'), deps), 'ping-pong', '防乒乓上限');
  });

  it('M5-2 #31：同向 pair 被大量 system 消息挤出旧 200 条窗口后仍会命中阈值（不再窗口耗尽）', async () => {
    const db = openMemoryDb();
    const room = await seedRoom(db);
    const subagents = fakeSubagents();
    const deps = depsOf(subagents, db);
    setMember(db, room.roomId, room.archRoleId, 'child-arch', 'running');
    for (let i = 0; i < MENTION_PINGPONG_LIMIT; i += 1) {
      await mentionInRoom(db, mentionInput(room.callerSessionId, 'Architect', `第 ${i + 1} 次`), deps);
    }
    expect(subagents.prompts).toHaveLength(MENTION_PINGPONG_LIMIT);
    // 250 条 system 消息（> 旧 PINGPONG_WINDOW=200）插在 pair 之后：窗口方案会把 4 次挤出视野，
    // 第 5 次被误放行；「自最近 user/lead 起全量扫描」仍能看到这 4 次 → 正确拒绝。
    for (let i = 0; i < 250; i += 1) {
      insertRoomMessage(db, {
        roomId: room.roomId,
        kind: 'system',
        authorRoleId: null,
        authorName: 'TeamAgents',
        content: `背景消息 ${i}`,
        ts: '2026-12-02T00:00:09.000Z',
        sourceSession: null,
        sourceSeq: null,
        meta: null,
      });
    }
    await expectMentionError(mentionInRoom(db, mentionInput(room.callerSessionId, 'Architect', '第 5 次'), deps), 'ping-pong', '防乒乓上限');
    expect(subagents.prompts).toHaveLength(MENTION_PINGPONG_LIMIT);
    // 用户介入仍清零（介入之后只扫新的一段）
    insertRoomMessage(db, {
      roomId: room.roomId,
      kind: 'user',
      authorRoleId: null,
      authorName: '用户',
      content: '先别互相传了',
      ts: '2026-12-02T00:00:10.000Z',
      sourceSession: null,
      sourceSeq: null,
      meta: null,
    });
    await mentionInRoom(db, mentionInput(room.callerSessionId, 'Architect', '用户介入后再交接'), deps);
    expect(subagents.prompts).toHaveLength(MENTION_PINGPONG_LIMIT + 1);
  });
});

// ---- M8 补充：member 气泡 meta.artifacts（§19.3 / D34）+ state 段生命周期文案 ---------------

const SCRATCH = 'C:\\Users\\dev\\project\\.teamagents\\room-m8';

describe('M8：member 气泡产物 artifacts 与 state 文案', () => {
  it('交接正文里的产物路径并入 member 气泡 meta（相对路径归一；to_role 语义不变）', async () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const caller = createRole(db, { name: 'Dev', description: '写代码' }, gen);
    const target = createRole(db, { name: 'Architect', description: '把关' }, gen);
    const roomId = 'room-m8';
    await enableRoom(db, { sessionId: roomId, roleIds: [caller.id, target.id], scratchDir: SCRATCH }, ALWAYS);
    setMember(db, roomId, caller.id, 'child-dev', 'running');
    const subagents = fakeSubagents();

    const result = await mentionInRoom(
      db,
      mentionInput('child-dev', 'Architect', `下一步读 ${SCRATCH}\\out\\report.md 与 .teamagents/room-m8/notes.md`),
      depsOf(subagents, db),
    );
    expect(result.ok).toBe(true);

    const bubble = db.prepare("SELECT content, meta FROM room_messages WHERE room_id = ? AND kind = 'member'").get(roomId) as {
      content: string;
      meta: string;
    };
    expect(bubble.content).toContain(`@Architect 下一步读 ${SCRATCH}\\out\\report.md`);
    expect(JSON.parse(bubble.meta)).toEqual({
      to_role: 'Architect',
      artifacts: [`${SCRATCH}\\out\\report.md`, path.join(SCRATCH, 'notes.md')],
    });

    // 无产物路径的交接：meta 仍只有 to_role（不新增空 artifacts 键）
    await mentionInRoom(db, mentionInput('child-dev', 'Architect', '接着做下一步'), depsOf(subagents, db));
    const plain = db
      .prepare("SELECT meta FROM room_messages WHERE room_id = ? AND kind = 'member' ORDER BY seq DESC LIMIT 1")
      .get(roomId) as { meta: string };
    expect(JSON.parse(plain.meta)).toEqual({ to_role: 'Architect' });
    db.close();
  });

  it('state 段按生命周期标注：task 成员 ended →「已退场」，resident ended 仍「已结束」', async () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const worker = createRole(db, { name: 'Worker', description: '单任务干活' }, gen);
    const other = createRole(db, { name: 'OtherTasker', description: '单任务' }, gen);
    const dev = createRole(db, { name: 'Dev', description: '常驻' }, gen);
    // 会话策略只能由预分组设置（M24 / D80：角色库已无 lifecycle）
    const team = createTeam(
      db,
      {
        name: '混合阵容',
        members: [
          { roleId: worker.id, lifecycle: 'task' },
          { roleId: other.id, lifecycle: 'task' },
          { roleId: dev.id, lifecycle: 'resident' },
        ],
      },
      gen,
    );
    const roomId = 'room-m8-state';
    await enableRoom(db, { sessionId: roomId, teamId: team.id }, ALWAYS);
    setMember(db, roomId, worker.id, 'child-worker', 'running'); // 调用者（能反查到房间）
    setMember(db, roomId, other.id, 'child-other', 'ended'); // task + ended = 已退场
    setMember(db, roomId, dev.id, 'child-dev', 'ended'); // resident + ended = 已结束

    const error = await expectMentionError(
      mentionInRoom(db, mentionInput('child-worker', 'Nobody'), depsOf(fakeSubagents(), db)),
      'member-not-found',
    );
    expect(error.state).toContain('OtherTasker（已退场）');
    expect(error.state).toContain('Dev（已结束）');
    expect(error.state).toContain('Worker（工作中）'); // M24 / D80 中文标签
    db.close();
  });
});
