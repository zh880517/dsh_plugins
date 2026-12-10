// 校验层守门（v1.14 / M28）：分组输入 `kind / graph / roleIds` 的形状与组合规则
// （flow 组必须带非空图、不许手选 roleIds；plain 组不许带图）、roleIds 去重保序、
// patch 只写出现的键。纯逻辑直测：不碰库、不碰宿主。
import { describe, expect, it } from 'vitest';
import { FieldValidationError, readTeamInput, readTeamPatch, type ValidationIssue } from '../../plugins/teamagents/src/validation.js';
import type { FlowGraph } from '../../plugins/teamagents/src/db.js';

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

/** 最小合法图：start → end */
function graph(): FlowGraph {
  return {
    nodes: [
      { id: 'n1', type: 'start', title: '开始', prompt: '', roles: [], position: { x: 40, y: 40 } },
      { id: 'n2', type: 'end', title: '结束', prompt: '', roles: [], position: { x: 300, y: 40 } },
    ],
    edges: [{ id: 'e1', from: 'n1', to: 'n2', branchKey: 'default', isDefault: true }],
  };
}

describe('readTeamInput：旧请求兼容与缺省值', () => {
  it('缺 name → 拒绝；缺省 kind=plain / graph=null / description / prompt 空串', () => {
    expect(issueOf(() => readTeamInput({})).field).toBe('name');
    expect(readTeamInput({ name: '组' })).toEqual({
      name: '组',
      description: '',
      prompt: '',
      kind: 'plain',
      graph: null,
    });
  });

  it('roleIds 原样保序；null = 清空；重复 / 非字符串项拒绝', () => {
    expect(readTeamInput({ name: '组', roleIds: ['role-b', 'role-a'] }).roleIds).toEqual(['role-b', 'role-a']);
    expect(readTeamInput({ name: '组', roleIds: null }).roleIds).toEqual([]);
    expect(issueOf(() => readTeamInput({ name: '组', roleIds: ['role-a', 'role-a'] })).field).toBe('roleIds');
    expect(issueOf(() => readTeamInput({ name: '组', roleIds: ['role-a', 42] })).field).toBe('roleIds');
  });
});

describe('readTeamInput：kind / graph', () => {
  it('kind 缺省 plain、显式 flow 合法（带图）；非法值拒绝', () => {
    expect(readTeamInput({ name: '组', kind: 'plain' }).kind).toBe('plain');
    const flow = readTeamInput({ name: '组', kind: 'flow', graph: graph() });
    expect(flow.kind).toBe('flow');
    expect(flow.graph).toEqual(graph());
    expect(issueOf(() => readTeamInput({ name: '组', kind: 'other' })).field).toBe('kind');
  });

  it('flow 缺图 / 空图 → 400；flow 带 roleIds → 400；plain 带图 → 400', () => {
    expect(issueOf(() => readTeamInput({ name: '组', kind: 'flow' })).summary).toContain('必须带流程图');
    expect(issueOf(() => readTeamInput({ name: '组', kind: 'flow', graph: null })).summary).toContain('必须带流程图');
    expect(issueOf(() => readTeamInput({ name: '组', kind: 'flow', graph: { nodes: [], edges: [] } })).summary).toContain('不能为空');
    expect(issueOf(() => readTeamInput({ name: '组', kind: 'flow', graph: graph(), roleIds: [] })).field).toBe('roleIds');
    expect(issueOf(() => readTeamInput({ name: '组', kind: 'plain', graph: graph() })).field).toBe('graph');
  });

  it('graph 形状不合法 → 指明字段（非对象 / 缺数组 / 节点或边形状不符）', () => {
    expect(issueOf(() => readTeamInput({ name: '组', kind: 'flow', graph: 'x' })).field).toBe('graph');
    expect(issueOf(() => readTeamInput({ name: '组', kind: 'flow', graph: { nodes: [] } })).field).toBe('graph');
    const badNode = issueOf(() => readTeamInput({ name: '组', kind: 'flow', graph: { nodes: [{ id: 'n1' }], edges: [] } }));
    expect(badNode.field).toBe('graph.nodes[0]');
    const badEdge = issueOf(() =>
      readTeamInput({ name: '组', kind: 'flow', graph: { nodes: graph().nodes, edges: [{ id: 'e1' }] } }),
    );
    expect(badEdge.field).toBe('graph.edges[0]');
  });

  it('graph 可选字段类型：label / description 非字符串、isDefault 非布尔 → 拒绝', () => {
    for (const edge of [
      { id: 'e1', from: 'n1', to: 'n2', branchKey: 'default', label: 42 },
      { id: 'e1', from: 'n1', to: 'n2', branchKey: 'default', description: 42 },
      { id: 'e1', from: 'n1', to: 'n2', branchKey: 'default', isDefault: 'yes' },
    ]) {
      expect(issueOf(() => readTeamInput({ name: '组', kind: 'flow', graph: { nodes: graph().nodes, edges: [edge] } })).field).toBe(
        'graph.edges[0]',
      );
    }
  });
});

describe('readTeamPatch：只写出现的键', () => {
  it('空 body = 空 patch；name/description/prompt 各自出现才写', () => {
    expect(readTeamPatch({})).toEqual({});
    expect(readTeamPatch({ name: '改名' })).toEqual({ name: '改名' });
    expect(readTeamPatch({ description: '说明' })).toEqual({ description: '说明' });
    expect(readTeamPatch({ prompt: ' 约定 ' })).toEqual({ prompt: '约定' });
  });

  it('kind / graph / roleIds 各自出现才写；kind 明确 plain 时带图拒绝', () => {
    expect(readTeamPatch({ kind: 'flow' })).toEqual({ kind: 'flow' });
    expect(readTeamPatch({ graph: graph() })).toEqual({ graph: graph() });
    expect(readTeamPatch({ graph: null })).toEqual({ graph: null });
    expect(readTeamPatch({ roleIds: ['role-a'] })).toEqual({ roleIds: ['role-a'] });
    expect(issueOf(() => readTeamPatch({ kind: 'plain', graph: graph() })).field).toBe('graph');
  });

  it('非法 kind / graph 形状拒绝；非对象请求体拒绝', () => {
    expect(issueOf(() => readTeamPatch({ kind: 'x' })).field).toBe('kind');
    expect(issueOf(() => readTeamPatch({ graph: 'x' })).field).toBe('graph');
    expect(() => readTeamPatch('x')).toThrow(FieldValidationError);
    expect(() => readTeamInput(['x'])).toThrow(FieldValidationError);
  });
});
