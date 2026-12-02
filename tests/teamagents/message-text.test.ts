// message-text 守门：@ 解析前的代码 span 剥离（M6 修复波 A2）。展示层（ui/markdown.ts）
// 不扫描围栏代码块/行内代码，路由与投影必须同边界——剥完再 parseMentions，代码里的
// `@Dev` 既不投递也没有 meta.mentions。口径与 splitMarkdownBlocks 逐字对齐（未闭合围栏
// 把余文全当代码、行内代码要求非空单行）。
import { describe, expect, it } from 'vitest';
import { stripCodeSpans, textOfMessageContent } from '../../plugins/teamagents/src/message-text.js';

describe('stripCodeSpans（A2：@ 解析前的代码 span 剥离）', () => {
  it('没有反引号：原样返回（快速路径，零拷贝）', () => {
    const text = '@Dev 看下 F:\\mltrunk\\a.cs';
    expect(stripCodeSpans(text)).toBe(text);
  });

  it('围栏代码块整块剥掉（含 ``` 与语言标签）；围栏外的文字保留', () => {
    const text = '前文\n```ts\n@Dev 在代码里\n```\n@Lead 在代码外';
    // 围栏行与内容都消失，块边界留一个空行占位
    expect(stripCodeSpans(text)).toBe('前文\n\n@Lead 在代码外');
  });

  it('未闭合围栏：余文全当代码（与 splitMarkdownBlocks 同容错）', () => {
    expect(stripCodeSpans('```\n@Dev\n还没写完')).toBe('');
  });

  it('行内代码 span 剥成空格（不把前后文字粘成一个 token）', () => {
    expect(stripCodeSpans('看 `@Dev` 这里')).toBe('看   这里'); // 代码 span 自身 → 一个空格
    expect(stripCodeSpans('a`@Dev`b')).toBe('a b'); // 否则会变成 `ab` 这种伪 token
  });

  it('未配对的单个反引号 / 空 `` 不是代码 span（与渲染层 INLINE_CORE 同口径）：原样保留', () => {
    expect(stripCodeSpans('只有一个 ` 反引号')).toBe('只有一个 ` 反引号');
    expect(stripCodeSpans('``')).toBe('``');
  });

  it('多个代码 span 混排：只剥代码，正文 @ 不受影响', () => {
    const text = '`@Architect` 和\n```\n@Reviewer\n```\n还有 @Dev';
    expect(stripCodeSpans(text)).toBe('  和\n\n还有 @Dev');
  });

  it('接在 textOfMessageContent 之后就是路由/投影共用的解析输入', () => {
    const content = [
      { type: 'text', text: '```\n@Dev\n```' },
      { type: 'text', text: '正文 @Dev' },
    ];
    expect(stripCodeSpans(textOfMessageContent(content))).toBe('\n正文 @Dev');
  });
});
