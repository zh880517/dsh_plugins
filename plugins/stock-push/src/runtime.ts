// 运行时小工具：错误描述、JSON 记录判定、字段归一、定时器 unref。
// 纯函数、无副作用，Host 半各模块共用。

/**
 * 把定时器标记成 unref：Node 下这类心跳/退避定时器不该拖住进程退出。
 * 浏览器类型里 `setTimeout` 返回 number，没有 unref，所以先判断再调。
 * @param timer - `setTimeout` 的返回值（Node 的 Timeout 对象，或数字句柄）。
 */
export function unrefTimer(timer: unknown): void {
  if (typeof timer !== 'object' || timer === null) return;
  const candidate = timer as { unref?: unknown };
  if (typeof candidate.unref === 'function') (candidate.unref as () => void).call(timer);
}

/**
 * 统一的错误文本：`Error` 取 message（空则取 name），字符串原样，其它尽力序列化。
 * @param error - 任意抛出物。
 * @returns 给日志 / 路由 / 工具用的可读文本。
 */
export function describeError(error: unknown): string {
  if (error instanceof Error) return error.message === '' ? error.name : error.message;
  if (typeof error === 'string') return error;
  try {
    const text = JSON.stringify(error);
    return typeof text === 'string' ? text : String(error);
  } catch {
    return String(error);
  }
}

/**
 * 是否为普通对象（排除 null 与数组）。
 * @param value - 待判定值。
 * @returns 可安全按字符串键取值时为 true。
 */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * 有限数字，否则 undefined（服务端数字字段一律走这里，避免 NaN/Infinity 进 JSON）。
 * @param value - 待归一值。
 * @returns 有限数字或 undefined。
 */
export function finiteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/**
 * 非空字符串（去首尾空白），否则 undefined。
 * @param value - 待归一值。
 * @returns 去空白后的非空文本或 undefined。
 */
export function nonEmptyText(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

/**
 * 有限数字或 null：价格 / 收益率这类「pending 恒 null」字段用。
 * @param value - 待归一值。
 * @returns 有限数字或 null。
 */
export function numberOrNull(value: unknown): number | null {
  return finiteNumber(value) ?? null;
}

/**
 * 文本或 null：成交日 / 触发时间这类可空文本字段用。
 * @param value - 待归一值。
 * @returns 非空文本或 null。
 */
export function textOrNull(value: unknown): string | null {
  return nonEmptyText(value) ?? null;
}

/**
 * 整数限幅：非法值取 fallback，合法值截断取整并夹在 [min, max]。
 * 路由与工具的 query/参数校验共用，非法输入不报错而是退化成缺省（前端轮询不该因一个脏参数 500）。
 * @param raw - 原始值（字符串或数字）。
 * @param fallback - 非法时使用的缺省值。
 * @param min - 下界。
 * @param max - 上界。
 * @returns 夹紧后的整数。
 */
export function clampInt(raw: unknown, fallback: number, min: number, max: number): number {
  let value = Number.NaN;
  if (typeof raw === 'number') value = raw;
  else if (typeof raw === 'string' && raw.trim() !== '') value = Number(raw);
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(value)));
}
