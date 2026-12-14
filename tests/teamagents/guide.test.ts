// teamagents_guide 守门（§38 / D92）：目录/正文契约、未知 topic 三段式、section 关键字过滤，
// 以及**双向一致性**——代码里的 action / 校验码新增而说明书漏写即挂（防漂移）。
import { describe, expect, it } from 'vitest';
import { GUIDE_BY_ID, GUIDE_SECTIONS } from '../../plugins/teamagents/src/guide-data.js';
import { registerGuideTools } from '../../plugins/teamagents/src/guide-tools.js';
import { FLOW_ACTIONS } from '../../plugins/teamagents/src/flow-tools.js';
import { FLOW_ISSUE_CODES } from '../../plugins/teamagents/src/validation.js';
import type { SqlWriter } from '../../plugins/teamagents/src/db.js';

interface RegisteredTool {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  output: { schema: Record<string, unknown>; render: (args: unknown, value: unknown) => Array<{ type: 'text'; text: string }> };
  execute: (args: unknown, exec?: unknown) => Promise<unknown>;
  when: (context: { agent?: { id?: unknown } }) => boolean;
}

function mount(): RegisteredTool[] {
  const tools: RegisteredTool[] = [];
  const ctx = {
    tools: {
      register(definition: Omit<RegisteredTool, 'when'>, options: { when: RegisteredTool['when'] }) {
        tools.push({ ...definition, when: options.when });
        return () => {};
      },
    },
  };
  const openDb = (() => ({}) as SqlWriter) as () => SqlWriter;
  registerGuideTools(ctx as never, { openDb });
  return tools;
}

async function call(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const tool = mount().find((entry) => entry.name === 'teamagents_guide');
  if (tool === undefined) throw new Error('teamagents_guide 未注册');
  return (await tool.execute(args, { agent: { id: 'session-ordinary' } })) as Record<string, unknown>;
}

describe('章节数据', () => {
  it('七章、id 唯一、每章 ≤3000 字符', () => {
    expect(GUIDE_SECTIONS.map((section) => section.id)).toEqual(['overview', 'roles', 'teams-plain', 'teams-flow', 'flow-ops', 'prompts', 'troubleshooting']);
    expect(new Set(GUIDE_SECTIONS.map((section) => section.id)).size).toBe(GUIDE_SECTIONS.length);
    for (const section of GUIDE_SECTIONS) {
      expect(section.body.length).toBeLessThanOrEqual(3000);
      expect(section.body.trim()).not.toBe('');
      expect(section.whenToUse.trim()).not.toBe('');
    }
  });

  it('索引与章节一一对应', () => {
    expect(GUIDE_BY_ID.size).toBe(GUIDE_SECTIONS.length);
  });
});

describe('list / get', () => {
  it('list 只给目录（不含正文）', async () => {
    const result = await call({ action: 'list' });
    const sections = result.sections as Array<{ id: string; title: string; whenToUse: string; size: number }>;
    expect(sections).toHaveLength(GUIDE_SECTIONS.length);
    expect(sections[0]!.id).toBe('overview');
    expect(JSON.stringify(result)).not.toContain('第一步');
  });

  it('get 返回正文；未知 topic 是三段式', async () => {
    const result = await call({ action: 'get', topic: 'flow-ops' });
    expect(result.topic).toBe('flow-ops');
    expect(String(result.body)).toContain('add-node');
    const error = await call({ action: 'get', topic: '不存在' }).then(
      () => new Error('应当抛错'),
      (cause: unknown) => cause as Error,
    );
    const lines = error.message.split('\n');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toContain('没有章节');
    expect(lines[1]).toContain('flow-ops');
  });

  it('缺 action / 缺 topic 都是三段式', async () => {
    const missingAction = await call({}).then(
      () => new Error('应当抛错'),
      (cause: unknown) => cause as Error,
    );
    expect(missingAction.message.split('\n')).toHaveLength(3);
    const missingTopic = await call({ action: 'get' }).then(
      () => new Error('应当抛错'),
      (cause: unknown) => cause as Error,
    );
    expect(missingTopic.message.split('\n')).toHaveLength(3);
  });

  it('section 关键字只留命中段；未命中回整章并注明', async () => {
    const hit = await call({ action: 'get', topic: 'flow-ops', section: 'remove-edge' });
    expect(String(hit.body)).toContain('remove-edge');
    expect(String(hit.body).length).toBeLessThan(GUIDE_BY_ID.get('flow-ops')!.body.length);
    const miss = await call({ action: 'get', topic: 'flow-ops', section: '绝不存在关键字' });
    expect(String(miss.body)).toContain('未命中任何段落');
    expect(String(miss.body)).toContain(GUIDE_BY_ID.get('flow-ops')!.body.slice(0, 20));
  });
});

describe('防漂移（CI 拦截）', () => {
  it('每个 teamagents_flow action 都在 flow-ops 章出现', () => {
    const body = GUIDE_BY_ID.get('flow-ops')!.body;
    for (const action of FLOW_ACTIONS) expect(body).toContain(action);
  });

  it('每个校验码都在 troubleshooting 章出现', () => {
    const body = GUIDE_BY_ID.get('troubleshooting')!.body;
    for (const code of FLOW_ISSUE_CODES) expect(body).toContain(code);
  });

  it('说明书里提到的配置工具都真实存在（角色/分组/流程/说明书）', () => {
    const overview = GUIDE_BY_ID.get('overview')!.body;
    for (const name of ['teamagents_role', 'teamagents_team', 'teamagents_flow', 'teamagents_guide']) {
      expect(overview).toContain(name);
    }
  });
});

describe('可见性', () => {
  it('普通会话可见；库不可用时按「不是成员」放行', () => {
    const tool = mount().find((entry) => entry.name === 'teamagents_guide')!;
    expect(tool.when({ agent: { id: 'session-ordinary' } })).toBe(true);
    const broken = { openDb: () => { throw new Error('db down'); } };
    const tools: RegisteredTool[] = [];
    const ctx = {
      tools: {
        register(definition: Omit<RegisteredTool, 'when'>, options: { when: RegisteredTool['when'] }) {
          tools.push({ ...definition, when: options.when });
          return () => {};
        },
      },
    };
    registerGuideTools(ctx as never, broken as never);
    expect(tools[0]!.when({ agent: { id: 'session-whatever' } })).toBe(true);
  });
});
