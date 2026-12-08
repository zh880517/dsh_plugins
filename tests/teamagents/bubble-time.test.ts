// 气泡时间戳格式化（M25 / D81，设计 §32）：纯函数直测，不依赖机器时区。
//
// 时区策略：`formatBubbleTime` 用运行环境本地时区（浏览器即用户时区）。为了让断言与机器
// 时区无关，测试里统一用**本地时间构造** ISO 串（`new Date(y, m, d, h, min).toISOString()`），
// 再注入同一个本地 `now`——这样「当天 / 跨日」的判定在任意时区下都成立。
import { describe, expect, it } from 'vitest';

import { formatBubbleTime } from '../../plugins/teamagents/src/ui/time.js';

/** 本地时间 → ISO（UTC `Z`）串，模拟 REST 契约里 Host 写入的 ts */
function localIso(
  year: number,
  monthIndex: number,
  day: number,
  hour: number,
  minute: number,
): string {
  return new Date(year, monthIndex, day, hour, minute, 0, 0).toISOString();
}

describe('formatBubbleTime：当天只给时间、跨日给日期 + 时间（24 小时制）', () => {
  const now = new Date(2026, 11, 8, 13, 51, 0, 0); // 2026-12-08 13:51 本地

  it('当天 → HH:mm（不加日期），小时/分钟补零', () => {
    expect(formatBubbleTime(localIso(2026, 11, 8, 9, 5), now)).toBe('09:05');
    expect(formatBubbleTime(localIso(2026, 11, 8, 0, 0), now)).toBe('00:00');
    expect(formatBubbleTime(localIso(2026, 11, 8, 23, 59), now)).toBe('23:59');
    expect(formatBubbleTime(localIso(2026, 11, 8, 13, 51), now)).toBe('13:51');
  });

  it('跨日 → YYYY-MM-DD HH:mm（月/日补零，年份四位）', () => {
    expect(formatBubbleTime(localIso(2026, 11, 7, 23, 59), now)).toBe('2026-12-07 23:59');
    expect(formatBubbleTime(localIso(2026, 0, 5, 8, 7), now)).toBe('2026-01-05 08:07');
    expect(formatBubbleTime(localIso(2025, 11, 31, 23, 0), now)).toBe('2025-12-31 23:00');
  });

  it('「当天」按本地日历日判定：跨午夜 / 跨年都换日期', () => {
    // 当天 00:00 与前一天 23:59 只差一分钟，但分属两个本地日历日
    expect(formatBubbleTime(localIso(2026, 11, 8, 0, 0), new Date(2026, 11, 8, 0, 30))).toBe('00:00');
    expect(formatBubbleTime(localIso(2026, 11, 7, 23, 59), new Date(2026, 11, 8, 0, 30))).toBe('2026-12-07 23:59');
    // 跨年：12-31 23:59 在 01-01 00:01 看来是「去年」
    expect(formatBubbleTime(localIso(2025, 11, 31, 23, 59), new Date(2026, 0, 1, 0, 1))).toBe('2025-12-31 23:59');
  });

  it('24 小时制：下午不出现 12 小时制（13 点仍是 13，不是 01）', () => {
    expect(formatBubbleTime(localIso(2026, 11, 8, 13, 0), now)).toBe('13:00');
    expect(formatBubbleTime(localIso(2026, 11, 8, 12, 0), now)).toBe('12:00');
    expect(formatBubbleTime(localIso(2026, 11, 8, 21, 30), now)).toBe('21:30');
  });

  it('无法解析的时间 → 空串（调用方据此不渲染时间元素，不显示假时间）', () => {
    expect(formatBubbleTime('', now)).toBe('');
    expect(formatBubbleTime('not-a-date', now)).toBe('');
    expect(formatBubbleTime('2026-13-45T99:99:99Z', now)).toBe('');
  });

  it('缺省 now = 当前时间：同一毫秒的 ts 只给 HH:mm（不依赖测试执行时刻）', () => {
    const nowMs = Date.now();
    const at = new Date(nowMs);
    const ts = localIso(at.getFullYear(), at.getMonth(), at.getDate(), at.getHours(), at.getMinutes());
    const expected = `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
    expect(formatBubbleTime(ts)).toBe(expected);
  });
});
