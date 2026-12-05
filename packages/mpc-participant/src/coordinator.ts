import { signHmac } from './participant-server.js';
import { hashMessage, type Address, type Hex } from 'viem';

async function rpc(url: string, path: string, body: unknown, hmacSecret: string) {
  const raw = JSON.stringify(body);
  const res = await fetch(`${url}${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-mpc-hmac': signHmac(raw, hmacSecret),
    },
    body: raw,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(`MPC ${url}${path} -> ${res.status}: ${data.error ?? JSON.stringify(data)}`);
  }
  return data;
}

export async function runDistributedKeygen(params: {
  ceremonyId: string;
  keyId: string;
  peer0Url: string;
  peer1Url: string;
  hmac0: string;
  hmac1: string;
}): Promise<{ address: Address; publicKeyHex: string }> {
  const { ceremonyId, keyId, peer0Url, peer1Url, hmac0, hmac1 } = params;

  const [r1_0, r1_1] = await Promise.all([
    rpc(peer0Url, '/dkg/start', { ceremonyId }, hmac0),
    rpc(peer1Url, '/dkg/start', { ceremonyId }, hmac1),
  ]);

  const [r2_0, r2_1] = await Promise.all([
    rpc(peer0Url, '/dkg/round2', { ceremonyId, peerMsg1: r1_1.msg1 }, hmac0),
    rpc(peer1Url, '/dkg/round2', { ceremonyId, peerMsg1: r1_0.msg1 }, hmac1),
  ]);

  const commitments = [r2_0.commitment, r2_1.commitment];

  const [r3_0, r3_1] = await Promise.all([
    rpc(peer0Url, '/dkg/round3', { ceremonyId, peerMsgs2: r2_1.msgs }, hmac0),
    rpc(peer1Url, '/dkg/round3', { ceremonyId, peerMsgs2: r2_0.msgs }, hmac1),
  ]);

  const [r4_0, r4_1] = await Promise.all([
    rpc(peer0Url, '/dkg/round4', { ceremonyId, peerMsgs3: r3_1.msgs, commitments }, hmac0),
    rpc(peer1Url, '/dkg/round4', { ceremonyId, peerMsgs3: r3_0.msgs, commitments }, hmac1),
  ]);

  const [f0, f1] = await Promise.all([
    rpc(peer0Url, '/dkg/finish', { ceremonyId, keyId, peerMsgs4: r4_1.msgs }, hmac0),
    rpc(peer1Url, '/dkg/finish', { ceremonyId, keyId, peerMsgs4: r4_0.msgs }, hmac1),
  ]);

  if (f0.address.toLowerCase() !== f1.address.toLowerCase()) {
    throw new Error(`DKG address mismatch: ${f0.address} vs ${f1.address}`);
  }
  return { address: f0.address, publicKeyHex: f0.publicKeyHex };
}

export async function runDistributedSign(params: {
  sessionId: string;
  keyId: string;
  digest: Hex;
  digestForPeer1?: Hex;
  context?: unknown;
  peer0Url: string;
  peer1Url: string;
  hmac0: string;
  hmac1: string;
}): Promise<{ signature: Hex; address: Address }> {
  const { sessionId, keyId, digest, digestForPeer1, context, peer0Url, peer1Url, hmac0, hmac1 } = params;

  const [s1_0, s1_1] = await Promise.all([
    rpc(peer0Url, '/sign/start', { sessionId, keyId, digest, context }, hmac0),
    rpc(peer1Url, '/sign/start', { sessionId, keyId, digest: digestForPeer1 ?? digest, context }, hmac1),
  ]);

  const [s2_0, s2_1] = await Promise.all([
    rpc(peer0Url, '/sign/round2', { sessionId, peerMsg1: s1_1.msg1 }, hmac0),
    rpc(peer1Url, '/sign/round2', { sessionId, peerMsg1: s1_0.msg1 }, hmac1),
  ]);

  const [s3_0, s3_1] = await Promise.all([
    rpc(peer0Url, '/sign/round3', { sessionId, peerMsgs2: s2_1.msgs }, hmac0),
    rpc(peer1Url, '/sign/round3', { sessionId, peerMsgs2: s2_0.msgs }, hmac1),
  ]);

  const [s4_0, s4_1] = await Promise.all([
    rpc(peer0Url, '/sign/round4', { sessionId, peerMsgs3: s3_1.msgs, digest }, hmac0),
    rpc(peer1Url, '/sign/round4', { sessionId, peerMsgs3: s3_0.msgs, digest }, hmac1),
  ]);

  const [c0, c1] = await Promise.all([
    rpc(peer0Url, '/sign/combine', { sessionId, peerLastMsgs: [s4_1.lastMsg] }, hmac0),
    rpc(peer1Url, '/sign/combine', { sessionId, peerLastMsgs: [s4_0.lastMsg] }, hmac1),
  ]);

  if (c0.signature !== c1.signature) {
    throw new Error('Signature mismatch between threshold participants');
  }
  return { signature: c0.signature, address: c0.address };
}

export async function runThresholdSignChallenge(opts: {
  sessionId?: string;
  keyId: string;
  message: string;
  ceremonyId: string;
  profileId: string;
  peer0Url: string;
  peer1Url: string;
  hmac0: string;
  hmac1: string;
}) {
  const sessionId = opts.sessionId ?? `ceremony-proof-${opts.ceremonyId}-${Date.now()}`;
  const digest = hashMessage(opts.message);
  return runDistributedSign({
    sessionId,
    keyId: opts.keyId,
    digest,
    peer0Url: opts.peer0Url,
    peer1Url: opts.peer1Url,
    hmac0: opts.hmac0,
    hmac1: opts.hmac1,
    context: {
      ceremonyProof: {
        ceremonyId: opts.ceremonyId,
        profileId: opts.profileId,
        message: opts.message,
      },
    },
  });
}
