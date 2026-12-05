import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import dotenv from 'dotenv';
dotenv.config({ path: path.resolve(import.meta.dirname, '../../../.env') });

const devDb = process.env.DATABASE_URL!;
if (devDb) {
  process.env.DATABASE_URL = devDb.replace(/\/[^/]+$/, '/governance_test');
}

import { NestFactory } from '@nestjs/core';
import { privateKeyToAccount } from 'viem/accounts';
import { GovernanceClient } from '@writarc/agent-sdk';
import { executeClaimedTask, type ConnectorProfile, type ConnectorSecrets } from '@writarc/agent-connector';
import { runDistributedKeygen, runThresholdSignChallenge, startParticipantServer } from '@writarc/mpc-participant';
import { AppModule } from '../dist/app.module.js';
import { PrismaService } from '../dist/prisma.service.js';
import { RunsService } from '../dist/runs/runs.service.js';

const ownerAcc = privateKeyToAccount('0x4444444444444444444444444444444444444444444444444444444444444444');
const intentAcc = privateKeyToAccount('0x5555555555555555555555555555555555555555555555555555555555555555');
const nativeAcc = privateKeyToAccount('0x6666666666666666666666666666666666666666666666666666666666666666');
const wrongAcc = privateKeyToAccount('0x7777777777777777777777777777777777777777777777777777777777777777');

function sha256Hex(v: string): string {
  return crypto.createHash('sha256').update(v).digest('hex');
}

async function loginSiwe(baseUrl: string, account: ReturnType<typeof privateKeyToAccount>) {
  const chRes = await fetch(`${baseUrl}/v1/auth/challenge`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ walletAddress: account.address, chainId: 84532 }),
  });
  const ch = await chRes.json();
  assert.equal(chRes.status, 201);
  const signature = await account.signMessage({ message: ch.message });
  const verRes = await fetch(`${baseUrl}/v1/auth/verify`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ challengeId: ch.challengeId, message: ch.message, signature }),
  });
  assert.equal(verRes.status, 201);
  const cookies = verRes.headers.getSetCookie();
  const cookieHeader = cookies.map((c) => c.split(';')[0]).join('; ');
  const csrfPair = cookies.find((c) => c.startsWith('gwc_csrf='))!;
  return { cookieHeader, csrfToken: csrfPair.split(';')[0].split('=')[1] };
}

async function run() {
  const app = await NestFactory.create(AppModule, { logger: ['error'] });
  app.setGlobalPrefix('v1');
  await app.listen(0, '127.0.0.1');
  const port = (app.getHttpServer().address() as { port: number }).port;
  const baseUrl = `http://127.0.0.1:${port}`;
  const prisma = app.get(PrismaService);
  const tmpMpc = fs.mkdtempSync(path.join(os.tmpdir(), 'writarc-arch-mpc-'));

  let p0: Awaited<ReturnType<typeof startParticipantServer>> | null = null;
  let p1: Awaited<ReturnType<typeof startParticipantServer>> | null = null;

  try {
    const auth = await loginSiwe(baseUrl, ownerAcc);
    const headers = { 'content-type': 'application/json', cookie: auth.cookieHeader, 'x-csrf-token': auth.csrfToken };
    const ws = await (await fetch(`${baseUrl}/v1/workspaces`, { method: 'POST', headers, body: JSON.stringify({ name: `arch-${Date.now()}` }) })).json();

    // 1. Register a walletless general agent (no role, no intentAddress, no nativeAddress)
    const agRes = await fetch(`${baseUrl}/v1/agents`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ workspaceId: ws.id, name: 'General-Research-Agent', provider: 'CUSTOM' }),
    });
    assert.equal(agRes.status, 201);
    const agJson = await agRes.json();
    const walletlessAgent = agJson.agent ?? agJson;
    assert.equal(walletlessAgent.role, 'GENERAL');
    assert.equal(walletlessAgent.intentAddress, null);
    assert.equal(walletlessAgent.nativeAddress, null);

    // 2. Pair a walletless connector with Ed25519 installation proof-of-possession
    const pairInit = await (await fetch(`${baseUrl}/v1/agents/${walletlessAgent.id}/pairings`, { method: 'POST', headers, body: '{}' })).json();
    const missingKeyEx = await fetch(`${baseUrl}/v1/agent-pairings/exchange`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: pairInit.pairingCode, transport: 'POLL_RUNNER' }),
    });
    assert.equal(missingKeyEx.status, 400, 'Walletless exchange without installationPublicKey must be rejected');

    const { publicKey: instPubKey, privateKey: instPrivKey } = crypto.generateKeyPairSync('ed25519', {
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });
    const ex = await (await fetch(`${baseUrl}/v1/agent-pairings/exchange`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: pairInit.pairingCode, installationPublicKey: instPubKey, transport: 'POLL_RUNNER' }),
    })).json();
    assert.equal(ex.mode, 'walletless');

    // Wrong proof rejected
    const badProve = await fetch(`${baseUrl}/v1/agent-pairings/prove`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ pairingId: ex.pairingId, signature: '0xdeadbeef' }),
    });
    assert.equal(badProve.status, 403);

    // Valid Ed25519 installation proof-of-possession accepted
    const validProof = `0x${crypto.sign(null, Buffer.from(ex.challenge.challengeMessage, 'utf8'), instPrivKey).toString('hex')}`;
    const goodProve = await (await fetch(`${baseUrl}/v1/agent-pairings/prove`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ pairingId: ex.pairingId, signature: validProof }),
    })).json();
    assert.equal(goodProve.ok, true);

    await fetch(`${baseUrl}/v1/agents/${walletlessAgent.id}/pairings/${ex.pairingId}/confirm`, { method: 'POST', headers, body: '{}' });
    const cred = await (await fetch(`${baseUrl}/v1/agent-pairings/credential`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ redemptionHandle: goodProve.redemptionHandle }),
    })).json();
    assert.ok(cred.token);

    // 3. Publish and execute an ordinary agent workflow WITHOUT any BasicAccount or financial deployment
    const ordGraph = {
      schemaVersion: 3,
      name: 'Ordinary Research Flow',
      nodes: [
        { id: 'start', kind: 'trigger.manual', version: 1, label: 'Start', config: { inputSchema: { type: 'object', properties: { topic: { type: 'string' } }, required: ['topic'] } }, settings: { timeoutMs: 10000, maxAttempts: 1, retryBackoffMs: 0, onError: 'stop' } },
        { id: 'task1', kind: 'agent.task', version: 1, label: 'Research', config: { agentId: walletlessAgent.id, instructions: 'Summarize topic', outputSchema: { type: 'object', properties: { summary: { type: 'string' } }, required: ['summary'] } }, bindings: { topic: { kind: 'ref', nodeId: 'start', port: 'out', path: ['input', 'topic'] } }, settings: { timeoutMs: 10000, maxAttempts: 1, retryBackoffMs: 0, onError: 'stop' } },
        { id: 'out', kind: 'data.output', version: 1, label: 'Done', config: { fields: [{ targetKey: 'summary', valueBinding: { kind: 'ref', nodeId: 'task1', port: 'out', path: ['summary'] } }] }, settings: { timeoutMs: 10000, maxAttempts: 1, retryBackoffMs: 0, onError: 'stop' } },
      ],
      edges: [
        { id: 'e1', from: 'start', fromPort: 'out', to: 'task1', toPort: 'in' },
        { id: 'e2', from: 'task1', fromPort: 'out', to: 'out', toPort: 'in' },
      ],
    };
    const wf = (await (await fetch(`${baseUrl}/v1/workflows`, { method: 'POST', headers, body: JSON.stringify({ workspaceId: ws.id, name: 'Ordinary Research', source: ordGraph }) })).json()).workflow;
    const pub = await (await fetch(`${baseUrl}/v1/workflows/${wf.id}/publish`, { method: 'POST', headers, body: JSON.stringify({ expectedRevision: 1 }) })).json();
    assert.equal(pub.deployment, null, 'Ordinary workflow must not create a financial deployment');

    const act = (await (await fetch(`${baseUrl}/v1/activations`, { method: 'POST', headers, body: JSON.stringify({ workspaceId: ws.id, versionId: pub.version.id, status: 'ACTIVE' }) })).json()).activation;
    const inv = await (await fetch(`${baseUrl}/v1/activations/${act.id}/invoke`, { method: 'POST', headers, body: JSON.stringify({ input: { topic: 'Bloxchain' }, idempotencyKey: crypto.randomUUID() }) })).json();

    const agClient = new GovernanceClient({ apiOrigin: baseUrl, getToken: () => cred.token });
    let claimed = false;
    for (let i = 0; i < 20; i++) {
      const tList = await agClient.listTasks();
      const t = (tList.tasks ?? [])[0];
      if (t) {
        const env = await agClient.claimTask(t.id);
        await agClient.completeTask(t.id, { generation: env.leaseGeneration, attemptToken: env.attemptToken, inputHash: env.inputHash, result: { summary: 'Bloxchain verified' } });
        claimed = true;
        break;
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    assert.equal(claimed, true);

    let ordDone = false;
    for (let i = 0; i < 20; i++) {
      const r = await (await fetch(`${baseUrl}/v1/runs/${inv.runId}`, { headers })).json();
      if (r.run.status === 'COMPLETED') {
        ordDone = true;
        break;
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    assert.equal(ordDone, true);

    // 4. Independent EOA Signer registration & separate intent/native proof verification
    const eoaInit = await (await fetch(`${baseUrl}/v1/signers/eoa`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ workspaceId: ws.id, label: 'Split EOA', publicAddress: intentAcc.address, nativeAddress: nativeAcc.address }),
    })).json();
    assert.equal(eoaInit.profile.status, 'AWAITING_PROOF');

    // Assigning unverified signer must be rejected
    const assignUnverified = await fetch(`${baseUrl}/v1/agents/${walletlessAgent.id}/assign-signer`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ signerProfileId: eoaInit.profile.id }),
    });
    assert.equal(assignUnverified.status, 400);

    // Wrong intent proof rejected
    const wrongVerify = await fetch(`${baseUrl}/v1/signers/${eoaInit.profile.id}/verify-eoa`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ intentSignature: await wrongAcc.signMessage({ message: eoaInit.intentChallenge }) }),
    });
    assert.equal(wrongVerify.status, 403);

    // Valid intent proof without native proof rejected when nativeAddress != publicAddress
    const validIntentSig = await intentAcc.signMessage({ message: eoaInit.intentChallenge });
    const missingNative = await fetch(`${baseUrl}/v1/signers/${eoaInit.profile.id}/verify-eoa`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ intentSignature: validIntentSig }),
    });
    assert.equal(missingNative.status, 400);

    // Signing nativeChallenge with intentAcc rejected (must be nativeAcc!)
    const crossNative = await fetch(`${baseUrl}/v1/signers/${eoaInit.profile.id}/verify-eoa`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ intentSignature: validIntentSig, nativeSignature: await intentAcc.signMessage({ message: eoaInit.nativeChallenge }) }),
    });
    assert.equal(crossNative.status, 403);

    // Both independent proofs accepted -> VERIFIED
    const validNativeSig = await nativeAcc.signMessage({ message: eoaInit.nativeChallenge });
    const verifiedEoa = await fetch(`${baseUrl}/v1/signers/${eoaInit.profile.id}/verify-eoa`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ intentSignature: validIntentSig, nativeSignature: validNativeSig }),
    });
    assert.equal(verifiedEoa.status, 201);

    // 5. Assign verified signer to general agent
    const assigned = await fetch(`${baseUrl}/v1/agents/${walletlessAgent.id}/assign-signer`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ signerProfileId: eoaInit.profile.id, role: 'PROPOSER' }),
    });
    assert.equal(assigned.status, 201);
    const assignedJson = await assigned.json();
    assert.equal(assignedJson.agent.intentAddress, intentAcc.address.toLowerCase());
    assert.equal(assignedJson.agent.nativeAddress, nativeAcc.address.toLowerCase());

    // 6. Independent Workspace MPC Signer (DKG + mandatory threshold challenge signing + fabricated address rejection)
    const hmac0 = 'arch-hmac-0';
    const hmac1 = 'arch-hmac-1';
    p0 = await startParticipantServer({ partyId: 0, port: 0, storageDir: path.join(tmpMpc, 'p0'), shareSecret: 's0', hmacSecret: hmac0, requireTypedIntent: true });
    p1 = await startParticipantServer({ partyId: 1, port: 0, storageDir: path.join(tmpMpc, 'p1'), shareSecret: 's1', hmacSecret: hmac1, requireTypedIntent: true });

    const cer = await (await fetch(`${baseUrl}/v1/signers/ceremonies`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ workspaceId: ws.id, label: 'Independent MPC', participant0PeerId: 'p0', participant1PeerId: 'p1' }),
    })).json();
    const keyId = `epoch-${cer.profile.keyEpoch}`;
    const dkg = await runDistributedKeygen({ ceremonyId: cer.ceremony.id, keyId, peer0Url: p0.url, peer1Url: p1.url, hmac0, hmac1 });
    const resRec = await (await fetch(`${baseUrl}/v1/signers/ceremonies/${cer.ceremony.id}/result`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ publicAddress: dkg.address, publicKeyFingerprint: dkg.publicKeyHex.slice(0, 32) }),
    })).json();

    // Confirm without challengeSignature rejected
    const noSig = await fetch(`${baseUrl}/v1/signers/ceremonies/${cer.ceremony.id}/confirm`, { method: 'POST', headers, body: '{}' });
    assert.ok(noSig.status === 400 || noSig.status === 500);

    // Confirm with wrong signer rejected (403)
    const wrongSig = await fetch(`${baseUrl}/v1/signers/ceremonies/${cer.ceremony.id}/confirm`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ challengeMessage: resRec.challengeMessage, challengeSignature: await wrongAcc.signMessage({ message: resRec.challengeMessage }) }),
    });
    assert.equal(wrongSig.status, 403);

    // Real 2-of-2 DKLs23 threshold challenge signature accepted -> VERIFIED
    const mpcProof = await runThresholdSignChallenge({
      keyId,
      message: resRec.challengeMessage,
      ceremonyId: cer.ceremony.id,
      profileId: cer.profile.id,
      peer0Url: p0.url,
      peer1Url: p1.url,
      hmac0,
      hmac1,
    });
    const mpcConfirm = await fetch(`${baseUrl}/v1/signers/ceremonies/${cer.ceremony.id}/confirm`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ challengeMessage: resRec.challengeMessage, challengeSignature: mpcProof.signature }),
    });
    assert.equal(mpcConfirm.status, 201);

    // Restart participant 0 and confirm ceremony proof replay is still rejected on disk
    await p0.close();
    p0 = await startParticipantServer({
      partyId: 0,
      host: '127.0.0.1',
      port: 0,
      storageDir: path.join(tmpMpc, 'p0'),
      shareSecret: 'test-share-0',
      hmacSecret: hmac0,
      requireTypedIntent: true,
    });
    await assert.rejects(
      () => runThresholdSignChallenge({
        keyId,
        message: resRec.challengeMessage,
        ceremonyId: cer.ceremony.id,
        profileId: cer.profile.id,
        peer0Url: p0.url,
        peer1Url: p1.url,
        hmac0,
        hmac1,
      }),
      /CEREMONY_PROOF_ALREADY_USED/,
    );

    // 7. Signing-oracle rejection checks in @writarc/agent-connector
    const dummyProfile: ConnectorProfile = {
      profileName: 'oracle-test',
      apiOrigin: baseUrl,
      rpcUrl: 'https://sepolia.base.org',
      agentId: walletlessAgent.id,
      installationId: ex.installationId,
      signerAddress: intentAcc.address,
      signerScheme: 'eoa',
      provider: 'CUSTOM',
      scopes: [],
    };
    const dummySecrets: ConnectorSecrets = { apiToken: cred.token, privateKey: '0x5555555555555555555555555555555555555555555555555555555555555555' };

    await assert.rejects(
      () => executeClaimedTask(agClient, dummyProfile, dummySecrets, {
        taskId: 't-bad-chain',
        kind: 'SIGN_INTENT',
        input: { chainId: 1, vaultAddress: intentAcc.address, intent: { policyHash: '0x' + '11'.repeat(32), runId: '0x' + '22'.repeat(32), actionIndex: 0, account: intentAcc.address, token: intentAcc.address, recipient: nativeAcc.address, amount: '100', deadline: String(Math.floor(Date.now() / 1000) + 600) } },
      }),
      /SIGNING_ORACLE_REJECTED/,
    );
    await assert.rejects(
      () => executeClaimedTask(agClient, dummyProfile, dummySecrets, {
        taskId: 't-no-risk',
        kind: 'EVALUATE_RISK',
        input: { chainId: 84532, vaultAddress: intentAcc.address, intentHash: '0x' + '11'.repeat(32), deadline: String(Math.floor(Date.now() / 1000) + 600) },
      }),
      /RISK_DECISION_REQUIRED/,
    );
    await assert.rejects(
      () => executeClaimedTask(agClient, dummyProfile, dummySecrets, {
        taskId: 't-bad-sel',
        kind: 'CREATE_NATIVE_REQUEST',
        input: { account: intentAcc.address, target: nativeAcc.address, selector: '0xdeadbeef', value: '0', params: '0x1234' },
      }),
      /SIGNING_ORACLE_REJECTED/,
    );
    await assert.rejects(
      () => executeClaimedTask(
        agClient,
        dummyProfile,
        dummySecrets,
        {
          taskId: 't-missing-allowlist',
          kind: 'SIGN_INTENT',
          input: { chainId: 84532, vaultAddress: intentAcc.address, intent: { policyHash: '0x' + '11'.repeat(32), runId: '0x' + '22'.repeat(32), actionIndex: 0, account: intentAcc.address, token: intentAcc.address, recipient: nativeAcc.address, amount: '100', deadline: String(Math.floor(Date.now() / 1000) + 600) } },
        }
      ),
      /Missing local policyHash authorization/,
    );
    await assert.rejects(
      () => executeClaimedTask(
        agClient,
        { ...dummyProfile, trustedPolicyHashes: ['0x' + 'aa'.repeat(32)] },
        dummySecrets,
        {
          taskId: 't-untrusted-policy',
          kind: 'SIGN_INTENT',
          input: { chainId: 84532, vaultAddress: intentAcc.address, intent: { policyHash: '0x' + '11'.repeat(32), runId: '0x' + '22'.repeat(32), actionIndex: 0, account: intentAcc.address, token: intentAcc.address, recipient: nativeAcc.address, amount: '100', deadline: String(Math.floor(Date.now() / 1000) + 600) } },
        }
      ),
      /Untrusted policyHash/,
    );

    // Revoked installation cannot claim, renew, or complete tasks
    await fetch(`${baseUrl}/v1/agents/${walletlessAgent.id}/installations/${ex.installationId}/revoke`, {
      method: 'POST',
      headers,
      body: '{}',
    });
    for (const [pathSuffix, bodyObj] of [
      [`/v1/tasks/${crypto.randomUUID()}/claim`, {}],
      [`/v1/tasks/${crypto.randomUUID()}/heartbeat`, { generation: 1, attemptToken: 'tok' }],
      [`/v1/tasks/${crypto.randomUUID()}/complete`, { generation: 1, attemptToken: 'tok', inputHash: '0x', result: {} }],
    ] as const) {
      const r = await fetch(`${baseUrl}${pathSuffix}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${cred.token}` },
        body: JSON.stringify(bodyObj),
      });
      assert.equal(r.status, 401, `Revoked installation must be rejected on ${pathSuffix}`);
    }

    // 7. Authorization Matrix & Profile Hardening & Workspace Isolation
    // Editing AgentProfile cannot silently change intentAddress
    const beforeAgent = (await (await fetch(`${baseUrl}/v1/agents/${walletlessAgent.id}`, { headers })).json()).agent;
    await fetch(`${baseUrl}/v1/agents/${walletlessAgent.id}/profile`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ instructions: 'Updated instructions', intentAddress: wrongAcc.address }),
    });
    const afterAgent = (await (await fetch(`${baseUrl}/v1/agents/${walletlessAgent.id}`, { headers })).json()).agent;
    assert.equal(afterAgent.intentAddress, beforeAgent.intentAddress, 'updateProfile must not alter verified intentAddress');

    // APPROVER membership cannot create agents or register signers
    await fetch(`${baseUrl}/v1/workspaces/${ws.id}/members`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ walletAddress: wrongAcc.address, role: 'APPROVER' }),
    });
    const approverAuth = await loginSiwe(baseUrl, wrongAcc);
    const approverHeaders = { 'content-type': 'application/json', cookie: approverAuth.cookieHeader, 'x-csrf-token': approverAuth.csrfToken };
    const appCreateAgent = await fetch(`${baseUrl}/v1/agents`, {
      method: 'POST',
      headers: approverHeaders,
      body: JSON.stringify({ workspaceId: ws.id, name: 'Illegal-Agent', provider: 'CUSTOM' }),
    });
    assert.equal(appCreateAgent.status, 403, 'APPROVER must not administer agents');
    const appCreateSigner = await fetch(`${baseUrl}/v1/signers/eoa`, {
      method: 'POST',
      headers: approverHeaders,
      body: JSON.stringify({ workspaceId: ws.id, label: 'Illegal', publicAddress: wrongAcc.address }),
    });
    assert.equal(appCreateSigner.status, 403, 'APPROVER must not administer signers');

    // Cross-workspace isolation
    const ws2 = await (await fetch(`${baseUrl}/v1/workspaces`, { method: 'POST', headers: approverHeaders, body: JSON.stringify({ name: `isolated-${Date.now()}` }) })).json();
    const missingWs = await fetch(`${baseUrl}/v1/agents`, { headers: approverHeaders });
    assert.equal(missingWs.status, 400, 'Missing workspaceId rejected cleanly');
    const crossAgent = await fetch(`${baseUrl}/v1/agents/${walletlessAgent.id}`, {
      headers: (await (async () => {
        const stranger = privateKeyToAccount('0x8888888888888888888888888888888888888888888888888888888888888888');
        const sa = await loginSiwe(baseUrl, stranger);
        return { 'content-type': 'application/json', cookie: sa.cookieHeader, 'x-csrf-token': sa.csrfToken };
      })()),
    });
    assert.equal(crossAgent.status, 404, 'Cross-workspace agent access rejected');
    const ws2Signers = await (await fetch(`${baseUrl}/v1/signers?workspaceId=${ws2.id}`, { headers: approverHeaders })).json();
    assert.equal(ws2Signers.signers.length, 0);

    // 8. Component 2 Governance: GENERAL agents with verified signers, missing signer rejection, empty allowedAgentIds fail-closed, legacy invoke block
    const genPropAcc = privateKeyToAccount('0x9999999999999999999999999999999999999999999999999999999999999999');
    const genRiskAcc = privateKeyToAccount('0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
    const humanApproverAcc = privateKeyToAccount('0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb');
    const broadcasterAcc = privateKeyToAccount('0xcccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc');

    const acctRow = await prisma.account.create({
      data: {
        workspaceId: ws.id,
        address: ('0x' + crypto.randomBytes(20).toString('hex')).toLowerCase(),
        chainId: 84532,
        factory: '0x000000000000000000000000000000000000ffff',
        owner: ownerAcc.address.toLowerCase(),
        recovery: humanApproverAcc.address.toLowerCase(),
        broadcaster: broadcasterAcc.address.toLowerCase(),
        release: '1.1.0',
        deploymentTx: '0x' + crypto.randomBytes(32).toString('hex'),
      },
    });

    // Helper to create a verified EOA signer and assign to a GENERAL agent
    async function createGeneralAgentWithSigner(name: string, acc: ReturnType<typeof privateKeyToAccount>) {
      const agJson = await (await fetch(`${baseUrl}/v1/agents`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ workspaceId: ws.id, name, provider: 'CUSTOM' }),
      })).json();
      const ag = agJson.agent ?? agJson;
      assert.equal(ag.role, 'GENERAL');
      const eoa = await (await fetch(`${baseUrl}/v1/signers/eoa`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ workspaceId: ws.id, label: `${name}-eoa`, publicAddress: acc.address, nativeAddress: acc.address }),
      })).json();
      const ver = await fetch(`${baseUrl}/v1/signers/${eoa.profile.id}/verify-eoa`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          intentSignature: await acc.signMessage({ message: eoa.intentChallenge }),
          ...(eoa.nativeChallenge ? { nativeSignature: await acc.signMessage({ message: eoa.nativeChallenge }) } : {}),
        }),
      });
      assert.equal(ver.status, 201);
      const asg = await fetch(`${baseUrl}/v1/agents/${ag.id}/assign-signer`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ signerProfileId: eoa.profile.id }),
      });
      assert.equal(asg.status, 201);
      return ag;
    }

    const genPropAgent = await createGeneralAgentWithSigner('Gen-Proposer', genPropAcc);
    const genRiskAgent = await createGeneralAgentWithSigner('Gen-Risk', genRiskAcc);
    const noSignerJson = await (await fetch(`${baseUrl}/v1/agents`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ workspaceId: ws.id, name: 'Gen-NoSigner', provider: 'CUSTOM' }),
    })).json();
    const noSignerAgent = noSignerJson.agent ?? noSignerJson;

    const expiryUnix = Math.floor(Date.now() / 1000) + 3600;
    const finGraph = {
      schemaVersion: 3,
      name: 'General Agent Financial Graph',
      financial: {
        account: acctRow.address,
        token: '0x693e2b15488998243ad64255cba0e1f58bd7786c',
        proposer: genPropAcc.address.toLowerCase(),
        nativeRequester: genPropAcc.address.toLowerCase(),
        riskReviewer: genRiskAcc.address.toLowerCase(),
        humanApprover: humanApproverAcc.address.toLowerCase(),
        signerScheme: 'eoa',
        globalCapBaseUnits: '20000000',
        expiryUnix,
      },
      nodes: [
        {
          id: 'start',
          kind: 'trigger.manual',
          version: 1,
          label: 'Start',
          config: { inputSchema: { type: 'object' } },
          bindings: {},
          settings: { timeoutMs: 10000, maxAttempts: 1, retryBackoffMs: 0, onError: 'stop' },
        },
        {
          id: 'payA',
          kind: 'chain.protectedPayment',
          version: 1,
          label: 'Pay A',
          config: { actionId: 'A', recipient: '0x3333333333333333333333333333333333333333', maxAmountBaseUnits: '20000000' },
          bindings: {},
          settings: { timeoutMs: 30000, maxAttempts: 1, retryBackoffMs: 0, onError: 'stop' },
        },
      ],
      edges: [{ id: 'e1', from: 'start', fromPort: 'out', to: 'payA', toPort: 'in' }],
    };

    const wfFin = (await (await fetch(`${baseUrl}/v1/workflows`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ workspaceId: ws.id, name: 'Gen Financial WF', source: finGraph, layout: {} }),
    })).json()).workflow;

    // 8a. GENERAL agent with verified signer + distinct GENERAL risk agent can publish FINANCIAL_V1
    const pubGood = await fetch(`${baseUrl}/v1/workflows/${wfFin.id}/publish`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        expectedRevision: 1,
        accountId: acctRow.id,
        proposerAgentId: genPropAgent.id,
        riskAgentId: genRiskAgent.id,
      }),
    });
    assert.equal(pubGood.status, 201, 'GENERAL agents with verified signers must publish FINANCIAL_V1');
    const pubGoodJson = await pubGood.json();

    // 8b. GENERAL agent without verified signer is rejected (400 E_PUBLISH_SIGNER)
    const pubBad = await fetch(`${baseUrl}/v1/workflows/${wfFin.id}/publish`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        expectedRevision: 1,
        accountId: acctRow.id,
        proposerAgentId: noSignerAgent.id,
        riskAgentId: genRiskAgent.id,
      }),
    });
    assert.equal(pubBad.status, 400, 'Agent without verified signer must be rejected on publish');
    const pubBadJson = await pubBad.json();
    assert.equal(pubBadJson.error?.code ?? pubBadJson.code, 'E_PUBLISH_SIGNER');

    // Create an AgentCredential for genPropAgent (used in 8c and 8d)
    const trigProf = await prisma.agentProfile.findFirstOrThrow({ where: { agentId: genPropAgent.id } });
    const trigInst = await prisma.agentInstallation.create({
      data: { agentId: genPropAgent.id, profileId: trigProf.id, transport: 'POLL_RUNNER', health: 'ONLINE' },
    });
    const trigTok = `agt_${crypto.randomBytes(16).toString('hex')}`;
    await prisma.agentCredential.create({
      data: {
        installationId: trigInst.id,
        tokenHash: sha256Hex(trigTok),
        scopes: ['workflow:invoke', 'workflow:read', 'run:read:assigned'],
        expiresAt: new Date(Date.now() + 86400_000),
      },
    });

    // 8c. Legacy POST /v1/deployments/:id/invoke rejects V3 deployments (400 E_V3_USE_ACTIVATION)
    await prisma.deployment.update({
      where: { id: pubGoodJson.deployment.id },
      data: { state: 'ACTIVE', vaultAddress: ('0x' + crypto.randomBytes(20).toString('hex')).toLowerCase() },
    });
    const legInvoke = await fetch(`${baseUrl}/v1/deployments/${pubGoodJson.deployment.id}/invoke`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${trigTok}` },
      body: JSON.stringify({
        amounts: {},
        idempotencyKey: `leg-${Date.now()}`,
        nonce: '0x' + '00'.repeat(31) + '01',
        deadline: String(expiryUnix),
        signature: '0x' + '11'.repeat(65),
      }),
    });
    assert.equal(legInvoke.status, 400, 'Legacy deployment invoke must reject V3');
    const legInvokeJson = await legInvoke.json();
    assert.equal(legInvokeJson.error?.code ?? legInvokeJson.code, 'E_V3_USE_ACTIVATION');

    // 8d. Empty allowedAgentIds: [] on trigger.agent fails closed (403 AGENT_SCOPE_DENIED)
    const agentTrigGraph = {
      schemaVersion: 3,
      name: 'Empty Scope Agent Trigger',
      nodes: [
        {
          id: 'start',
          kind: 'trigger.agent',
          version: 1,
          label: 'Agent Trigger',
          config: { allowedAgentIds: [], inputSchema: { type: 'object' } },
          bindings: {},
          settings: { timeoutMs: 10000, maxAttempts: 1, retryBackoffMs: 0, onError: 'stop' },
        },
        {
          id: 'out1',
          kind: 'data.output',
          version: 1,
          label: 'Out',
          config: { fields: [] },
          bindings: {},
          settings: { timeoutMs: 10000, maxAttempts: 1, retryBackoffMs: 0, onError: 'stop' },
        },
      ],
      edges: [{ id: 'e1', from: 'start', fromPort: 'out', to: 'out1', toPort: 'in' }],
    };
    const wfTrig = (await (await fetch(`${baseUrl}/v1/workflows`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ workspaceId: ws.id, name: 'Empty Scope WF', source: agentTrigGraph, layout: {} }),
    })).json()).workflow;
    const pubTrig = await (await fetch(`${baseUrl}/v1/workflows/${wfTrig.id}/publish`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ expectedRevision: 1 }),
    })).json();
    const actTrig = await (await fetch(`${baseUrl}/v1/activations`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ versionId: pubTrig.version.id, enabled: true }),
    })).json();
    const emptyScopeInvoke = await fetch(`${baseUrl}/v1/activations/${actTrig.activation.id}/agent-invoke`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${trigTok}` },
      body: JSON.stringify({ input: {}, idempotencyKey: `empty-scope-${Date.now()}` }),
    });
    assert.equal(emptyScopeInvoke.status, 403, 'Empty allowedAgentIds must fail closed with 403');
    const emptyScopeJson = await emptyScopeInvoke.json();
    assert.equal(emptyScopeJson.error?.code ?? emptyScopeJson.code, 'AGENT_SCOPE_DENIED');

    // 9. Broadcaster validation & concurrent BROADCASTER_SUBMIT nonce lock
    const badBroadcasterRes = await fetch(`${baseUrl}/v1/accounts/prepare`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        workspaceId: ws.id,
        recovery: humanApproverAcc.address,
        broadcaster: '0x1111111111111111111111111111111111111111',
      }),
    });
    assert.equal(badBroadcasterRes.status, 400, 'Mismatched custom broadcaster must be rejected');
    const badBroadcasterJson = await badBroadcasterRes.json();
    assert.equal(badBroadcasterJson.error?.code ?? badBroadcasterJson.code, 'E_BROADCASTER_MISMATCH');

    const runsService = app.get(RunsService);
    let activeBroadcasts = 0;
    let maxActiveBroadcasts = 0;
    let nextNonce = 0;
    const assignedNonces: number[] = [];
    const testBroadcaster = broadcasterAcc.address.toLowerCase();

    await Promise.all([
      runsService.withBroadcasterNonceLock(84532, testBroadcaster, async () => {
        activeBroadcasts += 1;
        maxActiveBroadcasts = Math.max(maxActiveBroadcasts, activeBroadcasts);
        const nonce = nextNonce;
        await new Promise((r) => setTimeout(r, 80));
        nextNonce = nonce + 1;
        assignedNonces.push(nonce);
        activeBroadcasts -= 1;
      }),
      runsService.withBroadcasterNonceLock(84532, testBroadcaster, async () => {
        activeBroadcasts += 1;
        maxActiveBroadcasts = Math.max(maxActiveBroadcasts, activeBroadcasts);
        const nonce = nextNonce;
        await new Promise((r) => setTimeout(r, 80));
        nextNonce = nonce + 1;
        assignedNonces.push(nonce);
        activeBroadcasts -= 1;
      }),
    ]);
    assert.equal(maxActiveBroadcasts, 1, 'Concurrent broadcaster submissions must be serialized');
    assert.deepEqual(assignedNonces, [0, 1], 'Serialized broadcaster submissions must reserve distinct nonces');

    console.log('RESOURCE_ARCHITECTURE_TESTS_PASS');
  } finally {
    if (p0) await p0.close();
    if (p1) await p1.close();
    fs.rmSync(tmpMpc, { recursive: true, force: true });
    await app.close();
    await prisma.$disconnect();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
