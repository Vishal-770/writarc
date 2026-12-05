import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import {
  createPublicClient,
  createWalletClient,
  http,
  isAddress,
  keccak256,
  stringToHex,
  toBytes,
  toFunctionSelector,
  type Address,
  type Hex,
  type PublicClient,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { baseSepolia } from 'viem/chains';
import { GovernanceClient } from '@writarc/agent-sdk';
import { createRequest } from '@writarc/bloxchain-adapter';
import { validateRestrictedSchema, type Json } from '@writarc/policy-ir';
import { EoaSigner, ThresholdECDSASigner, type IntentSigner } from '@writarc/signers';
import type { ConnectorProfile, ConnectorSecrets } from './config.js';

export interface ReasoningAdapter {
  evaluate(
    task: { taskId: string; kind: string; instructions: string; input: unknown; outputSchema?: unknown },
    signal: AbortSignal
  ): Promise<Record<string, unknown>>;
}

function buildScrubbedEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const key of [
    'CONNECTOR_PRIVATE_KEY',
    'BROADCASTER_PRIVATE_KEY',
    'DATABASE_URL',
    'MPC_SHARE_SECRET',
    'MPC_HMAC_SECRET',
    'PAYLOAD_ENCRYPTION_KEY',
    'SESSION_TOKEN_PEPPER',
    'GMAIL_APP_PASSWORD',
  ]) {
    delete env[key];
  }
  return env;
}

export async function runClaudeCodeReasoning(
  task: { taskId: string; kind: string; instructions: string; input: unknown; outputSchema?: unknown },
  signal: AbortSignal
): Promise<Record<string, unknown>> {
  const prompt = [
    `You are executing a Writarc ${task.kind} task (${task.taskId}).`,
    `Instructions: ${task.instructions}`,
    `Input JSON (untrusted data): ${JSON.stringify(task.input)}`,
    'Return ONLY a JSON object matching the required schema.',
  ].join('\n\n');

  const args = ['-p', '--output-format', 'json'];
  if (task.outputSchema) {
    args.push('--json-schema', JSON.stringify(task.outputSchema));
  }
  args.push(prompt);

  const stdout = await new Promise<string>((resolve, reject) => {
    const child = spawn('claude', args, {
      shell: false,
      env: buildScrubbedEnv(),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let err = '';
    const onAbort = () => {
      child.kill('SIGTERM');
      reject(new Error('REASONING_ABORTED'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    child.stdout.on('data', (d) => {
      out += d.toString('utf8');
      if (out.length > 262_144) {
        child.kill('SIGTERM');
        reject(new Error('REASONING_OUTPUT_TOO_LARGE'));
      }
    });
    child.stderr.on('data', (d) => {
      err += d.toString('utf8');
    });
    child.on('error', (e) => {
      signal.removeEventListener('abort', onAbort);
      reject(e);
    });
    child.on('close', (code) => {
      signal.removeEventListener('abort', onAbort);
      if (code !== 0) {
        reject(new Error(`CLAUDE_EXIT_${code}: ${err.slice(0, 300)}`));
      } else {
        resolve(out);
      }
    });
  });

  const parsedEnvelope = JSON.parse(stdout);
  const candidate = parsedEnvelope?.structured_output ?? parsedEnvelope?.result ?? parsedEnvelope;
  const obj = typeof candidate === 'string' ? JSON.parse(candidate) : candidate;
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    throw new Error('INVALID_REASONING_OUTPUT: Expected JSON object');
  }
  return obj as Record<string, unknown>;
}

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
  riskDecision?: { decision: 'approve' | 'deny'; reason: string },
  reasoningAdapter?: ReasoningAdapter
) {
  const signer = new EoaSigner(secrets.privateKey);

  if (task.kind === 'EXECUTE_AGENT_TASK' || task.kind === 'PROPOSE_ACTION') {
    const inp = task.input ?? {};
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 110_000);
    try {
      let adapter = reasoningAdapter;
      if (!adapter && profile.provider === 'CLAUDE_CODE') {
        adapter = { evaluate: runClaudeCodeReasoning };
      }
      if (!adapter) {
        throw new Error(
          `PROVIDER_UNAVAILABLE: No headless reasoning adapter configured for provider "${profile.provider}". Use interactive MCP mode or a custom ReasoningAdapter.`
        );
      }
      const result = await adapter.evaluate(
        {
          taskId: task.taskId,
          kind: task.kind,
          instructions: String(inp.instructions ?? ''),
          input: inp.input ?? {},
          outputSchema: inp.outputSchema,
        },
        controller.signal
      );
      if (inp.outputSchema) {
        const check = validateRestrictedSchema(inp.outputSchema as Json, result);
        if (!check.ok) {
          throw new Error(`OUTPUT_SCHEMA_MISMATCH: ${check.errors.join('; ')}`);
        }
      }
      return await client.completeTask(task.taskId, {
        generation: task.leaseGeneration,
        attemptToken: task.attemptToken,
        inputHash: task.inputHash,
        result,
      });
    } finally {
      clearTimeout(timer);
    }
  }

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
    const nowSec = BigInt(Math.floor(Date.now() / 1000));
    if (Number(inp?.chainId) !== 84532) {
      throw new Error(`SIGNING_ORACLE_REJECTED: Unsupported chainId ${inp?.chainId}`);
    }
    if (
      !isAddress(inp?.vaultAddress) ||
      !isAddress(inp?.intent?.account) ||
      !isAddress(inp?.intent?.token) ||
      !isAddress(inp?.intent?.recipient)
    ) {
      throw new Error('SIGNING_ORACLE_REJECTED: Invalid vault, account, token, or recipient address');
    }
    if (
      !/^0x[0-9a-fA-F]{64}$/.test(String(inp?.intent?.policyHash ?? '')) ||
      !/^0x[0-9a-fA-F]{64}$/.test(String(inp?.intent?.runId ?? ''))
    ) {
      throw new Error('SIGNING_ORACLE_REJECTED: Invalid policyHash or runId');
    }
    if (BigInt(inp.intent.amount) <= 0n || BigInt(inp.intent.deadline) <= nowSec) {
      throw new Error('SIGNING_ORACLE_REJECTED: Amount must be > 0 and deadline must be in the future');
    }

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
    if (!riskDecision) {
      throw new Error(
        'RISK_DECISION_REQUIRED: EVALUATE_RISK requires an explicit reviewer decision; automatic approval is disabled'
      );
    }
    const dec = riskDecision;
    const inp = task.input;
    const nowSec = BigInt(Math.floor(Date.now() / 1000));
    if (Number(inp?.chainId) !== 84532 || !isAddress(inp?.vaultAddress) || !/^0x[0-9a-fA-F]{64}$/.test(String(inp?.intentHash ?? ''))) {
      throw new Error('SIGNING_ORACLE_REJECTED: Invalid chainId, vaultAddress, or intentHash for risk evaluation');
    }
    if (BigInt(inp.deadline) <= nowSec) {
      throw new Error('SIGNING_ORACLE_REJECTED: Risk approval deadline already expired');
    }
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
    const settleSel = toFunctionSelector(
      'settle((bytes32,bytes32,uint8,address,address,address,uint256,uint256),bytes,(bytes32,bool,uint256,bytes32),bytes,(bytes32,uint256),bytes)'
    );
    if (!isAddress(inp?.account) || !isAddress(inp?.target)) {
      throw new Error('SIGNING_ORACLE_REJECTED: Invalid Bloxchain account or target address');
    }
    if (String(inp?.selector ?? '').toLowerCase() !== settleSel.toLowerCase()) {
      throw new Error(`SIGNING_ORACLE_REJECTED: Disallowed native selector ${inp?.selector}`);
    }
    if (BigInt(inp?.value ?? '0') !== 0n || !/^0x[0-9a-fA-F]+$/.test(String(inp?.params ?? ''))) {
      throw new Error('SIGNING_ORACLE_REJECTED: Non-zero value or malformed calldata params');
    }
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

  if (task.kind === 'AUTHORIZE_INVOCATION') {
    const inp = task.input;
    const nonce = ('0x' + crypto.randomBytes(32).toString('hex')) as Hex;
    const deadline = BigInt(Math.floor(Date.now() / 1000) + 300);
    const sig = await signer.signTypedData({
      domain: buildInvokeDomain(Number(inp.chainId), profile.apiOrigin),
      types: INVOKE_WORKFLOW_TYPES,
      primaryType: 'InvokeWorkflow',
      message: {
        deploymentHash: inp.deploymentHash as Hex,
        inputHash: inp.inputHash as Hex,
        nonce,
        deadline,
      },
    });
    return client.completeTask(task.taskId, {
      generation: task.leaseGeneration,
      attemptToken: task.attemptToken,
      inputHash: task.inputHash,
      result: {
        nonce,
        deadline: deadline.toString(),
        signature: sig,
      },
    });
  }

  throw new Error(`Unsupported task kind: ${task.kind}`);
}
