// @ 解析器守门（M2-2，设计 §9.2 + §17.8 极端形态）：纯函数直测，零库零宿主。
// 口径钉死（实现报告已记录，M4 路由直接沿用）：
// - 前缀只认 ASCII `@`（全角 `＠` 不触发）；mid-token 的 @（hi@Dev）不算。
// - token 与名册名严格相等（大小写不敏感）；`@名,`（结尾特殊字符）不是提及。
// - 名册名优先于特殊值（名册里有叫 Lead 的成员时 @Lead 解析为该成员）。
// - 归一：`所有人`/`all` → `all`；`Lead` → `lead`；输出去重保序（首次出现序）。
import { describe, expect, it } from 'vitest';
import { parseMentions } from '../../plugins/teamagents/src/mentions.js';

const ROSTER = ['Dev', 'Architect', '设计', 'QA'];

describe('parseMentions 基础矩阵（§9.2）', () => {
  it('无 @ → []', () => {
    expect(parseMentions('普通消息，没有提及', ROSTER)).toEqual([]);
    expect(parseMentions('', ROSTER)).toEqual([]);
  });

  it('单个 @：输出名册规范名', () => {
    expect(parseMentions('@Dev 请看看这段', ROSTER)).toEqual(['Dev']);
    expect(parseMentions('开工了 @设计', ROSTER)).toEqual(['设计']);
  });

  it('多 @：按首次出现顺序，去重', () => {
    expect(parseMentions('@Dev @Architect @dev 一起看', ROSTER)).toEqual(['Dev', 'Architect']);
    expect(parseMentions('@all @Dev @设计 @Dev', ROSTER)).toEqual(['all', 'Dev', '设计']);
  });

  it('大小写不敏感：命中给名册里的规范名', () => {
    expect(parseMentions('@DEV @architect', ROSTER)).toEqual(['Dev', 'Architect']);
  });

  it('@所有人 / @all / @ALL → 归一 all', () => {
    expect(parseMentions('@所有人 开会', ROSTER)).toEqual(['all']);
    expect(parseMentions('@all check now', ROSTER)).toEqual(['all']);
    expect(parseMentions('@ALL', ROSTER)).toEqual(['all']);
    expect(parseMentions('@所有人 @all', ROSTER)).toEqual(['all']);
  });

  it('@Lead / @LEAD → 归一 lead', () => {
    expect(parseMentions('@Lead 决定一下', ROSTER)).toEqual(['lead']);
    expect(parseMentions('@LEAD', ROSTER)).toEqual(['lead']);
  });

  it('混合：成员 + 特殊值按出现序混排', () => {
    expect(parseMentions('@Dev 看看 @Lead 拍板 @所有人 知悉', ROSTER)).toEqual(['Dev', 'lead', 'all']);
    // 中文标点粘连（无空白）：后段不是独立 token，不解析（按空白切段的字面口径）
    expect(parseMentions('@Dev 看看，@Lead 拍板', ROSTER)).toEqual(['Dev']);
  });

  it('@ 不存在的名 → 不算提及', () => {
    expect(parseMentions('@NoSuchRole 干活', ROSTER)).toEqual([]);
    expect(parseMentions('@dev1 @架构师', ROSTER)).toEqual([]);
  });

  it('名册为空：只剩特殊值可命中', () => {
    expect(parseMentions('@Dev 你好', [])).toEqual([]);
    expect(parseMentions('@Lead @all', [])).toEqual(['lead', 'all']);
  });
});

describe('parseMentions 极端形态（§17.8）', () => {
  it('token 结尾特殊字符（@名,）不命中——token 与名严格相等', () => {
    expect(parseMentions('@Dev, 请看', ROSTER)).toEqual([]);
    expect(parseMentions('(@Dev)', ROSTER)).toEqual([]);
    expect(parseMentions('@Dev。 @Dev！', ROSTER)).toEqual([]);
  });

  it('全角前缀（＠）不触发——只认 ASCII @（口径决策，报告已记录）', () => {
    expect(parseMentions('＠Dev 请看', ROSTER)).toEqual([]);
    expect(parseMentions('＠所有人', ROSTER)).toEqual([]);
  });

  it('裸 @ / @ 后跟空格：不是提及', () => {
    expect(parseMentions('结束 @', ROSTER)).toEqual([]);
    expect(parseMentions('@ 所有人 注意', ROSTER)).toEqual([]);
    expect(parseMentions('@@Dev', ROSTER)).toEqual([]); // token 是 @@Dev，@ 后是 @Dev，不匹配
  });

  it('mid-token 的 @（hi@Dev）不算——只认 token 开头', () => {
    expect(parseMentions('邮件 hi@Dev 抄送', ROSTER)).toEqual([]);
    expect(parseMentions('a@Dev@设计', ROSTER)).toEqual([]);
  });

  it('空白切段覆盖全角空格/Tab/换行（角色名不含空白的校验才成立）', () => {
    expect(parseMentions('@Dev\u3000@Architect', ROSTER)).toEqual(['Dev', 'Architect']);
    expect(parseMentions('@Dev\t@设计\n@QA', ROSTER)).toEqual(['Dev', '设计', 'QA']);
  });

  it('名册优先于特殊值：叫 Lead/all 的成员按成员解析', () => {
    expect(parseMentions('@Lead 拍板', ['Lead', 'Dev'])).toEqual(['Lead']);
    expect(parseMentions('@All 看看', ['All'])).toEqual(['All']);
    // 特殊值只在名册没有同名成员时兜底
    expect(parseMentions('@Lead 拍板', ['Dev'])).toEqual(['lead']);
  });

  it('中文名与大小写混用：toLowerCase 只影响 ASCII', () => {
    expect(parseMentions('@设计 @DESIGN', ['设计', 'Design'])).toEqual(['设计', 'Design']);
  });
});
