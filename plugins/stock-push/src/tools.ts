// Agent 工具：stock_push_status / stock_push_recent / stock_push_history。
//
// 注册形状照 aiworkflow / kinemesh 的原生 definition（不 import DSH 内部包，纯对象注册）：
// `{ name, description, parameters, output: { schema, render }, execute }`。
// parameters 用 JSON Schema 子集；output.schema 必填（管线会用它校验返回值），
// execute 只返回纯 JSON 值，展示文本交给 render。
import { clampInt, describeError } from './runtime.js';
import { fetchHistory, HISTORY_TIMEOUT_MS } from './source.js';
import { EVENTS_LIMIT, computeCounts, connectionSnapshot, type PushStore } from './store.js';

/** 与 DSH `ToolDefinition` 对齐的最小形状。 */
interface AgentTool {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  output: {
    schema: Record<string, unknown>;
    render: (args: unknown, value: unknown) => Array<{ type: 'text'; text: string }>;
  };
  execute: (args: any, exec: any) => Promise<unknown>;
  timeoutMs?: number;
}

/**
 * 把工具返回值渲染成一段文本（JSON 化，便于模型直接读结构）。
 * @param value - execute 返回的纯 JSON 值。
 * @returns 单个 text content block。
 */
function textResult(value: unknown): Array<{ type: 'text'; text: string }> {
  return [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }];
}

/** 三个工具共用的 output 声明：对象根、字段自定义（schema 只要求形状宽松以免误伤自身返回值）。 */
const OBJECT_OUTPUT = {
  schema: { type: 'object', additionalProperties: true },
  render: (_args: unknown, value: unknown): Array<{ type: 'text'; text: string }> => textResult(value),
};

/**
 * 注册三个工具，返回一次性释放句柄。
 * @param ctx - 宿主上下文（`tools` 已注入）。
 * @param store - 内存 store（status / recent 直接读它）。
 * @param baseUrl - 上游基地址（history 代转用）。
 * @returns 释放函数（倒序撤销，重复释放忽略）。
 */
export function registerTools(ctx: any, store: PushStore, baseUrl: string): () => void {
  const disposers: Array<() => void> = [];
  for (const definition of [statusTool(store), recentTool(store), historyTool(baseUrl)]) {
    disposers.push(ctx.tools.register(definition));
  }
  return () => {
    for (const dispose of disposers.reverse()) {
      try {
        dispose();
      } catch {
        // 重复释放忽略
      }
    }
  };
}

/**
 * `stock_push_status`：连接体检 + 待卖/已卖计数 + 收益摘要。只读内存，不发网络请求。
 * @param store - 内存 store。
 * @returns 工具定义。
 */
function statusTool(store: PushStore): AgentTool {
  return {
    name: 'stock_push_status',
    description:
      '查看「股票推送」插件的连接状态与内存快照：SSE 连接态（connecting/connected/reconnecting/offline）、' +
      '最近一条推送的时间、最近一次错误、待卖/已卖条数，以及实盘与回填的收益摘要。' +
      '只读内存、不发网络请求；页面上看不到推送或想知道数据是否新鲜时先调它。',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    output: OBJECT_OUTPUT,
    async execute() {
      return {
        ok: true,
        connection: connectionSnapshot(store),
        counts: computeCounts(store),
        cursor: store.cursor,
        eventCount: store.events.length,
        itemCount: store.items.size,
        totalCount: store.totalCount,
        tasks: store.tasks,
        summary: store.summary,
        backfillSummary: store.backfillSummary,
        seeded: store.seeded,
        seededAt: store.seededAt,
        snapshotAt: store.snapshotAt,
        serverTime: new Date().toISOString(),
      };
    },
  };
}

/**
 * `stock_push_recent`：最近 N 条推送事件（pick/sell，倒序，最新在前）。
 * @param store - 内存 store。
 * @returns 工具定义。
 */
function recentTool(store: PushStore): AgentTool {
  return {
    name: 'stock_push_recent',
    description:
      '读取最近若干条股票推送事件（新的推荐 pick 与卖出确认 sell），最新在前。' +
      '每条带服务端事件时间、代码、名称、状态与价格/收益率字段（pending 行的价格字段为 null）。' +
      '只读内存事件环（最多 200 条），不发网络请求；要翻更早的记录用 stock_push_history。',
    parameters: {
      type: 'object',
      properties: {
        limit: {
          type: 'integer',
          description: `返回条数，缺省 10，取值范围 1–${EVENTS_LIMIT}（内存事件环容量），越界自动钳位`,
        },
      },
      additionalProperties: false,
    },
    output: OBJECT_OUTPUT,
    async execute(args) {
      const limit = clampInt(args?.limit, 10, 1, EVENTS_LIMIT);
      // 倒序：事件环按 seq 升序存，页面与模型都更关心最新一条
      const events = store.events.slice(-limit).reverse();
      return {
        ok: true,
        cursor: store.cursor,
        limit,
        returned: events.length,
        events,
      };
    },
  };
}

/**
 * `stock_push_history`：代转上游历史接口（支持 offset/limit/taskId，status 在本地过滤当前页）。
 * @param baseUrl - 上游基地址。
 * @returns 工具定义。
 */
function historyTool(baseUrl: string): AgentTool {
  return {
    name: 'stock_push_history',
    description:
      '翻查股票的 AI 选股/持仓历史（推荐与卖出记录，含已结算收益），宿主代转服务器的 ' +
      'GET /api/ai-selection/history。按 offset/limit 分页，可只取某个选股任务（taskId）的记录，' +
      '可用 status 只看待卖（pending）或已卖（sold）。注意：服务端不支持 status 参数，' +
      'status 过滤只作用于当前页；返回体带实时连接态之外的收益摘要（实盘 summary + 回填 backfillSummary）。',
    parameters: {
      type: 'object',
      properties: {
        offset: { type: 'integer', description: '分页偏移，缺省 0，取值范围 ≥0（负数自动钳到 0）' },
        limit: {
          type: 'integer',
          description: '每页条数，缺省 20，取值范围 1–100（服务端单页上限），越界自动钳位',
        },
        taskId: { type: 'string', description: '只看某个选股任务（32 位 hex），缺省看全部任务' },
        status: {
          type: 'string',
          enum: ['all', 'pending', 'sold'],
          description: '状态过滤：all（缺省）/ pending 待卖 / sold 已卖；只过滤当前页',
        },
      },
      additionalProperties: false,
    },
    output: OBJECT_OUTPUT,
    timeoutMs: HISTORY_TIMEOUT_MS + 5_000,
    async execute(args, exec) {
      const offset = clampInt(args?.offset, 0, 0, 1_000_000);
      const limit = clampInt(args?.limit, 20, 1, 100);
      const taskId = typeof args?.taskId === 'string' ? args.taskId.trim() : '';
      const statusRaw = typeof args?.status === 'string' ? args.status.trim() : '';
      const status = statusRaw === 'pending' || statusRaw === 'sold' ? statusRaw : 'all';

      try {
        const payload = await fetchHistory(
          baseUrl,
          { offset, limit, ...(taskId === '' ? {} : { taskId }) },
          { timeoutMs: HISTORY_TIMEOUT_MS, signal: exec?.signal as AbortSignal | undefined },
        );
        const items = status === 'all' ? payload.items : payload.items.filter((item) => item.status === status);
        return {
          ok: true,
          offset: payload.offset,
          limit: payload.limit,
          totalCount: payload.totalCount,
          status,
          returned: items.length,
          filteredNote:
            status === 'all'
              ? null
              : '服务端不支持 status 参数，这里只过滤当前页；继续翻页请按 offset 往后取。',
          items,
          tasks: payload.tasks,
          summary: payload.summary,
          backfillSummary: payload.backfillSummary,
          serverTime: new Date().toISOString(),
        };
      } catch (error) {
        // 工具失败返回结构化错误（管线不会因此结束本轮），把上游原因带出来便于自愈
        return {
          ok: false,
          error: {
            code: 'upstream-unavailable',
            message: describeError(error),
            baseUrl,
            guidance: `确认服务器可访问（curl "${baseUrl}/api/ai-selection/history?limit=1"），或先用 stock_push_status 看连接状态与最近错误。`,
          },
        };
      }
    },
  };
}
