// 派发服务守门（M3-1，设计 §5.3/§7/§10）：dispatchToMember 矩阵直测——not_started
// 拉起（child 落库+system+定向气泡）/ idle 复用（prompt queue 形状）/ running 三段式
// 拒绝 / ended 重拉新 childId / 名册未命中 / 限值错误映射 / 上下文可选拼装 / slug
// 规则 / 模型配置与预检 / 撞名重试。纯逻辑直测：内存 node:sqlite + fake subagents
// 服务（设计 §14「不真拉 Agent」——真实成员验收是实机项）。
// M24 / D80：这里都是常驻（手选 roleIds 开启 = 全员 resident）成员；状态段文案用新标签
// 「未激活 / 工作中 / 空闲 / 已结束」。
import { describe, expect, it } from 'vitest';
import { NodeSqliteDb } from '../../plugins/teamagents/src/sqlite.js';
import { createRole, createTeam, migrateSchema, type IdGen, type SqlWriter } from '../../plugins/teamagents/src/db.js';
import { enableRoom, type RoomEnableDeps } from '../../plugins/teamagents/src/rooms.js';
import { startLoop } from '../../plugins/teamagents/src/loop.js';
import {
  DispatchError,
  childSlug,
  dispatchToMember,
  type AgentOptionsLike,
  type DispatchDeps,
  type SubagentStartSpec,
  type SubagentPromptRequestLike,
  type SubagentsService,
} from '../../plugins/teamagents/src/dispatch.js';
import { RoomError } from '../../plugins/teamagents/src/rooms.js';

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

/** fake subagents：记录调用形状；可注入 startActivation/prompt 的失败 */
interface FakeSubagents extends SubagentsService {
  starts: SubagentStartSpec[];
  prompts: Array<{ request: SubagentPromptRequestLike; signal: AbortSignal | undefined }>;
  failStartWith: unknown;
  failStartTimes: number;
  failPromptWith: unknown;
  /** M21：宿主 catalog 里的历史子代理名（dispatch 前的撞名预置） */
  catalog: unknown[];
  listCalls: number;
  failListWith: unknown;
}

function fakeSubagents(): FakeSubagents {
  const fake: FakeSubagents = {
    starts: [],
    prompts: [],
    failStartWith: undefined,
    failStartTimes: 0,
    failPromptWith: undefined,
    catalog: [],
    listCalls: 0,
    failListWith: undefined,
    async startActivation(spec) {
      fake.starts.push(spec);
      if (fake.failStartWith !== undefined && fake.failStartTimes > 0) {
        fake.failStartTimes -= 1;
        throw fake.failStartWith;
      }
      // childId 按调用序（含失败尝试）铸造：重试成功 = 新的 childId
      return { childId: `child-${fake.starts.length}`, name: spec.name ?? `child-${fake.starts.length}`, messageId: `msg-${fake.starts.length}` };
    },
    async prompt(request, signal) {
      fake.prompts.push({ request, signal });
      if (fake.failPromptWith !== undefined) throw fake.failPromptWith;
      return { messageId: `msg-p-${fake.prompts.length}` };
    },
    async listDescendants() {
      fake.listCalls += 1;
      if (fake.failListWith !== undefined) throw fake.failListWith;
      return fake.catalog;
    },
  };
  return fake;
}

/** 建房间（Dev/Architect）并返回成员定位用的 helper */
async function seedRoom(db: NodeSqliteDb): Promise<{ roomId: string; devRoleId: string; archRoleId: string }> {
  const gen = makeIdGen();
  const dev = createRole(db, { name: 'Dev', description: '写代码', prompt: '你是开发。' }, gen);
  const arch = createRole(db, { name: 'Architect', description: '把关' }, gen);
  const roomId = 'room-1';
  await enableRoom(db, { sessionId: roomId, teamId: undefined, roleIds: [dev.id, arch.id] }, ALWAYS);
  return { roomId, devRoleId: dev.id, archRoleId: arch.id };
}

function depsOf(subagents: FakeSubagents, extra: Partial<DispatchDeps> = {}): DispatchDeps {
  let n = 0;
  return {
    subagents,
    gen: makeIdGen(),
    requestId: () => `req-${(n += 1)}`,
    ...extra,
  };
}

function dispatch(db: SqlWriter, roomId: string, subagents: FakeSubagents, input: Partial<Parameters<typeof dispatchToMember>[1]> = {}, extra: Partial<DispatchDeps> = {}) {
  return dispatchToMember(db, { sessionId: roomId, role: 'Dev', task: '干活', parent: { id: roomId }, ...input }, depsOf(subagents, extra));
}

/** DispatchError 断言：code + 三段式关键词（summary/hint/state 拼串匹配） */
function expectDispatchError(promise: Promise<unknown>, code: string, ...phrases: string[]): Promise<DispatchError> {
  return promise.then(
    () => {
      throw new Error('应当抛错');
    },
    (error: unknown) => {
      expect(error).toBeInstanceOf(DispatchError);
      const dispatchError = error as DispatchError;
      expect(dispatchError.code).toBe(code);
      const triple = `${dispatchError.summary}${dispatchError.hint}${dispatchError.state}`;
      for (const phrase of phrases) expect(triple).toContain(phrase);
      return dispatchError;
    },
  );
}

interface MemberRow {
  child_session_id: string | null;
  child_name: string | null;
  member_status: string;
  joined_at: string | null;
  dispatch_count: number;
}

function memberRow(db: NodeSqliteDb, roomId: string, roleId: string): MemberRow {
  return db
    .prepare('SELECT child_session_id, child_name, member_status, joined_at, dispatch_count FROM room_members WHERE room_id = ? AND role_id = ?')
    .get(roomId, roleId) as MemberRow;
}

interface MessageRow {
  seq: number;
  kind: string;
  author_name: string;
  content: string;
  meta: string | null;
}

function messages(db: NodeSqliteDb, roomId: string): MessageRow[] {
  return db
    .prepare('SELECT seq, kind, author_name, content, meta FROM room_messages WHERE room_id = ? ORDER BY seq ASC')
    .all(roomId) as MessageRow[];
}

describe('派发矩阵：拉起（not_started）', () => {
  it('拉起：child 落库（id/name/running/count+1/joined_at）+ system 已入群 + lead 定向气泡 + 回执形状', async () => {
    const db = openMemoryDb();
    const { roomId, devRoleId } = await seedRoom(db);
    const subagents = fakeSubagents();
    const signal = new AbortController().signal;
    const parent = { id: roomId };

    const result = await dispatchToMember(db, { sessionId: roomId, role: 'Dev', task: '写个模块', context: '背景材料', parent, signal }, depsOf(subagents));

    // startActivation 请求形状（§7.1）
    expect(subagents.starts).toHaveLength(1);
    const spec = subagents.starts[0]!;
    expect(spec.provider).toBe('spawn');
    expect(spec.label).toBe('写代码'); // 角色描述作 label
    expect(spec.name).toBe('dev'); // slug
    expect(spec.delivery).toBe('parent');
    expect(spec.parent).toBe(parent);
    expect(spec.signal).toBe(signal);
    const promptText = spec.prompt[0]!;
    expect(promptText.type).toBe('text');
    expect(promptText.text).toContain('[TeamAgents 成员章程 · Host 注入]');
    expect(promptText.text).toContain('[Lead 派发的任务]\n写个模块');
    expect(promptText.text).toContain('[补充上下文]\n背景材料');

    // 成员行落库
    const row = memberRow(db, roomId, devRoleId);
    expect(row).toMatchObject({ child_session_id: 'child-1', child_name: 'dev', member_status: 'running', dispatch_count: 1 });
    expect(row.joined_at).not.toBeNull();

    // 群消息：enable system + 已入群 system + lead 定向气泡
    expect(messages(db, roomId).map((m) => [m.kind, m.author_name, m.content])).toEqual([
      ['system', 'TeamAgents', '群聊已开启，共 2 名成员'],
      ['system', 'TeamAgents', 'Dev 已入群'],
      ['lead', 'Lead', '@Dev 写个模块'],
    ]);
    expect(JSON.parse(messages(db, roomId)[2]!.meta!)).toEqual({ to_role: 'Dev' });

    // 回执契约（§10）
    expect(result).toEqual({ ok: true, member: { name: 'Dev', status: 'running', childSessionId: 'child-1' }, seq: 3 });
    db.close();
  });

  it('角色名不区分大小写解析名册快照名', async () => {
    const db = openMemoryDb();
    const { roomId } = await seedRoom(db);
    const subagents = fakeSubagents();
    const result = await dispatch(db, roomId, subagents, { role: 'aRcHiTeCt', task: '审一下' });
    expect(result.member.name).toBe('Architect');
    db.close();
  });

  it('角色快照全空模型字段 → startActivation 不带 agentOptions（继承 Lead 路由）', async () => {
    const db = openMemoryDb();
    const { roomId } = await seedRoom(db);
    const subagents = fakeSubagents();
    await dispatch(db, roomId, subagents);
    expect('agentOptions' in subagents.starts[0]!).toBe(false);
    db.close();
  });

  it('快照带路由+强度 → agentOptions 原样注入（确定性注入，§2 原则 5）', async () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const routed = createRole(db, { name: 'Routed', description: 'd', provider: 'deepseek', model: 'deepseek-chat', reasoningEffort: 'high' }, gen);
    await enableRoom(db, { sessionId: 'room-2', roleIds: [routed.id] }, ALWAYS);
    const subagents = fakeSubagents();
    await dispatchToMember(db, { sessionId: 'room-2', role: 'Routed', task: 't', parent: {} }, depsOf(subagents));
    expect((subagents.starts[0] as { agentOptions?: AgentOptionsLike }).agentOptions).toEqual({
      provider: 'deepseek',
      model: 'deepseek-chat',
      reasoningEffort: 'high',
    });
    db.close();
  });

  it('快照半配置（provider 有 model 空）→ 三段式 model-config，不拉起', async () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const half = createRole(db, { name: 'Half', description: 'd', provider: 'deepseek' }, gen);
    await enableRoom(db, { sessionId: 'room-3', roleIds: [half.id] }, ALWAYS);
    const subagents = fakeSubagents();
    await expectDispatchError(
      dispatchToMember(db, { sessionId: 'room-3', role: 'Half', task: 't', parent: {} }, depsOf(subagents)),
      'model-config',
      '不完整',
      'provider',
    );
    expect(subagents.starts).toHaveLength(0);
    expect(memberRow(db, 'room-3', half.id).member_status).toBe('not_started');
    db.close();
  });
});

describe('派发矩阵：复用（idle）', () => {
  it('复用：subagents.prompt queue 形状（requestId/childSessionId/delivery/content 头）+ running/count+1 + 定向气泡（无新 system）', async () => {
    const db = openMemoryDb();
    const { roomId, devRoleId } = await seedRoom(db);
    db.prepare("UPDATE room_members SET child_session_id = 'child-9', child_name = 'dev', member_status = 'idle', dispatch_count = 3, joined_at = '2026-12-01T00:00:00.0001Z' WHERE room_id = ? AND role_id = ?").run(roomId, devRoleId);
    const subagents = fakeSubagents();
    const signal = new AbortController().signal;

    const result = await dispatchToMember(db, { sessionId: roomId, role: 'Dev', task: '继续写', parent: {} , signal }, depsOf(subagents));

    expect(subagents.starts).toHaveLength(0); // 不拉起
    expect(subagents.prompts).toHaveLength(1);
    const { request, signal: usedSignal } = subagents.prompts[0]!;
    expect(request.requestId).toMatch(/^req-\d+$/); // 调用方铸造的幂等身份
    expect(request.childSessionId).toBe('child-9');
    expect(request.delivery).toBe('queue');
    expect(request.content).toEqual([{ type: 'text', text: '[群聊] 手选角色阵容 · Lead @你：继续写' }]);
    expect(usedSignal).toBe(signal);

    const row = memberRow(db, roomId, devRoleId);
    expect(row).toMatchObject({ child_session_id: 'child-9', member_status: 'running', dispatch_count: 4 });
    expect(row.joined_at).toBe('2026-12-01T00:00:00.0001Z'); // 复用不动入群时间
    const rows = messages(db, roomId);
    expect(rows).toHaveLength(2); // enable system + lead 气泡（无「已入群」）
    expect(rows[1]).toMatchObject({ kind: 'lead', author_name: 'Lead', content: '@Dev 继续写' });
    expect(JSON.parse(rows[1]!.meta!)).toEqual({ to_role: 'Dev' });
    expect(result).toEqual({ ok: true, member: { name: 'Dev', status: 'running', childSessionId: 'child-9' }, seq: 2 });
    db.close();
  });

  it('复用正文带可选补充上下文段', async () => {
    const db = openMemoryDb();
    const { roomId, devRoleId } = await seedRoom(db);
    db.prepare("UPDATE room_members SET child_session_id = 'child-9', member_status = 'idle' WHERE room_id = ? AND role_id = ?").run(roomId, devRoleId);
    const subagents = fakeSubagents();
    await dispatch(db, roomId, subagents, { task: '继续写', context: '背景材料' });
    expect(subagents.prompts[0]!.request.content[0]!.text).toBe('[群聊] 手选角色阵容 · Lead @你：继续写\n\n[补充上下文]\n背景材料');
    db.close();
  });

  it('error 态成员（子会话仍在）→ 复用通道（可重试→running，§4.3）', async () => {
    const db = openMemoryDb();
    const { roomId, devRoleId } = await seedRoom(db);
    db.prepare("UPDATE room_members SET child_session_id = 'child-9', member_status = 'error' WHERE room_id = ? AND role_id = ?").run(roomId, devRoleId);
    const subagents = fakeSubagents();
    const result = await dispatch(db, roomId, subagents);
    expect(subagents.prompts).toHaveLength(1);
    expect(result.member.childSessionId).toBe('child-9');
    expect(memberRow(db, roomId, devRoleId).member_status).toBe('running');
    db.close();
  });

  it('投递失败 → 三段式 subagent-failed，成员行不动（不误置 running）；自愈指引不依赖 disable 硬路', async () => {
    const db = openMemoryDb();
    const { roomId, devRoleId } = await seedRoom(db);
    db.prepare("UPDATE room_members SET child_session_id = 'child-9', member_status = 'idle' WHERE room_id = ? AND role_id = ?").run(roomId, devRoleId);
    const subagents = fakeSubagents();
    subagents.failPromptWith = Object.assign(new Error('cold resume unavailable'), { code: 'subagent/delivery-unavailable' });
    const error = await expectDispatchError(
      dispatch(db, roomId, subagents),
      'subagent-failed',
      '投递任务失败',
      'delivery-unavailable',
      '@ 该成员', // M3-1 审查 Minor#21：可行动逃生口（@ 重拉 / 「已结束」后重派）
      '未锁定', // disable 仅在未锁定时可用（锁定房间 disable 会 400，不能当唯一指引）
    );
    expect(error.hint).not.toContain('先 POST'); // 旧死路指引已移除
    const row = memberRow(db, roomId, devRoleId);
    expect(row).toMatchObject({ member_status: 'idle', dispatch_count: 0 });
    expect(messages(db, roomId)).toHaveLength(1); // 无气泡
    db.close();
  });
});

describe('派发矩阵：拒绝与限值', () => {
  it('running → 三段式 member-running（当前正在执行任务；等待完成通知或稍后重试）', async () => {
    const db = openMemoryDb();
    const { roomId, devRoleId } = await seedRoom(db);
    db.prepare("UPDATE room_members SET child_session_id = 'child-1', member_status = 'running' WHERE room_id = ? AND role_id = ?").run(roomId, devRoleId);
    const subagents = fakeSubagents();
    const error = await expectDispatchError(dispatch(db, roomId, subagents), 'member-running', '正在执行任务', '等待', '名册');
    expect(error.state).toContain('Dev（工作中）'); // M24 / D80 中文状态标签
    expect(error.state).toContain('Architect（未激活）');
    expect(subagents.starts).toHaveLength(0);
    db.close();
  });

  it('名册未命中 → 三段式 member-not-found（state 列出名册）', async () => {
    const db = openMemoryDb();
    const { roomId } = await seedRoom(db);
    const subagents = fakeSubagents();
    const error = await expectDispatchError(dispatch(db, roomId, subagents, { role: 'Nobody' }), 'member-not-found', '名册里没有角色', 'roster');
    expect(error.state).toContain('Dev');
    expect(error.state).toContain('Architect');
    expect(error.state).toContain('Dev（未激活）'); // M24 / D80 中文状态标签
    expect(error.state).toContain('Architect（未激活）');
    db.close();
  });

  it('state 段中文状态标签：idle=空闲 / error=出错 / ended(resident)=已结束', async () => {
    const db = openMemoryDb();
    const { roomId, devRoleId, archRoleId } = await seedRoom(db);
    db.prepare("UPDATE room_members SET child_session_id = 'child-dev', member_status = 'idle' WHERE room_id = ? AND role_id = ?").run(roomId, devRoleId);
    db.prepare("UPDATE room_members SET child_session_id = 'child-arch', member_status = 'error' WHERE room_id = ? AND role_id = ?").run(roomId, archRoleId);
    const first = await expectDispatchError(dispatch(db, roomId, fakeSubagents(), { role: 'Nobody' }), 'member-not-found');
    expect(first.state).toContain('Dev（空闲）');
    expect(first.state).toContain('Architect（出错）');

    db.prepare("UPDATE room_members SET member_status = 'ended' WHERE room_id = ? AND role_id = ?").run(roomId, archRoleId);
    const second = await expectDispatchError(dispatch(db, roomId, fakeSubagents(), { role: 'Nobody' }), 'member-not-found');
    expect(second.state).toContain('Architect（已结束）'); // 常驻成员的 ended
    db.close();
  });

  it('未开启房间 → RoomError room-not-enabled', async () => {
    const db = openMemoryDb();
    const subagents = fakeSubagents();
    await expect(
      dispatchToMember(db, { sessionId: 'room-none', role: 'Dev', task: 't', parent: {} }, depsOf(subagents)),
    ).rejects.toBeInstanceOf(RoomError);
    db.close();
  });

  it('ACTIVATION_LIMIT_REACHED → 三段式 subagent-limit（§19.5 容量口径：并发 activation，空闲成员不占槽）', async () => {
    const db = openMemoryDb();
    const { roomId, devRoleId } = await seedRoom(db);
    const subagents = fakeSubagents();
    subagents.failStartWith = Object.assign(new Error('subagent limit reached (active child limit: 8)'), { code: 'ACTIVATION_LIMIT_REACHED' });
    subagents.failStartTimes = 99;
    const error = await expectDispatchError(
      dispatch(db, roomId, subagents),
      'subagent-limit',
      '容量已满',
      'maxActiveSubagents',
      '空闲成员不占槽', // D33/§19.5 强制口径：容量池 = 并发 activation，空闲成员回合结束即释放
      '分批派发',
    );
    // 旧口径（错误模型 + 无效逃生口）不得回退
    expect(error.hint).not.toContain('常驻即占槽');
    expect(error.hint).not.toContain('停用未用成员');
    expect(memberRow(db, roomId, devRoleId).member_status).toBe('not_started'); // 未误置
    db.close();
  });

  it('SubagentDepthError → 三段式 subagent-limit（深度口径）', async () => {
    const db = openMemoryDb();
    const { roomId } = await seedRoom(db);
    const subagents = fakeSubagents();
    const depth = new Error('subagent depth 2 exceeds maxDepth 1');
    depth.name = 'SubagentDepthError';
    subagents.failStartWith = depth;
    subagents.failStartTimes = 99;
    await expectDispatchError(dispatch(db, roomId, subagents), 'subagent-limit', '深度超限', 'maxDepth');
    db.close();
  });

  it('任务正文/上下文校验 → 三段式 task-invalid', async () => {
    const db = openMemoryDb();
    const { roomId } = await seedRoom(db);
    const subagents = fakeSubagents();
    await expectDispatchError(dispatch(db, roomId, subagents, { task: '   ' }), 'task-invalid', 'task');
    await expectDispatchError(dispatch(db, roomId, subagents, { context: 42 }), 'task-invalid', 'context');
    expect(subagents.starts).toHaveLength(0);
    db.close();
  });
});

describe('派发矩阵：ended 重拉与撞名', () => {
  it('ended → 重拉新 childId 覆盖（joined_at 保留、旧投影历史不动）', async () => {
    const db = openMemoryDb();
    const { roomId, devRoleId } = await seedRoom(db);
    db.prepare("UPDATE room_members SET child_session_id = 'child-old', child_name = 'dev', member_status = 'ended', dispatch_count = 5, joined_at = '2026-12-01T00:00:00.0001Z' WHERE room_id = ? AND role_id = ?").run(roomId, devRoleId);
    const subagents = fakeSubagents();
    const result = await dispatch(db, roomId, subagents, { task: '再来一次' });

    expect(subagents.starts).toHaveLength(1); // 重拉（不复用旧 child）
    expect(subagents.starts[0]!.name).toBe('dev-2'); // 旧 child_name 'dev' 仍在父 catalog → 新 slug -2
    const row = memberRow(db, roomId, devRoleId);
    expect(row).toMatchObject({ child_session_id: 'child-1', child_name: 'dev-2', member_status: 'running', dispatch_count: 6 });
    expect(row.joined_at).toBe('2026-12-01T00:00:00.0001Z'); // 入群时间保留
    expect(result.member.childSessionId).toBe('child-1'); // 新 childId
    db.close();
  });

  it('DUPLICATE_AGENT_NAME（名册外同名子代理）→ 插件侧 -2 重试成功', async () => {
    const db = openMemoryDb();
    const { roomId } = await seedRoom(db);
    const subagents = fakeSubagents();
    subagents.failStartWith = Object.assign(new Error('agent name "dev" is already used'), { code: 'DUPLICATE_AGENT_NAME' });
    subagents.failStartTimes = 1; // 第一次撞名，第二次成功
    const result = await dispatch(db, roomId, subagents);

    expect(subagents.starts.map((spec) => spec.name)).toEqual(['dev', 'dev-2']); // 撞名 -2 归一
    expect(result.member.childSessionId).toBe('child-2');
    db.close();
  });

  it('DUPLICATE_AGENT_NAME 反复撞（重试耗尽）→ 三段式 name-conflict', async () => {
    const db = openMemoryDb();
    const { roomId } = await seedRoom(db);
    const subagents = fakeSubagents();
    subagents.failStartWith = Object.assign(new Error('agent name "dev-2" is already used'), { code: 'DUPLICATE_AGENT_NAME' });
    subagents.failStartTimes = 99;
    await expectDispatchError(dispatch(db, roomId, subagents), 'name-conflict', '撞名');
    db.close();
  });

  // M21 / D77：名册里的 child_name 每成员只保留最新一个；reset_team 会全部清空。宿主的
  // subagent catalog 是持久的——重置后旧名仍在。只按名册判重会让 slug 从 dev/member-1
  // 重来，连续撞名 5 次后硬失败（真实房间实测：catalog 里已有 member-1…member-8）。
  it('M21：宿主 catalog 的历史同名子代理并入撞名域，首次分配即避开', async () => {
    const db = openMemoryDb();
    const { roomId } = await seedRoom(db);
    const subagents = fakeSubagents();
    subagents.catalog = ['dev', 'dev-2', 'dev-3', 'dev-4', 'dev-5'].map((name) => ({ kind: 'child', name }));
    const result = await dispatch(db, roomId, subagents);

    expect(subagents.listCalls).toBe(1);
    expect(subagents.starts).toHaveLength(1);
    expect(subagents.starts[0]!.name).toBe('dev-6'); // 跳过 catalog 里全部历史名，不靠撞名重试
    expect(result.member.childSessionId).toBe('child-1');
    db.close();
  });

  it('M21：catalog 里有 diagnostic 行/无名行 → 只取 child.name，不误判', async () => {
    const db = openMemoryDb();
    const { roomId } = await seedRoom(db);
    const subagents = fakeSubagents();
    subagents.catalog = [
      { kind: 'diagnostic', id: 'broken' },
      { kind: 'child', id: 'c1' }, // 无名（外部子代理）
      { kind: 'child', id: 'c2', name: 'dev' },
    ];
    await dispatch(db, roomId, subagents);
    expect(subagents.starts[0]!.name).toBe('dev-2');
    db.close();
  });

  it('M21：catalog 列举失败 → 退回名册口径，派发照常成功', async () => {
    const db = openMemoryDb();
    const { roomId } = await seedRoom(db);
    const subagents = fakeSubagents();
    subagents.failListWith = new Error('sessionQuery unavailable');
    const result = await dispatch(db, roomId, subagents);

    expect(result.ok).toBe(true);
    expect(subagents.starts[0]!.name).toBe('dev'); // 名册无历史名 → 基础名
    db.close();
  });
});

describe('模型路由预检（llm 可用时，agentOptions 组装前）', () => {
  it('预检失败 → 三段式 model-preflight，不拉起', async () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const routed = createRole(db, { name: 'Routed', description: 'd', provider: 'p', model: 'm', reasoningEffort: 'high' }, gen);
    await enableRoom(db, { sessionId: 'room-p', roleIds: [routed.id] }, ALWAYS);
    const subagents = fakeSubagents();
    const llm = {
      resolveCallConfig: async () => {
        throw Object.assign(new Error('provider "p" model "m" does not support reasoning effort "high"'), { code: 'UNSUPPORTED_REASONING_EFFORT' });
      },
    };
    await expectDispatchError(
      dispatchToMember(db, { sessionId: 'room-p', role: 'Routed', task: 't', parent: {} }, depsOf(subagents, { llm })),
      'model-preflight',
      '预检失败',
      'reasoning effort',
    );
    expect(subagents.starts).toHaveLength(0);
    db.close();
  });

  it('预检通过 → 拉起；config = 快照路由 + 强度', async () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const routed = createRole(db, { name: 'Routed', description: 'd', provider: 'p', model: 'm', reasoningEffort: 'low' }, gen);
    await enableRoom(db, { sessionId: 'room-p2', roleIds: [routed.id] }, ALWAYS);
    const subagents = fakeSubagents();
    const seen: unknown[] = [];
    const llm = { resolveCallConfig: async (config: unknown) => (seen.push(config), {}) };
    await dispatchToMember(db, { sessionId: 'room-p2', role: 'Routed', task: 't', parent: {} }, depsOf(subagents, { llm }));
    expect(seen).toEqual([{ provider: 'p', model: 'm', reasoningEffort: 'low' }]);
    expect(subagents.starts).toHaveLength(1);
    db.close();
  });

  it('effort-only 快照：预检挂靠 Lead 当前路由（parentRoute）；读不到路由则跳过预检', async () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const effortOnly = createRole(db, { name: 'Eff', description: 'd', reasoningEffort: 'low' }, gen);
    await enableRoom(db, { sessionId: 'room-e', roleIds: [effortOnly.id] }, ALWAYS);

    // parentRoute 提供路由 → 预检 config 用父路由 + 快照强度
    const seen: unknown[] = [];
    const llm = { resolveCallConfig: async (config: unknown) => (seen.push(config), {}) };
    const subagents1 = fakeSubagents();
    await dispatchToMember(
      db,
      { sessionId: 'room-e', role: 'Eff', task: 't', parent: { options: { provider: 'pp', model: 'mm' } } },
      depsOf(subagents1, { llm, parentRoute: (parent) => (parent as { options?: { provider?: string; model?: string } }).options }),
    );
    expect(seen).toEqual([{ provider: 'pp', model: 'mm', reasoningEffort: 'low' }]);

    // parentRoute 读不到 → 跳过预检（llm 不被调），拉起照常（继承语义由宿主合并保证）
    const subagents2 = fakeSubagents();
    const llm2 = { resolveCallConfig: async () => { throw new Error('不应被调用'); } };
    // 复位成员（上一次派发已置 running）后再派
    db.prepare("UPDATE room_members SET member_status = 'not_started', child_session_id = NULL WHERE room_id = 'room-e'").run();
    await dispatchToMember(db, { sessionId: 'room-e', role: 'Eff', task: 't', parent: {} }, depsOf(subagents2, { llm: llm2, parentRoute: () => undefined }));
    expect(subagents2.starts).toHaveLength(1);
    expect((subagents2.starts[0] as { agentOptions?: AgentOptionsLike }).agentOptions).toEqual({ reasoningEffort: 'low' });
    db.close();
  });

  it('llm 缺省（服务不可用）→ 跳过预检直接拉起', async () => {
    const db = openMemoryDb();
    const gen = makeIdGen();
    const routed = createRole(db, { name: 'Routed', description: 'd', provider: 'p', model: 'm' }, gen);
    await enableRoom(db, { sessionId: 'room-n', roleIds: [routed.id] }, ALWAYS);
    const subagents = fakeSubagents();
    await dispatchToMember(db, { sessionId: 'room-n', role: 'Routed', task: 't', parent: {} }, depsOf(subagents));
    expect(subagents.starts).toHaveLength(1);
    db.close();
  });
});

describe('childSlug（子代理名 slug，§7.1）', () => {
  it('合法名直通（小写化）', () => {
    expect(childSlug('Dev', [])).toBe('dev');
    expect(childSlug('Architect', ['dev'])).toBe('architect');
  });

  it('中文转 -（归一后合法即用；首字符非法则整体 member-n）', () => {
    expect(childSlug('Dev王', [])).toBe('dev-');
    expect(childSlug('王三', [])).toBe('member-1'); // 全中文 → 首字符非字母
    expect(childSlug('王三', ['member-1'])).toBe('member-2');
  });

  it('撞名 → -2/-3 后缀（截断保 32 上限）', () => {
    expect(childSlug('Dev', ['dev'])).toBe('dev-2');
    expect(childSlug('Dev', ['dev', 'dev-2'])).toBe('dev-3');
    const long = 'd' + 'x'.repeat(40); // 41 字符 → 截 32
    const base = childSlug(long, []);
    expect(base).toHaveLength(32);
    expect(childSlug(long, [base])).toBe(`${base.slice(0, 30)}-2`);
  });

  it('空名 → member-n；归一为 lead → member-n（≠lead 校验）', () => {
    expect(childSlug('', [])).toBe('member-1');
    expect(childSlug('Lead', [])).toBe('member-1');
    expect(childSlug('LEAD', ['member-1'])).toBe('member-2');
  });

  it('超长名截断到 32（宿主 NAME_PATTERN 上限）', () => {
    expect(childSlug('d' + 'x'.repeat(40), [])).toBe('d' + 'x'.repeat(31));
  });
});

// ---- M26 / D83：开发循环派发闸门（flow 启用时；纯函数矩阵在 loop.test.ts） ----------------
describe('流程派发闸门（M26 / D83）', () => {
  /** 流程房间：FlowDev 是流程角色（task），FlowArch task 但不在流程里，FlowPlanner 常驻 */
  async function seedFlowRoom(db: NodeSqliteDb): Promise<{ roomId: string }> {
    const gen = makeIdGen();
    const dev = createRole(db, { name: 'FlowGateDev', description: '写代码' }, gen);
    const arch = createRole(db, { name: 'FlowGateArch', description: '把关' }, gen);
    const planner = createRole(db, { name: 'FlowGatePlanner', description: '审方案' }, gen);
    const team = createTeam(
      db,
      {
        name: '闸门组',
        flowTemplate: { roles: ['FlowGateDev'], requireReview: false },
        members: [
          { roleId: dev.id, lifecycle: 'task' },
          { roleId: arch.id, lifecycle: 'task' },
          { roleId: planner.id, lifecycle: 'resident' },
        ],
      },
      gen,
    );
    await enableRoom(db, { sessionId: 'room-flow', teamId: team.id }, ALWAYS);
    return { roomId: 'room-flow' };
  }

  it('循环外派流程角色 → flow-locked 三段式（不拉起）；循环内放行；task 非流程角色拒；常驻放行', async () => {
    const db = openMemoryDb();
    try {
      const subagents = fakeSubagents();
      const { roomId } = await seedFlowRoom(db);

      const locked = await expectDispatchError(
        dispatch(db, roomId, subagents, { role: 'FlowGateDev', task: '写代码' }),
        'flow-locked',
        '流程角色',
        'teamagents_loop action:start',
        '未激活',
      );
      expect(locked.summary).toContain('没有进行中的循环');
      // 拒绝的派发零副作用：没有 startActivation、成员行仍 not_started
      expect(subagents.starts).toHaveLength(0);
      expect(
        db.prepare('SELECT member_status, dispatch_count FROM room_members WHERE room_id = ? AND snapshot LIKE ?').get(roomId, '%FlowGateDev%'),
      ).toEqual({ member_status: 'not_started', dispatch_count: 0 });

      // 常驻角色不受循环边界约束（即便不在流程角色集合里）
      const planner = await dispatch(db, roomId, subagents, { role: 'FlowGatePlanner', task: '审方案' });
      expect(planner).toMatchObject({ ok: true, member: { name: 'FlowGatePlanner', status: 'running' } });

      // 非流程的 task 角色：循环外也拒（避免绕过流程）
      await expectDispatchError(dispatch(db, roomId, subagents, { role: 'FlowGateArch', task: '把关' }), 'flow-locked', '既不是流程角色');

      // 进入循环后流程角色放行（顺序由 Lead 决定，闸门只看集合与循环状态）
      startLoop(db, { roomId, task: 'T1', gen: makeIdGen() });
      const allowed = await dispatch(db, roomId, subagents, { role: 'FlowGateDev', task: '写代码' });
      expect(allowed).toMatchObject({ ok: true, member: { name: 'FlowGateDev', status: 'running' } });
      // 循环内非流程 task 角色仍然拒（闸门口径不随循环状态放宽）
      await expectDispatchError(dispatch(db, roomId, subagents, { role: 'FlowGateArch', task: '把关' }), 'flow-locked');
    } finally {
      db.close();
    }
  });
});
