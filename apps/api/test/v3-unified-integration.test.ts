import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import dotenv from 'dotenv';
import path from 'node:path';
dotenv.config({ path: path.resolve(import.meta.dirname, '../../../.env') });

const devDb = process.env.DATABASE_URL!;
if (devDb) {
  process.env.DATABASE_URL = devDb.replace(/\/[^/]+$/, '/governance_test');
}

import { NestFactory } from '@nestjs/core';
import { privateKeyToAccount } from 'viem/accounts';
import { AppModule } from '../dist/app.module.js';
import { PrismaService } from '../dist/prisma.service.js';

const ownerA = privateKeyToAccount('0x1111111111111111111111111111111111111111111111111111111111111111');
const ownerB = privateKeyToAccount('0x2222222222222222222222222222222222222222222222222222222222222222');
const walletC = privateKeyToAccount('0x5555555555555555555555555555555555555555555555555555555555555555');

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

  try {
    const authA = await loginSiwe(baseUrl, ownerA);
    const authB = await loginSiwe(baseUrl, ownerB);
    const headersA = { 'content-type': 'application/json', cookie: authA.cookieHeader, 'x-csrf-token': authA.csrfToken };
    const headersB = { 'content-type': 'application/json', cookie: authB.cookieHeader, 'x-csrf-token': authB.csrfToken };

    const wsA = await (await fetch(`${baseUrl}/v1/workspaces`, { method: 'POST', headers: headersA, body: JSON.stringify({ name: `v3-int-${Date.now()}` }) })).json();
    const wsB = await (await fetch(`${baseUrl}/v1/workspaces`, { method: 'POST', headers: headersB, body: JSON.stringify({ name: `v3-int-b-${Date.now()}` }) })).json();

    // 1. Wallet linking challenge -> wrong signer rejected -> valid signature verified -> cross-workspace denied -> disable
    const chRes = await fetch(`${baseUrl}/v1/wallets/challenge`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({ workspaceId: wsA.id, address: walletC.address, label: 'Approver C', purpose: 'HUMAN_APPROVER' }),
    });
    assert.equal(chRes.status, 201);
    const chData = await chRes.json();

    const wrongVerify = await fetch(`${baseUrl}/v1/wallets/${chData.wallet.id}/verify`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({ signature: await ownerA.signMessage({ message: chData.message }) }),
    });
    assert.equal(wrongVerify.status, 403);

    const validVerify = await fetch(`${baseUrl}/v1/wallets/${chData.wallet.id}/verify`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({ signature: await walletC.signMessage({ message: chData.message }) }),
    });
    assert.equal(validVerify.status, 201);
    const verifiedWallet = await validVerify.json();
    assert.equal(verifiedWallet.wallet.status, 'VERIFIED');

    const crossWallet = await fetch(`${baseUrl}/v1/wallets/${chData.wallet.id}/affected-policies`, { headers: headersB });
    assert.equal(crossWallet.status, 404);

    const disWallet = await fetch(`${baseUrl}/v1/wallets/${chData.wallet.id}/disable`, { method: 'POST', headers: headersA, body: '{}' });
    assert.equal(disWallet.status, 201);
    assert.equal((await disWallet.json()).wallet.status, 'DISABLED');

    // 2. Signers list endpoint
    const signersListRes = await fetch(`${baseUrl}/v1/signers?workspaceId=${wsA.id}`, { headers: headersA });
    assert.equal(signersListRes.status, 200);

    // 3. Workflow create, export, clone, import, archive, test-node
    const graphV3 = {
      schemaVersion: 3,
      name: 'V3 Unified Test',
      nodes: [
        {
          id: 'start',
          kind: 'trigger.manual',
          version: 1,
          label: 'Start',
          config: { inputSchema: { type: 'object', properties: { amount: { type: 'string' } } }, defaultInput: { amount: '1000000' } },
          bindings: {},
          settings: { timeoutMs: 10000, maxAttempts: 1, retryBackoffMs: 0, onError: 'stop' },
        },
        {
          id: 'set1',
          kind: 'data.set',
          version: 1,
          label: 'Prepare',
          config: {
            fields: [
              { targetKey: 'amountBaseUnits', type: 'uint', valueBinding: { kind: 'ref', nodeId: 'start', port: 'out', path: ['input', 'amount'] } },
            ],
          },
          bindings: {},
          settings: { timeoutMs: 10000, maxAttempts: 1, retryBackoffMs: 0, onError: 'stop' },
        },
        {
          id: 'out1',
          kind: 'data.output',
          version: 1,
          label: 'Out',
          config: {
            fields: [
              { targetKey: 'amountBaseUnits', valueBinding: { kind: 'ref', nodeId: 'set1', port: 'out', path: ['amountBaseUnits'] } },
            ],
          },
          bindings: {},
          settings: { timeoutMs: 10000, maxAttempts: 1, retryBackoffMs: 0, onError: 'stop' },
        },
      ],
      edges: [
        { id: 'e1', from: 'start', fromPort: 'out', to: 'set1', toPort: 'in' },
        { id: 'e2', from: 'set1', fromPort: 'out', to: 'out1', toPort: 'in' },
      ],
    };

    const wfRes = await fetch(`${baseUrl}/v1/workflows`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({ workspaceId: wsA.id, name: 'V3 Unified Test', source: graphV3, layout: {} }),
    });
    assert.equal(wfRes.status, 201);
    const wf = (await wfRes.json()).workflow;

    const expRes = await fetch(`${baseUrl}/v1/workflows/${wf.id}/export`, { headers: headersA });
    assert.equal(expRes.status, 200);
    const exported = await expRes.json();
    assert.equal(exported.schemaVersion, 3);

    const cloneRes = await fetch(`${baseUrl}/v1/workflows/${wf.id}/clone`, { method: 'POST', headers: headersA, body: '{}' });
    assert.equal(cloneRes.status, 201);
    const clonedWf = (await cloneRes.json()).workflow;

    const archRes = await fetch(`${baseUrl}/v1/workflows/${clonedWf.id}/archive`, { method: 'POST', headers: headersA, body: '{}' });
    assert.equal(archRes.status, 201);

    // Test-node preview on chain.protectedPayment (no financial side effects)
    const testNodeRes = await fetch(`${baseUrl}/v1/runs/test-node`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({
        workspaceId: wsA.id,
        node: {
          id: 'payA',
          kind: 'chain.protectedPayment',
          config: { actionId: 'A', recipient: '0x3333333333333333333333333333333333333333', maxAmountBaseUnits: '50000000' },
        },
      }),
    });
    assert.equal(testNodeRes.status, 201);
    const testNodeBody = await testNodeRes.json();
    assert.equal(testNodeBody.previewOnly, true);
    assert.equal(testNodeBody.outcome.output.status, 'PREVIEW_ONLY');

    // 4. Publish, Activate, Run, and verify completed output
    const pubRes = await fetch(`${baseUrl}/v1/workflows/${wf.id}/publish`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({ expectedRevision: 1 }),
    });
    assert.equal(pubRes.status, 201);
    const ver = (await pubRes.json()).version;

    const actRes = await fetch(`${baseUrl}/v1/activations`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({ versionId: ver.id, enabled: true }),
    });
    assert.equal(actRes.status, 201);
    const act = (await actRes.json()).activation;

    const invRes = await fetch(`${baseUrl}/v1/activations/${act.id}/invoke`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({ input: { amount: '123456' }, idempotencyKey: `v3-run-${Date.now()}`, mode: 'LIVE' }),
    });
    assert.equal(invRes.status, 202);
    const inv = await invRes.json();

    // Poll until COMPLETED (worker tick runs every 1500ms)
    let finalRun: any = null;
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 500));
      const rRes = await fetch(`${baseUrl}/v1/runs/${inv.runId}`, { headers: headersA });
      finalRun = (await rRes.json()).run;
      if (['COMPLETED', 'FAILED', 'CANCELLED', 'STOPPED'].includes(finalRun.status)) break;
    }
    assert.equal(finalRun.status, 'COMPLETED');
    assert.equal(finalRun.output.out1.amountBaseUnits, '123456');

    // 5. Run cancel test
    const inv2Res = await fetch(`${baseUrl}/v1/activations/${act.id}/invoke`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({ input: { amount: '999' }, idempotencyKey: `v3-cancel-${Date.now()}`, mode: 'LIVE' }),
    });
    const inv2 = await inv2Res.json();
    const cancelRes = await fetch(`${baseUrl}/v1/runs/${inv2.runId}/cancel`, { method: 'POST', headers: headersA, body: '{}' });
    assert.equal(cancelRes.status, 201);
    assert.equal((await cancelRes.json()).status, 'CANCELLED');

    console.log('V3_UNIFIED_INTEGRATION_TESTS_PASS');
  } finally {
    await app.close();
    await prisma.$disconnect();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
