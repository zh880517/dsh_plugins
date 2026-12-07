// M12 / T3 团队重置（reset_team，D59；M24 / D80 语义 =「结束本轮」）守门：五态清理矩阵
// （not_started/idle/error/ended/running + interrupt）、resident 不动、child/child_name 置 NULL、
// dispatch_count 归零、pipeline running 三段式拒绝、收尾播报与计数。会话策略只能由预分组设置
// （M24 / D80 删掉 roles.lifecycle）。内存 node:sqlite + 真实数据层；subagents 给假件（记录 interrupt）。
import { describe, expect, it } from 'vitest';
import { createRole, createTeam, migrateSchema, type IdGen } from '../../plugins/teamagents/src/db.js';
import type {
  SubagentActivationLike,
  SubagentPromptRequestLike,
  SubagentStartSpec,
  SubagentsService,
} from '../../plugins/teamagents/src/dispatch.js';
import { loadPipeline } from '../../plugins/teamagents/src/pipeline-tasks.js';
import { enableRoom, loadDispatchRoom } from '../../plugins/teamagents/src/rooms.js';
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
  let n = 0;
  const fake: FakeSubagents = {
    starts: [],
    prompts: [],
    interrupts: [],
    async startActivation(spec: SubagentStartSpec): Promise<SubagentActivationLike> {
      fake.starts.push(spec);
      n += 1;
      return { childId: `child-${n}`, name: spec.name ?? `child-${n}`, messageId: `m-${n}` };
    },
    async prompt(request: SubagentPromptRequestLike): Promise<{ messageId?: unknown }> {
      fake.prompts.push(request);
      return { messageId: 'mp' };
    },
    interrupt(targetSessionId: string, authority: { kind: 'user' }): void {
      // P0 回归闸门（修复轮 3）：只经 this 访问记录——宿主 subagents.interrupt 实现读
      // this.manager，依赖方法调用绑定 this；实现若解构裸调用，这里 TypeError 使用例红。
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
      register(definition: Omit<RegisteredTool, 'when'>, options: { when: RegisteredTool['when'] }) {
        tools.push({ ...definition, when: options.when });
        return () => {};
      },
    },
  };
  return { tools, dispose: registerLeadTools(ctx as never, deps) };
}

const ROOM = 'session-lead';
/** 五态矩阵用到的 task 成员：not_started / idle / error / ended / running */
const TASK_NAMES = ['Dev', 'Review', 'Test', 'Push', 'Ops'] as const;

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
  const publisher = createRole(db, { name: 'Publisher', description: '推送部署' }, gen);
  const roleIds: Record<string, string> = { Publisher: publisher.id };
  const teamMembers: Array<{ roleId: string; lifecycle: 'resident' | 'task' }> = [{ roleId: publisher.id, lifecycle: 'resident' }];
  for (const name of TASK_NAMES) {
    const role = createRole(db, { name, description: `${name} 单任务成员` }, gen);
    roleIds[name] = role.id;
    teamMembers.push({ roleId: role.id, lifecycle: 'task' });
  }
  // 会话策略只能由预分组设置（M24 / D80：角色库已无 lifecycle）；手选 roleIds 开启 = 全员常驻
  const team = createTeam(db, { name: '重置矩阵组', members: teamMembers }, gen);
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
    leadAgentOf: (sessionId: string) => (sessionId === ROOM ? { id: sessionId } : undefined),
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

async function expectToolError(promise: Promise<unknown>, ...phrases: string[]): Promise<Error> {
  const error = await promise.then(
    () => new Error('应当抛错'),
    (e: unknown) => e as Error,
  );
  expect(error.message).not.toBe('应当抛错');
  expect(error.message.split('\n')).toHaveLength(3);
  for (const phrase of phrases) expect(error.message).toContain(phrase);
  return error;
}

function setMember(h: Harness, name: string, status: string, child: string | null, dispatchCount: number): void {
  h.db
    .prepare('UPDATE room_members SET child_session_id = ?, child_name = ?, member_status = ?, dispatch_count = ? WHERE room_id = ? AND role_id = ?')
    .run(child, child === null ? null : name.toLowerCase(), status, dispatchCount, ROOM, h.roleIds[name]!);
}

function memberRow(h: Harness, name: string): { child_session_id: string | null; child_name: string | null; member_status: string; dispatch_count: number } {
  return h.db
    .prepare('SELECT child_session_id, child_name, member_status, dispatch_count FROM room_members WHERE room_id = ? AND role_id = ?')
    .get(ROOM, h.roleIds[name]!) as { child_session_id: string | null; child_name: string | null; member_status: string; dispatch_count: number };
}

function systemContents(h: Harness, roomId = ROOM): string[] {
  return (
    h.db.prepare("SELECT content FROM room_messages WHERE room_id = ? AND kind = 'system' ORDER BY seq ASC").all(roomId) as Array<{
      content: string;
    }>
  ).map((row) => row.content);
}

/** 五态铺场：Dev=not_started / Review=idle / Test=error / Push=ended / Ops=running；Publisher=resident idle */
function seedFiveStates(h: Harness): void {
  setMember(h, 'Review', 'idle', 'child-review', 3);
  setMember(h, 'Test', 'error', 'child-test', 2);
  setMember(h, 'Push', 'ended', 'child-push', 1);
  setMember(h, 'Ops', 'running', 'child-ops', 5);
  setMember(h, 'Publisher', 'idle', 'child-pub', 7);
}

async function createPipeline(h: Harness): Promise<void> {
  await toolOf(h, 'teamagents_pipeline_create').execute(
    {
      stages: [
        { id: 'dev', role: 'Dev', kind: 'work' },
        { id: 'push', role: 'Publisher', kind: 'work' },
      ],
      tasks: [{ title: '实现登录接口' }],
    },
    EXEC,
  );
}

describe('teamagents_reset_team（D59）', () => {
  it('五态清理矩阵：全部 task 成员 child/计数归零 + not_started；running 先 interrupt；resident 一律不动', async () => {
    const h = await setup();
    seedFiveStates(h);
    const result = (await toolOf(h, 'teamagents_reset_team').execute({}, EXEC)) as {
      ok: boolean;
      cleared: number;
      interrupted: number;
      systemSeq: number;
    };
    expect(result.ok).toBe(true);
    expect(result.cleared).toBe(5);
    expect(result.interrupted).toBe(1);
    expect(typeof result.systemSeq).toBe('number');

    for (const name of TASK_NAMES) {
      expect(memberRow(h, name), name).toEqual({ child_session_id: null, child_name: null, member_status: 'not_started', dispatch_count: 0 });
    }
    // resident 成员行一字不动（D57 粘滞语义：常驻从头到尾保留）
    expect(memberRow(h, 'Publisher')).toEqual({ child_session_id: 'child-pub', child_name: 'publisher', member_status: 'idle', dispatch_count: 7 });
    // 只有 running 的那个被中断（fire-and-return，authority=user）
    expect(h.subagents.interrupts).toEqual([{ targetSessionId: 'child-ops', authority: { kind: 'user' } }]);
    // 收尾播报（system，带计数；M24 / D80 措辞 =「本轮结束」）
    const contents = systemContents(h);
    expect(contents.at(-1)).toBe('本轮结束：5 个单任务成员已收尾（1 个在跑已中断），下一轮 @/派发将拉起全新子代理');
    h.dispose();
  });

  it('not_started / idle / error / ended 无需 interrupt（幂等），重复 reset 仍安全', async () => {
    const h = await setup();
    seedFiveStates(h);
    // 第一次把 running 之外清掉（对已 not_started 的 Dev 幂等）
    await toolOf(h, 'teamagents_reset_team').execute({}, EXEC);
    const second = (await toolOf(h, 'teamagents_reset_team').execute({}, EXEC)) as { cleared: number; interrupted: number };
    expect(second).toMatchObject({ ok: true, cleared: 5, interrupted: 0 }); // 全部已是 not_started：无在跑可中断
    expect(h.subagents.interrupts).toHaveLength(1); // 只有第一次的 Ops
    h.dispose();
  });

  it('pipeline_status=running → 三段式拒绝（A4：先 pause/teardown），团队簿记未改动', async () => {
    const h = await setup();
    seedFiveStates(h);
    await createPipeline(h);
    expect(loadPipeline(h.db, ROOM)!.status).toBe('running');
    const error = await expectToolError(toolOf(h, 'teamagents_reset_team').execute({}, EXEC), '正在自动推进', 'teardown');
    expect(error.message).toContain('pipeline_control');
    // 未改动：Ops 仍在跑、Publisher 未动、无中断调用
    expect(memberRow(h, 'Ops')).toMatchObject({ member_status: 'running', child_session_id: 'child-ops' });
    expect(memberRow(h, 'Publisher')).toMatchObject({ member_status: 'idle', child_session_id: 'child-pub' });
    expect(h.subagents.interrupts).toHaveLength(0);
    h.dispose();
  });

  it('pipeline 已暂停（paused）→ 允许重置', async () => {
    const h = await setup();
    seedFiveStates(h);
    await createPipeline(h);
    await toolOf(h, 'teamagents_pipeline_control').execute({ action: 'pause' }, EXEC);
    const result = (await toolOf(h, 'teamagents_reset_team').execute({}, EXEC)) as { ok: boolean; cleared: number; interrupted: number };
    // create 已把 Dev 拉起（running）+ Ops 合成 running：两个在跑都要中断
    expect(result).toMatchObject({ ok: true, cleared: 5, interrupted: 2 });
    expect(h.subagents.interrupts.map((entry) => entry.targetSessionId).sort()).toEqual(['child-1', 'child-ops']);
    h.dispose();
  });

  it('宿主中断通道缺失且存在 running task 成员 → 三段式拒绝，团队簿记未改动', async () => {
    const h = await setup({ interrupt: false });
    seedFiveStates(h);
    await expectToolError(toolOf(h, 'teamagents_reset_team').execute({}, EXEC), '中断通道不可用');
    expect(memberRow(h, 'Ops')).toMatchObject({ member_status: 'running', child_session_id: 'child-ops' });
    expect(memberRow(h, 'Review')).toMatchObject({ member_status: 'idle', dispatch_count: 3 });
    h.dispose();
  });

  it('interrupt 调用抛错 → 三段式（interrupt-failed），团队簿记未改动', async () => {
    const h = await setup({ interruptError: new Error('中断通道炸了') });
    seedFiveStates(h);
    await expectToolError(toolOf(h, 'teamagents_reset_team').execute({}, EXEC), '中断在跑成员', '中断通道炸了');
    expect(memberRow(h, 'Ops')).toMatchObject({ member_status: 'running', child_session_id: 'child-ops' });
    expect(memberRow(h, 'Review')).toMatchObject({ member_status: 'idle', dispatch_count: 3 });
    h.dispose();
  });

  it('只有常驻成员的房间：cleared=0、不中断、resident 不动、播报仍落', async () => {
    const h = await setup();
    await enableRoom(
      h.db,
      { sessionId: 'session-resident-only', roleIds: [h.roleIds.Publisher!] },
      { sessionCheck: async () => ({ exists: true, blank: true }), gen: h.gen },
    );
    h.db
      .prepare("UPDATE room_members SET child_session_id = 'child-solo', member_status = 'running', dispatch_count = 2 WHERE room_id = ?")
      .run('session-resident-only');
    const result = (await toolOf(h, 'teamagents_reset_team').execute({}, { agent: { id: 'session-resident-only' } })) as {
      cleared: number;
      interrupted: number;
    };
    expect(result).toMatchObject({ ok: true, cleared: 0, interrupted: 0 });
    const row = h.db
      .prepare('SELECT child_session_id, member_status, dispatch_count FROM room_members WHERE room_id = ?')
      .get('session-resident-only') as { child_session_id: string | null; member_status: string; dispatch_count: number };
    expect(row).toEqual({ child_session_id: 'child-solo', member_status: 'running', dispatch_count: 2 });
    expect(h.subagents.interrupts).toHaveLength(0);
    expect(systemContents(h, 'session-resident-only').at(-1)).toContain('本轮结束：0 个单任务成员已收尾');
    h.dispose();
  });

  it('清理后名册快照与 room_messages 历史保留；房间仍可用（@ 拉起新子代理的域名收敛）', async () => {
    const h = await setup();
    seedFiveStates(h);
    const before = systemContents(h).length;
    await toolOf(h, 'teamagents_reset_team').execute({}, EXEC);
    const room = loadDispatchRoom(h.db, ROOM)!;
    expect(room.members.map((member) => member.name).sort()).toEqual(['Dev', 'Ops', 'Publisher', 'Push', 'Review', 'Test']);
    // 历史消息不删（只多一条收尾播报）
    expect(systemContents(h).length).toBe(before + 1);
    h.dispose();
  });

  it('非房间会话 / 无身份 → 三段式拒绝', async () => {
    const h = await setup();
    await expectToolError(toolOf(h, 'teamagents_reset_team').execute({}, { agent: { id: 'session-stranger' } }), '未开启');
    await expectToolError(toolOf(h, 'teamagents_reset_team').execute({}, {}), '无法识别调用者会话');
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
    const reset = mounted.tools.find((entry) => entry.name === 'teamagents_reset_team')!;
    expect(reset.when({ agent: { id: ROOM } })).toBe(false);
    mounted.dispose();
    h.dispose();
  });
});
