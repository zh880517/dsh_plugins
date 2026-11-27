// 插件样式：只用宿主主题 token（--dsw-alias-*），明暗主题自动跟随。
// 以 <style> 元素随组件渲染，卸载即移除；不向 document 追加节点、不写全局选择器。
// 类名统一 `dsp-` 前缀，避免与宿主或其它插件冲突。
import * as React from 'react';

export const css = `
/* ---- 侧栏底部的入口按钮（宽栏图标+文字，窄栏只有图标） ---- */
.dsp-entry{display:flex;align-items:center;gap:8px;width:100%;height:34px;flex:none;
  margin:2px 0;padding:0 10px;border:1px solid transparent;border-radius:10px;
  background:transparent;color:var(--dsw-alias-label-primary);
  font-family:inherit;font-size:12.5px;font-weight:500;line-height:1;
  text-align:left;white-space:nowrap;cursor:pointer;overflow:hidden}
.dsp-entry:hover{background:var(--dsw-alias-bg-layer-2);border-color:var(--dsw-alias-border-l1)}
.dsp-entry:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px}
.dsp-entry[data-wide="false"]{width:34px;height:34px;justify-content:center;padding:0;margin:0 auto;border-radius:50%}
.dsp-entry-icon{position:relative;display:grid;place-items:center;flex:none;width:18px;height:18px;color:var(--dsw-alias-label-secondary)}
.dsp-entry:hover .dsp-entry-icon{color:var(--dsw-alias-brand-primary)}
.dsp-entry-label{min-width:0;overflow:hidden;text-overflow:ellipsis}
/* 未读红点：定位在图标右上角，宽/窄栏都可见；pointer-events:none 保证不挡按钮点击 */
.dsp-entry-badge{position:absolute;top:-4px;right:-7px;min-width:14px;height:14px;padding:0 3px;
  display:grid;place-items:center;border-radius:999px;
  background:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-label-on-color);
  font-size:9.5px;font-weight:700;line-height:1;letter-spacing:0;
  font-variant-numeric:tabular-nums;pointer-events:none}

/* ---- 右侧面板根：占满分栏高度，头部固定、正文滚动 ---- */
.dsp-panel{display:flex;flex:1 1 auto;flex-direction:column;height:100%;min-width:0;min-height:0;overflow:hidden;
  background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);
  font-family:inherit;font-size:13px;line-height:1.5}
.dsp-head{display:flex;align-items:flex-start;gap:8px;flex:none;
  padding:12px 14px 10px;border-bottom:1px solid var(--dsw-alias-border-l1)}
.dsp-head-main{flex:1;min-width:0;display:flex;flex-direction:column;gap:4px}
.dsp-title-row{display:flex;align-items:center;gap:7px;min-width:0;flex-wrap:wrap}
.dsp-title{font-size:14px;font-weight:600;letter-spacing:.01em}
.dsp-conn{display:inline-flex;align-items:center;gap:5px;flex:none;
  font-size:11.5px;color:var(--dsw-alias-label-secondary)}
.dsp-dot{width:7px;height:7px;flex:none;border-radius:50%;background:var(--dsw-alias-label-secondary)}
.dsp-dot[data-state="connected"]{background:var(--dsw-alias-state-success-primary)}
.dsp-dot[data-state="connecting"]{background:var(--dsw-alias-state-warn-primary)}
.dsp-dot[data-state="reconnecting"]{background:var(--dsw-alias-state-warn-primary)}
.dsp-dot[data-state="offline"]{background:var(--dsw-alias-state-error-primary)}
.dsp-sub{font-size:11px;color:var(--dsw-alias-label-secondary);line-height:1.45;word-break:break-word}
.dsp-sub[data-tone="error"]{color:var(--dsw-alias-state-error-primary)}
.dsp-note[data-kind="error"]{color:var(--dsw-alias-state-error-primary)}
.dsp-inline-error{flex:none;display:flex;align-items:flex-start;gap:8px;
  padding:8px 14px;border-bottom:1px solid var(--dsw-alias-border-l1);
  font-size:11.5px;line-height:1.45;color:var(--dsw-alias-state-error-primary);word-break:break-word}
.dsp-inline-error-text{flex:1;min-width:0;white-space:pre-wrap}
/* 连接断开/数据可能过期的提示：警告色，和红色错误条区分开 */
.dsp-inline-warn{flex:none;display:flex;align-items:flex-start;gap:8px;
  padding:7px 14px;border-bottom:1px solid var(--dsw-alias-border-l1);
  font-size:11.5px;line-height:1.45;color:var(--dsw-alias-state-warn-primary);word-break:break-word}

/* ---- 通用控件 ---- */
.dsp-icon-btn{display:grid;place-items:center;flex:none;width:26px;height:26px;padding:0;
  border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:transparent;
  color:var(--dsw-alias-label-secondary);font:inherit;cursor:pointer}
.dsp-icon-btn:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.dsp-icon-btn:disabled{opacity:.45;cursor:default}
.dsp-icon-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.dsp-btn{display:inline-flex;align-items:center;justify-content:center;gap:5px;
  min-height:26px;padding:3px 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;
  background:transparent;color:var(--dsw-alias-label-primary);
  font-family:inherit;font-size:11.5px;line-height:1.2;white-space:nowrap;cursor:pointer}
.dsp-btn:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2);border-color:var(--dsw-alias-brand-primary)}
.dsp-btn:disabled{opacity:.45;cursor:default}
.dsp-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}

/* ---- 摘要卡 ---- */
/* 容器查询：右侧栏可拖到 ~300px，4 列会把数值挤成两行；摘要容器 <=420px 时改 2×2。
   同时保留一条 viewport media query，兼容不支持 container query 的环境。 */
.dsp-summary{flex:none;display:flex;flex-direction:column;gap:6px;
  padding:10px 14px;border-bottom:1px solid var(--dsw-alias-border-l1);container-type:inline-size}
.dsp-summary-head{display:flex;align-items:baseline;justify-content:space-between;gap:6px;
  font-size:11px;font-weight:600;color:var(--dsw-alias-label-secondary)}
.dsp-summary-total{font-weight:500;font-variant-numeric:tabular-nums}
.dsp-summary-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px}
@container (max-width: 420px){.dsp-summary-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media (max-width: 420px){.dsp-summary-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
.dsp-cell{display:flex;flex-direction:column;gap:3px;min-width:0;padding:7px 8px;
  border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-1)}
/* 可点的摘要格（当前是「待卖」）：外观仍是一张格子，hover/focus 才提示可点 */
.dsp-cell-button{font-family:inherit;font-size:inherit;text-align:left;color:inherit;cursor:pointer}
.dsp-cell-button:hover{border-color:var(--dsw-alias-brand-primary)}
.dsp-cell-button:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.dsp-cell-label{font-size:10.5px;color:var(--dsw-alias-label-secondary);
  overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsp-cell-value{font-size:14px;font-weight:600;line-height:1.2;
  font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
/* A 股习惯：红涨绿跌。up 用 error token（红），down 用 success token（绿），并在标签旁保留 +/- 号。 */
.dsp-cell-value[data-tone="up"]{color:var(--dsw-alias-state-error-primary)}
.dsp-cell-value[data-tone="down"]{color:var(--dsw-alias-state-success-primary)}
.dsp-cell-value[data-tone="flat"]{color:var(--dsw-alias-label-primary)}
.dsp-backfill{font-size:11px;color:var(--dsw-alias-label-secondary);word-break:break-word}

/* ---- 分段切换 ---- */
.dsp-tabs{display:flex;gap:2px;flex:none;padding:8px 14px 0;
  border-bottom:1px solid var(--dsw-alias-border-l1)}
.dsp-tab{padding:6px 10px;border:1px solid transparent;border-bottom:none;
  border-radius:8px 8px 0 0;background:transparent;color:var(--dsw-alias-label-secondary);
  font-family:inherit;font-size:12px;line-height:1.3;white-space:nowrap;cursor:pointer}
.dsp-tab:hover{color:var(--dsw-alias-label-primary)}
.dsp-tab[aria-selected="true"]{color:var(--dsw-alias-label-primary);
  border-color:var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1)}
.dsp-tab:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px}

/* ---- 正文 ---- */
.dsp-body{flex:1 1 auto;display:flex;flex-direction:column;gap:8px;
  min-height:0;overflow:auto;padding:10px 14px 16px}
.dsp-section-label{display:flex;align-items:center;justify-content:space-between;gap:8px;
  flex:none;font-size:11px;font-weight:600;color:var(--dsw-alias-label-secondary)}
.dsp-note{flex:none;font-size:11px;line-height:1.45;color:var(--dsw-alias-label-secondary);word-break:break-word}

/* ---- 空态 / 加载态 / 错误态 ---- */
.dsp-state{display:flex;flex:1 1 auto;flex-direction:column;align-items:center;justify-content:center;
  gap:8px;min-height:120px;padding:28px 12px;text-align:center;
  font-size:12px;line-height:1.5;color:var(--dsw-alias-label-secondary);word-break:break-word}
.dsp-state-title{font-size:12.5px;font-weight:600;color:var(--dsw-alias-label-primary)}
.dsp-state[data-kind="error"]{color:var(--dsw-alias-state-error-primary)}
.dsp-state[data-kind="error"] .dsp-state-title{color:var(--dsw-alias-state-error-primary)}
.dsp-spinner{width:16px;height:16px;flex:none;border-radius:50%;
  border:2px solid var(--dsw-alias-border-l2);border-top-color:var(--dsw-alias-brand-primary);
  animation:dsp-spin .8s linear infinite}
@keyframes dsp-spin{to{transform:rotate(360deg)}}

/* ---- 卡片：实时推送事件 / 历史记录行 ---- */
.dsp-card{display:flex;flex-direction:column;gap:6px;flex:none;min-width:0;
  padding:9px 10px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;
  background:var(--dsw-alias-bg-layer-1)}
.dsp-card-top{display:flex;align-items:center;gap:6px;min-width:0;flex-wrap:wrap}
.dsp-badge{flex:none;padding:3px 7px;border:1px solid var(--dsw-alias-border-l2);
  border-radius:999px;font-size:10.5px;line-height:1.1;white-space:nowrap;
  color:var(--dsw-alias-label-secondary)}
.dsp-badge[data-kind="pick"]{color:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary)}
/* 卖出/已卖是「状态」不是涨跌，用中性品牌色，避免被读成红涨绿跌 */
.dsp-badge[data-kind="sell"]{color:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary)}
.dsp-badge[data-kind="backfill"]{color:var(--dsw-alias-label-secondary);border-color:var(--dsw-alias-border-l2)}
.dsp-badge[data-status="pending"]{color:var(--dsw-alias-state-warn-primary);border-color:var(--dsw-alias-state-warn-primary)}
.dsp-badge[data-status="sold"]{color:var(--dsw-alias-state-success-primary);border-color:var(--dsw-alias-state-success-primary)}
.dsp-stamp{margin-left:auto;flex:none;font-size:10.5px;color:var(--dsw-alias-label-secondary);
  font-variant-numeric:tabular-nums}
.dsp-name-row{display:flex;align-items:baseline;gap:6px;min-width:0;flex-wrap:wrap}
.dsp-name{font-size:13px;font-weight:600;line-height:1.35;word-break:break-word}
.dsp-code{font-size:11.5px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.dsp-metrics{display:flex;flex-wrap:wrap;gap:3px 12px;font-size:11.5px;
  line-height:1.45;color:var(--dsw-alias-label-secondary)}
.dsp-metric{display:inline-flex;align-items:baseline;gap:4px;min-width:0}
.dsp-metric-value{color:var(--dsw-alias-label-primary);font-weight:600;font-variant-numeric:tabular-nums}
/* A 股习惯：正收益红、负收益绿（与摘要卡一致；保留 +/- 号供色盲用户辨识）。 */
.dsp-metric-value[data-tone="up"]{color:var(--dsw-alias-state-error-primary)}
.dsp-metric-value[data-tone="down"]{color:var(--dsw-alias-state-success-primary)}
.dsp-card-foot{display:flex;align-items:baseline;gap:6px;min-width:0;
  font-size:10.5px;color:var(--dsw-alias-label-secondary)}
.dsp-card-foot-text{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}

/* ---- 历史记录工具栏与翻页 ---- */
.dsp-toolbar{display:flex;flex-wrap:wrap;align-items:center;gap:6px 8px;flex:none}
.dsp-field{display:inline-flex;align-items:center;gap:5px;min-width:0;flex:1 1 150px}
.dsp-field-label{flex:none;font-size:11px;color:var(--dsw-alias-label-secondary)}
.dsp-select{flex:1;min-width:0;max-width:100%;padding:4px 6px;
  border:1px solid var(--dsw-alias-border-l2);border-radius:6px;
  background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);
  font-family:inherit;font-size:11.5px;line-height:1.3;cursor:pointer}
.dsp-select:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.dsp-filter-group{display:inline-flex;flex:none;overflow:hidden;
  border:1px solid var(--dsw-alias-border-l2);border-radius:7px}
.dsp-filter{padding:4px 8px;border:none;background:transparent;color:var(--dsw-alias-label-secondary);
  font-family:inherit;font-size:11.5px;line-height:1.3;white-space:nowrap;cursor:pointer}
.dsp-filter[aria-pressed="true"]{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.dsp-filter:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px}
.dsp-pager{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px 10px;
  flex:none;padding-top:2px;font-size:11px;color:var(--dsw-alias-label-secondary)}
.dsp-pager-actions{display:inline-flex;align-items:center;gap:6px}
.dsp-pager-page{font-variant-numeric:tabular-nums;white-space:nowrap}

/* ---- 左侧主导航入口打开的主区域整页：限宽居中，内部复用面板 ---- */
.dsp-mainpage{display:flex;flex-direction:column;height:100%;min-height:0;overflow:auto;box-sizing:border-box;
  padding:20px clamp(16px,3vw,24px) 24px;
  background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);
  font-family:inherit;font-size:13px;line-height:1.5}
.dsp-mainpage-inner{display:flex;flex-direction:column;flex:1 1 auto;min-height:0;
  width:100%;max-width:1100px;margin:0 auto}
.dsp-mainpage-inner > .dsp-panel{flex:1 1 auto;min-height:0}
`;

/** 把插件样式作为 <style> 元素渲染；随组件卸载一起移除。 */
export function Styles(): React.ReactElement {
  return <style>{css}</style>;
}
