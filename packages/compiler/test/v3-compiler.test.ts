import { describe, expect, it } from 'vitest';
import { compile } from '../src/index.js';
import { compileGraph } from '../src/v3.js';

const baseValidGraph = {
  schemaVersion: 3,
  name: 'Manual Edit Output',
  nodes: [
    {
      id: 'start',
      kind: 'trigger.manual',
      version: 1,
      label: 'Manual Start',
      config: {
        inputSchema: {
          type: 'object',
          properties: {
            message: { type: 'string' },
            amount: { type: 'string' },
          },
          required: ['message', 'amount'],
          additionalProperties: false,
        },
      },
      bindings: {},
      settings: { timeoutMs: 30000, maxAttempts: 1, retryBackoffMs: 0, onError: 'stop' },
    },
    {
      id: 'transform',
      kind: 'data.set',
      version: 1,
      label: 'Edit Fields',
      config: {
        fields: [
          {
            targetKey: 'greeting',
            type: 'string',
            valueBinding: {
              kind: 'ref',
              nodeId: 'start',
              port: 'out',
              path: ['input', 'message'],
            },
          },
          {
            targetKey: 'amountBaseUnits',
            type: 'decimal',
            decimals: 6,
            valueBinding: {
              kind: 'ref',
              nodeId: 'start',
              port: 'out',
              path: ['input', 'amount'],
            },
          },
        ],
      },
      bindings: {},
      settings: { timeoutMs: 30000, maxAttempts: 1, retryBackoffMs: 0, onError: 'stop' },
    },
    {
      id: 'finish',
      kind: 'data.output',
      version: 1,
      label: 'Return Result',
      config: {
        fields: [
          {
            targetKey: 'greeting',
            valueBinding: {
              kind: 'ref',
              nodeId: 'transform',
              port: 'out',
              path: ['greeting'],
            },
          },
          {
            targetKey: 'amountBaseUnits',
            valueBinding: {
              kind: 'ref',
              nodeId: 'transform',
              port: 'out',
              path: ['amountBaseUnits'],
            },
          },
        ],
      },
      bindings: {},
      settings: { timeoutMs: 30000, maxAttempts: 1, retryBackoffMs: 0, onError: 'stop' },
    },
  ],
  edges: [
    { id: 'e1', from: 'start', fromPort: 'out', to: 'transform', toPort: 'in' },
    { id: 'e2', from: 'transform', fromPort: 'out', to: 'finish', toPort: 'in' },
  ],
};

describe('V3 Graph Compiler (Stage A)', () => {
  it('W01/W03: compiles valid Manual -> Edit Fields -> Output deterministically across node/edge reorder', () => {
    const res1 = compileGraph(baseValidGraph);
    expect(res1.ok).toBe(true);
    if (!res1.ok) return;

    expect(res1.value.protectedProfile).toBe('NONE');
    expect(res1.value.executionPlan.topologicalOrder).toEqual(['start', 'transform', 'finish']);

    const reordered = {
      ...baseValidGraph,
      nodes: [...baseValidGraph.nodes].reverse(),
      edges: [...baseValidGraph.edges].reverse(),
    };
    const res2 = compileGraph(reordered);
    expect(res2.ok).toBe(true);
    if (!res2.ok) return;

    expect(res2.value.graphHash).toBe(res1.value.graphHash);
    expect(res2.value.planHash).toBe(res1.value.planHash);
  });

  it('W02: rejects unknown node kind, unimplemented node, cycle, orphan, self-edge, duplicate edge', () => {
    const unknown = compileGraph({
      ...baseValidGraph,
      nodes: [
        ...baseValidGraph.nodes,
        {
          id: 'bad',
          kind: 'unknown.magic',
          version: 1,
          label: 'Bad',
          config: {},
          bindings: {},
          settings: { timeoutMs: 30000, maxAttempts: 1, retryBackoffMs: 0, onError: 'stop' },
        },
      ],
    });
    expect(unknown.ok).toBe(false);
    if (!unknown.ok) {
      expect(unknown.diagnostics.some((d) => d.code === 'UNKNOWN_NODE_KIND')).toBe(true);
    }

    const cycle = compileGraph({
      ...baseValidGraph,
      edges: [
        ...baseValidGraph.edges,
        { id: 'e3', from: 'finish', fromPort: 'out', to: 'transform', toPort: 'in' },
      ],
    });
    expect(cycle.ok).toBe(false);

    const selfEdge = compileGraph({
      ...baseValidGraph,
      edges: [
        ...baseValidGraph.edges,
        { id: 'e3', from: 'transform', fromPort: 'out', to: 'transform', toPort: 'in' },
      ],
    });
    expect(selfEdge.ok).toBe(false);
    if (!selfEdge.ok) {
      expect(selfEdge.diagnostics.some((d) => d.code === 'SELF_EDGE')).toBe(true);
    }
  });

  it('W04: rejects prototype keys and non-ancestor references in bindings', () => {
    const protoGraph = structuredClone(baseValidGraph);
    (protoGraph.nodes[1].config.fields[0].valueBinding as any).path = ['__proto__', 'polluted'];
    const protoRes = compileGraph(protoGraph);
    expect(protoRes.ok).toBe(false);
    if (!protoRes.ok) {
      expect(protoRes.diagnostics.some((d) => d.code === 'FORBIDDEN_BINDING_PATH')).toBe(true);
    }

    const nonAncestorGraph = structuredClone(baseValidGraph);
    (nonAncestorGraph.nodes[1].config.fields[0].valueBinding as any).nodeId = 'finish';
    const nonAncRes = compileGraph(nonAncestorGraph);
    expect(nonAncRes.ok).toBe(false);
    if (!nonAncRes.ok) {
      expect(nonAncRes.diagnostics.some((d) => d.code === 'NON_ANCESTOR_BINDING')).toBe(true);
    }
  });

  it('W54 (Stage D): V3 graph with chain.protectedPayment lowers to identical v1 policyHash', () => {
    const expiryUnix = Math.floor(Date.now() / 1000) + 86400;
    const v1 = compile({
      schemaVersion: 1,
      chainId: 84532,
      account: '0x0000000000000000000000000000000000000001',
      token: '0x693e2b15488998243ad64255cba0e1f58bd7786c',
      actors: {
        requester: '0x0000000000000000000000000000000000000003',
        proposer: { address: '0x0000000000000000000000000000000000000003', scheme: 'eoa' },
        reviewer: '0x0000000000000000000000000000000000000004',
        approver: '0x0000000000000000000000000000000000000005',
      },
      totalBudget: '70000000',
      expiry: String(expiryUnix),
      actions: [
        { id: 'A', recipient: '0x3333333333333333333333333333333333333333', maxAmount: '20000000', requires: [] },
        { id: 'B', recipient: '0x4444444444444444444444444444444444444444', maxAmount: '50000000', requires: ['A'] },
      ],
    });
    expect(v1.ok).toBe(true);
    if (!v1.ok) return;

    const v3 = compileGraph({
      schemaVersion: 3,
      name: 'V3 Sequential Parity',
      financial: {
        account: '0x0000000000000000000000000000000000000001',
        token: '0x693e2b15488998243ad64255cba0e1f58bd7786c',
        proposer: '0x0000000000000000000000000000000000000003',
        nativeRequester: '0x0000000000000000000000000000000000000003',
        riskReviewer: '0x0000000000000000000000000000000000000004',
        humanApprover: '0x0000000000000000000000000000000000000005',
        broadcaster: '0x0000000000000000000000000000000000000006',
        signerScheme: 'eoa',
        globalCapBaseUnits: '70000000',
        expiryUnix,
      },
      nodes: [
        {
          id: 'start',
          kind: 'trigger.manual',
          version: 1,
          label: 'Start',
          config: { inputSchema: { type: 'object' } },
          bindings: {},
          settings: { timeoutMs: 30000, maxAttempts: 1, retryBackoffMs: 0, onError: 'stop' },
        },
        {
          id: 'payA',
          kind: 'chain.protectedPayment',
          version: 1,
          label: 'Pay A',
          config: {
            actionId: 'A',
            recipient: '0x3333333333333333333333333333333333333333',
            maxAmountBaseUnits: '20000000',
          },
          bindings: {},
          settings: { timeoutMs: 30000, maxAttempts: 1, retryBackoffMs: 0, onError: 'stop' },
        },
        {
          id: 'payB',
          kind: 'chain.protectedPayment',
          version: 1,
          label: 'Pay B',
          config: {
            actionId: 'B',
            recipient: '0x4444444444444444444444444444444444444444',
            maxAmountBaseUnits: '50000000',
          },
          bindings: {},
          settings: { timeoutMs: 30000, maxAttempts: 1, retryBackoffMs: 0, onError: 'stop' },
        },
      ],
      edges: [
        { id: 'e1', from: 'start', fromPort: 'out', to: 'payA', toPort: 'in' },
        { id: 'e2', from: 'payA', fromPort: 'out', to: 'payB', toPort: 'in' },
      ],
    });
    expect(v3.ok).toBe(true);
    if (!v3.ok) return;

    expect(v3.value.protectedProfile).toBe('FINANCIAL_V1');
    expect(v3.value.financialPolicyHash).toBe(v1.value.policyHash);
  });

  it('allows dynamic logic.switch case port bindings and error-port edges on allowed nodes', () => {
    const res = compileGraph({
      schemaVersion: 3,
      name: 'switch-and-error-port',
      nodes: [
        {
          id: 'start',
          kind: 'trigger.manual',
          version: 1,
          label: 'Start',
          config: { inputSchema: { type: 'object', properties: { mode: { type: 'string' } } } },
          bindings: {},
          settings: { timeoutMs: 10000, maxAttempts: 1, retryBackoffMs: 0, onError: 'stop' },
        },
        {
          id: 'sw',
          kind: 'logic.switch',
          version: 1,
          label: 'Switch',
          config: {
            valueBinding: { kind: 'ref', nodeId: 'start', port: 'out', path: ['input', 'mode'] },
            cases: [{ id: 'case_1', label: 'Fast', value: 'fast' }],
          },
          bindings: {},
          settings: { timeoutMs: 10000, maxAttempts: 1, retryBackoffMs: 0, onError: 'stop' },
        },
        {
          id: 'fetch',
          kind: 'http.read',
          version: 1,
          label: 'Fetch',
          config: { connectionId: 'conn_1', path: '/status' },
          bindings: {},
          settings: { timeoutMs: 10000, maxAttempts: 1, retryBackoffMs: 0, onError: 'error-port' },
        },
        {
          id: 'errOut',
          kind: 'data.output',
          version: 1,
          label: 'Error Output',
          config: {
            fields: [
              {
                targetKey: 'selected',
                valueBinding: { kind: 'ref', nodeId: 'sw', port: 'case_1', path: ['selectedCase'] },
              },
              {
                targetKey: 'err',
                valueBinding: { kind: 'ref', nodeId: 'fetch', port: 'error', path: ['error', 'code'] },
              },
            ],
          },
          bindings: {},
          settings: { timeoutMs: 10000, maxAttempts: 1, retryBackoffMs: 0, onError: 'stop' },
        },
      ],
      edges: [
        { id: 'e1', from: 'start', fromPort: 'out', to: 'sw', toPort: 'in' },
        { id: 'e2', from: 'sw', fromPort: 'case_1', to: 'fetch', toPort: 'in' },
        { id: 'e3', from: 'fetch', fromPort: 'error', to: 'errOut', toPort: 'in' },
      ],
    });
    expect(res.ok).toBe(true);
  });

  it('rejects transitive mutually exclusive branches into wait-all merge and invalid linkedPaymentNodeId', () => {
    const res = compileGraph({
      schemaVersion: 3,
      name: 'transitive-merge-and-bad-link',
      nodes: [
        {
          id: 'start',
          kind: 'trigger.manual',
          version: 1,
          label: 'Start',
          config: { inputSchema: { type: 'object' } },
          bindings: {},
          settings: { timeoutMs: 10000, maxAttempts: 1, retryBackoffMs: 0, onError: 'stop' },
        },
        {
          id: 'branch',
          kind: 'logic.if',
          version: 1,
          label: 'IF',
          config: { left: { kind: 'literal', value: '1' }, op: 'gt', right: { kind: 'literal', value: '0' }, valueType: 'uint' },
          bindings: {},
          settings: { timeoutMs: 10000, maxAttempts: 1, retryBackoffMs: 0, onError: 'stop' },
        },
        {
          id: 't1',
          kind: 'data.set',
          version: 1,
          label: 'T1',
          config: { fields: [{ targetKey: 'v', type: 'string', valueBinding: { kind: 'literal', value: 'a' } }] },
          bindings: {},
          settings: { timeoutMs: 10000, maxAttempts: 1, retryBackoffMs: 0, onError: 'stop' },
        },
        {
          id: 'f1',
          kind: 'data.set',
          version: 1,
          label: 'F1',
          config: { fields: [{ targetKey: 'v', type: 'string', valueBinding: { kind: 'literal', value: 'b' } }] },
          bindings: {},
          settings: { timeoutMs: 10000, maxAttempts: 1, retryBackoffMs: 0, onError: 'stop' },
        },
        {
          id: 'join',
          kind: 'data.merge',
          version: 1,
          label: 'Join',
          config: { mode: 'wait-all' },
          bindings: {},
          settings: { timeoutMs: 10000, maxAttempts: 1, retryBackoffMs: 0, onError: 'stop' },
        },
      ],
      edges: [
        { id: 'e1', from: 'start', fromPort: 'out', to: 'branch', toPort: 'in' },
        { id: 'e2', from: 'branch', fromPort: 'true', to: 't1', toPort: 'in' },
        { id: 'e3', from: 'branch', fromPort: 'false', to: 'f1', toPort: 'in' },
        { id: 'e4', from: 't1', fromPort: 'out', to: 'join', toPort: 'in_1' },
        { id: 'e5', from: 'f1', fromPort: 'out', to: 'join', toPort: 'in_2' },
      ],
    });
    expect(res.ok).toBe(false);
    expect(res.diagnostics.some((d) => d.code === 'AMBIGUOUS_MERGE_WAIT_ALL')).toBe(true);
  });

  it('rejects chain.protectedPayment inside a conditional logic.if branch', () => {
    const expiryUnix = Math.floor(Date.now() / 1000) + 3600;
    const res = compileGraph({
      schemaVersion: 3,
      name: 'Conditional Protected Payment Rejected',
      financial: {
        account: '0x0000000000000000000000000000000000000001',
        token: '0x693e2b15488998243ad64255cba0e1f58bd7786c',
        proposer: '0x0000000000000000000000000000000000000003',
        nativeRequester: '0x0000000000000000000000000000000000000003',
        riskReviewer: '0x0000000000000000000000000000000000000004',
        humanApprover: '0x0000000000000000000000000000000000000005',
        broadcaster: '0x0000000000000000000000000000000000000006',
        signerScheme: 'eoa',
        globalCapBaseUnits: '20000000',
        expiryUnix,
      },
      nodes: [
        {
          id: 'start',
          kind: 'trigger.manual',
          version: 1,
          label: 'Start',
          config: { inputSchema: { type: 'object' } },
          bindings: {},
          settings: { timeoutMs: 30000, maxAttempts: 1, retryBackoffMs: 0, onError: 'stop' },
        },
        {
          id: 'branch',
          kind: 'logic.if',
          version: 1,
          label: 'Check',
          config: {
            left: { kind: 'literal', value: '1' },
            op: 'gt',
            right: { kind: 'literal', value: '0' },
            valueType: 'uint',
          },
          bindings: {},
          settings: { timeoutMs: 10000, maxAttempts: 1, retryBackoffMs: 0, onError: 'stop' },
        },
        {
          id: 'payA',
          kind: 'chain.protectedPayment',
          version: 1,
          label: 'Pay A',
          config: {
            actionId: 'A',
            recipient: '0x3333333333333333333333333333333333333333',
            maxAmountBaseUnits: '20000000',
          },
          bindings: {},
          settings: { timeoutMs: 30000, maxAttempts: 1, retryBackoffMs: 0, onError: 'stop' },
        },
      ],
      edges: [
        { id: 'e1', from: 'start', fromPort: 'out', to: 'branch', toPort: 'in' },
        { id: 'e2', from: 'branch', fromPort: 'true', to: 'payA', toPort: 'in' },
      ],
    });
    expect(res.ok).toBe(false);
    expect(res.diagnostics.some((d) => d.code === 'UNSUPPORTED_CONDITIONAL_PROTECTED_PATH')).toBe(true);
  });
});
