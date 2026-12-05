import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { NestFactory } from '@nestjs/core';
import { privateKeyToAccount } from 'viem/accounts';
import { type Hex } from 'viem';

import dotenv from 'dotenv';
import path from 'node:path';
dotenv.config({ path: path.resolve(import.meta.dirname, '../../../.env') });

const devDb = process.env.DATABASE_URL!;
if (devDb) {
  process.env.DATABASE_URL = devDb.replace(/\/[^/]+$/, '/governance_test');
}

import { AppModule } from '../dist/app.module.js';
import { PrismaService } from '../dist/prisma.service.js';
import { executeClaimedTask } from '../../../packages/agent-connector/src/tasks.js';

const ownerA = privateKeyToAccount('0x1111111111111111111111111111111111111111111111111111111111111111');
const ownerB = privateKeyToAccount('0x2222222222222222222222222222222222222222222222222222222222222222');
const agentKey = privateKeyToAccount('0x3333333333333333333333333333333333333333333333333333333333333333');
const wrongKey = privateKeyToAccount('0x4444444444444444444444444444444444444444444444444444444444444444');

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
  const csrfToken = csrfPair.split(';')[0].split('=')[1];
  return { cookieHeader, csrfToken };
}

async function run() {
  const app = await NestFactory.create(AppModule, { logger: ['error'] });
  app.setGlobalPrefix('v1');
  await app.listen(0, '127.0.0.1');
  const addr = app.getHttpServer().address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  const prisma = app.get(PrismaService);

  try {
    const authA = await loginSiwe(baseUrl, ownerA);
    const authB = await loginSiwe(baseUrl, ownerB);

    const headersA = {
      'content-type': 'application/json',
      cookie: authA.cookieHeader,
      'x-csrf-token': authA.csrfToken,
    };
    const headersB = {
      'content-type': 'application/json',
      cookie: authB.cookieHeader,
      'x-csrf-token': authB.csrfToken,
    };

    // Create Workspace A & B
    const wsARes = await fetch(`${baseUrl}/v1/workspaces`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({ name: `ws-a-${Date.now()}` }),
    });
    const wsA = await wsARes.json();
    assert.equal(wsARes.status, 201);

    const wsBRes = await fetch(`${baseUrl}/v1/workspaces`, {
      method: 'POST',
      headers: headersB,
      body: JSON.stringify({ name: `ws-b-${Date.now()}` }),
    });
    const wsB = await wsBRes.json();
    assert.equal(wsBRes.status, 201);

    // Register Agent in Workspace A
    const agRes = await fetch(`${baseUrl}/v1/agents`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({
        workspaceId: wsA.id,
        name: 'sec-proposer',
        provider: 'CUSTOM',
        role: 'PROPOSER',
        intentAddress: agentKey.address,
        nativeAddress: agentKey.address,
      }),
    });
    const agData = await agRes.json();
    assert.equal(agRes.status, 201);
    const agentId = agData.id ?? agData.agent?.id;

    // 1. Pairing security tests
    const pairRes = await fetch(`${baseUrl}/v1/agents/${agentId}/pairings`, {
      method: 'POST',
      headers: headersA,
      body: '{}',
    });
    const pairData = await pairRes.json();
    assert.equal(pairRes.status, 201);

    const exRes = await fetch(`${baseUrl}/v1/agent-pairings/exchange`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        code: pairData.pairingCode,
        candidateAddress: agentKey.address,
        transport: 'POLL_RUNNER',
      }),
    });
    const ex = await exRes.json();
    assert.equal(exRes.status, 201);

    // 1a. Malformed signature rejected
    const badSigRes = await fetch(`${baseUrl}/v1/agent-pairings/prove`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ pairingId: ex.pairingId, signature: '0xdeadbeef' }),
    });
    assert.equal(badSigRes.status, 403);

    // 1b. Wrong signer rejected
    const wrongSig = await wrongKey.signTypedData({
      domain: ex.domain,
      types: {
        AgentPairing: [
          { name: 'workspaceHash', type: 'bytes32' },
          { name: 'agentHash', type: 'bytes32' },
          { name: 'installationHash', type: 'bytes32' },
          { name: 'signer', type: 'address' },
          { name: 'nonce', type: 'bytes32' },
          { name: 'deadline', type: 'uint256' },
        ],
      },
      primaryType: 'AgentPairing',
      message: {
        ...ex.challenge,
        deadline: BigInt(ex.challenge.deadline),
      },
    });
    const wrongSignerRes = await fetch(`${baseUrl}/v1/agent-pairings/prove`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ pairingId: ex.pairingId, signature: wrongSig }),
    });
    assert.equal(wrongSignerRes.status, 403);

    // 1c. Valid signature succeeds
    const validSig = await agentKey.signTypedData({
      domain: ex.domain,
      types: {
        AgentPairing: [
          { name: 'workspaceHash', type: 'bytes32' },
          { name: 'agentHash', type: 'bytes32' },
          { name: 'installationHash', type: 'bytes32' },
          { name: 'signer', type: 'address' },
          { name: 'nonce', type: 'bytes32' },
          { name: 'deadline', type: 'uint256' },
        ],
      },
      primaryType: 'AgentPairing',
      message: {
        ...ex.challenge,
        deadline: BigInt(ex.challenge.deadline),
      },
    });
    const okProveRes = await fetch(`${baseUrl}/v1/agent-pairings/prove`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ pairingId: ex.pairingId, signature: validSig }),
    });
    const okProve = await okProveRes.json();
    assert.equal(okProveRes.status, 201);
    assert.equal(okProve.ok, true);

    // 1d. Replay rejected
    const replayRes = await fetch(`${baseUrl}/v1/agent-pairings/prove`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ pairingId: ex.pairingId, signature: validSig }),
    });
    assert.equal(replayRes.status, 400);

    // 1e. Redeem before owner confirm rejected
    const unconfirmedRedeem = await fetch(`${baseUrl}/v1/agent-pairings/credential`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ redemptionHandle: okProve.redemptionHandle }),
    });
    assert.equal(unconfirmedRedeem.status, 403);

    // Owner confirms
    const confirmRes = await fetch(`${baseUrl}/v1/agents/${agentId}/pairings/${ex.pairingId}/confirm`, {
      method: 'POST',
      headers: headersA,
      body: '{}',
    });
    assert.equal(confirmRes.status, 201);

    // 1f. Concurrent redemption: only 1 succeeds
    const [r1, r2] = await Promise.all([
      fetch(`${baseUrl}/v1/agent-pairings/credential`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ redemptionHandle: okProve.redemptionHandle }),
      }),
      fetch(`${baseUrl}/v1/agent-pairings/credential`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ redemptionHandle: okProve.redemptionHandle }),
      }),
    ]);
    const statuses = [r1.status, r2.status].sort();
    assert.equal(statuses[0], 201);
    assert.ok(statuses[1] === 403 || statuses[1] === 409, `Expected second redeem 403/409, got ${statuses[1]}`);
    const credBody = r1.status === 201 ? await r1.json() : await r2.json();
    const agentToken = credBody.token as string;

    // 2. Cross-workspace isolation on SignerProfile & Agent
    const ceremonyRes = await fetch(`${baseUrl}/v1/signers/ceremonies`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({ agentId, participant0PeerId: 'p0', participant1PeerId: 'p1' }),
    });
    const ceremonyData = await ceremonyRes.json();
    assert.equal(ceremonyRes.status, 201);

    const crossSignerRes = await fetch(`${baseUrl}/v1/signers/${ceremonyData.profile.id}`, {
      headers: headersB,
    });
    assert.equal(crossSignerRes.status, 404);

    const crossAgentRes = await fetch(`${baseUrl}/v1/agents/${agentId}`, {
      headers: headersB,
    });
    assert.equal(crossAgentRes.status, 404);

    // 3. Deployment invoke signature & deadline verification
    const acct = await prisma.account.upsert({
      where: { chainId_address: { chainId: 84532, address: '0x5680e7cbc907671d80461b6d804f0429eea155fa' } },
      update: { workspaceId: wsA.id },
      create: {
        workspaceId: wsA.id,
        chainId: 84532,
        address: '0x5680e7cbc907671d80461b6d804f0429eea155fa',
        factory: '0x0000000000000000000000000000000000000001',
        owner: ownerA.address.toLowerCase(),
        recovery: ownerB.address.toLowerCase(),
        broadcaster: wrongKey.address.toLowerCase(),
        release: '1.1.0',
        deploymentTx: '0x' + 'cc'.repeat(32),
      },
    });
    const wf = await prisma.workflow.create({
      data: {
        workspaceId: wsA.id,
        name: 'sec-dep-wf',
        slug: `sec-dep-wf-${Date.now()}`,
        draftSource: {},
        layout: {},
      },
    });
    const ver = await prisma.version.create({
      data: {
        workflowId: wf.id,
        versionNo: 1,
        compilerVersion: '0.1.0',
        schemaVersion: 1,
        source: {},
        normalizedIr: { totalBudget: '1000', expiry: String(Math.floor(Date.now() / 1000) + 3600), actions: [{ id: 'A', index: 0, maxAmount: '1000', dependencyMask: '0' }] },
        executionPlan: { nodes: [] },
        semanticHash: '0x' + 'aa'.repeat(32),
      },
    });
    const dep = await prisma.deployment.create({
      data: {
        workspaceId: wsA.id,
        versionId: ver.id,
        accountId: acct.id,
        chainId: 84532,
        policyHash: '0x' + 'bb'.repeat(32),
        vaultAddress: ('0x' + crypto.randomBytes(20).toString('hex')).toLowerCase(),
        state: 'ACTIVE',
      },
    });
    const activeProf = await prisma.agentProfile.findFirstOrThrow({ where: { agentId } });
    await prisma.agentBinding.create({
      data: {
        deploymentId: dep.id,
        role: 'PROPOSER',
        agentId,
        profileId: activeProf.id,
        signerAddress: agentKey.address.toLowerCase(),
      },
    });

    // Expired deadline rejected
    const expInvRes = await fetch(`${baseUrl}/v1/deployments/${dep.id}/invoke`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${agentToken}` },
      body: JSON.stringify({
        amounts: { A: '100' },
        idempotencyKey: 'k1',
        nonce: '0x' + '11'.repeat(32),
        deadline: '1',
        signature: '0xdeadbeef',
      }),
    });
    assert.equal(expInvRes.status, 400);

    // Forged signature rejected
    const forgedInvRes = await fetch(`${baseUrl}/v1/deployments/${dep.id}/invoke`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${agentToken}` },
      body: JSON.stringify({
        amounts: { A: '100' },
        idempotencyKey: 'k1',
        nonce: '0x' + '11'.repeat(32),
        deadline: String(Math.floor(Date.now() / 1000) + 300),
        signature: '0xdeadbeef',
      }),
    });
    assert.equal(forgedInvRes.status, 403);

    // 4. Connector runner refuses automatic EVALUATE_RISK approval
    await assert.rejects(
      () =>
        executeClaimedTask(
          {} as any,
          { profileName: 'test', apiOrigin: baseUrl, rpcUrl: '', agentId, installationId: ex.installationId, signerAddress: agentKey.address, provider: 'CUSTOM', scopes: [] },
          { apiToken: agentToken, privateKey: '0x3333333333333333333333333333333333333333333333333333333333333333' },
          { kind: 'EVALUATE_RISK', taskId: crypto.randomUUID(), input: {} }
        ),
      /RISK_DECISION_REQUIRED/
    );

    console.log('PHASE_1_SECURITY_TESTS_PASS');
  } finally {
    await app.close();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
