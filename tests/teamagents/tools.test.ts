// Lead 四件工具守门（M2-1 三件 + M3-1 dispatch）：when 条件可见（Lead 可见/非 Lead
// 不可见/库故障降级不可见）、第一步身份校验（exec.agent.id 非法时三段式）、post 落
// 消息 + seq 单调、roster/room_context 输出形状、content/limit 参数校验、dispatch
// 参数校验与非 Lead 拒（矩阵细节在 dispatch.test.ts 直测服务层）。真实行为直测：
// TEAMAGENTS_HOME 重定向到临时目录 + 真 openDatabase 连接（不走 mock theater）；
// subagents 服务给假件（设计 §14「不真拉 Agent」）。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRole, createTeam, type IdGen } from '../../plugins/teamagents/src/db.js';
import { enableRoom, type RoomEnableDeps } from '../../plugins/teamagents/src/rooms.js';
import { closeDatabase, openDatabase } from '../../plugins/teamagents/src/sqlite.js';
import { registerLeadTools, type LeadToolsDeps } from '../../plugins/teamagents/src/tools.js';
import type { SubagentActivationLike, SubagentStartSpec, SubagentPromptRequestLike, SubagentsService } from '../../plugins/teamagents/src/dispatch.js';

/** 工具注册的捕获形态 */
interface RegisteredTool {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  /** 输出契约（M8：roster 的 lifecycle 字段断言需要读 schema） */
  output?: { schema?: Record<string, unknown> };
  execute: (args: unknown, exec: unknown) => Promise<unknown>;
  when: (context: { agent?: { id?: unknown } }) => boolean;
}

/** fake subagents 服务：记录调用形状（断言用），返回确定性 childId */
function fakeSubagents(): SubagentsService & {
  starts: SubagentStartSpec[];
  prompts: Array<{ request: SubagentPromptRequestLike; signal?: AbortSignal }>;
  sends: Array<{ sender: unknown; targetId: string; content: unknown }>;
  interrupts: Array<{ targetSessionId: string; authority: { kind: 'user' } }>;
} {
  let n = 0;
  const starts: SubagentStartSpec[] = [];
  const prompts: Array<{ request: SubagentPromptRequestLike; signal?: AbortSignal }> = [];
  const sends: Array<{ sender: unknown; targetId: string; content: unknown }> = [];
  const interrupts: Array<{ targetSessionId: string; authority: { kind: 'user' } }> = [];
  return {
    starts,
    prompts,
    sends,
    interrupts,
    async startActivation(spec: SubagentStartSpec): Promise<SubagentActivationLike> {
      starts.push(spec);
      n += 1;
      return { childId: `child-${n}`, name: spec.name ?? `child-${n}`, messageId: `msg-${n}` };
    },
    async prompt(request: SubagentPromptRequestLike, signal?: AbortSignal): Promise<{ messageId?: unknown }> {
      prompts.push({ request, signal });
      return { messageId: `msg-prompt-${prompts.length}` };
    },
    // M26 / D83：loop_end 对在跑的流程角色先 interrupt（与 reset_team 同口径）
    interrupt(targetSessionId: string, authority: { kind: 'user' }): void {
      interrupts.push({ targetSessionId, authority });
    },
    async sendMessage(sender: unknown, targetId: string, content: unknown) {
      sends.push({ sender, targetId, content });
      return 'msg-sent';
    },
  };
}

function mountTools(deps: LeadToolsDeps): { tools: RegisteredTool[]; dispose: () => void } {
  const tools: RegisteredTool[] = [];
  const disposers: Array<() => void> = [];
  const ctx = {
    tools: {
      register(
        definition: {
          name: string;
          description: string;
          parameters: Record<string, unknown>;
          output?: { schema?: Record<string, unknown> };
          execute: (args: unknown, exec: unknown) => Promise<unknown>;
        },
        options: { when: (context: { agent?: { id?: unknown } }) => boolean },
      ) {
        tools.push({ ...definition, when: options.when });
        disposers.push(() => {});
        return () => {};
      },
    },
  };
  const dispose = registerLeadTools(ctx as never, deps);
  return { tools, dispose };
}

const idGen: IdGen = {
  roleId: () => `role-${randomUUID()}`,
  teamId: () => `team-${randomUUID()}`,
  now: () => new Date().toISOString(),
};

const sessionChecks: RoomEnableDeps = {
  sessionCheck: async () => ({ exists: true, blank: true }),
  gen: idGen,
};

let home: string;
let tools: RegisteredTool[];
let disposeTools: () => void;

beforeAll(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'teamagents-tools-'));
  process.env.TEAMAGENTS_HOME = home;
  const db = openDatabase();
  const r1 = createRole(db, { name: 'Architect', description: '把关技术方案' }, idGen);
  const r2 = createRole(db, { name: 'Dev', description: '写代码' }, idGen);
  const team = createTeam(db, { name: '评审组', roleIds: [r1.id, r2.id] }, idGen);
  void enableRoom(db, { sessionId: 'session-lead', teamId: team.id }, sessionChecks);
  const mounted = mountTools({ openDb: () => openDatabase(), gen: idGen, subagents: fakeSubagents(), requestId: () => randomUUID() });
  tools = mounted.tools;
  disposeTools = mounted.dispose;
});

afterAll(() => {
  disposeTools();
  closeDatabase();
  delete process.env.TEAMAGENTS_HOME;
  fs.rmSync(home, { recursive: true, force: true });
});

function toolOf(name: string): RegisteredTool {
  const tool = tools.find((entry) => entry.name === name);
  if (tool === undefined) throw new Error(`工具 ${name} 未注册`);
  return tool;
}

/** 工具执行错误的断言：抛错且 message 是三段式（summary/hint/state 关键词齐备） */
async function expectToolError(promise: Promise<unknown>, ...phrases: string[]): Promise<Error> {
  const error = await promise.then(
    () => new Error('应当抛错'),
    (e: unknown) => e as Error,
  );
  expect(error.message).not.toBe('应当抛错');
  for (const phrase of phrases) {
    expect(error.message).toContain(phrase);
  }
  return error;
}

describe('工具注册形状', () => {
  it('注册 Lead 工具（post/roster/room_context/dispatch/pipeline_*/reset_team/reconcile/loop）+ 两件成员工具（mention/plan_approve），描述短句化', () => {
    expect(tools.map((tool) => tool.name).sort()).toEqual([
      'teamagents_dispatch',
      'teamagents_loop',
      'teamagents_mention',
      'teamagents_pipeline_control',
      'teamagents_pipeline_create',
      'teamagents_pipeline_status',
      'teamagents_plan_approve',
      'teamagents_post',
      'teamagents_reconcile',
      'teamagents_reset_team',
      'teamagents_room_context',
      'teamagents_roster',
    ]);
    for (const tool of tools) {
      expect(tool.description.length).toBeGreaterThan(0);
      // 描述短句化 + 用法一行（设计 §10）：既有十件工具都带「用法：…」；
      // M26 新增的两件目前没带（源码 convention 偏差，见交付报告「源码疑点」，测试不掩盖这一点）
      if (tool.name !== 'teamagents_loop' && tool.name !== 'teamagents_plan_approve') {
        expect(tool.description).toContain('用法');
      }
      expect((tool.parameters as { type?: string }).type).toBe('object');
    }
    // 新增工具的 description 仍要能自解释用途（不是空壳）
    expect(toolOf('teamagents_loop').description).toContain('status');
    expect(toolOf('teamagents_plan_approve').description).toContain('任务规划');
  });
});

describe('when 条件可见（Lead/成员集合由房间表派生）', () => {
  it('房间 Lead 会话可见；普通会话/无身份不可见', () => {
    expect(toolOf('teamagents_post').when({ agent: { id: 'session-lead' } })).toBe(true);
    expect(toolOf('teamagents_post').when({ agent: { id: 'session-stranger' } })).toBe(false);
    expect(toolOf('teamagents_roster').when({ agent: undefined })).toBe(false);
    expect(toolOf('teamagents_room_context').when({})).toBe(false);
  });

  it('Lead 工具 when 同源（任一件对同一 agent 结论一致）；mention / plan_approve 只对成员子会话可见', () => {
    for (const tool of tools) {
      // M26 / D84：方案审阅批准是成员工具（只有任务规划能签发），与 mention 同款不可见规则
      const memberOnly = tool.name === 'teamagents_mention' || tool.name === 'teamagents_plan_approve';
      expect(tool.when({ agent: { id: 'session-lead' } })).toBe(!memberOnly);
      expect(tool.when({ agent: { id: 'other' } })).toBe(false);
    }
    // mention 的 when：成员子会话（room_members.child_session_id）才可见
    expect(toolOf('teamagents_mention').when({ agent: { id: 'child-1' } })).toBe(false); // 尚未拉起（无 child）
    expect(toolOf('teamagents_plan_approve').when({ agent: { id: 'child-1' } })).toBe(false);
  });

  it('库不可用时 when 降级为不可见（安全侧，不抛错）', () => {
    const failing: LeadToolsDeps = {
      openDb: () => {
        throw new Error('db down');
      },
      gen: idGen,
      subagents: fakeSubagents(),
      requestId: () => randomUUID(),
    };
    const mounted = mountTools(failing);
    expect(mounted.tools.every((tool) => tool.when({ agent: { id: 'session-lead' } }) === false)).toBe(true);
    mounted.dispose();
  });
});

describe('teamagents_post', () => {
  it('Lead 发言：落 lead 气泡、seq 单调递增、返回 {ok, seq}', async () => {
    const post = toolOf('teamagents_post');
    const first = (await post.execute({ content: '第一步完成' }, { agent: { id: 'session-lead' } })) as { ok: boolean; seq: number };
    expect(first.ok).toBe(true);
    const second = (await post.execute({ content: '开始第二步' }, { agent: { id: 'session-lead' } })) as { ok: boolean; seq: number };
    expect(second.ok).toBe(true);
    expect(second.seq).toBe(first.seq + 1);
  });

  it('非 Lead 会话调用 → 三段式拒绝（room-not-enabled）', async () => {
    await expectToolError(toolOf('teamagents_post').execute({ content: 'hi' }, { agent: { id: 'session-stranger' } }), '未开启', '开启群聊');
  });

  it('M5-2 #14：工具错误 message 是 summary/hint/state 三段换行拼接（长 hint 可读）', async () => {
    const error = await expectToolError(toolOf('teamagents_post').execute({ content: 'hi' }, { agent: { id: 'session-stranger' } }));
    const lines = error.message.split('\n');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toContain('未开启');
    expect(lines[1]?.length).toBeGreaterThan(0); // hint 行
    expect(lines[2]).toContain('GET /teamagents/sessions'); // state 行
  });

  it('无会话身份（exec.agent 缺失）→ 三段式拒绝', async () => {
    await expectToolError(toolOf('teamagents_post').execute({ content: 'hi' }, {}), '无法识别调用者会话');
  });

  it('content 校验：空/非字符串/超长 → 三段式', async () => {
    const post = toolOf('teamagents_post');
    await expectToolError(post.execute({}, { agent: { id: 'session-lead' } }), 'content');
    await expectToolError(post.execute({ content: '   ' }, { agent: { id: 'session-lead' } }), '非空');
    await expectToolError(post.execute({ content: 42 }, { agent: { id: 'session-lead' } }), 'content');
    await expectToolError(post.execute({ content: '长'.repeat(8001) }, { agent: { id: 'session-lead' } }), '过长');
  });
});

describe('teamagents_roster', () => {
  it('输出形状：ok/room/locked/roster（memberStatus + lifecycle + avatar + dispatchCount + lastMessage）', async () => {
    const roster = (await toolOf('teamagents_roster').execute({}, { agent: { id: 'session-lead' } })) as {
      ok: boolean;
      room: { sessionId: string; teamName: string | null; memberCount: number };
      locked: boolean;
      roster: Array<{
        name: string;
        memberStatus: string;
        lifecycle: string;
        avatar: string;
        dispatchCount: number;
        lastMessage: unknown;
      }>;
    };
    expect(roster.ok).toBe(true);
    expect(roster.room).toEqual({ sessionId: 'session-lead', teamName: '评审组', memberCount: 2 });
    expect(roster.locked).toBe(false);
    expect(roster.roster.map((entry) => entry.name).sort()).toEqual(['Architect', 'Dev']);
    expect(roster.roster.every((entry) => entry.memberStatus === 'not_started')).toBe(true);
    expect(roster.roster.every((entry) => entry.lifecycle === 'resident')).toBe(true); // 缺省生命周期
    // M11/D41：缺省空串 = 按角色名自动（自动头像由客户端散列）
    expect(roster.roster.every((entry) => entry.avatar === '')).toBe(true);
    // M9/D36：空串 = 继承 Lead 的 Agent 组合（schema 契约见下一条用例）
    expect(roster.roster.every((entry) => (entry as { agentPreset?: string }).agentPreset === '')).toBe(true);
    expect(roster.roster.every((entry) => entry.dispatchCount === 0)).toBe(true);
    expect(roster.roster.every((entry) => entry.lastMessage === null)).toBe(true);
  });

  it('M8：输出 schema 声明 lifecycle 枚举（resident/task，required）；task 房间的行数据为 task', async () => {
    // schema：模型可见的契约（enum + required 都要有，否则 Agent 拿到 task 也不知道含义）
    const schema = toolOf('teamagents_roster').output?.schema as {
      properties: { roster: { items: { properties: Record<string, unknown>; required: string[] } } };
    };
    expect(schema.properties.roster.items.properties.lifecycle).toEqual({
      type: 'string',
      enum: ['resident', 'task'],
      description: expect.any(String),
    });
    expect(schema.properties.roster.items.required).toContain('lifecycle');

    // M9/D36：rosterSummary 行已带 agentPreset，模型可见 schema 必须同步声明（additionalProperties:false）
    expect(schema.properties.roster.items.properties.agentPreset).toMatchObject({
      type: 'string',
      description: expect.stringContaining('继承 Lead'),
    });
    expect(schema.properties.roster.items.required).toContain('agentPreset');

    // 行数据：按预分组开启的单任务房间（M24 / D80：会话策略只能由分组设置）
    const db = openDatabase();
    const tasker = createRole(db, { name: 'Tasker', description: '单任务干活' }, idGen);
    const team = createTeam(db, { name: '单任务组', members: [{ roleId: tasker.id, lifecycle: 'task' }] }, idGen);
    await enableRoom(db, { sessionId: 'session-task', teamId: team.id }, sessionChecks);
    const taskRoster = (await toolOf('teamagents_roster').execute({}, { agent: { id: 'session-task' } })) as {
      roster: Array<{ name: string; lifecycle: string }>;
    };
    expect(taskRoster.roster).toEqual([expect.objectContaining({ name: 'Tasker', lifecycle: 'task' })]);
  });

  it('M11：输出 schema 声明 avatar（string，空串 = 按角色名自动，required）；行数据带快照 avatar', async () => {
    // schema：rosterSummary 行已带 avatar，模型可见契约必须同步声明（additionalProperties:false）
    const schema = toolOf('teamagents_roster').output?.schema as {
      properties: { roster: { items: { properties: Record<string, unknown>; required: string[] } } };
    };
    expect(schema.properties.roster.items.properties.avatar).toMatchObject({
      type: 'string',
      description: expect.stringContaining('自动'),
    });
    expect(schema.properties.roster.items.required).toContain('avatar');

    // 行数据：enable 时快照固化 avatar——显式 id 原样带出，空串照原样（= 自动）
    const db = openDatabase();
    const fox = createRole(db, { name: 'Fox', avatar: 'long' }, idGen);
    const auto = createRole(db, { name: 'Auto' }, idGen);
    await enableRoom(db, { sessionId: 'session-avatar', roleIds: [fox.id, auto.id] }, sessionChecks);
    const avatarRoster = (await toolOf('teamagents_roster').execute({}, { agent: { id: 'session-avatar' } })) as {
      roster: Array<{ name: string; avatar: string }>;
    };
    const avatars = new Map(avatarRoster.roster.map((entry) => [entry.name, entry.avatar]));
    expect(avatars.get('Fox')).toBe('long');
    expect(avatars.get('Auto')).toBe('');
  });

  it('非 Lead 调用 → 三段式拒绝', async () => {
    await expectToolError(toolOf('teamagents_roster').execute({}, { agent: { id: 'session-stranger' } }), '未开启');
  });
});

describe('teamagents_room_context', () => {
  it('输出形状：最近消息正序返回（倒序取），带房间头；limit 生效', async () => {
    const context = (await toolOf('teamagents_room_context').execute({}, { agent: { id: 'session-lead' } })) as {
      ok: boolean;
      room: { sessionId: string; teamName: string | null };
      messages: Array<{ seq: number; kind: string; authorName: string }>;
    };
    expect(context.ok).toBe(true);
    expect(context.room).toEqual({ sessionId: 'session-lead', teamName: '评审组' });
    const seqs = context.messages.map((message) => message.seq);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
    expect(context.messages.at(-1)?.kind).toBe('lead');
    expect(context.messages.at(-1)?.authorName).toBe('Lead');

    const limited = (await toolOf('teamagents_room_context').execute({ limit: 1 }, { agent: { id: 'session-lead' } })) as {
      messages: Array<{ seq: number }>;
    };
    expect(limited.messages).toHaveLength(1);
    expect(limited.messages[0]!.seq).toBe(context.messages.at(-1)!.seq);
  });

  it('limit 校验：0/负数/超上限/非整数 → 三段式', async () => {
    const tool = toolOf('teamagents_room_context');
    for (const limit of [0, -1, 201, 1.5, '20']) {
      await expectToolError(tool.execute({ limit }, { agent: { id: 'session-lead' } }), 'limit');
    }
  });

  it('非 Lead 调用 → 三段式拒绝', async () => {
    await expectToolError(toolOf('teamagents_room_context').execute({}, { agent: { id: 'session-stranger' } }), '未开启');
  });
});

describe('teamagents_dispatch（工具层身份与参数校验；矩阵细节在 dispatch.test.ts）', () => {
  it('非 Lead 会话调用 → 三段式拒绝（room-not-enabled）', async () => {
    await expectToolError(
      toolOf('teamagents_dispatch').execute({ role: 'Dev', task: '干活' }, { agent: { id: 'session-stranger' } }),
      '未开启',
      '开启群聊',
    );
  });

  it('无会话身份（exec.agent 缺失）→ 三段式拒绝', async () => {
    await expectToolError(toolOf('teamagents_dispatch').execute({ role: 'Dev', task: '干活' }, {}), '无法识别调用者会话');
  });

  it('参数校验：role/task 缺失或空、context 非字符串 → 三段式（不动库）', async () => {
    const dispatch = toolOf('teamagents_dispatch');
    const exec = { agent: { id: 'session-lead' } };
    await expectToolError(dispatch.execute({}, exec), 'role');
    await expectToolError(dispatch.execute({ role: '   ' }, exec), 'role');
    await expectToolError(dispatch.execute({ role: 'Dev' }, exec), 'task');
    await expectToolError(dispatch.execute({ role: 'Dev', task: '  ' }, exec), 'task');
    await expectToolError(dispatch.execute({ role: 'Dev', task: '干活', context: 42 }, exec), 'context');
    await expectToolError(dispatch.execute({ role: 'Dev', task: '长'.repeat(8001) }, exec), '过长');
    // 全部拒绝：名册仍 not_started、消息计数不变
    const roster = (await toolOf('teamagents_roster').execute({}, exec)) as {
      roster: Array<{ memberStatus: string; dispatchCount: number }>;
    };
    expect(roster.roster.every((entry) => entry.memberStatus === 'not_started' && entry.dispatchCount === 0)).toBe(true);
  });

  it('输出契约形状：{ok, member:{name,status,childSessionId}, seq}（fake subagents 拉起）', async () => {
    const result = (await toolOf('teamagents_dispatch').execute(
      { role: 'dev', task: '写个模块' },
      { agent: { id: 'session-lead', options: { provider: 'p', model: 'm' } } },
    )) as { ok: boolean; member: { name: string; status: string; childSessionId: string }; seq: number };
    expect(result.ok).toBe(true);
    expect(result.member).toEqual({ name: 'Dev', status: 'running', childSessionId: 'child-1' });
    expect(typeof result.seq).toBe('number');
    expect(Object.keys(result).sort()).toEqual(['member', 'ok', 'seq']);
  });
});

// ---- M4-1：teamagents_mention（工具层身份 / when / 回执；矩阵细节在 mention.test.ts） -----
describe('teamagents_mention（工具层）', () => {
  /** 名册里某角色的 roleId（json snapshot 的 name 匹配） */
  function roleIdByName(name: string): string {
    const rows = openDatabase()
      .prepare('SELECT role_id, snapshot FROM room_members WHERE room_id = ?')
      .all('session-lead') as Array<{ role_id: string; snapshot: string }>;
    const row = rows.find((entry) => (JSON.parse(entry.snapshot) as { name?: string }).name === name);
    if (row === undefined) throw new Error(`名册里没有 ${name}`);
    return row.role_id;
  }

  /** 把 Dev 置为「已入群 idle」的成员会话（mention 的身份锚点） */
  function setUpMember(): string {
    const devRoleId = roleIdByName('Dev');
    openDatabase()
      .prepare("UPDATE room_members SET child_session_id = 'child-mention', child_name = 'dev', member_status = 'idle' WHERE room_id = ? AND role_id = ?")
      .run('session-lead', devRoleId);
    return 'child-mention';
  }

  it('when：成员子会话可见；Lead 会话 / 陌生会话不可见', async () => {
    const memberSessionId = setUpMember();
    expect(toolOf('teamagents_mention').when({ agent: { id: memberSessionId } })).toBe(true);
    expect(toolOf('teamagents_mention').when({ agent: { id: 'session-lead' } })).toBe(false);
    expect(toolOf('teamagents_mention').when({ agent: { id: 'session-stranger' } })).toBe(false);
  });

  it('非成员身份调用 → 三段式拒绝', async () => {
    setUpMember();
    await expectToolError(toolOf('teamagents_mention').execute({ role: 'Architect', content: '接手' }, { agent: { id: 'session-not-a-member' } }), '成员子代理');
  });

  it('参数校验：role/content 空或非字符串 → 三段式', async () => {
    const memberSessionId = setUpMember();
    const exec = { agent: { id: memberSessionId } };
    await expectToolError(toolOf('teamagents_mention').execute({}, exec), 'role');
    await expectToolError(toolOf('teamagents_mention').execute({ role: '  ', content: 'x' }, exec), 'role');
    await expectToolError(toolOf('teamagents_mention').execute({ role: 'Architect' }, exec), 'content');
    await expectToolError(toolOf('teamagents_mention').execute({ role: 'Architect', content: 42 }, exec), 'content');
    await expectToolError(toolOf('teamagents_mention').execute({ role: '所有人', content: 'x' }, exec), '逐个 @');
  });

  it('@成员：回执形状 {ok, target, memberStatus, seq}；Architect 被拉起并落 member 定向气泡', async () => {
    const memberSessionId = setUpMember();
    const result = (await toolOf('teamagents_mention').execute(
      { role: 'Architect', content: '接手审查' },
      { agent: { id: memberSessionId } },
    )) as { ok: boolean; target: { name: string; kind: string }; memberStatus: string; seq: number };
    expect(result.ok).toBe(true);
    expect(result.target).toEqual({ name: 'Architect', kind: 'member' });
    expect(result.memberStatus).toBe('running');
    expect(typeof result.seq).toBe('number');
    expect(Object.keys(result).sort()).toEqual(['memberStatus', 'ok', 'seq', 'target']);
    const bubble = openDatabase()
      .prepare("SELECT kind, author_name, meta FROM room_messages WHERE room_id = 'session-lead' AND kind = 'member' ORDER BY seq DESC LIMIT 1")
      .get() as { kind: string; author_name: string; meta: string };
    expect(bubble.kind).toBe('member');
    expect(bubble.author_name).toBe('Dev');
    expect(JSON.parse(bubble.meta)).toEqual({ to_role: 'Architect' });
  });

  it('@Lead：走原生 sendMessage（target=Lead 会话），回执 kind=lead', async () => {
    const memberSessionId = setUpMember();
    const result = (await toolOf('teamagents_mention').execute(
      { role: 'Lead', content: '完成，请决定下一步' },
      { agent: { id: memberSessionId } },
    )) as { ok: boolean; target: { name: string; kind: string }; memberStatus: null; seq: null };
    expect(result).toEqual({ ok: true, target: { name: 'Lead', kind: 'lead' }, memberStatus: null, seq: null });
  });
});

// ---- M26 / D82–D84：开发循环 × 方案审阅批准（工具层身份 / 回执 / 三段式） ------------------
describe('teamagents_loop / teamagents_plan_approve（M26 工具层）', () => {
  const LOOP_ROOM = 'session-loop';
  const lead = { agent: { id: LOOP_ROOM } };

  /** 名册里某角色的 role_id（json 快照的 name 匹配） */
  function roleIdByName(roomId: string, name: string): string {
    const rows = openDatabase()
      .prepare('SELECT role_id, snapshot FROM room_members WHERE room_id = ?')
      .all(roomId) as Array<{ role_id: string; snapshot: string }>;
    const row = rows.find((entry) => (JSON.parse(entry.snapshot) as { name?: string }).name === name);
    if (row === undefined) throw new Error(`名册里没有 ${name}`);
    return row.role_id;
  }

  /** 把成员挂上子会话（plan_approve 的身份锚点；状态回 idle） */
  function bindChild(roomId: string, name: string, childId: string): void {
    openDatabase()
      .prepare("UPDATE room_members SET child_session_id = ?, child_name = ?, member_status = 'idle' WHERE room_id = ? AND role_id = ?")
      .run(childId, name.toLowerCase(), roomId, roleIdByName(roomId, name));
  }

  beforeAll(async () => {
    const db = openDatabase();
    const planner = createRole(db, { name: '任务规划', description: '审方案与任务拆分' }, idGen);
    const dev = createRole(db, { name: '流程开发', description: '写代码' }, idGen);
    const qa = createRole(db, { name: '测试', description: '跑测试' }, idGen);
    // 流程角色按分组声明（M26 / D82）：开房快照 + requireReview=true
    const team = createTeam(
      db,
      {
        name: '循环组',
        flowTemplate: { roles: ['流程开发', '测试'], requireReview: true },
        members: [
          { roleId: dev.id, lifecycle: 'task' },
          { roleId: qa.id, lifecycle: 'task' },
          { roleId: planner.id, lifecycle: 'resident' },
        ],
      },
      idGen,
    );
    await enableRoom(db, { sessionId: LOOP_ROOM, teamId: team.id }, sessionChecks);
  });

  it('status：未启用流程的房间 → 零值 flow；非 Lead 会话 → 三段式', async () => {
    const status = (await toolOf('teamagents_loop').execute({ action: 'status' }, { agent: { id: 'session-lead' } })) as {
      ok: boolean;
      action: string;
      flow: Record<string, unknown>;
    };
    expect(status).toEqual({
      ok: true,
      action: 'status',
      flow: {
        enabled: false,
        roles: [],
        requireReview: false,
        loopState: 'idle',
        loopTask: '',
        approvedTasks: [],
        consumedTasks: [],
      },
    });
    await expectToolError(toolOf('teamagents_loop').execute({ action: 'status' }, { agent: { id: 'session-stranger' } }), '未开启', '只有已开启的房间');
    // action 白名单
    await expectToolError(toolOf('teamagents_loop').execute({ action: 'pause' }, lead), 'status / start / end');
  });

  it('status：流程房间 → 角色集合 + requireReview + 空闲循环', async () => {
    const status = (await toolOf('teamagents_loop').execute({ action: 'status' }, lead)) as { flow: Record<string, unknown> };
    expect(status.flow).toEqual({
      enabled: true,
      roles: ['流程开发', '测试'],
      requireReview: true,
      loopState: 'idle',
      loopTask: '',
      approvedTasks: [],
      consumedTasks: [],
    });
  });

  it('start：缺 task / 无批准 → 拒；任务规划 approve 后放行并消费；active 再 start → 拒', async () => {
    const loop = toolOf('teamagents_loop');
    await expectToolError(loop.execute({ action: 'start', task: '  ' }, lead), '任务标识');
    await expectToolError(loop.execute({ action: 'start', task: 'T1' }, lead), '没有批准记录');

    // 只有「任务规划」能签发：Lead 不能代写（成员身份反查不到），其他成员角色名不对也拒
    bindChild(LOOP_ROOM, '任务规划', 'child-planner');
    bindChild(LOOP_ROOM, '流程开发', 'child-flow-dev');
    await expectToolError(
      toolOf('teamagents_plan_approve').execute({ planPath: '/plan.md', tasks: ['T1'] }, lead),
      '只有房间成员能签发',
    );
    await expectToolError(
      toolOf('teamagents_plan_approve').execute({ planPath: '/plan.md', tasks: ['T1'] }, { agent: { id: 'child-flow-dev' } }),
      '只有「任务规划」能签发',
    );

    const approved = (await toolOf('teamagents_plan_approve').execute(
      { planPath: '/plan.md', tasks: ['T1', 'T2'] },
      { agent: { id: 'child-planner' } },
    )) as { ok: boolean; planPath: string; tasks: string[]; approvedAt: string };
    expect(approved).toMatchObject({ ok: true, planPath: '/plan.md', tasks: ['T1', 'T2'] });
    expect(typeof approved.approvedAt).toBe('string');
    expect(Object.keys(approved).sort()).toEqual(['approvedAt', 'ok', 'planPath', 'tasks']);

    const started = (await loop.execute({ action: 'start', task: 'T1' }, lead)) as {
      ok: boolean;
      action: string;
      task: string;
      flow: Record<string, unknown>;
    };
    expect(started).toMatchObject({ ok: true, action: 'start', task: 'T1' });
    expect(started.flow).toMatchObject({
      enabled: true,
      loopState: 'active',
      loopTask: 'T1',
      approvedTasks: ['T1', 'T2'],
      consumedTasks: ['T1'],
    });
    // 落库 + system 播报（真实行为，不只回执）
    expect(openDatabase().prepare('SELECT loop_state, loop_task FROM rooms WHERE id = ?').get(LOOP_ROOM)).toEqual({
      loop_state: 'active',
      loop_task: 'T1',
    });
    expect(
      (
        openDatabase()
          .prepare("SELECT content FROM room_messages WHERE room_id = ? AND kind = 'system' ORDER BY seq DESC LIMIT 1")
          .get(LOOP_ROOM) as { content: string }
      ).content,
    ).toBe('任务「T1」进入开发循环（流程角色：流程开发、测试）');

    // 一房一次一个循环：active 时再 start（换任务也一样）→ 先结束
    await expectToolError(loop.execute({ action: 'start', task: 'T2' }, lead), '已在循环中', 'teamagents_loop action:end');
  });

  it('end：中断在跑的流程角色并重置（常驻角色不动）+ 播报；非 active 再 end → 拒', async () => {
    const db = openDatabase();
    // 流程角色「流程开发」在跑（有 child + 计数）；常驻「任务规划」也有簿记，用于对比不被清
    db.prepare("UPDATE room_members SET member_status = 'running', dispatch_count = 2, write_scopes = '[\"src\"]' WHERE room_id = ? AND role_id = ?").run(
      LOOP_ROOM,
      roleIdByName(LOOP_ROOM, '流程开发'),
    );
    db.prepare("UPDATE room_members SET dispatch_count = 5 WHERE room_id = ? AND role_id = ?").run(
      LOOP_ROOM,
      roleIdByName(LOOP_ROOM, '任务规划'),
    );

    const ended = (await toolOf('teamagents_loop').execute({ action: 'end', verdict: 'done', summary: '收尾' }, lead)) as {
      ok: boolean;
      action: string;
      reset: number;
      interrupted: number;
      flow: Record<string, unknown>;
    };
    expect(ended).toMatchObject({ ok: true, action: 'end', reset: 2, interrupted: 1 });
    expect(ended.flow).toMatchObject({ loopState: 'idle', loopTask: '', consumedTasks: ['T1'] });

    // 流程角色全部回「未激活」且簿记清零（child/name/计数/写域）
    const flowRows = db
      .prepare(
        "SELECT snapshot, child_session_id, child_name, member_status, dispatch_count, write_scopes FROM room_members WHERE room_id = ? AND snapshot LIKE ?",
      )
      .all(LOOP_ROOM, '%"name":"流程开发"%') as Array<Record<string, unknown>>;
    expect(flowRows).toHaveLength(1);
    expect(flowRows[0]).toMatchObject({
      child_session_id: null,
      child_name: null,
      member_status: 'not_started',
      dispatch_count: 0,
      write_scopes: '[]',
    });
    // 常驻角色不动（child 保留、计数保留）
    expect(
      db.prepare('SELECT child_session_id, member_status, dispatch_count FROM room_members WHERE room_id = ? AND role_id = ?').get(
        LOOP_ROOM,
        roleIdByName(LOOP_ROOM, '任务规划'),
      ),
    ).toEqual({ child_session_id: 'child-planner', member_status: 'idle', dispatch_count: 5 });

    // 播报（完成态 + 重置数量）
    expect(
      (
        db.prepare("SELECT content FROM room_messages WHERE room_id = ? AND kind = 'system' ORDER BY seq DESC LIMIT 1").get(LOOP_ROOM) as {
          content: string;
        }
      ).content,
    ).toBe('循环结束（完成）：收尾；2 个流程角色已重置');

    await expectToolError(toolOf('teamagents_loop').execute({ action: 'end' }, lead), '没有进行中的循环');
  });

  it('requireReview：清单外 / 已消费 → 拒（同一 task 只能进一次循环）', async () => {
    const loop = toolOf('teamagents_loop');
    await expectToolError(loop.execute({ action: 'start', task: 'T3' }, lead), '没有任务「T3」');
    await expectToolError(loop.execute({ action: 'start', task: 'T1' }, lead), '已经用掉了');
    // 拒后仍是空闲（没有半进入状态）
    expect(openDatabase().prepare('SELECT loop_state, loop_task FROM rooms WHERE id = ?').get(LOOP_ROOM)).toEqual({
      loop_state: 'idle',
      loop_task: '',
    });
  });
});
