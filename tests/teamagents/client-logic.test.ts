// Client 侧纯逻辑直测（handoff client-logic 同款深度）：表单校验禁空白矩阵（与服务端
// validation.ts 逐条对齐）、预分组成员上移/下移、模型目录选项派生、三段式错误展示数据流、
// i18n 字典对齐 + 源码里静态 t('key') 全部有文案。不碰 DOM / fetch。
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import type { Role, Team } from '../../plugins/teamagents/src/db.js';
import { TEXTS, interpolate } from '../../plugins/teamagents/src/ui/i18n.js';
import {
  catalogEmpty,
  classifyTaError,
  editSwitchNeedsConfirm,
  effortOptionsFor,
  enabledRoles,
  isLatestLoad,
  isRoleFormDirty,
  isTeamFormDirty,
  modelOptionsFor,
  moveMember,
  parseSortInput,
  providerOptions,
  roleFormValues,
  roleModelLine,
  roleNameIssueText,
  selectableRoles,
  sortIssueText,
  splitEnabledMembers,
  teamFormValues,
  teamMemberIds,
  teamNameIssueText,
  validateRoleName,
  validateTeamName,
  type ModelCatalogEntry,
} from '../../plugins/teamagents/src/ui/logic.js';
import { TaHttpError, parseErrorTriple } from '../../plugins/teamagents/src/ui/ta-fetch.js';
import { readRoleInput, readTeamInput } from '../../plugins/teamagents/src/validation.js';

const NO_TRIPLE = { summary: null, hint: null, state: null } as const;

function role(overrides: Partial<Role> = {}): Role {
  return {
    id: 'role-a',
    name: 'Reviewer',
    description: '只读代码审查',
    prompt: '职责章程',
    provider: 'deepseek',
    model: 'glm-5',
    reasoningEffort: 'high',
    color: 'blue',
    // M11：头像字段（空串 = 自动；老数据/旧服务端缺该字段时按 '' 处理）
    avatar: '',
    sort: 0,
    enabled: true,
    lifecycle: 'resident',
    agentPreset: '',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('角色名禁空白校验（与服务端 \\s 规则一致）', () => {
  // 矩阵覆盖：空 / 纯空白 / 各种空白字符夹在名字里 / 合法名字（中英文数字连字符）
  const matrix: Array<[string, boolean]> = [
    ['', false],
    [' ', false],
    ['  ', false],
    ['\t', false],
    ['\n', false],
    ['Reviewer', true],
    ['评审员', true],
    ['R-1_dev', true],
    ['CodeReview2', true],
    ['a b', false],
    ['a\tb', false],
    ['a\nb', false],
    ['a\rb', false],
    ['全\u3000角', false], // 全角空格
    ['a\u00a0b', false], // 不换行空格（\s 覆盖）
    ['a\ufeffb', false], // BOM
  ];

  it('客户端规则：空 → required；含任意 \\s 空白 → whitespace；其余通过', () => {
    expect(validateRoleName('')).toBe('required');
    expect(validateRoleName(' ')).toBe('whitespace');
    expect(validateRoleName('a b')).toBe('whitespace');
    expect(validateRoleName('Reviewer')).toBeNull();
  });

  it('矩阵逐条与服务端 readRoleInput 同判（accept/reject 完全一致）', () => {
    for (const [name, accepted] of matrix) {
      let serverOk = true;
      try {
        readRoleInput({ name });
      } catch {
        serverOk = false;
      }
      expect({ name, serverOk, clientOk: validateRoleName(name) === null }, `name=${JSON.stringify(name)}`).toEqual({
        name,
        serverOk: accepted,
        clientOk: accepted,
      });
    }
  });
});

describe('分组名校验（必填非空，允许内部空白与重名）', () => {
  it('trim 后为空 → required；内部空白合法', () => {
    expect(validateTeamName('')).toBe('required');
    expect(validateTeamName('   ')).toBe('required');
    expect(validateTeamName('评审组')).toBeNull();
    expect(validateTeamName('two words')).toBeNull();
  });

  it('与服务端 readTeamInput 同判', () => {
    for (const [name, accepted] of [
      ['', false],
      [' ', false],
      ['评审组', true],
      ['a b', true],
    ] as Array<[string, boolean]>) {
      let serverOk = true;
      try {
        readTeamInput({ name });
      } catch {
        serverOk = false;
      }
      expect({ name, serverOk, clientOk: validateTeamName(name) === null }).toEqual({
        name,
        serverOk: accepted,
        clientOk: accepted,
      });
    }
  });
});

describe('排序输入收敛（parseSortInput）', () => {
  it('空/纯空白按缺省 0；整数原样；小数/字母/进制前缀拒绝', () => {
    expect(parseSortInput('')).toBe(0);
    expect(parseSortInput('   ')).toBe(0);
    expect(parseSortInput('0')).toBe(0);
    expect(parseSortInput('10')).toBe(10);
    expect(parseSortInput('-3')).toBe(-3);
    expect(parseSortInput('007')).toBe(7);
    expect(parseSortInput('1.5')).toBeNull();
    expect(parseSortInput('abc')).toBeNull();
    expect(parseSortInput('1e3')).toBeNull();
    expect(parseSortInput('0x10')).toBeNull();
    expect(parseSortInput('+5')).toBeNull();
  });
});

describe('预分组成员排序（上移/下移 → roleIds 顺序）', () => {
  it('上移：与前一位置交换', () => {
    expect(moveMember(['a', 'b', 'c'], 1, -1)).toEqual(['b', 'a', 'c']);
    expect(moveMember(['a', 'b', 'c'], 2, -1)).toEqual(['a', 'c', 'b']);
  });

  it('下移：与后一位置交换', () => {
    expect(moveMember(['a', 'b', 'c'], 0, 1)).toEqual(['b', 'a', 'c']);
    expect(moveMember(['a', 'b', 'c'], 1, 1)).toEqual(['a', 'c', 'b']);
  });

  it('越界（首行上移/末行下移/非法 index）原样返回，且返回新数组', () => {
    const source = ['a', 'b'];
    const up = moveMember(source, 0, -1);
    const down = moveMember(source, 1, 1);
    expect(up).toEqual(['a', 'b']);
    expect(down).toEqual(['a', 'b']);
    expect(up).not.toBe(source);
    expect(source).toEqual(['a', 'b']); // 入参不被原地修改
    expect(moveMember(['a'], 5, -1)).toEqual(['a']);
    expect(moveMember([], 0, 1)).toEqual([]);
  });

  it('selectableRoles：未入组角色按 roles 顺序返回', () => {
    const roles = [role({ id: 'r1', name: 'A', sort: 0 }), role({ id: 'r2', name: 'B', sort: 1 }), role({ id: 'r3', name: 'C', sort: 2 })];
    expect(selectableRoles(roles, ['r2']).map((r) => r.id)).toEqual(['r1', 'r3']);
    expect(selectableRoles(roles, []).map((r) => r.id)).toEqual(['r1', 'r2', 'r3']);
    expect(selectableRoles(roles, ['r1', 'r2', 'r3'])).toEqual([]);
  });
});

describe('模型目录 → 表单下拉选项', () => {
  const catalog: ModelCatalogEntry[] = [
    { provider: 'deepseek', model: 'glm-5', reasoningEfforts: ['low', 'high'] },
    { provider: 'deepseek', model: 'glm-5-air', reasoningEfforts: [] },
    { provider: 'openai', model: 'gpt-5', reasoningEfforts: ['medium'] },
  ];

  it('空串打头（跟随 Lead）+ provider 去重保持目录顺序', () => {
    expect(providerOptions(catalog, '')).toEqual(['', 'deepseek', 'openai']);
    expect(providerOptions([], '')).toEqual(['']);
  });

  it('当前值不在目录时补一项（编辑已有角色不静默重置）', () => {
    expect(providerOptions(catalog, 'anthropic')).toEqual(['', 'deepseek', 'openai', 'anthropic']);
    expect(providerOptions(catalog, 'deepseek')).toEqual(['', 'deepseek', 'openai']);
  });

  it('model 选项按 provider 过滤；provider 为空（跟随）时只剩跟随一项', () => {
    expect(modelOptionsFor(catalog, 'deepseek', '')).toEqual(['', 'glm-5', 'glm-5-air']);
    expect(modelOptionsFor(catalog, '', '')).toEqual(['']);
    expect(modelOptionsFor(catalog, 'deepseek', 'glm-old')).toEqual(['', 'glm-5', 'glm-5-air', 'glm-old']);
  });

  it('effort 选项按 provider+model 定位；档位去重；当前值兜底保留', () => {
    expect(effortOptionsFor(catalog, 'deepseek', 'glm-5', '')).toEqual(['', 'low', 'high']);
    expect(effortOptionsFor(catalog, 'deepseek', 'glm-5-air', '')).toEqual(['']);
    expect(effortOptionsFor(catalog, 'deepseek', 'glm-5', 'ultra')).toEqual(['', 'low', 'high', 'ultra']);
    expect(effortOptionsFor(catalog, '', '', '')).toEqual(['']);
  });

  it('目录为空判定（降级为自由文本输入的开关）', () => {
    expect(catalogEmpty([])).toBe(true);
    expect(catalogEmpty([{ provider: 'x', model: 'y', reasoningEfforts: [] }])).toBe(false);
  });
});

describe('三段式错误数据流（parseErrorTriple → classifyTaError → 展示模型）', () => {
  it('契约形状 → 三段式原样采信', () => {
    expect(parseErrorTriple({ error: { summary: '错在哪', hint: '正确姿势', state: '当前状态' } })).toEqual({
      summary: '错在哪',
      hint: '正确姿势',
      state: '当前状态',
    });
  });

  it('非契约形状一律 null（缺项/类型不对/空 summary/非对象/字符串）', () => {
    expect(parseErrorTriple({ error: { summary: 's', hint: 'h' } })).toBeNull(); // 缺 state
    expect(parseErrorTriple({ error: { summary: 1, hint: 'h', state: 't' } })).toBeNull();
    expect(parseErrorTriple({ error: { summary: '', hint: 'h', state: 't' } })).toBeNull();
    expect(parseErrorTriple({ error: 'nope' })).toBeNull();
    expect(parseErrorTriple({ ok: true })).toBeNull();
    expect(parseErrorTriple('plain')).toBeNull();
    expect(parseErrorTriple(null)).toBeNull();
    expect(parseErrorTriple(undefined)).toBeNull();
  });

  it('TaHttpError(4xx 带三段式) → kind=triple，三段原文齐全', () => {
    const view = classifyTaError(
      new TaHttpError(400, { summary: '角色名「A B」含空白字符', hint: '换一个名字', state: '当前共 0 个角色。' }),
    );
    expect(view).toEqual({
      kind: 'triple',
      summary: '角色名「A B」含空白字符',
      hint: '换一个名字',
      state: '当前共 0 个角色。',
      status: 400,
    });
  });

  it('网络失败（status=0）→ kind=network；无契约体的响应 → kind=unrecognized + HTTP 状态行', () => {
    expect(classifyTaError(new TaHttpError(0, NO_TRIPLE))).toMatchObject({ kind: 'network', status: 0 });
    expect(classifyTaError(new TaHttpError(503, NO_TRIPLE))).toMatchObject({
      kind: 'unrecognized',
      summary: 'HTTP 503',
      status: 503,
    });
    expect(classifyTaError(new TaHttpError(400, NO_TRIPLE))).toMatchObject({ kind: 'unrecognized', status: 400 });
  });

  it('非 TaHttpError（代码缺陷）→ kind=unknown，带原始 message', () => {
    expect(classifyTaError(new Error('boom'))).toMatchObject({ kind: 'unknown', summary: 'boom', status: -1 });
    expect(classifyTaError('raw string')).toMatchObject({ kind: 'unknown', summary: 'raw string' });
  });
});

describe('issue → 文案（与后端三段式前两段同构）', () => {
  const t = (key: string): string => interpolate(TEXTS.zh[key] ?? key);

  it('角色名两档 issue 的 summary/hint 都是完整文案', () => {
    for (const issue of ['required', 'whitespace'] as const) {
      const text = roleNameIssueText(issue, t);
      expect(text.summary.trim()).not.toBe('');
      expect(text.hint.trim()).not.toBe('');
    }
    expect(roleNameIssueText('whitespace', t).summary).toBe('角色名含空白字符（空格/全角空格/Tab/换行等）');
  });

  it('分组名与排序值的 issue 文案齐全', () => {
    expect(teamNameIssueText('required', t).summary).toBe('分组名不能为空');
    expect(sortIssueText(t).summary).toBe('排序值必须是整数');
  });
});

describe('卡片辅助', () => {
  it('roleModelLine：全空 = 跟随 Lead；否则拼非空段', () => {
    expect(roleModelLine({ provider: '', model: '' })).toEqual({ follow: true, line: '' });
    expect(roleModelLine({ provider: 'deepseek', model: 'glm-5' })).toEqual({ follow: false, line: 'deepseek · glm-5' });
    expect(roleModelLine({ provider: '', model: 'glm-5' })).toEqual({ follow: false, line: 'glm-5' });
  });

  it('teamMemberIds：按 sort 升序取 roleId（服务端已排，防御式再排）', () => {
    const team: Team = {
      id: 'team-1',
      name: '评审组',
      description: '',
      roles: [
        { roleId: 'r-b', name: 'B', description: '', color: 'blue', sort: 1 },
        { roleId: 'r-a', name: 'A', description: '', color: 'red', sort: 0 },
      ],
    };
    expect(teamMemberIds(team)).toEqual(['r-a', 'r-b']);
  });
});

describe('i18n 字典', () => {
  it('中英 key 完全对齐，且没有空文案', () => {
    const zh = Object.keys(TEXTS.zh).sort();
    const en = Object.keys(TEXTS.en).sort();
    expect(en).toEqual(zh);
    for (const key of zh) {
      expect(TEXTS.zh[key]?.trim(), key).not.toBe('');
      expect(TEXTS.en[key]?.trim(), key).not.toBe('');
    }
  });

  it('源码里静态 t(\'key\') 全部在字典内（缺 key 会把 key 本身甩给用户）', () => {
    const srcRoot = path.resolve(import.meta.dirname, '..', '..', 'plugins', 'teamagents', 'src');
    const files = [
      path.join(srcRoot, 'client.tsx'),
      ...fs.readdirSync(path.join(srcRoot, 'ui')).map((name) => path.join(srcRoot, 'ui', name)),
    ];
    const missing: string[] = [];
    for (const file of files) {
      if (!/\.(ts|tsx)$/.test(file)) continue;
      const text = fs.readFileSync(file, 'utf8');
      for (const match of text.matchAll(/\bt\(\s*'([^']+)'/g)) {
        const key = match[1];
        if (key === undefined) continue;
        if (!(key in TEXTS.zh)) missing.push(`${path.basename(file)} → ${key}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it('动态拼出的 issue key（form.nameError.<rule>.* 等）齐全', () => {
    for (const issue of ['required', 'whitespace']) {
      expect(TEXTS.zh[`form.nameError.${issue}.summary`], issue).toBeTruthy();
      expect(TEXTS.zh[`form.nameError.${issue}.hint`], issue).toBeTruthy();
      expect(TEXTS.en[`form.nameError.${issue}.summary`], issue).toBeTruthy();
    }
    expect(TEXTS.zh['team.nameError.required.summary']).toBeTruthy();
    expect(TEXTS.zh['form.sortError.summary']).toBeTruthy();
  });

  it('动态拼出的成员栏状态 key（members.status.<五态>，member-bar.tsx 模板串拼接）齐全', () => {
    for (const status of ['not_started', 'running', 'idle', 'ended', 'error'] as const) {
      expect(TEXTS.zh[`members.status.${status}`], status).toBeTruthy();
      expect(TEXTS.en[`members.status.${status}`], status).toBeTruthy();
    }
    expect(TEXTS.zh['members.model.follow']).toBeTruthy();
    expect(TEXTS.en['members.model.follow']).toBeTruthy();
  });

  it('interpolate：{name} 占位符替换；未知占位符原样保留', () => {
    expect(interpolate('已删除「{name}」', { name: 'Reviewer' })).toBe('已删除「Reviewer」');
    expect(interpolate('{a}-{b}', { a: 1, b: 2 })).toBe('1-2');
    expect(interpolate('{missing}')).toBe('{missing}');
    expect(interpolate('{missing}', { other: 1 })).toBe('{missing}');
  });
});

// ———————————————— M5 P1-6：角色 enabled 真生效（选择器过滤） ————————————————

describe('角色启用过滤（M5 P1-6）', () => {
  const roles = [
    role({ id: 'role-a', name: 'ActiveA' }),
    role({ id: 'role-b', name: 'PausedB', enabled: false }),
    role({ id: 'role-c', name: 'ActiveC' }),
  ];

  it('selectableRoles：停用角色不出现在候选里（未选的启用角色按 sort 顺序保留）', () => {
    expect(selectableRoles(roles, []).map((item) => item.id)).toEqual(['role-a', 'role-c']);
    expect(selectableRoles(roles, ['role-a']).map((item) => item.id)).toEqual(['role-c']);
  });

  it('enabledRoles：只留启用角色（已选中的停用角色不静默删，由表单展示层保留并标注）', () => {
    expect(enabledRoles(roles).map((item) => item.id)).toEqual(['role-a', 'role-c']);
    // 已选集合里的停用 id 仍留在表单 memberIds 里（selectableRoles 只看候选，不改已选）
    expect(selectableRoles(roles, ['role-b']).map((item) => item.id)).toEqual(['role-a', 'role-c']);
  });
});

// ———————————————— M5-1 复审 M5（英文复数改中性）/ I2（成员拆分） ————————————————

describe('M5 复审：英文文案去 (s) 直译', () => {
  it('英文字典里不再出现 member(s)/role(s)/team(s) 这类机器直译', () => {
    expect(JSON.stringify(TEXTS.en)).not.toContain('(s)');
    expect(TEXTS.en['roles.deleted.removed']).toContain('references removed');
    expect(TEXTS.en['hero.chip.manual']).toContain('roles');
    expect(TEXTS.en['teams.members.disabled']).toContain('disabled');
  });
});

describe('splitEnabledMembers（I2：卡片计数与 enable 实际编入一致）', () => {
  const members = [
    { roleId: 'role-a', name: 'A' },
    { roleId: 'role-b', name: 'B' },
    { roleId: 'role-c', name: 'C' },
  ];

  it('按启用集合拆成「会编入」与「会跳过」两组；保持名册顺序', () => {
    const split = splitEnabledMembers(members, new Set(['role-a', 'role-c']));
    expect(split.enabled.map((member) => member.roleId)).toEqual(['role-a', 'role-c']);
    expect(split.disabledCount).toBe(1);
  });

  it('全启用 → disabledCount 0；全停用 → enabled 空、全部计数', () => {
    expect(splitEnabledMembers(members, new Set(['role-a', 'role-b', 'role-c']))).toEqual({
      enabled: members,
      disabledCount: 0,
    });
    const none = splitEnabledMembers(members, new Set<string>());
    expect(none.enabled).toEqual([]);
    expect(none.disabledCount).toBe(3);
  });
});

// ———————————————— M5-2 P1-7：切换编辑对象前的脏检查 ————————————————

describe('角色表单脏检查（P1-7）', () => {
  it('初值：新建/编辑两形态与 RoleForm 的 useState 初值同源（排序是字符串、颜色有缺省、生命周期缺省 resident、头像缺省自动）', () => {
    expect(roleFormValues(null)).toEqual({
      name: '',
      description: '',
      prompt: '',
      provider: '',
      model: '',
      reasoningEffort: '',
      color: 'blue',
      avatar: '',
      sortText: '0',
      enabled: true,
      lifecycle: 'resident',
      agentPreset: '',
    });
    expect(roleFormValues(role())).toEqual({
      name: 'Reviewer',
      description: '只读代码审查',
      prompt: '职责章程',
      provider: 'deepseek',
      model: 'glm-5',
      reasoningEffort: 'high',
      color: 'blue',
      avatar: '',
      sortText: '0',
      enabled: true,
      lifecycle: 'resident',
      agentPreset: '',
    });
    // M8：编辑一次性任务成员时初值带出 task（脏检查不会把它当「改动」）
    const oneShot = role({ lifecycle: 'task' });
    expect(roleFormValues(oneShot).lifecycle).toBe('task');
    expect(isRoleFormDirty(oneShot, roleFormValues(oneShot))).toBe(false);
    // M9：绑定了 Agent preset 的角色初值带出 preset id（空串/缺省 = 继承 Lead）
    const presetBound = role({ agentPreset: 'cordis' });
    expect(roleFormValues(presetBound).agentPreset).toBe('cordis');
    expect(roleFormValues(role({ agentPreset: undefined })).agentPreset).toBe('');
  });

  it('逐字段判定：名称/描述/提示词/模型三项/颜色/排序文本/启用开关/生命周期/Agent 组合任一改动即脏', () => {
    const initial = role();
    const base = roleFormValues(initial);
    expect(isRoleFormDirty(initial, base)).toBe(false);
    const changes: Array<Partial<typeof base>> = [
      { name: 'Reviewer2' },
      { description: 'x' },
      { prompt: '改过的章程' },
      { provider: 'openai' },
      { model: '' },
      { reasoningEffort: 'low' },
      { color: 'red' },
      { sortText: '10' },
      { enabled: false },
      { lifecycle: 'task' },
      { agentPreset: 'cordis' },
    ];
    for (const change of changes) {
      expect(isRoleFormDirty(initial, { ...base, ...change }), JSON.stringify(change)).toBe(true);
    }
    // 非法排序文本也算改动（表单里确实有未保存的输入）
    expect(isRoleFormDirty(initial, { ...base, sortText: 'abc' })).toBe(true);
  });
});

describe('预分组表单脏检查（P1-7）', () => {
  const initial: Team = {
    id: 'team-1',
    name: '评审组',
    description: '代码评审阵容',
    roles: [
      { roleId: 'role-a', name: 'Reviewer', description: '', color: 'blue', sort: 0 },
      { roleId: 'role-b', name: 'Dev', description: '', color: 'green', sort: 1 },
    ],
  };

  it('初值：成员按 team_members.sort 归一（提交顺序即显示顺序）', () => {
    const values = teamFormValues(initial);
    expect(values.name).toBe('评审组');
    expect(values.description).toBe('代码评审阵容');
    expect(values.memberIds).toEqual(['role-a', 'role-b']);
    expect(isTeamFormDirty(initial, values)).toBe(false);
  });

  it('名称/描述/成员集合/成员顺序任一改动即脏', () => {
    const base = teamFormValues(initial);
    expect(isTeamFormDirty(initial, { ...base, name: 'x' })).toBe(true);
    expect(isTeamFormDirty(initial, { ...base, description: 'x' })).toBe(true);
    expect(isTeamFormDirty(initial, { ...base, memberIds: ['role-b', 'role-a'] })).toBe(true);
    expect(isTeamFormDirty(initial, { ...base, memberIds: ['role-a'] })).toBe(true);
    expect(isTeamFormDirty(initial, { ...base, memberIds: ['role-a', 'role-b', 'role-c'] })).toBe(true);
    expect(isTeamFormDirty(initial, { ...base, memberIds: ['role-a', 'role-b'] })).toBe(false);
  });

  // M13：分组成员级会话策略覆盖——旧数据全部跟随角色（''），单独改一个人的策略也算改动
  it('成员会话策略：旧数据初值全为跟随角色；只改一个成员的覆盖值即脏', () => {
    const base = teamFormValues(initial);
    expect(base.memberLifecycles).toEqual({ 'role-a': '', 'role-b': '' });
    expect(isTeamFormDirty(initial, { ...base, memberLifecycles: { ...base.memberLifecycles, 'role-a': 'task' } })).toBe(true);
    expect(isTeamFormDirty(initial, { ...base, memberLifecycles: { ...base.memberLifecycles, 'role-b': 'resident' } })).toBe(true);
  });
});

describe('编辑对象切换判定（P1-7）', () => {
  it('没在编辑 / 表单没改 / 点的就是当前对象 → 直接切（不打扰）', () => {
    expect(editSwitchNeedsConfirm(undefined, 'role-b', true)).toBe(false);
    expect(editSwitchNeedsConfirm('role-a', 'role-b', false)).toBe(false);
    expect(editSwitchNeedsConfirm('role-a', 'role-a', true)).toBe(false);
    expect(editSwitchNeedsConfirm(null, null, true)).toBe(false); // 新建 → 新建（同一表单）
  });

  it('编辑 A 时点 B / 点新建 → 需要确认', () => {
    expect(editSwitchNeedsConfirm('role-a', 'role-b', true)).toBe(true);
    expect(editSwitchNeedsConfirm('role-a', null, true)).toBe(true);
    expect(editSwitchNeedsConfirm(null, 'role-a', true)).toBe(true); // 新建表单有输入时点编辑
  });
});

// ———————————————— M5-2 P2 #7：配置页并发装载落库判定 ————————————————

describe('isLatestLoad（P2 #7：连点刷新不混批）', () => {
  it('只有最新一轮允许落地；过期的先发批次被丢弃', () => {
    expect(isLatestLoad(1, 1)).toBe(true);
    expect(isLatestLoad(1, 2)).toBe(false); // 先发的批次后落地：丢弃
    expect(isLatestLoad(2, 2)).toBe(true);
  });
});

// ———————————————— M5-2 P1-10：色板可读名 ————————————————

describe('色板可读名（P1-10）', () => {
  it('六个颜色 token 都有中英名字（role.color.<token>，radio 的 aria-label/title 用它）', () => {
    for (const token of ['blue', 'violet', 'green', 'amber', 'red', 'deepseek']) {
      expect(TEXTS.zh[`role.color.${token}`], token).toBeTruthy();
      expect(TEXTS.en[`role.color.${token}`], token).toBeTruthy();
    }
    expect(TEXTS.zh['form.color.hint']).toContain('色点');
  });
});
