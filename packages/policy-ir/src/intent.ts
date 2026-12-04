import type { Address, Hex } from 'viem';

export const WORKFLOW_VAULT_EIP712_DOMAIN_NAME = 'GovernedWorkflowVault' as const;
export const WORKFLOW_VAULT_EIP712_DOMAIN_VERSION = '1' as const;

export const INTENT_EIP712_TYPES = {
  Intent: [
    { name: 'policyHash', type: 'bytes32' },
    { name: 'runId', type: 'bytes32' },
    { name: 'actionIndex', type: 'uint8' },
    { name: 'account', type: 'address' },
    { name: 'token', type: 'address' },
    { name: 'recipient', type: 'address' },
    { name: 'amount', type: 'uint256' },
    { name: 'deadline', type: 'uint256' },
  ],
} as const;

export const RISK_APPROVAL_EIP712_TYPES = {
  RiskApproval: [
    { name: 'intentHash', type: 'bytes32' },
    { name: 'allowed', type: 'bool' },
    { name: 'deadline', type: 'uint256' },
    { name: 'evidenceHash', type: 'bytes32' },
  ],
} as const;

export const HUMAN_APPROVAL_EIP712_TYPES = {
  HumanApproval: [
    { name: 'intentHash', type: 'bytes32' },
    { name: 'deadline', type: 'uint256' },
  ],
} as const;

export interface WorkflowVaultDomain {
  name: typeof WORKFLOW_VAULT_EIP712_DOMAIN_NAME;
  version: typeof WORKFLOW_VAULT_EIP712_DOMAIN_VERSION;
  chainId: number;
  verifyingContract: Address;
}

export interface VaultIntent {
  policyHash: Hex;
  runId: Hex;
  actionIndex: number;
  account: Address;
  token: Address;
  recipient: Address;
  amount: bigint;
  deadline: bigint;
}

export interface VaultRiskApproval {
  intentHash: Hex;
  allowed: boolean;
  deadline: bigint;
  evidenceHash: Hex;
}

export interface VaultHumanApproval {
  intentHash: Hex;
  deadline: bigint;
}

export function buildVaultDomain(chainId: number, vaultAddress: Address): WorkflowVaultDomain {
  return {
    name: WORKFLOW_VAULT_EIP712_DOMAIN_NAME,
    version: WORKFLOW_VAULT_EIP712_DOMAIN_VERSION,
    chainId,
    verifyingContract: vaultAddress,
  };
}
