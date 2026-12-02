// @按钮与成员选择浮层（M4-2，mention-dock.tsx）：renderToStaticMarkup + 真字典做结构回归，
// 并对纯视图 MentionDockView 做「元素树直调」的行为断言（视图无 hook，可直接调用取元素树，
// 再调用按钮/复选框的 onClick/onChange——不引入 jsdom）。
// 覆盖：@按钮形态与 aria；浮层复选（复选/取消调 onToggle）/快捷项所有人/Lead/确认禁用态/预览序列；
// 插入失败提示；英文文案；遮罩/取消关闭。
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import { TEXTS, interpolate, type Translate } from '../../plugins/teamagents/src/ui/i18n.js';
import { MentionDockView } from '../../plugins/teamagents/src/ui/mention-dock.js';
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

  it('展开态：标题/说明 + 快捷项（所有人、Lead）+ 名册复选（色点/名字/状态徽标）+ 取消/插入', () => {
    const html = markup(viewProps({ open: true }));
    expect(html).toContain('ta-composer-picker');
    expect(html).toContain('勾选成员');
    expect(html).toContain('所有人');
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

  it('选中集反映到控件：成员 checkbox checked、快捷 chip aria-pressed=true；预览按选中顺序', () => {
    const html = markup(viewProps({ open: true, selected: ['所有人', 'Dev'] }));
    // 所有人 chip 已按下
    const allChip = html.slice(html.indexOf('>所有人<') - 300, html.indexOf('>所有人<'));
    expect(allChip).toContain('aria-pressed="true"');
    // Dev 的 checkbox 选中
    const devSegment = html.slice(html.indexOf('>Dev<') - 200, html.indexOf('>Dev<'));
    expect(devSegment).toContain('checked=""');
    // 预览按点击序（所有人先、Dev 后）
    expect(html).toContain('将插入：@所有人 @Dev');
  });

  it('名册为空：快捷项仍可用 + 「名册读取中」提示', () => {
    const html = markup(viewProps({ open: true, roster: [] }));
    expect(html).toContain('名册读取中');
    expect(html).toContain('所有人');
    expect(html).not.toContain('ta-composer-picker-member');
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
    expect(html).toContain('Everyone');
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
