// Host 半入口：把 node-server 的 AI 选股/持仓推送接进 DSH。三件事：
//
// 1. 常驻 SSE 客户端：`GET {BASE_URL}/realtime/ai-selection`，先历史播种、再收 snapshot / pick / sell，
//    全部进内存 store（sse.ts + store.ts）。
// 2. 给页面的同源路由：`GET /stock-push/feed`（增量游标，过旧就 reset+全量）与
//    `GET /stock-push/history`（代转服务器分页，客户端拿不到跨域所以必须由宿主转）。
// 3. 给 Agent 的三个工具：stock_push_status / stock_push_recent / stock_push_history（tools.ts）。
//
// 服务端没有 CORS，浏览器不能直连，所以数据一律由本 Host 半在 Node 侧取回再转发；
// 上游不可达时路由照常注册、工具返回结构化错误，插件激活不受影响（spec 2.2 失败处理）。
import type { IncomingMessage, ServerResponse } from 'node:http';

import type { AiSelectionItem, AiSelectionSummary, AiSelectionTask } from './contract.js';
import { clampInt, describeError } from './runtime.js';
import { fetchHistory, HISTORY_TIMEOUT_MS, resolveBaseUrl } from './source.js';
import { startRealtimeSync } from './sse.js';
import {
  computeCounts,
  connectionSnapshot,
  createStore,
  oldestEventSeq,
  snapshotItems,
  type ConnectionInfo,
  type ItemCounts,
  type PushEvent,
  type PushStore,
} from './store.js';
import { registerTools } from './tools.js';

export const inject = ['webServer', 'tools'];

/** 增量 feed 路由（exact）。 */
const FEED_PATH = '/stock-push/feed';

/** 历史代转路由（exact）。 */
const HISTORY_PATH = '/stock-push/history';

/** feed 返回体（页面每 2s 拿一次）。 */
interface FeedBody {
  readonly ok: true;
  readonly connection: ConnectionInfo;
  readonly cursor: number;
  readonly reset: boolean;
  readonly events: PushEvent[];
  readonly items: AiSelectionItem[];
  readonly tasks: AiSelectionTask[];
  readonly summary: AiSelectionSummary;
  readonly backfillSummary: AiSelectionSummary;
  readonly counts: ItemCounts;
  readonly totalCount: number;
  readonly seeded: boolean;
  readonly seededAt: string | null;
  readonly snapshotAt: string | null;
  readonly serverTime: string;
}

/**
 * 插件入口：注册长连接、两个 HTTP 路由与三个工具，全部挂在 ctx.effect 上随插件卸载撤销。
 * @param ctx - 宿主上下文（`webServer` / `tools` 已注入）。
 */
export function apply(ctx: any): void {
  const baseUrl = resolveBaseUrl();
  const store = createStore(baseUrl);

  // 长连接 + 历史播种：effect 的 disposer 中止在飞请求并清空所有定时器
  ctx.effect(() => {
    const sync = startRealtimeSync(store, baseUrl);
    return () => {
      sync.stop();
    };
  }, 'stock-push realtime sync');

  // 两个 exact 路由：与 handoff 同款，handler 直接写 ServerResponse
  ctx.effect(() => {
    const disposers = [
      ctx.webServer.register({
        kind: 'exact',
        path: FEED_PATH,
        handler: (req: IncomingMessage, res: ServerResponse) => handleFeed(store, req, res),
      }),
      ctx.webServer.register({
        kind: 'exact',
        path: HISTORY_PATH,
        handler: (req: IncomingMessage, res: ServerResponse) => handleHistory(baseUrl, req, res),
      }),
    ];
    return () => {
      for (const dispose of disposers.reverse()) {
        try {
          dispose();
        } catch {
          // 重复释放忽略
        }
      }
    };
  }, 'stock-push routes');

  ctx.effect(() => registerTools(ctx, store, baseUrl), 'stock-push tools');
}

/**
 * `GET /stock-push/feed?since=<seq>`：增量推送 + 当前全量快照。
 * `since` 缺失、比宿主游标新（宿主重启过）或早于事件环（中间被裁掉）时回 `reset: true` + 全量。
 * @param store - 内存 store。
 * @param req - 原生请求。
 * @param res - 原生响应。
 */
function handleFeed(store: PushStore, req: IncomingMessage, res: ServerResponse): void {
  if (handlePreflight(req, res)) return;
  if (req.method !== 'GET') {
    sendMethodNotAllowed(req, res);
    return;
  }
  const url = new URL(req.url ?? '/', 'http://127.0.0.1');
  sendJson(req, res, 200, buildFeed(store, parseSince(url.searchParams.get('since'))));
}

/**
 * 组装 feed 返回体：先判 reset，再决定给增量还是全量事件。
 * @param store - 内存 store。
 * @param since - 客户端游标；undefined 表示首次拉取。
 * @returns feed 返回体。
 */
function buildFeed(store: PushStore, since: number | undefined): FeedBody {
  const oldest = oldestEventSeq(store);
  const drained = since === undefined || since > store.cursor || (oldest !== undefined && since < oldest - 1);
  const events = drained ? store.events.slice() : store.events.filter((event) => event.seq > since);
  return {
    ok: true,
    connection: connectionSnapshot(store),
    cursor: store.cursor,
    reset: drained,
    events,
    items: snapshotItems(store),
    tasks: store.tasks,
    summary: store.summary,
    backfillSummary: store.backfillSummary,
    counts: computeCounts(store),
    totalCount: store.totalCount,
    seeded: store.seeded,
    seededAt: store.seededAt,
    snapshotAt: store.snapshotAt,
    serverTime: new Date().toISOString(),
  };
}

/**
 * `GET /stock-push/history?offset=&limit=&taskId=`：代转服务器历史接口。
 * 成功返回**归一化后**的服务器 JSON（缺省字段会补齐：summary/backfillSummary 缺字段补 0、
 * offset/limit/totalCount 缺失时按 items 兜底；含 tasks/summary/backfillSummary/totalCount/items）；
 * 超时（15s）或上游错误返回 502 + `{ ok:false, error }`。
 * @param baseUrl - 上游基地址。
 * @param req - 原生请求。
 * @param res - 原生响应。
 */
async function handleHistory(baseUrl: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (handlePreflight(req, res)) return;
  if (req.method !== 'GET') {
    sendMethodNotAllowed(req, res);
    return;
  }
  const url = new URL(req.url ?? '/', 'http://127.0.0.1');
  const offset = clampInt(url.searchParams.get('offset'), 0, 0, 1_000_000);
  const limit = clampInt(url.searchParams.get('limit'), 20, 1, 100);
  const taskId = (url.searchParams.get('taskId') ?? '').trim();

  // 页面关掉/刷新时中止在飞请求，别让一次没人要的上游调用继续挂着
  const controller = new AbortController();
  const onClose = (): void => {
    if (!res.writableEnded) controller.abort(new Error('客户端已断开'));
  };
  if (typeof res.on === 'function') res.on('close', onClose);

  try {
    const payload = await fetchHistory(
      baseUrl,
      { offset, limit, ...(taskId === '' ? {} : { taskId }) },
      { timeoutMs: HISTORY_TIMEOUT_MS, signal: controller.signal },
    );
    if (controller.signal.aborted && res.destroyed) return;
    sendJson(req, res, 200, payload);
  } catch (error) {
    if (controller.signal.aborted && res.destroyed) return;
    sendJson(req, res, 502, {
      ok: false,
      error: { code: 'upstream-unavailable', message: describeError(error), baseUrl },
    });
  } finally {
    if (typeof res.off === 'function') res.off('close', onClose);
  }
}

/**
 * 解析客户端游标：缺失 / 非数字都当作「首次拉取」（触发 reset）。
 * @param raw - `since` 查询参数。
 * @returns 非负整数游标，或 undefined。
 */
function parseSince(raw: string | null): number | undefined {
  if (raw === null || raw.trim() === '') return undefined;
  const value = Number(raw);
  if (!Number.isFinite(value)) return undefined;
  return Math.max(0, Math.trunc(value));
}

/**
 * 处理 OPTIONS 预检（桌面壳 file:// 页面是跨源请求）。
 * @param req - 原生请求。
 * @param res - 原生响应。
 * @returns 已经处理并结束响应时为 true。
 */
function handlePreflight(req: IncomingMessage, res: ServerResponse): boolean {
  if (req.method !== 'OPTIONS') return false;
  res.statusCode = 204;
  setCorsHeaders(req, res);
  res.end();
  return true;
}

/**
 * 非 GET/OPTIONS 一律 405。
 * @param req - 原生请求。
 * @param res - 原生响应。
 */
function sendMethodNotAllowed(req: IncomingMessage, res: ServerResponse): void {
  sendJson(req, res, 405, { ok: false, error: { code: 'method-not-allowed', message: '只支持 GET' } });
}

/**
 * 写 JSON 响应：UTF-8、no-store（推送数据每次都不一样，不能被缓存）。
 * @param req - 原生请求（取 Origin 做 CORS）。
 * @param res - 原生响应。
 * @param status - HTTP 状态码。
 * @param body - 任意可序列化返回体。
 */
function sendJson(req: IncomingMessage, res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  setCorsHeaders(req, res);
  res.end(text);
}

/**
 * 跨源放行，规则照抄 handoff / aiworkflow（只读接口，按 Origin 分层）：
 *
 * - 没有 `Origin`（同源请求 / 非浏览器）→ 不设 ACAO（同源本来不受 CORS 限制）；
 * - `Origin: null`（旧桌面壳 `file://` 渲染器）→ `ACAO: null`；
 * - `Origin: dsh-app://…`（Desktop 壳页面源）→ 回显该 origin。客户端半已改为走 `dsh-app:` 协议转发的
 *   相对路径（见 endpoint.ts），正常不再需要这条；留作防御，避免别处仍有绝对 URL 调用；
 * - `Origin` 的 host 与 `req.headers.host` 相同 → 回显该 origin；
 * - 其它（陌生网页）→ 不设 ACAO，浏览器读不到响应体。
 *
 * 始终带 `Vary: Origin`：响应内容随 Origin 变化（是否带 ACAO），中间缓存必须按 Origin 分桶。
 * @param req - 原生请求。
 * @param res - 原生响应。
 */
function setCorsHeaders(req: IncomingMessage, res: ServerResponse): void {
  res.setHeader('vary', 'Origin');
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
  if (origin === undefined || origin === '') return;

  let allow: string | undefined;
  if (origin === 'null') {
    allow = 'null';
  } else if (origin.startsWith('dsh-app://')) {
    allow = origin;
  } else {
    let originHost: string | undefined;
    try {
      originHost = new URL(origin).host;
    } catch {
      originHost = undefined;
    }
    const requestHost = req.headers.host;
    if (originHost !== undefined && typeof requestHost === 'string' && originHost === requestHost) {
      allow = origin;
    }
  }
  if (allow === undefined) return;

  res.setHeader('access-control-allow-origin', allow);
  res.setHeader('access-control-allow-methods', 'GET, OPTIONS');
  res.setHeader('access-control-allow-headers', 'accept, content-type');
  res.setHeader('access-control-max-age', '600');
}
