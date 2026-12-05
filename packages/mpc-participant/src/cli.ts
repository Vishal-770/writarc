#!/usr/bin/env node
import os from 'node:os';
import path from 'node:path';
import { runDistributedKeygen } from './coordinator.js';
import { startParticipantServer, type TypedIntentContext } from './participant-server.js';

function arg(flag: string): string | undefined {
  const i = process.argv.indexOf(flag);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : undefined;
}

async function main() {
  const cmd = process.argv[2];
  const isProd = process.env.NODE_ENV === 'production';

  if (cmd === 'serve') {
    const partyId = Number(arg('--party') ?? process.env.MPC_PARTY_ID ?? '0') as 0 | 1;
    const host = arg('--host') ?? process.env.MPC_HOST ?? '127.0.0.1';
    const port = Number(arg('--port') ?? process.env.MPC_PORT ?? (partyId === 0 ? '4100' : '4101'));
    const storageDir =
      arg('--storage') ??
      process.env.MPC_STORAGE_DIR ??
      path.join(os.homedir(), '.config', 'governed-workflows', 'mpc', `party-${partyId}`);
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

    const srv = await startParticipantServer({
      partyId,
      host,
      port,
      storageDir,
      shareSecret,
      hmacSecret,
      requireTypedIntent,
      onSignConsent: async ({ sessionId, digest, context }) => {
        if ((context as any)?.ceremonyProof) {
          console.log(`[party-${partyId}] AUTHORIZED CEREMONY PROOF ${sessionId}`);
          return true;
        }
        const ti = (context as TypedIntentContext | undefined)?.typedIntent;
        if (!ti) return !requireTypedIntent;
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

  console.error('Usage: cli.js serve|keygen ...');
  process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
