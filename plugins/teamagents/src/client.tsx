// Client 半入口（M1-2）：TeamAgents 配置页 —— `sidebar.panellist` 出导航行（id `teamagents`，
// stock-push 同款机制），`main` 槽按同一 id key 注册独立整页面板（root 作用域、无会话）。
//
// - React 只从宿主拿（`import * as React from 'react'`），禁止 `react/jsx-runtime`
//   （构建已 alias 到 shim；tsx 全部走 React.createElement 经典转换）；
// - 面板内容在 ui/config-page.tsx（页面壳）、ui/roles-view.tsx / ui/teams-view.tsx（两视图）；
// - 文案在 ui/i18n.ts（en/zh + zh-CN/zh-Hans 别名），REST 走 ui/ta-fetch.ts（ta-fetch 封装）；
// - `main` 是 keyed 槽：try/catch 注册（与 stock-push/kinemesh 同款，冲突不影响其余插槽）。
import * as React from 'react';

import { TeamAgentsGlyph } from './ui/glyph.js';
import { NS, bindTranslate, registerTexts, translateOf } from './ui/i18n.js';
import { TeamAgentsConfigPage } from './ui/config-page.js';

/** 需要的 Client 服务；缺任一服务时插件根不激活（DSH 约定）。 */
export const inject = ['slots', 'locale'];

/** 左侧主导航的面板图标列表槽位。 */
const SIDEBAR_LIST_SLOT = 'sidebar.panellist';

/** 主区域的面板槽位（keyed by 面板 id）。 */
const MAIN_SLOT = 'main';

/** 左侧导航面板 id，必须与 main 槽位的 key 完全一致。 */
const PANEL_ID = 'teamagents';

/** 导航行在 Plugins（5）/ stock-push 之后、aiworkflow（40）之后的顺序位。 */
const PANEL_ORDER = 45;

/**
 * 插件入口：注册字典、左侧导航行与主区域面板。
 * @param ctx - Client 上下文（依赖的服务已注入）。
 */
export function apply(ctx: any): void {
  // 先注册字典再 bind：切语言时槽位重渲染，thunk 会重新读。
  const disposeTexts = registerTexts(ctx);
  const t = bindTranslate(ctx);
  ctx.effect(() => () => {
    disposeTexts();
  });

  // 左侧主导航行：id 即面板 id；行的点击由宿主 sidebar 自己 selectPanel(id)，插件不调 ctx.layout。
  ctx.effect(() =>
    ctx.slots.inject(SIDEBAR_LIST_SLOT, () =>
      ctx.slots.register(
        { name: SIDEBAR_LIST_SLOT, id: PANEL_ID, order: PANEL_ORDER, label: () => t('panel.label') },
        (props: { size?: number; active?: boolean }) => (
          <TeamAgentsGlyph size={props.size} active={props.active} />
        ),
      ),
    ),
  );

  // 主区域面板：key 必须与 sidebar.panellist 的 id 完全一致；main 槽是 root 作用域，不需要会话。
  // keyed slot 用 try/catch 注册（与 stock-push/kinemesh 同款：面板冲突时不影响其余插槽）。
  ctx.effect(() =>
    ctx.slots.inject(MAIN_SLOT, () => {
      try {
        return ctx.slots.register(
          { name: MAIN_SLOT, key: PANEL_ID, locale: NS },
          (props: Record<string, unknown>) => <TeamAgentsConfigPage t={translateOf(props)} />,
        );
      } catch {
        return () => undefined;
      }
    }),
  );
}
