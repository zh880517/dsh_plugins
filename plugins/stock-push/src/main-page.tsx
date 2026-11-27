// 左侧主导航入口打开的主区域页面：「股票推送」作为独立主面板（不是右侧栏页签）。
//
// 为什么复用 `StockPushPanel`：面板本身已经是完整看板（连接状态 + 摘要 + 实时推送/历史分段），
// 主区域只是换一个容器与宽度；不复制一套数据逻辑，也不依赖会话或右侧栏是否可见。
// `StockPushPanel` 不传 `useTabInfo` 时会走「挂载即可见」的回退分支（见 panel.tsx）：
// 主页面板打开即视为用户在看，未读清零；页面卸载（切走主面板）时该实例移出可见集，未读恢复累计。
import * as React from 'react';

import type { Translate } from './i18n.js';
import { StockPushPanel } from './panel.js';
import { Styles } from './styles.js';

/** 主页面板 props：`t` 由 main 槽位按 `locale: NS` 下发。 */
export interface StockPushMainPageProps {
  readonly t: Translate;
}

/**
 * 主区域整页容器：高 100%、可滚动、水平居中限宽，内部直接复用股票推送面板。
 * 面板自身已有标题与连接状态，这里不再叠一层大标题。
 * @param props - 本地化翻译函数。
 * @returns 主区域页面根节点。
 */
export function StockPushMainPage({ t }: StockPushMainPageProps): React.ReactElement {
  return (
    <div className="dsp-mainpage">
      <Styles />
      <div className="dsp-mainpage-inner">
        <StockPushPanel t={t} useTabInfo={undefined} />
      </div>
    </div>
  );
}
