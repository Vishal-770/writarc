#!/usr/bin/env node
import os from 'node:os';
import path from 'node:path';
import { startParticipantServer, type TypedIntentContext } from './participant-server.js';

function arg(flag: string): string | undefined {
  const i = process.argv.indexOf(flag);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : undefined;
}

async function main() {
  const cmd = process.argv[2];
  if (cmd === 'serve') {
    const partyId = Number(arg('--party') ?? '0') as 0 | 1;
    const port = Number(arg('--port') ?? (partyId === 0 ? '4100' : '4101'));
    const storageDir =
      arg('--storage') ?? path.join(os.homedir(), '.config', 'governed-workflows', 'mpc', `party-${partyId}`);
    const shareSecret = arg('--share-secret') ?? process.env.MPC_SHARE_SECRET ?? 'dev-share-secret';
    const hmacSecret = arg('--hmac-secret') ?? process.env.MPC_HMAC_SECRET ?? 'dev-hmac-secret';
    const requireTypedIntent = !process.argv.includes('--allow-raw-digest');
    const maxAmountStr = arg('--max-amount') ?? process.env.MPC_MAX_AMOUNT;
    const allowedRecipientsRaw = arg('--allowed-recipients') ?? process.env.MPC_ALLOWED_RECIPIENTS;
    const allowedRecipients = allowedRecipientsRaw
      ? new Set(allowedRecipientsRaw.split(',').map((s) => s.trim().toLowerCase()))
      : null;

    const srv = await startParticipantServer({
      partyId,
      port,
      storageDir,
      shareSecret,
      hmacSecret,
      requireTypedIntent,
      onSignConsent: async ({ sessionId, digest, context }) => {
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
    process.on('SIGTERM', async () => {
      await srv.close();
      process.exit(0);
    });
    return;
  }

  console.error('Usage: cli.js serve --party 0|1 --port <port> --storage <dir>');
  process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
