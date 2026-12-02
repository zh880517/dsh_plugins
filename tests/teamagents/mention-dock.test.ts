// @按钮与成员选择浮层（M4-2，mention-dock.tsx + mention-dock-logic.ts）：
// renderToStaticMarkup + 真字典做结构回归；纯视图 MentionDockView 做「元素树直调」的行为断言
// （视图无 hook，可直接调用取元素树，再调用按钮/复选框的 onClick/onChange——不引入 jsdom）；
// 容器状态机（mention-dock-logic）直测：打开复位/复选保序/确认成功关闭清空/失败保持打开保留选中。
// 覆盖：@按钮形态与 aria；浮层复选（复选/取消调 onToggle）/快捷项所有人/Lead/确认禁用态/预览序列；
// 插入失败提示；英文文案；遮罩/取消关闭。
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import { TEXTS, interpolate, type Translate } from '../../plugins/teamagents/src/ui/i18n.js';
import { MentionDockView } from '../../plugins/teamagents/src/ui/mention-dock.js';
import {
  CLOSED_MENTION_DOCK,
  closeMentionDock,
  confirmMentionDock,
  mentionPreviewText,
  mentionPreviewTokens,
  openMentionDock,
  openMentionDockWithRefresh,
  toggleMentionToken,
} from '../../plugins/teamagents/src/ui/mention-dock-logic.js';
import { mentionSequence } from '../../plugins/teamagents/src/ui/mention-insert.js';
import type { MemberBarEntry } from '../../plugins/teamagents/src/ui/room-logic.js';

function tr(locale: 'zh' | 'en' = 'zh'): Translate {
  return (key, params) => interpolate(TEXTS[locale][key] ?? key, params);
}

function entry(overrides: Partial<MemberBarEntry> = {}): MemberBarEntry {
  return {
    roleId: 'role-a',
    name: 'Dev',
    description: '改代码',
    color: 'green',
    memberStatus: 'running',
    model: '',
    ...overrides,
  };
}

type ViewProps = Parameters<typeof MentionDockView>[0];

/** 静态渲染 → 去 <style> 的标记（类名断言不能被样式表文本命中） */
function markup(props: ViewProps): string {
  return renderToStaticMarkup(React.createElement(MentionDockView, props)).replace(/<style>[\s\S]*?<\/style>/g, '');
}

function viewProps(overrides: Partial<ViewProps> = {}): ViewProps {
  return {
    t: tr(),
    roster: [entry({ roleId: 'role-a', name: 'Dev' }), entry({ roleId: 'role-b', name: 'QA', color: 'blue', memberStatus: 'idle' })],
    selected: [],
    open: false,
    insertFailed: false,
    onOpen: () => undefined,
    onToggle: () => undefined,
    onConfirm: () => undefined,
    onClose: () => undefined,
    ...overrides,
  };
}

/** 遍历元素树（只递归 props.children，不执行组件——MentionDockView 无 hook，直接调用安全） */
function collect(element: unknown, out: React.ReactElement[] = []): React.ReactElement[] {
  if (element === null || element === undefined || typeof element === 'boolean') return out;
  if (Array.isArray(element)) {
    for (const child of element) collect(child, out);
    return out;
  }
  if (typeof element !== 'object') return out;
  const node = element as React.ReactElement;
  out.push(node);
  collect((node.props as { children?: unknown }).children, out);
  return out;
}

function byClass(elements: readonly React.ReactElement[], className: string): React.ReactElement[] {
  return elements.filter((element) => {
    const value = (element.props as { className?: unknown }).className;
    return typeof value === 'string' && value.split(/\s+/).includes(className);
  });
}

describe('@按钮（composer.dock 条目）', () => {
  it('收起态：只有 @ 按钮（aria-haspopup/aria-expanded/title），无浮层', () => {
    const html = markup(viewProps());
    expect(html).toContain('class="ta-composer-dock"');
    expect(html).toContain('ta-composer-mention');
    expect(html).toContain('aria-haspopup="dialog"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('提及成员');
    expect(html).not.toContain('ta-composer-picker');
  });

  it('P1-8：展开态触发按钮不再 disabled（禁用会让焦点关闭后无处可回），aria-expanded=true', () => {
    const html = markup(viewProps({ open: true }));
    const start = html.indexOf('ta-composer-mention');
    const trigger = html.slice(html.lastIndexOf('<button', start), html.indexOf('>', start) + 1);
    expect(trigger).toContain('aria-expanded="true"');
    expect(trigger).not.toContain('disabled');
  });

  it('展开态：标题/说明 + 快捷项（全体成员（不含 Lead）、Lead）+ 名册复选（头像/名字/状态徽标）+ 取消/插入', () => {
    const html = markup(viewProps({ open: true }));
    expect(html).toContain('ta-composer-picker');
    expect(html).toContain('勾选成员');
    // M5 P1-1：措辞改为「全体成员（不含 Lead）」（语义诚实：@所有人 不投给 Lead）
    expect(html).toContain('全体成员（不含 Lead）');
    expect(html).toContain('Lead');
    expect(html).toContain('ta-composer-picker-member');
    expect(html).toContain('>Dev<');
    expect(html).toContain('>QA<');
    expect(html).toContain('data-status="running"');
    expect(html).toContain('执行任务中');
    expect(html).toContain('插入');
    // 空选中：确认按钮禁用
    expect(html).toMatch(/<button type="button" class="ta-btn ta-btn-primary" disabled=""/);
  });

  it('选中集反映到控件：成员 checkbox checked、快捷 chip aria-pressed=true；预览按选中顺序并展开 @所有人', () => {
    const html = markup(viewProps({ open: true, selected: ['所有人', 'Dev'] }));
    // 所有人 chip 已按下（按新措辞定位）
    const allLabel = '全体成员（不含 Lead）';
    const allChip = html.slice(html.indexOf(`>${allLabel}<`) - 300, html.indexOf(`>${allLabel}<`));
    expect(allChip).toContain('aria-pressed="true"');
    // Dev 的 checkbox 选中（M11 起行首是头像，按行起点切片——不能再按名字前固定字符数回退）
    const devAt = html.indexOf('>Dev<');
    const devRow = html.lastIndexOf('class="ta-composer-picker-member"', devAt);
    const devSegment = html.slice(devRow, devAt);
    expect(devSegment).toContain('checked=""');
    // M11（D42 展示面⑥）：成员选项行前是 18px 角色头像（按角色色 token 染色）
    expect(devSegment).toContain('class="ta-avatar"');
    expect(devSegment).toContain('style="width:18px;height:18px"');
    // 预览按点击序（所有人先、Dev 后）；组提及展开成员数（M5 P1-1）
    expect(html).toContain('将插入：@所有人（2 名成员，不含 Lead） @Dev');
  });

  it('空名册：快捷项仍可用 + 「名册读取中」提示', () => {
    const html = markup(viewProps({ open: true, roster: [] }));
    expect(html).toContain('名册读取中');
    expect(html).toContain('全体成员（不含 Lead）');
    expect(html).not.toContain('ta-composer-picker-member');
  });

  it('M8：与成员栏同口径——名册里的一次性任务成员（ended + task）显示「已退场」', () => {
    const html = markup(
      viewProps({
        open: true,
        roster: [
          entry({ roleId: 'role-one', name: 'OneShot', memberStatus: 'ended', lifecycle: 'task' }),
          entry({ roleId: 'role-res', name: 'Reviewer', memberStatus: 'ended', lifecycle: 'resident' }),
        ],
      }),
    );
    expect(html).toContain('已退场');
    expect(html).toContain('已结束');
    // 逐段核对：只有 task 行是「已退场」
    const segments = html.split('ta-composer-picker-member');
    const taskSegment = segments.find((segment) => segment.includes('>OneShot<'));
    const residentSegment = segments.find((segment) => segment.includes('>Reviewer<'));
    expect(taskSegment).toContain('已退场');
    expect(taskSegment).not.toContain('已结束');
    expect(residentSegment).toContain('已结束');
    expect(residentSegment).not.toContain('已退场');
  });

  it('插入失败：浮层内错误提示（role=alert）', () => {
    const html = markup(viewProps({ open: true, insertFailed: true }));
    expect(html).toContain('ta-composer-picker-error');
    expect(html).toContain('插入失败');
    expect(html).toContain('role="alert"');
  });

  it('英文界面文案（locale 走真字典）', () => {
    const html = markup(viewProps({ t: tr('en'), open: true }));
    expect(html).toContain('Mention members');
    expect(html).toContain('All members (excl. Lead)');
    expect(html).toContain('Insert');
    expect(html).not.toContain('勾选成员');
  });
});

describe('@按钮交互接线（元素树直调）', () => {
  it('点 @ 按钮 → onOpen；取消/遮罩 → onClose', () => {
    const onOpen = vi.fn();
    const onClose = vi.fn();
    const tree = MentionDockView(viewProps({ onOpen, onClose }));
    const elements = collect(tree);
    const button = byClass(elements, 'ta-composer-mention')[0]!;
    (button.props as { onClick: () => void }).onClick();
    expect(onOpen).toHaveBeenCalledTimes(1);
    // 收起态没有浮层：不存在遮罩
    expect(byClass(elements, 'ta-dialog-mask').length).toBe(0);

    const openTree = collect(MentionDockView(viewProps({ open: true, onClose })));
    const mask = byClass(openTree, 'ta-dialog-mask')[0]!;
    (mask.props as { onClick: () => void }).onClick();
    expect(onClose).toHaveBeenCalledTimes(1);
    const cancel = byClass(openTree, 'ta-btn').find((element) => {
      const children = (element.props as { children?: unknown }).children;
      return children === '取消';
    })!;
    (cancel.props as { onClick: () => void }).onClick();
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('名册复选：勾选调 onToggle(规范名)，快捷项调 onToggle(所有人/Lead)', () => {
    const onToggle = vi.fn();
    const elements = collect(MentionDockView(viewProps({ open: true, onToggle })));
    const checkboxes = elements.filter((element) => element.type === 'input');
    expect(checkboxes.length).toBe(2);
    (checkboxes[0]!.props as { onChange: () => void }).onChange();
    expect(onToggle).toHaveBeenLastCalledWith('Dev');
    (checkboxes[1]!.props as { onChange: () => void }).onChange();
    expect(onToggle).toHaveBeenLastCalledWith('QA');

    const chips = byClass(elements, 'ta-composer-pick-chip');
    expect(chips.length).toBe(2);
    (chips[0]!.props as { onClick: () => void }).onClick();
    expect(onToggle).toHaveBeenLastCalledWith('所有人');
    (chips[1]!.props as { onClick: () => void }).onClick();
    expect(onToggle).toHaveBeenLastCalledWith('Lead');
  });

  it('确认按钮：空选中时 disabled；有选中时点它调 onConfirm', () => {
    const emptyConfirm = byClass(collect(MentionDockView(viewProps({ open: true }))), 'ta-btn-primary')[0]!;
    expect((emptyConfirm.props as { disabled?: boolean }).disabled).toBe(true);

    const onConfirm = vi.fn();
    const confirm = byClass(collect(MentionDockView(viewProps({ open: true, selected: ['Dev'], onConfirm }))), 'ta-btn-primary')[0]!;
    expect((confirm.props as { disabled?: boolean }).disabled).toBe(false);
    (confirm.props as { onClick: () => void }).onClick();
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
});

// ———————————————— 容器状态机（mention-dock-logic，M4-2 审查 M4 补测） ————————————————

/** 记录插入调用形状的假 inputActions（TokenSpan 按宿主真实形状 {start,end,draftRev}） */
function fakeActions(options: { insertResult?: boolean } = {}): { calls: Array<Record<string, unknown>>; actions: Record<string, unknown> } {
  const calls: Array<Record<string, unknown>> = [];
  return {
    calls,
    actions: {
      captureInsertion: () => ({ start: 0, end: 0, draftRev: 1 }),
      insertText: (text: string, span: unknown): boolean => {
        calls.push({ text, span });
        return options.insertResult ?? true;
      },
      setDraft: (text: string): void => {
        calls.push({ setDraft: text });
      },
    },
  };
}

describe('@按钮浮层状态机（mention-dock-logic）', () => {
  it('打开：清空选中与上次失败提示（每次从干净状态开始选）', () => {
    const dirty = { open: false, selected: ['Dev'], insertFailed: true };
    expect(openMentionDock(dirty)).toEqual({ open: true, selected: [], insertFailed: false });
    // 已打开且本来干净 → 返回原引用（无谓重渲染护栏）
    const clean = CLOSED_MENTION_DOCK;
    const opened = openMentionDock(clean);
    expect(openMentionDock(opened)).toBe(opened);
  });

  it('M5-2 P2：打开浮层同时刷新一次名册（tracker.refresh），状态复位与 openMentionDock 一致', () => {
    const refresh = vi.fn();
    const dirty = { open: false, selected: ['Dev'], insertFailed: true };
    expect(openMentionDockWithRefresh(dirty, { refresh })).toEqual(openMentionDock(dirty));
    expect(refresh).toHaveBeenCalledTimes(1); // 每次打开只刷一次
    expect(openMentionDockWithRefresh(CLOSED_MENTION_DOCK, { refresh })).toEqual({
      open: true,
      selected: [],
      insertFailed: false,
    });
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('复选保序（= 插入顺序）且可取消；关闭只改 open', () => {
    let state = openMentionDock(CLOSED_MENTION_DOCK);
    state = toggleMentionToken(state, 'QA');
    state = toggleMentionToken(state, '所有人');
    state = toggleMentionToken(state, 'Dev');
    expect(state.selected).toEqual(['QA', '所有人', 'Dev']); // 点击顺序
    state = toggleMentionToken(state, '所有人');
    expect(state.selected).toEqual(['QA', 'Dev']);
    expect(closeMentionDock(state).open).toBe(false);
    expect(closeMentionDock(state).selected).toEqual(['QA', 'Dev']);
  });

  it('确认成功：按选中顺序一次插入 → 关闭 + 清空 + 清失败提示（setDraft 不调用）', () => {
    const { calls, actions } = fakeActions();
    let state = openMentionDock(CLOSED_MENTION_DOCK);
    state = toggleMentionToken(state, 'QA');
    state = toggleMentionToken(state, 'Dev');
    const result = confirmMentionDock(state, actions, '既有草稿');
    expect(result.outcome).toBe('inserted');
    expect(result.state).toEqual(CLOSED_MENTION_DOCK);
    expect(calls).toEqual([{ text: '@QA @Dev ', span: { start: 0, end: 0, draftRev: 1 } }]);
    expect(calls.some((call) => 'setDraft' in call)).toBe(false);
  });

  it('确认失败（输入框发送中/冻结）：保持打开 + 保留选中 + 置失败提示（可重试）', () => {
    const { actions } = fakeActions({ insertResult: false });
    let state = openMentionDock(CLOSED_MENTION_DOCK);
    state = toggleMentionToken(state, 'Dev');
    const result = confirmMentionDock(state, actions, '');
    expect(result.outcome).toBe('failed');
    expect(result.state).toEqual({ open: true, selected: ['Dev'], insertFailed: true });
    // 无插入通道（actions 形状不对）同样保持打开
    const noActions = confirmMentionDock(state, undefined, '');
    expect(noActions.outcome).toBe('failed');
    expect(noActions.state.insertFailed).toBe(true);
  });

  it('空选中确认：失败但状态不动（按钮禁用之外的防御分支）', () => {
    const { calls, actions } = fakeActions();
    const state = openMentionDock(CLOSED_MENTION_DOCK);
    const result = confirmMentionDock(state, actions, '');
    expect(result.outcome).toBe('failed');
    expect(result.state).toBe(state);
    expect(calls).toEqual([]);
  });
});

// ———————————————— M5 P1-1：@所有人 预览展开 ————————————————

describe('@所有人 预览展开（M5 P1-1）', () => {
  it('组 token 展开为「所有人（N 名成员，不含 Lead）」，其余 token 原样 @名', () => {
    expect(mentionPreviewTokens(['所有人'], 3, tr())).toEqual(['@所有人（3 名成员，不含 Lead）']);
    expect(mentionPreviewTokens(['Dev', '所有人', 'QA'], 3, tr())).toEqual([
      '@Dev',
      '@所有人（3 名成员，不含 Lead）',
      '@QA',
    ]);
    expect(mentionPreviewText(['所有人', 'Dev'], 3, tr())).toBe('@所有人（3 名成员，不含 Lead） @Dev');
    expect(mentionPreviewText([], 3, tr())).toBe('');
    // 英文 locale
    expect(mentionPreviewText(['所有人'], 2, tr('en'))).toBe('@All members (2 total, Lead excluded)');
  });

  it('插入文本不变（仍是 @所有人），路由语义不受文案影响', () => {
    expect(mentionSequence(['所有人'])).toBe('@所有人 ');
    expect(mentionSequence(['所有人', 'Dev'])).toBe('@所有人 @Dev ');
  });
});
