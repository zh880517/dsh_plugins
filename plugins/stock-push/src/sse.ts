// SSE 长连接客户端：fetch + ReadableStream 解析、心跳、断线指数退避与卸载中止。
//
// 为什么不用 EventSource：EventSource 是浏览器 API，Node 里没有，而且我们需要自定义
// `accept: text/event-stream` 与 AbortSignal 取消；fetch + response.body.getReader() 已经够用，
// 也避免为一条长连接引入任何 npm 依赖。
//
// 生命周期：startRealtimeSync 返回 { stop }，由 host.ts 的 ctx.effect 持有；stop 之后
// 所有退避定时器被清空（挂起的 sleep 立刻返回）、所有 AbortController abort，
// runSync 的循环在下一个检查点退出。
import { applySeed, applySnapshot, mergeHistory, recordEvent, upsertItem, type PushStore } from './store.js';
import { normalizeItem } from './contract.js';
import { describeError, isRecord, unrefTimer } from './runtime.js';
import { fetchHistory, SEED_LIMIT, SEED_TIMEOUT_MS, seedFailureText } from './source.js';

/** 上游 SSE 频道路径（node-server `GET /realtime/:channel`）。 */
export const SSE_PATH = '/realtime/ai-selection';

/** 退避基数：第一次重连等 1s，之后翻倍。 */
export const BACKOFF_BASE_MS = 1_000;

/** 退避上限：30s（spec 2.2）。 */
export const BACKOFF_MAX_MS = 30_000;

/** 连续失败到第 6 次（累计约 61s）就把连接态标成 offline：UI 用它区分「还在重连」与「服务端不可用」。 */
export const OFFLINE_AFTER_ATTEMPTS = 6;

/**
 * 握手超时：只约束「等响应头」，不约束读流（长连接本来就不设总超时）。
 * 网关/负载均衡偶尔会把请求挂住不返回，没有这个上限就会永远停在 connecting、再也不重试。
 */
export const SSE_HANDSHAKE_TIMEOUT_MS = 20_000;

/** 一个可被 stop 提前唤醒的 sleep。 */
interface Sleeper {
  readonly timer: ReturnType<typeof setTimeout>;
  readonly resolve: () => void;
}

/** 连接循环的控制器：停止标记 + 定时器集合 + AbortController 集合 + 补播种在飞标记。 */
interface SyncControl {
  stopped: boolean;
  /** 补播种是否在飞（连接抖动时避免并发拉历史） */
  backfilling: boolean;
  readonly controllers: Set<AbortController>;
  readonly sleepers: Set<Sleeper>;
  track(controller: AbortController): AbortController;
  untrack(controller: AbortController): void;
  sleep(ms: number): Promise<void>;
  stop(): void;
}

/** 长连接句柄（host.ts 只需 stop）。 */
export interface RealtimeSync {
  stop(): void;
}

/**
 * 建控制器：所有定时器都 unref，stop 时先关定时器（唤醒 sleep）再 abort 在飞请求。
 * @returns 控制器。
 */
function createControl(): SyncControl {
  const controllers = new Set<AbortController>();
  const sleepers = new Set<Sleeper>();
  const control: SyncControl = {
    stopped: false,
    backfilling: false,
    controllers,
    sleepers,
    track(controller: AbortController): AbortController {
      controllers.add(controller);
      return controller;
    },
    untrack(controller: AbortController): void {
      controllers.delete(controller);
    },
    sleep(ms: number): Promise<void> {
      return new Promise<void>((resolve) => {
        const sleeper: Sleeper = {
          timer: setTimeout(() => {
            sleepers.delete(sleeper);
            resolve();
          }, ms),
          resolve,
        };
        unrefTimer(sleeper.timer);
        sleepers.add(sleeper);
      });
    },
    stop(): void {
      control.stopped = true;
      // 先唤醒 sleep：否则重连循环会一直挂在退避定时器上
      for (const sleeper of [...sleepers]) {
        clearTimeout(sleeper.timer);
        sleepers.delete(sleeper);
        sleeper.resolve();
      }
      for (const controller of controllers) {
        try {
          controller.abort(new Error('插件已卸载'));
        } catch {
          // 已 abort 的忽略
        }
      }
      controllers.clear();
    },
  };
  return control;
}

/**
 * 启动「历史播种 → 常驻 SSE」的后台同步（不阻塞插件激活）。
 * @param store - 内存 store。
 * @param baseUrl - 上游基地址。
 * @returns 停止句柄。
 */
export function startRealtimeSync(store: PushStore, baseUrl: string): RealtimeSync {
  const control = createControl();
  void runSync(store, baseUrl, control);
  return {
    stop(): void {
      control.stop();
    },
  };
}

/**
 * 指数退避：`min(1000 * 2^attempt, 30000)`，attempt 从 0 起（0 → 1s，1 → 2s，5 及以上 → 30s）。
 * @param attempt - 已连续失败次数减一（0 表示第一次重试）。
 * @returns 等待毫秒数。
 */
export function backoffDelay(attempt: number): number {
  const exponent = Math.min(Math.max(0, Math.trunc(attempt)), 10);
  return Math.min(BACKOFF_BASE_MS * 2 ** exponent, BACKOFF_MAX_MS);
}

/**
 * 后台主流程：先播种历史（失败只记录），再进入长连接循环。
 * @param store - 内存 store。
 * @param baseUrl - 上游基地址。
 * @param control - 连接控制器。
 */
async function runSync(store: PushStore, baseUrl: string, control: SyncControl): Promise<void> {
  try {
    await syncHistory(store, baseUrl, control);
  } catch (error) {
    // 播种失败不阻塞长连接：SSE 的 snapshot 会补齐数据，这里只留一条可诊断的错误
    if (!control.stopped) {
      store.connection.lastError = seedFailureText(error);
      store.connection.lastErrorAt = new Date().toISOString();
    }
  }
  if (control.stopped) return;
  await pump(store, baseUrl, control);
}

/** 历史同步结果：`seed` 表示没有基线、直接播种（不产生事件）；`merge` 表示按 key 比对补事件。 */
interface HistorySyncResult {
  readonly mode: 'seed' | 'merge';
  readonly picks: number;
  readonly sells: number;
}

/**
 * 拉一页历史并写进 store：没有基线时是「播种」（不产生事件），已有基线时是「合并」
 * （把断线期间新增的推荐/卖出补成 pick/sell 事件）。
 *
 * 为什么每次连接成功都要拉一次：服务端只在频道**首次被订阅**时发 `snapshot`。如果频道一直有
 * 别的订阅者（`channelOpened` 不触发），重连后我们只会收到之后的新事件，断线期间的变化永远补不回来。
 * @param store - 内存 store。
 * @param baseUrl - 上游基地址。
 * @param control - 连接控制器。
 * @returns 本次同步的方式与补出的事件条数。
 */
async function syncHistory(store: PushStore, baseUrl: string, control: SyncControl): Promise<HistorySyncResult> {
  const controller = control.track(new AbortController());
  try {
    const payload = await fetchHistory(
      baseUrl,
      { offset: 0, limit: SEED_LIMIT },
      { timeoutMs: SEED_TIMEOUT_MS, signal: controller.signal },
    );
    if (control.stopped) return { mode: 'seed', picks: 0, sells: 0 };
    const at = new Date().toISOString();
    if (!store.seeded) {
      applySeed(store, payload, at);
      return { mode: 'seed', picks: 0, sells: 0 };
    }
    const merged = mergeHistory(store, payload, at);
    return { mode: 'merge', picks: merged.picks, sells: merged.sells };
  } finally {
    control.untrack(controller);
  }
}

/**
 * 连接成功后静默补播种：不阻塞读流，失败只记状态（下一次连接成功还会再试）。
 * 在飞时直接跳过，避免连接抖动造成并发拉历史。
 * @param store - 内存 store。
 * @param baseUrl - 上游基地址。
 * @param control - 连接控制器。
 */
function backfillAfterConnect(store: PushStore, baseUrl: string, control: SyncControl): void {
  if (control.stopped || control.backfilling) return;
  control.backfilling = true;
  void (async () => {
    try {
      await syncHistory(store, baseUrl, control);
    } catch (error) {
      // 补播种失败不阻塞 SSE：最新数据仍可由后续 snapshot / 推流补上，这里只记录可诊断状态
      if (!control.stopped) {
        store.connection.lastError = `重连补播种失败：${describeError(error)}`;
        store.connection.lastErrorAt = new Date().toISOString();
      }
    } finally {
      control.backfilling = false;
    }
  })();
}

/**
 * 连接循环：连接 → 读流 → 断线 → 退避 → 再连接，直到 stop。
 * @param store - 内存 store。
 * @param baseUrl - 上游基地址。
 * @param control - 连接控制器。
 */
async function pump(store: PushStore, baseUrl: string, control: SyncControl): Promise<void> {
  const url = `${baseUrl}${SSE_PATH}`;
  let attempt = 0;

  while (!control.stopped) {
    const controller = control.track(new AbortController());
    const handshakeTimer = setTimeout(() => {
      controller.abort(new Error(`SSE 握手超时（${SSE_HANDSHAKE_TIMEOUT_MS}ms 内没有响应头）`));
    }, SSE_HANDSHAKE_TIMEOUT_MS);
    unrefTimer(handshakeTimer);
    try {
      const response = await fetch(url, {
        method: 'GET',
        headers: { accept: 'text/event-stream', 'cache-control': 'no-cache' },
        signal: controller.signal,
      });
      // 响应头已到：撤掉握手超时，进入读流阶段（长连接不设总超时）
      clearTimeout(handshakeTimer);
      if (!response.ok) {
        // 不读的响应体要显式 cancel，否则 socket 会挂到连接池超时
        try {
          await response.body?.cancel();
        } catch {
          // 已经关闭/不可取消时忽略
        }
        throw new Error(`SSE 握手失败：HTTP ${response.status}`);
      }
      if (response.body === null) throw new Error('SSE 响应没有可读数据流');

      attempt = 0;
      store.connection.state = 'connected';
      store.connection.lastError = null;
      store.connection.lastErrorAt = null;
      store.connection.reconnectAttempt = 0;

      // 每次连接成功都静默补一次历史：服务端只在频道首次被订阅时发 snapshot，
      // 频道被别的订阅者维持时重连不会收到 snapshot，断线期间的变化只能靠这次补播种补回
      backfillAfterConnect(store, baseUrl, control);

      await readSseStream(response.body, (message) => handlePushMessage(store, message));
      // 正常 EOF：服务端重启或网关断开，按断线处理
      throw new Error('SSE 数据流已结束');
    } catch (error) {
      if (control.stopped) return;
      // 自己 abort（握手超时）时透出带原因的文案，别只留一个 "This operation was aborted"
      const reason = controller.signal.aborted && controller.signal.reason instanceof Error ? controller.signal.reason : error;
      attempt += 1;
      store.connection.reconnectAttempt = attempt;
      store.connection.lastError = describeError(reason);
      store.connection.lastErrorAt = new Date().toISOString();
      store.connection.state = attempt >= OFFLINE_AFTER_ATTEMPTS ? 'offline' : 'reconnecting';
      await control.sleep(backoffDelay(attempt - 1));
    } finally {
      clearTimeout(handshakeTimer);
      control.untrack(controller);
    }
  }
}

/**
 * 逐块读取 SSE 流：`\n\n` 分块，`data:` 行拼成 JSON。
 * 按 SSE 规范忽略其它字段（`event:` / `id:` / 注释行 `:`）。
 * @param body - `response.body`。
 * @param onMessage - 每解析出一条 JSON 调用一次。
 */
export async function readSseStream(
  body: ReadableStream<Uint8Array>,
  onMessage: (message: unknown) => void,
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done === true) return;
      if (value === undefined) continue;
      buffer += decoder.decode(value, { stream: true });
      // 统一成 LF：服务端或代理可能用 CRLF；跨块被切开的 \r\n 下一轮拼上后同样会被替换
      buffer = buffer.replace(/\r\n/g, '\n');
      let boundary = buffer.indexOf('\n\n');
      while (boundary >= 0) {
        dispatchSseChunk(buffer.slice(0, boundary), onMessage);
        buffer = buffer.slice(boundary + 2);
        boundary = buffer.indexOf('\n\n');
      }
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // 流已被 cancel/errored 时 releaseLock 可能抛错，忽略
    }
  }
}

/**
 * 解析一个 SSE 事件块（块内多行以 `\n` 分隔）。
 * @param chunk - 不含末尾空行的事件块。
 * @param onMessage - 解析成功后回调。
 */
export function dispatchSseChunk(chunk: string, onMessage: (message: unknown) => void): void {
  const dataLines: string[] = [];
  for (const line of chunk.split('\n')) {
    if (!line.startsWith('data:')) continue;
    // 规范允许 `data:` 后跟一个前导空格
    dataLines.push(line.slice(5).replace(/^ /, ''));
  }
  if (dataLines.length === 0) return;
  const payload = dataLines.join('\n').trim();
  if (payload === '' || payload === '[DONE]') return;
  let parsed: unknown;
  try {
    parsed = JSON.parse(payload);
  } catch {
    // 半截 JSON / 非法帧：跳过这一帧，保持长连接（下一帧通常就是完整的）
    return;
  }
  onMessage(parsed);
}

/**
 * 处理一条已解析的 SSE 消息：snapshot 整体替换，pick/sell upsert + 追加事件，ping 只刷新心跳。
 * @param store - 内存 store。
 * @param message - 解析后的 JSON。
 */
export function handlePushMessage(store: PushStore, message: unknown): void {
  if (!isRecord(message)) return;
  const at = typeof message.at === 'string' && message.at.trim() !== '' ? message.at : new Date().toISOString();
  store.connection.lastEventAt = at;

  const type = typeof message.type === 'string' ? message.type : '';
  if (type === 'snapshot') {
    applySnapshot(store, message, at);
    return;
  }
  if (type === 'pick' || type === 'sell') {
    const item = normalizeItem(message.item);
    if (item === undefined) return;
    upsertItem(store, item);
    // 走 recordEvent 做同 key 同类型去重：与重连补播种补出的事件不双记
    recordEvent(store, type, at, item);
    return;
  }
  // ping（心跳）与未知类型：只刷新 lastEventAt，不产生事件
}
