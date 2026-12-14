// ta-fetch：TeamAgents Client 半的 HTTP 底座（设计 §11.5「endpoint 抄 stock-push 三协议版」）。
//
// - 基址解析（resolveEndpoint）：**同源优先**——`http(s)`（dsh web / 远程连接）与
//   `dsh-app:`（v0.3.0 桌面壳，文档源 `dsh-app://app/`）都拼同源相对路径；只有老桌面壳的
//   `file://` 渲染器才借 `__DSH_TRANSPORT__.streamBaseUrl` 报出的 HTTP 源（ws/wss 翻成 http/https）。
// - REST 客户端（taJson）：统一走 `/teamagents/*` 前缀（constants.ROUTE_PREFIX），JSON 出入，
//   错误一律折叠成 TaHttpError——服务端 4xx/5xx 带三段式 `error.{summary, hint, state}` 原文；
//   网络失败 / 返回体不是契约形状时三段式为 null，由展示层回退到 locale 文案。
//   绝不把原始 JSON 甩给用户（设计 §13.2 错误契约）。
import { ROUTE_PREFIX } from '../constants.js';

/** 服务端三段式错误（错在哪 + 正确姿势 + 当前状态）；拿不到契约形状时为 null 项 */
export interface ErrorTriple {
  summary: string | null;
  hint: string | null;
  state: string | null;
}

const NO_TRIPLE: ErrorTriple = { summary: null, hint: null, state: null };

/**
 * 统一错误形状：status = 0 表示网络层失败（连不上路由）；triple 全 null 表示
 * 没拿到契约三段式（网络失败 / 非 JSON / 形状不对），展示层按 kind 回退 locale 文案。
 */
export class TaHttpError extends Error {
  readonly status: number;
  readonly triple: ErrorTriple;

  constructor(status: number, triple: ErrorTriple) {
    super(triple.summary ?? `HTTP ${status}`);
    this.status = status;
    this.triple = triple;
  }
}

/**
 * 契约错误体 → 三段式：`{ error: { summary, hint, state } }`。
 * 采信口径（M5-2 #8 更正注释，此前写成「三项都必须非空」是误记）：
 * - `summary` 必须是**非空**字符串（缺了它就没有「错在哪」，不能采信）；
 * - `hint` / `state` 必须是字符串但**允许空串**（服务端确实可能只给 summary）；
 * - 其余缺项/类型不对/非对象一律返回 null（宁可回退 locale 文案，不渲染半截结构）。
 */
export function parseErrorTriple(body: unknown): ErrorTriple | null {
  if (body === null || typeof body !== 'object') return null;
  const error = (body as { error?: unknown }).error;
  if (error === null || typeof error !== 'object') return null;
  const { summary, hint, state } = error as { summary?: unknown; hint?: unknown; state?: unknown };
  if (typeof summary !== 'string' || summary === '') return null;
  if (typeof hint !== 'string' || typeof state !== 'string') return null;
  return { summary, hint, state };
}

// ———————— GET /teamagents/presets（M9，设计 §20.3 / D38） ————————

/** preset 列表条目（与 Host `PresetCatalogEntry` 同形；`broken` = 该 preset 的激活失败诊断原文） */
export interface AgentPresetEntry {
  id: string;
  name?: string;
  description?: string;
  broken?: string;
}

/** preset 列表响应体：`available:false` 时 presets 为空数组、reason 是中文诊断（HTTP 仍 200） */
export interface AgentPresetCatalog {
  available: boolean;
  presets: AgentPresetEntry[];
  reason?: string;
}

/**
 * 契约体 → AgentPresetCatalog（纯防御解析，口径与 parseErrorTriple 一致）：
 * - `available` 必须是布尔（缺了/类型不对 → 整包不采信，返回 null）；
 * - `available:false` → presets 恒为空数组，`reason` 只收非空字符串；
 * - `available:true` 时 `presets` 必须是数组，形状不对的行跳过（不拖垮整包）。
 * 调用方（fetchAgentPresets）对 null 按「预设服务不可用」降级。
 */
export function parseAgentPresetCatalog(body: unknown): AgentPresetCatalog | null {
  if (body === null || typeof body !== 'object') return null;
  const raw = body as { available?: unknown; presets?: unknown; reason?: unknown };
  if (typeof raw.available !== 'boolean') return null;
  if (!raw.available) {
    const catalog: AgentPresetCatalog = { available: false, presets: [] };
    if (typeof raw.reason === 'string' && raw.reason !== '') catalog.reason = raw.reason;
    return catalog;
  }
  if (!Array.isArray(raw.presets)) return null;
  const presets: AgentPresetEntry[] = [];
  for (const row of raw.presets) {
    if (row === null || typeof row !== 'object') continue;
    const entry = row as { id?: unknown; name?: unknown; description?: unknown; broken?: unknown };
    if (typeof entry.id !== 'string' || entry.id === '') continue;
    presets.push({
      id: entry.id,
      ...(typeof entry.name === 'string' ? { name: entry.name } : {}),
      ...(typeof entry.description === 'string' ? { description: entry.description } : {}),
      ...(typeof entry.broken === 'string' ? { broken: entry.broken } : {}),
    });
  }
  return { available: true, presets };
}

/** GET /teamagents/presets：取 Agent 组合目录；返回体形状不认 → 按「不可用」降级（不阻塞角色编辑） */
export async function fetchAgentPresets(): Promise<AgentPresetCatalog> {
  const body = await taJson<unknown>('/presets');
  return parseAgentPresetCatalog(body) ?? { available: false, presets: [] };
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
export function resolveEndpoint(relativePath: string): URL {
  const protocol = globalThis.location?.protocol;
  if (protocol !== 'file:') {
    return new URL(relativePath, document.baseURI);
  }
  const transport = (globalThis as { __DSH_TRANSPORT__?: { streamBaseUrl?: unknown } }).__DSH_TRANSPORT__;
  const raw = transport?.streamBaseUrl;
  if (typeof raw === 'string' && raw !== '') {
    try {
      const base = new URL(raw);
      if (base.protocol === 'ws:') base.protocol = 'http:';
      else if (base.protocol === 'wss:') base.protocol = 'https:';
      if (base.protocol === 'http:' || base.protocol === 'https:') {
        return new URL(relativePath, base);
      }
    } catch {
      // 落到相对路径再试一次
    }
  }
  return new URL(relativePath, document.baseURI);
}

/** 相对路径 → 绝对 URL 字符串（拼 /teamagents 前缀；调用方只给后缀） */
export function taUrl(suffix: string): string {
  return resolveEndpoint(`${ROUTE_PREFIX}${suffix}`).toString();
}

/**
 * JSON REST 客户端：2xx → 解析后的 JSON；其余一律抛 TaHttpError。
 * @param suffix - 路由后缀（不含 /teamagents 前缀），如 '/roles'、'/roles/role-x'
 * @param init - method 缺省 GET；body 为可 JSON 化对象（undefined 时不发请求体）
 */
export async function taJson<T>(suffix: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const method = init?.method ?? 'GET';
  let response: Response;
  try {
    response = await fetch(taUrl(suffix), {
      method,
      headers: {
        accept: 'application/json',
        ...(init?.body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      cache: 'no-store',
      ...(init?.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    });
  } catch {
    // 网络层失败（路由不在 / 宿主没起 / 断网）：没有响应体，只有回退文案
    throw new TaHttpError(0, NO_TRIPLE);
  }
  const text = await response.text().catch(() => '');
  let data: unknown = null;
  if (text.trim() !== '') {
    try {
      data = JSON.parse(text) as unknown;
    } catch {
      data = null; // 非 JSON（HTML fallback 等）：按「拿不到契约体」处理
    }
  }
  if (!response.ok) {
    throw new TaHttpError(response.status, parseErrorTriple(data) ?? NO_TRIPLE);
  }
  return data as T;
}
