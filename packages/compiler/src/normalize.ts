import { keccak256, stringToHex } from 'viem';
import {
  normalizeAddress,
  type NormalizedAction,
  type NormalizedIR,
  type SourcePolicy,
} from '@writarc/policy-ir';
import type { AnalyzedGraph } from './graph.js';

export function normalizePolicy(source: SourcePolicy, graph: AnalyzedGraph): NormalizedIR {
  const byId = new Map(source.actions.map((a) => [a.id, a]));

  const actions: NormalizedAction[] = graph.orderedIds.map((id, index) => {
    const src = byId.get(id)!;
    return {
      id: src.id,
      actionId: keccak256(stringToHex(src.id)),
      index,
      recipient: normalizeAddress(src.recipient),
      maxAmount: BigInt(src.maxAmount),
      requires: graph.sortedRequires[id],
      dependencyMask: graph.dependencyMasks[id],
    };
  });

  const signerScheme: 0 | 1 = source.actors.proposer.scheme === 'threshold-ecdsa-2of2' ? 1 : 0;

  return {
    schemaVersion: 1,
    chainId: source.chainId,
    account: normalizeAddress(source.account),
    token: normalizeAddress(source.token),
    actors: {
      nativeRequester: normalizeAddress(source.actors.requester),
      proposer: normalizeAddress(source.actors.proposer.address),
      signerScheme,
      schemeLabel: source.actors.proposer.scheme,
      riskSigner: normalizeAddress(source.actors.reviewer),
      humanApprover: normalizeAddress(source.actors.approver),
    },
    totalBudget: BigInt(source.totalBudget),
    expiry: BigInt(source.expiry),
    actions,
  };
}
