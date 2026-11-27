// 数据端点解析：页面在 http(s) 上时用同源相对路径；桌面壳 file:// 渲染器借 transport 报出的 HTTP 源。
// 与 handoff / aiworkflow 的 endpoint.ts 同一套规则（同源优先，桌面壳退 `__DSH_TRANSPORT__.streamBaseUrl`）。
//
// Host 半的两个路由注册在 webServer 根部（`/stock-push/feed`、`/stock-push/history`），
// 不支持跨域，所以页面必须打同源的宿主源，而不是上游服务器。
export function resolveEndpoint(relativePath: string): URL {
  const protocol = globalThis.location?.protocol;
  if (protocol === 'http:' || protocol === 'https:') {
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
