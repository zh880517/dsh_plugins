// 由 scripts/build-plugin.mjs 生成，勿手改。源码见 src/。
window.__ModuleLoader__.load({
  id: "@stock-push/dsh-plugin",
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
function resolveEndpoint(relativePath) {
	const protocol = globalThis.location?.protocol;
	if (protocol === "http:" || protocol === "https:" || protocol === "dsh-app:") return new URL(relativePath, document.baseURI);
	const raw = globalThis.__DSH_TRANSPORT__?.streamBaseUrl;
	if (typeof raw === "string" && raw !== "") try {
		const base = new URL(raw);
		if (base.protocol === "ws:") base.protocol = "http:";
		else if (base.protocol === "wss:") base.protocol = "https:";
		if (base.protocol === "http:" || base.protocol === "https:") return new URL(relativePath, base);
	} catch {}
	return new URL(relativePath, document.baseURI);
}
//#endregion
//#region
/** 轮询间隔（spec 2.3：每 2s 一次，与面板一致）。 */
var FEED_WATCH_INTERVAL_MS = 2e3;
/**
* seq 升序去重（同一批里重复上报的 seq 只留一条）。
* @param events - 原始事件。
* @returns 升序且 seq 唯一的事件数组。
*/
function dedupeBySeq(events) {
	const seen = /* @__PURE__ */ new Set();
	const list = [];
	for (const event of events) {
		if (seen.has(event.seq)) continue;
		seen.add(event.seq);
		list.push(event);
	}
	list.sort((left, right) => left.seq - right.seq);
	return list;
}
/**
* 纯函数：把一份 feed 响应并入游标状态。
*
* 规则：
* - 首轮响应（`initialized=false`）或 `reset=true` → 视为基线：`replace` 给全量、`fresh` 为空；
* - 增量响应 → `fresh` 只保留 `seq > 旧游标` 的事件（同 seq 重复上报天然被过滤），`replace` 为 null；
* - 游标取 `max(旧游标, 响应 cursor, 事件最大 seq)`；reset（Host 重启）时以响应 cursor 为准，
*   允许游标回退，否则会永远拉不到新进程的事件。
*
* @param previous - 上一轮状态。
* @param batch - 本轮归一化后的响应。
* @returns 下一轮状态与本轮动作。
*/
function applyFeedBatch(previous, batch) {
	const events = dedupeBySeq(batch.events);
	const maxSeq = events.length === 0 ? 0 : events[events.length - 1]?.seq ?? 0;
	if (batch.reset || !previous.initialized) return {
		state: {
			cursor: Math.max(batch.cursor, maxSeq),
			initialized: true
		},
		fresh: [],
		replace: events
	};
	const cursor = Math.max(previous.cursor, batch.cursor, maxSeq);
	const fresh = events.filter((event) => event.seq > previous.cursor);
	return {
		state: {
			cursor,
			initialized: true
		},
		fresh,
		replace: null
	};
}
/**
* 常驻 feed watcher：串行轮询（上一轮结束才排下一轮，慢请求不会叠成并发风暴），
* 停止时清定时器并 abort 在飞请求。
*/
var FeedWatcher = class {
	deps;
	intervalMs;
	state = {
		cursor: 0,
		initialized: false
	};
	stopped = false;
	inFlight = false;
	timer = void 0;
	abort = null;
	/**
	* @param deps - 注入依赖。
	* @param intervalMs - 轮询间隔（缺省 2s；测试可缩短）。
	*/
	constructor(deps, intervalMs = FEED_WATCH_INTERVAL_MS) {
		this.deps = deps;
		this.intervalMs = intervalMs;
	}
	/** 启动：立即拉一轮，之后串行排下一轮。 */
	start() {
		if (this.stopped || this.inFlight || this.timer !== void 0) return;
		this.pollOnce();
	}
	/**
	* 拉一轮 feed 并把结果交给 `onStep`。公开给冒烟测试直接 await；
	* 插件运行路径只经 `start()` 的定时循环调用。
	* @returns 本轮结束（含失败）时 resolve。
	*/
	async pollOnce() {
		if (this.stopped || this.inFlight) return;
		this.inFlight = true;
		const controller = new AbortController();
		this.abort = controller;
		try {
			const raw = await this.deps.fetchFeed(this.state.cursor, controller.signal);
			if (this.stopped) return;
			const batch = this.deps.normalize(raw);
			if (batch === void 0) return;
			const step = applyFeedBatch(this.state, batch);
			this.state = step.state;
			this.deps.onStep(step);
		} catch (error) {
			if (!controller.signal.aborted && !this.stopped) this.deps.onError?.(error);
		} finally {
			this.inFlight = false;
			if (this.abort === controller) this.abort = null;
			if (!this.stopped) this.schedule();
		}
	}
	/** 排下一轮（已有定时器或已停止时不重复排）。 */
	schedule() {
		if (this.stopped || this.timer !== void 0) return;
		this.timer = this.deps.setTimer(() => {
			this.timer = void 0;
			this.pollOnce();
		}, this.intervalMs);
	}
	/** 停止：清定时器 + abort 在飞请求；停止后即使 in-flight 响应回来也不再回调。 */
	stop() {
		if (this.stopped) return;
		this.stopped = true;
		if (this.timer !== void 0) {
			this.deps.clearTimer(this.timer);
			this.timer = void 0;
		}
		this.abort?.abort();
		this.abort = null;
	}
};
//#endregion
//#region
/**
* 统一的错误文本：`Error` 取 message（空则取 name），字符串原样，其它尽力序列化。
* @param error - 任意抛出物。
* @returns 给日志 / 路由 / 工具用的可读文本。
*/
function describeError(error) {
	if (error instanceof Error) return error.message === "" ? error.name : error.message;
	if (typeof error === "string") return error;
	try {
		const text = JSON.stringify(error);
		return typeof text === "string" ? text : String(error);
	} catch {
		return String(error);
	}
}
/**
* 是否为普通对象（排除 null 与数组）。
* @param value - 待判定值。
* @returns 可安全按字符串键取值时为 true。
*/
function isRecord(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
/**
* 有限数字，否则 undefined（服务端数字字段一律走这里，避免 NaN/Infinity 进 JSON）。
* @param value - 待归一值。
* @returns 有限数字或 undefined。
*/
function finiteNumber(value) {
	return typeof value === "number" && Number.isFinite(value) ? value : void 0;
}
/**
* 非空字符串（去首尾空白），否则 undefined。
* @param value - 待归一值。
* @returns 去空白后的非空文本或 undefined。
*/
function nonEmptyText(value) {
	if (typeof value !== "string") return void 0;
	const trimmed = value.trim();
	return trimmed === "" ? void 0 : trimmed;
}
/**
* 有限数字或 null：价格 / 收益率这类「pending 恒 null」字段用。
* @param value - 待归一值。
* @returns 有限数字或 null。
*/
function numberOrNull(value) {
	return finiteNumber(value) ?? null;
}
/**
* 文本或 null：成交日 / 触发时间这类可空文本字段用。
* @param value - 待归一值。
* @returns 非空文本或 null。
*/
function textOrNull(value) {
	return nonEmptyText(value) ?? null;
}
//#endregion
//#region
/**
* 摘要归一化：缺字段按 0（上游本来就用 0 表示「无成交」）。
* @param raw - 上游 summary / backfillSummary。
* @returns 结构完整的摘要。
*/
function normalizeSummary(raw) {
	const record = isRecord(raw) ? raw : {};
	const num = (key) => finiteNumber(record[key]) ?? 0;
	return {
		totalCount: num("totalCount"),
		pendingCount: num("pendingCount"),
		profitableCount: num("profitableCount"),
		losingCount: num("losingCount"),
		flatCount: num("flatCount"),
		tradingDayCount: num("tradingDayCount"),
		totalReturnPercent: num("totalReturnPercent"),
		averageReturnPercent: num("averageReturnPercent"),
		winRatePercent: num("winRatePercent"),
		bestReturnPercent: num("bestReturnPercent"),
		worstReturnPercent: num("worstReturnPercent")
	};
}
/**
* 任务列表归一化：丢掉没有 taskId 的行，名称缺省用 taskId 兜底。
* @param raw - 上游 tasks 数组。
* @returns 干净的 task 列表。
*/
function normalizeTasks(raw) {
	if (!Array.isArray(raw)) return [];
	const tasks = [];
	const seen = /* @__PURE__ */ new Set();
	for (const entry of raw) {
		if (!isRecord(entry)) continue;
		const taskId = nonEmptyText(entry.taskId);
		if (taskId === void 0 || seen.has(taskId)) continue;
		seen.add(taskId);
		tasks.push({
			taskId,
			taskName: nonEmptyText(entry.taskName) ?? taskId
		});
	}
	return tasks;
}
/**
* 单条记录归一化：taskId 与 code 是识别一条记录的最小充分条件，缺任一就丢弃。
* 其余字段按契约降级（状态只认 pending/sold，未知状态按 pending；来源只认 backfill）。
* @param raw - 上游 item。
* @returns 归一化后的记录，或 undefined（不可识别）。
*/
function normalizeItem(raw) {
	if (!isRecord(raw)) return void 0;
	const taskId = nonEmptyText(raw.taskId);
	const code = nonEmptyText(raw.code);
	if (taskId === void 0 || code === void 0) return void 0;
	return {
		taskId,
		taskName: nonEmptyText(raw.taskName) ?? "",
		status: nonEmptyText(raw.status) === "sold" ? "sold" : "pending",
		code,
		name: nonEmptyText(raw.name) ?? "",
		sourceScreeningDate: nonEmptyText(raw.sourceScreeningDate) ?? "",
		sourceKind: nonEmptyText(raw.sourceKind) === "backfill" ? "backfill" : "live",
		entryClosePrice: numberOrNull(raw.entryClosePrice),
		sellTradingDate: textOrNull(raw.sellTradingDate),
		sellTriggeredAt: textOrNull(raw.sellTriggeredAt),
		aiSellPrice: numberOrNull(raw.aiSellPrice),
		returnRatePercent: numberOrNull(raw.returnRatePercent),
		recordedAt: textOrNull(raw.recordedAt)
	};
}
/**
* 历史接口返回体归一化（播种与 /history 代转共用）。
* @param raw - 上游 JSON。
* @returns 结构完整的返回体。
*/
function normalizeHistoryPayload(raw) {
	const record = isRecord(raw) ? raw : {};
	const items = [];
	if (Array.isArray(record.items)) for (const entry of record.items) {
		const item = normalizeItem(entry);
		if (item !== void 0) items.push(item);
	}
	return {
		tasks: normalizeTasks(record.tasks),
		summary: normalizeSummary(record.summary),
		backfillSummary: normalizeSummary(record.backfillSummary),
		totalCount: finiteNumber(record.totalCount) ?? items.length,
		offset: finiteNumber(record.offset) ?? 0,
		limit: finiteNumber(record.limit) ?? items.length,
		items
	};
}
//#endregion
//#region
/**
* 归一化 `/stock-push/feed` 返回体。
* @param raw - fetch 解析后的 JSON。
* @returns 结构完整的 feed；完全不是 feed 形状时 undefined（调用方按错误处理）。
*/
function normalizeFeed(raw) {
	if (!isRecord(raw)) return void 0;
	if (raw.ok === false) return void 0;
	if (!Array.isArray(raw.items) && !isRecord(raw.connection)) return void 0;
	const events = [];
	if (Array.isArray(raw.events)) for (const entry of raw.events) {
		const event = normalizeFeedEvent(entry);
		if (event !== void 0) events.push(event);
	}
	const items = [];
	if (Array.isArray(raw.items)) for (const entry of raw.items) {
		const item = normalizeItem(entry);
		if (item !== void 0) items.push(item);
	}
	const counts = isRecord(raw.counts) ? raw.counts : {};
	return {
		connection: normalizeConnection(raw.connection),
		cursor: finiteNumber(raw.cursor) ?? 0,
		reset: raw.reset === true,
		events,
		items,
		tasks: normalizeTasks(raw.tasks),
		summary: normalizeSummary(raw.summary),
		backfillSummary: normalizeSummary(raw.backfillSummary),
		counts: {
			total: finiteNumber(counts.total) ?? items.length,
			pending: finiteNumber(counts.pending) ?? 0,
			sold: finiteNumber(counts.sold) ?? 0
		},
		totalCount: finiteNumber(raw.totalCount) ?? items.length,
		seeded: raw.seeded === true,
		seededAt: textOrNull(raw.seededAt),
		snapshotAt: textOrNull(raw.snapshotAt),
		serverTime: textOrNull(raw.serverTime) ?? ""
	};
}
/**
* 归一化单条推送事件：seq 与 item 缺任一就丢弃（无法去重/展示）。
* @param raw - 事件对象。
* @returns 归一化后的事件或 undefined。
*/
function normalizeFeedEvent(raw) {
	if (!isRecord(raw)) return void 0;
	const type = nonEmptyText(raw.type);
	if (type !== "pick" && type !== "sell") return void 0;
	const seq = finiteNumber(raw.seq);
	if (seq === void 0) return void 0;
	const item = normalizeItem(raw.item);
	if (item === void 0) return void 0;
	return {
		seq,
		type,
		at: textOrNull(raw.at) ?? "",
		item
	};
}
/**
* 归一化连接体检：未知状态按 connecting 展示（不把界面卡在空白）。
* @param raw - feed.connection。
* @returns 结构完整的连接信息。
*/
function normalizeConnection(raw) {
	const record = isRecord(raw) ? raw : {};
	const state = nonEmptyText(record.state);
	return {
		state: state === "connected" || state === "reconnecting" || state === "offline" || state === "connecting" ? state : "connecting",
		lastEventAt: textOrNull(record.lastEventAt),
		lastError: textOrNull(record.lastError),
		lastErrorAt: textOrNull(record.lastErrorAt),
		reconnectAttempt: finiteNumber(record.reconnectAttempt) ?? 0,
		baseUrl: nonEmptyText(record.baseUrl) ?? ""
	};
}
/**
* 解析 `/stock-push/history` 返回体。
* 成功时是服务器原样的历史 payload；失败时 Host 返回 502 + `{ ok:false, error }`，这里转成异常，
* 避免把失败响应当成「空历史」静默展示。非 JSON、空响应体、缺 `items` 的响应同样抛错，
* 让面板进入错误态并提供重试，而不是显示「暂无历史记录」。
* @param raw - fetch 解析后的 JSON。
* @returns 归一化后的历史返回体。
* @throws 当 Host 报告上游不可用、或响应体不是历史 payload 时。
*/
function parseHistoryResponse(raw) {
	if (raw === void 0 || !isRecord(raw)) throw new Error("历史接口返回了无法解析的响应");
	if (raw.ok === false) {
		const error = isRecord(raw.error) ? raw.error : {};
		throw new Error(nonEmptyText(error.message) ?? "历史接口不可用");
	}
	if (!Array.isArray(raw.items)) throw new Error("历史接口返回体缺少 items");
	return normalizeHistoryPayload(raw);
}
/**
* 合并推送事件：reset 时整体替换，否则按 seq 去重追加并保留最近 EVENTS_LIMIT 条。
* @param previous - 页面已保留的事件（seq 升序）。
* @param incoming - 本次 feed 返回的增量（或全量）事件。
* @param reset - 本次是否为 reset 全量。
* @returns 新的事件数组（seq 升序）。
*/
function mergeEvents(previous, incoming, reset) {
	if (reset) return incoming.slice(-200);
	const seen = new Set(previous.map((event) => event.seq));
	const merged = [...previous];
	for (const event of incoming) {
		if (seen.has(event.seq)) continue;
		seen.add(event.seq);
		merged.push(event);
	}
	merged.sort((left, right) => left.seq - right.seq);
	return merged.slice(-200);
}
/**
* 合并任务下拉的数据源（feed.tasks 与 history.tasks 各可能先到）。
* @param left - 一组任务。
* @param right - 另一组任务。
* @returns 按 taskId 去重后的任务列表。
*/
function mergeTasks(left, right) {
	const seen = /* @__PURE__ */ new Set();
	const merged = [];
	for (const task of [...left, ...right]) {
		if (seen.has(task.taskId)) continue;
		seen.add(task.taskId);
		merged.push(task);
	}
	return merged;
}
/** 上海时区“今天”的日期格式化器：en-CA 的日期部分正好是 `YYYY-MM-DD`。 */
var SHANGHAI_TODAY = new Intl.DateTimeFormat("en-CA", {
	timeZone: "Asia/Shanghai",
	year: "numeric",
	month: "2-digit",
	day: "2-digit"
});
/**
* 计算上海时区的今天（`YYYY-MM-DD`），不依赖本地时区裸 `Date`。
* @param now - 当前时刻（测试可注入）；缺省取系统当前时间。
* @returns 形如 `2026-11-30`。
*/
function shanghaiToday(now = /* @__PURE__ */ new Date()) {
	return SHANGHAI_TODAY.format(now);
}
/**
* 判断一条记录属于今天的哪类推送。
* @param item - 一条推荐/卖出记录。
* @param today - 上海时区的 `YYYY-MM-DD`。
* @returns `pick` / `sell` / null（不属于今天）。
*/
function todayPushTypeOf(item, today) {
	if (item.status === "pending") return item.sourceScreeningDate === today ? "pick" : null;
	if (item.status === "sold") return item.sellTradingDate === today ? "sell" : null;
	return null;
}
/**
* 事件匹配键：同 taskId + sourceScreeningDate + code + type 才算同一条。
* @param type - pick / sell。
* @param item - 记录。
* @returns 字符串键。
*/
function todayEventKey(type, item) {
	return `${type}|${item.taskId}|${item.sourceScreeningDate}|${item.code}`;
}
/**
* 生成「今日推送」卡片列表：过滤今天、补充事件时间、按时间倒序（同时间按代码稳定排序）。
* @param items - `/stock-push/feed` 的 items（当前快照）。
* @param events - 事件环（feed.events 与 watcher journal 合并后的列表）。
* @param today - 上海时区 `YYYY-MM-DD`（测试可注入）。
* @returns 今日卡片数组。
*/
function todayPushCards(items, events, today) {
	const eventAt = /* @__PURE__ */ new Map();
	for (const event of events) {
		if (event.at === "") continue;
		eventAt.set(todayEventKey(event.type, event.item), event.at);
	}
	const cards = [];
	for (const item of items) {
		const type = todayPushTypeOf(item, today);
		if (type === null) continue;
		const key = todayEventKey(type, item);
		const fallback = type === "sell" ? item.sellTriggeredAt ?? item.recordedAt : item.recordedAt;
		const timeAt = eventAt.get(key) ?? fallback ?? null;
		const epoch = timeAt === null ? NaN : Date.parse(timeAt);
		cards.push({
			key,
			type,
			item,
			timeAt,
			sortAt: Number.isFinite(epoch) ? epoch : 0
		});
	}
	cards.sort((left, right) => right.sortAt - left.sortAt || left.item.code.localeCompare(right.item.code) || left.key.localeCompare(right.key));
	return cards;
}
/** 上海时区格式化器；`hourCycle: h23` 避免 zh-CN 把午夜格式化成 24 点。 */
var SHANGHAI_FORMATTER = new Intl.DateTimeFormat("zh-CN", {
	timeZone: "Asia/Shanghai",
	year: "numeric",
	month: "2-digit",
	day: "2-digit",
	hour: "2-digit",
	minute: "2-digit",
	second: "2-digit",
	hourCycle: "h23"
});
/**
* 取格式化结果里的一段。
* @param parts - `formatToParts` 结果。
* @param type - 段类型。
* @returns 段文本，缺失时空串。
*/
function partOf(parts, type) {
	return parts.find((part) => part.type === type)?.value ?? "";
}
/**
* ISO 时间 → 上海时区 `YYYY-MM-DD HH:mm:ss`。
* 接受 `Z`（UTC）与 `+08:00`（上海）两种串，都换算到同一时区显示。
* @param value - ISO 时间字符串或 null。
* @returns 形如 `2026-11-27 15:34:20`；缺失或无法解析时 '—'。
*/
function formatShanghaiTime(value) {
	if (typeof value !== "string" || value.trim() === "") return "—";
	const date = new Date(value);
	if (Number.isNaN(date.getTime())) return "—";
	const parts = SHANGHAI_FORMATTER.formatToParts(date);
	return `${partOf(parts, "year")}-${partOf(parts, "month")}-${partOf(parts, "day")} ${partOf(parts, "hour")}:${partOf(parts, "minute")}:${partOf(parts, "second")}`;
}
/**
* ISO 时间 → 上海时区 `HH:mm`（离线/过期提示里的“最后更新”用）。
* @param value - ISO 时间字符串或 null。
* @returns 形如 `15:34`；缺失或无法解析时 '—'。
*/
function formatShanghaiClock(value) {
	const text = formatShanghaiTime(value);
	return text === "—" ? "—" : text.slice(11, 16);
}
/**
* 价格：最多 3 位小数，去掉尾随 0（低价 ETF 的 1.941 不会被截成 1.94）。
* @param value - 价格或 null。
* @returns 格式化文本，缺失时 '—'。
*/
function formatPrice(value) {
	if (typeof value !== "number" || !Number.isFinite(value)) return "—";
	return value.toFixed(3).replace(/0+$/, "").replace(/\.$/, "");
}
/**
* 收益率（带正负号，保留 2 位）。
* @param value - 收益率百分数，或 null。
* @returns 形如 `+1.23%` / `-0.45%`，缺失时 '—'。
*/
function formatSignedPercent(value) {
	if (typeof value !== "number" || !Number.isFinite(value)) return "—";
	const fixed = value.toFixed(2);
	return value > 0 ? `+${fixed}%` : `${fixed}%`;
}
/**
* 百分比（不带正负号，胜率用，保留 2 位）。
* @param value - 百分数，或 null。
* @returns 形如 `55.00%`，缺失时 '—'。
*/
function formatPercent(value) {
	if (typeof value !== "number" || !Number.isFinite(value)) return "—";
	return `${value.toFixed(2)}%`;
}
/**
* 统计条数（整数）。
* @param value - 计数，或 null。
* @returns 整数字符串，缺失时 '—'。
*/
function formatCount(value) {
	if (typeof value !== "number" || !Number.isFinite(value)) return "—";
	return String(Math.trunc(value));
}
/**
* 数值色调。
* @param value - 收益率百分数，或 null。
* @returns up / down / flat。
*/
function returnTone(value) {
	if (typeof value !== "number" || !Number.isFinite(value) || value === 0) return "flat";
	return value > 0 ? "up" : "down";
}
//#endregion
//#region
/** 插件在 Client locale 服务里的命名空间。 */
var NS = "stock-push";
var ZH = {
	title: "股票推送",
	guideDescription: "接收 AI 持仓（选股）与卖出推送，并翻查历史推荐/卖出记录。",
	"entry.label": "股票推送",
	"entry.tooltip": "打开股票推送面板",
	"entry.unreadAria": "{label}（{count} 条未读）",
	"panel.refresh": "刷新",
	"panel.loading": "正在连接股票推送…",
	"panel.error": "读取推送失败",
	"panel.invalid": "推送返回体无法识别",
	"panel.networkError": "连不上宿主推送路由，请确认 DSH 正在运行。",
	"panel.upstreamError": "服务器暂不可用，请稍后重试。",
	"panel.retry": "重试",
	"section.label": "面板分段",
	"section.history": "历史记录",
	"tabs.today": "今日推送",
	"today.tabCount": "今日推送 {count}",
	"today.count": "{count} 条",
	"today.emptyTitle": "今天还没有推送",
	"today.emptyHint": "今天还没有新的选股或卖出记录。",
	"today.viewHistory": "查看历史 {count} 条",
	"today.badge.pick": "新推荐",
	"today.badge.sell": "卖出确认",
	"conn.connecting": "连接中",
	"conn.connected": "已连接",
	"conn.reconnecting": "重连中",
	"conn.offline": "离线",
	"conn.lastEvent": "最近推送",
	"conn.lastHeartbeat": "最近心跳",
	"conn.stale": "连接断开，数据可能过期（最后更新 {time}）",
	"conn.serverTime": "服务器时间",
	"conn.lastError": "最近错误",
	"summary.title": "实盘（不含回填）",
	"summary.totalReturn": "累计收益",
	"summary.averageReturn": "平均收益",
	"summary.winRate": "胜率",
	"summary.pending": "待卖",
	"summary.pendingAction": "查看待卖明细",
	"summary.records": "{count} 条",
	"summary.backfillLine": "回填 {count} 条 · 胜率 {winRate}",
	"notify.title.pick": "股票推送 · 新推荐",
	"notify.title.sell": "股票推送 · 卖出确认",
	"notify.title.batch": "股票推送 · {count} 条新推送",
	"notify.body.pending": "{head} · 选股日 {date}",
	"notify.body.sold": "{head} · 卖出价 {price} · {change}",
	"notify.listSeparator": "、",
	"notify.body.more": " 等 {rest} 条",
	"status.pending": "待卖",
	"status.sold": "已卖",
	"source.live": "实盘",
	"source.backfill": "回填",
	"metric.sellPrice": "卖出价",
	"metric.sellTime": "卖出时间",
	"metric.returnRate": "收益率",
	"metric.task": "任务",
	"metric.sellDate": "卖出日",
	"metric.screeningDate": "选股日",
	"history.taskAll": "全部任务",
	"history.statusLabel": "状态过滤",
	"history.status.all": "全部",
	"history.status.pending": "待卖",
	"history.status.sold": "已卖",
	"history.filterNote": "服务端不支持状态参数，状态过滤只作用于当前页。",
	"history.emptyTitle": "暂无历史记录",
	"history.emptyHint": "服务器还没有可翻查的推荐/卖出记录。",
	"history.emptyFiltered": "当前页没有符合状态过滤的记录。",
	"history.loading": "正在加载历史…",
	"history.error": "加载历史失败",
	"history.range": "第 {from}-{to} 条 / 共 {total} 条",
	"history.page": "第 {page} / {pages} 页",
	"history.prev": "上一页",
	"history.next": "下一页"
};
var EN = {
	title: "Stock push",
	guideDescription: "Receive live AI pick and sell pushes, and browse historical pick and sell records.",
	"entry.label": "Stock push",
	"entry.tooltip": "Open the stock push panel",
	"entry.unreadAria": "{label} ({count} unread)",
	"panel.refresh": "Refresh",
	"panel.loading": "Connecting to stock push…",
	"panel.error": "Could not read pushes",
	"panel.invalid": "Unrecognized push response",
	"panel.networkError": "Cannot reach the host push route. Make sure DSH is running.",
	"panel.upstreamError": "The server is unavailable. Try again later.",
	"panel.retry": "Retry",
	"section.label": "Panel sections",
	"section.history": "History",
	"tabs.today": "Today's pushes",
	"today.tabCount": "Today's pushes {count}",
	"today.count": "{count} items",
	"today.emptyTitle": "No pushes today yet",
	"today.emptyHint": "No new picks or sell records today.",
	"today.viewHistory": "View {count} records",
	"today.badge.pick": "New pick",
	"today.badge.sell": "Sell confirmed",
	"conn.connecting": "Connecting",
	"conn.connected": "Connected",
	"conn.reconnecting": "Reconnecting",
	"conn.offline": "Offline",
	"conn.lastEvent": "Last push",
	"conn.lastHeartbeat": "Last heartbeat",
	"conn.stale": "Connection lost; data may be stale (last update {time})",
	"conn.serverTime": "Server time",
	"conn.lastError": "Last error",
	"summary.title": "Live (excl. backfill)",
	"summary.totalReturn": "Total return",
	"summary.averageReturn": "Average return",
	"summary.winRate": "Win rate",
	"summary.pending": "Pending",
	"summary.pendingAction": "View pending records",
	"summary.records": "{count} records",
	"summary.backfillLine": "Backfill {count} records · win rate {winRate}",
	"notify.title.pick": "Stock push · New pick",
	"notify.title.sell": "Stock push · Sell confirmed",
	"notify.title.batch": "Stock push · {count} new pushes",
	"notify.body.pending": "{head} · screened {date}",
	"notify.body.sold": "{head} · sold at {price} · {change}",
	"notify.listSeparator": ", ",
	"notify.body.more": " and {rest} more",
	"status.pending": "Pending",
	"status.sold": "Sold",
	"source.live": "Live",
	"source.backfill": "Backfill",
	"metric.sellPrice": "Sell price",
	"metric.sellTime": "Sold at",
	"metric.returnRate": "Return",
	"metric.task": "Task",
	"metric.sellDate": "Sell date",
	"metric.screeningDate": "Screening date",
	"history.taskAll": "All tasks",
	"history.statusLabel": "Status filter",
	"history.status.all": "All",
	"history.status.pending": "Pending",
	"history.status.sold": "Sold",
	"history.filterNote": "The server has no status parameter, so the status filter applies to this page only.",
	"history.emptyTitle": "No history yet",
	"history.emptyHint": "The server has no pick or sell records to browse.",
	"history.emptyFiltered": "No records on this page match the status filter.",
	"history.loading": "Loading history…",
	"history.error": "Could not load history",
	"history.range": "{from}-{to} of {total}",
	"history.page": "Page {page} of {pages}",
	"history.prev": "Previous",
	"history.next": "Next"
};
/**
* 把字典注册到客户端 locale 服务；返回释放函数（重复注册的标签直接跳过）。
* @param ctx - Client 上下文（`locale` 已注入）。
* @returns 一次性释放函数。
*/
function registerTexts(ctx) {
	const disposers = [];
	const packs = [["en", EN], ["zh", ZH]];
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
//#endregion
//#region
var css = `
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
function Styles() {
	return /* @__PURE__ */ react.createElement("style", null, css);
}
/** watcher 事件日志上限：与 `feed.ts` 的 `EVENTS_LIMIT`（200，Host 事件环同口径）一致。 */
var JOURNAL_LIMIT = 200;
/** 未读上限：只是防止数十年不点导致数字溢出，红点本身最多显示 9+。 */
var UNREAD_CAP = 9999;
var snapshot = Object.freeze({
	unread: 0,
	panelOpen: false,
	events: Object.freeze([])
});
var listeners = /* @__PURE__ */ new Set();
/**
* 当前「可见」的面板实例集合（dock + float 两个实例会同时存在）。
*
* 为什么不是 mount/unmount 近似：DSH 收起右侧边栏时 docked 正文**不会卸载**（只是 translateX 收起），
* 所以面板挂载 ≠ 用户看得见。实例可见性由 `sidebar.right.pane.tab` 的 `useTabInfo().tab.visible`
* 驱动（宿主已算好 active && (float || (expanded && ...))），隐藏时仍保留实例、仍然可以轮询，
* 只是不再清零/遮挡未读。
*/
var visiblePanels = /* @__PURE__ */ new Set();
/** 通知所有订阅者（单个监听器抛错不影响其它监听器）。 */
function emit() {
	for (const listener of listeners) try {
		listener();
	} catch {}
}
/** 换快照并通知订阅者；快照冻结，`useSyncExternalStore` 依赖引用变化判断是否重渲染。 */
function publish(next) {
	snapshot = Object.freeze(next);
	emit();
}
/**
* 订阅共享快照（`useSyncExternalStore` 用）。
* @param listener - 快照变化时调用。
* @returns 取消订阅函数。
*/
function subscribePushPresence(listener) {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}
/**
* 读当前共享快照；未变化时返回同一引用（`useSyncExternalStore` 的约定）。
* @returns 不可变快照。
*/
function getPushPresence() {
	return snapshot;
}
/**
* 纯函数：算下一未读数。面板可见时恒为 0（用户正在看，不需要红点），否则累加新增条数。
* @param current - 当前未读数。
* @param added - 本次新增（去重后）的事件条数。
* @param panelOpen - 面板是否打开。
* @returns 下一未读数（非负整数，带上限）。
*/
function nextUnread(current, added, panelOpen) {
	if (panelOpen) return 0;
	return Math.min(UNREAD_CAP, (Number.isFinite(current) && current > 0 ? Math.trunc(current) : 0) + (Number.isFinite(added) && added > 0 ? Math.trunc(added) : 0));
}
/**
* 红点上的文字：0 隐藏，1-9 原样，>9 显示 `9+`。
* @param count - 未读数。
* @returns 红点文本；0 或非法值返回空串（调用方据此不渲染红点）。
*/
function unreadBadgeText(count) {
	if (!Number.isFinite(count) || count <= 0) return "";
	const whole = Math.trunc(count);
	return whole > 9 ? `9+` : String(whole);
}
/**
* 设置某个面板实例是否「真的可见」（`sidebar.right.pane.tab` 的 `useTabInfo().tab.visible` 驱动）。
*
* 收起右侧边栏时 docked 正文仍然挂载，所以必须由宿主可见性驱动、不能用 mount/unmount 近似：
* - `visible=true`：记入可见集合；只要有一个实例可见，未读就清零（用户正在看）；
* - `visible=false`：移出可见集合；全部实例都不可见后才恢复累计未读 / 允许通知；
* - 同一实例重复调用幂等；dock + float 两个实例互不影响。
* @param instanceId - 面板实例 id（`React.useId()`，每个实例唯一）。
* @param visible - 宿主算出的可见性。
*/
function setPanelVisibility(instanceId, visible) {
	if (visible) visiblePanels.add(instanceId);
	else visiblePanels.delete(instanceId);
	const panelOpen = visiblePanels.size > 0;
	const unread = visible ? 0 : snapshot.unread;
	if (snapshot.panelOpen === panelOpen && snapshot.unread === unread) return;
	publish({
		...snapshot,
		panelOpen,
		unread
	});
}
/**
* 是否有任一面板实例可见（后台 watcher 的未读/通知判定都读它）。
* @returns 任一实例可见时为 true。
*/
function isPanelOpen() {
	return visiblePanels.size > 0;
}
/**
* 把 seq 升序去重后截到上限；不看原数组顺序（Host 给的是升序，但这里防御上游漂移）。
* @param events - 待整理事件。
* @param limit - 保留条数上限。
* @returns 新的、升序且 seq 唯一的事件数组。
*/
function ordered(events, limit) {
	const seen = /* @__PURE__ */ new Set();
	const list = [];
	for (const event of events) {
		if (seen.has(event.seq)) continue;
		seen.add(event.seq);
		list.push(event);
	}
	list.sort((left, right) => left.seq - right.seq);
	return list.slice(-limit);
}
/**
* 合并事件日志：只接收 seq 没见过的事件，返回合并结果与真正新增条数。
* 「真正新增」按 seq 去重，保证同一事件即使被重复喂进来也只计一次未读、只进一次日志。
* @param previous - 已保留的事件（升序）。
* @param incoming - 新到事件。
* @returns 合并后事件数组与新增条数。
*/
function mergeJournal(previous, incoming) {
	const seen = new Set(previous.map((event) => event.seq));
	const added = [];
	for (const event of incoming) {
		if (seen.has(event.seq)) continue;
		seen.add(event.seq);
		added.push(event);
	}
	if (added.length === 0) return {
		events: previous,
		added: 0
	};
	return {
		events: [...previous, ...added].sort((left, right) => left.seq - right.seq).slice(-200),
		added: added.length
	};
}
/**
* 判断两组事件是否内容相同（同长度且同 seq、同引用）：相同则不发布，避免无谓重渲染。
* @param left - 一组事件。
* @param right - 另一组事件。
* @returns 可视为同一份列表时为 true。
*/
function sameEvents(left, right) {
	if (left === right) return true;
	if (left.length !== right.length) return false;
	for (let index = 0; index < left.length; index += 1) if (left[index] !== right[index]) return false;
	return true;
}
/**
* 后台 watcher 收到「必为新事件」的增量：并入事件日志；面板不可见时累加未读。
* 面板可见时只更新日志（列表仍会刷新），未读保持 0——这是需求 2 的核心判定。
* @param fresh - watcher 按游标筛出的新事件（seq 升序）。
*/
function pushFreshEvents(fresh) {
	if (fresh.length === 0) return;
	const merged = mergeJournal(snapshot.events, fresh);
	if (merged.added === 0) return;
	const unread = nextUnread(snapshot.unread, merged.added, isPanelOpen());
	if (unread === snapshot.unread && merged.events === snapshot.events) return;
	publish({
		...snapshot,
		events: merged.events,
		unread
	});
}
/**
* watcher 的 reset / 首轮基线：整体替换事件日志（不累加未读、不通知）。
* 首次加载与 Host 重启时事件环可能是旧的，用全量替换让列表自愈即可。
* @param events - feed 返回的全量事件（Host 事件环）。
*/
function replaceEvents(events) {
	const next = ordered(events, JOURNAL_LIMIT);
	if (sameEvents(snapshot.events, next)) return;
	publish({
		...snapshot,
		events: next
	});
}
//#endregion
//#region
/** feed 路由（同源，Host 半注册）。 */
var FEED_PATH$1 = "/stock-push/feed";
/** 历史代转路由（同源，Host 半注册）。 */
var HISTORY_PATH = "/stock-push/history";
/** 轮询间隔（spec 2.3：每 2s 一次）。 */
var POLL_MS = 2e3;
/** feed 尚未加载时的今日卡片占位（保持引用稳定，避免每次渲染新建数组）。 */
var EMPTY_TODAY_CARDS = [];
/** 缺失 `useTabInfo` 时的占位：普通函数、不含 hook，调用安全，返回「不知道可见性」。 */
var NO_TAB_INFO = () => ({ tab: void 0 });
/**
* 面板正文：订阅 feed、维护增量事件、按需翻历史。
* @param props - 本地化翻译函数。
* @returns 右侧面板根节点。
*/
function StockPushPanel({ t, useTabInfo }) {
	const [feed, setFeed] = react.useState(null);
	const [events, setEvents] = react.useState([]);
	const [feedError, setFeedError] = react.useState("");
	const [syncing, setSyncing] = react.useState(false);
	const [section, setSection] = react.useState("today");
	const [historyOffset, setHistoryOffset] = react.useState(0);
	const [taskId, setTaskId] = react.useState("");
	const [statusFilter, setStatusFilter] = react.useState("all");
	const [historyTick, setHistoryTick] = react.useState(0);
	const [history, setHistory] = react.useState({
		status: "loading",
		payload: null,
		error: ""
	});
	const tabIdBase = react.useId();
	const todayTabId = `${tabIdBase}-tab-today`;
	const historyTabId = `${tabIdBase}-tab-history`;
	const tabpanelId = `${tabIdBase}-tabpanel`;
	const alive = react.useRef(true);
	const cursor = react.useRef(0);
	const pollInFlight = react.useRef(false);
	const feedAbort = react.useRef(null);
	const todayTabRef = react.useRef(null);
	const historyTabRef = react.useRef(null);
	const tabInfo = (useTabInfo ?? NO_TAB_INFO)();
	const hasTabInfo = tabInfo?.tab !== void 0;
	const tabVisible = tabInfo?.tab?.visible === true;
	const instanceId = tabIdBase;
	const presence = react.useSyncExternalStore(subscribePushPresence, getPushPresence, getPushPresence);
	react.useEffect(() => {
		setPanelVisibility(instanceId, hasTabInfo ? tabVisible : true);
	}, [
		instanceId,
		hasTabInfo,
		tabVisible
	]);
	react.useEffect(() => () => setPanelVisibility(instanceId, false), [instanceId]);
	react.useEffect(() => {
		const incoming = presence.events;
		if (incoming.length === 0) return;
		setEvents((previous) => mergeEvents(previous, incoming, false));
	}, [presence.events]);
	react.useEffect(() => {
		alive.current = true;
		return () => {
			alive.current = false;
			feedAbort.current?.abort();
			feedAbort.current = null;
		};
	}, []);
	/**
	* 拉一次 feed：带 `since` 游标，reset 时整体替换事件，否则按 seq 去重追加。
	* 同时更新 items / summary / tasks / 连接态（它们每次都是全量快照）。
	*/
	const pollFeed = react.useCallback(async () => {
		if (pollInFlight.current) return;
		pollInFlight.current = true;
		setSyncing(true);
		const controller = new AbortController();
		feedAbort.current?.abort();
		feedAbort.current = controller;
		try {
			const response = await fetch(resolveEndpoint(`${FEED_PATH$1}?since=${cursor.current}`), {
				headers: { accept: "application/json" },
				cache: "no-store",
				signal: controller.signal
			});
			if (!response.ok) throw new Error(`HTTP ${response.status}`);
			const next = normalizeFeed(await response.json().catch(() => void 0));
			if (next === void 0) throw new Error(t("panel.invalid"));
			if (!alive.current) return;
			cursor.current = next.cursor;
			setFeed(next);
			setEvents((previous) => mergeEvents(previous, next.events, next.reset));
			setFeedError("");
		} catch (error) {
			if (!alive.current || controller.signal.aborted) return;
			setFeedError(describeError(error));
		} finally {
			pollInFlight.current = false;
			if (alive.current) setSyncing(false);
			if (feedAbort.current === controller) feedAbort.current = null;
		}
	}, [t]);
	react.useEffect(() => {
		let stopped = false;
		let timer;
		const loop = async () => {
			await pollFeed();
			if (stopped) return;
			timer = window.setTimeout(() => {
				loop();
			}, POLL_MS);
		};
		loop();
		return () => {
			stopped = true;
			if (timer !== void 0) window.clearTimeout(timer);
			feedAbort.current?.abort();
			feedAbort.current = null;
		};
	}, [pollFeed]);
	react.useEffect(() => {
		const controller = new AbortController();
		setHistory((previous) => ({
			status: "loading",
			payload: previous.payload,
			error: ""
		}));
		const query = new URLSearchParams({
			offset: String(historyOffset),
			limit: String(30)
		});
		if (taskId !== "") query.set("taskId", taskId);
		(async () => {
			try {
				const payload = parseHistoryResponse(await (await fetch(resolveEndpoint(`${HISTORY_PATH}?${query.toString()}`), {
					headers: { accept: "application/json" },
					cache: "no-store",
					signal: controller.signal
				})).json().catch(() => void 0));
				if (!alive.current) return;
				setHistory({
					status: "ready",
					payload,
					error: ""
				});
			} catch (error) {
				if (controller.signal.aborted || !alive.current) return;
				setHistory((previous) => ({
					status: "error",
					payload: previous.payload,
					error: describeError(error)
				}));
			}
		})();
		return () => {
			controller.abort();
		};
	}, [
		historyOffset,
		taskId,
		historyTick
	]);
	/** 手动刷新：feed 立即拉一次（不等下一轮定时器）+ 历史重新请求。 */
	const refresh = () => {
		pollFeed();
		setHistoryTick((value) => value + 1);
	};
	/** 切换任务过滤时回到第一页，避免落在越界 offset 上。 */
	const changeTask = (nextTaskId) => {
		setTaskId(nextTaskId);
		setHistoryOffset(0);
	};
	/** 切到历史分段并重新取一页（今日空态的「查看历史」与摘要「待卖」明细共用）。 */
	const showHistory = () => {
		setSection("history");
		setHistoryTick((value) => value + 1);
	};
	/** 摘要卡「待卖」一键明细：切到历史、只看 pending、回到第一页并重取。 */
	const showPending = () => {
		setStatusFilter("pending");
		setHistoryOffset(0);
		setSection("history");
		setHistoryTick((value) => value + 1);
	};
	/** 分段按钮上的左右方向键：切换分段并把焦点移到新选中的 tab。 */
	const onTabKeyDown = (event) => {
		if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
		event.preventDefault();
		const next = section === "today" ? "history" : "today";
		setSection(next);
		(next === "today" ? todayTabRef : historyTabRef).current?.focus();
	};
	const tasks = mergeTasks(feed?.tasks ?? [], history.payload?.tasks ?? []);
	const connection = feed?.connection ?? null;
	const lastEvent = events.length > 0 ? events[events.length - 1] : void 0;
	const lastDataAt = feed?.snapshotAt ?? feed?.seededAt ?? lastEvent?.at ?? null;
	const stale = feed !== null && connection !== null && connection.state !== "connected";
	const feedErrorInfo = feedError === "" ? null : friendlyError(t, feedError);
	const historyTotal = history.payload?.totalCount ?? feed?.totalCount ?? 0;
	const today = shanghaiToday();
	const todayCards = feed === null ? EMPTY_TODAY_CARDS : todayPushCards(feed.items, events, today);
	return /* @__PURE__ */ react.createElement("div", { className: "dsp-panel" }, /* @__PURE__ */ react.createElement(Styles, null), /* @__PURE__ */ react.createElement("header", { className: "dsp-head" }, /* @__PURE__ */ react.createElement("div", { className: "dsp-head-main" }, /* @__PURE__ */ react.createElement("div", { className: "dsp-title-row" }, /* @__PURE__ */ react.createElement("span", { className: "dsp-title" }, t("title")), /* @__PURE__ */ react.createElement("span", { className: "dsp-conn" }, /* @__PURE__ */ react.createElement("span", {
		className: "dsp-dot",
		"data-state": connection?.state ?? "connecting",
		"aria-hidden": "true"
	}), t(connectionKey(connection?.state)))), /* @__PURE__ */ react.createElement("div", { className: "dsp-sub" }, lastEvent !== void 0 ? `${t("conn.lastEvent")} ${formatShanghaiTime(lastEvent.at)}` : `${t("conn.lastHeartbeat")} ${formatShanghaiTime(connection?.lastEventAt ?? null)}`, " · ", t("conn.serverTime"), " ", formatShanghaiTime(feed?.serverTime ?? null)), connection !== null && connection.lastError !== null && /* @__PURE__ */ react.createElement("div", {
		className: "dsp-sub",
		"data-tone": "error",
		title: connection.lastError
	}, t("conn.lastError"), " · ", connection.lastError)), /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "dsp-icon-btn",
		title: t("panel.refresh"),
		"aria-label": t("panel.refresh"),
		disabled: syncing,
		onClick: refresh
	}, /* @__PURE__ */ react.createElement(RefreshIcon, null))), stale && /* @__PURE__ */ react.createElement("div", {
		className: "dsp-inline-warn",
		role: "status"
	}, t("conn.stale", { time: formatShanghaiClock(lastDataAt) })), feedErrorInfo !== null && /* @__PURE__ */ react.createElement("div", {
		className: "dsp-inline-error",
		role: "alert",
		title: feedErrorInfo.detail
	}, /* @__PURE__ */ react.createElement("span", { className: "dsp-inline-error-text" }, feedErrorInfo.text), /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "dsp-btn",
		onClick: () => {
			pollFeed();
		}
	}, t("panel.retry"))), /* @__PURE__ */ react.createElement(SummaryCard, {
		t,
		feed,
		onShowPending: showPending
	}), /* @__PURE__ */ react.createElement("div", {
		className: "dsp-tabs",
		role: "tablist",
		"aria-label": t("section.label")
	}, /* @__PURE__ */ react.createElement("button", {
		ref: todayTabRef,
		type: "button",
		id: todayTabId,
		className: "dsp-tab",
		role: "tab",
		"aria-selected": section === "today",
		"aria-controls": tabpanelId,
		tabIndex: section === "today" ? 0 : -1,
		onClick: () => setSection("today"),
		onKeyDown: onTabKeyDown
	}, todayCards.length > 0 ? t("today.tabCount", { count: todayCards.length }) : t("tabs.today")), /* @__PURE__ */ react.createElement("button", {
		ref: historyTabRef,
		type: "button",
		id: historyTabId,
		className: "dsp-tab",
		role: "tab",
		"aria-selected": section === "history",
		"aria-controls": tabpanelId,
		tabIndex: section === "history" ? 0 : -1,
		onClick: showHistory,
		onKeyDown: onTabKeyDown
	}, t("section.history"))), /* @__PURE__ */ react.createElement("div", {
		className: "dsp-body",
		role: "tabpanel",
		id: tabpanelId,
		"aria-labelledby": section === "today" ? todayTabId : historyTabId
	}, section === "today" ? /* @__PURE__ */ react.createElement(TodayPane, {
		t,
		feed,
		events,
		error: feedErrorInfo?.text ?? "",
		historyCount: historyTotal,
		onShowHistory: showHistory
	}) : /* @__PURE__ */ react.createElement(HistoryPane, {
		t,
		history,
		tasks,
		taskId,
		statusFilter,
		onTaskChange: changeTask,
		onStatusChange: setStatusFilter,
		onOffset: setHistoryOffset,
		onRetry: refresh
	})));
}
/**
* 把技术错误串映射成可读中文：网络失败 / 上游 5xx / 返回体异常各有专门文案，
* 原文保留在 `title` 里，方便用户反馈“到底哪一步失败”。
* @param t - 本地化翻译函数。
* @param raw - `describeError` 产出的原始错误串。
* @returns 本地化文案 + 原始细节。
*/
function friendlyError(t, raw) {
	const detail = raw.trim();
	if (/failed to fetch|networkerror|network error|load failed|fetch failed|econnrefused|enotfound/i.test(detail)) return {
		text: t("panel.networkError"),
		detail
	};
	if (/http\s*5\d\d|上游返回 HTTP 5|upstream-unavailable/i.test(detail)) return {
		text: t("panel.upstreamError"),
		detail
	};
	if (/无法解析|无法识别|缺少 items/i.test(detail)) return {
		text: t("panel.invalid"),
		detail
	};
	return {
		text: t("panel.error"),
		detail
	};
}
/** 连接态 → 文案 key（未知状态按 connecting 展示）。 */
function connectionKey(state) {
	if (state === "connected" || state === "reconnecting" || state === "offline" || state === "connecting") return `conn.${state}`;
	return "conn.connecting";
}
/** 顶部摘要卡：实盘口径（不含回填）四个指标 + 回填口径一行小字。 */
function SummaryCard({ t, feed, onShowPending }) {
	const summary = feed?.summary ?? null;
	const total = summary?.totalReturnPercent ?? null;
	const average = summary?.averageReturnPercent ?? null;
	const pending = summary === null ? null : summary.pendingCount;
	const backfill = feed?.backfillSummary ?? null;
	const liveCount = summary === null ? null : summary.totalCount;
	return /* @__PURE__ */ react.createElement("section", {
		className: "dsp-summary",
		"aria-label": t("summary.title")
	}, /* @__PURE__ */ react.createElement("div", { className: "dsp-summary-head" }, /* @__PURE__ */ react.createElement("span", null, t("summary.title")), liveCount !== null && /* @__PURE__ */ react.createElement("span", { className: "dsp-summary-total" }, t("summary.records", { count: liveCount }))), /* @__PURE__ */ react.createElement("div", { className: "dsp-summary-grid" }, /* @__PURE__ */ react.createElement("div", { className: "dsp-cell" }, /* @__PURE__ */ react.createElement("span", { className: "dsp-cell-label" }, t("summary.totalReturn")), /* @__PURE__ */ react.createElement("span", {
		className: "dsp-cell-value",
		"data-tone": returnTone(total)
	}, formatSignedPercent(total))), /* @__PURE__ */ react.createElement("div", { className: "dsp-cell" }, /* @__PURE__ */ react.createElement("span", { className: "dsp-cell-label" }, t("summary.averageReturn")), /* @__PURE__ */ react.createElement("span", {
		className: "dsp-cell-value",
		"data-tone": returnTone(average)
	}, formatSignedPercent(average))), /* @__PURE__ */ react.createElement("div", { className: "dsp-cell" }, /* @__PURE__ */ react.createElement("span", { className: "dsp-cell-label" }, t("summary.winRate")), /* @__PURE__ */ react.createElement("span", { className: "dsp-cell-value" }, formatPercent(summary?.winRatePercent ?? null))), /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "dsp-cell dsp-cell-button",
		onClick: onShowPending,
		"aria-label": t("summary.pendingAction"),
		title: t("summary.pendingAction")
	}, /* @__PURE__ */ react.createElement("span", { className: "dsp-cell-label" }, `${t("summary.pending")} ›`), /* @__PURE__ */ react.createElement("span", { className: "dsp-cell-value" }, formatCount(pending)))), backfill !== null && /* @__PURE__ */ react.createElement("div", { className: "dsp-backfill" }, t("summary.backfillLine", {
		count: backfill.totalCount,
		winRate: formatPercent(backfill.winRatePercent)
	})));
}
/**
* 今日推送分段：从 `feed.items` 过滤出上海时区今天的新推荐/卖出，按时间倒序展示。
* 事件环只用于补事件时间（`todayPushCards` 内部匹配），不决定有没有推送。
* @param props - 本地化、feed、事件环、历史条数与切换回调。
* @returns 今日卡片列表；无数据时为空态（可带“查看历史”）。
*/
function TodayPane({ t, feed, events, error, historyCount, onShowHistory, today: todayOverride }) {
	if (feed === null) {
		if (error !== "") return null;
		return /* @__PURE__ */ react.createElement(StateBox, {
			kind: "loading",
			title: t("panel.loading"),
			hint: ""
		});
	}
	const today = todayOverride ?? shanghaiToday();
	const cards = todayPushCards(feed.items, events, today);
	if (cards.length === 0) return /* @__PURE__ */ react.createElement(StateBox, {
		kind: "empty",
		title: t("today.emptyTitle"),
		hint: t("today.emptyHint"),
		actionLabel: historyCount > 0 ? t("today.viewHistory", { count: historyCount }) : void 0,
		onAction: historyCount > 0 ? onShowHistory : void 0
	});
	return /* @__PURE__ */ react.createElement(react.Fragment, null, /* @__PURE__ */ react.createElement("div", { className: "dsp-section-label" }, /* @__PURE__ */ react.createElement("span", null, t("tabs.today")), /* @__PURE__ */ react.createElement("span", null, t("today.count", { count: cards.length }))), cards.map((card) => /* @__PURE__ */ react.createElement(TodayCard, {
		key: card.key,
		t,
		card
	})));
}
/**
* 一条今天的推送卡片：
* - pick：新推荐徽标、名称+代码、选股日、来源口径（live/回填）、任务名；
* - sell：卖出确认徽标、名称+代码、卖出价、收益率（红涨绿跌）、卖出日、选股日。
* 右上角时间优先用事件环 `at`，否则 `sellTriggeredAt` / `recordedAt`，显示 `HH:mm`（title 带完整时刻）。
*/
function TodayCard({ t, card }) {
	const item = card.item;
	const isPick = card.type === "pick";
	const timeText = card.timeAt === null ? "—" : formatShanghaiClock(card.timeAt);
	const timeFull = card.timeAt === null ? "" : formatShanghaiTime(card.timeAt);
	return /* @__PURE__ */ react.createElement("article", { className: "dsp-card" }, /* @__PURE__ */ react.createElement("div", { className: "dsp-card-top" }, /* @__PURE__ */ react.createElement("span", {
		className: "dsp-badge",
		"data-kind": card.type
	}, isPick ? t("today.badge.pick") : t("today.badge.sell")), /* @__PURE__ */ react.createElement("span", {
		className: "dsp-badge",
		"data-kind": item.sourceKind
	}, item.sourceKind === "backfill" ? t("source.backfill") : t("source.live")), /* @__PURE__ */ react.createElement("span", {
		className: "dsp-stamp",
		title: timeFull
	}, timeText)), /* @__PURE__ */ react.createElement(NameRow, { item }), /* @__PURE__ */ react.createElement("div", { className: "dsp-metrics" }, isPick ? /* @__PURE__ */ react.createElement(Metric, {
		label: t("metric.screeningDate"),
		value: item.sourceScreeningDate === "" ? "—" : item.sourceScreeningDate
	}) : /* @__PURE__ */ react.createElement(react.Fragment, null, /* @__PURE__ */ react.createElement(Metric, {
		label: t("metric.sellPrice"),
		value: formatPrice(item.aiSellPrice)
	}), /* @__PURE__ */ react.createElement(Metric, {
		label: t("metric.returnRate"),
		value: formatSignedPercent(item.returnRatePercent),
		tone: returnTone(item.returnRatePercent)
	}), /* @__PURE__ */ react.createElement(Metric, {
		label: t("metric.sellDate"),
		value: item.sellTradingDate ?? "—"
	}), /* @__PURE__ */ react.createElement(Metric, {
		label: t("metric.screeningDate"),
		value: item.sourceScreeningDate === "" ? "—" : item.sourceScreeningDate
	}))), /* @__PURE__ */ react.createElement(CardFoot, {
		label: t("metric.task"),
		text: item.taskName === "" ? item.taskId : item.taskName
	}));
}
/** 历史记录分段：任务/状态过滤 + 30 条/页列表 + 翻页。 */
function HistoryPane({ t, history, tasks, taskId, statusFilter, onTaskChange, onStatusChange, onOffset, onRetry }) {
	const payload = history.payload;
	const offset = payload?.offset ?? 0;
	const pageItems = payload?.items ?? [];
	const total = payload?.totalCount ?? 0;
	const filtered = statusFilter === "all" ? pageItems : pageItems.filter((item) => item.status === statusFilter);
	const from = pageItems.length === 0 ? 0 : offset + 1;
	const to = pageItems.length === 0 ? 0 : offset + pageItems.length;
	const page = Math.floor(offset / 30) + 1;
	const pages = Math.max(1, Math.ceil(total / 30));
	const options = mergeTasks(tasks, taskId === "" ? [] : [{
		taskId,
		taskName: taskId
	}]);
	const historyErrorInfo = history.error === "" ? null : friendlyError(t, history.error);
	return /* @__PURE__ */ react.createElement(react.Fragment, null, /* @__PURE__ */ react.createElement("div", { className: "dsp-toolbar" }, /* @__PURE__ */ react.createElement("label", { className: "dsp-field" }, /* @__PURE__ */ react.createElement("span", { className: "dsp-field-label" }, t("metric.task")), /* @__PURE__ */ react.createElement("select", {
		className: "dsp-select",
		value: taskId,
		"aria-label": t("metric.task"),
		onChange: (event) => onTaskChange(event.target.value)
	}, /* @__PURE__ */ react.createElement("option", { value: "" }, t("history.taskAll")), options.map((task) => /* @__PURE__ */ react.createElement("option", {
		key: task.taskId,
		value: task.taskId
	}, task.taskName)))), /* @__PURE__ */ react.createElement("div", {
		className: "dsp-filter-group",
		role: "group",
		"aria-label": t("history.statusLabel")
	}, [
		"all",
		"pending",
		"sold"
	].map((value) => /* @__PURE__ */ react.createElement("button", {
		key: value,
		type: "button",
		className: "dsp-filter",
		"aria-pressed": statusFilter === value,
		onClick: () => onStatusChange(value)
	}, t(`history.status.${value}`))))), statusFilter !== "all" && /* @__PURE__ */ react.createElement("p", { className: "dsp-note" }, t("history.filterNote")), history.status === "error" && payload !== null && historyErrorInfo !== null && /* @__PURE__ */ react.createElement("p", {
		className: "dsp-note",
		"data-kind": "error",
		title: historyErrorInfo.detail
	}, `${t("history.error")} · ${historyErrorInfo.text}`), payload === null ? history.status === "error" && historyErrorInfo !== null ? /* @__PURE__ */ react.createElement(StateBox, {
		kind: "error",
		title: t("history.error"),
		hint: historyErrorInfo.text,
		detail: historyErrorInfo.detail,
		actionLabel: t("panel.retry"),
		onAction: onRetry
	}) : /* @__PURE__ */ react.createElement(StateBox, {
		kind: "loading",
		title: t("history.loading"),
		hint: ""
	}) : filtered.length === 0 ? pageItems.length === 0 ? /* @__PURE__ */ react.createElement(StateBox, {
		kind: "empty",
		title: t("history.emptyTitle"),
		hint: t("history.emptyHint")
	}) : /* @__PURE__ */ react.createElement(StateBox, {
		kind: "empty",
		title: t("history.emptyTitle"),
		hint: t("history.emptyFiltered")
	}) : filtered.map((item) => /* @__PURE__ */ react.createElement(HistoryCard, {
		key: `${item.taskId}:${item.sourceScreeningDate}:${item.code}`,
		t,
		item
	})), payload !== null && /* @__PURE__ */ react.createElement("div", { className: "dsp-pager" }, /* @__PURE__ */ react.createElement("span", null, t("history.range", {
		from,
		to,
		total
	})), /* @__PURE__ */ react.createElement("div", { className: "dsp-pager-actions" }, /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "dsp-btn",
		disabled: offset <= 0,
		onClick: () => onOffset(Math.max(0, offset - 30))
	}, t("history.prev")), /* @__PURE__ */ react.createElement("span", { className: "dsp-pager-page" }, t("history.page", {
		page,
		pages
	})), /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "dsp-btn",
		disabled: offset + 30 >= total,
		onClick: () => onOffset(offset + 30)
	}, t("history.next")))));
}
/** 一条历史记录卡片。 */
function HistoryCard({ t, item }) {
	const sold = item.status === "sold";
	return /* @__PURE__ */ react.createElement("article", { className: "dsp-card" }, /* @__PURE__ */ react.createElement("div", { className: "dsp-card-top" }, /* @__PURE__ */ react.createElement("span", {
		className: "dsp-badge",
		"data-status": item.status
	}, sold ? t("status.sold") : t("status.pending")), item.sourceKind === "backfill" && /* @__PURE__ */ react.createElement("span", {
		className: "dsp-badge",
		"data-kind": "backfill"
	}, t("source.backfill")), /* @__PURE__ */ react.createElement("span", {
		className: "dsp-stamp",
		title: item.recordedAt ?? ""
	}, formatShanghaiTime(item.recordedAt))), /* @__PURE__ */ react.createElement(NameRow, { item }), /* @__PURE__ */ react.createElement("div", { className: "dsp-metrics" }, sold ? /* @__PURE__ */ react.createElement(react.Fragment, null, /* @__PURE__ */ react.createElement(Metric, {
		label: t("metric.sellPrice"),
		value: formatPrice(item.aiSellPrice)
	}), /* @__PURE__ */ react.createElement(Metric, {
		label: t("metric.returnRate"),
		value: formatSignedPercent(item.returnRatePercent),
		tone: returnTone(item.returnRatePercent)
	}), item.sellTriggeredAt !== null && /* @__PURE__ */ react.createElement(Metric, {
		label: t("metric.sellTime"),
		value: formatShanghaiTime(item.sellTriggeredAt)
	}), item.sellTradingDate !== null && /* @__PURE__ */ react.createElement(Metric, {
		label: t("metric.sellDate"),
		value: item.sellTradingDate
	})) : /* @__PURE__ */ react.createElement(Metric, {
		label: t("metric.screeningDate"),
		value: item.sourceScreeningDate === "" ? "—" : item.sourceScreeningDate
	})), /* @__PURE__ */ react.createElement(CardFoot, {
		label: t("metric.task"),
		text: item.taskName === "" ? item.taskId : item.taskName
	}));
}
/** 名称 + 代码行（名称缺失时用代码当标题）。 */
function NameRow({ item }) {
	return /* @__PURE__ */ react.createElement("div", { className: "dsp-name-row" }, /* @__PURE__ */ react.createElement("span", { className: "dsp-name" }, item.name === "" ? item.code : item.name), /* @__PURE__ */ react.createElement("span", { className: "dsp-code" }, item.code));
}
/** 一个「标签 + 数值」指标。 */
function Metric({ label, value, tone }) {
	return /* @__PURE__ */ react.createElement("span", { className: "dsp-metric" }, label, /* @__PURE__ */ react.createElement("span", {
		className: "dsp-metric-value",
		"data-tone": tone
	}, value));
}
/** 卡片底部的一行弱化说明（任务名等）。 */
function CardFoot({ label, text }) {
	return /* @__PURE__ */ react.createElement("div", {
		className: "dsp-card-foot",
		title: text
	}, /* @__PURE__ */ react.createElement("span", { className: "dsp-card-foot-text" }, `${label} · ${text}`));
}
/** 居中状态块：加载（spinner）/ 空态 / 错误（可带重试按钮）。 */
function StateBox({ kind, title, hint, actionLabel, onAction, detail }) {
	return /* @__PURE__ */ react.createElement("div", {
		className: "dsp-state",
		"data-kind": kind
	}, kind === "loading" && /* @__PURE__ */ react.createElement("span", {
		className: "dsp-spinner",
		"aria-hidden": "true"
	}), title !== "" && /* @__PURE__ */ react.createElement("span", { className: "dsp-state-title" }, title), hint !== "" && /* @__PURE__ */ react.createElement("span", { title: detail }, hint), actionLabel !== void 0 && onAction !== void 0 && /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "dsp-btn",
		onClick: onAction
	}, actionLabel));
}
/** 刷新图标（16px 线框，随 currentColor 走主题）。 */
function RefreshIcon() {
	return /* @__PURE__ */ react.createElement("svg", {
		width: "15",
		height: "15",
		viewBox: "0 0 16 16",
		fill: "none",
		stroke: "currentColor",
		strokeWidth: "1.6",
		strokeLinecap: "round",
		strokeLinejoin: "round",
		"aria-hidden": "true"
	}, /* @__PURE__ */ react.createElement("path", { d: "M13.3 7.2a5.3 5.3 0 1 1-1.6-3.3" }), /* @__PURE__ */ react.createElement("path", { d: "M13.6 2.4v3.2h-3.2" }));
}
//#endregion
//#region
/**
* 主区域整页容器：高 100%、可滚动、水平居中限宽，内部直接复用股票推送面板。
* 面板自身已有标题与连接状态，这里不再叠一层大标题。
* @param props - 本地化翻译函数。
* @returns 主区域页面根节点。
*/
function StockPushMainPage({ t }) {
	return /* @__PURE__ */ react.createElement("div", { className: "dsp-mainpage" }, /* @__PURE__ */ react.createElement(Styles, null), /* @__PURE__ */ react.createElement("div", { className: "dsp-mainpage-inner" }, /* @__PURE__ */ react.createElement(StockPushPanel, {
		t,
		useTabInfo: void 0
	})));
}
//#endregion
//#region
/** 合并窗口：3s 内的多条事件合成一条通知。 */
var NOTIFY_WINDOW_MS = 3e3;
/**
* 权限是否为 granted。只有 granted 才允许创建系统通知（default 未授权、denied 已拒绝）。
* @param permission - 当前通知权限。
* @returns 可弹系统通知时为 true。
*/
function canNotify(permission) {
	return permission === "granted";
}
/**
* 事件对应的通知标题 key：新推荐 / 卖出确认。
* @param type - 事件类型。
* @returns i18n key。
*/
function notificationTitleKey(type) {
	return type === "sell" ? "notify.title.sell" : "notify.title.pick";
}
/**
* 名称 + 代码的展示头部（名称缺失时用代码当名称，与面板 NameRow 同口径）。
* @param event - 推送事件。
* @returns 形如 `贵州茅台 (600519)`。
*/
function notificationHead(event) {
	const item = event.item;
	return `${item.name === "" ? item.code : item.name} (${item.code})`;
}
/**
* 单条事件正文：pending 用选股日，sold 用卖出价 + 收益率（需求 3 的正文口径）。
* @param event - 推送事件。
* @param t - 本地化翻译函数。
* @param formats - 价格/收益率格式化函数。
* @returns 形如 `贵州茅台 (600519) · 选股日 2026-11-26`。
*/
function describeEvent(event, t, formats) {
	const head = notificationHead(event);
	const item = event.item;
	if (item.status === "sold") return t("notify.body.sold", {
		head,
		price: formats.price(item.aiSellPrice),
		change: formats.signedPercent(item.returnRatePercent)
	});
	return t("notify.body.pending", {
		head,
		date: item.sourceScreeningDate === "" ? "—" : item.sourceScreeningDate
	});
}
/**
* 生成一条通知计划：单条给具体事件；多条合并成「N 条新推送」+ 名称列表。
* @param events - 同一合并窗口内的事件（按到达顺序，调用方保证非空）。
* @param t - 本地化翻译函数。
* @param formats - 价格/收益率格式化函数。
* @returns 通知计划；空数组返回 null。
*/
function planNotification(events, t, formats) {
	const first = events[0];
	if (first === void 0) return null;
	if (events.length === 1) return {
		title: t(notificationTitleKey(first.type)),
		body: describeEvent(first, t, formats),
		tag: `stock-push:${first.seq}`
	};
	const last = events[events.length - 1] ?? first;
	const heads = events.slice(0, 3).map((event) => notificationHead(event));
	const separator = t("notify.listSeparator");
	const rest = events.length - heads.length;
	const body = rest > 0 ? `${heads.join(separator)}${t("notify.body.more", { rest })}` : heads.join(separator);
	return {
		title: t("notify.title.batch", { count: events.length }),
		body,
		tag: `stock-push:batch:${first.seq}-${last.seq}`
	};
}
/**
* 系统通知中心：负责「面板不可见 + granted」的闸门与 3s 合并窗口。
*
* 调用顺序约定：watcher 先把新事件交给 unread store（计数），再调 `push`（通知）；
* 两处都读同一个面板开关，但判定互不依赖，任一处失败不影响另一处。
*/
var NotificationCenter = class {
	deps;
	windowMs;
	pending = [];
	timer = void 0;
	disposed = false;
	/**
	* @param deps - 注入依赖。
	* @param windowMs - 合并窗口毫秒数（缺省 3s；测试可缩短）。
	*/
	constructor(deps, windowMs = NOTIFY_WINDOW_MS) {
		this.deps = deps;
		this.windowMs = windowMs;
	}
	/**
	* 接收一批新事件：面板可见或权限不足时直接丢弃（只留红点），否则进入合并窗口。
	* @param events - 新事件（watcher 已按 seq 去重）。
	* @returns 是否进入窗口等待投递（测试与诊断用）。
	*/
	push(events) {
		if (this.disposed || events.length === 0) return false;
		if (this.deps.isPanelOpen()) return false;
		if (!canNotify(this.deps.permission())) return false;
		for (const event of events) this.pending.push(event);
		if (this.timer === void 0) this.timer = this.deps.setTimer(() => {
			this.timer = void 0;
			this.flush();
		}, this.windowMs);
		return true;
	}
	/**
	* 立即投递窗口内的事件（窗口定时器到期时调用；测试里可直接调用）。
	* 投递前再检查一次面板/权限：3s 窗口里面板可能刚被打开或权限被撤销。
	*/
	flush() {
		if (this.timer !== void 0) {
			this.deps.clearTimer(this.timer);
			this.timer = void 0;
		}
		if (this.disposed) {
			this.pending = [];
			return;
		}
		if (this.pending.length === 0) return;
		if (this.deps.isPanelOpen() || !canNotify(this.deps.permission())) {
			this.pending = [];
			return;
		}
		const batch = this.pending;
		this.pending = [];
		const plan = this.deps.plan(batch);
		if (plan !== null) this.deps.deliver(plan);
	}
	/** 插件卸载：清定时器、丢弃待投递事件（不在卸载后弹通知）。 */
	dispose() {
		this.disposed = true;
		if (this.timer !== void 0) {
			this.deps.clearTimer(this.timer);
			this.timer = void 0;
		}
		this.pending = [];
	}
};
/** F3：权限请求是否在飞（模块级去重，避免首次连点入口并发弹两次授权框）。 */
var permissionRequestInFlight = false;
/**
* 取宿主环境（浏览器 / 桌面壳）的 `globalThis.Notification`；不支持时 undefined。
* 权限探测与构造通知都走这一个入口，避免「权限读全局、构造读模块作用域」的不一致（F4）。
* @returns Notification 构造器或 undefined。
*/
function notificationApi() {
	return globalThis.Notification;
}
/**
* 读当前浏览器通知权限（没有 Notification API 时归为 unsupported）。
* @returns 归一化后的权限状态。
*/
function notificationPermission() {
	const api = notificationApi();
	if (typeof api !== "function") return "unsupported";
	const permission = api.permission;
	if (permission === "granted" || permission === "denied" || permission === "default") return permission;
	return "unsupported";
}
/**
* 请求通知权限：只在 `default` 时请求一次（granted / denied / 不支持都不再请求）。
*
* - 调用点只有入口按钮 onClick（用户手势）；打开面板本身不再自动请求——刷新后右栏自动恢复挂载时
*   没有用户手势，浏览器会直接判 denied，且之后无法恢复（F2）；
* - 模块级在飞去重（F3）：首次连点入口时只发一次 `requestPermission()`。
*/
function requestNotificationPermission() {
	if (notificationPermission() !== "default") return;
	if (permissionRequestInFlight) return;
	const api = notificationApi();
	if (typeof api !== "function") return;
	const request = api.requestPermission;
	if (typeof request !== "function") return;
	permissionRequestInFlight = true;
	try {
		const result = request.call(api);
		Promise.resolve(result).catch(() => void 0).finally(() => {
			permissionRequestInFlight = false;
		});
	} catch {
		permissionRequestInFlight = false;
	}
}
/**
* 创建一条系统通知；返回是否成功创建（权限被撤销/环境不支持时 false，调用方无需处理）。
* @param plan - 通知标题、正文与 tag。
* @param onClick - 用户点击通知时的动作（回焦页面并打开面板）。
* @returns 已创建通知为 true。
*/
function showSystemNotification(plan, onClick) {
	const api = notificationApi();
	if (typeof api !== "function") return false;
	try {
		const notice = new api(plan.title, {
			body: plan.body,
			tag: plan.tag
		});
		notice.onclick = () => {
			try {
				onClick();
			} finally {
				try {
					notice.close?.();
				} catch {}
			}
		};
		return true;
	} catch {
		return false;
	}
}
//#endregion
//#region
/** 需要的 Client 服务；缺任一服务时插件根不激活（DSH 约定）。 */
var inject = [
	"slots",
	"locale",
	"sidebarRightTabs",
	"sidebarRight"
];
/** 页签类型在 tab 系统里的唯一标识（也是正文注册的 key），用包名。 */
var TAB_ID = "@stock-push/dsh-plugin";
/** 页签的 kind，`ctx.sidebarRight.openTab` 用它定位类型。 */
var TAB_KIND = "stock-push";
/** 侧栏底部入口按钮的 id。 */
var ENTRY_ID = "stock-push";
/** 面板正文注册的槽位。 */
var BODY_SLOT = "sidebar.right.pane.tab";
/** 侧栏底部动作注册的槽位。 */
var ENTRY_SLOT = "sidebar.footer.action";
/** 左侧主导航的面板图标列表槽位。 */
var SIDEBAR_LIST_SLOT = "sidebar.panellist";
/** 主区域的面板槽位（keyed by 面板 id）。 */
var MAIN_SLOT = "main";
/** 左侧导航面板 id，必须与 main 槽位的 key 完全一致。 */
var PANEL_ID = "stock-push";
/** feed 路由（同源，Host 半注册；watcher 与面板轮询共用）。 */
var FEED_PATH = "/stock-push/feed";
/** 从槽位 props 里取翻译函数；没有时退回「显示 key」的兜底。 */
function translateOf(props) {
	const candidate = props["t"];
	if (typeof candidate === "function") return candidate;
	return (key) => key;
}
/**
* 从 `sidebar.right.pane.tab` 的槽位 props 里取宿主下发的 `useTabInfo`。
* 面板用它拿 `tab.visible`：收起右侧边栏时 docked 正文不会卸载（只是 translateX），
* 只能靠宿主算好的可见性判断「用户是不是真的在看」。
* @param props - 正文槽位下发的 props。
* @returns 宿主 hook；旧宿主没有该 props 时 undefined（面板回退到挂载即可见）。
*/
function tabInfoHookOf(props) {
	const candidate = props["useTabInfo"];
	return typeof candidate === "function" ? candidate : void 0;
}
/**
* 在右侧栏打开股票推送页签。
*
* 只调 sidebar-right 的公开导航命令：页签打开后右侧栏会展开；全屏是面板自带的展示模式按钮
* 负责的事，插件不去改 frame 的呈现状态（`ctx.layout.openRightbar` 是 sidebar-right 席位向
* frame 的「报告」接口，不是外部控制命令——首次打开会被席位自身在同一 commit 覆盖，
* 面板已展开时调用还会写坏 track/fullscreen 状态）。
*
* 没有会话时右侧栏没有 dock surface，`openTab` 会抛；直接 return，不做任何其它调用，
* 按钮点击不冒泡成未捕获错误。
* @param ctx - Client 上下文（`sidebarRight` 已注入）。
*/
function openStockPanel(ctx) {
	try {
		ctx.sidebarRight.openTab(TAB_KIND);
	} catch {
		return;
	}
}
/**
* 投递一条系统通知：点击时回焦页面并打开本插件页签。
*
* 权限/环境不满足时 `showSystemNotification` 返回 false，调用方无需处理——
* 未读红点已经承担了「有新推送」的提示，通知只是增强。
* @param plan - 通知标题、正文与去重 tag。
* @param ctx - Client 上下文（`sidebarRight` 已注入）。
*/
function deliverNotification(plan, ctx) {
	showSystemNotification(plan, () => {
		try {
			window.focus();
		} catch {}
		openStockPanel(ctx);
	});
}
/**
* 入口 / guide / 左侧导航共用图标：折线 + 信号点（描边 currentColor，尺寸随宿主传入）。
*
* 左侧导航行会按选中态传 `active`：选中用品牌色、未选中用次级文字色（与宿主其它面板图标一致）；
* footer 与 guide 不传 active，按未选中色画。
* @param props - 尺寸与选中态。
* @returns SVG 图标。
*/
function StockPushGlyph({ size = 18, active = false }) {
	return /* @__PURE__ */ react.createElement("svg", {
		width: size,
		height: size,
		viewBox: "0 0 24 24",
		fill: "none",
		stroke: "currentColor",
		strokeWidth: "1.8",
		strokeLinecap: "round",
		strokeLinejoin: "round",
		"aria-hidden": "true",
		style: {
			display: "block",
			color: active ? "var(--dsw-alias-brand-primary)" : "var(--dsw-alias-label-secondary)"
		}
	}, /* @__PURE__ */ react.createElement("path", { d: "M3.5 20h17" }), /* @__PURE__ */ react.createElement("path", { d: "M5 15.8 9.3 11l3.1 2.7L18.2 7" }), /* @__PURE__ */ react.createElement("circle", {
		cx: "18.6",
		cy: "6.4",
		r: "2",
		fill: "currentColor",
		stroke: "none"
	}));
}
/**
* 侧栏底部入口按钮：宽栏（图标 + 文字）与窄栏（只有图标，带 aria-label）。
*
* 图标右上角的未读红点来自共享 store（`unread.ts`），因此面板关着时也会随 watcher 实时变化；
* 红点是 `pointer-events:none` 的纯展示层，不挡按钮点击。0 条时完全不渲染。
* @param props - 侧栏下发的宽窄状态、翻译与点击回调。
* @returns 入口按钮。
*/
function FooterEntry({ wide, t, onOpen }) {
	const presence = react.useSyncExternalStore(subscribePushPresence, getPushPresence, getPushPresence);
	const badge = unreadBadgeText(presence.unread);
	const label = presence.unread > 0 ? t("entry.unreadAria", {
		label: t("entry.label"),
		count: presence.unread
	}) : t("entry.label");
	return /* @__PURE__ */ react.createElement(react.Fragment, null, /* @__PURE__ */ react.createElement(Styles, null), /* @__PURE__ */ react.createElement("button", {
		type: "button",
		className: "dsp-entry",
		"data-wide": wide ? "true" : "false",
		"aria-label": label,
		title: presence.unread > 0 ? label : t("entry.tooltip"),
		onClick: () => {
			requestNotificationPermission();
			onOpen();
		}
	}, /* @__PURE__ */ react.createElement("span", { className: "dsp-entry-icon" }, /* @__PURE__ */ react.createElement(StockPushGlyph, { size: 18 }), badge !== "" && /* @__PURE__ */ react.createElement("span", {
		className: "dsp-entry-badge",
		"aria-hidden": "true"
	}, badge)), wide && /* @__PURE__ */ react.createElement("span", { className: "dsp-entry-label" }, t("entry.label"))));
}
/**
* 插件入口：注册文案、页签类型、面板正文与侧栏入口按钮。
* @param ctx - Client 上下文（依赖的服务已注入）。
*/
function apply(ctx) {
	ctx.effect(() => registerTexts(ctx), "stock-push: dictionaries");
	const t = ctx.locale.bind(NS);
	ctx.effect(() => ctx.sidebarRightTabs.register({
		id: TAB_ID,
		kind: TAB_KIND,
		title: () => t("title"),
		guide: [{
			id: "feed",
			order: 20,
			title: () => t("title"),
			description: () => t("guideDescription"),
			icon: StockPushGlyph
		}]
	}), "stock-push: tab type");
	ctx.effect(() => ctx.slots.inject(BODY_SLOT, () => ctx.slots.register({
		name: BODY_SLOT,
		key: TAB_ID,
		locale: NS
	}, (props) => /* @__PURE__ */ react.createElement(StockPushPanel, {
		t: translateOf(props),
		useTabInfo: tabInfoHookOf(props)
	}))));
	ctx.effect(() => ctx.slots.inject(ENTRY_SLOT, () => ctx.slots.register({
		name: ENTRY_SLOT,
		id: ENTRY_ID,
		order: 20,
		locale: NS
	}, (props) => /* @__PURE__ */ react.createElement(FooterEntry, {
		wide: props["wide"] !== false,
		t: translateOf(props),
		onOpen: () => openStockPanel(ctx)
	}))));
	ctx.effect(() => ctx.slots.inject(SIDEBAR_LIST_SLOT, () => ctx.slots.register({
		name: SIDEBAR_LIST_SLOT,
		id: PANEL_ID,
		order: 5,
		label: () => t("title")
	}, (props) => /* @__PURE__ */ react.createElement(StockPushGlyph, {
		size: props.size,
		active: props.active
	}))));
	ctx.effect(() => ctx.slots.inject(MAIN_SLOT, () => {
		try {
			return ctx.slots.register({
				name: MAIN_SLOT,
				key: PANEL_ID,
				locale: NS
			}, (props) => /* @__PURE__ */ react.createElement(StockPushMainPage, { t: translateOf(props) }));
		} catch {
			return () => void 0;
		}
	}));
	ctx.effect(() => {
		const notifier = new NotificationCenter({
			permission: notificationPermission,
			isPanelOpen,
			plan: (events) => planNotification(events, t, {
				price: formatPrice,
				signedPercent: formatSignedPercent
			}),
			deliver: (plan) => deliverNotification(plan, ctx),
			setTimer: (callback, ms) => window.setTimeout(callback, ms),
			clearTimer: (handle) => window.clearTimeout(handle)
		});
		const watcher = new FeedWatcher({
			fetchFeed: async (since, signal) => {
				const response = await fetch(resolveEndpoint(`${FEED_PATH}?since=${since}`), {
					headers: { accept: "application/json" },
					cache: "no-store",
					signal
				});
				if (!response.ok) throw new Error(`HTTP ${response.status}`);
				return response.json().catch(() => void 0);
			},
			normalize: normalizeFeed,
			onStep: (step) => {
				if (step.replace !== null) replaceEvents(step.replace);
				if (step.fresh.length === 0) return;
				pushFreshEvents(step.fresh);
				notifier.push(step.fresh);
			},
			onError: () => {},
			setTimer: (callback, ms) => window.setTimeout(callback, ms),
			clearTimer: (handle) => window.clearTimeout(handle)
		});
		watcher.start();
		return () => {
			watcher.stop();
			notifier.dispose();
		};
	}, "stock-push: feed watcher");
}
//#endregion
exports.apply = apply;
exports.inject = inject;
    })(module, module.exports, require);
    return module.exports;
  },
});
