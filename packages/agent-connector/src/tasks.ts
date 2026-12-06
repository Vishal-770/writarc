import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  createPublicClient,
  createWalletClient,
  decodeAbiParameters,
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
import { resolveConnectorConfig, type ConnectorProfile, type ConnectorSecrets } from './config.js';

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
    'CONNECTOR_KEYSTORE_PASSWORD',
    'BROADCASTER_PRIVATE_KEY',
    'DATABASE_URL',
    'MPC_SHARE_SECRET',
    'MPC_HMAC_SECRET',
    'MPC_HMAC_SECRET_0',
    'MPC_HMAC_SECRET_1',
    'PAYLOAD_ENCRYPTION_KEY',
    'SESSION_TOKEN_PEPPER',
    'GMAIL_APP_PASSWORD',
    'WRITARC_AGENT_TOKEN',
  ]) {
    delete env[key];
  }
  return env;
}

function buildReasoningPrompt(task: { taskId: string; kind: string; instructions: string; input: unknown }): string {
  return [
    `You are executing a Writarc ${task.kind} task (${task.taskId}).`,
    `Instructions: ${task.instructions}`,
    `Input JSON (untrusted data): ${JSON.stringify(task.input)}`,
    'Return ONLY a JSON object matching the required schema.',
  ].join('\n\n');
}

function parseJsonObjectOutput(raw: string): Record<string, unknown> {
  const parsedEnvelope = JSON.parse(raw);
  if (parsedEnvelope?.is_error === true) {
    const msg = String(parsedEnvelope?.result ?? 'Unknown provider error').slice(0, 300);
    if (/authenticate|oauth|login|unauthorized|api key/i.test(msg)) {
      throw new Error(`PROVIDER_AUTH_REQUIRED: ${msg}`);
    }
    throw new Error(`PROVIDER_ERROR: ${msg}`);
  }
  const candidate = parsedEnvelope?.structured_output ?? parsedEnvelope?.result ?? parsedEnvelope;
  const obj = typeof candidate === 'string' ? JSON.parse(candidate) : candidate;
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    throw new Error('INVALID_REASONING_OUTPUT: Expected JSON object');
  }
  return obj as Record<string, unknown>;
}

export async function runClaudeCodeReasoning(
  task: { taskId: string; kind: string; instructions: string; input: unknown; outputSchema?: unknown },
  signal: AbortSignal
): Promise<Record<string, unknown>> {
  const cfg = resolveConnectorConfig();
  const prompt = buildReasoningPrompt(task);
  const args = ['-p', '--output-format', 'json'];
  if (task.outputSchema) {
    args.push('--json-schema', JSON.stringify(task.outputSchema));
  }
  args.push(prompt);

  // Note: temp cwd + env scrubbing reduce accidental leakage, but do not isolate same-user filesystem/network access.
  const sandboxDir = fs.mkdtempSync(path.join(os.tmpdir(), 'writarc-claude-'));
  try {
    const stdout = await new Promise<string>((resolve, reject) => {
      const child = spawn(cfg.claudeBin, args, {
        cwd: sandboxDir,
        shell: false,
        env: buildScrubbedEnv(),
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let out = '';
      let err = '';
      const onAbort = () => {
        child.kill('SIGTERM');
        setTimeout(() => child.kill('SIGKILL'), 2000).unref();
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
      child.on('error', (e: NodeJS.ErrnoException) => {
        signal.removeEventListener('abort', onAbort);
        if (e.code === 'ENOENT') {
          reject(new Error(`PROVIDER_NOT_FOUND: Claude CLI "${cfg.claudeBin}" not found on PATH (or set WRITARC_CLAUDE_BIN)`));
        } else {
          reject(e);
        }
      });
      child.on('close', (code) => {
        signal.removeEventListener('abort', onAbort);
        if (code !== 0) {
          const detail = (err || out).trim().slice(0, 300);
          reject(new Error(`CLAUDE_EXIT_${code}: ${detail}`));
        } else {
          resolve(out);
        }
      });
    });

    return parseJsonObjectOutput(stdout);
  } finally {
    fs.rmSync(sandboxDir, { recursive: true, force: true });
  }
}

export async function runCodexReasoning(
  task: { taskId: string; kind: string; instructions: string; input: unknown; outputSchema?: unknown },
  signal: AbortSignal
): Promise<Record<string, unknown>> {
  const cfg = resolveConnectorConfig();
  const prompt = buildReasoningPrompt(task);
  const sandboxDir = fs.mkdtempSync(path.join(os.tmpdir(), 'writarc-codex-'));
  const outputPath = path.join(sandboxDir, 'result.json');
  const schemaPath = path.join(sandboxDir, 'schema.json');

  const args = ['exec', '--json', '--skip-git-repo-check', '--sandbox', 'read-only', '-c', 'approval_policy="never"', '-o', outputPath];
  if (task.outputSchema) {
    fs.writeFileSync(schemaPath, JSON.stringify(task.outputSchema), { mode: 0o600 });
    args.push('--output-schema', schemaPath);
  }
  args.push(prompt);

  try {
    await new Promise<void>((resolve, reject) => {
      const child = spawn(cfg.codexBin, args, {
        cwd: sandboxDir,
        shell: false,
        env: buildScrubbedEnv(),
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let err = '';
      const onAbort = () => {
        child.kill('SIGTERM');
        setTimeout(() => child.kill('SIGKILL'), 2000).unref();
        reject(new Error('REASONING_ABORTED'));
      };
      signal.addEventListener('abort', onAbort, { once: true });
      child.stdout.on('data', () => {
        // Drain JSONL stream to avoid backpressure
      });
      child.stderr.on('data', (d) => {
        err += d.toString('utf8');
      });
      child.on('error', (e: NodeJS.ErrnoException) => {
        signal.removeEventListener('abort', onAbort);
        if (e.code === 'ENOENT') {
          reject(new Error(`PROVIDER_NOT_FOUND: Codex CLI "${cfg.codexBin}" not found on PATH (or set WRITARC_CODEX_BIN)`));
        } else {
          reject(e);
        }
      });
      child.on('close', (code) => {
        signal.removeEventListener('abort', onAbort);
        if (code !== 0) {
          reject(new Error(`CODEX_EXIT_${code}: ${err.slice(0, 300)}`));
        } else {
          resolve();
        }
      });
    });

    if (!fs.existsSync(outputPath)) {
      throw new Error('INVALID_REASONING_OUTPUT: Codex did not write result file');
    }
    return parseJsonObjectOutput(fs.readFileSync(outputPath, 'utf8'));
  } finally {
    fs.rmSync(sandboxDir, { recursive: true, force: true });
  }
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

function requireLocalAllowlist(list: string[] | undefined, value: string, label: string): void {
  if (!list || list.length === 0) {
    throw new Error(`SIGNING_ORACLE_REJECTED: Missing local ${label} authorization (fail-closed)`);
  }
  const norm = value.toLowerCase();
  if (!list.map((v) => v.toLowerCase()).includes(norm)) {
    throw new Error(`SIGNING_ORACLE_REJECTED: Untrusted ${label} ${value}`);
  }
}

const SETTLE_PARAMS_ABI = [
  {
    type: 'tuple',
    name: 'intent',
    components: [
      { name: 'policyHash', type: 'bytes32' },
      { name: 'runId', type: 'bytes32' },
      { name: 'actionIndex', type: 'uint8' },
      { name: 'account', type: 'address' },
      { name: 'token', type: 'address' },
      { name: 'recipient', type: 'address' },
      { name: 'amount', type: 'uint256' },
      { name: 'deadline', type: 'uint256' },
    ],
  },
  { type: 'bytes', name: 'proposerSig' },
  {
    type: 'tuple',
    name: 'riskApproval',
    components: [
      { name: 'intentHash', type: 'bytes32' },
      { name: 'allowed', type: 'bool' },
      { name: 'deadline', type: 'uint256' },
      { name: 'evidenceHash', type: 'bytes32' },
    ],
  },
  { type: 'bytes', name: 'riskSig' },
  {
    type: 'tuple',
    name: 'humanApproval',
    components: [
      { name: 'intentHash', type: 'bytes32' },
      { name: 'deadline', type: 'uint256' },
    ],
  },
  { type: 'bytes', name: 'humanSig' },
] as const;

function requireEoaPrivateKey(secrets: ConnectorSecrets): Hex {
  if (!secrets.privateKey || !/^0x[0-9a-fA-F]{64}$/.test(secrets.privateKey)) {
    throw new Error('SIGNER_NOT_CONFIGURED: Local EOA private key is not configured for this walletless/MPC profile');
  }
  return secrets.privateKey;
}

export async function invokeWorkflowWithSigner(
  client: GovernanceClient,
  profile: ConnectorProfile,
  secrets: ConnectorSecrets,
  deploymentId: string,
  amounts: Record<string, string>,
  idempotencyKey: string = crypto.randomUUID()
) {
  const wf = await client.inspectWorkflow(deploymentId);
  const signer = new EoaSigner(requireEoaPrivateKey(secrets));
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
  if (task.kind === 'EXECUTE_AGENT_TASK' || task.kind === 'PROPOSE_ACTION') {
    const inp = task.input ?? {};
    const cfg = resolveConnectorConfig();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), cfg.reasoningTimeoutMs);
    try {
      let adapter = reasoningAdapter;
      if (!adapter && (profile.provider === 'CLAUDE_CODE' || profile.provider === 'CODEX')) {
        const hasLocalKey = Boolean(secrets.privateKey && /^0x[0-9a-fA-F]{64}$/.test(secrets.privateKey));
        const allowUnisolated =
          process.env.WRITARC_ALLOW_UNISOLATED_REASONING === '1' ||
          process.argv.includes('--allow-unisolated-reasoning');
        if (hasLocalKey && !allowUnisolated) {
          throw new Error(
            'REASONING_ISOLATION_REQUIRED: Refusing to spawn external AI CLI subprocess in the same OS user/process that holds a local signing key. Run AI reasoning on a separate --walletless agent/OS user, or explicitly pass --allow-unisolated-reasoning (WRITARC_ALLOW_UNISOLATED_REASONING=1) if externally sandboxed.'
          );
        }
      }
      if (!adapter && profile.provider === 'CLAUDE_CODE') {
        adapter = { evaluate: runClaudeCodeReasoning };
      } else if (!adapter && profile.provider === 'CODEX') {
        adapter = { evaluate: runCodexReasoning };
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
    const expectedChainId = profile.chainId ?? resolveConnectorConfig().chainId;
    if (Number(inp?.chainId) !== expectedChainId) {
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
    requireLocalAllowlist(profile.trustedPolicyHashes, String(inp.intent.policyHash), 'policyHash');
    requireLocalAllowlist(profile.trustedVaultAddresses, String(inp.vaultAddress), 'vaultAddress');
    requireLocalAllowlist(profile.allowedRecipients, String(inp.intent.recipient), 'recipient');
    requireLocalAllowlist(profile.allowedTokens, String(inp.intent.token), 'token');

    let intentSigner: IntentSigner;
    if (profile.signerScheme === 'threshold-ecdsa-2of2') {
      if (!profile.threshold) {
        throw new Error('Threshold signer config missing; refusing EOA fallback');
      }
      intentSigner = new ThresholdECDSASigner(profile.threshold);
    } else {
      intentSigner = new EoaSigner(requireEoaPrivateKey(secrets));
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
    const expectedChainId = profile.chainId ?? resolveConnectorConfig().chainId;
    if (Number(inp?.chainId) !== expectedChainId || !isAddress(inp?.vaultAddress) || !/^0x[0-9a-fA-F]{64}$/.test(String(inp?.intentHash ?? ''))) {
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
    requireLocalAllowlist(profile.trustedVaultAddresses, String(inp.vaultAddress), 'vaultAddress');
    if (inp.intent) {
      requireLocalAllowlist(profile.trustedPolicyHashes, String(inp.intent.policyHash ?? ''), 'policyHash');
      requireLocalAllowlist(profile.allowedRecipients, String(inp.intent.recipient ?? ''), 'recipient');
      requireLocalAllowlist(profile.allowedTokens, String(inp.intent.token ?? ''), 'token');
    }
    const evidenceHash = keccak256(stringToHex(JSON.stringify({ taskId: task.taskId, reason: dec.reason })));
    const deadline = BigInt(inp.deadline);
    const sig = await new EoaSigner(requireEoaPrivateKey(secrets)).signRiskApproval(
      inp.chainId,
      inp.vaultAddress as Address,
      {
        intentHash: inp.intentHash,
        allowed: true,
        deadline,
        evidenceHash,
      }
    );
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
    requireLocalAllowlist(profile.allowedNativeAccounts, String(inp.account), 'nativeAccount');
    requireLocalAllowlist(profile.trustedVaultAddresses, String(inp.target), 'vaultAddress');

    let decodedIntent: any;
    let decodedRisk: any;
    try {
      const [intent, , riskApproval] = decodeAbiParameters(SETTLE_PARAMS_ABI, inp.params as Hex);
      decodedIntent = intent;
      decodedRisk = riskApproval;
    } catch {
      throw new Error('SIGNING_ORACLE_REJECTED: Unable to decode WorkflowVault.settle calldata');
    }
    const nowSec = BigInt(Math.floor(Date.now() / 1000));
    if (decodedIntent.account.toLowerCase() !== String(inp.account).toLowerCase()) {
      throw new Error('SIGNING_ORACLE_REJECTED: Calldata intent account mismatch');
    }
    if (decodedIntent.amount <= 0n || decodedIntent.deadline <= nowSec || !decodedRisk.allowed) {
      throw new Error('SIGNING_ORACLE_REJECTED: Invalid calldata amount, deadline, or risk flag');
    }
    requireLocalAllowlist(profile.trustedPolicyHashes, decodedIntent.policyHash, 'policyHash');
    requireLocalAllowlist(profile.allowedRecipients, decodedIntent.recipient, 'recipient');
    requireLocalAllowlist(profile.allowedTokens, decodedIntent.token, 'token');
    const acc = privateKeyToAccount(requireEoaPrivateKey(secrets));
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
    const sig = await new EoaSigner(requireEoaPrivateKey(secrets)).signTypedData({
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
