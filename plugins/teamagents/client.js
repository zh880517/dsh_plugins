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
	"page.title": "TeamAgents · 角色与分组",
	"page.subtitle": "角色是预定义的 Agent 人格；任务组是预编好的阵容（普通组手选角色，流程组用流程图编排每一步）。新建会话时选一个任务组即组建群聊。这里只做配置，不影响已开启的房间。",
	"page.refresh": "刷新",
	"page.newSession": "新建配置会话",
	"page.newSessionHint": "在创造模式新建会话，并预填「取说明书 + 当前配置快照」的提示词",
	"page.newSessionCopied": "已复制配置提示词：请在创造模式的会话里粘贴",
	"page.newSessionCopyFailed": "当前 DSH 不支持直接新建会话，复制也失败：请手动新建创造模式会话",
	"page.refreshing": "刷新中…",
	"page.loading": "读取中…",
	"page.retry": "重试",
	"page.statLine": "角色 {roles} · 分组 {teams}",
	"page.unavailable.title": "TeamAgents 数据库暂不可用",
	"page.unavailable.hint": "稍后重试；若持续失败，检查数据目录权限或升级 TeamAgents 插件后重启 DSH。",
	"page.unavailable.reason": "诊断：{reason}",
	"nav.roles": "角色",
	"nav.groups": "分组",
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
	"roles.empty.hint": "空库起步，没有预置数据。创建第一个角色：填写身份描述与职责提示词，保存后就能在任务组里编排它。",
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
	"roles.delete.body": "删除仅影响此后开启的会话；已开启的房间继续使用启用时的快照。该角色会同时被移出仍引用它的任务组。",
	"roles.delete.cancel": "取消",
	"roles.delete.confirm": "删除",
	"roles.deleted": "已删除「{name}」",
	"roles.deleted.removed": "已删除「{name}」，并被移出 {count} 个任务组",
	"groups.plain.title": "普通任务组",
	"groups.plain.hint": "表单配置角色与团队约定，由 Lead 自行编排",
	"groups.plain.new": "＋ 新建普通任务组",
	"groups.plain.empty": "还没有普通任务组。新建一个，配置角色与团队约定即可开房。",
	"groups.plain.edit": "编辑",
	"groups.plain.form.new": "新建普通任务组",
	"groups.plain.form.edit": "编辑普通任务组",
	"groups.flow.title": "流程任务组",
	"groups.flow.hint": "用流程图编排每一步的角色与分支，运行时按图强制推进",
	"groups.flow.new": "＋ 新建流程任务组",
	"groups.flow.empty": "还没有流程任务组。新建一个，用流程图编排每一步的角色与分支。",
	"groups.flow.meta": "{nodes} 节点 · {edges} 分支",
	"groups.flow.members": "成员由节点推导：{names}",
	"groups.flow.broken": "流程图损坏",
	"groups.usedBy": "被 {count} 个房间使用（快照运行）",
	"groups.copy": "复制",
	"groups.copy.title": "复制分组",
	"groups.copy.source": "根据任务组「{name}」复制；保存后才创建新任务组，取消无副作用。",
	"groups.copied": "已复制「{name}」",
	"groups.copy.brokenHint": "流程图损坏，复制不出可用的流程组；先在编辑器里修好流程图再复制。",
	"groups.delete": "删除",
	"groups.delete.title": "删除任务组「{name}」？",
	"groups.delete.body": "删除仅影响此后开启的会话；已开启的房间继续使用启用时的快照。",
	"groups.delete.usedBy": "（有 {count} 个房间正在使用它的快照）",
	"groups.delete.cancel": "取消",
	"groups.delete.confirm": "删除",
	"groups.deleted": "已删除「{name}」",
	"groups.loading": "读取分组…",
	"teams.members": "{count} 名成员",
	"teams.members.disabled": "{count} 名已停用（开启时跳过）",
	"teams.noMembers": "未选成员",
	"teams.prompt.present": "含团队约定",
	"teams.prompt.presentHint": "开房时固化进房间：Lead 与每位成员都会看到；之后改分组不影响已开启房间。",
	"flow.editGraph": "编辑流程图",
	"flow.members.derived": "成员由节点角色自动生成，无需单独配置",
	"flow.editor.back": "← 返回",
	"flow.editor.name": "分组名称",
	"flow.editor.namePlaceholder": "未命名流程任务组",
	"flow.editor.ready": "就绪",
	"flow.editor.save": "保存",
	"flow.editor.loading": "读取流程图…",
	"flow.editor.graphBrokenHint": "用一份合法的流程图重新保存即可修复（模式创建后不可更改，不能改成普通任务组）。",
	"flow.editor.tag": "流程图",
	"flow.editor.undo": "撤销",
	"flow.editor.redo": "重做",
	"flow.editor.validate": "校验",
	"flow.editor.autoLayout": "自动布局",
	"flow.editor.saved": "已保存",
	"flow.editor.validating": "校验中…",
	"flow.editor.saving": "保存中…",
	"flow.editor.saveBlocked": "校验未通过 · 保存已阻止",
	"flow.editor.savedToast": "流程已保存（{nodes} 节点 · {edges} 分支，成员：{members}）",
	"flow.editor.saveFailed": "保存失败",
	"flow.editor.saveFailedHint": "画布内容没有改动；按提示修好后再试一次。",
	"flow.editor.nameMissing": "请填写分组名称",
	"flow.editor.meta": "{nodes} 节点 · {edges} 分支",
	"flow.editor.nodeDisabled": "流程过大，不能再加节点（节点 ≤40、边 ≤80）",
	"flow.editor.empty": "画布还是空的：从左侧节点库添加「开始」与后续节点，拖右侧圆点连线。",
	"flow.editor.zoomIn": "放大",
	"flow.editor.zoomOut": "缩小",
	"flow.editor.zoom": "缩放",
	"flow.editor.zoomReset": "重置缩放（100%）",
	"flow.editor.library": "节点库",
	"flow.library.start": "开始",
	"flow.library.agent": "Agent 节点",
	"flow.library.decision": "判断节点",
	"flow.library.end": "结束",
	"flow.library.startExists": "已有开始节点",
	"flow.library.existing": "已存在",
	"flow.library.rules": "图规则：开始只有出口且恰 1 条，结束只有入口；其它节点入、出口都要有（多出口只在判断节点上：Agent 节点恰 1 条默认出口）；每个节点恰有 1 条默认出口（虚线）",
	"flow.library.hint": "点击在画布中心添加；也可拖入画布，或双击空白处选择类型。",
	"flow.library.tag.agent": "角色",
	"flow.library.tag.decision": "Lead 选",
	"flow.library.connHint": "连线完成后自动命名 pass / fail / branch-N；节点的第一条出边自动成为默认出口。",
	"flow.library.multiHint": "入边可多条（多个节点汇入同一步）；一条分支只连一个目标。",
	"flow.node.title": "标题",
	"flow.node.panelTitle": "节点",
	"flow.node.type": "类型",
	"flow.node.prompt": "提示词",
	"flow.node.roles": "角色",
	"flow.node.outlets": "出口",
	"flow.node.inlets": "入口",
	"flow.node.danger": "危险区",
	"flow.node.promptPlaceholder": "这一步要做什么、产出什么、判据是什么（进入节点时注入）",
	"flow.node.promptHint": "必填：进入节点时注入本节点角色与 Lead（status 回执）",
	"flow.node.promptRequired": "提示词必填：不写保存会被拦",
	"flow.node.promptCount": "{count} / {max} 字符",
	"flow.node.titleRequired": "标题不能为空",
	"flow.node.keepSession": "保留会话",
	"flow.node.keepSessionHint": "开＝离开本节点后复用该角色会话；关＝离开即重置（默认关）",
	"flow.node.parallelHint": "并行派发；全部结算后本节点才完成",
	"flow.node.noRoles": "该节点还没有角色；至少添加 1 个",
	"flow.node.noRolesHint": "点「＋ 添加角色」从角色库选一个启用的角色。",
	"flow.node.decisionHint": "判断节点不派发角色，进入后由 Lead 选择走哪条分支",
	"flow.node.addRole": "＋ 添加角色",
	"flow.node.addRoleEmpty": "没有可添加的启用角色",
	"flow.node.addOutlet": "＋ 添加出口",
	"flow.port.outletTitle": "{key} → {target}",
	"flow.menu.label": "节点与画布操作",
	"flow.menu.delete": "删除",
	"flow.menu.copy": "复制",
	"flow.menu.paste": "粘贴",
	"flow.menu.add": "添加节点",
	"flow.menu.copied": "已复制 {count} 个节点",
	"flow.menu.pasted": "已粘贴 {count} 个节点",
	"flow.menu.pasteEmpty": "剪贴板是空的：先「复制」一个节点",
	"flow.node.addOutletHint": "与画布拖拽等价；连好后在「边属性」里改分支键与显示文案。",
	"flow.node.addOutletEmpty": "没有可连的目标",
	"flow.node.noOutlets": "该节点还没有出口；至少加一条并设为默认出口",
	"flow.node.noInlets": "该节点还没有入口；从上游连一条边进来",
	"flow.node.removeRole": "移除",
	"flow.node.changeType": "改类型",
	"flow.node.typeChangeConfirm": "改类型会清空角色与不兼容的连线（{count} 条）",
	"flow.node.delete": "删除节点",
	"flow.node.deleteConfirm": "删除节点「{title}」？与它相连的 {count} 条连线一并删除",
	"flow.node.selectedMulti": "已选 {count} 个节点",
	"flow.node.deleteMulti": "删除所选节点",
	"flow.node.multiHint": "多选只支持整组拖动与删除；角色请在单个节点的属性里改。",
	"flow.node.startReadonly": "开始节点只读：恰好 1 条出口（要分叉请加判断节点）",
	"flow.node.singleOutletHint": "Agent 节点只走 1 条默认出口；要按条件分叉，请在它后面加一个判断节点。",
	"flow.node.endReadonly": "结束节点只读：只能有入口",
	"flow.node.type.agent": "Agent 节点",
	"flow.node.type.decision": "判断节点",
	"flow.node.type.start": "开始",
	"flow.node.type.end": "结束",
	"flow.group.title": "组信息",
	"flow.inspector.label": "流程属性面板",
	"flow.group.name": "名称",
	"flow.group.description": "身份描述",
	"flow.group.members": "成员（由节点角色自动生成）",
	"flow.group.membersEmpty": "还没有成员：给 Agent 节点添加角色后自动生成。",
	"flow.group.hint": "成员由节点角色自动生成，无需单独配置",
	"flow.edge.connection": "连接",
	"flow.edge.panelTitle": "边",
	"flow.edge.branchKey": "分支键",
	"flow.edge.branchKeyHint": "分支键是 Lead 调 decide 时传的值：teamagents_flow_run({action:'decide', branch:'{key}'})",
	"flow.edge.label": "显示文案",
	"flow.edge.labelHint": "只影响画布与状态条展示，不参与匹配",
	"flow.edge.labelPlaceholder": "如：未通过",
	"flow.edge.description": "分支说明",
	"flow.edge.descriptionPlaceholder": "什么情况走这条（如：测试通过且无 Critical）",
	"flow.edge.descriptionRequired": "写一句分支说明，Lead 才能判断",
	"flow.edge.descriptionTooLong": "分支说明超长（{count} / {max} 字符）",
	"flow.edge.descriptionHint": "必填（多出口节点的非默认边）：Lead 读这段说明 + 成员产出后选择。",
	"flow.edge.default": "默认出口",
	"flow.edge.defaultBadge": "默认",
	"flow.edge.defaultFixed": "默认出口的分支键固定为 default，不能改",
	"flow.edge.defaultOwned": "本节点已有默认出口：{label} → {target}（虚线）",
	"flow.edge.defaultNone": "本节点当前没有默认出口，保存前必须选一条。",
	"flow.edge.defaultToast": "已把「{label}」设为默认出口",
	"flow.edge.branchKeyConflict": "分支键「{key}」在本节点内已存在，改成 fail / rework 等唯一键",
	"flow.edge.branchKeyEmpty": "分支键不能为空",
	"flow.edge.branchKeyFormat": "分支键只能用字母、数字、下划线或短横线（1–24 字符）",
	"flow.edge.uniqueHint": "同源唯一：同一节点内的分支键不可重复",
	"flow.edge.missingEdge": "连线不存在（可能已被删除），请刷新后重试",
	"flow.edge.reconnect": "重新连接",
	"flow.edge.delete": "删除边",
	"flow.connect.armed": "正在连线 · Esc 取消",
	"flow.connect.reconnecting": "正在重新连接 · Esc 取消",
	"flow.connect.dropOk": "可连接 · 松开完成",
	"flow.connect.dropBad": "不可连接：{reason}",
	"flow.connect.selfLoop": "节点不能连到自己",
	"flow.connect.endSource": "结束节点不能有出口",
	"flow.connect.startTarget": "开始节点不能有入口",
	"flow.connect.startOutlet": "开始节点只能有 1 条出口；要分叉请加判断节点",
	"flow.connect.agentOutlet": "Agent 节点只能有 1 条出口；要分叉请加判断节点",
	"flow.connect.tooLarge": "流程过大（节点 ≤40、边 ≤80）",
	"flow.connect.missingNode": "节点不存在（可能已被删除），请刷新后重试",
	"flow.connect.help": "连线方式：① 从节点右边缘的出口端口按下，拖到目标节点松开（每条分支一枚端口；只有判断节点末尾有虚线端口 = 新增出口）；② 选中判断节点 → 右侧「出口」→＋ 添加出口（键盘可达）",
	"flow.connect.legend": "拖右侧圆点连线 · 空格拖拽平移 · 滚轮缩放",
	"flow.canvas.label": "流程画布，{nodes} 个节点，{edges} 条连线",
	"flow.canvas.nodeLabel": "{title}，{type}，{count} 个角色",
	"flow.node.agentMeta": "{count} 个角色 · {names}",
	"flow.node.decisionMeta": "Lead 选择分支",
	"flow.node.noRoleMeta": "未添加角色",
	"flow.canvas.edgeInvalid.duplicate": "重复",
	"flow.canvas.edgeInvalid.defaultMissing": "未设默认",
	"flow.canvas.legend.branch": "分支",
	"flow.canvas.legend.default": "默认出口",
	"flow.canvas.legend.invalid": "校验问题",
	"flow.canvas.invalid": "有校验问题",
	"flow.validate.ok": "校验通过（{nodes} 节点 · {edges} 分支）",
	"flow.validate.title": "流程还有 {count} 处不合法",
	"flow.validate.more": "还有 {count} 条",
	"flow.validate.hint": "画布上已把问题节点/边标红；点条目可定位",
	"flow.status.label": "流程状态",
	"flow.status.flowTag": "流程",
	"flow.status.step": "第 {index}/{total} 步 · {title}",
	"flow.status.idle": "未开始",
	"flow.status.notStarted": "尚未开始",
	"flow.status.waitingDispatch": "等待派发",
	"flow.status.running": "执行中 {time}",
	"flow.status.waitingBranch": "等待分支",
	"flow.status.done": "已完成",
	"flow.status.retrying": "重试中 ({count}/∞)",
	"flow.status.paused": "已暂停",
	"flow.status.ended": "已结束 · 经过 {count} 个节点",
	"flow.status.endedStopped": "已结束（手动停止）",
	"flow.status.endedShort": "已结束",
	"flow.status.endedFolded": "流程已结束（点击展开）",
	"flow.status.unavailable": "流程不可用：{reason}；本房间按普通任务组继续",
	"flow.status.endFlow": "结束流程",
	"flow.status.endConfirm.title": "结束流程？",
	"flow.status.endConfirm.body": "在跑的流程角色会被中断并重置，已完成的节点不受影响。",
	"flow.status.endConfirm.confirm": "结束",
	"flow.status.endConfirm.cancel": "取消",
	"flow.status.branchHint": "由 Lead 用 teamagents_flow_run decide 选择",
	"flow.status.trackTitle": "第 {index} 步 · {title} · {status}",
	"flow.status.trackLoop": "回边重试",
	"flow.status.trackPending": "未到",
	"flow.status.expand": "展开",
	"flow.status.expandDetails": "展开详情",
	"flow.status.noGate": "无闸门",
	"flow.role.keepSession": "保留",
	"flow.role.resetSession": "重置",
	"flow.role.status.notStarted": "未启动",
	"flow.role.status.reset": "已重置",
	"flow.role.status.running": "运行中",
	"flow.role.status.idle": "空闲",
	"flow.role.status.ended": "已结束",
	"flow.role.status.error": "出错",
	"hero.option.label": "角色群组",
	"hero.probing": "读取房间状态…",
	"hero.probeRetry": "重试读取房间状态",
	"hero.chip.enabled": "已启用：{name}",
	"hero.chip.manual": "已启用：手选 {count} 名角色",
	"hero.chip.reselect": "改选",
	"hero.chip.disable": "关闭群聊",
	"hero.picker.title": "选择角色群组",
	"hero.picker.subtitle": "选一个任务组，把这个会话升级成角色群聊；也可以手动挑选角色。",
	"hero.picker.empty.title": "还没有任务组",
	"hero.picker.empty.hint": "任务组在 TeamAgents 配置页创建：把常用角色编成阵容，新建会话时一键开启群聊。",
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
	"members.model.follow": "跟随 Lead",
	"members.row.insertHint": "点击插入 @{name} 到输入框",
	"members.stop": "停止",
	"members.stopping": "停止中…",
	"members.stop.title": "停止 {name}",
	"members.stopFailed": "停止失败：返回体无法识别，请重试。",
	"members.resetTeam": "重置团队",
	"members.resetTeam.busy": "重置中…",
	"members.resetTeam.title": "重置团队？",
	"members.resetTeam.body": "在跑的成员会被中断，全部成员清成「已重置（还未激活）」；名册、群聊历史与产物目录不动。",
	"members.resetTeam.confirm": "重置",
	"members.resetTeam.cancel": "取消",
	"members.resetTeam.done": "团队已重置：{cleared} 名成员已重置（{interrupted} 个在跑已中断）",
	"members.resetTeam.failed": "重置失败：返回体无法识别，请重试。",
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
	"form.color.hint": "用于头像染色、任务组卡片色点与消息气泡边的颜色。",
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
	"team.members.hint": "上移/下移调整顺序；提交顺序就是成员顺序。可以留空，开房后再添加。",
	"team.members.empty": "尚未选择成员",
	"team.members.noneAvailable": "全部角色都已加入",
	"team.members.noneEnabled": "没有启用的角色可以加入：停用的角色不出现在候选里。",
	"team.members.noRoles": "还没有可选角色：先在「角色」视图里创建。",
	"team.members.selectPlaceholder": "选择要加入的角色",
	"team.members.add": "添加",
	"team.members.up": "上移",
	"team.members.down": "下移",
	"team.members.remove": "移除",
	"team.name.hint": "建议简短：配置页与选择浮层里长名字会被截断。",
	"team.description.hint": "建议简短：显示在任务组卡片上。",
	"team.prompt": "团队约定（可选）",
	"team.prompt.count": "{count} / {max} 字符",
	"team.prompt.hint": "整条流程的公共约定（流程、交接、产物落点、术语与门禁口径）；开房时固化进房间，Lead 与每位成员都会看到。留空 = 不注入；之后改分组不影响已开启房间。",
	"team.promptError.tooLong.summary": "团队约定超长（{count} / {max} 字符）",
	"team.promptError.tooLong.hint": "删减到 {max} 字符以内；更长的材料放产物文件或角色职责提示词里。",
	"team.nameError.required.summary": "分组名不能为空",
	"team.nameError.required.hint": "名字至少填一个字（可以含空格、可以重名）。",
	"team.nameError.too-long.summary": "分组名超长（{count} / {max} 字符）",
	"team.nameError.too-long.hint": "删减到 {max} 字符以内；更长的说明写在身份描述或团队约定里。",
	"team.descriptionError.tooLong.summary": "身份描述超长（{count} / {max} 字符）",
	"team.descriptionError.tooLong.hint": "删减到 {max} 字符以内；更长的材料放团队约定或产物文件里。"
};
var EN = {
	"panel.label": "TeamAgents",
	"page.title": "TeamAgents · Roles & groups",
	"page.subtitle": "Roles are predefined agent personas; groups are prebuilt line-ups (plain groups hand-pick roles, flow groups orchestrate each step with a flow chart). Pick a group when starting a conversation to turn it into a group chat. This page is configuration only and never touches open rooms.",
	"page.refresh": "Refresh",
	"page.newSession": "New setup chat",
	"page.newSessionHint": "Open a new Creator-mode chat with a prepared prompt and the current configuration snapshot",
	"page.newSessionCopied": "Setup prompt copied: paste it into a Creator-mode chat",
	"page.newSessionCopyFailed": "This DSH cannot open a chat directly and copying failed: start a Creator-mode chat yourself",
	"page.refreshing": "Refreshing…",
	"page.loading": "Loading…",
	"page.retry": "Retry",
	"page.statLine": "Roles: {roles} · Groups: {teams}",
	"page.unavailable.title": "TeamAgents database is unavailable",
	"page.unavailable.hint": "Try again later; if it keeps failing, check the data directory permissions or upgrade the TeamAgents plugin and restart DSH.",
	"page.unavailable.reason": "Diagnostics: {reason}",
	"nav.roles": "Roles",
	"nav.groups": "Groups",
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
	"groups.plain.title": "Plain groups",
	"groups.plain.hint": "Roles and the team convention are configured in a form; the Lead decides how to use them",
	"groups.plain.new": "+ New plain group",
	"groups.plain.empty": "No plain groups yet. Create one, configure roles and the team convention, then start a room.",
	"groups.plain.edit": "Edit",
	"groups.plain.form.new": "New plain group",
	"groups.plain.form.edit": "Edit plain group",
	"groups.flow.title": "Flow groups",
	"groups.flow.hint": "Choreograph each step and its branches in a flow chart; runs advance strictly by the graph",
	"groups.flow.new": "+ New flow group",
	"groups.flow.empty": "No flow groups yet. Create one and choreograph each step’s roles and branches in a flow chart.",
	"groups.flow.meta": "{nodes} nodes · {edges} branches",
	"groups.flow.members": "Members derived from nodes: {names}",
	"groups.flow.broken": "Flow chart is broken",
	"groups.usedBy": "Used by {count} rooms (snapshot run)",
	"groups.copy": "Duplicate",
	"groups.copy.title": "Duplicate group",
	"groups.copy.source": "Copied from group “{name}”. The new group is created only after you save; cancelling changes nothing.",
	"groups.copied": "Duplicated “{name}”",
	"groups.copy.brokenHint": "The flow chart is broken, so duplicating it would produce an unusable group; repair the chart in the editor first.",
	"groups.delete": "Delete",
	"groups.delete.title": "Delete group “{name}”?",
	"groups.delete.body": "Deletion only affects conversations started afterwards; open rooms keep their snapshot.",
	"groups.delete.usedBy": " ({count} rooms are using its snapshot)",
	"groups.delete.cancel": "Cancel",
	"groups.delete.confirm": "Delete",
	"groups.deleted": "Deleted “{name}”",
	"groups.loading": "Loading groups…",
	"teams.members": "Members: {count}",
	"teams.members.disabled": "{count} disabled (skipped on enable)",
	"teams.noMembers": "No members",
	"teams.prompt.present": "Has team convention",
	"teams.prompt.presentHint": "Frozen into the room at enable time: shown to the Lead and every member. Later group edits do not affect open rooms.",
	"flow.editGraph": "Edit flow chart",
	"flow.members.derived": "Members are derived from node roles automatically; there is nothing to configure separately",
	"flow.editor.back": "← Back",
	"flow.editor.name": "Group name",
	"flow.editor.namePlaceholder": "Untitled flow group",
	"flow.editor.ready": "Ready",
	"flow.editor.save": "Save",
	"flow.editor.loading": "Loading flow chart…",
	"flow.editor.graphBrokenHint": "Saving a valid flow chart again repairs it (the mode cannot change after creation, so it cannot become a plain group).",
	"flow.editor.tag": "Flow chart",
	"flow.editor.undo": "Undo",
	"flow.editor.redo": "Redo",
	"flow.editor.validate": "Validate",
	"flow.editor.autoLayout": "Auto layout",
	"flow.editor.saved": "Saved",
	"flow.editor.validating": "Validating…",
	"flow.editor.saving": "Saving…",
	"flow.editor.saveBlocked": "Validation failed · save blocked",
	"flow.editor.savedToast": "Flow chart saved ({nodes} nodes · {edges} branches, members: {members})",
	"flow.editor.saveFailed": "Save failed",
	"flow.editor.saveFailedHint": "The canvas is untouched; fix the issue below and try again.",
	"flow.editor.nameMissing": "Enter a group name",
	"flow.editor.meta": "{nodes} nodes · {edges} branches",
	"flow.editor.nodeDisabled": "Flow is too large to add nodes (nodes ≤40, edges ≤80)",
	"flow.editor.empty": "The canvas is empty: add a Start node and the following steps from the library, then drag the right-side dot to connect.",
	"flow.editor.zoomIn": "Zoom in",
	"flow.editor.zoomOut": "Zoom out",
	"flow.editor.zoom": "Zoom",
	"flow.editor.zoomReset": "Reset zoom (100%)",
	"flow.editor.library": "Node library",
	"flow.library.start": "Start",
	"flow.library.agent": "Agent node",
	"flow.library.decision": "Decision node",
	"flow.library.end": "End",
	"flow.library.startExists": "A start node already exists",
	"flow.library.existing": "Exists",
	"flow.library.rules": "Graph rules: Start has exactly one outlet and no inlets, End has only inlets; every other node needs both; only Decision nodes may have multiple outlets (Agent nodes have exactly one default outlet); each node has exactly one default outlet (dashed).",
	"flow.library.hint": "Click to add at the canvas center; you can also drag it in, or double-click empty space to pick a type.",
	"flow.library.tag.agent": "Roles",
	"flow.library.tag.decision": "Lead picks",
	"flow.library.connHint": "New edges are named pass / fail / branch-N automatically; the first outlet of a node becomes the default outlet.",
	"flow.library.multiHint": "Inlets can be many (several nodes can converge); each branch points at exactly one target.",
	"flow.node.title": "Title",
	"flow.node.panelTitle": "Node",
	"flow.node.type": "Type",
	"flow.node.prompt": "Prompt",
	"flow.node.roles": "Roles",
	"flow.node.outlets": "Outlets",
	"flow.node.inlets": "Inlets",
	"flow.node.danger": "Danger zone",
	"flow.node.promptPlaceholder": "What this step must do, what it produces, and the acceptance criteria (injected when the node is entered)",
	"flow.node.promptHint": "Required: injected into this step’s roles and the Lead (status receipt) when the node is entered.",
	"flow.node.promptRequired": "Prompt is required: saving is blocked without it",
	"flow.node.promptCount": "{count} / {max} characters",
	"flow.node.titleRequired": "Title cannot be empty",
	"flow.node.keepSession": "Keep session",
	"flow.node.keepSessionHint": "On = reuse this role’s session after leaving the node; off = reset on leave (default off).",
	"flow.node.parallelHint": "Dispatched in parallel; the node completes only after every role settles.",
	"flow.node.noRoles": "This node has no roles yet; add at least one",
	"flow.node.noRolesHint": "Click “＋ Add role” and pick an enabled role from the library.",
	"flow.node.decisionHint": "Decision nodes dispatch no roles; after entering, the Lead picks which branch to take.",
	"flow.node.addRole": "＋ Add role",
	"flow.node.addRoleEmpty": "No enabled roles to add",
	"flow.node.addOutlet": "＋ Add outlet",
	"flow.port.outletTitle": "{key} → {target}",
	"flow.menu.label": "Node and canvas actions",
	"flow.menu.delete": "Delete",
	"flow.menu.copy": "Copy",
	"flow.menu.paste": "Paste",
	"flow.menu.add": "Add node",
	"flow.menu.copied": "Copied nodes: {count}",
	"flow.menu.pasted": "Pasted nodes: {count}",
	"flow.menu.pasteEmpty": "Clipboard is empty — copy a node first",
	"flow.node.addOutletHint": "Equivalent to dragging on the canvas; edit the branch key and label in the edge panel afterwards.",
	"flow.node.addOutletEmpty": "No connectable targets",
	"flow.node.noOutlets": "This node has no outlets yet; add at least one and make it the default outlet",
	"flow.node.noInlets": "This node has no inlets yet; connect one from an upstream node",
	"flow.node.removeRole": "Remove",
	"flow.node.changeType": "Change type",
	"flow.node.typeChangeConfirm": "Changing the type clears roles and incompatible connections ({count})",
	"flow.node.delete": "Delete node",
	"flow.node.deleteConfirm": "Delete node “{title}”? Its {count} connections are deleted too.",
	"flow.node.selectedMulti": "{count} nodes selected",
	"flow.node.deleteMulti": "Delete selected nodes",
	"flow.node.multiHint": "Multi-selection only supports group dragging and deletion; edit roles on a single node.",
	"flow.node.startReadonly": "Start node is read-only: exactly one outlet (add a Decision node to branch)",
	"flow.node.singleOutletHint": "Agent nodes have exactly one default outlet; add a Decision node after it to branch on conditions.",
	"flow.node.endReadonly": "End node is read-only: inlets only",
	"flow.node.type.agent": "Agent node",
	"flow.node.type.decision": "Decision node",
	"flow.node.type.start": "Start",
	"flow.node.type.end": "End",
	"flow.group.title": "Group info",
	"flow.inspector.label": "Flow properties",
	"flow.group.name": "Name",
	"flow.group.description": "Identity description",
	"flow.group.members": "Members (derived from node roles)",
	"flow.group.membersEmpty": "No members yet: add roles to Agent nodes and they appear here automatically.",
	"flow.group.hint": "Members are derived from node roles automatically; there is nothing to configure separately.",
	"flow.edge.connection": "Connection",
	"flow.edge.panelTitle": "Edge",
	"flow.edge.branchKey": "Branch key",
	"flow.edge.branchKeyHint": "The branch key is the value the Lead passes to decide: teamagents_flow_run({action:'decide', branch:'{key}'})",
	"flow.edge.label": "Display label",
	"flow.edge.labelHint": "Only affects the canvas and status bar; it is not matched.",
	"flow.edge.labelPlaceholder": "e.g. Failed",
	"flow.edge.description": "Branch description",
	"flow.edge.descriptionPlaceholder": "When does this branch run? (e.g. tests pass with no Critical findings)",
	"flow.edge.descriptionRequired": "Write one sentence so the Lead can decide",
	"flow.edge.descriptionTooLong": "Branch description is too long ({count} / {max} characters)",
	"flow.edge.descriptionHint": "Required for non-default edges of multi-outlet nodes: the Lead reads this plus the member output.",
	"flow.edge.default": "Default outlet",
	"flow.edge.defaultBadge": "Default",
	"flow.edge.defaultFixed": "The default outlet’s branch key is fixed to default",
	"flow.edge.defaultOwned": "This node already has a default outlet: {label} → {target} (dashed)",
	"flow.edge.defaultNone": "This node has no default outlet yet; pick one before saving.",
	"flow.edge.defaultToast": "Set “{label}” as the default outlet",
	"flow.edge.branchKeyConflict": "Branch key “{key}” already exists on this node; use a unique key such as fail / rework",
	"flow.edge.branchKeyEmpty": "Branch key cannot be empty",
	"flow.edge.branchKeyFormat": "Branch keys may only use letters, digits, underscores or dashes (1–24 characters)",
	"flow.edge.uniqueHint": "Unique per node: branch keys on the same node cannot repeat.",
	"flow.edge.missingEdge": "The edge no longer exists (it may have been deleted); refresh and try again",
	"flow.edge.reconnect": "Reconnect",
	"flow.edge.delete": "Delete edge",
	"flow.connect.armed": "Connecting · Esc to cancel",
	"flow.connect.reconnecting": "Reconnecting · Esc to cancel",
	"flow.connect.dropOk": "Connectable · release to finish",
	"flow.connect.dropBad": "Not connectable: {reason}",
	"flow.connect.selfLoop": "A node cannot connect to itself",
	"flow.connect.endSource": "End nodes cannot have outlets",
	"flow.connect.startTarget": "Start nodes cannot have inlets",
	"flow.connect.startOutlet": "The start node has exactly one outlet; add a Decision node to branch",
	"flow.connect.agentOutlet": "Agent nodes have exactly one outlet; add a Decision node to branch",
	"flow.connect.tooLarge": "Flow is too large (nodes ≤40, edges ≤80)",
	"flow.connect.missingNode": "The node no longer exists (it may have been deleted); refresh and try again",
	"flow.connect.help": "Two ways to connect: ① drag from an outlet port on the node’s right edge onto a target node (one port per outlet; only Decision nodes have a trailing dashed port that adds an outlet); ② select a Decision node → “Outlets” on the right → ＋ Add outlet (keyboard accessible)",
	"flow.connect.legend": "Drag an outlet port to connect · hold Space to pan · scroll to zoom",
	"flow.canvas.label": "Flow canvas, {nodes} nodes, {edges} connections",
	"flow.canvas.nodeLabel": "{title}, {type}, {count} roles",
	"flow.node.agentMeta": "{count} roles · {names}",
	"flow.node.decisionMeta": "Lead picks the branch",
	"flow.node.noRoleMeta": "No roles yet",
	"flow.canvas.edgeInvalid.duplicate": "duplicate",
	"flow.canvas.edgeInvalid.defaultMissing": "no default",
	"flow.canvas.legend.branch": "Branch",
	"flow.canvas.legend.default": "Default outlet",
	"flow.canvas.legend.invalid": "Validation issue",
	"flow.canvas.invalid": "Has validation issues",
	"flow.validate.ok": "Validation passed ({nodes} nodes · {edges} branches)",
	"flow.validate.title": "The flow has {count} invalid parts",
	"flow.validate.more": "{count} more",
	"flow.validate.hint": "Invalid nodes/edges are marked red on the canvas; click an item to locate it.",
	"flow.status.label": "Flow status",
	"flow.status.flowTag": "Flow",
	"flow.status.step": "Step {index}/{total} · {title}",
	"flow.status.idle": "Not started",
	"flow.status.notStarted": "Not started yet",
	"flow.status.waitingDispatch": "Waiting to dispatch",
	"flow.status.running": "Running {time}",
	"flow.status.waitingBranch": "Waiting for a branch",
	"flow.status.done": "Done",
	"flow.status.retrying": "Retrying ({count}/∞)",
	"flow.status.paused": "Paused",
	"flow.status.ended": "Ended · {count} nodes visited",
	"flow.status.endedStopped": "Ended (stopped manually)",
	"flow.status.endedShort": "Ended",
	"flow.status.endedFolded": "The flow has ended (click to expand)",
	"flow.status.unavailable": "Flow unavailable: {reason}; this room continues as a plain task group",
	"flow.status.endFlow": "End flow",
	"flow.status.endConfirm.title": "End the flow?",
	"flow.status.endConfirm.body": "Running flow roles are interrupted and reset; completed nodes are unaffected.",
	"flow.status.endConfirm.confirm": "End",
	"flow.status.endConfirm.cancel": "Cancel",
	"flow.status.branchHint": "Chosen by the Lead via teamagents_flow_run decide",
	"flow.status.trackTitle": "Step {index} · {title} · {status}",
	"flow.status.trackLoop": "Looped back",
	"flow.status.trackPending": "Not reached",
	"flow.status.expand": "Expand",
	"flow.status.expandDetails": "Show details",
	"flow.status.noGate": "No gate",
	"flow.role.keepSession": "Keep",
	"flow.role.resetSession": "Reset",
	"flow.role.status.notStarted": "Not started",
	"flow.role.status.reset": "Reset",
	"flow.role.status.running": "Running",
	"flow.role.status.idle": "Idle",
	"flow.role.status.ended": "Ended",
	"flow.role.status.error": "Error",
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
	"members.model.follow": "Follows Lead",
	"members.row.insertHint": "Click to insert @{name} into the composer",
	"members.stop": "Stop",
	"members.stopping": "Stopping…",
	"members.stop.title": "Stop {name}",
	"members.stopFailed": "Stop failed: unrecognized response. Try again.",
	"members.resetTeam": "Reset team",
	"members.resetTeam.busy": "Resetting…",
	"members.resetTeam.title": "Reset the team?",
	"members.resetTeam.body": "Running members are interrupted and every member is cleared to \"Reset (not activated)\"; the roster, group history and artifact directories stay.",
	"members.resetTeam.confirm": "Reset",
	"members.resetTeam.cancel": "Cancel",
	"members.resetTeam.done": "Team reset: {cleared} members cleared ({interrupted} running ones interrupted)",
	"members.resetTeam.failed": "Reset failed: unrecognized response. Try again.",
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
	"team.members.hint": "Move up/down to reorder; the submitted order is the member order. It may stay empty; add roles after starting a room.",
	"team.members.empty": "No members selected yet",
	"team.members.noneAvailable": "All roles have joined",
	"team.members.noneEnabled": "No enabled roles to add: disabled roles are hidden from the list.",
	"team.members.noRoles": "No roles available yet: create one in the “Roles” view first.",
	"team.members.selectPlaceholder": "Pick a role to join",
	"team.members.add": "Add",
	"team.members.up": "Move up",
	"team.members.down": "Move down",
	"team.members.remove": "Remove",
	"team.name.hint": "Keep it short: long names are truncated in the config page and picker.",
	"team.description.hint": "Keep it short: shown on the team card.",
	"team.prompt": "Team convention (optional)",
	"team.prompt.count": "{count} / {max} characters",
	"team.prompt.hint": "Shared conventions for the whole flow (process, handoff, artifact locations, terms and gates); frozen into the room at enable time and shown to the Lead and every member. Empty = not injected; later team edits do not affect rooms already open.",
	"team.promptError.tooLong.summary": "Team convention is too long ({count} / {max} characters)",
	"team.promptError.tooLong.hint": "Trim it to {max} characters or fewer; put longer material in artifact files or role duty prompts.",
	"team.nameError.required.summary": "Group name cannot be empty",
	"team.nameError.required.hint": "Enter at least one character (spaces and duplicates are allowed).",
	"team.nameError.too-long.summary": "Group name is too long ({count} / {max} characters)",
	"team.nameError.too-long.hint": "Trim it to {max} characters or fewer; put longer explanations in the identity description or the team convention.",
	"team.descriptionError.tooLong.summary": "Identity description is too long ({count} / {max} characters)",
	"team.descriptionError.tooLong.hint": "Trim it to {max} characters or fewer; put longer material in the team convention or in artifact files."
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
/**
* 数据端点解析：**同源优先**，只有 `file://` 老桌面壳才改用 transport 报出的 HTTP 源。
*
* 三种页面源：
* - `http(s):` —— `dsh web` / 远程连接：同源相对路径；
* - `dsh-app:` —— v0.3.0 桌面壳（文档源 `dsh-app://app/`）：桌面主进程
*   `protocol.handle('dsh-app')` 把 `/`、`/index.html`、`/assets/*` 之外的路径**转发给 Host
*   并补上 host cookie**（`forwardWebRequest`，同时剥掉 `origin`/`sec-fetch-site`），
*   所以同源相对路径是唯一能带认证的走法；
* - `file:` —— 老桌面壳渲染器：`document.baseURI` 是 file URL、fetch 不能用，
*   只能读 `__DSH_TRANSPORT__.streamBaseUrl`（ws/wss → http/https）。
*
* v1.14.8 事故（1.14.9 修）：0.2.x 的桌面页是 `file://`，于是「非 http(s) 就走 transport」
* 的写法把绝对 `http://127.0.0.1:<port>` 拼了出来；0.3.0 页面换成 `dsh-app://app/` 后，
* 这种跨源直连被 Host 的 Origin 判定挡下（403 且无 ACAO）→ 浏览器按 CORS 失败抛 TypeError
* → 面板显示「连不上 TeamAgents 路由」。现在 `dsh-app:` 与 http(s) 同走同源分支。
*
* @param relativePath - 以 `/` 开头的同源路径（`taUrl` 传入 `/teamagents/...`）。
* @returns 绝对 URL；`dsh-app:` 下保留该协议（fetch 由桌面壳的 protocol handler 接管）。
*/
function resolveEndpoint(relativePath) {
	if (globalThis.location?.protocol !== "file:") return new URL(relativePath, document.baseURI);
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
* `POST /teams/duplicate` 的请求分派（M28-4）：把「复制 flow 组」这件事抽成可直测的纯接线——
* 假 `post` 记录 URL/body，测试据此钉死「复制走 duplicate 而不是 create / 预填表单」。
* @param post - 发请求的函数（config-page 传 `taJson` 的薄包装；测试传记录器）
* @param sourceId - 源分组 id（请求体只有它；name 交给 Host 递增）
*/
async function duplicateTeamVia(post, sourceId) {
	try {
		const team = (await post("/teams/duplicate", { sourceId }))?.team;
		return {
			ok: true,
			name: typeof team?.name === "string" ? team.name : ""
		};
	} catch (error) {
		return {
			ok: false,
			error
		};
	}
}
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
/**
* 分组名校验（M28-4 / §7.3）：trim 后非空、且 ≤60 字符（分组名允许内部空白与重名，
* 不参与 @ 解析）。Host 侧 `readTeamName` 目前只挡空串——60 是配置页的输入约束
* （见 flow-dev-plan §7.3 表格），提交前先在这里挡住，服务端仍会兜底接受/拒绝。
*/
function validateTeamName(name) {
	const text = name.trim();
	if (text === "") return "required";
	return text.length > 60 ? "too-long" : null;
}
/** 身份描述校验（M28-4 / §7.3）：可选字段，只挡超长（200 字符，trim 后计） */
function validateTeamDescription(description) {
	return description.trim().length > 200 ? "too-long" : null;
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
/**
* 表单当前值 → 提交草稿（provider/model/effort 去首尾空白；sort 由调用方解析后传入）。
* 抽成纯函数：提交 payload 的字段集合与 RoleFormValues 一一对应，测试可直测——否则
* 「表单加了字段、提交 payload 忘了带」这类漏字段只能靠渲染测试猜。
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
	return {
		name: initial?.name ?? "",
		description: initial?.description ?? "",
		prompt: initial?.prompt ?? "",
		memberIds: initial === null || initial === void 0 ? [] : teamMemberIds(initial)
	};
}
/**
* 预分组表单值是否被改动（名称 / 描述 / 团队约定 / 成员集合与顺序）。
* 抽成「以初值为基准」的形态：编辑态先 `teamFormValues(initial)` 再比较；复制的预填值
* 本身就是 `TeamFormValues`（由 `teamCopyTarget.initialValues` 产出），可直接当基准。
*/
function isTeamFormValuesDirty(base, values) {
	if (base.name !== values.name || base.description !== values.description) return true;
	if ((base.prompt ?? "").trim() !== (values.prompt ?? "").trim()) return true;
	if (base.memberIds.length !== values.memberIds.length) return true;
	return base.memberIds.some((id, index) => id !== values.memberIds[index]);
}
/** 预分组表单是否被改动（编辑初值 → TeamFormValues 后走 isTeamFormValuesDirty） */
function isTeamFormDirty(initial, values) {
	return isTeamFormValuesDirty(teamFormValues(initial), values);
}
/**
* 预分组表单当前值 → 提交草稿（`roleIds` 有序数组，顺序即成员顺序）。
* 抽成纯函数：提交 payload 的字段集合与 TeamFormValues 一一对应，测试可直测——
* 避免「表单加了字段、提交忘了带」只能靠渲染测试猜。
*/
function teamDraftOf(values) {
	return {
		name: values.name,
		description: values.description,
		prompt: values.prompt.trim(),
		roleIds: [...values.memberIds]
	};
}
/** 选择状态的浅拷贝（变更函数都返回新对象，绝不改入参） */
function cloneSelection(selection) {
	return { memberIds: [...selection.memberIds] };
}
/**
* 加入成员（「添加」按钮的纯逻辑）：空 id / 已在名册 → 原样返回（去重，顺序不变）；
* 否则追加到末尾。
*/
function addTeamMember(selection, roleId) {
	const next = cloneSelection(selection);
	if (roleId === "" || selection.memberIds.includes(roleId)) return next;
	next.memberIds.push(roleId);
	return next;
}
/** 移除成员（「移除」按钮的纯逻辑）：不在名册 → 原样返回。 */
function removeTeamMember(selection, roleId) {
	const next = cloneSelection(selection);
	next.memberIds = next.memberIds.filter((id) => id !== roleId);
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
/**
* 分组名问题 → 三段式前两段文案（key 前缀 `team.nameError.<rule>`）。
* `count` 只给超长分支用（summary 带实测字符数，用户不用自己数列）；空名分支无占位符，
* 但两侧字典都带 `{max}` 的参数位，插值时未出现的占位符原样保留、不报错。
*/
function teamNameIssueText(issue, t, count) {
	return {
		summary: t(`team.nameError.${issue}.summary`, {
			count: count ?? 0,
			max: 60
		}),
		hint: t(`team.nameError.${issue}.hint`, { max: 60 })
	};
}
/** 身份描述超长 → 三段式前两段文案（summary 带实测字符数） */
function teamDescriptionIssueText(count, t) {
	return {
		summary: t("team.descriptionError.tooLong.summary", {
			count,
			max: 200
		}),
		hint: t("team.descriptionError.tooLong.hint", { max: 200 })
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
/** 提示词 / 分支说明上限（与 Host 同值；输入框 maxlength 与校验同口径） */
var FLOW_PROMPT_MAX = 2e3;
/** 默认出口的固定分支键（I5） */
var DEFAULT_BRANCH_KEY = "default";
/**
* 分支键格式（§8.11 / Host 形状层同口径的**客户端镜像**）：
* 字母/数字/下划线/短横线，1–24 字符——它是 `decide` 的参数名，不能带空格与中文。
*/
var BRANCH_KEY_PATTERN = /^[A-Za-z0-9_-]{1,24}$/;
/** 分支键不合法的展示文案（面板即时红字用） */
var BRANCH_KEY_FORMAT_MESSAGE = "分支键只能用字母、数字、下划线或短横线（1–24 字符）";
/** 分支键是否合法（Host 形状层 `BRANCH_KEY` 的镜像，见 flow-dev-plan §8.11） */
function isValidBranchKey(key) {
	return BRANCH_KEY_PATTERN.test(key);
}
/**
* 图深拷贝（§8.14 撤销快照 / connect/delete 的不可变结果都经它）：
* 用 `structuredClone(graph)`——图是纯 JSON 结构，快照与返回值都不与入参共享任何
* roles/position/edges 引用（回滚与「改副本不影响源图」都依赖这一点）。
*/
function cloneGraph(graph) {
	return structuredClone(graph);
}
function cloneEdge(edge) {
	const copy = {
		id: edge.id,
		from: edge.from,
		to: edge.to,
		branchKey: edge.branchKey
	};
	if (edge.label !== void 0) copy.label = edge.label;
	if (edge.description !== void 0) copy.description = edge.description;
	if (edge.isDefault !== void 0) copy.isDefault = edge.isDefault;
	return copy;
}
/** 节点的展示名（标题空 = id；只影响文案） */
function nodeLabel(node) {
	const title = node.title.trim();
	return title === "" ? node.id : title;
}
function nodeById(graph, nodeId) {
	return graph.nodes.find((node) => node.id === nodeId);
}
function outgoingOf(graph, nodeId) {
	return graph.edges.filter((edge) => edge.from === nodeId);
}
/** 图内最小可用 id：`<prefix>_<n>`（确定性；跳过已占用序号） */
function nextId(prefix, usedIds) {
	const used = new Set(usedIds);
	for (let n = 1;; n += 1) {
		const candidate = `${prefix}_${n}`;
		if (!used.has(candidate)) return candidate;
	}
}
/** 新节点 id（导入/新建节点用；确定性，便于测试） */
function nextNodeId(graph) {
	return nextId("n", graph.nodes.map((node) => node.id));
}
/** 新边 id（同上） */
function nextEdgeId(graph) {
	return nextId("e", graph.edges.map((edge) => edge.id));
}
/**
* 拒绝原因 → 展示文案（§10 的 i18n 键；EN 界面不再漏中文）。
* 纯映射，不读 DOM / 时钟；`message` 只作为测试与旧调用方的兜底。
*/
function rejectionText(rejection, t) {
	switch (rejection.reason) {
		case "self-loop": return t("flow.connect.selfLoop");
		case "end-source": return t("flow.connect.endSource");
		case "start-target": return t("flow.connect.startTarget");
		case "start-outlet": return t("flow.connect.startOutlet");
		case "agent-outlet": return t("flow.connect.agentOutlet");
		case "duplicate-branch": return t("flow.edge.branchKeyConflict", { key: rejection.key ?? "" });
		case "too-large": return t("flow.connect.tooLarge");
		case "missing-node": return t("flow.connect.missingNode");
	}
}
/**
* 可连判定（纯函数，顺序执行、首个失败即返回；§8.8 表）：
* 1. `self-loop` 不能连自己；2. `end-source` 结束节点不能有出口；
* 3. `start-target` 开始节点不能有入口；4. `duplicate-branch` 同源分支键唯一；
* 5. `too-large` 节点 ≤40 / 边 ≤80。
* @param branchKey - 可选：为「重命名/显式指定分支键」的场景校验；缺省按自动命名的下一个键。
*/
function canConnect(graph, from, to, branchKey) {
	const fromNode = nodeById(graph, from);
	const toNode = nodeById(graph, to);
	if (fromNode === void 0 || toNode === void 0) return {
		ok: false,
		reason: "missing-node",
		message: "节点不存在（可能已被删除），请刷新后重试"
	};
	if (from === to) return {
		ok: false,
		reason: "self-loop",
		message: "节点不能连到自己"
	};
	if (fromNode.type === "end") return {
		ok: false,
		reason: "end-source",
		message: "结束节点不能有出口"
	};
	if (toNode.type === "start") return {
		ok: false,
		reason: "start-target",
		message: "开始节点不能有入口"
	};
	if (fromNode.type === "start" && outgoingOf(graph, from).length >= 1) return {
		ok: false,
		reason: "start-outlet",
		message: "开始节点只能有 1 条出口"
	};
	if (fromNode.type === "agent" && outgoingOf(graph, from).length >= 1) return {
		ok: false,
		reason: "agent-outlet",
		message: "Agent 节点只能有 1 条出口"
	};
	const proposed = branchKey ?? nextBranchKey(graph, from);
	if (outgoingOf(graph, from).some((edge) => edge.branchKey === proposed)) return {
		ok: false,
		reason: "duplicate-branch",
		key: proposed,
		message: `分支键「${proposed}」在本节点内已存在`
	};
	if (graph.nodes.length > 40 || graph.edges.length >= 80) return {
		ok: false,
		reason: "too-large",
		message: `流程过大（节点 ≤40、边 ≤80）`
	};
	return { ok: true };
}
/**
* 自动分支键（§8.8）：源节点首条出边 = `default`；其后 `pass`、`fail`、`branch-3`…，
* 跳过已占用的键（与默认出口固定键不冲突——`default` 只由首条边占用）。
*/
function nextBranchKey(graph, from) {
	const out = outgoingOf(graph, from);
	if (out.length === 0) return DEFAULT_BRANCH_KEY;
	const used = new Set(out.map((edge) => edge.branchKey));
	if (!used.has("pass")) return "pass";
	if (!used.has("fail")) return "fail";
	for (let n = 3;; n += 1) {
		const candidate = `branch-${n}`;
		if (!used.has(candidate)) return candidate;
	}
}
/**
* 加边（§8.8 / §8.9）：通过 canConnect 后按自动命名建边；源节点此前 0 条出边时新边自动成为
* **默认出口**（`isDefault=true` / `branchKey='default'`），否则 `isDefault=false` + 自动键。
* 返回新图（绝不改入参）；被拒绝时原样返回 rejection（不产生半个历史）。
*/
function connectNodes(graph, from, to) {
	const check = canConnect(graph, from, to);
	if (!check.ok) return check;
	const first = outgoingOf(graph, from).length === 0;
	const edge = {
		id: nextEdgeId(graph),
		from,
		to,
		branchKey: first ? DEFAULT_BRANCH_KEY : nextBranchKey(graph, from),
		isDefault: first
	};
	return {
		ok: true,
		graph: cloneGraph({
			nodes: graph.nodes,
			edges: [...graph.edges, edge]
		}),
		edge
	};
}
/**
* 重连（§8.8「重连只改 to 不新增边」）：只把该边的 `to` 改到新目标；
* 不做分支键/规模校验（边数不变），但目标不能是 start、不能是自己（仍按 §8.8 1–3 判）。
*/
function reconnectEdge(graph, edgeId, to) {
	const edge = graph.edges.find((entry) => entry.id === edgeId);
	if (edge === void 0) return {
		ok: false,
		reason: "missing-node",
		message: "连线不存在（可能已被删除），请刷新后重试"
	};
	const fromNode = nodeById(graph, edge.from);
	const toNode = nodeById(graph, to);
	if (fromNode === void 0 || toNode === void 0) return {
		ok: false,
		reason: "missing-node",
		message: "节点不存在（可能已被删除），请刷新后重试"
	};
	if (edge.from === to) return {
		ok: false,
		reason: "self-loop",
		message: "节点不能连到自己"
	};
	if (fromNode.type === "end") return {
		ok: false,
		reason: "end-source",
		message: "结束节点不能有出口"
	};
	if (toNode.type === "start") return {
		ok: false,
		reason: "start-target",
		message: "开始节点不能有入口"
	};
	const nextEdge = {
		...cloneEdge(edge),
		to
	};
	return {
		ok: true,
		graph: cloneGraph({
			nodes: graph.nodes,
			edges: graph.edges.map((entry) => entry.id === edgeId ? nextEdge : entry)
		}),
		edge: nextEdge
	};
}
/**
* 删边 + 默认出口兜底（§8.9）：删的是默认边且源还有其他出边 → 出边数组第一条改
* `isDefault=true` / `branchKey='default'`，旧 key 保留在 `label`（原本无 label 才写），
* 并给出 toast「已把「X」设为默认出口」。源最后一条出边 → 直接删（校验会报缺出口）。
*/
function deleteEdge(graph, edgeId) {
	const edge = graph.edges.find((entry) => entry.id === edgeId);
	if (edge === void 0) return {
		graph: cloneGraph(graph),
		promoted: null
	};
	const remaining = graph.edges.filter((entry) => entry.id !== edgeId);
	if (edge.isDefault !== true) return {
		graph: cloneGraph({
			nodes: graph.nodes,
			edges: remaining
		}),
		promoted: null
	};
	const siblings = remaining.filter((entry) => entry.from === edge.from);
	if (siblings.length === 0) return {
		graph: cloneGraph({
			nodes: graph.nodes,
			edges: remaining
		}),
		promoted: null
	};
	const promotedEdge = siblings[0];
	const oldKey = promotedEdge.branchKey;
	const label = promotedEdge.label ?? (oldKey === "default" ? "" : oldKey);
	const promoted = {
		...cloneEdge(promotedEdge),
		branchKey: DEFAULT_BRANCH_KEY,
		isDefault: true
	};
	if (label !== "") promoted.label = label;
	else delete promoted.label;
	return {
		graph: cloneGraph({
			nodes: graph.nodes,
			edges: remaining.map((entry) => entry.id === promotedEdge.id ? promoted : entry)
		}),
		promoted: {
			edgeId: promotedEdge.id,
			message: `已把「${label === "" ? promotedEdge.to : label}」设为默认出口`
		}
	};
}
/**
* 设为默认出口（边属性面板，§8.9）：该边 `isDefault=true` / `branchKey='default'`；同源其他边
* `isDefault=false`，原默认边的新键 = 它原来的 `label`（**仅当 label 满足分支键格式**）或
* `fail` / `branch-3`…（同源唯一）。中文 label 直接当键会造出非法 `branchKey`，所以回退。
*/
function setEdgeDefault(graph, edgeId) {
	const target = graph.edges.find((entry) => entry.id === edgeId);
	if (target === void 0) return cloneGraph(graph);
	const siblings = graph.edges.filter((entry) => entry.from === target.from);
	const used = new Set(siblings.filter((entry) => entry.id !== edgeId).map((entry) => entry.branchKey));
	used.delete(DEFAULT_BRANCH_KEY);
	let fallback = 0;
	const demotedKeys = /* @__PURE__ */ new Map();
	for (const sibling of siblings) {
		if (sibling.id === edgeId || sibling.isDefault !== true) continue;
		let key = (sibling.label ?? "").trim();
		if (key === "" || key === "default" || !isValidBranchKey(key) || used.has(key)) key = "";
		while (key === "") {
			const candidate = fallback === 0 ? "fail" : `branch-${fallback + 2}`;
			fallback += 1;
			if (!used.has(candidate) && candidate !== "default") key = candidate;
		}
		used.add(key);
		demotedKeys.set(sibling.id, key);
	}
	return cloneGraph({
		nodes: graph.nodes,
		edges: graph.edges.map((entry) => {
			if (entry.id === edgeId) return {
				...cloneEdge(entry),
				branchKey: DEFAULT_BRANCH_KEY,
				isDefault: true
			};
			const demoted = demotedKeys.get(entry.id);
			if (demoted === void 0) return entry;
			return {
				...cloneEdge(entry),
				branchKey: demoted,
				isDefault: false
			};
		})
	});
}
/**
* 分支键的即时判定（边属性面板的「红框 + 文案」，§8.11）：返回 null = 可提交。
* 判定顺序与 `setEdgeBranchKey` 完全一致（面板与写入不打架）：
* 空值 → 默认边只读 → 占用 `default` → 格式非法 → 同源重复。
*/
function branchKeyIssue(graph, edgeId, branchKey) {
	const target = graph.edges.find((entry) => entry.id === edgeId);
	if (target === void 0) return { code: "missing-edge" };
	const key = branchKey.trim();
	if (key === "") return { code: "empty" };
	if (target.isDefault === true) return key === "default" ? null : { code: "default-fixed" };
	if (key === "default") return { code: "default-fixed" };
	if (!isValidBranchKey(key)) return { code: "format" };
	if (graph.edges.some((entry) => entry.id !== edgeId && entry.from === target.from && entry.branchKey === key)) return {
		code: "duplicate",
		key
	};
	return null;
}
/** 分支键问题 → 中文兜底（`setEdgeBranchKey` 的 message 用；展示层走 `branchKeyIssueText`） */
function branchKeyMessage(issue) {
	switch (issue.code) {
		case "missing-edge": return "连线不存在（可能已被删除），请刷新后重试";
		case "empty": return "分支键不能为空";
		case "default-fixed": return "默认出口的键固定为 default";
		case "format": return BRANCH_KEY_FORMAT_MESSAGE;
		case "duplicate": return `分支键「${issue.key ?? ""}」在本节点内已存在`;
	}
}
/** 分支键问题 → 展示文案（§10 的 i18n 键；面板红框与 toast 共用） */
function branchKeyIssueText(issue, t) {
	switch (issue.code) {
		case "missing-edge": return t("flow.edge.missingEdge");
		case "empty": return t("flow.edge.branchKeyEmpty");
		case "default-fixed": return t("flow.edge.defaultFixed");
		case "format": return t("flow.edge.branchKeyFormat");
		case "duplicate": return t("flow.edge.branchKeyConflict", { key: issue.key ?? "" });
	}
}
/**
* 改分支键（边属性面板，§8.9）：同源唯一；默认出口的键固定为 `default`；非默认边也不能占用
* `default`（否则会与默认出口的不变式冲突）。空键**与格式非法**（`[A-Za-z0-9_-]{1,24}`）都拒绝。
*/
function setEdgeBranchKey(graph, edgeId, branchKey) {
	const issue = branchKeyIssue(graph, edgeId, branchKey);
	if (issue !== null) return {
		ok: false,
		message: branchKeyMessage(issue),
		issue
	};
	const key = branchKey.trim();
	return {
		ok: true,
		graph: cloneGraph({
			nodes: graph.nodes,
			edges: graph.edges.map((entry) => entry.id === edgeId ? {
				...cloneEdge(entry),
				branchKey: key
			} : entry)
		})
	};
}
/**
* 改节点类型（§8.9 / §8.10）：改为 `end` → 删除其所有出边（提示会删 N 条）；
* 其它类型不自动补边（校验会提示缺出口）。同时按 I8/I9 清空不兼容字段：
* 非 agent 清空 `roles`；start/end 清空 `prompt`。
*/
function changeNodeType(graph, nodeId, type) {
	const node = nodeById(graph, nodeId);
	if (node === void 0) return {
		graph: cloneGraph(graph),
		removedEdges: 0
	};
	const removed = type === "end" ? graph.edges.filter((edge) => edge.from === nodeId) : [];
	const nextNode = {
		...node,
		type,
		roles: type === "agent" ? node.roles.map((role) => ({ ...role })) : [],
		prompt: type === "start" || type === "end" ? "" : node.prompt,
		position: {
			x: node.position.x,
			y: node.position.y
		}
	};
	return {
		graph: cloneGraph({
			nodes: graph.nodes.map((entry) => entry.id === nodeId ? nextNode : entry),
			edges: removed.length === 0 ? graph.edges : graph.edges.filter((edge) => edge.from !== nodeId)
		}),
		removedEdges: removed.length
	};
}
var FLOW_ISSUE_STATE_LABEL = {
	"start-count": "开始节点异常",
	"start-inlet": "开始节点有入边",
	"end-outlet": "结束节点有出边",
	"start-outlet": "开始节点出口过多",
	"agent-outlet": "Agent 节点出口过多",
	"no-outlet": "缺少出口",
	"no-inlet": "缺少入口",
	"branch-duplicate": "分支键重复",
	"default-count": "默认出口异常",
	"role-empty": "缺少角色",
	"role-invalid": "角色无效",
	"role-forbidden": "多余角色",
	"max-parallel-invalid": "并发上限非法",
	unreachable: "不可达",
	"dead-end": "无法到达结束节点",
	"too-large": "超出规模",
	"self-loop": "自连",
	"prompt-empty": "缺少提示词",
	"prompt-forbidden": "多余提示词",
	"branch-desc-missing": "缺少分支说明"
};
/**
* 图校验（Client 预检）：与 Host `validateFlowGraph` 同一套规则、同一顺序
* （code 表顺序 → 同 code 内按 `nodes` 顺序；自连/分支键按出边数组顺序）。
* `roleIds` = **启用中**的角色 id 清单（不在清单里的角色引用报 `role-invalid`）。
*/
function validateGraph(graph, roleIds) {
	const nodes = graph.nodes;
	const edges = graph.edges;
	const knownRoles = new Set(roleIds);
	const outgoing = /* @__PURE__ */ new Map();
	const incoming = /* @__PURE__ */ new Map();
	for (const node of nodes) {
		outgoing.set(node.id, []);
		incoming.set(node.id, []);
	}
	for (const edge of edges) {
		outgoing.get(edge.from)?.push(edge);
		incoming.get(edge.to)?.push(edge);
	}
	const outOf = (nodeId) => outgoing.get(nodeId) ?? [];
	const inOf = (nodeId) => incoming.get(nodeId) ?? [];
	const issues = [];
	const push = (code, summary, hint, extra = {}) => {
		const issue = {
			code,
			summary,
			hint
		};
		if (extra.nodeId !== void 0) issue.nodeId = extra.nodeId;
		if (extra.edgeId !== void 0) issue.edgeId = extra.edgeId;
		issues.push(issue);
	};
	const starts = nodes.filter((node) => node.type === "start");
	if (starts.length !== 1) push("start-count", `流程必须有且只有一个开始节点（当前 ${starts.length} 个）`, "删掉多余的开始节点，或把它的类型改成 Agent/判断节点");
	for (const node of nodes) {
		if (node.type !== "start" || inOf(node.id).length === 0) continue;
		push("start-inlet", "开始节点不能有入边", "删掉指向「开始」的连线；分支只能指向 Agent/判断/结束节点", { nodeId: node.id });
	}
	for (const node of nodes) {
		if (node.type !== "end" || outOf(node.id).length === 0) continue;
		push("end-outlet", "结束节点不能有出边", "删掉从「结束」出发的连线", { nodeId: node.id });
	}
	for (const node of nodes) {
		if (node.type !== "start" || outOf(node.id).length <= 1) continue;
		push("start-outlet", `开始节点只能有 1 条出口（当前 ${outOf(node.id).length} 条）`, "删掉多余的连线；要按分支走，请把分支挂到判断节点上", { nodeId: node.id });
	}
	for (const node of nodes) {
		if (node.type !== "agent" || outOf(node.id).length <= 1) continue;
		push("agent-outlet", `Agent 节点只能有 1 条出口（当前 ${outOf(node.id).length} 条）`, "删掉多余的连线；要按条件走分支，请在它后面加一个判断节点，由判断节点分叉", { nodeId: node.id });
	}
	for (const node of nodes) {
		if (node.type === "end" || outOf(node.id).length > 0) continue;
		push("no-outlet", `节点「${nodeLabel(node)}」缺少出口`, "给它加一条出边，并把其中一条设为默认出口", { nodeId: node.id });
	}
	for (const node of nodes) {
		if (node.type === "start" || inOf(node.id).length > 0) continue;
		push("no-inlet", `节点「${nodeLabel(node)}」没有入口`, "从上游节点连一条边进来", { nodeId: node.id });
	}
	for (const node of nodes) {
		const groups = /* @__PURE__ */ new Map();
		for (const edge of outOf(node.id)) {
			const bucket = groups.get(edge.branchKey);
			if (bucket === void 0) groups.set(edge.branchKey, [edge]);
			else bucket.push(edge);
		}
		for (const [branchKey, bucket] of groups) {
			if (bucket.length < 2) continue;
			push("branch-duplicate", `节点「${nodeLabel(node)}」的分支键「${branchKey}」重复（${bucket.length} 条）`, "改成 fail / rework 等唯一键", {
				nodeId: node.id,
				edgeId: bucket[1].id
			});
		}
	}
	for (const node of nodes) {
		if (node.type === "end") continue;
		const defaults = outOf(node.id).filter((edge) => edge.isDefault === true);
		if (defaults.length !== 1) push("default-count", defaults.length === 0 ? `节点「${nodeLabel(node)}」缺少默认出口` : `节点「${nodeLabel(node)}」有 ${defaults.length} 条默认出口`, "把其中一条边的「默认出口」勾上（其余取消）", { nodeId: node.id });
		else if (defaults[0].branchKey !== "default") push("default-count", `节点「${nodeLabel(node)}」的默认出口分支键必须是 default（当前「${defaults[0].branchKey}」）`, "默认出口的键固定为 default，其余分支用 pass / fail / branch-N 等唯一键", {
			nodeId: node.id,
			edgeId: defaults[0].id
		});
	}
	for (const node of nodes) {
		if (node.type !== "agent") continue;
		if (node.roles.length === 0) {
			push("role-empty", `节点「${nodeLabel(node)}」没有绑定角色`, "在右侧属性面板添加角色", { nodeId: node.id });
			continue;
		}
		for (const role of node.roles) {
			if (knownRoles.has(role.roleId)) continue;
			push("role-invalid", `角色「${role.roleId}」不存在或已停用`, "换一个启用的角色", { nodeId: node.id });
		}
	}
	for (const node of nodes) {
		if (node.type === "agent" || node.roles.length === 0) continue;
		push("role-forbidden", `${node.type === "decision" ? "判断节点" : node.type === "start" ? "开始节点" : "结束节点"}不能绑定角色`, node.type === "decision" ? "清空该节点的角色（判断由 Lead 选择分支）" : "清空该节点的角色", { nodeId: node.id });
	}
	for (const node of nodes) {
		if (node.maxParallel === void 0 || typeof node.maxParallel === "number" && Number.isInteger(node.maxParallel) && node.maxParallel >= 1 && node.maxParallel <= 20) continue;
		push("max-parallel-invalid", `节点「${nodeLabel(node)}」的 maxParallel 不合法（收到 ${JSON.stringify(node.maxParallel)}；必须是 1..20 的整数）`, `maxParallel 控制同一节点同时派发的角色数，缺省 2；省略或传 1..20 的整数。`, { nodeId: node.id });
	}
	const reachable = /* @__PURE__ */ new Set();
	const forward = starts.map((node) => node.id);
	while (forward.length > 0) {
		const id = forward.shift();
		if (reachable.has(id)) continue;
		reachable.add(id);
		for (const edge of outOf(id)) forward.push(edge.to);
	}
	for (const node of nodes) {
		if (reachable.has(node.id)) continue;
		push("unreachable", `节点「${nodeLabel(node)}」从开始节点不可达`, "补一条从上游进入的边", { nodeId: node.id });
	}
	const ends = nodes.filter((node) => node.type === "end");
	const reachesEnd = /* @__PURE__ */ new Set();
	const backward = ends.map((node) => node.id);
	while (backward.length > 0) {
		const id = backward.shift();
		if (reachesEnd.has(id)) continue;
		reachesEnd.add(id);
		for (const edge of inOf(id)) backward.push(edge.from);
	}
	for (const node of nodes) {
		if (reachesEnd.has(node.id)) continue;
		push("dead-end", `节点「${nodeLabel(node)}」无法到达结束节点`, "从它连一条边到某个结束节点", { nodeId: node.id });
	}
	if (nodes.length > 40) push("too-large", `流程过大（${nodes.length} 节点 > 40）`, "拆成多个流程任务组");
	if (edges.length > 80) push("too-large", `流程过大（${edges.length} 边 > 80）`, "拆成多个流程任务组");
	for (const node of nodes) for (const edge of outOf(node.id)) {
		if (edge.to !== node.id) continue;
		push("self-loop", `节点「${nodeLabel(node)}」不能连到自己`, "选择其它目标", {
			nodeId: node.id,
			edgeId: edge.id
		});
	}
	for (const node of nodes) if (node.type === "agent" || node.type === "decision") {
		if (node.prompt.trim() === "") push("prompt-empty", `节点「${nodeLabel(node)}」缺少提示词（进入时没有内容注入）`, "在右侧属性面板写清这一步要做什么、产出什么", { nodeId: node.id });
		else if (node.prompt.length > 2e3) push("prompt-empty", `节点「${nodeLabel(node)}」的提示词超长（${node.prompt.length} 字符 > ${FLOW_PROMPT_MAX}）`, "把提示词压缩到上限内；更长的材料放文档或产物文件，在提示词里写路径", { nodeId: node.id });
	} else if (node.prompt !== "") push("prompt-forbidden", node.type === "start" ? "开始节点不需要提示词" : "结束节点不需要提示词", "清空提示词", { nodeId: node.id });
	for (const node of nodes) {
		const out = outOf(node.id);
		if (out.length <= 1) continue;
		for (const edge of out) {
			if (edge.isDefault === true) continue;
			const description = edge.description ?? "";
			if (description.trim() === "") push("branch-desc-missing", `节点「${nodeLabel(node)}」的分支「${edge.branchKey}」缺少说明`, "写一句「什么情况走这条」，Lead 才能判断", {
				nodeId: node.id,
				edgeId: edge.id
			});
			else if (description.length > 200) push("branch-desc-missing", `节点「${nodeLabel(node)}」的分支「${edge.branchKey}」说明超长（${description.length} 字符 > 200）`, "把分支说明压缩成一句话（≤200 字符）", {
				nodeId: node.id,
				edgeId: edge.id
			});
		}
	}
	const counts = /* @__PURE__ */ new Map();
	for (const issue of issues) counts.set(issue.code, (counts.get(issue.code) ?? 0) + 1);
	return issues.map((issue) => ({
		...issue,
		state: `当前 ${nodes.length} 节点 · ${edges.length} 边 · ${FLOW_ISSUE_STATE_LABEL[issue.code]} ${counts.get(issue.code) ?? 0} 处`
	}));
}
/**
* 自动布局（§8.16）：从所有 start 做 BFS 求最短层号；环上未被访问的节点追加到
* `maxDepth+1` 列（同为 nodes 数组顺序）。列内顺序 = `nodes` 数组顺序，坐标
* `x = 40 + depth*260`、`y = 40 + i*110`。**确定性**：同一图两次结果逐字段相同；
* 只改 `position`，节点/边对象其余字段原样（返回新图）。
*/
function autoLayout(graph) {
	const depths = /* @__PURE__ */ new Map();
	const queue = [];
	for (const node of graph.nodes) {
		if (node.type !== "start") continue;
		depths.set(node.id, 0);
		queue.push(node.id);
	}
	while (queue.length > 0) {
		const id = queue.shift();
		const depth = depths.get(id);
		for (const edge of outgoingOf(graph, id)) {
			if (depths.has(edge.to)) continue;
			depths.set(edge.to, depth + 1);
			queue.push(edge.to);
		}
	}
	let maxDepth = 0;
	for (const depth of depths.values()) maxDepth = Math.max(maxDepth, depth);
	const fallbackDepth = depths.size === 0 ? 1 : maxDepth + 1;
	const columns = /* @__PURE__ */ new Map();
	for (const node of graph.nodes) {
		const depth = depths.get(node.id) ?? fallbackDepth;
		const column = columns.get(depth);
		if (column === void 0) columns.set(depth, [node]);
		else column.push(node);
	}
	const positions = /* @__PURE__ */ new Map();
	for (const [depth, column] of columns) column.forEach((node, index) => {
		positions.set(node.id, {
			x: 40 + depth * 260,
			y: 40 + index * 110
		});
	});
	return {
		nodes: graph.nodes.map((node) => {
			const position = positions.get(node.id) ?? node.position;
			return {
				...node,
				roles: node.roles.map((role) => ({ ...role })),
				position: {
					x: position.x,
					y: position.y
				}
			};
		}),
		edges: graph.edges.map((edge) => cloneEdge(edge))
	};
}
function createHistory() {
	return {
		past: [],
		future: []
	};
}
/**
* 压一条历史（§8.14：每次 `applyGraph` 压 `cloneGraph(graph)`；容量 50、超出丢最旧）：
* 新快照入 `past` 尾、清空 `future`（新的编辑分叉后旧 redo 作废）。
*/
function recordHistory(history, current) {
	const past = [...history.past, cloneGraph(current)];
	if (past.length > 50) past.splice(0, past.length - 50);
	return {
		past,
		future: []
	};
}
/** 撤销：把当前图压入 `future`，弹出 `past` 尾作为新当前图；无可撤销 → null */
function undoHistory(history, current) {
	if (history.past.length === 0) return null;
	const past = history.past.slice(0, -1);
	const graph = history.past[history.past.length - 1];
	return {
		history: {
			past,
			future: [...history.future, cloneGraph(current)]
		},
		graph: cloneGraph(graph)
	};
}
/** 重做：与 undo 对称（当前图入 `past` 尾，弹出 `future` 尾）；无可重做 → null */
function redoHistory(history, current) {
	if (history.future.length === 0) return null;
	const future = history.future.slice(0, -1);
	const graph = history.future[history.future.length - 1];
	const past = [...history.past, cloneGraph(current)];
	if (past.length > 50) past.splice(0, past.length - 50);
	return {
		history: {
			past,
			future
		},
		graph: cloneGraph(graph)
	};
}
/** 世界层尺寸（§8.2：world = 0..4000 × 0..3000，节点 position 夹在其中） */
var WORLD_WIDTH = 4e3;
var WORLD_HEIGHT = 3e3;
/** 缩放范围与每档倍率（§8.5：0.1–2.0、×1.1） */
var ZOOM_MIN = .1;
var ZOOM_STEP = 1.1;
function clampZoom(zoom) {
	return Math.min(2, Math.max(ZOOM_MIN, zoom));
}
/** 屏幕坐标 → 世界坐标（容器内坐标，不含页面偏移） */
function screenToWorld(view, screenX, screenY) {
	return {
		x: (screenX - view.x) / view.zoom,
		y: (screenY - view.y) / view.zoom
	};
}
/** 世界坐标 → 屏幕坐标 */
function worldToScreen(view, worldX, worldY) {
	return {
		x: worldX * view.zoom + view.x,
		y: worldY * view.zoom + view.y
	};
}
/**
* 以指针为锚缩放（§8.5）：`pan' = p - (p - pan) * (zoom'/zoom)`。
* @param anchor - 相对画布容器的屏幕坐标（缩放后该点下的世界坐标不变）
*/
function zoomViewportAt(view, nextZoom, anchor) {
	const zoom = clampZoom(nextZoom);
	const ratio = zoom / view.zoom;
	return {
		x: anchor.x - (anchor.x - view.x) * ratio,
		y: anchor.y - (anchor.y - view.y) * ratio,
		zoom
	};
}
/** 节点包围盒（世界坐标） */
function nodeBox(node) {
	return {
		x1: node.position.x,
		y1: node.position.y,
		x2: node.position.x + 168,
		y2: node.position.y + 64
	};
}
/** 按包围盒 + 80px 边距取景（§8.5）；空图 = zoom 1、pan 居中 */
function fitViewport(nodes, size, padding = 80) {
	if (nodes.length === 0) return {
		x: size.width / 2,
		y: size.height / 2,
		zoom: 1
	};
	let minX = Infinity;
	let minY = Infinity;
	let maxX = -Infinity;
	let maxY = -Infinity;
	for (const node of nodes) {
		const box = nodeBox(node);
		minX = Math.min(minX, box.x1);
		minY = Math.min(minY, box.y1);
		maxX = Math.max(maxX, box.x2);
		maxY = Math.max(maxY, box.y2);
	}
	const width = Math.max(1, maxX - minX);
	const height = Math.max(1, maxY - minY);
	const availableWidth = Math.max(1, size.width - padding * 2);
	const availableHeight = Math.max(1, size.height - padding * 2);
	const zoom = clampZoom(Math.min(availableWidth / width, availableHeight / height));
	return {
		x: size.width / 2 - (minX + maxX) / 2 * zoom,
		y: size.height / 2 - (minY + maxY) / 2 * zoom,
		zoom
	};
}
/** 吸附到 8px 网格（§8.7；grid ≤ 0 = 不吸附，Alt 拖拽用） */
function snapValue(value, grid = 8) {
	if (grid <= 0) return Math.round(value);
	return Math.round(value / grid) * grid;
}
/** 节点位置夹在世界层内（§8.7：0..4000 / 0..3000） */
function clampNodePosition(position) {
	return {
		x: Math.min(3832, Math.max(0, position.x)),
		y: Math.min(2936, Math.max(0, position.y))
	};
}
/** 矩形是否与节点包围盒相交（框选：世界坐标矩形 ∩ 节点盒，§8.6） */
function rectHitsNode(rect, node) {
	const box = nodeBox(node);
	const left = Math.min(rect.x1, rect.x2);
	const right = Math.max(rect.x1, rect.x2);
	const top = Math.min(rect.y1, rect.y2);
	const bottom = Math.max(rect.y1, rect.y2);
	return box.x2 >= left && box.x1 <= right && box.y2 >= top && box.y1 <= bottom;
}
/** 框选命中的节点 id（保持 `nodes` 数组顺序，便于测试与撤销稳定） */
function nodesInRect(graph, rect) {
	return graph.nodes.filter((node) => rectHitsNode(rect, node)).map((node) => node.id);
}
/** 世界坐标点落在哪个节点内（键盘连线落点用；落在空白 → null） */
function nodeAtPoint(graph, point) {
	for (const node of graph.nodes) {
		const box = nodeBox(node);
		if (point.x >= box.x1 && point.x <= box.x2 && point.y >= box.y1 && point.y <= box.y2) return node.id;
	}
	return null;
}
/** 边的控制点计算（源 = 右锚点、目标 = 左锚点） */
function edgeGeometry(fromNode, toNode, fromAnchor) {
	const start = fromAnchor ?? nodeOutletAnchor(fromNode);
	const x1 = start.x;
	const y1 = start.y;
	const x2 = toNode.position.x;
	const y2 = toNode.position.y + 32;
	const back = x2 < x1 + 24;
	let c1x;
	let c1y;
	let c2x;
	let c2y;
	if (back) {
		c1x = x1 + 80;
		c1y = y1 + 80;
		c2x = x2 - 80;
		c2y = y2 + 80;
	} else {
		const bend = Math.max(48, (x2 - x1) * .5);
		c1x = x1 + bend;
		c1y = y1;
		c2x = x2 - bend;
		c2y = y2;
	}
	return {
		x1,
		y1,
		c1x,
		c1y,
		c2x,
		c2y,
		x2,
		y2,
		midX: (x1 + 3 * c1x + 3 * c2x + x2) / 8,
		midY: (y1 + 3 * c1y + 3 * c2y + y2) / 8,
		back
	};
}
/** 几何 → SVG path（`d` 属性；3 次贝塞尔） */
function edgePath(geometry) {
	return `M ${geometry.x1} ${geometry.y1} C ${geometry.c1x} ${geometry.c1y} ${geometry.c2x} ${geometry.c2y} ${geometry.x2} ${geometry.y2}`;
}
/** 节点中心的连线锚点（右 = 出口、左 = 入口；重连圆点与连线预览用） */
function nodeOutletAnchor(node) {
	return {
		x: node.position.x + 168,
		y: node.position.y + 32
	};
}
function nodeInletAnchor(node) {
	return {
		x: node.position.x,
		y: node.position.y + 32
	};
}
/** 节点右侧的端口数量 = 出边数 + 1（**判断节点**末尾多一个「＋ 添加出口」端口） */
function outletPortCount(node, outletCount) {
	return outletCount + (node.type === "decision" || (node.type === "start" || node.type === "agent") && outletCount === 0 ? 1 : 0);
}
/**
* 第 `index` 个端口的竖向中心（相对节点顶边）：整排以节点竖直中线为轴对称分布，
* 出边按 `graph.edges` 顺序从上到下，末尾是「添加出口」端口。
*/
function outletPortOffset(index, count) {
	if (count <= 1) return 32;
	return 32 + (index - (count - 1) / 2) * 16;
}
/** 第 `index` 个出口端口（连线起点，世界坐标） */
function nodeOutletPortAnchor(node, index, count) {
	return {
		x: node.position.x + 168,
		y: node.position.y + outletPortOffset(index, count)
	};
}
/** 节点在当前图里的出边（顺序即端口从上到下的顺序） */
function outletEdges(graph, nodeId) {
	return graph.edges.filter((edge) => edge.from === nodeId);
}
/** 全部节点的出边索引（一次 O(E) 建表，画布按节点取端口用） */
function outletEdgesByNode(graph) {
	const map = /* @__PURE__ */ new Map();
	for (const edge of graph.edges) {
		const list = map.get(edge.from);
		if (list === void 0) map.set(edge.from, [edge]);
		else list.push(edge);
	}
	return map;
}
/** 加节点被拒 → 展示文案 */
function addNodeRejectionText(code, t) {
	return code === "too-large" ? t("flow.connect.tooLarge") : t("flow.library.startExists");
}
/**
* 加节点（§8.4）：id = `n_<n>`（图内唯一）、位置吸附 8px 并夹在世界层内；
* `start` 唯一、节点数 ≤40（超限拒绝并提示）。
*/
function addNode(graph, type, title, position) {
	if (graph.nodes.length >= 40) return {
		ok: false,
		code: "too-large",
		message: `流程过大（节点 ≤40、边 ≤80）`
	};
	if (type === "start" && graph.nodes.some((node) => node.type === "start")) return {
		ok: false,
		code: "start-exists",
		message: "已有开始节点"
	};
	const node = {
		id: nextNodeId(graph),
		type,
		title,
		prompt: "",
		roles: [],
		position: clampNodePosition({
			x: snapValue(position.x),
			y: snapValue(position.y)
		})
	};
	return {
		ok: true,
		graph: cloneGraph({
			nodes: [...graph.nodes, node],
			edges: graph.edges
		}),
		node
	};
}
/** 粘贴被拒 → 展示文案（复用既有键，空剪贴板单独一条） */
function pasteRejectionText(code, t) {
	if (code === "empty") return t("flow.menu.pasteEmpty");
	if (code === "too-large") return t("flow.connect.tooLarge");
	return t("flow.library.startExists");
}
/** 复制选中的节点（深拷贝；只带集合内部的边，跨出去的连线不带） */
function copyNodes(graph, nodeIds) {
	const wanted = new Set(nodeIds);
	return {
		nodes: graph.nodes.filter((node) => wanted.has(node.id)).map((node) => structuredClone(node)),
		edges: graph.edges.filter((edge) => wanted.has(edge.from) && wanted.has(edge.to)).map((edge) => structuredClone(edge))
	};
}
/** 图内下一个可用 id（给定已用集合；与 `nextNodeId` 同口径，但可连续分配） */
function takeId(prefix, used) {
	for (let n = 1;; n += 1) {
		const candidate = `${prefix}_${n}`;
		if (!used.has(candidate)) {
			used.add(candidate);
			return candidate;
		}
	}
}
/**
* 粘贴（§8.4 的镜像语义）：整组以 `anchor` 为中心落位（吸附 8px、整组夹在世界层内），
* 节点/边 id 重生成（图内唯一），保留节点内容与分支键/说明/默认标记；跨出去的连线不恢复。
*/
function pasteNodes(graph, clipboard, anchor) {
	if (clipboard.nodes.length === 0) return {
		ok: false,
		code: "empty",
		message: "剪贴板是空的"
	};
	if (graph.nodes.length + clipboard.nodes.length > 40) return {
		ok: false,
		code: "too-large",
		message: `流程过大（节点 ≤40、边 ≤80）`
	};
	if (graph.edges.length + clipboard.edges.length > 80) return {
		ok: false,
		code: "too-large",
		message: `流程过大（节点 ≤40、边 ≤80）`
	};
	if (clipboard.nodes.some((node) => node.type === "start") && graph.nodes.some((node) => node.type === "start")) return {
		ok: false,
		code: "start-exists",
		message: "已有开始节点"
	};
	const minX = Math.min(...clipboard.nodes.map((node) => node.position.x));
	const minY = Math.min(...clipboard.nodes.map((node) => node.position.y));
	const maxX = Math.max(...clipboard.nodes.map((node) => node.position.x)) + 168;
	const maxY = Math.max(...clipboard.nodes.map((node) => node.position.y)) + 64;
	let dx = snapValue(anchor.x - (minX + maxX) / 2);
	let dy = snapValue(anchor.y - (minY + maxY) / 2);
	if (minX + dx < 0) dx = -minX;
	if (minY + dy < 0) dy = -minY;
	if (maxX + dx > 4e3) dx = WORLD_WIDTH - maxX;
	if (maxY + dy > 3e3) dy = WORLD_HEIGHT - maxY;
	const usedNodes = new Set(graph.nodes.map((node) => node.id));
	const usedEdges = new Set(graph.edges.map((edge) => edge.id));
	const nodeIdMap = /* @__PURE__ */ new Map();
	const edges = [];
	const nodes = clipboard.nodes.map((node) => {
		const id = takeId("n", usedNodes);
		nodeIdMap.set(node.id, id);
		return {
			...structuredClone(node),
			id,
			position: clampNodePosition({
				x: node.position.x + dx,
				y: node.position.y + dy
			})
		};
	});
	for (const edge of clipboard.edges) {
		const from = nodeIdMap.get(edge.from);
		const to = nodeIdMap.get(edge.to);
		const id = takeId("e", usedEdges);
		if (from === void 0 || to === void 0) continue;
		edges.push({
			...structuredClone(edge),
			id,
			from,
			to
		});
	}
	return {
		ok: true,
		graph: cloneGraph({
			nodes: [...graph.nodes, ...nodes],
			edges: [...graph.edges, ...edges]
		}),
		nodes
	};
}
/** 改节点字段（浅合并；roles/position 深拷贝，保证与入参不共享引用） */
function patchNode(graph, nodeId, patch) {
	return cloneGraph({
		nodes: graph.nodes.map((node) => node.id === nodeId ? {
			...node,
			...patch
		} : node),
		edges: graph.edges
	});
}
/** 改边字段（分支键 / 默认走专用函数，这里只处理 label / description / to 之外的展示字段） */
function patchEdge(graph, edgeId, patch) {
	return cloneGraph({
		nodes: graph.nodes,
		edges: graph.edges.map((edge) => edge.id === edgeId ? {
			...cloneEdge(edge),
			...patch
		} : edge)
	});
}
/** 批量改节点位置（拖动整组位移；位置一律夹进世界层） */
function moveNodes(graph, positions) {
	return cloneGraph({
		nodes: graph.nodes.map((node) => {
			const position = positions.get(node.id);
			if (position === void 0) return node;
			return {
				...node,
				position: clampNodePosition(position)
			};
		}),
		edges: graph.edges
	});
}
/** 多选/选中对象的存在性过滤（撤销、重做、删除后清空，§8.14）：保持原顺序，剔除已不存在的 id */
function pruneExistingIds(ids, graph) {
	const alive = new Set(graph.nodes.map((node) => node.id));
	return ids.filter((id) => alive.has(id));
}
/** 批量删节点 + 所有相连边（一条历史；返回删掉的边数用于确认文案） */ function deleteNodes(graph, nodeIds) {
	const ids = new Set(nodeIds);
	const removedEdges = graph.edges.filter((edge) => ids.has(edge.from) || ids.has(edge.to)).length;
	return {
		graph: cloneGraph({
			nodes: graph.nodes.filter((node) => !ids.has(node.id)),
			edges: graph.edges.filter((edge) => !ids.has(edge.from) && !ids.has(edge.to))
		}),
		removedEdges
	};
}
/** 节点角色操作：加（去重）/ 删 / 改保留会话（全走不可变图） */
function addNodeRole(graph, nodeId, roleId) {
	const node = nodeById(graph, nodeId);
	if (node === void 0 || node.roles.some((role) => role.roleId === roleId)) return cloneGraph(graph);
	return patchNode(graph, nodeId, { roles: [...node.roles.map((role) => ({ ...role })), {
		roleId,
		keepSession: false
	}] });
}
function removeNodeRole(graph, nodeId, roleId) {
	const node = nodeById(graph, nodeId);
	if (node === void 0) return cloneGraph(graph);
	return patchNode(graph, nodeId, { roles: node.roles.filter((role) => role.roleId !== roleId).map((role) => ({ ...role })) });
}
function setNodeRoleKeepSession(graph, nodeId, roleId, keepSession) {
	const node = nodeById(graph, nodeId);
	if (node === void 0) return cloneGraph(graph);
	return patchNode(graph, nodeId, { roles: node.roles.map((role) => role.roleId === roleId ? {
		...role,
		keepSession
	} : { ...role }) });
}
/** 成员推导（Host `deriveMembersFromGraph` 的客户端镜像，§2.4）：按 nodes 顺序、roles 顺序首次出现去重 */
function deriveRoleIds(graph) {
	const seen = /* @__PURE__ */ new Set();
	const roleIds = [];
	for (const node of graph.nodes) for (const role of node.roles) {
		if (seen.has(role.roleId)) continue;
		seen.add(role.roleId);
		roleIds.push(role.roleId);
	}
	return roleIds;
}
/**
* 图的规范化签名（脏检查用）：只包含影响保存结果的字段，`undefined`/`''` 归一，
* 与对象属性顺序无关——撤销回初始状态后 dirty 必须回到 false。
*/
function graphSignature(graph) {
	return JSON.stringify({
		nodes: graph.nodes.map((node) => [
			node.id,
			node.type,
			node.title,
			node.prompt,
			node.position.x,
			node.position.y,
			node.roles.map((role) => [role.roleId, role.keepSession === true])
		]),
		edges: graph.edges.map((edge) => [
			edge.id,
			edge.from,
			edge.to,
			edge.branchKey,
			edge.label ?? "",
			edge.description ?? "",
			edge.isDefault === true
		])
	});
}
function invalidMarks(issues) {
	const nodes = /* @__PURE__ */ new Set();
	const edges = /* @__PURE__ */ new Set();
	for (const issue of issues) {
		if (issue.nodeId !== void 0) nodes.add(issue.nodeId);
		if (issue.edgeId !== void 0) edges.add(issue.edgeId);
	}
	return {
		nodes,
		edges
	};
}
/**
* 分支说明是否缺失（§8.11 / I10）：多出口节点的**非默认边**必填。
* 返回 null = 合规；否则返回面板要展示的红字（界面直接内联判定，未导出为公共 API）。
*/
//#endregion
//#region
/** 缺省取色：`currentColor` 不是色值字面量，SSR/测试环境没有 document 时也不至于崩 */
var DEFAULT_COLORS = {
	accent: "currentColor",
	error: "currentColor",
	line: "currentColor"
};
/** 边上的问题徽标文案（§3.3：问题边红色描边 + 原因徽标） */
function edgeIssueBadge(issueCodes, t) {
	if (issueCodes.includes("branch-duplicate")) return t("flow.canvas.edgeInvalid.duplicate");
	if (issueCodes.includes("default-count")) return t("flow.canvas.edgeInvalid.defaultMissing");
	if (issueCodes.length > 0) return t("flow.canvas.invalid");
	return null;
}
/** 箭头三角（目标端；方向取最后一段控制线的切线） */
function arrowPoints(x, y, fromX, fromY) {
	const angle = Math.atan2(y - fromY, x - fromX);
	const size = 7;
	const spread = .42;
	return `${x},${y} ${x - size * Math.cos(angle - spread)},${y - size * Math.sin(angle - spread)} ${x - size * Math.cos(angle + spread)},${y - size * Math.sin(angle + spread)}`;
}
/** 边显示文案（§8.11：空 = 显示分支键；默认边显示「默认」徽标） */
function edgeLabelText(edge, t) {
	const label = (edge.label ?? "").trim();
	if (label !== "") return label;
	if (edge.isDefault === true) return t("flow.edge.defaultBadge");
	return edge.branchKey;
}
/** 两个世界坐标之间的虚线预览（新连线/重连共用；不参与默认边判定） */
function previewPath(from, to) {
	const bend = Math.max(48, (to.x - from.x) * .5);
	return edgePath({
		x1: from.x,
		y1: from.y,
		c1x: from.x + bend,
		c1y: from.y,
		c2x: to.x - bend,
		c2y: to.y,
		x2: to.x,
		y2: to.y,
		midX: 0,
		midY: 0,
		back: false
	});
}
/** 右键菜单的四类节点（二级菜单项） */
var CONTEXT_ADD_TYPES = [
	"start",
	"agent",
	"decision",
	"end"
];
/**
* 右键菜单（v1.14.4）：删除 / 复制 / 粘贴 / 添加节点（二级菜单）。
* 纯展示：可点与置灰全部由 props 决定；二级菜单的开合由容器持有（`submenuOpen`）。
*/
function FlowContextMenuView(props) {
	const { t, menu } = props;
	return /* @__PURE__ */ react.createElement("div", {
		className: "ta-flow-context",
		role: "menu",
		"aria-label": t("flow.menu.label"),
		style: {
			left: menu.screen.x,
			top: menu.screen.y
		},
		onPointerDown: (event) => event.stopPropagation(),
		onContextMenu: (event) => {
			event.preventDefault();
			event.stopPropagation();
		}
	}, /* @__PURE__ */ react.createElement("button", {
		type: "button",
		role: "menuitem",
		className: "ta-flow-context-item",
		"data-danger": "true",
		disabled: !props.canDelete,
		onClick: props.onDelete
	}, t("flow.menu.delete")), /* @__PURE__ */ react.createElement("button", {
		type: "button",
		role: "menuitem",
		className: "ta-flow-context-item",
		disabled: !props.canCopy,
		onClick: props.onCopy
	}, t("flow.menu.copy"), props.canCopy && props.selectedCount > 1 && /* @__PURE__ */ react.createElement("span", { className: "ta-flow-context-count" }, props.selectedCount)), /* @__PURE__ */ react.createElement("button", {
		type: "button",
		role: "menuitem",
		className: "ta-flow-context-item",
		disabled: !props.canPaste,
		title: props.canPaste ? "" : t("flow.menu.pasteEmpty"),
		onClick: props.onPaste
	}, t("flow.menu.paste")), /* @__PURE__ */ react.createElement("div", {
		className: "ta-flow-context-sep",
		role: "separator"
	}), /* @__PURE__ */ react.createElement("div", { className: "ta-flow-context-group" }, /* @__PURE__ */ react.createElement("button", {
		type: "button",
		role: "menuitem",
		"aria-haspopup": "menu",
		"aria-expanded": props.submenuOpen,
		"data-open": props.submenuOpen,
		className: "ta-flow-context-item",
		disabled: !props.canAdd,
		onMouseEnter: () => props.onSubmenuOpen?.(true),
		onFocus: () => props.onSubmenuOpen?.(true),
		onClick: () => props.onSubmenuOpen?.(!props.submenuOpen)
	}, t("flow.menu.add"), /* @__PURE__ */ react.createElement("span", {
		className: "ta-flow-context-arrow",
		"aria-hidden": "true"
	}, "▸")), props.submenuOpen && props.canAdd && /* @__PURE__ */ react.createElement("div", {
		className: "ta-flow-context-sub",
		role: "menu",
		"aria-label": t("flow.menu.add")
	}, CONTEXT_ADD_TYPES.map((type) => {
		const disabled = type === "start" && props.startExists;
		return /* @__PURE__ */ react.createElement("button", {
			key: type,
			type: "button",
			role: "menuitem",
			className: "ta-flow-context-item",
			"data-type": type,
			disabled,
			title: disabled ? t("flow.library.startExists") : "",
			onClick: () => props.onAddNode?.(type)
		}, t(`flow.library.${type}`));
	}))));
}
/**
* 纯展示画布：`screen = world * zoom + pan` 由 world 层的 transform 表达；
* 世界层内按 z 序依次是 svg 边 → 边文案/连线预览 → 节点 → 框选 → 重连圆点。
* 所有交互回调都是可选的（渲染测试只关心标记结构时不必提供）。
*/
function FlowCanvasView(props) {
	const { t, graph, selection, multi, connect, marquee, view } = props;
	const colors = props.colors ?? DEFAULT_COLORS;
	const invalidNodes = react.useMemo(() => new Set(props.invalidNodes ?? []), [props.invalidNodes]);
	const invalidEdges = react.useMemo(() => new Set(props.invalidEdges ?? []), [props.invalidEdges]);
	const nodeById = new Map(graph.nodes.map((node) => [node.id, node]));
	const multiSet = new Set(multi);
	const roleName = props.roleName ?? ((roleId) => roleId);
	const outletsByNode = outletEdgesByNode(graph);
	const outletsOf = (nodeId) => outletsByNode.get(nodeId) ?? [];
	const connectNode = connect === null ? void 0 : nodeById.get(connect.from);
	const connectEdge = connect !== null && connect.fromEdge !== null ? graph.edges.find((edge) => edge.id === connect.fromEdge) : void 0;
	const previewSource = connectEdge === void 0 ? connectNode : nodeById.get(connectEdge.from);
	const previewSourceOutlets = previewSource === void 0 ? [] : outletsOf(previewSource.id);
	const previewPortCount = previewSource === void 0 ? 1 : outletPortCount(previewSource, previewSourceOutlets.length);
	const previewPortIndex = (() => {
		if (connect === null || connect.fromEdge === null) return previewSourceOutlets.length;
		const index = previewSourceOutlets.findIndex((edge) => edge.id === connect.fromEdge);
		return index < 0 ? previewSourceOutlets.length : index;
	})();
	const previewStart = connect === null || previewSource === void 0 ? null : nodeOutletPortAnchor(previewSource, previewPortIndex, previewPortCount);
	const previewTarget = connect === null || connect.target === null ? void 0 : nodeById.get(connect.target);
	const previewEnd = connect === null ? null : previewTarget === void 0 ? connect.cursor : nodeInletAnchor(previewTarget);
	const nodeMeta = (node) => {
		if (node.type === "agent") {
			if (node.roles.length === 0) return t("flow.node.noRoleMeta");
			const names = node.roles.map((role) => roleName(role.roleId)).join("、");
			return t("flow.node.agentMeta", {
				count: node.roles.length,
				names
			});
		}
		if (node.type === "decision") return t("flow.node.decisionMeta");
		return "";
	};
	const dropBadge = connect !== null && connect.drop !== null && connect.target !== null ? connect.drop === "ok" ? t("flow.connect.dropOk") : t("flow.connect.dropBad", { reason: connect.reason ?? "" }) : null;
	return /* @__PURE__ */ react.createElement("div", {
		className: "ta-flow-canvas",
		ref: props.rootRef,
		role: "application",
		tabIndex: 0,
		"aria-label": t("flow.canvas.label", {
			nodes: graph.nodes.length,
			edges: graph.edges.length
		}),
		"data-space": props.spacePan === true,
		"data-connected": connect !== null,
		"data-theme-bump": props.themeBump ?? 0,
		onPointerDown: props.onBackgroundPointerDown,
		onPointerMove: props.onPointerMove,
		onPointerUp: props.onPointerUp,
		onPointerCancel: props.onPointerCancel,
		onDoubleClick: props.onBackgroundDoubleClick,
		onDragOver: props.onDragOver,
		onDrop: props.onDrop,
		onContextMenu: (event) => {
			if (connect !== null) {
				event.preventDefault();
				props.onConnectCancel?.();
				return;
			}
			if (props.onContextMenu === void 0) return;
			event.preventDefault();
			const rect = event.currentTarget.getBoundingClientRect();
			const screen = {
				x: event.clientX - rect.left,
				y: event.clientY - rect.top
			};
			const element = event.target;
			const nodeEl = element?.closest?.(".ta-flow-node") ?? null;
			const edgeEl = element?.closest?.("[data-edge-hit], [data-edge-label]") ?? null;
			const target = nodeEl !== null ? {
				kind: "node",
				id: nodeEl.getAttribute("data-node-id")
			} : edgeEl !== null ? {
				kind: "edge",
				id: edgeEl.getAttribute("data-edge-hit") ?? edgeEl.getAttribute("data-edge-label")
			} : {
				kind: "canvas",
				id: null
			};
			props.onContextMenu({
				screen,
				world: screenToWorld(props.view, screen.x, screen.y),
				target
			});
		}
	}, /* @__PURE__ */ react.createElement("div", {
		className: "ta-flow-world",
		style: { transform: `translate(${Math.round(view.x)}px, ${Math.round(view.y)}px) scale(${view.zoom})` }
	}, /* @__PURE__ */ react.createElement("svg", {
		className: "ta-flow-edges",
		width: WORLD_WIDTH,
		height: WORLD_HEIGHT,
		"aria-hidden": "true",
		focusable: "false"
	}, graph.edges.map((edge) => {
		const fromNode = nodeById.get(edge.from);
		const toNode = nodeById.get(edge.to);
		if (fromNode === void 0 || toNode === void 0) return null;
		const siblings = outletsOf(edge.from);
		const geometry = edgeGeometry(fromNode, toNode, nodeOutletPortAnchor(fromNode, Math.max(0, siblings.findIndex((entry) => entry.id === edge.id)), outletPortCount(fromNode, siblings.length)));
		const selected = selection !== null && selection.kind === "edge" && selection.id === edge.id;
		const invalid = invalidEdges.has(edge.id);
		const stroke = invalid ? colors.error : selected || edge.isDefault === true ? colors.accent : colors.line;
		return /* @__PURE__ */ react.createElement("g", {
			key: edge.id,
			"data-edge-id": edge.id,
			"data-default": edge.isDefault === true,
			"data-selected": selected,
			"data-invalid": invalid
		}, /* @__PURE__ */ react.createElement("path", {
			className: "ta-flow-edge",
			d: edgePath(geometry),
			fill: "none",
			stroke,
			strokeWidth: selected ? 3 : 2,
			strokeLinecap: "round",
			strokeDasharray: edge.isDefault === true ? "7 5" : void 0,
			vectorEffect: "non-scaling-stroke"
		}), /* @__PURE__ */ react.createElement("polygon", {
			points: arrowPoints(geometry.x2, geometry.y2, geometry.c2x, geometry.c2y),
			fill: stroke
		}), /* @__PURE__ */ react.createElement("path", {
			className: "ta-flow-edge-hit",
			"data-edge-hit": edge.id,
			d: edgePath(geometry),
			fill: "none",
			stroke: "transparent",
			strokeWidth: 12,
			vectorEffect: "non-scaling-stroke",
			onPointerDown: (event) => props.onEdgePointerDown?.(edge.id, event),
			onDoubleClick: () => props.onEdgeDoubleClick?.(edge.id)
		}));
	}), connect !== null && previewStart !== null && previewEnd !== null && /* @__PURE__ */ react.createElement("g", {
		className: "ta-flow-preview",
		"data-drop": connect.drop ?? "none"
	}, /* @__PURE__ */ react.createElement("path", {
		d: previewPath(previewStart, previewEnd),
		fill: "none",
		stroke: connect.drop === "bad" ? colors.error : colors.accent,
		strokeWidth: 2,
		strokeDasharray: "6 5"
	}), /* @__PURE__ */ react.createElement("circle", {
		cx: previewEnd.x,
		cy: previewEnd.y,
		r: 5,
		fill: connect.drop === "bad" ? colors.error : colors.accent
	}))), graph.edges.map((edge) => {
		const fromNode = nodeById.get(edge.from);
		const toNode = nodeById.get(edge.to);
		if (fromNode === void 0 || toNode === void 0) return null;
		const geometry = edgeGeometry(fromNode, toNode);
		const selected = selection !== null && selection.kind === "edge" && selection.id === edge.id;
		const invalid = invalidEdges.has(edge.id);
		const editing = props.editingEdge === edge.id;
		const badge = invalid ? edgeIssueBadge(props.edgeIssues?.[edge.id] ?? [], t) : null;
		return /* @__PURE__ */ react.createElement(react.Fragment, { key: edge.id }, editing ? /* @__PURE__ */ react.createElement("input", {
			className: "ta-flow-edge-input",
			style: {
				left: geometry.midX,
				top: geometry.midY
			},
			defaultValue: props.editingLabel ?? edge.label ?? "",
			"aria-label": t("flow.edge.label"),
			autoFocus: true,
			onChange: (event) => props.onInlineLabelChange?.(event.target.value),
			onKeyDown: (event) => {
				if (event.key === "Enter") {
					event.preventDefault();
					props.onInlineLabelCommit?.();
				} else if (event.key === "Escape") {
					event.preventDefault();
					props.onInlineLabelCancel?.();
				}
			},
			onBlur: () => props.onInlineLabelCommit?.()
		}) : /* @__PURE__ */ react.createElement("span", {
			className: "ta-flow-edge-label",
			"data-default": edge.isDefault === true,
			"data-selected": selected,
			"data-invalid": invalid,
			"data-edge-label": edge.id,
			style: {
				left: geometry.midX,
				top: geometry.midY
			},
			title: edgeLabelText(edge, t),
			onPointerDown: (event) => props.onEdgePointerDown?.(edge.id, event)
		}, edgeLabelText(edge, t), edge.isDefault === true && (edge.label ?? "").trim() !== "" && /* @__PURE__ */ react.createElement("span", { className: "ta-flow-edge-default" }, t("flow.edge.defaultBadge")), badge !== null && /* @__PURE__ */ react.createElement("span", { className: "ta-flow-edge-flag" }, badge)), selected && /* @__PURE__ */ react.createElement("button", {
			type: "button",
			className: "ta-flow-edge-handle",
			"data-end": "to",
			style: {
				left: geometry.x2 - 6,
				top: geometry.y2 - 6
			},
			"aria-label": t("flow.edge.reconnect"),
			title: t("flow.edge.reconnect"),
			tabIndex: -1,
			onPointerDown: (event) => props.onEdgeHandlePointerDown?.(edge.id, event)
		}));
	}), graph.nodes.map((node) => {
		const selected = selection !== null && selection.kind === "node" && selection.id === node.id;
		const isSource = connect !== null && connect.from === node.id;
		const isDropTarget = connect !== null && connect.target === node.id;
		const outlets = outletsOf(node.id);
		const portCount = outletPortCount(node, outlets.length);
		const ports = [...outlets.map((edge) => ({ edge })), ...portCount > outlets.length ? [{ edge: null }] : []];
		return /* @__PURE__ */ react.createElement("div", {
			key: node.id,
			className: "ta-flow-node",
			"data-node-id": node.id,
			"data-kind": node.type,
			"data-selected": selected,
			"data-multi": multiSet.has(node.id),
			"data-invalid": invalidNodes.has(node.id),
			"data-src": isSource,
			"data-drop": isDropTarget ? connect.drop ?? void 0 : void 0,
			role: "button",
			tabIndex: 0,
			"aria-label": t("flow.canvas.nodeLabel", {
				title: nodeLabel(node),
				type: t(`flow.node.type.${node.type}`),
				count: node.roles.length
			}),
			style: {
				left: node.position.x,
				top: node.position.y,
				width: 168,
				height: 64
			},
			onPointerDown: (event) => props.onNodePointerDown?.(node.id, event),
			onKeyDown: (event) => props.onNodeKeyDown?.(node.id, event)
		}, /* @__PURE__ */ react.createElement("span", { className: "ta-flow-node-head" }, /* @__PURE__ */ react.createElement("span", { className: "ta-flow-node-title" }, nodeLabel(node)), t(`flow.node.type.${node.type}`) !== nodeLabel(node) && /* @__PURE__ */ react.createElement("span", { className: "ta-flow-node-type" }, t(`flow.node.type.${node.type}`))), nodeMeta(node) !== "" && /* @__PURE__ */ react.createElement("span", { className: "ta-flow-node-meta" }, nodeMeta(node)), invalidNodes.has(node.id) && /* @__PURE__ */ react.createElement("span", {
			className: "ta-flow-node-flag",
			"aria-hidden": "true"
		}, "!"), ports.map((port, index) => {
			const offset = outletPortOffset(index, portCount);
			const target = port.edge === null ? void 0 : nodeById.get(port.edge.to);
			const portTitle = port.edge === null ? t("flow.node.addOutlet") : t("flow.port.outletTitle", {
				key: port.edge.branchKey,
				target: target === void 0 ? "" : nodeLabel(target)
			});
			return /* @__PURE__ */ react.createElement(react.Fragment, { key: port.edge === null ? "add" : port.edge.id }, /* @__PURE__ */ react.createElement("button", {
				type: "button",
				className: "ta-flow-anchor",
				"data-side": "out",
				"data-port": port.edge === null ? "add" : "outlet",
				"data-branch": port.edge === null ? void 0 : port.edge.branchKey,
				"data-edge-id": port.edge === null ? void 0 : port.edge.id,
				"aria-label": portTitle,
				title: portTitle,
				tabIndex: -1,
				style: { top: offset },
				onPointerDown: (event) => props.onAnchorPointerDown?.(node.id, { edgeId: port.edge?.id ?? null }, event)
			}), port.edge !== null && /* @__PURE__ */ react.createElement("span", {
				className: "ta-flow-port-label",
				"aria-hidden": "true",
				style: { top: offset }
			}, port.edge.label ?? port.edge.branchKey));
		}), isDropTarget && connect.drop !== null && /* @__PURE__ */ react.createElement("span", { className: "ta-flow-drop" }, dropBadge));
	}), marquee !== null && /* @__PURE__ */ react.createElement("div", {
		className: "ta-flow-marquee",
		"data-active": "true",
		style: {
			left: Math.min(marquee.x1, marquee.x2),
			top: Math.min(marquee.y1, marquee.y2),
			width: Math.abs(marquee.x2 - marquee.x1),
			height: Math.abs(marquee.y2 - marquee.y1)
		}
	})), graph.nodes.length === 0 && /* @__PURE__ */ react.createElement("p", { className: "ta-flow-empty" }, t("flow.editor.empty")), /* @__PURE__ */ react.createElement("div", {
		className: "ta-flow-legend",
		"aria-hidden": "true"
	}, /* @__PURE__ */ react.createElement("span", { className: "ta-flow-legend-item" }, /* @__PURE__ */ react.createElement("span", {
		className: "ta-flow-legend-line",
		"data-kind": "branch"
	}), t("flow.canvas.legend.branch")), /* @__PURE__ */ react.createElement("span", { className: "ta-flow-legend-item" }, /* @__PURE__ */ react.createElement("span", {
		className: "ta-flow-legend-line",
		"data-kind": "default"
	}), t("flow.canvas.legend.default")), /* @__PURE__ */ react.createElement("span", { className: "ta-flow-legend-item" }, /* @__PURE__ */ react.createElement("span", {
		className: "ta-flow-legend-line",
		"data-kind": "invalid"
	}), t("flow.canvas.legend.invalid")), /* @__PURE__ */ react.createElement("span", { className: "ta-flow-legend-hint" }, t("flow.connect.legend"))), connect !== null && /* @__PURE__ */ react.createElement("div", {
		className: "ta-flow-canvas-hint",
		role: "status"
	}, connect.fromEdge !== null ? t("flow.connect.reconnecting") : t("flow.connect.armed")), props.addMenu !== null && props.addMenu !== void 0 && /* @__PURE__ */ react.createElement("div", {
		className: "ta-flow-addmenu",
		style: {
			left: props.addMenu.x,
			top: props.addMenu.y
		},
		role: "menu"
	}, /* @__PURE__ */ react.createElement("p", { className: "ta-flow-addmenu-title" }, t("flow.editor.library")), FLOW_LIBRARY_TYPES.map((type) => {
		const disabled = type === "start" && graph.nodes.some((node) => node.type === "start");
		return /* @__PURE__ */ react.createElement("button", {
			key: type,
			type: "button",
			role: "menuitem",
			className: "ta-flow-addmenu-item",
			disabled,
			title: disabled ? t("flow.library.startExists") : "",
			onClick: () => props.onAddMenuPick?.(type)
		}, t(`flow.library.${type}`));
	})), props.contextMenu !== null && props.contextMenu !== void 0 && /* @__PURE__ */ react.createElement(FlowContextMenuView, {
		t,
		menu: props.contextMenu,
		selectedCount: multi.length,
		canDelete: props.contextMenu.target.kind !== "canvas",
		canCopy: props.contextMenu.target.kind === "node",
		canPaste: props.clipboardReady === true,
		canAdd: props.nodeLimitReached !== true,
		startExists: graph.nodes.some((node) => node.type === "start"),
		submenuOpen: props.contextMenuSubOpen === true,
		onSubmenuOpen: props.onContextMenuSubOpen,
		onDelete: props.onContextMenuDelete,
		onCopy: props.onContextMenuCopy,
		onPaste: props.onContextMenuPaste,
		onAddNode: props.onContextMenuAddNode
	}));
}
/** 节点类型数据（HTML5 drag 的 dataTransfer 里是字符串，落点前先验一次） */
var FLOW_NODE_TYPE_VALUES = [
	"start",
	"agent",
	"decision",
	"end"
];
function isFlowNodeType(value) {
	return FLOW_NODE_TYPE_VALUES.includes(value);
}
/** 命中的 `.ta-flow-node`（`elementFromPoint` 最近节点；连线落点判定用） */
function nodeIdFromPoint(clientX, clientY) {
	if (typeof document === "undefined" || typeof document.elementFromPoint !== "function") return null;
	const element = document.elementFromPoint(clientX, clientY);
	if (element === null) return null;
	const node = element.closest?.(".ta-flow-node");
	if (node === null || node === void 0) return null;
	const id = node.getAttribute("data-node-id");
	return id === null || id === "" ? null : id;
}
/** 指针按下时该不该进平移模式（R5 可测纯函数：空格按住 / 中键 → pan，其余 → default） */
function pointerPanMode(input) {
	return input.spacePan || input.button === 1 ? "pan" : "default";
}
/** 当前主题下的画布取色（§11.4：只有 SVG 需要；节点 DOM 走 CSS token） */
function readFlowCanvasColors() {
	if (typeof document === "undefined" || typeof getComputedStyle !== "function") return DEFAULT_COLORS;
	const style = getComputedStyle(document.body);
	const read = (name, fallback) => {
		const value = style.getPropertyValue(name).trim();
		return value === "" ? fallback : value;
	};
	return {
		accent: read("--dsw-alias-state-business-primary", DEFAULT_COLORS.accent),
		error: read("--dsw-alias-state-error-primary", DEFAULT_COLORS.error),
		line: read("--dsw-alias-border-l3", DEFAULT_COLORS.line)
	};
}
/**
* 交互容器：指针捕获 / rAF 节流 / 滚轮缩放 / 空格平移 / 连线落点 / 主题换色。
* 画布内部不做图运算——位移与选中都经由 props 回给编辑器，编辑器再走 `flow-logic` 的纯函数。
*/
function FlowCanvas(props) {
	const rootRef = react.useRef(null);
	const pointerRef = react.useRef(null);
	const [spacePan, setSpacePan] = react.useState(false);
	/** 主题代次：`MutationObserver` 监听到 body[data-ds-dark-theme] 变化就 +1，重取 SVG 真值并重绘 */
	const [themeBump, setThemeBump] = react.useState(0);
	const colors = react.useMemo(() => readFlowCanvasColors(), [themeBump]);
	const latest = react.useRef(props);
	react.useEffect(() => {
		latest.current = props;
	});
	react.useEffect(() => {
		setThemeBump((value) => value + 1);
		if (typeof MutationObserver === "undefined" || typeof document === "undefined") return void 0;
		const observer = new MutationObserver(() => setThemeBump((value) => value + 1));
		observer.observe(document.body, {
			attributes: true,
			attributeFilter: ["data-ds-dark-theme"]
		});
		return () => observer.disconnect();
	}, []);
	react.useEffect(() => {
		const element = rootRef.current;
		if (element === null) return void 0;
		const onWheel = (event) => {
			event.preventDefault();
			const rect = element.getBoundingClientRect();
			const anchor = {
				x: event.clientX - rect.left,
				y: event.clientY - rect.top
			};
			latest.current.onZoom(event.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP, anchor);
		};
		element.addEventListener("wheel", onWheel, { passive: false });
		return () => element.removeEventListener("wheel", onWheel);
	}, []);
	react.useEffect(() => {
		const isTyping = (target) => {
			if (target === null || !(target instanceof HTMLElement)) return false;
			const tag = target.tagName;
			return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
		};
		const down = (event) => {
			if (event.code !== "Space" || event.repeat || isTyping(event.target)) return;
			event.preventDefault();
			setSpacePan(true);
		};
		const up = (event) => {
			if (event.code !== "Space") return;
			setSpacePan(false);
		};
		window.addEventListener("keydown", down);
		window.addEventListener("keyup", up);
		return () => {
			window.removeEventListener("keydown", down);
			window.removeEventListener("keyup", up);
		};
	}, []);
	const localPoint = (event) => {
		const element = rootRef.current;
		if (element === null) return {
			x: 0,
			y: 0
		};
		const rect = element.getBoundingClientRect();
		return {
			x: event.clientX - rect.left,
			y: event.clientY - rect.top
		};
	};
	const capture = (event) => {
		const element = rootRef.current;
		if (element === null) return;
		try {
			element.setPointerCapture(event.pointerId);
		} catch {}
	};
	const begin = (mode, event, nodeId = null) => {
		const local = localPoint(event);
		pointerRef.current = {
			mode,
			pointerId: event.pointerId,
			startX: local.x,
			startY: local.y,
			lastX: local.x,
			lastY: local.y,
			worldStart: screenToWorld(props.view, local.x, local.y),
			nodeId,
			moved: false,
			far: false,
			frame: null,
			pendingDx: 0,
			pendingDy: 0,
			snap: !event.altKey
		};
		capture(event);
	};
	/** rAF 节流的拖动上报（§8.20：每帧最多一次 setState） */
	const queueDrag = (pointer, dx, dy) => {
		pointer.pendingDx = dx;
		pointer.pendingDy = dy;
		if (pointer.frame !== null) return;
		const flush = () => {
			pointer.frame = null;
			if (pointerRef.current !== pointer || pointer.mode !== "node") return;
			latest.current.onDragNodes(pointer.pendingDx, pointer.pendingDy, pointer.snap);
		};
		pointer.frame = typeof requestAnimationFrame === "function" ? requestAnimationFrame(flush) : (flush(), null);
	};
	const onPointerDown = (event) => {
		if (event.button === 1 || spacePan) {
			event.preventDefault();
			begin("pan", event);
			return;
		}
		if (event.button !== 0) return;
		const onObject = event.target?.closest?.(".ta-flow-node, .ta-flow-edge-hit, .ta-flow-edge-label, .ta-flow-edge-input, .ta-flow-anchor, .ta-flow-edge-handle, .ta-flow-addmenu");
		if (onObject !== null && onObject !== void 0) return;
		props.onSelectBackground();
		begin("marquee", event);
	};
	/** 空格/中键优先：节点、边、锚点上的按下也要能平移（P2-2，否则 stopPropagation 吞掉） */
	const panIfSpace = (event) => {
		if (pointerPanMode({
			spacePan,
			button: event.button
		}) !== "pan") return false;
		event.preventDefault();
		event.stopPropagation();
		begin("pan", event);
		return true;
	};
	const onNodePointerDown = (nodeId, event) => {
		if (panIfSpace(event)) return;
		if (event.button !== 0) return;
		const target = event.target;
		if (target !== null && target.closest(".ta-flow-anchor") !== null) return;
		event.stopPropagation();
		const flushed = props.onSelectNode(nodeId);
		props.onBeginNodeDrag(nodeId, flushed);
		begin("node", event, nodeId);
	};
	const onAnchorPointerDown = (nodeId, port, event) => {
		if (panIfSpace(event)) return;
		if (event.button !== 0) return;
		event.preventDefault();
		event.stopPropagation();
		props.onConnectStart(nodeId, port);
		begin("connect", event, nodeId);
	};
	const onEdgePointerDown = (edgeId, event) => {
		if (panIfSpace(event)) return;
		if (event.button !== 0) return;
		event.stopPropagation();
		props.onSelectEdge(edgeId);
	};
	const onEdgeHandlePointerDown = (edgeId, event) => {
		if (panIfSpace(event)) return;
		if (event.button !== 0) return;
		event.preventDefault();
		event.stopPropagation();
		props.onEdgeHandleDown(edgeId);
		begin("connect", event);
	};
	const onPointerMove = (event) => {
		const pointer = pointerRef.current;
		const local = localPoint(event);
		if (pointer === null) {
			if (props.connect !== null) props.onConnectMove(screenToWorld(props.view, local.x, local.y), nodeIdFromPoint(event.clientX, event.clientY));
			return;
		}
		const dx = local.x - pointer.startX;
		const dy = local.y - pointer.startY;
		const distance = Math.hypot(dx, dy);
		if (distance >= 1) pointer.moved = true;
		if (distance >= 4) pointer.far = true;
		if (pointer.mode === "pan") props.onPan(local.x - pointer.lastX, local.y - pointer.lastY);
		else if (pointer.mode === "node") queueDrag(pointer, dx / props.view.zoom, dy / props.view.zoom);
		else if (pointer.mode === "marquee" && pointer.far) {
			const world = screenToWorld(props.view, local.x, local.y);
			props.onMarqueeChange({
				x1: pointer.worldStart.x,
				y1: pointer.worldStart.y,
				x2: world.x,
				y2: world.y
			});
		} else if (pointer.mode === "connect") props.onConnectMove(screenToWorld(props.view, local.x, local.y), nodeIdFromPoint(event.clientX, event.clientY));
		pointer.lastX = local.x;
		pointer.lastY = local.y;
	};
	const finish = (event, cancelled) => {
		const pointer = pointerRef.current;
		if (pointer === null) return;
		pointerRef.current = null;
		if (pointer.frame !== null && typeof cancelAnimationFrame === "function") cancelAnimationFrame(pointer.frame);
		const element = rootRef.current;
		if (element !== null && typeof element.hasPointerCapture === "function" && element.hasPointerCapture(pointer.pointerId)) element.releasePointerCapture(pointer.pointerId);
		if (pointer.mode === "node") props.onEndNodeDrag(pointer.moved && !cancelled);
		else if (pointer.mode === "marquee") {
			const local = localPoint(event);
			const world = screenToWorld(props.view, local.x, local.y);
			const rect = {
				x1: pointer.worldStart.x,
				y1: pointer.worldStart.y,
				x2: world.x,
				y2: world.y
			};
			props.onMarqueeChange(null);
			if (!cancelled && pointer.far) props.onMarqueeEnd(rect);
		} else if (pointer.mode === "connect") {
			if (cancelled) props.onConnectCancel();
			else props.onConnectDrop(nodeIdFromPoint(event.clientX, event.clientY));
		}
	};
	const onDoubleClick = (event) => {
		const target = event.target;
		const label = target?.closest?.(".ta-flow-edge-label");
		if (label !== null && label !== void 0) {
			const id = label.getAttribute("data-edge-label");
			if (id !== null && id !== "") props.onEdgeDoubleClick(id);
			return;
		}
		const edgeHit = target?.closest?.(".ta-flow-edge, .ta-flow-edge-hit, .ta-flow-edge-handle, .ta-flow-addmenu");
		if (edgeHit !== null && edgeHit !== void 0) return;
		const node = target?.closest?.(".ta-flow-node");
		if (node !== null && node !== void 0) return;
		props.onDoubleClickBackground(event);
	};
	const onDragOver = (event) => {
		event.preventDefault();
	};
	const onDrop = (event) => {
		event.preventDefault();
		const raw = event.dataTransfer.getData("application/x-ta-flow-node") || event.dataTransfer.getData("text/plain");
		if (!isFlowNodeType(raw)) return;
		const local = localPoint(event);
		latest.current.onDropNode(raw, screenToWorld(props.view, local.x, local.y));
	};
	return /* @__PURE__ */ react.createElement(FlowCanvasView, {
		...props,
		rootRef: (element) => {
			rootRef.current = element;
			if (props.canvasRef !== void 0) props.canvasRef.current = element;
		},
		colors,
		themeBump,
		spacePan,
		onNodePointerDown,
		onNodeKeyDown: props.onNodeKeyDown,
		onAnchorPointerDown,
		onEdgePointerDown,
		onEdgeHandlePointerDown,
		onBackgroundPointerDown: onPointerDown,
		onPointerMove,
		onPointerUp: (event) => finish(event, false),
		onPointerCancel: (event) => finish(event, true),
		onBackgroundDoubleClick: onDoubleClick,
		onConnectCancel: props.onConnectCancel,
		onDragOver,
		onDrop
	});
}
/** 节点库条目类型（顺序 = §8.4 表：开始 / Agent / 判断 / 结束） */
var FLOW_LIBRARY_TYPES = [
	"start",
	"agent",
	"decision",
	"end"
];
/** 节点库（纯展示；`start` 已存在时置灰 + tooltip） */
function FlowLibraryView(props) {
	const hasStart = props.graph.nodes.some((node) => node.type === "start");
	const full = props.graph.nodes.length >= 40;
	return /* @__PURE__ */ react.createElement("div", { className: "ta-flow-library" }, /* @__PURE__ */ react.createElement("p", { className: "ta-flow-library-title" }, props.t("flow.editor.library")), FLOW_LIBRARY_TYPES.map((type) => {
		const disabled = full || type === "start" && hasStart;
		const title = type === "start" && hasStart ? props.t("flow.library.startExists") : full ? props.t("flow.editor.nodeDisabled") : "";
		return /* @__PURE__ */ react.createElement("button", {
			key: type,
			type: "button",
			className: "ta-flow-libitem",
			"data-type": type,
			disabled,
			title,
			draggable: !disabled,
			onDragStart: (event) => {
				event.dataTransfer.setData("application/x-ta-flow-node", type);
				event.dataTransfer.setData("text/plain", type);
				event.dataTransfer.effectAllowed = "move";
			},
			onClick: () => props.onAdd(type)
		}, /* @__PURE__ */ react.createElement("span", {
			className: "ta-flow-libitem-icon",
			"data-type": type,
			"aria-hidden": "true"
		}), /* @__PURE__ */ react.createElement("span", { className: "ta-flow-libitem-label" }, props.t(`flow.library.${type}`)), type === "agent" && /* @__PURE__ */ react.createElement("span", { className: "ta-flow-libitem-tag" }, props.t("flow.library.tag.agent")), type === "decision" && /* @__PURE__ */ react.createElement("span", { className: "ta-flow-libitem-tag" }, props.t("flow.library.tag.decision")), type === "start" && hasStart && /* @__PURE__ */ react.createElement("span", { className: "ta-flow-libitem-tag" }, props.t("flow.library.existing")));
	}), /* @__PURE__ */ react.createElement("p", { className: "ta-flow-library-hint" }, props.t("flow.library.hint")), /* @__PURE__ */ react.createElement("p", { className: "ta-flow-library-rules" }, props.t("flow.library.rules")), /* @__PURE__ */ react.createElement("p", { className: "ta-flow-library-rules" }, props.t("flow.library.connHint")), /* @__PURE__ */ react.createElement("p", { className: "ta-flow-library-rules" }, props.t("flow.library.multiHint")));
}
//#endregion
//#region
var TEAM_PROMPT_MAX = 4e3;
var NODE_TITLE_MAX = 40;
var EDGE_LABEL_MAX = 40;
/** 字段外壳（label 包住控件，读屏与点击都成立） */
function Field(props) {
	return /* @__PURE__ */ react.createElement("label", { className: "ta-field" }, /* @__PURE__ */ react.createElement("span", { className: "ta-field-label" }, props.label), props.children, props.count !== void 0 && /* @__PURE__ */ react.createElement("span", { className: "ta-field-hint ta-flow-count" }, props.count), props.hint !== void 0 && props.hint !== "" && /* @__PURE__ */ react.createElement("span", { className: "ta-field-hint" }, props.hint), props.error !== void 0 && props.error !== null && props.error !== "" && /* @__PURE__ */ react.createElement("span", { className: "ta-field-error" }, /* @__PURE__ */ react.createElement("span", { className: "ta-field-error-summary" }, props.error)));
}
/** 只读一行（连接 / 类型） */
function ReadonlyLine({ text, mono }) {
	return /* @__PURE__ */ react.createElement("span", { className: mono === true ? "ta-flow-readonly ta-flow-mono" : "ta-flow-readonly" }, text);
}
/** 组信息面板（§8.12）：名称 / 身份描述 / 团队约定 + 只读成员 chips + 使用提示 */
function GroupPanel(props) {
	const { t } = props;
	const roleNames = new Map(props.roles.map((role) => [role.id, role.name]));
	const members = deriveRoleIds(props.graph);
	const body = /* @__PURE__ */ react.createElement(react.Fragment, null, /* @__PURE__ */ react.createElement(Field, { label: t("flow.group.name") }, /* @__PURE__ */ react.createElement("input", {
		className: "ta-input",
		value: props.name,
		"aria-label": t("flow.group.name"),
		maxLength: 60,
		onChange: (event) => props.onChange?.("name", event.target.value)
	})), /* @__PURE__ */ react.createElement(Field, {
		label: t("flow.group.description"),
		hint: t("team.description.hint")
	}, /* @__PURE__ */ react.createElement("input", {
		className: "ta-input",
		value: props.description,
		"aria-label": t("flow.group.description"),
		maxLength: 200,
		onChange: (event) => props.onChange?.("description", event.target.value)
	})), /* @__PURE__ */ react.createElement(Field, {
		label: t("team.prompt"),
		count: t("team.prompt.count", {
			count: props.prompt.length,
			max: TEAM_PROMPT_MAX
		})
	}, /* @__PURE__ */ react.createElement("textarea", {
		className: "ta-textarea",
		rows: 4,
		value: props.prompt,
		"aria-label": t("team.prompt"),
		maxLength: TEAM_PROMPT_MAX,
		onChange: (event) => props.onChange?.("prompt", event.target.value)
	})), /* @__PURE__ */ react.createElement("div", { className: "ta-flow-group-members" }, /* @__PURE__ */ react.createElement("span", { className: "ta-field-label" }, t("flow.group.members")), members.length === 0 ? /* @__PURE__ */ react.createElement("p", { className: "ta-field-hint" }, t("flow.group.membersEmpty")) : /* @__PURE__ */ react.createElement("span", { className: "ta-flow-chips" }, members.map((roleId) => /* @__PURE__ */ react.createElement("span", {
		key: roleId,
		className: "ta-badge",
		"data-kind": "member"
	}, roleNames.get(roleId) ?? roleId))), /* @__PURE__ */ react.createElement("p", { className: "ta-field-hint" }, t("flow.group.hint")), props.usedByRooms > 0 && /* @__PURE__ */ react.createElement("p", { className: "ta-field-hint" }, t("groups.usedBy", { count: props.usedByRooms }))));
	if (props.collapsed === true) return /* @__PURE__ */ react.createElement("details", {
		className: "ta-flow-group",
		"data-kind": "group",
		"data-collapsed": "true"
	}, /* @__PURE__ */ react.createElement("summary", { className: "ta-flow-group-title" }, t("flow.group.title")), body);
	return /* @__PURE__ */ react.createElement("section", {
		className: "ta-flow-group",
		"data-kind": "group"
	}, /* @__PURE__ */ react.createElement("h3", { className: "ta-flow-group-title" }, t("flow.group.title")), body);
}
/** 出口行（点击 = 选中该边） */
function OutletRow(props) {
	const { edge, t } = props;
	return /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-flow-outlet",
		"data-default": edge.isDefault === true,
		onClick: () => props.onSelect?.({
			kind: "edge",
			id: edge.id
		})
	}, /* @__PURE__ */ react.createElement("span", { className: "ta-flow-outlet-key" }, edge.isDefault === true ? t("flow.edge.defaultBadge") : edge.branchKey), /* @__PURE__ */ react.createElement("span", {
		className: "ta-flow-outlet-arrow",
		"aria-hidden": "true"
	}, "→"), /* @__PURE__ */ react.createElement("span", { className: "ta-flow-outlet-target" }, props.targetTitle), edge.isDefault === true && /* @__PURE__ */ react.createElement("span", { className: "ta-badge ta-flow-badge-default" }, t("flow.edge.defaultBadge")));
}
/** 节点面板（§8.10）：标题 / 类型 / 提示词 / 角色 / 出口 / 危险区 */
function NodePanel(props) {
	const { t, node, graph } = props;
	const title = props.drafts.title ?? node.title;
	const prompt = props.drafts.prompt ?? node.prompt;
	const typeLabel = t(`flow.node.type.${node.type}`);
	const roleNames = new Map(props.roles.map((role) => [role.id, role.name]));
	const availableRoles = props.roles.filter((role) => role.enabled).filter((role) => !node.roles.some((entry) => entry.roleId === role.id));
	const outlets = graph.edges.filter((edge) => edge.from === node.id);
	const inlets = graph.edges.filter((edge) => edge.to === node.id);
	const targets = graph.nodes.filter((entry) => entry.id !== node.id && entry.type !== "start");
	const promptError = (node.type === "agent" || node.type === "decision") && prompt.trim() === "" ? t("flow.node.promptRequired") : null;
	return /* @__PURE__ */ react.createElement("section", {
		className: "ta-flow-group",
		"data-kind": "node",
		"data-node": node.id
	}, /* @__PURE__ */ react.createElement("header", { className: "ta-flow-group-head" }, /* @__PURE__ */ react.createElement("h3", { className: "ta-flow-group-title" }, `${t("flow.node.panelTitle")} · ${nodeLabel(node)}`), /* @__PURE__ */ react.createElement("span", {
		className: "ta-badge",
		"data-kind": `node-${node.type}`
	}, typeLabel)), /* @__PURE__ */ react.createElement(Field, {
		label: t("flow.node.title"),
		error: title.trim() === "" ? t("flow.node.titleRequired") : null
	}, /* @__PURE__ */ react.createElement("input", {
		className: "ta-input",
		value: title,
		"aria-label": t("flow.node.title"),
		maxLength: NODE_TITLE_MAX,
		onChange: (event) => props.onFieldChange?.(node.id, "title", event.target.value),
		onBlur: () => props.onFieldBlur?.(node.id, "title")
	})), /* @__PURE__ */ react.createElement("div", { className: "ta-field" }, /* @__PURE__ */ react.createElement("span", { className: "ta-field-label" }, t("flow.node.type")), /* @__PURE__ */ react.createElement("div", { className: "ta-flow-inline" }, /* @__PURE__ */ react.createElement(ReadonlyLine, { text: typeLabel }), /* @__PURE__ */ react.createElement("details", {
		className: "ta-flow-menu",
		"data-kind": "node-type"
	}, /* @__PURE__ */ react.createElement("summary", { className: "ta-btn ta-btn-mini" }, t("flow.node.changeType")), /* @__PURE__ */ react.createElement("ul", { className: "ta-flow-menu-list" }, [
		"agent",
		"decision",
		"start",
		"end"
	].filter((type) => type !== node.type).map((type) => /* @__PURE__ */ react.createElement("li", { key: type }, /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-flow-menu-item",
		onClick: () => props.onTypeChange?.(node.id, type)
	}, t(`flow.node.type.${type}`)))))))), (node.type === "agent" || node.type === "decision") && /* @__PURE__ */ react.createElement(Field, {
		label: t("flow.node.prompt"),
		hint: t("flow.node.promptHint"),
		error: promptError,
		count: t("flow.node.promptCount", {
			count: prompt.length,
			max: 2e3
		})
	}, /* @__PURE__ */ react.createElement("textarea", {
		className: "ta-textarea",
		rows: 4,
		value: prompt,
		"aria-label": t("flow.node.prompt"),
		"data-invalid": promptError !== null,
		placeholder: t("flow.node.promptPlaceholder"),
		maxLength: 2e3,
		onChange: (event) => props.onFieldChange?.(node.id, "prompt", event.target.value),
		onBlur: () => props.onFieldBlur?.(node.id, "prompt")
	})), node.type === "agent" && /* @__PURE__ */ react.createElement("div", {
		className: "ta-field",
		"data-kind": "roles"
	}, /* @__PURE__ */ react.createElement("span", { className: "ta-field-label" }, t("flow.node.roles")), node.roles.length === 0 ? /* @__PURE__ */ react.createElement(react.Fragment, null, /* @__PURE__ */ react.createElement("p", { className: "ta-field-error" }, /* @__PURE__ */ react.createElement("span", { className: "ta-field-error-summary" }, t("flow.node.noRoles"))), /* @__PURE__ */ react.createElement("p", { className: "ta-field-hint" }, t("flow.node.noRolesHint"))) : node.roles.map((role) => /* @__PURE__ */ react.createElement("div", {
		key: role.roleId,
		className: "ta-flow-role-row"
	}, /* @__PURE__ */ react.createElement("span", { className: "ta-flow-role-name" }, roleNames.get(role.roleId) ?? role.roleId), /* @__PURE__ */ react.createElement("label", { className: "ta-flow-switch" }, /* @__PURE__ */ react.createElement("input", {
		type: "checkbox",
		checked: role.keepSession,
		onChange: (event) => props.onRoleKeepSession?.(node.id, role.roleId, event.target.checked)
	}), /* @__PURE__ */ react.createElement("span", null, t("flow.node.keepSession"))), /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-btn ta-btn-mini",
		onClick: () => props.onRoleRemove?.(node.id, role.roleId)
	}, t("flow.node.removeRole")))), /* @__PURE__ */ react.createElement("p", { className: "ta-field-hint" }, t("flow.node.parallelHint")), /* @__PURE__ */ react.createElement("details", {
		className: "ta-flow-menu",
		"data-kind": "add-role"
	}, /* @__PURE__ */ react.createElement("summary", { className: "ta-btn ta-btn-mini" }, t("flow.node.addRole")), /* @__PURE__ */ react.createElement("ul", { className: "ta-flow-menu-list" }, availableRoles.length === 0 && /* @__PURE__ */ react.createElement("li", { className: "ta-flow-menu-empty" }, t("flow.node.addRoleEmpty")), availableRoles.map((role) => /* @__PURE__ */ react.createElement("li", { key: role.id }, /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-flow-menu-item",
		onClick: () => props.onRoleAdd?.(node.id, role.id)
	}, role.name))))), /* @__PURE__ */ react.createElement("p", { className: "ta-field-hint" }, t("flow.node.keepSessionHint"))), node.type === "decision" && /* @__PURE__ */ react.createElement("p", {
		className: "ta-flow-note",
		"data-kind": "decision"
	}, t("flow.node.decisionHint")), node.type === "start" && /* @__PURE__ */ react.createElement("p", {
		className: "ta-field-hint",
		"data-kind": "start-readonly"
	}, t("flow.node.startReadonly")), node.type === "end" && /* @__PURE__ */ react.createElement("p", {
		className: "ta-field-hint",
		"data-kind": "end-readonly"
	}, t("flow.node.endReadonly")), node.type !== "end" && /* @__PURE__ */ react.createElement("div", {
		className: "ta-field",
		"data-kind": "outlets"
	}, /* @__PURE__ */ react.createElement("span", { className: "ta-field-label" }, t("flow.node.outlets")), outlets.length === 0 ? /* @__PURE__ */ react.createElement("p", { className: "ta-field-error" }, /* @__PURE__ */ react.createElement("span", { className: "ta-field-error-summary" }, t("flow.node.noOutlets"))) : outlets.map((edge) => {
		const target = graph.nodes.find((entry) => entry.id === edge.to);
		return /* @__PURE__ */ react.createElement(OutletRow, {
			key: edge.id,
			t,
			edge,
			targetTitle: target === void 0 ? edge.to : nodeLabel(target),
			onSelect: props.onSelect
		});
	}), node.type === "decision" ? /* @__PURE__ */ react.createElement("details", {
		className: "ta-flow-menu",
		"data-kind": "add-outlet"
	}, /* @__PURE__ */ react.createElement("summary", { className: "ta-btn ta-btn-mini" }, t("flow.node.addOutlet")), /* @__PURE__ */ react.createElement("ul", { className: "ta-flow-menu-list" }, targets.length === 0 && /* @__PURE__ */ react.createElement("li", { className: "ta-flow-menu-empty" }, t("flow.node.addOutletEmpty")), targets.map((target) => {
		const check = canConnect(graph, node.id, target.id);
		return /* @__PURE__ */ react.createElement("li", { key: target.id }, /* @__PURE__ */ react.createElement("button", {
			type: "button",
			className: "ta-flow-menu-item",
			disabled: !check.ok,
			title: check.ok ? "" : rejectionText(check, t),
			onClick: () => props.onOutletAdd?.(node.id, target.id)
		}, nodeLabel(target)));
	})), /* @__PURE__ */ react.createElement("p", { className: "ta-field-hint" }, t("flow.node.addOutletHint"))) : node.type === "agent" ? /* @__PURE__ */ react.createElement("p", {
		className: "ta-field-hint",
		"data-kind": "single-outlet"
	}, t("flow.node.singleOutletHint")) : null), node.type === "end" && /* @__PURE__ */ react.createElement("div", {
		className: "ta-field",
		"data-kind": "inlets"
	}, /* @__PURE__ */ react.createElement("span", { className: "ta-field-label" }, t("flow.node.inlets")), inlets.length === 0 ? /* @__PURE__ */ react.createElement("p", { className: "ta-field-hint" }, t("flow.node.noInlets")) : inlets.map((edge) => {
		const source = graph.nodes.find((entry) => entry.id === edge.from);
		return /* @__PURE__ */ react.createElement(OutletRow, {
			key: edge.id,
			t,
			edge,
			targetTitle: source === void 0 ? edge.from : nodeLabel(source),
			onSelect: props.onSelect
		});
	})), /* @__PURE__ */ react.createElement("div", {
		className: "ta-flow-danger",
		"data-kind": "danger"
	}, /* @__PURE__ */ react.createElement("span", { className: "ta-field-label" }, t("flow.node.danger")), /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-btn ta-btn-danger",
		onClick: () => props.onDelete?.(node.id)
	}, t("flow.node.delete"))));
}
/** 边面板（§8.11）：连接 / 分支键 / 显示文案 / 分支说明 / 默认出口 / 重连 / 删除 */
function EdgePanel(props) {
	const { t, graph, edge } = props;
	const fromNode = graph.nodes.find((node) => node.id === edge.from);
	const toNode = graph.nodes.find((node) => node.id === edge.to);
	const fromTitle = fromNode === void 0 ? edge.from : nodeLabel(fromNode);
	const toTitle = toNode === void 0 ? edge.to : nodeLabel(toNode);
	const branchKey = props.drafts.branchKey ?? edge.branchKey;
	const label = props.drafts.label ?? edge.label ?? "";
	const description = props.drafts.description ?? edge.description ?? "";
	const outlets = graph.edges.filter((entry) => entry.from === edge.from);
	const needsDescription = edge.isDefault !== true && outlets.length > 1;
	const keyIssue = branchKeyIssue(graph, edge.id, branchKey);
	const keyIssueText = keyIssue === null ? null : branchKeyIssueText(keyIssue, t);
	const descriptionIssue = needsDescription && description.trim() === "" ? t("flow.edge.descriptionRequired") : description.length > 200 ? t("flow.edge.descriptionTooLong", {
		count: description.length,
		max: 200
	}) : null;
	const currentDefault = outlets.find((entry) => entry.isDefault === true && entry.id !== edge.id);
	const defaultTarget = currentDefault === void 0 ? void 0 : graph.nodes.find((node) => node.id === currentDefault.to);
	return /* @__PURE__ */ react.createElement("section", {
		className: "ta-flow-group",
		"data-kind": "edge",
		"data-edge": edge.id
	}, /* @__PURE__ */ react.createElement("header", { className: "ta-flow-group-head" }, /* @__PURE__ */ react.createElement("h3", { className: "ta-flow-group-title" }, `${t("flow.edge.panelTitle")} · ${fromTitle} → ${toTitle}`), /* @__PURE__ */ react.createElement("span", {
		className: "ta-badge",
		"data-kind": "edge"
	}, edge.isDefault === true ? t("flow.edge.defaultBadge") : edge.branchKey)), /* @__PURE__ */ react.createElement("div", { className: "ta-field" }, /* @__PURE__ */ react.createElement("span", { className: "ta-field-label" }, t("flow.edge.connection")), /* @__PURE__ */ react.createElement(ReadonlyLine, { text: `${fromTitle} → ${toTitle}` })), /* @__PURE__ */ react.createElement(Field, {
		label: t("flow.edge.branchKey"),
		hint: edge.isDefault === true ? t("flow.edge.defaultFixed") : t("flow.edge.branchKeyHint", { key: branchKey.trim() === "" ? DEFAULT_BRANCH_KEY : branchKey.trim() }),
		error: keyIssueText
	}, /* @__PURE__ */ react.createElement("input", {
		className: "ta-input ta-flow-mono",
		value: branchKey,
		"aria-label": t("flow.edge.branchKey"),
		"data-invalid": keyIssue !== null,
		readOnly: edge.isDefault === true,
		maxLength: 24,
		onChange: (event) => props.onFieldChange?.(edge.id, "branchKey", event.target.value),
		onBlur: () => props.onFieldBlur?.(edge.id, "branchKey")
	})), /* @__PURE__ */ react.createElement(Field, {
		label: t("flow.edge.label"),
		hint: t("flow.edge.labelHint")
	}, /* @__PURE__ */ react.createElement("input", {
		className: "ta-input",
		value: label,
		"aria-label": t("flow.edge.label"),
		placeholder: t("flow.edge.labelPlaceholder"),
		maxLength: EDGE_LABEL_MAX,
		onChange: (event) => props.onFieldChange?.(edge.id, "label", event.target.value),
		onBlur: () => props.onFieldBlur?.(edge.id, "label")
	})), /* @__PURE__ */ react.createElement(Field, {
		label: t("flow.edge.description"),
		hint: t("flow.edge.descriptionHint"),
		error: descriptionIssue
	}, /* @__PURE__ */ react.createElement("textarea", {
		className: "ta-textarea",
		rows: 3,
		value: description,
		"aria-label": t("flow.edge.description"),
		"data-invalid": descriptionIssue !== null,
		placeholder: t("flow.edge.descriptionPlaceholder"),
		maxLength: 200,
		onChange: (event) => props.onFieldChange?.(edge.id, "description", event.target.value),
		onBlur: () => props.onFieldBlur?.(edge.id, "description")
	})), /* @__PURE__ */ react.createElement("div", {
		className: "ta-field",
		"data-kind": "edge-default"
	}, /* @__PURE__ */ react.createElement("span", { className: "ta-field-label" }, t("flow.edge.default")), /* @__PURE__ */ react.createElement("label", { className: "ta-flow-radio" }, /* @__PURE__ */ react.createElement("input", {
		type: "radio",
		name: "ta-flow-edge-default",
		checked: edge.isDefault === true,
		onChange: () => props.onSetDefault?.(edge.id)
	}), /* @__PURE__ */ react.createElement("span", null, t("flow.edge.default"))), currentDefault !== void 0 ? /* @__PURE__ */ react.createElement("p", { className: "ta-field-hint" }, t("flow.edge.defaultOwned", {
		label: currentDefault.label?.trim() || currentDefault.branchKey,
		target: defaultTarget === void 0 ? currentDefault.to : nodeLabel(defaultTarget)
	})) : edge.isDefault !== true ? /* @__PURE__ */ react.createElement("p", { className: "ta-field-error" }, /* @__PURE__ */ react.createElement("span", { className: "ta-field-error-summary" }, t("flow.edge.defaultNone"))) : null, /* @__PURE__ */ react.createElement("p", { className: "ta-field-hint" }, t("flow.edge.uniqueHint"))), /* @__PURE__ */ react.createElement("div", { className: "ta-flow-inline" }, /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-btn",
		onClick: () => props.onReconnect?.(edge.id)
	}, t("flow.edge.reconnect")), /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-btn ta-btn-danger",
		onClick: () => props.onDelete?.(edge.id)
	}, t("flow.edge.delete"))));
}
/**
* 属性面板（§8.10–§8.13）：多选 → 节点 → 边 → 组信息，四态互斥；
* 选中对象时把「组信息」折到下方（`<details>`，默认收起）。
*/
function FlowInspectorView(props) {
	const { t, graph, selection, multi } = props;
	const drafts = props.drafts ?? {};
	const selectedNode = selection !== null && selection.kind === "node" ? graph.nodes.find((node) => node.id === selection.id) : void 0;
	const selectedEdge = selection !== null && selection.kind === "edge" ? graph.edges.find((edge) => edge.id === selection.id) : void 0;
	const group = /* @__PURE__ */ react.createElement(GroupPanel, {
		t,
		graph,
		roles: props.roles,
		name: props.name,
		description: props.description,
		prompt: props.prompt,
		usedByRooms: props.usedByRooms ?? 0,
		collapsed: selection !== null && multi.length <= 1,
		onChange: props.onGroupChange
	});
	let body;
	let showGroup = true;
	if (multi.length > 1) {
		body = /* @__PURE__ */ react.createElement("section", {
			className: "ta-flow-group",
			"data-kind": "multi"
		}, /* @__PURE__ */ react.createElement("h3", { className: "ta-flow-group-title" }, t("flow.node.selectedMulti", { count: multi.length })), /* @__PURE__ */ react.createElement("p", { className: "ta-field-hint" }, t("flow.node.multiHint")), /* @__PURE__ */ react.createElement("button", {
			type: "button",
			className: "ta-btn ta-btn-danger",
			onClick: () => props.onMultiDelete?.()
		}, t("flow.node.deleteMulti")));
		showGroup = false;
	} else if (selectedNode !== void 0) body = /* @__PURE__ */ react.createElement(NodePanel, {
		t,
		graph,
		roles: props.roles,
		node: selectedNode,
		drafts,
		onSelect: props.onSelect,
		onFieldChange: props.onNodeFieldChange,
		onFieldBlur: props.onNodeFieldBlur,
		onTypeChange: props.onNodeTypeChange,
		onRoleAdd: props.onNodeRoleAdd,
		onRoleRemove: props.onNodeRoleRemove,
		onRoleKeepSession: props.onNodeRoleKeepSession,
		onOutletAdd: props.onNodeOutletAdd,
		onDelete: props.onNodeDelete
	});
	else if (selectedEdge !== void 0) body = /* @__PURE__ */ react.createElement(EdgePanel, {
		t,
		graph,
		edge: selectedEdge,
		drafts,
		onFieldChange: props.onEdgeFieldChange,
		onFieldBlur: props.onEdgeFieldBlur,
		onSetDefault: props.onEdgeSetDefault,
		onReconnect: props.onEdgeReconnect,
		onDelete: props.onEdgeDelete
	});
	else {
		body = group;
		showGroup = false;
	}
	return /* @__PURE__ */ react.createElement("aside", {
		className: "ta-flow-inspector",
		"data-compact": props.compact === true,
		"aria-label": t("flow.inspector.label")
	}, body, showGroup && group);
}
//#endregion
//#region
/**
* 保存时的 `kind` 判定（§8.1 / M28-4 审查项）：库里的原始模式优先。
* 坏图组的 `GET /teams/:id` 会把 `kind` 降级成 `plain`，但 `storedKind:'flow'` 才是事实——
* 用降级值保存会把流程组写成普通组（丢图），所以这里只认 `storedKind`。
* 旧 Host 没有 `storedKind` 字段时退回 `team.kind`（缺省 flow：本编辑器只服务流程组）。
*/
function flowSubmitKind(storedKind, teamKind) {
	if (storedKind === "flow") return "flow";
	if (storedKind === "plain") return "plain";
	return teamKind === "plain" ? "plain" : "flow";
}
/** 组装保存草稿（纯函数；`kind` 的口径集中在 `flowSubmitKind`） */
function buildFlowDraft(input) {
	return {
		name: input.name.trim(),
		description: input.description,
		prompt: input.prompt,
		kind: flowSubmitKind(input.storedKind, input.teamKind),
		graph: input.graph
	};
}
function flowSaveBlockers(input) {
	const graphBroken = typeof input.graphError === "string" && input.graphError !== "";
	const nameMissing = input.name.trim() === "";
	const issues = graphBroken ? [] : validateGraph(input.graph, input.roleIds);
	return {
		nameMissing,
		issues,
		graphBroken,
		blocked: nameMissing || graphBroken || issues.length > 0
	};
}
/**
* 保存目标判定（P1-1）：有 `savedTeamId`（通常是 create 回执的 id）就 PUT 它；
* edit 态退到 `teamId`；create 且从未保存过才是 POST。绝不能每次保存都 POST（Host 允许重名）。
*/
function flowPersistTarget(input) {
	const id = input.savedTeamId ?? (input.mode === "edit" ? input.teamId : null);
	if (id !== null) return {
		action: "update",
		id
	};
	return input.mode === "create" ? { action: "create" } : { action: "blocked" };
}
/** 保存成功后的 id 记忆（P1-1）：create 回执的 id 优先，其余沿用旧值 */
function flowRememberTeamId(savedTeamId, createdTeamId) {
	return createdTeamId ?? savedTeamId;
}
/** 新建态：空图 + 一个放在世界中心的 `start`（§8.1） */
function createStartGraph(startTitle) {
	const result = addNode({
		nodes: [],
		edges: []
	}, "start", startTitle, {
		x: WORLD_WIDTH / 2 - 84,
		y: WORLD_HEIGHT / 2 - 32
	});
	return result.ok ? result.graph : {
		nodes: [],
		edges: []
	};
}
/** 打开编辑器时的初始图（§8.1：create → 空图 + start；edit → team.graph；坏图 → 空图） */
function initialEditorGraph(input) {
	const graph = input.team?.graph;
	if (graph !== null && graph !== void 0) return cloneGraph(graph);
	if (input.mode === "create") return createStartGraph(input.startTitle);
	return {
		nodes: [],
		edges: []
	};
}
/** 选中对象在图中是否还存在（撤销 / 删除后清空） */
function selectionAlive(selection, graph) {
	if (selection === null) return null;
	if (selection.kind === "node") return graph.nodes.some((node) => node.id === selection.id) ? selection : null;
	return graph.edges.some((edge) => edge.id === selection.id) ? selection : null;
}
/** 把面板草稿落进图（保存前同步提交；返回新图，绝不改入参） */
function applyInspectorDrafts(graph, selection, drafts) {
	if (selection === null) return graph;
	if (selection.kind === "node") {
		const node = graph.nodes.find((entry) => entry.id === selection.id);
		if (node === void 0) return graph;
		let next = graph;
		if (drafts.title !== void 0) {
			const title = drafts.title.trim() === "" ? node.title : drafts.title.slice(0, 40);
			if (title !== node.title) next = patchNode(next, node.id, { title });
		}
		if (drafts.prompt !== void 0) {
			const prompt = drafts.prompt.slice(0, 2e3);
			if (prompt !== node.prompt) next = patchNode(next, node.id, { prompt });
		}
		return next;
	}
	const edge = graph.edges.find((entry) => entry.id === selection.id);
	if (edge === void 0) return graph;
	let next = graph;
	if (drafts.label !== void 0) {
		const label = drafts.label.slice(0, 40);
		if (label !== (edge.label ?? "")) next = patchEdge(next, edge.id, { label });
	}
	if (drafts.description !== void 0) {
		const description = drafts.description.slice(0, 200);
		if (description !== (edge.description ?? "")) next = patchEdge(next, edge.id, { description });
	}
	if (drafts.branchKey !== void 0) {
		const result = setEdgeBranchKey(next, edge.id, drafts.branchKey);
		if (result.ok) next = result.graph;
	}
	return next;
}
/**
* 切换选中/保存前的草稿落盘（P1-2）：把当前对象的未失焦草稿经 `applyInspectorDrafts` 落图。
* 返回落盘后的图与「是否真的变了」——调用方据此决定压不压历史（编辑器里走 `applyGraph`）。
*/
function flushDraftsFor(graph, selection, drafts) {
	const next = applyInspectorDrafts(graph, selection, drafts);
	return {
		graph: next,
		changed: next !== graph
	};
}
/** 工具条（§8.3 的 7 组：返回 / 名称 / 保存·撤销·重做 / 校验·自动布局 / 右：状态字 + 缩放） */
function FlowToolbarView(props) {
	const { t } = props;
	let status = t("flow.editor.ready");
	let tone = "idle";
	if (props.connect !== null) {
		status = props.connect.fromEdge !== null ? t("flow.connect.reconnecting") : t("flow.connect.armed");
		tone = "connecting";
	} else if (props.phase === "saving") {
		status = t("flow.editor.saving");
		tone = "busy";
	} else if (props.phase === "validating") {
		status = t("flow.editor.validating");
		tone = "busy";
	} else if (props.saveBlocked === true) {
		status = t("flow.editor.saveBlocked");
		tone = "error";
	} else if (props.justSaved === true) {
		status = t("flow.editor.saved");
		tone = "ok";
	}
	const saveDisabled = props.phase === "saving" || props.graphBroken === true || props.canPersist === false;
	return /* @__PURE__ */ react.createElement("div", { className: "ta-flow-toolbar" }, /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-btn",
		disabled: props.phase === "saving",
		onClick: props.onBack
	}, t("flow.editor.back")), /* @__PURE__ */ react.createElement("input", {
		ref: props.nameInputRef,
		className: "ta-input ta-flow-name",
		value: props.name,
		placeholder: t("flow.editor.namePlaceholder"),
		"aria-label": t("flow.editor.name"),
		"aria-invalid": props.nameMissing === true,
		"data-invalid": props.nameMissing === true,
		maxLength: 60,
		onChange: (event) => props.onNameChange(event.target.value)
	}), /* @__PURE__ */ react.createElement("span", {
		className: "ta-badge",
		"data-kind": "flow"
	}, t("flow.editor.tag")), props.nameMissing === true && /* @__PURE__ */ react.createElement("span", {
		className: "ta-flow-toolbar-error",
		role: "alert"
	}, t("flow.editor.nameMissing")), /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-btn ta-btn-primary",
		disabled: saveDisabled,
		title: props.graphBroken === true ? t("groups.flow.broken") : "",
		onClick: props.onSave
	}, t("flow.editor.save")), /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-btn",
		disabled: !props.canUndo,
		onClick: props.onUndo
	}, t("flow.editor.undo")), /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-btn",
		disabled: !props.canRedo,
		onClick: props.onRedo
	}, t("flow.editor.redo")), /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-btn",
		onClick: props.onValidate
	}, t("flow.editor.validate")), /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-btn",
		disabled: !props.canAutoLayout,
		onClick: props.onAutoLayout
	}, t("flow.editor.autoLayout")), /* @__PURE__ */ react.createElement("span", { className: "ta-flow-meta" }, t("flow.editor.meta", {
		nodes: props.nodeCount,
		edges: props.edgeCount
	})), /* @__PURE__ */ react.createElement("span", {
		className: "ta-flow-toolbar-status",
		"data-tone": tone,
		role: "status"
	}, status), /* @__PURE__ */ react.createElement("div", {
		className: "ta-flow-zoom",
		role: "group",
		"aria-label": t("flow.editor.zoom")
	}, /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-btn ta-btn-mini",
		"aria-label": t("flow.editor.zoomOut"),
		onClick: props.onZoomOut
	}, "−"), /* @__PURE__ */ react.createElement("span", { className: "ta-flow-zoom-value" }, Math.round(props.zoom * 100), "%"), /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-btn ta-btn-mini",
		"aria-label": t("flow.editor.zoomIn"),
		onClick: props.onZoomIn
	}, "+"), /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-btn ta-btn-mini",
		onClick: props.onZoomReset,
		"aria-label": t("flow.editor.zoomReset")
	}, "100%")));
}
/** 校验 banner：标题「流程还有 N 处不合法」+ ≤5 条三段式 + 「还有 N 条」+ 底部提示 */
function FlowBannerView(props) {
	const { t, issues } = props;
	if (issues.length === 0) return /* @__PURE__ */ react.createElement(react.Fragment, null);
	const shown = issues.slice(0, 5);
	const more = issues.length - shown.length;
	return /* @__PURE__ */ react.createElement("div", {
		className: "ta-flow-banner",
		role: "alert"
	}, /* @__PURE__ */ react.createElement("p", { className: "ta-flow-banner-title" }, t("flow.validate.title", { count: issues.length })), /* @__PURE__ */ react.createElement("ul", { className: "ta-flow-banner-list" }, shown.map((issue, index) => /* @__PURE__ */ react.createElement("li", { key: `${issue.code}-${issue.nodeId ?? ""}-${issue.edgeId ?? ""}-${index}` }, /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-flow-banner-item",
		onClick: () => props.onLocate?.(issue)
	}, /* @__PURE__ */ react.createElement("strong", { className: "ta-flow-banner-summary" }, issue.summary), /* @__PURE__ */ react.createElement("span", { className: "ta-flow-banner-hint" }, " —— ", issue.hint), /* @__PURE__ */ react.createElement("span", { className: "ta-flow-banner-state" }, issue.state))))), more > 0 && /* @__PURE__ */ react.createElement("p", { className: "ta-flow-banner-more" }, t("flow.validate.more", { count: more })), /* @__PURE__ */ react.createElement("p", { className: "ta-flow-banner-foot" }, t("flow.validate.hint")));
}
var isTypingTarget = (target) => {
	if (target === null || !(target instanceof HTMLElement)) return false;
	const tag = target.tagName;
	return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
};
/**
* 流程编辑器（整页）：状态、历史、保存与键盘；画布与面板分别是 `FlowCanvas` / `FlowInspectorView`。
*/
function FlowEditor(props) {
	const { t, team, mode } = props;
	const graphBroken = typeof props.graphError === "string" && props.graphError !== "";
	const teamId = team?.id ?? null;
	/** create 保存成功后的 id（P1-1）：记住它，后续保存一律 PUT，不再 POST 出第二条同名组 */
	const [savedTeamId, setSavedTeamId] = react.useState(teamId);
	const canPersist = mode === "create" || (savedTeamId ?? (mode === "edit" ? teamId : null)) !== null;
	const [editor, setEditor] = react.useState(() => {
		const graph = initialEditorGraph({
			mode,
			team,
			startTitle: t("flow.library.start")
		});
		return {
			name: team?.name ?? "",
			description: team?.description ?? "",
			prompt: team?.prompt ?? "",
			graph,
			history: createHistory(),
			selection: null,
			view: {
				x: 0,
				y: 0,
				zoom: 1
			},
			issues: [],
			phase: "ready",
			notice: null
		};
	});
	const [multi, setMulti] = react.useState([]);
	const [connect, setConnect] = react.useState(null);
	const [marquee, setMarquee] = react.useState(null);
	const [drafts, setDrafts] = react.useState({});
	const [editing, setEditing] = react.useState(null);
	const [addMenu, setAddMenu] = react.useState(null);
	const [contextMenu, setContextMenu] = react.useState(null);
	const [contextSubOpen, setContextSubOpen] = react.useState(false);
	const [clipboard, setClipboard] = react.useState(null);
	const [confirm, setConfirm] = react.useState(null);
	const [saveBlocked, setSaveBlocked] = react.useState(false);
	const [justSaved, setJustSaved] = react.useState(false);
	const [saveError, setSaveError] = react.useState(null);
	const [nameMissing, setNameMissing] = react.useState(false);
	const [compact, setCompact] = react.useState(false);
	const canvasRef = react.useRef(null);
	const nameRef = react.useRef(null);
	const dragRef = react.useRef(null);
	const nudgeRef = react.useRef(null);
	/** 图编辑代次：异步校验回来时图已变，就不能把旧 issue 贴回 banner */
	const editSeqRef = react.useRef(0);
	/** 已保存快照（脏检查的基线：撤销回基线也会变干净） */
	const savedRef = react.useRef({
		name: (team?.name ?? "").trim(),
		description: team?.description ?? "",
		prompt: team?.prompt ?? "",
		signature: graphSignature(initialEditorGraph({
			mode,
			team,
			startTitle: t("flow.library.start")
		}))
	});
	const dirty = editor.name.trim() !== savedRef.current.name || editor.description !== savedRef.current.description || editor.prompt !== savedRef.current.prompt || graphSignature(applyInspectorDrafts(editor.graph, editor.selection, drafts)) !== savedRef.current.signature;
	const roleName = react.useCallback((roleId) => props.roles.find((role) => role.id === roleId)?.name ?? roleId, [props.roles]);
	const enabledRoleIds = react.useMemo(() => props.roles.filter((role) => role.enabled).map((role) => role.id), [props.roles]);
	const measure = react.useCallback(() => {
		const element = canvasRef.current;
		if (element === null) return {
			width: 0,
			height: 0
		};
		const rect = element.getBoundingClientRect();
		return {
			width: rect.width,
			height: rect.height
		};
	}, []);
	const fitTo = react.useCallback((nodes) => {
		const size = measure();
		if (size.width <= 0 || size.height <= 0) return;
		setEditor((prev) => ({
			...prev,
			view: fitViewport(nodes, size)
		}));
	}, [measure]);
	/** 打开后按图取景（§8.5 初始：有图 → fitView(全图)；空图 → zoom 1、pan 居中） */
	react.useEffect(() => {
		fitTo(editor.graph.nodes);
	}, []);
	/** 窄屏（<980px）：inspector 变底部抽屉（§8.2 `data-compact`） */
	react.useEffect(() => {
		if (typeof window === "undefined" || typeof window.matchMedia !== "function") return void 0;
		const query = window.matchMedia("(max-width: 979px)");
		const sync = () => setCompact(query.matches);
		sync();
		query.addEventListener?.("change", sync);
		return () => query.removeEventListener?.("change", sync);
	}, []);
	/** toast（校验通过 / 已保存 / 兜底提示）3s 自动清（§8.3） */
	react.useEffect(() => {
		if (editor.notice === null) return void 0;
		const timer = setTimeout(() => {
			setJustSaved(false);
			setEditor((prev) => prev.notice === null ? prev : {
				...prev,
				notice: null
			});
		}, 3e3);
		return () => clearTimeout(timer);
	}, [editor.notice]);
	/** 一次性提示（同一处 setEditor 入口，避免每个回调各写一遍） */
	const flash = react.useCallback((notice) => {
		setEditor((prev) => ({
			...prev,
			notice
		}));
	}, []);
	/**
	* 图修改的唯一入口（§8.1）：写图、压历史（`record !== false`）、清 `issues`，
	* 草稿与多选一并清理；`selection` 指向不存在的对象时清空（§8.14）。
	*/
	const applyGraph = react.useCallback((next, options) => {
		editSeqRef.current += 1;
		setEditor((prev) => ({
			...prev,
			graph: next,
			history: options?.record === false ? prev.history : recordHistory(prev.history, prev.graph),
			issues: [],
			selection: selectionAlive(prev.selection, next),
			phase: prev.phase === "saving" ? prev.phase : "ready"
		}));
		setDrafts({});
		setSaveBlocked(false);
		setSaveError(null);
		setJustSaved(false);
	}, []);
	/**
	* 草稿落盘（P1-2 / R4）：切换选中、保存、以及所有 mutation 入口之前先把「未失焦」的字段写回图。
	* 默认压一条历史；`{record:false}` 供撤销/重做用（先落图再撤销，不能造成两步撤销）。
	*/
	const flushDrafts = (options) => {
		const { graph: next, changed } = flushDraftsFor(editor.graph, editor.selection, drafts);
		if (changed) applyGraph(next, { record: options?.record !== false });
		else if (Object.keys(drafts).length > 0) setDrafts({});
		return next;
	};
	const selectNode = (nodeId) => {
		const flushed = flushDrafts();
		setMulti((prev) => prev.includes(nodeId) ? prev : []);
		setEditor((prev) => ({
			...prev,
			selection: {
				kind: "node",
				id: nodeId
			}
		}));
		setDrafts({});
		setEditing(null);
		setAddMenu(null);
		closeContextMenu();
		return flushed;
	};
	const selectEdge = (edgeId) => {
		flushDrafts();
		setEditor((prev) => ({
			...prev,
			selection: {
				kind: "edge",
				id: edgeId
			}
		}));
		setMulti([]);
		setDrafts({});
		setEditing(null);
		setAddMenu(null);
		closeContextMenu();
	};
	const selectBackground = () => {
		flushDrafts();
		setEditor((prev) => prev.selection === null ? prev : {
			...prev,
			selection: null
		});
		setMulti([]);
		setDrafts({});
		setEditing(null);
		setAddMenu(null);
		closeContextMenu();
	};
	const zoomBy = (factor, anchor) => {
		const size = measure();
		const point = anchor ?? {
			x: size.width / 2,
			y: size.height / 2
		};
		setEditor((prev) => ({
			...prev,
			view: zoomViewportAt(prev.view, prev.view.zoom * factor, point)
		}));
	};
	const panBy = (dx, dy) => {
		setEditor((prev) => ({
			...prev,
			view: {
				...prev.view,
				x: prev.view.x + dx,
				y: prev.view.y + dy
			}
		}));
	};
	const zoomReset = () => {
		const size = measure();
		setEditor((prev) => ({
			...prev,
			view: zoomViewportAt(prev.view, 1, {
				x: size.width / 2,
				y: size.height / 2
			})
		}));
	};
	const beginNodeDrag = (nodeId, preGraph) => {
		const ids = multi.includes(nodeId) ? [...multi] : [nodeId];
		const start = /* @__PURE__ */ new Map();
		for (const id of ids) {
			const node = preGraph.nodes.find((entry) => entry.id === id);
			if (node !== void 0) start.set(id, {
				x: node.position.x,
				y: node.position.y
			});
		}
		dragRef.current = {
			primary: nodeId,
			ids,
			start,
			preGraph: cloneGraph(preGraph)
		};
	};
	const dragNodes = (dx, dy, snap) => {
		const session = dragRef.current;
		if (session === null) return;
		const primaryStart = session.start.get(session.primary);
		if (primaryStart === void 0) return;
		const snapped = snap ? {
			x: snapValue(primaryStart.x + dx),
			y: snapValue(primaryStart.y + dy)
		} : {
			x: Math.round(primaryStart.x + dx),
			y: Math.round(primaryStart.y + dy)
		};
		const offsetX = snapped.x - primaryStart.x;
		const offsetY = snapped.y - primaryStart.y;
		const positions = /* @__PURE__ */ new Map();
		for (const id of session.ids) {
			const start = session.start.get(id);
			if (start === void 0) continue;
			positions.set(id, {
				x: start.x + offsetX,
				y: start.y + offsetY
			});
		}
		applyGraph(moveNodes(session.preGraph, positions), { record: false });
	};
	const endNodeDrag = (moved) => {
		const session = dragRef.current;
		dragRef.current = null;
		if (!moved || session === null) return;
		setEditor((prev) => ({
			...prev,
			history: recordHistory(prev.history, session.preGraph),
			issues: []
		}));
	};
	const marqueeEnd = (rect) => {
		const ids = nodesInRect(editor.graph, rect);
		if (ids.length === 0) {
			setMulti([]);
			return;
		}
		if (ids.length === 1) {
			setMulti([]);
			selectNode(ids[0]);
			return;
		}
		setMulti(ids);
		setEditor((prev) => ({
			...prev,
			selection: null
		}));
		setDrafts({});
	};
	const startConnect = (from, port) => {
		if (port !== void 0 && port.edgeId !== null) {
			startReconnect(port.edgeId);
			return;
		}
		flushDrafts();
		const node = editor.graph.nodes.find((entry) => entry.id === from);
		if (node === void 0) return;
		const outlets = outletEdges(editor.graph, from);
		setEditor((prev) => ({
			...prev,
			selection: {
				kind: "node",
				id: from
			}
		}));
		setMulti([]);
		setDrafts({});
		setConnect({
			from,
			fromEdge: null,
			cursor: nodeOutletPortAnchor(node, outlets.length, outletPortCount(node, outlets.length)),
			target: null,
			drop: null,
			reason: null
		});
	};
	const startReconnect = (edgeId) => {
		flushDrafts();
		const edge = editor.graph.edges.find((entry) => entry.id === edgeId);
		if (edge === void 0) return;
		const target = editor.graph.nodes.find((entry) => entry.id === edge.to);
		setEditor((prev) => ({
			...prev,
			selection: {
				kind: "edge",
				id: edgeId
			}
		}));
		setDrafts({});
		setConnect({
			from: edge.from,
			fromEdge: edgeId,
			cursor: target === void 0 ? {
				x: 0,
				y: 0
			} : nodeInletAnchor(target),
			target: null,
			drop: null,
			reason: null
		});
	};
	const connectMove = (world, target) => {
		setConnect((prev) => {
			if (prev === null) return prev;
			if (target === null) return {
				...prev,
				cursor: world,
				target: null,
				drop: null,
				reason: null
			};
			const check = prev.fromEdge === null ? canConnect(editor.graph, prev.from, target) : reconnectEdge(editor.graph, prev.fromEdge, target);
			return {
				...prev,
				cursor: world,
				target,
				drop: check.ok ? "ok" : "bad",
				reason: check.ok ? null : rejectionText(check, t)
			};
		});
	};
	const connectDrop = (target) => {
		const session = connect;
		setConnect(null);
		if (session === null || target === null) return;
		const graph = flushDrafts();
		if (session.fromEdge !== null) {
			const result = reconnectEdge(graph, session.fromEdge, target);
			if (!result.ok) {
				flash(rejectionText(result, t));
				return;
			}
			applyGraph(result.graph);
			selectEdge(session.fromEdge);
			return;
		}
		const result = connectNodes(graph, session.from, target);
		if (!result.ok) {
			flash(rejectionText(result, t));
			return;
		}
		applyGraph(result.graph);
		selectEdge(result.edge.id);
	};
	const addNodeAt = (type, position) => {
		const result = addNode(flushDrafts(), type, t(`flow.library.${type}`), {
			x: position.x - 84,
			y: position.y - 32
		});
		if (!result.ok) {
			flash(addNodeRejectionText(result.code, t));
			return;
		}
		applyGraph(result.graph);
		setEditor((prev) => ({
			...prev,
			selection: {
				kind: "node",
				id: result.node.id
			}
		}));
		setMulti([]);
		const size = measure();
		const box = nodeBox(result.node);
		const topLeft = worldToScreen(editor.view, box.x1, box.y1);
		const bottomRight = worldToScreen(editor.view, box.x2, box.y2);
		if (size.width > 0 && (topLeft.x < 0 || topLeft.y < 0 || bottomRight.x > size.width || bottomRight.y > size.height)) fitTo([result.node]);
	};
	const addNodeAtCenter = (type) => {
		const size = measure();
		addNodeAt(type, screenToWorld(editor.view, size.width / 2, size.height / 2));
	};
	const addNodeAtMenu = (type) => {
		const menu = addMenu;
		setAddMenu(null);
		if (menu !== null) addNodeAt(type, menu.world);
	};
	const closeContextMenu = () => {
		setContextMenu(null);
		setContextSubOpen(false);
	};
	const openContextMenu = (menu) => {
		flushDrafts();
		if (menu.target.kind === "node" && menu.target.id !== null) {
			const id = menu.target.id;
			if (!(multi.length > 1 && multi.includes(id))) {
				setEditor((prev) => ({
					...prev,
					selection: {
						kind: "node",
						id
					}
				}));
				setMulti([]);
			}
			setDrafts({});
		} else if (menu.target.kind === "edge" && menu.target.id !== null) {
			setEditor((prev) => ({
				...prev,
				selection: {
					kind: "edge",
					id: menu.target.id
				}
			}));
			setMulti([]);
			setDrafts({});
		}
		const size = measure();
		setContextMenu({
			...menu,
			screen: {
				x: Math.max(4, Math.min(menu.screen.x, size.width - 200)),
				y: Math.max(4, Math.min(menu.screen.y, size.height - 190))
			}
		});
		setContextSubOpen(false);
	};
	const contextDelete = () => {
		const menu = contextMenu;
		closeContextMenu();
		if (menu === null) return;
		if (menu.target.kind === "edge" && menu.target.id !== null) {
			removeEdge(menu.target.id);
			return;
		}
		if (menu.target.kind === "node" && menu.target.id !== null) {
			if (multi.length > 1 && multi.includes(menu.target.id)) requestDeleteSelection();
			else requestDeleteNode(menu.target.id);
		}
	};
	const contextCopy = () => {
		const menu = contextMenu;
		closeContextMenu();
		if (menu === null || menu.target.kind !== "node" || menu.target.id === null) return;
		const ids = multi.length > 1 && multi.includes(menu.target.id) ? multi : [menu.target.id];
		const copied = copyNodes(flushDrafts(), ids);
		setClipboard(copied);
		flash(t("flow.menu.copied", { count: copied.nodes.length }));
	};
	const contextPaste = () => {
		const menu = contextMenu;
		closeContextMenu();
		if (menu === null || clipboard === null) return;
		const result = pasteNodes(flushDrafts(), clipboard, menu.world);
		if (!result.ok) {
			flash(pasteRejectionText(result.code, t));
			return;
		}
		applyGraph(result.graph);
		setMulti(result.nodes.map((node) => node.id));
		const first = result.nodes[0];
		setEditor((prev) => ({
			...prev,
			selection: first === void 0 ? null : {
				kind: "node",
				id: first.id
			}
		}));
		flash(t("flow.menu.pasted", { count: result.nodes.length }));
	};
	const contextAddNode = (type) => {
		const menu = contextMenu;
		closeContextMenu();
		if (menu === null) return;
		addNodeAt(type, menu.world);
	};
	const removeEdge = (edgeId) => {
		const result = deleteEdge(flushDrafts(), edgeId);
		applyGraph(result.graph);
		setEditor((prev) => ({
			...prev,
			selection: null
		}));
		if (result.promoted !== null) {
			const promoted = result.graph.edges.find((entry) => entry.id === result.promoted?.edgeId);
			const label = promoted?.label?.trim() || promoted?.branchKey || "";
			flash(t("flow.edge.defaultToast", { label }));
		}
	};
	const removeNodes = (nodeIds) => {
		const result = deleteNodes(flushDrafts(), nodeIds);
		applyGraph(result.graph);
		setEditor((prev) => ({
			...prev,
			selection: null
		}));
		setMulti([]);
		setEditing(null);
	};
	const requestDeleteNode = (nodeId) => {
		const graph = flushDrafts();
		const node = graph.nodes.find((entry) => entry.id === nodeId);
		if (node === void 0) return;
		const edges = graph.edges.filter((edge) => edge.from === nodeId || edge.to === nodeId).length;
		if (edges > 0 || node.roles.length > 0) {
			setConfirm({
				kind: "node",
				nodeId,
				title: nodeLabel(node),
				edges
			});
			return;
		}
		removeNodes([nodeId]);
	};
	const requestDeleteSelection = () => {
		if (multi.length > 1) {
			removeNodes(multi);
			return;
		}
		if (editor.selection === null) return;
		if (editor.selection.kind === "node") requestDeleteNode(editor.selection.id);
		else removeEdge(editor.selection.id);
	};
	const undo = () => {
		const current = flushDrafts({ record: false });
		const result = undoHistory(editor.history, current);
		if (result === null) return;
		editSeqRef.current += 1;
		setEditor((prev) => ({
			...prev,
			graph: result.graph,
			history: result.history,
			issues: [],
			selection: selectionAlive(prev.selection, result.graph),
			notice: null
		}));
		setMulti((prev) => pruneExistingIds(prev, result.graph));
		setDrafts({});
		setSaveBlocked(false);
		setJustSaved(false);
	};
	const redo = () => {
		const current = flushDrafts({ record: false });
		const result = redoHistory(editor.history, current);
		if (result === null) return;
		editSeqRef.current += 1;
		setEditor((prev) => ({
			...prev,
			graph: result.graph,
			history: result.history,
			issues: [],
			selection: selectionAlive(prev.selection, result.graph),
			notice: null
		}));
		setMulti((prev) => pruneExistingIds(prev, result.graph));
		setDrafts({});
		setSaveBlocked(false);
		setJustSaved(false);
	};
	const nodeFieldBlur = (nodeId, field) => {
		const node = editor.graph.nodes.find((entry) => entry.id === nodeId);
		if (node === void 0) return;
		const draft = field === "title" ? drafts.title : drafts.prompt;
		if (draft === void 0) return;
		if (field === "title") {
			const title = draft.trim() === "" ? node.title : draft.slice(0, 40);
			if (title === node.title) {
				setDrafts({});
				return;
			}
			applyGraph(patchNode(editor.graph, nodeId, { title }));
			return;
		}
		const prompt = draft.slice(0, 2e3);
		if (prompt === node.prompt) {
			setDrafts({});
			return;
		}
		applyGraph(patchNode(editor.graph, nodeId, { prompt }));
	};
	const edgeFieldBlur = (edgeId, field) => {
		const edge = editor.graph.edges.find((entry) => entry.id === edgeId);
		if (edge === void 0) return;
		const draft = field === "branchKey" ? drafts.branchKey : field === "label" ? drafts.label : drafts.description;
		if (draft === void 0) return;
		if (field === "branchKey") {
			const result = setEdgeBranchKey(editor.graph, edgeId, draft);
			if (!result.ok) {
				flash(branchKeyIssueText(result.issue, t));
				setDrafts({});
				return;
			}
			if (result.graph.edges.find((entry) => entry.id === edgeId)?.branchKey === edge.branchKey) {
				setDrafts({});
				return;
			}
			applyGraph(result.graph);
			return;
		}
		if (field === "label") {
			const label = draft.slice(0, 40);
			if (label === (edge.label ?? "")) {
				setDrafts({});
				return;
			}
			applyGraph(patchEdge(editor.graph, edgeId, { label }));
			return;
		}
		const description = draft.slice(0, 200);
		if (description === (edge.description ?? "")) {
			setDrafts({});
			return;
		}
		applyGraph(patchEdge(editor.graph, edgeId, { description }));
	};
	const requestNodeTypeChange = (nodeId, type) => {
		const graph = flushDrafts();
		const node = graph.nodes.find((entry) => entry.id === nodeId);
		if (node === void 0 || node.type === type) return;
		const removedEdges = type === "end" ? graph.edges.filter((edge) => edge.from === nodeId).length : 0;
		const clearedRoles = type === "agent" ? 0 : node.roles.length;
		if (removedEdges > 0 || clearedRoles > 0) {
			setConfirm({
				kind: "type",
				nodeId,
				type,
				affected: removedEdges
			});
			return;
		}
		applyGraph(changeNodeType(graph, nodeId, type).graph);
	};
	const confirmTypeChange = (nodeId, type) => {
		const graph = flushDrafts();
		applyGraph(changeNodeType(graph, nodeId, type).graph);
	};
	const setDefaultEdge = (edgeId) => {
		const graph = flushDrafts();
		const edge = graph.edges.find((entry) => entry.id === edgeId);
		if (edge === void 0) return;
		applyGraph(setEdgeDefault(graph, edgeId));
		flash(t("flow.edge.defaultToast", { label: edge.label?.trim() || edge.branchKey }));
	};
	const startInlineEdit = (edgeId) => {
		const edge = editor.graph.edges.find((entry) => entry.id === edgeId);
		if (edge === void 0) return;
		selectEdge(edgeId);
		setEditing({
			edgeId,
			value: edge.label ?? ""
		});
	};
	const commitInlineEdit = () => {
		if (editing === null) return;
		const edge = editor.graph.edges.find((entry) => entry.id === editing.edgeId);
		const value = editing.value.slice(0, 40);
		setEditing(null);
		if (edge === void 0 || value === (edge.label ?? "")) return;
		applyGraph(patchEdge(editor.graph, editing.edgeId, { label: value }));
	};
	const validate = () => {
		const graph = flushDrafts();
		setSaveBlocked(false);
		setSaveError(null);
		setJustSaved(false);
		setEditor((prev) => ({
			...prev,
			phase: "validating"
		}));
		const seq = editSeqRef.current;
		window.setTimeout(() => {
			if (seq !== editSeqRef.current) return;
			const issues = validateGraph(graph, enabledRoleIds);
			setEditor((prev) => ({
				...prev,
				issues,
				phase: "ready"
			}));
			if (issues.length === 0) flash(t("flow.validate.ok", {
				nodes: graph.nodes.length,
				edges: graph.edges.length
			}));
		}, 0);
	};
	const runAutoLayout = () => {
		const graph = flushDrafts();
		if (graph.nodes.length < 2) return;
		const next = autoLayout(graph);
		applyGraph(next);
		fitTo(next.nodes);
	};
	const locateIssue = (issue) => {
		if (issue.edgeId !== void 0) {
			const edge = editor.graph.edges.find((entry) => entry.id === issue.edgeId);
			if (edge !== void 0) {
				selectEdge(edge.id);
				const from = editor.graph.nodes.find((node) => node.id === edge.from);
				const to = editor.graph.nodes.find((node) => node.id === edge.to);
				fitTo([from, to].filter((node) => node !== void 0));
				return;
			}
		}
		if (issue.nodeId !== void 0) {
			const node = editor.graph.nodes.find((entry) => entry.id === issue.nodeId);
			if (node !== void 0) {
				selectNode(node.id);
				fitTo([node]);
			}
		}
	};
	const save = async () => {
		if (editor.phase === "saving") return;
		const target = flowPersistTarget({
			mode,
			teamId,
			savedTeamId
		});
		if (target.action === "blocked") return;
		const graph = flushDrafts();
		const check = flowSaveBlockers({
			name: editor.name,
			graph,
			roleIds: enabledRoleIds,
			graphError: props.graphError
		});
		setNameMissing(check.nameMissing);
		if (check.nameMissing) {
			nameRef.current?.focus();
			flash(t("flow.editor.nameMissing"));
			setEditor((prev) => ({
				...prev,
				phase: "ready"
			}));
			return;
		}
		if (check.blocked) {
			setEditor((prev) => ({
				...prev,
				issues: check.issues,
				phase: "ready"
			}));
			setSaveBlocked(true);
			return;
		}
		setEditor((prev) => ({
			...prev,
			phase: "saving",
			issues: [],
			notice: null
		}));
		setSaveError(null);
		const draft = buildFlowDraft({
			name: editor.name,
			description: editor.description,
			prompt: editor.prompt,
			graph,
			storedKind: props.storedKind,
			teamKind: team?.kind
		});
		const result = target.action === "create" ? await props.api.createFlowTeam(draft) : await props.api.updateFlowTeam(target.id, draft);
		if (!result.ok) {
			setSaveError(classifyTaError(result.error));
			setSaveBlocked(true);
			setEditor((prev) => ({
				...prev,
				phase: "error"
			}));
			return;
		}
		if (target.action === "create") setSavedTeamId(flowRememberTeamId(savedTeamId, result.teamId));
		savedRef.current = {
			name: editor.name.trim(),
			description: editor.description,
			prompt: editor.prompt,
			signature: graphSignature(graph)
		};
		setEditor((prev) => ({
			...prev,
			phase: "ready",
			issues: [],
			notice: t("flow.editor.savedToast", {
				nodes: graph.nodes.length,
				edges: graph.edges.length,
				members: deriveRoleIds(graph).map(roleName).join("、") || "—"
			})
		}));
		setSaveBlocked(false);
		setJustSaved(true);
		setDrafts({});
		props.onSaved();
	};
	const requestClose = () => {
		if (editor.phase === "saving") return;
		if (dirty) {
			setConfirm({ kind: "close" });
			return;
		}
		props.onClose();
	};
	react.useEffect(() => {
		const onKeyDown = (event) => {
			if (event.defaultPrevented) return;
			const modifier = event.ctrlKey || event.metaKey;
			if (modifier && (event.key === "s" || event.key === "S")) {
				event.preventDefault();
				save();
				return;
			}
			if (isTypingTarget(event.target)) {
				if (event.key === "Escape") {
					setEditing(null);
					setAddMenu(null);
				}
				return;
			}
			if (modifier && (event.key === "z" || event.key === "Z")) {
				event.preventDefault();
				if (event.shiftKey) redo();
				else undo();
				return;
			}
			if (modifier && (event.key === "y" || event.key === "Y")) {
				event.preventDefault();
				redo();
				return;
			}
			if (event.key === "Escape") {
				if (connect !== null) {
					setConnect(null);
					return;
				}
				if (contextMenu !== null) {
					closeContextMenu();
					return;
				}
				if (addMenu !== null) {
					setAddMenu(null);
					return;
				}
				if (multi.length > 0) {
					setMulti([]);
					return;
				}
				selectBackground();
				return;
			}
			if (event.key === "Delete" || event.key === "Backspace") {
				if (editor.selection !== null || multi.length > 0) {
					event.preventDefault();
					requestDeleteSelection();
				}
				return;
			}
			if (event.key === "F2" && editor.selection !== null && editor.selection.kind === "edge") {
				event.preventDefault();
				startInlineEdit(editor.selection.id);
				return;
			}
			if (event.key === "Enter" && editor.selection !== null && editor.selection.kind === "edge" && connect === null) {
				event.preventDefault();
				startReconnect(editor.selection.id);
				return;
			}
			if (event.key === "Enter" && connect !== null) {
				event.preventDefault();
				connectDrop(nodeAtPoint(editor.graph, connect.cursor) ?? connect.target);
				return;
			}
			if (event.key === "+" || event.key === "=") {
				event.preventDefault();
				zoomBy(1.1);
				return;
			}
			if (event.key === "-") {
				event.preventDefault();
				zoomBy(1 / 1.1);
				return;
			}
			if (event.key === "0") {
				event.preventDefault();
				zoomReset();
				return;
			}
			if (event.key.startsWith("Arrow") && connect !== null) {
				const step = event.shiftKey ? 40 : 8;
				const dx = event.key === "ArrowLeft" ? -step : event.key === "ArrowRight" ? step : 0;
				const dy = event.key === "ArrowUp" ? -step : event.key === "ArrowDown" ? step : 0;
				if (dx === 0 && dy === 0) return;
				event.preventDefault();
				const cursor = {
					x: connect.cursor.x + dx,
					y: connect.cursor.y + dy
				};
				connectMove(cursor, nodeAtPoint(editor.graph, cursor));
				return;
			}
			if (event.key.startsWith("Arrow") && editor.selection !== null && editor.selection.kind === "node") {
				const step = event.shiftKey ? 8 : 1;
				const dx = event.key === "ArrowLeft" ? -step : event.key === "ArrowRight" ? step : 0;
				const dy = event.key === "ArrowUp" ? -step : event.key === "ArrowDown" ? step : 0;
				if (dx === 0 && dy === 0) return;
				event.preventDefault();
				const nodeId = editor.selection.id;
				const graph = flushDrafts();
				const node = graph.nodes.find((entry) => entry.id === nodeId);
				if (node === void 0) return;
				const last = nudgeRef.current;
				const merge = last !== null && last.nodeId === nodeId && Date.now() - last.at < 300;
				nudgeRef.current = {
					nodeId,
					at: Date.now()
				};
				const nextPosition = {
					x: node.position.x + dx,
					y: node.position.y + dy
				};
				const next = moveNodes(graph, /* @__PURE__ */ new Map([[nodeId, nextPosition]]));
				applyGraph(next, { record: !merge });
			}
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	});
	const marks = invalidMarks(editor.issues);
	const edgeIssues = {};
	for (const issue of editor.issues) {
		if (issue.edgeId === void 0) continue;
		const bucket = edgeIssues[issue.edgeId] ?? [];
		bucket.push(issue.code);
		edgeIssues[issue.edgeId] = bucket;
	}
	const canUndo = editor.history.past.length > 0;
	const canRedo = editor.history.future.length > 0;
	return /* @__PURE__ */ react.createElement("div", {
		className: "ta-flow-editor",
		"data-mode": mode,
		"data-compact": compact
	}, /* @__PURE__ */ react.createElement(FlowToolbarView, {
		t,
		name: editor.name,
		nameMissing,
		phase: editor.phase,
		saveBlocked,
		justSaved,
		connect,
		graphBroken,
		canPersist,
		canUndo,
		canRedo,
		canAutoLayout: editor.graph.nodes.length >= 2,
		zoom: editor.view.zoom,
		nodeCount: editor.graph.nodes.length,
		edgeCount: editor.graph.edges.length,
		nameInputRef: nameRef,
		onBack: requestClose,
		onNameChange: (value) => {
			setNameMissing(false);
			setEditor((prev) => ({
				...prev,
				name: value
			}));
		},
		onSave: () => {
			save();
		},
		onUndo: undo,
		onRedo: redo,
		onValidate: validate,
		onAutoLayout: runAutoLayout,
		onZoomIn: () => zoomBy(1.1),
		onZoomOut: () => zoomBy(1 / 1.1),
		onZoomReset: zoomReset
	}), editor.issues.length > 0 && /* @__PURE__ */ react.createElement(FlowBannerView, {
		t,
		issues: editor.issues,
		onLocate: locateIssue
	}), saveError !== null && /* @__PURE__ */ react.createElement("div", {
		className: "ta-flow-banner",
		"data-kind": "save-error"
	}, /* @__PURE__ */ react.createElement("p", { className: "ta-flow-banner-title" }, t("flow.editor.saveFailed")), /* @__PURE__ */ react.createElement(ErrorBanner, {
		view: saveError,
		t
	}), /* @__PURE__ */ react.createElement("p", { className: "ta-flow-banner-foot" }, t("flow.editor.saveFailedHint"))), /* @__PURE__ */ react.createElement("p", { className: "ta-flow-help" }, t("flow.connect.help")), /* @__PURE__ */ react.createElement("div", { className: "ta-flow-body" }, /* @__PURE__ */ react.createElement(FlowLibraryView, {
		t,
		graph: editor.graph,
		onAdd: addNodeAtCenter
	}), /* @__PURE__ */ react.createElement(FlowCanvas, {
		t,
		graph: editor.graph,
		selection: editor.selection,
		multi,
		connect,
		marquee,
		view: editor.view,
		invalidNodes: [...marks.nodes],
		invalidEdges: [...marks.edges],
		edgeIssues,
		roleName,
		editingEdge: editing === null ? null : editing.edgeId,
		editingLabel: editing === null ? "" : editing.value,
		canvasRef,
		onZoom: zoomBy,
		onPan: panBy,
		onSelectNode: selectNode,
		onSelectEdge: selectEdge,
		onSelectBackground: selectBackground,
		onBeginNodeDrag: beginNodeDrag,
		onDragNodes: dragNodes,
		onEndNodeDrag: endNodeDrag,
		onMarqueeChange: setMarquee,
		onMarqueeEnd: marqueeEnd,
		onConnectStart: startConnect,
		onConnectMove: connectMove,
		onConnectDrop: connectDrop,
		onConnectCancel: () => setConnect(null),
		onDoubleClickBackground: (event) => {
			const element = canvasRef.current;
			const rect = element === null ? null : element.getBoundingClientRect();
			const screen = {
				x: event.clientX - (rect === null ? 0 : rect.left),
				y: event.clientY - (rect === null ? 0 : rect.top)
			};
			setAddMenu({
				x: screen.x,
				y: screen.y,
				world: screenToWorld(editor.view, screen.x, screen.y)
			});
		},
		onEdgeDoubleClick: startInlineEdit,
		onEdgeHandleDown: startReconnect,
		onNodeKeyDown: (nodeId, event) => {
			if (event.key === "Enter") {
				event.preventDefault();
				event.stopPropagation();
				selectNode(nodeId);
			} else if (event.key === "Delete" || event.key === "Backspace") {
				event.preventDefault();
				event.stopPropagation();
				if (multi.length > 1) requestDeleteSelection();
				else requestDeleteNode(nodeId);
			}
		},
		onInlineLabelChange: (value) => setEditing((prev) => prev === null ? prev : {
			...prev,
			value
		}),
		onInlineLabelCommit: commitInlineEdit,
		onInlineLabelCancel: () => setEditing(null),
		addMenu: addMenu === null ? null : {
			x: addMenu.x,
			y: addMenu.y
		},
		onAddMenuPick: addNodeAtMenu,
		onDropNode: addNodeAt,
		contextMenu,
		onContextMenu: openContextMenu,
		onContextMenuClose: closeContextMenu,
		contextMenuSubOpen: contextSubOpen,
		onContextMenuSubOpen: setContextSubOpen,
		onContextMenuDelete: contextDelete,
		onContextMenuCopy: contextCopy,
		onContextMenuPaste: contextPaste,
		onContextMenuAddNode: contextAddNode,
		clipboardReady: clipboard !== null && clipboard.nodes.length > 0,
		nodeLimitReached: editor.graph.nodes.length >= 40
	}), /* @__PURE__ */ react.createElement(FlowInspectorView, {
		t,
		graph: editor.graph,
		roles: props.roles,
		name: editor.name,
		description: editor.description,
		prompt: editor.prompt,
		selection: editor.selection,
		multi,
		drafts,
		usedByRooms: props.usedByRooms ?? 0,
		compact,
		onGroupChange: (field, value) => setEditor((prev) => field === "name" ? {
			...prev,
			name: value
		} : field === "description" ? {
			...prev,
			description: value
		} : {
			...prev,
			prompt: value
		}),
		onSelect: (selection) => {
			if (selection.kind === "node") selectNode(selection.id);
			else selectEdge(selection.id);
		},
		onNodeFieldChange: (_nodeId, field, value) => setDrafts((prev) => field === "title" ? {
			...prev,
			title: value
		} : {
			...prev,
			prompt: value
		}),
		onNodeFieldBlur: nodeFieldBlur,
		onNodeTypeChange: requestNodeTypeChange,
		onNodeRoleAdd: (nodeId, roleId) => applyGraph(addNodeRole(flushDrafts(), nodeId, roleId)),
		onNodeRoleRemove: (nodeId, roleId) => applyGraph(removeNodeRole(flushDrafts(), nodeId, roleId)),
		onNodeRoleKeepSession: (nodeId, roleId, keepSession) => applyGraph(setNodeRoleKeepSession(flushDrafts(), nodeId, roleId, keepSession)),
		onNodeOutletAdd: (nodeId, targetId) => {
			const result = connectNodes(flushDrafts(), nodeId, targetId);
			if (!result.ok) {
				flash(rejectionText(result, t));
				return;
			}
			applyGraph(result.graph);
			setEditor((prev) => ({
				...prev,
				selection: {
					kind: "edge",
					id: result.edge.id
				}
			}));
		},
		onNodeDelete: requestDeleteNode,
		onMultiDelete: () => removeNodes(multi),
		onEdgeFieldChange: (_edgeId, field, value) => setDrafts((prev) => field === "branchKey" ? {
			...prev,
			branchKey: value
		} : field === "label" ? {
			...prev,
			label: value
		} : {
			...prev,
			description: value
		}),
		onEdgeFieldBlur: edgeFieldBlur,
		onEdgeSetDefault: setDefaultEdge,
		onEdgeReconnect: startReconnect,
		onEdgeDelete: removeEdge
	})), editor.notice !== null && /* @__PURE__ */ react.createElement("div", {
		className: "ta-flow-toast",
		role: "status"
	}, editor.notice), confirm !== null && /* @__PURE__ */ react.createElement(ConfirmDialog, {
		title: confirm.kind === "node" ? t("flow.node.delete") : confirm.kind === "type" ? t("flow.node.changeType") : t("form.discard.title"),
		body: confirm.kind === "node" ? t("flow.node.deleteConfirm", {
			title: confirm.title,
			count: confirm.edges
		}) : confirm.kind === "type" ? t("flow.node.typeChangeConfirm", { count: confirm.affected }) : t("form.discard.body"),
		confirmLabel: confirm.kind === "close" ? t("form.discard.confirm") : confirm.kind === "node" ? t("flow.node.delete") : t("flow.node.changeType"),
		cancelLabel: confirm.kind === "close" ? t("form.discard.cancel") : t("form.cancel"),
		onConfirm: () => {
			const pending = confirm;
			setConfirm(null);
			if (pending.kind === "close") {
				props.onClose();
				return;
			}
			if (pending.kind === "node") {
				removeNodes([pending.nodeId]);
				return;
			}
			confirmTypeChange(pending.nodeId, pending.type);
		},
		onCancel: () => setConfirm(null)
	}));
}
/**
* 编辑器装载骨架（§7.1 / §7.4）：`GET /teams/:id` 在飞时整页占位（工具条条 + 画布块），
* 避免先闪一个空画布再被真实图替换。
*/
function FlowEditorSkeleton({ t }) {
	return /* @__PURE__ */ react.createElement("div", {
		className: "ta-flow-skeleton",
		role: "status",
		"aria-busy": "true",
		"aria-label": t("flow.editor.loading")
	}, /* @__PURE__ */ react.createElement("div", { className: "ta-flow-skeleton-bar" }), /* @__PURE__ */ react.createElement("div", { className: "ta-flow-skeleton-body" }));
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
* 源预分组 → 新建表单的提交草稿：`description` + **团队约定** + **成员顺序**（team_members.sort）。
*
* 兼容：分组没有 `prompt` 字段（M16 之前）→ 归一成 `''`（`teamPromptOf`，§26.5）；形状不认识的
* 成员条目（无 roleId）跳过而不是整包崩。v1.14：会话策略已移除，复制只带 roleIds。
* 不改入参（内部先复制数组再排序）；`name` 省略时保留原名。
*/
function teamDraftFromTeam(team, name) {
	const source = team;
	const roleIds = (Array.isArray(source.roles) ? [...source.roles] : []).filter((entry) => entry !== null && typeof entry === "object" && typeof entry.roleId === "string" && entry.roleId !== "").sort((left, right) => memberSort(left) - memberSort(right)).map((entry) => entry.roleId);
	return {
		name: name ?? source.name ?? "",
		description: source.description ?? "",
		prompt: teamPromptOf(team),
		roleIds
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
/** 预分组复制目标（成员顺序即 team_members.sort；团队约定已归一） */
function teamCopyTarget(team, takenNames) {
	const draft = teamDraftFromTeam(team, nextTeamCopyName(team.name ?? "", takenNames));
	return {
		team: null,
		copyOf: team,
		initialValues: {
			name: draft.name,
			description: draft.description,
			prompt: draft.prompt,
			memberIds: [...draft.roleIds]
		}
	};
}
//#endregion
//#region
/** 区块归属：按**未降级**的原始模式判定（坏图 flow 组仍留在流程区块） */
function teamSectionOf(team) {
	return (team.storedKind ?? team.kind) === "flow" ? "flow" : "plain";
}
/** 坏图 flow 组：原始模式是 flow，但没有可用图（`graphError` 非空） */
function isFlowGraphBroken(team) {
	if (teamSectionOf(team) !== "flow") return false;
	return typeof team.graphError === "string" && team.graphError !== "";
}
/**
* 删除确认正文（§7.2）：flow 组且有房间在用它的快照时追加
* 「（有 N 个房间正在使用它的快照）」——让用户知道删掉不影响已开启房间（快照语义）。
*/
function groupDeleteBody(team, t) {
	const body = t("groups.delete.body");
	const used = team.usedByRooms ?? 0;
	if (teamSectionOf(team) !== "flow" || used <= 0) return body;
	return `${body}${t("groups.delete.usedBy", { count: used })}`;
}
/** 区块空态（两区块各一条整句文案 + 各自的「新建」按钮，§7.2） */
function GroupEmpty(props) {
	return /* @__PURE__ */ react.createElement("div", { className: "ta-group-empty" }, /* @__PURE__ */ react.createElement("p", { className: "ta-group-empty-text" }, props.text), /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-btn",
		onClick: props.onAction
	}, props.actionLabel));
}
/**
* 分组列表装载骨架（§7.4「列表加载：骨架 2 行」）：两行占位，`role="status"` + aria-label
* 给读屏一句话。页面首载时由 config-page 在「分组」视图下渲染。
*/
function GroupsSkeleton({ t }) {
	return /* @__PURE__ */ react.createElement("div", {
		className: "ta-group-skeleton",
		role: "status",
		"aria-busy": "true",
		"aria-label": t("groups.loading")
	}, /* @__PURE__ */ react.createElement("div", { className: "ta-skeleton-row" }), /* @__PURE__ */ react.createElement("div", { className: "ta-skeleton-row" }));
}
/**
* 普通任务组表单（§7.3 精简）：名称* / 身份描述 / 团队约定（6 行 + 实时计数）/ 成员角色。
* - 名称：非空、≤60；身份描述：≤200；团队约定：≤4000（右下计数，trim 后计）；
* - 成员角色：有序列表（上移/下移/移除）+ 添加下拉（只列启用角色），**不强制至少 1 个**；
* - 已删除：会话策略列、lifecycle 文案、流程勾选区（v1.14 起由「流程任务组」承载图）。
*/
function TeamForm(props) {
	const { t, initial } = props;
	const copyOf = props.copyOf;
	const initialValues = props.initialValues ?? teamFormValues(initial);
	const [name, setName] = react.useState(initialValues.name);
	const [description, setDescription] = react.useState(initialValues.description);
	/** 分组级团队约定——空串 = 不注入；开房时固化进房间 */
	const [prompt, setPrompt] = react.useState(initialValues.prompt);
	const [memberIds, setMemberIds] = react.useState([...initialValues.memberIds]);
	const [pendingAdd, setPendingAdd] = react.useState("");
	/** 首次提交后才显示内联校验错误（团队约定/描述这类硬上限例外：即时给） */
	const [attempted, setAttempted] = react.useState(false);
	const [busy, setBusy] = react.useState(false);
	const nameIssue = validateTeamName(name);
	const nameError = attempted && nameIssue !== null ? teamNameIssueText(nameIssue, t, name.trim().length) : null;
	const descriptionIssue = validateTeamDescription(description);
	const descriptionError = descriptionIssue !== null ? teamDescriptionIssueText(description.trim().length, t) : null;
	const promptLength = prompt.trim().length;
	const promptIssue = validateTeamPrompt(prompt);
	const promptError = promptIssue !== null ? teamPromptIssueText(promptLength, t) : null;
	const candidates = selectableRoles(props.roles, memberIds);
	const roleById = react.useMemo(() => new Map(props.roles.map((role) => [role.id, role])), [props.roles]);
	const hasEnabledRoles = props.roles.some((role) => role.enabled);
	const isCopy = copyOf !== void 0;
	const title = isCopy ? t("groups.copy.title") : initial === null || initial === void 0 ? t("groups.plain.form.new") : t("groups.plain.form.edit");
	const values = {
		name,
		description,
		prompt,
		memberIds
	};
	const dirty = props.initialValues !== void 0 ? isTeamFormValuesDirty(props.initialValues, values) : isTeamFormDirty(initial, values);
	const reportDirty = props.onDirtyChange;
	react.useEffect(() => {
		reportDirty?.(dirty);
	}, [dirty, reportDirty]);
	const addPending = () => {
		if (pendingAdd === "" || memberIds.includes(pendingAdd)) return;
		const next = addTeamMember({ memberIds }, pendingAdd);
		setMemberIds(next.memberIds);
		setPendingAdd("");
	};
	const removeMember = (roleId) => {
		const next = removeTeamMember({ memberIds }, roleId);
		setMemberIds(next.memberIds);
	};
	const submit = async (event) => {
		event.preventDefault();
		setAttempted(true);
		if (nameIssue !== null || descriptionIssue !== null || promptIssue !== null) return;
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
	}, /* @__PURE__ */ react.createElement("h3", { className: "ta-form-title" }, title), isCopy && /* @__PURE__ */ react.createElement("p", { className: "ta-form-note" }, t("groups.copy.source", { name: copyOf })), /* @__PURE__ */ react.createElement("label", { className: "ta-field" }, /* @__PURE__ */ react.createElement("span", { className: "ta-field-label" }, t("form.name"), " *"), /* @__PURE__ */ react.createElement("input", {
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
	}), /* @__PURE__ */ react.createElement("span", { className: "ta-field-hint" }, t("team.description.hint")), descriptionError !== null && /* @__PURE__ */ react.createElement("span", {
		className: "ta-field-error",
		role: "alert"
	}, /* @__PURE__ */ react.createElement("span", { className: "ta-field-error-summary" }, descriptionError.summary), /* @__PURE__ */ react.createElement("span", { className: "ta-field-error-hint" }, descriptionError.hint))), /* @__PURE__ */ react.createElement("label", { className: "ta-field ta-field-wide" }, /* @__PURE__ */ react.createElement("span", { className: "ta-field-label" }, t("team.prompt")), /* @__PURE__ */ react.createElement("textarea", {
		className: "ta-input ta-textarea",
		value: prompt,
		onChange: (event) => setPrompt(event.target.value),
		disabled: busy,
		rows: 6
	}), /* @__PURE__ */ react.createElement("span", { className: "ta-field-hint" }, t("team.prompt.count", {
		count: promptLength,
		max: TEAM_PROMPT_MAX_LENGTH
	})), /* @__PURE__ */ react.createElement("span", { className: "ta-field-hint" }, t("team.prompt.hint")), promptError !== null && /* @__PURE__ */ react.createElement("span", {
		className: "ta-field-error",
		role: "alert"
	}, /* @__PURE__ */ react.createElement("span", { className: "ta-field-error-summary" }, promptError.summary), /* @__PURE__ */ react.createElement("span", { className: "ta-field-error-hint" }, promptError.hint))), /* @__PURE__ */ react.createElement("div", { className: "ta-field ta-field-wide" }, /* @__PURE__ */ react.createElement("span", { className: "ta-field-label" }, t("team.members.label")), /* @__PURE__ */ react.createElement("span", { className: "ta-field-hint" }, t("team.members.hint")), memberIds.length === 0 ? /* @__PURE__ */ react.createElement("p", { className: "ta-form-note" }, t("team.members.empty")) : /* @__PURE__ */ react.createElement("ul", { className: "ta-members" }, memberIds.map((roleId, index) => {
		const role = roleById.get(roleId);
		return /* @__PURE__ */ react.createElement("li", {
			key: roleId,
			className: "ta-member",
			"data-disabled": role?.enabled === false ? "true" : "false"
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
		}, t("team.members.remove"))));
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
* 普通任务组卡片区（空态判定 + 卡片 / 内联表单编排）：抽成无 hook 的渲染函数，视图与测试共用。
*
* 手风琴式（与角色视图同构）：表单与卡片在**同一条** `<ul class="ta-cards">` 里，表单放 `<li>`
* 中按位置插槽（`logic.teamFormSlot`）：编辑第 N 项 → 表单替换该卡片；新建 → 置顶；复制 → 源后。
*/
function renderTeamCards(props) {
	const { t } = props;
	if (props.teams.length === 0 && props.editing === null) return /* @__PURE__ */ react.createElement(GroupEmpty, {
		text: t("groups.plain.empty"),
		actionLabel: t("groups.plain.new"),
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
		}, t("groups.plain.edit")), /* @__PURE__ */ react.createElement("button", {
			type: "button",
			className: "ta-btn",
			onClick: () => props.onCopy(team)
		}, t("groups.copy")), /* @__PURE__ */ react.createElement("button", {
			type: "button",
			className: "ta-btn ta-btn-ghost-danger",
			onClick: () => props.onDelete(team)
		}, t("groups.delete")))), team.description !== "" && /* @__PURE__ */ react.createElement("p", { className: "ta-card-desc" }, team.description), /* @__PURE__ */ react.createElement("div", { className: "ta-team-members" }, team.roles.length === 0 ? /* @__PURE__ */ react.createElement("span", { className: "ta-team-members-empty" }, t("teams.noMembers")) : /* @__PURE__ */ react.createElement(react.Fragment, null, /* @__PURE__ */ react.createElement("span", {
			className: "ta-team-dots",
			"aria-hidden": "true"
		}, enabled.map((entry) => /* @__PURE__ */ react.createElement(ColorDot, {
			key: entry.roleId,
			color: entry.color,
			title: entry.name
		}))), /* @__PURE__ */ react.createElement("span", { className: "ta-team-count" }, t("teams.members", { count: enabled.length })), disabledCount > 0 && /* @__PURE__ */ react.createElement("span", { className: "ta-team-count" }, t("teams.members.disabled", { count: disabledCount })), enabled.length > 0 && /* @__PURE__ */ react.createElement("span", {
			className: "ta-team-names",
			title: enabled.map((entry) => entry.name).join(", ")
		}, enabled.map((entry) => entry.name).join(", "))))));
	});
	if (slot !== null && !slot.replace && slot.index >= props.teams.length) items.push(formItem);
	return /* @__PURE__ */ react.createElement("ul", { className: "ta-cards" }, items);
}
/**
* 流程任务组卡片区（§7.2）：徽标「N 节点 · M 分支」+「成员由节点推导：…」+
* 「被 N 个房间使用（快照运行）」（0 个房间不占位）。坏图组的徽标位显示「流程图损坏」，
* 并**不再**显示节点/分支数（读不出来的图报 0 会误导）；坏图组的「复制」禁用
* （没有可拷贝的图，复制只会造出半个组），title 说明原因。
*/
function renderFlowCards(props) {
	const { t } = props;
	if (props.teams.length === 0) return /* @__PURE__ */ react.createElement(GroupEmpty, {
		text: t("groups.flow.empty"),
		actionLabel: t("groups.flow.new"),
		onAction: props.onNew
	});
	return /* @__PURE__ */ react.createElement("ul", { className: "ta-cards" }, props.teams.map((row) => {
		const broken = isFlowGraphBroken(row);
		const used = row.usedByRooms ?? 0;
		const memberNames = row.roles.map((entry) => entry.name).join("、");
		return /* @__PURE__ */ react.createElement("li", {
			key: row.id,
			className: "ta-card",
			"data-kind": "flow"
		}, /* @__PURE__ */ react.createElement("div", { className: "ta-card-head" }, /* @__PURE__ */ react.createElement("span", { className: "ta-card-name" }, row.name), /* @__PURE__ */ react.createElement("span", { className: "ta-card-actions" }, /* @__PURE__ */ react.createElement("button", {
			type: "button",
			className: "ta-btn",
			onClick: () => props.onEditFlow(row)
		}, t("flow.editGraph")), /* @__PURE__ */ react.createElement("button", {
			type: "button",
			className: "ta-btn",
			disabled: broken || props.copying === true,
			title: broken ? t("groups.copy.brokenHint") : void 0,
			onClick: () => props.onCopy(row)
		}, t("groups.copy")), /* @__PURE__ */ react.createElement("button", {
			type: "button",
			className: "ta-btn ta-btn-ghost-danger",
			onClick: () => props.onDelete(row)
		}, t("groups.delete")))), row.description !== "" && /* @__PURE__ */ react.createElement("p", { className: "ta-card-desc" }, row.description), /* @__PURE__ */ react.createElement("div", { className: "ta-flow-card-meta" }, broken ? /* @__PURE__ */ react.createElement("span", {
			className: "ta-badge",
			"data-kind": "flow-broken",
			title: row.graphError ?? ""
		}, t("groups.flow.broken")) : /* @__PURE__ */ react.createElement("span", null, t("groups.flow.meta", {
			nodes: row.nodeCount ?? 0,
			edges: row.edgeCount ?? 0
		})), !broken && memberNames !== "" && /* @__PURE__ */ react.createElement("span", {
			className: "ta-flow-card-members",
			title: t("flow.members.derived")
		}, t("groups.flow.members", { names: memberNames })), used > 0 && /* @__PURE__ */ react.createElement("span", null, t("groups.usedBy", { count: used }))));
	}));
}
/**
* 分组视图（v1.14 / M28-4）：两区块列表 + 普通组内联表单 + 删除确认。
* - 普通组的新建/编辑/复制/删除都在本视图内完成（保存走 `POST/PUT /teams`，`kind` 缺省 plain）；
* - 流程组的编辑/新建交给 config-page 的整页编辑器（`onOpenFlowEditor`），本视图只做列表与删除；
* - 复制两种模式共用 `requestCopy`（D70：预填新建表单，保存才创建）。
*/
function GroupsView(props) {
	const { t, api } = props;
	const [editing, setEditing] = react.useState(null);
	const [deleting, setDeleting] = react.useState(null);
	const [deleteBusy, setDeleteBusy] = react.useState(false);
	/** flow 组复制在飞（POST /teams/duplicate）：按钮置灰防双击 */
	const [copying, setCopying] = react.useState(false);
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
	const plainTeams = props.teams.filter((team) => teamSectionOf(team) === "plain");
	const flowTeams = props.teams.filter((team) => teamSectionOf(team) === "flow");
	const closeForm = () => {
		setEditing(null);
		setError(null);
	};
	/**
	* 切换编辑对象（新建/编辑/复制都走这里）：脏则先确认。
	* 口径沿用既有「新建 → 新建」：目标 id 都为 null 时不弹确认、未保存草稿静默丢弃。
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
	* flow 组复制（M28-4 修正，§7.2 / §2.4）：走 `POST /teams/duplicate` **立即创建**——
	* Host 深拷贝图（节点/边 id 重生）并按图重建名册，所以副本仍是**流程组**、图不丢。
	* 与 plain 组「预填新建表单、保存才创建」（D70）是两条刻意的路径：
	* plain 组没有图，预填表单可让用户在保存前改成员；flow 组的图无法在普通表单里表达，
	* 预填就会退化成「保存后落成 plain 组、图静默丢失」。
	* 失败只出 ErrorBanner（不打开任何表单）。
	*/
	const duplicateFlowGroup = async (team) => {
		if (isFlowGraphBroken(team)) return;
		setNotice(null);
		setError(null);
		setCopying(true);
		try {
			const result = await api.duplicateTeam(team.id);
			if (result.ok) {
				setNotice(t("groups.copied", { name: result.name === "" ? team.name : result.name }));
				return;
			}
			setError(result.error);
		} finally {
			setCopying(false);
		}
	};
	/**
	* 复制入口（两种模式共用同一个按钮语义、两条实现）：
	* - plain：打开**新建**分组表单并按源分组预填（不落库，取消零副作用）；
	* - flow：立即 `POST /teams/duplicate`（见 `duplicateFlowGroup`），不打开表单。
	*/
	const requestCopy = (team) => {
		if (teamSectionOf(team) === "flow") {
			duplicateFlowGroup(team);
			return;
		}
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
			setNotice(t("groups.deleted", { name: deleting.name }));
			setDeleting(null);
			return;
		}
		setError(result.error);
	};
	const openFlowEditor = props.onOpenFlowEditor;
	return /* @__PURE__ */ react.createElement("div", { className: "ta-view ta-groups" }, error !== null && /* @__PURE__ */ react.createElement(ErrorBanner, {
		view: classifyTaError(error),
		t
	}), notice !== null && /* @__PURE__ */ react.createElement(NoticeLine, { text: notice }), /* @__PURE__ */ react.createElement("section", {
		className: "ta-group-section",
		"data-kind": "plain",
		"aria-label": t("groups.plain.title")
	}, /* @__PURE__ */ react.createElement("div", { className: "ta-view-head" }, /* @__PURE__ */ react.createElement("span", { className: "ta-view-title" }, t("groups.plain.title"), /* @__PURE__ */ react.createElement("span", { className: "ta-view-hint" }, t("groups.plain.hint"))), /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-btn ta-btn-primary",
		onClick: () => requestEdit({ team: null })
	}, t("groups.plain.new"))), renderTeamCards({
		t,
		teams: plainTeams,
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
	})), /* @__PURE__ */ react.createElement("section", {
		className: "ta-group-section",
		"data-kind": "flow",
		"aria-label": t("groups.flow.title")
	}, /* @__PURE__ */ react.createElement("div", { className: "ta-view-head" }, /* @__PURE__ */ react.createElement("span", { className: "ta-view-title" }, t("groups.flow.title"), /* @__PURE__ */ react.createElement("span", { className: "ta-view-hint" }, t("groups.flow.hint"))), /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-btn ta-btn-primary",
		onClick: () => openFlowEditor?.({ mode: "create" })
	}, t("groups.flow.new"))), renderFlowCards({
		t,
		teams: flowTeams,
		copying,
		onNew: () => openFlowEditor?.({ mode: "create" }),
		onEditFlow: (team) => openFlowEditor?.({
			mode: "edit",
			teamId: team.id
		}),
		onCopy: requestCopy,
		onDelete: (team) => {
			setNotice(null);
			setError(null);
			setDeleting(team);
		}
	})), pendingEdit !== null && /* @__PURE__ */ react.createElement(ConfirmDialog, {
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
	}), deleting !== null && /* @__PURE__ */ react.createElement(ConfirmDialog, {
		title: t("groups.delete.title", { name: deleting.name }),
		body: groupDeleteBody(deleting, t),
		confirmLabel: t("groups.delete.confirm"),
		cancelLabel: t("groups.delete.cancel"),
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
/** 详情行 → Team（编辑器 props 要 Team 形状；坏图组没有 graph，按 null 传） */
function teamOfDetail(row) {
	return {
		...row,
		graph: row.graph ?? null
	};
}
/**
* TeamAgents 配置页根组件。
* @param props - `t` 由 main 槽位按 `locale: NS` 下发（translateOf 包过兜底）；
*   `sessionApi` 由 client 注入（新建配置会话；省略 = 不渲染该按钮，测试/旧宿主安全）。
*/
function TeamAgentsConfigPage(props) {
	const { t, sessionApi } = props;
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
	/** 两个视图各自的「有未保存表单」状态（切视图会卸载视图 → 表单静默消失） */
	const [viewDirty, setViewDirty] = react.useState({
		roles: false,
		groups: false
	});
	/** 等确认的视图切换目标（null = 没有待确认） */
	const [pendingView, setPendingView] = react.useState(null);
	/** 整页流程编辑器（null = 列表态；非 null 时 `.ta-layout` 被编辑器整页替换，页头保留） */
	const [editor, setEditor] = react.useState(null);
	const [editorPhase, setEditorPhase] = react.useState("ready");
	const [editorTeam, setEditorTeam] = react.useState(null);
	const [editorError, setEditorError] = react.useState(null);
	/** 等确认的「打开编辑器」（普通组表单有未保存修改时先确认，卸载会丢表单） */
	const [pendingEditor, setPendingEditor] = react.useState(null);
	/** 「新建配置会话」的兜底提示（当前 DSH 不支持直接开新会话时复制提示词的结果） */
	const [sessionNotice, setSessionNotice] = react.useState(null);
	/** 编辑器装载轮次：关闭/换目标后，在飞的 GET 响应作废 */
	const editorSeq = react.useRef(0);
	const onRolesDirty = react.useCallback((dirty) => {
		setViewDirty((current) => current.roles === dirty ? current : {
			...current,
			roles: dirty
		});
	}, []);
	const onGroupsDirty = react.useCallback((dirty) => {
		setViewDirty((current) => current.groups === dirty ? current : {
			...current,
			groups: dirty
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
	/** 兜底提示 3 秒后自动消失（与复制路径同一节奏） */
	react.useEffect(() => {
		if (sessionNotice === null) return;
		const timer = setTimeout(() => setSessionNotice(null), PATH_TOAST_CLEAR_MS);
		return () => clearTimeout(timer);
	}, [sessionNotice]);
	/**
	* 「新建配置会话」（§39）：在创造模式开一个空白会话并预填提示词。
	* 旧宿主没有 `uiWorkspace.startSession` 时退化成复制提示词，并给出提示。
	*/
	const startConfigSession = react.useCallback(() => {
		if (sessionApi === void 0) return;
		const snapshot = {
			roleCount: roles.length,
			teamCount: teams.length,
			flows: teams.filter((team) => teamSectionOf(team) === "flow").map((team) => ({
				name: team.name,
				nodeCount: team.nodeCount ?? 0
			}))
		};
		if (sessionApi.start(snapshot) === "started") return;
		(async () => {
			const outcome = await copyTextToClipboard(sessionApi.prompt(snapshot), resolveClipboard());
			setSessionNotice(outcome === "copied" ? "copied" : "failed");
		})();
	}, [
		sessionApi,
		roles.length,
		teams
	]);
	/** 真正切视图：重置两侧脏标记（旧视图即将卸载，表单随组件销毁） */
	const switchView = (next) => {
		setViewDirty({
			roles: false,
			groups: false
		});
		setView(next);
	};
	/** 导航点击：当前视图有未保存表单时先确认（与 P1-7 同主题） */
	const requestView = (next) => {
		if (next === view) return;
		if (viewDirty[view]) {
			setPendingView(next);
			return;
		}
		switchView(next);
	};
	/**
	* 真正打开编辑器：先切到整页（置 `editor`），编辑态再 `GET /teams/:id` 装图。
	* - 创建态：**不发请求**，直接进空图编辑器（§7.1）；
	* - 装载中：`FlowEditorSkeleton`（§7.4）；
	* - 失败：顶部 ErrorBanner + 空画布（不把列表内容写进编辑器）。
	*/
	const openEditorNow = react.useCallback(async (target) => {
		const seq = ++editorSeq.current;
		setViewDirty({
			roles: false,
			groups: false
		});
		setEditor(target);
		setEditorTeam(null);
		setEditorError(null);
		if (target.mode === "create") {
			setEditorPhase("ready");
			return;
		}
		setEditorPhase("loading");
		try {
			const response = await taJson(`/teams/${encodeURIComponent(target.teamId)}`);
			if (seq !== editorSeq.current) return;
			setEditorTeam(response.team ?? null);
			setEditorPhase("ready");
		} catch (error) {
			if (seq !== editorSeq.current) return;
			setEditorError(error);
			setEditorPhase("failed");
		}
	}, []);
	/** 打开编辑器的入口：普通组表单有未保存修改时先确认（整页替换会卸载它） */
	const requestOpenEditor = (target) => {
		if (viewDirty.groups) {
			setPendingEditor(target);
			return;
		}
		openEditorNow(target);
	};
	/** 关闭编辑器：回分组列表（编辑器内的未保存修改确认已由 FlowEditor 自己做） */
	const closeEditor = react.useCallback(() => {
		editorSeq.current += 1;
		setEditor(null);
		setEditorTeam(null);
		setEditorError(null);
		setEditorPhase("ready");
		setViewDirty({
			roles: false,
			groups: false
		});
	}, []);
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
			deleteTeam: (id) => mutate(`/teams/${encodeURIComponent(id)}`, "DELETE"),
			duplicateTeam: async (sourceId) => {
				const result = await duplicateTeamVia((suffix, body) => taJson(suffix, {
					method: "POST",
					body
				}), sourceId);
				if (result.ok) await load(false);
				return result;
			}
		};
	}, [load]);
	/**
	* 流程编辑器的写入口（§8.1 的 `api`）：`POST/PUT /teams` 带 `kind:'flow'` + graph。
	* P1-1：create 的回执必须把 `team.id` 带回来，编辑器保存成功后切到 PUT 同一 id
	* （否则「新建 → 保存 → 再保存」会 POST 出第二条同名流程组）。
	*/
	const flowApi = react.useMemo(() => {
		const createFlowTeam = async (draft) => {
			try {
				const response = await taJson("/teams", {
					method: "POST",
					body: draft
				});
				await load(false);
				const id = response?.team?.id;
				return {
					ok: true,
					teamId: typeof id === "string" && id !== "" ? id : null
				};
			} catch (error) {
				return {
					ok: false,
					error
				};
			}
		};
		const updateFlowTeam = async (id, draft) => {
			try {
				await taJson(`/teams/${encodeURIComponent(id)}`, {
					method: "PUT",
					body: draft
				});
				await load(false);
				return {
					ok: true,
					teamId: id
				};
			} catch (error) {
				return {
					ok: false,
					error
				};
			}
		};
		return {
			createFlowTeam,
			updateFlowTeam
		};
	}, [load]);
	/** 编辑器的图坏了（detail 只有 graphError）：空画布 + 顶部红色 banner（§7.4） */
	const editorGraphError = editorTeam !== null && isFlowGraphBroken(editorTeam) && typeof editorTeam.graphError === "string" ? editorTeam.graphError : null;
	const inEditor = editor !== null;
	return /* @__PURE__ */ react.createElement("div", { className: "ta-page" }, /* @__PURE__ */ react.createElement(Styles, null), /* @__PURE__ */ react.createElement("header", { className: "ta-header" }, /* @__PURE__ */ react.createElement("div", { className: "ta-header-main" }, /* @__PURE__ */ react.createElement("h2", { className: "ta-title" }, t("page.title")), /* @__PURE__ */ react.createElement("p", { className: "ta-subtitle" }, t("page.subtitle"))), /* @__PURE__ */ react.createElement("div", { className: "ta-header-side" }, sessionApi !== void 0 && !inEditor && /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-btn",
		onClick: startConfigSession,
		disabled: phase !== "ready",
		title: t("page.newSessionHint")
	}, t("page.newSession")), sessionNotice !== null && /* @__PURE__ */ react.createElement("span", {
		className: "ta-stat",
		role: "status"
	}, t(sessionNotice === "copied" ? "page.newSessionCopied" : "page.newSessionCopyFailed")), phase === "ready" && stateInfo !== null && !inEditor && /* @__PURE__ */ react.createElement("span", { className: "ta-stat" }, t("page.statLine", {
		roles: stateInfo.counts.roles,
		teams: stateInfo.counts.teams
	})), /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-btn",
		onClick: () => void refresh(),
		disabled: phase === "loading" || refreshing || inEditor,
		"aria-busy": refreshing
	}, refreshing ? t("page.refreshing") : t("page.refresh")))), inEditor ? /* @__PURE__ */ react.createElement("div", { className: "ta-editor-page" }, editorError !== null && /* @__PURE__ */ react.createElement(ErrorBanner, {
		view: classifyTaError(editorError),
		t
	}), editorGraphError !== null && /* @__PURE__ */ react.createElement("div", {
		className: "ta-error",
		role: "alert"
	}, /* @__PURE__ */ react.createElement("p", { className: "ta-error-summary" }, t("groups.flow.broken")), /* @__PURE__ */ react.createElement("p", { className: "ta-error-detail" }, `${editorGraphError}\n${t("flow.editor.graphBrokenHint")}`)), editorPhase === "loading" ? /* @__PURE__ */ react.createElement(FlowEditorSkeleton, { t }) : /* @__PURE__ */ react.createElement(FlowEditor, {
		t,
		roles,
		team: editorTeam === null ? void 0 : teamOfDetail(editorTeam),
		mode: editor.mode,
		api: flowApi,
		onClose: closeEditor,
		onSaved: () => void load(false),
		storedKind: editorTeam?.storedKind ?? editorTeam?.kind,
		graphError: editorGraphError,
		usedByRooms: editorTeam?.usedByRooms ?? 0
	})) : /* @__PURE__ */ react.createElement(react.Fragment, null, phase === "failed" && /* @__PURE__ */ react.createElement("div", { className: "ta-phase-error" }, /* @__PURE__ */ react.createElement(ErrorBanner, {
		view: classifyTaError(loadError),
		t
	}), /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-btn ta-btn-primary",
		onClick: () => void load(true)
	}, t("page.retry"))), phase === "unavailable" && /* @__PURE__ */ react.createElement(UnavailablePanel, {
		t,
		reason: stateInfo?.reason ?? null,
		onRetry: () => void load(true)
	}), (phase === "loading" || phase === "ready") && /* @__PURE__ */ react.createElement("div", { className: "ta-layout" }, /* @__PURE__ */ react.createElement("nav", {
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
		"data-active": view === "groups",
		onClick: () => requestView("groups")
	}, /* @__PURE__ */ react.createElement("span", { className: "ta-nav-label" }, t("nav.groups")), /* @__PURE__ */ react.createElement("span", { className: "ta-nav-count" }, teams.length))), /* @__PURE__ */ react.createElement("section", { className: "ta-content" }, phase === "loading" ? view === "roles" ? /* @__PURE__ */ react.createElement(LoadingState, { text: t("page.loading") }) : /* @__PURE__ */ react.createElement(GroupsSkeleton, { t }) : view === "roles" ? /* @__PURE__ */ react.createElement(RolesView, {
		t,
		roles,
		models,
		api,
		onDirtyChange: onRolesDirty
	}) : /* @__PURE__ */ react.createElement(GroupsView, {
		t,
		roles,
		teams,
		api,
		onDirtyChange: onGroupsDirty,
		onOpenFlowEditor: requestOpenEditor
	})))), pendingView !== null && /* @__PURE__ */ react.createElement(ConfirmDialog, {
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
	}), pendingEditor !== null && /* @__PURE__ */ react.createElement(ConfirmDialog, {
		title: t("form.discard.title"),
		body: t("form.discard.body"),
		confirmLabel: t("form.discard.confirm"),
		cancelLabel: t("form.discard.cancel"),
		onConfirm: () => {
			const next = pendingEditor;
			setPendingEditor(null);
			openEditorNow(next);
		},
		onCancel: () => setPendingEditor(null)
	}));
}
//#endregion
//#region
var MEMBER_STATUSES$1 = /* @__PURE__ */ new Set([
	"not_started",
	"reset",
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
	const meta = {};
	if (mentions !== void 0) meta.mentions = mentions;
	if (toRole !== void 0) meta.to_role = toRole;
	if (artifacts !== void 0) meta.artifacts = artifacts;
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
	const memberStatus = rawStatus !== null && MEMBER_STATUSES$1.has(rawStatus) ? rawStatus : "error";
	const rawStatusKind = readString(raw.statusKind);
	const statusKind = rawStatusKind !== null && MEMBER_DISPLAY_STATUSES.has(rawStatusKind) ? rawStatusKind : memberStatus;
	const model = readString(raw.model);
	if (model === null) return null;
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
	if (agentPreset !== void 0) entry.agentPreset = agentPreset;
	return entry;
}
/** 八态词表（§6.4 `nodeStatus`；越界/缺失按契约不符拒绝——状态条没有「未知态」可画） */
var NODE_STATUSES = /* @__PURE__ */ new Set([
	"idle",
	"waiting_dispatch",
	"running",
	"waiting_branch",
	"done",
	"retrying",
	"paused",
	"ended"
]);
/** 结束原因词表（§6.4 `endReason`；越界值按 null——只影响折叠文案，不值得整包降级） */
var END_REASONS = /* @__PURE__ */ new Set([
	"end-node",
	"stopped",
	"broken-graph"
]);
/** 非负安全整数（nodeIndex / nodeCount / loopCount 用；坏值 → null 由调用方拒绝整包） */
function readCount(value) {
	return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}
/**
* 房间 `flow` 视图的防御解析（M28-6 / §6.4，**新增替代 M26 的 parseRoomFlow**）：
* - `kind !== 'flow'`（普通任务组 / 旧房间 / 字段缺失）→ `{kind:'plain'}`；
* - **核心字段**缺失或类型不对（groupName/graphOk/nodeId/nodeIndex/nodeCount/nodeStatus/
*   nodeOrder/visitCounts/roles/branches/pending/loopCount）→ `{kind:'plain'}`：状态条宁可
*   整块不渲染，也不拿半截数据画轨道（节点推进会错位、进度会撒谎）；
* - **展示型字段**（nodeTitle/graphError/三个时间戳/endReason/nodePrompt/task/outputs/
*   startNodeId）缺失或
*   类型不对按空值归一——它们不影响推进的正确性；
* - M28-7 新增的 `pauseReason` / `failedNodes` 同样按展示型容错：缺失 → `null` / `[]`，
*   **不**整包降级（v1.13 快照 / 旧 Host 仍能画状态条，只是暂停 tooltip 与 `!` 退化）；
* - 行数组（nodeOrder/roles/branches/outputs）与 visitCounts **按行容错**：坏行/坏计数跳过，
*   与 roster 同口径（一行畸形不该让状态条整块消失）。
*/
function parseRoomFlowView(raw) {
	const plain = { kind: "plain" };
	if (!isObject(raw) || raw.kind !== "flow") return plain;
	const groupName = readString(raw.groupName);
	if (groupName === null) return plain;
	if (typeof raw.graphOk !== "boolean") return plain;
	if (!Object.hasOwn(raw, "nodeId")) return plain;
	if (raw.nodeId !== null && typeof raw.nodeId !== "string") return plain;
	const nodeId = raw.nodeId;
	const nodeIndex = readCount(raw.nodeIndex);
	if (nodeIndex === null) return plain;
	const nodeCount = readCount(raw.nodeCount);
	if (nodeCount === null) return plain;
	const nodeStatus = readString(raw.nodeStatus);
	if (nodeStatus === null || !NODE_STATUSES.has(nodeStatus)) return plain;
	if (!Array.isArray(raw.nodeOrder)) return plain;
	if (!isObject(raw.visitCounts) || Array.isArray(raw.visitCounts)) return plain;
	if (!Array.isArray(raw.roles)) return plain;
	if (!Array.isArray(raw.branches)) return plain;
	if (typeof raw.pending !== "boolean") return plain;
	const loopCount = readCount(raw.loopCount);
	if (loopCount === null) return plain;
	const nodeOrder = [];
	for (const row of raw.nodeOrder) {
		if (!isObject(row)) continue;
		const id = readString(row.id);
		const title = readString(row.title);
		if (id === null || title === null) continue;
		nodeOrder.push({
			id,
			title
		});
	}
	const visitCounts = {};
	for (const [id, value] of Object.entries(raw.visitCounts)) {
		const count = readCount(value);
		if (count === null) continue;
		visitCounts[id] = count;
	}
	const roles = [];
	for (const row of raw.roles) {
		if (!isObject(row)) continue;
		const roleId = readString(row.roleId);
		const name = readString(row.name);
		if (roleId === null || name === null) continue;
		const memberStatus = readString(row.memberStatus) ?? "not_started";
		roles.push({
			roleId,
			name,
			keepSession: row.keepSession === true,
			memberStatus
		});
	}
	const branches = [];
	for (const row of raw.branches) {
		if (!isObject(row)) continue;
		const key = readString(row.key);
		if (key === null || key === "") continue;
		branches.push({
			key,
			label: readString(row.label),
			description: readString(row.description),
			isDefault: row.isDefault === true
		});
	}
	const outputs = [];
	if (Array.isArray(raw.outputs)) for (const row of raw.outputs) {
		if (!isObject(row)) continue;
		const roleName = readString(row.roleName);
		const content = readString(row.content);
		const ts = readString(row.ts);
		if (roleName === null || content === null || ts === null) continue;
		outputs.push({
			roleName,
			content,
			ts
		});
	}
	const endReason = readString(raw.endReason);
	const failedNodes = [];
	if (Array.isArray(raw.failedNodes)) {
		for (const item of raw.failedNodes) if (typeof item === "string" && item !== "") failedNodes.push(item);
	}
	return {
		kind: "flow",
		groupName,
		graphOk: raw.graphOk,
		graphError: readString(raw.graphError),
		nodeId,
		nodeTitle: readString(raw.nodeTitle),
		nodeIndex,
		nodeCount,
		nodeStatus,
		nodeStartedAt: readString(raw.nodeStartedAt),
		startedAt: readString(raw.startedAt),
		endedAt: readString(raw.endedAt),
		endReason: endReason !== null && END_REASONS.has(endReason) ? endReason : null,
		nodePrompt: readString(raw.nodePrompt) ?? "",
		roles,
		branches,
		outputs,
		nodeOrder,
		startNodeId: readString(raw.startNodeId),
		visitCounts,
		loopCount,
		pending: raw.pending,
		task: readString(raw.task) ?? "",
		pauseReason: readString(raw.pauseReason),
		failedNodes
	};
}
/**
* GET /sessions/:id 响应体 → RoomState；非契约形状（含非对象/缺字段/类型不对）→ null。
* M5-2 #25：**roster 按单条容错**——坏行（缺身份字段 / 缺 model）跳过，不再让整个 state 解析
* 失败。否则一行畸形会让 enabled 永远读不到 → 群聊页签/@按钮永不注册（整房间不可用）。
* 一条都解析不出来时 roster 为空数组，enabled/locked/counts/消息流照常工作。
* M28-6：`flow` 同口径——解析不出来按 `{kind:'plain'}` 降级（状态条整块不渲染），
* 不让它拖垮房间面。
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
		flow: parseRoomFlowView(body.flow)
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
* reset-team 响应 → 回执；非契约形状（ok 非 true / 计数缺失或为负 / 非整数）→ null
* （调用方按「拿不到契约体」当失败提示，与 parseInterruptResult 同口径）。
* `systemSeq` 不消费：群内播报随下一拍消息轮询落地。
*/
function parseResetTeamReceipt(body) {
	if (!isObject(body) || body.ok !== true) return null;
	const cleared = readNonNegativeInt(body.cleared);
	const interrupted = readNonNegativeInt(body.interrupted);
	if (cleared === null || interrupted === null) return null;
	return {
		cleared,
		interrupted
	};
}
/** 非负安全整数读取（回执计数用；坏值 → null） */
function readNonNegativeInt(value) {
	return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}
/**
* 调 reset-team REST 并把结果折叠成 outcome——**绝不抛错**（行内三段式提示，不弹窗）。
* 失败文案复用与成员停止按钮同一套 `interruptFailureText`（summary + hint 两行）。
*/
async function requestResetTeam(api, sessionId, t) {
	try {
		const receipt = parseResetTeamReceipt(await api.resetTeam(sessionId));
		if (receipt === null) return {
			kind: "failed",
			message: t("members.resetTeam.failed")
		};
		return {
			kind: "ok",
			receipt
		};
	} catch (error) {
		return {
			kind: "failed",
			message: interruptFailureText(classifyTaError(error), t)
		};
	}
}
/** 重置成功提示（带服务端计数） */
function resetTeamNoticeText(receipt, t) {
	return t("members.resetTeam.done", {
		cleared: receipt.cleared,
		interrupted: receipt.interrupted
	});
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
/** 把浮层子树挂到 document.body（无 document 时内联） */
function OverlayLayer({ children }) {
	if (typeof document === "undefined" || document.body === void 0 || document.body === null) return /* @__PURE__ */ react.createElement(react.Fragment, null, children);
	return (0, react_dom.createPortal)(/* @__PURE__ */ react.createElement(react.Fragment, null, children), document.body);
}
//#endregion
//#region
/** 行内插入失败文案的自动清除时长（P1-2：3s 后消失，不长期占位） */
var INSERT_ERROR_CLEAR_MS = 3e3;
/** 重置团队成功提示的自动清除时长（与进度条/成员栏提示同档） */
var RESET_TEAM_NOTICE_CLEAR_MS = 3e3;
/**
* 「重置团队」按钮的纯视图（M28-6 / §4；静态渲染直测）：确认弹层由容器持有，这里只摆按钮
* 与两行反馈。`busy` 时按钮 disabled（防双击），成功提示 3s 自动清（容器负责计时）。
*/
function ResetTeamButtonView(props) {
	const { t } = props;
	const error = props.error ?? null;
	const notice = props.notice ?? null;
	return /* @__PURE__ */ react.createElement("div", { className: "ta-memberbar-reset" }, /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-btn ta-btn-mini ta-btn-ghost-danger ta-memberbar-reset-btn",
		disabled: props.busy === true,
		title: t("members.resetTeam"),
		"aria-label": t("members.resetTeam"),
		onClick: props.onOpen
	}, props.busy === true ? t("members.resetTeam.busy") : t("members.resetTeam")), error !== null && /* @__PURE__ */ react.createElement("p", {
		className: "ta-memberbar-reset-error",
		role: "alert",
		title: error
	}, error), notice !== null && /* @__PURE__ */ react.createElement("p", {
		className: "ta-memberbar-reset-notice",
		role: "status",
		title: notice
	}, notice));
}
/**
* 「重置团队」按钮（M28-6 / §4；D59 的房间级动作，对**所有**房间可用）：
* M28-1 删 `pipeline-bar.tsx` 时把它连带删掉了，但它不是流水线能力——§34.7 要求成员栏行为
* 与旧版一致，所以按旧口径放回成员栏头部（设计 §22.9 允许放成员栏头部；那样流水线未声明时
* 也照样可达）。
*
* 交互与成员栏停止按钮同口径：确认弹层 → POST `/sessions/:id/reset-team`（REST 自 v1.13 起
* 就在）→ 成功 onChanged()（RoomTracker.refresh 对齐名册，群内「本轮结束」system 随下一拍
* 轮询落地）+ 本地计数提示；失败给行内三段式（不弹窗、不阻塞其余操作）；切会话丢弃迟到 resolve。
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
		}, RESET_TEAM_NOTICE_CLEAR_MS);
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
			const outcome = await requestResetTeam(api, sessionId, t);
			busyRef.current = false;
			if (sessionRef.current !== sessionId) return;
			setBusy(false);
			if (outcome.kind === "failed") {
				setError(outcome.message);
				return;
			}
			setNotice(resetTeamNoticeText(outcome.receipt, t));
			props.onChanged?.();
		})();
	}, [
		props.api,
		props.onChanged,
		props.sessionId,
		t
	]);
	if (props.api === void 0 || props.sessionId === void 0) return null;
	return /* @__PURE__ */ react.createElement(react.Fragment, null, /* @__PURE__ */ react.createElement(ResetTeamButtonView, {
		t,
		busy,
		error,
		notice,
		onOpen: () => {
			setConfirming(true);
		}
	}), confirming && /* @__PURE__ */ react.createElement(OverlayLayer, null, /* @__PURE__ */ react.createElement(ConfirmDialog, {
		title: t("members.resetTeam.title"),
		body: t("members.resetTeam.body"),
		confirmLabel: t("members.resetTeam.confirm"),
		cancelLabel: t("members.resetTeam.cancel"),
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
* v1.14 / D80 收口：会话策略已移除，`ended` 统一显示「已结束」。
*/
function StatusBadge({ status, t }) {
	return /* @__PURE__ */ react.createElement("span", {
		className: "ta-memberbar-status",
		"data-status": status
	}, t(`members.status.${status}`));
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
	const { entry, t, status, onInsert, onStop } = props;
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
		"aria-label": onInsert === void 0 ? void 0 : t("members.row.insertHint", { name: entry.name }),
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
	}, entry.name)), /* @__PURE__ */ react.createElement("span", { className: "ta-memberbar-row-meta" }, /* @__PURE__ */ react.createElement(StatusBadge, {
		status,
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
	}, props.busy ? t("members.stopping") : t("members.stop")))), props.error !== null && /* @__PURE__ */ react.createElement("p", {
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
		interactions,
		insertError,
		onChanged: props.onChanged,
		resetButton: /* @__PURE__ */ react.createElement(ResetTeamButton, {
			t: props.t,
			sessionId: props.sessionId,
			api: props.resetApi,
			onChanged: props.onChanged
		})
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
	}, props.roster.length), props.resetButton, /* @__PURE__ */ react.createElement("button", {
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
			error: rowError,
			canStop: stoppableStatus(actual) && props.onStopMember !== void 0,
			onInsert: props.onInsertMention,
			onStop: props.onStopMember
		});
	})));
}
//#endregion
//#region
/** 房间不是流程任务组（或快照缺失）时的空壳：状态条整块不渲染 */
function emptyFlowStatus() {
	return {
		visible: false,
		graphOk: false,
		groupName: "",
		nodeTitle: null,
		index: 0,
		total: 0,
		status: "idle",
		statusText: "",
		tone: "idle",
		elapsedMs: null,
		roles: [],
		branches: [],
		track: [],
		loopCount: 0,
		ended: null,
		pauseReason: null
	};
}
/**
* 计时格式：`mm:ss`（分钟不封顶，秒补零）。`null` / 负数 → `00:00`（§9.2「00:00 起补零」）。
* 例：0 → `00:00`，65_000 → `01:05`，3_600_000 → `60:00`。
*/
function formatElapsed(elapsedMs) {
	const totalSeconds = elapsedMs === null || !Number.isFinite(elapsedMs) ? 0 : Math.max(0, Math.floor(elapsedMs / 1e3));
	const minutes = Math.floor(totalSeconds / 60);
	const seconds = totalSeconds % 60;
	return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}
/** 八态 → tone（§9.2；retrying 与 running 同底色，点色由 `[data-status="retrying"]` 覆盖成主题蓝） */
var TONE_BY_STATUS = {
	idle: "idle",
	waiting_dispatch: "waiting",
	running: "running",
	waiting_branch: "branch",
	done: "done",
	retrying: "running",
	paused: "paused",
	ended: "done"
};
/** 成员状态六态词表（与 room-logic.MemberStatus 同词；未知值按 error） */
var MEMBER_STATUSES = /* @__PURE__ */ new Set([
	"not_started",
	"reset",
	"running",
	"idle",
	"ended",
	"error"
]);
/** 成员状态 → chip 点色（§9.5：未激活/已重置共用灰点） */
var DOT_BY_MEMBER_STATUS = {
	running: "running",
	not_started: "muted",
	reset: "muted",
	idle: "idle",
	ended: "done",
	error: "error"
};
/** 计数归一：非有限/负数 → 0（坏 JSON 不炸轨道） */
function visitCount(value) {
	return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}
/**
* `ended.visits`（§9.1）：去重后的已访问节点数。`RoomFlowView` 没有 `visitOrder`，用
* `visitCounts` 推导：优先只数**轨道上**的节点（`nodeOrder`，与状态条展示同口径），
* `nodeOrder` 为空（图解析不出来时）退回全部计数键。
*/
function countVisitedNodes(flow) {
	if (flow.kind !== "flow") return 0;
	const counts = flow.visitCounts ?? {};
	if (flow.nodeOrder.length === 0) return Object.keys(counts).filter((id) => visitCount(counts[id]) > 0).length;
	return flow.nodeOrder.filter((node) => visitCount(counts[node.id]) > 0).length;
}
/**
* failed 节点（§9.1「该节点在 failed 非空 → !」）：M28-7 起契约字段是 `flow.failedNodes`
* （宿主在失败结算时记当前节点、跨节点保留）——**优先**用它；字段缺失（旧快照 / 旧 Host）才退回
* 「当前节点有角色处于 error」这条同源信号。两条都拿不到 → 空集。
*/
function failedNodeIds(flow) {
	if (flow.kind !== "flow") return /* @__PURE__ */ new Set();
	const raw = flow.failedNodes;
	if (Array.isArray(raw)) {
		const ids = /* @__PURE__ */ new Set();
		for (const item of raw) if (typeof item === "string" && item !== "") ids.add(item);
		if (ids.size > 0) return ids;
	}
	if (flow.nodeId !== null && flow.roles.some((role) => role.memberStatus === "error")) return /* @__PURE__ */ new Set([flow.nodeId]);
	return /* @__PURE__ */ new Set();
}
/** 角色行 → chip（§9.5）；未知 memberStatus 归一到 error（不丢行、不撒谎成「空闲」） */
function roleChipOf(name, keepSession, memberStatus) {
	const status = MEMBER_STATUSES.has(memberStatus) ? memberStatus : "error";
	return {
		name,
		keepSession,
		memberStatus: status,
		dot: DOT_BY_MEMBER_STATUS[status] ?? "error"
	};
}
/** 分支行 → chip（§9.6）：`label` 缺省用分支键，默认出口另给「默认」徽标（样式层看 data-default）；
*  `description` 原样带出给 hover（flow-ux §5.3：hover 显示该出口的分支说明）。 */
function branchChipOf(key, label, description, isDefault, t) {
	return {
		key,
		label: label !== null && label !== "" ? label : isDefault ? t("flow.edge.defaultBadge") : key,
		isDefault,
		description
	};
}
/** 当前节点的计时基数（毫秒）；非 running/retrying → null */
function elapsedOf(flow, now) {
	if (flow.nodeStatus !== "running" && flow.nodeStatus !== "retrying") return null;
	const started = flow.nodeStartedAt === null ? NaN : Date.parse(flow.nodeStartedAt);
	if (Number.isNaN(started)) return 0;
	return Math.max(0, now - started);
}
/**
* 状态词（§9.2 / §10）。`running` 的 `{time}` 由调用方给的 `elapsedMs` 插值；`retrying` 用
* 回边次数（`(n/∞)`）；`ended` 区分手动停止与走到结束节点。坏图（`graphOk=false`）走
* `flow.status.unavailable`，并把原因摘要插进 `{reason}`。
*/
function statusTextOf(status, t, extras) {
	if (!extras.graphOk) return t("flow.status.unavailable", { reason: extras.graphError ?? "" });
	switch (status) {
		case "idle": return t("flow.status.idle");
		case "waiting_dispatch": return t("flow.status.waitingDispatch");
		case "running": return t("flow.status.running", { time: formatElapsed(extras.elapsedMs) });
		case "waiting_branch": return t("flow.status.waitingBranch");
		case "done": return t("flow.status.done");
		case "retrying": return t("flow.status.retrying", { count: extras.retryCount });
		case "paused": return t("flow.status.paused");
		case "ended": return extras.endReason === "stopped" ? t("flow.status.endedStopped") : t("flow.status.ended", { count: extras.visits });
		default: return t("flow.status.idle");
	}
}
/**
* 轨道推导（§9.1，按 `nodeOrder` 顺序）。优先级：
* 出错 `!`（含已结束/手动停止的历史失败节点，不能被 `✓` 覆盖）→ 已结束 → 已访问 `✓` /
* 未访问 `○`；非结束 → 当前卡住态 `⏸` → 当前重试 `↺n`（running + 访问次数 > 1）→ 当前节点
* （running/waiting_dispatch 的 `◉`、done 的 `✓`）→ 已访问 `✓` → 未访问 `○`。
*
* v1.15.4 / §41 修订：
* - **开始节点**：引擎从 start 的后继直接进入、永远不「进入」start，`visitCounts` 里没有它；
*   流程已启动（`startedAt !== null`）后按已执行 `✓` 展示（`startNodeId` 由 Host 视图提供，
*   旧快照缺字段时保持原样 ○）；
* - **已执行的节点统一是 ✓**：非当前节点即使访问次数 > 1 也不再画成回边 `↺`（那是「回边重试」
*   的语义，容易把已完成的节点误读成还在重试）；`↺` 只留给当前节点第二圈重跑；
* - **执行次数**：`visitCounts > 1` 的节点头上始终带次数（`count = 访问次数`），不再只在 `↺`
*   分支显示——已结束、等待分支/暂停、失败节点也会显示 `×n`。
*/
function trackOf(flow, failed, retryCount) {
	const counts = flow.visitCounts ?? {};
	const status = flow.nodeStatus;
	const started = flow.startedAt !== null;
	const startNodeId = typeof flow.startNodeId === "string" ? flow.startNodeId : null;
	return flow.nodeOrder.map((node) => {
		const recorded = visitCount(counts[node.id]);
		const visits = recorded > 0 ? recorded : started && startNodeId !== null && node.id === startNodeId ? 1 : 0;
		const repeat = visits > 1 ? visits : 0;
		const isCurrent = node.id === flow.nodeId;
		const base = {
			id: node.id,
			title: node.title
		};
		if (failed.has(node.id)) return {
			...base,
			symbol: "!",
			tone: "error",
			count: repeat
		};
		if (status === "ended") return visits > 0 ? {
			...base,
			symbol: "✓",
			tone: "done",
			count: repeat
		} : {
			...base,
			symbol: "○",
			tone: "pending",
			count: 0
		};
		if (isCurrent && (status === "waiting_branch" || status === "paused")) return {
			...base,
			symbol: "⏸",
			tone: "paused",
			count: repeat
		};
		if (isCurrent && status === "retrying") return {
			...base,
			symbol: "↺",
			tone: "loop",
			count: retryCount
		};
		if (isCurrent && visits > 1) return {
			...base,
			symbol: "↺",
			tone: "loop",
			count: visits
		};
		if (isCurrent) {
			if (status === "done") return {
				...base,
				symbol: "✓",
				tone: "done",
				count: 0
			};
			if (status === "waiting_dispatch") return {
				...base,
				symbol: "◉",
				tone: "waiting",
				count: 0
			};
			return {
				...base,
				symbol: "◉",
				tone: "current",
				count: 0
			};
		}
		if (visits > 0) return {
			...base,
			symbol: "✓",
			tone: "done",
			count: repeat
		};
		return {
			...base,
			symbol: "○",
			tone: "pending",
			count: 0
		};
	});
}
/**
* 房间流程视图 → 状态条视图模型（§9.1，纯函数；`now` 是唯一时间源）。
* plain 房间直接返回空壳（`visible:false`，组件据整块不渲染）。
*/
function deriveFlowStatus(flow, now, t) {
	if (flow === null || flow === void 0 || typeof flow !== "object" || flow.kind !== "flow") return emptyFlowStatus();
	const status = flow.nodeStatus;
	const counts = flow.visitCounts ?? {};
	const visits = countVisitedNodes(flow);
	const currentVisits = flow.nodeId === null ? 0 : visitCount(counts[flow.nodeId]);
	const retryCount = currentVisits > 0 ? currentVisits : Math.max(1, flow.loopCount);
	const elapsedMs = elapsedOf(flow, now);
	const ended = status === "ended" && flow.graphOk ? {
		reason: flow.endReason ?? "end-node",
		visits
	} : null;
	const statusText = statusTextOf(status, t, {
		elapsedMs,
		retryCount,
		visits,
		endReason: flow.endReason,
		graphOk: flow.graphOk,
		graphError: flow.graphError
	});
	if (!flow.graphOk) return {
		visible: true,
		graphOk: false,
		groupName: flow.groupName,
		nodeTitle: flow.nodeTitle,
		index: flow.nodeIndex,
		total: flow.nodeCount,
		status,
		statusText,
		tone: "error",
		elapsedMs: null,
		roles: [],
		branches: [],
		track: [],
		loopCount: flow.loopCount,
		ended: null,
		pauseReason: flow.pauseReason ?? null
	};
	return {
		visible: true,
		graphOk: true,
		groupName: flow.groupName,
		nodeTitle: flow.nodeTitle,
		index: flow.nodeIndex,
		total: flow.nodeCount,
		status,
		statusText,
		tone: TONE_BY_STATUS[status] ?? "idle",
		elapsedMs,
		roles: flow.roles.map((role) => roleChipOf(role.name, role.keepSession, role.memberStatus)),
		branches: flow.branches.map((branch) => branchChipOf(branch.key, branch.label, branch.description, branch.isDefault, t)),
		track: trackOf(flow, failedNodeIds(flow), retryCount),
		loopCount: flow.loopCount,
		ended,
		pauseReason: flow.pauseReason ?? null
	};
}
/** 容器宽度 → 是否挂 compact（纯判定，ResizeObserver 回调与测试共用） */
function compactFromWidth(width) {
	return width > 0 && width < 640;
}
/** ended 后保留多久再折成一行（§9.7 的 5s） */
var ENDED_COLLAPSE_MS = 5e3;
/** 可点「结束流程」的状态（§9.2：running、waiting_dispatch、waiting_branch、retrying、paused；idle 与 ended 不可点） */
var ENDABLE = /* @__PURE__ */ new Set([
	"running",
	"waiting_dispatch",
	"waiting_branch",
	"retrying",
	"paused"
]);
var INITIAL_FLOW_FOLD = {
	collapsed: false,
	pinned: false
};
/** ended 后多久折叠；已 pinned（用户点开过）→ null（不再自动折叠） */
function endedFoldDelay(pinned) {
	return pinned ? null : ENDED_COLLAPSE_MS;
}
/**
* 状态变化时的折叠收敛：离开 ended（新一轮流程开始 / 切房间后重新归一）→ 展开；
* `pinned` 是本次会话级偏好，状态变化不重置（§9.7「本次会话不再自动折叠」）。
*/
function settleFlowFold(state, status) {
	if (status === "ended" || !state.collapsed) return state;
	return {
		collapsed: false,
		pinned: state.pinned
	};
}
/** 点开折叠行：立即展开并 pin（本次会话不再自动折叠） */
function expandFlowFold(state) {
	return {
		collapsed: false,
		pinned: true
	};
}
/**
* 1s 计时（§9.2）：`active` 才开 interval，false/卸载即停；`clock` 走 ref，调用方每次渲染换
* 闭包也不会把 interval 打穿（否则每次 setState 都重建定时器 → 计时抖动）。
*/
function useElapsed(active, clock) {
	const clockRef = react.useRef(clock);
	clockRef.current = clock;
	const [nowMs, setNowMs] = react.useState(() => clock());
	react.useEffect(() => {
		if (!active) return;
		setNowMs(clockRef.current());
		const timer = setInterval(() => {
			setNowMs(clockRef.current());
		}, 1e3);
		return () => {
			clearInterval(timer);
		};
	}, [active]);
	return nowMs;
}
/**
* 状态字拆成「词 + 计时」（§9.2 / §9.10）：`flow.status.running` 的 {time} 是词条里唯一的计时
* 占位，视觉上计时单独渲染成 `.ta-flow-timer`（aria-hidden，读屏不每秒播报）。
* `retrying` 的文案不含计时，但计时仍在走（§9.2「继续计时」）。
*/
function splitTimer(statusText, elapsedMs) {
	if (elapsedMs === null) return {
		word: statusText,
		timer: null
	};
	const timer = formatElapsed(elapsedMs);
	const at = statusText.lastIndexOf(timer);
	if (at === -1) return {
		word: statusText.trimEnd(),
		timer
	};
	return {
		word: `${statusText.slice(0, at)}${statusText.slice(at + timer.length)}`.trim(),
		timer
	};
}
/** 行内错误文案（三段式两行；与成员栏停止按钮同口径，hint 空串时只给 summary） */
function stopFailureText(view, t) {
	if (view.kind === "triple") return view.hint === "" ? view.summary : `${view.summary}\n${view.hint}`;
	if (view.kind === "network") return t("error.network");
	if (view.kind === "unrecognized") return t("error.unrecognized", { status: view.status });
	return t("error.unknown");
}
/**
* 状态字的 tooltip（§9.2「paused … tooltip 原因」）：`paused` 优先给运行的暂停原因摘要
* （`FlowStatusVM.pauseReason`，来自 `FlowRun.pauseReason`）；缺失/空串/非暂停态回退到状态词本身
* （旧快照、`graphOk=false` 的坏图原因已经写在状态词里，不再叠加）。
*/
function statusTitle(vm) {
	const reason = vm.pauseReason;
	if (vm.status !== "paused" || !vm.graphOk || reason === null || reason.trim() === "") return vm.statusText;
	return `${vm.statusText} · ${reason}`;
}
/**
* chip 成员状态词 → 词条（§9.2「未启动」/ §15-06 稿的紧凑语域：运行中 / 未启动 / 空闲 / 已重置 /
* 已结束 / 出错）。与成员栏徽标（members.status.*，含「已重置（还未激活）」这类完整文案）分开：
* 顶栏 chip 是窄语域，完整文案会把角色行撑爆。
*/
var ROLE_STATUS_KEY = {
	not_started: "flow.role.status.notStarted",
	reset: "flow.role.status.reset",
	running: "flow.role.status.running",
	idle: "flow.role.status.idle",
	ended: "flow.role.status.ended",
	error: "flow.role.status.error"
};
/** 角色 chip（§9.5）：`● 名称 [保留|重置] · 成员状态词`，点色走 data-dot */
function RoleChip(props) {
	const { role, t } = props;
	const keep = role.keepSession ? t("flow.role.keepSession") : t("flow.role.resetSession");
	const status = t(ROLE_STATUS_KEY[role.memberStatus] ?? "flow.role.status.error");
	return /* @__PURE__ */ react.createElement("span", {
		className: "ta-flow-role",
		"data-dot": role.dot,
		title: `${role.name} · ${keep} · ${status}`
	}, /* @__PURE__ */ react.createElement("span", {
		className: "ta-flow-role-dot",
		"data-dot": role.dot,
		"aria-hidden": "true"
	}, role.dot === "done" ? "✓" : "●"), /* @__PURE__ */ react.createElement("span", { className: "ta-flow-role-name" }, role.name), /* @__PURE__ */ react.createElement("span", { className: "ta-flow-role-keep" }, keep), /* @__PURE__ */ react.createElement("span", { className: "ta-flow-role-status" }, status));
}
/** 角色 chips 行（§9.5：>ROLE_CHIP_LIMIT 折叠「+N」，hover 浮层展开其余） */
function RoleChips(props) {
	const { roles, t } = props;
	const shown = roles.slice(0, 4);
	const rest = roles.slice(4);
	return /* @__PURE__ */ react.createElement("span", { className: "ta-flow-roles" }, shown.map((role) => /* @__PURE__ */ react.createElement(RoleChip, {
		key: role.name,
		role,
		t
	})), rest.length > 0 && /* @__PURE__ */ react.createElement("span", {
		className: "ta-flow-role-more",
		title: rest.map((role) => role.name).join(" · ")
	}, `+${rest.length}`, /* @__PURE__ */ react.createElement("span", {
		className: "ta-flow-more-pop",
		role: "list"
	}, rest.map((role) => /* @__PURE__ */ react.createElement("span", {
		className: "ta-flow-more-item",
		role: "listitem",
		key: role.name
	}, /* @__PURE__ */ react.createElement(RoleChip, {
		role,
		t
	}))))));
}
/**
* 轨道项的状态词（tooltip 用）：符号自己就说明了状态，不再为六种符号各加一个词条——
* 出错复用成员状态词（派发/结算失败就是角色落到 error），回边用一个专门词条；`◉` 与 `⏸`
* 是「当前节点」的两种画法，**必须播当前状态词**（paused 不能写成「等待分支」）；
* `○` 是「还没走到这一步」，与状态词的「未开始」（整个流程没开始）区分开。
*/
function trackWord(item, currentWord, t) {
	if (item.symbol === "!") return t("members.status.error");
	if (item.symbol === "↺") return t("flow.status.trackLoop");
	if (item.symbol === "○") return t("flow.status.trackPending");
	if (item.symbol === "⏸") return currentWord;
	if (item.symbol === "◉") return currentWord;
	return t("flow.status.done");
}
/** 轨道（§9.4）：符号 + 标题，当前项高亮加粗，`↺` 带次数；只读（title 给第 k 步 · 标题 · 状态） */
function Track(props) {
	const { vm, t } = props;
	return /* @__PURE__ */ react.createElement("div", {
		className: "ta-flow-bar-track",
		ref: props.trackRef,
		"data-scroll": vm.track.length > 8 ? "true" : "false"
	}, vm.track.map((item, position) => {
		const current = vm.status !== "ended" && vm.index === position + 1;
		const word = trackWord(item, props.currentWord, t);
		const status = item.count > 1 ? `${word} ×${item.count}` : word;
		return /* @__PURE__ */ react.createElement("span", {
			key: item.id,
			className: "ta-flow-step",
			"data-tone": item.tone,
			"data-current": current ? "true" : "false",
			"data-symbol": item.symbol,
			title: t("flow.status.trackTitle", {
				index: position + 1,
				title: item.title,
				status
			})
		}, /* @__PURE__ */ react.createElement("span", {
			className: "ta-flow-step-symbol",
			"data-tone": item.tone,
			"aria-hidden": "true"
		}, item.symbol), /* @__PURE__ */ react.createElement("span", { className: "ta-flow-step-title" }, item.title), item.count > 0 && /* @__PURE__ */ react.createElement("span", { className: "ta-flow-step-count" }, `×${item.count}`));
	}));
}
/**
* 纯视图（静态渲染直测）：只按视图模型 + 折叠/窄屏/在飞标志渲染，不请求、不读时间。
* `vm.visible === false`（普通任务组）→ null，不留占位。
*/
function FlowStatusBarView(props) {
	const { t, vm } = props;
	if (!vm.visible) return null;
	const collapsed = props.collapsed === true;
	const compact = props.compact === true;
	const popOpen = props.popOpen === true;
	const busy = props.busy === true;
	const interactive = props.interactive !== false;
	const error = props.error ?? null;
	if (collapsed) return /* @__PURE__ */ react.createElement("div", {
		className: "ta-flow-folded",
		ref: props.containerRef,
		role: "group",
		"aria-label": t("flow.status.label")
	}, /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-flow-folded-btn",
		onClick: props.onExpand
	}, /* @__PURE__ */ react.createElement("span", {
		className: "ta-flow-dot",
		"data-tone": "done",
		"data-glyph": "check",
		"aria-hidden": "true"
	}, "✓"), /* @__PURE__ */ react.createElement("span", { className: "ta-flow-folded-text" }, t("flow.status.endedFolded"))));
	const { word, timer } = splitTimer(vm.statusText, vm.elapsedMs);
	const ended = vm.status === "ended" && vm.graphOk;
	const stepText = ended ? vm.statusText : vm.nodeTitle === null ? t("flow.status.notStarted") : t("flow.status.step", {
		index: vm.index,
		total: vm.total,
		title: vm.nodeTitle
	});
	const pillWord = ended ? t("flow.status.endedShort") : word;
	const liveText = vm.nodeTitle === null ? pillWord : `${pillWord} · ${vm.nodeTitle}`;
	const dotGlyph = vm.status === "done" || ended ? "✓" : null;
	const showBranches = vm.status === "waiting_branch" && vm.branches.length > 0;
	const canEnd = vm.graphOk && ENDABLE.has(vm.status) && interactive && !busy;
	const hasDetail = vm.roles.length > 0 || vm.track.length > 0;
	const showTrack = vm.graphOk && (!compact || popOpen);
	return /* @__PURE__ */ react.createElement("div", {
		className: "ta-flow-bar",
		ref: props.containerRef,
		"data-status": vm.graphOk ? vm.status : "unavailable",
		"data-tone": vm.tone,
		"data-compact": compact ? "true" : "false",
		role: "group",
		"aria-label": t("flow.status.label")
	}, /* @__PURE__ */ react.createElement("div", { className: "ta-flow-bar-top" }, /* @__PURE__ */ react.createElement("span", {
		className: "ta-flow-dot",
		"data-tone": vm.tone,
		"data-glyph": dotGlyph === null ? "dot" : "check",
		"aria-hidden": "true"
	}, dotGlyph), /* @__PURE__ */ react.createElement("span", {
		className: "ta-flow-group",
		title: vm.groupName
	}, vm.groupName), /* @__PURE__ */ react.createElement("span", { className: "ta-flow-tag" }, t("flow.status.flowTag")), vm.graphOk && /* @__PURE__ */ react.createElement("span", {
		className: "ta-flow-step-label",
		title: stepText
	}, stepText), !compact && vm.roles.length > 0 && /* @__PURE__ */ react.createElement(RoleChips, {
		roles: vm.roles,
		t
	}), !compact && showBranches && /* @__PURE__ */ react.createElement("span", { className: "ta-flow-branches" }, vm.branches.map((branch) => /* @__PURE__ */ react.createElement("span", {
		key: branch.key,
		className: "ta-flow-branch",
		"data-default": branch.isDefault ? "true" : "false",
		title: branch.description !== null && branch.description !== "" ? `${branch.label}：${branch.description}` : t("flow.status.branchHint")
	}, branch.label))), /* @__PURE__ */ react.createElement("span", {
		className: "ta-flow-status",
		"data-tone": vm.tone,
		title: statusTitle(vm)
	}, /* @__PURE__ */ react.createElement("span", { className: "ta-flow-status-word" }, pillWord), timer !== null && /* @__PURE__ */ react.createElement("span", {
		className: "ta-flow-timer",
		"aria-hidden": "true"
	}, timer)), /* @__PURE__ */ react.createElement("span", {
		className: "ta-flow-live",
		role: "status",
		"aria-live": "polite"
	}, liveText), compact && hasDetail && /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-btn ta-btn-mini ta-flow-pop-toggle",
		"aria-expanded": popOpen ? "true" : "false",
		onClick: props.onTogglePop
	}, t("flow.status.expandDetails")), !vm.graphOk ? /* @__PURE__ */ react.createElement("span", { className: "ta-badge ta-flow-nogate" }, t("flow.status.noGate")) : ended ? /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-btn ta-btn-mini ta-flow-expand",
		onClick: props.onExpand
	}, t("flow.status.expand")) : /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "ta-btn ta-btn-mini ta-flow-end",
		disabled: !canEnd,
		onClick: props.onEnd
	}, t("flow.status.endFlow"))), showTrack && vm.track.length > 0 && /* @__PURE__ */ react.createElement(Track, {
		vm,
		t,
		currentWord: word,
		trackRef: props.trackRef
	}), compact && popOpen && vm.roles.length > 0 && /* @__PURE__ */ react.createElement("div", { className: "ta-flow-bar-pop" }, /* @__PURE__ */ react.createElement(RoleChips, {
		roles: vm.roles,
		t
	})), error !== null && /* @__PURE__ */ react.createElement("p", {
		className: "ta-flow-bar-error",
		role: "alert",
		title: error
	}, error));
}
/**
* 容器：视图模型 + 每秒计时 + 折叠时序 + 窄屏观测 + 结束流程确认/请求。
* `flow` 由调用方（chat-view）从 RoomTracker 快照透传；`now` 只为测试可注入（缺省 Date.now）。
*/
function FlowStatusBar(props) {
	const { t, flow } = props;
	const clock = props.now ?? Date.now;
	const clockRef = react.useRef(clock);
	clockRef.current = clock;
	const nowMs = useElapsed(flow !== null && flow !== void 0 && flow.kind === "flow" && (flow.nodeStatus === "running" || flow.nodeStatus === "retrying"), () => clockRef.current());
	const vm = react.useMemo(() => deriveFlowStatus(flow, nowMs, t), [
		flow,
		nowMs,
		t
	]);
	const [fold, setFold] = react.useState(INITIAL_FLOW_FOLD);
	const [compact, setCompact] = react.useState(false);
	const [popOpen, setPopOpen] = react.useState(false);
	const [confirming, setConfirming] = react.useState(false);
	const [busy, setBusy] = react.useState(false);
	const [error, setError] = react.useState(null);
	const busyRef = react.useRef(false);
	const sessionRef = react.useRef(props.sessionId);
	sessionRef.current = props.sessionId;
	const rootRef = react.useRef(null);
	const trackRef = react.useRef(null);
	react.useEffect(() => {
		setFold((current) => settleFlowFold(current, vm.status));
	}, [vm.status]);
	react.useEffect(() => {
		const delay = vm.visible && vm.graphOk && vm.status === "ended" ? endedFoldDelay(fold.pinned) : null;
		if (delay === null) return;
		const timer = setTimeout(() => {
			setFold((current) => ({
				...current,
				collapsed: true
			}));
		}, delay);
		return () => {
			clearTimeout(timer);
		};
	}, [
		vm.visible,
		vm.graphOk,
		vm.status,
		fold.pinned
	]);
	react.useEffect(() => {
		setFold(INITIAL_FLOW_FOLD);
		setPopOpen(false);
		setConfirming(false);
		busyRef.current = false;
		setBusy(false);
		setError(null);
	}, [props.sessionId]);
	react.useEffect(() => {
		const element = rootRef.current;
		if (element === null || typeof ResizeObserver === "undefined") return;
		const observer = new ResizeObserver((entries) => {
			const width = entries[0]?.contentRect.width ?? element.clientWidth;
			setCompact(compactFromWidth(width));
		});
		observer.observe(element);
		return () => {
			observer.disconnect();
		};
	}, [fold.collapsed]);
	react.useEffect(() => {
		if (!vm.visible || vm.graphOk === false || vm.status === "ended" || vm.index <= 0) return;
		const container = trackRef.current;
		if (container === null) return;
		const item = container.children[vm.index - 1];
		if (item !== void 0 && typeof item.scrollIntoView === "function") item.scrollIntoView({
			inline: "center",
			block: "nearest"
		});
	}, [
		vm.visible,
		vm.graphOk,
		vm.status,
		vm.index,
		popOpen
	]);
	const sessionId = props.sessionId;
	const endFlow = react.useCallback(() => {
		const api = props.api;
		if (api === void 0 || sessionId === void 0 || busyRef.current) return;
		busyRef.current = true;
		setBusy(true);
		setError(null);
		(async () => {
			try {
				await api.stop(sessionId);
				busyRef.current = false;
				if (sessionRef.current !== sessionId) return;
				setBusy(false);
				props.onChanged?.();
			} catch (thrown) {
				busyRef.current = false;
				if (sessionRef.current !== sessionId) return;
				setBusy(false);
				setError(stopFailureText(classifyTaError(thrown), t));
			}
		})();
	}, [
		props.api,
		props.onChanged,
		sessionId,
		t
	]);
	if (!vm.visible) return null;
	return /* @__PURE__ */ react.createElement(react.Fragment, null, /* @__PURE__ */ react.createElement(FlowStatusBarView, {
		t,
		vm,
		collapsed: fold.collapsed,
		compact,
		popOpen,
		busy,
		error,
		interactive: props.api !== void 0 && sessionId !== void 0,
		containerRef: rootRef,
		trackRef,
		onEnd: () => {
			setConfirming(true);
		},
		onExpand: () => {
			setFold((current) => expandFlowFold(current));
		},
		onTogglePop: () => {
			setPopOpen((value) => !value);
		}
	}), confirming && /* @__PURE__ */ react.createElement(OverlayLayer, null, /* @__PURE__ */ react.createElement(ConfirmDialog, {
		title: t("flow.status.endConfirm.title"),
		body: t("flow.status.endConfirm.body"),
		confirmLabel: t("flow.status.endConfirm.confirm"),
		cancelLabel: t("flow.status.endConfirm.cancel"),
		busy,
		onCancel: () => {
			setConfirming(false);
		},
		onConfirm: () => {
			setConfirming(false);
			endFlow();
		}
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
	if (message.kind === "system") return /* @__PURE__ */ react.createElement("div", {
		className: "ta-bubble ta-bubble-system",
		"data-seq": message.seq
	}, message.content);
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
* @param props.flowApi - 流程运行 IO（状态条的「结束流程」；缺省时按钮置灰，M28-6）
* @param props.resetTeamApi - 团队重置 IO（成员栏头部按钮；缺省时按钮不渲染，M28-6）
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
	}, /* @__PURE__ */ react.createElement(Styles, null), /* @__PURE__ */ react.createElement("div", { className: "ta-chat-main" }, /* @__PURE__ */ react.createElement(FlowStatusBar, {
		t,
		sessionId: props.sessionId,
		flow: snapshot.flow,
		api: props.flowApi,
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
		resetApi: props.resetTeamApi,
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
		fetchMessages: (sessionId, after) => taJson(`${sessionPath(sessionId, "/messages")}?after=${after}`)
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
* 成员操作 IO：M4-2 成员栏停止按钮 POST /sessions/:id/interrupt {roleId}。
* 返回原始体，由 room-logic.parseInterruptResult 防御解析。
*/
function createTaMemberApi() {
	return { interrupt: (sessionId, roleId) => taJson(sessionPath(sessionId, "/interrupt"), {
		method: "POST",
		body: { roleId }
	}) };
}
/**
* 流程运行 IO（M28-6 / §6.3 / §9.9）：状态条的「结束流程」按钮 POST `/flow-run {action:'stop'}`。
* 返回原始体（服务端 `{flow, note?}`），状态由随后的 state 轮对齐——客户端不再单独维护一份快照。
*/
function createTaFlowApi() {
	return { stop: (sessionId) => taJson(sessionPath(sessionId, "/flow-run"), {
		method: "POST",
		body: { action: "stop" }
	}) };
}
/**
* 团队重置 IO（M28-6 / §4）：成员栏头部「重置团队」按钮 POST `/sessions/:id/reset-team`
* （REST 自 v1.13 起就在；v1.14 语义 = 成员全量重置）。
* 返回原始体（`{ok, cleared, interrupted, systemSeq}`），由 room-logic.parseResetTeamReceipt 防御解析。
*/
function createTaResetTeamApi() {
	return { resetTeam: (sessionId) => taJson(sessionPath(sessionId, "/reset-team"), {
		method: "POST",
		body: {}
	}) };
}
//#endregion
//#region
/** 配置会话使用的 Agent preset：创造模式（DSH 内置 `cordis` 预设，显示名「创造模式」） */
var CONFIG_SESSION_PRESET = "cordis";
/**
* 生成配置提示词：先给快照（AI 不用先 list 一遍），再给四步做法（取说明书 → 问需求 → 只用工具改 → 汇报）。
* 快照是「打开会话那一刻」的状态，提示词里明确要求以实际 list 为准，避免陈旧数据误导。
* @param snapshot - 配置页当前的角色/分组/流程计数
* @returns 预填进输入框的提示词全文
*/
function buildConfigSessionPrompt(snapshot) {
	const flows = snapshot.flows.length === 0 ? "暂无流程组" : `流程组：${snapshot.flows.map((flow) => `${flow.name}（${flow.nodeCount} 节点）`).join("、")}`;
	return [
		`我要用 TeamAgents 调整配置。当前快照：角色 ${snapshot.roleCount} 个 · 分组 ${snapshot.teamCount} 个；${flows}。`,
		"",
		"请按这个顺序做：",
		"1. 先调 teamagents_guide {action:\"list\"} 看目录，取 overview；需要时再取 roles / teams-plain / teams-flow / flow-ops。",
		"2. 先问我这次要改什么（加或改哪个角色、哪条流程、哪段团队约定），不要自行猜测改动范围。",
		"3. 改动只用工具：角色用 teamagents_role、普通组用 teamagents_team、流程组的节点与连线用 teamagents_flow（不要手写整图 JSON）。",
		"4. 改完告诉我：改了什么（对象与字段）、影响哪些分组、以及怎么用（新开会话时选哪个分组；已开启的房间需要重开才生效）。",
		"",
		"快照来自打开这个会话的时刻；如果你 list 到的与它不一致，以实际数据为准。"
	].join("\n");
}
/**
* 建配置会话的适配器：从 Client 上下文取 `uiWorkspace` 并调用 `startSession`。
* 取不到服务、方法缺失、调用抛错一律返回 'unsupported'（绝不把异常抛给按钮）。
* @param getContext - 返回当前 Client 上下文（可为 null：插件未就绪）
* @returns 供配置页调用的 API
*/
function createConfigSessionApi(getContext) {
	return {
		prompt: buildConfigSessionPrompt,
		start(snapshot) {
			const workspace = getContext()?.get?.("uiWorkspace");
			if (workspace === void 0 || typeof workspace.startSession !== "function") return "unsupported";
			try {
				workspace.startSession(void 0, {
					agentPreset: CONFIG_SESSION_PRESET,
					prompt: buildConfigSessionPrompt(snapshot),
					whenDraftExists: "replace"
				});
				return "started";
			} catch {
				return "unsupported";
			}
		}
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
		flow: { kind: "plain" },
		messages: [],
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
			return entry.roleId === other.roleId && entry.name === other.name && entry.description === other.description && entry.color === other.color && entry.memberStatus === other.memberStatus && entry.statusKind === other.statusKind && entry.model === other.model;
		});
	};
	/**
	* flow 内容比对（M28-6）：状态条数据源随 state 轮更新，但结构没变时沿用旧引用——
	* 2s/6s 轮询不白重渲染状态条子树。逐字段深比而非只比引用：Host 每轮都给新对象，
	* 引用比较恒「有变化」，等于没做变更检测。`outputs` 也在结构里（成员产出变化同样要重渲染）。
	*/
	const sameFlow = (left, right) => {
		if (left === right) return true;
		if (left.kind !== right.kind) return false;
		if (left.kind === "plain") return true;
		return JSON.stringify(left) === JSON.stringify(right);
	};
	const applyRoomState = (sessionId, parsed) => {
		if (state.sessionId !== sessionId) return;
		if (parsed.enabled) {
			const rosterCount = parsed.roster.length;
			const flow = sameFlow(state.flow, parsed.flow) ? state.flow : parsed.flow;
			if (!state.enabled) {
				publish({
					enabled: true,
					teamName: parsed.teamName,
					memberCount: rosterCount,
					roster: parsed.roster,
					locked: parsed.locked,
					flow,
					messages: [],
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
						flow,
						messages: [],
						lastSeq: 0,
						initialLoaded: false
					});
					return;
				}
				if (roster === state.roster && flow === state.flow && parsed.locked === state.locked) return;
				publish({
					teamName: parsed.teamName,
					memberCount: rosterCount,
					roster,
					locked: parsed.locked,
					flow
				});
			}
		} else if (state.enabled) publish({
			enabled: false,
			teamName: null,
			memberCount: 0,
			roster: [],
			locked: false,
			flow: { kind: "plain" },
			messages: [],
			lastSeq: 0,
			initialLoaded: false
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
				flow: { kind: "plain" },
				messages: [],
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
				flow: { kind: "plain" },
				messages: [],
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
*
* **第二个参数一律忽略**（v1.14.8 事故修复）：DSH 0.3.0 起 `apply(ctx, config)` 的 config 是
* `@deepseek-ai/dsh-client-modules` 的 synced-config Proxy
* （`src/client/synced-config.ts` 的 `SyncedConfigActivation.config`）——任意**字符串**属性都返回一个
* `SyncedConfigReference`（`{ get, getSnapshot, subscribe }`），不存在「未配置就是 undefined」。
* 旧写法 `deps?.tracker ?? createRoomTracker(...)` 会把这个 ref 当成注入的 tracker，
* `ref.getSnapshot()` 返回 `values['tracker']`（undefined），随后 `undefined.enabled`
* → `TypeError: Cannot read properties of undefined (reading 'enabled')`，整个
* `@teamagents/dsh-plugin` client 条目同步失败（插件页「本页面的插件未能完成同步」）。
* 测试注入改走 {@link applyWithDeps}，生产路径不再读 config 的任何字段。
*
* @param ctx - Client 上下文（依赖的服务已注入）。
* @param _config - DSH 下发的 Config 对象；本插件不声明 Config，值一律不读（见上）。
*/
function apply(ctx, _config) {
	runApply(ctx, void 0);
}
/** 测试入口：显式注入 tracker / IO（生产入口 {@link apply} 不注入）。 */
function applyWithDeps(ctx, deps) {
	runApply(ctx, deps);
}
/** 两个入口的共同实现。 */
function runApply(ctx, deps) {
	const disposeTexts = registerTexts(ctx);
	const t = bindTranslate(ctx);
	const tracker = deps?.tracker ?? createRoomTracker({ api: createTaRoomApi() });
	const heroApi = deps?.heroApi ?? createTaHeroApi();
	const memberApi = deps?.memberApi ?? createTaMemberApi();
	const flowApi = deps?.flowApi ?? createTaFlowApi();
	const resetTeamApi = deps?.resetTeamApi ?? createTaResetTeamApi();
	const sessionApi = createConfigSessionApi(() => ctx);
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
					flowApi,
					resetTeamApi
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
			}, (props) => /* @__PURE__ */ react.createElement(TeamAgentsConfigPage, {
				t: translateOf(props),
				sessionApi
			}));
		} catch {
			return () => void 0;
		}
	}));
}
//#endregion
exports.apply = apply;
exports.applyWithDeps = applyWithDeps;
exports.inject = inject;
    })(module, module.exports, require);
    return module.exports;
  },
});
