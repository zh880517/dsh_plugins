// 浮层键盘/焦点管理（M5-2 P1-8）：**一处实现，四个浮层复用**——
// ConfirmDialog（widgets.tsx；删除角色/预分组/取消群聊都走它）、@成员选择浮层（mention-dock）、
// hero 分组选择浮层（hero-option）、成员卡片（mention-view）。
//
// 职责（对齐 wai-aria dialog 模式的最小集）：
// - 打开时把焦点移到浮层内第一个可聚焦元素（焦点不再留在触发按钮上）；
// - Tab / Shift+Tab 在浮层内循环（不让焦点跑到遮罩后的页面）；
// - Esc 关闭（请求在飞时调用方传 undefined，Esc 不动作）；
// - 关闭/卸载时焦点回到打开前的 activeElement（触发元素）；
// - document keydown 监听在 effect cleanup 里摘掉（不泄漏、不重复累积）。
//
// 常驻组件（@按钮 + 条件渲染的浮层）用 active 开关控制接管时机；只在打开期间挂载的对话框
// （ConfirmDialog 等）传 active=true 即可——挂载即接管、卸载即归还焦点。
// 无 document 的环境（renderToStaticMarkup 静态渲染）不执行 effect，天然安全。
import * as React from 'react';

/** 浮层内的可聚焦元素选择器（禁用项与 aria-hidden 由 overlayFocusables 再过滤） */
export const OVERLAY_FOCUSABLE_SELECTOR =
  'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

/** 浮层内当前可聚焦的元素（文档顺序） */
export function overlayFocusables(root: HTMLElement | null): HTMLElement[] {
  if (root === null) return [];
  const nodes = root.querySelectorAll<HTMLElement>(OVERLAY_FOCUSABLE_SELECTOR);
  const focusable: HTMLElement[] = [];
  for (const node of nodes) {
    if (node.hasAttribute('disabled')) continue;
    if (node.getAttribute('aria-hidden') === 'true') continue;
    focusable.push(node);
  }
  return focusable;
}

/**
 * Tab 循环决策（纯函数，固定矩阵见测试）：
 * @returns null = 让浏览器按默认行为移动（当前在中间位置）；数字 = 要聚焦的元素下标（回绕）
 * - 空浮层：null（无可聚焦元素，不拦截）；
 * - 焦点不在浮层内（currentIndex < 0）：Tab → 首个，Shift+Tab → 末个；
 * - 正向在末个 → 首个；反向在首个 → 末个。
 */
export function tabWrapTarget(count: number, currentIndex: number, shiftKey: boolean): number | null {
  if (count === 0) return null;
  if (currentIndex < 0 || currentIndex >= count) return shiftKey ? count - 1 : 0;
  if (shiftKey) return currentIndex === 0 ? count - 1 : null;
  return currentIndex === count - 1 ? 0 : null;
}

export interface OverlayFocusOptions {
  /** 是否接管键盘/焦点（常驻组件用开关；只打开期间挂载的对话框传 true） */
  active: boolean;
  /** 浮层根节点：聚焦范围 = 根内可聚焦元素 */
  rootRef: React.RefObject<HTMLElement | null>;
  /** Esc 关闭；undefined = 当前不允许关闭（例如动作请求在飞），Esc 静默忽略 */
  onClose: (() => void) | undefined;
}

/**
 * 浮层焦点管理 hook（见文件头）。调用方负责把 rootRef 挂到浮层根节点上
 * （`<div className="ta-dialog" ref={rootRef} …>`）。
 */
export function useOverlayFocus(options: OverlayFocusOptions): void {
  const { active, rootRef, onClose } = options;
  // onClose 不进 effect 依赖：busy 等状态变化不该重挂监听/重移焦点；读最新值用 ref。
  const closeRef = React.useRef(onClose);
  closeRef.current = onClose;

  React.useEffect(() => {
    if (!active) return;
    const root = rootRef.current;
    if (root === null || typeof document === 'undefined') return;
    const previous = document.activeElement as HTMLElement | null;
    // 打开即移焦：浮层内第一个可聚焦元素（焦点陷阱的起点）
    overlayFocusables(root)[0]?.focus();

    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        const close = closeRef.current;
        if (close === undefined) return;
        event.stopPropagation(); // 不让宿主也把这次 Esc 当成自己的快捷键
        close();
        return;
      }
      if (event.key !== 'Tab') return;
      const items = overlayFocusables(root);
      const currentIndex = items.indexOf(document.activeElement as HTMLElement);
      const target = tabWrapTarget(items.length, currentIndex, event.shiftKey);
      if (target === null) return;
      event.preventDefault();
      items[target]?.focus();
    };
    // 捕获阶段监听：宿主的 React 树与 portal 都挂在 document 下，Esc 先到浮层。
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      // 关闭后焦点回到触发元素（已被卸载/移除时跳过，避免把焦点丢给 body）
      if (previous !== null && previous.isConnected && typeof previous.focus === 'function') previous.focus();
    };
  }, [active, rootRef]);
}
