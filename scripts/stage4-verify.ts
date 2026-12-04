import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import dotenv from 'dotenv';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { type Hex } from 'viem';

dotenv.config();

async function waitForHealth(url: string) {
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(`${url}/v1/health/live`);
      if (r.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('API failed to become healthy');
}

async function main() {
  const port = 4099;
  const apiUrl = `http://127.0.0.1:${port}`;
  const ownerAcc = privateKeyToAccount(process.env.OWNER_PRIVATE_KEY as Hex);

  const apiProc = spawn('node', ['apps/api/dist/main.js'], {
    env: { ...process.env, API_PORT: String(port), GMAIL_ENABLED: 'false' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  apiProc.stderr.on('data', (d) => process.stderr.write(`[api] ${d}`));

  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'gwc-stage4-home-'));
  try {
    await waitForHealth(apiUrl);
    console.log('1. API healthy at', apiUrl);

    // SIWE Auth
    const chRes = await fetch(`${apiUrl}/v1/auth/challenge`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ walletAddress: ownerAcc.address, chainId: 84532 }),
    });
    const ch = (await chRes.json()) as any;
    if (!chRes.ok) throw new Error(`Challenge failed: ${JSON.stringify(ch)}`);
    const sig = await ownerAcc.signMessage({ message: ch.message });
    const verRes = await fetch(`${apiUrl}/v1/auth/verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ challengeId: ch.challengeId, message: ch.message, signature: sig }),
    });
    const ver = (await verRes.json()) as any;
    const cookie = verRes.headers.get('set-cookie')?.split(';')[0] ?? '';
    const csrf = ver.csrfToken;
    const meRes = await fetch(`${apiUrl}/v1/me`, { headers: { cookie } });
    const me = (await meRes.json()) as any;
    const wsId = me.memberships?.[0]?.workspaceId;
    if (!wsId) throw new Error(`No workspace on /v1/me: ${JSON.stringify(me)}`);
    console.log('2. SIWE authenticated, workspace:', wsId);

    const authHeaders = {
      'content-type': 'application/json',
      cookie,
      'x-csrf-token': csrf,
    };

    // Email Notification Settings & Verification Flow
    const addEmailRes = await fetch(`${apiUrl}/v1/settings/email?workspaceId=${wsId}`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ email: 'stage4-test@example.com' }),
    });
    const addEmail = (await addEmailRes.json()) as any;
    if (!addEmailRes.ok || !addEmail.localVerificationCodePreview) {
      throw new Error(`Email setup failed: ${JSON.stringify(addEmail)}`);
    }
    const verifyEmailRes = await fetch(`${apiUrl}/v1/settings/email/verify?workspaceId=${wsId}`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ email: 'stage4-test@example.com', code: addEmail.localVerificationCodePreview }),
    });
    if (!verifyEmailRes.ok) throw new Error('Email verification failed');
    const testEmailRes = await fetch(`${apiUrl}/v1/settings/email/test?workspaceId=${wsId}`, {
      method: 'POST',
      headers: authHeaders,
    });
    if (!testEmailRes.ok) throw new Error('Test email failed');
    console.log('3. Email recipient verified + outbox test entry persisted');

    // Agent Hub: create, detail, profile update, pairing, MCP stdio, rotate-token, revoke
    const agentPrivKey = generatePrivateKey();
    const proposerAcc = privateKeyToAccount(agentPrivKey);
    const agentRes = await fetch(`${apiUrl}/v1/agents`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        workspaceId: wsId,
        name: `stage4-mcp-${Date.now()}`,
        provider: 'CLAUDE_CODE',
        role: 'PROPOSER',
        intentAddress: proposerAcc.address,
        nativeAddress: proposerAcc.address,
      }),
    });
    const createdAgent = (await agentRes.json()) as any;
    if (!agentRes.ok) throw new Error(`Create agent failed: ${JSON.stringify(createdAgent)}`);
    const agentId = createdAgent.id ?? createdAgent.agent?.id;

    const patchRes = await fetch(`${apiUrl}/v1/agents/${agentId}/profile`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({ instructions: 'Stage 4 strict policy mode' }),
    });
    if (!patchRes.ok) throw new Error('Profile patch failed');

    const pairRes = await fetch(`${apiUrl}/v1/agents/${agentId}/pairings`, {
      method: 'POST',
      headers: authHeaders,
    });
    const pairData = (await pairRes.json()) as any;
    const pairCli = spawnSync(
      'node',
      [
        'packages/agent-connector/dist/cli.js',
        'pair',
        '--api',
        apiUrl,
        '--code',
        pairData.pairingCode,
        '--profile',
        'stage4test',
      ],
      { env: { ...process.env, HOME: tmpHome, CONNECTOR_PRIVATE_KEY: agentPrivKey }, encoding: 'utf8' }
    );
    if (pairCli.status !== 0) {
      throw new Error(`Connector pair failed: ${pairCli.stderr || pairCli.stdout}`);
    }
    const pairOut = JSON.parse(pairCli.stdout.slice(pairCli.stdout.indexOf('{')));
    const confirmRes = await fetch(`${apiUrl}/v1/agents/${agentId}/pairings/${pairData.pairingId}/confirm`, {
      method: 'POST',
      headers: authHeaders,
      body: '{}',
    });
    if (!confirmRes.ok) throw new Error('Pairing confirm failed');
    const redeemCli = spawnSync(
      'node',
      [
        'packages/agent-connector/dist/cli.js',
        'redeem',
        '--api',
        apiUrl,
        '--handle',
        pairOut.redemptionHandle,
        '--profile',
        'stage4test',
      ],
      { env: { ...process.env, HOME: tmpHome }, encoding: 'utf8' }
    );
    if (redeemCli.status !== 0) {
      throw new Error(`Connector redeem failed: ${redeemCli.stderr || redeemCli.stdout}`);
    }

    // MCP stdio initialize + tools/list + tools/call
    const mcpInput = [
      JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'stage4-verify', version: '1.0' } },
      }),
      JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
      JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
      JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'list_workflows', arguments: {} } }),
    ].join('\n') + '\n';

    const mcpCli = spawnSync(
      'node',
      ['packages/agent-connector/dist/cli.js', 'mcp', '--profile', 'stage4test'],
      { env: { ...process.env, HOME: tmpHome }, input: mcpInput, encoding: 'utf8', timeout: 10000 }
    );
    if (!mcpCli.stdout.includes('list_workflows') || !mcpCli.stdout.includes('report_task_failure') || mcpCli.stdout.includes('"isError":true')) {
      throw new Error(`MCP stdio verification failed: ${mcpCli.stdout} ${mcpCli.stderr}`);
    }
    console.log('4. MCP stdio initialize + tools/list + tools/call(list_workflows) verified');

    const detailRes = await fetch(`${apiUrl}/v1/agents/${agentId}`, { headers: authHeaders });
    const detail = (await detailRes.json()) as any;
    if (!Array.isArray(detail.allowedScopes)) {
      throw new Error(`GET /agents/:id missing allowedScopes (shadowed route): ${JSON.stringify(detail)}`);
    }
    const instId = detail.agent.installations[0].id;

    const testConnRes = await fetch(`${apiUrl}/v1/agents/${agentId}/test`, {
      method: 'POST',
      headers: authHeaders,
    });
    const testConn = (await testConnRes.json()) as any;
    if (!testConn.ok) throw new Error(`Connectivity check failed: ${JSON.stringify(testConn)}`);

    const rotRes = await fetch(`${apiUrl}/v1/agents/${agentId}/rotate-token`, {
      method: 'POST',
      headers: authHeaders,
    });
    if (!rotRes.ok) throw new Error('Token rotation failed');

    const revRes = await fetch(`${apiUrl}/v1/agents/${agentId}/installations/${instId}/revoke`, {
      method: 'POST',
      headers: authHeaders,
    });
    if (!revRes.ok) throw new Error('Installation revoke failed');
    console.log('5. Agent detail, connectivity test, token rotation, and installation revocation verified');

    // Account detail readback check if any account exists
    const acctsRes = await fetch(`${apiUrl}/v1/accounts?workspaceId=${wsId}`, { headers: authHeaders });
    const accts = (await acctsRes.json()) as any;
    if (accts.accounts?.length > 0) {
      const cfgRes = await fetch(`${apiUrl}/v1/accounts/${accts.accounts[0].id}/config`, { headers: authHeaders });
      const cfg = (await cfgRes.json()) as any;
      if (!cfg.balances || !cfg.snapshot) throw new Error('Account config readback missing balances/snapshot');
      console.log('6. Account detail balances & Bloxchain snapshot verified:', accts.accounts[0].address);
    }

    console.log('=== STAGE 4 VERIFICATION COMPLETE ===');
  } finally {
    apiProc.kill('SIGTERM');
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
