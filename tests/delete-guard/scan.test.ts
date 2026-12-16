import { describe, expect, it } from 'vitest';

import { analyzeToolCall, analyzePowerShellCommand, type ScanOptions } from '../../plugins/delete-guard/src/scan.js';

const HOME = 'C:\\Users\\tester';
const TEMP = 'C:\\Users\\tester\\AppData\\Local\\Temp';
const CWD = 'D:\\work';
const ENV = { USERPROFILE: HOME, HOME, TEMP, TMP: TEMP };

function options(extra: Partial<ScanOptions> = {}): ScanOptions {
  return {
    home: HOME,
    tempRoots: [TEMP],
    cwd: CWD,
    env: ENV,
    isDirectory: () => false,
    ...extra,
  };
}

function scan(command: string, extra: Partial<ScanOptions> = {}) {
  return analyzeToolCall('pwsh', { command }, options(extra));
}

describe('delete-guard PowerShell scan', () => {
  it('reports the $home automatic-variable collision before deletion', () => {
    const command = String.raw`$home = "C:\work\out\fakehome"
Remove-Item $home -Recurse -Force -ErrorAction SilentlyContinue`;
    const findings = scan(command);
    expect(findings.map(finding => finding.target)).toEqual([HOME]);
    expect(findings[0]?.origin).toBe('$home');
  });

  it('reports explicit home references and quoted wildcards', () => {
    expect(scan('Remove-Item $HOME -Recurse -Force').map(f => f.target)).toEqual([HOME]);
    expect(scan('Remove-Item "$HOME\\*" -Recurse -Force').map(f => f.target)).toEqual([HOME]);
    expect(scan('Remove-Item $env:USERPROFILE -Recurse -Force').map(f => f.target)).toEqual([HOME]);
  });

  it('reports C: directories but not other drives or the user temporary directory', () => {
    const risk = scan('Remove-Item C:\\Users\\tester\\project\\dist -Recurse -Force');
    expect(risk.map(f => f.target)).toEqual(['C:\\Users\\tester\\project\\dist']);
    expect(scan('Remove-Item D:\\build -Recurse -Force')).toEqual([]);
    expect(scan(`Remove-Item "${TEMP}\\build" -Recurse -Force`)).toEqual([]);
    expect(scan('Remove-Item $env:TEMP\\build -Recurse -Force')).toEqual([]);
  });

  it('treats only directory-capable removals as risk', () => {
    const file = 'C:\\Users\\tester\\file.txt';
    expect(scan(`Remove-Item "${file}" -Force`, { isDirectory: () => false })).toEqual([]);
    const folder = 'C:\\Users\\tester\\folder';
    const nonRecursive = scan(`Remove-Item "${folder}" -Force`, {
      isDirectory: path => path === folder,
    });
    expect(nonRecursive.map(f => f.target)).toEqual([folder]);
  });

  it('ignores -WhatIf and resolves ordinary single-value variables', () => {
    const dry = String.raw`$home = "C:\work\out\fakehome"
Remove-Item $home -Recurse -Force -WhatIf`;
    expect(scan(dry)).toEqual([]);
    const safe = String.raw`$target = "D:\cache"
Remove-Item $target -Recurse -Force`;
    expect(scan(safe)).toEqual([]);
    const risky = String.raw`$target = "C:\Users\tester\cache"
Remove-Item $target -Recurse -Force`;
    expect(scan(risky).map(f => f.target)).toEqual(['C:\\Users\\tester\\cache']);
  });

  it('does not let an assignment to an automatic variable hide the real home', () => {
    const command = String.raw`$home = "D:\fakehome"
Remove-Item $home -Recurse -Force`;
    expect(scan(command).map(f => f.target)).toEqual([HOME]);
  });

  it('handles -Path, aliases, paths with spaces and parentheses, and $PWD', () => {
    expect(scan('Remove-Item -Path C:\\Users\\tester\\cache -Rec -Force').map(f => f.target))
      .toEqual(['C:\\Users\\tester\\cache']);
    expect(scan('ri "C:\\Program Files (x86)\\MyApp" -Recurse -Force').map(f => f.target))
      .toEqual(['C:\\Program Files (x86)\\MyApp']);
    expect(scan('Remove-Item "$PWD\\dist" -Recurse -Force', { cwd: 'C:\\work' }).map(f => f.target))
      .toEqual(['C:\\work\\dist']);
  });

  it('read brackets/scriptblock statements so one-line if-blocks are scanned', () => {
    const command = String.raw`if (Test-Path $home) { Remove-Item $home -Recurse -Force }`;
    expect(scan(command).map(f => f.target)).toEqual([HOME]);
  });

  it('scans the reported mjs script that embeds the PowerShell command', () => {
    const incident = '$home = "C:\\work\\out\\fakehome"; Remove-Item $home -Recurse -Force';
    const script = `import { execSync } from 'node:child_process';\nexecSync(${JSON.stringify(incident)});\n`;
    const readFile = (file: string) => file === 'D:\\work\\cleanup.mjs' ? script : undefined;
    const findings = scan('node cleanup.mjs', { readFile });
    expect(findings.map(f => f.target)).toEqual([HOME]);
    expect(findings[0]?.source).toBe('script');
    expect(findings[0]?.scriptPath).toBe('D:\\work\\cleanup.mjs');
  });

  it('scans a PowerShell script launched through pwsh -File', () => {
    const script = String.raw`$home = "C:\work\out\fakehome"
Remove-Item $home -Recurse -Force`;
    const readFile = (file: string) => file === 'D:\\work\\cleanup.ps1' ? script : undefined;
    const findings = scan('pwsh -NoProfile -File cleanup.ps1', { readFile });
    expect(findings.map(f => f.target)).toEqual([HOME]);
    expect(findings[0]?.scriptPath).toBe('D:\\work\\cleanup.ps1');
  });

  it('scans Node fs.rmSync recursive deletion with a statically known home target', () => {
    const script = [
      "import { rmSync } from 'node:fs';",
      "import os from 'node:os';",
      "import path from 'node:path';",
      "rmSync(path.join(os.homedir(), 'cache'), { recursive: true, force: true });",
      '',
    ].join('\n');
    const readFile = (file: string) => file === 'D:\\work\\cleanup.mjs' ? script : undefined;
    expect(scan('node cleanup.mjs', { readFile }).map(f => f.target))
      .toEqual(['C:\\Users\\tester\\cache']);
  });

  it('does not report a Node recursive deletion inside the temporary directory or on D:', () => {
    const tempScript = [
      "import { rmSync } from 'node:fs';",
      "import os from 'node:os';",
      "import path from 'node:path';",
      "rmSync(path.join(os.tmpdir(), 'cache'), { recursive: true, force: true });",
      '',
    ].join('\n');
    const driveScript = [
      "import { rmSync } from 'node:fs';",
      "rmSync('D:\\\\build', { recursive: true, force: true });",
      '',
    ].join('\n');
    const readFile = (file: string) => {
      if (file === 'D:\\work\\temp.mjs') return tempScript;
      if (file === 'D:\\work\\drive.mjs') return driveScript;
      return undefined;
    };
    expect(scan('node temp.mjs', { readFile })).toEqual([]);
    expect(scan('node drive.mjs', { readFile })).toEqual([]);
  });

  it('scans Python shutil.rmtree with a resolvable home target', () => {
    const script = [
      'import os',
      'import shutil',
      "shutil.rmtree(os.path.join(os.path.expanduser('~'), 'cache'))",
      '',
    ].join('\n');
    const readFile = (file: string) => file === 'D:\\work\\cleanup.py' ? script : undefined;
    expect(scan('python cleanup.py', { readFile }).map(f => f.target)).toEqual([HOME]);
  });

  it('only inspects pwsh and leaves other tools alone', () => {
    expect(analyzeToolCall('read', { command: 'Remove-Item C:\\x -Recurse' }, options())).toEqual([]);
    expect(analyzeToolCall('pwsh', null, options())).toEqual([]);
  });
});

describe('delete-guard PowerShell command scan', () => {
  it('keeps the exact incident command reported as a direct command check', () => {
    const command = String.raw`$home = "C:\work\out\fakehome"
Remove-Item $home -Recurse -Force`;
    expect(analyzePowerShellCommand(command, options()).map(f => f.target)).toEqual([HOME]);
  });
});
