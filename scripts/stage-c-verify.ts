import assert from 'node:assert/strict';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';

const API = process.env.API_BASE_URL ?? 'http://127.0.0.1:4000/v1';
const TUSDC_ADDRESS = '0x693e2b15488998243ad64255cba0e1f58bd7786c';

const ERC20_ABI = [
  { type: 'function', name: 'symbol', stateMutability: 'view', inputs: [], outputs: [{ name: '', type: 'string' }] },
  { type: 'function', name: 'decimals', stateMutability: 'view', inputs: [], outputs: [{ name: '', type: 'uint8' }] },
  { type: 'function', name: 'balanceOf', stateMutability: 'view', inputs: [{ name: 'account', type: 'address' }], outputs: [{ name: '', type: 'uint256' }] },
  {
    type: 'event',
    name: 'Transfer',
    anonymous: false,
    inputs: [
      { name: 'from', type: 'address', indexed: true },
      { name: 'to', type: 'address', indexed: true },
      { name: 'value', type: 'uint256', indexed: false },
    ],
  },
];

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

async function pollRun(runId: string, cookie: string) {
  for (let i = 0; i < 30; i++) {
    const r = await req(`/runs/${runId}`, { method: 'GET' }, cookie);
    if (['COMPLETED', 'FAILED', 'CANCELLED'].includes(r.json.run.status)) {
      return r.json.run;
    }
    await new Promise((res) => setTimeout(res, 500));
  }
  throw new Error(`Run ${runId} timed out`);
}

async function main() {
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

  const wsRes = await req('/workspaces', { method: 'POST', body: JSON.stringify({ name: `stage-c-${Date.now()}` }) }, cookie, csrf);
  const workspaceId = wsRes.json.id;
  console.log('1. SIWE + Workspace:', workspaceId);

  // 2. SSRF connection checks
  for (const badOrigin of ['http://127.0.0.1:4000', 'https://169.254.169.254', 'https://localhost', 'https://10.0.0.1']) {
    const ssrf = await req(
      '/connections',
      { method: 'POST', body: JSON.stringify({ workspaceId, name: 'bad', origin: badOrigin }) },
      cookie,
      csrf
    );
    assert.equal(ssrf.status, 400, `Expected 400 SSRF block for ${badOrigin}, got ${ssrf.status}`);
  }
  console.log('2. SSRF origin validation verified (loopback/private/metadata/http blocked)');

  // 3. Contract Hub: reject no-code address, import real TUSDC on Base Sepolia
  const noCode = await req(
    '/contracts',
    {
      method: 'POST',
      body: JSON.stringify({
        workspaceId,
        name: 'NoCode',
        address: '0x0000000000000000000000000000000000000001',
        abi: ERC20_ABI,
      }),
    },
    cookie,
    csrf
  );
  assert.equal(noCode.status, 400);

  const ctRes = await req(
    '/contracts',
    {
      method: 'POST',
      body: JSON.stringify({
        workspaceId,
        name: 'TestToken TUSDC',
        address: TUSDC_ADDRESS,
        abi: ERC20_ABI,
      }),
    },
    cookie,
    csrf
  );
  assert.equal(ctRes.status, 201, `Contract import failed: ${JSON.stringify(ctRes.json)}`);
  const contractId = ctRes.json.contract.id;
  const revisionId = ctRes.json.contract.revisions[0].id;

  const readSym = await req(
    `/contracts/${contractId}/test-read`,
    { method: 'POST', body: JSON.stringify({ signature: 'symbol()', args: [] }) },
    cookie,
    csrf
  );
  assert.equal(readSym.status, 201);
  assert.equal(readSym.json.result, 'TUSDC');

  const simRes = await req(
    `/contracts/${contractId}/simulate`,
    {
      method: 'POST',
      body: JSON.stringify({
        signature: 'decimals()',
        caller: owner.address,
        args: [],
      }),
    },
    cookie,
    csrf
  );
  assert.equal(simRes.status, 201);
  assert.equal(simRes.json.success, true);
  assert.equal(simRes.json.result, 6);

  const evRes = await req(
    `/contracts/${contractId}/test-event`,
    { method: 'POST', body: JSON.stringify({ eventSignature: 'Transfer(address,address,uint256)' }) },
    cookie,
    csrf
  );
  assert.equal(evRes.status, 201);
  console.log(`3. Contract Hub verified TUSDC on Base Sepolia (symbol=${readSym.json.result}, decimals=${simRes.json.result}, recentLogs=${evRes.json.count})`);

  // 4. Graph 1: Branching + Wait + Stop + Selected-Branch Merge
  const branchGraph = {
    schemaVersion: 3,
    name: 'Branch Wait Merge',
    nodes: [
      {
        id: 'start',
        kind: 'trigger.manual',
        version: 1,
        label: 'Start',
        config: {
          inputSchema: {
            type: 'object',
            properties: { amount: { type: 'string' } },
            required: ['amount'],
            additionalProperties: false,
          },
        },
        bindings: {},
        settings: { timeoutMs: 30000, maxAttempts: 1, retryBackoffMs: 0, onError: 'stop' },
      },
      {
        id: 'check',
        kind: 'logic.if',
        version: 1,
        label: 'Amount > 100',
        config: {
          left: { kind: 'ref', nodeId: 'start', port: 'out', path: ['input', 'amount'] },
          op: 'gt',
          right: { kind: 'literal', value: '100' },
          valueType: 'uint',
        },
        bindings: {},
        settings: { timeoutMs: 30000, maxAttempts: 1, retryBackoffMs: 0, onError: 'stop' },
      },
      {
        id: 'pause',
        kind: 'flow.wait',
        version: 1,
        label: 'Wait 1s',
        config: { mode: 'duration', durationSeconds: 1 },
        bindings: {},
        settings: { timeoutMs: 30000, maxAttempts: 1, retryBackoffMs: 0, onError: 'stop' },
      },
      {
        id: 'false_stop',
        kind: 'flow.stop',
        version: 1,
        label: 'Stop Below Cap',
        config: { scope: 'branch', result: 'stopped', reason: 'Below 100' },
        bindings: {},
        settings: { timeoutMs: 30000, maxAttempts: 1, retryBackoffMs: 0, onError: 'stop' },
      },
      {
        id: 'read_tusdc',
        kind: 'chain.read',
        version: 1,
        label: 'Read TUSDC Symbol',
        config: { contractRevisionId: revisionId, signature: 'symbol()', args: [] },
        bindings: {},
        settings: { timeoutMs: 30000, maxAttempts: 1, retryBackoffMs: 0, onError: 'stop' },
      },
      {
        id: 'out',
        kind: 'data.output',
        version: 1,
        label: 'Output',
        config: {
          fields: [
            { targetKey: 'tokenSymbol', valueBinding: { kind: 'ref', nodeId: 'read_tusdc', port: 'out', path: ['result'] } },
          ],
        },
        bindings: {},
        settings: { timeoutMs: 30000, maxAttempts: 1, retryBackoffMs: 0, onError: 'stop' },
      },
    ],
    edges: [
      { id: 'e1', from: 'start', fromPort: 'out', to: 'check', toPort: 'in' },
      { id: 'e2', from: 'check', fromPort: 'true', to: 'pause', toPort: 'in' },
      { id: 'e3', from: 'check', fromPort: 'false', to: 'false_stop', toPort: 'in' },
      { id: 'e4', from: 'pause', fromPort: 'out', to: 'read_tusdc', toPort: 'in' },
      { id: 'e5', from: 'read_tusdc', fromPort: 'out', to: 'out', toPort: 'in' },
    ],
  };

  const wfRes = await req(
    '/workflows',
    { method: 'POST', body: JSON.stringify({ workspaceId, name: 'Branch Wait ChainRead', source: branchGraph }) },
    cookie,
    csrf
  );
  const pubRes = await req(
    `/workflows/${wfRes.json.workflow.id}/publish`,
    { method: 'POST', body: JSON.stringify({ expectedRevision: 1 }) },
    cookie,
    csrf
  );
  assert.equal(pubRes.status, 201);
  const actRes = await req(
    '/activations',
    { method: 'POST', body: JSON.stringify({ versionId: pubRes.json.version.id, enabled: true }) },
    cookie,
    csrf
  );

  const inv = await req(
    `/activations/${actRes.json.activation.id}/invoke`,
    { method: 'POST', body: JSON.stringify({ input: { amount: '250' }, idempotencyKey: 'c-run-1', mode: 'LIVE' }) },
    cookie,
    csrf
  );
  assert.equal(inv.status, 202);
  const run = await pollRun(inv.json.runId, cookie);
  assert.equal(run.status, 'COMPLETED', `Unexpected status: ${JSON.stringify(run)}`);
  assert.deepEqual(run.output, { tokenSymbol: 'TUSDC' });
  const falseNr = run.nodeRuns.find((n: any) => n.nodeId === 'false_stop');
  assert.equal(falseNr.status, 'SKIPPED');
  console.log('4. Branching + Wait + Skip + Base Sepolia Contract Read COMPLETED:', run.output);
  console.log('=== STAGE C VERIFICATION COMPLETE ===');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
