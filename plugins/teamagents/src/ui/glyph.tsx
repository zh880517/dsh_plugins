// 左侧导航「TeamAgents」行图标：双人格 + 气泡（描边 currentColor，跟宿主主题）。
// 与 icon.svg（市场卡片）同一意象；行内版本按宿主惯例走 currentColor + 选中态变色。
import * as React from 'react';

/**
 * 导航行图标（stock-push StockPushGlyph 同款形态）。
 * @param props - 宿主下发的图标尺寸与选中态；选中用品牌色，未选中用次级文字色。
 */
export function TeamAgentsGlyph({ size = 18, active = false }: { size?: number; active?: boolean }): React.ReactElement {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      style={{
        display: 'block',
        color: active ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-label-secondary)',
      }}
    >
      {/* 前景人格 */}
      <circle cx="9.2" cy="8.6" r="2.9" />
      <path d="M4.4 17.6c.7-3 2.7-4.6 4.8-4.6s4.1 1.6 4.8 4.6" />
      {/* 背景人格（半透明错位） */}
      <circle cx="16.4" cy="9.8" r="2.4" opacity="0.55" />
      <path d="M15.2 17.8c.4-2.4 1.8-3.7 3.6-3.7 1.2 0 2.2.6 2.9 1.7" opacity="0.55" />
      {/* 群聊气泡 */}
      <path d="M12.5 3.2h6.2a1.8 1.8 0 0 1 1.8 1.8v2.4a1.8 1.8 0 0 1-1.8 1.8h-1l-1.6 1.5V9.2h-3.6a1.8 1.8 0 0 1-1.8-1.8V5a1.8 1.8 0 0 1 1.8-1.8z" opacity="0.8" />
    </svg>
  );
}
