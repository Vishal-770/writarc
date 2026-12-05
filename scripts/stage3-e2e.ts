import 'dotenv/config';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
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
import { GovernanceClient } from '@writarc/agent-sdk';
import { executeClaimedTask, invokeWorkflowWithSigner } from '@writarc/agent-connector';
import type { ConnectorProfile, ConnectorSecrets } from '@writarc/agent-connector';
import { runDistributedKeygen, runThresholdSignChallenge } from '@writarc/mpc-participant';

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
    if (setCookie) this.cookie = setCookie.split(';')[0];
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`${method} ${urlPath} -> ${res.status}: ${JSON.stringify(data)}`);
    return data as T;
  }
}

function spawnParticipant(
  partyId: 0 | 1,
  port: number,
  storageDir: string,
  shareSecret: string,
  hmacSecret: string
): Promise<{ proc: ChildProcess; url: string }> {
  return new Promise((resolve, reject) => {
    const proc = spawn(
      'node',
      [
        path.resolve('packages/mpc-participant/dist/cli.js'),
        'serve',
        '--party',
        String(partyId),
        '--port',
        String(port),
        '--storage',
        storageDir,
      ],
      {
        env: { ...process.env, MPC_SHARE_SECRET: shareSecret, MPC_HMAC_SECRET: hmacSecret },
        stdio: ['ignore', 'pipe', 'pipe'],
      }
    );
    let buf = '';
    proc.stdout.on('data', (chunk) => {
      buf += chunk.toString();
      for (const line of buf.split('\n')) {
        if (!line.trim()) continue;
        try {
          const parsed = JSON.parse(line);
          if (parsed.ready && parsed.url) resolve({ proc, url: parsed.url });
        } catch {}
      }
    });
    proc.stderr.on('data', (d) => process.stderr.write(`[mpc-party-${partyId}] ${d}`));
    proc.on('error', reject);
  });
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

  const tmpMpcDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gwc-stage3-mpc-'));
  const hmac0 = 'stage3-hmac-0';
  const hmac1 = 'stage3-hmac-1';
  const p0 = await spawnParticipant(0, 4100, path.join(tmpMpcDir, 'p0'), 'stage3-share-0', hmac0);
  const p1 = await spawnParticipant(1, 4101, path.join(tmpMpcDir, 'p1'), 'stage3-share-1', hmac1);

  const apiProc = spawn('node', ['apps/api/dist/main.js'], {
    env: { ...process.env, BROADCASTER_PRIVATE_KEY: broadcasterPk },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  apiProc.stderr.on('data', (d) => process.stderr.write(`[api] ${d}`));

  const baseUrl = `http://127.0.0.1:${process.env.API_PORT || 4000}/v1`;
  try {
    await waitForReady(baseUrl);

    // 1. SIWE login
    const ownerHttp = new SessionClient(baseUrl);
    const oCh = await ownerHttp.req('POST', '/auth/challenge', { walletAddress: ownerAcc.address, chainId: 84532 });
    const oSig = await ownerWallet.signMessage({ account: ownerAcc, message: oCh.message });
    const oVer = await ownerHttp.req('POST', '/auth/verify', { challengeId: oCh.challengeId, signature: oSig, message: oCh.message });
    ownerHttp.csrf = oVer.csrfToken;

    const ws = await ownerHttp.req('POST', '/workspaces', { name: `Stage3-MPC-${Date.now()}` });
    await ownerHttp.req('POST', `/workspaces/${ws.id}/members`, { walletAddress: approverAcc.address, role: 'APPROVER' });

    const approverHttp = new SessionClient(baseUrl);
    const hCh = await approverHttp.req('POST', '/auth/challenge', { walletAddress: approverAcc.address, chainId: 84532 });
    const hSig = await approverWallet.signMessage({ account: approverAcc, message: hCh.message });
    const hVer = await approverHttp.req('POST', '/auth/verify', { challengeId: hCh.challengeId, signature: hSig, message: hCh.message });
    approverHttp.csrf = hVer.csrfToken;

    // 2. Reconcile Stage 1 BasicAccount
    const stage1 = JSON.parse(fs.readFileSync('docs/security/stage1-results.json', 'utf8'));
    const acctRes = await ownerHttp.req('POST', '/accounts/reconcile', {
      workspaceId: ws.id,
      txHash: stage1.accountDeployTx,
    });
    const accountRecord = acctRes.account;

    // 3. Create Proposer agent (with P_native) & Risk agent, then run 2-of-2 DKLs23 ceremony for M!
    const proposerAgent = await ownerHttp.req('POST', '/agents', {
      workspaceId: ws.id,
      name: 'Stage3-MPC-Proposer',
      provider: 'CUSTOM',
      role: 'PROPOSER',
      intentAddress: proposerAcc.address,
      nativeAddress: proposerAcc.address,
    });

    const cer = await ownerHttp.req('POST', '/signers/ceremonies', {
      agentId: proposerAgent.id,
      participant0PeerId: 'local-connector-party-0',
      participant1PeerId: 'independent-cosigner-party-1',
    });

    const keyId = `epoch-${cer.profile.keyEpoch}`;
    const dkg = await runDistributedKeygen({
      ceremonyId: cer.ceremony.id,
      keyId,
      peer0Url: p0.url,
      peer1Url: p1.url,
      hmac0,
      hmac1,
    });
    console.log('2-of-2 DKLs23 DKG derived threshold address M:', dkg.address);

    const resRec = await ownerHttp.req('POST', `/signers/ceremonies/${cer.ceremony.id}/result`, {
      publicAddress: dkg.address,
      publicKeyFingerprint: dkg.publicKeyHex.slice(0, 32),
    });
    const proof = await runThresholdSignChallenge({
      keyId,
      message: resRec.challengeMessage,
      ceremonyId: cer.ceremony.id,
      profileId: cer.profile.id,
      peer0Url: p0.url,
      peer1Url: p1.url,
      hmac0,
      hmac1,
    });
    await ownerHttp.req('POST', `/signers/ceremonies/${cer.ceremony.id}/confirm`, {
      challengeMessage: resRec.challengeMessage,
      challengeSignature: proof.signature,
    });

    // Pair P_native and R
    const pairAgent = async (agId: string, candidateAddr: Address, pk: Hex, scheme: 'eoa' | 'threshold-ecdsa-2of2') => {
      const p = await ownerHttp.req('POST', `/agents/${agId}/pairings`, {});
      const exRes = await fetch(`${baseUrl}/agent-pairings/exchange`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code: p.pairingCode, candidateAddress: candidateAddr, transport: 'POLL_RUNNER' }),
      });
      const ex = await exRes.json();
      const proveRes = await fetch(`${baseUrl}/agent-pairings/prove`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ pairingId: ex.pairingId, signature: '0x1234' }),
      });
      const proved = await proveRes.json();
      await ownerHttp.req('POST', `/agents/${agId}/pairings/${ex.pairingId}/confirm`, {});
      const credRes = await fetch(`${baseUrl}/agent-pairings/credential`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ redemptionHandle: proved.redemptionHandle }),
      });
      const cred = await credRes.json();
      const profile: ConnectorProfile = {
        profileName: agId,
        apiOrigin: baseUrl.replace(/\/v1$/, ''),
        rpcUrl,
        agentId: agId,
        installationId: ex.installationId,
        signerAddress: candidateAddr,
        signerScheme: scheme,
        ...(scheme === 'threshold-ecdsa-2of2'
          ? {
              threshold: {
                address: dkg.address,
                keyId,
                peer0Url: p0.url,
                peer1Url: p1.url,
                hmac0,
                hmac1,
              },
            }
          : {}),
        provider: 'CUSTOM',
        scopes: cred.scopes,
      };
      const secrets: ConnectorSecrets = { apiToken: cred.token, privateKey: pk };
      const client = new GovernanceClient({ apiOrigin: profile.apiOrigin, getToken: () => secrets.apiToken });
      return { profile, secrets, client };
    };

    const riskAgent = await ownerHttp.req('POST', '/agents', {
      workspaceId: ws.id,
      name: 'Stage3-Risk',
      provider: 'CUSTOM',
      role: 'RISK_REVIEWER',
      intentAddress: riskAcc.address,
    });

    const proposer = await pairAgent(
      proposerAgent.id,
      proposerAcc.address,
      requireEnv('PROPOSER_PRIVATE_KEY') as Hex,
      'threshold-ecdsa-2of2'
    );
    const risk = await pairAgent(riskAgent.id, riskAcc.address, requireEnv('RISK_PRIVATE_KEY') as Hex, 'eoa');

    // 4. Compile & publish MPC policy (scheme = threshold-ecdsa-2of2, proposer = M, requester = P_native)
    const tokenAddress = stage1.tokenAddress as Address;
    const recipA = '0x3333333333333333333333333333333333333333' as Address;
    const block = await publicClient.getBlock({ blockTag: 'latest' });
    const expiry = (block.timestamp + 86400n).toString();

    const wfRes = await ownerHttp.req('POST', '/workflows', {
      workspaceId: ws.id,
      name: 'Stage3 MPC Threshold Payout',
      source: {
        schemaVersion: 1,
        chainId: 84532,
        account: accountRecord.address,
        token: tokenAddress,
        actors: {
          requester: proposerAcc.address,
          proposer: { address: dkg.address, scheme: 'threshold-ecdsa-2of2' },
          reviewer: riskAcc.address,
          approver: approverAcc.address,
        },
        totalBudget: '10000000',
        expiry,
        actions: [{ id: 'A', recipient: recipA, maxAmount: '10000000', requires: [] }],
      },
    });
    const wf = wfRes.workflow;
    const comp = await ownerHttp.req('POST', `/workflows/${wf.id}/compile`, {});
    if (!comp.ok) throw new Error(`MPC compile failed: ${JSON.stringify(comp.diagnostics)}`);

    const pub = await ownerHttp.req('POST', `/workflows/${wf.id}/publish`, {
      expectedRevision: wf.draftRevision,
      accountId: accountRecord.id,
      proposerAgentId: proposerAgent.id,
      riskAgentId: riskAgent.id,
    });
    const depId = pub.deployment.id;

    const prepVault = await ownerHttp.req('POST', `/deployments/${depId}/prepare`, {});
    const vaultDeployHash = await ownerWallet.sendTransaction({
      account: ownerAcc,
      chain: baseSepolia,
      data: prepVault.data,
    });
    const vaultRec = await ownerHttp.req('POST', `/deployments/${depId}/reconcile`, { txHash: vaultDeployHash });
    const vaultAddress = vaultRec.deployment.vaultAddress as Address;
    console.log('MPC WorkflowVault deployed:', vaultAddress, 'tx:', vaultDeployHash);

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

    // Fund vault
    const tokenAbi = JSON.parse(fs.readFileSync(path.resolve('contracts/out/TestToken.sol/TestToken.json'), 'utf8')).abi;
    const mintHash = await ownerWallet.writeContract({
      account: ownerAcc,
      chain: baseSepolia,
      address: tokenAddress,
      abi: tokenAbi,
      functionName: 'mint',
      args: [vaultAddress, 10_000_000n],
    });
    await publicClient.waitForTransactionReceipt({ hash: mintHash });

    const balBefore = (await publicClient.readContract({ address: tokenAddress, abi: tokenAbi, functionName: 'balanceOf', args: [recipA] })) as bigint;

    // 5. Invoke & run full MPC-signed workflow on Base Sepolia!
    const invoked = await invokeWorkflowWithSigner(proposer.client, proposer.profile, proposer.secrets, depId, { A: '10000000' });
    const runId = invoked.runId;
    console.log('MPC Run invoked:', runId);

    for (let step = 0; step < 50; step++) {
      const pTasks = await proposer.client.listTasks();
      for (const t of pTasks.tasks ?? []) {
        const env = await proposer.client.claimTask(t.id);
        await executeClaimedTask(proposer.client, proposer.profile, proposer.secrets, env);
        console.log(`Proposer completed ${t.kind} (${t.kind === 'SIGN_INTENT' ? 'via 2-of-2 DKLs23 MPC' : 'via P_native EOA'})`);
      }
      const rTasks = await risk.client.listTasks();
      for (const t of rTasks.tasks ?? []) {
        const env = await risk.client.claimTask(t.id);
        await executeClaimedTask(risk.client, risk.profile, risk.secrets, env, {
          decision: 'approve',
          reason: 'Stage 3 MPC risk review passed',
        });
      }
      const hApps = await approverHttp.req('GET', `/approvals?workspaceId=${ws.id}`);
      for (const app of (hApps.approvals ?? []).filter((a: any) => a.status === 'PENDING')) {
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
        const settledTx = runRes.run.actionRuns[0].completedTx;
        const balAfter = (await publicClient.readContract({ address: tokenAddress, abi: tokenAbi, functionName: 'balanceOf', args: [recipA] })) as bigint;
        if (balAfter - balBefore !== 10_000_000n) {
          throw new Error('Recipient balance delta mismatch');
        }
        fs.mkdirSync('docs/mpc', { recursive: true });
        fs.writeFileSync(
          'docs/mpc/stage3-results.json',
          JSON.stringify(
            {
              thresholdAddress: dkg.address,
              nativeRequester: proposerAcc.address,
              vaultAddress,
              vaultDeployHash,
              runId,
              settledTx,
              amountSettled: '10000000',
            },
            null,
            2
          )
        );
        console.log('MPC-signed settlement tx:', settledTx);
        console.log('=== STAGE 3 MPC BASE SEPOLIA E2E PASSED ===');
        return;
      }
      if (runRes.run.status === 'FAILED') throw new Error(`MPC Run failed: ${JSON.stringify(runRes.run)}`);
      await new Promise((r) => setTimeout(r, 2000));
    }
    throw new Error('Timed out waiting for MPC run completion');
  } finally {
    apiProc.kill('SIGTERM');
    p0.proc.kill('SIGTERM');
    p1.proc.kill('SIGTERM');
    fs.rmSync(tmpMpcDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('Stage 3 E2E failed:', err);
  process.exit(1);
});
