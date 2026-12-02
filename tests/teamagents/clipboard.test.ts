// 路径复制（M5 P1-11）：navigator.clipboard 的解析与结果折叠。不碰 DOM，注入假 clipboard。
import { describe, expect, it, vi } from 'vitest';

import {
  copyTextToClipboard,
  PATH_TOAST_CLEAR_MS,
  resolveClipboard,
  type ClipboardLike,
} from '../../plugins/teamagents/src/ui/clipboard.js';

describe('resolveClipboard：形状防御', () => {
  it('正常作用域：包出 writeText 并保留 this 绑定（原生 Clipboard 方法依赖 this）', async () => {
    const calls: string[] = [];
    const clipboard = {
      marker: 'clipboard',
      writeText(this: { marker: string }, text: string): Promise<void> {
        calls.push(`${this.marker}:${text}`);
        return Promise.resolve();
      },
    };
    const resolved = resolveClipboard({ navigator: { clipboard } });
    expect(resolved).not.toBeNull();
    await resolved!.writeText('src/a.ts');
    expect(calls).toEqual(['clipboard:src/a.ts']);
  });

  it('缺席/形状不对 → null（不抛错）', () => {
    expect(resolveClipboard({})).toBeNull();
    expect(resolveClipboard({ navigator: null })).toBeNull();
    expect(resolveClipboard({ navigator: {} })).toBeNull();
    expect(resolveClipboard({ navigator: { clipboard: {} } })).toBeNull();
    expect(resolveClipboard({ navigator: { clipboard: { writeText: 'x' } } })).toBeNull();
    expect(resolveClipboard(null)).toBeNull();
    expect(resolveClipboard('not-a-scope')).toBeNull();
  });
});

describe('copyTextToClipboard：结果折叠', () => {
  it('成功 → copied，且原样复制路径文本（不归一、不截断）', async () => {
    const writeText = vi.fn(async () => undefined);
    const outcome = await copyTextToClipboard('F:\\mltrunk\\Battle\\Skill.cs:120', { writeText });
    expect(outcome).toBe('copied');
    expect(writeText).toHaveBeenCalledWith('F:\\mltrunk\\Battle\\Skill.cs:120');
    expect(writeText).toHaveBeenCalledTimes(1);
  });

  it('clipboard 缺席 / 空文本 → failed（调用方提示手动选中）', async () => {
    expect(await copyTextToClipboard('src/a.ts', null)).toBe('failed');
    expect(await copyTextToClipboard('', { writeText: vi.fn() })).toBe('failed');
  });

  it('writeText 拒绝（无权限/非安全上下文）→ failed，绝不向事件处理方抛错', async () => {
    const clipboard: ClipboardLike = { writeText: async () => { throw new Error('denied'); } };
    await expect(copyTextToClipboard('src/a.ts', clipboard)).resolves.toBe('failed');
  });

  it('提示自动清除时长 3s（与成员栏行内错误同一节奏）', () => {
    expect(PATH_TOAST_CLEAR_MS).toBe(3000);
  });
});
