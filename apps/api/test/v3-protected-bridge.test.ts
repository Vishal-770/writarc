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
import { keccak256, stringToHex, toBytes, type Hex } from 'viem';
import { AppModule } from '../dist/app.module.js';
import { PrismaService } from '../dist/prisma.service.js';
import { sha256Hex } from '../dist/auth/auth.service.js';

const ownerA = privateKeyToAccount('0x1111111111111111111111111111111111111111111111111111111111111111');
const proposerKey = privateKeyToAccount('0x3333333333333333333333333333333333333333333333333333333333333333');
const riskKey = privateKeyToAccount('0x6666666666666666666666666666666666666666666666666666666666666666');
const humanKey = privateKeyToAccount('0x7777777777777777777777777777777777777777777777777777777777777777');
const broadcasterKey = privateKeyToAccount('0x8888888888888888888888888888888888888888888888888888888888888888');

async function loginSiwe(baseUrl: string, account: ReturnType<typeof privateKeyToAccount>) {
  const ch = await (
    await fetch(`${baseUrl}/v1/auth/challenge`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ walletAddress: account.address, chainId: 84532 }),
    })
  ).json();
  const signature = await account.signMessage({ message: ch.message });
  const verRes = await fetch(`${baseUrl}/v1/auth/verify`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ challengeId: ch.challengeId, message: ch.message, signature }),
  });
  const cookies = verRes.headers.getSetCookie();
  const cookieHeader = cookies.map((c) => c.split(';')[0]).join('; ');
  const csrfToken = cookies.find((c) => c.startsWith('gwc_csrf='))!.split(';')[0].split('=')[1];
  return { cookieHeader, csrfToken };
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
    const headersA = { 'content-type': 'application/json', cookie: authA.cookieHeader, 'x-csrf-token': authA.csrfToken };
    const ws = await (await fetch(`${baseUrl}/v1/workspaces`, { method: 'POST', headers: headersA, body: JSON.stringify({ name: `v3-bridge-${Date.now()}` }) })).json();

    // Register Proposer & Risk agents with direct credentials in test DB
    const propRes = await fetch(`${baseUrl}/v1/agents`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({
        workspaceId: ws.id,
        name: 'bridge-proposer',
        provider: 'CUSTOM',
        role: 'PROPOSER',
        intentAddress: proposerKey.address,
        nativeAddress: proposerKey.address,
      }),
    });
    const propAgent = await propRes.json();
    const propProf = await prisma.agentProfile.findFirstOrThrow({ where: { agentId: propAgent.id } });
    const propInst = await prisma.agentInstallation.create({
      data: { agentId: propAgent.id, profileId: propProf.id, transport: 'POLL_RUNNER', health: 'ONLINE' },
    });
    const propToken = `agt_${crypto.randomBytes(16).toString('hex')}`;
    await prisma.agentCredential.create({
      data: {
        installationId: propInst.id,
        tokenHash: sha256Hex(propToken),
        scopes: [
          'workflow:read',
          'workflow:invoke',
          'run:read',
          'task:claim/AUTHORIZE_INVOCATION',
          'task:complete/AUTHORIZE_INVOCATION',
          'task:claim/PROPOSE_ACTION',
          'task:complete/PROPOSE_ACTION',
          'task:claim/SIGN_INTENT',
          'task:complete/SIGN_INTENT',
        ],
        expiresAt: new Date(Date.now() + 86400_000),
      },
    });

    const riskRes = await fetch(`${baseUrl}/v1/agents`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({
        workspaceId: ws.id,
        name: 'bridge-risk',
        provider: 'CUSTOM',
        role: 'RISK_REVIEWER',
        intentAddress: riskKey.address,
      }),
    });
    const riskAgent = await riskRes.json();

    const acct = await prisma.account.create({
      data: {
        workspaceId: ws.id,
        chainId: 84532,
        address: ('0x' + crypto.randomBytes(20).toString('hex')).toLowerCase(),
        factory: '0x0000000000000000000000000000000000000001',
        owner: ownerA.address.toLowerCase(),
        recovery: humanKey.address.toLowerCase(),
        broadcaster: broadcasterKey.address.toLowerCase(),
        release: '1.1.0',
        deploymentTx: '0x' + crypto.randomBytes(32).toString('hex'),
      },
    });

    // Build V3 Protected Graph: trigger.manual -> agent.propose -> chain.protectedPayment -> data.output
    const graphV3 = {
      schemaVersion: 3,
      name: 'V3 Protected Bridge',
      financial: {
        account: acct.address,
        token: '0x693e2b15488998243ad64255cba0e1f58bd7786c',
        proposer: proposerKey.address.toLowerCase(),
        nativeRequester: proposerKey.address.toLowerCase(),
        riskReviewer: riskKey.address.toLowerCase(),
        humanApprover: humanKey.address.toLowerCase(),
        signerScheme: 'eoa',
        globalCapBaseUnits: '50000000',
        expiryUnix: Math.floor(Date.now() / 1000) + 86400,
      },
      nodes: [
        {
          id: 'start',
          kind: 'trigger.manual',
          version: 1,
          label: 'Start',
          config: { inputSchema: { type: 'object', properties: { invoice: { type: 'string' } } }, defaultInput: { invoice: 'INV-42' } },
          bindings: {},
          settings: { timeoutMs: 10000, maxAttempts: 1, retryBackoffMs: 0, onError: 'stop' },
        },
        {
          id: 'prop',
          kind: 'agent.propose',
          version: 1,
          label: 'Propose',
          config: {
            agentId: propAgent.id,
            instructions: 'Propose exact invoice amount',
            maxAmountBaseUnits: '20000000',
            linkedPaymentNodeId: 'payA',
          },
          bindings: { invoice: { kind: 'ref', nodeId: 'start', port: 'out', path: ['input', 'invoice'] } },
          settings: { timeoutMs: 30000, maxAttempts: 1, retryBackoffMs: 0, onError: 'stop' },
        },
        {
          id: 'payA',
          kind: 'chain.protectedPayment',
          version: 1,
          label: 'Pay A',
          config: {
            actionId: 'A',
            recipient: '0x3333333333333333333333333333333333333333',
            maxAmountBaseUnits: '20000000',
            amountBinding: { kind: 'ref', nodeId: 'prop', port: 'out', path: ['amountBaseUnits'] },
            riskPrompt: 'Verify invoice',
          },
          bindings: {},
          settings: { timeoutMs: 30000, maxAttempts: 1, retryBackoffMs: 0, onError: 'stop' },
        },
        {
          id: 'out1',
          kind: 'data.output',
          version: 1,
          label: 'Result',
          config: { fields: [{ targetKey: 'txHash', valueBinding: { kind: 'ref', nodeId: 'payA', port: 'out', path: ['txHash'] } }] },
          bindings: {},
          settings: { timeoutMs: 10000, maxAttempts: 1, retryBackoffMs: 0, onError: 'stop' },
        },
      ],
      edges: [
        { id: 'e1', from: 'start', fromPort: 'out', to: 'prop', toPort: 'in' },
        { id: 'e2', from: 'prop', fromPort: 'out', to: 'payA', toPort: 'in' },
        { id: 'e3', from: 'payA', fromPort: 'out', to: 'out1', toPort: 'in' },
      ],
    };

    const wf = (await (await fetch(`${baseUrl}/v1/workflows`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({ workspaceId: ws.id, name: 'V3 Protected Bridge', source: graphV3, layout: {} }),
    })).json()).workflow;

    const pubRes = await fetch(`${baseUrl}/v1/workflows/${wf.id}/publish`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({
        expectedRevision: 1,
        accountId: acct.id,
        proposerAgentId: propAgent.id,
        riskAgentId: riskAgent.id,
      }),
    });
    const pubText = await pubRes.text();
    assert.equal(pubRes.status, 201, pubText);
    const pub = JSON.parse(pubText);
    assert.equal(pub.version.protectedProfile, 'FINANCIAL_V1');

    const act = (await (await fetch(`${baseUrl}/v1/activations`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({ versionId: pub.version.id, deploymentId: pub.deployment.id, enabled: true }),
    })).json()).activation;

    // 1. TEST mode runs without active vault and previews chain.protectedPayment
    const testRunRes = await fetch(`${baseUrl}/v1/activations/${act.id}/invoke`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({ input: { invoice: 'INV-TEST' }, idempotencyKey: `test-${Date.now()}`, mode: 'TEST' }),
    });
    assert.equal(testRunRes.status, 202);
    const testRunId = (await testRunRes.json()).runId;
    // Wait for agent.propose task, complete it, and verify payA completes with PREVIEW_ONLY
    let propTask: any = null;
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 400));
      const tasks = (await (await fetch(`${baseUrl}/v1/agent/tasks`, { headers: { authorization: `Bearer ${propToken}` } })).json()).tasks;
      propTask = tasks.find((t: any) => t.kind === 'PROPOSE_ACTION');
      if (propTask) break;
    }
    assert.ok(propTask, 'Expected PROPOSE_ACTION task in TEST mode');
    const claimedProp = await (await fetch(`${baseUrl}/v1/tasks/${propTask.id}/claim`, {
      method: 'POST',
      headers: { authorization: `Bearer ${propToken}` },
      body: '{}',
    })).json();
    const compProp = await fetch(`${baseUrl}/v1/tasks/${propTask.id}/complete`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${propToken}` },
      body: JSON.stringify({
        generation: claimedProp.leaseGeneration,
        attemptToken: claimedProp.attemptToken,
        inputHash: claimedProp.inputHash,
        result: { amountBaseUnits: '10000000', reason: 'Invoice verified' },
      }),
    });
    assert.equal(compProp.status, 201);

    let testFinal: any = null;
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 400));
      testFinal = (await (await fetch(`${baseUrl}/v1/runs/${testRunId}`, { headers: headersA })).json()).run;
      if (testFinal.status === 'COMPLETED') break;
    }
    assert.equal(testFinal.status, 'COMPLETED');
    const payNodeRun = testFinal.nodeRuns.find((n: any) => n.nodeId === 'payA');
    assert.equal(payNodeRun.outputRef.status, 'PREVIEW_ONLY');
    assert.equal(testFinal.actionRuns.length, 0);

    // 2. Error-port routing test (http.read on non-existent connection routes to 'error' port instead of failing run)
    const errPortGraph = {
      schemaVersion: 3,
      name: 'Error Port Test',
      nodes: [
        {
          id: 'start',
          kind: 'trigger.manual',
          version: 1,
          label: 'Start',
          config: { inputSchema: { type: 'object' }, defaultInput: {} },
          bindings: {},
          settings: { timeoutMs: 10000, maxAttempts: 1, retryBackoffMs: 0, onError: 'stop' },
        },
        {
          id: 'http1',
          kind: 'http.read',
          version: 1,
          label: 'HTTP',
          config: { connectionId: '00000000-0000-0000-0000-000000000000', path: '/' },
          bindings: {},
          settings: { timeoutMs: 5000, maxAttempts: 1, retryBackoffMs: 0, onError: 'error-port' },
        },
        {
          id: 'errOut',
          kind: 'data.output',
          version: 1,
          label: 'Err Out',
          config: {
            fields: [{ targetKey: 'errCode', valueBinding: { kind: 'ref', nodeId: 'http1', port: 'error', path: ['error', 'code'] } }],
          },
          bindings: {},
          settings: { timeoutMs: 5000, maxAttempts: 1, retryBackoffMs: 0, onError: 'stop' },
        },
      ],
      edges: [
        { id: 'e1', from: 'start', fromPort: 'out', to: 'http1', toPort: 'in' },
        { id: 'e2', from: 'http1', fromPort: 'error', to: 'errOut', toPort: 'in' },
      ],
    };
    const errWf = (await (await fetch(`${baseUrl}/v1/workflows`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({ workspaceId: ws.id, name: 'Error Port Test', source: errPortGraph, layout: {} }),
    })).json()).workflow;
    const errPub = await (await fetch(`${baseUrl}/v1/workflows/${errWf.id}/publish`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({ expectedRevision: 1 }),
    })).json();
    const errAct = (await (await fetch(`${baseUrl}/v1/activations`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({ versionId: errPub.version.id, enabled: true }),
    })).json()).activation;
    const errRunId = (await (await fetch(`${baseUrl}/v1/activations/${errAct.id}/invoke`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({ input: {}, idempotencyKey: `err-${Date.now()}`, mode: 'LIVE' }),
    })).json()).runId;
    let errFinal: any = null;
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 400));
      errFinal = (await (await fetch(`${baseUrl}/v1/runs/${errRunId}`, { headers: headersA })).json()).run;
      if (errFinal.status === 'COMPLETED' || errFinal.status === 'FAILED') break;
    }
    assert.equal(errFinal.status, 'COMPLETED');
    assert.equal(errFinal.output.errOut.errCode, 'CONNECTION_UNAVAILABLE');

    console.log('V3_PROTECTED_BRIDGE_AND_ERROR_PORT_PASS');
  } finally {
    await app.close();
    await prisma.$disconnect();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
