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

/* ---- M11 角色头像（§21.1 / D40、D42）：data-color = 角色色 token → 色族变量取色 + 同色淡底圆
   （与 .ta-dot 同源色族；未知/空 data-color 退中性色，不隐形）。SVG 本身用 currentColor 填充。 ---- */
.ta-avatar{display:inline-flex;align-items:center;justify-content:center;flex:0 0 auto;
  box-sizing:border-box;border-radius:50%;overflow:hidden;
  background:color-mix(in srgb, currentColor 14%, transparent);
  color:var(--dsw-alias-label-secondary)}
.ta-avatar svg{width:82%;height:82%;display:block}
.ta-avatar[data-color="blue"]{color:var(--dsw-static-blue-500, #4c8bf5)}
.ta-avatar[data-color="violet"]{color:var(--dsw-static-violet-400, #8b5cf6)}
.ta-avatar[data-color="green"]{color:var(--dsw-static-green-500, #22a06b)}
.ta-avatar[data-color="amber"]{color:var(--dsw-static-amber-500, #c98a3d)}
.ta-avatar[data-color="red"]{color:var(--dsw-static-red-500, #e5484d)}
.ta-avatar[data-color="deepseek"]{color:var(--dsw-static-deepseek-500, #4d6bfe)}
/* 空 data-color（颜色 token 未知/缺失）= 中性色：不能落回浏览器默认黑，否则深浅主题都突兀 */
.ta-avatar[data-color=""]{color:var(--dsw-alias-label-secondary)}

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
/* P1-10：键盘聚焦可见（隐藏的 radio 自身不可见，焦点环画在 label 上）。
   主路径用 :has(input:focus-visible)（只键盘聚焦才画，鼠标点击不额外加环）；
   不支持 :has 的旧浏览器退回 :focus-within（会多一圈，但至少键盘可用）。 */
.ta-swatch:has(input:focus-visible){outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
@supports not selector(:has(*)){
  .ta-swatch:focus-within{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
}
.ta-swatch:has(input:disabled){cursor:default;opacity:.55}
.ta-swatch input{position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:0;cursor:pointer}
.ta-swatch input:checked + .ta-swatch-dot{box-shadow:0 0 0 2px var(--dsw-alias-bg-layer-1),0 0 0 4px var(--dsw-alias-brand-primary)}
.ta-swatch-dot{width:13px;height:13px;border-radius:50%;background:var(--dsw-alias-label-secondary)}
.ta-swatch-dot[data-color="blue"]{background:var(--dsw-static-blue-500, #4c8bf5)}
.ta-swatch-dot[data-color="violet"]{background:var(--dsw-static-violet-400, #8b5cf6)}
.ta-swatch-dot[data-color="green"]{background:var(--dsw-static-green-500, #22a06b)}
.ta-swatch-dot[data-color="amber"]{background:var(--dsw-static-amber-500, #c98a3d)}
.ta-swatch-dot[data-color="red"]{background:var(--dsw-static-red-500, #e5484d)}
.ta-swatch-dot[data-color="deepseek"]{background:var(--dsw-static-deepseek-500, #4d6bfe)}

/* ---- M11 角色表单「头像」选择网格（第 9 项「自动」+ 8 个内置头像；原生 radio，与颜色色板同口径） ---- */
.ta-avatar-grid{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.ta-avatar-option{position:relative;display:inline-flex;align-items:center;justify-content:center;flex:none;
  box-sizing:border-box;width:44px;height:44px;padding:0;border:1px solid var(--dsw-alias-border-l2);
  border-radius:12px;background:var(--dsw-alias-bg-base);cursor:pointer}
/* 原生 radio 铺满整块（透明）：保留方向键切换/空格选中等原生行为，焦点环画在 label 上（同色板） */
.ta-avatar-option input{position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:0;cursor:pointer}
.ta-avatar-option:hover{border-color:var(--dsw-alias-brand-primary)}
/* 选中态必须一眼可辨：品牌色描边 + 2px 外环（暗色底也看得出）+ 提亮底色。
   环用 box-shadow 不占布局，9 个选项排一排时不会把行撑开。 */
.ta-avatar-option[data-selected="true"]{border-color:var(--dsw-alias-brand-primary);
  background:color-mix(in srgb, var(--dsw-alias-brand-primary) 20%, transparent);
  box-shadow:0 0 0 2px var(--dsw-alias-brand-primary)}
.ta-avatar-option:has(input:focus-visible){outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
@supports not selector(:has(*)){
  .ta-avatar-option:focus-within{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
}
.ta-avatar-option:has(input:disabled){cursor:default;opacity:.55}
/* 「自动」项带可见文字（纯图标无法表达「按名字散列」）；虚线描边只在**未选中**时出现——
   选中后走实线 + 环，否则显式选中别的头像时「自动」的虚线也会被误读成选中态。 */
.ta-avatar-option-auto{width:auto;gap:8px;padding:0 13px 0 7px}
.ta-avatar-option-auto[data-selected="false"]{border-style:dashed}
.ta-avatar-option-label{font-size:11.5px;line-height:1.3;color:var(--dsw-alias-label-primary);white-space:nowrap}
.ta-avatar-preview{display:flex;align-items:center;gap:9px;min-width:0}
.ta-avatar-preview-name{display:inline-flex;align-items:center;gap:6px;min-width:0;
  font-size:12px;line-height:1.35;color:var(--dsw-alias-label-primary);word-break:break-word}
/* 自动态的一行说明（当前按名字散列到哪个头像），与现有 hint 同为次要文字 */
.ta-avatar-auto-note{margin:0;font-size:10.5px;line-height:1.45;color:var(--dsw-alias-label-secondary)}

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
/* M9：Agent 组合（preset）徽标——品牌色描边 + 次要文字色，与 enabled 徽标不撞色；
   绑定的 preset 当前不可部署（broken）时标红，悬停 title 给诊断原文 */
.ta-badge[data-kind="preset"]{color:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-border-l2)}
.ta-badge[data-kind="preset"][data-broken="true"]{color:var(--dsw-alias-state-error-primary);border-color:var(--dsw-alias-state-error-primary)}

/* ---- 预分组成员行（表单内：上移/下移/移除） ---- */
.ta-members{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:4px;min-width:0}
.ta-member{display:flex;align-items:center;flex-wrap:wrap;gap:7px;min-width:0;
  padding:5px 9px;border:1px solid var(--dsw-alias-border-l1);border-radius:7px;
  background:var(--dsw-alias-bg-base)}
/* P1-6：已选成员里被停用的角色保留展示但弱化（不静默删，免得悄悄改成员表） */
.ta-member[data-disabled="true"]{opacity:.7}
.ta-member-name{flex:1;min-width:0;font-size:12px;line-height:1.35;word-break:break-word}
.ta-member-actions{display:inline-flex;align-items:center;gap:4px;flex:none}
.ta-select-mini{width:auto;min-width:96px;padding:3px 7px;font-size:11px}
.ta-member-add{display:flex;align-items:center;gap:7px;min-width:0;flex-wrap:wrap}
.ta-member-add .ta-select{flex:1;min-width:150px;max-width:280px}

/* ---- 预分组卡片的成员色点序列 ---- */
.ta-team-members{display:flex;align-items:center;gap:7px;min-width:0;flex-wrap:wrap}
.ta-team-dots{display:inline-flex;align-items:center;gap:3px;flex:none;flex-wrap:wrap}
/* P1-9：成员名一行（色点之后；CSS 截断 + title 全文，卡片上能确认选的是哪几个人） */
.ta-team-names{flex:1 1 100%;min-width:0;font-size:10.5px;line-height:1.45;
  color:var(--dsw-alias-label-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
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

/* ---- M2-3 hero 分组选择（conversation.hero.options：紧凑行内控件 + fixed 浮层） ---- */
.ta-hero{display:flex;align-items:center;gap:5px;min-width:0;flex-wrap:wrap}
.ta-hero-loading{font-size:10.5px;color:var(--dsw-alias-label-secondary);white-space:nowrap}
.ta-hero-entry{gap:4px}
.ta-hero-chip{display:inline-flex;align-items:center;gap:5px;min-width:0;flex:none;
  padding:2px 4px 2px 9px;border:1px solid var(--dsw-alias-border-l2);border-radius:999px;
  background:var(--dsw-alias-bg-layer-1)}
.ta-hero-chip[data-phase="locked"]{opacity:.75}
.ta-hero-chip-text{font-size:10.5px;line-height:1.3;color:var(--dsw-alias-label-primary);
  white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:220px}
.ta-hero-error{flex:1 1 100%;min-width:0;max-width:420px;margin-top:4px}

/* hero 浮层（fixed 遮罩——宿主 composerHero 特意不用 transform，fixed 后代按视口定位） */
.ta-hero-dialog{max-height:min(80vh,620px)}
.ta-hero-dialog-sub{margin:-4px 0 0;font-size:11px;line-height:1.5;
  color:var(--dsw-alias-label-secondary);word-break:break-word}
.ta-hero-dialog-body{display:flex;flex-direction:column;gap:6px;min-height:120px;min-width:0;
  overflow-y:auto;padding-right:2px}
.ta-hero-dialog-note{margin:0;font-size:10.5px;color:var(--dsw-alias-label-secondary)}
.ta-hero-teams{display:flex;flex-direction:column;gap:6px;min-width:0}
.ta-hero-team{display:flex;flex-direction:column;gap:4px;min-width:0;text-align:left;
  padding:8px 11px;border:1px solid var(--dsw-alias-border-l1);border-radius:9px;
  background:var(--dsw-alias-bg-base);cursor:pointer;font-family:inherit}
.ta-hero-team:hover:not(:disabled){border-color:var(--dsw-alias-brand-primary)}
.ta-hero-team:disabled{opacity:.55;cursor:default}
.ta-hero-team-main{display:flex;align-items:center;gap:8px;min-width:0;flex-wrap:wrap}
.ta-hero-team-name{font-size:12.5px;font-weight:600;line-height:1.35;word-break:break-word}
.ta-hero-team-count{font-size:10.5px;color:var(--dsw-alias-label-secondary);white-space:nowrap}
/* P1-9：预分组卡片补一行成员名（此前只有色点 + 计数，选择时无法确认人选） */
.ta-hero-team-members{min-width:0;font-size:10.5px;line-height:1.45;
  color:var(--dsw-alias-label-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ta-hero-team-members-empty{font-style:italic}
.ta-hero-team-desc{font-size:11px;line-height:1.45;color:var(--dsw-alias-label-secondary);
  word-break:break-word}
.ta-hero-manual-entry{display:flex;align-items:center;justify-content:center;gap:6px;
  padding:7px 11px;border:1px dashed var(--dsw-alias-border-l2);border-radius:9px;
  background:transparent;color:var(--dsw-alias-label-secondary);font-family:inherit;
  font-size:12px;cursor:pointer}
.ta-hero-manual-entry:hover:not(:disabled){border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-label-primary)}
.ta-hero-roles{display:flex;flex-direction:column;gap:5px;min-width:0}
.ta-hero-role{display:flex;align-items:center;gap:7px;min-width:0;cursor:pointer;
  padding:5px 9px;border:1px solid var(--dsw-alias-border-l1);border-radius:7px;
  background:var(--dsw-alias-bg-base)}
.ta-hero-role:hover{border-color:var(--dsw-alias-brand-primary)}
.ta-hero-role input{accent-color:var(--dsw-alias-brand-primary);flex:none}
.ta-hero-role-name{flex:none;font-size:12px;line-height:1.35;word-break:break-word}
.ta-hero-role-desc{flex:1;min-width:0;font-size:10.5px;line-height:1.4;
  color:var(--dsw-alias-label-secondary);word-break:break-word;text-align:right}
.ta-hero-empty{min-height:120px;padding:20px 14px}

/* ---- M2-3 群聊页签（conversation.view：左主区消息流 + M3-2 右侧成员栏） ---- */
.ta-chat{display:flex;height:100%;min-height:0;width:100%;box-sizing:border-box;
  padding:10px 0 0;font-family:inherit;font-size:13px;line-height:1.5;
  background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary)}
/* 主区（错误横幅 + 消息流）与成员栏并排；成员栏是 .ta-chat 的 aside */
.ta-chat-main{flex:1;min-width:0;min-height:0;display:flex;flex-direction:column}
.ta-chat-error{flex:none;padding:0 16px 10px;max-width:560px}
.ta-chat-stream{position:relative;flex:1;min-height:0;display:flex;overflow:hidden}
.ta-chat-list{flex:1;min-width:0;display:flex;flex-direction:column;gap:10px;
  overflow-y:auto;padding:2px 16px 14px;scrollbar-gutter:stable}
.ta-chat-empty{min-height:200px}
/* M5 P1-4：不在底部时新消息不抢滚动，浮一个「有新消息 ↓」按钮（点击回到底部并恢复跟随）。
   M17：底部让开 composer overlay 的高度（与 ChatView 的 toBottom 同口径），否则按钮会
   被浮层输入区盖住。 */
.ta-chat-jump{position:absolute;left:50%;bottom:calc(var(--dsh-composer-height, 152px) + 10px);
  transform:translateX(-50%);z-index:2;
  display:inline-flex;align-items:center;gap:4px;padding:3px 11px;
  border:1px solid var(--dsw-alias-border-l2);border-radius:999px;
  background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);
  font-family:inherit;font-size:11px;line-height:1.35;cursor:pointer;
  box-shadow:0 2px 10px rgba(0,0,0,.18)}
.ta-chat-jump:hover{border-color:var(--dsw-alias-brand-primary)}
.ta-chat-jump:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
/* M5 P1-11：路径复制结果提示（复用 NoticeLine 样式，靠主区左缘留白） */
.ta-chat-notice{flex:none;padding:0 16px 8px;max-width:560px}

/* 气泡行：user 右对齐（不署名——就是本用户），其余左对齐。
   M22：作者列与气泡**顶部**对齐（多行气泡不再让头像/名字贴着最后一行）；7px 与气泡内边距
   同值，头像/徽标顶边落在正文第一行的上沿。 */
.ta-bubble-row{display:flex;align-items:flex-start;gap:7px;min-width:0;max-width:min(78%,760px)}
.ta-bubble-row-self{align-self:flex-end;flex-direction:row-reverse}
.ta-bubble-author{flex:none;padding-top:7px;display:flex;flex-direction:column;gap:3px;max-width:130px}
.ta-bubble-author-name{font-size:10.5px;line-height:1.3;color:var(--dsw-alias-label-secondary);
  overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
/* M11：成员气泡作者行改成「小头像 + 名字」横排（Lead 仍是竖排徽标；头像与名字同一行才读得顺） */
.ta-bubble-author-member{flex-direction:row;align-items:center;gap:5px;max-width:180px}
.ta-bubble-lead-badge{display:inline-flex;align-items:center;padding:1px 7px;border-radius:999px;
  border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);
  font-size:10px;line-height:1.3;font-weight:600;color:var(--dsw-alias-label-secondary);white-space:nowrap}
/* 气泡体 */
.ta-bubble{min-width:0;max-width:100%;padding:7px 11px;border-radius:12px;
  border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);
  word-break:break-word}
.ta-bubble-user{border-color:transparent;background:var(--dsw-alias-brand-primary);
  color:var(--dsw-alias-bg-base);border-bottom-right-radius:4px}
.ta-bubble-lead{border-bottom-left-radius:4px}
.ta-bubble-member{border-bottom-left-radius:4px}
/* M19：Lead 与用户同侧（右）——气泡尾巴换到右下角（与 user 气泡同口径） */
.ta-bubble-row-self .ta-bubble-lead{border-bottom-left-radius:12px;border-bottom-right-radius:4px}
/* M18/M20：正文最多 3 行（line-height 1.5 × 3 = 4.5em），折叠态夹高；只有真溢出才渐隐，
   短消息既不被裁也不加渐隐。展开后去掉夹高类，正文完整显示。 */
.ta-bubble-clamp{max-height:4.5em;overflow:hidden}
.ta-bubble-clamp.ta-bubble-faded{-webkit-mask-image:linear-gradient(180deg,#000 calc(100% - 14px),transparent);
  mask-image:linear-gradient(180deg,#000 calc(100% - 14px),transparent)}
.ta-bubble-toggle{display:inline-flex;align-items:center;margin-top:6px;padding:0;border:none;
  background:none;color:var(--dsw-alias-brand-primary);font-family:inherit;font-size:11.5px;
  line-height:1.4;cursor:pointer}
.ta-bubble-toggle:hover{text-decoration:underline}
.ta-bubble-toggle:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.ta-bubble-user .ta-bubble-toggle{color:var(--dsw-alias-bg-base)}
/* M25 / D81：气泡尾部时间戳——当天 HH:mm、跨日 YYYY-MM-DD HH:mm（24 小时制）。
   靠气泡右下角、等宽数字避免轮询重渲染时抖动；用户气泡用反色弱化，成员/Lead 用次要文字色。 */
.ta-bubble-time{display:block;margin-top:4px;font-size:10px;line-height:1.2;
  color:var(--dsw-alias-label-secondary);text-align:right;font-variant-numeric:tabular-nums;
  white-space:nowrap;user-select:none}
.ta-bubble-user .ta-bubble-time{color:var(--dsw-alias-bg-base);opacity:.75}
.ta-bubble-member[data-color="blue"]{border-color:var(--dsw-static-blue-500, #4c8bf5)}
.ta-bubble-member[data-color="violet"]{border-color:var(--dsw-static-violet-400, #8b5cf6)}
.ta-bubble-member[data-color="green"]{border-color:var(--dsw-static-green-500, #22a06b)}
.ta-bubble-member[data-color="amber"]{border-color:var(--dsw-static-amber-500, #c98a3d)}
.ta-bubble-member[data-color="red"]{border-color:var(--dsw-static-red-500, #e5484d)}
.ta-bubble-member[data-color="deepseek"]{border-color:var(--dsw-static-deepseek-500, #4d6bfe)}
.ta-bubble-system{align-self:center;flex:none;max-width:86%;padding:3px 12px;border:none;
  border-radius:999px;background:transparent;color:var(--dsw-alias-label-secondary);
  font-size:11px;line-height:1.45;text-align:center;word-break:break-word}
/* meta 小标：to_role 箭头 + mentions chip（纯展示，M5 才有交互） */
.ta-bubble-meta{display:flex;align-items:center;gap:5px;flex-wrap:wrap;margin-top:5px}
.ta-meta-to{display:inline-flex;padding:1px 7px;border-radius:999px;
  border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base);
  font-size:10px;line-height:1.35;color:var(--dsw-alias-label-secondary);white-space:nowrap}
.ta-meta-mention{display:inline-flex;padding:1px 7px;border-radius:999px;
  border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base);
  font-size:10px;line-height:1.35;color:var(--dsw-alias-brand-primary);white-space:nowrap}
.ta-bubble-user .ta-meta-mention,.ta-bubble-user .ta-meta-to{border-color:color-mix(in srgb, var(--dsw-alias-bg-base) 45%, transparent);color:var(--dsw-alias-bg-base)}

/* ---- M3-2 成员栏（群聊页签右侧，可折叠） ---- */
/* P0-1：overflow-x 显式 hidden——只写 overflow-y:auto 时按 CSS Overflow 规范另一轴会被算成
   auto，行一旦超出 230px 就会在栏底长出横向滚动条。 */
.ta-memberbar{flex:none;width:230px;min-height:0;display:flex;flex-direction:column;gap:8px;
  box-sizing:border-box;padding:8px 10px 10px;overflow-y:auto;overflow-x:hidden;
  border-left:1px solid var(--dsw-alias-border-l1)}
/* 折叠态窄条：M5-2 M6 从 30px 放宽到 36px——「运行中」计数点两位数时也要放得下
   （30px 时圆点+两位数字 + padding 会溢出窄条）。 */
.ta-memberbar[data-collapsed="true"]{width:36px;padding:8px 4px;align-items:center;overflow:visible}
.ta-memberbar-head{flex:none;display:flex;align-items:center;gap:6px;min-width:0;
  padding-bottom:6px;border-bottom:1px solid var(--dsw-alias-border-l1)}
.ta-memberbar-title{flex:none;font-size:11px;font-weight:600;letter-spacing:.02em;
  color:var(--dsw-alias-label-secondary)}
.ta-memberbar-count{flex:none;font-size:10.5px;color:var(--dsw-alias-label-secondary);
  font-variant-numeric:tabular-nums}
.ta-memberbar-toggle{margin-left:auto;flex:none}
.ta-memberbar-toggle-glyph{font-size:11px;line-height:1}
.ta-memberbar-list{display:flex;flex-direction:column;gap:3px;min-width:0}
/* 行容器：行本体 +（失败时）行内错误小字 */
.ta-memberbar-item{display:flex;flex-direction:column;gap:2px;min-width:0}
/* 行（M5 P0-1 改两行）：第一行 色点 + 角色名，第二行 状态/模型/停止。
   行内宽 = 230 - 栏 padding 20 - 行 padding 12 = 198px；名字独占第一行（可读性不再被徽标挤掉），
   第二行总宽预算见任务报告（≤198px），并留 flex-wrap 兜底——任何情况下都不横向溢出。 */
.ta-memberbar-row{display:flex;flex-direction:column;align-items:stretch;gap:1px;min-width:0;
  overflow:hidden;padding:4px 6px;border-radius:7px;cursor:default}
.ta-memberbar-row-main{display:flex;align-items:center;gap:6px;min-width:0}
.ta-memberbar-row-meta{display:flex;align-items:center;gap:4px;min-width:0;flex-wrap:wrap}
.ta-memberbar-row[data-clickable="true"]{cursor:pointer}
.ta-memberbar-row[data-clickable="true"]:hover{background:var(--dsw-alias-bg-layer-1)}
.ta-memberbar-row[data-clickable="true"]:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px}
/* 角色名：第一行唯一可伸缩项，min-width:6em 保证 230px 栏宽下名字至少 6 个字宽 */
.ta-memberbar-name{flex:1;min-width:6em;font-size:12px;line-height:1.35;
  overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ta-memberbar-lead{cursor:default}
/* M5-2 P2：折叠态「N 运行中」计数点（30px 窄条只放得下圆点 + 数字，全文在 title/aria-label） */
.ta-memberbar-collapsed-running{display:inline-flex;align-items:center;gap:2px;flex:none;
  min-width:0;max-width:100%;overflow:hidden;
  padding:1px 3px;border-radius:999px;font-size:9.5px;line-height:1.3;
  color:var(--dsw-alias-brand-primary);font-variant-numeric:tabular-nums;
  border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1)}
.ta-memberbar-collapsed-dot{width:5px;height:5px;flex:none;border-radius:50%;
  background:var(--dsw-alias-brand-primary)}
/* 停止按钮：running/error 行右端；busy 时 disabled（防双击） */
.ta-memberbar-stop{flex:none;min-height:18px;padding:0 5px;font-size:10px}
/* 行内错误小字：可折行的小字（M5-2：停止失败给 summary+hint 两行，不再只截一句） */
.ta-memberbar-row-error{margin:0;padding:0 6px 2px;font-size:10px;line-height:1.4;
  color:var(--dsw-alias-state-error-primary);white-space:pre-wrap;overflow-wrap:anywhere}
.ta-memberbar-lead-badge{flex:0 0 auto;margin-right:auto;display:inline-flex;padding:1px 7px;border-radius:999px;
  border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);
  font-size:10px;line-height:1.3;font-weight:600;color:var(--dsw-alias-label-secondary);
  white-space:nowrap}
/* 状态徽标六态：not_started 灰 / reset 灰虚线（重置后未重新拉起）/ idle 绿 / running 品牌色动态（呼吸）/ ended 暗 / error 红 */
.ta-memberbar-status{flex:none;padding:1px 7px;border-radius:999px;
  border:1px solid var(--dsw-alias-border-l2);font-size:10px;line-height:1.3;
  white-space:nowrap;color:var(--dsw-alias-label-secondary)}
.ta-memberbar-status[data-status="not_started"]{color:var(--dsw-alias-label-secondary);opacity:.75}
.ta-memberbar-status[data-status="reset"]{color:var(--dsw-alias-label-secondary);opacity:.75;
  border-style:dashed}
.ta-memberbar-status[data-status="idle"]{color:var(--dsw-alias-state-success-primary);
  border-color:var(--dsw-alias-state-success-primary)}
.ta-memberbar-status[data-status="running"]{color:var(--dsw-alias-brand-primary);
  border-color:var(--dsw-alias-brand-primary);animation:ta-memberbar-pulse 1.6s ease-in-out infinite}
.ta-memberbar-status[data-status="ended"]{color:var(--dsw-alias-label-secondary);opacity:.55}
.ta-memberbar-status[data-status="error"]{color:var(--dsw-alias-state-error-primary);
  border-color:var(--dsw-alias-state-error-primary)}
@keyframes ta-memberbar-pulse{0%,100%{opacity:1}50%{opacity:.55}}
/* 模型徽标：有值 provider/model（等宽 + CSS 截断，title 全文）；空串「跟随 Lead」。
   P0-1：max-width 压到 72px 且允许收缩（flex-shrink:1）——第二行「状态+模型+停止」总宽受控，
   完整模型串在 title 里。 */
.ta-memberbar-model{flex:0 1 auto;min-width:0;max-width:72px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;
  font-size:9.5px;line-height:1.4;color:var(--dsw-alias-label-secondary);
  font-family:ui-monospace,Menlo,Consolas,monospace}
.ta-memberbar-model-follow{max-width:none;font-family:inherit}

/* ---- M2-3 最小 markdown（代码块等宽 + 行内代码/粗体/链接） ---- */
.ta-md{display:flex;flex-direction:column;gap:6px;min-width:0}
.ta-md-para{margin:0;white-space:pre-wrap}
.ta-md-code{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:.92em;
  padding:1px 5px;border-radius:5px;background:color-mix(in srgb, var(--dsw-alias-label-primary) 9%, transparent)}
.ta-bubble-user .ta-md-code{background:color-mix(in srgb, var(--dsw-alias-bg-base) 22%, transparent)}
.ta-md-fence{position:relative;margin:0;padding:9px 11px;border-radius:8px;overflow-x:auto;
  border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base);
  font-family:ui-monospace,Menlo,Consolas,monospace;font-size:11.5px;line-height:1.5;
  color:var(--dsw-alias-label-primary)}
.ta-md-fence code{font-family:inherit;white-space:pre}
.ta-md-lang{position:sticky;top:0;float:right;margin-left:12px;font-size:9.5px;
  letter-spacing:.04em;color:var(--dsw-alias-label-secondary);text-transform:lowercase}
.ta-md-link{color:var(--dsw-alias-brand-primary);text-decoration:underline;text-underline-offset:2px}
.ta-bubble-user .ta-md-link{color:var(--dsw-alias-bg-base)}
/* M5 P1-11：路径类 token（设计 §11.3「文件链接」）——button 而非 <a>（点击复制路径，非导航）。
   等宽便于辨认路径；下划虚线表示可点，不抢正文可读性。 */
.ta-md-path{display:inline;padding:0 2px;border:none;border-radius:4px;background:transparent;
  color:var(--dsw-alias-brand-primary);font-family:ui-monospace,Menlo,Consolas,monospace;
  font-size:.94em;line-height:inherit;cursor:pointer;text-align:left;
  text-decoration:underline dotted;text-underline-offset:2px;word-break:break-all}
.ta-md-path:hover{background:color-mix(in srgb, var(--dsw-alias-brand-primary) 14%, transparent)}
.ta-md-path:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:0}
.ta-bubble-user .ta-md-path{color:var(--dsw-alias-bg-base)}
/* ---- M28-0 气泡 Markdown 扩展（设计 §35 / flow-dev-plan §18.5）----
   标题分层 / GFM 表格（横向滚动）/ 列表两层 / 引用竖条 / 分隔线 / 斜体 / 删除线。
   取色只用 DSH token + color-mix（亮暗两套主题共用一份规则，不写色值字面量）；
   几何数值对齐 ux/mockup.html 的 md-* 参照稿。用户气泡是主色填充，标题/表格/引用/分隔线
   另给反色覆盖（与既有 ta-md-code / ta-md-link 同一写法）。 */
.ta-md-h{margin:2px 0 0;font-weight:650;line-height:1.4;color:var(--dsw-alias-label-primary)}
.ta-md-h[data-level="1"]{font-size:15px}
.ta-md-h[data-level="2"]{font-size:13.5px}
.ta-md-h[data-level="3"]{font-size:12.5px}
.ta-md-h[data-level="4"],.ta-md-h[data-level="5"],.ta-md-h[data-level="6"]{font-size:12.5px;
  color:var(--dsw-alias-label-secondary)}
/* 表格：外层滚动容器收紧到气泡宽度（max-width:100% + min-width:0）——超宽表在容器内横向滚动，
   不撑宽气泡；表头不折行，正文单元格可折行。 */
.ta-md-table-wrap{max-width:100%;min-width:0;overflow-x:auto;
  border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm, 8px)}
.ta-md-table{width:100%;border-collapse:collapse;font-size:11.5px;line-height:1.5}
.ta-md-th{padding:5px 9px;vertical-align:top;text-align:left;white-space:nowrap;
  border-bottom:1px solid var(--dsw-alias-border-l1);font-weight:600;
  color:var(--dsw-alias-label-secondary);
  background:color-mix(in srgb, var(--dsw-alias-label-primary) 5%, transparent)}
.ta-md-td{padding:5px 9px;vertical-align:top;text-align:left;white-space:normal;
  border-bottom:1px solid var(--dsw-alias-border-l1);color:var(--dsw-alias-label-primary)}
.ta-md-table tbody tr:last-child .ta-md-td{border-bottom:0}
.ta-md-table tbody tr:nth-child(even) .ta-md-td{background:color-mix(in srgb, var(--dsw-alias-label-primary) 3%, transparent)}
/* 列表：最多两层（第 2 层是嵌套列表，缩进由 padding-left 给） */
.ta-md-ul,.ta-md-ol{margin:0;padding-left:20px}
.ta-md-li{margin:2px 0}
/* 引用：左侧 3px 竖条（边界色 l3，与正文同段落节奏） */
.ta-md-quote{margin:0;padding:2px 0 2px 10px;border-left:3px solid var(--dsw-alias-border-l3);
  color:var(--dsw-alias-label-secondary);white-space:pre-wrap}
.ta-md-hr{margin:4px 0;border:0;border-top:1px solid var(--dsw-alias-border-l2)}
.ta-md-em{font-style:italic}
.ta-md-del{text-decoration:line-through;color:var(--dsw-alias-label-secondary)}
/* 用户气泡（主色填充）反差覆盖：标题/表头/单元格/引用/分隔线均改到底色系，保证可读。 */
.ta-bubble-user .ta-md-h{color:var(--dsw-alias-bg-base)}
.ta-bubble-user .ta-md-h[data-level="4"],.ta-bubble-user .ta-md-h[data-level="5"],
.ta-bubble-user .ta-md-h[data-level="6"]{color:color-mix(in srgb, var(--dsw-alias-bg-base) 82%, transparent)}
.ta-bubble-user .ta-md-table-wrap{border-color:color-mix(in srgb, var(--dsw-alias-bg-base) 45%, transparent)}
.ta-bubble-user .ta-md-th{color:var(--dsw-alias-bg-base);
  background:color-mix(in srgb, var(--dsw-alias-bg-base) 18%, transparent);
  border-bottom-color:color-mix(in srgb, var(--dsw-alias-bg-base) 38%, transparent)}
.ta-bubble-user .ta-md-td{color:var(--dsw-alias-bg-base);
  border-bottom-color:color-mix(in srgb, var(--dsw-alias-bg-base) 26%, transparent)}
.ta-bubble-user .ta-md-table tbody tr:nth-child(even) .ta-md-td{background:color-mix(in srgb, var(--dsw-alias-bg-base) 12%, transparent)}
.ta-bubble-user .ta-md-quote{border-left-color:color-mix(in srgb, var(--dsw-alias-bg-base) 65%, transparent);
  color:var(--dsw-alias-bg-base)}
.ta-bubble-user .ta-md-hr{border-top-color:color-mix(in srgb, var(--dsw-alias-bg-base) 45%, transparent)}
.ta-bubble-user .ta-md-del{color:color-mix(in srgb, var(--dsw-alias-bg-base) 82%, transparent)}
/* M8：消息产物 chip（§19.3 / D34）——气泡下方一行，文案是路径末段文件名（完整路径在 title）。
   与 ta-md-path 同为「点击复制路径」的 affordance，但用 chip 形态把它与正文分开。 */
.ta-artifacts{display:flex;align-items:center;gap:5px;flex-wrap:wrap;margin-top:5px}
.ta-artifact-chip{display:inline-flex;align-items:center;min-width:0;max-width:100%;
  padding:1px 8px;border:1px solid var(--dsw-alias-border-l2);border-radius:999px;
  background:var(--dsw-alias-bg-base);color:var(--dsw-alias-brand-primary);cursor:pointer;
  font-family:ui-monospace,Menlo,Consolas,monospace;font-size:10px;line-height:1.4;
  overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ta-artifact-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ta-artifact-chip:hover{border-color:var(--dsw-alias-brand-primary);
  background:color-mix(in srgb, var(--dsw-alias-brand-primary) 14%, transparent)}
.ta-artifact-chip:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
/* 用户气泡是主色底：chip 用底色描边 + 底色文字，避免品牌色叠品牌色 */
.ta-bubble-user .ta-artifact-chip{border-color:color-mix(in srgb, var(--dsw-alias-bg-base) 45%, transparent);
  background:transparent;color:var(--dsw-alias-bg-base)}
.ta-bubble-user .ta-artifact-chip:hover{background:color-mix(in srgb, var(--dsw-alias-bg-base) 18%, transparent)}

/* ---- M4-2 composer.dock @按钮（输入框卡片下方条目区） ---- */
.ta-composer-dock{display:flex;align-items:center;gap:6px;min-height:20px;padding:1px 2px}
.ta-composer-mention{gap:4px}
.ta-composer-mention-glyph{font-weight:700;font-size:12px;line-height:1;letter-spacing:0}
/* 成员选择浮层（portal 到 body，见 ui/overlay.tsx；类名仍 ta-composer-* 前缀） */
.ta-composer-picker{max-width:min(92vw,460px)}
.ta-composer-picker-hint{margin:0;font-size:11px;line-height:1.5;color:var(--dsw-alias-label-secondary)}
.ta-composer-picker-quick{display:flex;gap:6px;flex-wrap:wrap}
.ta-composer-pick-chip[aria-pressed="true"]{border-color:var(--dsw-alias-brand-primary);
  background:color-mix(in srgb, var(--dsw-alias-brand-primary) 14%, transparent);
  color:var(--dsw-alias-brand-primary)}
.ta-composer-picker-list{display:flex;flex-direction:column;gap:4px;max-height:min(46vh,320px);
  overflow-y:auto;min-width:0}
.ta-composer-picker-member{display:flex;align-items:center;gap:7px;min-width:0;cursor:pointer;
  padding:4px 8px;border:1px solid var(--dsw-alias-border-l1);border-radius:7px;
  background:var(--dsw-alias-bg-base)}
.ta-composer-picker-member:hover{border-color:var(--dsw-alias-brand-primary)}
.ta-composer-picker-member input{accent-color:var(--dsw-alias-brand-primary);flex:none;margin:0}
.ta-composer-picker-name{flex:1;min-width:0;font-size:12px;line-height:1.35;
  overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ta-composer-picker-empty{margin:0;padding:8px 2px;font-size:11px;line-height:1.5;
  color:var(--dsw-alias-label-secondary)}
.ta-composer-picker-error{margin:0;font-size:11px;line-height:1.5;color:var(--dsw-alias-state-error-primary)}
.ta-composer-picker-preview{margin:0;font-size:10.5px;line-height:1.5;color:var(--dsw-alias-label-secondary);
  font-family:ui-monospace,Menlo,Consolas,monospace;word-break:break-all}

/* ---- M4-2 消息正文 @高亮 chip（点击成员/Lead chip 开成员卡片） ---- */
.ta-md-mention{display:inline;padding:0 2px;border-radius:4px;border:none;background:transparent;
  color:var(--dsw-alias-brand-primary);font-family:inherit;font-size:inherit;line-height:inherit;
  word-break:break-word}
button.ta-md-mention{cursor:pointer}
button.ta-md-mention:hover{background:color-mix(in srgb, var(--dsw-alias-brand-primary) 14%, transparent)}
button.ta-md-mention:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:0}
/* M5-2 P2：@所有人 是组提及（没有单人卡片）——不做可点观感：中性静态标签，无下划线/指针 */
.ta-md-mention[data-kind="all"]{color:var(--dsw-alias-label-secondary);cursor:default;
  background:color-mix(in srgb, var(--dsw-alias-label-secondary) 10%, transparent);text-decoration:none}
.ta-bubble-user .ta-md-mention[data-kind="all"]{color:var(--dsw-alias-bg-base);
  background:color-mix(in srgb, var(--dsw-alias-bg-base) 18%, transparent);text-decoration:none}
.ta-bubble-user .ta-md-mention{color:var(--dsw-alias-bg-base);text-decoration:underline;text-underline-offset:2px}

/* ---- M4-2 成员卡片浮层（@chip 点击；成员栏 Badge 复用） ---- */
.ta-membercard{max-width:min(92vw,360px)}
.ta-membercard-head{display:flex;align-items:center;gap:7px;min-width:0}
.ta-membercard-name{flex:1;min-width:0;font-size:13px;font-weight:600;line-height:1.35;
  overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ta-membercard-close{margin-left:auto;flex:none;min-height:20px;padding:0 6px;font-size:13px;line-height:1}
.ta-membercard-desc{margin:0;font-size:11.5px;line-height:1.55;color:var(--dsw-alias-label-secondary);
  word-break:break-word}
.ta-membercard-model{display:flex;align-items:center;gap:7px;min-width:0}
.ta-membercard-model-label{flex:none;font-size:10.5px;color:var(--dsw-alias-label-secondary)}
/* M9：成员卡的 Agent 组合值（preset id；与模型徽标同排，溢出省略，title 给全文） */
.ta-membercard-preset{min-width:0;font-size:10.5px;color:var(--dsw-alias-label-secondary);
  overflow:hidden;text-overflow:ellipsis;white-space:nowrap}


/* == flow-ui == */
/* ---- M28-4 配置页二分（普通 / 流程两区块）+ 普通组表单 + 流程编辑器（M28-5 画布 / 面板 / banner） ----
   取色只用 DSH token + color-mix（亮暗两套主题共用一份规则，不写色值字面量、不建二层变量）。
   两区块各自标题 + 右侧新建按钮；流程卡片徽标行（N 节点 · M 分支 / 被 N 个房间使用）。
   M28-6 状态条契约（本里程碑尚未渲染）：.ta-flow-bar[data-tone="running"] 用 --dsw-alias-state-success-primary。 */
.ta-groups{display:flex;flex-direction:column;gap:16px}
.ta-group-section{display:flex;flex-direction:column;gap:8px;min-width:0}
/* 区块标题后的口径说明（次要文字，窄屏整体换行） */
.ta-view-hint{margin-left:8px;font-size:10.5px;font-weight:400;color:var(--dsw-alias-label-tertiary)}
/* 区块空态：一句话 + 该区块自己的新建按钮（比整页空态紧凑，两个区块可以同时空） */
.ta-group-empty{display:flex;align-items:center;gap:10px;flex-wrap:wrap;min-width:0;
  padding:10px 12px;border:1px dashed var(--dsw-alias-border-l2);
  border-radius:var(--dsw-radius-sm, 8px);background:var(--dsw-alias-bg-layer-1)}
.ta-group-empty-text{margin:0;flex:1;min-width:180px;font-size:11.5px;line-height:1.5;
  color:var(--dsw-alias-label-secondary);word-break:break-word}
/* 流程卡片徽标行：节点/分支数、成员推导行、被房间使用 */
.ta-flow-card-meta{display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0;
  font-size:10.5px;line-height:1.45;color:var(--dsw-alias-label-secondary)}
.ta-flow-card-members{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
/* 坏图的 flow 组：徽标位报异常（红色描边，与 enabled/disabled 徽标不撞色） */
.ta-badge[data-kind="flow-broken"]{color:var(--dsw-alias-state-error-primary);
  border-color:var(--dsw-alias-state-error-primary)}
/* 列表装载骨架（§7.4：2 行；不做扫光动效，避免与 reduced-motion 偏好打架） */
.ta-group-skeleton{display:flex;flex-direction:column;gap:8px;min-width:0}
.ta-skeleton-row{height:56px;flex:none;border:1px solid var(--dsw-alias-border-l1);
  border-radius:var(--dsw-radius-md, 12px);
  background:color-mix(in srgb, var(--dsw-alias-label-tertiary) 10%, transparent)}

/* ---- 流程编辑器（§8.2 布局）：整页替换 .ta-layout（页头保留）
   工具条 / banner（整行）/ body（节点库 176px · 画布自适应 · inspector 330px）
   窄屏 <980px：inspector 变底部抽屉（由编辑器按 matchMedia 挂 data-compact） ---- */
.ta-editor-page{display:flex;flex-direction:column;gap:10px;flex:1 1 auto;min-height:0;padding-top:14px}
.ta-flow-editor{position:relative;display:flex;flex-direction:column;gap:10px;flex:1 1 auto;min-height:0}
.ta-flow-toolbar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;flex:none}
.ta-flow-name{width:auto;flex:0 1 320px;min-width:160px}
.ta-flow-name[data-invalid="true"]{border-color:var(--dsw-alias-state-error-primary)}
.ta-flow-meta{margin-left:auto;flex:none;font-size:10.5px;line-height:1.4;
  color:var(--dsw-alias-label-tertiary);white-space:nowrap}
.ta-flow-toolbar-status{flex:none;font-size:10.5px;line-height:1.4;
  color:var(--dsw-alias-label-tertiary);white-space:nowrap}
.ta-flow-toolbar-status[data-tone="error"]{color:var(--dsw-alias-state-error-primary);font-weight:600}
.ta-flow-toolbar-status[data-tone="connecting"]{color:var(--dsw-alias-state-business-primary);font-weight:600}
.ta-flow-toolbar-status[data-tone="ok"]{color:var(--dsw-alias-state-success-primary)}
.ta-flow-toolbar-status[data-tone="busy"]{color:var(--dsw-alias-label-secondary)}
.ta-flow-toolbar-error{flex:none;font-size:10.5px;line-height:1.4;color:var(--dsw-alias-state-error-primary);font-weight:600}
/* 连线方式说明（§8.8 / §15-07 顶部那一行；窄屏折行） */
.ta-flow-help{margin:0;font-size:10.5px;line-height:1.5;color:var(--dsw-alias-label-tertiary);
  word-break:break-word}
.ta-flow-zoom{display:flex;align-items:center;gap:4px;flex:none}
.ta-flow-zoom-value{min-width:44px;text-align:center;font-size:10.5px;line-height:1.4;
  color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.ta-flow-body{display:flex;align-items:stretch;gap:0;flex:1 1 auto;min-height:360px;
  border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-md, 12px);
  overflow:hidden;background:var(--dsw-alias-bg-base)}
.ta-flow-editor[data-compact="true"] .ta-flow-body{flex-direction:column;min-height:0}
.ta-flow-editor[data-compact="true"] .ta-flow-canvas{min-height:320px}
/* 左：节点库（固定 176px；窄屏变横向一行） */
.ta-flow-library{display:flex;flex-direction:column;gap:6px;width:176px;flex:none;
  overflow-y:auto;padding:10px;border-right:1px solid var(--dsw-alias-border-l1);
  background:var(--dsw-alias-bg-layer-1)}
.ta-flow-editor[data-compact="true"] .ta-flow-library{width:auto;flex-direction:row;flex-wrap:wrap;
  align-items:center;border-right:none;border-bottom:1px solid var(--dsw-alias-border-l1);overflow:visible}
.ta-flow-library-title{margin:0 0 2px;font-size:10.5px;font-weight:600;line-height:1.4;
  color:var(--dsw-alias-label-tertiary);letter-spacing:.02em}
.ta-flow-libitem{display:flex;align-items:center;gap:6px;padding:6px 8px;
  border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm, 8px);
  background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);
  font-family:inherit;font-size:11.5px;line-height:1.3;text-align:left;cursor:grab}
.ta-flow-libitem:hover:not(:disabled){border-color:var(--dsw-alias-state-business-primary);
  background:var(--dsw-alias-interactive-bg-hover)}
.ta-flow-libitem:disabled{opacity:.45;cursor:default}
.ta-flow-libitem-icon{width:9px;height:9px;flex:none;border-radius:50%;
  border:1.5px solid var(--dsw-alias-label-tertiary);box-sizing:border-box}
.ta-flow-libitem-icon[data-type="agent"]{background:color-mix(in srgb, var(--dsw-alias-state-business-primary) 60%, transparent);
  border-color:var(--dsw-alias-state-business-primary)}
.ta-flow-libitem-icon[data-type="decision"]{border-color:var(--dsw-alias-state-business-primary);
  background:transparent}
.ta-flow-libitem-icon[data-type="end"]{background:var(--dsw-alias-label-tertiary);
  border-color:var(--dsw-alias-label-tertiary)}
.ta-flow-libitem-label{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ta-flow-libitem-tag{flex:none;font-size:9.5px;line-height:1.3;color:var(--dsw-alias-label-tertiary)}
.ta-flow-library-hint,.ta-flow-library-rules{margin:0;font-size:10px;line-height:1.5;
  color:var(--dsw-alias-label-tertiary);word-break:break-word}
.ta-flow-library-hint{margin-top:4px;color:var(--dsw-alias-label-secondary)}
/* 中：画布（世界层 transform；网格底用 token 派生的点阵） */
.ta-flow-canvas{position:relative;flex:1 1 auto;min-width:0;overflow:hidden;touch-action:none;
  background-color:var(--dsw-alias-bg-base);cursor:default;outline:none;
  background-image:radial-gradient(circle, color-mix(in srgb, var(--dsw-alias-label-tertiary) 40%, transparent) 1px, transparent 1px);
  background-size:24px 24px}
.ta-flow-canvas[data-space="true"]{cursor:grab}
.ta-flow-canvas[data-space="true"]:active{cursor:grabbing}
.ta-flow-canvas[data-connected="true"]{cursor:crosshair}
.ta-flow-canvas:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:-2px}
/* 世界层：不放 will-change:transform——它会把整层提升成合成层，浏览器按 1x 光栅化后由 GPU 缩放，
   非 100% 缩放下节点文字立刻发虚（M28 用户反馈「节点文字模糊」）。去掉后由浏览器按最终缩放重栅格化。 */
.ta-flow-world{position:absolute;left:0;top:0;transform-origin:0 0}
.ta-flow-edges{position:absolute;left:0;top:0;overflow:visible;pointer-events:none}
.ta-flow-edge{pointer-events:none}
.ta-flow-edge-hit{pointer-events:stroke;cursor:pointer}
.ta-flow-edge-label{position:absolute;transform:translate(-50%,-50%);padding:2px 8px;
  border:1px solid var(--dsw-alias-border-l2);border-radius:999px;background:var(--dsw-alias-bg-base);
  color:var(--dsw-alias-label-secondary);font-size:10.5px;line-height:1.35;white-space:nowrap;
  cursor:pointer;user-select:none}
.ta-flow-edge-label[data-default="true"]{border-style:dashed}
.ta-flow-edge-label[data-selected="true"]{border-color:var(--dsw-alias-state-business-primary);
  color:var(--dsw-alias-state-business-primary);font-weight:600}
.ta-flow-edge-label[data-invalid="true"]{border-color:var(--dsw-alias-state-error-primary);
  color:var(--dsw-alias-state-error-primary)}
.ta-flow-edge-flag{margin-left:4px;font-size:9.5px;color:var(--dsw-alias-state-error-primary)}
.ta-flow-edge-default{margin-left:4px;font-size:9px;color:var(--dsw-alias-label-tertiary)}
.ta-flow-edge-handle{position:absolute;width:12px;height:12px;padding:0;box-sizing:border-box;
  border-radius:50%;border:2px solid var(--dsw-alias-bg-base);
  background:var(--dsw-alias-state-business-primary);cursor:crosshair}
.ta-flow-edge-input{position:absolute;transform:translate(-50%,-50%);width:120px;padding:2px 6px;
  box-sizing:border-box;border:1px solid var(--dsw-alias-state-business-primary);
  border-radius:var(--dsw-radius-sm, 8px);background:var(--dsw-alias-bg-layer-1);
  color:var(--dsw-alias-label-primary);font-family:inherit;font-size:10.5px;line-height:1.35}
.ta-flow-node{position:absolute;box-sizing:border-box;display:flex;flex-direction:column;
  justify-content:center;gap:3px;padding:8px 12px;border:1px solid var(--dsw-alias-border-l3);
  border-radius:var(--dsw-radius-md, 12px);background:var(--dsw-alias-bg-layer-1);
  color:var(--dsw-alias-label-primary);cursor:grab;user-select:none;z-index:2}
.ta-flow-node[data-kind="start"],.ta-flow-node[data-kind="end"]{border-radius:999px;align-items:center;text-align:center}
.ta-flow-node[data-kind="decision"]{border-style:dashed}
.ta-flow-node:hover{border-color:var(--dsw-alias-state-business-primary)}
.ta-flow-node:active{z-index:3;cursor:grabbing}
.ta-flow-node[data-selected="true"]{border-color:var(--dsw-alias-state-business-primary);
  box-shadow:0 0 0 2px color-mix(in srgb, var(--dsw-alias-state-business-primary) 34%, transparent)}
.ta-flow-node[data-multi="true"]{border-color:var(--dsw-alias-state-business-primary);border-style:dashed}
.ta-flow-node[data-invalid="true"]{border-color:var(--dsw-alias-state-error-primary);
  box-shadow:0 0 0 1px color-mix(in srgb, var(--dsw-alias-state-error-primary) 45%, transparent)}
.ta-flow-node[data-src="true"]{border-color:var(--dsw-alias-state-business-primary);
  box-shadow:0 0 0 2px color-mix(in srgb, var(--dsw-alias-state-business-primary) 45%, transparent)}
.ta-flow-node[data-drop="ok"]{border-color:var(--dsw-alias-state-success-primary);
  box-shadow:0 0 0 2px color-mix(in srgb, var(--dsw-alias-state-success-primary) 45%, transparent)}
.ta-flow-node[data-drop="bad"]{border-color:var(--dsw-alias-state-error-primary);
  box-shadow:0 0 0 2px color-mix(in srgb, var(--dsw-alias-state-error-primary) 45%, transparent)}
.ta-flow-node-head{display:flex;align-items:baseline;gap:6px;min-width:0}
.ta-flow-node[data-kind="start"] .ta-flow-node-head,.ta-flow-node[data-kind="end"] .ta-flow-node-head{justify-content:center}
.ta-flow-node-title{font-size:12px;font-weight:600;line-height:1.3;overflow:hidden;
  text-overflow:ellipsis;white-space:nowrap}
.ta-flow-node-type{flex:none;font-size:9.5px;font-weight:400;line-height:1.3;color:var(--dsw-alias-label-tertiary)}
.ta-flow-node-meta{font-size:10px;line-height:1.35;color:var(--dsw-alias-label-secondary);
  overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ta-flow-node-flag{position:absolute;left:-7px;top:-7px;display:flex;align-items:center;justify-content:center;
  width:16px;height:16px;border-radius:50%;font-size:10px;font-weight:700;
  background:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-label-on-color)}
.ta-flow-anchor{position:absolute;right:-6px;width:12px;height:12px;margin-top:-6px;padding:0;
  box-sizing:border-box;border-radius:50%;border:2px solid var(--dsw-alias-bg-base);
  background:var(--dsw-alias-border-l3);cursor:crosshair;opacity:0}
/* 出口端口按分支竖排在右边缘：已有出口常驻半透明（挑着连），末尾「添加出口」虚线、悬停才显形 */
.ta-flow-anchor[data-port="outlet"]{opacity:.55}
.ta-flow-anchor[data-port="add"]{border-style:dashed}
.ta-flow-port-label{position:absolute;left:calc(100% + 10px);transform:translateY(-50%);
  max-width:88px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:0 5px;
  border-radius:999px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-tertiary);
  font-size:9px;line-height:1.5;opacity:0;pointer-events:none;transition:opacity .12s}
.ta-flow-node:hover .ta-flow-port-label,.ta-flow-node[data-selected="true"] .ta-flow-port-label,
.ta-flow-node[data-src="true"] .ta-flow-port-label{opacity:1}
.ta-flow-node:hover .ta-flow-anchor,.ta-flow-node[data-selected="true"] .ta-flow-anchor,
.ta-flow-node[data-src="true"] .ta-flow-anchor{opacity:1}
.ta-flow-node[data-src="true"] .ta-flow-anchor{background:var(--dsw-alias-state-business-primary);
  transform:scale(1.35)}
.ta-flow-drop{position:absolute;left:50%;top:calc(100% + 8px);transform:translateX(-50%);
  padding:2px 8px;border-radius:999px;border:1px solid var(--dsw-alias-border-l2);
  background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);
  font-size:10px;line-height:1.35;white-space:nowrap}
.ta-flow-node[data-drop="ok"] .ta-flow-drop{border-color:var(--dsw-alias-state-success-primary);
  color:var(--dsw-alias-state-success-primary)}
.ta-flow-node[data-drop="bad"] .ta-flow-drop{border-color:var(--dsw-alias-state-error-primary);
  color:var(--dsw-alias-state-error-primary)}
.ta-flow-marquee{position:absolute;border:1px dashed var(--dsw-alias-state-business-primary);
  border-radius:var(--dsw-radius-sm, 8px);
  background:color-mix(in srgb, var(--dsw-alias-state-business-primary) 12%, transparent)}
.ta-flow-canvas-hint{position:absolute;left:50%;top:10px;transform:translateX(-50%);padding:3px 10px;
  border-radius:999px;background:var(--dsw-alias-tooltip-bg);color:var(--dsw-alias-label-on-color);
  font-size:10.5px;line-height:1.4;white-space:nowrap;pointer-events:none}
.ta-flow-legend{position:absolute;left:12px;bottom:10px;display:flex;align-items:center;
  gap:12px;flex-wrap:wrap;padding:4px 8px;border:1px solid var(--dsw-alias-border-l1);
  border-radius:var(--dsw-radius-sm, 8px);background:var(--dsw-alias-bg-base);
  font-size:10px;line-height:1.4;color:var(--dsw-alias-label-secondary);pointer-events:none}
.ta-flow-legend-item{display:inline-flex;align-items:center;gap:4px}
.ta-flow-legend-line{width:18px;height:0;border-top:2px solid var(--dsw-alias-border-l3)}
.ta-flow-legend-line[data-kind="default"]{border-top-style:dashed}
.ta-flow-legend-line[data-kind="invalid"]{border-top-color:var(--dsw-alias-state-error-primary)}
.ta-flow-legend-hint{color:var(--dsw-alias-label-tertiary)}
.ta-flow-empty{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);max-width:360px;
  margin:0;padding:0 24px;font-size:12px;line-height:1.6;color:var(--dsw-alias-label-tertiary);
  text-align:center;pointer-events:none}
.ta-flow-addmenu{position:absolute;z-index:8;display:flex;flex-direction:column;gap:2px;
  min-width:140px;padding:6px;border:1px solid var(--dsw-alias-border-l2);
  border-radius:var(--dsw-radius-md, 12px);background:var(--dsw-alias-bg-layer-1);
  box-shadow:0 6px 18px rgb(0 0 0 / 35%)}
.ta-flow-addmenu-title{margin:0 0 2px;padding:0 6px;font-size:10px;line-height:1.4;
  color:var(--dsw-alias-label-tertiary)}
.ta-flow-addmenu-item{padding:4px 8px;border:none;border-radius:var(--dsw-radius-sm, 8px);
  background:transparent;color:var(--dsw-alias-label-primary);font-family:inherit;
  font-size:11.5px;line-height:1.35;text-align:left;cursor:pointer}
.ta-flow-addmenu-item:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover-solid)}
.ta-flow-addmenu-item:disabled{opacity:.45;cursor:default}
/* 右键菜单（v1.14.4）：删除 / 复制 / 粘贴 + 「添加节点」二级菜单。
   类名用 ctx 前缀：v1.14.4 曾把它写成 .ta-flow-menu，与属性面板里的
   <details class="ta-flow-menu">（类型/加角色/加出口三个下拉）同名，绝对定位漏进面板，
   三个控件叠在一起（v1.14.6 修复）。面板下拉保持 ta-flow-menu*，画布浮层用 ta-flow-context*。 */
.ta-flow-context{position:absolute;z-index:12;display:flex;flex-direction:column;gap:2px;min-width:168px;padding:6px;
  border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md, 12px);
  background:var(--dsw-alias-bg-layer-1);box-shadow:0 8px 24px rgb(0 0 0 / 35%)}
.ta-flow-context-item{display:flex;align-items:center;gap:8px;padding:5px 8px;border:none;
  border-radius:var(--dsw-radius-sm, 8px);background:transparent;color:var(--dsw-alias-label-primary);
  font-family:inherit;font-size:11.5px;line-height:1.35;text-align:left;white-space:nowrap;cursor:pointer}
.ta-flow-context-item:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover-solid)}
.ta-flow-context-item:disabled{opacity:.45;cursor:default}
.ta-flow-context-item[data-danger="true"]{color:var(--dsw-alias-state-error-primary)}
.ta-flow-context-count{margin-left:auto;padding:0 5px;border-radius:999px;background:var(--dsw-alias-bg-layer-3);
  color:var(--dsw-alias-label-secondary);font-size:9.5px;font-variant-numeric:tabular-nums}
.ta-flow-context-sep{height:1px;margin:3px 4px;background:var(--dsw-alias-border-l1)}
.ta-flow-context-group{position:relative}
.ta-flow-context-arrow{margin-left:auto;font-size:10px;color:var(--dsw-alias-label-tertiary)}
.ta-flow-context-sub{position:absolute;left:100%;top:-6px;margin-left:4px;display:flex;flex-direction:column;
  gap:2px;min-width:140px;padding:6px;border:1px solid var(--dsw-alias-border-l2);
  border-radius:var(--dsw-radius-md, 12px);background:var(--dsw-alias-bg-layer-1);
  box-shadow:0 8px 24px rgb(0 0 0 / 35%)}
/* 右：属性面板（组信息 / 节点 / 边 / 多选互斥；固定 330px） */
.ta-flow-inspector{display:flex;flex-direction:column;gap:10px;width:330px;flex:none;min-height:0;
  overflow-y:auto;padding:10px;border-left:1px solid var(--dsw-alias-border-l1);
  background:var(--dsw-alias-bg-layer-1)}
.ta-flow-inspector[data-compact="true"]{width:auto;max-height:46vh;border-left:none;
  border-top:1px solid var(--dsw-alias-border-l1)}
.ta-flow-group{display:flex;flex-direction:column;gap:8px;min-width:0;padding:10px;
  border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-md, 12px);
  background:var(--dsw-alias-bg-base)}
.ta-flow-group-head{display:flex;align-items:center;gap:8px;min-width:0}
.ta-flow-group-head .ta-badge{margin-left:auto}
.ta-flow-group-title{margin:0;font-size:11.5px;font-weight:600;line-height:1.4;
  color:var(--dsw-alias-label-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
details.ta-flow-group > summary.ta-flow-group-title{list-style:none;cursor:pointer}
details.ta-flow-group > summary.ta-flow-group-title::-webkit-details-marker{display:none}
details.ta-flow-group > summary.ta-flow-group-title::before{content:"▸ ";color:var(--dsw-alias-label-tertiary)}
details.ta-flow-group[open] > summary.ta-flow-group-title::before{content:"▾ "}
.ta-flow-group-members{display:flex;flex-direction:column;gap:4px;min-width:0}
.ta-flow-chips{display:flex;align-items:center;gap:4px;flex-wrap:wrap;min-width:0}
.ta-flow-inline{display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0}
.ta-flow-readonly{display:inline-block;min-width:0;padding:3px 8px;border:1px solid var(--dsw-alias-border-l1);
  border-radius:var(--dsw-radius-sm, 8px);background:var(--dsw-alias-bg-layer-2);
  color:var(--dsw-alias-label-secondary);font-size:11.5px;line-height:1.4;word-break:break-all}
.ta-flow-mono{font-family:ui-monospace,Menlo,Consolas,monospace}
.ta-flow-count{text-align:right;font-variant-numeric:tabular-nums}
.ta-flow-role-row{display:flex;align-items:center;gap:6px;min-width:0;padding:4px 6px;
  border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-sm, 8px);
  background:var(--dsw-alias-bg-layer-1)}
.ta-flow-role-name{flex:1;min-width:0;font-size:11.5px;line-height:1.35;
  overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ta-flow-switch{display:inline-flex;align-items:center;gap:4px;flex:none;font-size:10.5px;
  line-height:1.3;color:var(--dsw-alias-label-secondary);cursor:pointer;white-space:nowrap}
.ta-flow-switch input{margin:0;accent-color:var(--dsw-alias-brand-primary)}
.ta-flow-outlet{display:flex;align-items:center;gap:6px;min-width:0;padding:4px 6px;
  border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-sm, 8px);
  background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);
  font-family:inherit;font-size:11px;line-height:1.35;text-align:left;cursor:pointer}
.ta-flow-outlet:hover{border-color:var(--dsw-alias-state-business-primary)}
.ta-flow-outlet-key{flex:none;font-family:ui-monospace,Menlo,Consolas,monospace;font-size:10.5px;
  color:var(--dsw-alias-state-business-primary)}
.ta-flow-outlet[data-default="true"] .ta-flow-outlet-key{color:var(--dsw-alias-label-secondary)}
.ta-flow-outlet-arrow{flex:none;color:var(--dsw-alias-label-tertiary)}
.ta-flow-outlet-target{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ta-flow-badge-default{border-style:dashed;color:var(--dsw-alias-state-business-primary)}
/* 面板内联下拉（类型 / 加角色 / 加出口）：普通流内 details，**不得绝对定位**——否则三个下拉
   会叠在面板同一位置（v1.14.6 修的正是这个：画布右键菜单曾占用同名 .ta-flow-menu）。 */
.ta-flow-menu{display:inline-block;min-width:0}
.ta-flow-menu > summary{display:inline-flex;align-items:center;gap:4px;list-style:none;cursor:pointer}
.ta-flow-menu > summary::-webkit-details-marker{display:none}
.ta-flow-menu > summary::after{content:"▾";font-size:9px;color:var(--dsw-alias-label-tertiary)}
.ta-flow-menu[open] > summary{border-color:var(--dsw-alias-state-business-primary);
  color:var(--dsw-alias-state-business-primary)}
.ta-flow-menu-list{display:flex;flex-direction:column;gap:2px;max-height:200px;overflow-y:auto;
  list-style:none;margin:4px 0 0;padding:4px;border:1px solid var(--dsw-alias-border-l2);
  border-radius:var(--dsw-radius-sm, 8px);background:var(--dsw-alias-bg-layer-1)}
.ta-flow-menu-item{padding:3px 6px;border:none;border-radius:var(--dsw-radius-sm, 8px);
  background:transparent;color:var(--dsw-alias-label-primary);font-family:inherit;
  font-size:11px;line-height:1.35;text-align:left;cursor:pointer}
.ta-flow-menu-item:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover-solid)}
.ta-flow-menu-item:disabled{opacity:.45;cursor:default}
.ta-flow-menu-empty{padding:3px 6px;font-size:10.5px;line-height:1.4;color:var(--dsw-alias-label-tertiary)}
.ta-flow-note{margin:0;padding:6px 8px;border-left:2px solid var(--dsw-alias-state-business-primary);
  border-radius:var(--dsw-radius-sm, 8px);font-size:10.5px;line-height:1.5;
  color:var(--dsw-alias-label-secondary);
  background:color-mix(in srgb, var(--dsw-alias-state-business-primary) 8%, transparent)}
.ta-flow-radio{display:flex;align-items:center;gap:6px;font-size:11.5px;line-height:1.4;
  color:var(--dsw-alias-label-primary);cursor:pointer}
.ta-flow-radio input{margin:0;accent-color:var(--dsw-alias-state-business-primary)}
.ta-flow-danger{display:flex;align-items:center;justify-content:space-between;gap:8px;
  padding-top:6px;border-top:1px dashed var(--dsw-alias-border-l2)}
/* 校验 banner（§8.13 / §3.3）：整行、常驻到下次改图或再次校验；role=alert */
.ta-flow-banner{display:flex;flex-direction:column;gap:6px;flex:none;padding:10px 12px;
  border:1px solid var(--dsw-alias-state-error-primary);border-radius:var(--dsw-radius-md, 12px);
  background:color-mix(in srgb, var(--dsw-alias-state-error-primary) 8%, var(--dsw-alias-bg-layer-1))}
.ta-flow-banner-title{margin:0;font-size:11.5px;font-weight:600;line-height:1.4;
  color:var(--dsw-alias-state-error-primary)}
.ta-flow-banner-list{display:flex;flex-direction:column;gap:4px;list-style:none;margin:0;padding:0}
.ta-flow-banner-item{display:block;width:100%;padding:3px 4px;border:none;
  border-radius:var(--dsw-radius-sm, 8px);background:transparent;color:var(--dsw-alias-label-primary);
  font-family:inherit;font-size:11px;line-height:1.5;text-align:left;cursor:pointer}
.ta-flow-banner-item:hover{background:var(--dsw-alias-interactive-bg-hover)}
.ta-flow-banner-item::before{content:"• ";color:var(--dsw-alias-state-error-primary)}
.ta-flow-banner-summary{font-weight:600}
.ta-flow-banner-hint{color:var(--dsw-alias-label-secondary)}
.ta-flow-banner-state{display:block;font-size:10px;line-height:1.4;color:var(--dsw-alias-label-tertiary)}
.ta-flow-banner-more{margin:0;font-size:10.5px;line-height:1.4;color:var(--dsw-alias-label-secondary)}
.ta-flow-banner-foot{margin:0;font-size:10.5px;line-height:1.45;color:var(--dsw-alias-label-tertiary)}
.ta-flow-banner[data-kind="save-error"] .ta-flow-banner-title{color:var(--dsw-alias-state-error-primary)}
.ta-flow-toast{position:absolute;left:50%;bottom:28px;transform:translateX(-50%);z-index:9;
  max-width:80%;overflow:hidden;padding:6px 14px;border-radius:var(--dsw-radius-md, 12px);
  background:var(--dsw-alias-toast-bg);color:var(--dsw-alias-label-on-color);
  font-size:11.5px;line-height:1.4;white-space:nowrap;text-overflow:ellipsis;
  box-shadow:0 8px 24px rgb(0 0 0 / 35%);pointer-events:none}
/* 编辑器装载骨架：一条工具条占位 + 画布块（与就绪后的布局同高，避免跳动） */
.ta-flow-skeleton{display:flex;flex-direction:column;gap:10px;flex:1 1 auto;min-height:0}
.ta-flow-skeleton-bar{height:26px;width:220px;flex:none;border-radius:var(--dsw-radius-sm, 8px);
  background:color-mix(in srgb, var(--dsw-alias-label-tertiary) 10%, transparent)}
.ta-flow-skeleton-body{flex:1 1 auto;min-height:240px;border:1px dashed var(--dsw-alias-border-l2);
  border-radius:var(--dsw-radius-md, 12px);
  background:color-mix(in srgb, var(--dsw-alias-label-tertiary) 6%, transparent)}
/* ---- M28-6 房间顶部节点执行状态条（§9 / §11.3 / §11.5）----
   八态：点色 + 状态字底；外框 business 34%，坏图换 error 34%。轨道符号色按 §11.3 末段：
   ↺ 紫 / ! 红 / ⏸ 琥珀 / ◉ 蓝 / ✓ 绿 / ○ 弱文字。普通任务组整块不渲染（无占位）。 */
.ta-flow-bar{position:relative;flex:none;display:flex;flex-direction:column;gap:6px;min-width:0;
  margin:0 16px 8px;padding:8px 10px;box-sizing:border-box;
  border:1px solid color-mix(in srgb, var(--dsw-alias-state-business-primary) 34%, transparent);
  border-radius:var(--dsw-radius-md, 12px);background:var(--dsw-alias-bg-layer-1);
  color:var(--dsw-alias-label-primary)}
/* 坏图降级（§9.8）：红框 + error 底，不显示轨道与按钮（节点推进已不可信） */
.ta-flow-bar[data-status="unavailable"]{border-color:color-mix(in srgb, var(--dsw-alias-state-error-primary) 34%, transparent);
  background:color-mix(in srgb, var(--dsw-alias-state-error-primary) 8%, var(--dsw-alias-bg-layer-1))}
/* 首行：点 | 组名 | 流程 tag | 第 i/N 步 · 节点名 | 角色 chips | 分支 chips | 状态字 + 计时 | 按钮 */
.ta-flow-bar-top{display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0}
.ta-flow-dot{width:7px;height:7px;flex:none;border-radius:50%;
  background:var(--dsw-alias-state-idle-primary)}
.ta-flow-bar[data-tone="waiting"] .ta-flow-dot{background:var(--dsw-alias-state-warn-primary);
  animation:ta-flow-breathe 1.6s ease-in-out infinite}
.ta-flow-bar[data-tone="running"] .ta-flow-dot{background:var(--dsw-alias-state-success-primary)}
/* 重试中：tone 仍是 running（§9.2），点色换主题蓝（§11.3「重试用 business」） */
.ta-flow-bar[data-status="retrying"] .ta-flow-dot{background:var(--dsw-alias-state-business-primary)}
.ta-flow-bar[data-tone="branch"] .ta-flow-dot{background:var(--dsw-alias-state-business-primary)}
.ta-flow-bar[data-tone="paused"] .ta-flow-dot{background:var(--dsw-alias-state-warn-primary)}
.ta-flow-bar[data-tone="done"] .ta-flow-dot{background:var(--dsw-alias-state-done-primary)}
.ta-flow-bar[data-tone="error"] .ta-flow-dot{background:var(--dsw-alias-state-error-primary)}
/* 已完成 / 已结束的点画成「勾」（§15-06：done 用紫勾、ended 用灰勾），其余态仍是实心点。
   两条选择器都要：第一条管「没有 .ta-flow-bar 祖先」的折叠行，第二条压过上面按 tone 上底色的规则。 */
.ta-flow-dot[data-glyph="check"],
.ta-flow-bar[data-tone] .ta-flow-dot[data-glyph="check"]{width:auto;height:auto;border-radius:0;
  background:transparent;font-size:10px;line-height:1}
.ta-flow-bar[data-status="done"] .ta-flow-dot[data-glyph="check"]{color:var(--dsw-alias-state-done-primary)}
.ta-flow-bar[data-status="ended"] .ta-flow-dot[data-glyph="check"],
.ta-flow-folded .ta-flow-dot[data-glyph="check"]{color:var(--dsw-alias-label-caption)}
@keyframes ta-flow-breathe{0%,100%{opacity:1}50%{opacity:.35}}
.ta-flow-group{flex:none;max-width:220px;font-size:11.5px;font-weight:600;line-height:1.4;
  overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ta-flow-tag{flex:none;padding:1px 6px;border-radius:999px;font-size:9.5px;line-height:1.4;
  color:var(--dsw-alias-state-business-primary);
  border:1px solid color-mix(in srgb, var(--dsw-alias-state-business-primary) 40%, transparent);
  background:color-mix(in srgb, var(--dsw-alias-state-business-primary) 10%, transparent)}
.ta-flow-step-label{flex:none;max-width:320px;font-size:11.5px;line-height:1.4;
  overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
/* 角色 chips（§9.5）：● 名称 [保留|重置] · 成员状态词 */
.ta-flow-roles{display:inline-flex;align-items:center;gap:6px;flex:none;min-width:0}
.ta-flow-role{display:inline-flex;align-items:center;gap:4px;flex:none;max-width:200px;
  padding:1px 7px;border:1px solid var(--dsw-alias-border-l1);border-radius:999px;
  background:var(--dsw-alias-bg-layer-2);font-size:10px;line-height:1.5;
  color:var(--dsw-alias-label-secondary)}
.ta-flow-role-dot{flex:none;font-size:8px;line-height:1}
.ta-flow-role-dot[data-dot="running"]{color:var(--dsw-alias-state-success-primary)}
.ta-flow-role-dot[data-dot="muted"]{color:var(--dsw-alias-state-idle-primary)}
.ta-flow-role-dot[data-dot="idle"]{color:var(--dsw-alias-state-business-primary)}
.ta-flow-role-dot[data-dot="error"]{color:var(--dsw-alias-state-error-primary)}
.ta-flow-role-dot[data-dot="done"]{color:var(--dsw-alias-state-done-primary)}
.ta-flow-role-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;
  color:var(--dsw-alias-label-primary)}
.ta-flow-role-keep{flex:none;font-size:9.5px;line-height:1.4;color:var(--dsw-alias-label-tertiary)}
.ta-flow-role-status{flex:none;font-size:9.5px;line-height:1.4;color:var(--dsw-alias-label-tertiary)}
.ta-flow-role-status::before{content:"· ";color:var(--dsw-alias-label-caption)}
/* 角色 >4 折叠「+N」，hover 出浮层（纯 CSS，不占焦点） */
.ta-flow-role-more{position:relative;flex:none;padding:1px 6px;border-radius:999px;
  border:1px dashed var(--dsw-alias-border-l2);font-size:10px;line-height:1.5;
  color:var(--dsw-alias-label-secondary);cursor:default}
.ta-flow-more-pop{display:none;position:absolute;left:0;top:calc(100% + 4px);z-index:9;
  flex-direction:column;gap:4px;padding:6px;min-width:120px;
  border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm, 8px);
  background:var(--dsw-alias-bg-layer-1);box-shadow:0 6px 18px rgb(0 0 0 / 35%)}
.ta-flow-role-more:hover .ta-flow-more-pop{display:flex}
.ta-flow-more-item{display:block;min-width:0}
/* 分支 chips（§9.6）：只在 waiting_branch 显示在状态字左侧；只读，默认出口虚线弱色 */
.ta-flow-branches{display:inline-flex;align-items:center;gap:4px;flex:none;min-width:0}
.ta-flow-branch{flex:none;padding:1px 7px;border-radius:999px;font-size:10px;line-height:1.5;
  color:var(--dsw-alias-state-business-primary);
  border:1px solid color-mix(in srgb, var(--dsw-alias-state-business-primary) 40%, transparent);
  background:color-mix(in srgb, var(--dsw-alias-state-business-primary) 12%, transparent)}
.ta-flow-branch[data-default="true"]{border-style:dashed;color:var(--dsw-alias-label-secondary);
  background:transparent}
/* 状态字 + 计时：靠右（组名/步号/角色/分支都在它左边流式排）。
   所有「.ta-flow-status…」规则一律挂在「.ta-flow-bar」下——这个类名是房间状态条的，编辑器不许
   占用（flow-style-guard 逐条断言选择器含 .ta-flow-bar）。 */
.ta-flow-bar .ta-flow-status{display:inline-flex;align-items:center;gap:5px;flex:none;margin-left:auto;
  padding:2px 8px;border-radius:999px;font-size:10.5px;line-height:1.5;font-weight:600;
  color:var(--dsw-alias-label-primary)}
.ta-flow-bar .ta-flow-status[data-tone="idle"]{color:var(--dsw-alias-label-secondary);
  background:color-mix(in srgb, var(--dsw-alias-state-idle-primary) 20%, transparent)}
.ta-flow-bar .ta-flow-status[data-tone="waiting"]{background:color-mix(in srgb, var(--dsw-alias-state-warn-primary) 14%, transparent)}
.ta-flow-bar .ta-flow-status[data-tone="running"]{background:color-mix(in srgb, var(--dsw-alias-state-success-primary) 14%, transparent)}
.ta-flow-bar .ta-flow-status[data-tone="branch"]{background:color-mix(in srgb, var(--dsw-alias-state-business-primary) 14%, transparent)}
.ta-flow-bar .ta-flow-status[data-tone="paused"]{background:color-mix(in srgb, var(--dsw-alias-state-warn-primary) 14%, transparent)}
.ta-flow-bar .ta-flow-status[data-tone="done"]{background:color-mix(in srgb, var(--dsw-alias-state-success-primary) 14%, transparent)}
.ta-flow-bar .ta-flow-status[data-tone="error"]{color:var(--dsw-alias-state-error-primary);
  background:color-mix(in srgb, var(--dsw-alias-state-error-primary) 14%, transparent)}
.ta-flow-timer{font-variant-numeric:tabular-nums;font-weight:600}
/* 只播报「状态词 · 节点名」的 live region（视觉隐藏，§9.10） */
.ta-flow-live{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;
  clip:rect(0 0 0 0);clip-path:inset(50%);white-space:nowrap;border:0}
/* 轨道（§9.4）：符号 + 标题，相邻项 1px 连接线，当前项高亮加粗，>8 节点横向滚动 */
.ta-flow-bar-track{display:flex;align-items:center;gap:14px;flex:none;min-width:0;
  overflow:hidden;padding:2px 0 1px}
.ta-flow-bar-track[data-scroll="true"]{overflow-x:auto;overflow-y:hidden;scrollbar-width:thin}
.ta-flow-step{position:relative;display:inline-flex;align-items:center;gap:4px;flex:none;
  padding:2px 8px;border-radius:999px;font-size:10.5px;line-height:1.5;
  color:var(--dsw-alias-label-secondary);white-space:nowrap;cursor:default}
.ta-flow-step::after{content:"";position:absolute;right:-14px;top:50%;width:14px;height:1px;
  background:var(--dsw-alias-border-l2)}
.ta-flow-step:last-child::after{display:none}
.ta-flow-step[data-current="true"]{font-weight:600;color:var(--dsw-alias-label-primary);
  background:color-mix(in srgb, var(--dsw-alias-state-business-primary) 14%, transparent)}
.ta-flow-step-symbol{flex:none;font-size:10.5px;line-height:1}
.ta-flow-step-symbol[data-tone="pending"]{color:var(--dsw-alias-label-tertiary)}
.ta-flow-step-symbol[data-tone="current"]{color:var(--dsw-alias-state-business-primary)}
.ta-flow-step-symbol[data-tone="waiting"]{color:var(--dsw-alias-label-secondary)}
.ta-flow-step-symbol[data-tone="done"]{color:var(--dsw-alias-state-success-primary)}
.ta-flow-step-symbol[data-tone="loop"]{color:var(--dsw-alias-state-done-primary)}
.ta-flow-step-symbol[data-tone="error"]{color:var(--dsw-alias-state-error-primary)}
.ta-flow-step-symbol[data-tone="paused"]{color:var(--dsw-alias-state-warn-primary)}
.ta-flow-step-count{flex:none;font-size:9.5px;line-height:1;
  color:var(--dsw-alias-state-done-primary);font-variant-numeric:tabular-nums}
/* 窄屏（§9.10）：只留「组名 · i/N · 状态字」；chips/轨道收进「展开详情」浮层 */
.ta-flow-bar[data-compact="true"] .ta-flow-bar-top{gap:6px}
.ta-flow-bar-pop{display:flex;flex-direction:column;gap:6px;min-width:0;padding-top:4px;
  border-top:1px dashed var(--dsw-alias-border-l1)}
/* 结束流程失败的行内三段式（与成员栏停止失败同款：pre-wrap 保留 summary + hint 两行） */
.ta-flow-bar-error{margin:0;font-size:10.5px;line-height:1.45;white-space:pre-wrap;
  color:var(--dsw-alias-state-error-primary)}
/* 结束折叠（§9.7）：一行「流程已结束（点击展开）」 */
.ta-flow-folded{display:flex;flex:none;margin:0 16px 8px;padding:6px 10px;box-sizing:border-box;
  border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-md, 12px);
  background:var(--dsw-alias-bg-layer-1)}
.ta-flow-folded-btn{display:inline-flex;align-items:center;gap:6px;min-height:22px;padding:0;
  border:none;background:transparent;font-family:inherit;font-size:11px;line-height:1.4;
  color:var(--dsw-alias-label-secondary);cursor:pointer;text-align:left}
.ta-flow-folded-btn:hover{color:var(--dsw-alias-label-primary)}
.ta-flow-folded-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.ta-flow-folded-text{min-width:0}
/* 坏图的「无闸门」徽标（不抢 .ta-badge 的既有色） */
.ta-badge.ta-flow-nogate{color:var(--dsw-alias-label-secondary);border-style:dashed}
/* 状态条按钮吃既有 .ta-btn 样式（mini 尺寸 + 危险色只在确认弹层里） */
.ta-flow-bar .ta-btn{flex:none}
/* M28-6 / §4：成员栏头部的房间级「重置团队」（M28-1 随 pipeline-bar 一起被删，这里按旧口径补回）。
   放在 flow-ui 段内（同一批里程碑的新 UI 规则一处收口，护栏自动覆盖：只用 token、无字面色、
   无主题分支、不建 --ta-* 色板）。margin-left:auto 把按钮推到右侧；失败/成功提示换行落在按钮
   下方（右对齐，不撑破 230px 栏宽）。提示用**独立类名**——不复用 .ta-memberbar-row-error 的
   规则体：那条是成员栏通用行内错误，另起同名覆盖会改写「首次出现」的护栏取样。 */
.ta-memberbar-reset{flex:none;display:flex;flex-direction:column;gap:2px;min-width:0;margin-left:auto}
.ta-memberbar-reset-error{margin:0;padding:0;font-size:10px;line-height:1.45;text-align:right;
  white-space:pre-wrap;word-break:break-word;color:var(--dsw-alias-state-error-primary)}
.ta-memberbar-reset-notice{margin:0;padding:0;font-size:10px;line-height:1.4;text-align:right;
  color:var(--dsw-alias-state-success-primary);word-break:break-word}
/* 减少动效：呼吸点关掉（与成员栏 running 徽标同口径） */
@media (prefers-reduced-motion: reduce){
  .ta-flow-bar[data-tone="waiting"] .ta-flow-dot{animation:none}
}
/* == /flow-ui == */


/* ---- M17：composer overlay 契约下的底部净空 ----
   根节点声明 data-conversation-composer-overlay 后，宿主把输入区改成绝对定位的浮层
   （ConversationRoot.module.css），消息流与成员栏都要自己让出 --dsh-composer-height
   （宿主 seat 观察器发布；缺省 152px 与 ChatView/Trajectory 同口径），否则最后几条
   消息/成员行会被浮层永久盖住。这两条放在样式表末尾：成员栏样式护栏测试按「首次出现」
   取基础规则，覆盖规则不能排在它前面。 */
.ta-chat[data-conversation-composer-overlay] .ta-chat-list{padding-bottom:calc(var(--dsh-composer-height, 152px) + 14px)}
.ta-chat[data-conversation-composer-overlay] .ta-memberbar:not([data-collapsed="true"]){padding-bottom:calc(var(--dsh-composer-height, 152px) + 8px)}

/* ---- M5 P2 可访问性：偏好减少动效时关掉 spinner 与 running 呼吸动画 ---- */
@media (prefers-reduced-motion: reduce){
  .ta-spinner{animation:none}
  .ta-memberbar-status[data-status="running"]{animation:none}
}
`;

/** 把插件样式作为 <style> 元素渲染；随组件卸载一起移除。 */
export function Styles(): React.ReactElement {
  return <style>{css}</style>;
}
