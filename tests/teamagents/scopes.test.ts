// M14-3 守门（D65，设计 §24.6 / §24.8 / §24.11）：writeScopes 建议性重叠提示。
//
// 覆盖：
// - normalizeWriteScopes 规范化矩阵（空白/反斜杠/前导 ./ / 重复斜杠/尾斜杠/空声明）与拒绝面
//   （绝对路径、.. 段、非数组/非字符串、空项、≤20 条、每条 ≤200 字符），拒绝走三段式
//   （FieldValidationError 的 summary + hint，state 由工具层补）；
// - overlaps 重叠矩阵（相等 / 以 '/' 为边界的目录前缀 / srcx 不重叠）；
// - findScopeConflicts 逐对比较、去重、稳定顺序；
// - 跨成员 running 重叠 → dispatch 结果附 writeScopeNotice（不写群消息、不阻塞派发）；
//   无重叠/非 running 成员/目标成员自身 → 不带该键；
// - 存储：派发成功（拉起与复用两条通道）把本次声明写进 room_members.write_scopes；
//   省略 = 覆盖为 []；
// - 工具面：input/output schema 与返回值一致（宿主严格校验，未声明键 = 整次调用失败）、
//   写域校验错误的三段式；
// - 迁移 v9：v8 库升级到 v10（write_scopes DEFAULT 回填 []、旧数据零损失、重开幂等）。
// 纪律：v8 旧库用临时文件 + 手工 apply 前 8 段迁移；不碰 TEAMAGENTS_HOME，不碰宿主，不真拉 Agent。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRole, createTeam, MIGRATIONS, migrateSchema, type IdGen } from '../../plugins/teamagents/src/db.js';
import {
  dispatchToMember,
  type DispatchDeps,
  type MemberDeliveryDeps,
  type SubagentActivationLike,
  type SubagentStartSpec,
  type SubagentPromptRequestLike,
  type SubagentsService,
} from '../../plugins/teamagents/src/dispatch.js';
import { mentionInRoom } from '../../plugins/teamagents/src/mention.js';
import {
  createPreStepRouter,
  type PreStepDecision,
  type PreStepMessage,
  type PreStepPayload,
} from '../../plugins/teamagents/src/route.js';
import {
  enableRoom,
  listRunningMemberWriteScopes,
  loadDispatchRoom,
  parseWriteScopes,
  type RoomEnableDeps,
} from '../../plugins/teamagents/src/rooms.js';
import {
  WRITE_SCOPE_LIMIT,
  WRITE_SCOPE_MAX_CHARS,
  findScopeConflicts,
  formatWriteScopeNotice,
  normalizeWriteScopes,
  overlaps,
} from '../../plugins/teamagents/src/scopes.js';
import { NodeSqliteDb } from '../../plugins/teamagents/src/sqlite.js';
import { registerLeadTools, type LeadToolsDeps } from '../../plugins/teamagents/src/tools.js';
import { FieldValidationError } from '../../plugins/teamagents/src/validation.js';

// ———————————————— 公共假件 ————————————————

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
    now: () => `2026-12-03T00:00:00.${String((tick += 1)).padStart(4, '0')}Z`,
  };
}

const ALWAYS: RoomEnableDeps = {
  sessionCheck: async () => ({ exists: true, blank: true }),
  gen: makeIdGen(),
};

interface FakeSubagents extends SubagentsService {
  starts: SubagentStartSpec[];
  prompts: SubagentPromptRequestLike[];
  /** reset_team 的 interrupt 通道（在跑 task 成员重置时用） */
  interrupts: string[];
}

function fakeSubagents(): FakeSubagents {
  const fake: FakeSubagents = {
    starts: [],
    prompts: [],
    interrupts: [],
    async startActivation(spec: SubagentStartSpec): Promise<SubagentActivationLike> {
      fake.starts.push(spec);
      return { childId: `child-${fake.starts.length}`, name: spec.name ?? `child-${fake.starts.length}`, messageId: `m-${fake.starts.length}` };
    },
    async prompt(request: SubagentPromptRequestLike): Promise<{ messageId?: unknown }> {
      fake.prompts.push(request);
      return { messageId: `mp-${fake.prompts.length}` };
    },
    interrupt(targetSessionId: string): void {
      fake.interrupts.push(targetSessionId);
    },
  };
  return fake;
}

/** 写域校验拒绝断言：返回 FieldValidationError 便于逐段检查三段式前两段 */
function scopeError(raw: unknown): FieldValidationError {
  try {
    normalizeWriteScopes(raw);
  } catch (error) {
    expect(error).toBeInstanceOf(FieldValidationError);
    return error as FieldValidationError;
  }
  throw new Error(`应当拒绝：${JSON.stringify(raw)}`);
}

describe('normalizeWriteScopes：规范化矩阵（设计 §24.6）', () => {
  it('空声明：undefined / [] → []（不参与比较，行为与 v1.7.0 一致）', () => {
    expect(normalizeWriteScopes(undefined)).toEqual([]);
    expect(normalizeWriteScopes([])).toEqual([]);
  });

  it('去首尾空白、反斜杠 → 正斜杠、去前导 ./、合并重复斜杠、去尾斜杠', () => {
    expect(normalizeWriteScopes([' plugins\\teamagents\\src '])).toEqual(['plugins/teamagents/src']);
    expect(normalizeWriteScopes(['./src'])).toEqual(['src']);
    expect(normalizeWriteScopes(['././plugins/teamagents/'])).toEqual(['plugins/teamagents']);
    expect(normalizeWriteScopes(['src//a///b.ts'])).toEqual(['src/a/b.ts']);
    expect(normalizeWriteScopes(['./src//a///b.ts/'])).toEqual(['src/a/b.ts']);
  });

  it('顺序原样保留，规范化不改大小写（跨平台大小写语义不归本层）', () => {
    expect(normalizeWriteScopes(['Tests/A.ts', ' plugins/teamagents/src ', 'src'])).toEqual([
      'Tests/A.ts',
      'plugins/teamagents/src',
      'src',
    ]);
  });

  it('仅去首尾空白：路径内部空格保留（文件名可以含空格）', () => {
    expect(normalizeWriteScopes(['  src/my file.ts  '])).toEqual(['src/my file.ts']);
  });

  it('按路径等价归一（M4 修复轮 1）：a/./b → a/b、.//src → src，归一后去重（保序）', () => {
    expect(normalizeWriteScopes(['a/./b'])).toEqual(['a/b']);
    expect(normalizeWriteScopes(['.//src'])).toEqual(['src']);
    expect(normalizeWriteScopes(['src', './src/', 'src/a', 'src///a'])).toEqual(['src', 'src/a']);
    // 归一后等价 ⇒ 与直接写法判重叠（重叠判定只看归一后的路径）
    expect(overlaps(normalizeWriteScopes(['a/./b'])[0]!, 'a/b')).toBe(true);
    expect(normalizeWriteScopes(['.//src'])[0]).toBe('src');
  });

  it('边界：恰好 20 条 / 每条 200 字符通过', () => {
    const twenty = Array.from({ length: WRITE_SCOPE_LIMIT }, (_unused, index) => `src/dir-${index}`);
    expect(normalizeWriteScopes(twenty)).toEqual(twenty);
    const exactly = 'a'.repeat(WRITE_SCOPE_MAX_CHARS);
    expect(normalizeWriteScopes([exactly])).toEqual([exactly]);
  });
});

describe('normalizeWriteScopes：拒绝面（三段式，错在哪 + 正确姿势）', () => {
  it('拒绝绝对路径：/ 开头与盘符开头（含 ./ 前缀的绝对路径、盘符相对路径 C:foo）', () => {
    for (const raw of [['/abs/path'], ['C:\\work\\x'], ['C:/work/x'], ['./C:/work/x'], ['C:foo'], ['///server/share']]) {
      const error = scopeError(raw);
      expect(error.issue.field).toBe('writeScopes');
      expect(error.issue.summary).toContain('绝对路径');
      expect(error.issue.hint).toContain('工作区相对路径');
    }
  });

  it('拒绝任何 .. 段（向上跳出工作区）', () => {
    for (const raw of [['..'], ['../x'], ['src/../x'], ['a/b/../../c'], ['src\\..\\x']]) {
      const error = scopeError(raw);
      expect(error.issue.summary).toContain('..');
      expect(error.issue.hint).toContain('工作区');
    }
  });

  it('拒绝非数组 / 含非字符串 / 规范化后为空项', () => {
    expect(scopeError('src').issue.summary).toContain('必须是字符串数组');
    expect(scopeError({ scopes: ['src'] }).issue.summary).toContain('必须是字符串数组');
    expect(scopeError([42]).issue.summary).toContain('第 1 项不是字符串');
    expect(scopeError(['src', null]).issue.summary).toContain('第 2 项不是字符串');
    expect(scopeError(['   ']).issue.summary).toContain('归一后为空');
    expect(scopeError(['.']).issue.summary).toContain('归一后为空');
  });

  it('拒绝超过 20 条', () => {
    const tooMany = Array.from({ length: WRITE_SCOPE_LIMIT + 1 }, (_unused, index) => `src/${index}`);
    const error = scopeError(tooMany);
    expect(error.issue.summary).toContain(`最多 ${WRITE_SCOPE_LIMIT} 条`);
    expect(error.issue.summary).toContain(`收到 ${WRITE_SCOPE_LIMIT + 1} 条`);
  });

  it('拒绝单条超过 200 字符（按归一后长度计）', () => {
    const error = scopeError([`src/${'a'.repeat(WRITE_SCOPE_MAX_CHARS)}`]);
    expect(error.issue.summary).toContain('过长');
    expect(error.issue.summary).toContain(`上限 ${WRITE_SCOPE_MAX_CHARS}`);
  });
});

describe('overlaps：重叠矩阵（相等或以 / 为边界的目录前缀）', () => {
  it('相等 / 目录前缀（双向）', () => {
    expect(overlaps('src', 'src')).toBe(true);
    expect(overlaps('src', 'src/a.ts')).toBe(true);
    expect(overlaps('src/a.ts', 'src')).toBe(true);
    expect(overlaps('plugins/teamagents/src', 'plugins/teamagents/src/tools.ts')).toBe(true);
  });

  it('边界：srcx 与 src/a 不重叠；不同子目录不重叠；空串不重叠', () => {
    expect(overlaps('srcx', 'src/a')).toBe(false);
    expect(overlaps('src/a', 'src/b')).toBe(false);
    expect(overlaps('src', 'src-x')).toBe(false);
    expect(overlaps('', 'src')).toBe(false);
    expect(overlaps('src', '')).toBe(false);
  });
});

describe('findScopeConflicts：逐对比较、去重、稳定顺序（设计 §24.6）', () => {
  const others = [
    { name: 'Dev', scopes: ['plugins/teamagents/src', 'tests'] },
    { name: 'Reviewer', scopes: ['plugins/teamagents'] },
  ];

  it('同一路径 / 目录前缀都算重叠，按成员顺序稳定产出', () => {
    expect(findScopeConflicts(['tests/teamagents/scopes.test.ts', 'plugins/teamagents/src/tools.ts'], others)).toEqual([
      { name: 'Dev', mine: 'plugins/teamagents/src/tools.ts', theirs: 'plugins/teamagents/src' },
      { name: 'Dev', mine: 'tests/teamagents/scopes.test.ts', theirs: 'tests' },
      { name: 'Reviewer', mine: 'plugins/teamagents/src/tools.ts', theirs: 'plugins/teamagents' },
    ]);
  });

  it('去重：同一 (成员, mine, theirs) 只出现一次（本次声明重复/对方声明重复都不重复报）', () => {
    const conflicts = findScopeConflicts(
      ['src', 'src'],
      [
        { name: 'Dev', scopes: ['src', 'src'] },
        { name: 'Dev', scopes: ['src'] },
      ],
    );
    expect(conflicts).toEqual([{ name: 'Dev', mine: 'src', theirs: 'src' }]);
  });

  it('无重叠 / 空声明 → 空数组', () => {
    expect(findScopeConflicts([], others)).toEqual([]);
    expect(findScopeConflicts(['docs'], others)).toEqual([]);
  });

  it('提示文案：一行内列对方成员与重叠路径，并明确只提示不阻止', () => {
    const notice = formatWriteScopeNotice(findScopeConflicts(['src/a.ts'], [{ name: 'Dev', scopes: ['src'] }]));
    expect(notice).not.toContain('\n');
    expect(notice).toContain('Dev');
    expect(notice).toContain('src/a.ts');
    expect(notice).toContain('只提示不阻止');
    expect(formatWriteScopeNotice([])).toBe('');
  });
});

// ———————————————— 服务层：落库 + 重叠提示 ————————————————

interface RoomHarness {
  db: NodeSqliteDb;
  roomId: string;
  devRoleId: string;
  archRoleId: string;
  subagents: FakeSubagents;
  deps: DispatchDeps;
}

async function seedRoom(): Promise<RoomHarness> {
  const db = openMemoryDb();
  const gen = makeIdGen();
  const dev = createRole(db, { name: 'Dev', description: '写代码' }, gen);
  const arch = createRole(db, { name: 'Architect', description: '设计' }, gen);
  const roomId = 'room-scopes';
  await enableRoom(db, { sessionId: roomId, teamId: undefined, roleIds: [dev.id, arch.id] }, ALWAYS);
  const subagents = fakeSubagents();
  let request = 0;
  const deps: DispatchDeps = {
    subagents,
    gen,
    requestId: () => `req-${(request += 1)}`,
  };
  return { db, roomId, devRoleId: dev.id, archRoleId: arch.id, subagents, deps };
}

function dispatch(h: RoomHarness, role: string, extra: { writeScopes?: readonly string[]; task?: string } = {}) {
  return dispatchToMember(
    h.db,
    {
      sessionId: h.roomId,
      role,
      task: extra.task ?? '干活',
      parent: { id: h.roomId },
      ...(extra.writeScopes === undefined ? {} : { writeScopes: extra.writeScopes }),
    },
    h.deps,
  );
}

function memberRow(h: RoomHarness, roleId: string): {
  write_scopes: string;
  member_status: string;
  dispatch_count: number;
  child_session_id: string | null;
} {
  return h.db
    .prepare('SELECT write_scopes, member_status, dispatch_count, child_session_id FROM room_members WHERE room_id = ? AND role_id = ?')
    .get(h.roomId, roleId) as {
    write_scopes: string;
    member_status: string;
    dispatch_count: number;
    child_session_id: string | null;
  };
}

function roomMessageContents(h: RoomHarness): string[] {
  return (h.db.prepare('SELECT content FROM room_messages WHERE room_id = ? ORDER BY seq ASC').all(h.roomId) as Array<{ content: string }>).map(
    (row) => row.content,
  );
}

describe('dispatch：写域落库（拉起/复用两条通道，省略 = 覆盖为 []）', () => {
  it('拉起成功：规范化后的声明写进成员行，结果不带提示（没有其它 running 成员）', async () => {
    const h = await seedRoom();
    try {
      const result = await dispatch(h, 'Dev', { writeScopes: [' plugins\\teamagents\\src\\ '] });
      expect(result.member.status).toBe('running');
      expect('writeScopeNotice' in result).toBe(false);
      expect(memberRow(h, h.devRoleId)).toMatchObject({
        member_status: 'running',
        dispatch_count: 1,
        write_scopes: '["plugins/teamagents/src"]',
      });
      expect(parseWriteScopes(memberRow(h, h.devRoleId).write_scopes)).toEqual(['plugins/teamagents/src']);
    } finally {
      h.db.close();
    }
  });

  it('省略 writeScopes：本次声明覆盖为 []（下次派发没有「上次声明」残留）', async () => {
    const h = await seedRoom();
    try {
      await dispatch(h, 'Dev', { writeScopes: ['plugins/teamagents/src'] });
      // 让成员回到可复用的 idle（模拟收到完成通知后的状态），保留 child 会话 = 走复用通道
      h.db.prepare("UPDATE room_members SET member_status = 'idle' WHERE room_id = ? AND role_id = ?").run(h.roomId, h.devRoleId);
      const result = await dispatch(h, 'Dev');
      expect(h.subagents.prompts).toHaveLength(1); // 复用通道
      expect(result.member.status).toBe('running');
      expect(memberRow(h, h.devRoleId)).toMatchObject({ member_status: 'running', dispatch_count: 2, write_scopes: '[]' });
    } finally {
      h.db.close();
    }
  });

  it('复用成功同样覆盖声明；非法写域拒绝且不动成员行/不投递', async () => {
    const h = await seedRoom();
    try {
      await dispatch(h, 'Dev', { writeScopes: ['src'] });
      h.db.prepare("UPDATE room_members SET member_status = 'idle' WHERE room_id = ? AND role_id = ?").run(h.roomId, h.devRoleId);
      await dispatch(h, 'Dev', { writeScopes: ['src/reuse.ts'] });
      expect(memberRow(h, h.devRoleId).write_scopes).toBe('["src/reuse.ts"]');

      const before = memberRow(h, h.archRoleId);
      const promptsBefore = h.subagents.prompts.length;
      await expect(dispatch(h, 'Architect', { writeScopes: ['/abs'] })).rejects.toBeInstanceOf(FieldValidationError);
      expect(memberRow(h, h.archRoleId)).toEqual(before);
      expect(h.subagents.prompts.length).toBe(promptsBefore);
      expect(h.subagents.starts).toHaveLength(1); // 只拉起过 Dev
    } finally {
      h.db.close();
    }
  });
});

describe('dispatch：跨成员重叠提示（只提示不阻止、不写群消息）', () => {
  it('命中其它 running 成员 → 结果附一行提示；派发照常成功、群消息不含提示文案', async () => {
    const h = await seedRoom();
    try {
      await dispatch(h, 'Dev', { writeScopes: ['plugins/teamagents/src', 'tests'] });
      const result = await dispatch(h, 'Architect', { writeScopes: ['plugins/teamagents/src/tools.ts', 'docs'] });
      expect(result.member.status).toBe('running');
      expect(typeof result.writeScopeNotice).toBe('string');
      expect(result.writeScopeNotice).toContain('Dev');
      expect(result.writeScopeNotice).toContain('plugins/teamagents/src/tools.ts');
      expect(result.writeScopeNotice).not.toContain('tests'); // 未重叠的声明不进提示
      expect(roomMessageContents(h).some((content) => content.includes('写域重叠'))).toBe(false);
      // 「不阻塞」：两名成员都是 running，且本次成员行已落库
      expect(memberRow(h, h.devRoleId).member_status).toBe('running');
      expect(memberRow(h, h.archRoleId).member_status).toBe('running');
    } finally {
      h.db.close();
    }
  });

  it('无重叠 / 未声明写域 → 不带 writeScopeNotice 键', async () => {
    const h = await seedRoom();
    try {
      await dispatch(h, 'Dev', { writeScopes: ['plugins/teamagents/src'] });
      const noOverlap = await dispatch(h, 'Architect', { writeScopes: ['tests/teamagents'] });
      expect('writeScopeNotice' in noOverlap).toBe(false);

      h.db.prepare("UPDATE room_members SET member_status = 'idle' WHERE room_id = ? AND role_id = ?").run(h.roomId, h.archRoleId);
      const undeclared = await dispatch(h, 'Architect');
      expect('writeScopeNotice' in undeclared).toBe(false);
    } finally {
      h.db.close();
    }
  });

  it('非 running 成员不参与比较（已结束成员的残留声明不告警）', async () => {
    const h = await seedRoom();
    try {
      await dispatch(h, 'Dev', { writeScopes: ['src'] });
      h.db.prepare("UPDATE room_members SET member_status = 'ended' WHERE room_id = ? AND role_id = ?").run(h.roomId, h.devRoleId);
      const result = await dispatch(h, 'Architect', { writeScopes: ['src/a.ts'] });
      expect('writeScopeNotice' in result).toBe(false);
    } finally {
      h.db.close();
    }
  });

  it('目标成员自身被排除（同一成员自身的多次派发不告警）', async () => {
    const h = await seedRoom();
    try {
      await dispatch(h, 'Dev', { writeScopes: ['src/a.ts'] });
      // 目标成员排除：Dev 自己的 running 行不进比较集
      expect(listRunningMemberWriteScopes(h.db, h.roomId, h.devRoleId)).toEqual([]);
      // 换一个排除对象时 Dev 出现在输入集里（证明上面的空数组来自排除而非没数据）
      expect(listRunningMemberWriteScopes(h.db, h.roomId, h.archRoleId)).toEqual([
        { roleId: h.devRoleId, name: 'Dev', scopes: ['src/a.ts'] },
      ]);
      expect(loadDispatchRoom(h.db, h.roomId)?.members.find((member) => member.roleId === h.devRoleId)?.memberStatus).toBe('running');
    } finally {
      h.db.close();
    }
  });
});

// ———————————————— 工具面：schema 与三段式 ————————————————

interface RegisteredTool {
  name: string;
  parameters: Record<string, unknown>;
  output?: { schema: Record<string, unknown> };
  execute: (args: unknown, exec: unknown) => Promise<unknown>;
  when: (context: { agent?: { id?: unknown } }) => boolean;
}

interface ToolHarness {
  db: NodeSqliteDb;
  tools: RegisteredTool[];
  devRoleId: string;
  archRoleId: string;
  dispose: () => void;
}

const ROOM = 'room-tool-scopes';
const EXEC = { agent: { id: ROOM, marker: 'live-lead' }, signal: new AbortController().signal };

async function mountHarness(): Promise<ToolHarness> {
  const db = openMemoryDb();
  const gen = makeIdGen();
  const dev = createRole(db, { name: 'Dev', description: '写代码' }, gen);
  const arch = createRole(db, { name: 'Architect', description: '设计' }, gen);
  await enableRoom(db, { sessionId: ROOM, teamId: undefined, roleIds: [dev.id, arch.id] }, ALWAYS);
  const tools: RegisteredTool[] = [];
  let request = 0;
  const deps: LeadToolsDeps = {
    openDb: () => db,
    gen,
    subagents: fakeSubagents(),
    requestId: () => `req-${(request += 1)}`,
  };
  const ctx = {
    tools: {
      register(definition: Omit<RegisteredTool, 'when'>, options: { when: RegisteredTool['when'] }) {
        tools.push({ ...definition, when: options.when });
        return () => {};
      },
    },
  };
  const dispose = registerLeadTools(ctx as never, deps);
  return { db, tools, devRoleId: dev.id, archRoleId: arch.id, dispose };
}

function toolOf(h: ToolHarness, name: string): RegisteredTool {
  const tool = h.tools.find((entry) => entry.name === name);
  if (tool === undefined) throw new Error(`工具 ${name} 未注册`);
  return tool;
}

describe('teamagents_dispatch 工具面：writeScopes 参数与 writeScopeNotice 输出键（宿主严格校验）', () => {
  it('input schema 声明 writeScopes（数组/字符串/maxItems 从常量插值）', async () => {
    const real = await mountHarness();
    try {
      const tool = toolOf(real, 'teamagents_dispatch');
      const properties = (tool.parameters as { properties: Record<string, Record<string, unknown>> }).properties;
      expect(properties.writeScopes).toMatchObject({
        type: 'array',
        items: { type: 'string' },
        // M1 修复轮 1：上限只来自 scopes.ts 常量（去掉「上限双真源」）
        maxItems: WRITE_SCOPE_LIMIT,
      });
      const description = properties.writeScopes!.description as string;
      expect(description).toContain(`≤${WRITE_SCOPE_LIMIT} 条`);
      expect(description).toContain(`≤${WRITE_SCOPE_MAX_CHARS} 字符`);
    } finally {
      real.dispose();
      real.db.close();
    }
  });

  it('输出键与 output.schema 一致：命中重叠时 writeScopeNotice 在 schema properties 内（不是 required）', async () => {
    const h = await mountHarness();
    try {
      const tool = toolOf(h, 'teamagents_dispatch');
      await tool.execute({ role: 'Dev', task: '实现', writeScopes: ['plugins/teamagents/src'] }, EXEC);
      const value = (await tool.execute(
        { role: 'Architect', task: '并行实现', writeScopes: ['plugins/teamagents/src/tools.ts'] },
        EXEC,
      )) as Record<string, unknown>;
      const schema = tool.output!.schema as { properties: Record<string, unknown>; required: string[] };
      for (const key of Object.keys(value)) expect(Object.keys(schema.properties)).toContain(key);
      expect(Object.keys(schema.properties)).toContain('writeScopeNotice');
      expect(schema.required).not.toContain('writeScopeNotice');
      expect(typeof value.writeScopeNotice).toBe('string');
    } finally {
      h.dispose();
      h.db.close();
    }
  });

  it('写域校验失败 → 工具三段式（错在哪 + 正确姿势 + 当前状态），不投递、不落库', async () => {
    const h = await mountHarness();
    try {
      const tool = toolOf(h, 'teamagents_dispatch');
      const error = (await tool
        .execute({ role: 'Dev', task: '实现', writeScopes: ['C:\\work\\x'] }, EXEC)
        .then(
          () => {
            throw new Error('应当拒绝');
          },
          (caught: unknown) => caught as Error,
        )) as Error;
      expect(error.message).toContain('绝对路径');
      expect(error.message).toContain('工作区相对路径');
      expect(error.message).toContain('请求未被处理，数据未改动。');
      const row = h.db.prepare('SELECT member_status, dispatch_count, write_scopes FROM room_members WHERE room_id = ? AND role_id = ?').get(
        ROOM,
        h.devRoleId,
      ) as { member_status: string; dispatch_count: number; write_scopes: string };
      expect(row).toEqual({ member_status: 'not_started', dispatch_count: 0, write_scopes: '[]' });
    } finally {
      h.dispose();
      h.db.close();
    }
  });

  it('teamagents_roster：running 且声明非空时带出 writeScopes，其余成员省略该键', async () => {
    const h = await mountHarness();
    try {
      await toolOf(h, 'teamagents_dispatch').execute({ role: 'Dev', task: '实现', writeScopes: ['src'] }, EXEC);
      const value = (await toolOf(h, 'teamagents_roster').execute({}, EXEC)) as {
        roster: Array<Record<string, unknown>>;
      };
      const dev = value.roster.find((entry) => entry.name === 'Dev');
      const arch = value.roster.find((entry) => entry.name === 'Architect');
      expect(dev?.writeScopes).toEqual(['src']);
      expect(arch === undefined || !('writeScopes' in arch)).toBe(true);
      // M2 修复轮 1：非 running 成员即使行里残留声明也不得带出（删掉 running 门这条会红）
      h.db.prepare("UPDATE room_members SET member_status = 'ended' WHERE room_id = ? AND role_id = ?").run(ROOM, h.devRoleId);
      const afterEnd = (await toolOf(h, 'teamagents_roster').execute({}, EXEC)) as {
        roster: Array<Record<string, unknown>>;
      };
      const endedDev = afterEnd.roster.find((entry) => entry.name === 'Dev');
      expect(endedDev === undefined || !('writeScopes' in endedDev)).toBe(true);
      // schema 面：可选键已声明（否则宿主 strict 校验会整次失败）
      const schema = toolOf(h, 'teamagents_roster').output!.schema as {
        properties: { roster: { items: { properties: Record<string, unknown>; required: string[] } } };
      };
      expect(Object.keys(schema.properties.roster.items.properties)).toContain('writeScopes');
      expect(schema.properties.roster.items.required).not.toContain('writeScopes');
    } finally {
      h.dispose();
      h.db.close();
    }
  });
});

// ———————————————— 所有投递通道都刷新 write_scopes（I1 修复轮 1） ————————————————

function writeScopesOf(db: NodeSqliteDb, roomId: string, roleId: string): string {
  return (
    db.prepare('SELECT write_scopes FROM room_members WHERE room_id = ? AND role_id = ?').get(roomId, roleId) as {
      write_scopes: string;
    }
  ).write_scopes;
}

/** 只含一个单任务（task）成员的装配（reset_team 的目标：单任务成员会被清理簿记） */
async function mountTaskHarness(): Promise<{
  db: NodeSqliteDb;
  tools: RegisteredTool[];
  subagents: FakeSubagents;
  workerRoleId: string;
  dispose: () => void;
}> {
  const db = openMemoryDb();
  const gen = makeIdGen();
  const worker = createRole(db, { name: 'Worker', description: '单任务' }, gen);
  // 会话策略只能由预分组设置（M24 / D80：角色库已无 lifecycle）
  const team = createTeam(db, { name: '单任务组', members: [{ roleId: worker.id, lifecycle: 'task' }] }, gen);
  await enableRoom(db, { sessionId: ROOM, teamId: team.id }, ALWAYS);
  const tools: RegisteredTool[] = [];
  const subagents = fakeSubagents();
  let request = 0;
  const deps: LeadToolsDeps = {
    openDb: () => db,
    gen,
    subagents,
    requestId: () => `req-${(request += 1)}`,
  };
  const ctx = {
    tools: {
      register(definition: Omit<RegisteredTool, 'when'>, options: { when: RegisteredTool['when'] }) {
        tools.push({ ...definition, when: options.when });
        return () => {};
      },
    },
  };
  const dispose = registerLeadTools(ctx as never, deps);
  return { db, tools, subagents, workerRoleId: worker.id, dispose };
}

describe('所有投递通道都刷新 write_scopes（I1：每次派发覆盖为本次声明，省略 = []）', () => {
  it('流水线阶段派发：未声明 → 该成员行 write_scopes 清成 []（旧声明不复活、不产生假阳性提示）', async () => {
    const h = await mountHarness();
    try {
      await toolOf(h, 'teamagents_dispatch').execute(
        { role: 'Dev', task: '声明写域', writeScopes: ['plugins/teamagents/src'] },
        EXEC,
      );
      expect(writeScopesOf(h.db, ROOM, h.devRoleId)).toBe('["plugins/teamagents/src"]');
      await toolOf(h, 'teamagents_pipeline_create').execute(
        { stages: [{ id: 'dev', role: 'Dev', kind: 'work' }], tasks: [{ title: '实现登录' }] },
        EXEC,
      );
      // 阶段派发走 deliverToMember（无 writeScopes）→ 无条件覆盖 []
      expect(writeScopesOf(h.db, ROOM, h.devRoleId)).toBe('[]');
    } finally {
      h.dispose();
      h.db.close();
    }
  });

  it('成员 mention 通道：未声明 → 目标成员行 write_scopes 清成 []（@ 路由同走 deliverToMember）', async () => {
    const h = await seedRoom();
    try {
      await dispatch(h, 'Dev', { writeScopes: ['plugins/a'] }); // caller 子会话 = child-1
      await dispatch(h, 'Architect', { writeScopes: ['src'] }); // 目标已 running + 有声明
      expect(memberRow(h, h.archRoleId).write_scopes).toBe('["src"]');
      const delivery: MemberDeliveryDeps = h.deps;
      await mentionInRoom(
        h.db,
        { callerSessionId: 'child-1', caller: { id: 'child-1' }, role: 'Architect', content: '交接：请接手' },
        { delivery, leadAgentOf: () => ({ id: h.roomId }) },
      );
      expect(memberRow(h, h.archRoleId).write_scopes).toBe('[]');
    } finally {
      h.db.close();
    }
  });

  it('用户 @ 路由通道（真实 pre-step 路由器）：未声明 → 目标成员行 write_scopes 清成 []', async () => {
    const h = await seedRoom();
    try {
      await dispatch(h, 'Dev', { writeScopes: ['plugins/a'] });
      await dispatch(h, 'Architect', { writeScopes: ['src/old.ts'] }); // 目标已 running + 旧声明
      expect(memberRow(h, h.archRoleId).write_scopes).toBe('["src/old.ts"]');
      const childBefore = memberRow(h, h.archRoleId).child_session_id;
      const promptsBefore = h.subagents.prompts.length;

      // 真实 pre-step 路由器：用户消息 @Architect → routeDecision → deliverToTarget → deliverToMember
      const router = createPreStepRouter({ openDb: () => h.db, delivery: h.deps });
      const message: PreStepMessage = {
        id: 'route-msg-1',
        role: 'user',
        content: [{ type: 'text', text: '@Architect 这轮请接手' }],
        source: { kind: 'user' },
      };
      const decision: PreStepDecision = { kind: 'enter', messages: [message] };
      const payload: PreStepPayload = { agent: { id: h.roomId }, messages: [message] };
      await router(payload, async () => decision);

      // 投递成功（复用既有 child），写域声明被本次未声明覆盖为空
      expect(memberRow(h, h.archRoleId)).toMatchObject({
        write_scopes: '[]',
        member_status: 'running',
        child_session_id: childBefore,
      });
      expect(h.subagents.prompts.length).toBe(promptsBefore + 1);
    } finally {
      h.db.close();
    }
  });

  it('reset_team：单任务成员重拉前旧声明一并清空（write_scopes = []），行回「未激活」', async () => {
    const h = await mountTaskHarness();
    try {
      await toolOf(h, 'teamagents_dispatch').execute({ role: 'Worker', task: '实现', writeScopes: ['src'] }, EXEC);
      expect(writeScopesOf(h.db, ROOM, h.workerRoleId)).toBe('["src"]');
      await toolOf(h, 'teamagents_reset_team').execute({}, EXEC);
      expect(writeScopesOf(h.db, ROOM, h.workerRoleId)).toBe('[]');
      const row = h.db
        .prepare('SELECT member_status, child_session_id FROM room_members WHERE room_id = ? AND role_id = ?')
        .get(ROOM, h.workerRoleId) as { member_status: string; child_session_id: string | null };
      expect(row).toEqual({ member_status: 'not_started', child_session_id: null });
      expect(h.subagents.interrupts).toHaveLength(1);
    } finally {
      h.dispose();
      h.db.close();
    }
  });
});

// ———————————————— 迁移 v8 → v9 ————————————————

function openRawV8Database(file: string): void {
  const raw = new DatabaseSync(file);
  raw.exec('PRAGMA foreign_keys = ON');
  for (const migration of MIGRATIONS.slice(0, 8)) raw.exec(migration);
  for (const version of [1, 2, 3, 4, 5, 6, 7, 8]) {
    raw.prepare('INSERT INTO ta_migrations (version, applied_at) VALUES (?, ?)').run(version, '2026-12-02T00:00:00.0000Z');
  }
  raw
    .prepare(
      'INSERT INTO roles (id, name, description, prompt, provider, model, reasoning_effort, color, sort, enabled, lifecycle, agent_preset, avatar, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .run('role-old', 'OldDev', '老角色', '旧章程', '', '', '', 'blue', 0, 1, 'task', '', 'bun', 't0', 't0');
  raw
    .prepare(
      "INSERT INTO rooms (id, team_id, team_name, status, enabled_at, last_activity, scratch_dir) VALUES ('s-old', NULL, '旧组', 'active', 't0', 't1', NULL)",
    )
    .run();
  raw
    .prepare(
      "INSERT INTO room_members (room_id, role_id, snapshot, child_session_id, child_name, member_status, joined_at, last_active_at, dispatch_count) VALUES ('s-old', 'role-old', '{\"name\":\"OldDev\"}', 'child-old', 'olddev', 'idle', 't0', 't1', 3)",
    )
    .run();
  raw.exec('PRAGMA user_version = 8');
  raw.close();
}

function migrationVersions(db: NodeSqliteDb): number[] {
  return (db.prepare('SELECT version FROM ta_migrations ORDER BY version ASC').all() as Array<{ version: number }>).map(
    (row) => row.version,
  );
}

let tmp: string;

beforeAll(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'teamagents-scopes-'));
});

afterAll(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('迁移 v9–v12（write_scopes 只追加；v11 删 roles.lifecycle；v12 加 M26 流程列）', () => {
  it("新库：write_scopes NOT NULL DEFAULT '[]'（PRAGMA table_info）", () => {
    const db = openMemoryDb();
    const columns = db.prepare('PRAGMA table_info(room_members)').all() as Array<{
      name: string;
      notnull: number;
      dflt_value: string | null;
    }>;
    expect(columns.find((column) => column.name === 'write_scopes')).toMatchObject({ notnull: 1, dflt_value: "'[]'" });
    expect(db.userVersion()).toBe(12);
    // M26 / D82–D84（v12）：流程声明 + 循环状态四列全部 NOT NULL 且带 DEFAULT；
    // teams.flow_template 是分组侧声明，其余三列 + plan_review 是房间侧快照/运行时状态
    const roomColumns = db.prepare('PRAGMA table_info(rooms)').all() as Array<{
      name: string;
      notnull: number;
      dflt_value: string | null;
    }>;
    expect(roomColumns.find((column) => column.name === 'flow_decl')).toMatchObject({ notnull: 1, dflt_value: "''" });
    expect(roomColumns.find((column) => column.name === 'loop_state')).toMatchObject({ notnull: 1, dflt_value: "'idle'" });
    expect(roomColumns.find((column) => column.name === 'loop_task')).toMatchObject({ notnull: 1, dflt_value: "''" });
    expect(roomColumns.find((column) => column.name === 'plan_review')).toMatchObject({ notnull: 1, dflt_value: "''" });
    const teamColumns = db.prepare('PRAGMA table_info(teams)').all() as Array<{
      name: string;
      notnull: number;
      dflt_value: string | null;
    }>;
    expect(teamColumns.find((column) => column.name === 'flow_template')).toMatchObject({ notnull: 1, dflt_value: "''" });
    db.close();
  });

  it('v8 库升级到 v12：旧数据零损失、write_scopes 由 DEFAULT 回填 []、roles.lifecycle 删列、v12 流程列回填零值、重开幂等', () => {
    const file = path.join(tmp, 'v8-upgrade.db');
    openRawV8Database(file);

    const db = new NodeSqliteDb(file);
    migrateSchema(db);
    expect(db.userVersion()).toBe(12);
    expect(migrationVersions(db)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    // 旧成员行逐字段零损失 + 新列回填 []（不参与重叠比较，行为与 v1.7.0 一致）
    const member = db
      .prepare(
        'SELECT room_id, role_id, snapshot, child_session_id, child_name, member_status, joined_at, last_active_at, dispatch_count, write_scopes FROM room_members WHERE room_id = ?',
      )
      .get('s-old') as Record<string, unknown>;
    expect(member).toEqual({
      room_id: 's-old',
      role_id: 'role-old',
      snapshot: '{"name":"OldDev"}',
      child_session_id: 'child-old',
      child_name: 'olddev',
      member_status: 'idle',
      joined_at: 't0',
      last_active_at: 't1',
      dispatch_count: 3,
      write_scopes: '[]',
    });
    // v11：roles.lifecycle 删列（角色库不再有会话策略）；其余角色字段零损失
    const roleColumns = (db.prepare('PRAGMA table_info(roles)').all() as Array<{ name: string }>).map((column) => column.name);
    expect(roleColumns).not.toContain('lifecycle');
    expect(db.prepare('SELECT name, avatar FROM roles WHERE id = ?').get('role-old')).toEqual({ name: 'OldDev', avatar: 'bun' });
    expect((db.prepare('SELECT team_name FROM rooms WHERE id = ?').get('s-old') as { team_name: string }).team_name).toBe('旧组');
    // v12（M26）：旧房间由 DEFAULT 回填「未启用流程 + 空闲循环 + 无批准」——旧房间行为逐条不变
    expect(
      db.prepare('SELECT flow_decl, loop_state, loop_task, plan_review FROM rooms WHERE id = ?').get('s-old'),
    ).toEqual({ flow_decl: '', loop_state: 'idle', loop_task: '', plan_review: '' });
    db.close();

    // 重开幂等：不重复追加迁移记录、新列保持默认
    const reopened = new NodeSqliteDb(file);
    migrateSchema(reopened);
    expect(reopened.userVersion()).toBe(12);
    expect(migrationVersions(reopened)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect((reopened.prepare('SELECT write_scopes FROM room_members WHERE room_id = ?').get('s-old') as { write_scopes: string }).write_scopes).toBe(
      '[]',
    );
    reopened.close();
  });

  it('parseWriteScopes：历史脏数据（坏 JSON / 非数组 / 含非字符串）退回 [] 或只留字符串项', () => {
    expect(parseWriteScopes('not-json')).toEqual([]);
    expect(parseWriteScopes('{"a":1}')).toEqual([]);
    expect(parseWriteScopes('[1,"src",null]')).toEqual(['src']);
    expect(parseWriteScopes('[]')).toEqual([]);
  });
});
