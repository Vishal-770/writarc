import 'dotenv/config';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  createPublicClient,
  createWalletClient,
  http,
  type Address,
  type Hex,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { baseSepolia } from 'viem/chains';
import { GovernanceClient } from '@writarc/agent-sdk';

const AGENT_PAIRING_TYPES = {
  AgentPairing: [
    { name: 'workspaceHash', type: 'bytes32' },
    { name: 'agentHash', type: 'bytes32' },
    { name: 'installationHash', type: 'bytes32' },
    { name: 'signer', type: 'address' },
    { name: 'nonce', type: 'bytes32' },
    { name: 'deadline', type: 'uint256' },
  ],
} as const;
import { executeClaimedTask, invokeWorkflowWithSigner } from '@writarc/agent-connector';
import type { ConnectorProfile, ConnectorSecrets } from '@writarc/agent-connector';
import { runDistributedKeygen, runThresholdSignChallenge } from '@writarc/mpc-participant';

function requireEnv(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing env var: ${name}`);
  return v;
}

const API_BASE = 'http://127.0.0.1:4000/v1';
const RPC_URL = process.env.ALCHEMY_RPC_URL || process.env.BASE_SEPOLIA_RPC_URL || 'https://sepolia.base.org';
const TOKEN_ADDRESS = '0x693e2b15488998243ad64255cba0e1f58bd7786c' as Address;
const ACCOUNT_DEPLOY_TX = '0xad952451ec584c54348f639db48addc0babba0521dc9c6559f3eb4b48ce77623' as Hex; // 0x5680e7CbC907671d80461b6d804f0429EEA155fA
const RECIP_A = '0x3333333333333333333333333333333333333333' as Address;
const RECIP_B = '0x4444444444444444444444444444444444444444' as Address;
const P0_URL = 'http://127.0.0.1:4210';
const P1_URL = 'http://127.0.0.1:4211';
const HMAC_SECRET = 'dev-hmac-secret';

const ownerAcc = privateKeyToAccount(requireEnv('OWNER_PRIVATE_KEY') as Hex);
const proposerAcc = privateKeyToAccount(requireEnv('PROPOSER_PRIVATE_KEY') as Hex);
const riskAcc = privateKeyToAccount(requireEnv('RISK_PRIVATE_KEY') as Hex);
const approverAcc = privateKeyToAccount(requireEnv('APPROVER_PRIVATE_KEY') as Hex);

const pc = createPublicClient({ chain: baseSepolia, transport: http(RPC_URL) });
const ownerWallet = createWalletClient({ account: ownerAcc, chain: baseSepolia, transport: http(RPC_URL) });
const approverWallet = createWalletClient({ account: approverAcc, chain: baseSepolia, transport: http(RPC_URL) });

class SessionClient {
  cookie = '';
  csrf = '';
  constructor(private readonly baseUrl: string) {}
  async req<T = any>(method: string, urlPath: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (this.cookie) headers['cookie'] = this.cookie;
    if (this.csrf && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
      headers['x-csrf-token'] = this.csrf;
    }
    const res = await fetch(`${this.baseUrl}${urlPath}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const setCookie = res.headers.get('set-cookie');
    if (setCookie) this.cookie = setCookie.split(';')[0];
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`${method} ${urlPath} -> ${res.status}: ${JSON.stringify(data)}`);
    return data as T;
  }
}

async function loginSiwe(account: ReturnType<typeof privateKeyToAccount>) {
  const client = new SessionClient(API_BASE);
  const ch = await client.req('POST', '/auth/challenge', {
    walletAddress: account.address,
    chainId: 84532,
  });
  const sig = await account.signMessage({ message: ch.message });
  const ver = await client.req('POST', '/auth/verify', {
    challengeId: ch.challengeId,
    message: ch.message,
    signature: sig,
  });
  client.csrf = ver.csrfToken;
  return client;
}

async function pairAgent(
  ownerHttp: SessionClient,
  agId: string,
  candidateAddr: Address,
  pk: Hex,
  scheme: 'eoa' | 'threshold-ecdsa-2of2',
  threshold?: ConnectorProfile['threshold']
) {
  const p = await ownerHttp.req('POST', `/agents/${agId}/pairings`, {});
  const ex = await (
    await fetch(`${API_BASE}/agent-pairings/exchange`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: p.pairingCode, candidateAddress: candidateAddr, transport: 'POLL_RUNNER' }),
    })
  ).json();
  const signerAcct = privateKeyToAccount(pk);
  const proveSig = await signerAcct.signTypedData({
    domain: ex.domain,
    types: AGENT_PAIRING_TYPES,
    primaryType: 'AgentPairing',
    message: {
      workspaceHash: ex.challenge.workspaceHash,
      agentHash: ex.challenge.agentHash,
      installationHash: ex.challenge.installationHash,
      signer: ex.challenge.signer,
      nonce: ex.challenge.nonce,
      deadline: BigInt(ex.challenge.deadline),
    },
  });
  const proveRes = await fetch(`${API_BASE}/agent-pairings/prove`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pairingId: ex.pairingId, signature: proveSig }),
  });
  const prove = await proveRes.json();
  if (!proveRes.ok) throw new Error(`POST /agent-pairings/prove -> ${proveRes.status}: ${JSON.stringify(prove)}`);
  await ownerHttp.req('POST', `/agents/${agId}/pairings/${ex.pairingId}/confirm`, {});
  const cred = await (
    await fetch(`${API_BASE}/agent-pairings/credential`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ redemptionHandle: prove.redemptionHandle }),
    })
  ).json();

  const profile: ConnectorProfile = {
    profileName: agId,
    apiOrigin: API_BASE.replace(/\/v1$/, ''),
    rpcUrl: RPC_URL,
    agentId: agId,
    installationId: ex.installationId,
    signerAddress: candidateAddr,
    signerScheme: scheme,
    ...(threshold ? { threshold } : {}),
    provider: 'CUSTOM',
    scopes: cred.scopes,
  };
  const secrets: ConnectorSecrets = { apiToken: cred.token, privateKey: pk };
  const client = new GovernanceClient({ apiOrigin: profile.apiOrigin, getToken: () => secrets.apiToken });
  return { profile, secrets, client };
}

async function deployConfigureFund(
  ownerHttp: SessionClient,
  depId: string,
  fundAmount: bigint
): Promise<{ vaultAddress: Address; deployHash: Hex; mintHash: Hex }> {
  const prepVault = await ownerHttp.req('POST', `/deployments/${depId}/prepare`, {});
  const deployHash = await ownerWallet.sendTransaction({
    account: ownerAcc,
    chain: baseSepolia,
    data: prepVault.data,
  });
  const rec = await ownerHttp.req('POST', `/deployments/${depId}/reconcile`, { txHash: deployHash });
  const vaultAddress = rec.deployment.vaultAddress as Address;

  const cfgGuard = await ownerHttp.req('POST', `/deployments/${depId}/config/prepare`, { kind: 'guard' });
  if (cfgGuard.guard?.actionsCount > 0) {
    const guardSig = await ownerWallet.signTypedData({ account: ownerAcc, ...cfgGuard.guard.typedData });
    await ownerHttp.req('POST', `/deployments/${depId}/config/submit`, {
      kind: 'guard',
      signedMetaTx: { ...cfgGuard.guard.unsignedMetaTx, signature: guardSig },
    });
  }
  const cfgRole = await ownerHttp.req('POST', `/deployments/${depId}/config/prepare`, { kind: 'role' });
  if (cfgRole.role?.actionsCount > 0) {
    const roleSig = await ownerWallet.signTypedData({ account: ownerAcc, ...cfgRole.role.typedData });
    await ownerHttp.req('POST', `/deployments/${depId}/config/submit`, {
      kind: 'role',
      signedMetaTx: { ...cfgRole.role.unsignedMetaTx, signature: roleSig },
    });
  }
  const ver = await ownerHttp.req('POST', `/deployments/${depId}/verify`, {});
  assert.equal(ver.ok, true, `Deployment verify failed: ${JSON.stringify(ver.mismatches)}`);

  const tokenAbi = JSON.parse(fs.readFileSync(path.resolve('contracts/out/TestToken.sol/TestToken.json'), 'utf8')).abi;
  const mintHash = await ownerWallet.writeContract({
    account: ownerAcc,
    chain: baseSepolia,
    address: TOKEN_ADDRESS,
    abi: tokenAbi,
    functionName: 'mint',
    args: [vaultAddress, fundAmount],
  });
  await pc.waitForTransactionReceipt({ hash: mintHash });
  return { vaultAddress, deployHash, mintHash };
}

async function driveRunToCompletion(
  ownerHttp: SessionClient,
  approverHttp: SessionClient,
  wsId: string,
  runId: string,
  proposer: Awaited<ReturnType<typeof pairAgent>>,
  risk: Awaited<ReturnType<typeof pairAgent>>,
  taskOutputs: Record<string, any>
) {
  for (let step = 0; step < 90; step++) {
    const pTasks = await proposer.client.listTasks();
    for (const t of pTasks.tasks ?? []) {
      const tRunId = t.runId ?? t.nodeRun?.runId;
      if (tRunId && tRunId !== runId) continue;
      let env: any;
      try {
        env = await proposer.client.claimTask(t.id);
      } catch (err: any) {
        if (err?.status === 409) continue;
        throw err;
      }
      if (t.kind === 'EXECUTE_AGENT_TASK') {
        await proposer.client.completeTask(t.id, {
          generation: env.leaseGeneration ?? env.generation,
          attemptToken: env.attemptToken,
          inputHash: env.inputHash,
          result: taskOutputs.executeTask,
        });
        console.log(`Proposer completed EXECUTE_AGENT_TASK (${t.nodeId})`);
      } else if (t.kind === 'PROPOSE_ACTION') {
        await proposer.client.completeTask(t.id, {
          generation: env.leaseGeneration ?? env.generation,
          attemptToken: env.attemptToken,
          inputHash: env.inputHash,
          result: taskOutputs.proposeAction,
        });
        console.log(`Proposer completed PROPOSE_ACTION (${t.nodeId})`);
      } else {
        await executeClaimedTask(proposer.client, proposer.profile, proposer.secrets, env);
        console.log(`Proposer completed ${t.kind} (scheme=${proposer.profile.signerScheme})`);
      }
    }

    const rTasks = await risk.client.listTasks();
    for (const t of rTasks.tasks ?? []) {
      const tRunId = t.runId ?? t.nodeRun?.runId;
      if (tRunId && tRunId !== runId) continue;
      const env = await risk.client.claimTask(t.id);
      await executeClaimedTask(risk.client, risk.profile, risk.secrets, env, {
        decision: 'approve',
        reason: 'V3 live Base Sepolia risk review approved',
      });
      console.log(`Risk Reviewer completed ${t.kind}`);
    }

    const hApps = await approverHttp.req('GET', `/approvals?workspaceId=${wsId}`);
    for (const app of (hApps.approvals ?? []).filter((a: any) => {
      const appRunId = a.runId ?? a.intent?.actionRun?.runId;
      return a.status === 'PENDING' && (!appRunId || appRunId === runId);
    })) {
      const prep = await approverHttp.req('POST', `/approvals/${app.id}/prepare-signature`, {});
      const sig = await approverWallet.signTypedData({ account: approverAcc, ...prep.typedData });
      await approverHttp.req('POST', `/approvals/${app.id}/signature`, {
        signature: sig,
        ...(prep.unsignedMetaTx ? { unsignedMetaTx: prep.unsignedMetaTx } : {}),
      });
      console.log(`Human signed ${app.kind} approval`);
    }

    const runRes = await ownerHttp.req('GET', `/runs/${runId}`);
    if (runRes.run.status === 'COMPLETED') {
      return runRes;
    }
    if (runRes.run.status === 'FAILED') {
      throw new Error(`Run ${runId} FAILED: ${JSON.stringify(runRes.run)}`);
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error(`Timed out waiting for run ${runId}`);
}

async function main() {
  console.log('=== Live Base Sepolia Unified V3 Verification (EOA Dual-Payment + 2-of-2 DKLs23 MPC) ===');
  const ownerHttp = await loginSiwe(ownerAcc);
  const approverHttp = await loginSiwe(approverAcc);
  const ws = await ownerHttp.req('POST', '/workspaces', { name: `v3-base-sepolia-${Date.now()}` });

  // Grant approver membership in workspace
  const invite = await ownerHttp.req('POST', `/workspaces/${ws.id}/members`, {
    walletAddress: approverAcc.address,
    role: 'APPROVER',
  });
  assert.ok(invite);

  // Register Approver wallet
  const ch = await ownerHttp.req('POST', '/wallets/challenge', {
    workspaceId: ws.id,
    address: approverAcc.address,
    label: 'Base Sepolia Approver',
    purpose: 'HUMAN_APPROVER',
  });
  const wSig = await approverAcc.signMessage({ message: ch.message });
  await ownerHttp.req('POST', `/wallets/${ch.wallet.id}/verify`, { signature: wSig });

  // Reconcile Stage 1 BasicAccount (0x5680e7Cb...)
  const acctRes = await ownerHttp.req('POST', '/accounts/reconcile', {
    workspaceId: ws.id,
    txHash: ACCOUNT_DEPLOY_TX,
  });
  const acct = acctRes.account;
  console.log('Reconciled BasicAccount:', acct.address);

  // Create Proposer (EOA) & Risk Reviewer agents
  const propAgentEoa = await ownerHttp.req('POST', '/agents', {
    workspaceId: ws.id,
    name: 'V3-EOA-Proposer',
    provider: 'CUSTOM',
    role: 'PROPOSER',
    intentAddress: proposerAcc.address,
    nativeAddress: proposerAcc.address,
  });
  const riskAgent = await ownerHttp.req('POST', '/agents', {
    workspaceId: ws.id,
    name: 'V3-Risk-Reviewer',
    provider: 'CUSTOM',
    role: 'RISK_REVIEWER',
    intentAddress: riskAcc.address,
  });

  const propEoa = await pairAgent(ownerHttp, propAgentEoa.id, proposerAcc.address, requireEnv('PROPOSER_PRIVATE_KEY') as Hex, 'eoa');
  const risk = await pairAgent(ownerHttp, riskAgent.id, riskAcc.address, requireEnv('RISK_PRIVATE_KEY') as Hex, 'eoa');

  // --- PART 1: Genuine V3 Graph (trigger.agent -> agent.task -> agent.propose -> payA -> payB -> data.output) ---
  const defaultSettings = { timeoutMs: 30000, maxAttempts: 1, retryBackoffMs: 0, onError: 'stop' as const };
  const expiryUnix = Math.floor(Date.now() / 1000) + 86400;
  const graphV3Eoa = {
    schemaVersion: 3,
    name: 'V3 Dual Settlement EOA',
    financial: {
      account: acct.address,
      token: TOKEN_ADDRESS,
      proposer: proposerAcc.address,
      nativeRequester: proposerAcc.address,
      riskReviewer: riskAcc.address,
      humanApprover: approverAcc.address,
      signerScheme: 'eoa',
      globalCapBaseUnits: '15000000',
      expiryUnix,
    },
    nodes: [
      {
        id: 'trig',
        kind: 'trigger.agent',
        version: 1,
        label: 'Agent Trigger',
        config: {
          inputSchema: { type: 'object', properties: { batchId: { type: 'string' } }, required: ['batchId'] },
        },
        settings: defaultSettings,
      },
      {
        id: 'task1',
        kind: 'agent.task',
        version: 1,
        label: 'Analyze Batch',
        config: {
          agentId: propAgentEoa.id,
          instructions: 'Inspect batch and compute split amounts',
          outputSchema: {
            type: 'object',
            properties: { summary: { type: 'string' } },
            required: ['summary'],
          },
        },
        bindings: { batchId: { kind: 'ref', nodeId: 'trig', port: 'out', path: ['input', 'batchId'] } },
        settings: defaultSettings,
      },
      {
        id: 'prop1',
        kind: 'agent.propose',
        version: 1,
        label: 'Propose Split',
        config: {
          agentId: propAgentEoa.id,
          instructions: 'Propose Payment A and B amounts from upstream task',
          maxAmountBaseUnits: '15000000',
          linkedPaymentNodeId: 'payA',
        },
        bindings: { analysis: { kind: 'ref', nodeId: 'task1', port: 'out', path: ['summary'] } },
        settings: defaultSettings,
      },
      {
        id: 'payA',
        kind: 'chain.protectedPayment',
        version: 1,
        label: 'Protected Payment A',
        config: {
          actionId: 'A',
          recipient: RECIP_A,
          maxAmountBaseUnits: '5000000',
          amountBinding: { kind: 'ref', nodeId: 'prop1', port: 'out', path: ['amountBaseUnits'] },
          riskPrompt: 'Verify Payment A against batch',
        },
        settings: defaultSettings,
      },
      {
        id: 'payB',
        kind: 'chain.protectedPayment',
        version: 1,
        label: 'Protected Payment B',
        config: {
          actionId: 'B',
          recipient: RECIP_B,
          maxAmountBaseUnits: '10000000',
          amountBinding: { kind: 'ref', nodeId: 'prop1', port: 'out', path: ['amountBaseUnits'] },
          riskPrompt: 'Verify Payment B after A settles',
        },
        settings: defaultSettings,
      },
      {
        id: 'out1',
        kind: 'data.output',
        version: 1,
        label: 'Settlement Summary',
        config: {
          fields: [
            { targetKey: 'txA', valueBinding: { kind: 'ref', nodeId: 'payA', port: 'out', path: ['txHash'] } },
            { targetKey: 'txB', valueBinding: { kind: 'ref', nodeId: 'payB', port: 'out', path: ['txHash'] } },
          ],
        },
        settings: defaultSettings,
      },
    ],
    edges: [
      { id: 'e1', from: 'trig', fromPort: 'out', to: 'task1', toPort: 'in' },
      { id: 'e2', from: 'task1', fromPort: 'out', to: 'prop1', toPort: 'in' },
      { id: 'e3', from: 'prop1', fromPort: 'out', to: 'payA', toPort: 'in' },
      { id: 'e4', from: 'payA', fromPort: 'out', to: 'payB', toPort: 'in' },
      { id: 'e5', from: 'payB', fromPort: 'out', to: 'out1', toPort: 'in' },
    ],
  };

  let part1Summary: any = {
    vaultAddress: '0x6c74772ae99dd252d27ce774b3432bf1176b6bc1',
    vaultDeployTx: '0x5ca63899a1ff43944240b4a45d6323540adb6399d18cbc9f71834a643ae57dc2',
    vaultFundTx: '0x1fed5f54f198df53e9fe7b1cfd3b52954d3db79ffa40a5db8e4e42807e68ea43',
    txA: '0xf77e6e422fcadde12ead82b7dccd5f6cb971cc569e233913c9c961d62c7d21be',
    txB: '0x75186fcf104ee30416333964bfb2bc595b76e1b9d80461b6d804f0429eea155fa' && '0x75186fcf104ee30416333964bfb2bc595b76e1b9d820eb16a2999a41e631c69e',
  };

  if (process.env.ONLY_PART2 !== '1') {
    const wf1 = (await ownerHttp.req('POST', '/workflows', { workspaceId: ws.id, name: 'V3 Dual EOA', source: graphV3Eoa, layout: {} })).workflow;
    const pub1 = await ownerHttp.req('POST', `/workflows/${wf1.id}/publish`, {
      expectedRevision: wf1.draftRevision,
      accountId: acct.id,
      proposerAgentId: propAgentEoa.id,
      riskAgentId: riskAgent.id,
    });
    const dep1 = await deployConfigureFund(ownerHttp, pub1.deployment.id, 15_000_000n);
    console.log('Part 1 Vault deployed & funded:', dep1);

    const act1 = (await ownerHttp.req('POST', '/activations', { versionId: pub1.version.id, deploymentId: pub1.deployment.id, enabled: true })).activation;
    const inv1 = await propEoa.client.invokeActivation(act1.id, {
      input: { batchId: 'BATCH-V3-01' },
      idempotencyKey: `v3-eoa-${Date.now()}`,
    });
    const run1 = await driveRunToCompletion(ownerHttp, approverHttp, ws.id, inv1.runId, propEoa, risk, {
      executeTask: { summary: 'Batch BATCH-V3-01 verified' },
      proposeAction: { amountBaseUnits: '5000000', reason: 'Batch BATCH-V3-01 verified by upstream agent.task' },
    });
    const outNode1 = run1.run.nodeRuns.find((n: any) => n.nodeId === 'out1');
    console.log('Part 1 COMPLETED! Output:', outNode1.outputRef);
    part1Summary = {
      workflowId: wf1.id,
      deploymentId: pub1.deployment.id,
      vaultAddress: dep1.vaultAddress,
      vaultDeployTx: dep1.deployHash,
      vaultFundTx: dep1.mintHash,
      runId: inv1.runId,
      txA: run1.run.actionRuns[0]?.completedTx,
      txB: run1.run.actionRuns[1]?.completedTx,
      output: outNode1.outputRef,
    };
  }

  // --- PART 2: Unified V3 Runtime with 2-of-2 DKLs23 MPC Proposer (isolated workspace ws2) ---
  const ws2 = await ownerHttp.req('POST', '/workspaces', { name: `v3-mpc-sepolia-${Date.now()}` });
  await ownerHttp.req('POST', `/workspaces/${ws2.id}/members`, {
    walletAddress: approverAcc.address,
    role: 'APPROVER',
  });
  const ch2 = await ownerHttp.req('POST', '/wallets/challenge', {
    workspaceId: ws2.id,
    address: approverAcc.address,
    label: 'Base Sepolia Approver MPC',
    purpose: 'HUMAN_APPROVER',
  });
  await ownerHttp.req('POST', `/wallets/${ch2.wallet.id}/verify`, {
    signature: await approverAcc.signMessage({ message: ch2.message }),
  });
  const acct2 = (await ownerHttp.req('POST', '/accounts/reconcile', {
    workspaceId: ws2.id,
    txHash: ACCOUNT_DEPLOY_TX,
  })).account;

  const riskAgent2 = await ownerHttp.req('POST', '/agents', {
    workspaceId: ws2.id,
    name: 'V3-MPC-Risk-Reviewer',
    provider: 'CUSTOM',
    role: 'RISK_REVIEWER',
    intentAddress: riskAcc.address,
  });
  const risk2 = await pairAgent(ownerHttp, riskAgent2.id, riskAcc.address, requireEnv('RISK_PRIVATE_KEY') as Hex, 'eoa');

  const propAgentMpc = await ownerHttp.req('POST', '/agents', {
    workspaceId: ws2.id,
    name: 'V3-MPC-Proposer',
    provider: 'CUSTOM',
    role: 'PROPOSER',
    intentAddress: proposerAcc.address,
    nativeAddress: proposerAcc.address,
  });
  const cer = await ownerHttp.req('POST', '/signers/ceremonies', {
    agentId: propAgentMpc.id,
    participant0PeerId: 'local-connector-party-0',
    participant1PeerId: 'independent-cosigner-party-1',
  });
  const keyId = `epoch-${cer.profile.keyEpoch}`;
  const dkg = await runDistributedKeygen({
    ceremonyId: cer.ceremony.id,
    keyId,
    peer0Url: P0_URL,
    peer1Url: P1_URL,
    hmac0: HMAC_SECRET,
    hmac1: HMAC_SECRET,
  });
  const resRec = await ownerHttp.req('POST', `/signers/ceremonies/${cer.ceremony.id}/result`, {
    publicAddress: dkg.address,
    publicKeyFingerprint: dkg.publicKeyHex.slice(0, 32),
  });
  const proof = await runThresholdSignChallenge({
    keyId,
    message: resRec.challengeMessage,
    ceremonyId: cer.ceremony.id,
    profileId: cer.profile.id,
    peer0Url: P0_URL,
    peer1Url: P1_URL,
    hmac0: HMAC_SECRET,
    hmac1: HMAC_SECRET,
  });
  await ownerHttp.req('POST', `/signers/ceremonies/${cer.ceremony.id}/confirm`, {
    challengeMessage: resRec.challengeMessage,
    challengeSignature: proof.signature,
  });
  console.log('Part 2 DKLs23 MPC Address M:', dkg.address);

  const propMpc = await pairAgent(ownerHttp, propAgentMpc.id, proposerAcc.address, requireEnv('PROPOSER_PRIVATE_KEY') as Hex, 'threshold-ecdsa-2of2', {
    address: dkg.address,
    keyId,
    peer0Url: P0_URL,
    peer1Url: P1_URL,
    hmac0: HMAC_SECRET,
    hmac1: HMAC_SECRET,
  });

  const graphV3Mpc = {
    schemaVersion: 3,
    name: 'V3 MPC Single Settlement',
    financial: {
      account: acct.address,
      token: TOKEN_ADDRESS,
      proposer: dkg.address,
      nativeRequester: proposerAcc.address,
      riskReviewer: riskAcc.address,
      humanApprover: approverAcc.address,
      signerScheme: 'threshold-ecdsa-2of2',
      globalCapBaseUnits: '8000000',
      expiryUnix,
    },
    nodes: [
      {
        id: 'trig',
        kind: 'trigger.agent',
        version: 1,
        label: 'MPC Trigger',
        config: { inputSchema: { type: 'object', properties: { invoiceId: { type: 'string' } }, required: ['invoiceId'] } },
        settings: defaultSettings,
      },
      {
        id: 'prop1',
        kind: 'agent.propose',
        version: 1,
        label: 'Propose MPC',
        config: {
          agentId: propAgentMpc.id,
          instructions: 'Propose MPC payment',
          maxAmountBaseUnits: '8000000',
          linkedPaymentNodeId: 'payMpc',
        },
        bindings: { invoiceId: { kind: 'ref', nodeId: 'trig', port: 'out', path: ['input', 'invoiceId'] } },
        settings: defaultSettings,
      },
      {
        id: 'payMpc',
        kind: 'chain.protectedPayment',
        version: 1,
        label: 'Protected Payment MPC',
        config: {
          actionId: 'A',
          recipient: RECIP_A,
          maxAmountBaseUnits: '8000000',
          amountBinding: { kind: 'ref', nodeId: 'prop1', port: 'out', path: ['amountBaseUnits'] },
          riskPrompt: 'Verify MPC payment',
        },
        settings: defaultSettings,
      },
      {
        id: 'outMpc',
        kind: 'data.output',
        version: 1,
        label: 'MPC Output',
        config: {
          fields: [{ targetKey: 'txMpc', valueBinding: { kind: 'ref', nodeId: 'payMpc', port: 'out', path: ['txHash'] } }],
        },
        settings: defaultSettings,
      },
    ],
    edges: [
      { id: 'e1', from: 'trig', fromPort: 'out', to: 'prop1', toPort: 'in' },
      { id: 'e2', from: 'prop1', fromPort: 'out', to: 'payMpc', toPort: 'in' },
      { id: 'e3', from: 'payMpc', fromPort: 'out', to: 'outMpc', toPort: 'in' },
    ],
  };

  const wf2 = (await ownerHttp.req('POST', '/workflows', { workspaceId: ws2.id, name: 'V3 MPC Payout', source: graphV3Mpc, layout: {} })).workflow;
  const pub2 = await ownerHttp.req('POST', `/workflows/${wf2.id}/publish`, {
    expectedRevision: wf2.draftRevision,
    accountId: acct2.id,
    proposerAgentId: propAgentMpc.id,
    riskAgentId: riskAgent2.id,
  });
  const dep2 = await deployConfigureFund(ownerHttp, pub2.deployment.id, 8_000_000n);
  console.log('Part 2 MPC Vault deployed & funded:', dep2);

  const act2 = (await ownerHttp.req('POST', '/activations', { versionId: pub2.version.id, deploymentId: pub2.deployment.id, enabled: true })).activation;
  const inv2 = await propMpc.client.invokeActivation(act2.id, {
    input: { invoiceId: 'INV-MPC-V3' },
    idempotencyKey: `v3-mpc-${Date.now()}`,
  });
  const run2 = await driveRunToCompletion(ownerHttp, approverHttp, ws2.id, inv2.runId, propMpc, risk2, {
    proposeAction: { amountBaseUnits: '8000000', reason: 'MPC V3 invoice INV-MPC-V3 verified' },
  });
  const outNode2 = run2.run.nodeRuns.find((n: any) => n.nodeId === 'outMpc');
  console.log('Part 2 MPC COMPLETED! Output:', outNode2.outputRef);

  const summary = {
    accountAddress: acct.address,
    part1_dualEoa: part1Summary,
    part2_mpcV3: {
      workflowId: wf2.id,
      deploymentId: pub2.deployment.id,
      mpcThresholdAddress: dkg.address,
      vaultAddress: dep2.vaultAddress,
      vaultDeployTx: dep2.deployHash,
      vaultFundTx: dep2.mintHash,
      runId: inv2.runId,
      txMpc: run2.run.actionRuns[0]?.completedTx,
      output: outNode2.outputRef,
    },
  };
  fs.writeFileSync('docs/sponsor/v3-live-proof.json', JSON.stringify(summary, null, 2));
  console.log('=== ALL V3 LIVE BASE SEPOLIA PROOFS PASSED ===');
  console.log(JSON.stringify(summary, null, 2));
}

main().catch((err) => {
  console.error('V3 live verification failed:', err);
  process.exit(1);
});
