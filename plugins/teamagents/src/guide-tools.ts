// AI 说明书工具（§38 / D92）：teamagents_guide。
// 目录常驻（很小）、正文按 topic 现取——说明书正文**不进默认上下文**，由模型自己决定取哪章。
// 正文是随手内联的数据（guide-data.ts），不读文件、不发网络、不新增路由。
import type { SqlWriter } from './db.js';
import { GUIDE_BY_ID, GUIDE_SECTIONS } from './guide-data.js';
import { isRoomMemberSession } from './rooms.js';

export interface GuideToolsDeps {
  openDb: () => SqlWriter;
}

interface ToolExec {
  readonly agent?: { readonly id?: unknown };
}

interface GuideToolDefinition {
  readonly name: string;
  readonly description: string;
  readonly parameters: Record<string, unknown>;
  readonly output: {
    readonly schema: Record<string, unknown>;
    readonly render: (args: unknown, value: unknown) => Array<{ type: 'text'; text: string }>;
  };
  execute(args: unknown, exec: ToolExec): Promise<unknown>;
}

const ACTIONS = ['list', 'get'] as const;

/**
 * 注册 teamagents_guide。可见性与配置工具同口径（非房间成员子代理）：
 * 普通会话与房间 Lead 能查，成员子代理不需要（它们不改配置）。
 */
export function registerGuideTools(
  ctx: {
    tools: {
      register(
        definition: GuideToolDefinition,
        options: { when: (context: { agent?: { id?: unknown } }) => boolean },
      ): () => void;
    };
  },
  deps: GuideToolsDeps,
): () => void {
  const when = ({ agent }: { agent?: { id?: unknown } }): boolean => {
    if (typeof agent?.id !== 'string' || agent.id === '') return true;
    try {
      return !isRoomMemberSession(deps.openDb(), agent.id);
    } catch {
      return true;
    }
  };
  const dispose = ctx.tools.register(guideTool(), { when });
  return () => {
    try {
      dispose();
    } catch {
      // 重复释放忽略
    }
  };
}

function guideTool(): GuideToolDefinition {
  return {
    name: 'teamagents_guide',
    description:
      'TeamAgents 配置说明书（按需取，不占默认上下文）：list 看章节目录，get {topic} 取正文。第一次配置先 get overview；画流程用 flow-ops；报错看 troubleshooting。',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: [...ACTIONS], description: 'list：章节目录（id + 一句话 + 何时用）；get：取正文（需 topic）' },
        topic: { type: 'string', description: 'get：章节 id（overview / roles / teams-plain / teams-flow / flow-ops / prompts / troubleshooting），用 list 取全量' },
        section: { type: 'string', description: 'get（可选）：只返回包含该关键字的段落（省上下文；省略 = 整章）' },
      },
      required: ['action'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          sections: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                title: { type: 'string' },
                whenToUse: { type: 'string' },
                size: { type: 'integer' },
              },
              required: ['id', 'title', 'whenToUse'],
              additionalProperties: false,
            },
          },
          topic: { type: 'string' },
          title: { type: 'string' },
          body: { type: 'string' },
        },
        required: ['ok'],
        additionalProperties: false,
      },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
    },
    async execute(args) {
      const input = argsOf(args);
      const action = input.action;
      if (action === 'list') {
        return {
          ok: true,
          sections: GUIDE_SECTIONS.map((section) => ({
            id: section.id,
            title: section.title,
            whenToUse: section.whenToUse,
            size: section.body.length,
          })),
        };
      }
      if (action !== 'get') {
        throw new Error(
          [
            action === undefined ? '缺少 action。' : `未知 action「${String(action)}」。`,
            'action 只能是 list / get；先 list 看章节目录，再 get {topic} 取正文。',
            `当前说明书共 ${GUIDE_SECTIONS.length} 章。`,
          ].join('\n'),
        );
      }
      const topic = typeof input.topic === 'string' ? input.topic.trim() : '';
      if (topic === '') {
        throw new Error(
          [
            'get 需要 topic（章节 id）。',
            `topic 取 ${GUIDE_SECTIONS.map((section) => section.id).join(' / ')} 之一；不确定就先 action:list。`,
            `当前说明书共 ${GUIDE_SECTIONS.length} 章。`,
          ].join('\n'),
        );
      }
      const section = GUIDE_BY_ID.get(topic);
      if (section === undefined) {
        throw new Error(
          [
            `没有章节「${topic}」。`,
            `可用 topic：${GUIDE_SECTIONS.map((entry) => entry.id).join(' / ')}；先用 action:list 看目录与「何时用」。`,
            `当前说明书共 ${GUIDE_SECTIONS.length} 章。`,
          ].join('\n'),
        );
      }
      const body = filterBody(section.body, typeof input.section === 'string' ? input.section.trim() : '');
      return { ok: true, topic: section.id, title: section.title, body };
    },
  };
}

/**
 * `section` 过滤：按空行切段，保留含关键字的段（含首段说明），命中为空时回整章并在末尾说明。
 * 目的是让模型可以「只取我关心的那几段」，而不是为了分页。
 */
function filterBody(body: string, keyword: string): string {
  if (keyword === '') return body;
  const lower = keyword.toLowerCase();
  const blocks = body.split(/\n{2,}/);
  const kept = blocks.filter((block, index) => index === 0 || block.toLowerCase().includes(lower));
  if (kept.length === 1) return `${body}\n\n（section「${keyword}」未命中任何段落，已返回整章）`;
  return kept.join('\n\n');
}

function argsOf(args: unknown): Record<string, unknown> {
  if (args !== null && typeof args === 'object' && !Array.isArray(args)) return args as Record<string, unknown>;
  return {};
}
