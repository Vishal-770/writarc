import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { GovernanceClient } from '../packages/agent-sdk/src/client.js';
import { loadProfile } from '../packages/agent-connector/src/config.js';

const API = process.env.API_BASE_URL ?? 'http://127.0.0.1:4000/v1';

async function req(path: string, init: RequestInit = {}, cookie?: string, csrf?: string) {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    ...(init.headers as Record<string, string> | undefined),
  };
  if (cookie) headers.cookie = cookie;
  if (csrf && init.method && !['GET', 'HEAD'].includes(init.method)) {
    headers['x-csrf-token'] = csrf;
  }
  const res = await fetch(`${API}${path}`, { ...init, headers });
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return { status: res.status, headers: res.headers, json };
}

async function main() {
  // 1. Owner SIWE auth + workspace
  const owner = privateKeyToAccount(generatePrivateKey());
  const ch = await req('/auth/challenge', {
    method: 'POST',
    body: JSON.stringify({ walletAddress: owner.address, chainId: 84532 }),
  });
  const sig = await owner.signMessage({ message: ch.json.message });
  const ver = await req('/auth/verify', {
    method: 'POST',
    body: JSON.stringify({ challengeId: ch.json.challengeId, message: ch.json.message, signature: sig }),
  });
  assert.equal(ver.status, 201);
  const cookie = (ver.headers.get('set-cookie') ?? '').split(';')[0];
  const csrf = ver.json.csrfToken;

  const wsRes = await req('/workspaces', { method: 'POST', body: JSON.stringify({ name: `stage-b-${Date.now()}` }) }, cookie, csrf);
  const workspaceId = wsRes.json.id;
  console.log('1. SIWE + Workspace:', workspaceId);

  // 2. Register TASK_EXECUTOR agent + pair installation via @gwc/agent-connector
  const agentPrivKey = generatePrivateKey();
  const agentKey = privateKeyToAccount(agentPrivKey);
  const agRes = await req(
    '/agents',
    {
      method: 'POST',
      body: JSON.stringify({
        workspaceId,
        name: 'Invoice Analyst',
        provider: 'CUSTOM',
        role: 'TASK_EXECUTOR',
        intentAddress: agentKey.address,
        instructions: 'Base agent policy: return strictly valid JSON.',
      }),
    },
    cookie,
    csrf
  );
  assert.equal(agRes.status, 201);
  const agentId = agRes.json.agent?.id ?? agRes.json.id;

  const pairStart = await req(`/agents/${agentId}/pairings`, { method: 'POST', body: JSON.stringify({}) }, cookie, csrf);
  assert.equal(pairStart.status, 201);

  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'writarc-stageb-'));
  const apiOrigin = API.replace(/\/v1$/, '');
  const pairOutRaw = execFileSync(
    'node',
    [
      'packages/agent-connector/dist/cli.js',
      'pair',
      '--api',
      apiOrigin,
      '--code',
      pairStart.json.pairingCode,
      '--profile',
      'stageb',
    ],
    { env: { ...process.env, HOME: tmpHome, CONNECTOR_PRIVATE_KEY: agentPrivKey }, encoding: 'utf8' }
  );
  const pairOut = JSON.parse(pairOutRaw.slice(pairOutRaw.indexOf('{')));

  const confirmRes = await req(
    `/agents/${agentId}/pairings/${pairStart.json.pairingId}/confirm`,
    { method: 'POST', body: JSON.stringify({}) },
    cookie,
    csrf
  );
  assert.equal(confirmRes.status, 201);

  execFileSync(
    'node',
    [
      'packages/agent-connector/dist/cli.js',
      'redeem',
      '--api',
      apiOrigin,
      '--handle',
      pairOut.redemptionHandle,
      '--profile',
      'stageb',
    ],
    { env: { ...process.env, HOME: tmpHome }, encoding: 'utf8' }
  );
  process.env.HOME = tmpHome;
  const { secrets } = loadProfile('stageb');
  const agentToken = secrets.apiToken;
  assert.ok(agentToken, 'missing redeemed apiToken');
  console.log('2. Paired TASK_EXECUTOR agent via @gwc/agent-connector:', agentId);

  // 3. Create V3 workflow: trigger.agent -> agent.task (task_extract) -> agent.task (task_classify) -> data.output
  const v3Graph = {
    schemaVersion: 3,
    name: 'Agent Dual-Prompt Pipeline',
    nodes: [
      {
        id: 'trig',
        kind: 'trigger.agent',
        version: 1,
        label: 'Agent Trigger',
        config: {
          allowedAgentIds: [agentId],
          inputSchema: {
            type: 'object',
            properties: { invoiceText: { type: 'string' } },
            required: ['invoiceText'],
            additionalProperties: false,
          },
        },
        bindings: {},
        settings: { timeoutMs: 30000, maxAttempts: 1, retryBackoffMs: 0, onError: 'stop' },
      },
      {
        id: 'task_extract',
        kind: 'agent.task',
        version: 1,
        label: 'Extract Amount',
        config: {
          agentId,
          instructions: 'PROMPT_A: Extract vendor and amount.',
          outputSchema: {
            type: 'object',
            properties: { vendor: { type: 'string' }, amount: { type: 'string' } },
            required: ['vendor', 'amount'],
            additionalProperties: false,
          },
        },
        bindings: {
          invoice: { kind: 'ref', nodeId: 'trig', port: 'out', path: ['input', 'invoiceText'] },
        },
        settings: { timeoutMs: 60000, maxAttempts: 1, retryBackoffMs: 0, onError: 'stop' },
      },
      {
        id: 'task_classify',
        kind: 'agent.task',
        version: 1,
        label: 'Classify Risk',
        config: {
          agentId,
          instructions: 'PROMPT_B: Classify vendor category.',
          outputSchema: {
            type: 'object',
            properties: { category: { type: 'string' } },
            required: ['category'],
            additionalProperties: false,
          },
        },
        bindings: {
          vendor: { kind: 'ref', nodeId: 'task_extract', port: 'out', path: ['vendor'] },
        },
        settings: { timeoutMs: 60000, maxAttempts: 1, retryBackoffMs: 0, onError: 'stop' },
      },
      {
        id: 'out',
        kind: 'data.output',
        version: 1,
        label: 'Output',
        config: {
          fields: [
            { targetKey: 'vendor', valueBinding: { kind: 'ref', nodeId: 'task_extract', port: 'out', path: ['vendor'] } },
            { targetKey: 'amount', valueBinding: { kind: 'ref', nodeId: 'task_extract', port: 'out', path: ['amount'] } },
            { targetKey: 'category', valueBinding: { kind: 'ref', nodeId: 'task_classify', port: 'out', path: ['category'] } },
          ],
        },
        bindings: {},
        settings: { timeoutMs: 30000, maxAttempts: 1, retryBackoffMs: 0, onError: 'stop' },
      },
    ],
    edges: [
      { id: 'e1', from: 'trig', fromPort: 'out', to: 'task_extract', toPort: 'in' },
      { id: 'e2', from: 'task_extract', fromPort: 'out', to: 'task_classify', toPort: 'in' },
      { id: 'e3', from: 'task_classify', fromPort: 'out', to: 'out', toPort: 'in' },
    ],
  };

  const wfRes = await req(
    '/workflows',
    { method: 'POST', body: JSON.stringify({ workspaceId, name: 'Agent Dual-Prompt Pipeline', source: v3Graph }) },
    cookie,
    csrf
  );
  const wfId = wfRes.json.workflow.id;

  const pubRes = await req(`/workflows/${wfId}/publish`, { method: 'POST', body: JSON.stringify({ expectedRevision: 1 }) }, cookie, csrf);
  assert.equal(pubRes.status, 201);
  const actRes = await req('/activations', { method: 'POST', body: JSON.stringify({ versionId: pubRes.json.version.id, enabled: true }) }, cookie, csrf);
  const activationId = actRes.json.activation.id;
  console.log('3. Published & Activated V3 Agent Workflow:', activationId);

  // 4. Custom SDK client lists workflows and invokes activation
  const client = new GovernanceClient({ apiOrigin: API.replace(/\/v1$/, ''), getToken: () => agentToken });
  const wfList = await client.listWorkflows();
  assert.ok(wfList.workflows.some((w: any) => w.activationId === activationId), 'V3 activation visible in agent/workflows');

  const inv = await client.invokeActivation(activationId, {
    input: { invoiceText: 'Acme Corp - $25.00' },
    idempotencyKey: 'agent-inv-1',
  });
  const runId = inv.runId;
  console.log('4. Agent invoked V3 workflow runId:', runId);

  // Wait for task_extract to become PENDING
  let task1: any = null;
  for (let i = 0; i < 20; i++) {
    const tList = await client.listTasks('EXECUTE_AGENT_TASK');
    if (tList.tasks.length > 0) {
      task1 = tList.tasks[0];
      break;
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  assert.ok(task1, 'task_extract did not become PENDING');

  const claim1 = await client.claimTask(task1.id);
  assert.equal(claim1.input.nodeId, 'task_extract');
  assert.ok(claim1.input.instructions.includes('PROMPT_A'), 'Node 1 missing PROMPT_A');
  // Test schema rejection
  let rejected = false;
  try {
    await client.completeTask(task1.id, {
      generation: claim1.leaseGeneration,
      attemptToken: claim1.attemptToken,
      inputHash: claim1.inputHash,
      result: { wrongField: 123 },
    });
  } catch (e: any) {
    rejected = e.code === 'OUTPUT_SCHEMA_MISMATCH';
  }
  assert.equal(rejected, true, 'Invalid schema output should be rejected');

  await client.completeTask(task1.id, {
    generation: claim1.leaseGeneration,
    attemptToken: claim1.attemptToken,
    inputHash: claim1.inputHash,
    result: { vendor: 'Acme Corp', amount: '25000000' },
  });
  console.log('5. Task 1 (PROMPT_A) completed & schema-validated');

  // Wait for task_classify to become PENDING
  let task2: any = null;
  for (let i = 0; i < 20; i++) {
    const tList = await client.listTasks('EXECUTE_AGENT_TASK');
    if (tList.tasks.length > 0) {
      task2 = tList.tasks[0];
      break;
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  assert.ok(task2, 'task_classify did not become PENDING');

  const claim2 = await client.claimTask(task2.id);
  assert.equal(claim2.input.nodeId, 'task_classify');
  assert.ok(claim2.input.instructions.includes('PROMPT_B'), 'Node 2 missing PROMPT_B');
  assert.equal(claim2.input.input.vendor, 'Acme Corp', 'Downstream binding did not resolve task_extract output');
  await client.completeTask(task2.id, {
    generation: claim2.leaseGeneration,
    attemptToken: claim2.attemptToken,
    inputHash: claim2.inputHash,
    result: { category: 'cloud-services' },
  });
  console.log('6. Task 2 (PROMPT_B) completed with upstream mapped vendor');

  // Poll run until COMPLETED
  let finalRun: any = null;
  for (let i = 0; i < 20; i++) {
    const r = await req(`/runs/${runId}`, { method: 'GET' }, cookie);
    finalRun = r.json.run;
    if (['COMPLETED', 'FAILED'].includes(finalRun.status)) break;
    await new Promise((r) => setTimeout(r, 400));
  }
  assert.equal(finalRun.status, 'COMPLETED');
  assert.deepEqual(finalRun.output, {
    vendor: 'Acme Corp',
    amount: '25000000',
    category: 'cloud-services',
  });
  console.log('7. Final V3 Run COMPLETED with output:', finalRun.output);
  console.log('=== STAGE B VERIFICATION COMPLETE ===');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
