import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashTypedData, recoverTypedDataAddress, type Address, type Hex } from 'viem';
import { buildVaultDomain, INTENT_EIP712_TYPES } from '@writarc/policy-ir';
import { runDistributedKeygen, runDistributedSign } from '../src/coordinator.js';
import { signHmac } from '../src/participant-server.js';

function spawnParticipant(
  partyId: 0 | 1,
  port: number,
  storageDir: string,
  shareSecret: string,
  hmacSecret: string
): Promise<{ proc: ChildProcess; url: string }> {
  return new Promise((resolve, reject) => {
    const proc = spawn(
      'node',
      [
        path.resolve('dist/cli.js'),
        'serve',
        '--party',
        String(partyId),
        '--port',
        String(port),
        '--storage',
        storageDir,
      ],
      {
        env: {
          ...process.env,
          MPC_SHARE_SECRET: shareSecret,
          MPC_HMAC_SECRET: hmacSecret,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      }
    );
    let buf = '';
    proc.stdout.on('data', (chunk) => {
      buf += chunk.toString();
      for (const line of buf.split('\n')) {
        if (!line.trim()) continue;
        try {
          const parsed = JSON.parse(line);
          if (parsed.ready && parsed.url) {
            resolve({ proc, url: parsed.url });
          }
        } catch {}
      }
    });
    proc.stderr.on('data', (d) => process.stderr.write(`[party-${partyId}] ${d}`));
    proc.on('error', reject);
  });
}

describe('Stage 3 Standalone 2-of-2 DKLs23 MPC (Two Independent Processes)', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'writarc-mpc-test-'));
  const hmac0 = 'test-hmac-secret-0';
  const hmac1 = 'test-hmac-secret-1';
  let p0: { proc: ChildProcess; url: string };
  let p1: { proc: ChildProcess; url: string };
  let thresholdAddress: Address;

  beforeAll(async () => {
    p0 = await spawnParticipant(0, 0, path.join(tmpDir, 'p0'), 'share-pass-0', hmac0);
    p1 = await spawnParticipant(1, 0, path.join(tmpDir, 'p1'), 'share-pass-1', hmac1);
  });

  afterAll(() => {
    p0?.proc.kill('SIGTERM');
    p1?.proc.kill('SIGTERM');
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('M1/M3: performs two-process DKG, stores encrypted shares separately, and jointly signs EIP-712 Intent', async () => {
    const dkg = await runDistributedKeygen({
      ceremonyId: 'ceremony-1',
      keyId: 'key-1',
      peer0Url: p0.url,
      peer1Url: p1.url,
      hmac0,
      hmac1,
    });
    thresholdAddress = dkg.address;
    expect(thresholdAddress).toMatch(/^0x[0-9a-fA-F]{40}$/);

    // Verify encrypted shares exist on disk and are distinct
    const share0 = fs.readFileSync(path.join(tmpDir, 'p0', 'share-0-key-1.enc.json'), 'utf8');
    const share1 = fs.readFileSync(path.join(tmpDir, 'p1', 'share-1-key-1.enc.json'), 'utf8');
    expect(share0).not.toBe(share1);

    const vaultAddr = '0x1adf1fb094b85f686a71b1c15f9d12902e9918c3' as Address;
    const domain = buildVaultDomain(84532, vaultAddr);
    const intent = {
      policyHash: ('0x' + 'aa'.repeat(32)) as Hex,
      runId: ('0x' + 'bb'.repeat(32)) as Hex,
      actionIndex: 0,
      account: '0x5680e7CbC907671d80461b6d804f0429EEA155fA' as Address,
      token: '0x693e2b15488998243ad64255cba0e1f58bd7786c' as Address,
      recipient: '0x3333333333333333333333333333333333333333' as Address,
      amount: 10_000_000n,
      deadline: 1893456000n,
    };
    const digest = hashTypedData({
      domain,
      types: INTENT_EIP712_TYPES,
      primaryType: 'Intent',
      message: intent,
    });

    const signed = await runDistributedSign({
      sessionId: 'sign-1',
      keyId: 'key-1',
      digest,
      context: {
        chainId: 84532,
        vaultAddress: vaultAddr,
        typedIntent: {
          ...intent,
          amount: intent.amount.toString(),
          deadline: intent.deadline.toString(),
        },
      },
      peer0Url: p0.url,
      peer1Url: p1.url,
      hmac0,
      hmac1,
    });

    expect(signed.address.toLowerCase()).toBe(thresholdAddress.toLowerCase());
    const recovered = await recoverTypedDataAddress({
      domain,
      types: INTENT_EIP712_TYPES,
      primaryType: 'Intent',
      message: intent,
      signature: signed.signature,
    });
    expect(recovered.toLowerCase()).toBe(thresholdAddress.toLowerCase());
  });

  it('M2/M4: rejects single-share signing, modified digest, raw digest, unauthorized HMAC, and duplicate session', async () => {
    const vaultAddr = '0x1adf1fb094b85f686a71b1c15f9d12902e9918c3' as Address;
    const domain = buildVaultDomain(84532, vaultAddr);
    const intent = {
      policyHash: ('0x' + 'aa'.repeat(32)) as Hex,
      runId: ('0x' + 'dd'.repeat(32)) as Hex,
      actionIndex: 0,
      account: '0x5680e7CbC907671d80461b6d804f0429EEA155fA' as Address,
      token: '0x693e2b15488998243ad64255cba0e1f58bd7786c' as Address,
      recipient: '0x3333333333333333333333333333333333333333' as Address,
      amount: 10_000_000n,
      deadline: 1893456000n,
    };
    const digest = hashTypedData({
      domain,
      types: INTENT_EIP712_TYPES,
      primaryType: 'Intent',
      message: intent,
    });
    const context = {
      chainId: 84532,
      vaultAddress: vaultAddr,
      typedIntent: {
        ...intent,
        amount: intent.amount.toString(),
        deadline: intent.deadline.toString(),
      },
    };
    const tamperedDigest = ('0x' + 'dd'.repeat(32)) as Hex;

    // Raw digest without typedIntent -> 400 TYPED_INTENT_REQUIRED
    await expect(
      runDistributedSign({
        sessionId: 'sign-raw-reject',
        keyId: 'key-1',
        digest,
        peer0Url: p0.url,
        peer1Url: p1.url,
        hmac0,
        hmac1,
      })
    ).rejects.toThrow(/TYPED_INTENT_REQUIRED/);

    // Unauthorized HMAC
    const unauthRes = await fetch(`${p0.url}/sign/start`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-mpc-hmac': 'bad-hmac' },
      body: JSON.stringify({ sessionId: 'bad', keyId: 'key-1', digest, context }),
    });
    expect(unauthRes.status).toBe(401);

    // Offline peer (single share cannot sign)
    await expect(
      runDistributedSign({
        sessionId: 'sign-offline',
        keyId: 'key-1',
        digest,
        context,
        peer0Url: p0.url,
        peer1Url: 'http://127.0.0.1:4299',
        hmac0,
        hmac1,
      })
    ).rejects.toThrow();

    // Modified digest between participants -> TYPED_INTENT_DIGEST_MISMATCH / DIGEST_MISMATCH
    await expect(
      runDistributedSign({
        sessionId: 'sign-tamper',
        keyId: 'key-1',
        digest,
        digestForPeer1: tamperedDigest,
        context,
        peer0Url: p0.url,
        peer1Url: p1.url,
        hmac0,
        hmac1,
      })
    ).rejects.toThrow(/DIGEST_MISMATCH/);

    // Replay / duplicate session start
    const raw = JSON.stringify({ sessionId: 'sign-dup', keyId: 'key-1', digest, context });
    const r1 = await fetch(`${p0.url}/sign/start`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-mpc-hmac': signHmac(raw, hmac0) },
      body: raw,
    });
    expect(r1.status).toBe(200);
    const r2 = await fetch(`${p0.url}/sign/start`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-mpc-hmac': signHmac(raw, hmac0) },
      body: raw,
    });
    expect(r2.status).toBe(400);
  });

  it('Stage 4: independently validates typed intent and rejects modified intents & completed session replay', async () => {
    const vaultAddr = '0x1adf1fb094b85f686a71b1c15f9d12902e9918c3' as Address;
    const domain = buildVaultDomain(84532, vaultAddr);
    const intent = {
      policyHash: ('0x' + 'aa'.repeat(32)) as Hex,
      runId: ('0x' + 'cc'.repeat(32)) as Hex,
      actionIndex: 0,
      account: '0x5680e7CbC907671d80461b6d804f0429EEA155fA' as Address,
      token: '0x693e2b15488998243ad64255cba0e1f58bd7786c' as Address,
      recipient: '0x000000000000000000000000000000000000dEaD' as Address,
      amount: 1_000_000n,
      deadline: BigInt(Math.floor(Date.now() / 1000) + 3600),
    };
    const validDigest = hashTypedData({
      domain,
      types: INTENT_EIP712_TYPES,
      primaryType: 'Intent',
      message: intent,
    });

    // Tampered typed intent (recipient changed) with validDigest -> TYPED_INTENT_DIGEST_MISMATCH
    await expect(
      runDistributedSign({
        sessionId: 'sign-typed-tamper',
        keyId: 'key-1',
        digest: validDigest,
        context: {
          chainId: 84532,
          vaultAddress: vaultAddr,
          typedIntent: {
            ...intent,
            recipient: '0x0000000000000000000000000000000000001234',
            amount: intent.amount.toString(),
            deadline: intent.deadline.toString(),
          },
        },
        peer0Url: p0.url,
        peer1Url: p1.url,
        hmac0,
        hmac1,
      })
    ).rejects.toThrow(/TYPED_INTENT_DIGEST_MISMATCH/);

    // Valid typed intent succeeds
    const signed = await runDistributedSign({
      sessionId: 'sign-typed-valid',
      keyId: 'key-1',
      digest: validDigest,
      context: {
        chainId: 84532,
        vaultAddress: vaultAddr,
        typedIntent: {
          ...intent,
          amount: intent.amount.toString(),
          deadline: intent.deadline.toString(),
        },
      },
      peer0Url: p0.url,
      peer1Url: p1.url,
      hmac0,
      hmac1,
    });
    expect(signed.address.toLowerCase()).toBe(thresholdAddress.toLowerCase());

    // Replaying completed sessionId -> 409 SESSION_REPLAYED
    const replayBody = JSON.stringify({ sessionId: 'sign-typed-valid', keyId: 'key-1', digest: validDigest });
    const replayRes = await fetch(`${p0.url}/sign/start`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-mpc-hmac': signHmac(replayBody, hmac0) },
      body: replayBody,
    });
    expect(replayRes.status).toBe(409);
  });

  it('Stage 4: rejects expired signing sessions', async () => {
    const { startParticipantServer } = await import('../src/participant-server.js');
    const shortServer = await startParticipantServer({
      partyId: 0,
      port: 0,
      storageDir: path.join(tmpDir, 'p0'),
      shareSecret: 'share-pass-0',
      hmacSecret: hmac0,
      sessionTtlMs: 25,
    });
    try {
      const startBody = JSON.stringify({
        sessionId: 'sign-exp-1',
        keyId: 'key-1',
        digest: ('0x' + '11'.repeat(32)) as Hex,
      });
      const r1 = await fetch(`${shortServer.url}/sign/start`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-mpc-hmac': signHmac(startBody, hmac0) },
        body: startBody,
      });
      expect(r1.status).toBe(200);
      await new Promise((r) => setTimeout(r, 50));
      const r2Body = JSON.stringify({ sessionId: 'sign-exp-1', peerMsg1: 'AA==' });
      const r2 = await fetch(`${shortServer.url}/sign/round2`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-mpc-hmac': signHmac(r2Body, hmac0) },
        body: r2Body,
      });
      expect(r2.status).toBe(410);
    } finally {
      await shortServer.close();
    }
  });
});
