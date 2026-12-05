import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { hashMessage, hashTypedData, hexToBytes, type Address, type Hex } from 'viem';
import { buildVaultDomain, INTENT_EIP712_TYPES, type VaultIntent } from '@writarc/policy-ir';
import {
  decryptKeyshare,
  deriveEthereumAddressFromPubKey,
  deserializeMsg,
  encryptKeyshare,
  KeygenSession,
  Keyshare,
  serializeMsg,
  SignSession,
  toEthereumSignature,
} from './dkls.js';

export interface TypedIntentContext {
  chainId: number;
  vaultAddress: Address;
  typedIntent?: {
    policyHash: Hex;
    runId: Hex;
    actionIndex: number;
    account: Address;
    token: Address;
    recipient: Address;
    amount: string;
    deadline: string;
  };
}

export interface ParticipantServerOptions {
  partyId: 0 | 1;
  port: number;
  host?: string;
  storageDir: string;
  shareSecret: string;
  hmacSecret: string;
  /** Enforce independent typed-intent EIP-712 verification on /sign/start */
  requireTypedIntent?: boolean;
  /** Session TTL in milliseconds (default 300_000 = 5 minutes) */
  sessionTtlMs?: number;
  /** Optional consent hook: returns true to allow signing the given digest */
  onSignConsent?: (req: { sessionId: string; digest: Hex; context?: unknown }) => Promise<boolean> | boolean;
}

export interface CeremonyProofContext {
  ceremonyProof?: {
    ceremonyId: string;
    profileId: string;
    message: string;
  };
}

function verifyTypedIntentContext(digest: Hex, context: unknown): { ok: true; isCeremonyProof?: boolean } | { ok: false; error: string } {
  const proofCtx = context as CeremonyProofContext | undefined;
  if (proofCtx?.ceremonyProof) {
    const { ceremonyId, profileId, message } = proofCtx.ceremonyProof;
    if (
      typeof ceremonyId === 'string' &&
      typeof profileId === 'string' &&
      typeof message === 'string' &&
      message.startsWith(`Writarc MPC Ceremony Proof ${ceremonyId} (profile:${profileId}, address:`) &&
      digest.toLowerCase() === hashMessage(message).toLowerCase()
    ) {
      return { ok: true, isCeremonyProof: true };
    }
    return { ok: false, error: 'INVALID_CEREMONY_PROOF' };
  }
  const ctx = context as TypedIntentContext | undefined;
  if (!ctx?.typedIntent) return { ok: false, error: 'TYPED_INTENT_REQUIRED' };
  const ti = ctx.typedIntent;
  const intent: VaultIntent = {
    policyHash: ti.policyHash,
    runId: ti.runId,
    actionIndex: Number(ti.actionIndex),
    account: ti.account,
    token: ti.token,
    recipient: ti.recipient,
    amount: BigInt(ti.amount),
    deadline: BigInt(ti.deadline),
  };
  if (intent.deadline > 0n && BigInt(Math.floor(Date.now() / 1000)) > intent.deadline) {
    return { ok: false, error: 'INTENT_DEADLINE_EXPIRED' };
  }
  const domain = buildVaultDomain(Number(ctx.chainId), ctx.vaultAddress);
  const recomputed = hashTypedData({
    domain,
    types: INTENT_EIP712_TYPES,
    primaryType: 'Intent',
    message: intent,
  });
  if (recomputed.toLowerCase() !== digest.toLowerCase()) {
    return { ok: false, error: 'TYPED_INTENT_DIGEST_MISMATCH' };
  }
  return { ok: true };
}

export function signHmac(body: string, hmacSecret: string): string {
  return crypto.createHmac('sha256', hmacSecret).update(body).digest('hex');
}

export async function startParticipantServer(opts: ParticipantServerOptions): Promise<{
  url: string;
  close: () => Promise<void>;
}> {
  fs.mkdirSync(opts.storageDir, { recursive: true, mode: 0o700 });

  const sessionTtlMs = opts.sessionTtlMs ?? 300_000;
  const keygenSessions = new Map<string, { session: KeygenSession; commitments?: Uint8Array[]; expiresAt: number }>();
  const signSessions = new Map<
    string,
    { session: SignSession; address: Address; digest: Hex; usedLast: boolean; expiresAt: number }
  >();
  const completedSignSessions = new Set<string>();
  const usedProofsFile = path.join(opts.storageDir, 'used-ceremony-proofs.json');
  const usedCeremonyProofKeys = new Set<string>(
    fs.existsSync(usedProofsFile) ? (JSON.parse(fs.readFileSync(usedProofsFile, 'utf8')) as string[]) : []
  );

  const sharePath = (keyId: string) => path.join(opts.storageDir, `share-${opts.partyId}-${keyId}.enc.json`);

  const server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const rawBody = Buffer.concat(chunks).toString('utf8');

    const authSig = req.headers['x-mpc-hmac'];
    const expectedHmac = signHmac(rawBody, opts.hmacSecret);
    const hmacValid =
      typeof authSig === 'string' &&
      authSig.length === expectedHmac.length &&
      crypto.timingSafeEqual(Buffer.from(authSig, 'hex'), Buffer.from(expectedHmac, 'hex'));
    if (!hmacValid) {
      res.writeHead(401, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'Invalid participant HMAC' }));
      return;
    }

    try {
      const body = rawBody ? JSON.parse(rawBody) : {};
      const url = req.url ?? '/';

      if (url === '/health' || url === '/health/live') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: true, partyId: opts.partyId }));
        return;
      }

      if (url === '/dkg/start') {
        const { ceremonyId } = body;
        const session = new KeygenSession(2, 2, opts.partyId);
        const msg1 = serializeMsg(session.createFirstMessage());
        keygenSessions.set(ceremonyId, { session, expiresAt: Date.now() + sessionTtlMs });
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ msg1 }));
        return;
      }

      if (url === '/dkg/round2') {
        const { ceremonyId, peerMsg1 } = body;
        const entry = keygenSessions.get(ceremonyId);
        if (!entry) throw new Error('Unknown ceremony');
        const out = entry.session.handleMessages([deserializeMsg(peerMsg1)]).map(serializeMsg);
        const commitment = Buffer.from(entry.session.calculateChainCodeCommitment()).toString('base64');
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ msgs: out, commitment }));
        return;
      }

      if (url === '/dkg/round3') {
        const { ceremonyId, peerMsgs2 } = body;
        const entry = keygenSessions.get(ceremonyId);
        if (!entry) throw new Error('Unknown ceremony');
        const out = entry.session.handleMessages(peerMsgs2.map(deserializeMsg)).map(serializeMsg);
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ msgs: out }));
        return;
      }

      if (url === '/dkg/round4') {
        const { ceremonyId, peerMsgs3, commitments } = body;
        const entry = keygenSessions.get(ceremonyId);
        if (!entry) throw new Error('Unknown ceremony');
        const commBytes = commitments.map((c: string) => new Uint8Array(Buffer.from(c, 'base64')));
        const out = entry.session.handleMessages(peerMsgs3.map(deserializeMsg), commBytes).map(serializeMsg);
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ msgs: out }));
        return;
      }

      if (url === '/dkg/finish') {
        const { ceremonyId, keyId, peerMsgs4 } = body;
        const entry = keygenSessions.get(ceremonyId);
        if (!entry) throw new Error('Unknown ceremony');
        entry.session.handleMessages(peerMsgs4.map(deserializeMsg));
        const err = entry.session.error();
        if (err) throw err;
        const ks = entry.session.keyshare();
        const address = deriveEthereumAddressFromPubKey(ks.publicKey);
        const pubHex = Buffer.from(ks.publicKey).toString('hex');
        const shareBytes = ks.toBytes();
        ks.free();
        keygenSessions.delete(ceremonyId);

        const enc = encryptKeyshare(shareBytes, opts.shareSecret, `${opts.partyId}:${keyId}`);
        fs.writeFileSync(sharePath(keyId), enc, { mode: 0o600 });

        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ address, publicKeyHex: pubHex }));
        return;
      }

      if (url === '/sign/start') {
        const { sessionId, keyId, digest, context } = body;
        if (completedSignSessions.has(sessionId)) {
          res.writeHead(409, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ error: 'SESSION_REPLAYED' }));
          return;
        }
        if (signSessions.has(sessionId)) throw new Error('Session already exists');
        if (opts.requireTypedIntent || (context as TypedIntentContext | undefined)?.typedIntent || (context as CeremonyProofContext | undefined)?.ceremonyProof) {
          const verified = verifyTypedIntentContext(digest, context);
          if (!verified.ok) {
            res.writeHead(400, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ error: verified.error }));
            return;
          }
          if (verified.isCeremonyProof) {
            if (usedCeremonyProofKeys.has(keyId)) {
              res.writeHead(409, { 'content-type': 'application/json' });
              res.end(JSON.stringify({ error: 'CEREMONY_PROOF_ALREADY_USED' }));
              return;
            }
            usedCeremonyProofKeys.add(keyId);
            fs.writeFileSync(usedProofsFile, JSON.stringify([...usedCeremonyProofKeys]), { mode: 0o600 });
          }
        }
        if (opts.onSignConsent) {
          const ok = await opts.onSignConsent({ sessionId, digest, context });
          if (!ok) {
            res.writeHead(403, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ error: 'CONSENT_DENIED' }));
            return;
          }
        }
        const enc = fs.readFileSync(sharePath(keyId), 'utf8');
        const shareBytes = decryptKeyshare(enc, opts.shareSecret, `${opts.partyId}:${keyId}`);
        const ks = Keyshare.fromBytes(shareBytes);
        const address = deriveEthereumAddressFromPubKey(ks.publicKey);
        const session = new SignSession(ks, 'm');
        const msg1 = serializeMsg(session.createFirstMessage());
        signSessions.set(sessionId, {
          session,
          address,
          digest,
          usedLast: false,
          expiresAt: Date.now() + sessionTtlMs,
        });
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ msg1, address }));
        return;
      }

      if (url === '/sign/round2') {
        const { sessionId, peerMsg1 } = body;
        const entry = signSessions.get(sessionId);
        if (!entry) throw new Error('Unknown sign session');
        if (Date.now() > entry.expiresAt) {
          signSessions.delete(sessionId);
          entry.session.free();
          res.writeHead(410, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ error: 'SESSION_EXPIRED' }));
          return;
        }
        const out = entry.session.handleMessages([deserializeMsg(peerMsg1)]).map(serializeMsg);
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ msgs: out }));
        return;
      }

      if (url === '/sign/round3') {
        const { sessionId, peerMsgs2 } = body;
        const entry = signSessions.get(sessionId);
        if (!entry) throw new Error('Unknown sign session');
        if (Date.now() > entry.expiresAt) {
          signSessions.delete(sessionId);
          entry.session.free();
          res.writeHead(410, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ error: 'SESSION_EXPIRED' }));
          return;
        }
        const out = entry.session.handleMessages(peerMsgs2.map(deserializeMsg)).map(serializeMsg);
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ msgs: out }));
        return;
      }

      if (url === '/sign/round4') {
        const { sessionId, peerMsgs3, digest } = body;
        const entry = signSessions.get(sessionId);
        if (!entry) throw new Error('Unknown sign session');
        if (Date.now() > entry.expiresAt) {
          signSessions.delete(sessionId);
          entry.session.free();
          res.writeHead(410, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ error: 'SESSION_EXPIRED' }));
          return;
        }
        if (digest !== entry.digest) {
          signSessions.delete(sessionId);
          entry.session.free();
          res.writeHead(400, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ error: 'DIGEST_MISMATCH' }));
          return;
        }
        if (entry.usedLast) throw new Error('Pre-signature already used');
        entry.session.handleMessages(peerMsgs3.map(deserializeMsg));
        entry.usedLast = true;
        const lastMsg = serializeMsg(entry.session.lastMessage(hexToBytes(entry.digest)));
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ lastMsg }));
        return;
      }

      if (url === '/sign/combine') {
        const { sessionId, peerLastMsgs } = body;
        const entry = signSessions.get(sessionId);
        if (!entry) throw new Error('Unknown sign session');
        if (Date.now() > entry.expiresAt) {
          signSessions.delete(sessionId);
          entry.session.free();
          res.writeHead(410, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ error: 'SESSION_EXPIRED' }));
          return;
        }
        const [rBytes, sBytes] = entry.session.combine(peerLastMsgs.map(deserializeMsg));
        signSessions.delete(sessionId);
        completedSignSessions.add(sessionId);
        const signature = await toEthereumSignature(rBytes, sBytes, entry.digest, entry.address);
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ signature, address: entry.address }));
        return;
      }

      if (url === '/sign/abort') {
        const { sessionId } = body;
        const entry = signSessions.get(sessionId);
        if (entry) {
          signSessions.delete(sessionId);
          completedSignSessions.add(sessionId);
          entry.session.free();
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
        return;
      }

      res.writeHead(404);
      res.end();
    } catch (err: any) {
      res.writeHead(400, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: err?.message ?? String(err) }));
    }
  });

  await new Promise<void>((resolve) => {
    server.listen(opts.port, opts.host ?? '127.0.0.1', () => resolve());
  });
  const addr = server.address() as any;
  const url = `http://${opts.host ?? '127.0.0.1'}:${addr.port}`;
  return {
    url,
    close: () => new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
  };
}
