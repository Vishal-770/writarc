import crypto from 'node:crypto';
import { hashTypedData, recoverTypedDataAddress, type Address, type Hex } from 'viem';
import { runDistributedSign } from '@writarc/mpc-participant';
import { buildVaultDomain, INTENT_EIP712_TYPES, type VaultIntent } from '@writarc/policy-ir';
import type { IntentSigner } from './eoa.js';

export interface ThresholdSignerConfig {
  address: Address;
  keyId: string;
  peer0Url: string;
  peer1Url: string;
  hmac0: string;
  hmac1: string;
}

export class ThresholdECDSASigner implements IntentSigner {
  constructor(private readonly config: ThresholdSignerConfig) {}

  async getAddress(): Promise<Address> {
    return this.config.address;
  }

  async signIntent(chainId: number, vaultAddress: Address, intent: VaultIntent): Promise<Hex> {
    const domain = buildVaultDomain(chainId, vaultAddress);
    const digest = hashTypedData({
      domain,
      types: INTENT_EIP712_TYPES,
      primaryType: 'Intent',
      message: intent,
    });

    const sessionId = `mpc-${crypto.randomUUID()}`;
    const res = await runDistributedSign({
      sessionId,
      keyId: this.config.keyId,
      digest,
      context: {
        chainId,
        vaultAddress,
        typedIntent: {
          policyHash: intent.policyHash,
          runId: intent.runId,
          actionIndex: intent.actionIndex,
          account: intent.account,
          token: intent.token,
          recipient: intent.recipient,
          amount: intent.amount.toString(),
          deadline: intent.deadline.toString(),
        },
      },
      peer0Url: this.config.peer0Url,
      peer1Url: this.config.peer1Url,
      hmac0: this.config.hmac0,
      hmac1: this.config.hmac1,
    });

    const recovered = await recoverTypedDataAddress({
      domain,
      types: INTENT_EIP712_TYPES,
      primaryType: 'Intent',
      message: intent,
      signature: res.signature,
    });

    if (recovered.toLowerCase() !== this.config.address.toLowerCase()) {
      throw new Error(`Threshold signature recovery mismatch: ${recovered} != ${this.config.address}`);
    }

    return res.signature;
  }
}
