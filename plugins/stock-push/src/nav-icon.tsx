// 左侧导航「股票推送」行图标：股票折线 + 未读红点 + 通知权限请求。
//
// 拆成独立模块的原因：
// - 图标+红点被 `sidebar.panellist` 使用，guide 胶囊复用同一个 `StockPushGlyph`；
// - 点击行为（用户手势请求通知权限、不阻止宿主行点击）与红点渲染是纯展示逻辑，便于冒烟脚本直接验证。
import * as React from 'react';

import { requestNotificationPermission } from './notify.js';
import { getPushPresence, subscribePushPresence, unreadBadgeText } from './unread.js';

/**
 * 点击左侧导航行（用户手势）时的通知权限请求。
 *
 * **明确不 `preventDefault` / `stopPropagation`**：宿主 sidebar 的行点击要继续执行
 * `selectPanel('stock-push')`，插件只借用这次用户手势请求一次通知权限（`notify.ts` 内部
 * 已按权限状态 + in-flight 去重，非 default 不会重复弹）。
 * @param event - 宿主行点击事件（这里不消费，仅用于表达“不阻止默认行为”）。
 */
export function requestNotificationOnNavClick(event?: {
  preventDefault?: () => void;
  stopPropagation?: () => void;
}): void {
  void event;
  requestNotificationPermission();
}

/**
 * 左侧导航行图标：折线 + 信号点，右上角未读红点。
 *
 * 红点来自共享 store（watcher 更新），0 条完全不渲染；`pointer-events:none` 不挡宿主行点击。
 * @param props - 宿主下发的图标尺寸与选中态。
 * @returns 图标 + 未读红点（包在定位容器里）。
 */
export function StockPushNavIcon({
  size = 18,
  active = false,
}: {
  size?: number;
  active?: boolean;
}): React.ReactElement {
  const presence = React.useSyncExternalStore(
    subscribePushPresence,
    getPushPresence,
    getPushPresence,
  );
  const badge = unreadBadgeText(presence.unread);
  return (
    <span className="dsp-nav-icon" onClick={(event) => requestNotificationOnNavClick(event)}>
      <StockPushGlyph size={size} active={active} />
      {badge !== '' && (
        <span className="dsp-nav-badge" aria-hidden="true">
          {badge}
        </span>
      )}
    </span>
  );
}

/**
 * 插件图标：折线 + 信号点（描边 currentColor，尺寸随宿主传入）。
 *
 * 左侧导航行按选中态传 `active`：选中用品牌色、未选中用次级文字色（与宿主其它面板图标一致）；
 * guide 胶囊不传 active，按未选中色画。
 * @param props - 尺寸与选中态。
 * @returns SVG 图标。
 */
export function StockPushGlyph({
  size = 18,
  active = false,
}: {
  size?: number;
  active?: boolean;
}): React.ReactElement {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      style={{
        display: 'block',
        color: active ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-label-secondary)',
      }}
    >
      {/* 底部基准线 */}
      <path d="M3.5 20h17" />
      {/* 股票折线 */}
      <path d="M5 15.8 9.3 11l3.1 2.7L18.2 7" />
      {/* 末尾的信号点 */}
      <circle cx="18.6" cy="6.4" r="2" fill="currentColor" stroke="none" />
    </svg>
  );
}
