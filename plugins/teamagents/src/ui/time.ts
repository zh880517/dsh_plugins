// 群聊气泡的时间戳（M25 / D81，设计 §32）：纯函数、浏览器本地时区、24 小时制。
//
// 口径（用户要求「加上日期时间，如果是当天不加日期，使用 24 小时制」）：
// - 与 `now` **同一本地日历日** → 只给 `HH:mm`（当天不加日期）；
// - 跨日（昨天/更早、或跨年）→ `YYYY-MM-DD HH:mm`（日期 + 时间，年份四位、月日补零）；
// - `ts` 解析不出来（脏数据 / 旧行）→ 空串，调用方据此**不渲染**时间元素（不显示假时间）。
//
// 时区：用运行环境的本地时区（浏览器里就是用户时区）；测试通过注入 `now` 与显式本地构造
// 的 ISO 串来固定断言，不依赖机器时区。

/** 两位补零（小时/分钟/月/日） */
function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

/** 两个时间是否落在同一个**本地**日历日（跨年时年份也参与比较） */
function sameLocalDay(left: Date, right: Date): boolean {
  return (
    left.getFullYear() === right.getFullYear() &&
    left.getMonth() === right.getMonth() &&
    left.getDate() === right.getDate()
  );
}

/**
 * 气泡时间戳文案（纯函数，便于直测）。
 * @param ts 消息时间（REST 契约的 ISO 字符串，UTC `Z` 结尾）
 * @param now 判定「当天」的参照时刻（缺省取当前时间；测试注入固定值）
 * @returns `HH:mm`（当天）/ `YYYY-MM-DD HH:mm`（跨日）/ `''`（无法解析）
 */
export function formatBubbleTime(ts: string, now: Date = new Date()): string {
  if (typeof ts !== 'string' || ts === '') return '';
  const at = new Date(ts);
  if (Number.isNaN(at.getTime())) return '';
  const time = `${pad2(at.getHours())}:${pad2(at.getMinutes())}`;
  if (sameLocalDay(at, now)) return time;
  return `${at.getFullYear()}-${pad2(at.getMonth() + 1)}-${pad2(at.getDate())} ${time}`;
}
