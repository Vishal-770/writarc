import { describe, expect, it } from 'vitest';
import { getV3NodeHandler, type FrozenExecutionContext } from '../src/v3.js';

const baseCtx: FrozenExecutionContext = {
  runId: 'run-1',
  versionId: 'ver-1',
  graphHash: '0x1111',
  planHash: '0x2222',
  mode: 'LIVE',
  initiatedBy: 'user-1',
  receivedAt: '2026-12-04T00:00:00.000Z',
  triggerInput: { message: 'hello', amount: '12.34' },
  upstreamOutputs: {},
};

describe('V3 Runtime Node Handlers (Stage A)', () => {
  it('executes trigger.manual -> data.set -> data.output with exact decimal conversion', async () => {
    const trig = getV3NodeHandler('trigger.manual', 1)!;
    const setH = getV3NodeHandler('data.set', 1)!;
    const outH = getV3NodeHandler('data.output', 1)!;

    const trigRes = await trig.execute(baseCtx, {
      inputSchema: {
        type: 'object',
        properties: { message: { type: 'string' }, amount: { type: 'string' } },
        required: ['message', 'amount'],
        additionalProperties: false,
      },
    });
    expect(trigRes.state).toBe('succeeded');
    if (trigRes.state !== 'succeeded') return;

    const ctx2: FrozenExecutionContext = {
      ...baseCtx,
      upstreamOutputs: { start: { out: trigRes.output } },
    };
    const setRes = await setH.execute(ctx2, {
      fields: [
        {
          targetKey: 'greeting',
          type: 'string',
          valueBinding: { kind: 'ref', nodeId: 'start', port: 'out', path: ['input', 'message'] },
        },
        {
          targetKey: 'amountBaseUnits',
          type: 'decimal',
          decimals: 6,
          valueBinding: { kind: 'ref', nodeId: 'start', port: 'out', path: ['input', 'amount'] },
        },
        {
          targetKey: 'fallbackNote',
          type: 'string',
          valueBinding: {
            kind: 'ref',
            nodeId: 'start',
            port: 'out',
            path: ['input', 'missing'],
            optional: true,
            fallback: 'default-note',
          },
        },
      ],
    });
    expect(setRes.state).toBe('succeeded');
    if (setRes.state !== 'succeeded') return;
    expect(setRes.output).toEqual({
      greeting: 'hello',
      amountBaseUnits: '12340000',
      fallbackNote: 'default-note',
    });

    const ctx3: FrozenExecutionContext = {
      ...ctx2,
      upstreamOutputs: { ...ctx2.upstreamOutputs, transform: { out: setRes.output } },
    };
    const outRes = await outH.execute(ctx3, {
      fields: [
        {
          targetKey: 'amountBaseUnits',
          valueBinding: { kind: 'ref', nodeId: 'transform', port: 'out', path: ['amountBaseUnits'] },
        },
      ],
    });
    expect(outRes.state).toBe('succeeded');
    if (outRes.state !== 'succeeded') return;
    expect(outRes.output).toEqual({ amountBaseUnits: '12340000' });
  });

  it('rejects invalid trigger input, missing required ref, and precision loss', async () => {
    const trig = getV3NodeHandler('trigger.manual', 1)!;
    const badTrig = await trig.execute(
      { ...baseCtx, triggerInput: { wrong: 123 } },
      {
        inputSchema: {
          type: 'object',
          properties: { message: { type: 'string' } },
          required: ['message'],
          additionalProperties: false,
        },
      }
    );
    expect(badTrig.state).toBe('failed');

    const setH = getV3NodeHandler('data.set', 1)!;
    const missingRef = await setH.execute(baseCtx, {
      fields: [
        {
          targetKey: 'x',
          type: 'string',
          valueBinding: { kind: 'ref', nodeId: 'nonexistent', port: 'out', path: ['a'] },
        },
      ],
    });
    expect(missingRef.state).toBe('failed');
    if (missingRef.state === 'failed') expect(missingRef.code).toBe('INPUT_MISSING');

    const precisionLoss = await setH.execute(baseCtx, {
      fields: [
        {
          targetKey: 'x',
          type: 'decimal',
          decimals: 2,
          valueBinding: { kind: 'literal', value: '1.234' },
        },
      ],
    });
    expect(precisionLoss.state).toBe('failed');
    if (precisionLoss.state === 'failed') expect(precisionLoss.code).toBe('TYPE_CONVERSION_FAILED');
  });

  it('executes data.filter, logic.if, logic.switch, data.merge, and flow.stop', async () => {
    const filterH = getV3NodeHandler('data.filter', 1)!;
    const fRes = await filterH.execute(
      {
        ...baseCtx,
        upstreamOutputs: {
          src: { out: { rows: [{ id: 1, amt: '50' }, { id: 2, amt: '200' }, { id: 3, amt: '150' }] } },
        },
      },
      {
        arrayBinding: { kind: 'ref', nodeId: 'src', port: 'out', path: ['rows'] },
        path: ['amt'],
        op: 'gte',
        valueType: 'uint',
        compareValue: '150',
      }
    );
    expect(fRes.state).toBe('succeeded');
    if (fRes.state === 'succeeded') {
      expect((fRes.output as any).matchedCount).toBe(2);
    }

    const ifH = getV3NodeHandler('logic.if', 1)!;
    const ifTrue = await ifH.execute(baseCtx, {
      left: { kind: 'literal', value: '500' },
      op: 'gt',
      right: { kind: 'literal', value: '100' },
      valueType: 'uint',
    });
    expect(ifTrue.state).toBe('succeeded');
    if (ifTrue.state === 'succeeded') expect(ifTrue.activePorts).toEqual(['true']);

    const switchH = getV3NodeHandler('logic.switch', 1)!;
    const swRes = await switchH.execute(baseCtx, {
      valueBinding: { kind: 'literal', value: 'escalate' },
      cases: [{ id: 'c1', label: 'Escalate', value: 'escalate' }],
    });
    expect(swRes.state).toBe('succeeded');
    if (swRes.state === 'succeeded') expect(swRes.activePorts).toEqual(['c1']);

    const mergeH = getV3NodeHandler('data.merge', 1)!;
    const mRes = await mergeH.execute(
      {
        ...baseCtx,
        incomingPorts: {
          in_1: { state: 'ACTIVE', payload: { ok: true } },
          in_2: { state: 'INACTIVE', payload: null },
        },
      },
      { mode: 'selected-branch' }
    );
    expect(mRes.state).toBe('succeeded');
    if (mRes.state === 'succeeded') {
      expect(mRes.output).toEqual({ selectedPort: 'in_1', value: { ok: true } });
    }

    const stopH = getV3NodeHandler('flow.stop', 1)!;
    const stopRes = await stopH.execute(baseCtx, { scope: 'branch', result: 'stopped', reason: 'done' });
    expect(stopRes.state).toBe('succeeded');
    if (stopRes.state === 'succeeded') expect(stopRes.activePorts).toEqual([]);
  });
});
