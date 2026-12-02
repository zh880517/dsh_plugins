// import 纪律（TeamAgents 专属，比 aiworkflow 版更严）：本插件刻意不用 shared 层
// （设计 §12），plugins/teamagents/src/** 只准引用自身相对路径、node: 内建与裸包名
// `react` / `react-dom`（Client 半唯一的构建期依赖：运行期由宿主模块表提供；
// react-dom 自 M4-2 起放行——composer.dock 的浮层按宿主契约必须 createPortal 到 body，
// 见 dsh-client-ui-conversation/README.md:119 与 src/ui/overlay.tsx 头注）；
// @shared/*、@deepseek-ai/* 与其它任何裸包名仍然一律禁止。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(import.meta.dirname, '..', '..');
const pluginDir = path.join(root, 'plugins', 'teamagents');
const srcDir = path.join(pluginDir, 'src');

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === '.build') continue;
      out.push(...walk(full));
      continue;
    }
    if (/\.(ts|tsx|mts|cts)$/.test(entry.name)) out.push(full);
  }
  return out;
}

/** 取出一个文件里所有 import/export/require 的模块说明符（含 `import 'pkg';` 副作用形式） */
function specifiers(text: string): string[] {
  const found: string[] = [];
  const patterns = [
    /\bfrom\s+['"]([^'"]+)['"]/g,
    /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    /\bimport\s*['"]([^'"]+)['"]/g,
  ];
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) {
      const specifier = match[1];
      if (specifier !== undefined) found.push(specifier);
    }
  }
  return found;
}

describe('TeamAgents 层次约束', () => {
  it('src 下确有源码（防止目录挪空后测试假通过）', () => {
    expect(walk(srcDir).length).toBeGreaterThan(0);
  });

  it('只 import 自身相对路径、node: 内建与 react/react-dom；@shared、@deepseek-ai、其它裸包名一律禁止', () => {
    const bad: string[] = [];
    for (const file of walk(srcDir)) {
      for (const specifier of specifiers(fs.readFileSync(file, 'utf8'))) {
        if (specifier.startsWith('node:')) continue;
        if (specifier === 'react' || specifier === 'react-dom') continue; // Client 半放行的裸包名（宿主模块表提供）
        if (specifier.startsWith('.')) {
          const resolved = path.resolve(path.dirname(file), specifier);
          const rel = path.relative(pluginDir, resolved);
          if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) {
            bad.push(`${path.relative(root, file)} → ${specifier}（相对导入越出了插件目录）`);
          }
          continue;
        }
        if (specifier.startsWith('@shared/')) {
          bad.push(`${path.relative(root, file)} → ${specifier}（本插件不用 shared 层，设计 §12）`);
        } else if (specifier.startsWith('@deepseek-ai/')) {
          bad.push(`${path.relative(root, file)} → ${specifier}（禁止依赖宿主包）`);
        } else {
          bad.push(`${path.relative(root, file)} → ${specifier}（裸包名/命名空间包未声明，仅 react/react-dom 放行）`);
        }
      }
    }
    expect(bad, 'teamagents 只准自身相对路径、node: 内建与 react/react-dom').toEqual([]);
  });

  it('相对导入都带 .js 扩展名（ESM 约定）', () => {
    const bad: string[] = [];
    for (const file of walk(srcDir)) {
      for (const specifier of specifiers(fs.readFileSync(file, 'utf8'))) {
        if (!specifier.startsWith('.')) continue;
        if (!specifier.endsWith('.js')) bad.push(`${path.relative(root, file)} → ${specifier}`);
      }
    }
    expect(bad, '相对导入必须带 .js 扩展名').toEqual([]);
  });

  it('副作用形式的 import（`import "pkg";`）同样被捕获（审查 Minor#4）', () => {
    // 用内联源码直接验证捕获正则本身，避免往 src 里塞违禁代码
    const samples = [
      `import 'lodash-es';\nexport const x = 1;\n`,
      `import"@deepseek-ai/dsh-client-ui";\nexport const y = 2;\n`,
    ];
    for (const sample of samples) {
      expect(specifiers(sample).length).toBeGreaterThan(0);
    }
    expect(specifiers(samples[0]!)).toContain('lodash-es');
    expect(specifiers(samples[1]!)).toContain('@deepseek-ai/dsh-client-ui');
    // 正常的具名/命名空间导入只被 from 形态捕获一次，不重复、不漏
    expect(specifiers(`import * as React from 'react';\n`)).toEqual(['react']);
    expect(specifiers(`import { apply } from './host.js';\n`)).toEqual(['./host.js']);
    expect(specifiers(`const x = await import('node:fs');\n`)).toEqual(['node:fs']);
  });
});
