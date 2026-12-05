export type WorkflowTemplate = 'v3-blank' | 'v3-starter' | 'v3-governed';

export function workflowTemplate(name: string, wfTemplate: WorkflowTemplate) {
  const v3Blank = {
    schemaVersion: 3,
    name,
    nodes: [],
    edges: [],
  };
  const v3Starter = {
    schemaVersion: 3,
    name,
    nodes: [
      {
        id: 'start',
        kind: 'trigger.manual',
        version: 1,
        label: 'Manual Trigger',
        config: {
          inputSchema: {
            type: 'object',
            properties: {
              message: { type: 'string', minLength: 1, maxLength: 200 },
              amount: { type: 'string', pattern: '^[0-9]+(\\.[0-9]+)?$' },
            },
            required: ['message', 'amount'],
            additionalProperties: false,
          },
          helpText: 'Provide message and decimal amount (6 decimals).',
          defaultInput: { message: 'Invoice #101', amount: '12.50' },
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
              targetKey: 'summary',
              type: 'string',
              valueBinding: { kind: 'ref', nodeId: 'start', port: 'out', path: ['input', 'message'] },
            },
            {
              targetKey: 'amountBaseUnits',
              type: 'decimal',
              decimals: 6,
              valueBinding: { kind: 'ref', nodeId: 'start', port: 'out', path: ['input', 'amount'] },
            },
          ],
        },
        bindings: {},
        settings: { timeoutMs: 30000, maxAttempts: 1, retryBackoffMs: 0, onError: 'stop' },
      },
      {
        id: 'output',
        kind: 'data.output',
        version: 1,
        label: 'Output',
        config: {
          fields: [
            {
              targetKey: 'summary',
              valueBinding: { kind: 'ref', nodeId: 'transform', port: 'out', path: ['summary'] },
            },
            {
              targetKey: 'amountBaseUnits',
              valueBinding: { kind: 'ref', nodeId: 'transform', port: 'out', path: ['amountBaseUnits'] },
            },
          ],
        },
        bindings: {},
        settings: { timeoutMs: 30000, maxAttempts: 1, retryBackoffMs: 0, onError: 'stop' },
      },
    ],
    edges: [
      { id: 'e_start_transform', from: 'start', fromPort: 'out', to: 'transform', toPort: 'in' },
      { id: 'e_transform_output', from: 'transform', fromPort: 'out', to: 'output', toPort: 'in' },
    ],
  };
  const v3Governed = {
    schemaVersion: 3,
    name,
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
      expiryUnix: Math.floor(Date.now() / 1000) + 86400,
    },
    nodes: [
      {
        id: 'start',
        kind: 'trigger.manual',
        version: 1,
        label: 'Manual Trigger',
        config: { inputSchema: { type: 'object' } },
        bindings: {},
        settings: { timeoutMs: 30000, maxAttempts: 1, retryBackoffMs: 0, onError: 'stop' },
      },
      {
        id: 'pay_A',
        kind: 'chain.protectedPayment',
        version: 1,
        label: 'Payment A',
        config: {
          actionId: 'A',
          recipient: '0x3333333333333333333333333333333333333333',
          maxAmountBaseUnits: '20000000',
          riskPrompt: 'Verify payout A matches invoice.',
        },
        bindings: {},
        settings: { timeoutMs: 30000, maxAttempts: 1, retryBackoffMs: 0, onError: 'stop' },
      },
      {
        id: 'pay_B',
        kind: 'chain.protectedPayment',
        version: 1,
        label: 'Payment B',
        config: {
          actionId: 'B',
          recipient: '0x4444444444444444444444444444444444444444',
          maxAmountBaseUnits: '50000000',
          riskPrompt: 'Verify payout B after A settles.',
        },
        bindings: {},
        settings: { timeoutMs: 30000, maxAttempts: 1, retryBackoffMs: 0, onError: 'stop' },
      },
    ],
    edges: [
      { id: 'e_start_A', from: 'start', fromPort: 'out', to: 'pay_A', toPort: 'in' },
      { id: 'e_A_B', from: 'pay_A', fromPort: 'out', to: 'pay_B', toPort: 'in' },
    ],
  };
  return wfTemplate === 'v3-blank' ? v3Blank : wfTemplate === 'v3-starter' ? v3Starter : v3Governed;
}
