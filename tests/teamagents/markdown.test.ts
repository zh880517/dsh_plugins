// markdown 最小渲染数据面直测（M2-3）：围栏代码块切分（闭合/未闭合/语言标签/空块）、
// 段落按围栏分段、行内四件（code/bold/链接/自动链接）的左到右扫描、协议白名单与尾句读剥离。
import { describe, expect, it } from 'vitest';

import { parseMarkdownInline, splitMarkdownBlocks } from '../../plugins/teamagents/src/ui/markdown.js';

describe('splitMarkdownBlocks：围栏与段落', () => {
  it('普通文本整段（内部换行保留给 pre-wrap）', () => {
    expect(splitMarkdownBlocks('第一行\n第二行')).toEqual([{ kind: 'para', text: '第一行\n第二行' }]);
  });

  it('围栏代码块独立成块，带语言标签；围栏前后段落分开', () => {
    const blocks = splitMarkdownBlocks('说明：\n```ts\nconst a = 1;\nconst b = 2;\n```\n结束');
    expect(blocks).toEqual([
      { kind: 'para', text: '说明：' },
      { kind: 'code', lang: 'ts', code: 'const a = 1;\nconst b = 2;' },
      { kind: 'para', text: '结束' },
    ]);
  });

  it('未闭合围栏：余文全部当代码（写一半的代码块容错）', () => {
    const blocks = splitMarkdownBlocks('序言\n```python\nprint(1)');
    expect(blocks).toEqual([
      { kind: 'para', text: '序言' },
      { kind: 'code', lang: 'python', code: 'print(1)' },
    ]);
  });

  it('空代码块与无语言围栏；纯空白段落丢弃', () => {
    expect(splitMarkdownBlocks('```\n```')).toEqual([{ kind: 'code', lang: '', code: '' }]);
    expect(splitMarkdownBlocks('\n\n')).toEqual([]);
    expect(splitMarkdownBlocks('```\ncode\n```\n\n```js\nmore\n```')).toEqual([
      { kind: 'code', lang: '', code: 'code' },
      { kind: 'code', lang: 'js', code: 'more' },
    ]);
  });

  it('围栏行带尾随空格也能开/闭（宽松匹配）', () => {
    const blocks = splitMarkdownBlocks('```ts \nlet x = 2\n``` ');
    expect(blocks).toEqual([{ kind: 'code', lang: 'ts', code: 'let x = 2' }]);
  });
});

describe('parseMarkdownInline：行内四件（code / bold / 链接 / 自动链接）', () => {
  it('纯文本无标记 → 单 text 段', () => {
    expect(parseMarkdownInline('普通文本')).toEqual([{ kind: 'text', text: '普通文本' }]);
  });

  it('行内代码：`code` 整段（内部不再解析其余标记）', () => {
    expect(parseMarkdownInline('用 `const a = 1` 声明')).toEqual([
      { kind: 'text', text: '用 ' },
      { kind: 'code', text: 'const a = 1' },
      { kind: 'text', text: ' 声明' },
    ]);
    expect(parseMarkdownInline('`**不解析**`')).toEqual([{ kind: 'code', text: '**不解析**' }]);
  });

  it('粗体：**bold**', () => {
    expect(parseMarkdownInline('这是**重点**看')).toEqual([
      { kind: 'text', text: '这是' },
      { kind: 'bold', text: '重点' },
      { kind: 'text', text: '看' },
    ]);
  });

  it('markdown 链接 [text](url)：http/https 放行；非 http(s) 协议白名单拒绝成纯文本', () => {
    expect(parseMarkdownInline('见 [文档](https://example.com/a) 与 [内部](http://in.local/x)')).toEqual([
      { kind: 'text', text: '见 ' },
      { kind: 'link', text: '文档', href: 'https://example.com/a' },
      { kind: 'text', text: ' 与 ' },
      { kind: 'link', text: '内部', href: 'http://in.local/x' },
    ]);
    expect(parseMarkdownInline('[危险](javascript:alert(1))')).toEqual([{ kind: 'text', text: '[危险](javascript:alert(1))' }]);
  });

  it('自动链接：裸 http(s) URL 成段，尾部句读剥离并回填纯文本', () => {
    expect(parseMarkdownInline('看 https://example.com/x 结束')).toEqual([
      { kind: 'text', text: '看 ' },
      { kind: 'link', text: 'https://example.com/x', href: 'https://example.com/x' },
      { kind: 'text', text: ' 结束' },
    ]);
    const withPunct = parseMarkdownInline('参考 https://example.com/p.）');
    expect(withPunct[1]).toEqual({ kind: 'link', text: 'https://example.com/p', href: 'https://example.com/p' });
    expect(withPunct[2]).toEqual({ kind: 'text', text: '.）' });
  });

  it('多标记左到右扫描：最早的先出，互不嵌套', () => {
    const segments = parseMarkdownInline('`a` 中间 **b** 尾 https://e.x/y');
    expect(segments.map((s) => s.kind)).toEqual(['code', 'text', 'bold', 'text', 'link']);
    expect(segments[0]).toEqual({ kind: 'code', text: 'a' });
  });

  it('跨行内容不误吞（标记正则排除换行）', () => {
    expect(parseMarkdownInline('**跨\n行**')).toEqual([{ kind: 'text', text: '**跨\n行**' }]);
  });
});

// ———————————————— M5 P1-11：文件路径 token（设计 §11.3「文件链接」） ————————————————

describe('parseMarkdownInline：路径识别矩阵', () => {
  /** 只取 kind 序列（便于矩阵断言） */
  const kinds = (text: string): string[] => parseMarkdownInline(text).map((segment) => segment.kind);

  it('Windows 盘符绝对路径（含 :行号 / :行:列）整段成 path', () => {
    expect(parseMarkdownInline('改 F:\\mltrunk\\Battle\\Skill.cs:120 这里')).toEqual([
      { kind: 'text', text: '改 ' },
      { kind: 'path', text: 'F:\\mltrunk\\Battle\\Skill.cs:120' },
      { kind: 'text', text: ' 这里' },
    ]);
    expect(parseMarkdownInline('C:/a/b.ts:12:5')).toEqual([{ kind: 'path', text: 'C:/a/b.ts:12:5' }]);
    // 中文目录名同样识别（PATH_ANY 允许非 ASCII）
    expect(parseMarkdownInline('F:\\mltrunk\\战斗\\Skill.cs')).toEqual([{ kind: 'path', text: 'F:\\mltrunk\\战斗\\Skill.cs' }]);
  });

  it('./ 与 ../ 开头的相对路径', () => {
    expect(kinds('看 ./src/a.ts 与 ../docs/design.md')).toEqual(['text', 'path', 'text', 'path']);
    expect(parseMarkdownInline('../docs/design.md')).toEqual([{ kind: 'path', text: '../docs/design.md' }]);
  });

  it('含分隔符的相对路径（≥2 段）与「已知扩展名的裸文件名」', () => {
    expect(parseMarkdownInline('src/ui/chat-view.tsx')).toEqual([{ kind: 'path', text: 'src/ui/chat-view.tsx' }]);
    expect(parseMarkdownInline('docs/plugins/teamagents/design.md')).toEqual([{ kind: 'path', text: 'docs/plugins/teamagents/design.md' }]);
    expect(parseMarkdownInline('README.md')).toEqual([{ kind: 'path', text: 'README.md' }]);
    expect(parseMarkdownInline('main.ts:12')).toEqual([{ kind: 'path', text: 'main.ts:12' }]);
  });

  it('尾部句读不算路径（剥离后回填纯文本）', () => {
    expect(parseMarkdownInline('见 src/a.ts。')).toEqual([
      { kind: 'text', text: '见 ' },
      { kind: 'path', text: 'src/a.ts' },
      { kind: 'text', text: '。' },
    ]);
    expect(parseMarkdownInline('(F:\\a\\b.cs)')).toEqual([
      { kind: 'text', text: '(' },
      { kind: 'path', text: 'F:\\a\\b.cs' },
      { kind: 'text', text: ')' },
    ]);
  });

  it('普通英文单词 / 版本号 / 邮箱 / 域名片段不误判成路径', () => {
    expect(parseMarkdownInline('hello world and more words')).toEqual([{ kind: 'text', text: 'hello world and more words' }]);
    expect(parseMarkdownInline('版本 v1.2 与 u8')).toEqual([{ kind: 'text', text: '版本 v1.2 与 u8' }]);
    expect(parseMarkdownInline('邮件 a@b.com 收')).toEqual([{ kind: 'text', text: '邮件 a@b.com 收' }]);
    expect(kinds('例子 e.g. 说明')).not.toContain('path');
  });

  it('URL 优先于路径规则（裸 URL / markdown 链接都不会被当路径）', () => {
    expect(parseMarkdownInline('https://example.com/a/b.ts')).toEqual([
      { kind: 'link', text: 'https://example.com/a/b.ts', href: 'https://example.com/a/b.ts' },
    ]);
    expect(kinds('见 [文档](https://example.com/a/b.ts)')).toEqual(['text', 'link']);
    expect(kinds('https://e.x/y')).toEqual(['link']);
  });

  it('行内代码里的路径仍是代码（不识别为 path）', () => {
    expect(parseMarkdownInline('`src/a.ts`')).toEqual([{ kind: 'code', text: 'src/a.ts' }]);
  });
});
