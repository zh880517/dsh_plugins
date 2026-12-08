// 校验层守门（M13 / D60 追加面；M24 / D80 收口后重述）：分组输入的 members 形状（roleId 非空、
// lifecycle 三态白名单、去重保序）与 members / roleIds 二选一。`''` = 未覆盖（按常驻生效），
// 会话策略只在预分组里设置（角色输入已无 lifecycle）。纯逻辑直测：不碰库、不碰宿主。
import { describe, expect, it } from 'vitest';
import {
  FieldValidationError,
  readTeamInput,
  readTeamPatch,
  type ValidationIssue,
} from '../../plugins/teamagents/src/validation.js';

/** 取校验错误的三段式前两段（summary/hint）与字段名 */
function issueOf(fn: () => unknown): ValidationIssue {
  try {
    fn();
    expect.unreachable('应当抛 FieldValidationError');
  } catch (error) {
    expect(error).toBeInstanceOf(FieldValidationError);
    const issue = (error as FieldValidationError).issue;
    expect(issue.summary.length).toBeGreaterThan(0);
    expect(issue.hint.length).toBeGreaterThan(0);
    return issue;
  }
}

describe('readTeamInput / readTeamPatch：members（M13 / D60）', () => {
  it('缺省 members = []（旧请求 body 不带成员）；description / prompt 缺省空串（M16）；flowTemplate 缺省 null（M26）', () => {
    expect(readTeamInput({ name: '组' })).toEqual({ name: '组', description: '', prompt: '', flowTemplate: null, members: [] });
  });

  it('roleIds 旧入口归一成 members（lifecycle 一律 "" = 未覆盖 → 常驻），顺序保持', () => {
    expect(readTeamInput({ name: '组', roleIds: ['role-a', 'role-b'] })).toEqual({
      name: '组',
      description: '',
      prompt: '',
      flowTemplate: null,
      members: [
        { roleId: 'role-a', lifecycle: '' },
        { roleId: 'role-b', lifecycle: '' },
      ],
    });
  });

  it('members 三态：省略 = ""（未覆盖），显式 "" / task / resident 原样收敛；顺序即数组顺序', () => {
    expect(
      readTeamInput({
        name: '组',
        members: [
          { roleId: 'role-a', lifecycle: 'task' },
          { roleId: 'role-b' },
          { roleId: 'role-c', lifecycle: '' },
          { roleId: 'role-d', lifecycle: 'resident' },
        ],
      }).members,
    ).toEqual([
      { roleId: 'role-a', lifecycle: 'task' },
      { roleId: 'role-b', lifecycle: '' },
      { roleId: 'role-c', lifecycle: '' },
      { roleId: 'role-d', lifecycle: 'resident' },
    ]);
  });

  it('members 与 roleIds 同时给 → 拒绝（说明用 members 表达 override、roleIds 仅纯选择）', () => {
    const issue = issueOf(() => readTeamInput({ name: '组', roleIds: ['role-a'], members: [{ roleId: 'role-a' }] }));
    expect(issue.field).toBe('members');
    expect(issue.summary).toContain('members 与 roleIds 不能同时提供');
    expect(issue.hint).toContain('members');
    expect(issue.hint).toContain('roleIds');
  });

  it('members 非数组 / 项非对象 / roleId 缺失或空 / 重复 roleId → 拒绝且指明字段', () => {
    for (const members of ['x', 42, {}, [null], ['role-a'], [{ roleId: '' }], [{ roleId: 42 }], [{ lifecycle: 'task' }]]) {
      expect(() => readTeamInput({ name: '组', members })).toThrow(FieldValidationError);
    }
    const duplicate = issueOf(() => readTeamInput({ name: '组', members: [{ roleId: 'role-a' }, { roleId: 'role-a' }] }));
    expect(duplicate.field).toBe('members[1].roleId');
    expect(duplicate.summary).toContain('重复');
  });

  it('lifecycle 白名单：非 ""/task/resident（含 null、大小写变体、带空白、数字）→ 拒绝', () => {
    for (const lifecycle of ['TASK', 'Resident', ' resident', 'task ', null, 42, true, {}]) {
      const issue = issueOf(() => readTeamInput({ name: '组', members: [{ roleId: 'role-a', lifecycle }] }));
      expect(issue.field).toBe('members[0].lifecycle');
      expect(issue.summary).toContain('lifecycle 不合法');
      expect(issue.hint).toContain('task');
      expect(issue.hint).toContain('resident');
    }
  });

  it('members:null → []（清空成员）；update 的空 body 不产生 members 键（no-op）', () => {
    expect(readTeamInput({ name: '组', members: null }).members).toEqual([]);
    expect(readTeamPatch({})).toEqual({});
    expect(readTeamPatch({ name: '改名' })).toEqual({ name: '改名' });
  });

  it('readTeamPatch：roleIds / members 各自出现才写 patch，且**保留来源**（roleIds 不拍平成 members）', () => {
    // roleIds 是「纯选择」入口：patch 原样保留 roleIds，由 db 层按 roleId 沿用既有覆盖
    expect(readTeamPatch({ roleIds: ['role-a'] })).toEqual({ roleIds: ['role-a'] });
    expect(readTeamPatch({ roleIds: ['role-a', 'role-b'] })).toEqual({ roleIds: ['role-a', 'role-b'] });
    // members 是「显式覆盖」入口：patch 保留 members 三态
    expect(readTeamPatch({ members: [{ roleId: 'role-a', lifecycle: 'task' }] })).toEqual({
      members: [{ roleId: 'role-a', lifecycle: 'task' }],
    });
    expect(readTeamPatch({ members: [{ roleId: 'role-a' }] })).toEqual({ members: [{ roleId: 'role-a', lifecycle: '' }] });
    expect(() => readTeamPatch({ roleIds: ['role-a'], members: [{ roleId: 'role-a' }] })).toThrow(FieldValidationError);
    expect(() => readTeamPatch({ members: [{ roleId: 'role-a', lifecycle: 'nope' }] })).toThrow(FieldValidationError);
  });

  it('非对象请求体 / 缺 name 仍按原口径拒绝', () => {
    expect(() => readTeamInput(['x'])).toThrow(FieldValidationError);
    expect(() => readTeamPatch('x')).toThrow(FieldValidationError);
    expect(() => readTeamInput({ members: [{ roleId: 'role-a' }] })).toThrow(FieldValidationError);
  });
});

// M26 / D82：分组流程声明 `{roles:[角色名...], requireReview?: boolean}`——只声明角色集合，
// 不声明阶段顺序；空 roles 归一成 null（无流程），null 显式清空。
describe('readTeamInput / readTeamPatch：flowTemplate（M26 / D82）', () => {
  it('合法形态：roles 原样保序 + requireReview 缺省 false；空 roles / 显式 null = 无流程', () => {
    expect(readTeamInput({ name: '组', flowTemplate: { roles: ['方案细化', '代码开发'], requireReview: true } }).flowTemplate).toEqual({
      roles: ['方案细化', '代码开发'],
      requireReview: true,
    });
    expect(readTeamInput({ name: '组', flowTemplate: { roles: ['测试'] } }).flowTemplate).toEqual({ roles: ['测试'], requireReview: false });
    // 空数组 = 无流程（落库为 ''，开房不启用）；null 同样 = 清空
    expect(readTeamInput({ name: '组', flowTemplate: { roles: [], requireReview: true } }).flowTemplate).toBeNull();
    expect(readTeamInput({ name: '组', flowTemplate: null }).flowTemplate).toBeNull();
  });

  it('非对象 / roles 非数组 / 元素非法（非字符串、空串、含空白）/ 重复 / 超上限 → 三段式且指明字段', () => {
    for (const flowTemplate of ['x', 42, [], true]) {
      expect(issueOf(() => readTeamInput({ name: '组', flowTemplate })).field).toBe('flowTemplate');
    }
    expect(issueOf(() => readTeamInput({ name: '组', flowTemplate: { roles: 'Dev' } })).field).toBe('flowTemplate.roles');
    for (const roles of [[42], [''], [null], ['代 码开发']]) {
      expect(issueOf(() => readTeamInput({ name: '组', flowTemplate: { roles } })).field).toBe('flowTemplate.roles');
    }
    const duplicate = issueOf(() => readTeamInput({ name: '组', flowTemplate: { roles: ['Dev', 'Dev'] } }));
    expect(duplicate.field).toBe('flowTemplate.roles');
    expect(duplicate.summary).toContain('重复');
    // 上限 8 个角色（FLOW_ROLE_LIMIT）：第 9 个拒绝
    const nine = Array.from({ length: 9 }, (_unused, index) => `R${index}`);
    const tooMany = issueOf(() => readTeamInput({ name: '组', flowTemplate: { roles: nine } }));
    expect(tooMany.field).toBe('flowTemplate.roles');
    expect(tooMany.summary).toContain('8');
  });

  it('requireReview 非布尔 → 拒绝；readTeamPatch：省略无键、null 清空、给出则原样写回', () => {
    const bad = issueOf(() => readTeamInput({ name: '组', flowTemplate: { roles: ['Dev'], requireReview: 'yes' } }));
    expect(bad.field).toBe('flowTemplate.requireReview');

    // 省略 = 不改（patch 里没有该键，与 members/roleIds 同口径）
    expect(readTeamPatch({ name: '改名' })).not.toHaveProperty('flowTemplate');
    // null = 清空流程
    expect(readTeamPatch({ flowTemplate: null })).toEqual({ flowTemplate: null });
    // 合法声明原样进 patch（requireReview 缺省补 false）
    expect(readTeamPatch({ flowTemplate: { roles: ['Dev'] } })).toEqual({ flowTemplate: { roles: ['Dev'], requireReview: false } });
  });
});
