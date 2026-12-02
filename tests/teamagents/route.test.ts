// pre-step @ 路由守门（M4-1，设计 §5.2 四步 + §9.2 语义；设计 §14 明确要求「假 decision/
// messages 断言改写与 reject 分支、投递幂等」）。纯逻辑直测：内存 node:sqlite + fake
// subagents（不真拉 Agent）。宿主事件形状按 asar 原文核实结果伪造（UserMessage:
// {id, role:'user', content:[{type:'text',text}], source:{kind}}；PreStepDecision:
// {kind:'reject'} | {kind:'enter', messages, startsRequestSeries?}）。
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { NodeSqliteDb } from '../../plugins/teamagents/src/sqlite.js';
import { createRole, migrateSchema, type IdGen, type SqlWriter } from '../../plugins/teamagents/src/db.js';
import { enableRoom, type RoomEnableDeps } from '../../plugins/teamagents/src/rooms.js';
import {
  createPreStepRouter,
  type PreStepDecision,
  type PreStepMessage,
  type PreStepPayload,
  type PreStepRouteDeps,
} from '../../plugins/teamagents/src/route.js';
import type {
  SubagentActivationLike,
  SubagentPromptRequestLike,
  SubagentStartSpec,
  SubagentsService,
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
    now: () => `2026-12-02T00:00:00.${String((tick += 1)).padStart(4, '0')}Z`,
  };
}

const ALWAYS: RoomEnableDeps = {
  sessionCheck: async () => ({ exists: true, blank: true }),
  gen: makeIdGen(),
};

/** fake subagents：记录拉起/投递形状；可注入失败 */
interface FakeSubagents extends SubagentsService {
  starts: SubagentStartSpec[];
  prompts: Array<{ request: SubagentPromptRequestLike; signal: AbortSignal | undefined }>;
  failStartWith: unknown;
  failPromptWith: unknown;
}

function fakeSubagents(): FakeSubagents {
  const fake: FakeSubagents = {
    starts: [],
    prompts: [],
    failStartWith: undefined,
    failPromptWith: undefined,
    async startActivation(spec) {
      fake.starts.push(spec);
      if (fake.failStartWith !== undefined) throw fake.failStartWith;
      return { childId: `child-${fake.starts.length}`, name: spec.name ?? `child-${fake.starts.length}`, messageId: `msg-${fake.starts.length}` };
    },
    async prompt(request, signal) {
      fake.prompts.push({ request, signal });
      if (fake.failPromptWith !== undefined) throw fake.failPromptWith;
      return { messageId: `msg-p-${fake.prompts.length}` };
    },
  };
  return fake;
}

/** 建房间（Dev/Architect 两名成员，not_started） */
async function seedRoom(db: NodeSqliteDb): Promise<{ roomId: string; devRoleId: string; archRoleId: string }> {
  const gen = makeIdGen();
  const dev = createRole(db, { name: 'Dev', description: '写代码', prompt: '你是开发。' }, gen);
  const arch = createRole(db, { name: 'Architect', description: '把关' }, gen);
  const roomId = 'session-lead';
  await enableRoom(db, { sessionId: roomId, teamId: undefined, roleIds: [dev.id, arch.id] }, ALWAYS);
  return { roomId, devRoleId: dev.id, archRoleId: arch.id };
}

/** 把成员行改成在群态（idle/running/error 需要 child_session_id） */
function setMember(db: NodeSqliteDb, roomId: string, roleId: string, childSessionId: string, status: string): void {
  db.prepare('UPDATE room_members SET child_session_id = ?, child_name = ?, member_status = ? WHERE room_id = ? AND role_id = ?').run(
    childSessionId,
    childSessionId,
    status,
    roomId,
    roleId,
  );
}

function depsOf(subagents: FakeSubagents, db: NodeSqliteDb): PreStepRouteDeps {
  return {
    openDb: () => db,
    delivery: {
      subagents,
      gen: makeIdGen(),
      requestId: () => 'req-1',
    },
  };
}

/** 造一条真实用户消息（宿主 UserMessage 形状） */
function userMessage(id: string, text: string, sourceKind = 'user'): PreStepMessage {
  return { id, role: 'user', content: [{ type: 'text', text }], source: { kind: sourceKind } };
}

/** 默认 next()：宿主 fallback（messages 原样进入 step） */
function enter(messages: readonly PreStepMessage[]): PreStepDecision {
  return { kind: 'enter', messages };
}

/** 跑一次路由器（payload/decsion 都是假件） */
async function routeOnce(
  router: ReturnType<typeof createPreStepRouter>,
  roomId: string,
  messages: readonly PreStepMessage[],
): Promise<PreStepDecision> {
  const payload: PreStepPayload = { agent: { id: roomId }, messages, signal: new AbortController().signal };
  return router(payload, async () => enter(payload.messages ?? []));
}

/** 房内 system 消息内容（投递失败自愈断言） */
function systemMessages(db: NodeSqliteDb, roomId: string): string[] {
  return (db.prepare("SELECT content FROM room_messages WHERE room_id = ? AND kind = 'system' ORDER BY seq ASC").all(roomId) as Array<{ content: string }>).map(
    (row) => row.content,
  );
}

/** 房内 user 投影行（C1：被剔除消息的群聊投影断言；meta.mentions 等） */
function userMessages(db: NodeSqliteDb, roomId: string): Array<{ content: string; meta: string | null; author_name: string }> {
  return db
    .prepare("SELECT content, meta, author_name FROM room_messages WHERE room_id = ? AND kind = 'user' ORDER BY seq ASC")
    .all(roomId) as Array<{ content: string; meta: string | null; author_name: string }>;
}

/** 房间锁定态（rooms.ts isRoomLocked 的同一口径：存在 kind='user' 行） */
function isLocked(db: NodeSqliteDb, roomId: string): boolean {
  return db.prepare("SELECT 1 AS one FROM room_messages WHERE room_id = ? AND kind = 'user' LIMIT 1").get(roomId) !== undefined;
}

describe('pre-step @ 路由：无 @ / 非用户消息 / 上游 reject 一律放行', () => {
  it('无 @ 的用户消息：decision 原样返回（同一引用，零投递）', async () => {
    const db = openMemoryDb();
    const room = await seedRoom(db);
    const subagents = fakeSubagents();
    const router = createPreStepRouter(depsOf(subagents, db));
    const messages = [userMessage('m1', '介绍一下你的方案')];
    const payload: PreStepPayload = { agent: { id: room.roomId }, messages };
    const decision = enter(messages);
    const result = await router(payload, async () => decision);
    expect(result).toBe(decision);
    expect(subagents.starts).toEqual([]);
    expect(subagents.prompts).toEqual([]);
  });

  it('非用户来源（subagent-settled / agent-message / tool-result）不解析即使文本含 @', async () => {
    const db = openMemoryDb();
    const room = await seedRoom(db);
    const subagents = fakeSubagents();
    const router = createPreStepRouter(depsOf(subagents, db));
    for (const kind of ['subagent-settled', 'agent-message', 'injected', 'retry-rpc-but-not-really']) {
      const messages = [userMessage('m2', '@Dev 看下这个', kind)];
      const decision = enter(messages);
      const result = await router({ agent: { id: room.roomId }, messages }, async () => decision);
      expect(result).toBe(decision); // 一律放行
    }
    expect(subagents.starts).toEqual([]);
    expect(subagents.prompts).toEqual([]);
  });

  it('上游 listener 已 reject：不投递、直接返回 reject', async () => {
    const db = openMemoryDb();
    const room = await seedRoom(db);
    const subagents = fakeSubagents();
    const router = createPreStepRouter(depsOf(subagents, db));
    const messages = [userMessage('m3', '@Dev 干活')];
    const result = await router({ agent: { id: room.roomId }, messages }, async () => ({ kind: 'reject' }));
    expect(result).toEqual({ kind: 'reject' });
    expect(subagents.starts).toEqual([]);
  });

  it('无可路由消息（续轮 / 无 offered）：放行；@ 不存在的名：放行不投递', async () => {
    const db = openMemoryDb();
    const room = await seedRoom(db);
    const subagents = fakeSubagents();
    const router = createPreStepRouter(depsOf(subagents, db));
    const emptyDecision = enter([]);
    expect(await router({ agent: { id: room.roomId }, messages: [] }, async () => emptyDecision)).toBe(emptyDecision);

    const messages = [userMessage('m4', '@Nobody 看下')];
    const decision = enter(messages);
    const result = await router({ agent: { id: room.roomId }, messages }, async () => decision);
    expect(result).toBe(decision);
    expect(subagents.starts).toEqual([]);
  });

  it('路由自身异常（库打不开）绝不抛错：降级放行决策', async () => {
    const subagents = fakeSubagents();
    const router = createPreStepRouter({
      openDb: () => {
        throw new Error('db down');
      },
      delivery: { subagents, gen: makeIdGen(), requestId: () => 'req' },
    });
    const messages = [userMessage('m5', '@Dev 干活')];
    const decision = enter(messages);
    const result = await router({ agent: { id: 'session-lead' }, messages }, async () => decision);
    expect(result).toBe(decision);
    expect(subagents.starts).toEqual([]);
  });
});

describe('pre-step @ 路由：成员定向消息转投 + 剔除', () => {
  it('纯成员 @ → 拉起成员（首 prompt=章程+消息）并从 decision 剔除；保留为空 → reject', async () => {
    const db = openMemoryDb();
    const room = await seedRoom(db);
    const subagents = fakeSubagents();
    const router = createPreStepRouter(depsOf(subagents, db));
    const messages = [userMessage('m6', '@Dev 帮我看下这个 bug')];
    const result = await routeOnce(router, room.roomId, messages);
    expect(result).toEqual({ kind: 'reject' });
    expect(subagents.starts).toHaveLength(1);
    expect(subagents.starts[0]!.name).toBe('dev');
    const prompt = subagents.starts[0]!.prompt.map((block) => block.text).join('\n');
    expect(prompt).toContain('你是群「手选角色阵容」的成员 Dev');
    expect(prompt).toContain('@Dev 帮我看下这个 bug');
    expect(prompt).toContain('[群聊消息]'); // 用户 @ 拉起的任务段标题
    // 成员入群：child 落库 + running + 「已入群」system
    const row = db.prepare('SELECT child_session_id, member_status FROM room_members WHERE room_id = ? AND role_id = ?').get(room.roomId, room.devRoleId) as {
      child_session_id: string;
      member_status: string;
    };
    expect(row).toEqual({ child_session_id: 'child-1', member_status: 'running' });
    expect(systemMessages(db, room.roomId)).toContain('Dev 已入群');
  });

  it('【C1】被剔除的用户消息自己落群聊投影：kind=user + meta.mentions，且房间 locked 置真', async () => {
    const db = openMemoryDb();
    const room = await seedRoom(db);
    const subagents = fakeSubagents();
    const router = createPreStepRouter(depsOf(subagents, db));
    expect(isLocked(db, room.roomId)).toBe(false);
    const result = await routeOnce(router, room.roomId, [userMessage('m6-c1', '@Dev @Architect 一起看')]);
    expect(result).toEqual({ kind: 'reject' }); // 纯成员 @（无 @Lead）
    const rows = userMessages(db, room.roomId);
    expect(rows).toHaveLength(1); // 宿主拒绝的 claim 永不发 user/message → 投影只能由 route 落
    expect(rows[0]!.author_name).toBe('用户');
    expect(rows[0]!.content).toBe('@Dev @Architect 一起看');
    expect(JSON.parse(rows[0]!.meta!)).toEqual({ mentions: ['Dev', 'Architect'] });
    expect(isLocked(db, room.roomId)).toBe(true); // state.locked 与 disable 锁定保护随之生效
  });

  it('【C1】@所有人 的纯成员消息同样落 user 投影（meta.mentions=["all"]）', async () => {
    const db = openMemoryDb();
    const room = await seedRoom(db);
    const subagents = fakeSubagents();
    const router = createPreStepRouter(depsOf(subagents, db));
    await routeOnce(router, room.roomId, [userMessage('m6-all', '@所有人 周会')]);
    const rows = userMessages(db, room.roomId);
    expect(rows).toHaveLength(1);
    expect(JSON.parse(rows[0]!.meta!)).toEqual({ mentions: ['all'] });
    expect(isLocked(db, room.roomId)).toBe(true);
  });

  it('大小写不敏感 + 手打与按钮同一路径（都靠文本解析）', async () => {
    const db = openMemoryDb();
    const room = await seedRoom(db);
    const subagents = fakeSubagents();
    const router = createPreStepRouter(depsOf(subagents, db));
    const result = await routeOnce(router, room.roomId, [userMessage('m7', '@dev 看下')]);
    expect(result).toEqual({ kind: 'reject' });
    expect(subagents.starts).toHaveLength(1);
    expect(subagents.starts[0]!.name).toBe('dev');
  });

  it('@Lead + @成员 并存 → 双投（成员收）+ Lead 也保留', async () => {
    const db = openMemoryDb();
    const room = await seedRoom(db);
    const subagents = fakeSubagents();
    const router = createPreStepRouter(depsOf(subagents, db));
    const messages = [userMessage('m8', '@Lead @Dev 一起看下')];
    const decision = enter(messages);
    const result = await router({ agent: { id: room.roomId }, messages }, async () => decision);
    expect(result.kind).toBe('enter');
    if (result.kind !== 'enter') throw new Error('应当 enter');
    expect(result.messages).toEqual(messages); // Lead 保留原文
    expect(subagents.starts).toHaveLength(1); // 成员也收到
  });

  it('@所有人 → 全体成员各投一次、不含 Lead，并从 messages 剔除', async () => {
    const db = openMemoryDb();
    const room = await seedRoom(db);
    const subagents = fakeSubagents();
    const router = createPreStepRouter(depsOf(subagents, db));
    const result = await routeOnce(router, room.roomId, [userMessage('m9', '@所有人 周会开始')]);
    expect(result).toEqual({ kind: 'reject' });
    expect(subagents.starts).toHaveLength(2);
    expect(subagents.starts.map((spec) => spec.name).sort()).toEqual(['architect', 'dev']);
  });

  it('@所有人 @Lead 并存：全体成员投 + Lead 保留', async () => {
    const db = openMemoryDb();
    const room = await seedRoom(db);
    const subagents = fakeSubagents();
    const router = createPreStepRouter(depsOf(subagents, db));
    const messages = [userMessage('m10', '@所有人 @Lead 周会')];
    const result = await router({ agent: { id: room.roomId }, messages }, async () => enter(messages));
    expect(result.kind).toBe('enter');
    expect(subagents.starts).toHaveLength(2);
  });

  it('多条消息混合：纯成员 @ 剔除、无 @ 保留；startsRequestSeries 经 spread 保留', async () => {
    const db = openMemoryDb();
    const room = await seedRoom(db);
    const subagents = fakeSubagents();
    const router = createPreStepRouter(depsOf(subagents, db));
    const messages = [userMessage('m11', '@Dev 干活'), userMessage('m12', '普通问题')];
    const decision: PreStepDecision = { kind: 'enter', messages, startsRequestSeries: true };
    const result = await router({ agent: { id: room.roomId }, messages }, async () => decision);
    expect(result.kind).toBe('enter');
    if (result.kind !== 'enter') throw new Error('应当 enter');
    expect(result.messages.map((message) => message.id)).toEqual(['m12']);
    expect(result.startsRequestSeries).toBe(true); // spread 保留字段（官方改写姿势）
  });
});

describe('pre-step @ 路由：投递矩阵（拉起 / idle / running / 失败自愈）', () => {
  it('idle 成员 → subagents.prompt queue；running 成员 → 同样 queue 排队（宿主队列语义）', async () => {
    const db = openMemoryDb();
    const room = await seedRoom(db);
    const subagents = fakeSubagents();
    const router = createPreStepRouter(depsOf(subagents, db));
    setMember(db, room.roomId, room.devRoleId, 'child-dev', 'idle');
    await routeOnce(router, room.roomId, [userMessage('m13', '@Dev 追加一条')]);
    expect(subagents.prompts).toHaveLength(1);
    expect(subagents.prompts[0]!.request).toMatchObject({
      childSessionId: 'child-dev',
      delivery: 'queue',
    });
    expect(subagents.prompts[0]!.request.content[0]!.text).toContain('[群聊] 手选角色阵容 · 用户 @你：@Dev 追加一条');

    // running：同一张矩阵走 queue（成员本轮结束后在下一回合收到）
    setMember(db, room.roomId, room.devRoleId, 'child-dev', 'running');
    await routeOnce(router, room.roomId, [userMessage('m14', '@Dev 再补一条')]);
    expect(subagents.prompts).toHaveLength(2);
    expect(subagents.prompts[1]!.request.delivery).toBe('queue');
    expect(subagents.starts).toHaveLength(0); // running 不重复拉起
  });

  it('ended 成员 → 重新拉起（新 childId 覆盖）', async () => {
    const db = openMemoryDb();
    const room = await seedRoom(db);
    const subagents = fakeSubagents();
    const router = createPreStepRouter(depsOf(subagents, db));
    setMember(db, room.roomId, room.devRoleId, 'child-old', 'ended');
    await routeOnce(router, room.roomId, [userMessage('m15', '@Dev 重新开工')]);
    expect(subagents.starts).toHaveLength(1);
    const row = db.prepare('SELECT child_session_id, member_status FROM room_members WHERE room_id = ? AND role_id = ?').get(room.roomId, room.devRoleId) as {
      child_session_id: string;
      member_status: string;
    };
    expect(row).toEqual({ child_session_id: 'child-1', member_status: 'running' });
  });

  it('投递失败 → 群内落 system 错误消息；消息不回退 Lead（纯成员 @ 仍 reject）且投影仍在', async () => {
    const db = openMemoryDb();
    const room = await seedRoom(db);
    const subagents = fakeSubagents();
    subagents.failStartWith = new Error('subagent capacity');
    const router = createPreStepRouter(depsOf(subagents, db));
    const result = await routeOnce(router, room.roomId, [userMessage('m16', '@Dev 干活')]);
    expect(result).toEqual({ kind: 'reject' });
    expect(systemMessages(db, room.roomId).some((line) => line.includes('向 Dev 投递 @ 消息失败'))).toBe(true);
    // brief「投递失败后消息仍留在投影」：user 行在，locked 置真
    expect(userMessages(db, room.roomId)).toHaveLength(1);
    expect(isLocked(db, room.roomId)).toBe(true);
    // 成员行未被改动（仍 not_started）
    const row = db.prepare('SELECT member_status FROM room_members WHERE room_id = ? AND role_id = ?').get(room.roomId, room.devRoleId) as {
      member_status: string;
    };
    expect(row.member_status).toBe('not_started');
  });

  it('幂等：同一 messageId 二次进入 pre-step 不重复投递、不重复落 user 投影', async () => {
    const db = openMemoryDb();
    const room = await seedRoom(db);
    const subagents = fakeSubagents();
    const router = createPreStepRouter(depsOf(subagents, db));
    const messages = [userMessage('m17', '@Dev 只投一次')];
    expect(await routeOnce(router, room.roomId, messages)).toEqual({ kind: 'reject' });
    expect(subagents.starts).toHaveLength(1);
    expect(userMessages(db, room.roomId)).toHaveLength(1);
    // 二次进入（宿主 claim 语义下不应发生；防御性幂等记忆守住不重投、不重复投影）
    expect(await routeOnce(router, room.roomId, messages)).toEqual({ kind: 'reject' });
    expect(subagents.starts).toHaveLength(1);
    expect(subagents.prompts).toEqual([]);
    expect(userMessages(db, room.roomId)).toHaveLength(1);
  });

  it('已取消的 turn（signal.aborted）→ 不投递、不落 system/投影副作用，决策原样放行', async () => {
    const db = openMemoryDb();
    const room = await seedRoom(db);
    const subagents = fakeSubagents();
    const router = createPreStepRouter(depsOf(subagents, db));
    const messages = [userMessage('m-cancel', '@Dev 干活')];
    const decision = enter(messages);
    const controller = new AbortController();
    controller.abort();
    const result = await router(
      { agent: { id: room.roomId }, messages, signal: controller.signal },
      async () => decision,
    );
    expect(result).toBe(decision); // 不改写（消息未被剔除）
    expect(subagents.starts).toEqual([]);
    expect(subagents.prompts).toEqual([]);
    expect(userMessages(db, room.roomId)).toEqual([]);
    expect(isLocked(db, room.roomId)).toBe(false);
  });

  it('@Dev 命中 running 成员且 @Lead 并存：成员 queue + Lead 保留（不重复拉起）', async () => {
    const db = openMemoryDb();
    const room = await seedRoom(db);
    const subagents = fakeSubagents();
    const router = createPreStepRouter(depsOf(subagents, db));
    setMember(db, room.roomId, room.devRoleId, 'child-dev', 'running');
    const messages = [userMessage('m18', '@Dev @Lead 你俩配合')];
    const result = await router({ agent: { id: room.roomId }, messages }, async () => enter(messages));
    expect(result.kind).toBe('enter');
    expect(subagents.prompts).toHaveLength(1);
    expect(subagents.starts).toHaveLength(0);
  });
});

describe('reject 边界（I1：不得丢弃同批 claim 的非用户消息）', () => {
  /** 运行时上下文消息（宿主 terminal fallback 追加；dsh-agent-loop/src/runtime-context.ts:14-20） */
  function runtimeContextMessage(id: string): PreStepMessage {
    return { id, role: 'user', content: [{ type: 'text', text: '<system-reminder>ctx</system-reminder>' }], source: { kind: 'runtime-context' } };
  }

  /** 成员完成通知（settlement；非用户来源，Lead 必须收到） */
  function settlementMessage(id: string): PreStepMessage {
    return { id, role: 'user', content: [{ type: 'text', text: '成员 Dev 已完成当前任务' }], source: { kind: 'subagent-settled' } };
  }

  it('① next 返回 [纯成员@消息, runtime-context] → 仍 reject（上下文段不算可处理消息）', async () => {
    const db = openMemoryDb();
    const room = await seedRoom(db);
    const subagents = fakeSubagents();
    const router = createPreStepRouter(depsOf(subagents, db));
    const messages = [userMessage('i1-a', '@Dev 干活')];
    const context = runtimeContextMessage('i1-ctx');
    const result = await router({ agent: { id: room.roomId }, messages }, async () => ({ kind: 'enter', messages: [...messages, context] }));
    expect(result).toEqual({ kind: 'reject' }); // 只有 runtime-context → 不开 step
    expect(subagents.starts).toHaveLength(1);
    expect(userMessages(db, room.roomId)).toHaveLength(1);
  });

  it('② payload=[settlement, 纯成员@用户] → enter 且 settlement 保留（成员完成通知不被吞）', async () => {
    const db = openMemoryDb();
    const room = await seedRoom(db);
    const subagents = fakeSubagents();
    const router = createPreStepRouter(depsOf(subagents, db));
    const settlement = settlementMessage('i1-settlement');
    const memberMsg = userMessage('i1-member', '@Dev 干活');
    const messages = [settlement, memberMsg];
    const result = await router({ agent: { id: room.roomId }, messages }, async () => enter(messages));
    expect(result.kind).toBe('enter');
    if (result.kind !== 'enter') throw new Error('应当 enter');
    expect(result.messages.map((message) => message.id)).toEqual(['i1-settlement']); // settlement 保留、@消息剔除
    expect(subagents.starts).toHaveLength(1); // 成员仍收到 @ 消息
    expect(userMessages(db, room.roomId)).toHaveLength(1); // 被剔除的用户消息仍投影
    expect(isLocked(db, room.roomId)).toBe(true);
  });

  it('③ @Lead + @成员 与 settlement 同批：全部保留 + 成员双投', async () => {
    const db = openMemoryDb();
    const room = await seedRoom(db);
    const subagents = fakeSubagents();
    const router = createPreStepRouter(depsOf(subagents, db));
    const settlement = settlementMessage('i1-settlement-2');
    const memberMsg = userMessage('i1-lead-member', '@Lead @Dev 一起看');
    const messages = [settlement, memberMsg];
    const result = await router({ agent: { id: room.roomId }, messages }, async () => enter(messages));
    expect(result.kind).toBe('enter');
    if (result.kind !== 'enter') throw new Error('应当 enter');
    expect(result.messages.map((message) => message.id)).toEqual(['i1-settlement-2', 'i1-lead-member']);
    expect(subagents.starts).toHaveLength(1);
    // @Lead 并存的消息由宿主 user/message 事件投影（route 不重复落行）
    expect(userMessages(db, room.roomId)).toEqual([]);
  });
});

describe('代码 span 不参与 @ 解析（A2：展示与路由同边界）', () => {
  it('围栏代码块里的 @Dev 不路由：decision 原样放行、零投递、无投影行', async () => {
    const db = openMemoryDb();
    const room = await seedRoom(db);
    const subagents = fakeSubagents();
    const router = createPreStepRouter(depsOf(subagents, db));
    const messages = [userMessage('a2-fence', '帮我解释这段：\n```ts\n@Dev 你负责这里\n```')];
    const decision = enter(messages);
    const result = await router({ agent: { id: room.roomId }, messages }, async () => decision);
    expect(result).toBe(decision); // 无提及：不改写、不 reject
    expect(subagents.starts).toEqual([]);
    expect(subagents.prompts).toEqual([]);
    expect(userMessages(db, room.roomId)).toEqual([]); // 路由自落投影也不该有
  });

  it('行内代码 `@Dev` 不路由；代码外的 @Architect 正常投递（同一消息内）', async () => {
    const db = openMemoryDb();
    const room = await seedRoom(db);
    const subagents = fakeSubagents();
    const router = createPreStepRouter(depsOf(subagents, db));
    const result = await routeOnce(router, room.roomId, [userMessage('a2-inline', '看 `@Dev` 的写法， @Architect 复核')]);
    expect(result).toEqual({ kind: 'reject' }); // 纯成员 @（Architect）→ 不留给 Lead
    expect(subagents.starts).toHaveLength(1);
    expect(subagents.starts[0]!.name).toBe('architect'); // 只投代码外的那个
    // 投递正文仍是原文（成员要看到完整消息，含行内代码）
    const prompt = subagents.starts[0]!.prompt.map((block) => block.text).join('\n');
    expect(prompt).toContain('看 `@Dev` 的写法， @Architect 复核');
  });

  it('普通 @Dev（无代码）仍正常路由（回归：剥离不能误伤正文）', async () => {
    const db = openMemoryDb();
    const room = await seedRoom(db);
    const subagents = fakeSubagents();
    const router = createPreStepRouter(depsOf(subagents, db));
    const result = await routeOnce(router, room.roomId, [userMessage('a2-plain', '@Dev 看下这个 bug')]);
    expect(result).toEqual({ kind: 'reject' });
    expect(subagents.starts).toHaveLength(1);
    expect(subagents.starts[0]!.name).toBe('dev');
  });
});

// ---- M8：被剔除 @ 消息自落投影的产物 artifacts（§19.3 / D34） -----------------------------

const SCRATCH = 'C:\\Users\\dev\\project\\.teamagents\\session-art';

describe('M8：被剔除 @ 消息投影 meta.artifacts', () => {
  it('「写产物路径 + @成员」的投影同时带 mentions 与 artifacts（绝对 + 相对归一，去重保序）', async () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const dev = createRole(db, { name: 'Dev', description: '写代码' }, gen);
    const roomId = 'session-art';
    await enableRoom(db, { sessionId: roomId, roleIds: [dev.id], scratchDir: SCRATCH }, ALWAYS);
    const subagents = fakeSubagents();
    const router = createPreStepRouter(depsOf(subagents, db));

    const text = `@Dev 看 ${SCRATCH}\\out\\report.md 和 .teamagents/session-art/notes.md，产物对一下`;
    const result = await routeOnce(router, roomId, [userMessage('m-art', text)]);
    expect(result).toEqual({ kind: 'reject' }); // 纯成员 @ → 剔除
    expect(subagents.starts).toHaveLength(1); // 投递照常（正文含路径原文）

    const projections = userMessages(db, roomId);
    expect(projections).toHaveLength(1);
    expect(projections[0]!.content).toBe(text);
    expect(JSON.parse(projections[0]!.meta!)).toEqual({
      mentions: ['Dev'],
      artifacts: [`${SCRATCH}\\out\\report.md`, path.join(SCRATCH, 'notes.md')],
    });
  });

  it('无产物路径的 @ 消息：meta 仍只有 mentions（不新增空 artifacts 键）', async () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const dev = createRole(db, { name: 'Dev', description: '写代码' }, gen);
    const roomId = 'session-art-plain';
    await enableRoom(db, { sessionId: roomId, roleIds: [dev.id], scratchDir: SCRATCH }, ALWAYS);
    const router = createPreStepRouter(depsOf(fakeSubagents(), db));

    await routeOnce(router, roomId, [userMessage('m-plain', '@Dev 先做这个')]);
    const projections = userMessages(db, roomId);
    expect(projections).toHaveLength(1);
    expect(JSON.parse(projections[0]!.meta!)).toEqual({ mentions: ['Dev'] });
  });
});
