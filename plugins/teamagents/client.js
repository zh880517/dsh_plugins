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
let react_dom = require("react-dom");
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
	"page.refreshing": "刷新中…",
	"page.loading": "读取中…",
	"page.retry": "重试",
	"page.statLine": "角色 {roles} · 预分组 {teams}",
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
	"roles.copy": "复制",
	"roles.copy.title": "复制角色",
	"roles.copy.source": "根据角色「{name}」复制；保存后才创建新角色，取消无副作用。",
	"roles.delete": "删除",
	"roles.empty.title": "还没有角色",
	"roles.empty.hint": "空库起步，没有预置数据。创建第一个角色：填写身份描述与职责提示词，保存后就能在预分组里编排它。",
	"roles.badge.enabled": "启用",
	"roles.badge.disabled": "已停用",
	"roles.avatar": "头像",
	"roles.avatar.hint": "用角色颜色染色的卡通人头像；不指定时按角色名自动分配（同名恒定）。",
	"roles.avatar.preview": "染色预览",
	"roles.avatar.previewEmpty": "未命名",
	"roles.avatar.auto": "自动",
	"roles.avatar.autoHint": "按名字自动：{name}",
	"roles.avatar.short": "短发",
	"roles.avatar.long": "长发",
	"roles.avatar.bun": "丸子头",
	"roles.avatar.curly": "卷发",
	"roles.avatar.cap": "鸭舌帽",
	"roles.avatar.glasses": "眼镜",
	"roles.avatar.beard": "胡子",
	"roles.avatar.headset": "耳机",
	"roles.preset.inherit": "继承 Lead 的组合",
	"roles.preset.inheritHint": "不指定 Agent 组合：成员沿用 Lead 的 persona、工具与技能组合。",
	"roles.preset.broken": "（不可用）",
	"roles.preset.unknown": "{id}（未找到）",
	"roles.preset.unknownHint": "该 Agent 组合不在当前列表中（可能已被移除）；保存会保留原绑定，可改选其它组合或改为继承 Lead。",
	"roles.preset.unavailable": "Agent preset 服务不可用：下拉只保留「继承 Lead 的组合」与当前绑定项，其余字段照常可编辑。",
	"roles.preset.unavailableReason": "Agent preset 服务不可用：下拉只保留「继承 Lead 的组合」与当前绑定项，其余字段照常可编辑。诊断：{reason}",
	"roles.preset.badge": "组合：{name}",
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
	"teams.copy": "复制",
	"teams.copy.title": "复制分组",
	"teams.copy.source": "根据预分组「{name}」复制；保存后才创建新分组，取消无副作用。",
	"teams.delete": "删除",
	"teams.empty.title": "还没有预分组",
	"teams.empty.hint": "预分组是预先编好的角色阵容：新建会话时选一个，该会话就成为 TeamAgents 群聊房间。",
	"teams.members": "{count} 名成员",
	"teams.members.disabled": "{count} 名已停用（开启时跳过）",
	"teams.members.task": "{count} 名单任务成员",
	"teams.prompt.present": "含团队约定",
	"teams.prompt.presentHint": "开房时固化进房间：Lead 与每位成员都会看到；之后改分组不影响已开启房间。",
	"teams.noMembers": "未选成员",
	"teams.delete.title": "删除预分组「{name}」？",
	"teams.delete.body": "删除仅影响此后开启的会话；已开启的房间继续使用启用时的快照。",
	"teams.delete.cancel": "取消",
	"teams.delete.confirm": "删除",
	"teams.deleted": "已删除「{name}」",
	"hero.option.label": "角色群组",
	"hero.probing": "读取房间状态…",
	"hero.probeRetry": "重试读取房间状态",
	"hero.chip.enabled": "已启用：{name}",
	"hero.chip.manual": "已启用：手选 {count} 名角色",
	"hero.chip.reselect": "改选",
	"hero.chip.disable": "关闭群聊",
	"hero.picker.title": "选择角色群组",
	"hero.picker.subtitle": "选一个预分组，把这个会话升级成角色群聊；也可以手动挑选角色。",
	"hero.picker.empty.title": "还没有预分组",
	"hero.picker.empty.hint": "预分组在 TeamAgents 配置页创建：把常用角色编成阵容，新建会话时一键开启群聊。",
	"hero.picker.manual": "手动选角色",
	"hero.picker.noRolesTitle": "还没有可选角色",
	"hero.picker.noRoles": "还没有可选角色：先在 TeamAgents 配置页的「角色」视图里创建。",
	"hero.picker.noEnabledRoles": "角色都处于停用状态：先在 TeamAgents 配置页的「角色」视图里启用至少一个，再手选。",
	"hero.picker.back": "返回分组列表",
	"hero.picker.submit": "开启群聊",
	"hero.cancel.title": "关闭本会话的群聊？",
	"hero.cancel.body": "关闭后会删除该会话的房间与群聊记录。仅首条用户消息发出前可关闭；之后名册锁定。",
	"hero.cancel.confirm": "关闭群聊",
	"chat.tab.label": "群聊",
	"chat.loading": "读取群消息…",
	"chat.empty.title": "群里还没有对话",
	"chat.empty.hint": "在下方输入框发第一条消息；用户与 Lead 的消息都会出现在这里。",
	"chat.newMessages": "有新消息 ↓",
	"chat.expand": "展开全文",
	"chat.collapse": "收起",
	"chat.meta.lead": "Lead",
	"chat.meta.all": "所有人",
	"chat.path.copy": "复制路径",
	"chat.path.copyAria": "复制路径：{path}",
	"chat.path.copied": "已复制路径",
	"chat.path.copyFailed": "复制失败，请手动选中路径",
	"chat.artifacts.label": "产物文件",
	"chat.artifact.copyAria": "复制产物路径：{path}",
	"members.title": "成员",
	"members.count.title": "共 {count} 名成员（不含 Lead）",
	"members.collapse": "收起成员栏",
	"members.expand": "展开成员栏",
	"members.running.count": "{count} 名成员工作中",
	"members.status.not_started": "未激活",
	"members.status.reset": "已重置（还未激活）",
	"members.status.idle": "空闲中",
	"members.status.running": "工作中",
	"members.status.ended": "已结束",
	"members.status.error": "出错",
	"members.status.retired": "已退场",
	"members.task.badge": "单任务",
	"members.task.badgeHint": "单任务成员：本轮任务内复用同一会话，本轮结束退场，下一轮重新拉起",
	"members.model.follow": "跟随 Lead",
	"members.row.insertHint": "点击插入 @{name} 到输入框",
	"members.row.insertHintTask": "点击插入 @{name} 到输入框（单任务成员）",
	"members.stop": "停止",
	"members.stopping": "停止中…",
	"members.stop.title": "停止 {name}",
	"members.stopFailed": "停止失败：返回体无法识别，请重试。",
	"members.rebuild": "重建",
	"members.rebuild.title": "重建 {name}：中断（如在跑），下次派发使用全新子会话",
	"members.rebuildFailed": "重建失败：返回体无法识别，请重试。",
	"members.card.title": "{name} 的成员卡片",
	"members.card.close": "关闭",
	"members.card.model": "模型",
	"members.card.preset": "Agent 组合",
	"members.card.noDescription": "（没有身份描述）",
	"members.lead.description": "本会话的主 Agent（Lead）：负责拆解与派发，也是群聊里的调度方。",
	"mention.dock.label": "@ 提及成员",
	"mention.dock.text": "提及",
	"mention.picker.title": "提及成员",
	"mention.picker.subtitle": "勾选成员（可多选），确认后把 @名 序列插入输入框光标处。",
	"mention.picker.all": "全体成员（不含 Lead）",
	"mention.picker.allExpanded": "所有人（{count} 名成员，不含 Lead）",
	"mention.picker.empty": "名册读取中…",
	"mention.picker.submit": "插入",
	"mention.picker.preview": "将插入：{text}",
	"mention.insert.failed": "插入失败：输入框当前不可编辑（发送中或已冻结），请稍后重试。",
	"pipeline.bar.label": "开发流水线",
	"pipeline.bar.task": "任务 {seq}/{total}",
	"pipeline.bar.round": "第 {round}/{max} 轮",
	"pipeline.bar.paused": "已暂停",
	"pipeline.bar.stale": "上次刷新失败，显示的是稍早的数据",
	"pipeline.stage.stickyTitle": "复用：该成员下一次派发沿用已有会话",
	"pipeline.bar.degraded": "任务 {seq} 的结论只在群聊可见（档案未能落盘），需要全文请读群消息",
	"pipeline.control.pause": "暂停",
	"pipeline.control.resume": "继续",
	"pipeline.control.skip": "跳过",
	"pipeline.control.retry": "重试",
	"pipeline.control.rebuild": "重建",
	"pipeline.resetTeam": "重置团队",
	"pipeline.confirm.skip.title": "跳过任务「{title}」？",
	"pipeline.confirm.skip.body": "该任务会被取消（在跑阶段先中止），队列继续下一条。",
	"pipeline.confirm.skip.confirm": "跳过",
	"pipeline.confirm.reset.title": "结束本轮并重置团队？",
	"pipeline.confirm.reset.body": "只收尾单任务（task）成员：本轮会话结束、子会话记录清空、状态回到「已重置（还未激活）」、派发计数归零；在跑的会被中断。下一轮 @/派发会拉起全新子代理。常驻成员、名册、群聊历史与产物目录都不动。",
	"pipeline.confirm.reset.confirm": "重置",
	"pipeline.confirm.cancel": "取消",
	"pipeline.notice.paused": "流水线已暂停",
	"pipeline.notice.resumed": "流水线已继续",
	"pipeline.notice.skipped": "已跳过任务 {seq}",
	"pipeline.notice.retried": "已重试任务 {seq}",
	"pipeline.notice.rebuilt": "已重建任务 {seq} 的当前阶段会话",
	"pipeline.notice.advanced": "已推进任务 {seq}",
	"pipeline.notice.teardown": "流水线已拆除",
	"pipeline.notice.reset": "本轮结束：收尾 {cleared} 个单任务成员，中断 {interrupted} 个",
	"pipeline.controlFailed": "流水线操作失败：返回体无法识别，请重试。",
	"chat.pipeline.badge": "任务 {seq} · {stage}",
	"form.name": "名称",
	"form.name.hint": "群里 @ 提及用的名字：不能含空格、全角空格、Tab、换行等空白字符。",
	"form.description": "身份描述",
	"form.description.hint": "一句话身份描述（名册与子代理名片展示），建议简短。",
	"role.color.blue": "蓝色",
	"role.color.violet": "紫色",
	"role.color.green": "绿色",
	"role.color.amber": "琥珀色",
	"role.color.red": "红色",
	"role.color.deepseek": "DeepSeek 蓝",
	"form.color.hint": "用于头像染色、预分组卡片色点与消息气泡边的颜色。",
	"form.prompt": "职责提示词",
	"form.prompt.hint": "角色章程：这个角色负责什么、按什么方式干活。",
	"form.agentPreset": "Agent 组合",
	"form.agentPreset.hint": "角色的技能与工具集由 Agent preset 承载（该 preset 同时决定人格与工具权限）；绑定的 preset 不存在时派发会被拒绝。",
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
	"form.discard.title": "放弃未保存的修改？",
	"form.discard.body": "当前表单里有尚未保存的内容；切换编辑对象或视图会丢弃这些修改。",
	"form.discard.confirm": "放弃修改",
	"form.discard.cancel": "继续编辑",
	"form.nameError.required.summary": "角色名不能为空",
	"form.nameError.required.hint": "名字至少填一个字，例如「Reviewer」。",
	"form.nameError.whitespace.summary": "角色名含空白字符（空格/全角空格/Tab/换行等）",
	"form.nameError.whitespace.hint": "角色名用于群里 @ 提及，@ 解析按空白切段，含空白的名字无法被精确 @；请改用不含任何空白的名字（中英文、数字、连字符都可以）。",
	"form.sortError.summary": "排序值必须是整数",
	"form.sortError.hint": "填整数，越小越靠前，例如 10；留空按 0。",
	"form.pickProviderFirst": "先选提供方，再选模型。",
	"form.pickModelFirst": "先选模型，再选推理强度。",
	"team.members.label": "成员角色（顺序即名册顺序）",
	"team.members.hint": "上移/下移调整顺序；提交顺序就是成员顺序。",
	"team.members.empty": "尚未选择成员",
	"team.members.noneAvailable": "全部角色都已加入",
	"team.members.noneEnabled": "没有启用的角色可以加入：停用的角色不出现在候选里。",
	"team.members.noRoles": "还没有可选角色：先在「角色」视图里创建。",
	"team.members.selectPlaceholder": "选择要加入的角色",
	"team.members.add": "添加",
	"team.members.up": "上移",
	"team.members.down": "下移",
	"team.members.remove": "移除",
	"team.members.lifecycle": "会话策略",
	"team.members.lifecycle.hint": "常驻：跨轮一直复用同一会话；单任务：本轮任务内反复派发都用同一会话，本轮结束（流水线任务结算 / 重置团队）后退场，下一轮重新拉起。只影响此后开启的群聊。",
	"team.members.lifecycle.task": "单任务",
	"team.members.lifecycle.resident": "常驻",
	"team.members.lifecycle.taskHint": "本轮任务内复用；本轮结束退场，下一轮新会话",
	"team.members.lifecycle.residentHint": "跨轮复用同一会话，保留长期上下文",
	"team.members.lifecycle.aria": "{name} 的会话策略，当前{current}",
	"team.name.hint": "建议简短：配置页与选择浮层里长名字会被截断。",
	"team.description.hint": "建议简短：显示在预分组卡片上。",
	"team.prompt": "团队约定（可选）",
	"team.prompt.count": "{count} / {max} 字符",
	"team.prompt.hint": "整条流程的公共约定（流程、交接、产物落点、术语与门禁口径）；开房时固化进房间，Lead 与每位成员都会看到。留空 = 不注入；之后改分组不影响已开启房间。",
	"team.promptError.tooLong.summary": "团队约定超长（{count} / {max} 字符）",
	"team.promptError.tooLong.hint": "删减到 {max} 字符以内；更长的材料放产物文件或角色职责提示词里。",
	"team.flow.label": "开发循环（流程，可选）",
	"team.flow.hint": "勾选参与循环的角色；开房后会快照进房间——未进入循环时不能派这些角色，进入后按问题自由派发，出循环（结束任务）时它们全部重置。不勾选 = 本分组无流程（行为与旧版一致）。",
	"team.flow.noMembers": "先在下面添加成员，才能勾选流程角色",
	"team.flow.requireReview": "进入循环前需要方案审阅",
	"team.flow.requireReviewHint": "勾选后，必须由「任务规划」签发方案审阅批准（覆盖任务清单），Lead 才能开始第一个循环。",
	"team.nameError.required.summary": "分组名不能为空",
	"team.nameError.required.hint": "名字至少填一个字（可以含空格、可以重名）。"
};
var EN = {
	"panel.label": "TeamAgents",
	"page.title": "TeamAgents · Roles & teams",
	"page.subtitle": "Roles are predefined agent personas and teams are prebuilt line-ups; pick a team when starting a conversation to turn it into a group chat. This page is configuration only and never touches open rooms.",
	"page.refresh": "Refresh",
	"page.refreshing": "Refreshing…",
	"page.loading": "Loading…",
	"page.retry": "Retry",
	"page.statLine": "Roles: {roles} · Teams: {teams}",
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
	"roles.copy": "Duplicate",
	"roles.copy.title": "Duplicate role",
	"roles.copy.source": "Copied from role “{name}”. The new role is created only after you save; cancelling changes nothing.",
	"roles.delete": "Delete",
	"roles.empty.title": "No roles yet",
	"roles.empty.hint": "The library starts empty on purpose. Create the first role: fill in the identity description and duty prompt, then compose it into teams.",
	"roles.badge.enabled": "Enabled",
	"roles.badge.disabled": "Disabled",
	"roles.avatar": "Avatar",
	"roles.avatar.hint": "A cartoon human-head avatar tinted with the role colour; when unset it is auto-assigned from the role name (stable per name).",
	"roles.avatar.preview": "Tinted preview",
	"roles.avatar.previewEmpty": "Unnamed",
	"roles.avatar.auto": "Auto",
	"roles.avatar.autoHint": "Auto from name: {name}",
	"roles.avatar.short": "Short hair",
	"roles.avatar.long": "Long hair",
	"roles.avatar.bun": "Bun",
	"roles.avatar.curly": "Curly",
	"roles.avatar.cap": "Cap",
	"roles.avatar.glasses": "Glasses",
	"roles.avatar.beard": "Beard",
	"roles.avatar.headset": "Headset",
	"roles.preset.inherit": "Inherit Lead's preset",
	"roles.preset.inheritHint": "No preset: members use the Lead's persona, tools and skills.",
	"roles.preset.broken": " (unavailable)",
	"roles.preset.unknown": "{id} (not found)",
	"roles.preset.unknownHint": "This agent preset is not in the current list (it may have been removed); saving keeps the binding — pick another one or switch to inheriting the Lead.",
	"roles.preset.unavailable": "The agent preset service is unavailable: the dropdown only keeps “Inherit Lead’s preset” and the current binding; all other fields stay editable.",
	"roles.preset.unavailableReason": "The agent preset service is unavailable: the dropdown only keeps “Inherit Lead’s preset” and the current binding; all other fields stay editable. Diagnostics: {reason}",
	"roles.preset.badge": "Preset: {name}",
	"roles.model.followLead": "Model: follow Lead",
	"roles.model.line": "Model: {line}",
	"roles.sort": "Order {sort}",
	"roles.delete.title": "Delete role “{name}”?",
	"roles.delete.body": "Deletion only affects conversations started afterwards; open rooms keep the snapshot taken when they were enabled. The role is also removed from teams that still reference it.",
	"roles.delete.cancel": "Cancel",
	"roles.delete.confirm": "Delete",
	"roles.deleted": "Deleted “{name}”",
	"roles.deleted.removed": "Deleted “{name}”; team references removed: {count}",
	"teams.new": "New team",
	"teams.edit": "Edit team",
	"teams.copy": "Duplicate",
	"teams.copy.title": "Duplicate team",
	"teams.copy.source": "Copied from team “{name}”. The new team is created only after you save; cancelling changes nothing.",
	"teams.delete": "Delete",
	"teams.empty.title": "No teams yet",
	"teams.empty.hint": "A team is a prebuilt role line-up: pick one when starting a conversation and it becomes a TeamAgents group chat room.",
	"teams.members": "Members: {count}",
	"teams.members.disabled": "{count} disabled (skipped on enable)",
	"teams.members.task": "{count} one-shot",
	"teams.prompt.present": "Has team convention",
	"teams.prompt.presentHint": "Frozen into the room at enable time: shown to the Lead and every member. Later team edits do not affect open rooms.",
	"teams.noMembers": "No members",
	"teams.delete.title": "Delete team “{name}”?",
	"teams.delete.body": "Deletion only affects conversations started afterwards; open rooms keep their snapshot.",
	"teams.delete.cancel": "Cancel",
	"teams.delete.confirm": "Delete",
	"teams.deleted": "Deleted “{name}”",
	"hero.option.label": "Role group",
	"hero.probing": "Checking room…",
	"hero.probeRetry": "Retry reading room state",
	"hero.chip.enabled": "Enabled: {name}",
	"hero.chip.manual": "Enabled: hand-picked roles ({count})",
	"hero.chip.reselect": "Change",
	"hero.chip.disable": "Turn off",
	"hero.picker.title": "Choose a role group",
	"hero.picker.subtitle": "Pick a prebuilt team to turn this conversation into a role group chat, or hand-pick roles.",
	"hero.picker.empty.title": "No teams yet",
	"hero.picker.empty.hint": "Create teams on the TeamAgents config page: compose your usual roles into a line-up and start a group chat with one click.",
	"hero.picker.manual": "Pick roles manually",
	"hero.picker.noRolesTitle": "No roles available yet",
	"hero.picker.noRoles": "No roles available yet: create one in the “Roles” view of the TeamAgents config page first.",
	"hero.picker.noEnabledRoles": "All roles are disabled: enable at least one in the “Roles” view of the TeamAgents config page, then hand-pick.",
	"hero.picker.back": "Back to teams",
	"hero.picker.submit": "Start group chat",
	"hero.cancel.title": "Turn off the group chat for this conversation?",
	"hero.cancel.body": "Turning it off deletes this conversation’s room and its group chat history. You can only turn it off before the first user message is sent; after that the roster is locked.",
	"hero.cancel.confirm": "Turn off",
	"chat.tab.label": "Team Chat",
	"chat.loading": "Loading team messages…",
	"chat.empty.title": "No messages in this group yet",
	"chat.empty.hint": "Send the first message in the input below; user and Lead messages both appear here.",
	"chat.newMessages": "New messages ↓",
	"chat.expand": "Show full message",
	"chat.collapse": "Collapse",
	"chat.meta.lead": "Lead",
	"chat.meta.all": "All members",
	"chat.path.copy": "Copy path",
	"chat.path.copyAria": "Copy path: {path}",
	"chat.path.copied": "Path copied",
	"chat.path.copyFailed": "Copy failed; select the path manually.",
	"chat.artifacts.label": "Artifact files",
	"chat.artifact.copyAria": "Copy artifact path: {path}",
	"members.title": "Members",
	"members.count.title": "Members: {count} (Lead excluded)",
	"members.collapse": "Collapse member list",
	"members.expand": "Expand member list",
	"members.running.count": "{count} working",
	"members.status.not_started": "Not activated",
	"members.status.reset": "Reset (not activated)",
	"members.status.idle": "Idle",
	"members.status.running": "Working",
	"members.status.ended": "Ended",
	"members.status.error": "Error",
	"members.status.retired": "Retired",
	"members.task.badge": "One-shot",
	"members.task.badgeHint": "One-shot member: one session reused within this task round, retires when the round ends, fresh next round",
	"members.model.follow": "Follows Lead",
	"members.row.insertHint": "Click to insert @{name} into the composer",
	"members.row.insertHintTask": "Click to insert @{name} into the composer (one-shot member)",
	"members.stop": "Stop",
	"members.stopping": "Stopping…",
	"members.stop.title": "Stop {name}",
	"members.stopFailed": "Stop failed: unrecognized response. Try again.",
	"members.rebuild": "Rebuild",
	"members.rebuild.title": "Rebuild {name}: interrupt it if running; its next dispatch starts a fresh child session",
	"members.rebuildFailed": "Rebuild failed: unrecognized response. Try again.",
	"members.card.title": "Member card: {name}",
	"members.card.close": "Close",
	"members.card.model": "Model",
	"members.card.preset": "Agent preset",
	"members.card.noDescription": "(No identity description)",
	"members.lead.description": "The Lead agent of this conversation: it breaks work down and dispatches it, and acts as the group-chat dispatcher.",
	"mention.dock.label": "Mention a member",
	"mention.dock.text": "Mention",
	"mention.picker.title": "Mention members",
	"mention.picker.subtitle": "Pick one or more members; the @name sequence is inserted at the composer caret.",
	"mention.picker.all": "All members (excl. Lead)",
	"mention.picker.allExpanded": "All members ({count} total, Lead excluded)",
	"mention.picker.empty": "Loading the member list…",
	"mention.picker.submit": "Insert",
	"mention.picker.preview": "Will insert: {text}",
	"mention.insert.failed": "Insert failed: the composer is not editable right now (sending or frozen). Try again in a moment.",
	"pipeline.bar.label": "Dev pipeline",
	"pipeline.bar.task": "Task {seq}/{total}",
	"pipeline.bar.round": "Round {round}/{max}",
	"pipeline.bar.paused": "Paused",
	"pipeline.bar.stale": "Last refresh failed; showing slightly stale data",
	"pipeline.stage.stickyTitle": "Reuse: the next dispatch continues this member’s existing session",
	"pipeline.bar.degraded": "Task {seq}: conclusion lives only in chat (archive missing); read the group messages for the full text",
	"pipeline.control.pause": "Pause",
	"pipeline.control.resume": "Resume",
	"pipeline.control.skip": "Skip",
	"pipeline.control.retry": "Retry",
	"pipeline.control.rebuild": "Rebuild",
	"pipeline.resetTeam": "Reset team",
	"pipeline.confirm.skip.title": "Skip task \"{title}\"?",
	"pipeline.confirm.skip.body": "The task will be cancelled (a running stage is stopped first) and the queue moves on to the next one.",
	"pipeline.confirm.skip.confirm": "Skip",
	"pipeline.confirm.reset.title": "End this round and reset the team?",
	"pipeline.confirm.reset.body": "Only one-shot (task) members are wrapped up: this round's session ends, child-session records are wiped, status goes back to \"reset (not activated)\" and the dispatch count resets; running ones are interrupted. The next round starts fresh sub-agents. Resident members, the roster, chat history and artifact directories are untouched.",
	"pipeline.confirm.reset.confirm": "Reset",
	"pipeline.confirm.cancel": "Cancel",
	"pipeline.notice.paused": "Pipeline paused",
	"pipeline.notice.resumed": "Pipeline resumed",
	"pipeline.notice.skipped": "Task {seq} skipped",
	"pipeline.notice.retried": "Task {seq} retried",
	"pipeline.notice.rebuilt": "Rebuilt the current-stage session of task {seq}",
	"pipeline.notice.advanced": "Task {seq} advanced",
	"pipeline.notice.teardown": "Pipeline torn down",
	"pipeline.notice.reset": "Round ended: {cleared} one-shot members wrapped up, {interrupted} interrupted",
	"pipeline.controlFailed": "Pipeline action failed: unrecognized response. Try again.",
	"chat.pipeline.badge": "Task {seq} · {stage}",
	"form.name": "Name",
	"form.name.hint": "The name used to @-mention in group chat: no spaces, full-width spaces, tabs or line breaks.",
	"form.description": "Identity description",
	"form.description.hint": "One-line identity (shown in rosters and subagent cards); keep it short.",
	"role.color.blue": "Blue",
	"role.color.violet": "Violet",
	"role.color.green": "Green",
	"role.color.amber": "Amber",
	"role.color.red": "Red",
	"role.color.deepseek": "DeepSeek blue",
	"form.color.hint": "Used for avatar tinting, team-card dots and message bubble borders.",
	"form.prompt": "Duty prompt",
	"form.prompt.hint": "The role charter: what this role is responsible for and how it works.",
	"form.agentPreset": "Agent preset",
	"form.agentPreset.hint": "The role’s skills and tool set live in an agent preset (it also sets persona and tool permissions); dispatching with a missing preset is rejected.",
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
	"form.discard.title": "Discard unsaved changes?",
	"form.discard.body": "The form has unsaved changes; switching to another item or view will discard them.",
	"form.discard.confirm": "Discard",
	"form.discard.cancel": "Keep editing",
	"form.nameError.required.summary": "Role name cannot be empty",
	"form.nameError.required.hint": "Enter at least one character, for example “Reviewer”.",
	"form.nameError.whitespace.summary": "Role name contains whitespace (space / full-width space / tab / line break)",
	"form.nameError.whitespace.hint": "Role names are @-mentioned in group chat and @ parsing splits on whitespace, so a name with whitespace cannot be mentioned precisely; use a name without any whitespace (letters, digits and hyphens are all fine).",
	"form.sortError.summary": "Order value must be an integer",
	"form.sortError.hint": "Enter an integer; smaller sorts first, for example 10 (empty = 0).",
	"form.pickProviderFirst": "Pick a provider first, then a model.",
	"form.pickModelFirst": "Pick a model first, then a reasoning effort.",
	"team.members.label": "Member roles (order = roster order)",
	"team.members.hint": "Move up/down to reorder; the submitted order is the member order.",
	"team.members.empty": "No members selected yet",
	"team.members.noneAvailable": "All roles have joined",
	"team.members.noneEnabled": "No enabled roles to add: disabled roles are hidden from the list.",
	"team.members.noRoles": "No roles available yet: create one in the “Roles” view first.",
	"team.members.selectPlaceholder": "Pick a role to join",
	"team.members.add": "Add",
	"team.members.up": "Move up",
	"team.members.down": "Move down",
	"team.members.remove": "Remove",
	"team.members.lifecycle": "Session policy",
	"team.members.lifecycle.hint": "Resident: one session reused across every round. One-shot: one session reused for the current task round only, then it retires and the next round starts fresh. Affects group chats started afterwards.",
	"team.members.lifecycle.task": "One-shot",
	"team.members.lifecycle.resident": "Resident",
	"team.members.lifecycle.taskHint": "Reused within this task round; retires when the round ends, fresh session next round",
	"team.members.lifecycle.residentHint": "One session reused across rounds, keeping long-term context",
	"team.members.lifecycle.aria": "{name} session policy: currently {current}",
	"team.name.hint": "Keep it short: long names are truncated in the config page and picker.",
	"team.description.hint": "Keep it short: shown on the team card.",
	"team.prompt": "Team convention (optional)",
	"team.prompt.count": "{count} / {max} characters",
	"team.prompt.hint": "Shared conventions for the whole flow (process, handoff, artifact locations, terms and gates); frozen into the room at enable time and shown to the Lead and every member. Empty = not injected; later team edits do not affect rooms already open.",
	"team.promptError.tooLong.summary": "Team convention is too long ({count} / {max} characters)",
	"team.promptError.tooLong.hint": "Trim it to {max} characters or fewer; put longer material in artifact files or role duty prompts.",
	"team.flow.label": "Development loop (flow, optional)",
	"team.flow.hint": "Tick the roles that take part in the loop. Snapshotted into the room at startup: outside a loop these roles cannot be dispatched; inside a loop the Lead dispatches freely by problem, and ending the loop resets all of them. Unticked = no flow (same as before).",
	"team.flow.noMembers": "Add members below before ticking loop roles",
	"team.flow.requireReview": "Require a plan review before entering the loop",
	"team.flow.requireReviewHint": "When ticked, the planning role must sign a plan-review approval (covering the task list) before the Lead can start the first loop.",
	"team.nameError.required.summary": "Team name cannot be empty",
	"team.nameError.required.hint": "Enter at least one character (spaces and duplicates are allowed)."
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
/* M13：成员行尾追加「会话策略」块（常驻/单任务），flex-basis:100% 换到下一行 */
.ta-member{display:flex;align-items:center;flex-wrap:wrap;gap:7px;min-width:0;
  padding:5px 9px;border:1px solid var(--dsw-alias-border-l1);border-radius:7px;
  background:var(--dsw-alias-bg-base)}
/* P1-6：已选成员里被停用的角色保留展示但弱化（不静默删，免得悄悄改成员表） */
.ta-member[data-disabled="true"]{opacity:.7}
.ta-member-name{flex:1;min-width:0;font-size:12px;line-height:1.35;word-break:break-word}
.ta-member-actions{display:inline-flex;align-items:center;gap:4px;flex:none}
/* M13：会话策略——标签 + 两态下拉（常驻/单任务）+ 语义说明，独占成员行第二行 */
.ta-member-lifecycle{flex:1 1 100%;display:flex;align-items:center;gap:7px;flex-wrap:wrap;min-width:0}
.ta-member-lifecycle-field{display:inline-flex;align-items:center;gap:6px;flex:none;min-width:0}
.ta-member-lifecycle-field .ta-field-label{font-size:10.5px;white-space:nowrap}
.ta-select-mini{width:auto;min-width:96px;padding:3px 7px;font-size:11px}
.ta-member-lifecycle-hint{flex:1 1 auto;min-width:0;font-size:10.5px;line-height:1.4;
  color:var(--dsw-alias-label-secondary);word-break:break-word}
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
/* M12 / D58 常驻成员「重建」按钮：与停止按钮同尺寸，紧随其后（不在跑也显示——显式换会话入口） */
.ta-memberbar-rebuild{flex:none;min-height:18px;padding:0 5px;font-size:10px}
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
/* M8：单任务成员小标（名字旁；与状态徽标同尺寸但更弱——名字仍是第一行主项） */
.ta-memberbar-task-badge{flex:none;padding:0 5px;border-radius:999px;
  border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base);
  font-size:9px;line-height:1.5;white-space:nowrap;color:var(--dsw-alias-label-secondary)}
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

/* ---- M12 开发流水线（§22.9）：群聊页签消息流上方的进度条 + 控制按钮 + 播报徽标 ---- */
.ta-pipeline{flex:none;display:flex;flex-direction:column;gap:4px;min-width:0;
  margin:0 16px 8px;padding:6px 10px;border:1px solid var(--dsw-alias-border-l1);
  border-radius:10px;background:var(--dsw-alias-bg-layer-1)}
.ta-pipeline[data-paused="true"]{border-color:var(--dsw-alias-border-l2);
  background:var(--dsw-alias-bg-layer-2)}
/* M12-N1: transient fetch failure keeps the old snapshot → dim it (no hide / layout jump) */
.ta-pipeline[data-stale="true"]{opacity:.6;transition:opacity .18s ease}
.ta-pipeline-row{display:flex;align-items:center;gap:8px;min-width:0}
.ta-pipeline-main{flex:1;min-width:0;display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.ta-pipeline-count{flex:none;font-size:11px;font-weight:600;line-height:1.35;
  color:var(--dsw-alias-label-primary);font-variant-numeric:tabular-nums}
.ta-pipeline-title{flex:0 1 auto;min-width:0;max-width:220px;font-size:11.5px;line-height:1.35;
  color:var(--dsw-alias-label-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ta-pipeline-stages{display:flex;align-items:center;gap:7px;flex-wrap:wrap;min-width:0}
/* 阶段点：fresh ○/●/✓、sticky ◇/◆/✓；失败族统一 ✗（颜色由 data-state 表达，深浅主题共用 token） */
.ta-pipeline-stage{display:inline-flex;align-items:center;gap:2px;font-size:10.5px;line-height:1.3;
  color:var(--dsw-alias-label-secondary);white-space:nowrap}
.ta-pipeline-stage[data-state="passed"]{color:var(--dsw-alias-state-success-primary)}
.ta-pipeline-stage[data-state="running"]{color:var(--dsw-alias-brand-primary);font-weight:600}
.ta-pipeline-stage[data-state="failed"],
.ta-pipeline-stage[data-state="error"],
.ta-pipeline-stage[data-state="aborted"]{color:var(--dsw-alias-state-error-primary);font-weight:600}
.ta-pipeline-stage[data-current="true"]{text-decoration:underline;text-underline-offset:2px}
.ta-pipeline-stage-id{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:10px}
.ta-pipeline-dot{font-size:11px;line-height:1}
.ta-pipeline-round{flex:none;font-size:10.5px;line-height:1.3;color:var(--dsw-alias-label-secondary);
  font-variant-numeric:tabular-nums}
.ta-pipeline-paused{flex:none;padding:0 7px;border-radius:999px;font-size:9.5px;line-height:1.6;
  border:1px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-secondary);
  background:var(--dsw-alias-bg-base);white-space:nowrap}
.ta-pipeline-controls{flex:none;display:flex;align-items:center;gap:4px;flex-wrap:wrap;justify-content:flex-end}
/* 条下红色摘要（handoff 首行，服务端已截 80 字符）+ 行内三段式错误 / 成功提示 */
.ta-pipeline-failure{margin:0;font-size:11px;line-height:1.45;word-break:break-word;
  color:var(--dsw-alias-state-error-primary)}
.ta-pipeline-error{margin:0;font-size:10.5px;line-height:1.45;white-space:pre-wrap;overflow-wrap:anywhere;
  color:var(--dsw-alias-state-error-primary)}
.ta-pipeline-notice{margin:0;font-size:10.5px;line-height:1.45;color:var(--dsw-alias-state-success-primary)}
/* 重置团队按钮（M12 D59）：成员栏头部，按钮 +（失败时）行内三段式小字 */
.ta-memberbar-reset{flex:none;display:flex;flex-direction:column;gap:2px;min-width:0;margin-left:auto}
.ta-memberbar-reset .ta-memberbar-row-error{padding:0;text-align:right}
/* system 播报气泡旁的「任务 3 · review」徽标 */
.ta-pipeline-badge{display:inline-flex;align-items:center;margin-left:6px;padding:0 7px;
  border-radius:999px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base);
  font-size:9.5px;line-height:1.6;color:var(--dsw-alias-label-secondary);white-space:nowrap;
  vertical-align:middle}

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
/**
* 内置卡通**人头像** id allowlist（M11，设计 §21 / D40）：头像不是图片文件，而是随 client bundle
* 内联发布的单色线稿 SVG（Host/Client 共用这份 id 表）；空串 = **自动**——由客户端按角色名稳定
* 散列取一个内置头像，Host 侧不做自动选择，也不为老角色回填。
* 造型全部是「卡通人头/半身像」（短发 / 长发 / 丸子头 / 卷发 / 鸭舌帽 / 眼镜 / 胡子 / 耳机），
* 按用户反馈不使用动物造型；v1.5.0 尚未推送，id 集合直接整体替换（旧值不兼容，DB 里若残留旧 id
* 由客户端 normalizeRoleAvatar / resolveAvatar 归一成「自动」）。
*/
var ROLE_AVATARS = [
	"short",
	"long",
	"bun",
	"curly",
	"cap",
	"glasses",
	"beard",
	"headset"
];
/** 头像 id 是否在 allowlist 内（空串不在此列：「自动」由校验层单独放行，这里只认 8 个 id） */
function isRoleAvatar(value) {
	return ROLE_AVATARS.includes(value);
}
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
* 契约错误体 → 三段式：`{ error: { summary, hint, state } }`。
* 采信口径（M5-2 #8 更正注释，此前写成「三项都必须非空」是误记）：
* - `summary` 必须是**非空**字符串（缺了它就没有「错在哪」，不能采信）；
* - `hint` / `state` 必须是字符串但**允许空串**（服务端确实可能只给 summary）；
* - 其余缺项/类型不对/非对象一律返回 null（宁可回退 locale 文案，不渲染半截结构）。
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
/**
* 契约体 → AgentPresetCatalog（纯防御解析，口径与 parseErrorTriple 一致）：
* - `available` 必须是布尔（缺了/类型不对 → 整包不采信，返回 null）；
* - `available:false` → presets 恒为空数组，`reason` 只收非空字符串；
* - `available:true` 时 `presets` 必须是数组，形状不对的行跳过（不拖垮整包）。
* 调用方（fetchAgentPresets）对 null 按「预设服务不可用」降级。
*/
function parseAgentPresetCatalog(body) {
	if (body === null || typeof body !== "object") return null;
	const raw = body;
	if (typeof raw.available !== "boolean") return null;
	if (!raw.available) {
		const catalog = {
			available: false,
			presets: []
		};
		if (typeof raw.reason === "string" && raw.reason !== "") catalog.reason = raw.reason;
		return catalog;
	}
	if (!Array.isArray(raw.presets)) return null;
	const presets = [];
	for (const row of raw.presets) {
		if (row === null || typeof row !== "object") continue;
		const entry = row;
		if (typeof entry.id !== "string" || entry.id === "") continue;
		presets.push({
			id: entry.id,
			...typeof entry.name === "string" ? { name: entry.name } : {},
			...typeof entry.description === "string" ? { description: entry.description } : {},
			...typeof entry.broken === "string" ? { broken: entry.broken } : {}
		});
	}
	return {
		available: true,
		presets
	};
}
/** GET /teamagents/presets：取 Agent 组合目录；返回体形状不认 → 按「不可用」降级（不阻塞角色编辑） */
async function fetchAgentPresets() {
	return parseAgentPresetCatalog(await taJson("/presets")) ?? {
		available: false,
		presets: []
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
* 保存角色表单：目标无既有实体（`role == null`，新建 / 复制）→ create；否则 → update 该 id。
* @param target - 视图编辑态目标；复制态由 `roleCopyTarget` 产出，`role` 恒为 null（create）
*/
async function submitRoleDraft(api, target, draft) {
	return target.role == null ? api.createRole(draft) : api.updateRole(target.role.id, draft);
}
/**
* 保存预分组表单：目标无既有实体（`team == null`，新建 / 复制）→ create；否则 → update 该 id。
* @param target - 视图编辑态目标；复制态由 `teamCopyTarget` 产出，`team` 恒为 null（create）
*/
async function submitTeamDraft(api, target, draft) {
	return target.team == null ? api.createTeam(draft) : api.updateTeam(target.team.id, draft);
}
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
* 团队约定的字符上限（M16 / §26.3、D71）：与 Host `validation.ts` 的 `TEAM_PROMPT_MAX` 同口径。
* **上限按 `trim()` 后长度计**（Host 落库值也取 `trim()` 后文本：上限不能被首尾空白绕过，
* 内部换行原样保留，只削首尾）——Client 校验与提交都用 trim 值，计数展示仍用原文长度。
*/
var TEAM_PROMPT_MAX_LENGTH = 4e3;
/**
* 团队约定同步校验：**先 `trim()` 再算长度**，≤4000（含边界 4000）通过——与 Host
* `readTeamPrompt`（`value.trim()` → `text.length > TEAM_PROMPT_MAX`）逐字同口径。
* 首尾空白不算内容（Host 落库前会削掉），因此「首尾空白 + trim 后恰好 4000」放行；
* 「trim 后 4001」拒绝。纯空白 trim 成 `''` = 无约定（不注入）。
* 注意与 name/description 的 M5-2 #6 口径不同——那两个是「建议简短」，团队约定有硬上限。
*/
function validateTeamPrompt(prompt) {
	return prompt.trim().length > 4e3 ? "too-long" : null;
}
/**
* 读取团队的「团队约定」（M16 / §26.3、D71）：`teams.prompt` 是 M16 新增字段，旧 Host 的
* `GET /teams` 不返回它 → 运行时读到 undefined，一律归一成 `''`（= 不注入，§26.5 兼容口径）；
* 非字符串脏值同样归一，表单不会把非法值写回。
*
* **只做类型归一，不动首尾空白**：表单/计数要如实显示 Host 返回的原文；「trim 后计长」
* 只发生在校验（`validateTeamPrompt`）与提交（`teamDraftOf`）两处，与 Host 落库口径对齐。
*/
function teamPromptOf(team) {
	const raw = team?.prompt;
	return typeof raw === "string" ? raw : "";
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
/**
* 还没进分组的**启用**角色（添加下拉的数据源；保持 roles 的 sort 顺序）。
* M5 P1-6（Lead 裁定 enabled 真生效）：停用角色不出现在选择器里——`GET /roles` 不过滤
* （配置页要显示全部），过滤只发生在选择器候选与 enable 校验两侧。
*/
function selectableRoles(roles, selectedIds) {
	const selected = new Set(selectedIds);
	return roles.filter((role) => role.enabled && !selected.has(role.id));
}
/** 启用中的角色（hero 手选列表、手动入口是否出现的数据源） */
function enabledRoles(roles) {
	return roles.filter((role) => role.enabled);
}
/**
* 预分组卡片展示用（M5 I2）：把名册成员按「当前启用」拆成可编入与已停用两组。
* enable 会跳过停用成员（rooms.ts），卡片色点/计数必须与真实编入一致——否则卡片写
* 「2 名成员」、点开房间只有 1 名，与本次诚实性修复目标矛盾。
* @param members 预分组名册（team.roles，含 roleId）
* @param enabledIds 当前启用角色 id 集合（来自 GET /roles 的前端过滤）
* @returns enabled = 会被编入的成员（保持名册顺序）；disabledCount = 会被跳过的数量
*/
function splitEnabledMembers(members, enabledIds) {
	const enabled = members.filter((member) => enabledIds.has(member.roleId));
	return {
		enabled,
		disabledCount: members.length - enabled.length
	};
}
/** 角色侧插槽（编辑→被编辑角色原位；复制→源角色之后；新建→置顶；列表态→null） */
function roleFormSlot(roles, editing) {
	if (editing === null || editing === void 0) return null;
	if (editing.role !== null) {
		const index = roles.findIndex((role) => role.id === editing.role?.id);
		return index === -1 ? {
			index: 0,
			replace: false
		} : {
			index,
			replace: true
		};
	}
	const sourceId = editing.copyOf?.id;
	if (sourceId !== void 0) {
		const index = roles.findIndex((role) => role.id === sourceId);
		if (index !== -1) return {
			index: index + 1,
			replace: false
		};
	}
	return {
		index: 0,
		replace: false
	};
}
/** 预分组侧插槽（与角色侧完全同构：编辑→原位替换；复制→源分组之后；新建→置顶；列表态→null） */
function teamFormSlot(teams, editing) {
	if (editing === null || editing === void 0) return null;
	if (editing.team !== null) {
		const index = teams.findIndex((team) => team.id === editing.team?.id);
		return index === -1 ? {
			index: 0,
			replace: false
		} : {
			index,
			replace: true
		};
	}
	const sourceId = editing.copyOf?.id;
	if (sourceId !== void 0) {
		const index = teams.findIndex((team) => team.id === sourceId);
		if (index !== -1) return {
			index: index + 1,
			replace: false
		};
	}
	return {
		index: 0,
		replace: false
	};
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
/** preset 展示名：name 优先，缺省用 id（与 Host `GET /presets` 投影口径一致） */
function agentPresetLabel(entry) {
	return entry.name !== void 0 && entry.name !== "" ? entry.name : entry.id;
}
/**
* 角色表单的「Agent 组合」选项（设计 §20.3）：
* - 首项恒为「继承 Lead 的组合」（value=''，D36 缺省语义）；
* - catalog=null（尚未取到）：只给继承项 + 当前绑定值（标签用 id 原文，不误报「未找到」）；
* - `available:false`（预设服务降级）：只给继承项 + 当前绑定值，由调用方渲染一行降级提示；
* - `broken` 的 preset：标签加注「（不可用）」且 disabled（绑了它也派发不出去）；
* - 当前值不在列表（preset 已被移除 / 服务降级）：追加一项并标注，避免保存时把绑定静默重置成继承。
*/
function agentPresetOptions(catalog, current, t) {
	const options = [{
		value: "",
		label: t("roles.preset.inherit"),
		disabled: false,
		title: t("roles.preset.inheritHint")
	}];
	if (catalog !== null && catalog !== void 0 && catalog.available) {
		const seen = /* @__PURE__ */ new Set();
		for (const entry of catalog.presets) {
			if (seen.has(entry.id)) continue;
			seen.add(entry.id);
			const broken = entry.broken !== void 0 && entry.broken !== "";
			const label = broken ? `${agentPresetLabel(entry)}${t("roles.preset.broken")}` : agentPresetLabel(entry);
			const title = broken ? entry.broken : entry.description;
			options.push({
				value: entry.id,
				label,
				disabled: broken,
				...title === void 0 || title === "" ? {} : { title }
			});
		}
	}
	if (current !== "" && !options.some((option) => option.value === current)) {
		const known = catalog !== null && catalog !== void 0 && catalog.available;
		const label = known ? t("roles.preset.unknown", { id: current }) : current;
		const title = known ? t("roles.preset.unknownHint") : void 0;
		options.push({
			value: current,
			label,
			disabled: false,
			...title === void 0 ? {} : { title }
		});
	}
	return options;
}
/** 角色卡 preset 徽标（M9）：catalog 拿不到时退回 id 原文（不阻塞卡片渲染） */
function agentPresetBadge(presetId, catalog) {
	const entry = catalog !== null && catalog !== void 0 && catalog.available ? catalog.presets.find((candidate) => candidate.id === presetId) : void 0;
	if (entry === void 0) return {
		name: presetId,
		title: presetId,
		broken: false
	};
	const brokenText = entry.broken !== void 0 && entry.broken !== "" ? entry.broken : void 0;
	const parts = [presetId];
	if (entry.description !== void 0 && entry.description !== "") parts.push(entry.description);
	if (brokenText !== void 0) parts.push(brokenText);
	return {
		name: agentPresetLabel(entry),
		title: parts.join(" · "),
		broken: brokenText !== void 0
	};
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
/** 覆盖值归一：只认两个字面量；缺字段、空串、历史脏值一律 → `''`（未覆盖） */
function normalizeLifecycleOverride(raw) {
	return raw === "task" || raw === "resident" ? raw : "";
}
/** 覆盖值 → 表单两态（`''` / 脏值 = 常驻；`'task'` = 单任务） */
function lifecycleSelectValue(override) {
	return override === "task" ? "task" : "resident";
}
/** 成员的覆盖值（读 API 形状；旧后端缺字段 → `''`） */
function memberLifecycleOverride(entry) {
	return normalizeLifecycleOverride(entry.lifecycleOverride);
}
/**
* 成员的生效策略（卡片/名册展示）：只看分组覆盖值；未覆盖 = 常驻（M24 / D80：角色库不再有默认值）。
* 刻意**不读**服务端回传的生效值 `entry.lifecycle`——它是同一个覆盖值的派生投影，读它会让
* 「显示」依赖两个可能互相矛盾的字段（新 Client + 新 Host 下二者必然一致）。
*/
function memberEffectiveLifecycle(entry) {
	const override = memberLifecycleOverride(entry);
	return override === "" ? "resident" : override;
}
/** 会话策略文案（`team.members.lifecycle.<value>`，短标签） */
function memberLifecycleLabel(lifecycle, t) {
	return t(`team.members.lifecycle.${lifecycle}`);
}
/**
* 成员行的选项（value = 提交值）。M24 / D80：只有两态——常驻（缺省在前）→ 单任务。
* `''`（旧数据的未覆盖标记）在表单里按常驻显示，保存后写成显式的 `resident`。
*/
function teamLifecycleOverrideOptions(t) {
	return [{
		value: "resident",
		label: memberLifecycleLabel("resident", t)
	}, {
		value: "task",
		label: memberLifecycleLabel("task", t)
	}];
}
/** 成员行副标题：说明该策略的运行语义（常驻跨轮复用 / 单任务本轮复用、本轮结束退场） */
function memberLifecycleHint(override, t) {
	return t(lifecycleSelectValue(override) === "task" ? "team.members.lifecycle.taskHint" : "team.members.lifecycle.residentHint");
}
/**
* 表单当前值 → 提交草稿（provider/model/effort 去首尾空白；sort 由调用方解析后传入）。
* 抽成纯函数：提交 payload 的字段集合与 RoleFormValues 一一对应，测试可直测——否则
* 「表单加了 lifecycle、提交 payload 忘了带」这类漏字段只能靠渲染测试猜。
*/
function roleDraftOf(values, sort) {
	return {
		name: values.name,
		description: values.description,
		prompt: values.prompt,
		provider: values.provider.trim(),
		model: values.model.trim(),
		reasoningEffort: values.reasoningEffort.trim(),
		color: values.color,
		avatar: values.avatar,
		sort,
		enabled: values.enabled,
		agentPreset: values.agentPreset
	};
}
/**
* 头像入参归一（M11 / D41，与 lifecycle/agentPreset 的防御口径一致）：只有 8 个 allowlist id 才算显式值，
* 空串/缺字段/**非空但非法**（旧版本数据、脏数据）一律归一成 `''` =「自动」。
* 这样表单网格会选中「自动」、预览走名字散列、提交的 payload 永远不会把非法 id 写回服务端。
*/
function normalizeRoleAvatar(avatar) {
	return avatar !== null && avatar !== void 0 && isRoleAvatar(avatar) ? avatar : "";
}
/** 角色表单初值（新建/编辑统一；与 RoleForm 的 useState 初值逐字段同源） */
function roleFormValues(initial) {
	return {
		name: initial?.name ?? "",
		description: initial?.description ?? "",
		prompt: initial?.prompt ?? "",
		provider: initial?.provider ?? "",
		model: initial?.model ?? "",
		reasoningEffort: initial?.reasoningEffort ?? "",
		color: initial?.color ?? "blue",
		avatar: normalizeRoleAvatar(initial?.avatar),
		sortText: String(initial?.sort ?? 0),
		enabled: initial?.enabled ?? true,
		agentPreset: initial?.agentPreset ?? ""
	};
}
/** 角色表单是否被改动（与初值逐字段比较；颜色/启用开关/排序输入都算改动） */
function isRoleFormDirty(initial, values) {
	const base = roleFormValues(initial);
	for (const key of Object.keys(base)) if (base[key] !== values[key]) return true;
	return false;
}
/** 预分组表单初值（成员按 team_members.sort 归一，与 TeamForm 的 useState 初值同源） */
function teamFormValues(initial) {
	const memberLifecycles = {};
	if (initial !== null && initial !== void 0) for (const entry of initial.roles) memberLifecycles[entry.roleId] = lifecycleSelectValue(memberLifecycleOverride(entry));
	return {
		name: initial?.name ?? "",
		description: initial?.description ?? "",
		prompt: teamPromptOf(initial),
		memberIds: initial === null || initial === void 0 ? [] : teamMemberIds(initial),
		memberLifecycles,
		flowRoles: initial?.flowTemplate?.roles ?? [],
		flowRequireReview: initial?.flowTemplate?.requireReview ?? false
	};
}
/**
* 预分组表单值是否被改动（名称 / 描述 / 团队约定 / 成员集合与顺序 / 任一成员覆盖策略）。
* 抽成「以初值为基准」的形态：编辑态先 `teamFormValues(initial)` 再比较；复制的预填值
* 本身就是 `TeamFormValues`（由 `teamCopyTarget.initialValues` 产出），可直接当基准。
*/
function isTeamFormValuesDirty(base, values) {
	if (base.name !== values.name || base.description !== values.description) return true;
	if (base.prompt.trim() !== values.prompt.trim()) return true;
	if (base.memberIds.length !== values.memberIds.length) return true;
	if (base.memberIds.some((id, index) => id !== values.memberIds[index])) return true;
	if (values.memberIds.some((id) => lifecycleSelectValue(base.memberLifecycles[id] ?? "") !== lifecycleSelectValue(values.memberLifecycles[id] ?? ""))) return true;
	if (base.flowRequireReview !== values.flowRequireReview) return true;
	const baseRoles = new Set(base.flowRoles);
	const valueRoles = new Set(values.flowRoles);
	if (baseRoles.size !== valueRoles.size) return true;
	for (const role of valueRoles) if (!baseRoles.has(role)) return true;
	return false;
}
/** 预分组表单是否被改动（编辑初值 → TeamFormValues 后走 isTeamFormValuesDirty） */
function isTeamFormDirty(initial, values) {
	return isTeamFormValuesDirty(teamFormValues(initial), values);
}
/**
* 预分组表单当前值 → 提交草稿（M13：`members: [{roleId, lifecycle}]`，顺序即成员顺序）。
* 抽成纯函数：提交 payload 的字段集合与 TeamFormValues 一一对应，测试可直测——
* 避免「表单加了策略选择、提交忘了带」只能靠渲染测试猜。
*/
function teamDraftOf(values) {
	return {
		name: values.name,
		description: values.description,
		prompt: values.prompt.trim(),
		flowTemplate: values.flowRoles.length === 0 ? null : {
			roles: [...values.flowRoles],
			requireReview: values.flowRequireReview
		},
		members: values.memberIds.map((roleId) => ({
			roleId,
			lifecycle: lifecycleSelectValue(values.memberLifecycles[roleId] ?? "")
		}))
	};
}
/** 选择状态的浅拷贝（变更函数都返回新对象，绝不改入参） */
function cloneSelection(selection) {
	return {
		memberIds: [...selection.memberIds],
		memberLifecycles: { ...selection.memberLifecycles }
	};
}
/**
* 切换某成员的会话策略（成员行 `<select onChange>` 的纯逻辑）：值归一成两态
* （`'task'`；其余含 `''` / 脏值一律 `'resident'`），返回新状态、不改入参。
* roleId 不在名册里也照写（防御；渲染只遍历 memberIds，提交也不会带上它）。
*/
function withMemberLifecycle(selection, roleId, lifecycle) {
	const next = cloneSelection(selection);
	next.memberLifecycles[roleId] = lifecycleSelectValue(normalizeLifecycleOverride(lifecycle));
	return next;
}
/**
* 加入成员（「添加」按钮的纯逻辑）：空 id / 已在名册 → 原样返回（去重，顺序不变）；
* 否则追加到末尾，并把会话策略重置为缺省常驻（清掉此前移除同 id 的残留值）。
*/
function addTeamMember(selection, roleId) {
	const next = cloneSelection(selection);
	if (roleId === "" || selection.memberIds.includes(roleId)) return next;
	next.memberIds.push(roleId);
	next.memberLifecycles[roleId] = "resident";
	return next;
}
/** 移除成员（「移除」按钮的纯逻辑）：连带删除其覆盖值；不在名册 → 原样返回。 */
function removeTeamMember(selection, roleId) {
	const next = cloneSelection(selection);
	next.memberIds = next.memberIds.filter((id) => id !== roleId);
	delete next.memberLifecycles[roleId];
	return next;
}
/**
* 切换编辑对象是否需要先确认（M5-2 P1-7）：
* - currentId=undefined：当前没在编辑 → 直接切；
* - 表单没改 → 直接切；
* - 点的就是当前正在编辑的对象（同 id / 同为「新建」）→ 直接切（不打扰）；
* - 其余（编辑 A 时点 B / 点「新建」）→ 需要确认。
* @param currentId 当前编辑对象 id（null = 新建表单；undefined = 没在编辑）
* @param nextId 目标编辑对象 id（null = 新建）
* @param dirty 当前表单是否有未保存修改
*/
function editSwitchNeedsConfirm(currentId, nextId, dirty) {
	if (currentId === void 0 || !dirty) return false;
	return currentId !== nextId;
}
/**
* 只有最新一轮装载允许写 state：连续点「刷新」会交错两批 allSettled，先发的若后落地会把
* 新数据盖回旧值（混批）。装载时自增序号，落地前用它在 ui 层判定丢弃过期结果。
*/
function isLatestLoad(seq, latest) {
	return seq === latest;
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
/**
* 团队约定超限 → 三段式前两段文案（M16）：summary 带**实测（trim 后）字符数**，与校验口径
* 及 Host 的三段式一致（用户不用自己数列）。插值走 t 的 params；目前只有「超长」一个失败分支。
* @param count - `prompt.trim().length`（调用方传入；不要传原文长度，首尾空白不算内容）
*/
function teamPromptIssueText(count, t) {
	return {
		summary: t("team.promptError.tooLong.summary", {
			count,
			max: TEAM_PROMPT_MAX_LENGTH
		}),
		hint: t("team.promptError.tooLong.hint", { max: TEAM_PROMPT_MAX_LENGTH })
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
/** 复制名后缀（角色名禁空白 → 分隔用连字符；分组同后缀避免两张同名卡片分不清，§25.2） */
var COPY_SUFFIX = "-副本";
/**
* 下一个可用副本名（内部共用）：`<原名>-副本`，被占用则 `-副本2`、`-副本3`…
*
* **自动名占用判定统一 NOCASE**（角色 / 分组同一口径，M15 裁决 R2）：候选全名按大小写折叠后
* 与占用表比较——`X-副本` 存在时复制 `x` 得 `x-副本2`；而占用表里的 `X`（源名的大小写变体）
* 不挡首候选（比较的是候选全名，不是前缀），复制 `x` 仍得 `x-副本`。
* 显式 `name` 的规则**不同**（与既有 create 对齐）：角色重名由 `roles.name` NOCASE UNIQUE 拒绝，
* 分组重名允许——这两句口径不要混。
* @param takenNames 调用方给的名字表（不查库；页面数据即来源）
*/
function nextCopyNameOf(base, takenNames) {
	const taken = /* @__PURE__ */ new Set();
	for (const name of takenNames) taken.add(name.toLowerCase());
	const first = `${base}${COPY_SUFFIX}`;
	if (!taken.has(first.toLowerCase())) return first;
	let ordinal = 2;
	while (taken.has(`${first}${ordinal}`.toLowerCase())) ordinal += 1;
	return `${first}${ordinal}`;
}
/**
* 角色副本名（§25.2）：占用判定 **NOCASE**——与本插件 `roles.name COLLATE NOCASE UNIQUE`、
* @ 解析口径一致。显式 `name` 重名仍由 DB 拒绝（不静默改名）。
*/
function nextCopyName(base, takenNames) {
	return nextCopyNameOf(base, takenNames);
}
/**
* 分组副本名（§25.2）：自动名占用判定与角色**统一为 NOCASE**（同一套递增规则不出现两种口径，
* 否则 Client 预填名与 Host 自动名会在「仅大小写不同」的窄场景分叉）。
* 注意与显式 `name` 的差别：分组名无唯一约束、显式重名**允许**（与 create 对齐）。
* 保留独立导出是为了调用点语义清晰（角色 / 分组各自的名字表）。
*/
function nextTeamCopyName(base, takenNames) {
	return nextCopyNameOf(base, takenNames);
}
/**
* 源角色 → 新建表单的提交草稿（逐字段**原样**复制，不 trim、不改写：
* §25.1「除 id / name / 创建时间外逐字段原样复制」）。
*
* 兼容：旧 Host 的响应可能没有 M9/M11 之后新增的字段（agentPreset / avatar），
* 运行时按 Partial 读，缺字段按缺省语义降级（继承 Lead / 自动），不崩也不写 undefined。
* M24（D80）：角色不再有生命周期字段——复制也不再搬运会话策略。
* `name` 省略时保留原名（纯映射）；复制场景由调用方传入下一个可用副本名。
*/
function roleDraftFromRole(role, name) {
	const source = role;
	return {
		name: name ?? source.name ?? "",
		description: source.description ?? "",
		prompt: source.prompt ?? "",
		provider: source.provider ?? "",
		model: source.model ?? "",
		reasoningEffort: source.reasoningEffort ?? "",
		color: source.color ?? "blue",
		avatar: normalizeRoleAvatar(source.avatar),
		sort: typeof source.sort === "number" && Number.isFinite(source.sort) ? source.sort : 0,
		enabled: source.enabled ?? true,
		agentPreset: typeof source.agentPreset === "string" ? source.agentPreset : ""
	};
}
/** 成员排序值防御读取：缺字段/脏值按 0（与 teamMemberIds 的升序口径一致，但不产 NaN） */
function memberSort(entry) {
	const source = entry;
	return typeof source.sort === "number" && Number.isFinite(source.sort) ? source.sort : 0;
}
/**
* 源预分组 → 新建表单的提交草稿：`description` + **团队约定** + **成员顺序**（team_members.sort）
* + 逐成员会话策略（三态 `''` / `task` / `resident`，脏值/缺字段 → `''` 未覆盖）。
*
* 兼容：旧 Host 的成员条目可能没有 `lifecycleOverride`（M13 之前），一律按「未覆盖（常驻）」降级；
* 分组没有 `prompt` 字段（M16 之前）→ 归一成 `''`（`teamPromptOf`，§26.5）；形状不认识的成员条目
* （无 roleId）跳过而不是整包崩。
* 不改入参（内部先复制数组再排序）；`name` 省略时保留原名。
*/
function teamDraftFromTeam(team, name) {
	const source = team;
	const members = (Array.isArray(source.roles) ? [...source.roles] : []).filter((entry) => entry !== null && typeof entry === "object" && typeof entry.roleId === "string" && entry.roleId !== "").sort((left, right) => memberSort(left) - memberSort(right)).map((entry) => ({
		roleId: entry.roleId,
		lifecycle: normalizeLifecycleOverride(entry.lifecycleOverride)
	}));
	return {
		name: name ?? source.name ?? "",
		description: source.description ?? "",
		prompt: teamPromptOf(team),
		flowTemplate: team.flowTemplate ?? null,
		members
	};
}
/** 角色复制目标（view 的 requestEdit 直接吃这个形状） */
function roleCopyTarget(role, takenNames) {
	const draft = roleDraftFromRole(role, nextCopyName(role.name ?? "", takenNames));
	return {
		role: null,
		copyOf: role,
		initial: {
			...role,
			...draft,
			id: ""
		}
	};
}
/** 预分组复制目标（成员顺序即 team_members.sort；逐成员会话策略已归一成两态 + 团队约定已归一） */
function teamCopyTarget(team, takenNames) {
	const draft = teamDraftFromTeam(team, nextTeamCopyName(team.name ?? "", takenNames));
	const memberLifecycles = {};
	for (const member of draft.members) memberLifecycles[member.roleId] = lifecycleSelectValue(member.lifecycle);
	return {
		team: null,
		copyOf: team,
		initialValues: {
			name: draft.name,
			description: draft.description,
			prompt: draft.prompt,
			memberIds: draft.members.map((member) => member.roleId),
			memberLifecycles,
			flowRoles: draft.flowTemplate?.roles ?? [],
			flowRequireReview: draft.flowTemplate?.requireReview ?? false
		}
	};
}
//#endregion
//#region
/**
* 基础结构（所有头像共用，避免 8 份重复）：
* - 头部椭圆（cx 12 / cy 11.2 / rx 5.1 / ry 5.4，约等于 r5；尽量占满圆形色块，24px 下五官才不糊）
* - 肩部/半身弧（与头底相接，形成半身像）
* - 小嘴微笑弧（beard 造型隐藏，由胡子遮住）
*/
var HEAD = "M 12 5.8 C 9.2 5.8 6.9 8.2 6.9 11.2 C 6.9 14.3 9.2 16.6 12 16.6 C 14.8 16.6 17.1 14.3 17.1 11.2 C 17.1 8.2 14.8 5.8 12 5.8 Z";
var SHOULDERS = "M 5 21 C 5 18.1 8.1 16.3 12 16.3 C 15.9 16.3 19 18.1 19 21";
var MOUTH = "M 10.7 13.8 C 11.35 14.4 12.65 14.4 13.3 13.8";
/**
* 短直发：发际线贴头 + 额前**粗锯齿刘海**（2px 折线，24px 下也能看出「刘海」）+ 两鬓发丝。
* short / glasses / beard 共用这层短发型（三者再靠配饰区分）。
*/
var SHORT_HAIRLINE = "M 7.2 10.2 C 7.1 7.2 9.2 5 12 5 C 14.8 5 16.9 7.2 16.8 10.2";
/**
* 八个头像的造型表（键与 constants.ROLE_AVATARS 一一对应；写成 Record 让新增 id 时编译器提醒）。
* 全部是卡通人头：发型/配饰之外的头部、肩、眼、嘴由 RoleAvatar 统一画，配饰 path 只画差异部分。
* 区分特征刻意放大/加粗：选择器选项 30px、成员栏 20px、气泡 18px，小尺寸下必须一眼区分。
*/
var AVATAR_ART = {
	short: { features: [
		SHORT_HAIRLINE,
		{
			d: "M 7.8 8.2 L 9.3 9.3 L 10.6 8.4 L 11.9 9.3 L 13.2 8.4 L 14.5 9.3 L 16.1 8.2",
			width: 2
		},
		...["M 7.2 10.2 C 6.9 11.2 7 12.2 7.4 13", "M 16.8 10.2 C 17.1 11.2 17 12.2 16.6 13"]
	] },
	long: { features: [
		"M 6.6 10.8 C 6.5 6.4 8.9 3.9 12 3.9 C 15.1 3.9 17.5 6.4 17.4 10.8",
		{
			d: "M 6.6 10.2 C 4.9 13.6 4.5 17.8 5.1 21.6",
			width: 2
		},
		{
			d: "M 17.4 10.2 C 19.1 13.6 19.5 17.8 18.9 21.6",
			width: 2
		},
		"M 7.5 11.6 C 7 14.2 7.1 16.8 7.8 19.2",
		"M 16.5 11.6 C 17 14.2 16.9 16.8 16.2 19.2"
	] },
	bun: { features: [
		{
			d: "M 14.2 0.8 C 12.6 0.8 11.4 2 11.4 3.6 C 11.4 5.2 12.6 6.4 14.2 6.4 C 15.8 6.4 17 5.2 17 3.6 C 17 2 15.8 0.8 14.2 0.8 Z",
			width: 2
		},
		"M 9.2 6 C 10.8 5 12.8 4.8 14.2 5.3",
		"M 7.3 10 C 7.4 7 9.5 5.1 12 5.1 C 14.5 5.1 16.6 7 16.7 10"
	] },
	curly: { features: [{
		d: "M 5.4 10 C 4 7.8 5.6 5.1 7.8 5.6 C 7.3 3 9.8 1.6 11.7 3.2 C 12 1.4 13.2 1.4 13.5 3.2 C 15.4 1.6 17.9 3 17.4 5.6 C 19.6 5.1 21.2 7.8 19.8 10",
		width: 1.9
	}] },
	cap: { features: ["M 6.6 9.6 C 6.6 5.2 8.8 2.8 12 2.8 C 15.2 2.8 17.4 5.2 17.4 9.6", {
		d: "M 4.6 9.9 C 8 8.5 16 8.5 19.4 9.9",
		width: 2.8
	}] },
	glasses: { features: [
		SHORT_HAIRLINE,
		{
			d: "M 11.9 10.8 C 11.9 9.42 10.78 8.3 9.4 8.3 C 8.02 8.3 6.9 9.42 6.9 10.8 C 6.9 12.18 8.02 13.3 9.4 13.3 C 10.78 13.3 11.9 12.18 11.9 10.8 Z",
			width: 2.4
		},
		{
			d: "M 17.1 10.8 C 17.1 9.42 15.98 8.3 14.6 8.3 C 13.22 8.3 12.1 9.42 12.1 10.8 C 12.1 12.18 13.22 13.3 14.6 13.3 C 15.98 13.3 17.1 12.18 17.1 10.8 Z",
			width: 2.4
		},
		{
			d: "M 11.9 10.8 L 12.1 10.8",
			width: 2.4
		},
		{
			d: "M 6.9 10.8 L 5.8 10.2",
			width: 2.4
		},
		{
			d: "M 17.1 10.8 L 18.2 10.2",
			width: 2.4
		}
	] },
	beard: {
		hideMouth: true,
		features: [
			SHORT_HAIRLINE,
			{
				d: "M 6 11.3 C 6 15.8 8.5 18.3 12 18.3 C 15.5 18.3 18 15.8 18 11.3",
				width: 2.2
			},
			"M 7.3 12.2 C 8.1 14.7 9.8 16.1 12 16.3",
			"M 16.7 12.2 C 15.9 14.7 14.2 16.1 12 16.3",
			{
				d: "M 9.4 13 C 10.4 12.2 11.5 12.4 12 13.2 C 12.5 12.4 13.6 12.2 14.6 13",
				width: 2.4
			}
		]
	},
	headset: { features: [
		{
			d: "M 5.8 10.4 C 5.8 5.4 8.7 3.2 12 3.2 C 15.3 3.2 18.2 5.4 18.2 10.4",
			width: 2.6
		},
		{
			d: "M 7.6 8.8 C 5 8.8 3.8 10.3 3.8 12 L 3.8 13.4 C 3.8 15.1 5 16.4 7.6 16.4",
			width: 2.6
		},
		{
			d: "M 16.4 8.8 C 19 8.8 20.2 10.3 20.2 12 L 20.2 13.4 C 20.2 15.1 19 16.4 16.4 16.4",
			width: 2.6
		},
		{
			d: "M 19.4 16.2 C 18.2 18.2 16 19 13.6 18.6",
			width: 2.2
		}
	] }
};
/** 名字为空时自动头像的固定落点（新建角色还没起名时不要每次散列到随机头像） */
var EMPTY_NAME_AVATAR = "short";
function clampAvatarSize(size) {
	if (!Number.isFinite(size)) return 24;
	return Math.min(48, Math.max(16, Math.round(size)));
}
/**
* 存储值 + 角色名 → 实际要画的头像 id（纯逻辑，测试直测）：
* - 合法 allowlist id：原样使用（角色显式选过）；
* - 其余（空串 =「自动」、旧服务端未知值——含 v1.5.0 定稿前残留的旧 id、畸形数据）：按角色名稳定
*   散列取一个内置头像——同一 name 永远同一结果（FNV-1a，UTF-16 code unit 逐个混入），因此老角色
*   升级后自动有头像、不需要 Host 回填；name 为空串时固定用 short（新建角色未命名阶段不闪变）。
*/
function resolveAvatar(avatar, name) {
	if (isRoleAvatar(avatar)) return avatar;
	const nameText = typeof name === "string" ? name : "";
	if (nameText === "") return EMPTY_NAME_AVATAR;
	let hash = 2166136261;
	for (let index = 0; index < nameText.length; index += 1) {
		hash ^= nameText.charCodeAt(index);
		hash = Math.imul(hash, 16777619);
	}
	return ROLE_AVATARS[(hash >>> 0) % ROLE_AVATARS.length];
}
/**
* 角色头像（只展示，不交互）：外层 span 承载尺寸与染色（`data-color` → styles.tsx 的色族变量 +
* color-mix 底色圆），内部单色**线稿** SVG 用 `stroke: currentColor` 取到那支颜色。
* @param props.avatar 存储值（'' = 自动，按 name 散列；非法值同样退回自动）
* @param props.name 角色名（自动散列 + 缺省 title 用）
* @param props.color 颜色 token（ROLE_COLORS 之一；未知/空串退中性色）
* @param props.size 像素尺寸（缺省 24，收口在 16–48）
* @param props.className 追加类名（气泡作者行等局部布局用）
* @param props.title 悬停可访问名；旁边已有名字时传 '' 省略（避免重复念一遍）
*/
function RoleAvatar(props) {
	const size = clampAvatarSize(props.size ?? 24);
	const id = resolveAvatar(props.avatar, props.name);
	const art = AVATAR_ART[id];
	const color = isRoleColor(props.color) ? props.color : "";
	const className = props.className === void 0 || props.className === "" ? "ta-avatar" : `ta-avatar ${props.className}`;
	const title = props.title ?? props.name;
	return /* @__PURE__ */ react.createElement("span", {
		className,
		"data-avatar": id,
		"data-color": color,
		style: {
			width: size,
			height: size
		},
		title: title === "" ? void 0 : title
	}, /* @__PURE__ */ react.createElement("svg", {
		viewBox: "0 0 24 24",
		fill: "none",
		stroke: "currentColor",
		strokeWidth: 1.7,
		strokeLinecap: "round",
		strokeLinejoin: "round",
		"aria-hidden": "true",
		focusable: "false"
	}, /* @__PURE__ */ react.createElement("path", { d: HEAD }), /* @__PURE__ */ react.createElement("path", { d: SHOULDERS }), /* @__PURE__ */ react.createElement("circle", {
		cx: "9.9",
		cy: "10.8",
		r: "0.62",
		fill: "currentColor",
		stroke: "none"
	}), /* @__PURE__ */ react.createElement("circle", {
		cx: "14.1",
		cy: "10.8",
		r: "0.62",
		fill: "currentColor",
		stroke: "none"
	}), art.hideMouth !== true && /* @__PURE__ */ react.createElement("path", { d: MOUTH }), art.features.map((feature, index) => {
		const stroke = typeof feature === "string" ? { d: feature } : feature;
		return /* @__PURE__ */ react.createElement("path", {
			key: index,
			d: stroke.d,
			strokeWidth: "width" in stroke ? stroke.width : void 0
		});
	})));
}
/**
* 角色表单里的头像选择器（M11，只做受控展示；无 hook → 静态渲染/元素树直调都能测）：
* - 网格首位是第 9 个选项「自动」（存储值 `''` = 按角色名散列），其后才是 8 个内置头像；
*   语义与颜色色板同口径：`role="radiogroup"` + 原生 radio（方向键切换、`:has(input:focus-visible)` 焦点环）；
* - 选中态：`data-selected` 由受控值直接判定（自动态只选中「自动」那一项，不再把散列结果冒充显式选择）；
* - 40px 染色预览 + 名字；自动态再加一行「按名字自动：<头像名>」，让用户知道当前画的是哪个。
* @param props.avatar 受控值（`''` = 自动；由调用方 state 持有，提交走 roleDraftOf）
* @param props.onChange 选中某一项 → 新的存储值（自动项传 `''`）
*/
function RoleAvatarPicker(props) {
	const { t, avatar, name, color } = props;
	const disabled = props.disabled === true;
	const autoNote = t("roles.avatar.autoHint", { name: t(`roles.avatar.${resolveAvatar("", name)}`) });
	return /* @__PURE__ */ react.createElement("div", { className: "ta-field ta-field-wide" }, /* @__PURE__ */ react.createElement("span", { className: "ta-field-label" }, t("roles.avatar")), /* @__PURE__ */ react.createElement("div", {
		className: "ta-avatar-grid",
		role: "radiogroup",
		"aria-label": t("roles.avatar")
	}, /* @__PURE__ */ react.createElement("label", {
		className: "ta-avatar-option ta-avatar-option-auto",
		"data-selected": avatar === "" ? "true" : "false",
		title: autoNote
	}, /* @__PURE__ */ react.createElement("input", {
		type: "radio",
		name: "ta-role-avatar",
		value: "",
		checked: avatar === "",
		onChange: () => props.onChange(""),
		disabled,
		"aria-label": t("roles.avatar.auto")
	}), /* @__PURE__ */ react.createElement(RoleAvatar, {
		avatar: "",
		name,
		color,
		size: 30,
		title: ""
	}), /* @__PURE__ */ react.createElement("span", { className: "ta-avatar-option-label" }, t("roles.avatar.auto"))), ROLE_AVATARS.map((id) => {
		const label = t(`roles.avatar.${id}`);
		const selected = avatar === id;
		return /* @__PURE__ */ react.createElement("label", {
			key: id,
			className: "ta-avatar-option",
			"data-selected": selected ? "true" : "false",
			title: label
		}, /* @__PURE__ */ react.createElement("input", {
			type: "radio",
			name: "ta-role-avatar",
			value: id,
			checked: selected,
			onChange: () => props.onChange(id),
			disabled,
			"aria-label": label
		}), /* @__PURE__ */ react.createElement(RoleAvatar, {
			avatar: id,
			name,
			color,
			size: 30,
			title: ""
		}));
	})), /* @__PURE__ */ react.createElement("div", { className: "ta-avatar-preview" }, /* @__PURE__ */ react.createElement(RoleAvatar, {
		avatar,
		name,
		color,
		size: 40,
		title: t("roles.avatar.preview")
	}), /* @__PURE__ */ react.createElement("span", { className: "ta-avatar-preview-name" }, name.trim() === "" ? t("roles.avatar.previewEmpty") : name)), avatar === "" && /* @__PURE__ */ react.createElement("p", { className: "ta-avatar-auto-note" }, autoNote), /* @__PURE__ */ react.createElement("span", { className: "ta-field-hint" }, t("roles.avatar.hint")));
}
//#endregion
//#region
/** 浮层内的可聚焦元素选择器（禁用项与 aria-hidden 由 overlayFocusables 再过滤） */
var OVERLAY_FOCUSABLE_SELECTOR = "a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex=\"-1\"])";
/** 浮层内当前可聚焦的元素（文档顺序） */
function overlayFocusables(root) {
	if (root === null) return [];
	const nodes = root.querySelectorAll(OVERLAY_FOCUSABLE_SELECTOR);
	const focusable = [];
	for (const node of nodes) {
		if (node.hasAttribute("disabled")) continue;
		if (node.getAttribute("aria-hidden") === "true") continue;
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
function tabWrapTarget(count, currentIndex, shiftKey) {
	if (count === 0) return null;
	if (currentIndex < 0 || currentIndex >= count) return shiftKey ? count - 1 : 0;
	if (shiftKey) return currentIndex === 0 ? count - 1 : null;
	return currentIndex === count - 1 ? 0 : null;
}
/**
* 浮层焦点管理 hook（见文件头）。调用方负责把 rootRef 挂到浮层根节点上
* （`<div className="ta-dialog" ref={rootRef} …>`）。
*/
function useOverlayFocus(options) {
	const { active, rootRef, onClose } = options;
	const closeRef = react.useRef(onClose);
	closeRef.current = onClose;
	react.useEffect(() => {
		if (!active) return;
		const root = rootRef.current;
		if (root === null || typeof document === "undefined") return;
		const previous = document.activeElement;
		overlayFocusables(root)[0]?.focus();
		const onKeyDown = (event) => {
			if (event.key === "Escape") {
				const close = closeRef.current;
				if (close === void 0) return;
				event.stopPropagation();
				close();
				return;
			}
			if (event.key !== "Tab") return;
			const items = overlayFocusables(root);
			const currentIndex = items.indexOf(document.activeElement);
			const target = tabWrapTarget(items.length, currentIndex, event.shiftKey);
			if (target === null) return;
			event.preventDefault();
			items[target]?.focus();
		};
		document.addEventListener("keydown", onKeyDown, true);
		return () => {
			document.removeEventListener("keydown", onKeyDown, true);
			if (previous !== null && previous.isConnected && typeof previous.focus === "function") previous.focus();
		};
	}, [active, rootRef]);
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
/** 一次性结果提示的自动清除时长（P2：删除成功的 notice 不再永久占位） */
var NOTICE_CLEAR_MS = 3e3;
/**
* 一次性结果提示（删除成功等）：文案设定后 3s 自动清。
* 用 P2 「notice 永不过期」的收口——视图层不必自己写定时器。
* @returns [当前文案, 设置函数]（设 null 立即清）
*/
function useTransientNotice(timeoutMs = NOTICE_CLEAR_MS) {
	const [notice, setNotice] = react.useState(null);
	react.useEffect(() => {
		if (notice === null) return;
		const timer = setTimeout(() => {
			setNotice(null);
		}, timeoutMs);
		return () => {
			clearTimeout(timer);
		};
	}, [notice, timeoutMs]);
	return [notice, setNotice];
}
/**
* 确认对话框：遮罩 + 卡片 + 取消/确认。确认按钮可置 busy（删除请求在飞时防双击）。
* 点击遮罩或取消即退出；键盘/焦点（Esc 关闭、聚焦首个按钮、Tab 循环、关闭后焦点回归
* 触发元素）由 P1-8 的 useOverlayFocus 统一接管——busy 期间 Esc 不动作（与遮罩点击同口径）。
*/
function ConfirmDialog(props) {
	const dialogRef = react.useRef(null);
	useOverlayFocus({
		active: true,
		rootRef: dialogRef,
		onClose: props.busy === true ? void 0 : props.onCancel
	});
	return /* @__PURE__ */ react.createElement("div", {
		className: "ta-dialog-mask",
		onClick: props.busy === true ? void 0 : props.onCancel
	}, /* @__PURE__ */ react.createElement("div", {
		ref: dialogRef,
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
	/** M15：源角色名（undefined = 普通新建/编辑；非 undefined = 复制打开的新建表单） */
	const copyOf = props.copyOf;
	const [name, setName] = react.useState(initial?.name ?? "");
	const [description, setDescription] = react.useState(initial?.description ?? "");
	const [prompt, setPrompt] = react.useState(initial?.prompt ?? "");
	const [provider, setProvider] = react.useState(initial?.provider ?? "");
	const [model, setModel] = react.useState(initial?.model ?? "");
	const [reasoningEffort, setReasoningEffort] = react.useState(initial?.reasoningEffort ?? "");
	const [color, setColor] = react.useState(initial?.color ?? "blue");
	/** M11：内置卡通头像 id（空串 = 自动；非法值归一成自动，与 roleFormValues 同源） */
	const [avatar, setAvatar] = react.useState(normalizeRoleAvatar(initial?.avatar));
	const [sortText, setSortText] = react.useState(String(initial?.sort ?? 0));
	const [enabled, setEnabled] = react.useState(initial?.enabled ?? true);
	/** M9：Agent 组合（preset id；空串 = 继承 Lead，与 logic.roleFormValues 同源） */
	const [agentPreset, setAgentPreset] = react.useState(initial?.agentPreset ?? "");
	/** 首次提交后才显示内联校验错误（输入过程中不打扰） */
	const [attempted, setAttempted] = react.useState(false);
	const [busy, setBusy] = react.useState(false);
	const nameIssue = validateRoleName(name);
	const nameError = attempted && nameIssue !== null ? roleNameIssueText(nameIssue, t) : null;
	const sortValue = parseSortInput(sortText);
	const sortError = attempted && sortValue === null ? sortIssueText(t) : null;
	const values = {
		name,
		description,
		prompt,
		provider,
		model,
		reasoningEffort,
		color,
		avatar,
		sortText,
		enabled,
		agentPreset
	};
	const dirty = isRoleFormDirty(initial, values);
	const reportDirty = props.onDirtyChange;
	react.useEffect(() => {
		reportDirty?.(dirty);
	}, [dirty, reportDirty]);
	const freeText = catalogEmpty(props.models);
	const providerChoices = providerOptions(props.models, provider);
	const modelChoices = modelOptionsFor(props.models, provider, model);
	const effortChoices = effortOptionsFor(props.models, provider, model, reasoningEffort);
	const presetOptions = agentPresetOptions(props.presetCatalog, agentPreset, t);
	const presetUnavailable = props.presetCatalog !== null && props.presetCatalog !== void 0 && !props.presetCatalog.available;
	const isCopy = copyOf !== void 0;
	const title = isCopy ? t("roles.copy.title") : initial === null || initial === void 0 ? t("roles.new") : t("roles.edit");
	const submit = async (event) => {
		event.preventDefault();
		setAttempted(true);
		if (nameIssue !== null || sortValue === null) return;
		setBusy(true);
		try {
			if (!await props.onSubmit(roleDraftOf(values, sortValue))) setBusy(false);
		} catch {
			setBusy(false);
		}
	};
	return /* @__PURE__ */ react.createElement("form", {
		className: "ta-form",
		onSubmit: (event) => void submit(event),
		"aria-label": title
	}, /* @__PURE__ */ react.createElement("h3", { className: "ta-form-title" }, title), isCopy && /* @__PURE__ */ react.createElement("p", { className: "ta-form-note" }, t("roles.copy.source", { name: copyOf })), /* @__PURE__ */ react.createElement("label", { className: "ta-field" }, /* @__PURE__ */ react.createElement("span", { className: "ta-field-label" }, t("form.name"), " *"), /* @__PURE__ */ react.createElement("input", {
		className: "ta-input",
		value: name,
		onChange: (event) => setName(event.target.value),
		disabled: busy,
		autoComplete: "off"
	}), /* @__PURE__ */ react.createElement("span", { className: "ta-field-hint" }, t("form.name.hint")), nameError !== null && /* @__PURE__ */ react.createElement("span", {
		className: "ta-field-error",
		role: "alert"
	}, /* @__PURE__ */ react.createElement("span", { className: "ta-field-error-summary" }, nameError.summary), /* @__PURE__ */ react.createElement("span", { className: "ta-field-error-hint" }, nameError.hint))), /* @__PURE__ */ react.createElement("label", { className: "ta-field" }, /* @__PURE__ */ react.createElement("span", { className: "ta-field-label" }, t("form.description")), /* @__PURE__ */ react.createElement("input", {
		className: "ta-input",
		value: description,
		onChange: (event) => setDescription(event.target.value),
		disabled: busy
	}), /* @__PURE__ */ react.createElement("span", { className: "ta-field-hint" }, t("form.description.hint"))), /* @__PURE__ */ react.createElement("label", { className: "ta-field ta-field-wide" }, /* @__PURE__ */ react.createElement("span", { className: "ta-field-label" }, t("form.prompt")), /* @__PURE__ */ react.createElement("textarea", {
		className: "ta-input ta-textarea",
		value: prompt,
		onChange: (event) => setPrompt(event.target.value),
		disabled: busy,
		rows: 4
	}), /* @__PURE__ */ react.createElement("span", { className: "ta-field-hint" }, t("form.prompt.hint"))), /* @__PURE__ */ react.createElement("label", { className: "ta-field" }, /* @__PURE__ */ react.createElement("span", { className: "ta-field-label" }, t("form.agentPreset")), /* @__PURE__ */ react.createElement("select", {
		className: "ta-select",
		value: agentPreset,
		onChange: (event) => setAgentPreset(event.target.value),
		disabled: busy
	}, presetOptions.map((option) => /* @__PURE__ */ react.createElement("option", {
		key: option.value,
		value: option.value,
		disabled: option.disabled,
		title: option.title
	}, option.label))), /* @__PURE__ */ react.createElement("span", { className: "ta-field-hint" }, t("form.agentPreset.hint")), presetUnavailable && /* @__PURE__ */ react.createElement("span", {
		className: "ta-field-hint",
		role: "status"
	}, props.presetCatalog?.reason !== void 0 && props.presetCatalog.reason !== "" ? t("roles.preset.unavailableReason", { reason: props.presetCatalog.reason }) : t("roles.preset.unavailable"))), freeText ? /* @__PURE__ */ react.createElement(react.Fragment, null, /* @__PURE__ */ react.createElement("p", { className: "ta-form-note" }, t("form.freeNote")), /* @__PURE__ */ react.createElement("label", { className: "ta-field" }, /* @__PURE__ */ react.createElement("span", { className: "ta-field-label" }, t("form.provider")), /* @__PURE__ */ react.createElement("input", {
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
	}, value === "" ? t("form.followLead") : value))), provider === "" && /* @__PURE__ */ react.createElement("span", { className: "ta-field-hint" }, t("form.pickProviderFirst"))), /* @__PURE__ */ react.createElement("label", { className: "ta-field" }, /* @__PURE__ */ react.createElement("span", { className: "ta-field-label" }, t("form.effort")), /* @__PURE__ */ react.createElement("select", {
		className: "ta-select",
		value: reasoningEffort,
		onChange: (event) => setReasoningEffort(event.target.value),
		disabled: busy || model === ""
	}, effortChoices.map((value) => /* @__PURE__ */ react.createElement("option", {
		key: value,
		value
	}, value === "" ? t("form.followLead") : value))), model === "" && /* @__PURE__ */ react.createElement("span", { className: "ta-field-hint" }, t("form.pickModelFirst")))), /* @__PURE__ */ react.createElement("div", { className: "ta-field" }, /* @__PURE__ */ react.createElement("span", { className: "ta-field-label" }, t("form.color")), /* @__PURE__ */ react.createElement("div", {
		className: "ta-swatches",
		role: "radiogroup",
		"aria-label": t("form.color")
	}, ROLE_COLORS.map((token) => {
		const label = t(`role.color.${token}`);
		return /* @__PURE__ */ react.createElement("label", {
			key: token,
			className: "ta-swatch",
			title: label
		}, /* @__PURE__ */ react.createElement("input", {
			type: "radio",
			name: "ta-role-color",
			value: token,
			checked: color === token,
			onChange: () => setColor(token),
			disabled: busy,
			"aria-label": label
		}), /* @__PURE__ */ react.createElement("span", {
			className: "ta-swatch-dot",
			"data-color": token,
			"aria-hidden": "true"
		}));
	})), /* @__PURE__ */ react.createElement("span", { className: "ta-field-hint" }, t("form.color.hint"))), /* @__PURE__ */ react.createElement(RoleAvatarPicker, {
		t,
		avatar,
		name,
		color,
		disabled: busy,
		onChange: setAvatar
	}), /* @__PURE__ */ react.createElement("div", { className: "ta-form-row" }, /* @__PURE__ */ react.createElement("label", { className: "ta-field" }, /* @__PURE__ */ react.createElement("span", { className: "ta-field-label" }, t("form.sort")), /* @__PURE__ */ react.createElement("input", {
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
/**
* 卡片列表区（空态判定 + 卡片 / 内联表单编排）：抽成无 hook 的渲染函数，视图与测试共用同一段标记。
*
* v1.10.2（用户澄清的手风琴式，取代 v1.10.1 的「隐藏被编辑卡片」）：表单与卡片在**同一条**
* `<ul class="ta-cards">` 里，表单放 `<li>` 中并按角色位置插槽（`logic.roleFormSlot`）：
* - 编辑第 N 项 → 表单**替换**第 N 项卡片（前 1..N-1 在上、后 N+1.. 在下）；
* - 新建 → 表单置顶（所有卡片之前，观感与升级前一致）；
* - 复制 → 表单插在**源角色之后**（源卡片保留）；源不在列表 → 退回置顶；
* - 列表态（editing 为 null）→ 不渲染表单。
* 空态条件保持原样（`props.roles.length === 0 && editing === null`）；列表非空或正在新建/复制时
* 不再出现空态文案。取消/保存后视图把 editing 置 null，表单随之消失、卡片回到原位。
*/
function renderRoleCards(props) {
	const { t } = props;
	if (props.roles.length === 0 && props.editing === null) return /* @__PURE__ */ react.createElement(EmptyState, {
		title: t("roles.empty.title"),
		hint: t("roles.empty.hint"),
		actionLabel: t("roles.new"),
		onAction: props.onNew
	});
	const slot = props.form === void 0 || props.form === null ? null : roleFormSlot(props.roles, props.editing);
	const items = [];
	const formItem = /* @__PURE__ */ react.createElement("li", { key: "inline-form" }, props.form);
	props.roles.forEach((role, index) => {
		if (slot !== null && slot.index === index) {
			items.push(formItem);
			if (slot.replace) return;
		}
		const presetBadge = typeof role.agentPreset === "string" && role.agentPreset !== "" ? agentPresetBadge(role.agentPreset, props.presetCatalog) : null;
		items.push(/* @__PURE__ */ react.createElement("li", {
			key: role.id,
			className: "ta-card",
			"data-enabled": role.enabled ? "true" : "false"
		}, /* @__PURE__ */ react.createElement("div", { className: "ta-card-head" }, /* @__PURE__ */ react.createElement(RoleAvatar, {
			avatar: role.avatar,
			name: role.name,
			color: role.color,
			title: ""
		}), /* @__PURE__ */ react.createElement("span", { className: "ta-card-name" }, role.name), /* @__PURE__ */ react.createElement("span", {
			className: "ta-badge",
			"data-kind": role.enabled ? "enabled" : "disabled"
		}, role.enabled ? t("roles.badge.enabled") : t("roles.badge.disabled")), presetBadge !== null && /* @__PURE__ */ react.createElement("span", {
			className: "ta-badge",
			"data-kind": "preset",
			"data-broken": presetBadge.broken ? "true" : void 0,
			title: presetBadge.title
		}, t("roles.preset.badge", { name: presetBadge.name })), /* @__PURE__ */ react.createElement("span", { className: "ta-card-sort" }, t("roles.sort", { sort: role.sort })), /* @__PURE__ */ react.createElement("span", { className: "ta-card-actions" }, /* @__PURE__ */ react.createElement("button", {
			type: "button",
			className: "ta-btn",
			onClick: () => props.onEdit(role)
		}, t("roles.edit")), /* @__PURE__ */ react.createElement("button", {
			type: "button",
			className: "ta-btn",
			onClick: () => props.onCopy(role)
		}, t("roles.copy")), /* @__PURE__ */ react.createElement("button", {
			type: "button",
			className: "ta-btn ta-btn-ghost-danger",
			onClick: () => props.onDelete(role)
		}, t("roles.delete")))), role.description !== "" && /* @__PURE__ */ react.createElement("p", { className: "ta-card-desc" }, role.description), /* @__PURE__ */ react.createElement("p", { className: "ta-card-model" }, roleModelBadgeText(role, t))));
	});
	if (slot !== null && !slot.replace && slot.index >= props.roles.length) items.push(formItem);
	return /* @__PURE__ */ react.createElement("ul", { className: "ta-cards" }, items);
}
/** 角色视图（列卡片 + 表单 + 删除确认） */
function RolesView(props) {
	const { t, api } = props;
	/** M9：Agent 组合目录（null = 尚未取到）；与角色列表并行装载，失败/不可用只降级下拉 */
	const [presetCatalog, setPresetCatalog] = react.useState(null);
	const loadPresetsRef = react.useRef(props.loadPresets ?? fetchAgentPresets);
	react.useEffect(() => {
		let active = true;
		(async () => {
			try {
				const catalog = await loadPresetsRef.current();
				if (active) setPresetCatalog(catalog);
			} catch {
				if (active) setPresetCatalog({
					available: false,
					presets: []
				});
			}
		})();
		return () => {
			active = false;
		};
	}, []);
	/** null = 列表态；{ role: null } = 新建；{ role: Role } = 编辑；{ role: null, copyOf, initial } = 复制 */
	const [editing, setEditing] = react.useState(null);
	const [deleting, setDeleting] = react.useState(null);
	const [deleteBusy, setDeleteBusy] = react.useState(false);
	const [error, setError] = react.useState(null);
	const [notice, setNotice] = useTransientNotice();
	const dirtyRef = react.useRef(false);
	/** 表单脏状态的渲染态副本（ref 不触发重渲染；M5：切视图前要据此上报 config-page） */
	const [formDirty, setFormDirty] = react.useState(false);
	const [pendingEdit, setPendingEdit] = react.useState(null);
	const onDirtyChange = react.useCallback((dirty) => {
		dirtyRef.current = dirty;
		setFormDirty(dirty);
	}, []);
	/** 视图级脏 = 正在编辑且表单有改动；config-page 切视图前用它拦一手 */
	const editingDirty = editing !== null && formDirty;
	const reportViewDirty = props.onDirtyChange;
	react.useEffect(() => {
		reportViewDirty?.(editingDirty);
	}, [editingDirty, reportViewDirty]);
	const closeForm = () => {
		setEditing(null);
		setError(null);
	};
	/**
	* 切换编辑对象（新建/编辑/复制都走这里）：脏则先确认。
	* 口径沿用既有的「新建 → 新建」：目标 id 都为 null（例如从一个复制/新建切到另一个复制/新建）
	* 时不弹确认、未保存草稿静默丢弃——`editSwitchNeedsConfirm` 只比较实体 id，不比较复制来源。
	*/
	const requestEdit = (next) => {
		if (editSwitchNeedsConfirm(editing === null ? void 0 : editing.role?.id ?? null, next.role?.id ?? null, dirtyRef.current)) {
			setPendingEdit(next);
			return;
		}
		setNotice(null);
		setError(null);
		setEditing(next);
	};
	/**
	* M15（§25.3 / D69、D70）：「复制」= 打开**新建**表单并按源角色预填（不落库）。
	* 零副作用的保证落在 `roleCopyTarget`：`role: null` → 保存走 create（`submitRoleDraft` 分派）；
	* 打开/取消都不发请求，不预建行。名字预填下一个可用后缀名
	* （`<原名>-副本`，占用则 `-副本2`…，角色名按 NOCASE 判定占用）。
	* 复制态之间互切沿用「新建 → 新建」口径：静默丢弃未保存草稿、不弹确认。
	*/
	const requestCopy = (role) => {
		requestEdit(roleCopyTarget(role, props.roles.map((item) => item.name)));
	};
	const submitRole = async (draft) => {
		setNotice(null);
		setError(null);
		const result = await submitRoleDraft(api, editing ?? { role: null }, draft);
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
			requestEdit({ role: null });
		}
	}, t("roles.new"))), error !== null && /* @__PURE__ */ react.createElement(ErrorBanner, {
		view: classifyTaError(error),
		t
	}), notice !== null && /* @__PURE__ */ react.createElement(NoticeLine, { text: notice }), pendingEdit !== null && /* @__PURE__ */ react.createElement(ConfirmDialog, {
		title: t("form.discard.title"),
		body: t("form.discard.body"),
		confirmLabel: t("form.discard.confirm"),
		cancelLabel: t("form.discard.cancel"),
		onConfirm: () => {
			const next = pendingEdit;
			setPendingEdit(null);
			dirtyRef.current = false;
			setNotice(null);
			setError(null);
			setEditing(next);
		},
		onCancel: () => setPendingEdit(null)
	}), renderRoleCards({
		t,
		roles: props.roles,
		editing,
		presetCatalog,
		form: editing === null ? null : /* @__PURE__ */ react.createElement(RoleForm, {
			key: editing.role?.id ?? (editing.copyOf !== void 0 ? `copy-${editing.copyOf.id}` : "new"),
			t,
			models: props.models,
			presetCatalog,
			initial: editing.initial ?? editing.role,
			copyOf: editing.copyOf?.name,
			onSubmit: submitRole,
			onCancel: closeForm,
			onDirtyChange
		}),
		onNew: () => requestEdit({ role: null }),
		onEdit: (role) => requestEdit({ role }),
		onCopy: requestCopy,
		onDelete: (role) => {
			setNotice(null);
			setError(null);
			setDeleting(role);
		}
	}), deleting !== null && /* @__PURE__ */ react.createElement(ConfirmDialog, {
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
/**
* 成员行「会话策略」select 的 onChange 处理器（M13 / F3）。
*
* TeamForm 把它直接接在 `select.onChange` 上（只把返回的新状态落进两个 setState）：
* 事件 raw value 先归一再走 `withMemberLifecycle`，返回 `{memberIds, memberLifecycles}` 新状态。
* 导出为组件层可直测的接线点——仓库没有 DOM 渲染器时，测试直接调它并沿
* 「切换 → 组件状态 → 提交 payload」整链断言（覆盖 → 跟随 / 跟随 → 覆盖 两个方向），
* 同时静态断言渲染出的每个成员 select 都真的挂了 onChange（接线被删会红）。
*/
function applyMemberLifecycleChange(selection, roleId, rawValue) {
	return withMemberLifecycle(selection, roleId, rawValue);
}
/** 预分组表单（新建/编辑复用）：名称必填、描述、成员角色有序多选 */
function TeamForm(props) {
	const { t, initial } = props;
	/** M15：源预分组名（undefined = 普通新建/编辑；非 undefined = 复制打开的新建表单） */
	const copyOf = props.copyOf;
	const initialValues = props.initialValues ?? teamFormValues(initial);
	const [name, setName] = react.useState(initialValues.name);
	const [description, setDescription] = react.useState(initialValues.description);
	/** M16（§26.4 / D71）：分组级团队约定——空串 = 不注入；开房时固化进房间 */
	const [prompt, setPrompt] = react.useState(initialValues.prompt);
	const [memberIds, setMemberIds] = react.useState([...initialValues.memberIds]);
	/** M13 / M24：成员会话策略（key = roleId；表单只持有两态，缺 key 视为常驻） */
	const [memberLifecycles, setMemberLifecycles] = react.useState(() => ({ ...initialValues.memberLifecycles }));
	const [pendingAdd, setPendingAdd] = react.useState("");
	/** M26（§33.3 / D82）：流程角色名（顺序无意义）+ 是否要求方案审阅 */
	const [flowRoles, setFlowRoles] = react.useState([...initialValues.flowRoles]);
	const [flowRequireReview, setFlowRequireReview] = react.useState(initialValues.flowRequireReview);
	/** 首次提交后才显示内联校验错误 */
	const [attempted, setAttempted] = react.useState(false);
	const [busy, setBusy] = react.useState(false);
	const nameIssue = validateTeamName(name);
	const nameError = attempted && nameIssue !== null ? teamNameIssueText(nameIssue, t) : null;
	const promptLength = prompt.trim().length;
	const promptIssue = validateTeamPrompt(prompt);
	const promptError = promptIssue !== null ? teamPromptIssueText(promptLength, t) : null;
	const candidates = selectableRoles(props.roles, memberIds);
	const roleById = react.useMemo(() => new Map(props.roles.map((role) => [role.id, role])), [props.roles]);
	const lifecycleChoices = teamLifecycleOverrideOptions(t);
	const hasEnabledRoles = props.roles.some((role) => role.enabled);
	const isCopy = copyOf !== void 0;
	const title = isCopy ? t("teams.copy.title") : initial === null || initial === void 0 ? t("teams.new") : t("teams.edit");
	const values = {
		name,
		description,
		prompt,
		memberIds,
		memberLifecycles,
		flowRoles: flowRoles.filter((roleName) => memberIds.some((id) => (roleById.get(id)?.name ?? id) === roleName)),
		flowRequireReview
	};
	const dirty = props.initialValues !== void 0 ? isTeamFormValuesDirty(props.initialValues, values) : isTeamFormDirty(initial, values);
	const reportDirty = props.onDirtyChange;
	react.useEffect(() => {
		reportDirty?.(dirty);
	}, [dirty, reportDirty]);
	const addPending = () => {
		if (pendingAdd === "" || memberIds.includes(pendingAdd)) return;
		const next = addTeamMember({
			memberIds,
			memberLifecycles
		}, pendingAdd);
		setMemberIds(next.memberIds);
		setMemberLifecycles(next.memberLifecycles);
		setPendingAdd("");
	};
	const removeMember = (roleId) => {
		const next = removeTeamMember({
			memberIds,
			memberLifecycles
		}, roleId);
		setMemberIds(next.memberIds);
		setMemberLifecycles(next.memberLifecycles);
	};
	const setMemberLifecycle = (roleId, rawValue) => {
		const next = applyMemberLifecycleChange({
			memberIds,
			memberLifecycles
		}, roleId, rawValue);
		setMemberIds(next.memberIds);
		setMemberLifecycles(next.memberLifecycles);
	};
	const submit = async (event) => {
		event.preventDefault();
		setAttempted(true);
		if (nameIssue !== null || promptIssue !== null) return;
		setBusy(true);
		try {
			if (!await props.onSubmit(teamDraftOf(values))) setBusy(false);
		} catch {
			setBusy(false);
		}
	};
	return /* @__PURE__ */ react.createElement("form", {
		className: "ta-form",
		onSubmit: (event) => void submit(event),
		"aria-label": title
	}, /* @__PURE__ */ react.createElement("h3", { className: "ta-form-title" }, title), isCopy && /* @__PURE__ */ react.createElement("p", { className: "ta-form-note" }, t("teams.copy.source", { name: copyOf })), /* @__PURE__ */ react.createElement("label", { className: "ta-field" }, /* @__PURE__ */ react.createElement("span", { className: "ta-field-label" }, t("form.name"), " *"), /* @__PURE__ */ react.createElement("input", {
		className: "ta-input",
		value: name,
		onChange: (event) => setName(event.target.value),
		disabled: busy,
		autoComplete: "off"
	}), /* @__PURE__ */ react.createElement("span", { className: "ta-field-hint" }, t("team.name.hint")), nameError !== null && /* @__PURE__ */ react.createElement("span", {
		className: "ta-field-error",
		role: "alert"
	}, /* @__PURE__ */ react.createElement("span", { className: "ta-field-error-summary" }, nameError.summary), /* @__PURE__ */ react.createElement("span", { className: "ta-field-error-hint" }, nameError.hint))), /* @__PURE__ */ react.createElement("label", { className: "ta-field" }, /* @__PURE__ */ react.createElement("span", { className: "ta-field-label" }, t("form.description")), /* @__PURE__ */ react.createElement("input", {
		className: "ta-input",
		value: description,
		onChange: (event) => setDescription(event.target.value),
		disabled: busy
	}), /* @__PURE__ */ react.createElement("span", { className: "ta-field-hint" }, t("team.description.hint"))), /* @__PURE__ */ react.createElement("label", { className: "ta-field ta-field-wide" }, /* @__PURE__ */ react.createElement("span", { className: "ta-field-label" }, t("team.prompt")), /* @__PURE__ */ react.createElement("textarea", {
		className: "ta-input ta-textarea",
		value: prompt,
		onChange: (event) => setPrompt(event.target.value),
		disabled: busy,
		rows: 4
	}), /* @__PURE__ */ react.createElement("span", { className: "ta-field-hint" }, t("team.prompt.count", {
		count: promptLength,
		max: TEAM_PROMPT_MAX_LENGTH
	})), /* @__PURE__ */ react.createElement("span", { className: "ta-field-hint" }, t("team.prompt.hint")), promptError !== null && /* @__PURE__ */ react.createElement("span", {
		className: "ta-field-error",
		role: "alert"
	}, /* @__PURE__ */ react.createElement("span", { className: "ta-field-error-summary" }, promptError.summary), /* @__PURE__ */ react.createElement("span", { className: "ta-field-error-hint" }, promptError.hint))), /* @__PURE__ */ react.createElement("div", { className: "ta-field ta-field-wide" }, /* @__PURE__ */ react.createElement("span", { className: "ta-field-label" }, t("team.flow.label")), /* @__PURE__ */ react.createElement("span", { className: "ta-field-hint" }, t("team.flow.hint")), memberIds.length === 0 ? /* @__PURE__ */ react.createElement("p", { className: "ta-form-note" }, t("team.flow.noMembers")) : /* @__PURE__ */ react.createElement("div", { className: "ta-checkboxes" }, memberIds.map((roleId) => {
		const roleName = roleById.get(roleId)?.name ?? roleId;
		const checked = flowRoles.includes(roleName);
		return /* @__PURE__ */ react.createElement("label", {
			key: roleId,
			className: "ta-checkbox"
		}, /* @__PURE__ */ react.createElement("input", {
			type: "checkbox",
			checked,
			disabled: busy,
			onChange: () => {
				setFlowRoles((current) => current.includes(roleName) ? current.filter((name) => name !== roleName) : [...current, roleName]);
			}
		}), /* @__PURE__ */ react.createElement("span", null, roleName));
	})), /* @__PURE__ */ react.createElement("label", { className: "ta-switch" }, /* @__PURE__ */ react.createElement("input", {
		type: "checkbox",
		checked: flowRequireReview,
		disabled: busy || flowRoles.length === 0,
		onChange: (event) => setFlowRequireReview(event.target.checked)
	}), /* @__PURE__ */ react.createElement("span", null, t("team.flow.requireReview"))), /* @__PURE__ */ react.createElement("span", { className: "ta-field-hint" }, t("team.flow.requireReviewHint"))), /* @__PURE__ */ react.createElement("div", { className: "ta-field ta-field-wide" }, /* @__PURE__ */ react.createElement("span", { className: "ta-field-label" }, t("team.members.label")), /* @__PURE__ */ react.createElement("span", { className: "ta-field-hint" }, t("team.members.hint")), /* @__PURE__ */ react.createElement("span", { className: "ta-field-hint" }, t("team.members.lifecycle.hint")), memberIds.length === 0 ? /* @__PURE__ */ react.createElement("p", { className: "ta-form-note" }, t("team.members.empty")) : /* @__PURE__ */ react.createElement("ul", { className: "ta-members" }, memberIds.map((roleId, index) => {
		const role = roleById.get(roleId);
		const override = memberLifecycles[roleId] ?? "";
		const effective = lifecycleSelectValue(override);
		return /* @__PURE__ */ react.createElement("li", {
			key: roleId,
			className: "ta-member",
			"data-disabled": role?.enabled === false ? "true" : "false",
			"data-lifecycle": effective
		}, /* @__PURE__ */ react.createElement(ColorDot, {
			color: role?.color ?? "",
			title: role?.name ?? roleId
		}), /* @__PURE__ */ react.createElement("span", { className: "ta-member-name" }, role?.name ?? roleId), role?.enabled === false && /* @__PURE__ */ react.createElement("span", {
			className: "ta-badge",
			"data-kind": "disabled"
		}, t("roles.badge.disabled")), /* @__PURE__ */ react.createElement("span", { className: "ta-member-actions" }, /* @__PURE__ */ react.createElement("button", {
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
			onClick: () => removeMember(roleId)
		}, t("team.members.remove"))), /* @__PURE__ */ react.createElement("span", { className: "ta-member-lifecycle" }, /* @__PURE__ */ react.createElement("label", { className: "ta-member-lifecycle-field" }, /* @__PURE__ */ react.createElement("span", { className: "ta-field-label" }, t("team.members.lifecycle")), /* @__PURE__ */ react.createElement("select", {
			className: "ta-select ta-select-mini",
			value: effective,
			disabled: busy,
			"aria-label": t("team.members.lifecycle.aria", {
				name: role?.name ?? roleId,
				current: memberLifecycleLabel(effective, t)
			}),
			onChange: (event) => setMemberLifecycle(roleId, event.target.value)
		}, lifecycleChoices.map((option) => /* @__PURE__ */ react.createElement("option", {
			key: option.value,
			value: option.value
		}, option.label)))), /* @__PURE__ */ react.createElement("span", { className: "ta-member-lifecycle-hint" }, memberLifecycleHint(override, t))));
	})), props.roles.length === 0 ? /* @__PURE__ */ react.createElement("p", { className: "ta-form-note" }, t("team.members.noRoles")) : !hasEnabledRoles && candidates.length === 0 ? /* @__PURE__ */ react.createElement("p", { className: "ta-form-note" }, t("team.members.noneEnabled")) : candidates.length === 0 ? /* @__PURE__ */ react.createElement("p", { className: "ta-form-note" }, t("team.members.noneAvailable")) : /* @__PURE__ */ react.createElement("div", { className: "ta-member-add" }, /* @__PURE__ */ react.createElement("select", {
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
/**
* 卡片列表区（空态判定 + 卡片 / 内联表单编排）：抽成无 hook 的渲染函数，视图与测试共用同一段标记。
*
* v1.10.2（用户澄清的手风琴式，与角色视图**完全同构**）：表单与卡片在**同一条**
* `<ul class="ta-cards">` 里，表单放 `<li>` 中并按分组位置插槽（`logic.teamFormSlot`）：
* - 编辑第 N 项 → 表单**替换**第 N 项卡片（前 1..N-1 在上、后 N+1.. 在下）；
* - 新建 → 表单置顶（所有卡片之前）；
* - 复制 → 表单插在**源分组之后**（源卡片保留）；源不在列表 → 退回置顶；
* - 列表态（editing 为 null）→ 不渲染表单。
* 表单里成员编排区较大，但插在原有卡片之间不会额外改布局骨架：`.ta-cards` 仍是 flex 列 +
* 既有 8px 间距，表单 `<li>` 不加额外 class / 间距，列表不会跳动。
* 空态条件保持原样（`props.teams.length === 0 && editing === null`）；列表非空或正在新建/复制时
* 不再出现空态文案。取消/保存后视图把 editing 置 null，表单随之消失、卡片回到原位。
*/
function renderTeamCards(props) {
	const { t } = props;
	if (props.teams.length === 0 && props.editing === null) return /* @__PURE__ */ react.createElement(EmptyState, {
		title: t("teams.empty.title"),
		hint: t("teams.empty.hint"),
		actionLabel: t("teams.new"),
		onAction: props.onNew
	});
	const slot = props.form === void 0 || props.form === null ? null : teamFormSlot(props.teams, props.editing);
	const enabledIds = new Set(props.roles.filter((role) => role.enabled).map((role) => role.id));
	const items = [];
	const formItem = /* @__PURE__ */ react.createElement("li", { key: "inline-form" }, props.form);
	props.teams.forEach((team, index) => {
		if (slot !== null && slot.index === index) {
			items.push(formItem);
			if (slot.replace) return;
		}
		const { enabled, disabledCount } = splitEnabledMembers(team.roles, enabledIds);
		const taskCount = enabled.filter((entry) => memberEffectiveLifecycle(entry) === "task").length;
		items.push(/* @__PURE__ */ react.createElement("li", {
			key: team.id,
			className: "ta-card"
		}, /* @__PURE__ */ react.createElement("div", { className: "ta-card-head" }, /* @__PURE__ */ react.createElement("span", { className: "ta-card-name" }, team.name), teamPromptOf(team) !== "" && /* @__PURE__ */ react.createElement("span", {
			className: "ta-badge",
			title: t("teams.prompt.presentHint")
		}, t("teams.prompt.present")), /* @__PURE__ */ react.createElement("span", { className: "ta-card-actions" }, /* @__PURE__ */ react.createElement("button", {
			type: "button",
			className: "ta-btn",
			onClick: () => props.onEdit(team)
		}, t("teams.edit")), /* @__PURE__ */ react.createElement("button", {
			type: "button",
			className: "ta-btn",
			onClick: () => props.onCopy(team)
		}, t("teams.copy")), /* @__PURE__ */ react.createElement("button", {
			type: "button",
			className: "ta-btn ta-btn-ghost-danger",
			onClick: () => props.onDelete(team)
		}, t("teams.delete")))), team.description !== "" && /* @__PURE__ */ react.createElement("p", { className: "ta-card-desc" }, team.description), /* @__PURE__ */ react.createElement("div", { className: "ta-team-members" }, team.roles.length === 0 ? /* @__PURE__ */ react.createElement("span", { className: "ta-team-members-empty" }, t("teams.noMembers")) : /* @__PURE__ */ react.createElement(react.Fragment, null, /* @__PURE__ */ react.createElement("span", {
			className: "ta-team-dots",
			"aria-hidden": "true"
		}, enabled.map((entry) => /* @__PURE__ */ react.createElement(ColorDot, {
			key: entry.roleId,
			color: entry.color,
			title: `${entry.name} · ${memberLifecycleLabel(memberEffectiveLifecycle(entry), t)}`
		}))), /* @__PURE__ */ react.createElement("span", { className: "ta-team-count" }, t("teams.members", { count: enabled.length })), disabledCount > 0 && /* @__PURE__ */ react.createElement("span", { className: "ta-team-count" }, t("teams.members.disabled", { count: disabledCount })), taskCount > 0 && /* @__PURE__ */ react.createElement("span", { className: "ta-team-count" }, t("teams.members.task", { count: taskCount })), enabled.length > 0 && /* @__PURE__ */ react.createElement("span", {
			className: "ta-team-names",
			title: enabled.map((entry) => entry.name).join(", ")
		}, enabled.map((entry) => entry.name).join(", "))))));
	});
	if (slot !== null && !slot.replace && slot.index >= props.teams.length) items.push(formItem);
	return /* @__PURE__ */ react.createElement("ul", { className: "ta-cards" }, items);
}
/** 预分组视图（列表 + 表单 + 删除确认） */
function TeamsView(props) {
	const { t, api } = props;
	const [editing, setEditing] = react.useState(null);
	const [deleting, setDeleting] = react.useState(null);
	const [deleteBusy, setDeleteBusy] = react.useState(false);
	const [error, setError] = react.useState(null);
	const [notice, setNotice] = useTransientNotice();
	const dirtyRef = react.useRef(false);
	const [formDirty, setFormDirty] = react.useState(false);
	const [pendingEdit, setPendingEdit] = react.useState(null);
	const onDirtyChange = react.useCallback((dirty) => {
		dirtyRef.current = dirty;
		setFormDirty(dirty);
	}, []);
	/** 视图级脏 = 正在编辑且表单有改动；config-page 切视图前用它拦一手 */
	const editingDirty = editing !== null && formDirty;
	const reportViewDirty = props.onDirtyChange;
	react.useEffect(() => {
		reportViewDirty?.(editingDirty);
	}, [editingDirty, reportViewDirty]);
	const closeForm = () => {
		setEditing(null);
		setError(null);
	};
	/**
	* 切换编辑对象（新建/编辑/复制都走这里）：脏则先确认。
	* 口径沿用既有的「新建 → 新建」：目标 id 都为 null（例如从一个复制/新建切到另一个复制/新建）
	* 时不弹确认、未保存草稿静默丢弃——`editSwitchNeedsConfirm` 只比较实体 id，不比较复制来源。
	*/
	const requestEdit = (next) => {
		if (editSwitchNeedsConfirm(editing === null ? void 0 : editing.team?.id ?? null, next.team?.id ?? null, dirtyRef.current)) {
			setPendingEdit(next);
			return;
		}
		setNotice(null);
		setError(null);
		setEditing(next);
	};
	/**
	* M15（§25.3 / D69、D70）：「复制」= 打开**新建**分组表单并按源分组预填（不落库）。
	* 预填 description + 成员顺序 + 逐成员会话策略覆盖值（`initialValues`）；`team: null` →
	* 保存走 create（`submitTeamDraft` 分派），打开/取消都不发请求、不预建行。
	* 复制态之间互切沿用「新建 → 新建」口径：静默丢弃未保存草稿、不弹确认。
	*/
	const requestCopy = (team) => {
		requestEdit(teamCopyTarget(team, props.teams.map((item) => item.name)));
	};
	const submitTeam = async (draft) => {
		setNotice(null);
		setError(null);
		const result = await submitTeamDraft(api, editing ?? { team: null }, draft);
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
			requestEdit({ team: null });
		}
	}, t("teams.new"))), error !== null && /* @__PURE__ */ react.createElement(ErrorBanner, {
		view: classifyTaError(error),
		t
	}), notice !== null && /* @__PURE__ */ react.createElement(NoticeLine, { text: notice }), pendingEdit !== null && /* @__PURE__ */ react.createElement(ConfirmDialog, {
		title: t("form.discard.title"),
		body: t("form.discard.body"),
		confirmLabel: t("form.discard.confirm"),
		cancelLabel: t("form.discard.cancel"),
		onConfirm: () => {
			const next = pendingEdit;
			setPendingEdit(null);
			dirtyRef.current = false;
			setNotice(null);
			setError(null);
			setEditing(next);
		},
		onCancel: () => setPendingEdit(null)
	}), renderTeamCards({
		t,
		teams: props.teams,
		roles: props.roles,
		editing,
		form: editing === null ? null : /* @__PURE__ */ react.createElement(TeamForm, {
			key: editing.team?.id ?? (editing.copyOf !== void 0 ? `copy-${editing.copyOf.id}` : "new"),
			t,
			roles: props.roles,
			initial: editing.team,
			initialValues: editing.initialValues,
			copyOf: editing.copyOf?.name,
			onSubmit: submitTeam,
			onCancel: closeForm,
			onDirtyChange
		}),
		onNew: () => requestEdit({ team: null }),
		onEdit: (team) => requestEdit({ team }),
		onCopy: requestCopy,
		onDelete: (team) => {
			setNotice(null);
			setError(null);
			setDeleting(team);
		}
	}), deleting !== null && /* @__PURE__ */ react.createElement(ConfirmDialog, {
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
	/** 手动刷新的 in-flight 标记（M5-2 P2 #7：ready 态连点「刷新」不再交错两批 allSettled） */
	const [refreshing, setRefreshing] = react.useState(false);
	const refreshInFlight = react.useRef(false);
	/** 装载轮次序号：只有最新一轮的响应允许落地（过期批次丢弃，防混批） */
	const loadSeq = react.useRef(0);
	/** 两个视图各自的「有未保存表单」状态（M5-2 M5：切视图会卸载视图 → 表单静默消失） */
	const [viewDirty, setViewDirty] = react.useState({
		roles: false,
		teams: false
	});
	/** 等确认的视图切换目标（null = 没有待确认） */
	const [pendingView, setPendingView] = react.useState(null);
	const onRolesDirty = react.useCallback((dirty) => {
		setViewDirty((current) => current.roles === dirty ? current : {
			...current,
			roles: dirty
		});
	}, []);
	const onTeamsDirty = react.useCallback((dirty) => {
		setViewDirty((current) => current.teams === dirty ? current : {
			...current,
			teams: dirty
		});
	}, []);
	/**
	* 装载：四路并发（allSettled，一路失败不拖垮其余的诊断）。
	* state 不可用 → unavailable；state 或 roles/teams 失败 → failed；models 失败按空目录降级。
	* @param initial - true = 首载（显示 loading 相位）；false = 刷新（保留现有数据，静默换新）
	*/
	const load = react.useCallback(async (initial) => {
		const seq = ++loadSeq.current;
		if (initial) setPhase("loading");
		const [stateRes, rolesRes, teamsRes, modelsRes] = await Promise.allSettled([
			taJson("/state"),
			taJson("/roles"),
			taJson("/teams"),
			taJson("/models")
		]);
		if (!isLatestLoad(seq, loadSeq.current)) return;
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
	/** 手动刷新（工具栏按钮）：in-flight 标记 + 连点守卫（M5-2 #7） */
	const refresh = react.useCallback(async () => {
		if (refreshInFlight.current) return;
		refreshInFlight.current = true;
		setRefreshing(true);
		try {
			await load(false);
		} finally {
			refreshInFlight.current = false;
			setRefreshing(false);
		}
	}, [load]);
	/** 真正切视图：重置两侧脏标记（旧视图即将卸载，表单随组件销毁） */
	const switchView = (next) => {
		setViewDirty({
			roles: false,
			teams: false
		});
		setView(next);
	};
	/** 导航点击：当前视图有未保存表单时先确认（M5-2 M5，与 P1-7 同主题） */
	const requestView = (next) => {
		if (next === view) return;
		if (viewDirty[view]) {
			setPendingView(next);
			return;
		}
		switchView(next);
	};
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
		teams: stateInfo.counts.teams
	})), /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-btn",
		onClick: () => void refresh(),
		disabled: phase === "loading" || refreshing,
		"aria-busy": refreshing
	}, refreshing ? t("page.refreshing") : t("page.refresh")))), phase === "failed" && /* @__PURE__ */ react.createElement("div", { className: "ta-phase-error" }, /* @__PURE__ */ react.createElement(ErrorBanner, {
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
		onClick: () => requestView("roles")
	}, /* @__PURE__ */ react.createElement("span", { className: "ta-nav-label" }, t("nav.roles")), /* @__PURE__ */ react.createElement("span", { className: "ta-nav-count" }, roles.length)), /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-nav-item",
		"data-active": view === "teams",
		onClick: () => requestView("teams")
	}, /* @__PURE__ */ react.createElement("span", { className: "ta-nav-label" }, t("nav.teams")), /* @__PURE__ */ react.createElement("span", { className: "ta-nav-count" }, teams.length))), /* @__PURE__ */ react.createElement("section", { className: "ta-content" }, view === "roles" ? /* @__PURE__ */ react.createElement(RolesView, {
		t,
		roles,
		models,
		api,
		onDirtyChange: onRolesDirty
	}) : /* @__PURE__ */ react.createElement(TeamsView, {
		t,
		roles,
		teams,
		api,
		onDirtyChange: onTeamsDirty
	}))), pendingView !== null && /* @__PURE__ */ react.createElement(ConfirmDialog, {
		title: t("form.discard.title"),
		body: t("form.discard.body"),
		confirmLabel: t("form.discard.confirm"),
		cancelLabel: t("form.discard.cancel"),
		onConfirm: () => {
			const next = pendingView;
			setPendingView(null);
			switchView(next);
		},
		onCancel: () => setPendingView(null)
	}));
}
//#endregion
//#region
/** 契约 action 词表（M2：回执只认这 7 个，畸形 action 按「拿不到契约体」降级失败） */
var CONTROL_ACTIONS = [
	"pause",
	"resume",
	"skip",
	"retry",
	"rebuild",
	"advance",
	"teardown"
];
var STAGE_STATUSES = [
	"pending",
	"running",
	"passed",
	"failed",
	"error",
	"aborted"
];
var TASK_STATUSES = [
	"queued",
	"active",
	"passed",
	"failed",
	"cancelled"
];
function isObject$1(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
function readString$1(value) {
	return typeof value === "string" ? value : null;
}
/** 安全非负整数（可选下限）：不是有限安全整数 / 越界 → null */
function readInt(value, min) {
	if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min) return null;
	return value;
}
function toStageStatus(raw) {
	return typeof raw === "string" && STAGE_STATUSES.includes(raw) ? raw : "pending";
}
function toTaskStatus(raw) {
	return typeof raw === "string" && TASK_STATUSES.includes(raw) ? raw : "queued";
}
/** 阶段行解析：坏行返回 null（跳过） */
function parseStage(raw) {
	if (!isObject$1(raw)) return null;
	const id = readString$1(raw.id);
	if (id === null || id === "") return null;
	const role = readString$1(raw.role);
	if (role === null) return null;
	return {
		id,
		role,
		kind: raw.kind === "gate" ? "gate" : "work",
		fresh: typeof raw.fresh === "boolean" ? raw.fresh : true,
		failTo: typeof raw.failTo === "string" && raw.failTo !== "" ? raw.failTo : null
	};
}
/** 任务行解析：坏行返回 null（跳过；不拖垮整包） */
function parseTask(raw) {
	if (!isObject$1(raw)) return null;
	const taskId = readString$1(raw.taskId);
	if (taskId === null || taskId === "") return null;
	const seq = readInt(raw.seq, 1);
	if (seq === null) return null;
	return {
		taskId,
		seq,
		title: readString$1(raw.title) ?? "",
		stage: readString$1(raw.stage) ?? "",
		stageStatus: toStageStatus(raw.stageStatus),
		attempts: readInt(raw.attempts, 0) ?? 0,
		status: toTaskStatus(raw.status),
		artifactCount: readInt(raw.artifactCount, 0) ?? 0,
		handoffFirstLine: readString$1(raw.handoffFirstLine) ?? "",
		degraded: raw.degraded === true
	};
}
/**
* progress 解析（M7：与任务表交叉校验）。
* 服务端 progress 与 tasks 一致时采信服务端值（契约示例里 tasks 可能只是截断展示）；
* 任一不一致（total 小于返回行数 / done 小于实际 passed 数 / done > total）→ 以 tasks 派生值为准，
* 避免脏包渲染出「12/3」这类异常计数。缺 progress 整段时同样按 tasks 推导。
*/
function parseProgress(raw, tasks) {
	const derivedDone = tasks.filter((task) => task.status === "passed").length;
	const derivedTotal = tasks.length;
	const activeByStatus = tasks.find((task) => task.status === "active");
	const derivedActiveSeq = activeByStatus === void 0 ? null : activeByStatus.seq;
	if (!isObject$1(raw)) return {
		total: derivedTotal,
		done: derivedDone,
		activeSeq: derivedActiveSeq
	};
	const rawTotal = readInt(raw.total, 0) ?? derivedTotal;
	const rawDone = readInt(raw.done, 0) ?? derivedDone;
	const inconsistent = rawTotal < derivedTotal || rawDone < derivedDone || rawDone > rawTotal;
	const total = inconsistent ? derivedTotal : rawTotal;
	const done = inconsistent ? derivedDone : rawDone;
	let activeSeq = raw.activeSeq === null || raw.activeSeq === void 0 ? null : readInt(raw.activeSeq, 1);
	if (activeSeq !== null && !tasks.some((task) => task.seq === activeSeq)) activeSeq = derivedActiveSeq;
	return {
		total,
		done,
		activeSeq
	};
}
/**
* GET /pipeline 响应体 → PipelineSnapshot；整包不认 → null（调用方隐藏流水线 UI）。
* 单条任务/阶段坏行跳过；`enabled:false` 必须是显式 false，其余非 true 一律拒收。
*/
function parsePipelineSnapshot(body) {
	if (!isObject$1(body)) return null;
	if (body.enabled === false) return { enabled: false };
	if (body.enabled !== true) return null;
	if (!isObject$1(body.pipeline)) return null;
	if (!Array.isArray(body.pipeline.stages)) return null;
	const stages = [];
	for (const raw of body.pipeline.stages) {
		const parsed = parseStage(raw);
		if (parsed !== null) stages.push(parsed);
	}
	const autoAdvance = typeof body.pipeline.autoAdvance === "boolean" ? body.pipeline.autoAdvance : true;
	const rawMaxAttempts = readInt(body.pipeline.maxAttempts, 1);
	const maxAttempts = rawMaxAttempts === null || rawMaxAttempts > 5 ? 3 : rawMaxAttempts;
	const pipelineStatus = body.pipelineStatus === "paused" ? "paused" : "running";
	const tasks = [];
	if (Array.isArray(body.tasks)) for (const raw of body.tasks) {
		const parsed = parseTask(raw);
		if (parsed !== null) tasks.push(parsed);
	}
	return {
		enabled: true,
		pipeline: {
			stages,
			autoAdvance,
			maxAttempts
		},
		pipelineStatus,
		progress: parseProgress(body.progress, tasks),
		tasks
	};
}
/**
* meta.pipeline → PipelineMeta（只做展示增强）：seq 必须是非负安全整数、stage 必须非空字符串，
* 否则返回 null——调用方**忽略该键而不是拒整条消息**（播报徽标不值得丢一条群消息）。
*/
function parsePipelineMeta(raw) {
	if (!isObject$1(raw)) return null;
	const seq = readInt(raw.seq, 1);
	if (seq === null) return null;
	const stage = readString$1(raw.stage);
	if (stage === null || stage === "") return null;
	return {
		taskId: readString$1(raw.taskId) ?? "",
		seq,
		stage,
		round: readInt(raw.round, 1) ?? 1
	};
}
/** control 成功响应 → 回执；`ok` 非 true / `action` 不在契约词表 / pipelineStatus 越界 → null */
function parseControlReceipt(body) {
	if (!isObject$1(body) || body.ok !== true) return null;
	const action = readString$1(body.action);
	if (action === null || !CONTROL_ACTIONS.includes(action)) return null;
	const pipelineStatus = body.pipelineStatus === "running" || body.pipelineStatus === "paused" ? body.pipelineStatus : null;
	if (pipelineStatus === null) return null;
	let task = null;
	if (isObject$1(body.task)) {
		const taskId = readString$1(body.task.taskId);
		const seq = readInt(body.task.seq, 1);
		const stage = readString$1(body.task.stage);
		if (taskId !== null && taskId !== "" && seq !== null && stage !== null) task = {
			taskId,
			seq,
			stage,
			stageStatus: toStageStatus(body.task.stageStatus),
			status: toTaskStatus(body.task.status)
		};
	}
	return {
		action,
		pipelineStatus,
		task
	};
}
/** reset-team 成功响应 → 回执；计数缺失/为负 → null */
function parseResetTeamReceipt(body) {
	if (!isObject$1(body) || body.ok !== true) return null;
	const cleared = readInt(body.cleared, 0);
	const interrupted = readInt(body.interrupted, 0);
	if (cleared === null || interrupted === null) return null;
	return {
		cleared,
		interrupted
	};
}
/**
* 控制动作失败的行内文案（与成员栏停止按钮同交互口径）：
* - triple：summary + hint 两行（`.ta-pipeline-error{white-space:pre-wrap}`）；
* - network / unrecognized / unknown：locale 兜底（无服务端 hint 可给）。
* hint 为空串时只给 summary（不产生尾随空行）。
*/
function controlFailureText(view, t) {
	if (view.kind === "triple") return view.hint === "" ? view.summary : `${view.summary}\n${view.hint}`;
	if (view.kind === "network") return t("error.network");
	if (view.kind === "unrecognized") return t("error.unrecognized", { status: view.status });
	return t("error.unknown");
}
/** 调 control REST 并把结果折叠成 outcome——**绝不抛错**（行内错误提示，不阻塞其余按钮）。 */
async function requestPipelineControl(api, sessionId, action, taskId, t) {
	try {
		const body = taskId === void 0 ? { action } : {
			action,
			taskId
		};
		const receipt = parseControlReceipt(await api.control(sessionId, body));
		if (receipt === null) return {
			kind: "failed",
			message: t("pipeline.controlFailed")
		};
		return {
			kind: "ok",
			action,
			receipt
		};
	} catch (error) {
		return {
			kind: "failed",
			message: controlFailureText(classifyTaError(error), t)
		};
	}
}
/** 调 reset-team REST 并把结果折叠成 outcome——同样绝不抛错。 */
async function requestResetTeam(api, sessionId, t) {
	try {
		const receipt = parseResetTeamReceipt(await api.resetTeam(sessionId));
		if (receipt === null) return {
			kind: "failed",
			message: t("pipeline.controlFailed")
		};
		return {
			kind: "ok",
			receipt
		};
	} catch (error) {
		return {
			kind: "failed",
			message: controlFailureText(classifyTaError(error), t)
		};
	}
}
/**
* 执行一次 control 动作并决定结果是否该落地（M8）：发起请求 → **await 之后**再核对
* `isCurrentSession()`（切会话/切房间后迟到的 resolve 一律丢弃，不把旧房间的提示写进新房间）。
* 容器在请求前自行置 busy（busyRef 同步闸），这里只负责「请求 + 折叠 + 落地判定 + 文案」。
*/
async function runPipelineAction(options) {
	const outcome = await requestPipelineControl(options.api, options.sessionId, options.action, options.taskId, options.t);
	if (!options.isCurrentSession()) return { kind: "stale" };
	if (outcome.kind === "failed") return {
		kind: "failed",
		message: outcome.message
	};
	return {
		kind: "ok",
		notice: pipelineNoticeText(options.action, options.seq, options.t)
	};
}
/** 执行一次 reset-team 动作（同 runPipelineAction 的落地判定；成功提示带 cleared/interrupted 计数）。 */
async function runResetTeamAction(options) {
	const outcome = await requestResetTeam(options.api, options.sessionId, options.t);
	if (!options.isCurrentSession()) return { kind: "stale" };
	if (outcome.kind === "failed") return {
		kind: "failed",
		message: outcome.message
	};
	return {
		kind: "ok",
		notice: pipelineResetNoticeText(outcome.receipt, options.t)
	};
}
/** 失败类阶段状态（条下红摘要 + retry 按钮的触发条件） */
var FAILURE_STAGE_STATUSES = /* @__PURE__ */ new Set([
	"failed",
	"error",
	"aborted"
]);
/** 阶段点形状：fresh ○/●/✓，sticky ◇/◆/✓；失败/error/aborted 统一 ✗（颜色由 data-state 表达） */
function stageGlyph(state, fresh) {
	if (state === "passed") return "✓";
	if (state === "running") return fresh ? "●" : "◆";
	if (FAILURE_STAGE_STATUSES.has(state)) return "✗";
	return fresh ? "○" : "◇";
}
/**
* snapshot → 进度条模型；`enabled:false` / null / 空 stages → null（渲染层整个不渲染）。
* M6：`stages` 为空（全坏行/空定义）时宁可整个隐藏，也不渲染「只有任务计数、没有阶段点」的半截条。
*
* 阶段点状态推导：聚焦任务的 stage 之前的阶段 = passed（已完成），当前阶段 = 任务行的
* stageStatus，之后的阶段 = pending。门禁 fail 回退后任务行 stage 指向回退目标，因此「之后的
* 阶段」会如实回到 pending（不会骗成已完成）。
* M1：全部任务 passed（无 active、无 failed 的完成态）时所有阶段点按 ✓ 展示——否则「任务 12/12」
* 却一个 ✓ 都没有，容易误读成没跑过。
*/
function buildPipelineBar(snapshot) {
	if (snapshot === null || snapshot === void 0 || snapshot.enabled !== true) return null;
	const { pipeline, pipelineStatus, progress, tasks } = snapshot;
	if (pipeline.stages.length === 0) return null;
	const allPassed = tasks.length > 0 && tasks.every((task) => task.status === "passed");
	const active = (progress.activeSeq === null ? void 0 : tasks.find((task) => task.seq === progress.activeSeq)) ?? tasks.find((task) => task.status === "active") ?? null;
	const failedTask = [...tasks].reverse().find((task) => task.status === "failed") ?? null;
	const focus = active ?? failedTask;
	const currentIndex = focus === null ? -1 : pipeline.stages.findIndex((stage) => stage.id === focus.stage);
	const stages = pipeline.stages.map((stage, index) => {
		let state = allPassed ? "passed" : "pending";
		if (focus !== null && currentIndex >= 0) {
			if (index < currentIndex) state = "passed";
			else if (index === currentIndex) state = focus.stageStatus;
		}
		return {
			id: stage.id,
			role: stage.role,
			kind: stage.kind,
			fresh: stage.fresh,
			state,
			glyph: stageGlyph(state, stage.fresh),
			current: index === currentIndex && currentIndex >= 0
		};
	});
	const failureState = focus !== null && (FAILURE_STAGE_STATUSES.has(focus.stageStatus) || focus.status === "failed");
	const failure = failureState && focus.handoffFirstLine !== "" ? focus.handoffFirstLine : null;
	const degradedTask = [...tasks].reverse().find((task) => task.degraded) ?? null;
	const currentStage = currentIndex >= 0 ? pipeline.stages[currentIndex] : null;
	return {
		total: progress.total,
		done: progress.done,
		task: focus,
		seq: focus === null ? null : focus.seq,
		title: focus === null ? "" : focus.title,
		round: focus !== null && focus.attempts > 0 ? focus.attempts : null,
		maxAttempts: pipeline.maxAttempts,
		paused: pipelineStatus === "paused",
		stages,
		failure,
		degraded: degradedTask === null ? null : { seq: degradedTask.seq },
		canPause: pipelineStatus === "running",
		canResume: pipelineStatus === "paused",
		canSkip: focus !== null && focus.status !== "passed" && focus.status !== "cancelled",
		canRetry: failureState === true,
		canRebuild: active !== null && currentStage !== null && currentStage.fresh === false
	};
}
/** 确认弹层文案（skip：取消任务；reset：结束本轮并收尾单任务成员） */
function pipelineConfirmCopy(kind, taskTitle, t) {
	if (kind === "skip") return {
		title: t("pipeline.confirm.skip.title", { title: taskTitle }),
		body: t("pipeline.confirm.skip.body"),
		confirmLabel: t("pipeline.confirm.skip.confirm"),
		cancelLabel: t("pipeline.confirm.cancel")
	};
	return {
		title: t("pipeline.confirm.reset.title"),
		body: t("pipeline.confirm.reset.body"),
		confirmLabel: t("pipeline.confirm.reset.confirm"),
		cancelLabel: t("pipeline.confirm.cancel")
	};
}
/** 控制动作成功后的行内提示（3s 自动清；reset 走 pipelineResetNoticeText） */
function pipelineNoticeText(action, seq, t) {
	const params = { seq: seq ?? 0 };
	switch (action) {
		case "pause": return t("pipeline.notice.paused");
		case "resume": return t("pipeline.notice.resumed");
		case "skip": return t("pipeline.notice.skipped", params);
		case "retry": return t("pipeline.notice.retried", params);
		case "rebuild": return t("pipeline.notice.rebuilt", params);
		case "advance": return t("pipeline.notice.advanced", params);
		case "teardown": return t("pipeline.notice.teardown");
	}
}
/** 重置团队成功提示（带服务端计数） */
function pipelineResetNoticeText(receipt, t) {
	return t("pipeline.notice.reset", {
		cleared: receipt.cleared,
		interrupted: receipt.interrupted
	});
}
//#endregion
//#region
var MEMBER_STATUSES = /* @__PURE__ */ new Set([
	"not_started",
	"running",
	"idle",
	"ended",
	"error"
]);
var MEMBER_DISPLAY_STATUSES = /* @__PURE__ */ new Set([
	"not_started",
	"reset",
	"running",
	"idle",
	"ended",
	"error"
]);
/** 解析 `flow` 字段（容错：缺字段/形状不对 → 未启用流程的零值，不让整包失败） */
function parseRoomFlow(raw) {
	if (!isObject(raw)) return {
		enabled: false,
		roles: [],
		requireReview: false,
		loopState: "idle",
		loopTask: ""
	};
	const roles = Array.isArray(raw.roles) ? raw.roles.filter((role) => typeof role === "string" && role !== "") : [];
	return {
		enabled: raw.enabled === true,
		roles,
		requireReview: raw.requireReview === true,
		loopState: raw.loopState === "active" ? "active" : "idle",
		loopTask: typeof raw.loopTask === "string" ? raw.loopTask : ""
	};
}
var MESSAGE_KINDS = /* @__PURE__ */ new Set([
	"user",
	"lead",
	"member",
	"system"
]);
function isObject(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
function readString(value) {
	return typeof value === "string" ? value : null;
}
function parseRoomMessage(raw) {
	if (!isObject(raw)) return null;
	if (typeof raw.seq !== "number" || !Number.isSafeInteger(raw.seq) || raw.seq < 0) return null;
	if (typeof raw.kind !== "string" || !MESSAGE_KINDS.has(raw.kind)) return null;
	const authorName = readString(raw.authorName);
	if (authorName === null) return null;
	const content = readString(raw.content);
	if (content === null) return null;
	const ts = readString(raw.ts);
	if (ts === null) return null;
	const authorColor = typeof raw.authorColor === "string" ? raw.authorColor : null;
	const meta = readMeta(raw.meta);
	if (meta === void 0) return null;
	return {
		seq: raw.seq,
		kind: raw.kind,
		authorName,
		authorColor,
		content,
		ts,
		meta
	};
}
/**
* meta 列的严格读取：undefined = 出现但形状不合法（mentions / artifacts 非字符串数组、
* to_role 非字符串，上层据此拒绝整条消息）；null = 没有 meta；对象 = 合法 meta。
*/
function readMeta(raw) {
	if (raw === null || raw === void 0) return null;
	if (!isObject(raw)) return void 0;
	let mentions;
	if (raw.mentions !== void 0) {
		if (!Array.isArray(raw.mentions)) return void 0;
		const names = [];
		for (const item of raw.mentions) {
			if (typeof item !== "string") return void 0;
			names.push(item);
		}
		mentions = names;
	}
	let toRole;
	if (raw.to_role !== void 0) {
		if (typeof raw.to_role !== "string") return void 0;
		toRole = raw.to_role;
	}
	let artifacts;
	if (raw.artifacts !== void 0) {
		if (!Array.isArray(raw.artifacts)) return void 0;
		const paths = [];
		for (const item of raw.artifacts) {
			if (typeof item !== "string") return void 0;
			paths.push(item);
		}
		artifacts = paths;
	}
	let pipeline;
	if (raw.pipeline !== void 0) {
		const parsed = parsePipelineMeta(raw.pipeline);
		if (parsed !== null) pipeline = parsed;
	}
	const meta = {};
	if (mentions !== void 0) meta.mentions = mentions;
	if (toRole !== void 0) meta.to_role = toRole;
	if (artifacts !== void 0) meta.artifacts = artifacts;
	if (pipeline !== void 0) meta.pipeline = pipeline;
	return meta;
}
function parseRosterEntry(raw) {
	if (!isObject(raw)) return null;
	const roleId = readString(raw.roleId);
	if (roleId === null) return null;
	const name = readString(raw.name);
	if (name === null) return null;
	const description = readString(raw.description);
	if (description === null) return null;
	const color = readString(raw.color);
	if (color === null) return null;
	const rawStatus = readString(raw.memberStatus);
	const memberStatus = rawStatus !== null && MEMBER_STATUSES.has(rawStatus) ? rawStatus : "error";
	const rawStatusKind = readString(raw.statusKind);
	const statusKind = rawStatusKind !== null && MEMBER_DISPLAY_STATUSES.has(rawStatusKind) ? rawStatusKind : memberStatus;
	const model = readString(raw.model);
	if (model === null) return null;
	const rawLifecycle = readString(raw.lifecycle);
	const lifecycle = rawLifecycle === "task" || rawLifecycle === "resident" ? rawLifecycle : void 0;
	const rawAgentPreset = readString(raw.agentPreset);
	const agentPreset = rawAgentPreset === null || rawAgentPreset === "" ? void 0 : rawAgentPreset;
	const rawAvatar = readString(raw.avatar);
	const avatar = rawAvatar === null || rawAvatar === "" ? void 0 : rawAvatar;
	const entry = {
		roleId,
		name,
		description,
		color,
		memberStatus,
		statusKind,
		model
	};
	if (avatar !== void 0) entry.avatar = avatar;
	if (lifecycle !== void 0) entry.lifecycle = lifecycle;
	if (agentPreset !== void 0) entry.agentPreset = agentPreset;
	return entry;
}
/**
* GET /sessions/:id 响应体 → RoomState；非契约形状（含非对象/缺字段/类型不对）→ null。
* M5-2 #25：**roster 按单条容错**——坏行（缺身份字段 / 缺 model）跳过，不再让整个 state 解析
* 失败。否则一行畸形会让 enabled 永远读不到 → 群聊页签/@按钮永不注册（整房间不可用）。
* 一条都解析不出来时 roster 为空数组，enabled/locked/counts/消息流照常工作。
*/
function parseRoomState(body) {
	if (!isObject(body)) return null;
	if (body.enabled === false) return { enabled: false };
	if (body.enabled !== true) return null;
	if (!Object.hasOwn(body, "teamName")) return null;
	if (body.teamName !== null && typeof body.teamName !== "string") return null;
	const teamName = body.teamName;
	if (!Array.isArray(body.roster)) return null;
	const roster = [];
	for (const entry of body.roster) {
		const parsed = parseRosterEntry(entry);
		if (parsed === null) continue;
		roster.push(parsed);
	}
	if (typeof body.locked !== "boolean") return null;
	const counts = body.counts;
	if (!isObject(counts) || typeof counts.messages !== "number") return null;
	return {
		enabled: true,
		teamName,
		roster,
		locked: body.locked,
		counts: { messages: counts.messages },
		flow: parseRoomFlow(body.flow)
	};
}
/** GET /sessions/:id/messages 响应体 → MessagesPage（dropped `?? 0`）；非契约形状 → null */
function parseMessagesPage(body) {
	if (!isObject(body)) return null;
	if (!Array.isArray(body.messages)) return null;
	const messages = [];
	for (const raw of body.messages) {
		const parsed = parseRoomMessage(raw);
		if (parsed === null) return null;
		messages.push(parsed);
	}
	if (typeof body.lastSeq !== "number" || !Number.isSafeInteger(body.lastSeq) || body.lastSeq < 0) return null;
	const dropped = body.dropped === void 0 ? 0 : body.dropped;
	if (typeof dropped !== "number" || !Number.isSafeInteger(dropped) || dropped < 0) return null;
	return {
		messages,
		lastSeq: body.lastSeq,
		dropped
	};
}
/** enable 成功响应 → EnableResult；非契约形状 → null */
function parseEnableResult(body) {
	if (!isObject(body) || !isObject(body.room)) return null;
	const sessionId = readString(body.room.sessionId);
	if (sessionId === null) return null;
	if (!Object.hasOwn(body.room, "teamName")) return null;
	if (body.room.teamName !== null && typeof body.room.teamName !== "string") return null;
	const teamName = body.room.teamName;
	if (typeof body.room.memberCount !== "number") return null;
	return { room: {
		sessionId,
		teamName,
		memberCount: body.room.memberCount
	} };
}
/** disable 成功响应（{ok:true}）→ true；非契约形状（含 200 + 垃圾体）→ false */
function parseDisableResult(body) {
	return isObject(body) && body.ok === true;
}
/**
* 中断响应 → 回执；非契约形状（ok 非 true / member 缺失 / name 非字符串）→ null
* （调用方按「拿不到契约体」当失败提示，与 M2-3/M3-2 的防御口径一致）。
* status 只做字符串校验不锁值：契约当前恒为 'ended'，但客户端不需要用它（乐观显示自己置 ended）。
*/
function parseInterruptResult(body) {
	if (!isObject(body) || body.ok !== true) return null;
	if (!isObject(body.member)) return null;
	const name = readString(body.member.name);
	if (name === null || name === "") return null;
	const status = readString(body.member.status);
	if (status === null) return null;
	return {
		name,
		status
	};
}
/** 可停状态（Host interrupt.ts:36 同口径）：running=有执行可中断；error=回收出错实例 */
function stoppableStatus(status) {
	return status === "running" || status === "error";
}
/**
* 成员行的展示状态：停止请求成功后的乐观 ended 只在成员实际状态仍是 running/error
* （轮询尚未对齐）时生效；实际状态离开这两态就用实际值。
* **注意**：本函数只做「乐观窗口内」的显示投影；窗口何时结束由 pruneSettledEnded 决定
* （对齐轮观察到实际离开可停态时把 flag 剪掉），否则成员被重新 @ 拉起后 flag 残留会把
* running 误显示成 ended、并让停止按钮永久消失（M4-2 审查 I1）。
*/
function optimisticMemberStatus(actual, optimisticEnded) {
	if (!optimisticEnded) return actual;
	return stoppableStatus(actual) ? "ended" : actual;
}
/**
* 修剪乐观 ended 集合（M4-2 审查 I1）：名册里该 roleId 的实际状态已离开可停态
* （ended/idle/not_started）→ 删掉乐观标记。既保留「停止成功 → 轮询对齐」窗口内的乐观显示，
* 又保证之后重新 @ 拉起（实际 running）如实显示、停止按钮重新出现。
* 名册里暂时没有该 roleId（成员被移出名册/房间复位）同样删掉——行都不在了，标记没有意义。
* 无变化返回原引用（避免 effect 里无谓重渲染）。
*/
function pruneSettledEnded(state, roster) {
	if (state.ended.size === 0) return state;
	const statusById = /* @__PURE__ */ new Map();
	for (const entry of roster) statusById.set(entry.roleId, entry.memberStatus);
	const ended = new Set(state.ended);
	for (const roleId of state.ended) {
		const status = statusById.get(roleId);
		if (status === void 0 || !stoppableStatus(status)) ended.delete(roleId);
	}
	if (ended.size === state.ended.size) return state;
	return {
		busy: state.busy,
		ended,
		errors: state.errors
	};
}
var EMPTY_MEMBER_INTERACTIONS = {
	busy: /* @__PURE__ */ new Set(),
	ended: /* @__PURE__ */ new Set(),
	errors: /* @__PURE__ */ new Map()
};
/** busy 判定（容器防双击；与同步 inFlight ref 双保险） */
function interruptBlocked(state, roleId) {
	return state.busy.has(roleId);
}
/**
* 停止请求的异步续体是否还该落地（M4-2 审查 M2）：切会话后迟到的 resolve 必须丢弃——
* roleId 是全局 id，把旧房间的 ended 写进新房间会让新会话的成员徽标撒谎。
* 容器在 await 之后用它对比「发起时的 sessionId」与「当前 sessionId」。
*/
function interruptOutcomeApplies(currentSessionId, interruptedSessionId) {
	return currentSessionId === interruptedSessionId;
}
/**
* 清掉某行的行内错误（M5-2 P2「停止失败…永不清除」）：对该行的下一次操作（再点停止 / 点行
* 插入 @）都调用本函数——旧错误不长期占位。无该行错误时返回原引用（避免无谓重渲染）。
*/
function clearMemberError(state, roleId) {
	if (!state.errors.has(roleId)) return state;
	const errors = new Map(state.errors);
	errors.delete(roleId);
	return {
		busy: state.busy,
		ended: state.ended,
		errors
	};
}
/**
* 发起停止请求的占位：busy 置位、清掉该行旧错误。重复调用返回同一引用
* （幂等；容器另外用 interruptBlocked 挡住双击）。
*/
function beginInterrupt(state, roleId) {
	if (state.busy.has(roleId)) return state;
	const busy = new Set(state.busy);
	busy.add(roleId);
	const errors = new Map(state.errors);
	errors.delete(roleId);
	return {
		busy,
		ended: state.ended,
		errors
	};
}
/**
* 停止失败的行内文案（M5-2 P2「停止失败只显示 summary 且永不清除」）：
* - triple：summary + hint 两行（行内样式 `.ta-memberbar-row-error{white-space:pre-wrap}`）——
*   只说「成员 Dev 当前状态是「空闲」，不可停止」是残缺的，用户不知道下一步该做什么；
* - network / unrecognized / unknown：locale 兜底一句话（无服务端 hint 可给）。
* hint 为空串时只给 summary（不产生尾随空行）。
*/
function interruptFailureText(view, t) {
	if (view.kind === "triple") return view.hint === "" ? view.summary : `${view.summary}\n${view.hint}`;
	if (view.kind === "network") return t("error.network");
	if (view.kind === "unrecognized") return t("error.unrecognized", { status: view.status });
	return t("error.unknown");
}
/**
* 调中断 REST 并把结果折叠成 InterruptOutcome——**绝不抛错**（行内错误提示，不阻塞其余行）。
* 失败文案优先服务端三段式（summary + hint 两行）；网络/非契约体走 locale 兜底。
*/
async function requestMemberInterrupt(api, sessionId, roleId, t) {
	try {
		const receipt = parseInterruptResult(await api.interrupt(sessionId, roleId));
		if (receipt === null) return {
			kind: "failed",
			message: t("members.stopFailed")
		};
		return {
			kind: "stopped",
			name: receipt.name
		};
	} catch (error) {
		return {
			kind: "failed",
			message: interruptFailureText(classifyTaError(error), t)
		};
	}
}
/** 结果落进交互态：stopped → 乐观 ended + 清 busy；failed → 行内错误 + 清 busy */
function applyInterruptOutcome(state, roleId, outcome) {
	const busy = new Set(state.busy);
	busy.delete(roleId);
	const ended = new Set(state.ended);
	const errors = new Map(state.errors);
	if (outcome.kind === "stopped") ended.add(roleId);
	else errors.set(roleId, outcome.message);
	return {
		busy,
		ended,
		errors
	};
}
/**
* 重建响应 → 回执；非契约形状（ok 非 true / roleId 缺失 / memberStatus 非字符串）→ null
* （调用方按「拿不到契约体」当失败提示，与 interrupt 同口径）。
* `childSessionId` 客户端不用（行置 ended 后下次派发自然新会话）。
*/
function parseRebuildResult(body) {
	if (!isObject(body) || body.ok !== true) return null;
	const roleId = readString(body.roleId);
	if (roleId === null || roleId === "") return null;
	const memberStatus = readString(body.memberStatus);
	if (memberStatus === null) return null;
	return {
		roleId,
		memberStatus
	};
}
/**
* 调重建 REST 并把结果折叠成 RebuildOutcome——**绝不抛错**（行内错误提示，与停止按钮同口径）。
* 失败文案优先服务端三段式（summary + hint 两行；如对 task 成员返回的 400）；网络/非契约体走 locale。
*/
async function requestMemberRebuild(api, sessionId, roleId, t) {
	const rebuild = api.rebuild;
	if (rebuild === void 0) return {
		kind: "failed",
		message: t("members.rebuildFailed")
	};
	try {
		const receipt = parseRebuildResult(await rebuild(sessionId, roleId));
		if (receipt === null) return {
			kind: "failed",
			message: t("members.rebuildFailed")
		};
		return {
			kind: "rebuilt",
			roleId: receipt.roleId
		};
	} catch (error) {
		return {
			kind: "failed",
			message: interruptFailureText(classifyTaError(error), t)
		};
	}
}
/** 页签打开且会话可见 */
var POLL_OPEN_MS = 2e3;
/** 页签未选（房间仍开启）或状态探测（房间未开启） */
var POLL_CLOSED_MS = 6e3;
/**
* 节奏决策：窗口隐藏或没有会话 → paused（不发请求）；房间未开启 → closed（6s 状态探测）；
* 房间开启 + 页签打开 → open（2s 消息轮询）；房间开启 + 页签未选 → closed（6s 保持游标新鲜）。
*/
function pollRhythm(inputs) {
	if (inputs.hidden || !inputs.hasSession) return "paused";
	if (!inputs.enabled) return "closed";
	return inputs.viewOpen ? "open" : "closed";
}
/** 节奏 → 定时间长（paused 返回 null：清掉定时器，靠驱动事件唤醒） */
function pollDelayOf(rhythm) {
	if (rhythm === "open") return POLL_OPEN_MS;
	if (rhythm === "closed") return POLL_CLOSED_MS;
	return null;
}
/** 连续失败是否已到展示阈值（失败计数 ≥ POLL_FAILURE_THRESHOLD） */
function pollErrorVisible(failureCount) {
	return failureCount >= 3;
}
/**
* 合并一轮增量：按 seq 去重（服务端重放/游标回退自愈路径下不重复渲染）、升序排序；
* 超过 MESSAGE_BUFFER_LIMIT 丢最旧。返回新数组；没有新增时返回原引用（避免无谓重渲染）。
*/
function mergeMessages(existing, incoming) {
	if (incoming.length === 0) return existing;
	const bySeq = /* @__PURE__ */ new Map();
	for (const message of existing) bySeq.set(message.seq, message);
	for (const message of incoming) bySeq.set(message.seq, message);
	const merged = [...bySeq.values()].sort((left, right) => left.seq - right.seq);
	const capped = merged.length > 500 ? merged.slice(merged.length - 500) : merged;
	if (capped.length === existing.length && capped.every((message, index) => message === existing[index])) return existing;
	return capped;
}
/**
* Lead 行状态推导（降级方案）：倒序找最近一条 lead 消息——距今 < 15s → running；
* 否则 idle。无 lead 消息、或 ts 不是可解析时间（畸形数据防御）→ idle。
*/
function leadStatusFromMessages(messages, nowMs) {
	for (let index = messages.length - 1; index >= 0; index--) {
		const message = messages[index];
		if (message.kind !== "lead") continue;
		const ts = Date.parse(message.ts);
		if (Number.isNaN(ts)) return "idle";
		return nowMs - ts < 15e3 ? "running" : "idle";
	}
	return "idle";
}
//#endregion
//#region
/** 状态响应 → hero 摘要（roster 长度即 memberCount） */
function heroSummaryOf(state) {
	return state.enabled ? {
		enabled: true,
		teamName: state.teamName,
		memberCount: state.roster.length,
		locked: state.locked
	} : {
		enabled: false,
		teamName: null,
		memberCount: 0,
		locked: false
	};
}
/** enable 成功响应 → hero 摘要（chip 立即显示，不等下一轮状态探测） */
function heroSummaryOfEnabled(room) {
	return {
		enabled: true,
		teamName: room.teamName,
		memberCount: room.memberCount,
		locked: false
	};
}
/** 摘要 → 相位（null = 还在探测） */
function heroPhaseOf(summary) {
	if (summary === null) return "loading";
	if (!summary.enabled) return "off";
	return summary.locked ? "locked" : "on";
}
/** chip 文案：分组名直出；teamName=null（手选）→「手选 N 名角色」fallback */
function heroChipText(summary, t) {
	return summary.teamName === null ? t("hero.chip.manual", { count: summary.memberCount }) : t("hero.chip.enabled", { name: summary.teamName });
}
/** 手选提交序：按角色列表显示序（服务端已按 sort 排序）取勾中的 id */
function orderedRoleIds(roles, selected) {
	return roles.filter((role) => selected.has(role.id)).map((role) => role.id);
}
/**
* 提交选组：未开启直接 enable；已开启（改选）先 disable 再 enable——两次调用一个动作
* （Host 的 enable 对已开启房间返回 400 already-enabled，所以改选必须先撤销）。
* 失败原样抛出（组件层弃本地摘要并重探测，见 probeHeroState；展示层分类成三段式横幅）。
*/
async function submitRoomSelection(api, sessionId, body, reselect) {
	if (reselect) await api.disable(sessionId);
	return api.enable(sessionId, body);
}
/**
* 状态探测编排（hero 的 load）：拉取 + 防御解析 + 摘要派生 + 迟到响应守卫。
* @param isCurrent 迟到响应判定（组件层以「发起时的 sessionId 是否仍是当前 sessionId」
*   提供——空白会话 A 的探测在飞时切到 B，A 的响应必须丢弃，room-store.applyRoomState
*   的 sessionId 守卫同款口径，同仓同一标准）。
*   网络失败/解析失败与迟到并发时迟到优先（已切走就不落地任何 state）。
*/
async function probeHeroState(api, sessionId, isCurrent) {
	try {
		const raw = await api.fetchState(sessionId);
		if (!isCurrent()) return { kind: "stale" };
		const state = parseRoomState(raw);
		if (state === null) throw new Error("无法识别的房间状态响应");
		return {
			kind: "loaded",
			summary: heroSummaryOf(state)
		};
	} catch (error) {
		if (!isCurrent()) return { kind: "stale" };
		return {
			kind: "failed",
			error
		};
	}
}
//#endregion
//#region
/** 群组入口的紧凑图标（描边 currentColor，跟主题） */
function HeroGroupGlyph() {
	return /* @__PURE__ */ react.createElement("svg", {
		width: "13",
		height: "13",
		viewBox: "0 0 24 24",
		fill: "none",
		stroke: "currentColor",
		strokeWidth: "1.8",
		strokeLinecap: "round",
		strokeLinejoin: "round",
		"aria-hidden": "true",
		style: { display: "block" }
	}, /* @__PURE__ */ react.createElement("circle", {
		cx: "9",
		cy: "8.4",
		r: "2.6"
	}), /* @__PURE__ */ react.createElement("path", { d: "M4.6 16.9c.6-2.7 2.4-4.1 4.4-4.1s3.7 1.4 4.4 4.1" }), /* @__PURE__ */ react.createElement("circle", {
		cx: "16.6",
		cy: "9.6",
		r: "2.2",
		opacity: "0.55"
	}), /* @__PURE__ */ react.createElement("path", {
		d: "M15.5 17c.4-2.2 1.7-3.4 3.3-3.4 1 0 2 .5 2.6 1.5",
		opacity: "0.55"
	}));
}
/**
* hero 选项区条目。props 由槽位运行时下发（session 作用域标准 props 含 sessionId）。
* @param props.t - locale 座位（translateOf 包过兜底）
* @param props.sessionId - 当前会话（空白相位新建会话的 id）
* @param props.api - REST IO（默认实现 room-api.ts；测试注入假件）
* @param props.onRoomChanged - enable/disable 成功后的回调（client.tsx 接 RoomTracker.refresh）
*/
function HeroOption(props) {
	const { t, sessionId, api } = props;
	const [summary, setSummary] = react.useState(null);
	const [loadError, setLoadError] = react.useState(null);
	const [actionError, setActionError] = react.useState(null);
	const [pickerOpen, setPickerOpen] = react.useState(false);
	/** 关闭群聊的确认（M5-2 P2：关闭会删房间与群聊记录，此前直接执行；M7-2：文案「关闭群聊」） */
	const [cancelConfirmOpen, setCancelConfirmOpen] = react.useState(false);
	const [busy, setBusy] = react.useState(false);
	const sessionRef = react.useRef(sessionId);
	sessionRef.current = sessionId;
	const load = react.useCallback(async () => {
		setLoadError(null);
		const result = await probeHeroState(api, sessionId, () => sessionRef.current === sessionId);
		if (result.kind === "stale") return;
		if (result.kind === "loaded") {
			setSummary(result.summary);
			return;
		}
		setSummary(null);
		setLoadError(result.error);
	}, [api, sessionId]);
	react.useEffect(() => {
		setSummary(null);
		setActionError(null);
		setPickerOpen(false);
		setCancelConfirmOpen(false);
		load();
	}, [load]);
	const phase = heroPhaseOf(summary);
	/** 提交选组：off 直接 enable；on（改选）先 disable 再 enable。 */
	const submit = async (body) => {
		setBusy(true);
		setActionError(null);
		try {
			const result = parseEnableResult(await submitRoomSelection(api, sessionId, body, phase === "on"));
			if (result === null) throw new Error("无法识别的开启响应");
			setSummary(heroSummaryOfEnabled(result.room));
			setPickerOpen(false);
			props.onRoomChanged();
		} catch (error) {
			setSummary(null);
			setActionError(error);
			load();
		} finally {
			setBusy(false);
		}
	};
	/** 关闭群聊（未锁定时）：chip 上的「关闭群聊」。 */
	const cancelRoom = async () => {
		setBusy(true);
		setActionError(null);
		try {
			if (!parseDisableResult(await api.disable(sessionId))) throw new Error("无法识别的关闭群聊响应");
			setSummary({
				enabled: false,
				teamName: null,
				memberCount: 0,
				locked: false
			});
			props.onRoomChanged();
		} catch (error) {
			setSummary(null);
			setActionError(error);
			load();
		} finally {
			setBusy(false);
		}
	};
	return /* @__PURE__ */ react.createElement(HeroOptionView, {
		t,
		phase,
		summary,
		busy,
		loadError,
		actionError,
		pickerOpen,
		api,
		onRetry: () => void load(),
		onOpenPicker: () => setPickerOpen(true),
		onCancelRoom: () => setCancelConfirmOpen(true),
		onSubmit: (body) => void submit(body),
		onClosePicker: () => setPickerOpen(false),
		cancelConfirmOpen,
		onConfirmCancelRoom: () => {
			setCancelConfirmOpen(false);
			cancelRoom();
		},
		onDismissCancelRoom: () => setCancelConfirmOpen(false)
	});
}
/**
* hero 选项区的展示层（三态：off 选组入口 / on chip+改选+关闭群聊 / locked 只读 chip；
* loading 探测中 / 探测失败重试 / enable·disable 失败三段式横幅）。容器 HeroOption
* 做数据与动作编排；本组件纯展示（含 pickerOpen 时渲染选择浮层），静态渲染测试直测三态与浮层。
*/
function HeroOptionView(props) {
	const { t, phase, summary } = props;
	return /* @__PURE__ */ react.createElement("div", { className: "ta-hero" }, /* @__PURE__ */ react.createElement(Styles, null), phase === "loading" && props.loadError === null && /* @__PURE__ */ react.createElement("span", { className: "ta-hero-loading" }, t("hero.probing")), props.loadError !== null && /* @__PURE__ */ react.createElement("div", { className: "ta-hero-error" }, /* @__PURE__ */ react.createElement(ErrorBanner, {
		view: classifyTaError(props.loadError),
		t
	}), /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-btn ta-btn-mini",
		onClick: props.onRetry
	}, t("hero.probeRetry"))), props.loadError === null && phase === "off" && /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-btn ta-btn-mini ta-hero-entry",
		disabled: props.busy,
		onClick: props.onOpenPicker
	}, /* @__PURE__ */ react.createElement(HeroGroupGlyph, null), /* @__PURE__ */ react.createElement("span", null, t("hero.option.label"))), props.loadError === null && summary !== null && summary.enabled && /* @__PURE__ */ react.createElement("span", {
		className: "ta-hero-chip",
		"data-phase": phase
	}, /* @__PURE__ */ react.createElement("span", {
		className: "ta-hero-chip-text",
		title: heroChipText(summary, t)
	}, heroChipText(summary, t)), phase === "on" && /* @__PURE__ */ react.createElement(react.Fragment, null, /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-btn ta-btn-mini",
		disabled: props.busy,
		onClick: props.onOpenPicker
	}, t("hero.chip.reselect")), /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-btn ta-btn-mini",
		disabled: props.busy,
		onClick: props.onCancelRoom
	}, t("hero.chip.disable")))), props.actionError !== null && !props.pickerOpen && /* @__PURE__ */ react.createElement("div", { className: "ta-hero-error" }, /* @__PURE__ */ react.createElement(ErrorBanner, {
		view: classifyTaError(props.actionError),
		t
	})), props.pickerOpen && /* @__PURE__ */ react.createElement(HeroPickerDialog, {
		t,
		api: props.api,
		busy: props.busy,
		actionError: props.actionError,
		onSubmit: props.onSubmit,
		onCancel: props.onClosePicker
	}), props.cancelConfirmOpen && /* @__PURE__ */ react.createElement(ConfirmDialog, {
		title: t("hero.cancel.title"),
		body: t("hero.cancel.body"),
		confirmLabel: t("hero.cancel.confirm"),
		cancelLabel: t("form.cancel"),
		busy: props.busy,
		onConfirm: props.onConfirmCancelRoom,
		onCancel: props.onDismissCancelRoom
	}));
}
/** 分组列表分支（纯展示；容器 HeroPickerDialog 在数据就绪后渲染） */
function HeroTeamsList(props) {
	const { t, teams } = props;
	const enabledIds = new Set(props.roles.map((role) => role.id));
	return /* @__PURE__ */ react.createElement("div", { className: "ta-hero-teams" }, teams.length === 0 && /* @__PURE__ */ react.createElement("div", { className: "ta-empty ta-hero-empty" }, /* @__PURE__ */ react.createElement("p", { className: "ta-empty-title" }, t("hero.picker.empty.title")), /* @__PURE__ */ react.createElement("p", { className: "ta-empty-hint" }, t("hero.picker.empty.hint"))), teams.map((team) => {
		const { enabled, disabledCount } = splitEnabledMembers(team.roles, enabledIds);
		const names = enabled.map((entry) => entry.name).join(", ");
		return /* @__PURE__ */ react.createElement("button", {
			type: "button",
			key: team.id,
			className: "ta-hero-team",
			disabled: props.busy,
			onClick: () => props.onPick(team.id)
		}, /* @__PURE__ */ react.createElement("span", { className: "ta-hero-team-main" }, /* @__PURE__ */ react.createElement("span", { className: "ta-hero-team-name" }, team.name), /* @__PURE__ */ react.createElement("span", { className: "ta-team-dots" }, enabled.map((entry) => /* @__PURE__ */ react.createElement(ColorDot, {
			key: entry.roleId,
			color: entry.color,
			title: entry.name
		}))), /* @__PURE__ */ react.createElement("span", { className: "ta-hero-team-count" }, t("teams.members", { count: enabled.length })), disabledCount > 0 && /* @__PURE__ */ react.createElement("span", { className: "ta-hero-team-count" }, t("teams.members.disabled", { count: disabledCount }))), enabled.length > 0 ? /* @__PURE__ */ react.createElement("span", {
			className: "ta-hero-team-members",
			title: names
		}, names) : team.roles.length === 0 ? /* @__PURE__ */ react.createElement("span", { className: "ta-hero-team-members ta-hero-team-members-empty" }, t("teams.noMembers")) : null, team.description !== "" && /* @__PURE__ */ react.createElement("span", { className: "ta-hero-team-desc" }, team.description));
	}), props.roles.length > 0 && /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-hero-manual-entry",
		disabled: props.busy,
		onClick: props.onManual
	}, t("hero.picker.manual")), props.roles.length === 0 && teams.length > 0 && /* @__PURE__ */ react.createElement("p", { className: "ta-hero-dialog-note" }, props.hasAnyRoles ? t("hero.picker.noEnabledRoles") : t("hero.picker.noRoles")));
}
/** 手选角色分支（纯展示；勾选态由容器持有，提交序按列表显示序） */
function HeroManualList(props) {
	const { t, roles } = props;
	return /* @__PURE__ */ react.createElement("div", { className: "ta-hero-roles" }, roles.length === 0 && /* @__PURE__ */ react.createElement("div", { className: "ta-empty ta-hero-empty" }, /* @__PURE__ */ react.createElement("p", { className: "ta-empty-title" }, t("hero.picker.noRolesTitle")), /* @__PURE__ */ react.createElement("p", { className: "ta-empty-hint" }, t("hero.picker.noRoles"))), roles.map((role) => /* @__PURE__ */ react.createElement("label", {
		key: role.id,
		className: "ta-hero-role"
	}, /* @__PURE__ */ react.createElement("input", {
		type: "checkbox",
		checked: props.selected.has(role.id),
		onChange: () => props.onToggle(role.id),
		disabled: props.busy
	}), /* @__PURE__ */ react.createElement(RoleAvatar, {
		avatar: role.avatar,
		name: role.name,
		color: role.color,
		size: 18,
		title: ""
	}), /* @__PURE__ */ react.createElement("span", { className: "ta-hero-role-name" }, role.name), role.description !== "" && /* @__PURE__ */ react.createElement("span", { className: "ta-hero-role-desc" }, role.description))), /* @__PURE__ */ react.createElement("div", { className: "ta-dialog-actions" }, /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-btn",
		disabled: props.busy,
		onClick: props.onBack
	}, t("hero.picker.back")), /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-btn ta-btn-primary",
		disabled: props.busy || props.selected.size === 0,
		onClick: props.onSubmit
	}, t("hero.picker.submit"))));
}
/**
* 预分组选择浮层：分组列表（名称+描述+成员色点序列；空库给引导文案）+ 底部「手动选角色」
* （复选 M1 的角色列表，按显示序有序提交）+ 取消。数据在浮层打开时拉取（teams+roles 并发）；
* enable 失败的三段式横幅在浮层内展示（用户可以直接换一个再试）。
*/
function HeroPickerDialog(props) {
	const { t, api } = props;
	const [teams, setTeams] = react.useState(null);
	const [roles, setRoles] = react.useState(null);
	const [loadError, setLoadError] = react.useState(null);
	const [manual, setManual] = react.useState(false);
	const [selected, setSelected] = react.useState(/* @__PURE__ */ new Set());
	const dialogRef = react.useRef(null);
	useOverlayFocus({
		active: true,
		rootRef: dialogRef,
		onClose: props.busy ? void 0 : props.onCancel
	});
	const load = react.useCallback(async () => {
		setLoadError(null);
		const [teamsRes, rolesRes] = await Promise.allSettled([api.fetchTeams(), api.fetchRoles()]);
		if (teamsRes.status === "rejected") {
			setLoadError(teamsRes.reason);
			return;
		}
		if (rolesRes.status === "rejected") {
			setLoadError(rolesRes.reason);
			return;
		}
		setTeams(Array.isArray(teamsRes.value?.teams) ? teamsRes.value.teams : []);
		setRoles(Array.isArray(rolesRes.value?.roles) ? rolesRes.value.roles : []);
	}, [api]);
	react.useEffect(() => {
		load();
	}, [load]);
	const toggleRole = (roleId) => {
		setSelected((current) => {
			const next = new Set(current);
			if (next.has(roleId)) next.delete(roleId);
			else next.add(roleId);
			return next;
		});
	};
	const submitManual = () => {
		if (roles === null) return;
		props.onSubmit({ roleIds: orderedRoleIds(enabledRoles(roles), selected) });
	};
	return /* @__PURE__ */ react.createElement("div", {
		className: "ta-dialog-mask",
		onClick: props.busy ? void 0 : props.onCancel
	}, /* @__PURE__ */ react.createElement("div", {
		ref: dialogRef,
		className: "ta-dialog ta-hero-dialog",
		role: "dialog",
		"aria-modal": "true",
		"aria-label": t("hero.picker.title"),
		onClick: (event) => {
			event.stopPropagation();
		}
	}, /* @__PURE__ */ react.createElement("h3", { className: "ta-dialog-title" }, t("hero.picker.title")), /* @__PURE__ */ react.createElement("p", { className: "ta-hero-dialog-sub" }, t("hero.picker.subtitle")), /* @__PURE__ */ react.createElement("div", { className: "ta-hero-dialog-body" }, props.actionError !== null && /* @__PURE__ */ react.createElement("div", { className: "ta-phase-error" }, /* @__PURE__ */ react.createElement(ErrorBanner, {
		view: classifyTaError(props.actionError),
		t
	})), loadError !== null && /* @__PURE__ */ react.createElement("div", { className: "ta-phase-error" }, /* @__PURE__ */ react.createElement(ErrorBanner, {
		view: classifyTaError(loadError),
		t
	}), /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-btn",
		onClick: () => void load()
	}, t("page.retry"))), loadError === null && teams === null && /* @__PURE__ */ react.createElement("span", { className: "ta-hero-loading" }, t("page.loading")), loadError === null && teams !== null && !manual && roles !== null && /* @__PURE__ */ react.createElement(HeroTeamsList, {
		t,
		teams,
		roles: enabledRoles(roles),
		hasAnyRoles: roles.length > 0,
		busy: props.busy,
		onPick: (teamId) => props.onSubmit({ teamId }),
		onManual: () => setManual(true)
	}), loadError === null && manual && roles !== null && /* @__PURE__ */ react.createElement(HeroManualList, {
		t,
		roles: enabledRoles(roles),
		selected,
		busy: props.busy,
		onToggle: toggleRole,
		onBack: () => setManual(false),
		onSubmit: submitManual
	})), /* @__PURE__ */ react.createElement("div", { className: "ta-dialog-actions" }, /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-btn",
		disabled: props.busy,
		onClick: props.onCancel
	}, t("form.cancel")))));
}
//#endregion
//#region
/** 把浮层子树挂到 document.body（无 document 时内联） */
function OverlayLayer({ children }) {
	if (typeof document === "undefined" || document.body === void 0 || document.body === null) return /* @__PURE__ */ react.createElement(react.Fragment, null, children);
	return (0, react_dom.createPortal)(/* @__PURE__ */ react.createElement(react.Fragment, null, children), document.body);
}
//#endregion
//#region
/** 成功提示的自动清除时长（与 NoticeLine / 成员栏行内提示同档） */
var PIPELINE_NOTICE_CLEAR_MS = 3e3;
/**
* 纯视图（静态渲染直测）：只按 PipelineBarModel 的按钮出现条件渲染，不做请求。
* `interactive=false` 时隐藏全部控制按钮（无 IO 通道的休眠形态，例如静态渲染/降级宿主）。
*/
function PipelineBarView(props) {
	const { t, model } = props;
	const busy = props.busy === true;
	const interactive = props.interactive !== false;
	const stale = props.stale === true;
	const error = props.error ?? null;
	const notice = props.notice ?? null;
	return /* @__PURE__ */ react.createElement("section", {
		className: "ta-pipeline",
		"data-paused": model.paused ? "true" : "false",
		"data-stale": stale ? "true" : "false",
		"aria-label": t("pipeline.bar.label"),
		"aria-busy": busy ? "true" : void 0,
		title: stale ? t("pipeline.bar.stale") : void 0
	}, /* @__PURE__ */ react.createElement("div", { className: "ta-pipeline-row" }, /* @__PURE__ */ react.createElement("div", { className: "ta-pipeline-main" }, /* @__PURE__ */ react.createElement("span", { className: "ta-pipeline-count" }, t("pipeline.bar.task", {
		seq: model.seq ?? model.done,
		total: model.total
	})), model.task !== null && model.title !== "" && /* @__PURE__ */ react.createElement("span", {
		className: "ta-pipeline-title",
		title: model.title
	}, model.title), /* @__PURE__ */ react.createElement("span", { className: "ta-pipeline-stages" }, model.stages.map((stage) => /* @__PURE__ */ react.createElement("span", {
		key: stage.id,
		className: "ta-pipeline-stage",
		"data-state": stage.state,
		"data-fresh": stage.fresh ? "true" : "false",
		"data-current": stage.current ? "true" : void 0,
		title: stage.fresh ? void 0 : t("pipeline.stage.stickyTitle")
	}, /* @__PURE__ */ react.createElement("span", { className: "ta-pipeline-stage-id" }, stage.id), /* @__PURE__ */ react.createElement("span", {
		className: "ta-pipeline-dot",
		"aria-hidden": "true"
	}, stage.glyph)))), model.round !== null && /* @__PURE__ */ react.createElement("span", { className: "ta-pipeline-round" }, t("pipeline.bar.round", {
		round: model.round,
		max: model.maxAttempts
	})), model.paused && /* @__PURE__ */ react.createElement("span", { className: "ta-pipeline-paused" }, t("pipeline.bar.paused"))), interactive && /* @__PURE__ */ react.createElement("div", { className: "ta-pipeline-controls" }, model.canPause && /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-btn ta-btn-mini",
		disabled: busy,
		onClick: props.onPause
	}, t("pipeline.control.pause")), model.canResume && /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-btn ta-btn-mini",
		disabled: busy,
		onClick: props.onResume
	}, t("pipeline.control.resume")), model.canSkip && /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-btn ta-btn-mini",
		disabled: busy,
		onClick: props.onSkip
	}, t("pipeline.control.skip")), model.canRetry && /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-btn ta-btn-mini",
		disabled: busy,
		onClick: props.onRetry
	}, t("pipeline.control.retry")), model.canRebuild && /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-btn ta-btn-mini",
		disabled: busy,
		onClick: props.onRebuild
	}, t("pipeline.control.rebuild")))), model.failure !== null && /* @__PURE__ */ react.createElement("p", {
		className: "ta-pipeline-failure",
		role: "alert",
		title: model.failure
	}, model.failure), model.degraded !== null && /* @__PURE__ */ react.createElement("p", {
		className: "ta-pipeline-notice",
		"data-degraded": "true",
		role: "status"
	}, t("pipeline.bar.degraded", { seq: model.degraded.seq })), error !== null && /* @__PURE__ */ react.createElement("p", {
		className: "ta-pipeline-error",
		role: "alert",
		title: error
	}, error), notice !== null && /* @__PURE__ */ react.createElement("p", {
		className: "ta-pipeline-notice",
		role: "status"
	}, notice));
}
/** 需要 taskId 定位的动作（skip/retry/rebuild 作用于具体任务；pause/resume 是闸门动作） */
function needsTaskId(action) {
	return action === "skip" || action === "retry" || action === "rebuild";
}
/**
* 进度条容器：轮询快照 → 模型（纯函数）→ 视图；持有控制请求的在飞/错误/成功提示与确认弹层。
* `{enabled:false}` / 未拉取 → null（整个流水线 UI 不渲染）。
*/
function PipelineBar(props) {
	const { t } = props;
	const model = react.useMemo(() => buildPipelineBar(props.pipeline), [props.pipeline]);
	/** null = 空闲；其余 = 对应 control 动作在飞 */
	const [busy, setBusy] = react.useState(null);
	const [error, setError] = react.useState(null);
	const [notice, setNotice] = react.useState(null);
	const [confirmSkip, setConfirmSkip] = react.useState(false);
	/** 同步在飞闸：同一帧内连点也挡住（state 要等重渲染才可见） */
	const busyRef = react.useRef(false);
	/** 异步续体落地前核对会话是否已切走（taskId 是房间级数据，不能写进新房间） */
	const sessionRef = react.useRef(props.sessionId);
	sessionRef.current = props.sessionId;
	react.useEffect(() => {
		if (notice === null) return;
		const timer = setTimeout(() => {
			setNotice(null);
		}, PIPELINE_NOTICE_CLEAR_MS);
		return () => {
			clearTimeout(timer);
		};
	}, [notice]);
	react.useEffect(() => {
		busyRef.current = false;
		setBusy(null);
		setError(null);
		setNotice(null);
		setConfirmSkip(false);
	}, [props.sessionId]);
	const run = react.useCallback((action) => {
		const api = props.api;
		const sessionId = props.sessionId;
		if (api === void 0 || sessionId === void 0 || busyRef.current) return;
		const taskId = needsTaskId(action) ? model?.task?.taskId : void 0;
		busyRef.current = true;
		setBusy(action);
		setError(null);
		setNotice(null);
		(async () => {
			const result = await runPipelineAction({
				api,
				sessionId,
				action,
				taskId,
				seq: model?.seq ?? null,
				t,
				isCurrentSession: () => sessionRef.current === sessionId
			});
			busyRef.current = false;
			if (result.kind === "stale") return;
			setBusy(null);
			if (result.kind === "failed") {
				setError(result.message);
				return;
			}
			setNotice(result.notice);
			props.onChanged?.();
		})();
	}, [
		props.api,
		props.sessionId,
		props.onChanged,
		model,
		t
	]);
	if (model === null) return null;
	const interactive = props.api !== void 0 && props.sessionId !== void 0;
	const skipCopy = pipelineConfirmCopy("skip", model.task?.title ?? "", t);
	return /* @__PURE__ */ react.createElement(react.Fragment, null, /* @__PURE__ */ react.createElement(PipelineBarView, {
		t,
		model,
		busy: busy !== null,
		stale: props.stale === true,
		error,
		notice,
		interactive,
		onPause: () => {
			run("pause");
		},
		onResume: () => {
			run("resume");
		},
		onSkip: () => {
			setConfirmSkip(true);
		},
		onRetry: () => {
			run("retry");
		},
		onRebuild: () => {
			run("rebuild");
		}
	}), confirmSkip && /* @__PURE__ */ react.createElement(OverlayLayer, null, /* @__PURE__ */ react.createElement(ConfirmDialog, {
		title: skipCopy.title,
		body: skipCopy.body,
		confirmLabel: skipCopy.confirmLabel,
		cancelLabel: skipCopy.cancelLabel,
		busy: busy !== null,
		onCancel: () => {
			setConfirmSkip(false);
		},
		onConfirm: () => {
			setConfirmSkip(false);
			run("skip");
		}
	})));
}
/**
* 「重置团队」按钮（D59，房间级、对全部房间可用；设计 §22.9 允许放成员栏头部）：
* 确认弹层说明「只收尾单任务成员、常驻成员与历史不动」→ POST /reset-team；
* pipeline running 时服务端三段式拒绝，这里按成员栏停止按钮同口径行内展示 summary + hint。
* 成功后 onChanged() 驱动 RoomTracker.refresh（名册状态回 not_started、计数归零），本地行内提示
* 「团队已重置：N 个…」（服务端 system 收尾播报仍会随下一拍轮询进群，两者信息一致）。
*/
function ResetTeamButton(props) {
	const { t } = props;
	const [busy, setBusy] = react.useState(false);
	const [error, setError] = react.useState(null);
	const [notice, setNotice] = react.useState(null);
	const [confirming, setConfirming] = react.useState(false);
	const busyRef = react.useRef(false);
	const sessionRef = react.useRef(props.sessionId);
	sessionRef.current = props.sessionId;
	react.useEffect(() => {
		if (notice === null) return;
		const timer = setTimeout(() => {
			setNotice(null);
		}, PIPELINE_NOTICE_CLEAR_MS);
		return () => {
			clearTimeout(timer);
		};
	}, [notice]);
	react.useEffect(() => {
		busyRef.current = false;
		setBusy(false);
		setError(null);
		setNotice(null);
		setConfirming(false);
	}, [props.sessionId]);
	const start = react.useCallback(() => {
		const api = props.api;
		const sessionId = props.sessionId;
		if (api === void 0 || sessionId === void 0 || busyRef.current) return;
		busyRef.current = true;
		setBusy(true);
		setError(null);
		setNotice(null);
		(async () => {
			const result = await runResetTeamAction({
				api,
				sessionId,
				t,
				isCurrentSession: () => sessionRef.current === sessionId
			});
			busyRef.current = false;
			if (result.kind === "stale") return;
			setBusy(false);
			if (result.kind === "failed") {
				setError(result.message);
				return;
			}
			setNotice(result.notice);
			props.onChanged?.();
		})();
	}, [
		props.api,
		props.sessionId,
		props.onChanged,
		t
	]);
	if (props.api === void 0 || props.sessionId === void 0) return null;
	const copy = pipelineConfirmCopy("reset", "", t);
	return /* @__PURE__ */ react.createElement("div", { className: "ta-memberbar-reset" }, /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-btn ta-btn-mini ta-btn-ghost-danger",
		disabled: busy,
		title: t("pipeline.resetTeam"),
		onClick: () => {
			setConfirming(true);
		}
	}, t("pipeline.resetTeam")), error !== null && /* @__PURE__ */ react.createElement("p", {
		className: "ta-memberbar-row-error",
		role: "alert",
		title: error
	}, error), notice !== null && /* @__PURE__ */ react.createElement("p", {
		className: "ta-pipeline-notice",
		role: "status"
	}, notice), confirming && /* @__PURE__ */ react.createElement(OverlayLayer, null, /* @__PURE__ */ react.createElement(ConfirmDialog, {
		title: copy.title,
		body: copy.body,
		confirmLabel: copy.confirmLabel,
		cancelLabel: copy.cancelLabel,
		busy,
		onCancel: () => {
			setConfirming(false);
		},
		onConfirm: () => {
			setConfirming(false);
			start();
		}
	})));
}
/**
* 选中项 → 插入文本：`@A @B `（保序；多选以空格分隔、末尾留一个空格——与手打 `@名 ` 后继续
* 输入的自然形态一致）。空选中/空名 → ''。
*/
function mentionSequence(names) {
	const tokens = names.filter((name) => typeof name === "string" && name !== "").map((name) => `@${name}`);
	return tokens.length === 0 ? "" : `${tokens.join(" ")} `;
}
/** 退化兜底：草稿末尾追加（草稿非空且不以空白结尾时补一个空格分隔） */
function appendDraft(draft, text) {
	if (draft === "") return text;
	return /\s$/.test(draft) ? `${draft}${text}` : `${draft} ${text}`;
}
/** 一次尝试：抛错/返回非 true 都按未成功处理（绝不把异常抛给点击处理方） */
function attempt(run) {
	try {
		return run();
	} catch {
		return false;
	}
}
/**
* 把 `text` 插到输入框光标处（首选 captureInsertion + insertText，保留引用 chips 与光标位置）。
*
* 降级链（报告 §一 记录）：
* 1. `insertText(text, span)` 返回 true → 'inserted'（正常路径；返回 false = 草稿已变/发送锁定，
*    **不再 setDraft**——那会用陈旧草稿覆盖用户内容，直接 'failed' 让 UI 提示重试）；
* 2. captureInsertion 不可用但 insertText 在 → 不带 span 试一次（宿主兼容性未知的降级）；
* 3. insertText 也不可用 → setDraft(appendDraft(draft, text)) 追加（会清 chips，退化宿主才走）；
* 4. 全不可用 / 抛错 → 'failed'。
* @param actions 槽位下发的 inputActions（形状异常按不可用处理）
* @param text mentionSequence 产出的插入文本
* @param draft 当前草稿（仅退化追加分支使用）
*/
function insertMentions(actions, text, draft = "") {
	if (text === "") return "failed";
	if (typeof actions !== "object" || actions === null) return "failed";
	const face = actions;
	const capture = typeof face.captureInsertion === "function" ? face.captureInsertion : null;
	const insert = typeof face.insertText === "function" ? face.insertText : null;
	if (capture !== null && insert !== null) {
		let span;
		if (attempt(() => {
			span = capture();
			return true;
		}) && attempt(() => insert(text, span) === true)) return "inserted";
		return "failed";
	}
	if (insert !== null && attempt(() => insert(text, void 0) === true)) return "inserted";
	const setDraft = typeof face.setDraft === "function" ? face.setDraft : null;
	if (setDraft !== null && attempt(() => {
		setDraft(appendDraft(draft, text));
		return true;
	})) return "replaced";
	return "failed";
}
/**
* 选中项直接插入（@按钮浮层与成员栏行点击共用）：mentionSequence + insertMentions。
* @param actions 槽位下发的 inputActions
* @param draft 当前草稿（退化追加分支用）
* @param names 选中目标（名册规范名 / `所有人` / `Lead`；保序）
*/
function insertMentionTokens(actions, draft, names) {
	return insertMentions(actions, mentionSequence(names), draft);
}
/** InputState 的最小消费面（input.ts:306-326：draft 是编辑器文本投影） */
var selectDraft = (state) => {
	if (state === null || typeof state !== "object") return void 0;
	const draft = state.draft;
	return typeof draft === "string" ? draft : void 0;
};
/** 桥缺席时的占位 hook：没有内部 hook，调用序稳定（只把 undefined 透给 selector） */
var absentSelectorHook = (selector) => selector(void 0);
/** 读当前草稿：session 作用域标准 prop `useInput` 是 selector hook（slots.ts:398-399），
* 在组件渲染期无条件调用一次。`useInput` 的在场与否由槽位作用域决定、挂载期内不会翻转
* （成员栏/输入按钮同属 session 作用域），因此这里用「桥缺席 → 占位 hook」的分支是安全的
* （与 member-bar.tsx 的 SessionRunningBadge 同一论证）。
* @returns 草稿字符串；读不到（桥缺席/快照形状异常）→ ''
*/
function readDraft(useInput) {
	const draft = (typeof useInput === "function" ? useInput : absentSelectorHook)(selectDraft);
	return typeof draft === "string" ? draft : "";
}
//#endregion
//#region
/** 行内插入失败文案的自动清除时长（P1-2：3s 后消失，不长期占位） */
var INSERT_ERROR_CLEAR_MS = 3e3;
/**
* 一次行点击插入尝试 → 行内错误：失败给 {key, message}，成功清空（null）。
* 纯函数供容器与测试共用（容器把它接进 setState，渲染层只消费结果）。
*/
function insertRowError(key, outcome, message) {
	return outcome === "failed" ? {
		key,
		message
	} : null;
}
/** useSession 桥的 selector：只取 running（快照形状异常按「读不到」处理，走降级） */
var selectSessionRunning = (state) => {
	if (state === null || typeof state !== "object") return void 0;
	const running = state.running;
	return typeof running === "boolean" ? running : void 0;
};
/**
* 状态徽标：五态文案（locale）+ data-status 样式钩子（灰/绿/品牌色动态/暗/红）；成员卡片复用。
* M8（§19.1 / D29）；M24 / D80：`ended` 的含义按会话策略分叉——单任务成员是「已退场」
* （本轮任务结束、下一轮重新拉起），常驻成员仍是「已结束」（中断/结束后可继续复用语境）。
* 策略缺省（旧房间/旧服务端）按 resident 文案。
*/
function StatusBadge({ status, t, lifecycle }) {
	const retired = status === "ended" && lifecycle === "task";
	return /* @__PURE__ */ react.createElement("span", {
		className: "ta-memberbar-status",
		"data-status": status,
		"data-lifecycle": retired ? "task" : void 0
	}, retired ? t("members.status.retired") : t(`members.status.${status}`));
}
/** 模型徽标：非空 provider/model（CSS 截断 + title 全文）；空串「跟随 Lead」（locale）；成员卡片复用 */
function ModelBadge({ model, t }) {
	if (model === "") return /* @__PURE__ */ react.createElement("span", { className: "ta-memberbar-model ta-memberbar-model-follow" }, t("members.model.follow"));
	return /* @__PURE__ */ react.createElement("span", {
		className: "ta-memberbar-model",
		title: model
	}, model);
}
/**
* 名册行（M5 P0-1 改两行）：第一行 头像 + 角色名（名字永远可见），第二行 状态徽标 + 模型徽标
* +（可停时）停止按钮。230px 栏宽下「最长模型串 + 执行任务中 + 停止按钮」同屏时名字不再被压成
* 0 宽；行显式列布局 + 栏 overflow-x:hidden 禁掉横向滚动条（宽度预算见任务报告）。
* M11：行首色点换成 20px 角色头像（`entry.avatar` 空串 = 按名字自动散列，见 avatar.tsx）。
* title 挂角色名（此前是身份描述——名字被截断后无从找回）；描述仍在成员卡片里。
* React.memo（M3-2 审查 Minor#24）——交互回调由容器用 useCallback 保持引用稳定，
* entry/t/布尔量不变时一次轮询 publish 不重渲染全部成员行。导出给展示层测试断言 memo 包裹。
*/
var MemberRow = react.memo(function MemberRow(props) {
	const { entry, t, status, onInsert, onStop, onRebuild } = props;
	const insert = onInsert === void 0 ? void 0 : () => {
		onInsert(entry.name, entry.roleId);
	};
	const insertKeyDown = onInsert === void 0 ? void 0 : (event) => {
		if (event.target !== event.currentTarget) return;
		if (event.key !== "Enter" && event.key !== " ") return;
		event.preventDefault();
		onInsert(entry.name, entry.roleId);
	};
	return /* @__PURE__ */ react.createElement("div", {
		className: "ta-memberbar-item",
		"data-role-id": entry.roleId
	}, /* @__PURE__ */ react.createElement("div", {
		className: "ta-memberbar-row",
		"data-clickable": onInsert === void 0 ? "false" : "true",
		role: onInsert === void 0 ? void 0 : "button",
		tabIndex: onInsert === void 0 ? void 0 : 0,
		title: entry.name,
		"aria-label": onInsert === void 0 ? void 0 : entry.lifecycle === "task" ? t("members.row.insertHintTask", { name: entry.name }) : t("members.row.insertHint", { name: entry.name }),
		onClick: insert,
		onKeyDown: insertKeyDown
	}, /* @__PURE__ */ react.createElement("span", { className: "ta-memberbar-row-main" }, /* @__PURE__ */ react.createElement(RoleAvatar, {
		avatar: entry.avatar ?? "",
		name: entry.name,
		color: entry.color,
		size: 20,
		title: ""
	}), /* @__PURE__ */ react.createElement("span", {
		className: "ta-memberbar-name",
		title: entry.name
	}, entry.name), entry.lifecycle === "task" && /* @__PURE__ */ react.createElement("span", {
		className: "ta-memberbar-task-badge",
		title: t("members.task.badgeHint")
	}, t("members.task.badge"))), /* @__PURE__ */ react.createElement("span", { className: "ta-memberbar-row-meta" }, /* @__PURE__ */ react.createElement(StatusBadge, {
		status,
		lifecycle: entry.lifecycle,
		t
	}), /* @__PURE__ */ react.createElement(ModelBadge, {
		model: entry.model,
		t
	}), props.canStop && onStop !== void 0 && /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-btn ta-btn-mini ta-memberbar-stop",
		disabled: props.busy,
		title: t("members.stop.title", { name: entry.name }),
		"aria-label": t("members.stop.title", { name: entry.name }),
		onClick: (event) => {
			event.stopPropagation();
			onStop(entry.roleId);
		},
		onKeyDown: (event) => {
			event.stopPropagation();
		}
	}, props.busy ? t("members.stopping") : t("members.stop")), props.canRebuild === true && onRebuild !== void 0 && /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-btn ta-btn-mini ta-memberbar-rebuild",
		disabled: props.busy,
		title: t("members.rebuild.title", { name: entry.name }),
		"aria-label": t("members.rebuild.title", { name: entry.name }),
		onClick: (event) => {
			event.stopPropagation();
			onRebuild(entry.roleId);
		},
		onKeyDown: (event) => {
			event.stopPropagation();
		}
	}, t("members.rebuild")))), props.error !== null && /* @__PURE__ */ react.createElement("p", {
		className: "ta-memberbar-row-error",
		role: "alert",
		title: props.error
	}, props.error));
});
/** Lead 置顶行状态：useSession 桥可用 → 会话运行态；否则消息活跃度推导（降级方案） */
function LeadStatusBadge(props) {
	if (typeof props.useSession !== "function") return /* @__PURE__ */ react.createElement(StatusBadge, {
		status: leadStatusFromMessages(props.messages, Date.now()),
		t: props.t
	});
	return /* @__PURE__ */ react.createElement(SessionRunningBadge, {
		t: props.t,
		useSession: props.useSession,
		messages: props.messages
	});
}
/**
* 会话运行态徽标：内部无条件调用 useSession 桥（挂载期 props 形状稳定；桥缺席时父级
* 改挂降级分支，不会出现同组件内 hook 调用序漂移）。读不到布尔（异常宿主形状）也降级。
*/
function SessionRunningBadge(props) {
	const running = props.useSession(selectSessionRunning);
	if (typeof running !== "boolean") return /* @__PURE__ */ react.createElement(StatusBadge, {
		status: leadStatusFromMessages(props.messages, Date.now()),
		t: props.t
	});
	return /* @__PURE__ */ react.createElement(StatusBadge, {
		status: running ? "running" : "idle",
		t: props.t
	});
}
/** 成员卡片复用 Lead 状态徽标（@Lead chip → 卡片） */
function LeadStatus(props) {
	return /* @__PURE__ */ react.createElement(LeadStatusBadge, {
		t: props.t,
		useSession: props.useSession,
		messages: props.messages
	});
}
/** Lead 置顶行：Lead 标识 + 状态（无模型徽标——Lead 用宿主原生会话模型菜单）+ 行点击 @Lead */
function LeadRow(props) {
	const insert = props.onInsert === void 0 ? void 0 : () => {
		props.onInsert?.("Lead");
	};
	const insertKeyDown = props.onInsert === void 0 ? void 0 : (event) => {
		if (event.key !== "Enter" && event.key !== " ") return;
		event.preventDefault();
		props.onInsert?.("Lead");
	};
	const error = props.error ?? null;
	return /* @__PURE__ */ react.createElement("div", { className: "ta-memberbar-item" }, /* @__PURE__ */ react.createElement("div", {
		className: "ta-memberbar-row ta-memberbar-lead",
		"data-clickable": props.onInsert === void 0 ? "false" : "true",
		role: props.onInsert === void 0 ? void 0 : "button",
		tabIndex: props.onInsert === void 0 ? void 0 : 0,
		title: props.onInsert === void 0 ? void 0 : props.t("members.row.insertHint", { name: "Lead" }),
		onClick: insert,
		onKeyDown: insertKeyDown
	}, /* @__PURE__ */ react.createElement("span", { className: "ta-memberbar-row-main" }, /* @__PURE__ */ react.createElement("span", { className: "ta-memberbar-lead-badge" }, "Lead"), /* @__PURE__ */ react.createElement(LeadStatusBadge, {
		t: props.t,
		useSession: props.useSession,
		messages: props.messages
	}))), error !== null && /* @__PURE__ */ react.createElement("p", {
		className: "ta-memberbar-row-error",
		role: "alert",
		title: error
	}, error));
}
/**
* 成员栏容器（chat-view 的 aside）：折叠状态 + 停止/接入交互态的唯一所有者。视图拆分给
* MemberBarView，静态渲染测试两形态直测（hero-option 的 HeroOption/HeroOptionView 同款手法）。
*/
function TeamMemberBar(props) {
	const [collapsed, setCollapsed] = react.useState(false);
	const [interactions, setInteractions] = react.useState(EMPTY_MEMBER_INTERACTIONS);
	/** 行点击插入失败（P1-2）：行下方提示，3s 自动清（见下 effect） */
	const [insertError, setInsertError] = react.useState(null);
	/** 同步在飞集合：两次点击落在同一渲染帧内也能挡住（state 要等重渲染才可见） */
	const inFlight = react.useRef(/* @__PURE__ */ new Set());
	/** 当前会话的最新值（异步续体在 await 之后要用它判断「是否已经切走」） */
	const sessionRef = react.useRef(props.sessionId);
	sessionRef.current = props.sessionId;
	const draft = readDraft(props.useInput);
	const draftRef = react.useRef("");
	draftRef.current = draft;
	const canInsert = typeof props.inputActions === "object" && props.inputActions !== null;
	const insertMention = react.useCallback((name, roleId) => {
		const outcome = insertMentionTokens(props.inputActions, draftRef.current, [name]);
		setInsertError(insertRowError(roleId ?? "Lead", outcome, props.t("mention.insert.failed")));
		if (roleId !== void 0) setInteractions((current) => clearMemberError(current, roleId));
	}, [props.inputActions, props.t]);
	react.useEffect(() => {
		if (insertError === null) return;
		const timer = setTimeout(() => {
			setInsertError(null);
		}, INSERT_ERROR_CLEAR_MS);
		return () => {
			clearTimeout(timer);
		};
	}, [insertError]);
	react.useEffect(() => {
		inFlight.current.clear();
		setInteractions(EMPTY_MEMBER_INTERACTIONS);
		setInsertError(null);
	}, [props.sessionId]);
	react.useEffect(() => {
		setInteractions((current) => pruneSettledEnded(current, props.roster));
	}, [props.roster]);
	const stopMember = react.useCallback((roleId) => {
		const api = props.api;
		const sessionId = props.sessionId;
		if (api === void 0 || sessionId === void 0) return;
		if (inFlight.current.has(roleId) || interruptBlocked(interactions, roleId)) return;
		inFlight.current.add(roleId);
		setInteractions((current) => beginInterrupt(current, roleId));
		(async () => {
			const outcome = await requestMemberInterrupt(api, sessionId, roleId, props.t);
			inFlight.current.delete(roleId);
			if (!interruptOutcomeApplies(sessionRef.current, sessionId)) return;
			setInteractions((current) => applyInterruptOutcome(current, roleId, outcome));
			if (outcome.kind === "stopped") props.onChanged?.();
		})();
	}, [
		interactions,
		props.api,
		props.sessionId,
		props.t,
		props.onChanged
	]);
	/**
	* M12 / D58 常驻成员「重建」：与停止共用同一套交互态（busy 防双击 / 乐观 ended / 行内错误）。
	* 服务端语义 = interrupt（如在跑）+ markMemberEnded → 行置 ended，下次派发自然新开会话；
	* 成功按「已停止」落交互态并 refresh（下次轮询如实显示 ended），失败走行内三段式。
	*/
	const rebuildMember = react.useCallback((roleId) => {
		const api = props.api;
		const sessionId = props.sessionId;
		if (api === void 0 || api.rebuild === void 0 || sessionId === void 0) return;
		if (inFlight.current.has(roleId) || interruptBlocked(interactions, roleId)) return;
		inFlight.current.add(roleId);
		setInteractions((current) => beginInterrupt(current, roleId));
		(async () => {
			const outcome = await requestMemberRebuild(api, sessionId, roleId, props.t);
			inFlight.current.delete(roleId);
			if (!interruptOutcomeApplies(sessionRef.current, sessionId)) return;
			setInteractions((current) => applyInterruptOutcome(current, roleId, outcome.kind === "rebuilt" ? {
				kind: "stopped",
				name: outcome.roleId
			} : {
				kind: "failed",
				message: outcome.message
			}));
			if (outcome.kind === "rebuilt") props.onChanged?.();
		})();
	}, [
		interactions,
		props.api,
		props.sessionId,
		props.t,
		props.onChanged
	]);
	return /* @__PURE__ */ react.createElement(MemberBarView, {
		t: props.t,
		roster: props.roster,
		messages: props.messages,
		useSession: props.useSession,
		collapsed,
		onToggleCollapsed: () => {
			setCollapsed((value) => !value);
		},
		onInsertMention: canInsert ? insertMention : void 0,
		onStopMember: props.api === void 0 || props.sessionId === void 0 ? void 0 : stopMember,
		onRebuildMember: props.api?.rebuild === void 0 || props.sessionId === void 0 ? void 0 : rebuildMember,
		interactions,
		insertError,
		sessionId: props.sessionId,
		pipelineApi: props.pipelineApi,
		onChanged: props.onChanged
	});
}
/** 成员栏纯视图：展开（头 + Lead 行 + 名册行）/ 折叠（窄条只剩展开按钮）两形态 */
function MemberBarView(props) {
	const interactions = props.interactions ?? EMPTY_MEMBER_INTERACTIONS;
	const insertError = props.insertError ?? null;
	const runningCount = props.roster.reduce((count, entry) => optimisticMemberStatus(entry.memberStatus, interactions.ended.has(entry.roleId)) === "running" ? count + 1 : count, 0);
	if (props.collapsed) return /* @__PURE__ */ react.createElement("aside", {
		className: "ta-memberbar",
		"data-collapsed": "true",
		"aria-label": props.t("members.title")
	}, /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-btn ta-btn-mini ta-memberbar-toggle",
		onClick: props.onToggleCollapsed,
		title: props.t("members.expand"),
		"aria-label": props.t("members.expand"),
		"aria-expanded": "false"
	}, /* @__PURE__ */ react.createElement("span", {
		className: "ta-memberbar-toggle-glyph",
		"aria-hidden": "true"
	}, "»")), runningCount > 0 && /* @__PURE__ */ react.createElement("span", {
		className: "ta-memberbar-collapsed-running",
		title: props.t("members.running.count", { count: runningCount }),
		"aria-label": props.t("members.running.count", { count: runningCount })
	}, /* @__PURE__ */ react.createElement("span", {
		className: "ta-memberbar-collapsed-dot",
		"aria-hidden": "true"
	}), runningCount));
	return /* @__PURE__ */ react.createElement("aside", {
		className: "ta-memberbar",
		"data-collapsed": "false",
		"aria-label": props.t("members.title")
	}, /* @__PURE__ */ react.createElement("div", { className: "ta-memberbar-head" }, /* @__PURE__ */ react.createElement("span", { className: "ta-memberbar-title" }, props.t("members.title")), /* @__PURE__ */ react.createElement("span", {
		className: "ta-memberbar-count",
		title: props.t("members.count.title", { count: props.roster.length })
	}, props.roster.length), /* @__PURE__ */ react.createElement(ResetTeamButton, {
		t: props.t,
		sessionId: props.sessionId,
		api: props.pipelineApi,
		onChanged: props.onChanged
	}), /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-btn ta-btn-mini ta-memberbar-toggle",
		onClick: props.onToggleCollapsed,
		title: props.t("members.collapse"),
		"aria-label": props.t("members.collapse"),
		"aria-expanded": "true"
	}, /* @__PURE__ */ react.createElement("span", {
		className: "ta-memberbar-toggle-glyph",
		"aria-hidden": "true"
	}, "«"))), /* @__PURE__ */ react.createElement("div", { className: "ta-memberbar-list" }, /* @__PURE__ */ react.createElement(LeadRow, {
		t: props.t,
		useSession: props.useSession,
		messages: props.messages,
		onInsert: props.onInsertMention,
		error: insertError !== null && insertError.key === "Lead" ? insertError.message : null
	}), props.roster.map((entry) => {
		const actual = optimisticMemberStatus(entry.memberStatus, interactions.ended.has(entry.roleId));
		const status = actual === entry.memberStatus ? entry.statusKind ?? actual : actual;
		const rowError = interactions.errors.get(entry.roleId) ?? null ?? (insertError !== null && insertError.key === entry.roleId ? insertError.message : null);
		return /* @__PURE__ */ react.createElement(MemberRow, {
			key: entry.roleId,
			entry,
			t: props.t,
			status,
			busy: interactions.busy.has(entry.roleId),
			canRebuild: props.onRebuildMember !== void 0,
			error: rowError,
			canStop: stoppableStatus(actual) && props.onStopMember !== void 0,
			onInsert: props.onInsertMention,
			onStop: props.onStopMember,
			onRebuild: props.onRebuildMember
		});
	})));
}
//#endregion
//#region
/**
* 成员卡片打开后的实时目标（M5-2 P2「成员卡片打开后状态不再更新」）：`MentionTarget` 是点击
* 瞬间捕获的快照，卡片开着时轮询刷新了名册也不会变。这里按 roleId 从**当前名册**取实时条目；
* 名册里已没有该成员（被移出/房间复位/解析失败跳过）时退回点击时的捕获值兜底。
*/
function resolveMentionTarget(target, roster) {
	if (target.kind !== "member") return target;
	const live = roster.find((entry) => entry.roleId === target.entry.roleId);
	return live === void 0 ? target : {
		kind: "member",
		entry: live
	};
}
/**
* 用名册建 @ 解析器（与 Host parseMentions 同优先级：名册 > `所有人`/`all` > `Lead`）。
* 名册名重复（数据畸形）取首个；空名跳过。
*/
function createMentionLookup(roster) {
	const byName = /* @__PURE__ */ new Map();
	for (const entry of roster) {
		if (entry.name === "") continue;
		const key = entry.name.toLowerCase();
		if (!byName.has(key)) byName.set(key, entry);
	}
	return (candidate) => {
		if (typeof candidate !== "string" || candidate === "") return null;
		const key = candidate.toLowerCase();
		const member = byName.get(key);
		if (member !== void 0) return {
			kind: "member",
			entry: member
		};
		if (key === "all" || candidate === "所有人") return { kind: "all" };
		if (key === "lead") return { kind: "lead" };
		return null;
	};
}
/**
* 把一段**纯文本**切成 text/mention 片段：空白分隔的每个 token 独立判定（与 Host 切段同边界，
* 因此 `@Dev，`、`hi@Dev`、全角 `＠Dev` 都保持原样）。非名册的 @ 原样进 text 片段。
* 只处理调用方给的纯文本——代码块/行内代码由 chat-view 的 markdown 层保证不进这里（设计 §11.3）。
* @param text 纯文本（可以含空白与换行）
* @param resolve token 候选名 → 目标（通常 createMentionLookup 的产物）
*/
function scanMentionTokens(text, resolve) {
	if (text === "") return [];
	const pieces = [];
	let cursor = 0;
	for (const match of text.matchAll(/\S+/g)) {
		const token = match[0];
		const index = match.index ?? 0;
		const target = token.startsWith("@") && token.length > 1 ? resolve(token.slice(1)) : null;
		if (target === null) continue;
		if (index > cursor) pieces.push({
			kind: "text",
			text: text.slice(cursor, index)
		});
		pieces.push({
			kind: "mention",
			text: token,
			target
		});
		cursor = index + token.length;
	}
	if (cursor === 0) return [{
		kind: "text",
		text
	}];
	if (cursor < text.length) pieces.push({
		kind: "text",
		text: text.slice(cursor)
	});
	return pieces;
}
//#endregion
//#region
/**
* @ 高亮 chip：成员/Lead 是 `<button>`（点击开卡片），`所有人` 是 `<span>`（无卡片）。
* `onOpen` 缺席时成员也退化为 span（只读渲染，例如未接卡片的孤立调用）。
* @param props.text - 原文 token（`@Dev`；保留用户书写的大小写与形式）
* @param props.target - @ 解析目标（member/lead/all）
* @param props.onOpen - 点击开卡片（target + 原文 token）
*/
function MentionChip(props) {
	const { text, target } = props;
	const open = props.onOpen;
	if (target.kind === "all" || open === void 0) return /* @__PURE__ */ react.createElement("span", {
		className: "ta-md-mention",
		"data-kind": target.kind
	}, text);
	const roleId = target.kind === "member" ? target.entry.roleId : void 0;
	return /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-md-mention ta-md-mention-action",
		"data-kind": target.kind,
		"data-role-id": roleId,
		onClick: (event) => {
			event.stopPropagation();
			open(target, text);
		}
	}, text);
}
/**
* 成员卡片浮层：名册成员显示状态/身份描述/模型徽标；@Lead 显示会话运行态 + Lead 身份说明；
* `所有人` 不支持（返回 null——调用方不会为它开卡片）。遮罩点击/关闭按钮关闭。
* P1-8：Esc 关闭、焦点进卡片、Tab 循环、关闭后焦点回归 @chip，统一走 useOverlayFocus。
*/
function MemberCardDialog(props) {
	const { t, target } = props;
	const cardRef = react.useRef(null);
	useOverlayFocus({
		active: target.kind !== "all",
		rootRef: cardRef,
		onClose: props.onClose
	});
	if (target.kind === "all") return null;
	const member = target.kind === "member" ? target.entry : null;
	const name = member === null ? "Lead" : member.name;
	return /* @__PURE__ */ react.createElement("div", {
		className: "ta-dialog-mask",
		onClick: props.onClose
	}, /* @__PURE__ */ react.createElement("div", {
		ref: cardRef,
		className: "ta-dialog ta-membercard",
		role: "dialog",
		"aria-modal": "true",
		"aria-label": t("members.card.title", { name }),
		onClick: (event) => {
			event.stopPropagation();
		}
	}, /* @__PURE__ */ react.createElement("div", { className: "ta-membercard-head" }, member === null ? /* @__PURE__ */ react.createElement("span", { className: "ta-memberbar-lead-badge" }, "Lead") : /* @__PURE__ */ react.createElement(RoleAvatar, {
		avatar: member.avatar ?? "",
		name: member.name,
		color: member.color,
		size: 22,
		title: ""
	}), /* @__PURE__ */ react.createElement("span", { className: "ta-membercard-name" }, name), member === null ? /* @__PURE__ */ react.createElement(LeadStatus, {
		t,
		useSession: props.useSession,
		messages: props.messages
	}) : /* @__PURE__ */ react.createElement(StatusBadge, {
		status: member.statusKind ?? member.memberStatus,
		lifecycle: member.lifecycle,
		t
	}), /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-btn ta-btn-mini ta-membercard-close",
		onClick: props.onClose,
		"aria-label": t("members.card.close")
	}, "×")), /* @__PURE__ */ react.createElement("p", { className: "ta-membercard-desc" }, member === null ? t("members.lead.description") : member.description === "" ? t("members.card.noDescription") : member.description), member !== null && /* @__PURE__ */ react.createElement("div", { className: "ta-membercard-model" }, /* @__PURE__ */ react.createElement("span", { className: "ta-membercard-model-label" }, t("members.card.model")), /* @__PURE__ */ react.createElement(ModelBadge, {
		model: member.model,
		t
	})), member !== null && member.agentPreset !== void 0 && member.agentPreset !== "" && /* @__PURE__ */ react.createElement("div", { className: "ta-membercard-model" }, /* @__PURE__ */ react.createElement("span", { className: "ta-membercard-model-label" }, t("members.card.preset")), /* @__PURE__ */ react.createElement("span", {
		className: "ta-membercard-preset",
		title: member.agentPreset
	}, member.agentPreset)), /* @__PURE__ */ react.createElement("div", { className: "ta-dialog-actions" }, /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-btn",
		onClick: props.onClose
	}, t("members.card.close")))));
}
//#endregion
//#region
var FENCE_OPEN = /^ {0,3}```[ \t]*([^\n`]*)[ \t]*$/;
var FENCE_CLOSE = /^ {0,3}```[ \t]*$/;
/** ATX 标题：`#`1–6 + 空白 + 文本；`#######` 七个 # 因「6 个之后还要求空白」而不成标题 */
var HEADING = /^ {0,3}(#{1,6})\s+(.*)$/;
/** 分隔线：同一字符 ×3 以上，整行只有它。`- 项` 不是 hr（`-` 后是空白而非第二个 `-`） */
var HR = /^ {0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/;
/** 列表项：`-` / `*` / `+` 或 `1.`；第 1 组缩进（≥2 空格算第 2 层），第 3 组文本 */
var LIST_ITEM = /^(\s*)([-*+]|\d+\.)\s+(.*)$/;
/** 引用行：最多 3 个前导空格 + `>` + 可选一个空格 */
var QUOTE_LINE = /^ {0,3}>\s?(.*)$/;
/**
* 表格分隔行（GFM 口径，design §35.2 的 `|:--|`、ux 样张的 `|:--|:--|:--|`）：
* 两侧管道可省，每列 `:?-+:?`（**1 个连字符起**），列数 ≥1——所以 `| a |` + `| --- |`
* 这种单列表也是表。`isTableStart` 另外要求这一行至少有一个未转义的 `|`：裸 `---` 行
* 不当作分隔行（否则 `文字 | 文字` 后跟一条分隔线会被误判成表，与 setext 标题/分隔线撞车）。
*/
var TABLE_SEPARATOR = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
/** 标题尾部闭合 `#` 序列：GFM 要求它前面有空白，`C#` 这类正文原样保留 */
var HEADING_CLOSING = /^(.*?)\s+#+$/;
/**
* 正文 → 块序列（逐行状态机，优先级 fence > heading > hr > table > list > quote > para，§18.4）。
*
* - 换行：入口先把 CRLF / 裸 CR 归一成 LF（复审 P2）——否则 Windows 回传的正文里标题行尾挂着
*   `\r`，`## 标题` / 列表 / 引用会静默不渲染（表格反而正常，最难排查）；
* - 围栏：闭合行或 EOF 收尾；未闭合把余文全当代码（「写一半的代码块」容错，既有行为）；
* - 段落：空行或任一上表块的起始行收尾；段内换行保留（渲染层 pre-wrap）；
* - 表格：表头与下一行分隔行都要有未转义的 `|` 才成表——`a | b` 这类普通文本仍是段落；
* - 引用：连续 `>` 行合并（`\n` 连接），空行结束；合并后为空的畸形引用直接丢弃。
*/
function splitMarkdownBlocks(text) {
	const blocks = [];
	const lines = text.replace(/\r\n?/g, "\n").split("\n");
	let index = 0;
	while (index < lines.length) {
		const line = lines[index];
		if (line.trim() === "") {
			index += 1;
			continue;
		}
		const fence = FENCE_OPEN.exec(line);
		if (fence !== null) {
			let close = index + 1;
			while (close < lines.length && !FENCE_CLOSE.test(lines[close])) close += 1;
			const closed = close < lines.length;
			const code = lines.slice(index + 1, closed ? close : lines.length).join("\n");
			blocks.push({
				kind: "code",
				lang: fence[1]?.trim() ?? "",
				code
			});
			index = closed ? close + 1 : lines.length;
			continue;
		}
		const heading = HEADING.exec(line);
		if (heading !== null) {
			blocks.push({
				kind: "heading",
				level: heading[1].length,
				text: headingText(heading[2])
			});
			index += 1;
			continue;
		}
		if (HR.test(line)) {
			blocks.push({ kind: "hr" });
			index += 1;
			continue;
		}
		if (isTableStart(lines, index)) {
			const header = splitTableRow(line);
			const separatorCells = splitTableRow(lines[index + 1]);
			const align = header.map((_cell, column) => tableAlignOf(separatorCells[column] ?? ""));
			const rows = [];
			let cursor = index + 2;
			while (cursor < lines.length) {
				const row = lines[cursor];
				if (row.trim() === "" || !hasUnescapedPipe(row)) break;
				const cells = splitTableRow(row);
				rows.push(header.map((_headerCell, column) => cells[column] ?? ""));
				cursor += 1;
			}
			blocks.push({
				kind: "table",
				align,
				header,
				rows
			});
			index = cursor;
			continue;
		}
		const item = LIST_ITEM.exec(line);
		if (item !== null) {
			const ordered = !/^[-*+]$/.test(item[2]);
			const items = [];
			let cursor = index;
			while (cursor < lines.length) {
				const current = LIST_ITEM.exec(lines[cursor]);
				if (current === null) break;
				items.push({
					depth: current[1].length >= 2 ? 1 : 0,
					text: current[3]
				});
				cursor += 1;
			}
			blocks.push({
				kind: "list",
				ordered,
				items
			});
			index = cursor;
			continue;
		}
		if (QUOTE_LINE.exec(line) !== null) {
			const parts = [];
			let cursor = index;
			while (cursor < lines.length) {
				const current = QUOTE_LINE.exec(lines[cursor]);
				if (current === null) break;
				parts.push(current[1]);
				cursor += 1;
			}
			const quoteText = parts.join("\n");
			if (quoteText.trim() !== "") blocks.push({
				kind: "quote",
				text: quoteText
			});
			index = cursor;
			continue;
		}
		const start = index;
		let end = index;
		while (end < lines.length) {
			if (lines[end].trim() === "") break;
			if (end > start && isBlockStart(lines, end)) break;
			end += 1;
		}
		const paragraph = lines.slice(start, end).join("\n");
		if (paragraph.trim() !== "") blocks.push({
			kind: "para",
			text: paragraph
		});
		index = end;
	}
	return blocks;
}
/** 标题文本：去掉尾部闭合 `#`（`## 标题 ##` → `标题`；`C#` 不动） */
function headingText(raw) {
	const trimmed = raw.trim();
	const closing = HEADING_CLOSING.exec(trimmed);
	return (closing === null ? trimmed : closing[1]).trim();
}
/** 这一行是不是某个块的起始（段落收集时用来决定何时收尾） */
function isBlockStart(lines, index) {
	const line = lines[index];
	if (FENCE_OPEN.test(line)) return true;
	if (HEADING.test(line)) return true;
	if (HR.test(line)) return true;
	if (isTableStart(lines, index)) return true;
	if (LIST_ITEM.test(line)) return true;
	return QUOTE_LINE.test(line);
}
/** 表格起始（§18.4 + 复审 P1/P2：GFM 1 连字符起、允许单列、按**未转义**竖线计数列数） */
function isTableStart(lines, index) {
	const header = lines[index];
	const separator = lines[index + 1];
	if (separator === void 0) return false;
	if (!hasUnescapedPipe(header) || !hasUnescapedPipe(separator)) return false;
	if (!TABLE_SEPARATOR.test(separator)) return false;
	return splitTableRow(header).length >= splitTableRow(separator).length;
}
/** 这一行有没有未转义的 `|`（与 splitTableRow 同一口径：`\|` 跳过） */
function hasUnescapedPipe(line) {
	for (let cursor = 0; cursor < line.length; cursor += 1) {
		if (line[cursor] === "\\" && line[cursor + 1] === "|") {
			cursor += 1;
			continue;
		}
		if (line[cursor] === "|") return true;
	}
	return false;
}
/**
* 表格行 → 单元格：按**未转义**的 `|` 切分（`\|` → 字面 `|`），去掉首尾空段（外框管道），
* 每个单元格去首尾空白。
*/
function splitTableRow(line) {
	const source = line.trim();
	const cells = [];
	let current = "";
	for (let cursor = 0; cursor < source.length; cursor += 1) {
		const char = source[cursor];
		if (char === "\\" && source[cursor + 1] === "|") {
			current += "|";
			cursor += 1;
			continue;
		}
		if (char === "|") {
			cells.push(current);
			current = "";
			continue;
		}
		current += char;
	}
	cells.push(current);
	if (cells.length > 0 && cells[0].trim() === "") cells.shift();
	if (cells.length > 0 && cells[cells.length - 1].trim() === "") cells.pop();
	return cells.map((cell) => cell.trim());
}
/** 分隔行单元格 → 对齐：`:--:` 居中 / `--:` 右 / `:--` 左 / 其余左 */
function tableAlignOf(cell) {
	if (/^:-+:$/.test(cell)) return "center";
	if (/^-+:$/.test(cell)) return "right";
	return "left";
}
var INLINE_CORE = /(`([^`\n]+)`)|(\*\*([^*\n]+)\*\*)|(~~([^\s~](?:[^~\n]{0,510}[^\s~])?)~~)|((?<![A-Za-z0-9_*])\*([^\s*](?:[^*\n]{0,510}[^\s*])?)\*(?![A-Za-z0-9_*]))|((?<![A-Za-z0-9_])_([^\s_](?:[^_\n]{0,510}[^\s_])?)_(?![A-Za-z0-9_]))|(\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\))|(https?:\/\/[^\s)]+)/;
/** 尾部句读（含全角闭符）：不算 URL / 路径的一部分，剥离后回填为纯文本 */
var TRAILING_PUNCTUATION = /[.,;:!?'")\]）」』】》〉〕，。；：！？、…]+$/u;
/** 合并扫描正则：原有四件 + ~~del~~ / *em* / _em_ + 路径（最后一条备选，URL 优先） */
var INLINE_TOKEN = new RegExp(INLINE_CORE.source + "|((?:[A-Za-z]:[\\\\/][^\\s`\"'<>|?*\\[\\]()]{1,512}(?::\\d+(?::\\d+)?)?|\\.{1,2}[\\\\/][^\\s`\"'<>|?*\\[\\]()]{1,512}(?::\\d+(?::\\d+)?)?|[^\\s`\"'<>|?*:\\\\/\\[\\]()]{1,128}(?:[\\\\/][^\\s`\"'<>|?*:\\\\/\\[\\]()]{1,128})*[\\\\/][A-Za-z0-9_.\\-]{1,128}\\.(?:tsx|ts|jsx|js|mjs|cjs|json|markdown|md|txt|py|csproj|cs|cpp|hpp|h|sln|yaml|yml|toml|ini|cfg|conf|sh|ps1|bat|cmd|html|css|scss|less|sql|xml|proto|go|rs|java|kt|lua|asset|prefab|unity|meta|fbx|png|jpg|jpeg|gif|svg|log|csv)(?::\\d+(?::\\d+)?)?|[^\\s`\"'<>|?*:\\\\/\\[\\]()]{1,128}(?:[\\\\/][^\\s`\"'<>|?*:\\\\/\\[\\]()]{1,128})*[\\\\/](?![A-Za-z0-9_\\u4e00-\\u9fff])|(?<![A-Za-z0-9_@.])[A-Za-z0-9_.\\-]{1,128}\\.(?:tsx|ts|jsx|js|mjs|cjs|json|markdown|md|txt|py|csproj|cs|cpp|hpp|h|sln|yaml|yml|toml|ini|cfg|conf|sh|ps1|bat|cmd|html|css|scss|less|sql|xml|proto|go|rs|java|kt|lua|asset|prefab|unity|meta|fbx|png|jpg|jpeg|gif|svg|log|csv)(?::\\d+(?::\\d+)?)?))");
/**
* 路径预判（O(n)，I1）：四类路径一定含 `/`、`\` 或「点 + 扩展名形状」。
* 都不含 → 不可能出现路径，用不带路径备选的 INLINE_CORE 扫描（长中文无空白串的常态路径）。
*/
var PATH_HINT = /[\\/]|\.[A-Za-z0-9]{1,8}(?![A-Za-z0-9])/;
/** 文本里可能有路径 token 吗（预判只做保守判定：可能 → 走完整正则，不可能 → 走快速分支） */
function hasPathHint(text) {
	return PATH_HINT.test(text);
}
/** 链接 href 只放行 http(s)（渲染 <a> 前的协议白名单） */
function safeHref(href) {
	if (!/^https?:\/\//i.test(href)) return null;
	return href;
}
/**
* 一段（无围栏）文本 → 行内段序列：从左到右取最早出现的标记，未命中部分作纯文本。
* 不做嵌套（粗体里套链接等）——最小集语义，安全且可预测。
*/
function parseMarkdownInline(text) {
	const segments = [];
	const token = hasPathHint(text) ? INLINE_TOKEN : INLINE_CORE;
	let rest = text;
	while (rest !== "") {
		const match = token.exec(rest);
		if (match === null) {
			segments.push({
				kind: "text",
				text: rest
			});
			break;
		}
		const before = rest.slice(0, match.index);
		if (before !== "") segments.push({
			kind: "text",
			text: before
		});
		const [whole, , codeText, , boldText, , delText, , emStarText, , emUnderText, , linkText, linkHref, autoHref, pathText] = match;
		if (codeText !== void 0) segments.push({
			kind: "code",
			text: codeText
		});
		else if (boldText !== void 0) segments.push({
			kind: "bold",
			text: boldText
		});
		else if (delText !== void 0) segments.push({
			kind: "del",
			text: delText
		});
		else if (emStarText !== void 0 || emUnderText !== void 0) segments.push({
			kind: "em",
			text: emStarText ?? emUnderText
		});
		else if (linkText !== void 0 && linkHref !== void 0) {
			const href = safeHref(linkHref);
			segments.push(href === null ? {
				kind: "text",
				text: whole
			} : {
				kind: "link",
				text: linkText,
				href
			});
		} else if (autoHref !== void 0) {
			const href = safeHref(autoHref);
			const trimmed = href === null ? null : href.replace(TRAILING_PUNCTUATION, "");
			if (trimmed === null || trimmed === "") segments.push({
				kind: "text",
				text: whole
			});
			else {
				segments.push({
					kind: "link",
					text: trimmed,
					href: trimmed
				});
				const tail = href.slice(trimmed.length);
				if (tail !== "") segments.push({
					kind: "text",
					text: tail
				});
			}
		} else if (pathText !== void 0) {
			const path = pathText.replace(TRAILING_PUNCTUATION, "");
			if (path === "") segments.push({
				kind: "text",
				text: whole
			});
			else {
				segments.push({
					kind: "path",
					text: path
				});
				const tail = whole.slice(path.length);
				if (tail !== "") segments.push({
					kind: "text",
					text: tail
				});
			}
		} else segments.push({
			kind: "text",
			text: whole
		});
		rest = rest.slice(match.index + whole.length);
	}
	return segments;
}
/** 初始态：打开页签即贴底跟随 */
var INITIAL_CHAT_SCROLL = {
	nearBottom: true,
	hasNew: false
};
/** 回到底部后的状态：恢复跟随、清「有新消息」 */
var FOLLOWING_CHAT_SCROLL = {
	nearBottom: true,
	hasNew: false
};
/** 距底部的像素距离（异常度量按 0/∞ 收敛，绝不让 NaN 参与判定） */
function distanceToBottom(metrics) {
	const distance = metrics.scrollHeight - metrics.scrollTop - metrics.clientHeight;
	if (!Number.isFinite(distance)) return Number.POSITIVE_INFINITY;
	return distance < 0 ? 0 : distance;
}
/** 是否在底部附近（默认 8px 容差） */
function isNearBottom(metrics, threshold = 8) {
	return distanceToBottom(metrics) <= threshold;
}
/**
* 用户滚动（或程序滚动）后重算状态：在底部附近 → 恢复跟随并清「有新消息」；
* 离开底部 → 保持原有 hasNew（只有新消息到达才会点亮）。
* 结果与输入一致时返回原引用（避免滚动事件无谓重渲染）。
*/
function applyScroll(state, metrics, threshold = 8) {
	const nearBottom = isNearBottom(metrics, threshold);
	const hasNew = nearBottom ? false : state.hasNew;
	if (nearBottom === state.nearBottom && hasNew === state.hasNew) return state;
	return {
		nearBottom,
		hasNew
	};
}
/** 新消息到达：跟随中保持不变（调用方负责滚到底）；不在底部则标记「有新消息」 */
function applyNewMessages(state) {
	if (state.nearBottom || state.hasNew) return state;
	return {
		nearBottom: false,
		hasNew: true
	};
}
//#endregion
//#region
/** 复制结果提示的自动清除时长（与成员栏行内错误同一节奏） */
var PATH_TOAST_CLEAR_MS = 3e3;
/**
* 从任意全局作用域解析 clipboard（生产传 globalThis；测试传假作用域）。
* 形状不对/缺 writeText → null（调用方按「不可用」提示，不抛错）。
* 绑定调用 this —— 浏览器原生 Clipboard 方法依赖 this。
*/
function resolveClipboard(scope = globalThis) {
	if (typeof scope !== "object" || scope === null) return null;
	const navigator = scope.navigator;
	if (typeof navigator !== "object" || navigator === null) return null;
	const clipboard = navigator.clipboard;
	if (typeof clipboard !== "object" || clipboard === null) return null;
	const writeText = clipboard.writeText;
	if (typeof writeText !== "function") return null;
	return { writeText: (text) => writeText.call(clipboard, text) };
}
/**
* 复制文本：成功 'copied'；clipboard 缺席、writeText 抛错/拒绝 → 'failed'（绝不抛）。
* @param text 要高亮的路径原文（原样复制，不做归一）
* @param clipboard resolveClipboard 的产物（测试注入假件）
*/
async function copyTextToClipboard(text, clipboard) {
	if (clipboard === null || text === "") return "failed";
	try {
		await clipboard.writeText(text);
		return "copied";
	} catch {
		return "failed";
	}
}
//#endregion
//#region
/** 两位补零（小时/分钟/月/日） */
function pad2(value) {
	return String(value).padStart(2, "0");
}
/** 两个时间是否落在同一个**本地**日历日（跨年时年份也参与比较） */
function sameLocalDay(left, right) {
	return left.getFullYear() === right.getFullYear() && left.getMonth() === right.getMonth() && left.getDate() === right.getDate();
}
/**
* 气泡时间戳文案（纯函数，便于直测）。
* @param ts 消息时间（REST 契约的 ISO 字符串，UTC `Z` 结尾）
* @param now 判定「当天」的参照时刻（缺省取当前时间；测试注入固定值）
* @returns `HH:mm`（当天）/ `YYYY-MM-DD HH:mm`（跨日）/ `''`（无法解析）
*/
function formatBubbleTime(ts, now = /* @__PURE__ */ new Date()) {
	if (typeof ts !== "string" || ts === "") return "";
	const at = new Date(ts);
	if (Number.isNaN(at.getTime())) return "";
	const time = `${pad2(at.getHours())}:${pad2(at.getMinutes())}`;
	if (sameLocalDay(at, now)) return time;
	return `${at.getFullYear()}-${pad2(at.getMonth() + 1)}-${pad2(at.getDate())} ${time}`;
}
//#endregion
//#region
/**
* layout effect 的 SSR 安全别名：静态渲染（renderToStaticMarkup，测试里大量使用）没有
* window，直接用 useLayoutEffect 会打 React 的落盘警告；浏览器里用 layout effect 才能
* 在首帧绘制前贴底——否则会先画在顶部再跳到底，看起来像闪一下。
*/
var useIsoLayoutEffect = typeof window === "undefined" ? react.useEffect : react.useLayoutEffect;
/**
* 路径 token（M5 P1-11）：<button> 而非 <a>——点击是「复制路径」，不是导航语义。
* onCopy 缺席（孤立静态渲染）时按钮仍渲染（可聚焦），点击无效果。
*/
function PathToken(props) {
	const label = props.t === void 0 ? void 0 : props.t("chat.path.copyAria", { path: props.path });
	return /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-md-path",
		title: props.t === void 0 ? void 0 : props.t("chat.path.copy"),
		"aria-label": label,
		onClick: () => {
			props.onCopy?.(props.path);
		}
	}, props.path);
}
/** 行内段渲染（结构化解析即安全：React 文本节点转义，无 dangerouslySetInnerHTML） */
function InlineSegments(props) {
	const { mentionLookup, onMentionOpen, t, onCopyPath } = props;
	return /* @__PURE__ */ react.createElement(react.Fragment, null, props.segments.flatMap((segment, index) => {
		if (segment.kind === "code") return [/* @__PURE__ */ react.createElement("code", {
			key: index,
			className: "ta-md-code"
		}, segment.text)];
		if (segment.kind === "bold") return [/* @__PURE__ */ react.createElement("strong", { key: index }, segment.text)];
		if (segment.kind === "em") return [/* @__PURE__ */ react.createElement("em", {
			key: index,
			className: "ta-md-em"
		}, segment.text)];
		if (segment.kind === "del") return [/* @__PURE__ */ react.createElement("del", {
			key: index,
			className: "ta-md-del"
		}, segment.text)];
		if (segment.kind === "link") return [/* @__PURE__ */ react.createElement("a", {
			key: index,
			className: "ta-md-link",
			href: segment.href,
			target: "_blank",
			rel: "noreferrer noopener"
		}, segment.text)];
		if (segment.kind === "path") return [/* @__PURE__ */ react.createElement(PathToken, {
			key: index,
			path: segment.text,
			t,
			onCopy: onCopyPath
		})];
		if (mentionLookup === void 0) return [/* @__PURE__ */ react.createElement(react.Fragment, { key: index }, segment.text)];
		return scanMentionTokens(segment.text, mentionLookup).map((piece, pieceIndex) => piece.kind === "mention" ? /* @__PURE__ */ react.createElement(MentionChip, {
			key: `${index}-${pieceIndex}`,
			text: piece.text,
			target: piece.target,
			onOpen: onMentionOpen
		}) : /* @__PURE__ */ react.createElement(react.Fragment, { key: `${index}-${pieceIndex}` }, piece.text));
	}));
}
/**
* 正文 → 渲染块：块切分之后，标题/段落/列表项/表格单元格的文本统一走 parseMarkdownInline
* （新块里的粗体、行内代码、链接、路径、@ 都保留，§18.5）。
*/
function prepareBlocks(content) {
	const prepared = [];
	for (const block of splitMarkdownBlocks(content)) if (block.kind === "code") prepared.push({
		kind: "code",
		lang: block.lang,
		code: block.code
	});
	else if (block.kind === "para") prepared.push({
		kind: "para",
		segments: parseMarkdownInline(block.text)
	});
	else if (block.kind === "heading") prepared.push({
		kind: "heading",
		level: block.level,
		segments: parseMarkdownInline(block.text)
	});
	else if (block.kind === "list") prepared.push({
		kind: "list",
		ordered: block.ordered,
		items: block.items.map((item) => ({
			depth: item.depth,
			segments: parseMarkdownInline(item.text)
		}))
	});
	else if (block.kind === "table") prepared.push({
		kind: "table",
		align: block.align,
		header: block.header.map((cell) => parseMarkdownInline(cell)),
		rows: block.rows.map((row) => row.map((cell) => parseMarkdownInline(cell)))
	});
	else if (block.kind === "quote") prepared.push({
		kind: "quote",
		segments: parseMarkdownInline(block.text)
	});
	else prepared.push({ kind: "hr" });
	return prepared;
}
/**
* 列表容器（M28-0）：无序 `<ul>` / 有序 `<ol>`，第 2 层用同一标签再包一层（§18.5）。
* 单独抽成组件而不是用变量当标签名——TS 对 union 标签名的 JSX 解析不友好。
*/
function MarkdownList(props) {
	return props.ordered ? /* @__PURE__ */ react.createElement("ol", { className: "ta-md-ol" }, props.children) : /* @__PURE__ */ react.createElement("ul", { className: "ta-md-ul" }, props.children);
}
/**
* 正文渲染（M28-0 扩到「报告常用」块）：围栏代码块、标题、表格、列表、引用、分隔线、段落
* （pre-wrap 保留换行）；每块文本内仍做 @高亮 / 行内代码 / 粗体 / 链接 / 路径。
*/
function MessageContent(props) {
	const blocks = react.useMemo(() => prepareBlocks(props.content), [props.content]);
	const inline = (segments, key) => /* @__PURE__ */ react.createElement(InlineSegments, {
		key,
		segments,
		mentionLookup: props.mentionLookup,
		onMentionOpen: props.onMentionOpen,
		t: props.t,
		onCopyPath: props.onCopyPath
	});
	return /* @__PURE__ */ react.createElement("div", { className: "ta-md" }, blocks.map((block, index) => {
		if (block.kind === "code") return /* @__PURE__ */ react.createElement("pre", {
			key: index,
			className: "ta-md-fence"
		}, block.lang !== "" && /* @__PURE__ */ react.createElement("span", { className: "ta-md-lang" }, block.lang), /* @__PURE__ */ react.createElement("code", null, block.code));
		if (block.kind === "hr") return /* @__PURE__ */ react.createElement("hr", {
			key: index,
			className: "ta-md-hr"
		});
		if (block.kind === "heading") return /* @__PURE__ */ react.createElement("div", {
			key: index,
			className: "ta-md-h",
			"data-level": block.level,
			role: "heading",
			"aria-level": block.level
		}, inline(block.segments, `${index}-h`));
		if (block.kind === "quote") return /* @__PURE__ */ react.createElement("blockquote", {
			key: index,
			className: "ta-md-quote"
		}, inline(block.segments, `${index}-q`));
		if (block.kind === "table") return /* @__PURE__ */ react.createElement("div", {
			key: index,
			className: "ta-md-table-wrap"
		}, /* @__PURE__ */ react.createElement("table", { className: "ta-md-table" }, /* @__PURE__ */ react.createElement("thead", null, /* @__PURE__ */ react.createElement("tr", null, block.header.map((cell, column) => /* @__PURE__ */ react.createElement("th", {
			key: column,
			className: "ta-md-th",
			style: { textAlign: block.align[column] ?? "left" }
		}, inline(cell, `${index}-th-${column}`))))), /* @__PURE__ */ react.createElement("tbody", null, block.rows.map((row, rowIndex) => /* @__PURE__ */ react.createElement("tr", { key: rowIndex }, row.map((cell, column) => /* @__PURE__ */ react.createElement("td", {
			key: column,
			className: "ta-md-td",
			style: { textAlign: block.align[column] ?? "left" }
		}, inline(cell, `${index}-td-${rowIndex}-${column}`))))))));
		if (block.kind === "list") {
			const groups = [];
			for (const item of block.items) {
				const last = groups[groups.length - 1];
				if (item.depth === 1 && last !== void 0) {
					last.children.push(item.segments);
					continue;
				}
				groups.push({
					segments: item.segments,
					children: []
				});
			}
			return /* @__PURE__ */ react.createElement(MarkdownList, {
				key: index,
				ordered: block.ordered
			}, groups.map((group, groupIndex) => /* @__PURE__ */ react.createElement("li", {
				key: groupIndex,
				className: "ta-md-li"
			}, inline(group.segments, `${index}-li-${groupIndex}`), group.children.length > 0 && /* @__PURE__ */ react.createElement(MarkdownList, { ordered: block.ordered }, group.children.map((child, childIndex) => /* @__PURE__ */ react.createElement("li", {
				key: childIndex,
				className: "ta-md-li"
			}, inline(child, `${index}-li-${groupIndex}-${childIndex}`)))))));
		}
		return /* @__PURE__ */ react.createElement("p", {
			key: index,
			className: "ta-md-para"
		}, inline(block.segments, `${index}-p`));
	}));
}
/**
* meta.mentions 里的 token → 展示文案（M5 P1-3 + M7 复审修）：`lead`/`all` 是 Host 侧的归一值
* （mentions.ts:46-49），不是角色名——原样画出来就是内部词表泄漏，映射回 Lead / 所有人（走 locale）。
* M7：Host 解析是**名册优先**（mentions.ts:44），真有成员叫 `all`/`lead` 时 meta 里存的是该成员的
* 规范名——所以先查名册（resolve 命中成员 → 原样展示），再退回归一值映射。
*/
function mentionChipLabel(name, t, resolve) {
	const target = resolve === void 0 ? null : resolve(name);
	if (target !== null && target.kind === "member") return name;
	if (name === "lead") return t("chat.meta.lead");
	if (name === "all") return t("chat.meta.all");
	return name;
}
/** meta.to_role 的「→ @名」小标 + meta.mentions 的 @小 chip（纯展示，M5 修归一 token 泄漏） */
function MessageMetaChips(props) {
	const meta = props.message.meta;
	if (meta === null) return null;
	const toRole = typeof meta.to_role === "string" && meta.to_role !== "" ? meta.to_role : null;
	const mentions = Array.isArray(meta.mentions) ? meta.mentions.filter((name) => name !== "") : [];
	if (toRole === null && mentions.length === 0) return null;
	return /* @__PURE__ */ react.createElement("span", { className: "ta-bubble-meta" }, toRole !== null && /* @__PURE__ */ react.createElement("span", { className: "ta-meta-to" }, "→ @", toRole), mentions.map((name) => /* @__PURE__ */ react.createElement("span", {
		key: name,
		className: "ta-meta-mention"
	}, "@", mentionChipLabel(name, props.t, props.mentionLookup))));
}
/**
* 产物 chip 的展示文案：路径末段文件名（`F:\mltrunk\.teamagents\s1\report.md` → `report.md`）。
* 尾部分隔符先剥掉（`/tmp/out/` 这类目录路径不至于只剩空串）；整串没有分隔符时原样返回。
*/
function artifactFileName(path) {
	const trimmed = path.replace(/[\\/]+$/, "");
	const cut = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
	if (cut === -1) return trimmed === "" ? path : trimmed;
	const name = trimmed.slice(cut + 1);
	return name === "" ? path : name;
}
/**
* 产物 chip 行（M8，设计 §19.3 / D34）：气泡下方按 Host 给的顺序列出 `meta.artifacts`。
* - chip 文案 = 路径末段文件名（完整路径在 title/aria-label——窄气泡里放不下长路径）；
* - 点击 = 复制该产物路径（与正文文件链接同一个 `onCopyPath`，复用 clipboard.ts + toast）；
* - 空数组（绝大多数消息）返回 null，不占位；同一路径重复出现去重保序（Host 已去重，客户端防御）。
* `t` 缺席（孤立静态渲染）时仍渲染 chip，只是不带文案属性。
*/
function ArtifactChips(props) {
	const paths = [...new Set(props.artifacts.filter((path) => path !== ""))];
	if (paths.length === 0) return null;
	const t = props.t;
	return /* @__PURE__ */ react.createElement("div", {
		className: "ta-artifacts",
		role: "group",
		"aria-label": t === void 0 ? void 0 : t("chat.artifacts.label")
	}, paths.map((path) => {
		const label = t === void 0 ? path : t("chat.artifact.copyAria", { path });
		return /* @__PURE__ */ react.createElement("button", {
			key: path,
			type: "button",
			className: "ta-artifact-chip",
			"data-artifact-path": path,
			title: label,
			"aria-label": label,
			onClick: () => {
				props.onCopy?.(path);
			}
		}, /* @__PURE__ */ react.createElement("span", { className: "ta-artifact-name" }, artifactFileName(path)));
	}));
}
/**
* 流水线播报徽标（M12，设计 §22.9）：system 消息 `meta.pipeline` → 气泡旁小 chip「任务 3 · review」。
* 纯展示；meta 缺该键（普通 system 消息）不渲染。
*/
function PipelineBadge(props) {
	return /* @__PURE__ */ react.createElement("span", { className: "ta-pipeline-badge" }, props.t("chat.pipeline.badge", {
		seq: props.meta.seq,
		stage: props.meta.stage
	}));
}
/** 首帧猜测：这条正文大概会超过 3 行（只影响按钮的初始可见性，最终以测量为准） */
function isLikelyLongContent(content) {
	if (content.length > 120) return true;
	return content.replace(/\n$/, "").split("\n").length > 3;
}
/**
* 一条群消息的气泡。四 kind 布局（设计 §11.3 + §27.4）：user 右侧主色（不署名——就是本用户）；
* lead 与 user 同侧在右（带 Lead 徽标，徽标落在气泡右侧——row-reverse 下 author 先排到主轴
* 起点）；member 左侧带角色色边（角色色走 CSS 变量映射）；system 居中灰字。
* M4-2：正文接 @解析器（文本节点高亮，代码块不解析）。
* M8：非 system 气泡在 meta 小标之后渲染产物 chip（`meta.artifacts`）。
* M12：system 播报带 `meta.pipeline` 时在气泡旁渲染「任务 N · stage」徽标。
* M18/M20：正文最多 3 行（`.ta-bubble-clamp`），超出才在气泡内给「展开全文 / 收起」切换；
* 是否超出按真实渲染高度测量（layout effect + ResizeObserver），`expanded` 与 `overflowing`
* 都是气泡本地 state——轮询刷新不会把已展开的消息折回去，切页签重新挂载才复位。
*/
function MessageBubble(props) {
	const { message, t } = props;
	const [expanded, setExpanded] = react.useState(false);
	const [overflowing, setOverflowing] = react.useState(() => isLikelyLongContent(message.content));
	const bodyRef = react.useRef(null);
	useIsoLayoutEffect(() => {
		if (expanded) return;
		const element = bodyRef.current;
		if (element === null) return;
		const measure = () => {
			setOverflowing(element.scrollHeight - element.clientHeight > 1);
		};
		measure();
		if (typeof ResizeObserver === "undefined") return;
		const observer = new ResizeObserver(measure);
		observer.observe(element);
		return () => {
			observer.disconnect();
		};
	}, [expanded, message.content]);
	if (message.kind === "system") {
		const pipeline = message.meta?.pipeline;
		return /* @__PURE__ */ react.createElement("div", {
			className: "ta-bubble ta-bubble-system",
			"data-seq": message.seq
		}, message.content, pipeline !== void 0 && /* @__PURE__ */ react.createElement(PipelineBadge, {
			meta: pipeline,
			t
		}));
	}
	const isUser = message.kind === "user";
	const isRightSide = isUser || message.kind === "lead";
	const bubbleTime = formatBubbleTime(message.ts);
	const showToggle = overflowing || expanded;
	const authorTarget = message.kind === "member" && props.mentionLookup !== void 0 ? props.mentionLookup(message.authorName) : null;
	const authorAvatar = authorTarget !== null && authorTarget.kind === "member" ? authorTarget.entry.avatar ?? "" : "";
	return /* @__PURE__ */ react.createElement("div", {
		className: `ta-bubble-row${isRightSide ? " ta-bubble-row-self" : ""}`,
		"data-seq": message.seq
	}, !isUser && /* @__PURE__ */ react.createElement("span", {
		className: `ta-bubble-author${message.kind === "member" ? " ta-bubble-author-member" : ""}`,
		"data-color": message.kind === "member" ? message.authorColor : void 0
	}, message.kind === "lead" ? /* @__PURE__ */ react.createElement("span", { className: "ta-bubble-lead-badge" }, "Lead") : /* @__PURE__ */ react.createElement(react.Fragment, null, /* @__PURE__ */ react.createElement(RoleAvatar, {
		avatar: authorAvatar,
		name: message.authorName,
		color: message.authorColor ?? "",
		size: 18,
		title: ""
	}), /* @__PURE__ */ react.createElement("span", { className: "ta-bubble-author-name" }, message.authorName))), /* @__PURE__ */ react.createElement("div", {
		className: `ta-bubble ta-bubble-${message.kind}`,
		"data-color": message.kind === "member" ? message.authorColor : void 0
	}, /* @__PURE__ */ react.createElement("div", {
		ref: bodyRef,
		className: `ta-bubble-body${expanded ? "" : " ta-bubble-clamp"}${overflowing && !expanded ? " ta-bubble-faded" : ""}`
	}, /* @__PURE__ */ react.createElement(MessageContent, {
		content: message.content,
		mentionLookup: props.mentionLookup,
		onMentionOpen: props.onMentionOpen,
		t,
		onCopyPath: props.onCopyPath
	})), showToggle && /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-bubble-toggle",
		"aria-expanded": expanded,
		"data-collapsed": expanded ? "false" : "true",
		onClick: () => {
			setExpanded((current) => !current);
		}
	}, expanded ? t("chat.collapse") : t("chat.expand")), /* @__PURE__ */ react.createElement(MessageMetaChips, {
		message,
		t,
		mentionLookup: props.mentionLookup
	}), /* @__PURE__ */ react.createElement(ArtifactChips, {
		artifacts: message.meta?.artifacts ?? [],
		t,
		onCopy: props.onCopyPath
	}), bubbleTime !== "" && /* @__PURE__ */ react.createElement("time", {
		className: "ta-bubble-time",
		dateTime: message.ts
	}, bubbleTime)));
}
/**
* 群聊页签根组件（conversation.view 槽位渲染）。
* @param props.t - locale 座位（translateOf 包过兜底）
* @param props.sessionId - 槽位下发的当前会话（挂载效应按它对齐页签打开状态）
* @param props.tracker - RoomTracker（client.tsx 建的实例）
* @param props.useSession - 槽位 standardProps 的会话快照 selector 桥（Lead 行状态；
*   桥缺席时成员栏内部降级消息活跃度推导）
* @param props.inputActions - 槽位 standardProps 的输入动作面（成员栏行点击快捷 @；
*   与 composer.dock 是同一份 per-session 对象，不需要跨槽位桥接）
* @param props.useInput - 槽位 standardProps 的输入快照 selector 桥（读草稿供退化追加）
* @param props.memberApi - 成员操作 IO（停止按钮；client.tsx 注入，缺省时按钮不显示）
* @param props.pipelineApi - 流水线控制 IO（M12 进度条控制按钮 + 重置团队；缺省时只读展示）
*/
function TeamChatView(props) {
	const { t, tracker } = props;
	const snapshot = react.useSyncExternalStore(tracker.subscribe, tracker.getSnapshot, tracker.getSnapshot);
	const visibleMessages = react.useMemo(() => snapshot.messages.filter((message) => message.kind === "system" || message.content.trim() !== ""), [snapshot.messages]);
	const listRef = react.useRef(null);
	const [card, setCard] = react.useState(null);
	const [scrollState, setScrollState] = react.useState(INITIAL_CHAT_SCROLL);
	const scrollStateRef = react.useRef(scrollState);
	scrollStateRef.current = scrollState;
	const lastSessionRef = react.useRef(props.sessionId);
	const [toast, setToast] = react.useState(null);
	const mentionLookup = react.useMemo(() => createMentionLookup(snapshot.roster), [snapshot.roster]);
	const cardTarget = card === null ? null : resolveMentionTarget(card.target, snapshot.roster);
	const openCard = react.useCallback((target, text) => {
		if (target.kind === "all") return;
		setCard({
			text,
			target
		});
	}, []);
	const closeCard = react.useCallback(() => {
		setCard(null);
	}, []);
	const onMemberChanged = react.useCallback(() => {
		tracker.refresh();
	}, [tracker]);
	const copyPath = react.useCallback((path) => {
		(async () => {
			const outcome = await copyTextToClipboard(path, resolveClipboard());
			setToast(outcome === "copied" ? t("chat.path.copied") : t("chat.path.copyFailed"));
		})();
	}, [t]);
	react.useEffect(() => {
		if (toast === null) return;
		const timer = setTimeout(() => {
			setToast(null);
		}, PATH_TOAST_CLEAR_MS);
		return () => {
			clearTimeout(timer);
		};
	}, [toast]);
	react.useEffect(() => {
		setCard(null);
		setToast(null);
	}, [props.sessionId]);
	react.useEffect(() => {
		if (props.sessionId === void 0) return;
		tracker.setViewOpen(true);
		return () => {
			tracker.setViewOpen(false);
		};
	}, [tracker, props.sessionId]);
	const onListScroll = react.useCallback(() => {
		const element = listRef.current;
		if (element === null) return;
		setScrollState((current) => applyScroll(current, {
			scrollTop: element.scrollTop,
			scrollHeight: element.scrollHeight,
			clientHeight: element.clientHeight
		}));
	}, []);
	const jumpToNewest = react.useCallback(() => {
		const element = listRef.current;
		if (element !== null) element.scrollTop = element.scrollHeight;
		setScrollState(FOLLOWING_CHAT_SCROLL);
	}, []);
	useIsoLayoutEffect(() => {
		const element = listRef.current;
		const sessionChanged = lastSessionRef.current !== props.sessionId;
		if (sessionChanged) lastSessionRef.current = props.sessionId;
		if (element === null) return;
		if (sessionChanged) {
			setScrollState(FOLLOWING_CHAT_SCROLL);
			element.scrollTop = element.scrollHeight;
			return;
		}
		if (scrollStateRef.current.nearBottom) {
			element.scrollTop = element.scrollHeight;
			setScrollState((current) => current.hasNew ? {
				...current,
				hasNew: false
			} : current);
			return;
		}
		setScrollState(applyNewMessages);
	}, [snapshot.messages, props.sessionId]);
	return /* @__PURE__ */ react.createElement("div", {
		className: "ta-chat",
		"data-conversation-composer-overlay": ""
	}, /* @__PURE__ */ react.createElement(Styles, null), /* @__PURE__ */ react.createElement("div", { className: "ta-chat-main" }, /* @__PURE__ */ react.createElement(PipelineBar, {
		t,
		sessionId: props.sessionId,
		pipeline: snapshot.pipeline,
		stale: snapshot.pipelineStale === true,
		api: props.pipelineApi,
		onChanged: onMemberChanged
	}), toast !== null && /* @__PURE__ */ react.createElement("div", { className: "ta-chat-notice" }, /* @__PURE__ */ react.createElement(NoticeLine, { text: toast })), pollErrorVisible(snapshot.failureCount) && /* @__PURE__ */ react.createElement("div", { className: "ta-chat-error" }, /* @__PURE__ */ react.createElement(ErrorBanner, {
		view: classifyTaError(snapshot.lastError),
		t
	})), /* @__PURE__ */ react.createElement("section", { className: "ta-chat-stream" }, /* @__PURE__ */ react.createElement("div", {
		className: "ta-chat-list",
		ref: listRef,
		onScroll: onListScroll
	}, !snapshot.initialLoaded && visibleMessages.length === 0 && /* @__PURE__ */ react.createElement(LoadingState, { text: t("chat.loading") }), snapshot.initialLoaded && visibleMessages.length === 0 && /* @__PURE__ */ react.createElement("div", { className: "ta-empty ta-chat-empty" }, /* @__PURE__ */ react.createElement("p", { className: "ta-empty-title" }, t("chat.empty.title")), /* @__PURE__ */ react.createElement("p", { className: "ta-empty-hint" }, t("chat.empty.hint"))), visibleMessages.map((message) => /* @__PURE__ */ react.createElement(MessageBubble, {
		key: message.seq,
		message,
		t,
		mentionLookup,
		onMentionOpen: openCard,
		onCopyPath: copyPath
	}))), scrollState.hasNew && /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-chat-jump",
		onClick: jumpToNewest
	}, t("chat.newMessages")))), /* @__PURE__ */ react.createElement(TeamMemberBar, {
		t,
		roster: snapshot.roster,
		messages: snapshot.messages,
		useSession: props.useSession,
		sessionId: props.sessionId,
		inputActions: props.inputActions,
		useInput: props.useInput,
		api: props.memberApi,
		pipelineApi: props.pipelineApi,
		onChanged: onMemberChanged
	}), card !== null && cardTarget !== null && /* @__PURE__ */ react.createElement(OverlayLayer, null, /* @__PURE__ */ react.createElement(MemberCardDialog, {
		t,
		target: cardTarget,
		useSession: props.useSession,
		messages: snapshot.messages,
		onClose: closeCard
	})));
}
//#endregion
//#region
var CLOSED_MENTION_DOCK = {
	open: false,
	selected: [],
	insertFailed: false
};
/** 打开浮层：清空选中与失败提示（每次从干净状态开始） */
function openMentionDock(state) {
	if (state.open && state.selected.length === 0 && !state.insertFailed) return state;
	return {
		open: true,
		selected: [],
		insertFailed: false
	};
}
/**
* 打开浮层 + 刷新名册（M5-2 P2「@浮层里的状态徽标会长期冻结」）：
* 状态轮询只在群聊页签打开时发生（room-store 的 setViewOpen），而 @按钮在 composer 常驻——
* 在「对话」页签打开 @浮层时名册状态可能是开场快照。打开瞬间强制一轮状态探测
* （tracker.refresh()：forceState 立即拉一轮），浮层里的徽标随快照刷新。
* 刷新与状态迁移解耦成纯函数，容器只做接线（与 mention-dock 其它状态迁移同法直测）。
*/
function openMentionDockWithRefresh(state, tracker) {
	tracker.refresh();
	return openMentionDock(state);
}
/** 关闭浮层（保留选中集：再次打开会重置，这里只关） */
function closeMentionDock(state) {
	return state.open ? {
		...state,
		open: false
	} : state;
}
/** 复选：未选加入末尾（保序），已选移除；不动其它状态 */
function toggleMentionToken(state, token) {
	const selected = state.selected.includes(token) ? state.selected.filter((item) => item !== token) : [...state.selected, token];
	return {
		...state,
		selected
	};
}
/**
* 预览行展开（M5 P1-1）：`@所有人` 的真实语义是「全体成员且**不含 Lead**」，快捷项文案已改
* 「全体成员（不含 Lead）」，预览里把 token 展开成 `@所有人（N 名成员，不含 Lead）`，
* 让插入前就能看到组提及到底覆盖谁；其余 token 原样 `@名`。
* 插入文本不变（仍是 `@所有人 `，路由词表口径不变）。
* @param selected 已选 token（顺序即插入顺序）
* @param memberCount 当前名册成员数（不含 Lead）
* @param t locale
*/
function mentionPreviewTokens(selected, memberCount, t) {
	return selected.filter((name) => name !== "").map((name) => name === "所有人" ? `@${t("mention.picker.allExpanded", { count: memberCount })}` : `@${name}`);
}
/** 预览行文本（空格连接；空选中为 ''） */
function mentionPreviewText(selected, memberCount, t) {
	return mentionPreviewTokens(selected, memberCount, t).join(" ");
}
/**
* 点「插入」：把选中项以 mentionSequence 交给 insertMentionTokens（captureInsertion+insertText）。
* 成功（inserted/replaced）→ 关闭浮层并清空；失败 → 保持打开 + 保留选中 + 置失败提示，便于重试。
* 空选中直接返回失败但不动状态（按钮禁用，防御分支）。
* @param state 当前浮层状态
* @param actions 槽位下发的 inputActions（形状异常按不可用处理）
* @param draft 当前草稿（仅退化追加分支使用）
*/
function confirmMentionDock(state, actions, draft) {
	if (state.selected.length === 0) return {
		state,
		outcome: "failed"
	};
	const outcome = insertMentionTokens(actions, draft, state.selected);
	if (outcome === "failed") return {
		state: {
			...state,
			insertFailed: true
		},
		outcome
	};
	return {
		state: { ...CLOSED_MENTION_DOCK },
		outcome
	};
}
//#endregion
//#region
/** @按钮 + 成员选择浮层容器：持有浮层状态机，数据来自 tracker 快照 */
function MentionDock(props) {
	const snapshot = react.useSyncExternalStore(props.tracker.subscribe, props.tracker.getSnapshot, props.tracker.getSnapshot);
	const [state, setState] = react.useState(CLOSED_MENTION_DOCK);
	const draft = readDraft(props.useInput);
	const dialogRef = react.useRef(null);
	useOverlayFocus({
		active: state.open,
		rootRef: dialogRef,
		onClose: () => {
			setState(closeMentionDock);
		}
	});
	return /* @__PURE__ */ react.createElement(MentionDockView, {
		t: props.t,
		roster: snapshot.roster,
		selected: state.selected,
		open: state.open,
		insertFailed: state.insertFailed,
		dialogRef,
		onOpen: () => {
			setState(openMentionDockWithRefresh(state, props.tracker));
		},
		onToggle: (token) => {
			setState((current) => toggleMentionToken(current, token));
		},
		onConfirm: () => {
			setState((current) => confirmMentionDock(current, props.inputActions, draft).state);
		},
		onClose: () => {
			setState(closeMentionDock);
		}
	});
}
/**
* @按钮 + 浮层纯视图（静态渲染测试直测）：按钮一行；浮层 = 快捷项（所有人/Lead）+
* 名册复选（头像 + 名字 + 状态徽标；M11 起色点换成角色头像）+ 插入失败提示 + 取消/插入。
*/
function MentionDockView(props) {
	const { t } = props;
	return /* @__PURE__ */ react.createElement("div", { className: "ta-composer-dock" }, /* @__PURE__ */ react.createElement(Styles, null), /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-btn ta-btn-mini ta-composer-mention",
		title: t("mention.dock.label"),
		"aria-label": t("mention.dock.label"),
		"aria-haspopup": "dialog",
		"aria-expanded": props.open,
		onClick: props.onOpen
	}, /* @__PURE__ */ react.createElement("span", {
		className: "ta-composer-mention-glyph",
		"aria-hidden": "true"
	}, "@"), /* @__PURE__ */ react.createElement("span", null, t("mention.dock.text"))), props.open && /* @__PURE__ */ react.createElement(OverlayLayer, null, /* @__PURE__ */ react.createElement("div", {
		className: "ta-dialog-mask",
		onClick: props.onClose
	}, /* @__PURE__ */ react.createElement("div", {
		ref: props.dialogRef,
		className: "ta-dialog ta-composer-picker",
		role: "dialog",
		"aria-modal": "true",
		"aria-label": t("mention.picker.title"),
		onClick: (event) => {
			event.stopPropagation();
		}
	}, /* @__PURE__ */ react.createElement("h3", { className: "ta-dialog-title" }, t("mention.picker.title")), /* @__PURE__ */ react.createElement("p", { className: "ta-composer-picker-hint" }, t("mention.picker.subtitle")), /* @__PURE__ */ react.createElement("div", { className: "ta-composer-picker-quick" }, /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-btn ta-btn-mini ta-composer-pick-chip",
		"aria-pressed": props.selected.includes("所有人"),
		onClick: () => props.onToggle("所有人")
	}, t("mention.picker.all")), /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-btn ta-btn-mini ta-composer-pick-chip",
		"aria-pressed": props.selected.includes("Lead"),
		onClick: () => props.onToggle("Lead")
	}, "Lead")), /* @__PURE__ */ react.createElement("div", { className: "ta-composer-picker-list" }, props.roster.length === 0 && /* @__PURE__ */ react.createElement("p", { className: "ta-composer-picker-empty" }, t("mention.picker.empty")), props.roster.map((entry) => /* @__PURE__ */ react.createElement("label", {
		key: entry.roleId,
		className: "ta-composer-picker-member"
	}, /* @__PURE__ */ react.createElement("input", {
		type: "checkbox",
		checked: props.selected.includes(entry.name),
		onChange: () => props.onToggle(entry.name)
	}), /* @__PURE__ */ react.createElement(RoleAvatar, {
		avatar: entry.avatar ?? "",
		name: entry.name,
		color: entry.color,
		size: 18,
		title: ""
	}), /* @__PURE__ */ react.createElement("span", { className: "ta-composer-picker-name" }, entry.name), /* @__PURE__ */ react.createElement(StatusBadge, {
		status: entry.statusKind ?? entry.memberStatus,
		lifecycle: entry.lifecycle,
		t
	})))), props.insertFailed && /* @__PURE__ */ react.createElement("p", {
		className: "ta-composer-picker-error",
		role: "alert"
	}, t("mention.insert.failed")), /* @__PURE__ */ react.createElement("div", { className: "ta-dialog-actions" }, /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-btn",
		onClick: props.onClose
	}, t("form.cancel")), /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-btn ta-btn-primary",
		disabled: props.selected.length === 0,
		onClick: props.onConfirm
	}, t("mention.picker.submit"))), /* @__PURE__ */ react.createElement("p", { className: "ta-composer-picker-preview" }, props.selected.length === 0 ? "" : t("mention.picker.preview", { text: mentionPreviewText(props.selected, props.roster.length, t) }))))));
}
//#endregion
//#region
function sessionPath(sessionId, suffix) {
	return `/sessions/${encodeURIComponent(sessionId)}${suffix}`;
}
/** 房间轮询 IO（RoomTracker 用；返回原始体，tracker 防御解析） */
function createTaRoomApi() {
	return {
		fetchState: (sessionId) => taJson(sessionPath(sessionId, "")),
		fetchMessages: (sessionId, after) => taJson(`${sessionPath(sessionId, "/messages")}?after=${after}`),
		fetchPipeline: (sessionId) => taJson(sessionPath(sessionId, "/pipeline"))
	};
}
function createTaHeroApi() {
	return {
		fetchState: (sessionId) => taJson(sessionPath(sessionId, "")),
		fetchTeams: () => taJson("/teams"),
		fetchRoles: () => taJson("/roles"),
		enable: (sessionId, body) => taJson(sessionPath(sessionId, "/enable"), {
			method: "POST",
			body
		}),
		disable: (sessionId) => taJson(sessionPath(sessionId, "/disable"), { method: "POST" })
	};
}
/**
* 成员操作 IO：M4-2 成员栏停止按钮 POST /sessions/:id/interrupt {roleId}；
* M12/D58 通用「重建」按钮 POST /sessions/:id/rebuild {roleId}（常驻成员换新会话）。
* 返回原始体，由 room-logic.parseInterruptResult / parseRebuildResult 防御解析。
*/
function createTaMemberApi() {
	return {
		interrupt: (sessionId, roleId) => taJson(sessionPath(sessionId, "/interrupt"), {
			method: "POST",
			body: { roleId }
		}),
		rebuild: (sessionId, roleId) => taJson(sessionPath(sessionId, "/rebuild"), {
			method: "POST",
			body: { roleId }
		})
	};
}
/**
* M12 流水线控制 IO（群聊页签进度条控制按钮 + 重置团队按钮）：
* POST /sessions/:id/pipeline/control {action, taskId?} 与 POST /sessions/:id/reset-team {}。
* 返回原始体，由 pipeline-logic.parseControlReceipt / parseResetTeamReceipt 防御解析。
*/
function createTaPipelineApi() {
	return {
		control: (sessionId, body) => taJson(sessionPath(sessionId, "/pipeline/control"), {
			method: "POST",
			body
		}),
		resetTeam: (sessionId) => taJson(sessionPath(sessionId, "/reset-team"), {
			method: "POST",
			body: {}
		})
	};
}
//#endregion
//#region
/**
* dropped 追赶的连续立即轮上限（防御：服务端异常时「每轮都声称有积压」不应造成紧循环；
* 200 条/页 → 万条积压才触顶，触顶后回正常节奏继续推进）。
*/
var CATCHUP_MAX_ROUNDS = 50;
/**
* state 轮的同拍间隔闸（页签打开态）：与 messages 同拍 2s，留 250ms 定时器抖动余量——
* 距上次成功探测不足间隔的轮（追赶链 / 紧邻翻转的补拉）跳过 state，积压追赶不叠状态请求。
*/
var STATE_POLL_MIN_GAP_MS = POLL_OPEN_MS - 250;
/**
* 建一个追踪器。轮询随第一个订阅者启动、最后一个退订即停（aiworkflow 同款）；
* dispose 永久停止并摘除 visibilitychange 监听。
*/
function createRoomTracker(options) {
	const { api } = options;
	const hidden = options.hidden ?? (() => typeof document === "undefined" ? false : document.visibilityState === "hidden");
	let state = {
		sessionId: null,
		enabled: false,
		teamName: null,
		memberCount: 0,
		roster: [],
		locked: false,
		messages: [],
		pipeline: null,
		pipelineStale: false,
		lastSeq: 0,
		initialLoaded: false,
		failureCount: 0,
		lastError: null
	};
	const listeners = /* @__PURE__ */ new Set();
	let timer = null;
	let disposed = false;
	let polling = false;
	let viewOpen = false;
	let inFlight = false;
	let wake = false;
	let catchUp = false;
	let catchUpRounds = 0;
	let forceState = false;
	/**
	* 最近一次成功 state 探测的单调时刻（同拍闸用；M3-2 审查 Minor#23：不能用 wall clock——
	* 系统时钟回拨会让 `now - lastStatePollAt >= 闸` 恒 false、roster 静默停刷。performance.now()
	* 单调不受回拨影响；无 performance 的环境回落 Date.now（仅 old-browser 兜底，正常宿主都有）。
	*/
	let lastStatePollAt = 0;
	/** 单调时钟（同拍闸专用） */
	const monotonicNow = () => typeof performance !== "undefined" && typeof performance.now === "function" ? performance.now() : Date.now();
	const publish = (patch) => {
		state = {
			...state,
			...patch
		};
		for (const listener of [...listeners]) listener();
	};
	const clearTimer = () => {
		if (timer !== null) {
			clearTimeout(timer);
			timer = null;
		}
	};
	const schedule = () => {
		clearTimer();
		if (disposed || !polling) return;
		const delay = pollDelayOf(pollRhythm({
			hasSession: state.sessionId !== null,
			enabled: state.enabled,
			viewOpen,
			hidden: hidden()
		}));
		if (delay === null) return;
		timer = setTimeout(() => {
			timer = null;
			tick();
		}, delay);
	};
	/** roster 内容比对（引用稳定用：未变沿用旧引用，成员行 memo 不闪） */
	const sameRoster = (left, right) => {
		if (left.length !== right.length) return false;
		return left.every((entry, index) => {
			const other = right[index];
			return entry.roleId === other.roleId && entry.name === other.name && entry.description === other.description && entry.color === other.color && entry.memberStatus === other.memberStatus && entry.statusKind === other.statusKind && entry.model === other.model && entry.lifecycle === other.lifecycle;
		});
	};
	const applyRoomState = (sessionId, parsed) => {
		if (state.sessionId !== sessionId) return;
		if (parsed.enabled) {
			const rosterCount = parsed.roster.length;
			if (!state.enabled) {
				publish({
					enabled: true,
					teamName: parsed.teamName,
					memberCount: rosterCount,
					roster: parsed.roster,
					locked: parsed.locked,
					messages: [],
					pipeline: null,
					pipelineStale: false,
					lastSeq: 0,
					initialLoaded: false,
					failureCount: 0,
					lastError: null
				});
				wake = true;
			} else {
				const roster = sameRoster(state.roster, parsed.roster) ? state.roster : parsed.roster;
				if (parsed.teamName !== state.teamName || rosterCount !== state.memberCount) {
					publish({
						teamName: parsed.teamName,
						memberCount: rosterCount,
						roster,
						locked: parsed.locked,
						messages: [],
						pipeline: null,
						pipelineStale: false,
						lastSeq: 0,
						initialLoaded: false
					});
					return;
				}
				publish({
					teamName: parsed.teamName,
					memberCount: rosterCount,
					roster,
					locked: parsed.locked
				});
			}
		} else if (state.enabled) publish({
			enabled: false,
			teamName: null,
			memberCount: 0,
			roster: [],
			locked: false,
			messages: [],
			pipeline: null,
			pipelineStale: false,
			lastSeq: 0,
			initialLoaded: false
		});
	};
	/**
	* GET /pipeline（与 state 同拍，仅页签打开态）。失败**静默**：不占用房间失败计数/ErrorBanner
	* （流水线是展示增强，路由缺失/瞬时网络错误不该把整个群聊页签标成故障）。
	*
	* M12-N1 失败分级（避免 2s 轮询下进度条闪断）：
	* - **瞬时网络错误 / 5xx**：保留旧快照并置 `pipelineStale=true`（渲染层淡化 + 「上次刷新失败」
	*   提示）；下一拍成功即复位。无旧快照时什么也不做（等成功）。
	* - **404**（路由缺失/房间不存在）与**契约体畸形**：立即清空（`pipeline=null`）——前者是
	*   「该宿主没有流水线」，后者宁可不显示也不渲染半截/陈旧结构。
	*/
	const fetchPipeline = async (sessionId) => {
		const fetcher = api.fetchPipeline;
		if (fetcher === void 0) return;
		let body;
		try {
			body = await fetcher(sessionId);
		} catch (error) {
			if (state.sessionId !== sessionId) return;
			if (error instanceof TaHttpError && error.status === 404) {
				if (state.pipeline != null || state.pipelineStale === true) publish({
					pipeline: null,
					pipelineStale: false
				});
				return;
			}
			if (state.pipeline != null && state.pipelineStale !== true) publish({ pipelineStale: true });
			return;
		}
		if (state.sessionId !== sessionId) return;
		const parsed = parsePipelineSnapshot(body);
		if (parsed === null) {
			if (state.pipeline != null || state.pipelineStale === true) publish({
				pipeline: null,
				pipelineStale: false
			});
			return;
		}
		publish({
			pipeline: parsed,
			pipelineStale: false
		});
	};
	const probeState = async (sessionId) => {
		const parsed = parseRoomState(await api.fetchState(sessionId));
		if (parsed === null) throw new Error("无法识别的房间状态响应");
		applyRoomState(sessionId, parsed);
		lastStatePollAt = monotonicNow();
	};
	const fetchMessages = async (sessionId, after) => {
		const page = parseMessagesPage(await api.fetchMessages(sessionId, after));
		if (page === null) throw new Error("无法识别的群消息响应");
		if (state.sessionId !== sessionId) return;
		const merged = mergeMessages(state.messages, page.messages);
		publish({
			messages: merged,
			lastSeq: page.lastSeq,
			initialLoaded: true
		});
		if (page.dropped > 0) catchUp = true;
	};
	/**
	* 一轮 = 状态探测（未开启：唯一请求；开启：页签打开态按同拍闸 2s + forceState 即时）+
	* 消息增量（仅开启态）。两请求独立尝试、统一失败计数：一轮内任一请求失败即失败轮；
	* 全部成功才复位（复位集中在这里，fetchMessages 的成功 publish 不再承担）。
	*/
	const runOnce = async () => {
		catchUp = false;
		const sessionId = state.sessionId;
		if (sessionId === null || hidden()) return;
		const wasEnabled = state.enabled;
		const stateDue = !state.enabled || forceState || viewOpen && monotonicNow() - lastStatePollAt >= STATE_POLL_MIN_GAP_MS;
		const errors = [];
		if (stateDue) {
			forceState = false;
			try {
				await probeState(sessionId);
			} catch (error) {
				errors.push(error);
			}
			if (state.sessionId === sessionId && state.enabled && viewOpen) await fetchPipeline(sessionId);
		}
		if (state.enabled) try {
			await fetchMessages(sessionId, state.lastSeq);
			if (!wasEnabled) wake = false;
		} catch (error) {
			errors.push(error);
		}
		if (errors.length === 0) {
			if (state.failureCount !== 0 || state.lastError !== null) publish({
				failureCount: 0,
				lastError: null
			});
			return;
		}
		const error = errors[0];
		if (state.sessionId !== sessionId) return;
		if (error instanceof TaHttpError && error.status === 404) {
			publish({
				enabled: false,
				teamName: null,
				memberCount: 0,
				roster: [],
				locked: false,
				messages: [],
				pipeline: null,
				pipelineStale: false,
				lastSeq: 0,
				initialLoaded: false
			});
			return;
		}
		publish({
			failureCount: state.failureCount + 1,
			lastError: error
		});
	};
	const tick = async () => {
		if (disposed || !polling) return;
		if (inFlight) {
			wake = true;
			return;
		}
		inFlight = true;
		try {
			await runOnce();
		} finally {
			inFlight = false;
			const catchUpNow = catchUp;
			catchUpRounds = catchUpNow ? catchUpRounds + 1 : 0;
			const immediate = wake || catchUpNow && catchUpRounds <= CATCHUP_MAX_ROUNDS;
			wake = false;
			if (immediate) tick();
			else schedule();
		}
	};
	const start = () => {
		if (polling) return;
		polling = true;
		tick();
	};
	const stop = () => {
		polling = false;
		clearTimer();
	};
	const onVisibility = () => {
		if (!disposed && polling && !hidden()) tick();
	};
	if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVisibility);
	return {
		subscribe(listener) {
			listeners.add(listener);
			if (listeners.size === 1) start();
			return () => {
				listeners.delete(listener);
				if (listeners.size === 0) stop();
			};
		},
		getSnapshot() {
			return state;
		},
		setSession(sessionId) {
			const next = sessionId === null || sessionId === "" ? null : sessionId;
			if (state.sessionId === next) return;
			clearTimer();
			publish({
				sessionId: next,
				enabled: false,
				teamName: null,
				memberCount: 0,
				roster: [],
				locked: false,
				messages: [],
				pipeline: null,
				pipelineStale: false,
				lastSeq: 0,
				initialLoaded: false,
				failureCount: 0,
				lastError: null
			});
			tick();
		},
		setViewOpen(open) {
			if (viewOpen === open) return;
			viewOpen = open;
			clearTimer();
			if (open) tick();
			else schedule();
		},
		refresh() {
			forceState = true;
			clearTimer();
			tick();
		},
		dispose() {
			disposed = true;
			stop();
			if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVisibility);
			listeners.clear();
		}
	};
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
/** 会话标题栏右侧 utilities 槽（捕获当前 sessionId；kinemesh/aiworkflow 同款）。 */
var HEADER_UTILITIES_SLOT = "conversation.session.header.utilities";
/** 空白相位新建会话行右侧的紧凑选项区槽（session 作用域 list；宿主无占用者）。 */
var HERO_OPTIONS_SLOT = "conversation.hero.options";
/** 会话页顶部页签槽（条件注册的群聊页签）。 */
var CONVERSATION_VIEW_SLOT = "conversation.view";
/** 输入框卡片下方条目区槽（M4-2 条件注册的 @按钮；list 槽，宿主自己的统计胶囊也在这）。 */
var COMPOSER_DOCK_SLOT = "conversation.composer.dock";
/** 会话捕获条目 id（utilities 槽内不渲染可见节点，顺序位随意——照 kinemesh 取 45）。 */
var SESSION_CAPTURE_ID = "teamagents-session";
/** hero 选项条目 id（`ta-` 之外条目级命名仍带 teamagents 前缀防撞）。 */
var HERO_ENTRY_ID = "teamagents-hero";
/** 群聊页签条目 id（conversation.view 的 ViewTab 身份，进 per-session 页签偏好存储）。 */
var CHAT_TAB_ID = "teamagents-chat";
/** @按钮条目 id（composer.dock 的 list 条目身份；`ta-` 之外条目级命名带 teamagents 前缀防撞）。 */
var MENTION_DOCK_ID = "teamagents-mention";
/** @按钮在 dock 条目区的顺序位（宿主统计胶囊占 0/1，本插件排在它们之后）。 */
var MENTION_DOCK_ORDER = 20;
/**
* 页签顺序位：排在原生对话页签（chat=0）与 trajectory（10）之后、aiworkflow 运行图（20）
* 之前（宿主注册位实测：dsh-client-ui-chat apply.ts / dsh-client-ui-trajectory index.ts）。
*/
var CHAT_TAB_ORDER = 15;
/** hero 选项条目在 options 列表里的顺序位（列表当前无其它占用者，取常规 10）。 */
var HERO_ENTRY_ORDER = 10;
/** 隐形捕获组件：把槽位下发的 sessionId 喂给 tracker（渲染 null，不占布局）。 */
function SessionCapture(props) {
	react.useEffect(() => {
		props.tracker.setSession(props.sessionId);
	}, [props.sessionId, props.tracker]);
	return null;
}
/**
* 插件入口：注册字典、左侧导航行、主区域面板、会话捕获、hero 分组选择与（条件的）群聊页签 / @按钮。
* @param ctx - Client 上下文（依赖的服务已注入）。
* @param deps - 可选依赖注入（测试驱动 tracker / IO；生产缺省自建）。
*/
function apply(ctx, deps) {
	const disposeTexts = registerTexts(ctx);
	const t = bindTranslate(ctx);
	const tracker = deps?.tracker ?? createRoomTracker({ api: createTaRoomApi() });
	const heroApi = deps?.heroApi ?? createTaHeroApi();
	const memberApi = deps?.memberApi ?? createTaMemberApi();
	const pipelineApi = deps?.pipelineApi ?? createTaPipelineApi();
	ctx.effect(() => () => {
		tracker.dispose();
		disposeTexts();
	});
	let chatTabDispose = null;
	let mentionDockDispose = null;
	const syncRoomSurfaces = () => {
		const enabled = tracker.getSnapshot().enabled;
		try {
			if (enabled) {
				if (chatTabDispose === null) chatTabDispose = ctx.slots.inject(CONVERSATION_VIEW_SLOT, () => ctx.slots.register({
					name: CONVERSATION_VIEW_SLOT,
					id: CHAT_TAB_ID,
					order: CHAT_TAB_ORDER,
					label: () => t("chat.tab.label"),
					locale: NS
				}, (props) => /* @__PURE__ */ react.createElement(TeamChatView, {
					t: translateOf(props),
					sessionId: typeof props.sessionId === "string" ? props.sessionId : void 0,
					tracker,
					useSession: typeof props.useSession === "function" ? props.useSession : void 0,
					inputActions: props.inputActions,
					useInput: typeof props.useInput === "function" ? props.useInput : void 0,
					memberApi,
					pipelineApi
				})));
				if (mentionDockDispose === null) mentionDockDispose = registerMentionDock();
				return;
			}
			if (chatTabDispose !== null) {
				const dispose = chatTabDispose;
				chatTabDispose = null;
				dispose();
			}
			if (mentionDockDispose !== null) {
				const dispose = mentionDockDispose;
				mentionDockDispose = null;
				dispose();
			}
		} catch {}
	};
	/** 注册 @按钮（composer.dock list 条目；inputActions/useInput 原样透传） */
	const registerMentionDock = () => ctx.slots.inject(COMPOSER_DOCK_SLOT, () => ctx.slots.register({
		name: COMPOSER_DOCK_SLOT,
		id: MENTION_DOCK_ID,
		order: MENTION_DOCK_ORDER,
		locale: NS
	}, (props) => /* @__PURE__ */ react.createElement(MentionDock, {
		key: typeof props.sessionId === "string" ? props.sessionId : "none",
		t: translateOf(props),
		tracker,
		inputActions: props.inputActions,
		useInput: typeof props.useInput === "function" ? props.useInput : void 0
	})));
	ctx.effect(() => {
		syncRoomSurfaces();
		const off = tracker.subscribe(syncRoomSurfaces);
		return () => {
			off();
			if (chatTabDispose !== null) {
				const dispose = chatTabDispose;
				chatTabDispose = null;
				dispose();
			}
			if (mentionDockDispose !== null) {
				const dispose = mentionDockDispose;
				mentionDockDispose = null;
				dispose();
			}
		};
	});
	ctx.effect(() => ctx.slots.inject(HEADER_UTILITIES_SLOT, () => ctx.slots.register({
		name: HEADER_UTILITIES_SLOT,
		id: SESSION_CAPTURE_ID,
		order: 45
	}, (props) => /* @__PURE__ */ react.createElement(SessionCapture, {
		sessionId: typeof props.sessionId === "string" ? props.sessionId : null,
		tracker
	}))));
	ctx.effect(() => ctx.slots.inject(HERO_OPTIONS_SLOT, () => ctx.slots.register({
		name: HERO_OPTIONS_SLOT,
		id: HERO_ENTRY_ID,
		order: HERO_ENTRY_ORDER,
		locale: NS
	}, (props) => /* @__PURE__ */ react.createElement(HeroOption, {
		t: translateOf(props),
		sessionId: typeof props.sessionId === "string" ? props.sessionId : "",
		api: heroApi,
		onRoomChanged: () => tracker.refresh()
	}))));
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
