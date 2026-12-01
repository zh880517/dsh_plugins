// 插件样式：单文件（设计 §11.5）；token 只走宿主主题 —— 通用色用 `--dsw-alias-*`，
// 角色色族用 `--dsw-static-<family>-<shade>`（constants.ROLE_COLORS 对齐的真实色族；
// 每个变量带兜底色值，未知环境不致隐身）。类名统一 `ta-` 前缀。
// 以 <style> 元素随组件渲染，卸载即移除；不写全局选择器。
import * as React from 'react';

export const css = `
/* ---- 角色色点（卡片 / 成员序列共用；data-color = constants.ROLE_COLORS token） ---- */
.ta-dot{width:10px;height:10px;flex:none;border-radius:50%;background:var(--dsw-alias-label-secondary)}
.ta-dot[data-color="blue"]{background:var(--dsw-static-blue-500, #4c8bf5)}
.ta-dot[data-color="violet"]{background:var(--dsw-static-violet-400, #8b5cf6)}
.ta-dot[data-color="green"]{background:var(--dsw-static-green-500, #22a06b)}
.ta-dot[data-color="amber"]{background:var(--dsw-static-amber-500, #c98a3d)}
.ta-dot[data-color="red"]{background:var(--dsw-static-red-500, #e5484d)}
.ta-dot[data-color="deepseek"]{background:var(--dsw-static-deepseek-500, #4d6bfe)}

/* ---- 通用按钮 ---- */
.ta-btn{display:inline-flex;align-items:center;justify-content:center;gap:5px;
  min-height:26px;padding:3px 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;
  background:transparent;color:var(--dsw-alias-label-primary);
  font-family:inherit;font-size:11.5px;line-height:1.2;white-space:nowrap;cursor:pointer}
.ta-btn:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2);border-color:var(--dsw-alias-brand-primary)}
.ta-btn:disabled{opacity:.45;cursor:default}
.ta-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.ta-btn-primary{border-color:var(--dsw-alias-brand-primary);background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-bg-base)}
.ta-btn-primary:hover:not(:disabled){background:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary);filter:brightness(1.12)}
.ta-btn-danger{border-color:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-state-error-primary)}
.ta-btn-ghost-danger{border-color:transparent;color:var(--dsw-alias-state-error-primary)}
.ta-btn-ghost-danger:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2);border-color:var(--dsw-alias-state-error-primary)}
.ta-btn-mini{min-height:22px;padding:1px 7px;font-size:10.5px}

/* ---- 页面壳：限宽居中，头部 + 左导航 + 内容 ---- */
.ta-page{display:flex;flex-direction:column;height:100%;min-height:0;overflow:auto;box-sizing:border-box;
  padding:20px clamp(16px,3vw,24px) 24px;
  background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);
  font-family:inherit;font-size:13px;line-height:1.5}
.ta-header{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;
  flex:none;padding-bottom:12px;border-bottom:1px solid var(--dsw-alias-border-l1)}
.ta-header-main{flex:1;min-width:0;display:flex;flex-direction:column;gap:4px}
.ta-title{margin:0;font-size:16px;font-weight:600;letter-spacing:.01em}
.ta-subtitle{margin:0;font-size:11.5px;line-height:1.45;color:var(--dsw-alias-label-secondary);word-break:break-word}
.ta-header-side{display:flex;align-items:center;gap:8px;flex:none;flex-wrap:wrap;justify-content:flex-end}
.ta-stat{padding:3px 9px;border:1px solid var(--dsw-alias-border-l2);border-radius:999px;
  font-size:10.5px;line-height:1.3;color:var(--dsw-alias-label-secondary);white-space:nowrap;
  font-variant-numeric:tabular-nums}

.ta-layout{display:flex;flex:1 1 auto;min-height:0;gap:16px;padding-top:14px}
.ta-sidenav{display:flex;flex-direction:column;gap:4px;flex:none;width:150px}
.ta-nav-item{display:flex;align-items:center;justify-content:space-between;gap:6px;
  padding:7px 11px;border:1px solid transparent;border-radius:8px;background:transparent;
  color:var(--dsw-alias-label-secondary);font-family:inherit;font-size:12.5px;line-height:1.3;
  cursor:pointer;text-align:left}
.ta-nav-item:hover{color:var(--dsw-alias-label-primary)}
.ta-nav-item[data-active="true"]{border-color:var(--dsw-alias-border-l1);
  background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font-weight:600}
.ta-nav-item:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px}
.ta-nav-count{font-size:10.5px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.ta-content{flex:1;min-width:0;max-width:820px}

/* ---- 视图骨架 ---- */
.ta-view{display:flex;flex-direction:column;gap:10px;min-width:0}
.ta-view-head{display:flex;align-items:center;justify-content:space-between;gap:10px;flex:none}
.ta-view-title{font-size:12.5px;font-weight:600;color:var(--dsw-alias-label-secondary)}

/* ---- 三段式错误横幅 / 结果提示 ---- */
.ta-error{flex:none;display:flex;flex-direction:column;gap:4px;min-width:0;
  padding:9px 12px;border:1px solid var(--dsw-alias-state-error-primary);border-radius:8px;
  color:var(--dsw-alias-state-error-primary);word-break:break-word}
.ta-error-summary{margin:0;font-size:12px;font-weight:600;line-height:1.45}
.ta-error-detail{margin:0;font-size:11.5px;line-height:1.5;white-space:pre-wrap}
.ta-notice{flex:none;padding:7px 12px;border:1px solid var(--dsw-alias-state-success-primary);
  border-radius:8px;font-size:11.5px;line-height:1.45;color:var(--dsw-alias-state-success-primary);word-break:break-word}

/* ---- 表单 ---- */
.ta-form{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px 14px;
  flex:none;padding:14px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;
  background:var(--dsw-alias-bg-layer-1)}
.ta-form-title{grid-column:1 / -1;margin:0;font-size:13.5px;font-weight:600}
.ta-form-note{grid-column:1 / -1;margin:0;font-size:11px;line-height:1.5;
  color:var(--dsw-alias-label-secondary);word-break:break-word}
.ta-form-row{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:10px;align-items:start}
.ta-form-actions{grid-column:1 / -1;display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap}
.ta-field{display:flex;flex-direction:column;gap:4px;min-width:0}
.ta-field-wide{grid-column:1 / -1}
.ta-field-label{font-size:11px;font-weight:600;color:var(--dsw-alias-label-secondary)}
.ta-field-hint{font-size:10.5px;line-height:1.45;color:var(--dsw-alias-label-secondary);word-break:break-word}
.ta-input,.ta-select,.ta-textarea{width:100%;box-sizing:border-box;padding:5px 8px;
  border:1px solid var(--dsw-alias-border-l2);border-radius:7px;
  background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);
  font-family:inherit;font-size:12px;line-height:1.4}
.ta-input:focus-visible,.ta-select:focus-visible,.ta-textarea:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.ta-input:disabled,.ta-select:disabled,.ta-textarea:disabled{opacity:.55}
.ta-textarea{resize:vertical;min-height:72px}
.ta-input-num{max-width:130px}
.ta-field-error{display:flex;flex-direction:column;gap:2px;padding:6px 9px;
  border:1px solid var(--dsw-alias-state-error-primary);border-radius:7px;
  color:var(--dsw-alias-state-error-primary)}
.ta-field-error-summary{font-size:11.5px;font-weight:600;line-height:1.4}
.ta-field-error-hint{font-size:10.5px;line-height:1.45;word-break:break-word}
.ta-switch{display:inline-flex;align-items:center;gap:6px;margin-top:18px;
  font-size:12px;color:var(--dsw-alias-label-primary);cursor:pointer}
.ta-switch input{accent-color:var(--dsw-alias-brand-primary)}

/* ---- 色板（radio 单选，swatch 即选中态） ---- */
.ta-swatches{display:flex;flex-wrap:wrap;gap:8px}
.ta-swatch{position:relative;display:inline-grid;place-items:center;flex:none;
  width:26px;height:26px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;cursor:pointer}
.ta-swatch:hover{border-color:var(--dsw-alias-brand-primary)}
.ta-swatch input{position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:0;cursor:pointer}
.ta-swatch input:checked + .ta-swatch-dot{box-shadow:0 0 0 2px var(--dsw-alias-bg-layer-1),0 0 0 4px var(--dsw-alias-brand-primary)}
.ta-swatch-dot{width:13px;height:13px;border-radius:50%;background:var(--dsw-alias-label-secondary)}
.ta-swatch-dot[data-color="blue"]{background:var(--dsw-static-blue-500, #4c8bf5)}
.ta-swatch-dot[data-color="violet"]{background:var(--dsw-static-violet-400, #8b5cf6)}
.ta-swatch-dot[data-color="green"]{background:var(--dsw-static-green-500, #22a06b)}
.ta-swatch-dot[data-color="amber"]{background:var(--dsw-static-amber-500, #c98a3d)}
.ta-swatch-dot[data-color="red"]{background:var(--dsw-static-red-500, #e5484d)}
.ta-swatch-dot[data-color="deepseek"]{background:var(--dsw-static-deepseek-500, #4d6bfe)}

/* ---- 卡片列表（角色 / 预分组共用骨架） ---- */
.ta-cards{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px;min-width:0}
.ta-card{display:flex;flex-direction:column;gap:6px;flex:none;min-width:0;
  padding:10px 12px;border:1px solid var(--dsw-alias-border-l1);border-radius:9px;
  background:var(--dsw-alias-bg-layer-1)}
.ta-card[data-enabled="false"]{opacity:.75}
.ta-card-head{display:flex;align-items:center;gap:7px;min-width:0;flex-wrap:wrap}
.ta-card-name{font-size:13px;font-weight:600;line-height:1.35;word-break:break-word}
.ta-card-sort{font-size:10.5px;color:var(--dsw-alias-label-secondary);
  font-variant-numeric:tabular-nums;white-space:nowrap}
.ta-card-desc{margin:0;font-size:11.5px;line-height:1.5;color:var(--dsw-alias-label-secondary);
  word-break:break-word}
.ta-card-model{margin:0;font-size:10.5px;line-height:1.45;color:var(--dsw-alias-label-secondary);
  word-break:break-all}
.ta-card-actions{margin-left:auto;display:inline-flex;align-items:center;gap:6px;flex:none}
.ta-badge{flex:none;padding:2px 7px;border:1px solid var(--dsw-alias-border-l2);
  border-radius:999px;font-size:10px;line-height:1.2;white-space:nowrap;
  color:var(--dsw-alias-label-secondary)}
.ta-badge[data-kind="enabled"]{color:var(--dsw-alias-state-success-primary);border-color:var(--dsw-alias-state-success-primary)}
.ta-badge[data-kind="disabled"]{color:var(--dsw-alias-label-secondary);border-color:var(--dsw-alias-border-l2)}

/* ---- 预分组成员行（表单内：上移/下移/移除） ---- */
.ta-members{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:4px;min-width:0}
.ta-member{display:flex;align-items:center;gap:7px;min-width:0;
  padding:5px 9px;border:1px solid var(--dsw-alias-border-l1);border-radius:7px;
  background:var(--dsw-alias-bg-base)}
.ta-member-name{flex:1;min-width:0;font-size:12px;line-height:1.35;word-break:break-word}
.ta-member-actions{display:inline-flex;align-items:center;gap:4px;flex:none}
.ta-member-add{display:flex;align-items:center;gap:7px;min-width:0;flex-wrap:wrap}
.ta-member-add .ta-select{flex:1;min-width:150px;max-width:280px}

/* ---- 预分组卡片的成员色点序列 ---- */
.ta-team-members{display:flex;align-items:center;gap:7px;min-width:0;flex-wrap:wrap}
.ta-team-dots{display:inline-flex;align-items:center;gap:3px;flex:none;flex-wrap:wrap}
.ta-team-count{font-size:10.5px;color:var(--dsw-alias-label-secondary);white-space:nowrap}
.ta-team-members-empty{font-size:10.5px;color:var(--dsw-alias-label-secondary)}

/* ---- 确认对话框 ---- */
.ta-dialog-mask{position:fixed;inset:0;z-index:60;display:grid;place-items:center;
  background:color-mix(in srgb, var(--dsw-alias-bg-base) 65%, transparent);
  backdrop-filter:blur(2px)}
.ta-dialog{display:flex;flex-direction:column;gap:10px;min-width:300px;max-width:min(92vw,430px);
  padding:16px 18px;border:1px solid var(--dsw-alias-border-l2);border-radius:12px;
  background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);
  box-shadow:0 12px 40px rgba(0,0,0,.28)}
.ta-dialog-title{margin:0;font-size:13.5px;font-weight:600;line-height:1.4;word-break:break-word}
.ta-dialog-body{margin:0;font-size:11.5px;line-height:1.55;color:var(--dsw-alias-label-secondary);word-break:break-word}
.ta-dialog-actions{display:flex;justify-content:flex-end;gap:8px}

/* ---- 空态 / 加载态 / 诊断空态 ---- */
.ta-empty{display:flex;flex-direction:column;align-items:center;justify-content:center;
  gap:8px;flex:none;min-height:180px;padding:28px 16px;text-align:center}
.ta-empty-title{margin:0;font-size:13px;font-weight:600;color:var(--dsw-alias-label-primary)}
.ta-empty-hint{margin:0;max-width:430px;font-size:11.5px;line-height:1.55;
  color:var(--dsw-alias-label-secondary);word-break:break-word}
.ta-loading{display:flex;align-items:center;justify-content:center;gap:9px;
  flex:1 1 auto;min-height:160px;font-size:12px;color:var(--dsw-alias-label-secondary)}
.ta-spinner{width:16px;height:16px;flex:none;border-radius:50%;
  border:2px solid var(--dsw-alias-border-l2);border-top-color:var(--dsw-alias-brand-primary);
  animation:ta-spin .8s linear infinite}
@keyframes ta-spin{to{transform:rotate(360deg)}}
.ta-state{display:flex;flex-direction:column;align-items:center;justify-content:center;
  gap:8px;flex:1 1 auto;min-height:200px;padding:28px 16px;text-align:center}
.ta-state-title{margin:0;font-size:13px;font-weight:600;color:var(--dsw-alias-state-warn-primary)}
.ta-state-hint{margin:0;max-width:430px;font-size:11.5px;line-height:1.55;
  color:var(--dsw-alias-label-secondary);word-break:break-word}
.ta-state-reason{margin:0;max-width:520px;padding:8px 12px;border-radius:8px;
  border:1px solid var(--dsw-alias-border-l2);font-size:11px;line-height:1.5;
  color:var(--dsw-alias-label-secondary);word-break:break-word;text-align:left}
.ta-phase-error{display:flex;flex-direction:column;align-items:flex-start;gap:10px;
  flex:none;padding-top:14px}
`;

/** 把插件样式作为 <style> 元素渲染；随组件卸载一起移除。 */
export function Styles(): React.ReactElement {
  return <style>{css}</style>;
}
