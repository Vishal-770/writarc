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

function configBaseDir(): string {
  const xdg = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return path.join(xdg, 'governed-workflows');
}

export function profilePath(profileName: string): string {
  return path.join(configBaseDir(), 'profiles', `${profileName}.json`);
}

export function secretPath(profileName: string): string {
  return path.join(configBaseDir(), 'secrets', `${profileName}.json`);
}

export function saveProfile(profile: ConnectorProfile, secrets: ConnectorSecrets): void {
  const pPath = profilePath(profile.profileName);
  const sPath = secretPath(profile.profileName);
  fs.mkdirSync(path.dirname(pPath), { recursive: true, mode: 0o700 });
  fs.mkdirSync(path.dirname(sPath), { recursive: true, mode: 0o700 });
  fs.writeFileSync(pPath, JSON.stringify(profile, null, 2), { mode: 0o600 });
  fs.writeFileSync(sPath, JSON.stringify(secrets, null, 2), { mode: 0o600 });
}

export function loadProfile(profileName: string): { profile: ConnectorProfile; secrets: ConnectorSecrets } {
  const pPath = profilePath(profileName);
  const sPath = secretPath(profileName);
  if (!fs.existsSync(pPath) || !fs.existsSync(sPath)) {
    throw new Error(`Profile "${profileName}" is not paired yet (${pPath})`);
  }
  return {
    profile: JSON.parse(fs.readFileSync(pPath, 'utf8')) as ConnectorProfile,
    secrets: JSON.parse(fs.readFileSync(sPath, 'utf8')) as ConnectorSecrets,
  };
}

export function removeProfile(profileName: string): void {
  const pPath = profilePath(profileName);
  const sPath = secretPath(profileName);
  if (fs.existsSync(pPath)) fs.unlinkSync(pPath);
  if (fs.existsSync(sPath)) fs.unlinkSync(sPath);
}
