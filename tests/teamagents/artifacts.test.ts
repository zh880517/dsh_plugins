// 产物路径识别守门（M8 / T3，设计 §19.3 / D34）：extractArtifacts 只认「本会话临时目录下」
// 的路径——绝对前缀（Windows 反斜杠 / POSIX 斜杠 / 正斜杠写法 / 盘符大小写）与
// `.teamagents/<roomId>/` 相对前缀（归一成绝对路径）；代码块/行内代码内不识别；尾部标点
// （含全角括号/角引号）剥掉；相对路径逃出临时目录丢弃；去重保序；目录未就绪 → []。
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { extractArtifacts } from '../../plugins/teamagents/src/artifacts.js';

const ROOM_ID = 'room-1';
const WIN_SCRATCH = 'C:\\Users\\dev\\project\\.teamagents\\room-1';
const POSIX_SCRATCH = '/home/dev/project/.teamagents/room-1';

describe('extractArtifacts：绝对路径前缀', () => {
  it('Windows 反斜杠临时目录：正文里的绝对产物路径原样识别', () => {
    expect(extractArtifacts(`已完成，产物：${WIN_SCRATCH}\\out\\report.md`, WIN_SCRATCH, ROOM_ID)).toEqual([
      `${WIN_SCRATCH}\\out\\report.md`,
    ]);
  });

  it('POSIX 斜杠临时目录：绝对产物路径识别', () => {
    expect(extractArtifacts(`done -> ${POSIX_SCRATCH}/out/report.md`, POSIX_SCRATCH, ROOM_ID)).toEqual([
      `${POSIX_SCRATCH}/out/report.md`,
    ]);
  });

  it('同一行多个路径按出现顺序返回；目录本体（只写到临时目录）不算产物', () => {
    const text = `见 ${WIN_SCRATCH}\\a.md 与 ${WIN_SCRATCH}\\nested\\b.md，目录 ${WIN_SCRATCH} 本身不算。`;
    expect(extractArtifacts(text, WIN_SCRATCH, ROOM_ID)).toEqual([`${WIN_SCRATCH}\\a.md`, `${WIN_SCRATCH}\\nested\\b.md`]);
  });

  it('前缀必须处在 token 起点：更长 token 中间的路径不认', () => {
    expect(extractArtifacts(`xC:\\Users\\dev\\project\\.teamagents\\room-1\\a.md`, WIN_SCRATCH, ROOM_ID)).toEqual([]);
  });
});

describe('extractArtifacts：.teamagents/<roomId>/ 相对前缀', () => {
  it('相对路径归一到临时目录绝对路径（POSIX 斜杠写法）', () => {
    const text = '产物已写入 .teamagents/room-1/out/report.md';
    expect(extractArtifacts(text, WIN_SCRATCH, ROOM_ID)).toEqual([path.join(WIN_SCRATCH, 'out', 'report.md')]);
  });

  it('相对路径归一到临时目录绝对路径（Windows 反斜杠写法）', () => {
    const text = '产物已写入 .teamagents\\room-1\\out\\report.md';
    expect(extractArtifacts(text, WIN_SCRATCH, ROOM_ID)).toEqual([path.join(WIN_SCRATCH, 'out', 'report.md')]);
  });

  it('按房间 id 区分：别的房间的 .teamagents/ 前缀不认', () => {
    expect(extractArtifacts('.teamagents/room-999/a.md', WIN_SCRATCH, ROOM_ID)).toEqual([]);
  });

  it('绝对与相对混写：按正文出现顺序排序（不是先绝对后相对）', () => {
    const relative = '.teamagents/room-1/first.md';
    const absolute = `${WIN_SCRATCH}\\second.md`;
    const text = `先 ${relative} 再 ${absolute}`;
    expect(extractArtifacts(text, WIN_SCRATCH, ROOM_ID)).toEqual([path.join(WIN_SCRATCH, 'first.md'), absolute]);
  });
});

describe('extractArtifacts：代码段不识别（与 @ 路由同边界）', () => {
  it('围栏代码块里的路径不认', () => {
    const text = ['说明如下：', '```', `${WIN_SCRATCH}\\in-code.md`, '```', '正文结束'].join('\n');
    expect(extractArtifacts(text, WIN_SCRATCH, ROOM_ID)).toEqual([]);
  });

  it('行内代码里的路径不认', () => {
    expect(extractArtifacts(`执行 \`cat ${WIN_SCRATCH}\\inline.md\` 即可`, WIN_SCRATCH, ROOM_ID)).toEqual([]);
  });

  it('代码外的同一条路径照常识别（剥代码不误伤正文）', () => {
    const text = [`\`\`\`\n${WIN_SCRATCH}\\in-code.md\n\`\`\``, `真正的产物：${WIN_SCRATCH}\\real.md`].join('\n');
    expect(extractArtifacts(text, WIN_SCRATCH, ROOM_ID)).toEqual([`${WIN_SCRATCH}\\real.md`]);
  });
});

describe('extractArtifacts：尾部标点与边界字符', () => {
  it('中文句号/逗号/分号剥离', () => {
    const text = `产物：${WIN_SCRATCH}\\a.md。还有 ${WIN_SCRATCH}\\b.md，以及 ${WIN_SCRATCH}\\c.md；`;
    expect(extractArtifacts(text, WIN_SCRATCH, ROOM_ID)).toEqual([`${WIN_SCRATCH}\\a.md`, `${WIN_SCRATCH}\\b.md`, `${WIN_SCRATCH}\\c.md`]);
  });

  it('ASCII 标点/引号/右括号剥离（路径本体不受污染）', () => {
    const text = `见 ${WIN_SCRATCH}\\a.md, 以及 "${WIN_SCRATCH}\\b.md" 与 (${WIN_SCRATCH}\\c.md) 和 ${WIN_SCRATCH}\\d.md！`;
    expect(extractArtifacts(text, WIN_SCRATCH, ROOM_ID)).toEqual([
      `${WIN_SCRATCH}\\a.md`,
      `${WIN_SCRATCH}\\b.md`,
      `${WIN_SCRATCH}\\c.md`,
      `${WIN_SCRATCH}\\d.md`,
    ]);
  });

  it('尾部路径分隔符剥掉（只写到临时目录下的目录时归一为不带分隔符的路径）', () => {
    expect(extractArtifacts(`${WIN_SCRATCH}\\out\\`, WIN_SCRATCH, ROOM_ID)).toEqual([`${WIN_SCRATCH}\\out`]);
  });

  it('markdown 粗体/链接包住的路径识别（`**`/`]`/`)` 不当路径字符）', () => {
    const text = `**${WIN_SCRATCH}\\a.md** 和 [报告](${WIN_SCRATCH}\\b.md)`;
    expect(extractArtifacts(text, WIN_SCRATCH, ROOM_ID)).toEqual([`${WIN_SCRATCH}\\a.md`, `${WIN_SCRATCH}\\b.md`]);
  });
});

describe('extractArtifacts：去重与降级', () => {
  it('同一路径重复出现只留第一条（保序）', () => {
    const text = `${WIN_SCRATCH}\\a.md ${WIN_SCRATCH}\\b.md ${WIN_SCRATCH}\\a.md。`;
    expect(extractArtifacts(text, WIN_SCRATCH, ROOM_ID)).toEqual([`${WIN_SCRATCH}\\a.md`, `${WIN_SCRATCH}\\b.md`]);
  });

  it('同一路径的绝对/相对两种写法归一后去重（相对写法先出现则留相对归一路径）', () => {
    const text = `.teamagents/room-1/a.md 与 ${WIN_SCRATCH}\\a.md`;
    expect(extractArtifacts(text, WIN_SCRATCH, ROOM_ID)).toEqual([path.join(WIN_SCRATCH, 'a.md')]);
  });

  it('临时目录未就绪（scratchDir=null）→ []（相对路径也无从归一）', () => {
    expect(extractArtifacts(`产物 ${WIN_SCRATCH}\\a.md 与 .teamagents/room-1/a.md`, null, ROOM_ID)).toEqual([]);
  });

  it('空正文 / 无路径 / 临时目录空串 → []', () => {
    expect(extractArtifacts('', WIN_SCRATCH, ROOM_ID)).toEqual([]);
    expect(extractArtifacts('这次没有产物，只有一句话。', WIN_SCRATCH, ROOM_ID)).toEqual([]);
    expect(extractArtifacts(`${WIN_SCRATCH}\\a.md`, '', ROOM_ID)).toEqual([]);
  });

  it('非临时目录下的其它绝对路径不认（D34：不做任意路径猜测）', () => {
    expect(extractArtifacts('参考 /tmp/other/a.md 与 D:\\work\\other\\b.md', WIN_SCRATCH, ROOM_ID)).toEqual([]);
  });
});

// ---- T3 复审修复补充（全角包裹 / 前缀归一 / 越界守卫 / 反例 / 已知限制） ----------------

describe('extractArtifacts：全角括号与角引号包裹（T3 复审 1）', () => {
  it('全角括号包裹的绝对路径：右括号不污染路径', () => {
    expect(extractArtifacts(`（产物：${WIN_SCRATCH}\\a.md）`, WIN_SCRATCH, ROOM_ID)).toEqual([`${WIN_SCRATCH}\\a.md`]);
  });

  it('全角括号包裹的相对路径：右括号不污染路径，归一成绝对路径', () => {
    expect(extractArtifacts('（产物：.teamagents/room-1/a.md）', WIN_SCRATCH, ROOM_ID)).toEqual([path.join(WIN_SCRATCH, 'a.md')]);
  });

  it('「」『』角引号包裹的路径剥离引号', () => {
    const text = `「${WIN_SCRATCH}\\a.md」『${WIN_SCRATCH}\\b.md』`;
    expect(extractArtifacts(text, WIN_SCRATCH, ROOM_ID)).toEqual([`${WIN_SCRATCH}\\a.md`, `${WIN_SCRATCH}\\b.md`]);
  });
});

describe('extractArtifacts：绝对前缀归一（T3 复审 2）', () => {
  it('正斜杠写法的 Windows 路径识别，返回原文 token', () => {
    const token = 'C:/Users/dev/project/.teamagents/room-1/out/report.md';
    expect(extractArtifacts(`产物 ${token} 完成`, WIN_SCRATCH, ROOM_ID)).toEqual([token]);
  });

  it('盘符小写识别，返回原文 token', () => {
    const token = 'c:\\Users\\dev\\project\\.teamagents\\room-1\\out\\report.md';
    expect(extractArtifacts(`产物 ${token}`, WIN_SCRATCH, ROOM_ID)).toEqual([token]);
  });

  it('混合分隔符写法（反斜杠 + 正斜杠）识别', () => {
    const token = 'C:\\Users/dev\\project\\.teamagents\\room-1/out/report.md';
    expect(extractArtifacts(`产物 ${token}`, WIN_SCRATCH, ROOM_ID)).toEqual([token]);
  });

  it('非临时目录的相似前缀不认（归一不放大匹配面）', () => {
    expect(extractArtifacts('产物 C:/Users/dev/other/room-1/out/a.md', WIN_SCRATCH, ROOM_ID)).toEqual([]);
  });
});

describe('extractArtifacts：相对路径越界与守卫（T3 复审 3/4）', () => {
  it('相对路径 `../` 归一后逃出临时目录 → 丢弃', () => {
    expect(extractArtifacts('.teamagents/room-1/../other/a.md', WIN_SCRATCH, ROOM_ID)).toEqual([]);
  });

  it('相对前缀后必须紧跟分隔符：`.teamagents/room-10/a.md` 不认（room-1 前缀不误命中）', () => {
    expect(extractArtifacts('.teamagents/room-10/a.md', WIN_SCRATCH, ROOM_ID)).toEqual([]);
  });

  it('URL 里的 `.teamagents/` 不算（前缀不在 token 起点）', () => {
    expect(extractArtifacts('https://example.com/.teamagents/room-1/a.md', WIN_SCRATCH, ROOM_ID)).toEqual([]);
  });

  it('相对前缀前接路径字符（`docs/.teamagents/...`）不算', () => {
    expect(extractArtifacts('docs/.teamagents/room-1/a.md', WIN_SCRATCH, ROOM_ID)).toEqual([]);
  });
});

describe('extractArtifacts：已知限制（T3 复审 6，取舍固化）', () => {
  const SPACED_SCRATCH = 'C:\\Users\\dev\\my project\\.teamagents\\room-1';

  it('会话 cwd 含空格：绝对写法在空格处截断 → 不识别（固化取舍，不是回归）', () => {
    expect(extractArtifacts(`${SPACED_SCRATCH}\\out\\a.md`, SPACED_SCRATCH, ROOM_ID)).toEqual([]);
  });

  it('会话 cwd 含空格：相对写法不受影响（仍归一成含空格的绝对路径）', () => {
    expect(extractArtifacts('.teamagents/room-1/out/a.md', SPACED_SCRATCH, ROOM_ID)).toEqual([path.join(SPACED_SCRATCH, 'out', 'a.md')]);
  });
});
