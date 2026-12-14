// ta-fetch 基址解析测试：同源 http(s) / v0.3.0 桌面壳 dsh-app:（同源转发）/ 老桌面壳 file:// +
// streamBaseUrl（ws/wss → http/https）/ transport 缺失退 baseURI（设计 §11.5）。
// globalThis.location / document / __DSH_TRANSPORT__ 都是调用时读取，vi.stubGlobal 即可注入。
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ROUTE_PREFIX } from '../../plugins/teamagents/src/constants.js';
import { resolveEndpoint, taUrl } from '../../plugins/teamagents/src/ui/ta-fetch.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('resolveEndpoint：同源分支', () => {
  it('http：相对路径挂到 document.baseURI', () => {
    vi.stubGlobal('location', { protocol: 'http:' });
    vi.stubGlobal('document', { baseURI: 'http://127.0.0.1:52684/app/' });
    expect(resolveEndpoint('/teamagents/roles').toString()).toBe('http://127.0.0.1:52684/teamagents/roles');
    expect(resolveEndpoint('teamagents/roles').toString()).toBe('http://127.0.0.1:52684/app/teamagents/roles');
  });

  it('https：同款行为', () => {
    vi.stubGlobal('location', { protocol: 'https:' });
    vi.stubGlobal('document', { baseURI: 'https://dsh.example/app/' });
    expect(resolveEndpoint('/teamagents/state').toString()).toBe('https://dsh.example/teamagents/state');
  });

  it('同源分支不读 transport（页面在 http 上时 transport 存在与否都不影响）', () => {
    vi.stubGlobal('location', { protocol: 'http:' });
    vi.stubGlobal('document', { baseURI: 'http://127.0.0.1:52684/' });
    vi.stubGlobal('__DSH_TRANSPORT__', { streamBaseUrl: 'ws://10.0.0.9:1/stream' });
    expect(resolveEndpoint('/teamagents/roles').toString()).toBe('http://127.0.0.1:52684/teamagents/roles');
  });

  // v1.14.9 回归：0.3.0 桌面壳的文档源是 dsh-app://app/，桌面主进程把非静态路径转发给 Host
  // 并补 host cookie。拼绝对 http://127.0.0.1:<port> 会被 Host 的 Origin 判定挡下（403 无 ACAO）
  // → 浏览器按 CORS 失败抛 TypeError → 面板「连不上 TeamAgents 路由」。
  it('dsh-app:（v0.3.0 桌面壳）也走同源分支，且不读 transport', () => {
    vi.stubGlobal('location', { protocol: 'dsh-app:' });
    vi.stubGlobal('document', { baseURI: 'dsh-app://app/' });
    vi.stubGlobal('__DSH_TRANSPORT__', { streamBaseUrl: 'http://127.0.0.1:51310' });
    expect(resolveEndpoint('/teamagents/roles').toString()).toBe('dsh-app://app/teamagents/roles');
    expect(taUrl('/roles')).toBe('dsh-app://app/teamagents/roles');
  });
});

describe('resolveEndpoint：桌面壳 file:// + __DSH_TRANSPORT__ 分支', () => {
  function fileShell(): void {
    vi.stubGlobal('location', { protocol: 'file:' });
    vi.stubGlobal('document', { baseURI: 'file:///C:/renderer/index.html' });
  }

  it('ws:// base → http://，路径按根相对解析', () => {
    fileShell();
    vi.stubGlobal('__DSH_TRANSPORT__', { streamBaseUrl: 'ws://127.0.0.1:52684/stream' });
    expect(resolveEndpoint('/teamagents/state').toString()).toBe('http://127.0.0.1:52684/teamagents/state');
  });

  it('wss:// base → https://', () => {
    fileShell();
    vi.stubGlobal('__DSH_TRANSPORT__', { streamBaseUrl: 'wss://dsh.example/stream' });
    expect(resolveEndpoint('/teamagents/roles').toString()).toBe('https://dsh.example/teamagents/roles');
  });

  it('http(s) base 直接可用', () => {
    fileShell();
    vi.stubGlobal('__DSH_TRANSPORT__', { streamBaseUrl: 'http://127.0.0.1:9999/' });
    expect(resolveEndpoint('/teamagents/roles').toString()).toBe('http://127.0.0.1:9999/teamagents/roles');
  });

  it('相对后缀挂到 base 路径下（无前导斜杠、base 带尾斜杠时）', () => {
    fileShell();
    vi.stubGlobal('__DSH_TRANSPORT__', { streamBaseUrl: 'ws://127.0.0.1:52684/dsh/' });
    expect(resolveEndpoint('teamagents/roles').toString()).toBe('http://127.0.0.1:52684/dsh/teamagents/roles');
  });

  it('transport 缺失 / 非字符串 / 空 / 坏 URL / 非 http 协议 → 退 document.baseURI', () => {
    fileShell();
    expect(resolveEndpoint('/teamagents/roles').toString()).toBe('file:///C:/teamagents/roles');
    vi.stubGlobal('__DSH_TRANSPORT__', {});
    expect(resolveEndpoint('/teamagents/roles').toString()).toBe('file:///C:/teamagents/roles');
    vi.stubGlobal('__DSH_TRANSPORT__', { streamBaseUrl: 123 });
    expect(resolveEndpoint('/teamagents/roles').toString()).toBe('file:///C:/teamagents/roles');
    vi.stubGlobal('__DSH_TRANSPORT__', { streamBaseUrl: '' });
    expect(resolveEndpoint('/teamagents/roles').toString()).toBe('file:///C:/teamagents/roles');
    vi.stubGlobal('__DSH_TRANSPORT__', { streamBaseUrl: '::::not-a-url' });
    expect(resolveEndpoint('/teamagents/roles').toString()).toBe('file:///C:/teamagents/roles');
    vi.stubGlobal('__DSH_TRANSPORT__', { streamBaseUrl: 'ftp://127.0.0.1/x' });
    expect(resolveEndpoint('/teamagents/roles').toString()).toBe('file:///C:/teamagents/roles');
  });
});

describe('taUrl：拼 /teamagents 前缀', () => {
  it('同源时产出完整 URL 字符串', () => {
    vi.stubGlobal('location', { protocol: 'http:' });
    vi.stubGlobal('document', { baseURI: 'http://127.0.0.1:52684/' });
    expect(taUrl('/roles')).toBe('http://127.0.0.1:52684/teamagents/roles');
    expect(taUrl(`/roles/${encodeURIComponent('role-x')}`)).toBe('http://127.0.0.1:52684/teamagents/roles/role-x');
    expect(ROUTE_PREFIX).toBe('/teamagents');
  });

  it('file:// 壳时走 transport 源', () => {
    vi.stubGlobal('location', { protocol: 'file:' });
    vi.stubGlobal('document', { baseURI: 'file:///x/index.html' });
    vi.stubGlobal('__DSH_TRANSPORT__', { streamBaseUrl: 'ws://127.0.0.1:52684/stream' });
    expect(taUrl('/teams')).toBe('http://127.0.0.1:52684/teamagents/teams');
  });
});
