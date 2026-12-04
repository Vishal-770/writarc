import crypto from 'node:crypto';
import { secp256k1 } from '@noble/curves/secp256k1';
import {
  KeygenSession,
  Keyshare,
  Message,
  SignSession,
} from '@silencelaboratories/dkls-wasm-ll-node';
import {
  bytesToHex,
  hexToBytes,
  recoverAddress,
  serializeSignature,
  type Address,
  type Hex,
} from 'viem';
import { publicKeyToAddress } from 'viem/accounts';

export { KeygenSession, Keyshare, Message, SignSession };

const SECP256K1_N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
const SECP256K1_HALF_N = SECP256K1_N / 2n;

export function deriveEthereumAddressFromPubKey(pubKey: Uint8Array): Address {
  const uncompressed = secp256k1.ProjectivePoint.fromHex(pubKey).toRawBytes(false);
  return publicKeyToAddress(bytesToHex(uncompressed));
}

export async function toEthereumSignature(
  rBytes: Uint8Array,
  sBytes: Uint8Array,
  digest: Hex,
  expectedAddress: Address
): Promise<Hex> {
  const rHex = bytesToHex(rBytes) as Hex;
  let sBig = BigInt(bytesToHex(sBytes));
  if (sBig > SECP256K1_HALF_N) {
    sBig = SECP256K1_N - sBig;
  }
  const sHex = (`0x${sBig.toString(16).padStart(64, '0')}`) as Hex;

  for (const yParity of [0, 1] as const) {
    const sig = serializeSignature({ r: rHex, s: sHex, yParity });
    try {
      const recovered = await recoverAddress({ hash: digest, signature: sig });
      if (recovered.toLowerCase() === expectedAddress.toLowerCase()) {
        return sig;
      }
    } catch {
      // try next parity
    }
  }
  throw new Error(`Could not match recovered address to expected threshold address ${expectedAddress}`);
}

export function encryptKeyshare(shareBytes: Uint8Array, secret: string, aad: string): string {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(secret, salt, 32);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(aad, 'utf8'));
  const enc = Buffer.concat([cipher.update(shareBytes), cipher.final()]);
  const tag = cipher.getAuthTag();
  return JSON.stringify({
    v: 1,
    salt: salt.toString('hex'),
    iv: iv.toString('hex'),
    tag: tag.toString('hex'),
    data: enc.toString('hex'),
  });
}

export function decryptKeyshare(payloadJson: string, secret: string, aad: string): Uint8Array {
  const p = JSON.parse(payloadJson);
  if (p.v !== 1) throw new Error('Unsupported share format');
  const key = crypto.scryptSync(secret, Buffer.from(p.salt, 'hex'), 32);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(p.iv, 'hex'));
  decipher.setAAD(Buffer.from(aad, 'utf8'));
  decipher.setAuthTag(Buffer.from(p.tag, 'hex'));
  const dec = Buffer.concat([decipher.update(Buffer.from(p.data, 'hex')), decipher.final()]);
  return new Uint8Array(dec);
}

export function serializeMsg(m: Message): { payload: string; from: number; to?: number } {
  return {
    payload: Buffer.from(m.payload).toString('base64'),
    from: m.from_id,
    ...(m.to_id !== undefined ? { to: m.to_id } : {}),
  };
}

export function deserializeMsg(raw: { payload: string; from: number; to?: number }): Message {
  return new Message(new Uint8Array(Buffer.from(raw.payload, 'base64')), raw.from, raw.to);
}
