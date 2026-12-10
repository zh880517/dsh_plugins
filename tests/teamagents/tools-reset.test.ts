// 团队重置守门（v1.14 / M28：reset_team = 成员全量重置，与会话策略无关）：
// 已激活成员 → child 置空 + member_status=reset；在跑先 interrupt；not_started 不动；
// 中断通道缺失/抛错 → 400 三段式且簿记未改动；重复调用幂等；名册/历史/派发计数保留。
import { describe, expect, it } from 'vitest';
import { createRole, createTeam, migrateSchema, type IdGen } from '../../plugins/teamagents/src/db.js';
import type {
  SubagentActivationLike,
  SubagentPromptRequestLike,
  SubagentStartSpec,
  SubagentsService,
} from '../../plugins/teamagents/src/dispatch.js';
import { enableRoom, loadDispatchRoom, RoomError } from '../../plugins/teamagents/src/rooms.js';
import { NodeSqliteDb } from '../../plugins/teamagents/src/sqlite.js';
import { registerLeadTools, type LeadToolsDeps } from '../../plugins/teamagents/src/tools.js';

interface RegisteredTool {
  name: string;
  execute: (args: unknown, exec: unknown) => Promise<unknown>;
  when: (context: { agent?: { id?: unknown } }) => boolean;
}

interface FakeSubagents extends SubagentsService {
  starts: SubagentStartSpec[];
  prompts: SubagentPromptRequestLike[];
  interrupts: Array<{ targetSessionId: string; authority: unknown }>;
}

function fakeSubagents(options: { interruptError?: Error } = {}): FakeSubagents {
  const fake: FakeSubagents = {
    starts: [],
    prompts: [],
    interrupts: [],
    async startActivation(spec: SubagentStartSpec): Promise<SubagentActivationLike> {
      fake.starts.push(spec);
      return { childId: `child-${fake.starts.length}`, name: spec.name ?? 'child' };
    },
    async prompt(request: SubagentPromptRequestLike): Promise<{ messageId?: unknown }> {
      fake.prompts.push(request);
      return { messageId: 'mp' };
    },
    interrupt(targetSessionId: string, authority: { kind: 'user' }): void {
      // P0 回归闸门：只经 this 访问记录——宿主实现读 this.manager，依赖方法调用绑定 this。
      this.interrupts.push({ targetSessionId, authority });
      if (options.interruptError !== undefined) throw options.interruptError;
    },
  };
  return fake;
}

function makeGen(): IdGen {
  let n = 0;
  return {
    roleId: () => `role-${++n}`,
    teamId: () => `team-${++n}`,
    now: () => new Date(Date.UTC(2026, 0, 1, 0, 0, n++)).toISOString(),
  };
}

function mountTools(deps: LeadToolsDeps): { tools: RegisteredTool[]; dispose: () => void } {
  const tools: RegisteredTool[] = [];
  const ctx = {
    tools: {
      register(definition: Omit<RegisteredTool, 'when'>, registration: { when: RegisteredTool['when'] }) {
        tools.push({ ...definition, when: registration.when });
        return () => {};
      },
    },
  };
  return { tools, dispose: registerLeadTools(ctx as never, deps) };
}

const ROOM = 'session-lead';

interface Harness {
  db: NodeSqliteDb;
  gen: IdGen;
  subagents: FakeSubagents;
  tools: RegisteredTool[];
  roleIds: Record<string, string>;
  dispose: () => void;
}

async function setup(options: { interrupt?: boolean; interruptError?: Error } = {}): Promise<Harness> {
  const db = new NodeSqliteDb(':memory:');
  migrateSchema(db);
  const gen = makeGen();
  const roleIds: Record<string, string> = {};
  const ids: string[] = [];
  for (const name of ['Publisher', 'Dev', 'Ops'] as const) {
    const role = createRole(db, { name, description: `${name} 成员` }, gen);
    roleIds[name] = role.id;
    ids.push(role.id);
  }
  const team = createTeam(db, { name: '重置矩阵组', roleIds: ids }, gen);
  await enableRoom(
    db,
    { sessionId: ROOM, teamId: team.id },
    { sessionCheck: async () => ({ exists: true, blank: true }), gen },
  );
  const subagents = fakeSubagents({ interruptError: options.interruptError });
  if (options.interrupt === false) delete (subagents as { interrupt?: unknown }).interrupt;
  let req = 0;
  const deps: LeadToolsDeps = {
    openDb: () => db,
    gen,
    subagents,
    requestId: () => `req-${++req}`,
  };
  const mounted = mountTools(deps);
  return { db, gen, subagents, tools: mounted.tools, roleIds, dispose: mounted.dispose };
}

function toolOf(h: Harness, name: string): RegisteredTool {
  const tool = h.tools.find((entry) => entry.name === name);
  if (tool === undefined) throw new Error(`工具 ${name} 未注册`);
  return tool;
}

const EXEC = { agent: { id: ROOM } };

async function expectResetError(promise: Promise<unknown>, _code: string, ...phrases: string[]): Promise<Error> {
  const error = await promise.then(
    () => new Error('应当抛错'),
    (e: unknown) => e as Error,
  );
  expect(error.message).not.toBe('应当抛错');
  expect(error.message.split('\n')).toHaveLength(3);
  for (const phrase of phrases) expect(error.message).toContain(phrase);
  return error;
}

function setMember(h: Harness, name: string, status: string, child: string | null, dispatchCount: number, writeScopes = '[]'): void {
  h.db
    .prepare(
      'UPDATE room_members SET child_session_id = ?, child_name = ?, member_status = ?, dispatch_count = ?, write_scopes = ? WHERE room_id = ? AND role_id = ?',
    )
    .run(child, child === null ? null : name.toLowerCase(), status, dispatchCount, writeScopes, ROOM, h.roleIds[name]!);
}

function memberRow(h: Harness, name: string): { child_session_id: string | null; child_name: string | null; member_status: string; dispatch_count: number; write_scopes: string } {
  return h.db
    .prepare('SELECT child_session_id, child_name, member_status, dispatch_count, write_scopes FROM room_members WHERE room_id = ? AND role_id = ?')
    .get(ROOM, h.roleIds[name]!) as { child_session_id: string | null; child_name: string | null; member_status: string; dispatch_count: number; write_scopes: string };
}

function systemContents(h: Harness, roomId = ROOM): string[] {
  return (
    h.db.prepare("SELECT content FROM room_messages WHERE room_id = ? AND kind = 'system' ORDER BY seq ASC").all(roomId) as Array<{
      content: string;
    }>
  ).map((row) => row.content);
}

/** Dev=idle / Ops=running / Publisher=not_started；Dev/Ops 带旧写域声明与派发计数 */
function seedStates(h: Harness): void {
  setMember(h, 'Dev', 'idle', 'child-dev', 3, '["src"]');
  setMember(h, 'Ops', 'running', 'child-ops', 5, '["plugins/a"]');
}

describe('teamagents_reset_team（成员全量重置）', () => {
  it('已激活成员：child/child_name 清空 + 状态 reset + 计数归零 + 写域清空；running 先 interrupt；not_started 不动', async () => {
    const h = await setup();
    seedStates(h);
    const result = (await toolOf(h, 'teamagents_reset_team').execute({}, EXEC)) as {
      ok: boolean;
      cleared: number;
      interrupted: number;
      systemSeq: number;
    };
    expect(result).toMatchObject({ ok: true, cleared: 2, interrupted: 1 });
    expect(typeof result.systemSeq).toBe('number');
    expect(memberRow(h, 'Dev')).toEqual({
      child_session_id: null,
      child_name: null,
      member_status: 'reset',
      dispatch_count: 0,
      write_scopes: '[]',
    });
    expect(memberRow(h, 'Ops')).toEqual({
      child_session_id: null,
      child_name: null,
      member_status: 'reset',
      dispatch_count: 0,
      write_scopes: '[]',
    });
    // 从未激活：保持「未激活」不动
    expect(memberRow(h, 'Publisher')).toEqual({
      child_session_id: null,
      child_name: null,
      member_status: 'not_started',
      dispatch_count: 0,
      write_scopes: '[]',
    });
    expect(h.subagents.interrupts).toEqual([{ targetSessionId: 'child-ops', authority: { kind: 'user' } }]);
    expect(systemContents(h).at(-1)).toBe('本轮结束：2 名成员已重置（1 个在跑已中断），下一轮 @/派发将拉起全新子代理');
    h.dispose();
  });

  it('重复 reset 仍安全（幂等：无在跑可中断、状态保持 reset）', async () => {
    const h = await setup();
    seedStates(h);
    await toolOf(h, 'teamagents_reset_team').execute({}, EXEC);
    const second = (await toolOf(h, 'teamagents_reset_team').execute({}, EXEC)) as { cleared: number; interrupted: number };
    expect(second).toMatchObject({ ok: true, cleared: 2, interrupted: 0 });
    expect(h.subagents.interrupts).toHaveLength(1);
    expect(memberRow(h, 'Ops')).toMatchObject({ member_status: 'reset' });
    h.dispose();
  });

  it('宿主中断通道缺失且存在在跑成员 → 400 三段式，簿记未改动', async () => {
    const h = await setup({ interrupt: false });
    seedStates(h);
    await expectResetError(toolOf(h, 'teamagents_reset_team').execute({}, EXEC), 'interrupt-unavailable', '中断通道不可用');
    expect(memberRow(h, 'Ops')).toMatchObject({ member_status: 'running', child_session_id: 'child-ops' });
    expect(memberRow(h, 'Dev')).toMatchObject({ member_status: 'idle', dispatch_count: 3 });
    h.dispose();
  });

  it('interrupt 抛错 → 400 三段式（interrupt-failed），簿记未改动', async () => {
    const h = await setup({ interruptError: new Error('中断通道炸了') });
    seedStates(h);
    await expectResetError(toolOf(h, 'teamagents_reset_team').execute({}, EXEC), 'interrupt-failed', '中断在跑成员', '中断通道炸了');
    expect(memberRow(h, 'Ops')).toMatchObject({ member_status: 'running', child_session_id: 'child-ops' });
    expect(memberRow(h, 'Dev')).toMatchObject({ member_status: 'idle' });
    h.dispose();
  });

  it('全是 not_started 的房间：cleared=0、不中断、播报仍落', async () => {
    const h = await setup();
    const result = (await toolOf(h, 'teamagents_reset_team').execute({}, EXEC)) as { cleared: number; interrupted: number };
    expect(result).toMatchObject({ ok: true, cleared: 0, interrupted: 0 });
    expect(h.subagents.interrupts).toHaveLength(0);
    expect(systemContents(h).at(-1)).toContain('0 名成员已重置');
    h.dispose();
  });

  it('名册 / 群聊历史保留，房间仍可用（reset 后名册人数不变）', async () => {
    const h = await setup();
    seedStates(h);
    const before = systemContents(h).length;
    await toolOf(h, 'teamagents_reset_team').execute({}, EXEC);
    const room = loadDispatchRoom(h.db, ROOM)!;
    expect(room.members.map((member) => member.name).sort()).toEqual(['Dev', 'Ops', 'Publisher']);
    expect(systemContents(h).length).toBe(before + 1);
    setMember(h, 'Ops', 'running', 'child-new', 6);
    expect(memberRow(h, 'Ops')).toMatchObject({ member_status: 'running', child_session_id: 'child-new' });
    h.dispose();
  });

  it('非房间会话 / 无身份 → 三段式拒绝', async () => {
    const h = await setup();
    await expectResetError(toolOf(h, 'teamagents_reset_team').execute({}, { agent: { id: 'session-stranger' } }), 'room-not-enabled', '未开启');
    await expectResetError(toolOf(h, 'teamagents_reset_team').execute({}, {}), 'identity', '无法识别调用者会话');
    h.dispose();
  });

  it('when 可见性：Lead 可见、陌生会话不可见；库不可用降级不可见', async () => {
    const h = await setup();
    const tool = toolOf(h, 'teamagents_reset_team');
    expect(tool.when({ agent: { id: ROOM } })).toBe(true);
    expect(tool.when({ agent: { id: 'session-stranger' } })).toBe(false);
    const failing: LeadToolsDeps = {
      openDb: () => {
        throw new Error('db down');
      },
      gen: makeGen(),
      subagents: fakeSubagents(),
      requestId: () => 'req',
    };
    const mounted = mountTools(failing);
    expect(mounted.tools.find((entry) => entry.name === 'teamagents_reset_team')!.when({ agent: { id: ROOM } })).toBe(false);
    mounted.dispose();
    h.dispose();
  });

  it('rooms.resetTeam 服务层错误码齐备（RoomError 三段式）', async () => {
    const h = await setup({ interrupt: false });
    seedStates(h);
    try {
      const { resetTeam } = await import('../../plugins/teamagents/src/rooms.js');
      resetTeam(h.db, ROOM, { gen: h.gen, subagents: h.subagents });
      throw new Error('应当抛错');
    } catch (error) {
      expect(error).toBeInstanceOf(RoomError);
      expect((error as RoomError).code).toBe('interrupt-unavailable');
      expect((error as RoomError).hint.length).toBeGreaterThan(0);
    }
    h.dispose();
  });
});
