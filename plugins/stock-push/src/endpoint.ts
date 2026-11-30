// 数据端点解析：页面在「同源」协议上时用相对路径；`file://` 等无同源概念的环境借 transport 报出的 HTTP 源。
// 与 handoff / aiworkflow 的 endpoint.ts 同一套思路，但多认一个桌面壳协议 `dsh-app:`。
//
// Host 半的两个路由注册在 webServer 根部（`/stock-push/feed`、`/stock-push/history`）。
//
// 为什么 `dsh-app:` 也算同源：Desktop 壳的页面是 `dsh-app://app/...`，它的协议处理器会把**所有非静态路径**
// 转发给 Host（并带 host cookie），所以相对路径 `/stock-push/xx` 会落成 `dsh-app://app/stock-push/xx`
// 再被转发过去。反过来若按 `__DSH_TRANSPORT__.streamBaseUrl` 拼成绝对 `http://127.0.0.1:52684` URL，
// 就变成从 `dsh-app://app` 到 `http://127.0.0.1:52684` 的跨源请求，需要 Host 放行该 Origin——
// 多绕一层 CORS，失败面更大（线上就是这么挂的：摘要全 `—`、提示连不上宿主推送路由）。
export function resolveEndpoint(relativePath: string): URL {
  const protocol = globalThis.location?.protocol;
  if (protocol === 'http:' || protocol === 'https:' || protocol === 'dsh-app:') {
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
