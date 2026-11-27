// 上游数据源：服务端地址解析 + 历史接口的 HTTP 访问（播种与 /history 代转共用）。
//
// 为什么由 Host 半直连：测试站没有开 CORS，浏览器的 fetch 读不到 /api/*，
// 所以只能让 Node 侧的 Host 半去取，再经同源路由交给页面（spec 0 节已确认）。
import { normalizeHistoryPayload, type AiSelectionHistoryPayload } from './contract.js';
import { describeError, unrefTimer } from './runtime.js';

/** 缺省上游：测试站（spec 0 节）。 */
export const DEFAULT_BASE_URL = 'https://quant.kylestudio.xin';

/** 历史接口缺省超时（spec 2.2：15s）。 */
export const HISTORY_TIMEOUT_MS = 15_000;

/** 启动播种取多少条（与服务端单页上限一致）。 */
export const SEED_LIMIT = 100;

/** 播种超时：比 /history 短，避免长连接被慢请求拖住启动。 */
export const SEED_TIMEOUT_MS = 8_000;

/** 历史接口路径。 */
const HISTORY_PATH = '/api/ai-selection/history';

/**
 * 解析上游地址：`DSH_STOCK_PUSH_BASE_URL` 非空时覆盖缺省测试站，末尾斜杠统一去掉。
 * 每次 apply 读一次环境变量（不在模块顶层求值），便于测试与换环境。
 * @returns 形如 `https://host`（无末尾斜杠）的基地址。
 */
export function resolveBaseUrl(): string {
  const raw = process.env.DSH_STOCK_PUSH_BASE_URL;
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  const target = trimmed === '' ? DEFAULT_BASE_URL : trimmed;
  return target.replace(/\/+$/, '');
}

/** 历史接口查询参数。 */
export interface HistoryQuery {
  readonly offset?: number;
  readonly limit?: number;
  readonly taskId?: string;
}

/**
 * 拼上游历史接口 URL（参数与 node-server 的 controller 同名）。
 * @param baseUrl - 上游基地址。
 * @param query - offset / limit / taskId。
 * @returns 完整 URL。
 */
export function buildHistoryUrl(baseUrl: string, query: HistoryQuery): string {
  const params = new URLSearchParams();
  params.set('offset', String(query.offset ?? 0));
  params.set('limit', String(query.limit ?? 20));
  const taskId = typeof query.taskId === 'string' ? query.taskId.trim() : '';
  if (taskId !== '') params.set('taskId', taskId);
  return `${baseUrl}${HISTORY_PATH}?${params.toString()}`;
}

/**
 * 拉一页历史并归一化。失败一律抛出（调用方决定降级成 502 或工具错误）。
 * @param baseUrl - 上游基地址。
 * @param query - offset / limit / taskId。
 * @param options - 超时、取消信号与自定义超时时长。
 * @returns 归一化后的历史返回体。
 * @throws 网络错误、非 2xx、JSON 解析失败、超时（AbortError）。
 */
export async function fetchHistory(
  baseUrl: string,
  query: HistoryQuery,
  options: { readonly timeoutMs?: number; readonly signal?: AbortSignal } = {},
): Promise<AiSelectionHistoryPayload> {
  const raw = await fetchJson(buildHistoryUrl(baseUrl, query), {
    timeoutMs: options.timeoutMs ?? HISTORY_TIMEOUT_MS,
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  });
  return normalizeHistoryPayload(raw);
}

/** `fetchJson` 的可选参数（`exactOptionalPropertyTypes` 关闭，直接可选）。 */
interface FetchJsonOptions {
  readonly timeoutMs: number;
  readonly signal?: AbortSignal;
}

/**
 * GET 一个 JSON 端点：内部超时 + 调用方取消信号，两个都转成 abort，返回解析后的 JSON。
 * @param url - 完整 URL。
 * @param options - 超时与取消信号。
 * @returns 解析后的 JSON（形状由调用方校验）。
 * @throws 网络/HTTP/JSON/超时错误。
 */
async function fetchJson(url: string, options: FetchJsonOptions): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new Error(`上游请求超时（${options.timeoutMs}ms）`));
  }, options.timeoutMs);
  unrefTimer(timer);

  const outer = options.signal;
  const forwardAbort = (): void => {
    controller.abort(outer?.reason);
  };
  if (outer !== undefined) {
    if (outer.aborted) forwardAbort();
    else outer.addEventListener('abort', forwardAbort, { once: true });
  }

  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: { accept: 'application/json' },
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`上游返回 HTTP ${response.status}`);
    return (await response.json()) as unknown;
  } catch (error) {
    // abort 原因是我们自己塞的 Error（超时）时，把那条消息透出去，别只留一个 "aborted"
    if (controller.signal.aborted && controller.signal.reason instanceof Error) {
      throw controller.signal.reason;
    }
    throw error;
  } finally {
    clearTimeout(timer);
    if (outer !== undefined) outer.removeEventListener('abort', forwardAbort);
  }
}

/**
 * 播种失败文案（统一加前缀，方便在 connection.lastError 里一眼看出是播种还是长连接）。
 * @param error - 抛出物。
 * @returns 一句可读文本。
 */
export function seedFailureText(error: unknown): string {
  return `历史播种失败：${describeError(error)}`;
}
