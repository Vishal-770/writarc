import { keccak256, toBytes, type Address, type Hex } from 'viem';
import { TxAction } from '@bloxchain/sdk';

/**
 * Workaround for @bloxchain/sdk@2.0.2 ROLES double-toHex bug:
 * ROLES.OWNER_ROLE / BROADCASTER_ROLE / RECOVERY_ROLE in dist/types/lib.index.js
 * wrap keccak256() in toHex(), producing bytes66 instead of bytes32.
 */
export const NATIVE_ROLE_HASHES = {
  OWNER_ROLE: keccak256(toBytes('OWNER_ROLE')),
  BROADCASTER_ROLE: keccak256(toBytes('BROADCASTER_ROLE')),
  RECOVERY_ROLE: keccak256(toBytes('RECOVERY_ROLE')),
} as const;

export function roleHashForName(roleName: string): Hex {
  return keccak256(toBytes(roleName));
}

export interface TargetFunctionSpec {
  signature: string;
  selector: Hex;
  operationName: string;
  operationType: Hex;
  target: Address;
  supportedActions: TxAction[];
}

export interface RoleGrantSpec {
  roleName: string;
  roleHash: Hex;
  createIfMissing: boolean;
  maxWallets?: bigint;
  wallets: Address[];
  permissions: Array<{
    functionSelector: Hex;
    actions: TxAction[];
    isBuiltInHandler?: boolean;
  }>;
}

export interface PermissionManifest {
  account: Address;
  functions: TargetFunctionSpec[];
  roles: RoleGrantSpec[];
}

export interface AccountSnapshot {
  account: Address;
  blockNumber: bigint;
  blockHash: Hex;
  owner: Address;
  broadcasters: Address[];
  recovery: Address;
  timeLockPeriodSec: bigint;
  initialized: boolean;
  protocolVersion: string;
  supportedRoles: Hex[];
  supportedFunctions: Hex[];
}

export interface VerificationMismatch {
  area: 'owner' | 'broadcaster' | 'recovery' | 'timelock' | 'schema' | 'whitelist' | 'role' | 'wallet' | 'permission';
  expected: string;
  observed: string;
  detail: string;
}

export interface VerificationReport {
  ok: boolean;
  account: Address;
  blockNumber: bigint;
  blockHash: Hex;
  mismatches: VerificationMismatch[];
}
