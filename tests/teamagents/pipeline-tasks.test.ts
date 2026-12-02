// M12 数据层守门（T1）：room_tasks 台账 CRUD 与查询、流水线定义 JSON 读写与降级、create 校验矩阵、
// 队列激活/终态冻结/teardown。纯逻辑直测：内存 node:sqlite + 注入确定性 id/时钟，不碰宿主。
import { describe, expect, it } from 'vitest';
import { migrateSchema } from '../../plugins/teamagents/src/db.js';
import { NodeSqliteDb } from '../../plugins/teamagents/src/sqlite.js';
import {
  PipelineDataError,
  activateNextRoomTask,
  cancelRoomTask,
  countRoomTasks,
  createPipeline,
  createRoomTasks,
  deleteRoomTasks,
  findRoomTaskByStageChild,
  finishRoomTask,
  firstWorkStage,
  getActiveRoomTask,
  getPipelineDefinition,
  getPipelineStatus,
  getRoomTask,
  isTerminalRoomTaskStatus,
  listRoomTasks,
  loadPipeline,
  parseArtifacts,
  reopenFailedRoomTask,
  serializeArtifacts,
  setPipelineStatus,
  teardownPipeline,
  updateRoomTask,
  writePipelineDefinition,
  type PipelineTaskIdGen,
} from '../../plugins/teamagents/src/pipeline-tasks.js';
import {
  FieldValidationError,
  PIPELINE_DEFAULT_MAX_ATTEMPTS,
  parsePipelineDefinition,
  readPipelineCreateInput,
  serializePipelineDefinition,
  type PipelineDefinition,
} from '../../plugins/teamagents/src/validation.js';

/** 内存库 + 一条最小 rooms 行工厂（db.ts 的 SqlWriter 直测，不碰宿主） */
function createRoomTaskFixtures(): { db: NodeSqliteDb; seedRoom: (id: string) => void } {
  const db = new NodeSqliteDb(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  migrateSchema(db);
  return {
    db,
    seedRoom: (id: string) => {
      db.prepare(
        "INSERT INTO rooms (id, team_id, team_name, status, enabled_at, last_activity) VALUES (?, NULL, NULL, 'active', 'T0', 'T0')",
      ).run(id);
    },
  };
}

const ROSTER = ['Developer', 'Reviewer', 'Tester', 'PushAgent'];

const DEFINITION: PipelineDefinition = {
  stages: [
    { id: 'dev', role: 'Developer', kind: 'work' },
    { id: 'review', role: 'Reviewer', kind: 'gate', failTo: 'dev' },
    { id: 'test', role: 'Tester', kind: 'gate', failTo: 'dev' },
  ],
  autoAdvance: true,
  maxAttempts: 3,
};

/** 确定性 id/时钟：按调用序号生成，断言可复现 */
function makeGen(prefix = 'task'): PipelineTaskIdGen {
  let n = 0;
  let tick = 0;
  return {
    taskId: () => `${prefix}-${(n += 1)}`,
    now: () => `2026-12-03T00:00:00.${String((tick += 1)).padStart(4, '0')}Z`,
  };
}

/** 合法 create 请求体（可浅覆盖顶层键） */
function validBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    stages: [
      { id: 'dev', role: 'Developer', kind: 'work' },
      { id: 'review', role: 'Reviewer', kind: 'gate', failTo: 'dev' },
      { id: 'test', role: 'Tester', kind: 'gate', failTo: 'dev' },
    ],
    tasks: [{ title: '实现登录接口', detail: '验收口径：单测全绿' }],
    ...overrides,
  };
}

/** 断言 create 校验抛 FieldValidationError，并返回 issue（便于断 field/summary/hint） */
function expectCreateError(body: unknown, field?: string, roster: readonly string[] = ROSTER): FieldValidationError {
  try {
    readPipelineCreateInput(body, roster);
  } catch (error) {
    expect(error).toBeInstanceOf(FieldValidationError);
    const validation = error as FieldValidationError;
    expect(validation.issue.summary.length).toBeGreaterThan(0);
    expect(validation.issue.hint.length).toBeGreaterThan(0);
    expect(validation.message).toBe(validation.issue.summary);
    if (field !== undefined) expect(validation.issue.field).toBe(field);
    return validation;
  }
  throw new Error(`期望 FieldValidationError（field=${field ?? '任意'}），实际通过校验`);
}

/** 断言数据层抛 PipelineDataError 并返回 code */
function expectPipelineError(fn: () => unknown, code: PipelineDataError['code']): PipelineDataError {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(PipelineDataError);
    const pipelineError = error as PipelineDataError;
    expect(pipelineError.code).toBe(code);
    expect(pipelineError.message.length).toBeGreaterThan(0);
    return pipelineError;
  }
  throw new Error(`期望 PipelineDataError(${code})，实际未抛错`);
}

describe('流水线 create 校验（validation.ts）', () => {
  it('合法输入：缺省 autoAdvance=true / maxAttempts=3，detail 归一、role 按名册大小写规范化', () => {
    const input = readPipelineCreateInput(
      validBody({
        stages: [
          { id: 'dev', role: 'developer', kind: 'work' },
          { id: 'review', role: 'REVIEWER', kind: 'gate', failTo: 'dev' },
        ],
        tasks: [{ title: '实现登录接口' }],
      }),
      ROSTER,
    );
    expect(input).toEqual({
      stages: [
        { id: 'dev', role: 'Developer', kind: 'work' },
        { id: 'review', role: 'Reviewer', kind: 'gate', failTo: 'dev' },
      ],
      tasks: [{ title: '实现登录接口', detail: '' }],
      autoAdvance: true,
      maxAttempts: PIPELINE_DEFAULT_MAX_ATTEMPTS,
    });
  });

  it('显式 autoAdvance=false 与 maxAttempts 1/5 都收（任意生命周期的角色名都合法——D57 不校验 lifecycle）', () => {
    const input = readPipelineCreateInput(
      validBody({
        tasks: [{ title: 'A', detail: null }, { title: 'B' }],
        autoAdvance: false,
        maxAttempts: 1,
      }),
      ['PushAgent', 'Developer', 'Reviewer', 'Tester'],
    );
    expect(input.autoAdvance).toBe(false);
    expect(input.maxAttempts).toBe(1);
    expect(input.tasks[0]).toEqual({ title: 'A', detail: '' }); // null detail = 无详情
    expect(readPipelineCreateInput(validBody({ maxAttempts: 5 }), ROSTER).maxAttempts).toBe(5);
  });

  it('stages 结构校验：缺失 / 非数组 / 0 段 / 7 段 / 项非对象', () => {
    expectCreateError({ tasks: [{ title: 'A' }] }, 'stages');
    expectCreateError(validBody({ stages: 'dev' }), 'stages');
    expectCreateError(validBody({ stages: [] }), 'stages');
    const seven = Array.from({ length: 7 }, (_, index) => ({ id: `s${index}`, role: 'Developer', kind: 'work' }));
    expectCreateError(validBody({ stages: seven }), 'stages');
    expectCreateError(validBody({ stages: ['dev'] }), 'stages[0]');
  });

  it('阶段 id 非法矩阵（大小写/数字开头/连字符/超长/空）与段内重复 → 拒绝', () => {
    for (const id of ['Dev', '1dev', 'dev-review', 'a'.repeat(17), '', 'dev re']) {
      expectCreateError(
        validBody({ stages: [{ id, role: 'Developer', kind: 'work' }] }),
        'stages[0].id',
      );
    }
    expectCreateError(
      validBody({
        stages: [
          { id: 'dev', role: 'Developer', kind: 'work' },
          { id: 'dev', role: 'Reviewer', kind: 'gate' },
        ],
      }),
      'stages[1].id',
    );
  });

  it('阶段 kind 非法 / 首段是 gate / failTo 指向 gate 或未声明段 → 拒绝；failTo 指向 work 段合法', () => {
    expectCreateError(validBody({ stages: [{ id: 'dev', role: 'Developer', kind: 'other' }] }), 'stages[0].kind');
    expectCreateError(
      validBody({
        stages: [
          { id: 'review', role: 'Reviewer', kind: 'gate' },
          { id: 'dev', role: 'Developer', kind: 'work' },
        ],
      }),
      'stages[0].kind',
    );
    expectCreateError(
      validBody({
        stages: [
          { id: 'dev', role: 'Developer', kind: 'work' },
          { id: 'review', role: 'Reviewer', kind: 'gate', failTo: 'review2' },
          { id: 'review2', role: 'Tester', kind: 'gate' },
        ],
      }),
      'stages[1].failTo',
    );
    expectCreateError(
      validBody({
        stages: [
          { id: 'dev', role: 'Developer', kind: 'work' },
          { id: 'review', role: 'Reviewer', kind: 'gate', failTo: 'nope' },
        ],
      }),
      'stages[1].failTo',
    );
    const valid = readPipelineCreateInput(
      validBody({
        stages: [
          { id: 'dev', role: 'Developer', kind: 'work' },
          { id: 'test', role: 'Tester', kind: 'gate', failTo: 'dev' },
        ],
      }),
      ROSTER,
    );
    expect(valid.stages[1]?.failTo).toBe('dev');
  });

  it('阶段 role：缺失/空/不在名册（大小写不敏感也匹配不上）→ 拒绝', () => {
    expectCreateError(validBody({ stages: [{ id: 'dev', role: 'Nobody', kind: 'work' }] }), 'stages[0].role');
    expectCreateError(validBody({ stages: [{ id: 'dev', role: '', kind: 'work' }] }), 'stages[0].role');
    expectCreateError(validBody({ stages: [{ id: 'dev', kind: 'work' }] }), 'stages[0].role');
  });

  it('tasks 结构校验：缺失 / 非数组 / 0 条 / 51 条 / 项非对象', () => {
    expectCreateError({ stages: validBody().stages }, 'tasks');
    expectCreateError(validBody({ tasks: 'x' }), 'tasks');
    expectCreateError(validBody({ tasks: [] }), 'tasks');
    expectCreateError(
      validBody({ tasks: Array.from({ length: 51 }, (_, index) => ({ title: `任务 ${index}` })) }),
      'tasks',
    );
    expectCreateError(validBody({ tasks: [null] }), 'tasks[0]');
  });

  it('合法上界：6 段（首 work + 5 gate，failTo 指向首 work）与 50 条任务都接受', () => {
    const stages = [
      { id: 'dev', role: 'Developer', kind: 'work' },
      ...Array.from({ length: 5 }, (_, index) => ({ id: `gate${index + 1}`, role: 'Reviewer', kind: 'gate', failTo: 'dev' })),
    ];
    const tasks = Array.from({ length: 50 }, (_, index) => ({ title: `任务 ${index + 1}` }));
    const input = readPipelineCreateInput(validBody({ stages, tasks }), ROSTER);
    expect(input.stages).toHaveLength(6);
    expect(input.tasks).toHaveLength(50);
    expect(input.stages[5]).toEqual({ id: 'gate5', role: 'Reviewer', kind: 'gate', failTo: 'dev' });
  });

  it('title 空 / 全空白 / 超 80 字符 → 拒绝；80 字符合法', () => {
    expectCreateError(validBody({ tasks: [{ title: '' }] }), 'tasks[0].title');
    expectCreateError(validBody({ tasks: [{ title: '   ' }] }), 'tasks[0].title');
    expectCreateError(validBody({ tasks: [{ title: '长'.repeat(81) }] }), 'tasks[0].title');
    expect(readPipelineCreateInput(validBody({ tasks: [{ title: '长'.repeat(80) }] }), ROSTER).tasks[0]?.title).toBe('长'.repeat(80));
  });

  it('detail 超 4000 字符 / 超 30 行 → 拒绝；边界（4000 字符、30 行、30 行带尾换行）合法', () => {
    expectCreateError(validBody({ tasks: [{ title: 'A', detail: 'x'.repeat(4001) }] }), 'tasks[0].detail');
    const thirtyOne = Array.from({ length: 31 }, (_, index) => `l${index}`).join('\n');
    expectCreateError(validBody({ tasks: [{ title: 'A', detail: thirtyOne }] }), 'tasks[0].detail');
    const thirty = Array.from({ length: 30 }, (_, index) => `l${index}`).join('\n');
    expect(readPipelineCreateInput(validBody({ tasks: [{ title: 'A', detail: thirty }] }), ROSTER).tasks[0]?.detail).toBe(thirty);
    expect(readPipelineCreateInput(validBody({ tasks: [{ title: 'A', detail: 'x'.repeat(4000) }] }), ROSTER).tasks[0]?.detail.length).toBe(4000);
    // 末行换行符不算新增一行（30 行 + '\n' 仍是 30 行）
    expect(readPipelineCreateInput(validBody({ tasks: [{ title: 'A', detail: `${thirty}\n` }] }), ROSTER).tasks[0]?.detail).toBe(`${thirty}\n`);
    // detail 非字符串 → 拒绝
    expectCreateError(validBody({ tasks: [{ title: 'A', detail: 42 }] }), 'tasks[0].detail');
  });

  it('autoAdvance 非布尔 → 拒绝；null/省略回缺省 true', () => {
    for (const value of ['true', 1, 0, {}]) {
      expectCreateError(validBody({ autoAdvance: value }), 'autoAdvance');
    }
    expect(readPipelineCreateInput(validBody({ autoAdvance: null }), ROSTER).autoAdvance).toBe(true);
    expect(readPipelineCreateInput(validBody(), ROSTER).autoAdvance).toBe(true);
  });

  it('maxAttempts 非整数 / 0 / 6 / 字符串 → 拒绝；1–5 合法、省略回缺省 3', () => {
    for (const value of [0, 6, 2.5, '3', true]) {
      expectCreateError(validBody({ maxAttempts: value }), 'maxAttempts');
    }
    for (const value of [1, 3, 5]) {
      expect(readPipelineCreateInput(validBody({ maxAttempts: value }), ROSTER).maxAttempts).toBe(value);
    }
    expect(readPipelineCreateInput(validBody({ maxAttempts: null }), ROSTER).maxAttempts).toBe(PIPELINE_DEFAULT_MAX_ATTEMPTS);
  });

  it('名册为空 / 请求体非对象 → 拒绝', () => {
    expectCreateError(null, 'body');
    expectCreateError(validBody(), 'roster', []); // 名册为空是房间状态问题（F6：field 不再是 stages）
  });

  it('校验失败不产生任何副作用（纯函数：连续调用互不影响）', () => {
    const before = JSON.stringify(validBody());
    expectCreateError(validBody({ maxAttempts: 9 }));
    expect(JSON.stringify(validBody())).toBe(before);
    expect(readPipelineCreateInput(validBody(), ROSTER).stages).toHaveLength(3);
  });
});

describe('流水线定义 JSON 边界（parse/serialize）', () => {
  it('坏 JSON / 非对象 / stages 非数组或为空 → null（按未声明处理，不抛）', () => {
    for (const raw of [null, undefined, '', '{bad', '"text"', 'null', '[]', '{"stages":"dev"}', '{"stages":[]}']) {
      expect(parsePipelineDefinition(raw)).toBeNull();
    }
  });

  it('缺失字段回填缺省：autoAdvance=true、maxAttempts=3、kind 缺省 work；畸形阶段项按条跳过', () => {
    expect(parsePipelineDefinition('{"stages":[{"id":"dev","role":"Developer"}]}')).toEqual({
      stages: [{ id: 'dev', role: 'Developer', kind: 'work' }],
      autoAdvance: true,
      maxAttempts: 3,
    });
    expect(
      parsePipelineDefinition(
        '{"stages":[null,"x",{"id":"","role":"Developer"},{"id":"dev","role":"Developer","kind":"gate","failTo":"dev"}],"autoAdvance":false,"maxAttempts":5}',
      ),
    ).toEqual({
      stages: [{ id: 'dev', role: 'Developer', kind: 'gate', failTo: 'dev' }],
      autoAdvance: false,
      maxAttempts: 5,
    });
    // maxAttempts 越界 → 回缺省 3；未知 kind → work（读路径降级口径）
    expect(parsePipelineDefinition('{"stages":[{"id":"dev","role":"D","kind":"bogus"}],"maxAttempts":9}')).toEqual({
      stages: [{ id: 'dev', role: 'D', kind: 'work' }],
      autoAdvance: true,
      maxAttempts: 3,
    });
  });

  it('serialize → parse 往返一致；failTo 缺省时 JSON 里省略该键', () => {
    const json = serializePipelineDefinition(DEFINITION);
    expect(JSON.parse(json)).toEqual({
      stages: [
        { id: 'dev', role: 'Developer', kind: 'work' },
        { id: 'review', role: 'Reviewer', kind: 'gate', failTo: 'dev' },
        { id: 'test', role: 'Tester', kind: 'gate', failTo: 'dev' },
      ],
      autoAdvance: true,
      maxAttempts: 3,
    });
    expect(parsePipelineDefinition(json)).toEqual(DEFINITION);
    const withoutFailTo = serializePipelineDefinition({
      stages: [{ id: 'dev', role: 'Developer', kind: 'work' }],
      autoAdvance: true,
      maxAttempts: 3,
    });
    expect(JSON.parse(withoutFailTo).stages[0]).toEqual({ id: 'dev', role: 'Developer', kind: 'work' });
  });
});

describe('artifacts JSON 边界', () => {
  it('serialize/parse 往返；坏 JSON 与非数组降级 []；非字符串项丢弃', () => {
    expect(serializeArtifacts([])).toBe('[]');
    expect(parseArtifacts(serializeArtifacts(['a', 'b']))).toEqual(['a', 'b']);
    for (const raw of ['{bad', '{}', 'null', '"x"', '42']) {
      expect(parseArtifacts(raw)).toEqual([]);
    }
    expect(parseArtifacts('["a",1,null,{"x":1},"b"]')).toEqual(['a', 'b']);
    expect(serializeArtifacts(['C:\\a.md'])).toBe('["C:\\\\a.md"]');
  });
});

describe('流水线定义读写（rooms.pipeline / pipeline_status）', () => {
  it('未开启的房间 → loadPipeline/getPipelineDefinition/getPipelineStatus 都是 undefined', () => {
    const { db } = createRoomTaskFixtures();
    expect(loadPipeline(db, 's-missing')).toBeUndefined();
    expect(getPipelineDefinition(db, 's-missing')).toBeUndefined();
    expect(getPipelineStatus(db, 's-missing')).toBeUndefined();
    db.close();
  });

  it('非流水线房间：definition=null、status=running，不产生任务行（零变化）', () => {
    const { db, seedRoom } = createRoomTaskFixtures();
    seedRoom('s-plain');
    expect(loadPipeline(db, 's-plain')).toEqual({ definition: null, status: 'running' });
    expect(getPipelineDefinition(db, 's-plain')).toBeNull();
    expect(getPipelineStatus(db, 's-plain')).toBe('running');
    expect(countRoomTasks(db, 's-plain')).toBe(0);
    db.close();
  });

  it('writePipelineDefinition → load 读回一致；pipeline_status 由 setPipelineStatus 独立读写', () => {
    const { db, seedRoom } = createRoomTaskFixtures();
    seedRoom('s1');
    expect(writePipelineDefinition(db, 's1', DEFINITION)).toBe(true);
    expect(getPipelineDefinition(db, 's1')).toEqual(DEFINITION);
    expect(getPipelineStatus(db, 's1')).toBe('running');
    expect(setPipelineStatus(db, 's1', 'paused')).toBe(true);
    expect(getPipelineStatus(db, 's1')).toBe('paused');
    expect((db.prepare('SELECT pipeline_status FROM rooms WHERE id = ?').get('s1') as { pipeline_status: string }).pipeline_status).toBe('paused');
    expect(writePipelineDefinition(db, 's-missing', DEFINITION)).toBe(false);
    expect(setPipelineStatus(db, 's-missing', 'paused')).toBe(false);
    db.close();
  });

  it('rooms.pipeline 是坏 JSON / 缺字段时读路径降级（不崩）', () => {
    const { db, seedRoom } = createRoomTaskFixtures();
    seedRoom('s1');
    db.prepare('UPDATE rooms SET pipeline = ? WHERE id = ?').run('{bad json', 's1');
    expect(loadPipeline(db, 's1')).toEqual({ definition: null, status: 'running' });
    db.prepare('UPDATE rooms SET pipeline = ? WHERE id = ?').run('{"stages":[{"id":"dev","role":"Developer"}]}', 's1');
    expect(getPipelineDefinition(db, 's1')).toEqual({
      stages: [{ id: 'dev', role: 'Developer', kind: 'work' }],
      autoAdvance: true,
      maxAttempts: 3,
    });
    db.prepare('UPDATE rooms SET pipeline_status = ? WHERE id = ?').run('bogus', 's1');
    expect(getPipelineStatus(db, 's1')).toBe('running'); // 未知闸门值按缺省 running
    db.close();
  });
});

describe('建任务与队列激活', () => {
  it('createPipeline：声明定义 + 批量建任务（首条 active + 首 work 段 pending，其余 queued）；同事务落 running', () => {
    const { db, seedRoom } = createRoomTaskFixtures();
    seedRoom('s1');
    const tasks = createPipeline(db, {
      roomId: 's1',
      definition: DEFINITION,
      tasks: [
        { title: '实现登录接口', detail: '验收：单测全绿' },
        { title: '实现注册接口', detail: '' },
        { title: '联调' },
      ],
      gen: makeGen(),
    });
    expect(tasks.map((task) => [task.seq, task.status, task.stage, task.stageStatus])).toEqual([
      [1, 'active', 'dev', 'pending'],
      [2, 'queued', '', 'pending'],
      [3, 'queued', '', 'pending'],
    ]);
    expect(tasks.map((task) => task.taskId)).toEqual(['task-1', 'task-2', 'task-3']);
    expect(tasks[0]).toMatchObject({ title: '实现登录接口', detail: '验收：单测全绿', attempts: 0, dispatchNo: 0, artifacts: [], handoff: '', handoffPath: null });
    expect(tasks[2]?.detail).toBe(''); // create 时 detail 缺省归一
    expect(tasks.every((task) => task.createdAt === task.updatedAt)).toBe(true);
    expect(loadPipeline(db, 's1')).toEqual({ definition: DEFINITION, status: 'running' });
    expect(listRoomTasks(db, 's1').map((task) => task.taskId)).toEqual(['task-1', 'task-2', 'task-3']);
    db.close();
  });

  it('一房一流水线：createPipeline 重复 → pipeline-already-declared；没有 work 段/空任务 → 受控错误且事务回滚', () => {
    const { db, seedRoom } = createRoomTaskFixtures();
    seedRoom('s1');
    createPipeline(db, { roomId: 's1', definition: DEFINITION, tasks: [{ title: 'A' }], gen: makeGen() });
    expectPipelineError(
      () => createPipeline(db, { roomId: 's1', definition: DEFINITION, tasks: [{ title: 'B' }], gen: makeGen('t2') }),
      'pipeline-already-declared',
    );
    expect(listRoomTasks(db, 's1')).toHaveLength(1);

    const gateOnly: PipelineDefinition = {
      stages: [{ id: 'review', role: 'Reviewer', kind: 'gate' }],
      autoAdvance: true,
      maxAttempts: 3,
    };
    seedRoom('s2');
    expectPipelineError(
      () => createPipeline(db, { roomId: 's2', definition: gateOnly, tasks: [{ title: 'A' }], gen: makeGen() }),
      'pipeline-no-work-stage',
    );
    expect(getPipelineDefinition(db, 's2')).toBeNull(); // 事务回滚：定义没有留下
    seedRoom('s3');
    expectPipelineError(
      () => createPipeline(db, { roomId: 's3', definition: DEFINITION, tasks: [], gen: makeGen() }),
      'empty-task-list',
    );
    expect(getPipelineDefinition(db, 's3')).toBeNull();
    db.close();
  });

  it('createRoomTasks：未声明流水线/房间不存在/已有 active 任务 → 受控错误', () => {
    const { db, seedRoom } = createRoomTaskFixtures();
    seedRoom('s1');
    expectPipelineError(
      () => createRoomTasks(db, { roomId: 's1', tasks: [{ title: 'A', detail: '' }], gen: makeGen() }),
      'pipeline-not-declared',
    );
    expectPipelineError(
      () => createRoomTasks(db, { roomId: 's-missing', tasks: [{ title: 'A', detail: '' }], gen: makeGen() }),
      'room-not-found',
    );
    createPipeline(db, { roomId: 's1', definition: DEFINITION, tasks: [{ title: 'A' }], gen: makeGen() });
    expectPipelineError(
      () => createRoomTasks(db, { roomId: 's1', tasks: [{ title: 'B', detail: '' }], gen: makeGen('t2') }),
      'active-task-exists',
    );
    db.close();
  });

  it('finish 后 activateNextRoomTask：按 seq 激活下一条（首 work 段 pending、stage_child 清空）；没有排队任务 → undefined', () => {
    const { db, seedRoom } = createRoomTaskFixtures();
    seedRoom('s1');
    createPipeline(db, {
      roomId: 's1',
      definition: DEFINITION,
      tasks: [{ title: 'A' }, { title: 'B' }],
      gen: makeGen(),
    });
    // 当前还有 active 任务时不再激活（幂等 no-op）
    expect(activateNextRoomTask(db, { roomId: 's1', now: 'T1' })).toBeUndefined();
    expect(finishRoomTask(db, { roomId: 's1', taskId: 'task-1', status: 'passed', now: 'T2', patch: { stageStatus: 'passed' } })).toBe(true);
    const next = activateNextRoomTask(db, { roomId: 's1', now: 'T3' });
    expect(next).toMatchObject({ taskId: 'task-2', seq: 2, status: 'active', stage: 'dev', stageStatus: 'pending', stageChild: null });
    expect(activateNextRoomTask(db, { roomId: 's1', now: 'T4' })).toBeUndefined(); // 已有 active
    expect(finishRoomTask(db, { roomId: 's1', taskId: 'task-2', status: 'passed', now: 'T5' })).toBe(true);
    expect(activateNextRoomTask(db, { roomId: 's1', now: 'T6' })).toBeUndefined(); // 队列已空
    db.close();
  });

  it('activateNextRoomTask：非流水线房间 / 没有 work 段 → undefined（不抛）', () => {
    const { db, seedRoom } = createRoomTaskFixtures();
    seedRoom('s-plain');
    expect(activateNextRoomTask(db, { roomId: 's-plain', now: 'T1' })).toBeUndefined();
    seedRoom('s1');
    db.prepare('UPDATE rooms SET pipeline = ? WHERE id = ?').run('{"stages":[{"id":"review","role":"Reviewer","kind":"gate"}]}', 's1');
    db.prepare(
      "INSERT INTO room_tasks (room_id, task_id, seq, title, status, created_at, updated_at) VALUES ('s1', 'task-x', 1, 'A', 'queued', 'T0', 'T0')",
    ).run();
    expect(activateNextRoomTask(db, { roomId: 's1', now: 'T1' })).toBeUndefined();
    expect(getRoomTask(db, 's1', 'task-x')?.status).toBe('queued');
    db.close();
  });

  it('追加建任务：已有历史终态行时 seq 接续 MAX+1，新批首条激活', () => {
    const { db, seedRoom } = createRoomTaskFixtures();
    seedRoom('s1');
    createPipeline(db, { roomId: 's1', definition: DEFINITION, tasks: [{ title: 'A' }, { title: 'B' }], gen: makeGen() });
    expect(finishRoomTask(db, { roomId: 's1', taskId: 'task-1', status: 'passed', now: 'T1' })).toBe(true);
    expect(finishRoomTask(db, { roomId: 's1', taskId: 'task-2', status: 'passed', now: 'T2' })).toBe(true);
    const appended = createRoomTasks(db, {
      roomId: 's1',
      tasks: [
        { title: 'C', detail: '' },
        { title: 'D', detail: '' },
      ],
      gen: makeGen('extra'),
    });
    expect(appended.map((task) => [task.taskId, task.seq, task.status])).toEqual([
      ['extra-1', 3, 'active'],
      ['extra-2', 4, 'queued'],
    ]);
    expect(countRoomTasks(db, 's1')).toBe(4); // 历史行保留
    db.close();
  });

  it('批量插入中途失败（task_id 重复撞 PK）→ task-conflict + 整批回滚（含流水线定义）', () => {
    const { db, seedRoom } = createRoomTaskFixtures();
    seedRoom('s1');
    const duplicateGen: PipelineTaskIdGen = { taskId: () => 'task-dup', now: () => 'T1' }; // 第二条必撞 PK
    expectPipelineError(
      () =>
        createPipeline(db, {
          roomId: 's1',
          definition: DEFINITION,
          tasks: [{ title: 'A' }, { title: 'B' }],
          gen: duplicateGen,
        }),
      'task-conflict',
    );
    expect(listRoomTasks(db, 's1')).toEqual([]); // 第一条也没有留下
    expect(getPipelineDefinition(db, 's1')).toBeNull(); // 外层事务回滚，定义也没落
    db.close();
  });

  it('findRoomTaskByStageChild 只命中 active：同 childId 的旧 failed 行 + 新 active 行返回 active（F1）', () => {
    const { db, seedRoom } = createRoomTaskFixtures();
    seedRoom('s1');
    createPipeline(db, { roomId: 's1', definition: DEFINITION, tasks: [{ title: 'A' }, { title: 'B' }], gen: makeGen() });
    // task-1：派发 child-x 后判定失败（终态冻结，stage_child 保留 child-x）
    expect(updateRoomTask(db, { roomId: 's1', taskId: 'task-1', patch: { stageChild: 'child-x' }, now: 'T1' })).toBe(true);
    expect(finishRoomTask(db, { roomId: 's1', taskId: 'task-1', status: 'failed', now: 'T2' })).toBe(true);
    // task-2：sticky 复用同一 childId（同房间两条行持有同一 child）
    expect(activateNextRoomTask(db, { roomId: 's1', now: 'T3' })?.taskId).toBe('task-2');
    expect(updateRoomTask(db, { roomId: 's1', taskId: 'task-2', patch: { stageChild: 'child-x' }, now: 'T4' })).toBe(true);
    expect(findRoomTaskByStageChild(db, 's1', 'child-x')).toMatchObject({ taskId: 'task-2', status: 'active' });
    // 没有 active 匹配 → undefined（即便旧终态行仍持同一 childId）
    expect(finishRoomTask(db, { roomId: 's1', taskId: 'task-2', status: 'passed', now: 'T5' })).toBe(true);
    expect(findRoomTaskByStageChild(db, 's1', 'child-x')).toBeUndefined();
    db.close();
  });

  it('reopenFailedRoomTask：failed → active（回首 work 段、attempts=1、stage_child 清空）；passed/queued/未知 → false', () => {
    const { db, seedRoom } = createRoomTaskFixtures();
    seedRoom('s1');
    createPipeline(db, { roomId: 's1', definition: DEFINITION, tasks: [{ title: 'A' }, { title: 'B' }], gen: makeGen() });
    expect(finishRoomTask(db, { roomId: 's1', taskId: 'task-1', status: 'failed', now: 'T1', patch: { stage: 'review', stageStatus: 'failed' } })).toBe(true);
    expect(reopenFailedRoomTask(db, { roomId: 's1', taskId: 'task-2', stage: 'dev', now: 'T2' })).toBe(false); // queued 不能重开
    expect(reopenFailedRoomTask(db, { roomId: 's1', taskId: 'task-nope', stage: 'dev', now: 'T2' })).toBe(false);
    // F5：重开目标必须是已声明的 work 段（gate / 未声明段 → 受控错误，不落库）
    expectPipelineError(() => reopenFailedRoomTask(db, { roomId: 's1', taskId: 'task-1', stage: 'review', now: 'T2' }), 'invalid-work-stage');
    expectPipelineError(() => reopenFailedRoomTask(db, { roomId: 's1', taskId: 'task-1', stage: 'nope', now: 'T2' }), 'invalid-work-stage');
    expect(getRoomTask(db, 's1', 'task-1')?.status).toBe('failed'); // 非法目标不改台账
    expect(reopenFailedRoomTask(db, { roomId: 's1', taskId: 'task-1', stage: 'dev', now: 'T3' })).toBe(true);
    expect(getRoomTask(db, 's1', 'task-1')).toMatchObject({
      status: 'active',
      stage: 'dev',
      stageStatus: 'pending',
      stageChild: null,
      attempts: 1,
      updatedAt: 'T3',
    });
    // 重开后又可更新；passed 冻结后不能再重开
    expect(updateRoomTask(db, { roomId: 's1', taskId: 'task-1', patch: { dispatchNo: 1 }, now: 'T4' })).toBe(true);
    expect(finishRoomTask(db, { roomId: 's1', taskId: 'task-1', status: 'passed', now: 'T5' })).toBe(true);
    expect(reopenFailedRoomTask(db, { roomId: 's1', taskId: 'task-1', stage: 'dev', now: 'T6' })).toBe(false);
    db.close();
  });

  it('cancelRoomTask：queued/active/failed → cancelled；passed/cancelled/未知 → false，终态守卫不被绕过（M10）', () => {
    const { db, seedRoom } = createRoomTaskFixtures();
    seedRoom('s1');
    createPipeline(db, { roomId: 's1', definition: DEFINITION, tasks: [{ title: 'A' }, { title: 'B' }, { title: 'C' }], gen: makeGen() });

    // active → cancelled（skip 的常规路径；status/updated_at 如实落库）
    expect(cancelRoomTask(db, { roomId: 's1', taskId: 'task-1', now: 'T1' })).toBe(true);
    expect(getRoomTask(db, 's1', 'task-1')).toMatchObject({ status: 'cancelled', updatedAt: 'T1' });
    // queued → cancelled
    expect(cancelRoomTask(db, { roomId: 's1', taskId: 'task-2', now: 'T2' })).toBe(true);
    expect(getRoomTask(db, 's1', 'task-2')).toMatchObject({ status: 'cancelled', updatedAt: 'T2' });
    // failed → cancelled：唯一的「终态 → 终态」显式例外（§22.7 跳过耗尽失败任务）
    expect(finishRoomTask(db, { roomId: 's1', taskId: 'task-3', status: 'failed', now: 'T3' })).toBe(true);
    expect(cancelRoomTask(db, { roomId: 's1', taskId: 'task-3', now: 'T4' })).toBe(true);
    expect(getRoomTask(db, 's1', 'task-3')).toMatchObject({ status: 'cancelled', updatedAt: 'T4' });

    // cancelled 是终态：再次 cancel / update / finish 全部被守卫挡住且不改行
    expect(cancelRoomTask(db, { roomId: 's1', taskId: 'task-3', now: 'T5' })).toBe(false);
    expect(updateRoomTask(db, { roomId: 's1', taskId: 'task-3', patch: { attempts: 2 }, now: 'T6' })).toBe(false);
    expect(finishRoomTask(db, { roomId: 's1', taskId: 'task-3', status: 'passed', now: 'T7' })).toBe(false);
    expect(getRoomTask(db, 's1', 'task-3')).toMatchObject({ status: 'cancelled', attempts: 0, updatedAt: 'T4' });

    // passed 不可取消；未知行 false
    seedRoom('s2');
    createPipeline(db, { roomId: 's2', definition: DEFINITION, tasks: [{ title: 'P' }], gen: makeGen('p') });
    expect(finishRoomTask(db, { roomId: 's2', taskId: 'p-1', status: 'passed', now: 'T8' })).toBe(true);
    expect(cancelRoomTask(db, { roomId: 's2', taskId: 'p-1', now: 'T9' })).toBe(false);
    expect(getRoomTask(db, 's2', 'p-1')!.status).toBe('passed');
    expect(cancelRoomTask(db, { roomId: 's1', taskId: 'task-nope', now: 'T9' })).toBe(false);
    db.close();
  });

  it('teardown 后重建流水线：任务行清空、seq 从 1 重新起算、定义可重新声明', () => {
    const { db, seedRoom } = createRoomTaskFixtures();
    seedRoom('s1');
    createPipeline(db, { roomId: 's1', definition: DEFINITION, tasks: [{ title: 'A' }, { title: 'B' }], gen: makeGen() });
    teardownPipeline(db, { roomId: 's1', now: 'T1' });
    const rebuilt = createPipeline(db, { roomId: 's1', definition: DEFINITION, tasks: [{ title: 'C' }], gen: makeGen('new') });
    expect(rebuilt.map((task) => [task.taskId, task.seq, task.status])).toEqual([['new-1', 1, 'active']]);
    db.close();
  });
});

describe('任务查询与更新', () => {
  /** 建好一房 3 任务 + 1 条旧消息的测试现场 */
  function setup(): ReturnType<typeof createRoomTaskFixtures> & { ids: string[] } {
    const fixtures = createRoomTaskFixtures();
    fixtures.seedRoom('s1');
    const tasks = createPipeline(fixtures.db, {
      roomId: 's1',
      definition: DEFINITION,
      tasks: [{ title: 'A' }, { title: 'B' }, { title: 'C' }],
      gen: makeGen(),
    });
    fixtures.db
      .prepare(
        "INSERT INTO room_messages (room_id, seq, kind, author_name, content, ts) VALUES ('s1', 1, 'system', 'TeamAgents', '旧消息', 'T0')",
      )
      .run();
    return { ...fixtures, ids: tasks.map((task) => task.taskId) };
  }

  it('getRoomTask / getActiveRoomTask / findRoomTaskByStageChild / countRoomTasks / listRoomTasks', () => {
    const { db, seedRoom, ids } = setup();
    expect(getRoomTask(db, 's1', ids[0]!)?.title).toBe('A');
    expect(getRoomTask(db, 's1', 'task-nope')).toBeUndefined();
    expect(getActiveRoomTask(db, 's1')?.taskId).toBe(ids[0]);
    expect(findRoomTaskByStageChild(db, 's1', 'child-x')).toBeUndefined();
    expect(updateRoomTask(db, { roomId: 's1', taskId: ids[0]!, patch: { stageChild: 'child-x' }, now: 'T9' })).toBe(true);
    expect(findRoomTaskByStageChild(db, 's1', 'child-x')?.taskId).toBe(ids[0]);
    expect(countRoomTasks(db, 's1')).toBe(3);
    expect(listRoomTasks(db, 's1').map((task) => task.seq)).toEqual([1, 2, 3]);
    seedRoom('s-empty');
    expect(countRoomTasks(db, 's-empty')).toBe(0);
    db.close();
  });

  it('updateRoomTask：stage/stageStatus/stageChild/attempts/dispatchNo/artifacts/handoff/handoffPath 全字段往返，updated_at 刷新', () => {
    const { db, ids } = setup();
    const ok = updateRoomTask(db, {
      roomId: 's1',
      taskId: ids[0]!,
      now: '2026-12-03T10:00:00.0000Z',
      patch: {
        stage: 'review',
        stageStatus: 'running',
        stageChild: 'child-1',
        attempts: 1,
        dispatchNo: 2,
        artifacts: ['D:\\out\\a.md', '.teamagents/s1/b.md'],
        handoff: 'review 结论摘要',
        handoffPath: 'D:\\scratch\\pipeline\\task-1\\2-1-review.md',
      },
    });
    expect(ok).toBe(true);
    expect(getRoomTask(db, 's1', ids[0]!)).toMatchObject({
      stage: 'review',
      stageStatus: 'running',
      stageChild: 'child-1',
      attempts: 1,
      dispatchNo: 2,
      artifacts: ['D:\\out\\a.md', '.teamagents/s1/b.md'],
      handoff: 'review 结论摘要',
      handoffPath: 'D:\\scratch\\pipeline\\task-1\\2-1-review.md',
      status: 'active',
      updatedAt: '2026-12-03T10:00:00.0000Z',
    });
    // artifacts 在库里是 JSON 文本
    const raw = db.prepare('SELECT artifacts FROM room_tasks WHERE room_id = ? AND task_id = ?').get('s1', ids[0]!) as { artifacts: string };
    expect(raw.artifacts).toBe('["D:\\\\out\\\\a.md",".teamagents/s1/b.md"]');
    db.close();
  });

  it('null 可清空 stage_child/handoff_path；undefined 不动（F4）；空 patch 是 no-op（不动 updated_at）；未知任务 false', () => {
    const { db, ids } = setup();
    updateRoomTask(db, { roomId: 's1', taskId: ids[0]!, patch: { stageChild: 'child-1', handoffPath: 'p.md' }, now: 'T1' });
    const before = getRoomTask(db, 's1', ids[0]!);
    expect(updateRoomTask(db, { roomId: 's1', taskId: ids[0]!, patch: {}, now: 'T2' })).toBe(true);
    expect(getRoomTask(db, 's1', ids[0]!)).toEqual(before); // 空 patch 不碰 updated_at
    // F4：显式 undefined 不算「清空」（只认 string | null），字段原样保留
    expect(updateRoomTask(db, { roomId: 's1', taskId: ids[0]!, patch: { stageChild: undefined, handoffPath: undefined }, now: 'T2b' })).toBe(true);
    expect(getRoomTask(db, 's1', ids[0]!)).toEqual(before);
    expect(updateRoomTask(db, { roomId: 's1', taskId: ids[0]!, patch: { stageChild: null, handoffPath: null }, now: 'T3' })).toBe(true);
    expect(getRoomTask(db, 's1', ids[0]!)).toMatchObject({ stageChild: null, handoffPath: null, updatedAt: 'T3' });
    expect(updateRoomTask(db, { roomId: 's1', taskId: 'task-nope', patch: { attempts: 1 }, now: 'T4' })).toBe(false);
    db.close();
  });

  it('artifacts 库内坏 JSON/非数组 → 读路径降级 []；坏 status/stage_status → queued/pending', () => {
    const { db, ids } = setup();
    db.prepare('UPDATE room_tasks SET artifacts = ? WHERE room_id = ? AND task_id = ?').run('{bad json', 's1', ids[0]!);
    expect(getRoomTask(db, 's1', ids[0]!)?.artifacts).toEqual([]);
    db.prepare('UPDATE room_tasks SET artifacts = ? WHERE room_id = ? AND task_id = ?').run('{"x":1}', 's1', ids[0]!);
    expect(getRoomTask(db, 's1', ids[0]!)?.artifacts).toEqual([]);
    db.prepare('UPDATE room_tasks SET status = ?, stage_status = ? WHERE room_id = ? AND task_id = ?').run('bogus', 'bogus', 's1', ids[1]!);
    expect(getRoomTask(db, 's1', ids[1]!)).toMatchObject({ status: 'queued', stageStatus: 'pending' });
    db.close();
  });

  it('finishRoomTask：终态写入 + patch 冻结值；重复写入/终态后更新一律 false（终态冻结）', () => {
    const { db, ids } = setup();
    expect(finishRoomTask(db, { roomId: 's1', taskId: 'task-nope', status: 'passed', now: 'T1' })).toBe(false);
    expect(
      finishRoomTask(db, {
        roomId: 's1',
        taskId: ids[0]!,
        status: 'passed',
        now: 'T2',
        patch: { stage: 'test', stageStatus: 'passed', handoff: '全绿', artifacts: ['a.md'] },
      }),
    ).toBe(true);
    const finished = getRoomTask(db, 's1', ids[0]!);
    expect(finished).toMatchObject({ status: 'passed', stage: 'test', stageStatus: 'passed', handoff: '全绿', artifacts: ['a.md'], updatedAt: 'T2' });
    expect(isTerminalRoomTaskStatus(finished!.status)).toBe(true);
    // 终态行不可再被更新/再次收口
    expect(updateRoomTask(db, { roomId: 's1', taskId: ids[0]!, patch: { attempts: 5 }, now: 'T3' })).toBe(false);
    expect(finishRoomTask(db, { roomId: 's1', taskId: ids[0]!, status: 'failed', now: 'T3' })).toBe(false);
    expect(getRoomTask(db, 's1', ids[0]!)).toEqual(finished); // 冻结值没被改写
    // failed / cancelled 同样是终态
    expect(finishRoomTask(db, { roomId: 's1', taskId: ids[1]!, status: 'failed', now: 'T4', patch: { stage: 'dev', stageStatus: 'failed' } })).toBe(true);
    expect(finishRoomTask(db, { roomId: 's1', taskId: ids[2]!, status: 'cancelled', now: 'T5' })).toBe(true);
    expect(updateRoomTask(db, { roomId: 's1', taskId: ids[1]!, patch: { handoff: 'x' }, now: 'T6' })).toBe(false);
    expect(updateRoomTask(db, { roomId: 's1', taskId: ids[2]!, patch: { handoff: 'x' }, now: 'T6' })).toBe(false);
    db.close();
  });
});

describe('teardown / 清空', () => {
  it('teardownPipeline：在途任务先收尾为 cancelled、整表删除、定义与闸门复位；播报消息保留', () => {
    const { db, seedRoom } = createRoomTaskFixtures();
    seedRoom('s1');
    createPipeline(db, { roomId: 's1', definition: DEFINITION, tasks: [{ title: 'A' }, { title: 'B' }, { title: 'C' }], gen: makeGen() });
    finishRoomTask(db, { roomId: 's1', taskId: 'task-2', status: 'failed', now: 'T1' });
    expect(finishRoomTask(db, { roomId: 's1', taskId: 'task-3', status: 'passed', now: 'T2' })).toBe(true);
    db.prepare(
      "INSERT INTO room_messages (room_id, seq, kind, author_name, content, ts) VALUES ('s1', 1, 'system', 'TeamAgents', '播报', 'T0')",
    ).run();
    const result = teardownPipeline(db, { roomId: 's1', now: 'T9' });
    expect(result).toEqual({ cancelled: 1, deleted: 3 }); // task-1 active → cancelled；task-2/3 已是终态
    expect(listRoomTasks(db, 's1')).toEqual([]);
    expect(getRoomTask(db, 's1', 'task-1')).toBeUndefined();
    expect(loadPipeline(db, 's1')).toEqual({ definition: null, status: 'running' });
    expect((db.prepare("SELECT COUNT(*) AS n FROM room_messages WHERE room_id = 's1'").get() as { n: number }).n).toBe(1);
    db.close();
  });

  it('teardownPipeline 对非流水线房间是幂等 no-op（计数 0，房间仍在）', () => {
    const { db, seedRoom } = createRoomTaskFixtures();
    seedRoom('s-plain');
    expect(teardownPipeline(db, { roomId: 's-plain', now: 'T1' })).toEqual({ cancelled: 0, deleted: 0 });
    expect((db.prepare('SELECT COUNT(*) AS n FROM rooms WHERE id = ?').get('s-plain') as { n: number }).n).toBe(1);
    db.close();
  });

  it('deleteRoomTasks：只清任务行，不动流水线定义；返回删除数', () => {
    const { db, seedRoom } = createRoomTaskFixtures();
    seedRoom('s1');
    createPipeline(db, { roomId: 's1', definition: DEFINITION, tasks: [{ title: 'A' }, { title: 'B' }], gen: makeGen() });
    expect(deleteRoomTasks(db, 's1')).toBe(2);
    expect(countRoomTasks(db, 's1')).toBe(0);
    expect(getPipelineDefinition(db, 's1')).toEqual(DEFINITION); // 定义保留，由 teardown 负责清
    db.close();
  });

  it('firstWorkStage：返回首个 work 段；只有 gate 段 → undefined', () => {
    expect(firstWorkStage(DEFINITION)?.id).toBe('dev');
    expect(firstWorkStage({ stages: [{ id: 'gate', role: 'R', kind: 'gate' }], autoAdvance: true, maxAttempts: 3 })).toBeUndefined();
  });
});
