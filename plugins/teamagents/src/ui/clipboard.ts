// 复制路径（M5 P1-11，设计 §11.3「文件链接」：点击复制路径 + toast）。
// 只做 navigator.clipboard 的最小消费面与结果折叠——不碰 React / DOM 结构，测试注入假 clipboard。
// 无权限/被拒/环境不提供（file:// 桌面壳可能没有 clipboard）都按 'failed' 处理，由 UI 提示
// 「复制失败，请手动选中」，绝不吞掉点击、也不抛给事件处理方。

/** 复制结果：成功 / 失败（调用方选 locale 文案） */
export type ClipboardOutcome = 'copied' | 'failed';

/** 复制结果提示的自动清除时长（与成员栏行内错误同一节奏） */
export const PATH_TOAST_CLEAR_MS = 3000;

/** navigator.clipboard 的最小消费面（只用到 writeText） */
export interface ClipboardLike {
  writeText(text: string): Promise<void>;
}

/**
 * 从任意全局作用域解析 clipboard（生产传 globalThis；测试传假作用域）。
 * 形状不对/缺 writeText → null（调用方按「不可用」提示，不抛错）。
 * 绑定调用 this —— 浏览器原生 Clipboard 方法依赖 this。
 */
export function resolveClipboard(scope: unknown = globalThis): ClipboardLike | null {
  if (typeof scope !== 'object' || scope === null) return null;
  const navigator = (scope as { navigator?: unknown }).navigator;
  if (typeof navigator !== 'object' || navigator === null) return null;
  const clipboard = (navigator as { clipboard?: unknown }).clipboard;
  if (typeof clipboard !== 'object' || clipboard === null) return null;
  const writeText = (clipboard as { writeText?: unknown }).writeText;
  if (typeof writeText !== 'function') return null;
  return {
    writeText: (text: string) => (writeText as (value: string) => Promise<void>).call(clipboard, text),
  };
}

/**
 * 复制文本：成功 'copied'；clipboard 缺席、writeText 抛错/拒绝 → 'failed'（绝不抛）。
 * @param text 要高亮的路径原文（原样复制，不做归一）
 * @param clipboard resolveClipboard 的产物（测试注入假件）
 */
export async function copyTextToClipboard(text: string, clipboard: ClipboardLike | null): Promise<ClipboardOutcome> {
  if (clipboard === null || text === '') return 'failed';
  try {
    await clipboard.writeText(text);
    return 'copied';
  } catch {
    return 'failed';
  }
}
