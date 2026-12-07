// M8 host 层集成测试（v1.2.0，设计 §19.1–§19.3 / §19.6；M24 / D80 改写）：真 `apply()` 起插件
// （fake ctx 复用 host-routes.test.ts 的 helper 思路：fake webServer/tools/agents/subagents/sessionQuery），
// 把跨层链路串起来——
//   enable 路由（live Agent 的 session.header.cwd → 真临时目录 + `.teamagents/.gitignore`
//   + 成员快照会话策略 + Lead 章程注入）→ `teamagents_dispatch` 拉起单任务成员（成员章程
//   注入）→ `subagent/end(completed)` 回 idle（本轮内复用）→ 再派走 prompt 复用 →
//   `teamagents_reset_team`（本轮结束）→ 下一轮新子会话 → `foldEvent` 投影成员产物
//   → 群消息 `meta.artifacts`。
// M24 / D80：会话策略只能由预分组设置（roles 不再有 lifecycle，REST 建角色多传的 lifecycle
// 会被忽略——所以这里必须走 `members:[{roleId, lifecycle}]`）。
// 不真拉 Agent、不碰真实 `~/.teamagents`：`TEAMAGENTS_HOME` 与 fake Agent 的 cwd 都在
// os.tmpdir() 下，用例 finally 删除临时工作区并从 fake agents 表摘掉对应 Agent。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SubagentPromptRequestLike, SubagentStartSpec } from '../../plugins/teamagents/src/dispatch.js';
import { apply } from '../../plugins/teamagents/src/host.js';
import { foldEvent } from '../../plugins/teamagents/src/project.js';
import { loadProjectionRoom } from '../../plugins/teamagents/src/rooms.js';
import { closeDatabase, openDatabase } from '../../plugins/teamagents/src/sqlite.js';

/** fake live Agent：只实现 lead-scope.ts 消费的面（章程 section / pre-step 监听 / 会话头 cwd） */
interface FakeAgent {
  id: string;
  /** 宿主会话头（M8：临时目录从 session.header.cwd 解析；按需给值） */
  session?: { header?: { cwd?: unknown } };
  sections: Array<{ input: { name: string; order: number; text: string }; disposed: boolean }>;
  preStepListeners: Array<{ handler: (...args: unknown[]) => Promise<unknown>; disposed: boolean }>;
  ctx: unknown;
}

function fakeAgent(id: string, options: { cwd?: unknown } = {}): FakeAgent {
  const sections: FakeAgent['sections'] = [];
  const preStepListeners: FakeAgent['preStepListeners'] = [];
  const agent: FakeAgent = {
    id,
    sections,
    preStepListeners,
    ctx: {
      effect(fn: () => unknown): () => void {
        const inner = fn() as () => void;
        let active = true;
        return () => {
          if (!active) return;
          active = false;
          inner();
        };
      },
      on(_event: string, handler: (...args: unknown[]) => Promise<unknown>) {
        const record = { handler, disposed: false };
        preStepListeners.push(record);
        return () => {
          record.disposed = true;
        };
      },
      systemPrompt: {
        section(input: { name: string; order: number; text: string }) {
          const record = { input, disposed: false };
          sections.push(record);
          return () => {
            record.disposed = true;
          };
        },
        getSectionOrder(name: string) {
          return name === 'TEAM_POLICY' ? 600 : 0;
        },
      },
    },
  };
  if (options.cwd !== undefined) agent.session = { header: { cwd: options.cwd } };
  return agent;
}

/** fake ctx 注册的工具（集成测试直调 `execute`，等价于 Host 交给模型的那份定义） */
interface RegisteredTool {
  name: string;
  execute(args: unknown, exec: { agent?: FakeAgent; signal?: AbortSignal }): Promise<any>;
}

interface Mounted {
  handler: (req: unknown, res: unknown) => Promise<void>;
  dispose: () => void;
  /** apply 注册的 Agent 工具（teamagents_dispatch / teamagents_roster 直调） */
  tools: RegisteredTool[];
  /** fake agents 服务的数据面：id → live agent */
  agents: Map<string, FakeAgent>;
  /** ctx.on 捕获的监听器（agent/created、session/event、subagent/start|end） */
  listeners: Map<string, Array<(...args: unknown[]) => void>>;
  /** fake sessionQuery（enable 的空白会话核验） */
  sessionQuery: { value: unknown };
  /** fake subagents 的 startActivation 调用记录（spawn 断言） */
  subagentStarts: SubagentStartSpec[];
  /** 每次 startActivation 铸造的 childId（subagent/end 反查用） */
  subagentChildIds: string[];
  /** fake subagents.prompt 调用记录（M24 / D80：单任务成员本轮内复用，首派不 prompt） */
  subagentPrompts: SubagentPromptRequestLike[];
}

function mountHost(initialAgents: FakeAgent[] = []): Mounted {
  const disposers: Array<() => void> = [];
  let handler: Mounted['handler'] | null = null;
  const tools: RegisteredTool[] = [];
  const agents = new Map<string, FakeAgent>(initialAgents.map((agent) => [agent.id, agent]));
  const listeners = new Map<string, Array<(...args: unknown[]) => void>>();
  const sessionQuery: { value: unknown } = { value: undefined };
  const subagentStarts: SubagentStartSpec[] = [];
  const subagentChildIds: string[] = [];
  const subagentPrompts: SubagentPromptRequestLike[] = [];
  const ctx = {
    effect(fn: () => unknown) {
      const dispose = fn();
      if (typeof dispose === 'function') disposers.push(dispose as () => void);
    },
    webServer: {
      register(opts: { handler: Mounted['handler'] }) {
        handler = opts.handler;
        return () => {};
      },
    },
    tools: {
      register(definition: RegisteredTool) {
        tools.push(definition);
        return () => {};
      },
    },
    agents: {
      get(id: string) {
        return agents.get(id);
      },
      list() {
        return [...agents.values()];
      },
    },
    // fake subagents：记录调用形状并返回确定性 childId（设计 §14「不真拉 Agent」）
    subagents: {
      async startActivation(spec: SubagentStartSpec) {
        subagentStarts.push(spec);
        const childId = `child-m8-${subagentStarts.length}`;
        subagentChildIds.push(childId);
        return { childId, name: spec.name ?? childId, messageId: `msg-${subagentStarts.length}` };
      },
      async prompt(request: SubagentPromptRequestLike) {
        subagentPrompts.push(request);
        return { messageId: `msg-p-${subagentPrompts.length}` };
      },
      interrupt() {},
      async sendMessage() {
        return 'msg-sent';
      },
    },
    on(event: string, listener: (...args: unknown[]) => void) {
      const list = listeners.get(event) ?? [];
      list.push(listener);
      listeners.set(event, list);
      return () => {};
    },
    get(name: string) {
      if (name === 'sessionQuery') return sessionQuery.value;
      return undefined; // llm 缺省 → dispatch 跳过模型预检（best-effort）
    },
  };
  apply(ctx);
  if (handler === null) throw new Error('host 没有注册路由');
  return {
    handler,
    dispose: () => {
      for (const dispose of disposers.reverse()) dispose();
    },
    tools,
    agents,
    listeners,
    sessionQuery,
    subagentStarts,
    subagentChildIds,
    subagentPrompts,
  };
}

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
  text: string;
  setHeader: (name: string, value: string | number) => void;
  end: (chunk?: string | Buffer) => void;
} {
  const out = {
    statusCode: 0,
    text: '',
    setHeader() {},
    end(chunk?: string | Buffer) {
      if (chunk !== undefined) out.text += chunk.toString();
    },
  };
  return out;
}

async function call(
  mounted: Mounted,
  method: string,
  url: string,
  body?: unknown,
): Promise<{ status: number; json: any }> {
  const res = fakeRes();
  await mounted.handler(fakeReq(method, url, body), res);
  return { status: res.statusCode, json: JSON.parse(res.text) as any };
}

/** fake sessionQuery：这些会话存在且空白（enable 的核验面；其它会话抛 NOT_FOUND） */
function blankSessions(...ids: string[]): { listEvents: (id: string) => Promise<Array<{ type: string }>> } {
  const known = new Set(ids);
  return {
    async listEvents(id: string) {
      if (!known.has(id)) {
        const error = new Error(`session "${id}" not found`) as Error & { code: string };
        error.code = 'SESSION_QUERY_SESSION_NOT_FOUND';
        throw error;
      }
      return [];
    },
  };
}

/** 走 REST 建角色（M8：lifecycle 由请求体给出，与配置工具同口径） */
async function createRole(name: string, extra: Record<string, unknown> = {}): Promise<any> {
  const { json } = await call(mounted, 'POST', '/teamagents/roles', { name, ...extra });
  expect(json.error).toBeUndefined();
  return json.role;
}

/** 走 REST 建预分组（members 有序 = 名册顺序；`lifecycle` 只能在这里设，M24 / D80） */
async function createTeam(name: string, members: Array<{ roleId: string; lifecycle?: 'resident' | 'task' }>): Promise<any> {
  const { json } = await call(mounted, 'POST', '/teamagents/teams', { name, members });
  expect(json.error).toBeUndefined();
  return json.team;
}

/** 取 apply 注册的工具（直调 execute，等价模型侧调用） */
function toolNamed(name: string): RegisteredTool {
  const tool = mounted.tools.find((entry) => entry.name === name);
  if (tool === undefined) throw new Error(`apply 未注册工具 ${name}`);
  return tool;
}

/** 触发插件根注册的 subagent/end 监听器（payload 形状按宿主源码：id 即子会话 id） */
function fireSubagentEnd(info: unknown): void {
  const listeners = mounted.listeners.get('subagent/end');
  expect(listeners).toBeDefined();
  listeners![0]!(info);
}

/** 造一个临时会话工作区（测试 finally 删除） */
function tempCwd(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'teamagents-m8-cwd-'));
}

/** 合成会话事件（宿主 SessionEvent 形状；与 host-routes 的 fev 同口径） */
function syntheticEvent(type: string, seq: number, data: unknown): { type: string; seq: number; time: number; data: unknown } {
  return { type, seq, time: 1700000000000 + seq, data };
}

/** 成员 assistant/message 事件（含最终回复正文） */
function assistantEvent(seq: number, text: string): { type: string; seq: number; time: number; data: unknown } {
  return syntheticEvent('assistant/message', seq, {
    turn: 1,
    step: 1,
    message: { content: [{ type: 'text', text }], source: { kind: 'model', provider: 'p', model: 'm' } },
    stream: [],
  });
}

let mounted: Mounted;
let home: string;

beforeAll(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'teamagents-m8-home-'));
  process.env.TEAMAGENTS_HOME = home; // 绝不污染真实 ~/.teamagents
  mounted = mountHost();
});

afterAll(() => {
  mounted.dispose();
  closeDatabase();
  delete process.env.TEAMAGENTS_HOME;
  fs.rmSync(home, { recursive: true, force: true });
});

describe('M8 集成：enable → 会话临时目录 → 会话策略快照 → Lead 章程（§19.1/§19.2）', () => {
  it('POST enable（预分组方式）：建房间 + 真实临时目录 + .gitignore + roster lifecycle + Lead 章程绝对路径与「（单任务）」', async () => {
    const cwd = tempCwd();
    const sessionId = 'sess-m8-enable';
    try {
      const role = await createRole('OneShotWriter', {
        description: '单任务产出报告',
        prompt: '你是报告写手。',
      });
      const team = await createTeam('单任务小队', [{ roleId: role.id, lifecycle: 'task' }]);
      mounted.sessionQuery.value = blankSessions(sessionId);
      const agent = fakeAgent(sessionId, { cwd });
      mounted.agents.set(sessionId, agent);

      const { status, json } = await call(mounted, 'POST', `/teamagents/sessions/${sessionId}/enable`, { teamId: team.id });
      expect(status).toBe(200);
      expect(json).toEqual({ room: { sessionId, teamName: '单任务小队', memberCount: 1 } });

      // 临时目录真实存在，且 `.teamagents/.gitignore` 固定为 `*`
      const scratchDir = path.join(cwd, '.teamagents', sessionId);
      expect(fs.statSync(scratchDir).isDirectory()).toBe(true);
      expect(fs.readFileSync(path.join(cwd, '.teamagents', '.gitignore'), 'utf8').trim()).toBe('*');

      const state = (await call(mounted, 'GET', `/teamagents/sessions/${sessionId}`)).json;
      expect(state.enabled).toBe(true);
      expect(state.teamName).toBe('单任务小队');
      expect(state.scratchDir).toBe(scratchDir);
      expect(state.counts.messages).toBe(1); // 临时目录就绪 → 无降级 system 提示
      expect(state.roster).toHaveLength(1);
      expect(state.roster[0]).toMatchObject({
        name: 'OneShotWriter',
        lifecycle: 'task', // 分组生效值在 enable 时固化进快照（D29）
        memberStatus: 'not_started', // 惰性创建：enable 不拉起子代理（D13）
      });

      // Lead 章程（§19.2 / §19.1）：临时目录绝对路径 + 名册「（单任务）」标记
      expect(agent.sections).toHaveLength(1);
      const charter = agent.sections[0]!.input.text;
      expect(charter).toContain(`本会话临时目录（全群共享，产物与中间文件都放这里）：${scratchDir}`);
      expect(charter).toContain('- OneShotWriter：单任务产出报告（单任务）');
    } finally {
      mounted.agents.delete(sessionId);
      fs.rmSync(cwd, { recursive: true, force: true });
    }
  });
});

describe('M8 集成：单任务成员派发 → 本轮内复用 → 本轮结束退场 → 下一轮新子会话（§19.1 / D30；M24 / D80）', () => {
  it('teamagents_dispatch 走 spawn（成员章程注入）→ subagent/end(completed) 回 idle → 再派走 prompt 复用 → reset_team 收尾 → 下一轮新子会话', async () => {
    const cwd = tempCwd();
    const sessionId = 'sess-m8-dispatch';
    try {
      const role = await createRole('OneShotWorker', {
        description: '单任务干活',
        prompt: '你是任务成员。',
      });
      const team = await createTeam('任务小队', [{ roleId: role.id, lifecycle: 'task' }]);
      mounted.sessionQuery.value = blankSessions(sessionId);
      const agent = fakeAgent(sessionId, { cwd });
      mounted.agents.set(sessionId, agent);
      expect((await call(mounted, 'POST', `/teamagents/sessions/${sessionId}/enable`, { teamId: team.id })).status).toBe(200);
      const scratchDir = path.join(cwd, '.teamagents', sessionId);

      // 1) 首次派发：task + not_started → startActivation（不复用通道）
      // fake subagents 的 childId 是文件级递增计数，这里按本用例新增的调用取位置
      const activationsBefore = mounted.subagentStarts.length;
      const first = await toolNamed('teamagents_dispatch').execute(
        { role: 'OneShotWorker', task: '产出报告到临时目录' },
        { agent, signal: new AbortController().signal },
      );
      const firstChildId = mounted.subagentChildIds[activationsBefore]!;
      expect(first).toMatchObject({
        ok: true,
        member: { name: 'OneShotWorker', status: 'running', childSessionId: firstChildId },
      });
      expect(mounted.subagentStarts).toHaveLength(activationsBefore + 1);
      expect(mounted.subagentPrompts).toHaveLength(0); // 首次投递不 prompt

      const spec = mounted.subagentStarts[activationsBefore]!;
      expect(spec.provider).toBe('spawn');
      expect(spec.delivery).toBe('parent');
      expect(spec.parent).toBe(agent); // Lead live Agent 作 parent（宿主校验精确 live）
      const memberCharter = spec.prompt[0]!.text;
      expect(memberCharter).toContain('[TeamAgents 成员章程 · Host 注入]');
      // 成员章程（§19.2 / §19.1；M24 / D80）：临时目录段 + 单任务「本轮内复用」语义行
      expect(memberCharter).toContain(`本会话临时目录（临时文件与中间产物写这里）：${scratchDir}`);
      expect(memberCharter).toContain(
        '你是单任务成员：本轮任务内会一直复用本会话（可被反复派发，上下文保留）；本轮任务结束时退场，下一轮重新拉起。',
      );
      expect(memberCharter).toContain('[Lead 派发的任务]\n产出报告到临时目录');

      let state = (await call(mounted, 'GET', `/teamagents/sessions/${sessionId}`)).json;
      expect(state.roster[0].memberStatus).toBe('running');

      // 2) 宿主 subagent/end(completed) → 单任务成员回 idle（会话保留到本轮结束）+ system 消息
      fireSubagentEnd({ id: firstChildId, stopReason: 'completed' });
      state = (await call(mounted, 'GET', `/teamagents/sessions/${sessionId}`)).json;
      expect(state.roster[0].memberStatus).toBe('idle');
      const messages = (await call(mounted, 'GET', `/teamagents/sessions/${sessionId}/messages`)).json.messages;
      expect(messages.at(-1)).toMatchObject({
        kind: 'system',
        authorName: 'TeamAgents',
        content: 'OneShotWorker 已完成本轮这一步（会话保留到本轮结束）',
      });

      // 3) 本轮内再派：idle → prompt 复用同一子会话（不新开、上下文不丢）
      const activationsBeforeReuse = mounted.subagentStarts.length;
      const second = await toolNamed('teamagents_dispatch').execute(
        { role: 'OneShotWorker', task: '补一轮自测' },
        { agent, signal: new AbortController().signal },
      );
      expect(second.member.childSessionId).toBe(firstChildId);
      expect(mounted.subagentStarts).toHaveLength(activationsBeforeReuse); // 没有新拉起
      expect(mounted.subagentPrompts).toHaveLength(1);
      expect(mounted.subagentPrompts[0]!.childSessionId).toBe(firstChildId);
      state = (await call(mounted, 'GET', `/teamagents/sessions/${sessionId}`)).json;
      expect(state.roster[0].memberStatus).toBe('running');

      // 4) 本轮结束：reset_team 收尾单任务成员（子在跑 → 先中断）
      const reset = await toolNamed('teamagents_reset_team').execute({}, { agent, signal: new AbortController().signal });
      expect(reset).toMatchObject({ ok: true, cleared: 1, interrupted: 1 });
      state = (await call(mounted, 'GET', `/teamagents/sessions/${sessionId}`)).json;
      expect(state.roster[0].memberStatus).toBe('not_started');

      // 5) 下一轮派发：ended/not_started → 全新子会话（真实新 childId，dispatch_count 从 1 重新起算）
      const activationsBeforeNext = mounted.subagentStarts.length;
      const third = await toolNamed('teamagents_dispatch').execute(
        { role: 'OneShotWorker', task: '下一轮任务' },
        { agent, signal: new AbortController().signal },
      );
      const thirdChildId = mounted.subagentChildIds[activationsBeforeNext]!;
      expect(third.member.childSessionId).toBe(thirdChildId);
      expect(third.member.childSessionId).not.toBe(firstChildId);
      expect(mounted.subagentStarts).toHaveLength(activationsBeforeNext + 1);
      expect(mounted.subagentPrompts).toHaveLength(1); // 只有步骤 3 的那次复用

      // roster 工具（跨层读 dispatchCount = 投递总次数；reset 后从 1 重新起算）
      const roster = await toolNamed('teamagents_roster').execute({}, { agent });
      expect(roster.roster[0]).toMatchObject({ name: 'OneShotWorker', lifecycle: 'task', memberStatus: 'running', dispatchCount: 1 });
    } finally {
      mounted.agents.delete(sessionId);
      fs.rmSync(cwd, { recursive: true, force: true });
    }
  });
});

describe('M8 集成：产物识别 meta.artifacts（§19.3/D34）', () => {
  it('foldEvent 把临时目录下的绝对/相对路径并入 meta.artifacts；无产物消息 meta 不含 artifacts', async () => {
    const cwd = tempCwd();
    const sessionId = 'sess-m8-artifacts';
    try {
      const role = await createRole('ArtifactWorker', { description: '产出文件' });
      const team = await createTeam('产物小队', [{ roleId: role.id, lifecycle: 'task' }]);
      mounted.sessionQuery.value = blankSessions(sessionId);
      const agent = fakeAgent(sessionId, { cwd });
      mounted.agents.set(sessionId, agent);
      expect((await call(mounted, 'POST', `/teamagents/sessions/${sessionId}/enable`, { teamId: team.id })).status).toBe(200);

      // 先派一次活拿到成员子会话 id（产物来自该子会话的最终回复）
      await toolNamed('teamagents_dispatch').execute(
        { role: 'ArtifactWorker', task: '把结果写到临时目录' },
        { agent, signal: new AbortController().signal },
      );
      const childId = mounted.subagentChildIds.at(-1)!; // fake 的 childId 文件级递增，取本用例最新一次
      const scratchDir = path.join(cwd, '.teamagents', sessionId);
      const reportPath = path.join(scratchDir, 'out', 'report.md');
      fs.mkdirSync(path.dirname(reportPath), { recursive: true });
      fs.writeFileSync(reportPath, '# 报告\n');

      const db = openDatabase(); // Host 同一条连接（TEAMAGENTS_HOME 指向临时目录）
      const room = loadProjectionRoom(db, sessionId)!;
      expect(room.scratchDir).toBe(scratchDir);

      // 成员最终回复带产物绝对路径 → kind=member + meta.artifacts
      const projected = foldEvent(db, { sessionId: childId, event: assistantEvent(3, `已完成，产物：${reportPath}`), room });
      expect(projected).toMatchObject({ action: 'projected', kind: 'member' });
      // 无产物消息：同一子会话的普通回复 → 投影成功但 meta 为 null（不凭空造 artifacts）
      expect(foldEvent(db, { sessionId: childId, event: assistantEvent(4, '这次只有结论，没有文件。'), room })).toMatchObject({
        action: 'projected',
        kind: 'member',
      });
      // Lead 会话里的用户消息带相对前缀 `.teamagents/<roomId>/`：归一到临时目录绝对路径
      const userEvent = syntheticEvent('user/message', 5, {
        content: [{ type: 'text', text: '@ArtifactWorker 参考 .teamagents/sess-m8-artifacts/notes.md' }],
        source: { kind: 'user' },
      });
      expect(foldEvent(db, { sessionId, event: userEvent, room })).toMatchObject({ action: 'projected', kind: 'user' });

      const messages = (await call(mounted, 'GET', `/teamagents/sessions/${sessionId}/messages`)).json.messages;
      const memberMessages = messages.filter((message: any) => message.kind === 'member');
      expect(memberMessages).toHaveLength(2);
      expect(memberMessages[0].meta).toEqual({ artifacts: [reportPath] });
      expect(fs.existsSync(memberMessages[0].meta.artifacts[0])).toBe(true); // 产物真实落盘
      expect(memberMessages[1].meta ?? {}).not.toHaveProperty('artifacts');

      const userRow = messages.find((message: any) => message.kind === 'user');
      expect(userRow.meta).toMatchObject({
        mentions: ['ArtifactWorker'],
        artifacts: [path.join(scratchDir, 'notes.md')], // 相对路径归一
      });
    } finally {
      mounted.agents.delete(sessionId);
      fs.rmSync(cwd, { recursive: true, force: true });
    }
  });
});
