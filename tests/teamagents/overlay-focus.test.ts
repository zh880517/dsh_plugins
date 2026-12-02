// 浮层键盘/焦点管理（M5-2 P1-8）：一处实现四处复用。
// 仓库没有 jsdom/浏览器布局能力（vitest 只跑 node），所以：
// - Tab 循环的决策矩阵作为纯函数直测（tabWrapTarget）；
// - 「四个浮层都接同一个 hook、没有第二份 keydown 实现」用源码护栏钉住（member-bar.test 的
//   样式护栏先例）；浮层结构（role/aria-modal/ref）用 renderToStaticMarkup 断言。
import fs from 'node:fs';
import path from 'node:path';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { tabWrapTarget, OVERLAY_FOCUSABLE_SELECTOR } from '../../plugins/teamagents/src/ui/overlay-focus.js';
import { TEXTS, interpolate, type Translate } from '../../plugins/teamagents/src/ui/i18n.js';
import { ConfirmDialog } from '../../plugins/teamagents/src/ui/widgets.js';

function tr(locale: 'zh' | 'en' = 'zh'): Translate {
  return (key, params) => interpolate(TEXTS[locale][key] ?? key, params);
}

const SRC = path.resolve(import.meta.dirname, '..', '..', 'plugins', 'teamagents', 'src');

function sourceOf(relativePath: string): string {
  return fs.readFileSync(path.join(SRC, relativePath), 'utf8');
}

describe('tabWrapTarget：Tab 循环决策（纯函数矩阵）', () => {
  it('空浮层不拦截（null）；焦点在中间位置交给浏览器默认行为', () => {
    expect(tabWrapTarget(0, 0, false)).toBeNull();
    expect(tabWrapTarget(0, -1, true)).toBeNull();
    expect(tabWrapTarget(3, 1, false)).toBeNull();
    expect(tabWrapTarget(3, 1, true)).toBeNull();
  });

  it('正向在末个回绕到首个；反向在首个回绕到末个', () => {
    expect(tabWrapTarget(3, 2, false)).toBe(0);
    expect(tabWrapTarget(3, 0, true)).toBe(2);
  });

  it('焦点不在浮层内（portal/刚打开/遮罩）时 Tab 拉回浮层边界', () => {
    expect(tabWrapTarget(3, -1, false)).toBe(0);
    expect(tabWrapTarget(3, -1, true)).toBe(2);
    // 越界索引（DOM 变更后 activeElement 已不在列表）按「不在浮层内」处理
    expect(tabWrapTarget(3, 5, false)).toBe(0);
    expect(tabWrapTarget(3, 5, true)).toBe(2);
  });

  it('可聚焦选择器覆盖按钮/输入/链接/自定义 tabindex（禁用项由调用方过滤）', () => {
    expect(OVERLAY_FOCUSABLE_SELECTOR).toContain('button:not([disabled])');
    expect(OVERLAY_FOCUSABLE_SELECTOR).toContain('input:not([disabled])');
    expect(OVERLAY_FOCUSABLE_SELECTOR).toContain('[tabindex]:not([tabindex="-1"])');
  });
});

describe('四个浮层共用同一份 hook 实现（P1-8：不要四份拷贝）', () => {
  const overlays = ['ui/widgets.tsx', 'ui/mention-dock.tsx', 'ui/hero-option.tsx', 'ui/mention-view.tsx'];

  it('每个浮层都 import 并调用 useOverlayFocus', () => {
    for (const file of overlays) {
      const text = sourceOf(file);
      expect(text, file).toContain("from './overlay-focus.js'");
      expect(text, file).toContain('useOverlayFocus(');
    }
  });

  it('keydown 监听只有 overlay-focus.ts 一处（浮层文件里没有第二份 Esc/Tab 实现）', () => {
    expect(sourceOf('ui/overlay-focus.ts').match(/addEventListener\('keydown'/g)?.length).toBe(1);
    for (const file of overlays) {
      const text = sourceOf(file);
      expect(text, file).not.toContain("addEventListener('keydown'");
      expect(text, file).not.toContain('event.key === \'Escape\'');
    }
  });
});

describe('浮层结构（静态渲染）', () => {
  it('ConfirmDialog：role=alertdialog + aria-modal + 标题/正文/两个按钮（焦点 hook 由内部接管）', () => {
    const html = renderToStaticMarkup(
      React.createElement(ConfirmDialog, {
        title: tr()('form.discard.title'),
        body: tr()('form.discard.body'),
        confirmLabel: tr()('form.discard.confirm'),
        cancelLabel: tr()('form.discard.cancel'),
        onConfirm: () => undefined,
        onCancel: () => undefined,
      }),
    );
    expect(html).toContain('role="alertdialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('放弃未保存的修改？');
    expect(html).toContain('放弃修改');
    expect(html).toContain('继续编辑');
  });
});
