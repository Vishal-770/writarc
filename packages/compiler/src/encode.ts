import { encodeAbiParameters, keccak256, stringToHex, type Hex } from 'viem';
import type { CanonicalPolicy, NormalizedIR } from '@writarc/policy-ir';

export const CANONICAL_POLICY_ABI = [
  { name: 'version', type: 'uint256' },
  { name: 'chainId', type: 'uint256' },
  { name: 'account', type: 'address' },
  { name: 'token', type: 'address' },
  { name: 'nativeRequester', type: 'address' },
  { name: 'proposer', type: 'address' },
  { name: 'riskSigner', type: 'address' },
  { name: 'humanApprover', type: 'address' },
  { name: 'signerScheme', type: 'uint8' },
  { name: 'totalBudget', type: 'uint256' },
  { name: 'expiry', type: 'uint256' },
  {
    name: 'actions',
    type: 'tuple[]',
    components: [
      { name: 'actionId', type: 'bytes32' },
      { name: 'recipient', type: 'address' },
      { name: 'maxAmount', type: 'uint256' },
      { name: 'dependencyMask', type: 'uint256' },
    ],
  },
] as const;

export function encodeCanonicalPolicy(ir: NormalizedIR): {
  canonicalPolicy: CanonicalPolicy;
  policyAbiHex: Hex;
  policyHash: Hex;
} {
  const canonicalActions = ir.actions.map((a) => ({
    actionId: a.actionId,
    recipient: a.recipient,
    maxAmount: a.maxAmount,
    dependencyMask: a.dependencyMask,
  }));

  const canonicalPolicy: CanonicalPolicy = {
    version: 1n,
    chainId: BigInt(ir.chainId),
    account: ir.account,
    token: ir.token,
    nativeRequester: ir.actors.nativeRequester,
    proposer: ir.actors.proposer,
    riskSigner: ir.actors.riskSigner,
    humanApprover: ir.actors.humanApprover,
    signerScheme: ir.actors.signerScheme,
    totalBudget: ir.totalBudget,
    expiry: ir.expiry,
    actions: canonicalActions,
  };

  const policyAbiHex = encodeAbiParameters(CANONICAL_POLICY_ABI, [
    canonicalPolicy.version,
    canonicalPolicy.chainId,
    canonicalPolicy.account,
    canonicalPolicy.token,
    canonicalPolicy.nativeRequester,
    canonicalPolicy.proposer,
    canonicalPolicy.riskSigner,
    canonicalPolicy.humanApprover,
    canonicalPolicy.signerScheme,
    canonicalPolicy.totalBudget,
    canonicalPolicy.expiry,
    canonicalPolicy.actions,
  ]);

  const policyHash = keccak256(policyAbiHex);
  return { canonicalPolicy, policyAbiHex, policyHash };
}

function stableJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'bigint') return JSON.stringify(value.toString());
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => stableJson(v)).join(',')}]`;
  }
  const keys = Object.keys(value as Record<string, unknown>).sort((a, b) =>
    a < b ? -1 : a > b ? 1 : 0
  );
  const entries = keys.map(
    (k) => `${JSON.stringify(k)}:${stableJson((value as Record<string, unknown>)[k])}`
  );
  return `{${entries.join(',')}}`;
}

export function computeSemanticGraphHash(ir: NormalizedIR, compilerVersion: string): Hex {
  const payload = stableJson({ compilerVersion, ir });
  return keccak256(stringToHex(payload));
}
