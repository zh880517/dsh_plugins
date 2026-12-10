// 群聊页签的展示层结构回归（M2-3 + M3-2，panel-render.test.ts 同款手法）：renderToStaticMarkup +
// 真字典 t + 假 tracker（useSyncExternalStore 只读快照，不订阅）。覆盖：四 kind 气泡
// （user 右侧主色不署名 / lead 带 Lead 徽标 / member 带角色色边 / system 居中灰字）、
// meta.to_role「→ @名」小标与 mentions @chip、markdown 最小集（围栏代码块等宽 + 语言标签 +
// 行内 code/bold/link）、页签三态（加载/空态/连续失败 ErrorBanner/消息列表渲染）、
// M3-2 成员栏接线（右侧 aside + 快照 roster 行）。
// 注意：vitest 只收 *.test.ts（不收 .tsx），JSX 一律用 React.createElement（handoff 同款）。
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { TEXTS, interpolate, type Translate } from '../../plugins/teamagents/src/ui/i18n.js';
import * as chatView from '../../plugins/teamagents/src/ui/chat-view.js';
import {
  ArtifactChips,
  LIKELY_LONG_CHARS,
  LIKELY_LONG_LINES,
  MessageBubble,
  MessageContent,
  MessageMetaChips,
  PathToken,
  TeamChatView,
  artifactFileName,
  isLikelyLongContent,
} from '../../plugins/teamagents/src/ui/chat-view.js';
import { TaHttpError } from '../../plugins/teamagents/src/ui/ta-fetch.js';
import { createMentionLookup } from '../../plugins/teamagents/src/ui/mention-logic.js';
import { parseMessagesPage, type MemberBarEntry, type RoomMessage } from '../../plugins/teamagents/src/ui/room-logic.js';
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
    // M28-6：状态条数据源（普通任务组 = plain，状态条整块不渲染）
    flow: { kind: 'plain' },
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
    const html = renderToStaticMarkup(React.createElement(MessageBubble, { t: tr(), message: message({ kind: 'user', content: '帮我看下这个需求' }) }));
    expect(html).toContain('class="ta-bubble-row ta-bubble-row-self"');
    expect(html).toContain('class="ta-bubble ta-bubble-user"');
    expect(html).toContain('帮我看下这个需求');
    expect(html).not.toContain('ta-bubble-author');
  });

  it('lead：右侧（与用户同侧）+ Lead 徽标（气泡不带 data-color）', () => {
    const html = renderToStaticMarkup(React.createElement(MessageBubble, { t: tr(), message: message({ kind: 'lead', authorName: 'Lead', content: '我来拆解任务' }) }));
    expect(html).toContain('class="ta-bubble-row ta-bubble-row-self"');
    expect(html).toContain('class="ta-bubble-lead-badge"');
    expect(html).toContain('Lead');
    // 正则而非精确串：以后给 lead 气泡追加 class（如 clipped）不该打碎这条用例
    expect(html).toMatch(/class="ta-bubble ta-bubble-lead(?:\s[^"]*)?"/);
    expect(html).not.toContain('data-color');
  });

  it('M19：用户与 Lead 同侧（右），成员对侧（左）', () => {
    const user = renderToStaticMarkup(React.createElement(MessageBubble, { t: tr(), message: message({ kind: 'user', content: '我发的' }) }));
    const lead = renderToStaticMarkup(React.createElement(MessageBubble, { t: tr(), message: message({ kind: 'lead', authorName: 'Lead', content: 'Lead 的' }) }));
    const member = renderToStaticMarkup(React.createElement(MessageBubble, { t: tr(), message: message({ kind: 'member', authorName: 'Dev', content: '成员的' }) }));
    // 两条右侧消息的 row 都带 row-self（row-reverse），成员没有
    expect(user).toContain('ta-bubble-row ta-bubble-row-self');
    expect(lead).toContain('ta-bubble-row ta-bubble-row-self');
    expect(member).toContain('class="ta-bubble-row"');
    expect(member).not.toContain('ta-bubble-row-self');
    // Lead 仍有徽标，用户没有 author 块——同侧但可区分
    expect(lead).toContain('ta-bubble-lead-badge');
    expect(user).not.toContain('ta-bubble-author');
  });

  it('member：左侧 + 小头像 + 角色名 + 角色色边（data-color=快照色）', () => {
    const html = renderToStaticMarkup(
      React.createElement(MessageBubble, { t: tr(), message: message({ kind: 'member', authorName: 'Dev', authorColor: 'green', content: '改完了' }) }),
    );
    expect(html).toContain('class="ta-bubble ta-bubble-member"');
    // M11（D42 展示面④）：作者行改成「头像 + 名字」横排——头像按作者色 token 染色，空 avatar 走自动散列
    expect(html).toContain('class="ta-bubble-author ta-bubble-author-member"');
    expect(html).toContain('class="ta-avatar" data-avatar="cap" data-color="green"');
    expect(html).toContain('data-color="green"');
    expect(html).toContain('Dev');
    expect(html).not.toContain('ta-bubble-lead-badge');
  });

  it('M11：成员气泡的头像优先用名册快照 avatar（mentionLookup 按作者名解析），不再按名字散列', () => {
    const roster = [
      { roleId: 'role-dev', name: 'Dev', description: '', color: 'green', avatar: 'headset', memberStatus: 'idle' as const, model: '' },
    ];
    const html = renderToStaticMarkup(
      React.createElement(MessageBubble, {
        t: tr(),
        message: message({ kind: 'member', authorName: 'Dev', authorColor: 'green', content: '改完了' }),
        mentionLookup: createMentionLookup(roster),
      }),
    );
    expect(html).toContain('data-avatar="headset"');
    expect(html).toContain('style="width:18px;height:18px"');
  });

  it('system：居中灰字（无头像无行结构），正文直出', () => {
    const html = renderToStaticMarkup(React.createElement(MessageBubble, { t: tr(), message: message({ kind: 'system', content: '群聊已开启，共 3 名成员' }) }));
    expect(html).toContain('class="ta-bubble ta-bubble-system"');
    expect(html).toContain('群聊已开启，共 3 名成员');
    expect(html).not.toContain('ta-bubble-row');
    expect(html).not.toContain('ta-bubble-author');
  });

  it('气泡带 data-seq（列表 key 之外的稳定定位）', () => {
    const html = renderToStaticMarkup(React.createElement(MessageBubble, { t: tr(), message: message({ seq: 42, kind: 'user' }) }));
    expect(html).toContain('data-seq="42"');
  });
});

describe('meta 小标（to_role / mentions）', () => {
  it('to_role：「→ @名」小标', () => {
    const html = renderToStaticMarkup(React.createElement(MessageMetaChips, { t: tr(), message: message({ meta: { to_role: 'Dev' } }) }));
    expect(html).toContain('class="ta-meta-to"');
    expect(html).toContain('→ @Dev');
  });

  it('mentions：@小 chip 序列（纯展示）', () => {
    const html = renderToStaticMarkup(React.createElement(MessageMetaChips, { t: tr(), message: message({ meta: { mentions: ['Lead', 'QA'] } }) }));
    expect(html.match(/class="ta-meta-mention"/g)?.length).toBe(2);
    expect(html).toContain('@Lead');
    expect(html).toContain('@QA');
  });

  it('两者并存；无 meta / 空 meta → 不渲染小标行', () => {
    const both = renderToStaticMarkup(React.createElement(MessageMetaChips, { t: tr(), message: message({ meta: { to_role: 'Dev', mentions: ['QA'] } }) }));
    expect(both).toContain('→ @Dev');
    expect(both).toContain('@QA');
    expect(renderToStaticMarkup(React.createElement(MessageMetaChips, { t: tr(), message: message({ meta: null }) }))).toBe('');
    expect(renderToStaticMarkup(React.createElement(MessageMetaChips, { t: tr(), message: message({ meta: {} }) }))).toBe('');
  });

  it('meta 挂在气泡体内（MessageBubble 渲染路径包含小标）', () => {
    const html = renderToStaticMarkup(
      React.createElement(MessageBubble, { t: tr(), message: message({ kind: 'lead', meta: { to_role: 'Dev', mentions: ['QA'] } }) }),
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
    expect(html).toContain('群里还没有对话');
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
    expect(html).toContain('工作中');
    expect(html).toContain('deepseek/glm-5');
  });

  it('英文界面文案', () => {
    const html = renderToStaticMarkup(React.createElement(TeamChatView, { t: tr('en'), sessionId: 'session-1', tracker: fakeTracker({}) }));
    expect(html).toContain('No messages in this group yet');
    expect(html).not.toContain('还没有群消息');
  });

  // M17（D74）：conversation.view 默认被宿主塞进 .scrollBody，列表拿不到有界高度，
  // 内部 scrollTop 赋值无效（表现为「每次都要自己从上往下翻」且成员栏跟着一起滚）。
  // 根节点声明 data-conversation-composer-overlay 后，宿主把 viewArea 换成 fixed-height
  // 裁剪盒（与 TrajectoryView / StatsView 同一个契约），列表才是真正的滚动容器。
  it('根节点声明 data-conversation-composer-overlay（宿主滚动契约）', () => {
    const html = renderToStaticMarkup(
      React.createElement(TeamChatView, { t: tr(), sessionId: 'session-1', tracker: fakeTracker({ messages: [message({ seq: 1 })] }) }),
    );
    expect(html).toContain('class="ta-chat" data-conversation-composer-overlay=""');
  });

  it('M17：老库里的空正文消息不渲染气泡；全部为空时回到空态', () => {
    const html = renderToStaticMarkup(
      React.createElement(TeamChatView, {
        t: tr(),
        sessionId: 'session-1',
        tracker: fakeTracker({
          messages: [
            message({ seq: 1, kind: 'lead', authorName: 'Lead', content: '' }),
            message({ seq: 2, kind: 'lead', authorName: 'Lead', content: '收到' }),
          ],
        }),
      }),
    ).replace(/<style>[\s\S]*?<\/style>/g, '');
    expect(html.match(/class="ta-bubble ta-bubble-lead"/g)?.length).toBe(1);
    expect(html).not.toContain('data-seq="1"');
    expect(html).toContain('data-seq="2"');

    const onlyEmpty = renderToStaticMarkup(
      React.createElement(TeamChatView, {
        t: tr(),
        sessionId: 'session-1',
        tracker: fakeTracker({ messages: [message({ seq: 1, kind: 'lead', authorName: 'Lead', content: '  ' })] }),
      }),
    ).replace(/<style>[\s\S]*?<\/style>/g, '');
    expect(onlyEmpty).toContain('群里还没有对话');
    expect(onlyEmpty).not.toContain('ta-bubble-lead');
  });
});

// ———————————————— M18：长消息折叠 ————————————————

describe('长消息折叠（M18/M20：最多 3 行）', () => {
  const LONG = 'DONE\n\n' + '这是一段很长的实现报告，需要折叠。\n'.repeat(40);

  it('首帧猜测：超过 120 字符或超过 3 行才预渲染切换按钮（最终以真实渲染高度为准）', () => {
    expect(isLikelyLongContent('短消息')).toBe(false);
    expect(isLikelyLongContent('x'.repeat(LIKELY_LONG_CHARS))).toBe(false);
    expect(isLikelyLongContent('x'.repeat(LIKELY_LONG_CHARS + 1))).toBe(true);
    const lines = (n: number): string => Array.from({ length: n }, () => 'x').join('\n');
    expect(isLikelyLongContent(lines(LIKELY_LONG_LINES))).toBe(false);
    expect(isLikelyLongContent(lines(LIKELY_LONG_LINES + 1))).toBe(true);
    // 末尾换行不算多一行（assistant 文本常以 '\n' 收尾）
    expect(isLikelyLongContent(`${lines(LIKELY_LONG_LINES)}\n`)).toBe(false);
  });

  it('长消息：正文夹到 3 行（ta-bubble-clamp + ta-bubble-faded）+「展开全文」按钮', () => {
    const html = renderToStaticMarkup(
      React.createElement(MessageBubble, { t: tr(), message: message({ kind: 'lead', authorName: 'Lead', content: LONG }) }),
    );
    expect(html).toContain('ta-bubble-clamp');
    expect(html).toContain('ta-bubble-faded');
    expect(html).toContain('class="ta-bubble-toggle"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('data-collapsed="true"');
    expect(html).toContain('展开全文');
    expect(html).not.toContain('收起');
  });

  it('短消息：正文同样有夹高类（3 行上限），但没有渐隐、没有切换按钮', () => {
    const html = renderToStaticMarkup(
      React.createElement(MessageBubble, { t: tr(), message: message({ kind: 'member', authorName: 'Dev', authorColor: 'green', content: '改完了' }) }),
    );
    expect(html).toContain('ta-bubble-clamp');
    expect(html).not.toContain('ta-bubble-faded');
    expect(html).not.toContain('ta-bubble-toggle');
    expect(html).not.toContain('展开全文');
  });

  it('system 气泡永不折叠（哪怕正文很长）', () => {
    const html = renderToStaticMarkup(
      React.createElement(MessageBubble, { t: tr(), message: message({ kind: 'system', content: LONG }) }),
    );
    expect(html).toContain('ta-bubble-system');
    expect(html).not.toContain('ta-bubble-clamp');
    expect(html).not.toContain('ta-bubble-toggle');
  });

  it('user 长消息同样折叠（展开按钮继承主色气泡底色，不另造样式）', () => {
    const html = renderToStaticMarkup(
      React.createElement(MessageBubble, { t: tr(), message: message({ kind: 'user', content: LONG }) }),
    );
    expect(html).toContain('ta-bubble-row-self');
    expect(html).toContain('ta-bubble-clamp');
    expect(html).toContain('ta-bubble-toggle');
  });

  it('英文界面：展开/收起走 en 字典', () => {
    const html = renderToStaticMarkup(
      React.createElement(MessageBubble, { t: tr('en'), message: message({ kind: 'lead', authorName: 'Lead', content: LONG }) }),
    );
    expect(html).toContain('Show full message');
  });
});

// ———————————————— 样式护栏（M17/M18/M19，参照 member-bar.test.ts 的 css 字符串断言） ————————————————

describe('群聊样式护栏（M17/M18/M19）', () => {
  const styles = fs.readFileSync(
    path.resolve(import.meta.dirname, '..', '..', 'plugins', 'teamagents', 'src', 'styles.tsx'),
    'utf8',
  );
  const rule = (selector: string): string => {
    const start = styles.indexOf(`${selector}{`);
    expect(start, selector).toBeGreaterThan(-1);
    return styles.slice(start, styles.indexOf('}', start) + 1);
  };

  it('composer overlay 下消息流与成员栏各自让出输入区高度（与会话列不重叠）', () => {
    expect(rule('.ta-chat[data-conversation-composer-overlay] .ta-chat-list')).toContain(
      'padding-bottom:calc(var(--dsh-composer-height, 152px) + 14px)',
    );
    expect(rule('.ta-chat[data-conversation-composer-overlay] .ta-memberbar:not([data-collapsed="true"])')).toContain(
      'padding-bottom:calc(var(--dsh-composer-height, 152px) + 8px)',
    );
  });

  it('长消息折叠：正文最多 3 行（4.5em）+ 真溢出才渐隐 + 切换按钮', () => {
    expect(rule('.ta-bubble-clamp')).toContain('max-height:4.5em');
    expect(rule('.ta-bubble-clamp')).toContain('overflow:hidden');
    expect(rule('.ta-bubble-clamp.ta-bubble-faded')).toContain('mask-image:linear-gradient');
    expect(rule('.ta-bubble-toggle')).toContain('cursor:pointer');
    expect(rule('.ta-bubble-user .ta-bubble-toggle')).toContain('color:var(--dsw-alias-bg-base)');
  });

  it('左右归属：row-self 是右对齐 + row-reverse；右对齐 Lead 气泡尾巴在右下', () => {
    expect(rule('.ta-bubble-row-self')).toContain('align-self:flex-end');
    expect(rule('.ta-bubble-row-self')).toContain('flex-direction:row-reverse');
    expect(rule('.ta-bubble-row-self .ta-bubble-lead')).toContain('border-bottom-right-radius:4px');
  });

  it('M22：角色名/头像与气泡顶部对齐（多行气泡不再贴最后一行）', () => {
    expect(rule('.ta-bubble-row')).toContain('align-items:flex-start');
    expect(rule('.ta-bubble-author')).toContain('padding-top:7px');
    expect(rule('.ta-bubble-author')).not.toContain('padding-bottom');
  });

  it('M23：reset 状态徽标有独立样式钩子（灰虚线）', () => {
    expect(rule('.ta-memberbar-status[data-status="reset"]')).toContain('border-style:dashed');
  });
});

// ———————————————— M5 P1-3：meta chip 不再泄漏内部归一 token ————————————————

describe('meta chip 归一 token 映射（M5 P1-3）', () => {
  it('lead → Lead、all → 所有人（走 locale）；名册名原样；不再出现 @lead/@all', () => {
    const html = renderToStaticMarkup(
      React.createElement(MessageMetaChips, { t: tr(), message: message({ meta: { mentions: ['lead', 'all', 'QA'] } }) }),
    );
    expect(html).toContain('@Lead');
    expect(html).toContain('@所有人');
    expect(html).toContain('@QA');
    expect(html).not.toContain('@lead');
    expect(html).not.toContain('@all');
  });

  it('英文界面：all → All members（locale 走真字典）', () => {
    const html = renderToStaticMarkup(
      React.createElement(MessageMetaChips, { t: tr('en'), message: message({ meta: { mentions: ['lead', 'all'] } }) }),
    );
    expect(html).toContain('@Lead');
    expect(html).toContain('@All members');
    expect(html).not.toContain('@all');
  });
});

// ———————————————— M5 P1-11：正文文件路径链接 ————————————————

describe('正文路径链接（M5 P1-11）', () => {
  it('路径 token 渲染成 ta-md-path 按钮（非 <a>），普通文本与代码块不受影响', () => {
    const html = renderToStaticMarkup(
      React.createElement(MessageContent, {
        content: '看 F:\\mltrunk\\Battle\\Skill.cs:120 与 src/ui/chat-view.tsx 还有 README.md 结束',
        t: tr(),
      }),
    );
    expect(html.match(/class="ta-md-path"/g)?.length).toBe(3);
    expect(html).toContain('<button type="button" class="ta-md-path"');
    expect(html).not.toContain('<a class="ta-md-link"');
    expect(html).toContain('F:\\mltrunk\\Battle\\Skill.cs:120');
    expect(html).toContain('复制路径'); // title = chat.path.copy（locale）
  });

  it('围栏代码块内的路径保持代码原文（不识别成链接）', () => {
    const html = renderToStaticMarkup(
      React.createElement(MessageContent, { content: '示例：\n```ts\nconst p = "src/a.ts";\n```\n结束', t: tr() }),
    );
    expect(html).toContain('ta-md-fence');
    expect(html).not.toContain('ta-md-path');
    expect(html).toContain('src/a.ts');
  });

  it('PathToken 点击 → onCopy(路径原文)（元素树直调，不引入 jsdom）', () => {
    let copied = '';
    const element = PathToken({ path: 'src/ui/chat-view.tsx', t: tr(), onCopy: (path) => { copied = path; } });
    expect(element.type).toBe('button');
    (element.props as { onClick: () => void }).onClick();
    expect(copied).toBe('src/ui/chat-view.tsx');
  });

  it('无 onCopy（孤立渲染）：按钮仍渲染，点击不抛错', () => {
    const element = PathToken({ path: 'src/a.ts' });
    expect((element.props as { onClick: () => void }).onClick).toBeTypeOf('function');
    expect(() => (element.props as { onClick: () => void }).onClick()).not.toThrow();
  });
});

// ———————————————— M5 P1-4：不在底部时不抢滚动 ————————————————

describe('滚动跟随（M5 P1-4 静态渲染面）', () => {
  it('默认（初始贴底）不渲染「有新消息 ↓」按钮', () => {
    const html = renderToStaticMarkup(
      React.createElement(TeamChatView, { t: tr(), sessionId: 'session-1', tracker: fakeTracker({ messages: [message({ seq: 1 })] }) }),
    ).replace(/<style>[\s\S]*?<\/style>/g, ''); // 样式表里有这些类名，断言前剔除
    expect(html).toContain('class="ta-chat-list"');
    expect(html).not.toContain('ta-chat-jump');
    expect(html).not.toContain('有新消息');
  });
});

// ———————————————— M5-1 复审 M7：名册优先的 meta chip 映射 ————————————————

describe('meta chip 名册优先（M7 复审修）', () => {
  it('名册里真有成员叫 all/lead → 按成员名展示，不映射成「所有人」/Lead', () => {
    const roster: MemberBarEntry[] = [
      { roleId: 'role-all', name: 'all', description: '', color: 'blue', memberStatus: 'idle', model: '' },
      { roleId: 'role-lead', name: 'lead', description: '', color: 'green', memberStatus: 'idle', model: '' },
    ];
    const html = renderToStaticMarkup(
      React.createElement(MessageMetaChips, {
        t: tr(),
        message: message({ meta: { mentions: ['all', 'lead'] } }),
        mentionLookup: createMentionLookup(roster),
      }),
    );
    expect(html).toContain('@all');
    expect(html).toContain('@lead');
    expect(html).not.toContain('@所有人');
    expect(html).not.toContain('@Lead');
  });

  it('名册没有叫 all/lead 的成员时仍按归一值映射（组/Lead）', () => {
    const roster: MemberBarEntry[] = [
      { roleId: 'role-dev', name: 'Dev', description: '', color: 'green', memberStatus: 'idle', model: '' },
    ];
    const html = renderToStaticMarkup(
      React.createElement(MessageMetaChips, {
        t: tr(),
        message: message({ meta: { mentions: ['all', 'lead'] } }),
        mentionLookup: createMentionLookup(roster),
      }),
    );
    expect(html).toContain('@所有人');
    expect(html).toContain('@Lead');
  });
});

// ———————————————— M8：产物 chip（meta.artifacts，设计 §19.3 / D34） ————————————————

const ARTIFACT = 'F:\\mltrunk\\.teamagents\\sess-1\\report.md';
const ARTIFACT_2 = 'F:\\mltrunk\\.teamagents\\sess-1\\patch.diff';

describe('meta.artifacts 解析（readMeta 严格口径）', () => {
  function pageWith(meta: unknown): unknown {
    return {
      messages: [{ seq: 1, kind: 'member', authorName: 'Dev', authorColor: 'green', content: '做完了', ts: '2026-12-02T00:00:00.000Z', meta }],
      lastSeq: 1,
    };
  }

  it('合法字符串数组 → meta.artifacts 原样（保序）；与 mentions / to_role 并存', () => {
    const page = parseMessagesPage(pageWith({ mentions: ['Lead'], to_role: 'Lead', artifacts: [ARTIFACT, ARTIFACT_2] }));
    expect(page?.messages[0]?.meta).toEqual({ mentions: ['Lead'], to_role: 'Lead', artifacts: [ARTIFACT, ARTIFACT_2] });
    // 只带 artifacts 也能解析
    expect(parseMessagesPage(pageWith({ artifacts: [ARTIFACT] }))?.messages[0]?.meta).toEqual({ artifacts: [ARTIFACT] });
  });

  it('缺省 → meta 不带 artifacts 键（不是空数组——「没有产物」与「产物为空」不留歧义）', () => {
    const meta = parseMessagesPage(pageWith({ mentions: ['Lead'] }))?.messages[0]?.meta;
    expect(meta).toEqual({ mentions: ['Lead'] });
    expect(Object.hasOwn(meta as object, 'artifacts')).toBe(false);
    expect(parseMessagesPage(pageWith(null))?.messages[0]?.meta).toBeNull();
    expect(parseMessagesPage(pageWith({}))?.messages[0]?.meta).toEqual({});
  });

  it('非法（非数组 / 含非字符串元素 / null）→ 整条消息按契约不符拒绝（与 mentions 同口径）', () => {
    for (const bad of [ARTIFACT, ['ok', 1], [null], { 0: ARTIFACT }, 0, null]) {
      expect(parseMessagesPage(pageWith({ artifacts: bad })), JSON.stringify(bad)).toBeNull();
    }
  });

  it('空数组 → 合法（明确「没有产物」），但气泡不渲染 chip 行、不占位', () => {
    const empty = parseMessagesPage(pageWith({ artifacts: [] }));
    expect(empty?.messages[0]?.meta).toEqual({ artifacts: [] });
    const bubble = renderToStaticMarkup(
      React.createElement(MessageBubble, { t: tr(), message: message({ content: '做完了', meta: { artifacts: [] } }) }),
    );
    expect(bubble).not.toContain('ta-artifacts');
    expect(bubble).not.toContain('ta-artifact-chip');
  });
});

describe('ArtifactChips 渲染（M8）', () => {
  it('每条产物一个 chip：文案是路径末段文件名，title/aria-label 给完整路径 + 「复制产物路径」', () => {
    const html = renderToStaticMarkup(React.createElement(ArtifactChips, { artifacts: [ARTIFACT, ARTIFACT_2], t: tr() }));
    expect(html.match(/class="ta-artifact-chip"/g)?.length).toBe(2);
    expect(html).toContain('>report.md<');
    expect(html).toContain('>patch.diff<');
    expect(html).toContain(`title="复制产物路径：${ARTIFACT}"`);
    expect(html).toContain(`aria-label="复制产物路径：${ARTIFACT}"`);
    expect(html).toContain('role="group"');
    expect(html).toContain('aria-label="产物文件"');
    // 完整路径在 title/aria-label 里（气泡里只显示末段），也挂在 data-* 上便于定位
    expect(html).toContain(`data-artifact-path="${ARTIFACT}"`);
  });

  it('空数组 / 全空串 → 不渲染（返回 null，气泡不占位）', () => {
    expect(renderToStaticMarkup(React.createElement(ArtifactChips, { artifacts: [], t: tr() }))).toBe('');
    expect(renderToStaticMarkup(React.createElement(ArtifactChips, { artifacts: [''], t: tr() }))).toBe('');
  });

  it('重复路径去重保序（Host 已去重，客户端防重复 key）', () => {
    const html = renderToStaticMarkup(React.createElement(ArtifactChips, { artifacts: [ARTIFACT, ARTIFACT, ARTIFACT_2], t: tr() }));
    expect(html.match(/class="ta-artifact-chip"/g)?.length).toBe(2);
  });

  it('点击 chip → onCopy(完整路径)（元素树直调，不引入 jsdom）', () => {
    const copied: string[] = [];
    const element = ArtifactChips({ artifacts: [ARTIFACT], t: tr(), onCopy: (path) => { copied.push(path); } });
    const tree = element as React.ReactElement<{ children?: unknown }>;
    const buttons = (tree.props.children as React.ReactElement<{ onClick: () => void }>[]);
    buttons[0]!.props.onClick();
    expect(copied).toEqual([ARTIFACT]);
  });

  it('无 t（孤立渲染）：chip 仍渲染，title/aria-label 用路径原文；无 onCopy 点击不抛错', () => {
    const html = renderToStaticMarkup(React.createElement(ArtifactChips, { artifacts: [ARTIFACT] }));
    expect(html).toContain('class="ta-artifact-chip"');
    expect(html).toContain(`title="${ARTIFACT}"`);
    const element = ArtifactChips({ artifacts: [ARTIFACT] }) as React.ReactElement<{ children?: unknown }>;
    const buttons = element.props.children as React.ReactElement<{ onClick: () => void }>[];
    expect(() => buttons[0]!.props.onClick()).not.toThrow();
  });

  it('英文界面：group 标签与复制文案走 en 字典', () => {
    const html = renderToStaticMarkup(React.createElement(ArtifactChips, { artifacts: [ARTIFACT], t: tr('en') }));
    expect(html).toContain('aria-label="Artifact files"');
    expect(html).toContain('Copy artifact path:');
  });

  it('artifactFileName：末段文件名；Windows/Unix 分隔符都认；目录尾分隔符剥掉；无分隔符原样', () => {
    expect(artifactFileName('F:\\mltrunk\\.teamagents\\sess-1\\report.md')).toBe('report.md');
    expect(artifactFileName('/tmp/out/report.md')).toBe('report.md');
    expect(artifactFileName('/tmp/out/')).toBe('out');
    expect(artifactFileName('F:\\tmp\\out\\')).toBe('out');
    expect(artifactFileName('report.md')).toBe('report.md');
    expect(artifactFileName('')).toBe('');
  });
});

describe('产物 chip 接入气泡与页签（M8）', () => {
  it('非 system 气泡：meta.artifacts 在气泡体内渲染成 chip（member 气泡也带角色色边）', () => {
    const html = renderToStaticMarkup(
      React.createElement(MessageBubble, {
        t: tr(),
        message: message({ kind: 'member', authorName: 'Dev', authorColor: 'green', content: '产物已落盘', meta: { artifacts: [ARTIFACT] } }),
      }),
    );
    expect(html).toContain('class="ta-bubble ta-bubble-member"');
    expect(html).toContain('ta-artifacts');
    expect(html).toContain('report.md');
    expect(html).toContain('产物已落盘');
  });

  it('无产物 / system 气泡：不渲染 chip 行（system 不参与 meta 渲染）', () => {
    const plain = renderToStaticMarkup(React.createElement(MessageBubble, { t: tr(), message: message({ content: '你好' }) }));
    expect(plain).not.toContain('ta-artifacts');
    const system = renderToStaticMarkup(
      React.createElement(MessageBubble, { t: tr(), message: message({ kind: 'system', content: '群聊已开启', meta: { artifacts: [ARTIFACT] } }) }),
    );
    expect(system).not.toContain('ta-artifacts');
  });

  it('页签接线：快照消息的产物 chip 出现在消息流里（点击回调由 chat-view 注入）', () => {
    const html = renderToStaticMarkup(
      React.createElement(TeamChatView, {
        t: tr(),
        sessionId: 'session-1',
        tracker: fakeTracker({
          messages: [message({ seq: 1, kind: 'member', authorName: 'Dev', authorColor: 'green', content: '完成', meta: { artifacts: [ARTIFACT] } })],
        }),
      }),
    );
    expect(html).toContain('class="ta-artifact-chip"');
    expect(html).toContain('report.md');
    expect(html).toContain(`data-artifact-path="${ARTIFACT}"`);
  });
});

// ———————————————— 气泡时间戳（M25 / D81） ————————————————
//
// 口径：当天只给 HH:mm；跨日给 YYYY-MM-DD HH:mm（24 小时制）；system 不显示；解析失败不渲染。
// 断言用「本地时间构造的 ISO」+ 手动算出的期望串，不依赖机器时区。
function localIso(year: number, monthIndex: number, day: number, hour: number, minute: number): string {
  return new Date(year, monthIndex, day, hour, minute, 0, 0).toISOString();
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

describe('气泡时间戳（M25 / D81）', () => {
  it('当天消息：只显示 HH:mm（不带日期）', () => {
    const now = new Date();
    const ts = localIso(now.getFullYear(), now.getMonth(), now.getDate(), 9, 5);
    const html = renderToStaticMarkup(React.createElement(MessageBubble, { t: tr(), message: message({ kind: 'user', ts }) }));
    expect(html).toContain('class="ta-bubble-time"');
    expect(html).toContain(ts); // 静态渲染保留 dateTime 的驼峰 prop；浏览器 DOM 里 React 会写成 datetime 属性
    expect(html).toContain('>09:05</time>');
    // 可见文本里不带日期（dateTime 属性本身含 ISO 串，不能拿年份判）
    expect(html).not.toMatch(/>\d{4}-\d{2}-\d{2} \d{2}:\d{2}<\/time>/);
  });

  it('跨日消息：显示 YYYY-MM-DD HH:mm（月日补零、24 小时制）', () => {
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    yesterday.setHours(21, 30, 0, 0);
    const ts = yesterday.toISOString();
    const expected = `${yesterday.getFullYear()}-${pad2(yesterday.getMonth() + 1)}-${pad2(yesterday.getDate())} 21:30`;
    const html = renderToStaticMarkup(
      React.createElement(MessageBubble, { t: tr(), message: message({ kind: 'member', authorName: 'Dev', ts }) }),
    );
    expect(html).toContain(`>${expected}</time>`);
  });

  it('三种气泡（user/lead/member）都带时间戳，system 播报不带', () => {
    for (const kind of ['user', 'lead', 'member'] as const) {
      const html = renderToStaticMarkup(React.createElement(MessageBubble, { t: tr(), message: message({ kind }) }));
      expect(html, kind).toContain('class="ta-bubble-time"');
    }
    const system = renderToStaticMarkup(
      React.createElement(MessageBubble, { t: tr(), message: message({ kind: 'system', content: '群聊已开启' }) }),
    );
    expect(system).not.toContain('ta-bubble-time');
  });

  it('时间解析不出来 → 不渲染时间元素（不留空行、不显示假时间）', () => {
    const html = renderToStaticMarkup(
      React.createElement(MessageBubble, { t: tr(), message: message({ kind: 'lead', ts: 'not-a-date' }) }),
    );
    expect(html).not.toContain('ta-bubble-time');
  });

  it('样式护栏：时间戳靠气泡右下角、等宽数字、用户气泡反色弱化', () => {
    const css = fs.readFileSync(new URL('../../plugins/teamagents/src/styles.tsx', import.meta.url), 'utf8');
    expect(css).toMatch(/\.ta-bubble-time\{[^}]*text-align:right/);
    expect(css).toMatch(/\.ta-bubble-time\{[^}]*font-variant-numeric:tabular-nums/);
    expect(css).toMatch(/\.ta-bubble-time\{[^}]*font-size:10px/);
    expect(css).toMatch(/\.ta-bubble-user \.ta-bubble-time\{[^}]*opacity:\.75/);
  });
});

// ———————————————— M28-0：气泡 Markdown 渲染（标题 / 表格 / 列表 / 引用 / 分隔线） ————————————————
//
// 4 条断言对应 flow-dev-plan §18.6 的 chat-render 清单：class 出现且原文标记不泄漏、
// 单元格里行内标记仍渲染、长消息折叠与表格共存、用户气泡反差覆盖存在。

/** 参照 ux/09-bubble-markdown.png 右侧那段回报（标题 + 表格 + 引用 + 列表 + 分隔线 + 行内代码） */
const MARKDOWN_EXTENDED = [
  '返修完成，门禁全绿。以下是逐条回报。',
  '## 状态',
  '**DONE_WITH_CONCERNS**（F1–F8 全部修完）',
  '## 已完成（finding → 改法 → 证据）',
  '| 编号 | 改法 | 证据 |',
  '|:--|:--|:--|',
  '| F1 | 新增 `rebuildRequestActive` | 7 组状态 × 在飞与否 |',
  '| F2 | 修 `applyRebuildButtonState()` | W13 静态锁四条断言 |',
  '> 唯一保留项：页面行为未做真实浏览器点验——建议收口前人工点一次。',
  '- `npm run build` 0',
  '- `npm test` 1245 tests / 1244 pass',
  '---',
  '结论：可按此收口。',
].join('\n');

describe('M28-0 气泡 Markdown 扩展（MessageContent）', () => {
  it('1. 标题/表格/列表/引用/分隔线各出对应 class，正文不再泄漏字面标记', () => {
    const html = renderToStaticMarkup(React.createElement(MessageContent, { content: MARKDOWN_EXTENDED, t: tr() }));
    // 标题：role=heading + aria-level + data-level（§18.5 的渲染映射）
    expect(html).toContain('class="ta-md-h" data-level="2" role="heading" aria-level="2"');
    expect(html.match(/class="ta-md-h"/g)?.length).toBe(2);
    // 表格：外层滚动容器 + 表头/单元格 class
    expect(html).toContain('class="ta-md-table-wrap"');
    expect(html).toContain('<table class="ta-md-table">');
    expect(html.match(/class="ta-md-th"/g)?.length).toBe(3);
    expect(html.match(/class="ta-md-td"/g)?.length).toBe(6);
    // 对齐来自分隔行：验收样张原样 `|:--|:--|:--|` → 3 列全左对齐（复审 P1 的钉子）
    expect(html.match(/class="ta-md-th" style="text-align:left"/g)?.length).toBe(3);
    // 列表 / 引用 / 分隔线
    expect(html).toContain('<ul class="ta-md-ul">');
    expect(html.match(/class="ta-md-li"/g)?.length).toBe(2);
    expect(html).toContain('<blockquote class="ta-md-quote">');
    expect(html).toContain('<hr class="ta-md-hr"/>');
    // 原始标记不再出现在正文里
    expect(html).not.toContain('## 状态');
    expect(html).not.toContain('|:--|:--|:--|');
    expect(html).not.toContain('| 编号 | 改法 | 证据 |');
    expect(html).not.toContain('- `npm run build`');
    expect(html).not.toContain('> 唯一保留项');
    // 内容本身仍在
    expect(html).toContain('状态');
    expect(html).toContain('W13 静态锁四条断言');
    expect(html).toContain('可按此收口');
  });

  it('2. 表格单元格里的行内 `**bold**` / `code` 正常渲染；非 http(s) 链接仍被白名单拒绝', () => {
    const content = [
      '| 项 | 改法 |',
      '| --- | --- |',
      '| **F1** | 新增 `rebuildRequestActive`（`web/console.js:955`） |',
      '| 链接 | [危险](javascript:alert(1)) |',
    ].join('\n');
    const html = renderToStaticMarkup(React.createElement(MessageContent, { content, t: tr() }));
    expect(html).toContain('<td class="ta-md-td" style="text-align:left"><strong>F1</strong></td>');
    expect(html).toContain('<code class="ta-md-code">rebuildRequestActive</code>');
    expect(html).toContain('<code class="ta-md-code">web/console.js:955</code>');
    // 表格里的链接同样过 http(s) 白名单：拒绝的整段降级为纯文本
    expect(html).toContain('javascript:alert(1)');
    expect(html).not.toContain('<a ');
  });

  it('3. 长消息折叠：含大表格时仍渲染折叠按钮，展开前 DOM 里已含完整表格（只是 CSS 夹高）', () => {
    const rows = Array.from({ length: 12 }, (_unused, index) => `| F${index + 1} | 证据 ${index + 1} |`);
    const content = ['| 项 | 证据 |', '| --- | --- |', ...rows, '', '表格之后的说明。'].join('\n');
    const html = renderToStaticMarkup(
      React.createElement(MessageBubble, { t: tr(), message: message({ kind: 'member', authorName: 'Dev', content }) }),
    );
    expect(html).toContain('class="ta-bubble-toggle"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('data-collapsed="true"');
    expect(html).toMatch(/class="ta-bubble-body ta-bubble-clamp/);
    // 折叠只是 max-height 夹高：12 行 × 2 列全部在 DOM 里，展开后完整可见
    expect(html.match(/class="ta-md-td"/g)?.length).toBe(24);
    expect(html).toContain('证据 12');
    expect(html).toContain('表格之后的说明。');
  });

  it('4. 用户气泡里的表格/行内代码走 ta-bubble-user 反色覆盖（可读性规则存在）', () => {
    const content = ['| 项 | 值 |', '| --- | --- |', '| 门禁 | `npm run typecheck` 通过 |'].join('\n');
    const html = renderToStaticMarkup(
      React.createElement(MessageBubble, { t: tr(), message: message({ kind: 'user', content }) }),
    );
    expect(html).toContain('class="ta-bubble ta-bubble-user"');
    expect(html).toContain('class="ta-md-table-wrap"');
    expect(html).toContain('class="ta-md-th"');
    expect(html).toContain('<code class="ta-md-code">npm run typecheck</code>');
    // 反色覆盖：用户气泡是主色填充，表头/单元格/行内代码都改到底色系 token
    const css = fs.readFileSync(new URL('../../plugins/teamagents/src/styles.tsx', import.meta.url), 'utf8');
    expect(css).toMatch(/\.ta-bubble-user \.ta-md-th\{[^}]*color:var\(--dsw-alias-bg-base\)/);
    expect(css).toMatch(/\.ta-bubble-user \.ta-md-td\{[^}]*color:var\(--dsw-alias-bg-base\)/);
    expect(css).toMatch(/\.ta-bubble-user \.ta-md-code\{[^}]*var\(--dsw-alias-bg-base\)/);
    // 表格横向滚动容器不撑宽气泡（§35.5）
    expect(css).toMatch(/\.ta-md-table-wrap\{[^}]*max-width:100%[^}]*min-width:0/);
    expect(css).toMatch(/\.ta-md-table-wrap\{[^}]*overflow-x:auto/);
  });

  // 补充覆盖（不属于 §18.6 的 4 条编号，但同样是 M28-0 新增的渲染分支）：
  // 有序列表、第 2 层嵌套列表、行内 em/del。缺了会静默退化成纯文本，所以钉住。
  it('补充：有序列表 / 嵌套第 2 层 / 行内 em 与 del 的元素与 class', () => {
    const ordered = renderToStaticMarkup(React.createElement(MessageContent, { content: '1. 甲\n2. 乙' }));
    expect(ordered).toContain('<ol class="ta-md-ol">');
    expect(ordered.match(/class="ta-md-li"/g)?.length).toBe(2);
    // 第 2 层用同一标签再包一层（2 空格缩进）
    const nested = renderToStaticMarkup(React.createElement(MessageContent, { content: '- 甲\n  - 甲一' }));
    expect(nested.match(/class="ta-md-ul"/g)?.length).toBe(2);
    expect(nested).toContain('<li class="ta-md-li">甲一</li>');
    // 行内 *em* / ~~del~~
    const inline = renderToStaticMarkup(
      React.createElement(MessageContent, { content: '结论：*可按此收口*，~~旧口径作废~~。' }),
    );
    expect(inline).toContain('<em class="ta-md-em">可按此收口</em>');
    expect(inline).toContain('<del class="ta-md-del">旧口径作废</del>');
  });
});

// ———————————————— M28-6：房间顶部节点执行状态条接线（§9.9） ————————————————
//
// 3 条关键断言（§13「chat-render（改）」行）：状态条在消息流上方；没有 pipeline 组件；
// 普通房间不渲染状态条。样式表里有同名类名，断言前统一剔除 `<style>`。

/** 流程房间的最小快照（§6.4；够状态条渲染「执行中」即可） */
function flowSnapshot(): RoomTrackerSnapshot['flow'] {
  return {
    kind: 'flow',
    groupName: '标准开发循环',
    graphOk: true,
    graphError: null,
    nodeId: 'n2',
    nodeTitle: '代码开发',
    nodeIndex: 2,
    nodeCount: 3,
    nodeStatus: 'running',
    nodeStartedAt: '2026-12-10T00:00:00.000Z',
    startedAt: '2026-12-10T00:00:00.000Z',
    endedAt: null,
    endReason: null,
    nodePrompt: '',
    roles: [{ roleId: 'r1', name: '代码开发', keepSession: true, memberStatus: 'running' }],
    branches: [],
    outputs: [],
    nodeOrder: [
      { id: 'n1', title: '方案细化' },
      { id: 'n2', title: '代码开发' },
      { id: 'n3', title: '结束' },
    ],
    visitCounts: { n1: 1, n2: 1 },
    loopCount: 0,
    pending: false,
    task: '实现 M28-6',
  };
}

/** 去掉 <style> 后的页签 HTML（样式表里有 ta-flow-* / ta-chat-* 类名，会污染结构断言） */
function chatHtml(snapshot: Partial<RoomTrackerSnapshot> = {}): string {
  return renderToStaticMarkup(
    React.createElement(TeamChatView, { t: tr(), sessionId: 'session-1', tracker: fakeTracker(snapshot) }),
  ).replace(/<style>[\s\S]*?<\/style>/g, '');
}

describe('M28-6 顶部节点执行状态条接线', () => {
  it('流程房间：状态条渲染在消息流上方（.ta-chat-main 顶部，错误横幅之前）', () => {
    const html = chatHtml({
      flow: flowSnapshot(),
      failureCount: 3,
      lastError: TRIPLE_ERROR,
      messages: [message({ seq: 1, kind: 'user' })],
    });
    expect(html).toContain('class="ta-flow-bar"');
    expect(html).toContain('标准开发循环');
    expect(html).toContain('第 2/3 步 · 代码开发');
    expect(html).toContain('执行中');
    // 位置：状态条 → 错误横幅 → 消息流
    const bar = html.indexOf('ta-flow-bar');
    expect(bar).toBeGreaterThan(-1);
    expect(bar).toBeLessThan(html.indexOf('ta-chat-error'));
    expect(bar).toBeLessThan(html.indexOf('ta-chat-stream'));
    expect(bar).toBeLessThan(html.indexOf('class="ta-bubble ta-bubble-user"'));
  });

  it('普通任务组房间：不渲染状态条（不留空占位）', () => {
    const html = chatHtml({ messages: [message({ seq: 1, kind: 'user' })] });
    expect(html).not.toContain('ta-flow-bar');
    expect(html).not.toContain('ta-flow-folded');
    expect(html).not.toContain('标准开发循环');
    // 消息流照常
    expect(html).toContain('class="ta-chat-stream"');
  });

  it('坏图房间：红色 unavailable 条，无轨道无按钮', () => {
    const flow = { ...flowSnapshot(), graphOk: false, graphError: '快照缺失' } as RoomTrackerSnapshot['flow'];
    const html = chatHtml({ flow });
    expect(html).toContain('data-status="unavailable"');
    expect(html).toContain('流程不可用：快照缺失');
    expect(html).not.toContain('ta-flow-bar-track');
    expect(html).not.toContain('>结束流程<');
  });

  it('没有 pipeline 组件（PipelineBar / PipelineBadge 零出现）', () => {
    const html = chatHtml({ flow: flowSnapshot(), messages: [message({ seq: 1 })] });
    expect(html).not.toContain('ta-pipeline');
    // 组件出口也没有（导出名零出现）
    expect('PipelineBar' in chatView).toBe(false);
    expect('PipelineBadge' in chatView).toBe(false);
    // 源码里不再 import / 渲染它们（防止靠改名把断言糊过去）
    const source = fs.readFileSync(new URL('../../plugins/teamagents/src/ui/chat-view.tsx', import.meta.url), 'utf8');
    expect(source).not.toContain('PipelineBar');
    expect(source).not.toContain('PipelineBadge');
    expect(source).not.toContain('pipeline');
  });
});

