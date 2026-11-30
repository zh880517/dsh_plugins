//#region
/**
* 把定时器标记成 unref：Node 下这类心跳/退避定时器不该拖住进程退出。
* 浏览器类型里 `setTimeout` 返回 number，没有 unref，所以先判断再调。
* @param timer - `setTimeout` 的返回值（Node 的 Timeout 对象，或数字句柄）。
*/
function unrefTimer(timer) {
	if (typeof timer !== "object" || timer === null) return;
	const candidate = timer;
	if (typeof candidate.unref === "function") candidate.unref.call(timer);
}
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
/**
* 整数限幅：非法值取 fallback，合法值截断取整并夹在 [min, max]。
* 路由与工具的 query/参数校验共用，非法输入不报错而是退化成缺省（前端轮询不该因一个脏参数 500）。
* @param raw - 原始值（字符串或数字）。
* @param fallback - 非法时使用的缺省值。
* @param min - 下界。
* @param max - 上界。
* @returns 夹紧后的整数。
*/
function clampInt(raw, fallback, min, max) {
	let value = NaN;
	if (typeof raw === "number") value = raw;
	else if (typeof raw === "string" && raw.trim() !== "") value = Number(raw);
	if (!Number.isFinite(value)) return fallback;
	return Math.min(max, Math.max(min, Math.trunc(value)));
}
//#endregion
//#region
/**
* items 的稳定主键：`taskId:sourceScreeningDate:code`（与 spec 和服务端指纹口径一致）。
* @param item - 一条记录。
* @returns Map key。
*/
function itemKey(item) {
	return `${item.taskId}:${item.sourceScreeningDate}:${item.code}`;
}
/** 空摘要（播种 / 快照之前也有稳定形状，页面与工具不用判空）。 */
function emptySummary() {
	return {
		totalCount: 0,
		pendingCount: 0,
		profitableCount: 0,
		losingCount: 0,
		flatCount: 0,
		tradingDayCount: 0,
		totalReturnPercent: 0,
		averageReturnPercent: 0,
		winRatePercent: 0,
		bestReturnPercent: 0,
		worstReturnPercent: 0
	};
}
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
/** 缺省上游：测试站（spec 0 节）。 */
var DEFAULT_BASE_URL = "https://quant.kylestudio.xin";
/** 历史接口缺省超时（spec 2.2：15s）。 */
var HISTORY_TIMEOUT_MS = 15e3;
/** 播种超时：比 /history 短，避免长连接被慢请求拖住启动。 */
var SEED_TIMEOUT_MS = 8e3;
/** 历史接口路径。 */
var HISTORY_PATH$1 = "/api/ai-selection/history";
/**
* 解析上游地址：`DSH_STOCK_PUSH_BASE_URL` 非空时覆盖缺省测试站，末尾斜杠统一去掉。
* 每次 apply 读一次环境变量（不在模块顶层求值），便于测试与换环境。
* @returns 形如 `https://host`（无末尾斜杠）的基地址。
*/
function resolveBaseUrl() {
	const raw = process.env.DSH_STOCK_PUSH_BASE_URL;
	const trimmed = typeof raw === "string" ? raw.trim() : "";
	return (trimmed === "" ? DEFAULT_BASE_URL : trimmed).replace(/\/+$/, "");
}
/**
* 拼上游历史接口 URL（参数与 node-server 的 controller 同名）。
* @param baseUrl - 上游基地址。
* @param query - offset / limit / taskId。
* @returns 完整 URL。
*/
function buildHistoryUrl(baseUrl, query) {
	const params = new URLSearchParams();
	params.set("offset", String(query.offset ?? 0));
	params.set("limit", String(query.limit ?? 20));
	const taskId = typeof query.taskId === "string" ? query.taskId.trim() : "";
	if (taskId !== "") params.set("taskId", taskId);
	return `${baseUrl}${HISTORY_PATH$1}?${params.toString()}`;
}
/**
* 拉一页历史并归一化。失败一律抛出（调用方决定降级成 502 或工具错误）。
* @param baseUrl - 上游基地址。
* @param query - offset / limit / taskId。
* @param options - 超时、取消信号与自定义超时时长。
* @returns 归一化后的历史返回体。
* @throws 网络错误、非 2xx、JSON 解析失败、超时（AbortError）。
*/
async function fetchHistory(baseUrl, query, options = {}) {
	return normalizeHistoryPayload(await fetchJson(buildHistoryUrl(baseUrl, query), {
		timeoutMs: options.timeoutMs ?? 15e3,
		...options.signal === void 0 ? {} : { signal: options.signal }
	}));
}
/**
* GET 一个 JSON 端点：内部超时 + 调用方取消信号，两个都转成 abort，返回解析后的 JSON。
* @param url - 完整 URL。
* @param options - 超时与取消信号。
* @returns 解析后的 JSON（形状由调用方校验）。
* @throws 网络/HTTP/JSON/超时错误。
*/
async function fetchJson(url, options) {
	const controller = new AbortController();
	const timer = setTimeout(() => {
		controller.abort(/* @__PURE__ */ new Error(`上游请求超时（${options.timeoutMs}ms）`));
	}, options.timeoutMs);
	unrefTimer(timer);
	const outer = options.signal;
	const forwardAbort = () => {
		controller.abort(outer?.reason);
	};
	if (outer !== void 0) {
		if (outer.aborted) forwardAbort();
		else outer.addEventListener("abort", forwardAbort, { once: true });
	}
	try {
		const response = await fetch(url, {
			method: "GET",
			headers: { accept: "application/json" },
			signal: controller.signal
		});
		if (!response.ok) throw new Error(`上游返回 HTTP ${response.status}`);
		return await response.json();
	} catch (error) {
		if (controller.signal.aborted && controller.signal.reason instanceof Error) throw controller.signal.reason;
		throw error;
	} finally {
		clearTimeout(timer);
		if (outer !== void 0) outer.removeEventListener("abort", forwardAbort);
	}
}
/**
* 播种失败文案（统一加前缀，方便在 connection.lastError 里一眼看出是播种还是长连接）。
* @param error - 抛出物。
* @returns 一句可读文本。
*/
function seedFailureText(error) {
	return `历史播种失败：${describeError(error)}`;
}
/**
* 建初始 store。
* @param baseUrl - 上游服务地址（写进 connection 供诊断）。
* @returns 空 store。
*/
function createStore(baseUrl) {
	return {
		connection: {
			state: "connecting",
			lastEventAt: null,
			lastError: null,
			lastErrorAt: null,
			reconnectAttempt: 0,
			baseUrl
		},
		items: /* @__PURE__ */ new Map(),
		events: [],
		cursor: 0,
		tasks: [],
		summary: emptySummary(),
		backfillSummary: emptySummary(),
		totalCount: 0,
		seeded: false,
		seededAt: null,
		snapshotAt: null
	};
}
/**
* upsert 一条记录（pick/sell 与播种共用）。
* @param store - 内存 store。
* @param item - 归一化后的记录。
*/
function upsertItem(store, item) {
	store.items.set(itemKey(item), item);
	if (!store.tasks.some((task) => task.taskId === item.taskId)) store.tasks = [...store.tasks, {
		taskId: item.taskId,
		taskName: item.taskName
	}];
}
/**
* 追加一条推送事件并分配 seq；超出上限时从环首裁剪。
* @param store - 内存 store。
* @param type - pick / sell。
* @param at - 事件时间（服务端给 ISO 带时区；缺失时用本地当前时间）。
* @param item - 涉及记录。
* @returns 刚追加的事件。
*/
function appendEvent(store, type, at, item) {
	store.cursor += 1;
	const event = {
		seq: store.cursor,
		type,
		at,
		item
	};
	store.events.push(event);
	if (store.events.length > 200) store.events.splice(0, store.events.length - 200);
	return event;
}
/**
* 应用 SSE `snapshot`：整体替换 items / tasks / summary / backfillSummary。
* 事件环与游标保留（快照是结构真相，事件是增量历史，两者互不覆盖）。
* @param store - 内存 store。
* @param message - snapshot 消息体（未知字段忽略）。
* @param at - 快照时间。
*/
function applySnapshot(store, message, at) {
	const next = /* @__PURE__ */ new Map();
	if (Array.isArray(message.items)) for (const raw of message.items) {
		const item = normalizeItem(raw);
		if (item !== void 0) next.set(itemKey(item), item);
	}
	store.items = next;
	store.tasks = normalizeTasks(message.tasks);
	store.summary = normalizeSummary(message.summary);
	store.backfillSummary = normalizeSummary(message.backfillSummary);
	store.totalCount = finiteNumber(message.totalCount) ?? next.size;
	store.snapshotAt = at;
	store.seeded = true;
	store.seededAt = at;
}
/**
* 应用历史播种结果（SSE 快照之前的基线数据）。
* 已有快照时直接返回：快照是更新的真相，播种只补「长连接还没建立」的空窗。
* @param store - 内存 store。
* @param payload - 归一化过的历史接口返回体。
* @param at - 播种时间。
*/
function applySeed(store, payload, at) {
	if (store.snapshotAt !== null) return;
	const next = new Map(store.items);
	for (const item of payload.items) next.set(itemKey(item), item);
	store.items = next;
	if (payload.tasks.length > 0) store.tasks = normalizeTasks(payload.tasks);
	store.summary = payload.summary;
	store.backfillSummary = payload.backfillSummary;
	store.totalCount = payload.totalCount;
	store.seeded = true;
	store.seededAt = at;
}
/**
* 把一次历史拉取合并进已有基线（重连补播种用），并把「断线期间发生的变化」补成推送事件。
*
* 规则（与 spec 2.2 的 snapshot 差分口径一致）：
* - 本地没有这个 key + `sold` → `sell`；本地没有 + `pending` → `pick`；
* - 本地是 `pending`、服务端已 `sold` → `sell`；
* - 同状态（字段可能更新了价格/时间）→ 只覆盖记录，不产生事件；
* - **sold 粘性：本地已确认 `sold`、补播种来的旧记录仍是 `pending` → 整条跳过**（不回退、不覆盖、不产生事件）——
*   补播种请求可能在飞的时候卖出刚被确认，用旧历史把已卖记录冲回待卖会误导页面与 Agent；
* - 服务端回退成 `pending` 之外的情形（同状态）按上面的覆盖处理。
*
* 两条刻意约束：
* - **不删除**本地多出来的 key：历史接口是分页抽样（一页 100 条），删除语义只属于 SSE `snapshot`；
* - 事件走 `recordEvent`（同 key 同类型去重），避免「补播种先发现新 pick + 服务端随后又推同一条 pick」双记。
* @param store - 内存 store。
* @param payload - 归一化过的历史接口返回体。
* @param at - 合并时间（记录自己带业务时间时不用它，见 eventTimeOf）。
* @returns 补出的 pick / sell 条数。
*/
function mergeHistory(store, payload, at) {
	let picks = 0;
	let sells = 0;
	for (const item of payload.items) {
		const previous = store.items.get(itemKey(item));
		if (previous !== void 0 && previous.status === "sold" && item.status === "pending") continue;
		upsertItem(store, item);
		if (previous === void 0) {
			if (item.status === "sold") {
				if (recordEvent(store, "sell", eventTimeOf(item, at), item)) sells += 1;
			} else if (recordEvent(store, "pick", eventTimeOf(item, at), item)) picks += 1;
			continue;
		}
		if (previous.status === "pending" && item.status === "sold" && recordEvent(store, "sell", eventTimeOf(item, at), item)) sells += 1;
	}
	if (payload.tasks.length > 0) store.tasks = mergeTaskList(store.tasks, payload.tasks);
	store.summary = payload.summary;
	store.backfillSummary = payload.backfillSummary;
	store.totalCount = payload.totalCount;
	store.seeded = true;
	store.seededAt = at;
	return {
		picks,
		sells
	};
}
/**
* 补播种事件的时间：优先用记录自己的业务时间（卖出用 `sellTriggeredAt`，其余用 `recordedAt`），
* 都没有才用补播种时刻——历史接口不带事件时间，这样补出来的事件时间线更接近真实。
* @param item - 归一化后的记录。
* @param fallback - 补播种时刻。
* @returns 事件时间（ISO 带时区）。
*/
function eventTimeOf(item, fallback) {
	return (item.status === "sold" ? item.sellTriggeredAt : null) ?? item.recordedAt ?? fallback;
}
/**
* 任务列表合并：按 taskId 更新名称，保留本地已有顺序（删除语义只属于 snapshot）。
* @param current - 本地任务列表。
* @param incoming - 服务端任务列表。
* @returns 合并后的任务列表。
*/
function mergeTaskList(current, incoming) {
	const next = current.slice();
	for (const task of incoming) {
		const index = next.findIndex((entry) => entry.taskId === task.taskId);
		if (index >= 0) next[index] = task;
		else next.push(task);
	}
	return next;
}
/**
* 记录一条推送事件（带去重）：同一 key + 同一类型只记一次。
*
* 为什么需要去重：事件有两个来源——SSE 推流与重连补播种。一条推荐只会 pick 一次、只会 sell 一次，
* 所以「同 key 同类型」重复出现必然是重放（补播种与推流对同一条记录各报一次）。
* @param store - 内存 store。
* @param type - pick / sell。
* @param at - 事件时间。
* @param item - 涉及记录。
* @returns 实际追加了事件时为 true（被去重时为 false）。
*/
function recordEvent(store, type, at, item) {
	const key = itemKey(item);
	if (store.events.some((event) => event.type === type && itemKey(event.item) === key)) return false;
	appendEvent(store, type, at, item);
	return true;
}
/**
* 待卖/已卖计数。
* @param store - 内存 store。
* @returns 计数快照。
*/
function computeCounts(store) {
	let pending = 0;
	let sold = 0;
	for (const item of store.items.values()) if (item.status === "sold") sold += 1;
	else pending += 1;
	return {
		total: pending + sold,
		pending,
		sold
	};
}
/**
* 把 items Map 摊平成数组（稳定按 sourceScreeningDate + code 排序，页面列表不抖）。
* @param store - 内存 store。
* @returns 记录数组。
*/
function snapshotItems(store) {
	return [...store.items.values()].sort((left, right) => {
		const byDate = right.sourceScreeningDate.localeCompare(left.sourceScreeningDate);
		if (byDate !== 0) return byDate;
		return right.code.localeCompare(left.code);
	});
}
/**
* 事件环里最早一条的 seq（空环返回 undefined），供 /feed 判断游标是否已被裁掉。
* @param store - 内存 store。
* @returns 环首 seq 或 undefined。
*/
function oldestEventSeq(store) {
	const first = store.events[0];
	return first === void 0 ? void 0 : first.seq;
}
/**
* 诊断用：把 store 的连接态摊平（避免调用方直接改内部对象）。
* @param store - 内存 store。
* @returns 连接态副本。
*/
function connectionSnapshot(store) {
	return { ...store.connection };
}
//#endregion
//#region
/** 上游 SSE 频道路径（node-server `GET /realtime/:channel`）。 */
var SSE_PATH = "/realtime/ai-selection";
/** 退避基数：第一次重连等 1s，之后翻倍。 */
var BACKOFF_BASE_MS = 1e3;
/** 退避上限：30s（spec 2.2）。 */
var BACKOFF_MAX_MS = 3e4;
/**
* 握手超时：只约束「等响应头」，不约束读流（长连接本来就不设总超时）。
* 网关/负载均衡偶尔会把请求挂住不返回，没有这个上限就会永远停在 connecting、再也不重试。
*/
var SSE_HANDSHAKE_TIMEOUT_MS = 2e4;
/**
* 建控制器：所有定时器都 unref，stop 时先关定时器（唤醒 sleep）再 abort 在飞请求。
* @returns 控制器。
*/
function createControl() {
	const controllers = /* @__PURE__ */ new Set();
	const sleepers = /* @__PURE__ */ new Set();
	const control = {
		stopped: false,
		backfilling: false,
		controllers,
		sleepers,
		track(controller) {
			controllers.add(controller);
			return controller;
		},
		untrack(controller) {
			controllers.delete(controller);
		},
		sleep(ms) {
			return new Promise((resolve) => {
				const sleeper = {
					timer: setTimeout(() => {
						sleepers.delete(sleeper);
						resolve();
					}, ms),
					resolve
				};
				unrefTimer(sleeper.timer);
				sleepers.add(sleeper);
			});
		},
		stop() {
			control.stopped = true;
			for (const sleeper of [...sleepers]) {
				clearTimeout(sleeper.timer);
				sleepers.delete(sleeper);
				sleeper.resolve();
			}
			for (const controller of controllers) try {
				controller.abort(/* @__PURE__ */ new Error("插件已卸载"));
			} catch {}
			controllers.clear();
		}
	};
	return control;
}
/**
* 启动「历史播种 → 常驻 SSE」的后台同步（不阻塞插件激活）。
* @param store - 内存 store。
* @param baseUrl - 上游基地址。
* @returns 停止句柄。
*/
function startRealtimeSync(store, baseUrl) {
	const control = createControl();
	runSync(store, baseUrl, control);
	return { stop() {
		control.stop();
	} };
}
/**
* 指数退避：`min(1000 * 2^attempt, 30000)`，attempt 从 0 起（0 → 1s，1 → 2s，5 及以上 → 30s）。
* @param attempt - 已连续失败次数减一（0 表示第一次重试）。
* @returns 等待毫秒数。
*/
function backoffDelay(attempt) {
	return Math.min(BACKOFF_BASE_MS * 2 ** Math.min(Math.max(0, Math.trunc(attempt)), 10), BACKOFF_MAX_MS);
}
/**
* 后台主流程：先播种历史（失败只记录），再进入长连接循环。
* @param store - 内存 store。
* @param baseUrl - 上游基地址。
* @param control - 连接控制器。
*/
async function runSync(store, baseUrl, control) {
	try {
		await syncHistory(store, baseUrl, control);
	} catch (error) {
		if (!control.stopped) {
			store.connection.lastError = seedFailureText(error);
			store.connection.lastErrorAt = (/* @__PURE__ */ new Date()).toISOString();
		}
	}
	if (control.stopped) return;
	await pump(store, baseUrl, control);
}
/**
* 拉一页历史并写进 store：没有基线时是「播种」（不产生事件），已有基线时是「合并」
* （把断线期间新增的推荐/卖出补成 pick/sell 事件）。
*
* 为什么每次连接成功都要拉一次：服务端只在频道**首次被订阅**时发 `snapshot`。如果频道一直有
* 别的订阅者（`channelOpened` 不触发），重连后我们只会收到之后的新事件，断线期间的变化永远补不回来。
* @param store - 内存 store。
* @param baseUrl - 上游基地址。
* @param control - 连接控制器。
* @returns 本次同步的方式与补出的事件条数。
*/
async function syncHistory(store, baseUrl, control) {
	const controller = control.track(new AbortController());
	try {
		const payload = await fetchHistory(baseUrl, {
			offset: 0,
			limit: 100
		}, {
			timeoutMs: SEED_TIMEOUT_MS,
			signal: controller.signal
		});
		if (control.stopped) return {
			mode: "seed",
			picks: 0,
			sells: 0
		};
		const at = (/* @__PURE__ */ new Date()).toISOString();
		if (!store.seeded) {
			applySeed(store, payload, at);
			return {
				mode: "seed",
				picks: 0,
				sells: 0
			};
		}
		const merged = mergeHistory(store, payload, at);
		return {
			mode: "merge",
			picks: merged.picks,
			sells: merged.sells
		};
	} finally {
		control.untrack(controller);
	}
}
/**
* 连接成功后静默补播种：不阻塞读流，失败只记状态（下一次连接成功还会再试）。
* 在飞时直接跳过，避免连接抖动造成并发拉历史。
* @param store - 内存 store。
* @param baseUrl - 上游基地址。
* @param control - 连接控制器。
*/
function backfillAfterConnect(store, baseUrl, control) {
	if (control.stopped || control.backfilling) return;
	control.backfilling = true;
	(async () => {
		try {
			await syncHistory(store, baseUrl, control);
		} catch (error) {
			if (!control.stopped) {
				store.connection.lastError = `重连补播种失败：${describeError(error)}`;
				store.connection.lastErrorAt = (/* @__PURE__ */ new Date()).toISOString();
			}
		} finally {
			control.backfilling = false;
		}
	})();
}
/**
* 连接循环：连接 → 读流 → 断线 → 退避 → 再连接，直到 stop。
* @param store - 内存 store。
* @param baseUrl - 上游基地址。
* @param control - 连接控制器。
*/
async function pump(store, baseUrl, control) {
	const url = `${baseUrl}${SSE_PATH}`;
	let attempt = 0;
	while (!control.stopped) {
		const controller = control.track(new AbortController());
		const handshakeTimer = setTimeout(() => {
			controller.abort(/* @__PURE__ */ new Error(`SSE 握手超时（${SSE_HANDSHAKE_TIMEOUT_MS}ms 内没有响应头）`));
		}, SSE_HANDSHAKE_TIMEOUT_MS);
		unrefTimer(handshakeTimer);
		try {
			const response = await fetch(url, {
				method: "GET",
				headers: {
					accept: "text/event-stream",
					"cache-control": "no-cache"
				},
				signal: controller.signal
			});
			clearTimeout(handshakeTimer);
			if (!response.ok) {
				try {
					await response.body?.cancel();
				} catch {}
				throw new Error(`SSE 握手失败：HTTP ${response.status}`);
			}
			if (response.body === null) throw new Error("SSE 响应没有可读数据流");
			attempt = 0;
			store.connection.state = "connected";
			store.connection.lastError = null;
			store.connection.lastErrorAt = null;
			store.connection.reconnectAttempt = 0;
			backfillAfterConnect(store, baseUrl, control);
			await readSseStream(response.body, (message) => handlePushMessage(store, message));
			throw new Error("SSE 数据流已结束");
		} catch (error) {
			if (control.stopped) return;
			const reason = controller.signal.aborted && controller.signal.reason instanceof Error ? controller.signal.reason : error;
			attempt += 1;
			store.connection.reconnectAttempt = attempt;
			store.connection.lastError = describeError(reason);
			store.connection.lastErrorAt = (/* @__PURE__ */ new Date()).toISOString();
			store.connection.state = attempt >= 6 ? "offline" : "reconnecting";
			await control.sleep(backoffDelay(attempt - 1));
		} finally {
			clearTimeout(handshakeTimer);
			control.untrack(controller);
		}
	}
}
/**
* 逐块读取 SSE 流：`\n\n` 分块，`data:` 行拼成 JSON。
* 按 SSE 规范忽略其它字段（`event:` / `id:` / 注释行 `:`）。
* @param body - `response.body`。
* @param onMessage - 每解析出一条 JSON 调用一次。
*/
async function readSseStream(body, onMessage) {
	const reader = body.getReader();
	const decoder = new TextDecoder("utf-8");
	let buffer = "";
	try {
		for (;;) {
			const { value, done } = await reader.read();
			if (done === true) return;
			if (value === void 0) continue;
			buffer += decoder.decode(value, { stream: true });
			buffer = buffer.replace(/\r\n/g, "\n");
			let boundary = buffer.indexOf("\n\n");
			while (boundary >= 0) {
				dispatchSseChunk(buffer.slice(0, boundary), onMessage);
				buffer = buffer.slice(boundary + 2);
				boundary = buffer.indexOf("\n\n");
			}
		}
	} finally {
		try {
			reader.releaseLock();
		} catch {}
	}
}
/**
* 解析一个 SSE 事件块（块内多行以 `\n` 分隔）。
* @param chunk - 不含末尾空行的事件块。
* @param onMessage - 解析成功后回调。
*/
function dispatchSseChunk(chunk, onMessage) {
	const dataLines = [];
	for (const line of chunk.split("\n")) {
		if (!line.startsWith("data:")) continue;
		dataLines.push(line.slice(5).replace(/^ /, ""));
	}
	if (dataLines.length === 0) return;
	const payload = dataLines.join("\n").trim();
	if (payload === "" || payload === "[DONE]") return;
	let parsed;
	try {
		parsed = JSON.parse(payload);
	} catch {
		return;
	}
	onMessage(parsed);
}
/**
* 处理一条已解析的 SSE 消息：snapshot 整体替换，pick/sell upsert + 追加事件，ping 只刷新心跳。
* @param store - 内存 store。
* @param message - 解析后的 JSON。
*/
function handlePushMessage(store, message) {
	if (!isRecord(message)) return;
	const at = typeof message.at === "string" && message.at.trim() !== "" ? message.at : (/* @__PURE__ */ new Date()).toISOString();
	store.connection.lastEventAt = at;
	const type = typeof message.type === "string" ? message.type : "";
	if (type === "snapshot") {
		applySnapshot(store, message, at);
		return;
	}
	if (type === "pick" || type === "sell") {
		const item = normalizeItem(message.item);
		if (item === void 0) return;
		upsertItem(store, item);
		recordEvent(store, type, at, item);
		return;
	}
}
//#endregion
//#region
/**
* 把工具返回值渲染成一段文本（JSON 化，便于模型直接读结构）。
* @param value - execute 返回的纯 JSON 值。
* @returns 单个 text content block。
*/
function textResult(value) {
	return [{
		type: "text",
		text: typeof value === "string" ? value : JSON.stringify(value, null, 2)
	}];
}
/** 三个工具共用的 output 声明：对象根、字段自定义（schema 只要求形状宽松以免误伤自身返回值）。 */
var OBJECT_OUTPUT = {
	schema: {
		type: "object",
		additionalProperties: true
	},
	render: (_args, value) => textResult(value)
};
/**
* 注册三个工具，返回一次性释放句柄。
* @param ctx - 宿主上下文（`tools` 已注入）。
* @param store - 内存 store（status / recent 直接读它）。
* @param baseUrl - 上游基地址（history 代转用）。
* @returns 释放函数（倒序撤销，重复释放忽略）。
*/
function registerTools(ctx, store, baseUrl) {
	const disposers = [];
	for (const definition of [
		statusTool(store),
		recentTool(store),
		historyTool(baseUrl)
	]) disposers.push(ctx.tools.register(definition));
	return () => {
		for (const dispose of disposers.reverse()) try {
			dispose();
		} catch {}
	};
}
/**
* `stock_push_status`：连接体检 + 待卖/已卖计数 + 收益摘要。只读内存，不发网络请求。
* @param store - 内存 store。
* @returns 工具定义。
*/
function statusTool(store) {
	return {
		name: "stock_push_status",
		description: "查看「股票推送」插件的连接状态与内存快照：SSE 连接态（connecting/connected/reconnecting/offline）、最近一条推送的时间、最近一次错误、待卖/已卖条数，以及实盘与回填的收益摘要。只读内存、不发网络请求；页面上看不到推送或想知道数据是否新鲜时先调它。",
		parameters: {
			type: "object",
			properties: {},
			additionalProperties: false
		},
		output: OBJECT_OUTPUT,
		async execute() {
			return {
				ok: true,
				connection: connectionSnapshot(store),
				counts: computeCounts(store),
				cursor: store.cursor,
				eventCount: store.events.length,
				itemCount: store.items.size,
				totalCount: store.totalCount,
				tasks: store.tasks,
				summary: store.summary,
				backfillSummary: store.backfillSummary,
				seeded: store.seeded,
				seededAt: store.seededAt,
				snapshotAt: store.snapshotAt,
				serverTime: (/* @__PURE__ */ new Date()).toISOString()
			};
		}
	};
}
/**
* `stock_push_recent`：最近 N 条推送事件（pick/sell，倒序，最新在前）。
* @param store - 内存 store。
* @returns 工具定义。
*/
function recentTool(store) {
	return {
		name: "stock_push_recent",
		description: "读取最近若干条股票推送事件（新的推荐 pick 与卖出确认 sell），最新在前。每条带服务端事件时间、代码、名称、状态与价格/收益率字段（pending 行的价格字段为 null）。只读内存事件环（最多 200 条），不发网络请求；要翻更早的记录用 stock_push_history。",
		parameters: {
			type: "object",
			properties: { limit: {
				type: "integer",
				description: `返回条数，缺省 10，取值范围 1–200（内存事件环容量），越界自动钳位`
			} },
			additionalProperties: false
		},
		output: OBJECT_OUTPUT,
		async execute(args) {
			const limit = clampInt(args?.limit, 10, 1, 200);
			const events = store.events.slice(-limit).reverse();
			return {
				ok: true,
				cursor: store.cursor,
				limit,
				returned: events.length,
				events
			};
		}
	};
}
/**
* `stock_push_history`：代转上游历史接口（支持 offset/limit/taskId，status 在本地过滤当前页）。
* @param baseUrl - 上游基地址。
* @returns 工具定义。
*/
function historyTool(baseUrl) {
	return {
		name: "stock_push_history",
		description: "翻查股票的 AI 选股/持仓历史（推荐与卖出记录，含已结算收益），宿主代转服务器的 GET /api/ai-selection/history。按 offset/limit 分页，可只取某个选股任务（taskId）的记录，可用 status 只看待卖（pending）或已卖（sold）。注意：服务端不支持 status 参数，status 过滤只作用于当前页；返回体带实时连接态之外的收益摘要（实盘 summary + 回填 backfillSummary）。",
		parameters: {
			type: "object",
			properties: {
				offset: {
					type: "integer",
					description: "分页偏移，缺省 0，取值范围 ≥0（负数自动钳到 0）"
				},
				limit: {
					type: "integer",
					description: "每页条数，缺省 20，取值范围 1–100（服务端单页上限），越界自动钳位"
				},
				taskId: {
					type: "string",
					description: "只看某个选股任务（32 位 hex），缺省看全部任务"
				},
				status: {
					type: "string",
					enum: [
						"all",
						"pending",
						"sold"
					],
					description: "状态过滤：all（缺省）/ pending 待卖 / sold 已卖；只过滤当前页"
				}
			},
			additionalProperties: false
		},
		output: OBJECT_OUTPUT,
		timeoutMs: 2e4,
		async execute(args, exec) {
			const offset = clampInt(args?.offset, 0, 0, 1e6);
			const limit = clampInt(args?.limit, 20, 1, 100);
			const taskId = typeof args?.taskId === "string" ? args.taskId.trim() : "";
			const statusRaw = typeof args?.status === "string" ? args.status.trim() : "";
			const status = statusRaw === "pending" || statusRaw === "sold" ? statusRaw : "all";
			try {
				const payload = await fetchHistory(baseUrl, {
					offset,
					limit,
					...taskId === "" ? {} : { taskId }
				}, {
					timeoutMs: HISTORY_TIMEOUT_MS,
					signal: exec?.signal
				});
				const items = status === "all" ? payload.items : payload.items.filter((item) => item.status === status);
				return {
					ok: true,
					offset: payload.offset,
					limit: payload.limit,
					totalCount: payload.totalCount,
					status,
					returned: items.length,
					filteredNote: status === "all" ? null : "服务端不支持 status 参数，这里只过滤当前页；继续翻页请按 offset 往后取。",
					items,
					tasks: payload.tasks,
					summary: payload.summary,
					backfillSummary: payload.backfillSummary,
					serverTime: (/* @__PURE__ */ new Date()).toISOString()
				};
			} catch (error) {
				return {
					ok: false,
					error: {
						code: "upstream-unavailable",
						message: describeError(error),
						baseUrl,
						guidance: `确认服务器可访问（curl "${baseUrl}/api/ai-selection/history?limit=1"），或先用 stock_push_status 看连接状态与最近错误。`
					}
				};
			}
		}
	};
}
//#endregion
//#region
var inject = ["webServer", "tools"];
/** 增量 feed 路由（exact）。 */
var FEED_PATH = "/stock-push/feed";
/** 历史代转路由（exact）。 */
var HISTORY_PATH = "/stock-push/history";
/**
* 插件入口：注册长连接、两个 HTTP 路由与三个工具，全部挂在 ctx.effect 上随插件卸载撤销。
* @param ctx - 宿主上下文（`webServer` / `tools` 已注入）。
*/
function apply(ctx) {
	const baseUrl = resolveBaseUrl();
	const store = createStore(baseUrl);
	ctx.effect(() => {
		const sync = startRealtimeSync(store, baseUrl);
		return () => {
			sync.stop();
		};
	}, "stock-push realtime sync");
	ctx.effect(() => {
		const disposers = [ctx.webServer.register({
			kind: "exact",
			path: FEED_PATH,
			handler: (req, res) => handleFeed(store, req, res)
		}), ctx.webServer.register({
			kind: "exact",
			path: HISTORY_PATH,
			handler: (req, res) => handleHistory(baseUrl, req, res)
		})];
		return () => {
			for (const dispose of disposers.reverse()) try {
				dispose();
			} catch {}
		};
	}, "stock-push routes");
	ctx.effect(() => registerTools(ctx, store, baseUrl), "stock-push tools");
}
/**
* `GET /stock-push/feed?since=<seq>`：增量推送 + 当前全量快照。
* `since` 缺失、比宿主游标新（宿主重启过）或早于事件环（中间被裁掉）时回 `reset: true` + 全量。
* @param store - 内存 store。
* @param req - 原生请求。
* @param res - 原生响应。
*/
function handleFeed(store, req, res) {
	if (handlePreflight(req, res)) return;
	if (req.method !== "GET") {
		sendMethodNotAllowed(req, res);
		return;
	}
	sendJson(req, res, 200, buildFeed(store, parseSince(new URL(req.url ?? "/", "http://127.0.0.1").searchParams.get("since"))));
}
/**
* 组装 feed 返回体：先判 reset，再决定给增量还是全量事件。
* @param store - 内存 store。
* @param since - 客户端游标；undefined 表示首次拉取。
* @returns feed 返回体。
*/
function buildFeed(store, since) {
	const oldest = oldestEventSeq(store);
	const drained = since === void 0 || since > store.cursor || oldest !== void 0 && since < oldest - 1;
	const events = drained ? store.events.slice() : store.events.filter((event) => event.seq > since);
	return {
		ok: true,
		connection: connectionSnapshot(store),
		cursor: store.cursor,
		reset: drained,
		events,
		items: snapshotItems(store),
		tasks: store.tasks,
		summary: store.summary,
		backfillSummary: store.backfillSummary,
		counts: computeCounts(store),
		totalCount: store.totalCount,
		seeded: store.seeded,
		seededAt: store.seededAt,
		snapshotAt: store.snapshotAt,
		serverTime: (/* @__PURE__ */ new Date()).toISOString()
	};
}
/**
* `GET /stock-push/history?offset=&limit=&taskId=`：代转服务器历史接口。
* 成功返回**归一化后**的服务器 JSON（缺省字段会补齐：summary/backfillSummary 缺字段补 0、
* offset/limit/totalCount 缺失时按 items 兜底；含 tasks/summary/backfillSummary/totalCount/items）；
* 超时（15s）或上游错误返回 502 + `{ ok:false, error }`。
* @param baseUrl - 上游基地址。
* @param req - 原生请求。
* @param res - 原生响应。
*/
async function handleHistory(baseUrl, req, res) {
	if (handlePreflight(req, res)) return;
	if (req.method !== "GET") {
		sendMethodNotAllowed(req, res);
		return;
	}
	const url = new URL(req.url ?? "/", "http://127.0.0.1");
	const offset = clampInt(url.searchParams.get("offset"), 0, 0, 1e6);
	const limit = clampInt(url.searchParams.get("limit"), 20, 1, 100);
	const taskId = (url.searchParams.get("taskId") ?? "").trim();
	const controller = new AbortController();
	const onClose = () => {
		if (!res.writableEnded) controller.abort(/* @__PURE__ */ new Error("客户端已断开"));
	};
	if (typeof res.on === "function") res.on("close", onClose);
	try {
		const payload = await fetchHistory(baseUrl, {
			offset,
			limit,
			...taskId === "" ? {} : { taskId }
		}, {
			timeoutMs: HISTORY_TIMEOUT_MS,
			signal: controller.signal
		});
		if (controller.signal.aborted && res.destroyed) return;
		sendJson(req, res, 200, payload);
	} catch (error) {
		if (controller.signal.aborted && res.destroyed) return;
		sendJson(req, res, 502, {
			ok: false,
			error: {
				code: "upstream-unavailable",
				message: describeError(error),
				baseUrl
			}
		});
	} finally {
		if (typeof res.off === "function") res.off("close", onClose);
	}
}
/**
* 解析客户端游标：缺失 / 非数字都当作「首次拉取」（触发 reset）。
* @param raw - `since` 查询参数。
* @returns 非负整数游标，或 undefined。
*/
function parseSince(raw) {
	if (raw === null || raw.trim() === "") return void 0;
	const value = Number(raw);
	if (!Number.isFinite(value)) return void 0;
	return Math.max(0, Math.trunc(value));
}
/**
* 处理 OPTIONS 预检（桌面壳 file:// 页面是跨源请求）。
* @param req - 原生请求。
* @param res - 原生响应。
* @returns 已经处理并结束响应时为 true。
*/
function handlePreflight(req, res) {
	if (req.method !== "OPTIONS") return false;
	res.statusCode = 204;
	setCorsHeaders(req, res);
	res.end();
	return true;
}
/**
* 非 GET/OPTIONS 一律 405。
* @param req - 原生请求。
* @param res - 原生响应。
*/
function sendMethodNotAllowed(req, res) {
	sendJson(req, res, 405, {
		ok: false,
		error: {
			code: "method-not-allowed",
			message: "只支持 GET"
		}
	});
}
/**
* 写 JSON 响应：UTF-8、no-store（推送数据每次都不一样，不能被缓存）。
* @param req - 原生请求（取 Origin 做 CORS）。
* @param res - 原生响应。
* @param status - HTTP 状态码。
* @param body - 任意可序列化返回体。
*/
function sendJson(req, res, status, body) {
	const text = JSON.stringify(body);
	res.statusCode = status;
	res.setHeader("content-type", "application/json; charset=utf-8");
	res.setHeader("cache-control", "no-store");
	setCorsHeaders(req, res);
	res.end(text);
}
/**
* 跨源放行，规则照抄 handoff / aiworkflow（只读接口，按 Origin 分层）：
*
* - 没有 `Origin`（同源请求 / 非浏览器）→ 不设 ACAO（同源本来不受 CORS 限制）；
* - `Origin: null`（旧桌面壳 `file://` 渲染器）→ `ACAO: null`；
* - `Origin: dsh-app://…`（Desktop 壳页面源）→ 回显该 origin。客户端半已改为走 `dsh-app:` 协议转发的
*   相对路径（见 endpoint.ts），正常不再需要这条；留作防御，避免别处仍有绝对 URL 调用；
* - `Origin` 的 host 与 `req.headers.host` 相同 → 回显该 origin；
* - 其它（陌生网页）→ 不设 ACAO，浏览器读不到响应体。
*
* 始终带 `Vary: Origin`：响应内容随 Origin 变化（是否带 ACAO），中间缓存必须按 Origin 分桶。
* @param req - 原生请求。
* @param res - 原生响应。
*/
function setCorsHeaders(req, res) {
	res.setHeader("vary", "Origin");
	const origin = typeof req.headers.origin === "string" ? req.headers.origin : void 0;
	if (origin === void 0 || origin === "") return;
	let allow;
	if (origin === "null") allow = "null";
	else if (origin.startsWith("dsh-app://")) allow = origin;
	else {
		let originHost;
		try {
			originHost = new URL(origin).host;
		} catch {
			originHost = void 0;
		}
		const requestHost = req.headers.host;
		if (originHost !== void 0 && typeof requestHost === "string" && originHost === requestHost) allow = origin;
	}
	if (allow === void 0) return;
	res.setHeader("access-control-allow-origin", allow);
	res.setHeader("access-control-allow-methods", "GET, OPTIONS");
	res.setHeader("access-control-allow-headers", "accept, content-type");
	res.setHeader("access-control-max-age", "600");
}
//#endregion
export { apply, inject };
