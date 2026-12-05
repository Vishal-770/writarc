#!/usr/bin/env node
import fs from 'node:fs';
import readline from 'node:readline';
import { keccak256, toBytes, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { GovernanceClient } from '@writarc/agent-sdk';
import { EoaSigner } from '@writarc/signers';
import { loadProfile, removeProfile, saveProfile } from './config.js';
import { startMcpServer } from './mcp.js';
import { executeClaimedTask } from './tasks.js';

function arg(flag: string): string | undefined {
  const i = process.argv.indexOf(flag);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : undefined;
}

async function promptSecret(promptText: string): Promise<string> {
  if (!process.stdin.isTTY) {
    throw new Error('Provide CONNECTOR_PRIVATE_KEY or --key-file <path> in non-interactive mode');
  }
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stderr, terminal: true });
    (rl as any)._writeToOutput = (str: string) => {
      if (str.includes(promptText)) process.stderr.write(str);
    };
    rl.question(promptText, (answer) => {
      rl.close();
      process.stderr.write('\n');
      resolve(answer.trim());
    });
  });
}

async function main() {
  const cmd = process.argv[2];
  const profileName = arg('--profile') ?? 'default';

  if (cmd === 'pair') {
    const apiOrigin = (arg('--api') ?? 'http://127.0.0.1:4000').replace(/\/$/, '');
    const rpcUrl = arg('--rpc') ?? 'https://sepolia.base.org';
    const code = arg('--code');
    if (arg('--private-key')) {
      throw new Error('Passing --private-key on command line is disabled. Use --key-file, CONNECTOR_PRIVATE_KEY, or interactive prompt.');
    }
    const keyFile = arg('--key-file');
    let pk = (keyFile ? fs.readFileSync(keyFile, 'utf8').trim() : process.env.CONNECTOR_PRIVATE_KEY) as Hex | undefined;
    if (!pk && code) {
      pk = (await promptSecret('Enter agent signer private key (hidden): ')) as Hex;
    }
    if (!code || !pk) {
      console.error('Usage: pair --profile <name> --code <code> [--key-file <path>] [--api http://127.0.0.1:4000]');
      process.exit(1);
    }
    const acc = privateKeyToAccount(pk);
    const exRes = await fetch(`${apiOrigin}/v1/agent-pairings/exchange`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code, candidateAddress: acc.address, transport: 'MCP_INTERACTIVE' }),
    });
    const ex = await exRes.json();
    if (!exRes.ok) throw new Error(`Exchange failed: ${JSON.stringify(ex)}`);

    const signer = new EoaSigner(pk);
    const domain = ex.domain ?? {
      name: 'GovernedAgentConnector',
      version: '1',
      chainId: ex.chainId,
      salt: keccak256(toBytes(apiOrigin)),
    };
    const sig = await signer.signTypedData({
      domain,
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
        workspaceHash: ex.challenge.workspaceHash,
        agentHash: ex.challenge.agentHash,
        installationHash: ex.challenge.installationHash,
        signer: acc.address,
        nonce: ex.challenge.nonce,
        deadline: BigInt(ex.challenge.deadline),
      },
    });

    const proveRes = await fetch(`${apiOrigin}/v1/agent-pairings/prove`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ pairingId: ex.pairingId, signature: sig }),
    });
    const proved = await proveRes.json();
    if (!proveRes.ok) throw new Error(`Prove failed: ${JSON.stringify(proved)}`);

    console.log('Pairing proved! Owner must confirm in UI/API, then run `redeem` or pass --redemption-handle.');
    console.log(JSON.stringify({ pairingId: ex.pairingId, agentId: ex.agentId, redemptionHandle: proved.redemptionHandle }, null, 2));
    saveProfile(
      {
        profileName,
        apiOrigin,
        rpcUrl,
        agentId: ex.agentId,
        installationId: ex.installationId,
        signerAddress: acc.address,
        provider: ex.provider ?? 'CUSTOM',
        scopes: ex.scopes ?? [],
      },
      { apiToken: '', privateKey: pk }
    );
    return;
  }

  if (cmd === 'redeem') {
    const handle = arg('--handle');
    if (!handle) throw new Error('Usage: redeem --profile <name> --handle <redemptionHandle>');
    const { profile, secrets } = loadProfile(profileName);
    const res = await fetch(`${profile.apiOrigin}/v1/agent-pairings/credential`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ redemptionHandle: handle }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(`Redeem failed: ${JSON.stringify(data)}`);
    saveProfile(
      { ...profile, scopes: data.scopes ?? profile.scopes },
      { ...secrets, apiToken: data.token }
    );
    console.log(`Credential saved for profile "${profileName}" (scopes: ${(data.scopes ?? []).join(', ')})`);
    return;
  }

  if (cmd === 'status') {
    const { profile, secrets } = loadProfile(profileName);
    const client = new GovernanceClient({ apiOrigin: profile.apiOrigin, getToken: () => secrets.apiToken });
    const me = await client.getMe();
    console.log(JSON.stringify({ profile, server: me }, null, 2));
    return;
  }

  if (cmd === 'mcp') {
    await startMcpServer(profileName);
    return;
  }

  if (cmd === 'runner') {
    const { profile, secrets } = loadProfile(profileName);
    const client = new GovernanceClient({ apiOrigin: profile.apiOrigin, getToken: () => secrets.apiToken });
    console.error(`[runner:${profileName}] Polling ${profile.apiOrigin} as ${profile.signerAddress}`);
    for (;;) {
      try {
        await client.heartbeat({ runner: true });
        const { tasks } = await client.listTasks();
        for (const t of tasks ?? []) {
          const env = await client.claimTask(t.id);
          await executeClaimedTask(client, profile, secrets, env);
          console.error(`[runner:${profileName}] Completed ${t.kind} (${t.id})`);
        }
      } catch (err) {
        console.error(`[runner:${profileName}] Loop error:`, err instanceof Error ? err.message : err);
      }
      await new Promise((r) => setTimeout(r, 3000));
    }
  }

  if (cmd === 'doctor') {
    const { profile, secrets } = loadProfile(profileName);
    const client = new GovernanceClient({ apiOrigin: profile.apiOrigin, getToken: () => secrets.apiToken });
    const me = await client.getMe();
    console.log('Doctor OK:', { profileName, signer: profile.signerAddress, agentId: me.agentId });
    return;
  }

  if (cmd === 'unpair') {
    removeProfile(profileName);
    console.log(`Removed local profile "${profileName}"`);
    return;
  }

  console.error('Commands: pair, redeem, status, mcp, runner, doctor, unpair');
  process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
