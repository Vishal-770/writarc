#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runDistributedKeygen, runThresholdSignChallenge } from './coordinator.js';
import { startParticipantServer, type TypedIntentContext } from './participant-server.js';

function arg(flag: string): string | undefined {
  const i = process.argv.indexOf(flag);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : undefined;
}

function readCliVersion(): string {
  try {
    const pkgPath = new URL('../package.json', import.meta.url);
    return String(JSON.parse(fs.readFileSync(pkgPath, 'utf8')).version ?? '0.1.0');
  } catch {
    return '0.1.0';
  }
}

function printHelp(): void {
  console.log(`writarc-mpc v${readCliVersion()}

Usage:
  writarc-mpc <serve|keygen|sign-challenge> [options]

Commands:
  serve           Start an independent 2-of-2 DKLs23 participant HTTP server
                  (--party 0|1 --port <port> [--host 127.0.0.1] [--storage <dir>] [--session-ttl-ms <ms>])
  keygen          Run distributed keygen across two participant endpoints
                  (--ceremony <id> [--key-id <keyId>] [--peer0 <url>] [--peer1 <url>])
  sign-challenge  Jointly sign a ceremony verification challenge
                  (--ceremony <id> --profile <profileId> --address <0x...> [--peer0 <url>] [--peer1 <url>])

Options:
  -h, --help      Show help
  -v, --version   Show version`);
}

async function main() {
  const cmd = process.argv[2];
  if (!cmd || cmd === '--help' || cmd === '-h' || cmd === 'help') {
    printHelp();
    return;
  }
  if (cmd === '--version' || cmd === '-v') {
    console.log(readCliVersion());
    return;
  }
  const isProd = process.env.NODE_ENV === 'production';

  if (cmd === 'serve') {
    const partyId = Number(arg('--party') ?? process.env.MPC_PARTY_ID ?? '0') as 0 | 1;
    const host = arg('--host') ?? process.env.MPC_HOST ?? '127.0.0.1';
    const port = Number(arg('--port') ?? process.env.MPC_PORT ?? (partyId === 0 ? '4100' : '4101'));
    const legacyDir = path.join(os.homedir(), '.config', 'governed-workflows', 'mpc', `party-${partyId}`);
    const defaultDir =
      process.env.WRITARC_MPC_CONFIG_DIR
        ? path.join(process.env.WRITARC_MPC_CONFIG_DIR, `party-${partyId}`)
        : fs.existsSync(legacyDir)
          ? legacyDir
          : path.join(os.homedir(), '.config', 'writarc', 'mpc', `party-${partyId}`);
    const storageDir = arg('--storage') ?? process.env.MPC_STORAGE_DIR ?? defaultDir;
    const sessionTtlMs = Number(arg('--session-ttl-ms') ?? process.env.MPC_SESSION_TTL_MS ?? 300_000);
    const shareSecret = arg('--share-secret') ?? process.env.MPC_SHARE_SECRET ?? (isProd ? '' : 'dev-share-secret');
    const hmacSecret = arg('--hmac-secret') ?? process.env.MPC_HMAC_SECRET ?? (isProd ? '' : 'dev-hmac-secret');

    if (
      isProd &&
      (!shareSecret ||
        !hmacSecret ||
        shareSecret.startsWith('dev-') ||
        hmacSecret.startsWith('dev-'))
    ) {
      throw new Error('MPC_SHARE_SECRET and MPC_HMAC_SECRET must be set to non-development secrets in production');
    }

    const requireTypedIntent = !process.argv.includes('--allow-raw-digest');
    const maxAmountStr = arg('--max-amount') ?? process.env.MPC_MAX_AMOUNT;
    const allowedRecipientsRaw = arg('--allowed-recipients') ?? process.env.MPC_ALLOWED_RECIPIENTS;
    const allowedRecipients = allowedRecipientsRaw
      ? new Set(allowedRecipientsRaw.split(',').map((s) => s.trim().toLowerCase()))
      : null;
    const allowedPoliciesRaw = arg('--allowed-policies') ?? process.env.MPC_ALLOWED_POLICIES;
    const allowedPolicies = allowedPoliciesRaw
      ? new Set(allowedPoliciesRaw.split(',').map((s) => s.trim().toLowerCase()))
      : null;
    const allowedTokensRaw = arg('--allowed-tokens') ?? process.env.MPC_ALLOWED_TOKENS;
    const allowedTokens = allowedTokensRaw
      ? new Set(allowedTokensRaw.split(',').map((s) => s.trim().toLowerCase()))
      : null;
    const allowedVaultsRaw = arg('--allowed-vaults') ?? process.env.MPC_ALLOWED_VAULTS;
    const allowedVaults = allowedVaultsRaw
      ? new Set(allowedVaultsRaw.split(',').map((s) => s.trim().toLowerCase()))
      : null;

    const srv = await startParticipantServer({
      partyId,
      host,
      port,
      storageDir,
      shareSecret,
      hmacSecret,
      sessionTtlMs,
      requireTypedIntent,
      onSignConsent: async ({ sessionId, digest, context }) => {
        if ((context as any)?.ceremonyProof) {
          console.log(`[party-${partyId}] AUTHORIZED CEREMONY PROOF ${sessionId}`);
          return true;
        }
        const ctx = context as TypedIntentContext | undefined;
        const ti = ctx?.typedIntent;
        if (!ti) return !requireTypedIntent;
        if (allowedPolicies && !allowedPolicies.has(ti.policyHash.toLowerCase())) {
          console.error(`[party-${partyId}] REJECT ${sessionId}: policyHash ${ti.policyHash} not in allowlist`);
          return false;
        }
        if (allowedVaults && ctx?.vaultAddress && !allowedVaults.has(ctx.vaultAddress.toLowerCase())) {
          console.error(`[party-${partyId}] REJECT ${sessionId}: vault ${ctx.vaultAddress} not in allowlist`);
          return false;
        }
        if (allowedTokens && !allowedTokens.has(ti.token.toLowerCase())) {
          console.error(`[party-${partyId}] REJECT ${sessionId}: token ${ti.token} not in allowlist`);
          return false;
        }
        if (maxAmountStr && BigInt(ti.amount) > BigInt(maxAmountStr)) {
          console.error(`[party-${partyId}] REJECT ${sessionId}: amount ${ti.amount} > max ${maxAmountStr}`);
          return false;
        }
        if (allowedRecipients && !allowedRecipients.has(ti.recipient.toLowerCase())) {
          console.error(`[party-${partyId}] REJECT ${sessionId}: recipient ${ti.recipient} not in allowlist`);
          return false;
        }
        console.log(
          `[party-${partyId}] AUTHORIZED ${sessionId} | recipient=${ti.recipient} amount=${ti.amount} digest=${digest.slice(0, 12)}...`
        );
        return true;
      },
    });
    console.log(JSON.stringify({ ready: true, partyId, url: srv.url }));
    const shutdown = async () => {
      await srv.close();
      process.exit(0);
    };
    process.on('SIGTERM', () => void shutdown());
    process.on('SIGINT', () => void shutdown());
    return;
  }

  if (cmd === 'keygen') {
    const ceremonyId = arg('--ceremony');
    const keyId = arg('--key-id') ?? ceremonyId;
    const peer0Url = arg('--peer0') ?? process.env.MPC_PEER0_URL ?? 'http://127.0.0.1:4210';
    const peer1Url = arg('--peer1') ?? process.env.MPC_PEER1_URL ?? 'http://127.0.0.1:4211';
    const hmac0 = arg('--hmac0') ?? process.env.MPC_HMAC_SECRET_0 ?? process.env.MPC_HMAC_SECRET ?? (isProd ? '' : 'dev-hmac-secret');
    const hmac1 = arg('--hmac1') ?? process.env.MPC_HMAC_SECRET_1 ?? process.env.MPC_HMAC_SECRET ?? (isProd ? '' : 'dev-hmac-secret');
    if (!ceremonyId || !keyId || !hmac0 || !hmac1) {
      console.error('Usage: cli.js keygen --ceremony <id> [--key-id <keyId>] [--peer0 <url>] [--peer1 <url>]');
      process.exit(1);
    }
    const res = await runDistributedKeygen({ ceremonyId, keyId, peer0Url, peer1Url, hmac0, hmac1 });
    console.log(JSON.stringify({ ceremonyId, keyId, ...res }, null, 2));
    return;
  }

  if (cmd === 'sign-challenge') {
    const ceremonyId = arg('--ceremony');
    const profileId = arg('--profile');
    const address = arg('--address');
    const keyId = arg('--key-id') ?? ceremonyId;
    const peer0Url = arg('--peer0') ?? process.env.MPC_PEER0_URL ?? 'http://127.0.0.1:4210';
    const peer1Url = arg('--peer1') ?? process.env.MPC_PEER1_URL ?? 'http://127.0.0.1:4211';
    const hmac0 = arg('--hmac0') ?? process.env.MPC_HMAC_SECRET_0 ?? process.env.MPC_HMAC_SECRET ?? (isProd ? '' : 'dev-hmac-secret');
    const hmac1 = arg('--hmac1') ?? process.env.MPC_HMAC_SECRET_1 ?? process.env.MPC_HMAC_SECRET ?? (isProd ? '' : 'dev-hmac-secret');
    if (!ceremonyId || !profileId || !address || !keyId || !hmac0 || !hmac1) {
      console.error('Usage: cli.js sign-challenge --ceremony <id> --profile <profileId> --address <0x...> [--key-id <keyId>]');
      process.exit(1);
    }
    const message = `Writarc MPC Ceremony Proof ${ceremonyId} (profile:${profileId}, address:${address.toLowerCase()})`;
    const res = await runThresholdSignChallenge({
      sessionId: `challenge-${ceremonyId}-${Date.now()}`,
      keyId,
      ceremonyId,
      profileId,
      message,
      peer0Url,
      peer1Url,
      hmac0,
      hmac1,
    });
    console.log(JSON.stringify({ ceremonyId, profileId, message, ...res }, null, 2));
    return;
  }

  console.error('Usage: cli.js serve|keygen|sign-challenge ...');
  process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
