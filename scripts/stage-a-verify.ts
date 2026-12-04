import assert from 'node:assert/strict';
import { privateKeyToAccount, generatePrivateKey } from 'viem/accounts';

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
  const account = privateKeyToAccount(generatePrivateKey());
  const ch = await req('/auth/challenge', {
    method: 'POST',
    body: JSON.stringify({ walletAddress: account.address, chainId: 84532 }),
  });
  assert.equal(ch.status, 201, `challenge failed: ${JSON.stringify(ch.json)}`);

  const sig = await account.signMessage({ message: ch.json.message });
  const ver = await req('/auth/verify', {
    method: 'POST',
    body: JSON.stringify({ challengeId: ch.json.challengeId, message: ch.json.message, signature: sig }),
  });
  assert.equal(ver.status, 201, `verify failed: ${JSON.stringify(ver.json)}`);

  const setCookie = ver.headers.get('set-cookie') ?? '';
  const cookie = setCookie.split(';')[0];
  const csrf = ver.json.csrfToken;
  assert.ok(cookie && csrf, 'missing cookie or csrf');
  console.log('1. SIWE authenticated:', account.address);

  const wsRes = await req(
    '/workspaces',
    { method: 'POST', body: JSON.stringify({ name: `stage-a-${Date.now()}` }) },
    cookie,
    csrf
  );
  assert.equal(wsRes.status, 201);
  const workspaceId = wsRes.json.id;
  console.log('2. Workspace created:', workspaceId);

  const regRes = await req('/node-registry', { method: 'GET' }, cookie);
  assert.equal(regRes.status, 200);
  const implKinds = regRes.json.nodes.filter((n: any) => n.implemented).map((n: any) => n.kind);
  for (const required of ['data.output', 'data.set', 'trigger.manual']) {
    assert.ok(implKinds.includes(required), `Missing implemented node ${required}`);
  }
  console.log('3. Node registry verified:', implKinds.length, 'implemented nodes');

  // Create blank V3 workflow
  const createWf = await req(
    '/workflows',
    {
      method: 'POST',
      body: JSON.stringify({
        workspaceId,
        name: 'Stage A Vertical Slice',
        source: { schemaVersion: 3, name: 'Stage A Vertical Slice', nodes: [], edges: [] },
      }),
    },
    cookie,
    csrf
  );
  assert.equal(createWf.status, 201);
  const wfId = createWf.json.workflow.id;

  const v3Graph = {
    schemaVersion: 3,
    name: 'Stage A Vertical Slice',
    nodes: [
      {
        id: 'start',
        kind: 'trigger.manual',
        version: 1,
        label: 'Manual Trigger',
        config: {
          inputSchema: {
            type: 'object',
            properties: {
              message: { type: 'string' },
              amount: { type: 'string', pattern: '^[0-9]+(\\.[0-9]+)?$' },
            },
            required: ['message', 'amount'],
            additionalProperties: false,
          },
        },
        bindings: {},
        settings: { timeoutMs: 30000, maxAttempts: 1, retryBackoffMs: 0, onError: 'stop' },
      },
      {
        id: 'transform',
        kind: 'data.set',
        version: 1,
        label: 'Edit Fields',
        config: {
          fields: [
            {
              targetKey: 'summary',
              type: 'string',
              valueBinding: { kind: 'ref', nodeId: 'start', port: 'out', path: ['input', 'message'] },
            },
            {
              targetKey: 'amountBaseUnits',
              type: 'decimal',
              decimals: 6,
              valueBinding: { kind: 'ref', nodeId: 'start', port: 'out', path: ['input', 'amount'] },
            },
          ],
        },
        bindings: {},
        settings: { timeoutMs: 30000, maxAttempts: 1, retryBackoffMs: 0, onError: 'stop' },
      },
      {
        id: 'output',
        kind: 'data.output',
        version: 1,
        label: 'Output',
        config: {
          fields: [
            {
              targetKey: 'summary',
              valueBinding: { kind: 'ref', nodeId: 'transform', port: 'out', path: ['summary'] },
            },
            {
              targetKey: 'amountBaseUnits',
              valueBinding: { kind: 'ref', nodeId: 'transform', port: 'out', path: ['amountBaseUnits'] },
            },
          ],
        },
        bindings: {},
        settings: { timeoutMs: 30000, maxAttempts: 1, retryBackoffMs: 0, onError: 'stop' },
      },
    ],
    edges: [
      { id: 'e1', from: 'start', fromPort: 'out', to: 'transform', toPort: 'in' },
      { id: 'e2', from: 'transform', fromPort: 'out', to: 'output', toPort: 'in' },
    ],
  };

  const upd = await req(
    `/workflows/${wfId}/draft`,
    { method: 'PUT', body: JSON.stringify({ source: v3Graph, layout: {}, expectedRevision: 1 }) },
    cookie,
    csrf
  );
  assert.equal(upd.status, 200);
  assert.equal(upd.json.draftRevision, 2);

  // Stale revision conflict check
  const staleUpd = await req(
    `/workflows/${wfId}/draft`,
    { method: 'PUT', body: JSON.stringify({ source: v3Graph, layout: {}, expectedRevision: 1 }) },
    cookie,
    csrf
  );
  assert.equal(staleUpd.status, 409);
  console.log('4. Save/reload & optimistic lock conflict verified');

  const comp = await req(`/workflows/${wfId}/compile`, { method: 'POST' }, cookie, csrf);
  assert.equal(comp.status, 201);
  assert.equal(comp.json.ok, true);
  assert.equal(comp.json.value.protectedProfile, 'NONE');
  console.log('5. Compiled V3 graph:', comp.json.value.graphHash);

  const pub = await req(
    `/workflows/${wfId}/publish`,
    { method: 'POST', body: JSON.stringify({ expectedRevision: 2 }) },
    cookie,
    csrf
  );
  assert.equal(pub.status, 201);
  const versionId = pub.json.version.id;
  assert.equal(pub.json.deployment, null);

  const arts = await req(`/versions/${versionId}/artifacts`, { method: 'GET' }, cookie);
  assert.equal(arts.status, 200);
  assert.equal(arts.json.artifacts.length, 5);
  console.log('6. Published V3 ordinary version (no vault) + 5 compiler artifacts');

  const actRes = await req(
    '/activations',
    { method: 'POST', body: JSON.stringify({ versionId, enabled: true }) },
    cookie,
    csrf
  );
  assert.equal(actRes.status, 201);
  const activationId = actRes.json.activation.id;

  const inv1 = await req(
    `/activations/${activationId}/invoke`,
    {
      method: 'POST',
      body: JSON.stringify({
        input: { message: 'Stage A Invoice', amount: '42.50' },
        idempotencyKey: 'k1',
        mode: 'LIVE',
      }),
    },
    cookie,
    csrf
  );
  assert.equal(inv1.status, 202);
  const runId1 = inv1.json.runId;

  // Idempotent replay
  const inv1Dup = await req(
    `/activations/${activationId}/invoke`,
    {
      method: 'POST',
      body: JSON.stringify({
        input: { message: 'Stage A Invoice', amount: '42.50' },
        idempotencyKey: 'k1',
        mode: 'LIVE',
      }),
    },
    cookie,
    csrf
  );
  assert.equal(inv1Dup.status, 202);
  assert.equal(inv1Dup.json.runId, runId1);
  assert.equal(inv1Dup.json.deduplicated, true);

  // Conflicting idempotency key
  const inv1Conflict = await req(
    `/activations/${activationId}/invoke`,
    {
      method: 'POST',
      body: JSON.stringify({
        input: { message: 'Different', amount: '1.00' },
        idempotencyKey: 'k1',
        mode: 'LIVE',
      }),
    },
    cookie,
    csrf
  );
  assert.equal(inv1Conflict.status, 409);

  // Poll until COMPLETED
  let runDetail: any = null;
  for (let i = 0; i < 20; i++) {
    const r = await req(`/runs/${runId1}`, { method: 'GET' }, cookie);
    assert.equal(r.status, 200);
    runDetail = r.json.run;
    if (['COMPLETED', 'FAILED'].includes(runDetail.status)) break;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  assert.equal(runDetail.status, 'COMPLETED', `Unexpected run status: ${JSON.stringify(runDetail)}`);
  assert.deepEqual(runDetail.output, {
    summary: 'Stage A Invoice',
    amountBaseUnits: '42500000',
  });
  assert.equal(runDetail.nodeRuns.length, 3);
  assert.equal(runDetail.edgeStates.filter((e: any) => e.state === 'ACTIVE').length, 2);
  console.log('7. Run 1 COMPLETED with exact output:', runDetail.output);

  // Repeated ordinary run
  const inv2 = await req(
    `/activations/${activationId}/invoke`,
    {
      method: 'POST',
      body: JSON.stringify({
        input: { message: 'Second Run', amount: '10' },
        idempotencyKey: 'k2',
        mode: 'LIVE',
      }),
    },
    cookie,
    csrf
  );
  assert.equal(inv2.status, 202);
  assert.notEqual(inv2.json.runId, runId1);
  console.log('8. Repeated ordinary run allocated distinct runId:', inv2.json.runId);
  console.log('=== STAGE A VERIFICATION COMPLETE ===');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
