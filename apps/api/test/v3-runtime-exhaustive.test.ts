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
import { claimNextJob, completeJob } from '@writarc/runtime';
import { AppModule } from '../dist/app.module.js';
import { PrismaService } from '../dist/prisma.service.js';

const owner = privateKeyToAccount('0x3333333333333333333333333333333333333333333333333333333333333333');
const defaultSettings = { timeoutMs: 10000, maxAttempts: 1, retryBackoffMs: 0, onError: 'stop' as const };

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

async function createPublishActivateInvoke(
  baseUrl: string,
  headers: Record<string, string>,
  workspaceId: string,
  name: string,
  graph: any,
  input: any,
) {
  const wfRes = await fetch(`${baseUrl}/v1/workflows`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ workspaceId, name, source: graph }),
  });
  const wf = await wfRes.json();
  assert.equal(wfRes.status, 201, `Create workflow failed: ${JSON.stringify(wf)}`);

  const workflowId = wf.workflow?.id ?? wf.id;
  const pubRes = await fetch(`${baseUrl}/v1/workflows/${workflowId}/publish`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ expectedRevision: wf.workflow?.revision ?? 1 }),
  });
  const pub = await pubRes.json();
  assert.equal(pubRes.status, 201, `Publish failed: ${JSON.stringify(pub)}`);

  const actRes = await fetch(`${baseUrl}/v1/activations`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      workspaceId,
      versionId: pub.version.id,
      status: 'ACTIVE',
    }),
  });
  const act = await actRes.json();
  assert.equal(actRes.status, 201, `Activate failed: ${JSON.stringify(act)}`);

  const activationId = act.activation?.id ?? act.id;
  const invRes = await fetch(`${baseUrl}/v1/activations/${activationId}/invoke`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ input, idempotencyKey: crypto.randomUUID() }),
  });
  const inv = await invRes.json();
  assert.ok(invRes.status === 201 || invRes.status === 202, `Invoke failed: ${JSON.stringify(inv)}`);
  return (inv.run?.id ?? inv.runId) as string;
}

async function pollRun(baseUrl: string, headers: Record<string, string>, runId: string, targetStatuses: string[], timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const r = await fetch(`${baseUrl}/v1/runs/${runId}`, { headers });
    const data = await r.json();
    if (targetStatuses.includes(data.run.status)) {
      return data;
    }
    await new Promise((res) => setTimeout(res, 250));
  }
  throw new Error(`Run ${runId} did not reach ${targetStatuses.join('/')} within ${timeoutMs}ms`);
}

async function run() {
  const app = await NestFactory.create(AppModule, { logger: ['error'] });
  app.setGlobalPrefix('v1');
  await app.listen(0, '127.0.0.1');
  const port = (app.getHttpServer().address() as { port: number }).port;
  const baseUrl = `http://127.0.0.1:${port}`;
  const prisma = app.get(PrismaService);

  try {
    const auth = await loginSiwe(baseUrl, owner);
    const headers = { 'content-type': 'application/json', cookie: auth.cookieHeader, 'x-csrf-token': auth.csrfToken };
    const ws = await (await fetch(`${baseUrl}/v1/workspaces`, { method: 'POST', headers, body: JSON.stringify({ name: `v3-exh-${Date.now()}` }) })).json();

    // 1. Parallel branches + data.merge (all-branches) + data.output
    const parallelGraph = {
      schemaVersion: 3,
      name: 'Parallel Merge',
      nodes: [
        { id: 'start', kind: 'trigger.manual', version: 1, label: 'Start', config: { inputSchema: { type: 'object', properties: { val: { type: 'string' } }, required: ['val'] } }, settings: defaultSettings },
        { id: 'b1', kind: 'data.set', version: 1, label: 'Branch 1', config: { fields: [{ targetKey: 'left', type: 'string', valueBinding: { kind: 'literal', value: 'L' } }] }, settings: defaultSettings },
        { id: 'b2', kind: 'data.set', version: 1, label: 'Branch 2', config: { fields: [{ targetKey: 'right', type: 'string', valueBinding: { kind: 'literal', value: 'R' } }] }, settings: defaultSettings },
        { id: 'merge', kind: 'data.merge', version: 1, label: 'Merge', config: { mode: 'wait-all' }, settings: defaultSettings },
        { id: 'out', kind: 'data.output', version: 1, label: 'Output', config: { fields: [{ targetKey: 'merged', valueBinding: { kind: 'ref', nodeId: 'merge', port: 'out', path: ['inputs'] } }] }, settings: defaultSettings },
      ],
      edges: [
        { id: 'e1', from: 'start', fromPort: 'out', to: 'b1', toPort: 'in' },
        { id: 'e2', from: 'start', fromPort: 'out', to: 'b2', toPort: 'in' },
        { id: 'e3', from: 'b1', fromPort: 'out', to: 'merge', toPort: 'in_1' },
        { id: 'e4', from: 'b2', fromPort: 'out', to: 'merge', toPort: 'in_2' },
        { id: 'e5', from: 'merge', fromPort: 'out', to: 'out', toPort: 'in' },
      ],
    };
    const r1 = await createPublishActivateInvoke(baseUrl, headers, ws.id, 'Parallel Merge', parallelGraph, { val: 'ok' });
    const d1 = await pollRun(baseUrl, headers, r1, ['COMPLETED', 'FAILED']);
    assert.equal(d1.run.status, 'COMPLETED');
    const nodes1 = d1.run?.nodeRuns ?? [];
    const outNode1 = nodes1.find((n: any) => n.nodeId === 'out');
    const outPayload1 = outNode1.outputRef ?? outNode1.outputJson ?? outNode1.output;
    assert.deepEqual(outPayload1.merged, { in_1: { left: 'L' }, in_2: { right: 'R' } });

    // 2. Conditional routing (logic.if skips false branch)
    const condGraph = {
      schemaVersion: 3,
      name: 'Conditional Skip',
      nodes: [
        { id: 'start', kind: 'trigger.manual', version: 1, label: 'Start', config: { inputSchema: { type: 'object', properties: { n: { type: 'string' } }, required: ['n'] } }, settings: defaultSettings },
        { id: 'cond', kind: 'logic.if', version: 1, label: 'Check > 10', config: { left: { kind: 'ref', nodeId: 'start', port: 'out', path: ['input', 'n'] }, op: 'gt', right: { kind: 'literal', value: '10' }, valueType: 'uint' }, settings: defaultSettings },
        { id: 'yes', kind: 'data.output', version: 1, label: 'Yes Output', config: { fields: [{ targetKey: 'branch', valueBinding: { kind: 'literal', value: 'true-taken' } }] }, settings: defaultSettings },
        { id: 'no', kind: 'flow.stop', version: 1, label: 'No Stop', config: { scope: 'branch', result: 'stopped', reason: 'skipped' }, settings: defaultSettings },
      ],
      edges: [
        { id: 'e1', from: 'start', fromPort: 'out', to: 'cond', toPort: 'in' },
        { id: 'e2', from: 'cond', fromPort: 'true', to: 'yes', toPort: 'in' },
        { id: 'e3', from: 'cond', fromPort: 'false', to: 'no', toPort: 'in' },
      ],
    };
    const r2 = await createPublishActivateInvoke(baseUrl, headers, ws.id, 'Conditional Skip', condGraph, { n: '25' });
    const d2 = await pollRun(baseUrl, headers, r2, ['COMPLETED', 'FAILED']);
    assert.equal(d2.run.status, 'COMPLETED');
    const nodes2 = d2.run?.nodeRuns ?? [];
    assert.equal(nodes2.find((n: any) => n.nodeId === 'yes').status, 'SUCCEEDED');
    assert.equal(nodes2.find((n: any) => n.nodeId === 'no').status, 'SKIPPED');

    // 3. Durable timer (flow.wait) + Cancellation
    const waitGraph = {
      schemaVersion: 3,
      name: 'Wait & Cancel',
      nodes: [
        { id: 'start', kind: 'trigger.manual', version: 1, label: 'Start', config: { inputSchema: { type: 'object', properties: {} } }, settings: defaultSettings },
        { id: 'wait', kind: 'flow.wait', version: 1, label: 'Wait 10s', config: { mode: 'duration', durationSeconds: 10 }, settings: defaultSettings },
        { id: 'out', kind: 'data.output', version: 1, label: 'Done', config: { fields: [] }, settings: defaultSettings },
      ],
      edges: [
        { id: 'e1', from: 'start', fromPort: 'out', to: 'wait', toPort: 'in' },
        { id: 'e2', from: 'wait', fromPort: 'out', to: 'out', toPort: 'in' },
      ],
    };
    const r3 = await createPublishActivateInvoke(baseUrl, headers, ws.id, 'Wait & Cancel', waitGraph, {});
    const d3Wait = await pollRun(baseUrl, headers, r3, ['WAITING']);
    assert.equal(d3Wait.run.status, 'WAITING');

    const cancelRes = await fetch(`${baseUrl}/v1/runs/${r3}/cancel`, { method: 'POST', headers });
    assert.equal(cancelRes.status, 201);
    const d3Cancelled = await pollRun(baseUrl, headers, r3, ['CANCELLED']);
    assert.equal(d3Cancelled.run.status, 'CANCELLED');
    const nodes3 = d3Cancelled.run?.nodeRuns ?? [];
    assert.notEqual(nodes3.find((n: any) => n.nodeId === 'out')?.status, 'SUCCEEDED');

    // 4. Error-port routing (chain.balance invalid address -> error port -> data.output)
    const errGraph = {
      schemaVersion: 3,
      name: 'Error Port Recovery',
      nodes: [
        { id: 'start', kind: 'trigger.manual', version: 1, label: 'Start', config: { inputSchema: { type: 'object', properties: {} } }, settings: defaultSettings },
        { id: 'bal', kind: 'chain.balance', version: 1, label: 'Bad Balance', config: { addressBinding: { kind: 'literal', value: 'not-an-address' }, assetKind: 'native' }, settings: { ...defaultSettings, onError: 'error-port' as const } },
        { id: 'errOut', kind: 'data.output', version: 1, label: 'Recovered Error', config: { fields: [{ targetKey: 'handled', valueBinding: { kind: 'literal', value: 'yes' } }] }, settings: defaultSettings },
      ],
      edges: [
        { id: 'e1', from: 'start', fromPort: 'out', to: 'bal', toPort: 'in' },
        { id: 'e2', from: 'bal', fromPort: 'error', to: 'errOut', toPort: 'in' },
      ],
    };
    const r4 = await createPublishActivateInvoke(baseUrl, headers, ws.id, 'Error Port Recovery', errGraph, {});
    const d4 = await pollRun(baseUrl, headers, r4, ['COMPLETED', 'FAILED']);
    assert.equal(d4.run.status, 'COMPLETED');
    const nodes4 = d4.run?.nodeRuns ?? [];
    assert.equal(nodes4.find((n: any) => n.nodeId === 'errOut').status, 'SUCCEEDED');

    // 5. Failed node + manual retry (POST /v1/runs/:id/retry)
    const failGraph = {
      schemaVersion: 3,
      name: 'Manual Retry',
      nodes: [
        { id: 'start', kind: 'trigger.manual', version: 1, label: 'Start', config: { inputSchema: { type: 'object', properties: {} } }, settings: defaultSettings },
        { id: 'stopFail', kind: 'flow.stop', version: 1, label: 'Fail Node', config: { scope: 'run', result: 'failed', reason: 'forced-fail' }, settings: defaultSettings },
      ],
      edges: [
        { id: 'e1', from: 'start', fromPort: 'out', to: 'stopFail', toPort: 'in' },
      ],
    };
    const r5 = await createPublishActivateInvoke(baseUrl, headers, ws.id, 'Manual Retry', failGraph, {});
    const d5 = await pollRun(baseUrl, headers, r5, ['FAILED']);
    assert.equal(d5.run.status, 'FAILED');
    const retryRes = await fetch(`${baseUrl}/v1/runs/${r5}/retry`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ nodeId: 'stopFail' }),
    });
    assert.equal(retryRes.status, 201);
    const d5After = await pollRun(baseUrl, headers, r5, ['FAILED', 'COMPLETED']);
    assert.equal(d5After.run.status, 'FAILED');
    const nodes5 = d5After.run?.nodeRuns ?? [];
    const stopNode5 = nodes5.find((n: any) => n.nodeId === 'stopFail');
    assert.ok((stopNode5.attempts ?? stopNode5.nodeAttempts?.length ?? 0) >= 2);

    // 6. 4-way simultaneous parallel branches into wait-all merge under concurrent workers
    const fan4Graph = {
      schemaVersion: 3,
      name: '4-Way Parallel Merge',
      nodes: [
        { id: 'start', kind: 'trigger.manual', version: 1, label: 'Start', config: { inputSchema: { type: 'object' } }, settings: defaultSettings },
        { id: 'b1', kind: 'data.set', version: 1, label: 'B1', config: { fields: [{ targetKey: 'v', type: 'string', valueBinding: { kind: 'literal', value: '1' } }] }, settings: defaultSettings },
        { id: 'b2', kind: 'data.set', version: 1, label: 'B2', config: { fields: [{ targetKey: 'v', type: 'string', valueBinding: { kind: 'literal', value: '2' } }] }, settings: defaultSettings },
        { id: 'b3', kind: 'data.set', version: 1, label: 'B3', config: { fields: [{ targetKey: 'v', type: 'string', valueBinding: { kind: 'literal', value: '3' } }] }, settings: defaultSettings },
        { id: 'b4', kind: 'data.set', version: 1, label: 'B4', config: { fields: [{ targetKey: 'v', type: 'string', valueBinding: { kind: 'literal', value: '4' } }] }, settings: defaultSettings },
        { id: 'merge', kind: 'data.merge', version: 1, label: 'Merge4', config: { mode: 'wait-all' }, settings: defaultSettings },
        { id: 'out', kind: 'data.output', version: 1, label: 'Out4', config: { fields: [{ targetKey: 'merged', valueBinding: { kind: 'ref', nodeId: 'merge', port: 'out', path: ['inputs'] } }] }, settings: defaultSettings },
      ],
      edges: [
        { id: 'e1', from: 'start', fromPort: 'out', to: 'b1', toPort: 'in' },
        { id: 'e2', from: 'start', fromPort: 'out', to: 'b2', toPort: 'in' },
        { id: 'e3', from: 'start', fromPort: 'out', to: 'b3', toPort: 'in' },
        { id: 'e4', from: 'start', fromPort: 'out', to: 'b4', toPort: 'in' },
        { id: 'm1', from: 'b1', fromPort: 'out', to: 'merge', toPort: 'in_1' },
        { id: 'm2', from: 'b2', fromPort: 'out', to: 'merge', toPort: 'in_2' },
        { id: 'm3', from: 'b3', fromPort: 'out', to: 'merge', toPort: 'in_3' },
        { id: 'm4', from: 'b4', fromPort: 'out', to: 'merge', toPort: 'in_4' },
        { id: 'o1', from: 'merge', fromPort: 'out', to: 'out', toPort: 'in' },
      ],
    };
    const r6 = await createPublishActivateInvoke(baseUrl, headers, ws.id, '4-Way Parallel Merge', fan4Graph, {});
    const d6 = await pollRun(baseUrl, headers, r6, ['COMPLETED', 'FAILED']);
    assert.equal(d6.run.status, 'COMPLETED');
    const out6 = d6.run.nodeRuns.find((n: any) => n.nodeId === 'out');
    const outPayload6 = out6.outputRef ?? out6.outputJson ?? out6.output;
    assert.deepEqual(outPayload6.merged, { in_1: { v: '1' }, in_2: { v: '2' }, in_3: { v: '3' }, in_4: { v: '4' } });

    // 7. Expired job lease recovery, late result fence rejection, and configurable leaseSeconds
    const leaseJob = await prisma.job.create({
      data: {
        kind: 'TEST_LEASE_RECOVERY',
        resourceId: crypto.randomUUID(),
        dedupeKey: `lease-test:${Date.now()}:${Math.random()}`,
        state: 'READY',
        availableAt: new Date(Date.now() - 1000),
      },
    });
    const claimed1 = await claimNextJob(prisma, 'worker-1', 15);
    assert.ok(claimed1 && claimed1.id === leaseJob.id, 'worker-1 should claim ready job');
    assert.equal(claimed1.fence, 1n);

    // Simulate worker-1 stalling past lease_until; worker-2 reclaims after expiry
    await prisma.$executeRaw`UPDATE jobs SET lease_until = now() - interval '5 seconds' WHERE id = ${leaseJob.id}::uuid`;
    const claimed2 = await claimNextJob(prisma, 'worker-2', 60);
    assert.ok(claimed2 && claimed2.id === leaseJob.id, 'worker-2 should reclaim expired lease');
    assert.equal(claimed2.fence, 2n);

    // Late result from worker-1 with stale fence=1n must be rejected
    const lateComplete = await completeJob(prisma, leaseJob.id, 1n, 'worker-1');
    assert.equal(lateComplete, false, 'Stale fence completion must be rejected');

    // Valid completion from worker-2 with fence=2n succeeds
    const validComplete = await completeJob(prisma, leaseJob.id, 2n, 'worker-2');
    assert.equal(validComplete, true, 'Current fence completion must succeed');

    console.log('V3_RUNTIME_EXHAUSTIVE_TESTS_PASS');
  } finally {
    await prisma.$disconnect();
    await app.close();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
