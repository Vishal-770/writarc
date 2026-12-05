import crypto from 'node:crypto';
import { hashTypedData, recoverTypedDataAddress, type Address, type Hex } from 'viem';
import { buildVaultDomain, INTENT_EIP712_TYPES, type VaultIntent } from '@writarc/policy-ir';
import type { IntentSigner } from './eoa.js';

async function mpcRpc(url: string, path: string, body: unknown, hmacSecret: string): Promise<any> {
  const raw = JSON.stringify(body);
  const hmac = crypto.createHmac('sha256', hmacSecret).update(raw).digest('hex');
  const res = await fetch(`${url}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-mpc-hmac': hmac },
    body: raw,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(`MPC ${url}${path} -> ${res.status}: ${data.error ?? JSON.stringify(data)}`);
  }
  return data;
}

async function runDistributedSign(params: {
  sessionId: string;
  keyId: string;
  digest: Hex;
  peer0Url: string;
  peer1Url: string;
  hmac0: string;
  hmac1: string;
  context: unknown;
}): Promise<{ signature: Hex; address: Address }> {
  const [s0, s1] = await Promise.all([
    mpcRpc(params.peer0Url, '/sign/start', { sessionId: params.sessionId, keyId: params.keyId, digest: params.digest, context: params.context }, params.hmac0),
    mpcRpc(params.peer1Url, '/sign/start', { sessionId: params.sessionId, keyId: params.keyId, digest: params.digest, context: params.context }, params.hmac1),
  ]);
  const [r2_0, r2_1] = await Promise.all([
    mpcRpc(params.peer0Url, '/sign/round2', { sessionId: params.sessionId, peerMsg1: s1.msg1 }, params.hmac0),
    mpcRpc(params.peer1Url, '/sign/round2', { sessionId: params.sessionId, peerMsg1: s0.msg1 }, params.hmac1),
  ]);
  const [r3_0, r3_1] = await Promise.all([
    mpcRpc(params.peer0Url, '/sign/round3', { sessionId: params.sessionId, peerMsgs2: r2_1.msgs }, params.hmac0),
    mpcRpc(params.peer1Url, '/sign/round3', { sessionId: params.sessionId, peerMsgs2: r2_0.msgs }, params.hmac1),
  ]);
  const [r4_0, r4_1] = await Promise.all([
    mpcRpc(params.peer0Url, '/sign/round4', { sessionId: params.sessionId, peerMsgs3: r3_1.msgs, digest: params.digest }, params.hmac0),
    mpcRpc(params.peer1Url, '/sign/round4', { sessionId: params.sessionId, peerMsgs3: r3_0.msgs, digest: params.digest }, params.hmac1),
  ]);
  const combined = await mpcRpc(params.peer0Url, '/sign/combine', { sessionId: params.sessionId, peerLastMsgs: [r4_1.lastMsg] }, params.hmac0);
  return { signature: combined.signature as Hex, address: combined.address as Address };
}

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
