// markdown 最小渲染数据面直测（M2-3）：围栏代码块切分（闭合/未闭合/语言标签/空块）、
// 段落按围栏分段、行内四件（code/bold/链接/自动链接）的左到右扫描、协议白名单与尾句读剥离。
import { describe, expect, it } from 'vitest';

import { hasPathHint, parseMarkdownInline, splitMarkdownBlocks } from '../../plugins/teamagents/src/ui/markdown.js';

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

// ———————————————— M5-1 复审 I1/M3：路径性能与误判收口 ————————————————

describe('parseMarkdownInline：路径性能与误判（I1/M3 复审修）', () => {
  it('I1：长无空白中文串走快速分支（线性，不挂起）', () => {
    const text = '中'.repeat(20000);
    expect(hasPathHint(text)).toBe(false);
    const started = performance.now();
    const segments = parseMarkdownInline(text);
    const elapsed = performance.now() - started;
    expect(segments).toEqual([{ kind: 'text', text }]);
    // 旧实现 20k 需 ~193ms；快速分支应远低于 100ms（本机 <1ms）
    expect(elapsed).toBeLessThan(100);
  });

  it('I1：含点、可能触发路径分支的长串也被界住的量词收敛在毫秒级', () => {
    const text = 'a.'.repeat(10000); // 20k 字符，PATH_HINT 命中 → 走完整正则
    expect(hasPathHint(text)).toBe(true);
    const started = performance.now();
    const segments = parseMarkdownInline(text);
    const elapsed = performance.now() - started;
    expect(segments.length).toBeGreaterThan(0);
    expect(elapsed).toBeLessThan(100);
  });

  it('M3：prose 斜杠 / 无 scheme 域名 / 比例不误判成路径', () => {
    for (const text of ['and/or', 'on/off', '1/2', 'A:1/2', 'example.com/a/b', '写/读 都行']) {
      expect(parseMarkdownInline(text), text).toEqual([{ kind: 'text', text }]);
    }
  });

  it('M3：目录路径（以 / 结尾且后面不再接词）仍识别为 path', () => {
    expect(parseMarkdownInline('看 src/ui/ 目录')).toEqual([
      { kind: 'text', text: '看 ' },
      { kind: 'path', text: 'src/ui/' },
      { kind: 'text', text: ' 目录' },
    ]);
  });

  it('M3：相对 markdown 链接不被整段吞成一个路径 token', () => {
    const segments = parseMarkdownInline('[design.md](docs/design.md)');
    const paths = segments.filter((segment) => segment.kind === 'path').map((segment) => (segment as { text: string }).text);
    expect(paths).toEqual(['design.md', 'docs/design.md']);
    // 没有包含 []() 的路径 token（旧实现会整段吞成 `[design.md](docs/design.md`）
    expect(paths.some((path) => /[\[\]()]/.test(path))).toBe(false);
  });
});

// ———————————————— M28-0：气泡 Markdown 渲染（flow-dev-plan §18.4 / §18.6） ————————————————
//
// 10 条口径对应 §18.6 的 markdown 测试清单：标题 1–2、表格 3–5、列表/分隔线/引用 6–8、
// 行内 em/del 9、既有口径回归 10。「普通多行文本仍是单个 para」与围栏行为在最后一组里再钉一次。

describe('M28-0 分块：标题（§18.6-1/2）', () => {
  it('1. `## 标题` → level 2；`######` → 6；`#######`（7 个）不成标题（仍是段落）', () => {
    expect(splitMarkdownBlocks('## 状态')).toEqual([{ kind: 'heading', level: 2, text: '状态' }]);
    expect(splitMarkdownBlocks('###### 六级')).toEqual([{ kind: 'heading', level: 6, text: '六级' }]);
    // 标题文本去掉尾部闭合 #；`C#` 这类没有前置空白的不是闭合序列
    expect(splitMarkdownBlocks('## 标题 ##')).toEqual([{ kind: 'heading', level: 2, text: '标题' }]);
    expect(splitMarkdownBlocks('# C#')).toEqual([{ kind: 'heading', level: 1, text: 'C#' }]);
    // 7 个 #：`#{1,6}` 之后还要求空白，因此整行降级为普通段落
    expect(splitMarkdownBlocks('####### 七个')).toEqual([{ kind: 'para', text: '####### 七个' }]);
    // `#` 后没有空白也不是标题（`#1 问题` 是正文）
    expect(splitMarkdownBlocks('#1 问题')).toEqual([{ kind: 'para', text: '#1 问题' }]);
  });

  it('2. 标题前后的段落被正确切开；段内换行仍保留（pre-wrap）', () => {
    expect(splitMarkdownBlocks('第一段第一行\n第一段第二行\n## 标题\n第二段')).toEqual([
      { kind: 'para', text: '第一段第一行\n第一段第二行' },
      { kind: 'heading', level: 2, text: '标题' },
      { kind: 'para', text: '第二段' },
    ]);
  });
});

describe('M28-0 分块：GFM 表格（§18.6-3/4/5）', () => {
  it('3. 表头 + 分隔行 → table（列数 / 对齐）；行短补空单元格、行多截断', () => {
    const blocks = splitMarkdownBlocks(
      '| 编号 | 结论 | 证据 |\n| :---: | :--- | ---: |\n| F1 |\n| F2 | 通过 | 四条断言 | 多余列 |',
    );
    expect(blocks).toEqual([
      {
        kind: 'table',
        align: ['center', 'left', 'right'],
        header: ['编号', '结论', '证据'],
        rows: [
          ['F1', '', ''],
          ['F2', '通过', '四条断言'],
        ],
      },
    ]);
    // 表头列数决定一切：分隔行少给时缺的列按左对齐补，行仍按表头列数补齐/截断
    const wide = splitMarkdownBlocks('| a | b | c |\n| --- | --- |\n| 1 |');
    expect(wide[0]).toMatchObject({ align: ['left', 'left', 'left'], rows: [['1', '', '']] });
  });

  it('4. 只有 `|` 没有分隔行的文本不成表（保持段落）', () => {
    expect(splitMarkdownBlocks('| a | b |\n| c | d |')).toEqual([{ kind: 'para', text: '| a | b |\n| c | d |' }]);
    expect(splitMarkdownBlocks('结论 a | b 与 c | d')).toEqual([{ kind: 'para', text: '结论 a | b 与 c | d' }]);
  });

  it('5. `\\|` 转义：单元格内字面竖线不切列', () => {
    const blocks = splitMarkdownBlocks('| 命令 | 说明 |\n| --- | --- |\n| npm \\| grep | 管道 |');
    expect(blocks).toEqual([
      {
        kind: 'table',
        align: ['left', 'left'],
        header: ['命令', '说明'],
        rows: [['npm | grep', '管道']],
      },
    ]);
  });

  // —— 复审 P1：分隔行改 GFM 口径（每列 1 个连字符起）后，验收样张的 `|:--|:--|:--|` 必须成表 ——
  it('P1（复审）：验收样张原样 fixture（ux/mockup.html:1096-1099 的 `|:--|:--|:--|`）→ 3 列表格', () => {
    const fixture = [
      '| # | 改法（现码行号） | 证据 |',
      '|:--|:--|:--|',
      '| F1 | 新增 rebuildRequestActive（web/console.js:955-959） | 7 组状态 × 在飞与否 + 逐 tick 时序 |',
      '| F2 | applyRebuildButtonState()（:981-987） | W13 静态锁四条断言 |',
    ].join('\n');
    expect(splitMarkdownBlocks(fixture)).toEqual([
      {
        kind: 'table',
        align: ['left', 'left', 'left'],
        header: ['#', '改法（现码行号）', '证据'],
        rows: [
          ['F1', '新增 rebuildRequestActive（web/console.js:955-959）', '7 组状态 × 在飞与否 + 逐 tick 时序'],
          ['F2', 'applyRebuildButtonState()（:981-987）', 'W13 静态锁四条断言'],
        ],
      },
    ]);
  });

  it('P1/P2（复审）：单列表格成表；裸 `---` 不成分隔行；只有转义竖线的表头降级段落', () => {
    // 1 列也是表（GFM 口径；design §35.2 的 `|:--|` 就是单列形态）
    expect(splitMarkdownBlocks('| 项 |\n| --- |\n| 值 |')).toEqual([
      { kind: 'table', align: ['left'], header: ['项'], rows: [['值']] },
    ]);
    // 裸 `---`（没有管道）不是分隔行：「含竖线的正文 + 分隔线」仍是「段落 + hr」，不被误判成表
    expect(splitMarkdownBlocks('结论 a | b\n---')).toEqual([{ kind: 'para', text: '结论 a | b' }, { kind: 'hr' }]);
    // 表头只有转义竖线（1 个单元格）、分隔行 2 列 → 降级段落（含外框管道的写法同样不成表）
    expect(splitMarkdownBlocks('| a \\| b |\n| --- | --- |\n| 1 | 2 |')).toEqual([
      { kind: 'para', text: '| a \\| b |\n| --- | --- |\n| 1 | 2 |' },
    ]);
    expect(splitMarkdownBlocks('a \\| b\n| --- | --- |')).toEqual([{ kind: 'para', text: 'a \\| b\n| --- | --- |' }]);
    // 表格行之后只有转义竖线的行是正文，不会被补成一行空单元格
    expect(splitMarkdownBlocks('| a | b |\n| --- | --- |\n| 1 | 2 |\n竖线写作 \\| 即可')).toEqual([
      {
        kind: 'table',
        align: ['left', 'left'],
        header: ['a', 'b'],
        rows: [['1', '2']],
      },
      { kind: 'para', text: '竖线写作 \\| 即可' },
    ]);
  });
});

describe('M28-0 分块：列表 / 分隔线 / 引用（§18.6-6/7/8）', () => {
  it('6. 无序列表 `- * +` 与有序列表 `1.`；缩进 2 空格成第 2 层；列表后空行结束', () => {
    expect(splitMarkdownBlocks('- 一\n- 二')).toEqual([
      { kind: 'list', ordered: false, items: [{ depth: 0, text: '一' }, { depth: 0, text: '二' }] },
    ]);
    expect(splitMarkdownBlocks('1. 甲\n2. 乙')).toEqual([
      { kind: 'list', ordered: true, items: [{ depth: 0, text: '甲' }, { depth: 0, text: '乙' }] },
    ]);
    // `*` / `+` 与 `-` 同块；2 空格缩进成第 2 层；ordered 由首项决定
    expect(splitMarkdownBlocks('* 甲\n  * 甲一\n+ 乙')).toEqual([
      {
        kind: 'list',
        ordered: false,
        items: [
          { depth: 0, text: '甲' },
          { depth: 1, text: '甲一' },
          { depth: 0, text: '乙' },
        ],
      },
    ]);
    expect(splitMarkdownBlocks('- 项\n\n正文')).toEqual([
      { kind: 'list', ordered: false, items: [{ depth: 0, text: '项' }] },
      { kind: 'para', text: '正文' },
    ]);
  });

  it('7. `---` / `***` / `___` → hr；`- 项` 不被误判成 hr', () => {
    expect(splitMarkdownBlocks('---')).toEqual([{ kind: 'hr' }]);
    expect(splitMarkdownBlocks('***')).toEqual([{ kind: 'hr' }]);
    expect(splitMarkdownBlocks('___')).toEqual([{ kind: 'hr' }]);
    expect(splitMarkdownBlocks('-----')).toEqual([{ kind: 'hr' }]);
    // `- 项` 是列表项：`-` 后跟的是空白，不是第二个 `-`
    expect(splitMarkdownBlocks('- 项')).toEqual([{ kind: 'list', ordered: false, items: [{ depth: 0, text: '项' }] }]);
  });

  it('8. 引用 `>` 连续行合并成 quote；`>` 后空行结束', () => {
    expect(splitMarkdownBlocks('> 第一行\n> 第二行\n\n正文')).toEqual([
      { kind: 'quote', text: '第一行\n第二行' },
      { kind: 'para', text: '正文' },
    ]);
    // `>` 后不空的空引用行是同一条引用的续行
    expect(splitMarkdownBlocks('> 一行\n>\n> 三行')).toEqual([{ kind: 'quote', text: '一行\n\n三行' }]);
  });

  it('P2（复审）：孤立 `>` / `> ` 丢弃，不产出空 quote（畸形输入降级不抛错）', () => {
    expect(splitMarkdownBlocks('>')).toEqual([]);
    expect(splitMarkdownBlocks('> ')).toEqual([]);
    expect(splitMarkdownBlocks('>\n>\n\n正文')).toEqual([{ kind: 'para', text: '正文' }]);
    // 有内容的引用不受影响（含「空续行 + 有内容」的形态）
    expect(splitMarkdownBlocks('>\n> 有内容')).toEqual([{ kind: 'quote', text: '\n有内容' }]);
  });
});

// ———————————————— 复审 P2：CRLF / 裸 CR 归一（Windows 回传正文） ————————————————

describe('M28-0 复审 P2：CRLF 归一', () => {
  it('同一段含标题 + 列表 + 引用的文本，LF / CRLF / 裸 CR 三种分块结果完全一致', () => {
    const lf = '# 标题\n- 一\n- 二\n> 引用\n正文';
    const expected: ReturnType<typeof splitMarkdownBlocks> = [
      { kind: 'heading', level: 1, text: '标题' },
      { kind: 'list', ordered: false, items: [{ depth: 0, text: '一' }, { depth: 0, text: '二' }] },
      { kind: 'quote', text: '引用' },
      { kind: 'para', text: '正文' },
    ];
    expect(splitMarkdownBlocks(lf)).toEqual(expected);
    expect(splitMarkdownBlocks(lf.replace(/\n/g, '\r\n'))).toEqual(expected);
    expect(splitMarkdownBlocks(lf.replace(/\n/g, '\r'))).toEqual(expected);
    // 表格 + 围栏在 CRLF 下也不受影响（围栏内的换行同样归一成 LF）
    expect(splitMarkdownBlocks('| a | b |\r\n|:--|:--|\r\n| 1 | 2 |')).toEqual([
      { kind: 'table', align: ['left', 'left'], header: ['a', 'b'], rows: [['1', '2']] },
    ]);
    expect(splitMarkdownBlocks('```ts\r\nconst a = 1;\r\n```')).toEqual([
      { kind: 'code', lang: 'ts', code: 'const a = 1;' },
    ]);
  });
});

describe('M28-0 行内：em / del（§18.6-9）', () => {
  it('9. `*em*` / `_em_` / `~~del~~`；`snake_case`、`2 * 3` 不误判；`**bold**` 优先', () => {
    expect(parseMarkdownInline('这是*强调*文字')).toEqual([
      { kind: 'text', text: '这是' },
      { kind: 'em', text: '强调' },
      { kind: 'text', text: '文字' },
    ]);
    expect(parseMarkdownInline('_强调_')).toEqual([{ kind: 'em', text: '强调' }]);
    expect(parseMarkdownInline('~~删除~~')).toEqual([{ kind: 'del', text: '删除' }]);
    // 词内标记 / 两侧有空白的标记都不成对
    expect(parseMarkdownInline('snake_case')).toEqual([{ kind: 'text', text: 'snake_case' }]);
    expect(parseMarkdownInline('2 * 3')).toEqual([{ kind: 'text', text: '2 * 3' }]);
    expect(parseMarkdownInline('a*b*')).toEqual([{ kind: 'text', text: 'a*b*' }]);
    // 粗体优先于斜体（同一位置先试 `**`）
    expect(parseMarkdownInline('**重点**与*强调*')).toEqual([
      { kind: 'bold', text: '重点' },
      { kind: 'text', text: '与' },
      { kind: 'em', text: '强调' },
    ]);
    // 行内代码仍最优先（内部不解析任何标记）
    expect(parseMarkdownInline('`**x** *y*`')).toEqual([{ kind: 'code', text: '**x** *y*' }]);
  });
});

describe('M28-0 回归：既有口径不变（§18.6-10）', () => {
  it('10. 普通多行文本仍是单个 para；围栏行为不变（含围栏内的块标记原文）', () => {
    expect(splitMarkdownBlocks('第一行\n第二行')).toEqual([{ kind: 'para', text: '第一行\n第二行' }]);
    expect(splitMarkdownBlocks('```ts\nconst a = 1;\n```')).toEqual([{ kind: 'code', lang: 'ts', code: 'const a = 1;' }]);
    // 围栏内的 `##` / `|` / `- ` 都是代码原文，不参与分块
    expect(splitMarkdownBlocks('```\n## 不是标题\n| a | b |\n- 不是列表\n```')).toEqual([
      { kind: 'code', lang: '', code: '## 不是标题\n| a | b |\n- 不是列表' },
    ]);
    // 未闭合围栏仍把余文全当代码
    expect(splitMarkdownBlocks('序言\n```md\n## 标题')).toEqual([
      { kind: 'para', text: '序言' },
      { kind: 'code', lang: 'md', code: '## 标题' },
    ]);
  });
});
