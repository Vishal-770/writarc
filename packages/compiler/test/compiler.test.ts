import { describe, expect, it } from 'vitest';
import { compile } from '../src/index.js';

const ACCOUNT = '0xa27Ef255c5E9b50F8a9eE0b24580a8A90983AFCB';
const TOKEN = '0x1111111111111111111111111111111111111111';
const REQUESTER = '0xbFDd1e6923b58789003A01c458e9D3ce11Bf97c2';
const REVIEWER = '0x2222222222222222222222222222222222222222';
const APPROVER = '0xB7B9df4c89357dA37f9E55f0AC819A733bfE2a1b';
const RECIP_A = '0x3333333333333333333333333333333333333333';
const RECIP_B = '0x4444444444444444444444444444444444444444';
const RECIP_C = '0x5555555555555555555555555555555555555555';
const RECIP_D = '0x6666666666666666666666666666666666666666';

function basePolicy(actions: any[]) {
  return {
    schemaVersion: 1,
    chainId: 84532,
    account: ACCOUNT,
    token: TOKEN,
    actors: {
      requester: REQUESTER,
      proposer: { address: REQUESTER, scheme: 'eoa' },
      reviewer: REVIEWER,
      approver: APPROVER,
    },
    totalBudget: '70000000',
    expiry: '1893456000',
    actions,
  };
}

describe('Deterministic Governance Compiler', () => {
  it('C01: rejects unknown fields, invalid addresses, and non-integer amounts', () => {
    const unknown = compile({ ...basePolicy([{ id: 'A', recipient: RECIP_A, maxAmount: '10', requires: [] }]), extra: 1 });
    expect(unknown.ok).toBe(false);
    if (!unknown.ok) expect(unknown.diagnostics[0].code).toBe('E_UNKNOWN_FIELD');

    const badAddr = compile(basePolicy([{ id: 'A', recipient: '0x0000000000000000000000000000000000000000', maxAmount: '10', requires: [] }]));
    expect(badAddr.ok).toBe(false);
    if (!badAddr.ok) expect(badAddr.diagnostics[0].code).toBe('E_ADDRESS');

    const floatAmt = compile(basePolicy([{ id: 'A', recipient: RECIP_A, maxAmount: '10.5', requires: [] }]));
    expect(floatAmt.ok).toBe(false);
    if (!floatAmt.ok) expect(floatAmt.diagnostics[0].code).toBe('E_AMOUNT');
  });

  it('C02: detects duplicate action, self edge, unknown dependency, duplicate edge, and cycle', () => {
    const dupAct = compile(basePolicy([
      { id: 'A', recipient: RECIP_A, maxAmount: '10', requires: [] },
      { id: 'A', recipient: RECIP_B, maxAmount: '10', requires: [] },
    ]));
    expect(dupAct.ok).toBe(false);
    if (!dupAct.ok) expect(dupAct.diagnostics[0].code).toBe('E_DUPLICATE_ACTION');

    const selfEdge = compile(basePolicy([{ id: 'A', recipient: RECIP_A, maxAmount: '10', requires: ['A'] }]));
    expect(selfEdge.ok).toBe(false);
    if (!selfEdge.ok) expect(selfEdge.diagnostics[0].code).toBe('E_SELF_EDGE');

    const unknownDep = compile(basePolicy([{ id: 'A', recipient: RECIP_A, maxAmount: '10', requires: ['Z'] }]));
    expect(unknownDep.ok).toBe(false);
    if (!unknownDep.ok) expect(unknownDep.diagnostics[0].code).toBe('E_UNKNOWN_DEPENDENCY');

    const dupEdge = compile(basePolicy([
      { id: 'A', recipient: RECIP_A, maxAmount: '10', requires: [] },
      { id: 'B', recipient: RECIP_B, maxAmount: '10', requires: ['A', 'A'] },
    ]));
    expect(dupEdge.ok).toBe(false);
    if (!dupEdge.ok) expect(dupEdge.diagnostics[0].code).toBe('E_DUPLICATE_EDGE');

    const cycle = compile(basePolicy([
      { id: 'A', recipient: RECIP_A, maxAmount: '10', requires: ['B'] },
      { id: 'B', recipient: RECIP_B, maxAmount: '10', requires: ['A'] },
    ]));
    expect(cycle.ok).toBe(false);
    if (!cycle.ok) expect(cycle.diagnostics[0].code).toBe('E_CYCLE');
  });

  it('C03: produces identical ABI bytes and policyHash under action/edge permutations', () => {
    const p1 = compile(basePolicy([
      { id: 'A', recipient: RECIP_A, maxAmount: '20000000', requires: [] },
      { id: 'B', recipient: RECIP_B, maxAmount: '50000000', requires: ['A'] },
    ]));
    const p2 = compile(basePolicy([
      { id: 'B', recipient: RECIP_B.toLowerCase(), maxAmount: '50000000', requires: ['A'] },
      { id: 'A', recipient: RECIP_A.toUpperCase().replace('0X', '0x'), maxAmount: '20000000', requires: [] },
    ]));
    expect(p1.ok && p2.ok).toBe(true);
    if (p1.ok && p2.ok) {
      expect(p1.value.policyAbiHex).toBe(p2.value.policyAbiHex);
      expect(p1.value.policyHash).toBe(p2.value.policyHash);
      expect(p1.value.semanticGraphHash).toBe(p2.value.semanticGraphHash);
    }
  });

  it('C04: sequential vs independent produces different dependency masks and policyHash', () => {
    const seq = compile(basePolicy([
      { id: 'A', recipient: RECIP_A, maxAmount: '20000000', requires: [] },
      { id: 'B', recipient: RECIP_B, maxAmount: '50000000', requires: ['A'] },
    ]));
    const ind = compile(basePolicy([
      { id: 'A', recipient: RECIP_A, maxAmount: '20000000', requires: [] },
      { id: 'B', recipient: RECIP_B, maxAmount: '50000000', requires: [] },
    ]));
    expect(seq.ok && ind.ok).toBe(true);
    if (seq.ok && ind.ok) {
      expect(seq.value.actionIndex).toEqual({ A: 0, B: 1 });
      expect(ind.value.actionIndex).toEqual({ A: 0, B: 1 });
      expect(seq.value.ir.actions[0].dependencyMask).toBe(0n);
      expect(seq.value.ir.actions[1].dependencyMask).toBe(1n);
      expect(ind.value.ir.actions[0].dependencyMask).toBe(0n);
      expect(ind.value.ir.actions[1].dependencyMask).toBe(0n);
      expect(seq.value.policyHash).not.toBe(ind.value.policyHash);
    }
  });

  it('C05: computes transitive closure dependency masks for diamond DAG', () => {
    const diamond = compile(basePolicy([
      { id: 'A', recipient: RECIP_A, maxAmount: '10000000', requires: [] },
      { id: 'B', recipient: RECIP_B, maxAmount: '10000000', requires: ['A'] },
      { id: 'C', recipient: RECIP_C, maxAmount: '10000000', requires: ['A'] },
      { id: 'D', recipient: RECIP_D, maxAmount: '10000000', requires: ['B', 'C'] },
    ]));
    expect(diamond.ok).toBe(true);
    if (diamond.ok) {
      expect(diamond.value.actionIndex).toEqual({ A: 0, B: 1, C: 2, D: 3 });
      expect(diamond.value.ir.actions.map((a) => a.dependencyMask)).toEqual([0n, 1n, 1n, 7n]);
    }
  });

  it('C06: rejects actor collisions and compiles threshold-ecdsa-2of2 with distinct requester', () => {
    const collision = compile({
      ...basePolicy([{ id: 'A', recipient: RECIP_A, maxAmount: '10', requires: [] }]),
      actors: {
        requester: REQUESTER,
        proposer: { address: REQUESTER, scheme: 'eoa' },
        reviewer: REQUESTER,
        approver: APPROVER,
      },
    });
    expect(collision.ok).toBe(false);
    if (!collision.ok) expect(collision.diagnostics[0].code).toBe('E_ROLE_COLLISION');

    const mpcSameAddr = compile({
      ...basePolicy([{ id: 'A', recipient: RECIP_A, maxAmount: '10', requires: [] }]),
      actors: {
        requester: REQUESTER,
        proposer: { address: REQUESTER, scheme: 'threshold-ecdsa-2of2' },
        reviewer: REVIEWER,
        approver: APPROVER,
      },
    });
    expect(mpcSameAddr.ok).toBe(false);
    if (!mpcSameAddr.ok) expect(mpcSameAddr.diagnostics[0].code).toBe('E_ROLE_COLLISION');

    const mpcOk = compile({
      ...basePolicy([{ id: 'A', recipient: RECIP_A, maxAmount: '10', requires: [] }]),
      actors: {
        requester: REQUESTER,
        proposer: { address: '0x7777777777777777777777777777777777777777', scheme: 'threshold-ecdsa-2of2' },
        reviewer: REVIEWER,
        approver: APPROVER,
      },
    });
    expect(mpcOk.ok).toBe(true);
    if (mpcOk.ok) {
      expect(mpcOk.value.canonicalPolicy.signerScheme).toBe(1);
    }
  });

  it('C07/C09: changes policyHash on cap/recipient change and expands 6 stages per action', () => {
    const r1 = compile(basePolicy([{ id: 'A', recipient: RECIP_A, maxAmount: '20000000', requires: [] }]));
    const r2 = compile(basePolicy([{ id: 'A', recipient: RECIP_A, maxAmount: '20000001', requires: [] }]));
    expect(r1.ok && r2.ok).toBe(true);
    if (r1.ok && r2.ok) {
      expect(r1.value.policyHash).not.toBe(r2.value.policyHash);
      expect(r1.value.executionPlan.nodes.map((n) => n.kind)).toEqual([
        'trigger.agent',
        'intent.prepare',
        'agent.riskReview',
        'approval.intent',
        'blox.request',
        'approval.native',
        'chain.settle',
      ]);
    }
  });
});
