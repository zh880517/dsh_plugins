// 群聊页签的展示层结构回归（M2-3 + M3-2，panel-render.test.ts 同款手法）：renderToStaticMarkup +
// 真字典 t + 假 tracker（useSyncExternalStore 只读快照，不订阅）。覆盖：四 kind 气泡
// （user 右侧主色不署名 / lead 带 Lead 徽标 / member 带角色色边 / system 居中灰字）、
// meta.to_role「→ @名」小标与 mentions @chip、markdown 最小集（围栏代码块等宽 + 语言标签 +
// 行内 code/bold/link）、页签三态（加载/空态/连续失败 ErrorBanner/消息列表渲染）、
// M3-2 成员栏接线（右侧 aside + 快照 roster 行）。
// 注意：vitest 只收 *.test.ts（不收 .tsx），JSX 一律用 React.createElement（handoff 同款）。
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { TEXTS, interpolate, type Translate } from '../../plugins/teamagents/src/ui/i18n.js';
import { MessageBubble, MessageContent, MessageMetaChips, TeamChatView } from '../../plugins/teamagents/src/ui/chat-view.js';
import { TaHttpError } from '../../plugins/teamagents/src/ui/ta-fetch.js';
import type { RoomMessage } from '../../plugins/teamagents/src/ui/room-logic.js';
import type { RoomTracker, RoomTrackerSnapshot } from '../../plugins/teamagents/src/ui/room-store.js';

function tr(locale: 'zh' | 'en' = 'zh'): Translate {
  return (key, params) => interpolate(TEXTS[locale][key] ?? key, params);
}

function message(overrides: Partial<RoomMessage> = {}): RoomMessage {
  return {
    seq: 1,
    kind: 'user',
    authorName: '用户',
    authorColor: null,
    content: '你好',
    ts: '2026-12-02T00:00:00.000Z',
    meta: null,
    ...overrides,
  };
}

/** 假 tracker：getSnapshot 固定返回给定快照（useSyncExternalStore 静态渲染只读一次） */
function fakeTracker(snapshot: Partial<RoomTrackerSnapshot>): RoomTracker {
  const full: RoomTrackerSnapshot = {
    sessionId: 'session-1',
    enabled: true,
    teamName: '评审组',
    memberCount: 2,
    roster: [],
    locked: false,
    messages: [],
    lastSeq: 0,
    initialLoaded: true,
    failureCount: 0,
    lastError: null,
    ...snapshot,
  };
  return {
    subscribe: () => () => undefined,
    getSnapshot: () => full,
    setSession: () => undefined,
    setViewOpen: () => undefined,
    refresh: () => undefined,
    dispose: () => undefined,
  };
}

const TRIPLE_ERROR = new TaHttpError(503, {
  summary: 'TeamAgents 数据库暂不可用',
  hint: '稍后重试；若持续失败，检查数据目录权限后重启 DSH。',
  state: '请求未被处理，数据未改动。',
});

describe('四 kind 气泡', () => {
  it('user：右侧自对齐（row-self + 主色气泡），不署名（无 author 块）', () => {
    const html = renderToStaticMarkup(React.createElement(MessageBubble, { message: message({ kind: 'user', content: '帮我看下这个需求' }) }));
    expect(html).toContain('class="ta-bubble-row ta-bubble-row-self"');
    expect(html).toContain('class="ta-bubble ta-bubble-user"');
    expect(html).toContain('帮我看下这个需求');
    expect(html).not.toContain('ta-bubble-author');
  });

  it('lead：左侧 + Lead 徽标（气泡不带 data-color）', () => {
    const html = renderToStaticMarkup(React.createElement(MessageBubble, { message: message({ kind: 'lead', authorName: 'Lead', content: '我来拆解任务' }) }));
    expect(html).toContain('class="ta-bubble-row"');
    expect(html).not.toContain('ta-bubble-row-self');
    expect(html).toContain('class="ta-bubble-lead-badge"');
    expect(html).toContain('Lead');
    expect(html).toContain('class="ta-bubble ta-bubble-lead"');
    expect(html).not.toContain('data-color');
  });

  it('member：左侧 + 角色名 + 角色色边（data-color=快照色）', () => {
    const html = renderToStaticMarkup(
      React.createElement(MessageBubble, { message: message({ kind: 'member', authorName: 'Dev', authorColor: 'green', content: '改完了' }) }),
    );
    expect(html).toContain('class="ta-bubble ta-bubble-member"');
    expect(html).toContain('class="ta-bubble-author"');
    expect(html).toContain('data-color="green"');
    expect(html).toContain('Dev');
    expect(html).not.toContain('ta-bubble-lead-badge');
  });

  it('system：居中灰字（无头像无行结构），正文直出', () => {
    const html = renderToStaticMarkup(React.createElement(MessageBubble, { message: message({ kind: 'system', content: '群聊已开启，共 3 名成员' }) }));
    expect(html).toContain('class="ta-bubble ta-bubble-system"');
    expect(html).toContain('群聊已开启，共 3 名成员');
    expect(html).not.toContain('ta-bubble-row');
    expect(html).not.toContain('ta-bubble-author');
  });

  it('气泡带 data-seq（列表 key 之外的稳定定位）', () => {
    const html = renderToStaticMarkup(React.createElement(MessageBubble, { message: message({ seq: 42, kind: 'user' }) }));
    expect(html).toContain('data-seq="42"');
  });
});

describe('meta 小标（to_role / mentions）', () => {
  it('to_role：「→ @名」小标', () => {
    const html = renderToStaticMarkup(React.createElement(MessageMetaChips, { message: message({ meta: { to_role: 'Dev' } }) }));
    expect(html).toContain('class="ta-meta-to"');
    expect(html).toContain('→ @Dev');
  });

  it('mentions：@小 chip 序列（纯展示）', () => {
    const html = renderToStaticMarkup(React.createElement(MessageMetaChips, { message: message({ meta: { mentions: ['Lead', 'QA'] } }) }));
    expect(html.match(/class="ta-meta-mention"/g)?.length).toBe(2);
    expect(html).toContain('@Lead');
    expect(html).toContain('@QA');
  });

  it('两者并存；无 meta / 空 meta → 不渲染小标行', () => {
    const both = renderToStaticMarkup(React.createElement(MessageMetaChips, { message: message({ meta: { to_role: 'Dev', mentions: ['QA'] } }) }));
    expect(both).toContain('→ @Dev');
    expect(both).toContain('@QA');
    expect(renderToStaticMarkup(React.createElement(MessageMetaChips, { message: message({ meta: null }) }))).toBe('');
    expect(renderToStaticMarkup(React.createElement(MessageMetaChips, { message: message({ meta: {} }) }))).toBe('');
  });

  it('meta 挂在气泡体内（MessageBubble 渲染路径包含小标）', () => {
    const html = renderToStaticMarkup(
      React.createElement(MessageBubble, { message: message({ kind: 'lead', meta: { to_role: 'Dev', mentions: ['QA'] } }) }),
    );
    expect(html).toContain('→ @Dev');
    expect(html).toContain('@QA');
  });
});

describe('markdown 最小渲染（MessageContent）', () => {
  it('围栏代码块：等宽 <pre> + 语言标签 + 原文整块', () => {
    const html = renderToStaticMarkup(React.createElement(MessageContent, { content: '说明：\n```ts\nconst a = 1;\nconst b = 2;\n```\n结束' }));
    expect(html).toContain('class="ta-md-fence"');
    expect(html).toContain('class="ta-md-lang"');
    expect(html).toContain('ts');
    expect(html).toContain('const a = 1;');
    expect(html).toContain('const b = 2;');
    expect(html).toContain('结束');
  });

  it('无语言围栏：不渲染语言标签', () => {
    const html = renderToStaticMarkup(React.createElement(MessageContent, { content: '```\ncode\n```' }));
    expect(html).toContain('ta-md-fence');
    expect(html).not.toContain('ta-md-lang');
  });

  it('行内四件：行内 code / bold / 链接 / 裸 URL 自动链接', () => {
    const html = renderToStaticMarkup(React.createElement(MessageContent, { content: '用 `x` 声明，**重点**，见 [文档](https://example.com/a) 与 https://example.com/b' }));
    expect(html).toContain('<code class="ta-md-code">x</code>');
    expect(html).toContain('<strong>重点</strong>');
    expect(html).toContain('<a class="ta-md-link" href="https://example.com/a"');
    expect(html).toContain('文档');
    expect(html).toContain('<a class="ta-md-link" href="https://example.com/b"');
  });

  it('非 http(s) 链接不渲染成 <a>（协议白名单）', () => {
    const html = renderToStaticMarkup(React.createElement(MessageContent, { content: '[危险](javascript:alert(1))' }));
    expect(html).not.toContain('<a ');
    expect(html).toContain('javascript:alert(1)');
  });
});

describe('页签三态（TeamChatView 静态渲染）', () => {
  it('加载态：initialLoaded=false 且无消息', () => {
    const html = renderToStaticMarkup(
      React.createElement(TeamChatView, { t: tr(), sessionId: 'session-1', tracker: fakeTracker({ initialLoaded: false }) }),
    );
    expect(html).toContain('class="ta-chat"');
    expect(html).toContain('读取群消息');
    expect(html).not.toContain('还没有群消息');
  });

  it('空态：房间已开启但无消息（首条消息前的窗口期）', () => {
    const html = renderToStaticMarkup(React.createElement(TeamChatView, { t: tr(), sessionId: 'session-1', tracker: fakeTracker({}) }));
    expect(html).toContain('房间已开启，还没有群消息');
    expect(html).toContain('在下方输入框发第一条消息');
    expect(html).not.toContain('读取群消息');
  });

  it('连续失败 ≥3：ErrorBanner（三段式原文），消息列表照常渲染', () => {
    const html = renderToStaticMarkup(
      React.createElement(TeamChatView, {
        t: tr(),
        sessionId: 'session-1',
        tracker: fakeTracker({ failureCount: 3, lastError: TRIPLE_ERROR, messages: [message({ seq: 1, kind: 'user' })] }),
      }),
    );
    expect(html).toContain('class="ta-chat-error"');
    expect(html).toContain('TeamAgents 数据库暂不可用');
    expect(html).toContain('稍后重试；若持续失败，检查数据目录权限后重启 DSH。');
    expect(html).toContain('请求未被处理，数据未改动');
    expect(html).toContain('class="ta-bubble ta-bubble-user"');
  });

  it('失败计数 <3：静默（轮询自愈，不出横幅）', () => {
    const html = renderToStaticMarkup(
      React.createElement(TeamChatView, { t: tr(), sessionId: 'session-1', tracker: fakeTracker({ failureCount: 2, lastError: TRIPLE_ERROR }) }),
    );
    expect(html).not.toContain('class="ta-error"');
  });

  it('消息列表：多 kind 按快照顺序渲染', () => {
    const html = renderToStaticMarkup(
      React.createElement(TeamChatView, {
        t: tr(),
        sessionId: 'session-1',
        tracker: fakeTracker({
          messages: [
            message({ seq: 1, kind: 'system', content: '群聊已开启，共 2 名成员' }),
            message({ seq: 2, kind: 'user', content: '开工' }),
            message({ seq: 3, kind: 'lead', authorName: 'Lead', content: '收到' }),
            message({ seq: 4, kind: 'member', authorName: 'Dev', authorColor: 'green', content: '完成' }),
          ],
        }),
      }),
    );
    expect(html).toContain('ta-bubble-system');
    expect(html).toContain('ta-bubble-user');
    expect(html).toContain('ta-bubble-lead');
    expect(html).toContain('ta-bubble-member');
    expect(html).toContain('群聊已开启，共 2 名成员');
    expect(html).toContain('开工');
    expect(html).toContain('收到');
    expect(html).toContain('完成');
    // 主区在 .ta-chat-main 里，右侧成员栏是其兄弟（M3-2）
    expect(html).toContain('class="ta-chat-stream"');
    expect(html).toContain('class="ta-chat-main"');
  });

  it('成员栏接线：快照 roster 驱动右侧 aside（Lead 置顶 + 名册行，状态/模型徽标来自解析后的契约）', () => {
    const html = renderToStaticMarkup(
      React.createElement(TeamChatView, {
        t: tr(),
        sessionId: 'session-1',
        tracker: fakeTracker({
          roster: [{ roleId: 'role-a', name: 'Reviewer', description: '只读审查', color: 'blue', memberStatus: 'running', model: 'deepseek/glm-5' }],
        }),
      }),
    );
    expect(html).toContain('class="ta-memberbar"');
    expect(html).toContain('ta-memberbar-lead');
    expect(html).toContain('data-role-id="role-a"');
    expect(html).toContain('data-status="running"');
    expect(html).toContain('执行任务中');
    expect(html).toContain('deepseek/glm-5');
  });

  it('英文界面文案', () => {
    const html = renderToStaticMarkup(React.createElement(TeamChatView, { t: tr('en'), sessionId: 'session-1', tracker: fakeTracker({}) }));
    expect(html).toContain('Room enabled, no messages yet');
    expect(html).not.toContain('还没有群消息');
  });
});
