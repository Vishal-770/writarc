import 'dotenv/config';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  createPublicClient,
  createWalletClient,
  http,
  type Address,
  type Hex,
  type PublicClient,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { baseSepolia } from 'viem/chains';
import { GovernanceClient } from '../packages/agent-sdk/src/index.js';
import { executeClaimedTask, invokeWorkflowWithSigner } from '../packages/agent-connector/src/tasks.js';
import type { ConnectorProfile, ConnectorSecrets } from '../packages/agent-connector/src/config.js';

function requireEnv(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing env var: ${name}`);
  return v;
}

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
    if (setCookie) {
      this.cookie = setCookie.split(';')[0];
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(`${method} ${urlPath} -> ${res.status}: ${JSON.stringify(data)}`);
    }
    return data as T;
  }
}

async function waitForReady(baseUrl: string) {
  for (let i = 0; i < 30; i++) {
    try {
      const r = await fetch(`${baseUrl}/health/ready`);
      if (r.ok) return await r.json();
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('API failed to become ready');
}

async function main() {
  const rpcUrl = process.env.ALCHEMY_RPC_URL || process.env.BASE_SEPOLIA_RPC_URL || 'https://sepolia.base.org';
  const ownerAcc = privateKeyToAccount(requireEnv('OWNER_PRIVATE_KEY') as Hex);
  const proposerAcc = privateKeyToAccount(requireEnv('PROPOSER_PRIVATE_KEY') as Hex);
  const riskAcc = privateKeyToAccount(requireEnv('RISK_PRIVATE_KEY') as Hex);
  const approverAcc = privateKeyToAccount(requireEnv('APPROVER_PRIVATE_KEY') as Hex);
  const broadcasterPk = requireEnv('BROADCASTER_PRIVATE_KEY') as Hex;

  const publicClient = createPublicClient({ chain: baseSepolia, transport: http(rpcUrl) }) as unknown as PublicClient;
  const ownerWallet = createWalletClient({ account: ownerAcc, chain: baseSepolia, transport: http(rpcUrl) });
  const approverWallet = createWalletClient({ account: approverAcc, chain: baseSepolia, transport: http(rpcUrl) });

  // Start local NestJS API
  const apiProc = spawn('node', ['apps/api/dist/main.js'], {
    env: {
      ...process.env,
      BROADCASTER_PRIVATE_KEY: broadcasterPk,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  apiProc.stderr.on('data', (d) => process.stderr.write(`[api] ${d}`));

  const baseUrl = `http://127.0.0.1:${process.env.API_PORT || 4000}/v1`;
  try {
    const ready = await waitForReady(baseUrl);
    console.log('API ready:', ready);

    // 1. SIWE login as Owner and Approver
    const ownerHttp = new SessionClient(baseUrl);
    const oCh = await ownerHttp.req('POST', '/auth/challenge', { walletAddress: ownerAcc.address, chainId: 84532 });
    const oSig = await ownerWallet.signMessage({ account: ownerAcc, message: oCh.message });
    const oVer = await ownerHttp.req('POST', '/auth/verify', { challengeId: oCh.challengeId, signature: oSig, message: oCh.message });
    ownerHttp.csrf = oVer.csrfToken;

    const ws = await ownerHttp.req('POST', '/workspaces', { name: `Stage2-E2E-${Date.now()}` });
    await ownerHttp.req('POST', `/workspaces/${ws.id}/members`, {
      walletAddress: approverAcc.address,
      role: 'APPROVER',
    });

    const approverHttp = new SessionClient(baseUrl);
    const hCh = await approverHttp.req('POST', '/auth/challenge', { walletAddress: approverAcc.address, chainId: 84532 });
    const hSig = await approverWallet.signMessage({ account: approverAcc, message: hCh.message });
    const hVer = await approverHttp.req('POST', '/auth/verify', { challengeId: hCh.challengeId, signature: hSig, message: hCh.message });
    approverHttp.csrf = hVer.csrfToken;
    console.log('SIWE logins OK (O & H)');

    // 2. Reconcile Stage 1 BasicAccount into workspace
    const stage1 = JSON.parse(fs.readFileSync('docs/security/stage1-results.json', 'utf8'));
    const acctRes = await ownerHttp.req('POST', '/accounts/reconcile', {
      workspaceId: ws.id,
      txHash: stage1.accountDeployTx,
    });
    const accountRecord = acctRes.account;
    console.log('Account reconciled:', accountRecord.address);

    // 3. Create & pair Proposer (P) and Risk Reviewer (R)
    const pairAgent = async (
      name: string,
      role: 'PROPOSER' | 'RISK_REVIEWER',
      acc: ReturnType<typeof privateKeyToAccount>
    ) => {
      const ag = await ownerHttp.req('POST', '/agents', {
        workspaceId: ws.id,
        name,
        provider: 'CUSTOM',
        role,
        intentAddress: acc.address,
      });
      const p = await ownerHttp.req('POST', `/agents/${ag.id}/pairings`, {});
      const exRes = await fetch(`${baseUrl}/agent-pairings/exchange`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code: p.pairingCode, candidateAddress: acc.address, transport: 'POLL_RUNNER' }),
      });
      const ex = await exRes.json();
      const proveRes = await fetch(`${baseUrl}/agent-pairings/prove`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ pairingId: ex.pairingId, signature: '0x1234' }),
      });
      const proved = await proveRes.json();
      await ownerHttp.req('POST', `/agents/${ag.id}/pairings/${ex.pairingId}/confirm`, {});
      const credRes = await fetch(`${baseUrl}/agent-pairings/credential`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ redemptionHandle: proved.redemptionHandle }),
      });
      const cred = await credRes.json();
      const profile: ConnectorProfile = {
        profileName: name,
        apiOrigin: baseUrl.replace(/\/v1$/, ''),
        rpcUrl,
        agentId: ag.id,
        installationId: ex.installationId,
        signerAddress: acc.address,
        provider: 'CUSTOM',
        scopes: cred.scopes,
      };
      const secrets: ConnectorSecrets = { apiToken: cred.token, privateKey: role === 'PROPOSER' ? (requireEnv('PROPOSER_PRIVATE_KEY') as Hex) : (requireEnv('RISK_PRIVATE_KEY') as Hex) };
      const client = new GovernanceClient({ apiOrigin: profile.apiOrigin, getToken: () => secrets.apiToken });
      await client.heartbeat({ stage2E2E: true });
      return { agent: ag, profile, secrets, client };
    };

    const proposer = await pairAgent('E2E-Proposer', 'PROPOSER', proposerAcc);
    const risk = await pairAgent('E2E-Risk', 'RISK_REVIEWER', riskAcc);
    console.log('Agents paired & online:', { proposer: proposer.agent.id, risk: risk.agent.id });

    // 4. Create workflow, compile, publish, deploy WorkflowVault, configure Bloxchain, verify, fund
    const tokenAddress = stage1.tokenAddress as Address;
    const recipA = '0x3333333333333333333333333333333333333333' as Address;
    const recipB = '0x4444444444444444444444444444444444444444' as Address;
    const block = await publicClient.getBlock({ blockTag: 'latest' });
    const expiry = (block.timestamp + 86400n).toString();

    const source = {
      schemaVersion: 1,
      chainId: 84532,
      account: accountRecord.address,
      token: tokenAddress,
      actors: {
        requester: proposerAcc.address,
        proposer: { address: proposerAcc.address, scheme: 'eoa' },
        reviewer: riskAcc.address,
        approver: approverAcc.address,
      },
      totalBudget: '25000000',
      expiry,
      actions: [
        { id: 'A', recipient: recipA, maxAmount: '10000000', requires: [] },
        { id: 'B', recipient: recipB, maxAmount: '15000000', requires: ['A'] },
      ],
    };

    const wfRes = await ownerHttp.req('POST', '/workflows', {
      workspaceId: ws.id,
      name: 'Stage2 Sequential Payout',
      source,
    });
    const wf = wfRes.workflow;
    const comp = await ownerHttp.req('POST', `/workflows/${wf.id}/compile`, {});
    if (!comp.ok) throw new Error(`Compile failed: ${JSON.stringify(comp.diagnostics)}`);

    const pub = await ownerHttp.req('POST', `/workflows/${wf.id}/publish`, {
      expectedRevision: wf.draftRevision,
      accountId: accountRecord.id,
      proposerAgentId: proposer.agent.id,
      riskAgentId: risk.agent.id,
    });
    const depId = pub.deployment.id;

    const prepVault = await ownerHttp.req('POST', `/deployments/${depId}/prepare`, {});
    const vaultDeployHash = await ownerWallet.sendTransaction({
      account: ownerAcc,
      chain: baseSepolia,
      data: prepVault.data,
    });
    const vaultDeployRec = await ownerHttp.req('POST', `/deployments/${depId}/reconcile`, { txHash: vaultDeployHash });
    const vaultAddress = vaultDeployRec.deployment.vaultAddress as Address;
    console.log('WorkflowVault deployed via API:', vaultAddress, 'tx:', vaultDeployHash);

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
    if (!ver.ok) throw new Error(`Verify failed: ${JSON.stringify(ver.mismatches)}`);
    console.log('Deployment verified & ACTIVE');

    // Fund vault with 25_000_000 TestToken
    const tokenAbi = JSON.parse(fs.readFileSync(path.resolve('contracts/out/TestToken.sol/TestToken.json'), 'utf8')).abi;
    const mintHash = await ownerWallet.writeContract({
      account: ownerAcc,
      chain: baseSepolia,
      address: tokenAddress,
      abi: tokenAbi,
      functionName: 'mint',
      args: [vaultAddress, 25_000_000n],
    });
    await publicClient.waitForTransactionReceipt({ hash: mintHash });

    const balABefore = (await publicClient.readContract({ address: tokenAddress, abi: tokenAbi, functionName: 'balanceOf', args: [recipA] })) as bigint;
    const balBBefore = (await publicClient.readContract({ address: tokenAddress, abi: tokenAbi, functionName: 'balanceOf', args: [recipB] })) as bigint;

    // 5. Proposer invokes workflow via Agent SDK
    const invoked = await invokeWorkflowWithSigner(
      proposer.client,
      proposer.profile,
      proposer.secrets,
      depId,
      { A: '10000000', B: '15000000' }
    );
    const runId = invoked.runId;
    console.log('Run invoked:', runId);

    // 6. Drive runtime loop: agents claim/complete tasks, H signs twice per action, worker broadcasts & reconciles!
    for (let step = 0; step < 60; step++) {
      // Check proposer tasks
      const pTasks = await proposer.client.listTasks();
      for (const t of pTasks.tasks ?? []) {
        const env = await proposer.client.claimTask(t.id);
        await executeClaimedTask(proposer.client, proposer.profile, proposer.secrets, env);
        console.log(`Proposer completed ${t.kind}`);
      }
      // Check risk tasks
      const rTasks = await risk.client.listTasks();
      for (const t of rTasks.tasks ?? []) {
        const env = await risk.client.claimTask(t.id);
        await executeClaimedTask(risk.client, risk.profile, risk.secrets, env, {
          decision: 'approve',
          reason: 'Stage 2 E2E automated risk check passed',
        });
        console.log(`Risk completed ${t.kind}`);
      }
      // Check Human approvals
      const hApps = await approverHttp.req('GET', `/approvals?workspaceId=${ws.id}`);
      for (const app of (hApps.approvals ?? []).filter((a: any) => a.status === 'PENDING')) {
        const prep = await approverHttp.req('POST', `/approvals/${app.id}/prepare-signature`, {});
        const sig = await approverWallet.signTypedData({ account: approverAcc, ...prep.typedData });
        await approverHttp.req('POST', `/approvals/${app.id}/signature`, {
          signature: sig,
          ...(prep.unsignedMetaTx ? { unsignedMetaTx: prep.unsignedMetaTx } : {}),
        });
        console.log(`Human signed ${app.kind} approval (${app.id})`);
      }

      const runRes = await ownerHttp.req('GET', `/runs/${runId}`);
      if (runRes.run.status === 'COMPLETED') {
        console.log('Run COMPLETED!');
        const settledTxs = runRes.run.actionRuns.map((ar: any) => ({
          actionId: ar.actionId,
          status: ar.status,
          completedTx: ar.completedTx,
        }));
        console.log('Settled Actions:', settledTxs);

        const balAAfter = (await publicClient.readContract({ address: tokenAddress, abi: tokenAbi, functionName: 'balanceOf', args: [recipA] })) as bigint;
        const balBAfter = (await publicClient.readContract({ address: tokenAddress, abi: tokenAbi, functionName: 'balanceOf', args: [recipB] })) as bigint;
        if (balAAfter - balABefore !== 10_000_000n || balBAfter - balBBefore !== 15_000_000n) {
          throw new Error('Balance delta mismatch');
        }

        fs.writeFileSync(
          'docs/security/stage2-results.json',
          JSON.stringify({ runId, vaultAddress, vaultDeployHash, settledTxs }, null, 2)
        );
        console.log('=== STAGE 2 E2E PASSED ON BASE SEPOLIA ===');
        return;
      }
      if (runRes.run.status === 'FAILED' || runRes.run.status === 'PARTIAL') {
        throw new Error(`Run failed: ${JSON.stringify(runRes.run)}`);
      }
      await new Promise((r) => setTimeout(r, 2000));
    }
    throw new Error('Timed out waiting for run completion');
  } finally {
    apiProc.kill('SIGTERM');
  }
}

main().catch((err) => {
  console.error('Stage 2 E2E failed:', err);
  process.exit(1);
});
