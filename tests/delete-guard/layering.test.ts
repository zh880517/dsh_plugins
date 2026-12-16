import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(import.meta.dirname, '..', '..');
const pluginDir = path.join(root, 'plugins', 'delete-guard');
const srcDir = path.join(pluginDir, 'src');

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (/\.(ts|tsx|mts|cts)$/.test(entry.name)) out.push(full);
  }
  return out;
}

function specifiers(text: string): string[] {
  const found: string[] = [];
  for (const pattern of [
    /\bfrom\s+['"]([^'"]+)['"]/g,
    /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    /\bimport\s*['"]([^'"]+)['"]/g,
  ]) {
    for (const match of text.matchAll(pattern)) {
      if (match[1] !== undefined) found.push(match[1]);
    }
  }
  return found;
}

describe('delete-guard layering', () => {
  it('only imports relative modules and node: builtins', () => {
    const bad: string[] = [];
    for (const file of walk(srcDir)) {
      for (const specifier of specifiers(fs.readFileSync(file, 'utf8'))) {
        if (specifier.startsWith('node:')) continue;
        if (specifier.startsWith('.')) {
          const resolved = path.resolve(path.dirname(file), specifier);
          const rel = path.relative(pluginDir, resolved);
          if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) bad.push(`${file} → ${specifier}`);
          continue;
        }
        bad.push(`${file} → ${specifier}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('uses .js extensions on relative imports', () => {
    const bad: string[] = [];
    for (const file of walk(srcDir)) {
      for (const specifier of specifiers(fs.readFileSync(file, 'utf8'))) {
        if (specifier.startsWith('.') && !specifier.endsWith('.js')) bad.push(`${file} → ${specifier}`);
      }
    }
    expect(bad).toEqual([]);
  });
});
