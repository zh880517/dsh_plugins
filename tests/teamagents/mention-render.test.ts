// 消息 @高亮与成员卡片（M4-2，mention-view.tsx + chat-view.tsx）：renderToStaticMarkup + 真字典。
// 覆盖：名册名/所有人/Lead 三类 token 高亮；非名册 @ 原样；围栏代码块 / 行内代码内不解析；
// chip 点击元素树直调（MentionChip 无 hook）；成员卡片内容（名字/状态/描述/模型）与 @Lead 卡片；
// 群聊页签接线（TeamChatView 静态渲染里正文出 chip）。
import fs from 'node:fs';
import path from 'node:path';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import { TEXTS, interpolate, type Translate } from '../../plugins/teamagents/src/ui/i18n.js';
import { MessageBubble, MessageContent, TeamChatView } from '../../plugins/teamagents/src/ui/chat-view.js';
import { createMentionLookup, type MentionTarget } from '../../plugins/teamagents/src/ui/mention-logic.js';
import { MemberCardDialog, MentionChip } from '../../plugins/teamagents/src/ui/mention-view.js';
import type { MemberBarEntry, RoomMessage } from '../../plugins/teamagents/src/ui/room-logic.js';
import type { RoomTracker, RoomTrackerSnapshot } from '../../plugins/teamagents/src/ui/room-store.js';

function tr(locale: 'zh' | 'en' = 'zh'): Translate {
  return (key, params) => interpolate(TEXTS[locale][key] ?? key, params);
}

function entry(overrides: Partial<MemberBarEntry> = {}): MemberBarEntry {
  return {
    roleId: 'role-dev',
    name: 'Dev',
    description: '改代码',
    color: 'green',
    memberStatus: 'running',
    model: 'deepseek/glm-5',
    ...overrides,
  };
}

const roster: MemberBarEntry[] = [entry(), entry({ roleId: 'role-qa', name: 'QA', color: 'blue', memberStatus: 'idle', model: '' })];
const lookup = createMentionLookup(roster);

function message(overrides: Partial<RoomMessage> = {}): RoomMessage {
  return {
    seq: 1,
    kind: 'lead',
    authorName: 'Lead',
    authorColor: null,
    content: '开工',
    ts: '2026-12-02T00:00:00.000Z',
    meta: null,
    ...overrides,
  };
}

function fakeTracker(snapshot: Partial<RoomTrackerSnapshot>): RoomTracker {
  const full: RoomTrackerSnapshot = {
    sessionId: 'session-1',
    enabled: true,
    teamName: '评审组',
    memberCount: roster.length,
    roster,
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

/** 成员/Lead 目标（卡片直测用） */
function memberTarget(name: string): MentionTarget {
  const entryOf = roster.find((item) => item.name === name);
  if (entryOf === undefined) throw new Error(`no roster entry ${name}`);
  return { kind: 'member', entry: entryOf };
}

/** 静态渲染 → 去 <style> 的标记（类名断言不能被样式表文本命中） */
function markup(element: React.ReactElement): string {
  return renderToStaticMarkup(element).replace(/<style>[\s\S]*?<\/style>/g, '');
}

describe('消息正文 @高亮（MessageContent）', () => {
  it('名册名 / 所有人 / Lead 三类 token 渲染成 ta-md-mention（名册/Lead 带 data-kind；成员 chip 带 roleId）', () => {
    const html = markup(
      React.createElement(MessageContent, {
        content: '@Dev 请看 @所有人 与 @Lead',
        mentionLookup: lookup,
        onMentionOpen: () => undefined,
      }),
    );
    expect(html.match(/class="ta-md-mention/g)?.length).toBe(3);
    expect(html).toContain('data-kind="member"');
    expect(html).toContain('data-kind="all"');
    expect(html).toContain('data-kind="lead"');
    expect(html).toContain('>@Dev<');
    expect(html).toContain('>@所有人<');
    expect(html).toContain('>@Lead<');
    // 成员 chip 是 button（可点开名片）并带 roleId；组 chip 不是 button
    expect(html).toContain('data-role-id="role-dev"');
    expect(html).toContain('<button type="button" class="ta-md-mention ta-md-mention-action" data-kind="member" data-role-id="role-dev">');
  });

  it('非名册 @ 原样文本（不高亮、不吞字符）', () => {
    const html = markup(React.createElement(MessageContent, { content: '@nobody 你好', mentionLookup: lookup }));
    expect(html).not.toContain('ta-md-mention');
    expect(html).toContain('@nobody 你好');
  });

  it('围栏代码块内不解析 @（等宽块保持原文）', () => {
    const html = markup(
      React.createElement(MessageContent, { content: '示例：\n```ts\nconst a = "@Dev";\n```\n结束', mentionLookup: lookup }),
    );
    expect(html).toContain('ta-md-fence');
    expect(html).not.toContain('ta-md-mention');
    expect(html).toContain('@Dev');
  });

  it('行内代码内不解析 @（代码段优先于 @高亮）', () => {
    const html = markup(React.createElement(MessageContent, { content: '用 `@Dev` 表示提及', mentionLookup: lookup }));
    expect(html).toContain('<code class="ta-md-code">@Dev</code>');
    expect(html).not.toContain('ta-md-mention');
  });

  it('无 @解析器（孤立调用/静态渲染）→ 纯文本（不产 chip）', () => {
    const html = markup(React.createElement(MessageContent, { content: '@Dev 你好' }));
    expect(html).not.toContain('ta-md-mention');
    expect(html).toContain('@Dev 你好');
  });

  it('既有 meta 小标不受影响（MessageBubble 仍渲染 to_role / mentions chip）', () => {
    const html = markup(
      React.createElement(MessageBubble, { t: tr(), message: message({ meta: { to_role: 'Dev', mentions: ['QA'] } }), mentionLookup: lookup }),
    );
    expect(html).toContain('→ @Dev');
    expect(html).toContain('@QA');
    expect(html).toContain('ta-meta-mention');
  });

  it('粗体/强调符内的 @ 不高亮（与 Host 路由同边界）；链接文本同样不扫', () => {
    // Host parseMentions 对**原始文本**切段并要求 token 以 ASCII `@` 开头：`**@Dev**` 的 token
    // 是 `**@Dev**` → 不路由、不投递。展示必须与路由同边界，否则给出「可点即会被投递」的假暗示。
    const bold = markup(
      React.createElement(MessageContent, { content: '**@Dev** 请看一下', mentionLookup: lookup, onMentionOpen: () => undefined }),
    );
    expect(bold).toContain('<strong>@Dev</strong>');
    expect(bold).not.toContain('ta-md-mention');

    const linked = markup(
      React.createElement(MessageContent, { content: '[@Dev](https://example.com) 看这里', mentionLookup: lookup }),
    );
    expect(linked).toContain('ta-md-link');
    expect(linked).not.toContain('ta-md-mention');
  });
});

describe('@chip 点击（元素树直调）', () => {
  it('成员 chip 是 button；点击调 onOpen(target, 原文 token)', () => {
    const onOpen = vi.fn();
    const element = MentionChip({ text: '@Dev', target: memberTarget('Dev'), onOpen });
    expect(element.type).toBe('button');
    (element.props as { onClick: (event: { stopPropagation: () => void }) => void }).onClick({ stopPropagation: () => undefined });
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen.mock.calls[0]![1]).toBe('@Dev');
    expect((onOpen.mock.calls[0]![0] as MentionTarget).kind).toBe('member');
  });

  it('所有人 chip 不是 button（组提及无单人卡片）；无 onOpen 时成员 chip 退化为 span', () => {
    const all = MentionChip({ text: '@所有人', target: { kind: 'all' }, onOpen: vi.fn() });
    expect(all.type).toBe('span');
    const readOnly = MentionChip({ text: '@Dev', target: memberTarget('Dev') });
    expect(readOnly.type).toBe('span');
  });

  it('P2：@所有人 不再有可点观感（静态标签样式：无下划线/指针，中性色）', () => {
    const styles = fs.readFileSync(
      path.resolve(import.meta.dirname, '..', '..', 'plugins', 'teamagents', 'src', 'styles.tsx'),
      'utf8',
    );
    const start = styles.indexOf('.ta-md-mention[data-kind="all"]{');
    expect(start).toBeGreaterThan(-1);
    const rule = styles.slice(start, styles.indexOf('}', start) + 1);
    expect(rule).toContain('cursor:default');
    expect(rule).toContain('text-decoration:none');
    expect(rule).toContain('label-secondary'); // 中性色，不与可点 chip 的品牌色一致
  });
});

describe('成员卡片（MemberCardDialog）', () => {
  it('成员卡：角色头像 + 角色名 + 状态徽标 + 身份描述 + 模型徽标', () => {
    const html = markup(
      React.createElement(MemberCardDialog, { t: tr(), target: memberTarget('Dev'), messages: [], onClose: () => undefined }),
    );
    expect(html).toContain('ta-membercard');
    // M11（D42 展示面⑤）：名字前是 22px 角色头像（快照没有 avatar 时按名字散列：Dev → panda）
    expect(html).toContain('class="ta-avatar" data-avatar="cap" data-color="green" style="width:22px;height:22px"');
    expect(html).toContain('>Dev<');
    expect(html).toContain('data-status="running"');
    expect(html).toContain('工作中');
    expect(html).toContain('改代码');
    expect(html).toContain('deepseek/glm-5');
    expect(html).toContain('关闭');
  });

  it('M11：成员卡用快照里的显式头像；@Lead 卡不是角色、没有头像（仍是 Lead 徽标）', () => {
    const withAvatar: MemberBarEntry = { ...roster[0]!, avatar: 'short' };
    const html = markup(
      React.createElement(MemberCardDialog, { t: tr(), target: { kind: 'member', entry: withAvatar }, messages: [], onClose: () => undefined }),
    );
    expect(html).toContain('data-avatar="short"');
    const lead = markup(
      React.createElement(MemberCardDialog, { t: tr(), target: { kind: 'lead' }, messages: [], onClose: () => undefined }),
    );
    expect(lead).toContain('ta-memberbar-lead-badge');
    expect(lead).not.toContain('class="ta-avatar"');
  });

  it('模型跟随 Lead 的成员：模型徽标走「跟随 Lead」文案', () => {
    const html = markup(
      React.createElement(MemberCardDialog, { t: tr(), target: memberTarget('QA'), messages: [], onClose: () => undefined }),
    );
    expect(html).toContain('跟随 Lead');
    expect(html).toContain('data-status="idle"');
  });

  it('@Lead 卡：Lead 标识 + 会话运行态徽标 + Lead 身份描述（无模型徽标）', () => {
    const useSession = (selector: (state: unknown) => unknown): unknown => selector({ running: true });
    const html = markup(
      React.createElement(MemberCardDialog, {
        t: tr(),
        target: { kind: 'lead' },
        useSession,
        messages: [],
        onClose: () => undefined,
      }),
    );
    expect(html).toContain('ta-memberbar-lead-badge');
    expect(html).toContain('data-status="running"');
    expect(html).toContain('本会话的主 Agent');
    expect(html).not.toContain('ta-membercard-model');
  });

  it('所有人目标 → null（不开卡片）', () => {
    // P1-8 起 MemberCardDialog 内含 hook：必须走渲染器（不能直调函数体）
    const html = renderToStaticMarkup(
      React.createElement(MemberCardDialog, { t: tr(), target: { kind: 'all' }, messages: [], onClose: () => undefined }),
    );
    expect(html).toBe('');
  });

  it('v1.14：成员卡 ended 一律「已结束」（旧快照的 lifecycle 字段被忽略）', () => {
    const taskMember: MemberBarEntry = {
      roleId: 'role-one',
      name: 'OneShot',
      description: '一次性跑批',
      color: 'amber',
      memberStatus: 'ended',
      model: '',
      lifecycle: 'task',
    } as never;
    const html = markup(
      React.createElement(MemberCardDialog, { t: tr(), target: { kind: 'member', entry: taskMember }, messages: [], onClose: () => undefined }),
    );
    expect(html).toContain('data-status="ended"');
    expect(html).toContain('已结束');
    expect(html).not.toContain('已退场');
    // 旧快照带 resident 也一样
    const residentEnded: MemberBarEntry = { ...taskMember, roleId: 'role-res', name: 'Reviewer', lifecycle: 'resident' } as never;
    const residentHtml = markup(
      React.createElement(MemberCardDialog, { t: tr(), target: { kind: 'member', entry: residentEnded }, messages: [], onClose: () => undefined }),
    );
    expect(residentHtml).toContain('已结束');
    expect(residentHtml).not.toContain('已退场');
  });
});

describe('群聊页签接线（TeamChatView 静态渲染）', () => {
  it('正文里的 @token 出 chip（roster 构建解析器）；无 roster 时不留 chip', () => {
    const withRoster = markup(
      React.createElement(TeamChatView, {
        t: tr(),
        sessionId: 'session-1',
        tracker: fakeTracker({ messages: [message({ seq: 1, kind: 'user', content: '@Dev 请看一下', meta: { mentions: ['Dev'] } })] }),
      }),
    );
    expect(withRoster).toContain('ta-md-mention');
    expect(withRoster).toContain('data-role-id="role-dev"');

    const emptyRoster = markup(
      React.createElement(TeamChatView, {
        t: tr(),
        sessionId: 'session-1',
        tracker: fakeTracker({ roster: [], messages: [message({ seq: 1, kind: 'user', content: '@Dev 请看一下' })] }),
      }),
    );
    expect(emptyRoster).not.toContain('ta-md-mention');
    expect(emptyRoster).toContain('@Dev 请看一下');
  });
});
