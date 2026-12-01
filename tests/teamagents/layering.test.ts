// import 纪律（TeamAgents 专属，比 aiworkflow 版更严）：本插件刻意不用 shared 层
// （设计 §12），plugins/teamagents/src/** 只准引用自身相对路径与 node: 内建；
// @shared/*、@deepseek-ai/* 与任何裸包名（react 等构建期依赖也一样）一律禁止。
// M2 的 Client 任务引入 React 时再放宽对应规则。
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

/** 取出一个文件里所有 import/export/require 的模块说明符 */
function specifiers(text: string): string[] {
  const found: string[] = [];
  const patterns = [
    /\bfrom\s+['"]([^'"]+)['"]/g,
    /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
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

  it('只 import 自身相对路径与 node: 内建；@shared、@deepseek-ai、裸包名一律禁止', () => {
    const bad: string[] = [];
    for (const file of walk(srcDir)) {
      for (const specifier of specifiers(fs.readFileSync(file, 'utf8'))) {
        if (specifier.startsWith('node:')) continue;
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
          bad.push(`${path.relative(root, file)} → ${specifier}（裸包名/命名空间包未声明，M1 无任何第三方依赖）`);
        }
      }
    }
    expect(bad, 'teamagents 只准自身相对路径与 node: 内建').toEqual([]);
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
});
