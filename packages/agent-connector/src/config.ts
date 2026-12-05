import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Address, Hex } from 'viem';

export interface ConnectorRuntimeConfig {
  apiOrigin: string;
  rpcUrl: string;
  chainId: number;
  pollIntervalMs: number;
  reasoningTimeoutMs: number;
  claudeBin: string;
  codexBin: string;
  configDir?: string;
}

export function resolveConnectorConfig(overrides: Partial<ConnectorRuntimeConfig> = {}): ConnectorRuntimeConfig {
  return {
    apiOrigin: (overrides.apiOrigin ?? process.env.WRITARC_API_ORIGIN ?? 'http://127.0.0.1:4000').replace(/\/$/, ''),
    rpcUrl: overrides.rpcUrl ?? process.env.WRITARC_RPC_URL ?? 'https://sepolia.base.org',
    chainId: Number(overrides.chainId ?? process.env.WRITARC_CHAIN_ID ?? 84532),
    pollIntervalMs: Math.max(500, Number(overrides.pollIntervalMs ?? process.env.WRITARC_POLL_INTERVAL_MS ?? 3000)),
    reasoningTimeoutMs: Math.max(5000, Number(overrides.reasoningTimeoutMs ?? process.env.WRITARC_REASONING_TIMEOUT_MS ?? 110_000)),
    claudeBin: overrides.claudeBin ?? process.env.WRITARC_CLAUDE_BIN ?? 'claude',
    codexBin: overrides.codexBin ?? process.env.WRITARC_CODEX_BIN ?? 'codex',
    configDir: overrides.configDir ?? process.env.WRITARC_CONFIG_DIR,
  };
}

export interface ConnectorProfile {
  profileName: string;
  apiOrigin: string;
  rpcUrl: string;
  chainId?: number;
  agentId: string;
  installationId: string;
  mode?: 'walletless' | 'eoa';
  installationPublicKey?: string;
  signerAddress?: Address;
  signerScheme?: 'eoa' | 'threshold-ecdsa-2of2';
  threshold?: {
    address: Address;
    keyId: string;
    peer0Url: string;
    peer1Url: string;
    hmac0: string;
    hmac1: string;
  };
  trustedPolicyHashes?: string[];
  trustedVaultAddresses?: Address[];
  allowedRecipients?: Address[];
  allowedTokens?: Address[];
  allowedNativeAccounts?: Address[];
  provider: string;
  scopes: string[];
}

export interface ConnectorSecrets {
  apiToken: string;
  privateKey?: Hex;
  installationPrivateKey?: string;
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

function xdgBase(): string {
  return process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
}

function legacyConfigBaseDir(): string {
  return path.join(xdgBase(), 'governed-workflows');
}

function configBaseDir(): string {
  if (process.env.WRITARC_CONFIG_DIR) {
    return process.env.WRITARC_CONFIG_DIR;
  }
  return path.join(xdgBase(), 'writarc');
}

function resolveExistingBaseDir(profileName: string): string {
  const modernProfile = path.join(configBaseDir(), 'profiles', `${profileName}.json`);
  if (fs.existsSync(modernProfile)) return configBaseDir();
  const legacyProfile = path.join(legacyConfigBaseDir(), 'profiles', `${profileName}.json`);
  if (fs.existsSync(legacyProfile)) return legacyConfigBaseDir();
  return configBaseDir();
}

export function profilePath(profileName: string): string {
  return path.join(resolveExistingBaseDir(profileName), 'profiles', `${profileName}.json`);
}

export function secretPath(profileName: string): string {
  return path.join(resolveExistingBaseDir(profileName), 'secrets', `${profileName}.enc.json`);
}

function resolveKeystorePassphrase(baseDir = configBaseDir()): string {
  if (process.env.CONNECTOR_KEYSTORE_PASSWORD) {
    return process.env.CONNECTOR_KEYSTORE_PASSWORD;
  }
  const masterPath = path.join(baseDir, 'secrets', '.master.key');
  fs.mkdirSync(path.dirname(masterPath), { recursive: true, mode: 0o700 });
  if (!fs.existsSync(masterPath)) {
    const legacyMaster = path.join(legacyConfigBaseDir(), 'secrets', '.master.key');
    if (baseDir !== legacyConfigBaseDir() && fs.existsSync(legacyMaster)) {
      return fs.readFileSync(legacyMaster, 'utf8').trim();
    }
    const generated = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(masterPath, generated, { mode: 0o600 });
    return generated;
  }
  return fs.readFileSync(masterPath, 'utf8').trim();
}

export function saveProfile(profile: ConnectorProfile, secrets: ConnectorSecrets, passphrase?: string): void {
  const baseDir = resolveExistingBaseDir(profile.profileName);
  const pPath = path.join(baseDir, 'profiles', `${profile.profileName}.json`);
  const sPath = path.join(baseDir, 'secrets', `${profile.profileName}.enc.json`);
  fs.mkdirSync(path.dirname(pPath), { recursive: true, mode: 0o700 });
  fs.mkdirSync(path.dirname(sPath), { recursive: true, mode: 0o700 });
  fs.writeFileSync(pPath, JSON.stringify(profile, null, 2), { mode: 0o600 });

  const secret = passphrase ?? resolveKeystorePassphrase(baseDir);
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.scryptSync(secret, salt, 32);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const aad = baseDir === legacyConfigBaseDir()
    ? `gwc-connector:${profile.profileName}:v1`
    : `writarc-connector:${profile.profileName}:v1`;
  cipher.setAAD(Buffer.from(aad, 'utf8'));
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
  const baseDir = resolveExistingBaseDir(profileName);
  const pPath = path.join(baseDir, 'profiles', `${profileName}.json`);
  const sPath = path.join(baseDir, 'secrets', `${profileName}.enc.json`);
  if (!fs.existsSync(pPath) || !fs.existsSync(sPath)) {
    throw new Error(`Profile "${profileName}" is not paired yet (${pPath})`);
  }
  const enc = JSON.parse(fs.readFileSync(sPath, 'utf8')) as EncryptedKeystoreFile;
  const secret = passphrase ?? resolveKeystorePassphrase(baseDir);
  const key = crypto.scryptSync(secret, Buffer.from(enc.salt, 'hex'), 32);

  let plain: string | null = null;
  for (const aad of [`writarc-connector:${profileName}:v1`, `gwc-connector:${profileName}:v1`]) {
    try {
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(enc.iv, 'hex'));
      decipher.setAAD(Buffer.from(aad, 'utf8'));
      decipher.setAuthTag(Buffer.from(enc.tag, 'hex'));
      plain = Buffer.concat([decipher.update(Buffer.from(enc.ciphertext, 'hex')), decipher.final()]).toString('utf8');
      break;
    } catch {
      // Try fallback AAD for legacy encrypted keystores
    }
  }
  if (plain === null) {
    throw new Error(`Failed to decrypt keystore for profile "${profileName}"`);
  }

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
