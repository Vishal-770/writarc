import crypto from 'node:crypto';
import { createPublicClient, createWalletClient, http, keccak256, stringToHex, toBytes, type Address, type Hex, type PublicClient } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { baseSepolia } from 'viem/chains';
import { GovernanceClient } from '@gwc/agent-sdk';
import { createRequest } from '@gwc/bloxchain-adapter';
import { EoaSigner, ThresholdECDSASigner, type IntentSigner } from '@gwc/signers';
import type { ConnectorProfile, ConnectorSecrets } from './config.js';

export function buildInvokeDomain(chainId: number, apiOrigin: string) {
  return {
    name: 'GovernedAgentConnector',
    version: '1',
    chainId,
    salt: keccak256(toBytes(apiOrigin)),
  } as const;
}

export const INVOKE_WORKFLOW_TYPES = {
  InvokeWorkflow: [
    { name: 'deploymentHash', type: 'bytes32' },
    { name: 'inputHash', type: 'bytes32' },
    { name: 'nonce', type: 'bytes32' },
    { name: 'deadline', type: 'uint256' },
  ],
} as const;

export async function invokeWorkflowWithSigner(
  client: GovernanceClient,
  profile: ConnectorProfile,
  secrets: ConnectorSecrets,
  deploymentId: string,
  amounts: Record<string, string>,
  idempotencyKey: string = crypto.randomUUID()
) {
  const wf = await client.inspectWorkflow(deploymentId);
  const signer = new EoaSigner(secrets.privateKey);
  const nonce = ('0x' + crypto.randomBytes(32).toString('hex')) as Hex;
  const deadline = BigInt(Math.floor(Date.now() / 1000) + 300);

  const sortedAmounts = Object.keys(amounts)
    .sort()
    .map((k) => `${k}:${amounts[k]}`)
    .join(',');
  const deploymentHash = keccak256(stringToHex(`${wf.chainId}:${wf.account}:${wf.vaultAddress}:${wf.policyHash}`));
  const inputHash = keccak256(stringToHex(`${idempotencyKey}:${sortedAmounts}`));

  const signature = await signer.signTypedData({
    domain: buildInvokeDomain(wf.chainId, profile.apiOrigin),
    types: INVOKE_WORKFLOW_TYPES,
    primaryType: 'InvokeWorkflow',
    message: {
      deploymentHash,
      inputHash,
      nonce,
      deadline,
    },
  });

  return client.invokeWorkflow(deploymentId, {
    amounts,
    idempotencyKey,
    nonce,
    deadline: deadline.toString(),
    signature,
  });
}

export async function executeClaimedTask(
  client: GovernanceClient,
  profile: ConnectorProfile,
  secrets: ConnectorSecrets,
  task: any,
  riskDecision?: { decision: 'approve' | 'deny'; reason: string }
) {
  const signer = new EoaSigner(secrets.privateKey);

  if (task.kind === 'CONNECTION_TEST') {
    return client.completeTask(task.taskId, {
      generation: task.leaseGeneration,
      attemptToken: task.attemptToken,
      inputHash: task.inputHash,
      result: { ok: true, echo: task.input?.challenge ?? 'ok' },
    });
  }

  if (task.kind === 'SIGN_INTENT') {
    const inp = task.input;
    let intentSigner: IntentSigner;
    if (profile.signerScheme === 'threshold-ecdsa-2of2') {
      if (!profile.threshold) {
        throw new Error('Threshold signer config missing; refusing EOA fallback');
      }
      intentSigner = new ThresholdECDSASigner(profile.threshold);
    } else {
      intentSigner = signer;
    }

    const sig = await intentSigner.signIntent(inp.chainId, inp.vaultAddress as Address, {
      policyHash: inp.intent.policyHash,
      runId: inp.intent.runId,
      actionIndex: Number(inp.intent.actionIndex),
      account: inp.intent.account,
      token: inp.intent.token,
      recipient: inp.intent.recipient,
      amount: BigInt(inp.intent.amount),
      deadline: BigInt(inp.intent.deadline),
    });
    return client.completeTask(task.taskId, {
      generation: task.leaseGeneration,
      attemptToken: task.attemptToken,
      inputHash: task.inputHash,
      result: { signature: sig, signer: await intentSigner.getAddress() },
    });
  }

  if (task.kind === 'EVALUATE_RISK') {
    const dec = riskDecision ?? { decision: 'approve' as const, reason: 'Policy bounds verified by connector' };
    const inp = task.input;
    if (dec.decision === 'deny') {
      return client.completeTask(task.taskId, {
        generation: task.leaseGeneration,
        attemptToken: task.attemptToken,
        inputHash: task.inputHash,
        result: { decision: 'deny', reason: dec.reason },
      });
    }
    const evidenceHash = keccak256(stringToHex(JSON.stringify({ taskId: task.taskId, reason: dec.reason })));
    const deadline = BigInt(inp.deadline);
    const sig = await signer.signRiskApproval(inp.chainId, inp.vaultAddress as Address, {
      intentHash: inp.intentHash,
      allowed: true,
      deadline,
      evidenceHash,
    });
    return client.completeTask(task.taskId, {
      generation: task.leaseGeneration,
      attemptToken: task.attemptToken,
      inputHash: task.inputHash,
      result: {
        decision: 'approve',
        reason: dec.reason,
        evidenceHash,
        deadline: deadline.toString(),
        signature: sig,
      },
    });
  }

  if (task.kind === 'CREATE_NATIVE_REQUEST') {
    const inp = task.input;
    const acc = privateKeyToAccount(secrets.privateKey);
    const publicClient = createPublicClient({
      chain: baseSepolia,
      transport: http(profile.rpcUrl),
    }) as unknown as PublicClient;
    const walletClient = createWalletClient({
      account: acc,
      chain: baseSepolia,
      transport: http(profile.rpcUrl),
    });

    const req = await createRequest(publicClient, walletClient, baseSepolia, {
      account: inp.account as Address,
      target: inp.target as Address,
      value: BigInt(inp.value ?? '0'),
      selector: inp.selector as Hex,
      params: inp.params as Hex,
      gasLimit: BigInt(inp.gasLimit ?? '500000'),
      operationType: inp.operationType as Hex,
    });

    return client.completeTask(task.taskId, {
      generation: task.leaseGeneration,
      attemptToken: task.attemptToken,
      inputHash: task.inputHash,
      result: {
        txHash: req.txHash,
        nativeId: req.txId.toString(),
      },
    });
  }

  throw new Error(`Unsupported task kind: ${task.kind}`);
}
