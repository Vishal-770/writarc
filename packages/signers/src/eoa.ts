import {
  buildVaultDomain,
  HUMAN_APPROVAL_EIP712_TYPES,
  INTENT_EIP712_TYPES,
  RISK_APPROVAL_EIP712_TYPES,
  type VaultHumanApproval,
  type VaultIntent,
  type VaultRiskApproval,
} from '@writarc/policy-ir';
import type { Address, Hex, LocalAccount } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

export interface IntentSigner {
  getAddress(): Promise<Address>;
  signIntent(chainId: number, vaultAddress: Address, intent: VaultIntent): Promise<Hex>;
}

export class EoaSigner implements IntentSigner {
  private readonly account: LocalAccount;

  constructor(privateKey: Hex) {
    this.account = privateKeyToAccount(privateKey);
  }

  async getAddress(): Promise<Address> {
    return this.account.address;
  }

  async signIntent(chainId: number, vaultAddress: Address, intent: VaultIntent): Promise<Hex> {
    return this.account.signTypedData({
      domain: buildVaultDomain(chainId, vaultAddress),
      types: INTENT_EIP712_TYPES,
      primaryType: 'Intent',
      message: intent,
    });
  }

  async signRiskApproval(
    chainId: number,
    vaultAddress: Address,
    approval: VaultRiskApproval
  ): Promise<Hex> {
    return this.account.signTypedData({
      domain: buildVaultDomain(chainId, vaultAddress),
      types: RISK_APPROVAL_EIP712_TYPES,
      primaryType: 'RiskApproval',
      message: approval,
    });
  }

  async signHumanApproval(
    chainId: number,
    vaultAddress: Address,
    approval: VaultHumanApproval
  ): Promise<Hex> {
    return this.account.signTypedData({
      domain: buildVaultDomain(chainId, vaultAddress),
      types: HUMAN_APPROVAL_EIP712_TYPES,
      primaryType: 'HumanApproval',
      message: approval,
    });
  }

  async signTypedData(params: {
    domain: Record<string, unknown>;
    types: Record<string, ReadonlyArray<{ name: string; type: string }>>;
    primaryType: string;
    message: Record<string, unknown>;
  }): Promise<Hex> {
    return this.account.signTypedData(params as any);
  }
}
