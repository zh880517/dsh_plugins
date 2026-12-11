// 样式护栏（v1.14 / M28-5，flow-dev-plan §11.6 五条）：`src/styles.tsx` 的 `/* == flow-ui == */`
// … `/* == /flow-ui == */` 段是流程编辑器（以及 M28-4 配置页二分）的唯一配色区。
//
// 为什么按标记截段：插件样式表是一个大模板字符串，历史段落里有带兜底色值的旧规则
// （`var(--dsw-static-blue-500, #4c8bf5)`），不能拿整份文件做字面量扫描；新段自己必须干净。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const stylesPath = path.resolve(import.meta.dirname, '..', '..', 'plugins', 'teamagents', 'src', 'styles.tsx');
const source = fs.readFileSync(stylesPath, 'utf8');

const START = '/* == flow-ui == */';
const END = '/* == /flow-ui == */';

/** 取 `flow-ui` 段（标记本身不算段内内容；缺标记直接红） */
function flowSection(text: string): string {
  const start = text.indexOf(START);
  const end = text.indexOf(END);
  expect(start, `缺少起始标记 ${START}`).toBeGreaterThan(-1);
  expect(end, `缺少结束标记 ${END}`).toBeGreaterThan(start);
  return text.slice(start + START.length, end);
}

/** 去掉注释后的规则文本（`[data-tone="running"]` 的占位契约写在注释里，规则匹配要排除它） */
function withoutComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '');
}

const section = flowSection(source);

describe('§11.6-① 段内没有色值字面量（只用 DSH token + color-mix）', () => {
  it('没有 #hex（3/4/6/8 位都不许）', () => {
    expect(section).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });

  it('没有 rgba( / hsl(', () => {
    expect(section).not.toMatch(/rgba\(/);
    expect(section).not.toMatch(/hsl\(/);
  });

  it('rgb( 只允许阴影例外 rgb(0 0 0 / 35%)', () => {
    const calls = [...section.matchAll(/rgb\([^)]*\)/g)].map((match) => match[0]);
    for (const call of calls) {
      expect(call, `只允许 rgb(0 0 0 / 35%) 阴影，发现 ${call}`).toBe('rgb(0 0 0 / 35%)');
    }
    // 例外确实用上了（不是空断言）：编辑器的浮层/菜单阴影
    expect(calls.length).toBeGreaterThan(0);
  });
});

describe('§11.6-② 不写主题分支（亮暗共用一套规则）', () => {
  it('没有 [data-theme]、.dark、prefers-color-scheme', () => {
    expect(section).not.toContain('data-theme');
    expect(section).not.toMatch(/\.dark\b/);
    expect(section).not.toContain('prefers-color-scheme');
  });
});

describe('§11.6-③ 不建二层色板（禁 --ta-* 自定义属性声明）', () => {
  it('段内没有 --ta- 前缀的属性声明', () => {
    expect(section).not.toMatch(/--ta-[a-zA-Z0-9-]+\s*:/);
  });
});

describe('§11.6-④ 关键 token 在位', () => {
  it('强调色 / 主按钮 / 弱文字 / 圆角', () => {
    expect(section).toContain('--dsw-alias-state-business-primary');
    expect(section).toContain('--dsw-alias-brand-primary');
    expect(section).toContain('--dsw-alias-label-tertiary');
    expect(section).toContain('--dsw-radius-md');
  });

  it('强调色确实用于选中描边 / 默认出口 / 连线态（不是只出现在注释里）', () => {
    const rules = withoutComments(section);
    // 选中节点描边 + 连线态提示 + 默认出口徽标都走强调色
    expect(rules).toMatch(/\.ta-flow-node\[data-selected="true"\][^}]*--dsw-alias-state-business-primary/);
    expect(rules).toMatch(/\.ta-flow-toolbar-status\[data-tone="connecting"\][^}]*--dsw-alias-state-business-primary/);
    expect(rules).toMatch(/\.ta-flow-badge-default[^}]*--dsw-alias-state-business-primary/);
    // 主按钮 = brand-primary 填充（底色 token 文字在通用 .ta-btn-primary 里，本段不重复定义）
    expect(rules).toMatch(/\.ta-flow-toolbar-status\[data-tone="error"\][^}]*--dsw-alias-state-error-primary/);
  });
});

describe('§11.6-⑤ 状态条 running 用 success（M28-6 前 skip-free）', () => {
  it('[data-tone="running"] 一旦出现，规则必须命中 --dsw-alias-state-success-primary', () => {
    const rules = withoutComments(section);
    const rule = rules.match(/\[data-tone="running"\][^{]*\{[^}]*\}/);
    if (rule !== null) {
      expect(rule[0]).toContain('--dsw-alias-state-success-primary');
      return;
    }
    // 本里程碑（M28-5）还没有状态条：段内留了 M28-6 的契约占位注释。
    // 用「若段内没有规则则断言全局存在」的可执行形式，**不用 it.skip**：
    // M28-6 把真规则写进来后，上面那个分支自然接管。
    expect(section).toContain('[data-tone="running"]');
    expect(source).toContain('[data-tone="running"]');
    const globalRule = withoutComments(source).match(/\[data-tone="running"\][^{]*\{[^}]*\}/);
    if (globalRule !== null) expect(globalRule[0]).toContain('--dsw-alias-state-success-primary');
  });
});

describe('§11.5 类名契约：编辑器状态字用 .ta-flow-toolbar-status，房间状态条用 .ta-flow-status', () => {
  const required = [
    '.ta-flow-editor',
    '.ta-flow-toolbar',
    '.ta-flow-body',
    '.ta-flow-library',
    '.ta-flow-libitem',
    '.ta-flow-canvas',
    '.ta-flow-world',
    '.ta-flow-node',
    '.ta-flow-anchor',
    '.ta-flow-edge',
    '.ta-flow-edge-hit',
    '.ta-flow-marquee',
    '.ta-flow-inspector',
    '.ta-flow-group',
    '.ta-flow-role-row',
    '.ta-flow-switch',
    '.ta-flow-banner',
    '.ta-flow-banner-item',
    '.ta-flow-empty',
  ];

  it('§11.5 列出的编辑器类名全部有规则', () => {
    for (const name of required) expect(section, name).toContain(name);
  });

  // M28-5 写这条时房间状态条还不存在，用的形式是「段内不许出现 .ta-flow-status」；M28-6 把
  // §11.5 的状态条类名写进同一段后那条否定断言必然变红。真正的约束是「`.ta-flow-status` 只属于
  // 房间状态条」——所以改成**逐条规则**检查：凡是选择器里出现 `.ta-flow-status` 的规则，选择器
  // 必须同时含 `.ta-flow-bar`（编辑器/其它组件不可能把规则挂到状态条根节点下）。
  it('`.ta-flow-status` 的每条规则都挂在 `.ta-flow-bar` 作用域下（编辑器不占用房间状态条类名）', () => {
    expect(section).toContain('.ta-flow-toolbar-status');
    const rules = withoutComments(section);
    // 扁平样式表：按 `选择器{声明}` 切（@media 里的内层规则同样能切出来）
    const selectors = [...rules.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((match) => match[1]!.trim());
    const statusSelectors = selectors.filter((selector) => /\.ta-flow-status\b/.test(selector));
    // 状态字规则确实存在（否则这条断言会因「一条都没有」假通过）
    expect(statusSelectors.length).toBeGreaterThan(0);
    for (const selector of statusSelectors) {
      expect(selector).toContain('.ta-flow-bar');
    }
  });

  // 世界层不含 will-change:transform——那会把整层提升成合成层、按 1x 光栅化后交给 GPU 缩放，
  // 非 100% 缩放下节点文字发虚（M28 用户反馈「节点文字模糊」）。
  it('世界层不得声明 will-change:transform（会把节点文字缩放成糊字）', () => {
    const rules = withoutComments(section);
    const world = rules.match(/\.ta-flow-world\s*\{([^}]*)\}/);
    expect(world, '缺少 .ta-flow-world 规则').not.toBeNull();
    expect(world![1]).not.toMatch(/will-change/);
  });
});

// v1.14.4 把画布右键菜单写成 `.ta-flow-menu`，与属性面板里 `<details class="ta-flow-menu">`
// （类型/加角色/加出口）同名：菜单的 `position:absolute` 漏到面板，三个下拉叠成一坨（用户截图）。
// 修法 = 画布浮层改用 `.ta-flow-context*`；这条护栏把「面板下拉绝不绝对定位」钉死。
describe('§8.10 面板下拉与画布右键菜单类名分离（v1.14.6 重叠修复）', () => {
  const rules = withoutComments(section);
  const pairs = [...rules.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((match) => ({
    selector: match[1]!.trim(),
    body: match[2]!,
  }));

  it('画布右键菜单根规则 .ta-flow-context 是绝对定位浮层', () => {
    const context = pairs.find((rule) => rule.selector === '.ta-flow-context');
    expect(context, '缺少 .ta-flow-context 根规则').not.toBeUndefined();
    expect(context!.body).toMatch(/position\s*:\s*absolute/);
  });

  it('面板下拉 .ta-flow-menu* 一律不得绝对定位（否则三个下拉会叠在面板同一处）', () => {
    const menuRules = pairs.filter((rule) => /(^|[\s,>])\.ta-flow-menu(?![\w-])/.test(rule.selector));
    expect(menuRules.length, '缺少 .ta-flow-menu 规则').toBeGreaterThan(0);
    for (const rule of menuRules) {
      expect(rule.body, `${rule.selector} 不能绝对定位`).not.toMatch(/position\s*:\s*absolute/);
    }
  });

  it('两个组件各用各的类名（画布 ta-flow-context / 面板 ta-flow-menu）', () => {
    const canvas = fs.readFileSync(path.resolve(import.meta.dirname, '..', '..', 'plugins', 'teamagents', 'src', 'ui', 'flow-canvas.tsx'), 'utf8');
    expect(canvas).toContain('className="ta-flow-context"');
    expect(canvas).not.toContain('className="ta-flow-menu"');
    const inspector = fs.readFileSync(path.resolve(import.meta.dirname, '..', '..', 'plugins', 'teamagents', 'src', 'ui', 'flow-inspector.tsx'), 'utf8');
    expect(inspector).toContain('className="ta-flow-menu"');
    expect(inspector).not.toContain('className="ta-flow-context"');
  });
});
