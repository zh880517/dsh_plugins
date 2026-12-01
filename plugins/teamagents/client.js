// 由 scripts/build-plugin.mjs 生成，勿手改。源码见 src/。
window.__ModuleLoader__.load({
  id: "@teamagents/dsh-plugin",
  factory(require) {
    var module = { exports: {} };
    var exports = module.exports;
    (function (module, exports, require) {
Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
//#region
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __copyProps = (to, from, except, desc) => {
	if (from && typeof from === "object" || typeof from === "function") for (var keys = __getOwnPropNames(from), i = 0, n = keys.length, key; i < n; i++) {
		key = keys[i];
		if (!__hasOwnProp.call(to, key) && key !== except) __defProp(to, key, {
			get: ((k) => from[k]).bind(null, key),
			enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable
		});
	}
	return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(isNodeMode || !mod || !mod.__esModule || !__hasOwnProp.call(mod, "default") ? __defProp(target, "default", {
	value: mod,
	enumerable: true
}) : target, mod));
//#endregion
let react = require("react");
react = __toESM(react, 1);
//#region
/**
* 导航行图标（stock-push StockPushGlyph 同款形态）。
* @param props - 宿主下发的图标尺寸与选中态；选中用品牌色，未选中用次级文字色。
*/
function TeamAgentsGlyph({ size = 18, active = false }) {
	return /* @__PURE__ */ react.createElement("svg", {
		width: size,
		height: size,
		viewBox: "0 0 24 24",
		fill: "none",
		stroke: "currentColor",
		strokeWidth: "1.7",
		strokeLinecap: "round",
		strokeLinejoin: "round",
		"aria-hidden": "true",
		style: {
			display: "block",
			color: active ? "var(--dsw-alias-brand-primary)" : "var(--dsw-alias-label-secondary)"
		}
	}, /* @__PURE__ */ react.createElement("circle", {
		cx: "9.2",
		cy: "8.6",
		r: "2.9"
	}), /* @__PURE__ */ react.createElement("path", { d: "M4.4 17.6c.7-3 2.7-4.6 4.8-4.6s4.1 1.6 4.8 4.6" }), /* @__PURE__ */ react.createElement("circle", {
		cx: "16.4",
		cy: "9.8",
		r: "2.4",
		opacity: "0.55"
	}), /* @__PURE__ */ react.createElement("path", {
		d: "M15.2 17.8c.4-2.4 1.8-3.7 3.6-3.7 1.2 0 2.2.6 2.9 1.7",
		opacity: "0.55"
	}), /* @__PURE__ */ react.createElement("path", {
		d: "M12.5 3.2h6.2a1.8 1.8 0 0 1 1.8 1.8v2.4a1.8 1.8 0 0 1-1.8 1.8h-1l-1.6 1.5V9.2h-3.6a1.8 1.8 0 0 1-1.8-1.8V5a1.8 1.8 0 0 1 1.8-1.8z",
		opacity: "0.8"
	}));
}
//#endregion
//#region
/** 插件在 Client locale 服务里的命名空间。 */
var NS = "teamagents";
var ZH = {
	"panel.label": "TeamAgents",
	"page.title": "TeamAgents · 角色与预分组",
	"page.subtitle": "角色是预定义的 Agent 人格，预分组是预先编好的阵容；新建会话时选一个预分组即组建群聊。这里只做配置，不影响已开启的房间。",
	"page.refresh": "刷新",
	"page.loading": "读取中…",
	"page.retry": "重试",
	"page.statLine": "角色 {roles} · 预分组 {teams} · schema v{version}",
	"page.unavailable.title": "TeamAgents 数据库暂不可用",
	"page.unavailable.hint": "稍后重试；若持续失败，检查数据目录权限或升级 TeamAgents 插件后重启 DSH。",
	"page.unavailable.reason": "诊断：{reason}",
	"nav.roles": "角色",
	"nav.teams": "预分组",
	"error.network": "连不上 TeamAgents 路由，请确认 DSH 正在运行。",
	"error.unrecognized": "返回体无法识别（HTTP {status}），请稍后重试。",
	"error.unknown": "操作失败，原因未知。",
	"roles.new": "新建角色",
	"roles.edit": "编辑角色",
	"roles.delete": "删除",
	"roles.empty.title": "还没有角色",
	"roles.empty.hint": "空库起步，没有预置数据。创建第一个角色：填写身份描述与职责提示词，保存后就能在预分组里编排它。",
	"roles.badge.enabled": "启用",
	"roles.badge.disabled": "已停用",
	"roles.model.followLead": "模型：跟随 Lead",
	"roles.model.line": "模型：{line}",
	"roles.sort": "排序 {sort}",
	"roles.delete.title": "删除角色「{name}」？",
	"roles.delete.body": "删除仅影响此后开启的会话；已开启的房间继续使用启用时的快照。该角色会同时被移出仍引用它的预分组。",
	"roles.delete.cancel": "取消",
	"roles.delete.confirm": "删除",
	"roles.deleted": "已删除「{name}」",
	"roles.deleted.removed": "已删除「{name}」，并被移出 {count} 个预分组",
	"teams.new": "新建预分组",
	"teams.edit": "编辑预分组",
	"teams.delete": "删除",
	"teams.empty.title": "还没有预分组",
	"teams.empty.hint": "预分组是预先编好的角色阵容：新建会话时选一个，该会话就成为 TeamAgents 群聊房间。",
	"teams.members": "{count} 名成员",
	"teams.noMembers": "未选成员",
	"teams.delete.title": "删除预分组「{name}」？",
	"teams.delete.body": "删除仅影响此后开启的会话；已开启的房间继续使用启用时的快照。",
	"teams.delete.cancel": "取消",
	"teams.delete.confirm": "删除",
	"teams.deleted": "已删除「{name}」",
	"form.name": "名称",
	"form.name.hint": "群里 @ 提及用的名字：不能含空格、全角空格、Tab、换行等空白字符。",
	"form.description": "身份描述",
	"form.description.hint": "一句话身份描述（名册与子代理名片展示）。",
	"form.prompt": "职责提示词",
	"form.prompt.hint": "角色章程：这个角色负责什么、按什么方式干活。",
	"form.provider": "模型提供方",
	"form.model": "模型",
	"form.effort": "推理强度",
	"form.color": "颜色",
	"form.sort": "排序",
	"form.sort.hint": "整数，数字越小越靠前（缺省 0）。",
	"form.enabled": "启用",
	"form.followLead": "跟随 Lead",
	"form.freePlaceholder": "留空 = 跟随 Lead",
	"form.freeNote": "模型目录为空：直接填写即可（留空 = 跟随 Lead）。",
	"form.save": "保存",
	"form.cancel": "取消",
	"form.saving": "保存中…",
	"form.nameError.required.summary": "角色名不能为空",
	"form.nameError.required.hint": "名称必须是非空字符串，例如「Reviewer」。",
	"form.nameError.whitespace.summary": "角色名含空白字符（空格/全角空格/Tab/换行等）",
	"form.nameError.whitespace.hint": "角色名用于群里 @ 提及，@ 解析按空白切段，含空白的名字无法被精确 @；请改用不含任何空白的名字（中英文、数字、连字符都可以）。",
	"form.sortError.summary": "排序值必须是整数",
	"form.sortError.hint": "sort 传整数（缺省 0），例如 10；小数或非数字会被拒绝。",
	"team.members.label": "成员角色（顺序即名册顺序）",
	"team.members.hint": "上移/下移调整顺序；提交时的顺序就是成员顺序（roleIds 有序）。",
	"team.members.empty": "尚未选择成员",
	"team.members.noneAvailable": "全部角色都已加入",
	"team.members.noRoles": "还没有可选角色：先在「角色」视图里创建。",
	"team.members.selectPlaceholder": "选择要加入的角色",
	"team.members.add": "添加",
	"team.members.up": "上移",
	"team.members.down": "下移",
	"team.members.remove": "移除",
	"team.nameError.required.summary": "分组名不能为空",
	"team.nameError.required.hint": "分组名必须是非空字符串（可以含空格、可以重名）。"
};
var EN = {
	"panel.label": "TeamAgents",
	"page.title": "TeamAgents · Roles & teams",
	"page.subtitle": "Roles are predefined agent personas and teams are prebuilt line-ups; pick a team when starting a conversation to turn it into a group chat. This page is configuration only and never touches open rooms.",
	"page.refresh": "Refresh",
	"page.loading": "Loading…",
	"page.retry": "Retry",
	"page.statLine": "{roles} roles · {teams} teams · schema v{version}",
	"page.unavailable.title": "TeamAgents database is unavailable",
	"page.unavailable.hint": "Try again later; if it keeps failing, check the data directory permissions or upgrade the TeamAgents plugin and restart DSH.",
	"page.unavailable.reason": "Diagnostics: {reason}",
	"nav.roles": "Roles",
	"nav.teams": "Teams",
	"error.network": "Cannot reach the TeamAgents route. Make sure DSH is running.",
	"error.unrecognized": "Unrecognized response body (HTTP {status}). Try again later.",
	"error.unknown": "The operation failed for an unknown reason.",
	"roles.new": "New role",
	"roles.edit": "Edit role",
	"roles.delete": "Delete",
	"roles.empty.title": "No roles yet",
	"roles.empty.hint": "The library starts empty on purpose. Create the first role: fill in the identity description and duty prompt, then compose it into teams.",
	"roles.badge.enabled": "Enabled",
	"roles.badge.disabled": "Disabled",
	"roles.model.followLead": "Model: follow Lead",
	"roles.model.line": "Model: {line}",
	"roles.sort": "Order {sort}",
	"roles.delete.title": "Delete role “{name}”?",
	"roles.delete.body": "Deletion only affects conversations started afterwards; open rooms keep the snapshot taken when they were enabled. The role is also removed from teams that still reference it.",
	"roles.delete.cancel": "Cancel",
	"roles.delete.confirm": "Delete",
	"roles.deleted": "Deleted “{name}”",
	"roles.deleted.removed": "Deleted “{name}”; removed from {count} team(s)",
	"teams.new": "New team",
	"teams.edit": "Edit team",
	"teams.delete": "Delete",
	"teams.empty.title": "No teams yet",
	"teams.empty.hint": "A team is a prebuilt role line-up: pick one when starting a conversation and it becomes a TeamAgents group chat room.",
	"teams.members": "{count} member(s)",
	"teams.noMembers": "No members",
	"teams.delete.title": "Delete team “{name}”?",
	"teams.delete.body": "Deletion only affects conversations started afterwards; open rooms keep their snapshot.",
	"teams.delete.cancel": "Cancel",
	"teams.delete.confirm": "Delete",
	"teams.deleted": "Deleted “{name}”",
	"form.name": "Name",
	"form.name.hint": "The name used to @-mention in group chat: no spaces, full-width spaces, tabs or line breaks.",
	"form.description": "Identity description",
	"form.description.hint": "One-line identity (shown in rosters and subagent cards).",
	"form.prompt": "Duty prompt",
	"form.prompt.hint": "The role charter: what this role is responsible for and how it works.",
	"form.provider": "Model provider",
	"form.model": "Model",
	"form.effort": "Reasoning effort",
	"form.color": "Color",
	"form.sort": "Order",
	"form.sort.hint": "Integer; smaller sorts first (default 0).",
	"form.enabled": "Enabled",
	"form.followLead": "Follow Lead",
	"form.freePlaceholder": "Empty = follow Lead",
	"form.freeNote": "The model catalog is empty: type values directly (empty = follow Lead).",
	"form.save": "Save",
	"form.cancel": "Cancel",
	"form.saving": "Saving…",
	"form.nameError.required.summary": "Role name cannot be empty",
	"form.nameError.required.hint": "The name must be a non-empty string, for example “Reviewer”.",
	"form.nameError.whitespace.summary": "Role name contains whitespace (space / full-width space / tab / line break)",
	"form.nameError.whitespace.hint": "Role names are @-mentioned in group chat and @ parsing splits on whitespace, so a name with whitespace cannot be mentioned precisely; use a name without any whitespace (letters, digits and hyphens are all fine).",
	"form.sortError.summary": "Order value must be an integer",
	"form.sortError.hint": "Pass an integer for sort (default 0), for example 10; decimals and non-numbers are rejected.",
	"team.members.label": "Member roles (order = roster order)",
	"team.members.hint": "Move up/down to reorder; the submitted order is the member order (roleIds are ordered).",
	"team.members.empty": "No members selected yet",
	"team.members.noneAvailable": "All roles have joined",
	"team.members.noRoles": "No roles available yet: create one in the “Roles” view first.",
	"team.members.selectPlaceholder": "Pick a role to join",
	"team.members.add": "Add",
	"team.members.up": "Move up",
	"team.members.down": "Move down",
	"team.members.remove": "Remove",
	"team.nameError.required.summary": "Team name cannot be empty",
	"team.nameError.required.hint": "The team name must be a non-empty string (spaces and duplicates are allowed)."
};
/** `{name}` 占位符插值（宿主 t 未插值/回退字典时兜底） */
function interpolate(text, params) {
	if (params === void 0) return text;
	return text.replace(/\{([a-zA-Z][a-zA-Z0-9_]*)\}/g, (whole, key) => {
		const value = params[key];
		return value === void 0 ? whole : String(value);
	});
}
/**
* 把字典注册到客户端 locale 服务；返回释放函数（重复注册的标签直接跳过）。
* zh-CN / zh-Hans 是 zh 的别名（同字典，aiworkflow/kinemesh 形态）。
*/
function registerTexts(ctx) {
	const disposers = [];
	const packs = [
		["en", EN],
		["zh", ZH],
		["zh-CN", ZH],
		["zh-Hans", ZH]
	];
	for (const [locale, dict] of packs) try {
		const dispose = ctx.locale.register(NS, locale, dict);
		if (typeof dispose === "function") disposers.push(dispose);
	} catch {}
	return () => {
		for (const dispose of disposers) try {
			dispose();
		} catch {}
	};
}
/** 包一层：缺键回退中文 + 占位符插值（locale 服务不可用时直接用中文） */
function wrapRaw(raw) {
	if (typeof raw !== "function") return (key, params) => interpolate(ZH[key] ?? key, params);
	return (key, params) => {
		const value = raw(key, params);
		if (value === void 0 || typeof value !== "string") return interpolate(ZH[key] ?? key, params);
		if (value === key) return interpolate(ZH[key] ?? key, params);
		return interpolate(value, params);
	};
}
/** 绑定命名空间翻译（apply 时取一次；语言切换由宿主槽位重渲染生效） */
function bindTranslate(ctx) {
	const raw = ctx.locale?.bind?.(NS);
	return wrapRaw(typeof raw === "function" ? raw : void 0);
}
/**
* 包一层槽位 props 下发的 t（stock-push 的 translateOf 同款取法）：
* props.t 不是函数或缺键时回退本插件字典，保证离线也有完整文案。
*/
function translateOf(props) {
	const raw = props["t"];
	return wrapRaw(typeof raw === "function" ? raw : void 0);
}
//#endregion
//#region
var css = `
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
function Styles() {
	return /* @__PURE__ */ react.createElement("style", null, css);
}
//#endregion
//#region
/** 角色头像/气泡颜色 token allowlist（值即主题静态色族名） */
var ROLE_COLORS = [
	"blue",
	"violet",
	"green",
	"amber",
	"red",
	"deepseek"
];
/** Host REST 路由前缀（不以 `/` 结尾，宿主按前缀路由匹配）；Client fetch 也用它拼路径 */
var ROUTE_PREFIX = "/teamagents";
/** 颜色 token 是否在 allowlist 内 */
function isRoleColor(value) {
	return ROLE_COLORS.includes(value);
}
//#endregion
//#region
var NO_TRIPLE = {
	summary: null,
	hint: null,
	state: null
};
/**
* 统一错误形状：status = 0 表示网络层失败（连不上路由）；triple 全 null 表示
* 没拿到契约三段式（网络失败 / 非 JSON / 形状不对），展示层按 kind 回退 locale 文案。
*/
var TaHttpError = class extends Error {
	status;
	triple;
	constructor(status, triple) {
		super(triple.summary ?? `HTTP ${status}`);
		this.status = status;
		this.triple = triple;
	}
};
/**
* 契约错误体 → 三段式：`{ error: { summary, hint, state } }` 三项都必须是非空字符串才采信；
* 任何缺项/类型不对/非对象都返回 null（宁可回退文案，不渲染半截结构）。
*/
function parseErrorTriple(body) {
	if (body === null || typeof body !== "object") return null;
	const error = body.error;
	if (error === null || typeof error !== "object") return null;
	const { summary, hint, state } = error;
	if (typeof summary !== "string" || summary === "") return null;
	if (typeof hint !== "string" || typeof state !== "string") return null;
	return {
		summary,
		hint,
		state
	};
}
/** 数据端点解析：http(s) 同源相对路径；file:// 壳走 transport 报出的 HTTP 源（照 aiworkflow） */
function resolveEndpoint(relativePath) {
	const protocol = globalThis.location?.protocol;
	if (protocol === "http:" || protocol === "https:") return new URL(relativePath, document.baseURI);
	const raw = globalThis.__DSH_TRANSPORT__?.streamBaseUrl;
	if (typeof raw === "string" && raw !== "") try {
		const base = new URL(raw);
		if (base.protocol === "ws:") base.protocol = "http:";
		else if (base.protocol === "wss:") base.protocol = "https:";
		if (base.protocol === "http:" || base.protocol === "https:") return new URL(relativePath, base);
	} catch {}
	return new URL(relativePath, document.baseURI);
}
/** 相对路径 → 绝对 URL 字符串（拼 /teamagents 前缀；调用方只给后缀） */
function taUrl(suffix) {
	return resolveEndpoint(`${ROUTE_PREFIX}${suffix}`).toString();
}
/**
* JSON REST 客户端：2xx → 解析后的 JSON；其余一律抛 TaHttpError。
* @param suffix - 路由后缀（不含 /teamagents 前缀），如 '/roles'、'/roles/role-x'
* @param init - method 缺省 GET；body 为可 JSON 化对象（undefined 时不发请求体）
*/
async function taJson(suffix, init) {
	const method = init?.method ?? "GET";
	let response;
	try {
		response = await fetch(taUrl(suffix), {
			method,
			headers: {
				accept: "application/json",
				...init?.body === void 0 ? {} : { "content-type": "application/json" }
			},
			cache: "no-store",
			...init?.body === void 0 ? {} : { body: JSON.stringify(init.body) }
		});
	} catch {
		throw new TaHttpError(0, NO_TRIPLE);
	}
	const text = await response.text().catch(() => "");
	let data = null;
	if (text.trim() !== "") try {
		data = JSON.parse(text);
	} catch {
		data = null;
	}
	if (!response.ok) throw new TaHttpError(response.status, parseErrorTriple(data) ?? NO_TRIPLE);
	return data;
}
//#endregion
//#region
/**
* 角色名同步校验（禁空白矩阵，与服务端 readRoleName 同口径）：
* '' → required；`/\s/` 命中（空格/全角空格/Tab/换行等）→ whitespace；其余通过。
*/
function validateRoleName(name) {
	if (name === "") return "required";
	if (/\s/.test(name)) return "whitespace";
	return null;
}
/** 分组名校验：trim 后非空即可（分组名允许内部空白与重名，不参与 @ 解析） */
function validateTeamName(name) {
	return name.trim() === "" ? "required" : null;
}
/**
* 排序输入收敛：文本 → 整数；空/纯空白按缺省 0；非整数（小数/字母等）返回 null
* （表单据此显示整数错误，提示与服务端同口径）。
*/
function parseSortInput(raw) {
	const trimmed = raw.trim();
	if (trimmed === "") return 0;
	if (!/^-?\d+$/.test(trimmed)) return null;
	return Number(trimmed);
}
/**
* 上移/下移：把 index 位置的角色与相邻位置交换；越界（首行上移 / 末行下移）原样返回
* （调用方按钮置灰，函数本身仍保持安全）。返回新数组，不改入参。
*/
function moveMember(roleIds, index, direction) {
	if (index < 0 || index >= roleIds.length) return [...roleIds];
	const target = index + direction;
	if (target < 0 || target >= roleIds.length) return [...roleIds];
	const next = [...roleIds];
	const moved = next[index];
	next[index] = next[target];
	next[target] = moved;
	return next;
}
/** 还没进分组的角色（添加下拉的数据源；保持 roles 的 sort 顺序） */
function selectableRoles(roles, selectedIds) {
	const selected = new Set(selectedIds);
	return roles.filter((role) => !selected.has(role.id));
}
/** 目录为空（llm 服务不在/枚举失败）：provider/model/effort 三项降级为自由文本输入 */
function catalogEmpty(models) {
	return models.length === 0;
}
/**
* provider 选项：空串（跟随 Lead）打头 + 目录里出现过的 provider（按目录顺序去重）
* + 当前值不在目录时补一项（防编辑已有角色时被静默重置）。
*/
function providerOptions(models, current) {
	const options = [""];
	for (const entry of models) if (!options.includes(entry.provider)) options.push(entry.provider);
	if (current !== "" && !options.includes(current)) options.push(current);
	return options;
}
/** model 选项：跟随 Lead + 该 provider 下的模型；provider 为空串（跟随）时只剩跟随一项 */
function modelOptionsFor(models, provider, current) {
	const options = [""];
	if (provider !== "") {
		for (const entry of models) if (entry.provider === provider && !options.includes(entry.model)) options.push(entry.model);
	}
	if (current !== "" && !options.includes(current)) options.push(current);
	return options;
}
/** 推理强度选项：跟随 Lead + 该 provider/model 的档位；模型为空串（跟随）时只剩跟随一项 */
function effortOptionsFor(models, provider, model, current) {
	const options = [""];
	const entry = models.find((candidate) => candidate.provider === provider && candidate.model === model);
	if (entry !== void 0) {
		for (const effort of entry.reasoningEfforts) if (!options.includes(effort)) options.push(effort);
	}
	if (current !== "" && !options.includes(current)) options.push(current);
	return options;
}
var EMPTY_TRIPLE = {
	summary: "",
	hint: "",
	state: ""
};
/** 把任意抛出的错误折叠成展示模型（渲染层据此选三段式原文或 locale 兜底文案） */
function classifyTaError(error) {
	if (error instanceof TaHttpError) {
		if (error.triple.summary !== null) return {
			kind: "triple",
			summary: error.triple.summary,
			hint: error.triple.hint ?? "",
			state: error.triple.state ?? "",
			status: error.status
		};
		if (error.status === 0) return {
			kind: "network",
			...EMPTY_TRIPLE,
			summary: "",
			status: 0
		};
		return {
			kind: "unrecognized",
			...EMPTY_TRIPLE,
			summary: `HTTP ${error.status}`,
			status: error.status
		};
	}
	return {
		kind: "unknown",
		...EMPTY_TRIPLE,
		summary: error instanceof Error ? error.message : String(error),
		status: -1
	};
}
/** 角色卡上的模型行：provider/model 全空 = 跟随 Lead；否则拼「provider · model」（只拼非空段） */
function roleModelLine(role) {
	const provider = role.provider.trim();
	const model = role.model.trim();
	if (provider === "" && model === "") return {
		follow: true,
		line: ""
	};
	return {
		follow: false,
		line: [provider, model].filter((part) => part !== "").join(" · ")
	};
}
/** 分组成员展示：按 team_members 的 sort 升序取 roleId（服务端已排序，这里防御式再排一次） */
function teamMemberIds(team) {
	return [...team.roles].sort((left, right) => left.sort - right.sort).map((entry) => entry.roleId);
}
/** 角色名问题 → 三段式前两段文案（key 前缀 form.nameError.<rule>） */
function roleNameIssueText(issue, t) {
	return {
		summary: t(`form.nameError.${issue}.summary`),
		hint: t(`form.nameError.${issue}.hint`)
	};
}
/** 分组名问题 → 三段式前两段文案 */
function teamNameIssueText(issue, t) {
	return {
		summary: t("team.nameError.required.summary"),
		hint: t("team.nameError.required.hint")
	};
}
/** 排序值问题 → 三段式前两段文案 */
function sortIssueText(t) {
	return {
		summary: t("form.sortError.summary"),
		hint: t("form.sortError.hint")
	};
}
//#endregion
//#region
/** 角色色点：色族走 CSS 变量映射（styles.tsx 的 [data-color] 表）；未知 token 退中性色 */
function ColorDot({ color, title }) {
	const known = isRoleColor(color) ? color : "";
	if (title === void 0) return /* @__PURE__ */ react.createElement("span", {
		className: "ta-dot",
		"data-color": known,
		"aria-hidden": "true"
	});
	return /* @__PURE__ */ react.createElement("span", {
		className: "ta-dot",
		"data-color": known,
		title
	});
}
/**
* 三段式错误横幅：triple → 服务端「错在哪 + 正确姿势 + 当前状态」原文逐行展示；
* network / unrecognized / unknown → locale 兜底文案（+ HTTP 状态行）。绝不弹原始 JSON。
*/
function ErrorBanner({ view, t }) {
	let summary = "";
	let detail = "";
	if (view.kind === "triple") {
		summary = view.summary;
		detail = [view.hint, view.state].filter((line) => line !== "").join("\n");
	} else if (view.kind === "network") summary = t("error.network");
	else if (view.kind === "unrecognized") summary = t("error.unrecognized", { status: view.status });
	else {
		summary = t("error.unknown");
		detail = view.summary;
	}
	return /* @__PURE__ */ react.createElement("div", {
		className: "ta-error",
		role: "alert"
	}, /* @__PURE__ */ react.createElement("p", { className: "ta-error-summary" }, summary), detail !== "" && /* @__PURE__ */ react.createElement("p", { className: "ta-error-detail" }, detail));
}
/** 一次性操作结果行（删除成功等；成功色，几秒后由调用方清除或一直留到下次操作） */
function NoticeLine({ text }) {
	return /* @__PURE__ */ react.createElement("div", {
		className: "ta-notice",
		role: "status"
	}, text);
}
/**
* 确认对话框：遮罩 + 卡片 + 取消/确认。确认按钮可置 busy（删除请求在飞时防双击）。
* 点击遮罩或取消即退出；Esc 键盘管理不在 M1 范围（打磨阶段再说）。
*/
function ConfirmDialog(props) {
	return /* @__PURE__ */ react.createElement("div", {
		className: "ta-dialog-mask",
		onClick: props.busy === true ? void 0 : props.onCancel
	}, /* @__PURE__ */ react.createElement("div", {
		className: "ta-dialog",
		role: "alertdialog",
		"aria-modal": "true",
		"aria-label": props.title,
		onClick: (event) => {
			event.stopPropagation();
		}
	}, /* @__PURE__ */ react.createElement("h3", { className: "ta-dialog-title" }, props.title), /* @__PURE__ */ react.createElement("p", { className: "ta-dialog-body" }, props.body), /* @__PURE__ */ react.createElement("div", { className: "ta-dialog-actions" }, /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-btn",
		onClick: props.onCancel,
		disabled: props.busy === true
	}, props.cancelLabel), /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-btn ta-btn-danger",
		onClick: props.onConfirm,
		disabled: props.busy === true
	}, props.confirmLabel))));
}
/** 空态：标题 + 引导文案 +（可选）主行动按钮 */
function EmptyState(props) {
	return /* @__PURE__ */ react.createElement("div", { className: "ta-empty" }, /* @__PURE__ */ react.createElement("p", { className: "ta-empty-title" }, props.title), /* @__PURE__ */ react.createElement("p", { className: "ta-empty-hint" }, props.hint), props.actionLabel !== void 0 && props.onAction !== void 0 && /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-btn ta-btn-primary",
		onClick: props.onAction
	}, props.actionLabel));
}
/** 加载态：转圈 + 一行文字（页面首载 / 刷新在飞时） */
function LoadingState({ text }) {
	return /* @__PURE__ */ react.createElement("div", {
		className: "ta-loading",
		role: "status"
	}, /* @__PURE__ */ react.createElement("span", {
		className: "ta-spinner",
		"aria-hidden": "true"
	}), /* @__PURE__ */ react.createElement("span", null, text));
}
//#endregion
//#region
/** 角色表单（新建/编辑复用）：同步禁空白校验 + 模型三项下拉（目录空时降级自由文本） */
function RoleForm(props) {
	const { t, initial } = props;
	const [name, setName] = react.useState(initial?.name ?? "");
	const [description, setDescription] = react.useState(initial?.description ?? "");
	const [prompt, setPrompt] = react.useState(initial?.prompt ?? "");
	const [provider, setProvider] = react.useState(initial?.provider ?? "");
	const [model, setModel] = react.useState(initial?.model ?? "");
	const [reasoningEffort, setReasoningEffort] = react.useState(initial?.reasoningEffort ?? "");
	const [color, setColor] = react.useState(initial?.color ?? "blue");
	const [sortText, setSortText] = react.useState(String(initial?.sort ?? 0));
	const [enabled, setEnabled] = react.useState(initial?.enabled ?? true);
	/** 首次提交后才显示内联校验错误（输入过程中不打扰） */
	const [attempted, setAttempted] = react.useState(false);
	const [busy, setBusy] = react.useState(false);
	const nameIssue = validateRoleName(name);
	const nameError = attempted && nameIssue !== null ? roleNameIssueText(nameIssue, t) : null;
	const sortValue = parseSortInput(sortText);
	const sortError = attempted && sortValue === null ? sortIssueText(t) : null;
	const freeText = catalogEmpty(props.models);
	const providerChoices = providerOptions(props.models, provider);
	const modelChoices = modelOptionsFor(props.models, provider, model);
	const effortChoices = effortOptionsFor(props.models, provider, model, reasoningEffort);
	const submit = async (event) => {
		event.preventDefault();
		setAttempted(true);
		if (nameIssue !== null || sortValue === null) return;
		setBusy(true);
		try {
			if (!await props.onSubmit({
				name,
				description,
				prompt,
				provider: provider.trim(),
				model: model.trim(),
				reasoningEffort: reasoningEffort.trim(),
				color,
				sort: sortValue,
				enabled
			})) setBusy(false);
		} catch {
			setBusy(false);
		}
	};
	return /* @__PURE__ */ react.createElement("form", {
		className: "ta-form",
		onSubmit: (event) => void submit(event),
		"aria-label": initial === null || initial === void 0 ? t("roles.new") : t("roles.edit")
	}, /* @__PURE__ */ react.createElement("h3", { className: "ta-form-title" }, initial === null || initial === void 0 ? t("roles.new") : t("roles.edit")), /* @__PURE__ */ react.createElement("label", { className: "ta-field" }, /* @__PURE__ */ react.createElement("span", { className: "ta-field-label" }, t("form.name"), " *"), /* @__PURE__ */ react.createElement("input", {
		className: "ta-input",
		value: name,
		onChange: (event) => setName(event.target.value),
		disabled: busy,
		autoComplete: "off",
		maxLength: 64
	}), /* @__PURE__ */ react.createElement("span", { className: "ta-field-hint" }, t("form.name.hint")), nameError !== null && /* @__PURE__ */ react.createElement("span", {
		className: "ta-field-error",
		role: "alert"
	}, /* @__PURE__ */ react.createElement("span", { className: "ta-field-error-summary" }, nameError.summary), /* @__PURE__ */ react.createElement("span", { className: "ta-field-error-hint" }, nameError.hint))), /* @__PURE__ */ react.createElement("label", { className: "ta-field" }, /* @__PURE__ */ react.createElement("span", { className: "ta-field-label" }, t("form.description")), /* @__PURE__ */ react.createElement("input", {
		className: "ta-input",
		value: description,
		onChange: (event) => setDescription(event.target.value),
		disabled: busy,
		maxLength: 200
	}), /* @__PURE__ */ react.createElement("span", { className: "ta-field-hint" }, t("form.description.hint"))), /* @__PURE__ */ react.createElement("label", { className: "ta-field ta-field-wide" }, /* @__PURE__ */ react.createElement("span", { className: "ta-field-label" }, t("form.prompt")), /* @__PURE__ */ react.createElement("textarea", {
		className: "ta-input ta-textarea",
		value: prompt,
		onChange: (event) => setPrompt(event.target.value),
		disabled: busy,
		rows: 4
	}), /* @__PURE__ */ react.createElement("span", { className: "ta-field-hint" }, t("form.prompt.hint"))), freeText ? /* @__PURE__ */ react.createElement(react.Fragment, null, /* @__PURE__ */ react.createElement("p", { className: "ta-form-note" }, t("form.freeNote")), /* @__PURE__ */ react.createElement("label", { className: "ta-field" }, /* @__PURE__ */ react.createElement("span", { className: "ta-field-label" }, t("form.provider")), /* @__PURE__ */ react.createElement("input", {
		className: "ta-input",
		value: provider,
		placeholder: t("form.freePlaceholder"),
		onChange: (event) => setProvider(event.target.value),
		disabled: busy,
		autoComplete: "off"
	})), /* @__PURE__ */ react.createElement("label", { className: "ta-field" }, /* @__PURE__ */ react.createElement("span", { className: "ta-field-label" }, t("form.model")), /* @__PURE__ */ react.createElement("input", {
		className: "ta-input",
		value: model,
		placeholder: t("form.freePlaceholder"),
		onChange: (event) => setModel(event.target.value),
		disabled: busy,
		autoComplete: "off"
	})), /* @__PURE__ */ react.createElement("label", { className: "ta-field" }, /* @__PURE__ */ react.createElement("span", { className: "ta-field-label" }, t("form.effort")), /* @__PURE__ */ react.createElement("input", {
		className: "ta-input",
		value: reasoningEffort,
		placeholder: t("form.freePlaceholder"),
		onChange: (event) => setReasoningEffort(event.target.value),
		disabled: busy,
		autoComplete: "off"
	}))) : /* @__PURE__ */ react.createElement(react.Fragment, null, /* @__PURE__ */ react.createElement("label", { className: "ta-field" }, /* @__PURE__ */ react.createElement("span", { className: "ta-field-label" }, t("form.provider")), /* @__PURE__ */ react.createElement("select", {
		className: "ta-select",
		value: provider,
		onChange: (event) => {
			const next = event.target.value;
			setProvider(next);
			if (next === "") {
				setModel("");
				setReasoningEffort("");
			}
		},
		disabled: busy
	}, providerChoices.map((value) => /* @__PURE__ */ react.createElement("option", {
		key: value,
		value
	}, value === "" ? t("form.followLead") : value)))), /* @__PURE__ */ react.createElement("label", { className: "ta-field" }, /* @__PURE__ */ react.createElement("span", { className: "ta-field-label" }, t("form.model")), /* @__PURE__ */ react.createElement("select", {
		className: "ta-select",
		value: model,
		onChange: (event) => {
			const next = event.target.value;
			setModel(next);
			if (next === "") setReasoningEffort("");
		},
		disabled: busy || provider === ""
	}, modelChoices.map((value) => /* @__PURE__ */ react.createElement("option", {
		key: value,
		value
	}, value === "" ? t("form.followLead") : value)))), /* @__PURE__ */ react.createElement("label", { className: "ta-field" }, /* @__PURE__ */ react.createElement("span", { className: "ta-field-label" }, t("form.effort")), /* @__PURE__ */ react.createElement("select", {
		className: "ta-select",
		value: reasoningEffort,
		onChange: (event) => setReasoningEffort(event.target.value),
		disabled: busy || model === ""
	}, effortChoices.map((value) => /* @__PURE__ */ react.createElement("option", {
		key: value,
		value
	}, value === "" ? t("form.followLead") : value))))), /* @__PURE__ */ react.createElement("div", { className: "ta-field" }, /* @__PURE__ */ react.createElement("span", { className: "ta-field-label" }, t("form.color")), /* @__PURE__ */ react.createElement("div", {
		className: "ta-swatches",
		role: "radiogroup",
		"aria-label": t("form.color")
	}, ROLE_COLORS.map((token) => /* @__PURE__ */ react.createElement("label", {
		key: token,
		className: "ta-swatch",
		title: token
	}, /* @__PURE__ */ react.createElement("input", {
		type: "radio",
		name: "ta-role-color",
		value: token,
		checked: color === token,
		onChange: () => setColor(token),
		disabled: busy
	}), /* @__PURE__ */ react.createElement("span", {
		className: "ta-swatch-dot",
		"data-color": token,
		"aria-hidden": "true"
	}))))), /* @__PURE__ */ react.createElement("div", { className: "ta-form-row" }, /* @__PURE__ */ react.createElement("label", { className: "ta-field" }, /* @__PURE__ */ react.createElement("span", { className: "ta-field-label" }, t("form.sort")), /* @__PURE__ */ react.createElement("input", {
		className: "ta-input ta-input-num",
		value: sortText,
		onChange: (event) => setSortText(event.target.value),
		disabled: busy,
		inputMode: "numeric",
		autoComplete: "off"
	}), /* @__PURE__ */ react.createElement("span", { className: "ta-field-hint" }, t("form.sort.hint")), sortError !== null && /* @__PURE__ */ react.createElement("span", {
		className: "ta-field-error",
		role: "alert"
	}, /* @__PURE__ */ react.createElement("span", { className: "ta-field-error-summary" }, sortError.summary), /* @__PURE__ */ react.createElement("span", { className: "ta-field-error-hint" }, sortError.hint))), /* @__PURE__ */ react.createElement("label", { className: "ta-switch" }, /* @__PURE__ */ react.createElement("input", {
		type: "checkbox",
		checked: enabled,
		onChange: (event) => setEnabled(event.target.checked),
		disabled: busy
	}), /* @__PURE__ */ react.createElement("span", null, t("form.enabled")))), /* @__PURE__ */ react.createElement("div", { className: "ta-form-actions" }, /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-btn",
		onClick: props.onCancel,
		disabled: busy
	}, t("form.cancel")), /* @__PURE__ */ react.createElement("button", {
		type: "submit",
		className: "ta-btn ta-btn-primary",
		disabled: busy
	}, busy ? t("form.saving") : t("form.save"))));
}
/** 角色视图（列卡片 + 表单 + 删除确认） */
function RolesView(props) {
	const { t, api } = props;
	/** null = 列表态；{ role: null } = 新建；{ role: Role } = 编辑 */
	const [editing, setEditing] = react.useState(null);
	const [deleting, setDeleting] = react.useState(null);
	const [deleteBusy, setDeleteBusy] = react.useState(false);
	const [error, setError] = react.useState(null);
	const [notice, setNotice] = react.useState(null);
	const closeForm = () => {
		setEditing(null);
		setError(null);
	};
	const submitRole = async (draft) => {
		setNotice(null);
		setError(null);
		const result = editing?.role == null ? await api.createRole(draft) : await api.updateRole(editing.role.id, draft);
		if (result.ok) {
			setEditing(null);
			return true;
		}
		setError(result.error);
		return false;
	};
	const confirmDelete = async () => {
		if (deleting === null) return;
		setDeleteBusy(true);
		setError(null);
		const result = await api.deleteRole(deleting.id);
		setDeleteBusy(false);
		if (result.ok) {
			setNotice(result.removedFromTeams > 0 ? t("roles.deleted.removed", {
				name: deleting.name,
				count: result.removedFromTeams
			}) : t("roles.deleted", { name: deleting.name }));
			setDeleting(null);
			return;
		}
		setError(result.error);
	};
	return /* @__PURE__ */ react.createElement("div", { className: "ta-view" }, /* @__PURE__ */ react.createElement("div", { className: "ta-view-head" }, /* @__PURE__ */ react.createElement("span", { className: "ta-view-title" }, t("nav.roles")), /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-btn ta-btn-primary",
		onClick: () => {
			setNotice(null);
			setError(null);
			setEditing({ role: null });
		}
	}, t("roles.new"))), error !== null && /* @__PURE__ */ react.createElement(ErrorBanner, {
		view: classifyTaError(error),
		t
	}), notice !== null && /* @__PURE__ */ react.createElement(NoticeLine, { text: notice }), editing !== null && /* @__PURE__ */ react.createElement(RoleForm, {
		key: editing.role?.id ?? "new",
		t,
		models: props.models,
		initial: editing.role,
		onSubmit: submitRole,
		onCancel: closeForm
	}), props.roles.length === 0 && editing === null ? /* @__PURE__ */ react.createElement(EmptyState, {
		title: t("roles.empty.title"),
		hint: t("roles.empty.hint"),
		actionLabel: t("roles.new"),
		onAction: () => setEditing({ role: null })
	}) : /* @__PURE__ */ react.createElement("ul", { className: "ta-cards" }, props.roles.map((role) => /* @__PURE__ */ react.createElement("li", {
		key: role.id,
		className: "ta-card",
		"data-enabled": role.enabled ? "true" : "false"
	}, /* @__PURE__ */ react.createElement("div", { className: "ta-card-head" }, /* @__PURE__ */ react.createElement(ColorDot, { color: role.color }), /* @__PURE__ */ react.createElement("span", { className: "ta-card-name" }, role.name), /* @__PURE__ */ react.createElement("span", {
		className: "ta-badge",
		"data-kind": role.enabled ? "enabled" : "disabled"
	}, role.enabled ? t("roles.badge.enabled") : t("roles.badge.disabled")), /* @__PURE__ */ react.createElement("span", { className: "ta-card-sort" }, t("roles.sort", { sort: role.sort })), /* @__PURE__ */ react.createElement("span", { className: "ta-card-actions" }, /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-btn",
		onClick: () => {
			setNotice(null);
			setError(null);
			setEditing({ role });
		}
	}, t("roles.edit")), /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-btn ta-btn-ghost-danger",
		onClick: () => {
			setNotice(null);
			setError(null);
			setDeleting(role);
		}
	}, t("roles.delete")))), role.description !== "" && /* @__PURE__ */ react.createElement("p", { className: "ta-card-desc" }, role.description), /* @__PURE__ */ react.createElement("p", { className: "ta-card-model" }, roleModelBadgeText(role, t))))), deleting !== null && /* @__PURE__ */ react.createElement(ConfirmDialog, {
		title: t("roles.delete.title", { name: deleting.name }),
		body: t("roles.delete.body"),
		confirmLabel: t("roles.delete.confirm"),
		cancelLabel: t("roles.delete.cancel"),
		busy: deleteBusy,
		onConfirm: () => void confirmDelete(),
		onCancel: () => {
			if (deleteBusy) return;
			setDeleting(null);
		}
	}));
}
/** 卡片模型行文案：跟随 Lead 或「provider · model」（logic.roleModelLine 的渲染包装） */
function roleModelBadgeText(role, t) {
	const line = roleModelLine(role);
	return line.follow ? t("roles.model.followLead") : t("roles.model.line", { line: line.line });
}
//#endregion
//#region
/** 预分组表单（新建/编辑复用）：名称必填、描述、成员角色有序多选 */
function TeamForm(props) {
	const { t, initial } = props;
	const [name, setName] = react.useState(initial?.name ?? "");
	const [description, setDescription] = react.useState(initial?.description ?? "");
	const [memberIds, setMemberIds] = react.useState(initial === null || initial === void 0 ? [] : teamMemberIds(initial));
	const [pendingAdd, setPendingAdd] = react.useState("");
	/** 首次提交后才显示内联校验错误 */
	const [attempted, setAttempted] = react.useState(false);
	const [busy, setBusy] = react.useState(false);
	const nameIssue = validateTeamName(name);
	const nameError = attempted && nameIssue !== null ? teamNameIssueText(nameIssue, t) : null;
	const candidates = selectableRoles(props.roles, memberIds);
	const roleById = react.useMemo(() => new Map(props.roles.map((role) => [role.id, role])), [props.roles]);
	const addPending = () => {
		if (pendingAdd === "" || memberIds.includes(pendingAdd)) return;
		setMemberIds([...memberIds, pendingAdd]);
		setPendingAdd("");
	};
	const submit = async (event) => {
		event.preventDefault();
		setAttempted(true);
		if (nameIssue !== null) return;
		setBusy(true);
		try {
			if (!await props.onSubmit({
				name,
				description,
				roleIds: memberIds
			})) setBusy(false);
		} catch {
			setBusy(false);
		}
	};
	return /* @__PURE__ */ react.createElement("form", {
		className: "ta-form",
		onSubmit: (event) => void submit(event),
		"aria-label": initial === null || initial === void 0 ? t("teams.new") : t("teams.edit")
	}, /* @__PURE__ */ react.createElement("h3", { className: "ta-form-title" }, initial === null || initial === void 0 ? t("teams.new") : t("teams.edit")), /* @__PURE__ */ react.createElement("label", { className: "ta-field" }, /* @__PURE__ */ react.createElement("span", { className: "ta-field-label" }, t("form.name"), " *"), /* @__PURE__ */ react.createElement("input", {
		className: "ta-input",
		value: name,
		onChange: (event) => setName(event.target.value),
		disabled: busy,
		autoComplete: "off",
		maxLength: 64
	}), nameError !== null && /* @__PURE__ */ react.createElement("span", {
		className: "ta-field-error",
		role: "alert"
	}, /* @__PURE__ */ react.createElement("span", { className: "ta-field-error-summary" }, nameError.summary), /* @__PURE__ */ react.createElement("span", { className: "ta-field-error-hint" }, nameError.hint))), /* @__PURE__ */ react.createElement("label", { className: "ta-field" }, /* @__PURE__ */ react.createElement("span", { className: "ta-field-label" }, t("form.description")), /* @__PURE__ */ react.createElement("input", {
		className: "ta-input",
		value: description,
		onChange: (event) => setDescription(event.target.value),
		disabled: busy,
		maxLength: 200
	})), /* @__PURE__ */ react.createElement("div", { className: "ta-field ta-field-wide" }, /* @__PURE__ */ react.createElement("span", { className: "ta-field-label" }, t("team.members.label")), /* @__PURE__ */ react.createElement("span", { className: "ta-field-hint" }, t("team.members.hint")), memberIds.length === 0 ? /* @__PURE__ */ react.createElement("p", { className: "ta-form-note" }, t("team.members.empty")) : /* @__PURE__ */ react.createElement("ul", { className: "ta-members" }, memberIds.map((roleId, index) => {
		const role = roleById.get(roleId);
		return /* @__PURE__ */ react.createElement("li", {
			key: roleId,
			className: "ta-member"
		}, /* @__PURE__ */ react.createElement(ColorDot, {
			color: role?.color ?? "",
			title: role?.name ?? roleId
		}), /* @__PURE__ */ react.createElement("span", { className: "ta-member-name" }, role?.name ?? roleId), /* @__PURE__ */ react.createElement("span", { className: "ta-member-actions" }, /* @__PURE__ */ react.createElement("button", {
			type: "button",
			className: "ta-btn ta-btn-mini",
			disabled: busy || index === 0,
			title: t("team.members.up"),
			onClick: () => setMemberIds(moveMember(memberIds, index, -1))
		}, t("team.members.up")), /* @__PURE__ */ react.createElement("button", {
			type: "button",
			className: "ta-btn ta-btn-mini",
			disabled: busy || index === memberIds.length - 1,
			title: t("team.members.down"),
			onClick: () => setMemberIds(moveMember(memberIds, index, 1))
		}, t("team.members.down")), /* @__PURE__ */ react.createElement("button", {
			type: "button",
			className: "ta-btn ta-btn-mini ta-btn-ghost-danger",
			disabled: busy,
			title: t("team.members.remove"),
			onClick: () => setMemberIds(memberIds.filter((id) => id !== roleId))
		}, t("team.members.remove"))));
	})), props.roles.length === 0 ? /* @__PURE__ */ react.createElement("p", { className: "ta-form-note" }, t("team.members.noRoles")) : candidates.length === 0 ? /* @__PURE__ */ react.createElement("p", { className: "ta-form-note" }, t("team.members.noneAvailable")) : /* @__PURE__ */ react.createElement("div", { className: "ta-member-add" }, /* @__PURE__ */ react.createElement("select", {
		className: "ta-select",
		value: pendingAdd,
		onChange: (event) => setPendingAdd(event.target.value),
		disabled: busy
	}, /* @__PURE__ */ react.createElement("option", { value: "" }, t("team.members.selectPlaceholder")), candidates.map((role) => /* @__PURE__ */ react.createElement("option", {
		key: role.id,
		value: role.id
	}, role.name))), /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-btn",
		disabled: busy || pendingAdd === "",
		onClick: addPending
	}, t("team.members.add")))), /* @__PURE__ */ react.createElement("div", { className: "ta-form-actions" }, /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-btn",
		onClick: props.onCancel,
		disabled: busy
	}, t("form.cancel")), /* @__PURE__ */ react.createElement("button", {
		type: "submit",
		className: "ta-btn ta-btn-primary",
		disabled: busy
	}, busy ? t("form.saving") : t("form.save"))));
}
/** 预分组视图（列表 + 表单 + 删除确认） */
function TeamsView(props) {
	const { t, api } = props;
	const [editing, setEditing] = react.useState(null);
	const [deleting, setDeleting] = react.useState(null);
	const [deleteBusy, setDeleteBusy] = react.useState(false);
	const [error, setError] = react.useState(null);
	const [notice, setNotice] = react.useState(null);
	const closeForm = () => {
		setEditing(null);
		setError(null);
	};
	const submitTeam = async (draft) => {
		setNotice(null);
		setError(null);
		const result = editing?.team == null ? await api.createTeam(draft) : await api.updateTeam(editing.team.id, draft);
		if (result.ok) {
			setEditing(null);
			return true;
		}
		setError(result.error);
		return false;
	};
	const confirmDelete = async () => {
		if (deleting === null) return;
		setDeleteBusy(true);
		setError(null);
		const result = await api.deleteTeam(deleting.id);
		setDeleteBusy(false);
		if (result.ok) {
			setNotice(t("teams.deleted", { name: deleting.name }));
			setDeleting(null);
			return;
		}
		setError(result.error);
	};
	return /* @__PURE__ */ react.createElement("div", { className: "ta-view" }, /* @__PURE__ */ react.createElement("div", { className: "ta-view-head" }, /* @__PURE__ */ react.createElement("span", { className: "ta-view-title" }, t("nav.teams")), /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-btn ta-btn-primary",
		onClick: () => {
			setNotice(null);
			setError(null);
			setEditing({ team: null });
		}
	}, t("teams.new"))), error !== null && /* @__PURE__ */ react.createElement(ErrorBanner, {
		view: classifyTaError(error),
		t
	}), notice !== null && /* @__PURE__ */ react.createElement(NoticeLine, { text: notice }), editing !== null && /* @__PURE__ */ react.createElement(TeamForm, {
		key: editing.team?.id ?? "new",
		t,
		roles: props.roles,
		initial: editing.team,
		onSubmit: submitTeam,
		onCancel: closeForm
	}), props.teams.length === 0 && editing === null ? /* @__PURE__ */ react.createElement(EmptyState, {
		title: t("teams.empty.title"),
		hint: t("teams.empty.hint"),
		actionLabel: t("teams.new"),
		onAction: () => setEditing({ team: null })
	}) : /* @__PURE__ */ react.createElement("ul", { className: "ta-cards" }, props.teams.map((team) => /* @__PURE__ */ react.createElement("li", {
		key: team.id,
		className: "ta-card"
	}, /* @__PURE__ */ react.createElement("div", { className: "ta-card-head" }, /* @__PURE__ */ react.createElement("span", { className: "ta-card-name" }, team.name), /* @__PURE__ */ react.createElement("span", { className: "ta-card-actions" }, /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-btn",
		onClick: () => {
			setNotice(null);
			setError(null);
			setEditing({ team });
		}
	}, t("teams.edit")), /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-btn ta-btn-ghost-danger",
		onClick: () => {
			setNotice(null);
			setError(null);
			setDeleting(team);
		}
	}, t("teams.delete")))), team.description !== "" && /* @__PURE__ */ react.createElement("p", { className: "ta-card-desc" }, team.description), /* @__PURE__ */ react.createElement("div", { className: "ta-team-members" }, team.roles.length === 0 ? /* @__PURE__ */ react.createElement("span", { className: "ta-team-members-empty" }, t("teams.noMembers")) : /* @__PURE__ */ react.createElement(react.Fragment, null, /* @__PURE__ */ react.createElement("span", {
		className: "ta-team-dots",
		"aria-hidden": "true"
	}, team.roles.map((entry) => /* @__PURE__ */ react.createElement(ColorDot, {
		key: entry.roleId,
		color: entry.color
	}))), /* @__PURE__ */ react.createElement("span", { className: "ta-team-count" }, t("teams.members", { count: team.roles.length }))))))), deleting !== null && /* @__PURE__ */ react.createElement(ConfirmDialog, {
		title: t("teams.delete.title", { name: deleting.name }),
		body: t("teams.delete.body"),
		confirmLabel: t("teams.delete.confirm"),
		cancelLabel: t("teams.delete.cancel"),
		busy: deleteBusy,
		onConfirm: () => void confirmDelete(),
		onCancel: () => {
			if (deleteBusy) return;
			setDeleting(null);
		}
	}));
}
//#endregion
//#region
/**
* 诊断空态（available=false）：Host 给的 reason 原样展示 + 重试。
* 独立导出便于渲染回归测试（不依赖 fetch 装载流程）。
*/
function UnavailablePanel(props) {
	const { t } = props;
	return /* @__PURE__ */ react.createElement("div", {
		className: "ta-state",
		"data-kind": "unavailable"
	}, /* @__PURE__ */ react.createElement("p", { className: "ta-state-title" }, t("page.unavailable.title")), /* @__PURE__ */ react.createElement("p", { className: "ta-state-hint" }, t("page.unavailable.hint")), props.reason !== null && props.reason !== "" && /* @__PURE__ */ react.createElement("p", { className: "ta-state-reason" }, t("page.unavailable.reason", { reason: props.reason })), /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-btn ta-btn-primary",
		onClick: props.onRetry
	}, t("page.retry")));
}
/**
* TeamAgents 配置页根组件。
* @param props - `t` 由 main 槽位按 `locale: NS` 下发（translateOf 包过兜底）。
*/
function TeamAgentsConfigPage(props) {
	const { t } = props;
	const [phase, setPhase] = react.useState("loading");
	const [stateInfo, setStateInfo] = react.useState(null);
	const [roles, setRoles] = react.useState([]);
	const [teams, setTeams] = react.useState([]);
	const [models, setModels] = react.useState([]);
	const [view, setView] = react.useState("roles");
	const [loadError, setLoadError] = react.useState(null);
	/**
	* 装载：四路并发（allSettled，一路失败不拖垮其余的诊断）。
	* state 不可用 → unavailable；state 或 roles/teams 失败 → failed；models 失败按空目录降级。
	* @param initial - true = 首载（显示 loading 相位）；false = 刷新（保留现有数据，静默换新）
	*/
	const load = react.useCallback(async (initial) => {
		if (initial) setPhase("loading");
		const [stateRes, rolesRes, teamsRes, modelsRes] = await Promise.allSettled([
			taJson("/state"),
			taJson("/roles"),
			taJson("/teams"),
			taJson("/models")
		]);
		if (stateRes.status === "rejected") {
			setLoadError(stateRes.reason);
			setPhase("failed");
			return;
		}
		const state = stateRes.value;
		setStateInfo(state);
		if (!state.available) {
			setPhase("unavailable");
			return;
		}
		if (rolesRes.status === "rejected") {
			setLoadError(rolesRes.reason);
			setPhase("failed");
			return;
		}
		if (teamsRes.status === "rejected") {
			setLoadError(teamsRes.reason);
			setPhase("failed");
			return;
		}
		setModels(modelsRes.status === "fulfilled" ? modelsRes.value.models ?? [] : []);
		setRoles(rolesRes.value.roles ?? []);
		setTeams(teamsRes.value.teams ?? []);
		setLoadError(null);
		setPhase("ready");
	}, []);
	react.useEffect(() => {
		load(true);
	}, [load]);
	/** 变更入口：成功后静默刷新列表；失败原样带回错误（视图层分类成三段式/兜底文案） */
	const api = react.useMemo(() => {
		const mutate = async (suffix, method, body) => {
			try {
				await taJson(suffix, {
					method,
					...body === void 0 ? {} : { body }
				});
			} catch (error) {
				return {
					ok: false,
					error
				};
			}
			await load(false);
			return { ok: true };
		};
		return {
			createRole: (draft) => mutate("/roles", "POST", draft),
			updateRole: (id, draft) => mutate(`/roles/${encodeURIComponent(id)}`, "PUT", draft),
			deleteRole: async (id) => {
				try {
					const response = await taJson(`/roles/${encodeURIComponent(id)}`, { method: "DELETE" });
					const removed = Array.isArray(response?.removedFromTeams) ? response.removedFromTeams.length : 0;
					await load(false);
					return {
						ok: true,
						removedFromTeams: removed
					};
				} catch (error) {
					return {
						ok: false,
						error
					};
				}
			},
			createTeam: (draft) => mutate("/teams", "POST", draft),
			updateTeam: (id, draft) => mutate(`/teams/${encodeURIComponent(id)}`, "PUT", draft),
			deleteTeam: (id) => mutate(`/teams/${encodeURIComponent(id)}`, "DELETE")
		};
	}, [load]);
	return /* @__PURE__ */ react.createElement("div", { className: "ta-page" }, /* @__PURE__ */ react.createElement(Styles, null), /* @__PURE__ */ react.createElement("header", { className: "ta-header" }, /* @__PURE__ */ react.createElement("div", { className: "ta-header-main" }, /* @__PURE__ */ react.createElement("h2", { className: "ta-title" }, t("page.title")), /* @__PURE__ */ react.createElement("p", { className: "ta-subtitle" }, t("page.subtitle"))), /* @__PURE__ */ react.createElement("div", { className: "ta-header-side" }, phase === "ready" && stateInfo !== null && /* @__PURE__ */ react.createElement("span", { className: "ta-stat" }, t("page.statLine", {
		roles: stateInfo.counts.roles,
		teams: stateInfo.counts.teams,
		version: stateInfo.db.version ?? "?"
	})), /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-btn",
		onClick: () => void load(false),
		disabled: phase === "loading"
	}, t("page.refresh")))), phase === "failed" && /* @__PURE__ */ react.createElement("div", { className: "ta-phase-error" }, /* @__PURE__ */ react.createElement(ErrorBanner, {
		view: classifyTaError(loadError),
		t
	}), /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-btn ta-btn-primary",
		onClick: () => void load(true)
	}, t("page.retry"))), phase === "loading" && /* @__PURE__ */ react.createElement(LoadingState, { text: t("page.loading") }), phase === "unavailable" && /* @__PURE__ */ react.createElement(UnavailablePanel, {
		t,
		reason: stateInfo?.reason ?? null,
		onRetry: () => void load(true)
	}), phase === "ready" && /* @__PURE__ */ react.createElement("div", { className: "ta-layout" }, /* @__PURE__ */ react.createElement("nav", {
		className: "ta-sidenav",
		"aria-label": t("page.title")
	}, /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-nav-item",
		"data-active": view === "roles",
		onClick: () => setView("roles")
	}, /* @__PURE__ */ react.createElement("span", { className: "ta-nav-label" }, t("nav.roles")), /* @__PURE__ */ react.createElement("span", { className: "ta-nav-count" }, roles.length)), /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-nav-item",
		"data-active": view === "teams",
		onClick: () => setView("teams")
	}, /* @__PURE__ */ react.createElement("span", { className: "ta-nav-label" }, t("nav.teams")), /* @__PURE__ */ react.createElement("span", { className: "ta-nav-count" }, teams.length))), /* @__PURE__ */ react.createElement("section", { className: "ta-content" }, view === "roles" ? /* @__PURE__ */ react.createElement(RolesView, {
		t,
		roles,
		models,
		api
	}) : /* @__PURE__ */ react.createElement(TeamsView, {
		t,
		roles,
		teams,
		api
	}))));
}
//#endregion
//#region
/** 需要的 Client 服务；缺任一服务时插件根不激活（DSH 约定）。 */
var inject = ["slots", "locale"];
/** 左侧主导航的面板图标列表槽位。 */
var SIDEBAR_LIST_SLOT = "sidebar.panellist";
/** 主区域的面板槽位（keyed by 面板 id）。 */
var MAIN_SLOT = "main";
/** 左侧导航面板 id，必须与 main 槽位的 key 完全一致。 */
var PANEL_ID = "teamagents";
/** 导航行在 Plugins（5）/ stock-push 之后、aiworkflow（40）之后的顺序位。 */
var PANEL_ORDER = 45;
/**
* 插件入口：注册字典、左侧导航行与主区域面板。
* @param ctx - Client 上下文（依赖的服务已注入）。
*/
function apply(ctx) {
	const disposeTexts = registerTexts(ctx);
	const t = bindTranslate(ctx);
	ctx.effect(() => () => {
		disposeTexts();
	});
	ctx.effect(() => ctx.slots.inject(SIDEBAR_LIST_SLOT, () => ctx.slots.register({
		name: SIDEBAR_LIST_SLOT,
		id: PANEL_ID,
		order: PANEL_ORDER,
		label: () => t("panel.label")
	}, (props) => /* @__PURE__ */ react.createElement(TeamAgentsGlyph, {
		size: props.size,
		active: props.active
	}))));
	ctx.effect(() => ctx.slots.inject(MAIN_SLOT, () => {
		try {
			return ctx.slots.register({
				name: MAIN_SLOT,
				key: PANEL_ID,
				locale: NS
			}, (props) => /* @__PURE__ */ react.createElement(TeamAgentsConfigPage, { t: translateOf(props) }));
		} catch {
			return () => void 0;
		}
	}));
}
//#endregion
exports.apply = apply;
exports.inject = inject;
    })(module, module.exports, require);
    return module.exports;
  },
});
