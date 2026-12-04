import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Address, Hex } from 'viem';

export interface ConnectorProfile {
  profileName: string;
  apiOrigin: string;
  rpcUrl: string;
  agentId: string;
  installationId: string;
  signerAddress: Address;
  signerScheme?: 'eoa' | 'threshold-ecdsa-2of2';
  threshold?: {
    address: Address;
    keyId: string;
    peer0Url: string;
    peer1Url: string;
    hmac0: string;
    hmac1: string;
  };
  provider: string;
  scopes: string[];
}

export interface ConnectorSecrets {
  apiToken: string;
  privateKey: Hex;
}

interface EncryptedKeystoreFile {
  version: 1;
  cipher: 'aes-256-gcm';
  kdf: 'scrypt';
  salt: string;
  iv: string;
  tag: string;
  ciphertext: string;
}

function configBaseDir(): string {
  const xdg = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return path.join(xdg, 'governed-workflows');
}

export function profilePath(profileName: string): string {
  return path.join(configBaseDir(), 'profiles', `${profileName}.json`);
}

export function secretPath(profileName: string): string {
  return path.join(configBaseDir(), 'secrets', `${profileName}.enc.json`);
}

function resolveKeystorePassphrase(): string {
  if (process.env.CONNECTOR_KEYSTORE_PASSWORD) {
    return process.env.CONNECTOR_KEYSTORE_PASSWORD;
  }
  const masterPath = path.join(configBaseDir(), 'secrets', '.master.key');
  fs.mkdirSync(path.dirname(masterPath), { recursive: true, mode: 0o700 });
  if (!fs.existsSync(masterPath)) {
    const generated = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(masterPath, generated, { mode: 0o600 });
    return generated;
  }
  return fs.readFileSync(masterPath, 'utf8').trim();
}

export function saveProfile(profile: ConnectorProfile, secrets: ConnectorSecrets, passphrase?: string): void {
  const pPath = profilePath(profile.profileName);
  const sPath = secretPath(profile.profileName);
  fs.mkdirSync(path.dirname(pPath), { recursive: true, mode: 0o700 });
  fs.mkdirSync(path.dirname(sPath), { recursive: true, mode: 0o700 });
  fs.writeFileSync(pPath, JSON.stringify(profile, null, 2), { mode: 0o600 });

  const secret = passphrase ?? resolveKeystorePassphrase();
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.scryptSync(secret, salt, 32);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(`gwc-connector:${profile.profileName}:v1`, 'utf8'));
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(secrets), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  const payload: EncryptedKeystoreFile = {
    version: 1,
    cipher: 'aes-256-gcm',
    kdf: 'scrypt',
    salt: salt.toString('hex'),
    iv: iv.toString('hex'),
    tag: tag.toString('hex'),
    ciphertext: ciphertext.toString('hex'),
  };
  fs.writeFileSync(sPath, JSON.stringify(payload, null, 2), { mode: 0o600 });

  const legacyPlainPath = path.join(configBaseDir(), 'secrets', `${profile.profileName}.json`);
  if (fs.existsSync(legacyPlainPath)) fs.unlinkSync(legacyPlainPath);
}

export function loadProfile(
  profileName: string,
  passphrase?: string
): { profile: ConnectorProfile; secrets: ConnectorSecrets } {
  const pPath = profilePath(profileName);
  const sPath = secretPath(profileName);
  if (!fs.existsSync(pPath) || !fs.existsSync(sPath)) {
    throw new Error(`Profile "${profileName}" is not paired yet (${pPath})`);
  }
  const enc = JSON.parse(fs.readFileSync(sPath, 'utf8')) as EncryptedKeystoreFile;
  const secret = passphrase ?? resolveKeystorePassphrase();
  const key = crypto.scryptSync(secret, Buffer.from(enc.salt, 'hex'), 32);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(enc.iv, 'hex'));
  decipher.setAAD(Buffer.from(`gwc-connector:${profileName}:v1`, 'utf8'));
  decipher.setAuthTag(Buffer.from(enc.tag, 'hex'));
  const plain = Buffer.concat([decipher.update(Buffer.from(enc.ciphertext, 'hex')), decipher.final()]).toString('utf8');

  return {
    profile: JSON.parse(fs.readFileSync(pPath, 'utf8')) as ConnectorProfile,
    secrets: JSON.parse(plain) as ConnectorSecrets,
  };
}

export function removeProfile(profileName: string): void {
  const pPath = profilePath(profileName);
  const sPath = secretPath(profileName);
  const legacyPlainPath = path.join(configBaseDir(), 'secrets', `${profileName}.json`);
  if (fs.existsSync(pPath)) fs.unlinkSync(pPath);
  if (fs.existsSync(sPath)) fs.unlinkSync(sPath);
  if (fs.existsSync(legacyPlainPath)) fs.unlinkSync(legacyPlainPath);
}
