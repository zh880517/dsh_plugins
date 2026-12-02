// 浮层挂载层（M4-2）：composer.dock / 群聊页签里的浮层统一走这里。
//
// 为什么必须 portal：宿主 `.composerSeat`（active 相位）带 `will-change: transform`
// ——它因此成为 position:fixed 后代的包含块，槽位文档明示「contributions to
// conversation.composer.dock … must portal fixed overlays to the document body, for example
// with createPortal」（dsh-client-ui-conversation/README.md:119；
// ConversationRoot.module.css:528-536）。不 portal 的浮层会按 composer 卡片而不是视口定位。
// react-dom 由宿主模块表提供（与 react 同源；构建已 external，见 scripts/build-plugin.mjs:87）。
//
// 无 document 环境（renderToStaticMarkup 测试 / SSR）退回内联渲染：只为静态断言浮层内容，
// 浏览器里恒走 portal。
import * as React from 'react';
import { createPortal } from 'react-dom';

/** 把浮层子树挂到 document.body（无 document 时内联） */
export function OverlayLayer({ children }: { children?: React.ReactNode }): React.ReactElement {
  if (typeof document === 'undefined' || document.body === undefined || document.body === null) {
    return <>{children}</>;
  }
  return createPortal(<>{children}</>, document.body);
}
